//! End-to-end workflows on a synthetic college: solve, edit, undo, late enrollment, rectify.

use std::sync::atomic::AtomicBool;

use unislot_lib::domain::{EnrollmentRow, Snapshot};
use unislot_lib::excel::{self, reader};
use unislot_lib::solver::SolveOptions;
use unislot_lib::workflow::edit::{self, FixRequest};
use unislot_lib::workflow::history_store::{HistoryEntry, HistoryStore, NewVersion};
use unislot_lib::workflow::late::{self, ClashChoice, LateChoices, OnFull};
use unislot_lib::workflow::schedule::SolveContext;
use unislot_lib::workflow::solve::{self, Settings};
use unislot_lib::workflow::{restore, store, view};

fn row(student: usize, course: &str, faculty: Option<&str>) -> EnrollmentRow {
    EnrollmentRow {
        program: "B.Tech.-Computer Science and Engineering".into(),
        register_number: format!("RA{student:05}"),
        student_name: format!("Student {student}"),
        email_id: Some(format!("s{student}@example.edu")),
        course_code: course.into(),
        course_title: format!("Title {course}"),
        faculty: faculty.map(str::to_string),
        ..EnrollmentRow::default()
    }
}

/// 130 students: one split course, one shared instructor and a handful of electives.
fn college() -> Vec<EnrollmentRow> {
    let mut rows = Vec::new();
    for s in 0..130 {
        rows.push(row(s, "21CS101", None));
        let elective = format!("21CS2{:02}", s % 8);
        rows.push(row(s, &elective, (s % 8 < 2).then_some("Dr Shared")));
        if s % 3 == 0 {
            rows.push(row(s, "21MAB101T", None));
        }
    }
    rows
}

fn parsed(rows: &[EnrollmentRow], name: &str) -> reader::ParsedWorkbook {
    // Tests run in parallel and share names such as "base", so every call gets its own file.
    static CALLS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let call = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!("unislot-{}-{call}-{name}.xlsx", std::process::id()));
    excel::name_list(rows).unwrap().save(&path).unwrap();
    let out = reader::read_workbook(&path).unwrap();
    std::fs::remove_file(path).ok();
    assert!(out.report.ok, "{:?}", out.report.errors);
    out
}

fn with_ctx<T>(work: impl FnOnce(&SolveContext) -> T) -> T {
    let cancel = AtomicBool::new(false);
    work(&SolveContext { options: SolveOptions::default(), on_progress: &|_| {}, cancel: &cancel })
}

fn solved() -> Snapshot {
    with_ctx(|ctx| solve::solve_new(&parsed(&college(), "base"), &Settings::default(), ctx)).unwrap().0
}

fn check(snapshot: &Snapshot) -> view::WorkspaceView {
    let v = view::build(snapshot, 0);
    assert!(v.hard_violations.is_empty(), "{:?}", v.hard_violations);
    v
}

#[test]
fn solve_splits_courses_and_respects_faculty() {
    let snapshot = solved();
    let v = check(&snapshot);
    assert_eq!(v.metrics.red_students, 0);
    assert_eq!(snapshot.course_sections["21CS101"].len(), 3);
    let days = snapshot.course_days();
    assert_ne!(days["21CS200"], days["21CS201"], "shared instructor on one day");
    assert!(snapshot.proven_optimal.unwrap());
    assert_eq!(snapshot.run_log.len(), 1);
}

#[test]
fn fix_and_drop_are_surgical_and_reversible() {
    let original = solved();
    let register = "RA00001";
    let fixed = with_ctx(|ctx| {
        edit::fix_course(
            &original,
            &FixRequest {
                register: register.into(),
                from: "21cs201".into(),
                to: "21CS202".into(),
                to_title: None,
                to_faculty: None,
            },
            ctx,
        )
    })
    .unwrap();
    check(&fixed);
    assert_eq!(fixed.course_days()["21CS202"], original.course_days()["21CS202"]);
    assert!(fixed.students[register].enrolled_courses.contains(&"21CS202".to_string()));
    assert!(fixed.proven_optimal.is_none());
    assert_eq!(fixed.run_log.len(), 2);

    let dropped = edit::drop_course(&fixed, register, "21CS202").unwrap();
    check(&dropped);
    assert_eq!(dropped.enrollment_rows.len(), original.enrollment_rows.len() - 1);
    assert!(edit::drop_course(&dropped, register, "21CS202").is_err());

    // Undo is the previous snapshot; edits must never mutate it.
    assert_eq!(original.run_log.len(), 1);
    assert!(original.students[register].enrolled_courses.contains(&"21CS201".to_string()));

    // A brand-new course gets its own weekday without moving anything else.
    let added = with_ctx(|ctx| {
        edit::fix_course(
            &original,
            &FixRequest {
                register: register.into(),
                from: "21CS201".into(),
                to: "21NEW01".into(),
                to_title: Some("New Course".into()),
                to_faculty: None,
            },
            ctx,
        )
    })
    .unwrap();
    let v = check(&added);
    assert_eq!(v.metrics.red_students, 0);
    for (code, day) in original.course_days() {
        assert_eq!(added.course_days()[&code], day, "{code} moved");
    }
}

#[test]
fn late_enrollment_never_moves_published_courses() {
    let original = solved();
    let mut incoming: Vec<EnrollmentRow> = (500..580).map(|s| row(s, "21CS203", None)).collect();
    incoming.push(row(900, "21LATE01", None));
    let file = parsed(&incoming, "late");

    let preview = late::preview(&original, &file);
    assert!(!preview.full_workbook);
    assert_eq!((preview.additions, preview.new_students), (81, 81));
    assert_eq!(preview.new_courses, vec!["21LATE01".to_string()]);
    assert_eq!(preview.full_courses.len(), 1);

    for strategy in [OnFull::NewSection, OnFull::Fit, OnFull::Park] {
        let (next, _) = with_ctx(|ctx| late::apply(&original, &file, &strategy.into(), ctx)).unwrap();
        check(&next);
        for (code, day) in original.course_days() {
            assert_eq!(next.course_days()[&code], day, "{code} moved");
        }
        assert_eq!(next.enrollment_rows.len(), original.enrollment_rows.len() + 81);
        let sections = next.course_sections["21CS203"].len();
        assert_eq!(sections > 1, strategy == OnFull::NewSection);
        assert_eq!(next.run_log.last().unwrap().parked.is_empty(), strategy != OnFull::Park);
    }
}

#[test]
fn rectify_keeps_surviving_weekdays_and_export_reloads() {
    let original = solved();
    let mut rows = college();
    rows.retain(|r| r.course_code != "21CS207");
    rows.extend((0..20).map(|s| row(s, "21CS300", None)));
    let file = parsed(&rows, "rectify");

    let preview = solve::rectify_preview(&original, &file);
    assert_eq!(preview.new_courses, vec!["21CS300".to_string()]);
    assert_eq!(preview.removed_courses, vec!["21CS207".to_string()]);

    let (next, report) = with_ctx(|ctx| solve::rectify(&original, &file, ctx)).unwrap();
    check(&next);
    assert!(report.locked_courses > 0);
    for (code, day) in next.course_days() {
        if let Some(&before) = original.course_days().get(&code) {
            assert_eq!(day, before, "{code} moved");
        }
    }

    let dir = std::env::temp_dir().join(format!("unislot-{}-export", std::process::id()));
    store::export(&next, &dir, &[]).unwrap();
    let reloaded = store::load(&dir).unwrap();
    assert_eq!(reloaded.slot_assignments, next.slot_assignments);
    assert_eq!(reloaded.run_log.len(), 2);
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn saturday_is_only_used_when_allowed() {
    let file = parsed(&college(), "saturday");
    let settings = Settings {
        allow_saturday_for_math: false,
        saturday_extra_course_codes: vec!["21cs204".into()],
    };
    let (snapshot, _) = with_ctx(|ctx| solve::solve_new(&file, &settings, ctx)).unwrap();
    check(&snapshot);
    for (code, day) in snapshot.course_days() {
        assert!(day < 5 || code == "21CS204", "{code} is on Saturday");
    }
}

#[test]
fn cancelling_stops_the_solve() {
    let file = parsed(&college(), "cancel");
    let cancel = AtomicBool::new(true);
    let ctx = SolveContext { options: SolveOptions::default(), on_progress: &|_| {}, cancel: &cancel };
    let error = solve::solve_new(&file, &Settings::default(), &ctx).unwrap_err();
    assert_eq!(error, unislot_lib::solver::CANCELLED);
}

/// Applies one change to the version `base` and records it, as the app's commands do.
fn record(
    history: &mut HistoryStore,
    name: &str,
    action: &str,
    base: Option<&str>,
    change: impl FnOnce(Option<&Snapshot>) -> Snapshot,
) -> HistoryEntry {
    let before = base.map(|id| history.load_snapshot(id).unwrap());
    let mut next = change(before.as_ref());
    let version = NewVersion { name, action, parent_id: base, before: before.as_ref() };
    history.record(version, &mut next).unwrap()
}

fn temporary(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("unislot-{}-{name}", std::process::id()));
    std::fs::remove_dir_all(&dir).ok();
    dir
}

#[test]
fn history_survives_restarts_and_branches_without_losing_versions() {
    let root = temporary("history");
    let mut history = HistoryStore::open(root.clone());
    let late_rows: Vec<EnrollmentRow> = (500..505).map(|s| row(s, "21CS203", None)).collect();
    let late_file = parsed(&late_rows, "history-late");
    let mut corrected = college();
    corrected.extend(late_rows.clone());
    corrected.extend((0..5).map(|s| row(s, "21CS300", None)));
    let rectify_file = parsed(&corrected, "history-rectify");
    let add_late = |old: Option<&Snapshot>, file: &reader::ParsedWorkbook| {
        with_ctx(|ctx| late::apply(old.unwrap(), file, &OnFull::NewSection.into(), ctx)).unwrap().0
    };

    let v1 = record(&mut history, "  First  ", "solve", None, |_| solved());
    let v2 = record(&mut history, "Batch 1", "late", Some(&v1.id), |old| add_late(old, &late_file));
    let v3 = record(&mut history, "Corrections", "rectify", Some(&v2.id), |old| {
        with_ctx(|ctx| solve::rectify(old.unwrap(), &rectify_file, ctx)).unwrap().0
    });
    let v4 = record(&mut history, "Swap", "fix-course", Some(&v3.id), |old| {
        let request = FixRequest {
            register: "RA00001".into(),
            from: "21CS201".into(),
            to: "21CS202".into(),
            to_title: None,
            to_faculty: None,
        };
        with_ctx(|ctx| edit::fix_course(old.unwrap(), &request, ctx)).unwrap()
    });
    let v5 = record(&mut history, "Withdrawal", "drop-course", Some(&v4.id), |old| {
        edit::drop_course(old.unwrap(), "RA00002", "21CS101").unwrap()
    });
    assert_eq!([v1.version, v2.version, v3.version, v4.version, v5.version], [1, 2, 3, 4, 5]);
    assert_eq!(v1.name, "First");

    // A restart sees the same versions, their details and their complete timetables.
    let mut history = HistoryStore::open(root.clone());
    let state = history.state();
    assert_eq!(state.entries.len(), 5);
    assert_eq!(state.active_id.as_deref(), Some(v5.id.as_str()));
    assert_eq!(history.undo_depth(Some(&v5.id)), 4);
    assert_eq!(history.load_snapshot(&v5.id).unwrap().run_log.last().unwrap().name.as_deref(), Some("Withdrawal"));
    assert_eq!((v2.changes.registrations_added, v2.changes.students_added), (5, 5));
    assert_eq!((v2.changes.late_batch, v2.changes.on_full.as_deref()), (Some(1), Some("new_section")));
    assert_eq!(v3.changes.courses_added, vec!["21CS300".to_string()]);
    assert_eq!(v4.changes.edited_student.as_deref(), Some("RA00001"));
    assert_eq!((v4.changes.course_from.as_deref(), v4.changes.course_to.as_deref()), (Some("21CS201"), Some("21CS202")));
    assert_eq!((v5.changes.registrations_removed, v5.changes.course_to.as_deref()), (1, None));
    let detail = history.detail(&v2.id).unwrap();
    assert_eq!(detail.late_records_added.len(), 5);
    assert_eq!(detail.children.iter().map(|c| c.version).collect::<Vec<_>>(), vec![3]);
    assert_eq!(detail.parent.unwrap().version, 1);

    // Branching from #2 builds on #2 alone and keeps everything made after it.
    let other_file = parsed(&[row(900, "21CS204", None)], "history-branch");
    let v6 = record(&mut history, "Late on #2", "late", Some(&v2.id), |old| add_late(old, &other_file));
    assert_eq!((v6.version, v6.parent_version), (6, Some(2)));
    let branch = history.load_snapshot(&v6.id).unwrap();
    let second = history.load_snapshot(&v2.id).unwrap();
    assert_eq!(branch.enrollment_rows.len(), second.enrollment_rows.len() + 1);
    assert!(!branch.course_sections.contains_key("21CS300"), "a later rectification leaked in");
    assert_eq!(history.state().entries.len(), 6);
    for id in [&v3.id, &v4.id, &v5.id] {
        history.load_snapshot(id).unwrap();
    }

    // Undo only moves the active version.
    let (parent, _) = history.step_back(&v6.id).unwrap();
    assert_eq!(parent, v2.id);
    assert!(history.step_back(&v1.id).is_err());
    let mut history = HistoryStore::open(root.clone());
    assert_eq!(history.state().active_id.as_deref(), Some(v2.id.as_str()));
    history.load_snapshot(&v6.id).unwrap();

    // Renaming persists and reaches the children that show their parent's name.
    history.rename(&v2.id, " Batch one ").unwrap();
    assert!(history.rename(&v2.id, "   ").is_err());
    let history = HistoryStore::open(root.clone());
    assert_eq!(history.entry(&v2.id).unwrap().name, "Batch one");
    for child in [&v3.id, &v6.id] {
        assert_eq!(history.entry(child).unwrap().parent_name.as_deref(), Some("Batch one"));
    }
    assert_eq!(history.load_snapshot(&v2.id).unwrap().run_log.last().unwrap().name.as_deref(), Some("Batch one"));
    std::fs::remove_dir_all(root).ok();
}

#[test]
fn history_refuses_unnamed_versions_and_recovers_a_damaged_index() {
    let root = temporary("history-names");
    let mut history = HistoryStore::open(root.clone());
    let mut snapshot = solved();
    for name in ["", "   "] {
        let version = NewVersion { name, action: "solve", parent_id: None, before: None };
        assert!(history.record(version, &mut snapshot).is_err());
    }
    assert!(history.state().entries.is_empty());
    record(&mut history, "First", "solve", None, |_| snapshot);

    std::fs::write(root.join("index.json"), "{not json").unwrap();
    let mut history = HistoryStore::open(root.clone());
    assert!(history.state().entries.is_empty());
    let next = record(&mut history, "Again", "solve", None, |_| solved());
    assert_eq!(next.version, 2, "a version number was reused");
    let backed_up = std::fs::read_dir(&root)
        .unwrap()
        .flatten()
        .any(|f| f.file_name().to_string_lossy().starts_with("index.corrupt-"));
    assert!(backed_up);
    std::fs::remove_dir_all(root).ok();
}

#[test]
fn restoring_brings_back_a_removed_student_and_keeps_later_edits() {
    let original = solved();
    let register = "RA00002";
    let other = "RA00003";
    let removed = edit::remove_student(&original, register).unwrap();
    check(&removed);
    assert!(!removed.students.contains_key(register));
    let later = edit::drop_course(&removed, other, "21CS101").unwrap();

    let changes = restore::changes(&original, &later).unwrap();
    let ids: Vec<String> = changes.iter().filter(|c| c.register_number == register).map(|c| c.id.clone()).collect();
    assert_eq!(ids.len(), original.students[register].enrolled_courses.len());

    let back = restore::restore(&original, &later, &ids).unwrap();
    check(&back);
    assert_eq!(back.students[register].enrolled_courses, original.students[register].enrolled_courses);
    assert!(!back.students[other].enrolled_courses.contains(&"21CS101".to_string()));
    assert_eq!(back.course_days(), original.course_days());
    // A later version is not something to restore from.
    assert!(restore::changes(&later, &original).is_err());
}

#[test]
fn a_clashing_late_registration_can_be_left_unseated() {
    let original = solved();
    let register = "RA00001";
    let days = original.course_days();
    let busy: Vec<u8> = original.students[register].enrolled_courses.iter().map(|c| days[c]).collect();
    let code = days
        .iter()
        .find(|(c, d)| busy.contains(d) && !original.students[register].enrolled_courses.contains(c))
        .map(|(c, _)| c.clone())
        .expect("a course on a busy weekday");
    let file = parsed(&[row(1, &code, None)], "late-clash");
    let preview = late::preview(&original, &file);
    assert_eq!(preview.clashes.len(), 1);
    assert_eq!(preview.clashes[0].late_courses, vec![code.clone()]);

    let mut choices = LateChoices::from(OnFull::NewSection);
    choices.clashes.insert(register.into(), ClashChoice::Unseat { courses: vec![code.clone()] });
    let (next, _) = with_ctx(|ctx| late::apply(&original, &file, &choices, ctx)).unwrap();
    check(&next);
    assert_eq!(next.run_log.last().unwrap().parked.len(), 1);
    assert!(next.course_sections[&code].iter().all(|s| !s.enrolled_students.contains(&register.to_string())));
}

#[test]
fn exporting_some_courses_rejects_unknown_codes() {
    let original = solved();
    let folder = std::env::temp_dir().join(format!("unislot-filtered-{}", std::process::id()));
    assert!(store::export_courses(&original, &folder, &["NOPE".into()]).is_err());
    let path = store::export_courses(&original, &folder, &["21cs101".into()]).unwrap();
    assert!(path.is_file());
    std::fs::remove_dir_all(folder).ok();
}

#[test]
fn late_strategies_even_out_buffer_and_park() {
    let original = solved();
    let incoming: Vec<EnrollmentRow> = (500..580).map(|s| row(s, "21CS203", None)).collect();
    let file = parsed(&incoming, "late-strategies");
    let apply = |choices: &LateChoices| {
        let (next, _) = with_ctx(|ctx| late::apply(&original, &file, choices, ctx)).unwrap();
        check(&next);
        next
    };
    let loads = |s: &Snapshot| -> Vec<usize> {
        s.course_sections["21CS203"].iter().map(|x| x.enrolled_students.len()).collect()
    };

    let level = loads(&apply(&OnFull::Equalize.into()));
    assert!(level.iter().max().unwrap() - level.iter().min().unwrap() <= 1, "{level:?}");

    let buffered = apply(&OnFull::Buffer.into());
    for s in &buffered.course_sections["21CS203"] {
        assert!(s.enrolled_students.len() <= s.capacity + 2);
    }

    let register = incoming[0].register_number.clone();
    let mut choices = LateChoices::from(OnFull::NewSection);
    choices.clashes.insert(register.clone(), ClashChoice::Park);
    let parked = apply(&choices);
    assert!(parked.course_sections["21CS203"].iter().all(|s| !s.enrolled_students.contains(&register)));
    assert!(parked.unseated().contains(&(register.as_str(), "21CS203")));
}

#[test]
fn imported_short_names_win_until_removed() {
    use unislot_lib::domain::nomenclature;
    let folder = std::env::temp_dir().join(format!("unislot-names-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let sheet = folder.join("Nomenclature.xlsx");
    let mut book = rust_xlsxwriter::Workbook::new();
    let page = book.add_worksheet();
    for (r, cells) in [["Courses Offered", "Nomenclature"], ["B.Tech.-Quantum Engineering", "B.Tech. QE"]].iter().enumerate() {
        for (c, text) in cells.iter().enumerate() {
            page.write_string(r as u32, c as u16, *text).unwrap();
        }
    }
    book.save(&sheet).unwrap();

    let entries: Vec<nomenclature::Entry> = reader::read_nomenclature(&sheet)
        .unwrap()
        .into_iter()
        .map(|(program, short)| nomenclature::Entry { program, short })
        .collect();
    let saved = folder.join("nomenclature.json");
    nomenclature::save(&saved, &entries).unwrap();
    nomenclature::load(&saved);
    assert_eq!(nomenclature::abbreviate("B.Tech - Quantum Engineering"), "B.Tech. QE");
    nomenclature::remove(&saved, "B.Tech.-Quantum Engineering").unwrap();
    assert_ne!(nomenclature::abbreviate("B.Tech.-Quantum Engineering"), "B.Tech. QE");
    std::fs::remove_dir_all(folder).ok();
}
