//! Acceptance benchmark on the real college workbook. Only aggregate numbers are printed.
//! Set `UNISLOT_REAL_SNAPSHOT` to point elsewhere; the test is skipped when the file is absent.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use calamine::{open_workbook_auto, Data, Reader};
use unislot_lib::excel::{self, reader};
use unislot_lib::solver::{balance, SolveOptions};
use unislot_lib::workflow::schedule::SolveContext;
use unislot_lib::workflow::solve::{solve_new, Settings};
use unislot_lib::workflow::{schedule, store, view};

const DEFAULT: &str = r"C:\Users\user\Documents\UniSlot\CC Odd 2026-27_Name list Part - 1, 2, 3, 4, 5, 6, 7, 8, 9, 1-20261121-101846\snapshot.json";

fn sheets(path: &Path) -> Vec<(String, Vec<Vec<String>>)> {
    let mut book = open_workbook_auto(path).expect("valid xlsx archive");
    book.sheet_names()
        .into_iter()
        .map(|name| {
            let rows = book
                .worksheet_range(&name)
                .expect("sheet")
                .rows()
                .map(|r| r.iter().map(Data::to_string).collect())
                .collect();
            (name, rows)
        })
        .collect()
}

fn assert_workbook(path: &Path, expected: &[(&str, &str)]) {
    let found = sheets(path);
    let names: Vec<&str> = found.iter().map(|s| s.0.as_str()).collect();
    assert_eq!(names, expected.iter().map(|e| e.0).collect::<Vec<_>>(), "{}", path.display());
    for ((name, rows), (_, header)) in found.iter().zip(expected) {
        assert!(
            rows.iter().any(|r| r.iter().any(|c| c == header)),
            "{} / {name}: header {header:?} missing",
            path.display()
        );
    }
}

#[test]
fn real_dataset_is_solved_exactly_and_round_trips() {
    let path = std::env::var_os("UNISLOT_REAL_SNAPSHOT").map_or_else(|| PathBuf::from(DEFAULT), PathBuf::from);
    if !path.is_file() {
        eprintln!("skipped: {} not found", path.display());
        return;
    }
    let original = store::load(&path).expect("existing UniSlot folder opens");
    let opened = view::build(&original, 0);
    assert_eq!((opened.metrics.red_students, opened.metrics.clash_weight), (38, 50));
    assert!(opened.hard_violations.is_empty(), "{} violations in the saved run", opened.hard_violations.len());

    let dir = std::env::temp_dir().join(format!("unislot-real-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let input = dir.join("input.xlsx");
    excel::name_list(&original.enrollment_rows).unwrap().save(&input).unwrap();
    let parsed = reader::read_workbook(&input).unwrap();
    assert!(parsed.report.ok, "{} blocking errors", parsed.report.error_count);
    let stats = &parsed.report.stats;
    assert_eq!((stats.students, stats.courses, stats.registrations), (1164, 391, 2088));

    for (allow_saturday, red, clash, limit) in [(false, 38, 50, 10.0), (true, 27, 30, 20.0)] {
        let settings = Settings { allow_saturday_for_math: allow_saturday, ..Settings::default() };
        let cancel = AtomicBool::new(false);
        let ctx = SolveContext { options: SolveOptions::default(), on_progress: &|_| {}, cancel: &cancel };
        let started = Instant::now();
        let (snapshot, report) = solve_new(&parsed, &settings, &ctx).expect("solve");
        let seconds = started.elapsed().as_secs_f64();
        let result = view::build(&snapshot, 0);
        let problem = schedule::build_problem(&snapshot, &Default::default());
        let active = balance::active_days(&problem);
        let deviation = balance::deviation(&result.metrics.day_loads, active);
        eprintln!(
            "{}: {seconds:.2}s RED={} clash={} loads={:?} L1={deviation} core={}/{} proven={}/{}/{}",
            if allow_saturday { "Mon-Sat" } else { "Mon-Fri" },
            result.metrics.red_students,
            result.metrics.clash_weight,
            result.metrics.day_loads,
            report.stats.red_core,
            report.stats.clash_core,
            report.proof.red_proven,
            report.proof.clash_proven,
            report.proof.balance_proven,
        );
        assert!(report.warning.is_none(), "{:?}", report.warning);
        assert_eq!((result.metrics.red_students, result.metrics.clash_weight), (red, clash));
        assert!(report.proof.red_proven && report.proof.clash_proven);
        assert_eq!((report.proof.red_bound, report.proof.clash_bound), (red as u64, clash));
        if allow_saturday {
            // Saturday only takes what the optimal clash layout leaves free; weekdays stay level.
            let weekdays = &result.metrics.day_loads[..5];
            assert!(weekdays.iter().max().unwrap() - weekdays.iter().min().unwrap() <= 1);
        } else {
            assert_eq!(deviation, 8);
            assert_eq!(deviation, balance::deviation_lower_bound(&problem));
            assert!(report.proof.balance_proven);
        }
        assert!(result.hard_violations.is_empty(), "{} violations", result.hard_violations.len());
        assert!(seconds < limit, "{seconds:.2}s exceeds {limit}s");

        let out = dir.join(format!("saturday-{allow_saturday}"));
        let written = store::export(&snapshot, &out, &[]).unwrap();
        assert_eq!(written.len(), store::EXPORT_FILES.len());
        assert_workbook(
            &out.join("schedule.xlsx"),
            &[
                ("Schedule", "Lane"),
                ("Details", "Weekday Index"),
                ("By Program", "Course Code"),
                ("Students", "Register No."),
                ("Summary", "Metric"),
            ],
        );
        assert_workbook(
            &out.join("clash-report.xlsx"),
            &[
                ("Summary", "Measure"),
                ("Clashes Only", "Clashing Courses"),
                ("By Program", "Clash Day"),
                ("By Day", "Clash Day"),
                ("By Course", "Affected Students"),
                ("Full Report", "Status"),
            ],
        );
        assert_workbook(&out.join("course-emails.xlsx"), &[("Course Emails", "Emails"), ("Missing Emails", "Register Number")]);
        assert_workbook(&out.join("name-list.xlsx"), &[("Name List", "Register Number")]);
        let clashes_only = &sheets(&out.join("clash-report.xlsx"))[1].1;
        assert_eq!(clashes_only.len(), red + 1);

        let again = reader::read_workbook(&out.join("name-list.xlsx")).unwrap();
        assert!(again.report.ok);
        let s = &again.report.stats;
        assert_eq!((s.students, s.courses, s.registrations), (1164, 391, 2088));
        let keys = |rows: &[unislot_lib::domain::EnrollmentRow]| -> BTreeSet<(String, String)> {
            rows.iter().map(|r| (r.register_number.clone(), r.course_code.clone())).collect()
        };
        assert_eq!(keys(&again.rows), keys(&parsed.rows));

        let reloaded = store::load(&out).unwrap();
        let reloaded = view::build(&reloaded, 0);
        assert_eq!((reloaded.metrics.red_students, reloaded.metrics.clash_weight), (red, clash));
        assert_eq!(reloaded.proof.red_bound, red as u64);
    }
    std::fs::remove_dir_all(&dir).ok();
}
