//! `schedule.xlsx`: Schedule, Details, By Program, Students, Summary (+ audit sheets).

use super::style::{row, stripe, Sheet, Value, DAY_FILL, LATE_ROW};
use crate::domain::{Snapshot, TIMING};
use crate::workflow::view::{day_name, ScheduleRow, WorkspaceView};
use rust_xlsxwriter::{Workbook, XlsxError};
use std::collections::{BTreeMap, HashSet};

pub fn build(snapshot: &Snapshot, view: &WorkspaceView) -> Result<Workbook, XlsxError> {
    let mut book = Workbook::new();
    let late: HashSet<(&str, &str)> = snapshot
        .late_enrollments
        .iter()
        .map(|l| (l.register_number.as_str(), l.course_code.as_str()))
        .collect();

    main_sheet(&mut book, view)?;
    details_sheet(&mut book, view)?;
    program_sheet(&mut book, view)?;
    students_sheet(&mut book, view, &late)?;
    summary_sheet(&mut book, view)?;

    if !snapshot.late_enrollments.is_empty() {
        late_sheet(&mut book, snapshot, view)?;
    }
    if snapshot.run_log.iter().any(|e| e.mode != "solve") {
        run_log_sheet(&mut book, snapshot)?;
        clash_log_sheet(&mut book, snapshot)?;
    }
    Ok(book)
}

/// The timetable sheets alone, for a `view` narrowed to some courses.
pub fn build_filtered(snapshot: &Snapshot, view: &WorkspaceView) -> Result<Workbook, XlsxError> {
    let mut book = Workbook::new();
    let late: HashSet<(&str, &str)> = snapshot
        .late_enrollments
        .iter()
        .map(|l| (l.register_number.as_str(), l.course_code.as_str()))
        .collect();
    main_sheet(&mut book, view)?;
    details_sheet(&mut book, view)?;
    program_sheet(&mut book, view)?;
    students_sheet(&mut book, view, &late)?;
    Ok(book)
}

fn section_label(r: &ScheduleRow) -> String {
    if r.split {
        format!("Section {}", r.section_number)
    } else {
        "—".to_string()
    }
}

fn main_sheet(book: &mut Workbook, view: &WorkspaceView) -> Result<(), XlsxError> {
    let mut s = Sheet::add(book, "Schedule", &[8.0, 16.0, 48.0, 12.0, 11.0, 34.0, 28.0])?;
    s.brand("TIME TABLE")?;
    for day in 0..6u8 {
        let rows: Vec<&ScheduleRow> = view.schedule.iter().filter(|r| r.day == day).collect();
        if rows.is_empty() {
            continue;
        }
        let fill = DAY_FILL[usize::from(day)];
        s.section(&format!("{}  ·  {} sections", day_name(day), rows.len()), fill)?;
        s.header(&["Lane", "Course Code", "Course Title", "Section", "Students", "Programs", "Faculty"])?;
        for (i, r) in rows.iter().enumerate() {
            s.data(
                &row![r.lane, &r.course_code, &r.course_title, section_label(r), r.students, &r.programs, &r.faculty],
                (i % 2 == 1).then_some(fill),
            )?;
        }
        s.gap();
    }
    Ok(())
}

fn details_sheet(book: &mut Workbook, view: &WorkspaceView) -> Result<(), XlsxError> {
    let widths = [7.0, 16.0, 46.0, 12.0, 20.0, 12.0, 20.0, 10.0, 10.0, 10.0, 28.0, 34.0];
    let mut s = Sheet::add(book, "Details", &widths)?;
    s.table_header(&[
        "S.No", "Course Code", "Course Title", "Section", "Section ID", "Day", "Timing", "Weekday Index",
        "Parallel Lane", "Students", "Faculty", "Programs",
    ])?;
    for (i, r) in view.schedule.iter().enumerate() {
        s.data(
            &row![
                i + 1,
                &r.course_code,
                &r.course_title,
                r.section_number,
                &r.section_id,
                day_name(r.day),
                TIMING,
                u32::from(r.day),
                r.lane,
                r.students,
                &r.faculty,
                &r.programs,
            ],
            Some(DAY_FILL[usize::from(r.day)]),
        )?;
    }
    s.autofilter(0)
}

fn program_sheet(book: &mut Workbook, view: &WorkspaceView) -> Result<(), XlsxError> {
    let mut by_program: BTreeMap<&str, Vec<&ScheduleRow>> = BTreeMap::new();
    for r in &view.schedule {
        for program in r.programs.split(", ").filter(|p| !p.is_empty()) {
            by_program.entry(program).or_default().push(r);
        }
    }
    let mut s = Sheet::add(book, "By Program", &[12.0, 16.0, 48.0, 12.0, 28.0, 11.0])?;
    s.brand("TIME TABLE BY PROGRAM")?;
    for (program, rows) in by_program {
        s.section(program, DAY_FILL[0])?;
        s.header(&["Day", "Course Code", "Course Title", "Section", "Faculty", "Students"])?;
        for r in rows {
            s.data(
                &row![day_name(r.day), &r.course_code, &r.course_title, section_label(r), &r.faculty, r.students],
                Some(DAY_FILL[usize::from(r.day)]),
            )?;
        }
        s.gap();
    }
    Ok(())
}

fn students_sheet(book: &mut Workbook, view: &WorkspaceView, late: &HashSet<(&str, &str)>) -> Result<(), XlsxError> {
    let mut s = Sheet::add(book, "Students", &[20.0, 30.0, 40.0, 16.0, 48.0, 12.0, 9.0])?;
    s.table_header(&["Register No.", "Student Name", "Program", "Course Code", "Course Title", "Day", "Clash"])?;
    for (i, student) in view.students.iter().enumerate() {
        for course in &student.courses {
            let fill = if course.clash {
                Some(super::style::CLASH_ROW)
            } else if late.contains(&(student.register_number.as_str(), course.code.as_str())) {
                Some(LATE_ROW)
            } else {
                stripe(i)
            };
            s.data(
                &row![
                    &student.register_number,
                    &student.name,
                    &student.program,
                    &course.code,
                    &course.title,
                    course.day.map_or("—", day_name),
                    if course.clash { "CLASH" } else { "" },
                ],
                fill,
            )?;
        }
    }
    s.autofilter(0)
}

pub fn proof_badge(proven: bool, has_proof: bool) -> &'static str {
    match (has_proof, proven) {
        (true, true) => "PROVEN OPTIMAL",
        (true, false) => "Best found (not proven)",
        (false, _) => "Not available for this run",
    }
}

fn summary_sheet(book: &mut Workbook, view: &WorkspaceView) -> Result<(), XlsxError> {
    let mut s = Sheet::add(book, "Summary", &[36.0, 22.0, 30.0, 18.0])?;
    s.brand("SUMMARY")?;
    let m = &view.metrics;
    let p = &view.proof;
    s.header(&["Metric", "Value", "Proof", "Lower bound"])?;
    let bound = |b: u64| if view.has_proof { Value::from(b) } else { Value::from("—") };
    s.data(
        &[
            "Students with a clash".into(),
            m.red_students.into(),
            proof_badge(p.red_proven, view.has_proof).into(),
            bound(p.red_bound),
        ],
        None,
    )?;
    s.data(
        &[
            "Clash weight".into(),
            m.clash_weight.into(),
            proof_badge(p.clash_proven, view.has_proof).into(),
            bound(p.clash_bound),
        ],
        None,
    )?;
    s.data(
        &row!["Weekday balance", "", proof_badge(p.balance_proven, view.has_proof), "—"],
        None,
    )?;
    s.gap();
    for (label, value) in [
        ("Students", m.students),
        ("Courses", m.courses),
        ("Sections", m.sections),
        ("Registrations", m.registrations),
        ("Unavoidable clash students", m.unavoidable_red),
        ("Hard rule violations", view.hard_violations.len()),
    ] {
        s.data(&row![label, value], None)?;
    }
    s.gap();
    s.header(&["Day", "Sections"])?;
    for day in 0..6u8 {
        if day < 5 || view.saturday_open {
            s.data(&row![day_name(day), m.day_loads[usize::from(day)]], Some(DAY_FILL[usize::from(day)]))?;
        }
    }
    Ok(())
}

fn late_sheet(book: &mut Workbook, snapshot: &Snapshot, view: &WorkspaceView) -> Result<(), XlsxError> {
    let mut s = Sheet::add(book, "Late Enrollments", &[8.0, 20.0, 30.0, 16.0, 20.0, 12.0])?;
    s.table_header(&["Batch", "Register No.", "Student Name", "Course Code", "Section ID", "Day"])?;
    for l in &snapshot.late_enrollments {
        let name = snapshot.students.get(&l.register_number).map_or("", |x| x.name.as_str());
        let day = view
            .schedule
            .iter()
            .find(|r| r.course_code == l.course_code)
            .map_or("—", |r| day_name(r.day));
        s.data(
            &row![l.batch, &l.register_number, name, &l.course_code, l.section_id.clone().unwrap_or_default(), day],
            None,
        )?;
    }
    s.autofilter(0)
}

fn run_log_sheet(book: &mut Workbook, snapshot: &Snapshot) -> Result<(), XlsxError> {
    let mut s = Sheet::add(book, "Run Log", &[6.0, 26.0, 14.0, 12.0, 12.0, 12.0, 12.0, 70.0])?;
    s.table_header(&["Seq", "When", "Action", "RED before", "RED after", "Students", "Registrations +", "Notes"])?;
    for e in &snapshot.run_log {
        s.data(
            &row![
                e.seq,
                &e.at,
                &e.mode,
                e.red_before,
                e.red_after,
                e.students_after,
                e.registrations_added,
                e.notes.join("; "),
            ],
            None,
        )?;
    }
    s.autofilter(0)
}

fn clash_log_sheet(book: &mut Workbook, snapshot: &Snapshot) -> Result<(), XlsxError> {
    let mut s = Sheet::add(book, "Clash Log", &[20.0, 30.0, 12.0, 30.0, 12.0, 60.0, 12.0])?;
    s.table_header(&["Register No.", "Student Name", "Day", "Courses", "Appeared (seq)", "Cause", "Cleared (seq)"])?;
    for c in snapshot.clash_provenance.values() {
        s.data(
            &row![
                &c.register_number,
                &c.student_name,
                &c.day,
                c.courses.join(", "),
                c.first_seen_seq,
                &c.cause,
                c.resolved_seq.map_or(String::new(), |v| v.to_string()),
            ],
            None,
        )?;
    }
    s.autofilter(0)
}
