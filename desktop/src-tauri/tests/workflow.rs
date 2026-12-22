//! End-to-end workflows on a synthetic college: solve, edit, undo, late enrollment, rectify.

use std::sync::atomic::AtomicBool;

use unislot_lib::domain::{EnrollmentRow, Snapshot};
use unislot_lib::excel::{self, reader};
use unislot_lib::solver::SolveOptions;
use unislot_lib::workflow::edit::{self, FixRequest};
use unislot_lib::workflow::late::{self, OnFull};
use unislot_lib::workflow::schedule::SolveContext;
use unislot_lib::workflow::solve::{self, Settings};
use unislot_lib::workflow::{store, view};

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
    let path = std::env::temp_dir().join(format!("unislot-{}-{name}.xlsx", std::process::id()));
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
        let (next, _) = with_ctx(|ctx| late::apply(&original, &file, strategy, ctx)).unwrap();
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
