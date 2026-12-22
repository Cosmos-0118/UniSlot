//! `clash-report.xlsx`: Summary, Clashes Only, By Program, By Day, By Course, Full Report.

use super::style::{row, stripe, Sheet, CLASH_ROW, DAY_FILL};
use crate::workflow::view::{day_name, ClashStudent, WorkspaceView};
use rust_xlsxwriter::{Workbook, XlsxError};
use std::collections::BTreeMap;

fn clashing_courses(c: &ClashStudent) -> String {
    c.clashes.iter().map(|d| d.courses.join(" + ")).collect::<Vec<_>>().join("; ")
}

fn clash_days(c: &ClashStudent) -> String {
    c.clashes.iter().map(|d| day_name(d.day)).collect::<Vec<_>>().join(", ")
}

const HEADERS: [&str; 7] =
    ["S.No", "Register No.", "Student Name", "Program", "Enrolled Courses", "Clashing Courses", "Clash Day"];
const WIDTHS: [f64; 7] = [7.0, 20.0, 30.0, 36.0, 44.0, 30.0, 18.0];

fn student_row(s: &mut Sheet, index: usize, c: &ClashStudent) -> Result<(), XlsxError> {
    let fill = c.clashes.first().map(|d| DAY_FILL[usize::from(d.day.min(5))]);
    s.data(
        &row![
            index + 1,
            &c.register_number,
            &c.name,
            &c.program,
            c.courses.join(", "),
            clashing_courses(c),
            clash_days(c),
        ],
        fill,
    )
}

pub fn build(view: &WorkspaceView) -> Result<Workbook, XlsxError> {
    let mut book = Workbook::new();
    let m = &view.metrics;

    let mut s = Sheet::add(&mut book, "Summary", &[40.0, 24.0])?;
    s.brand("CLASH REPORT")?;
    s.section(
        &if m.red_students == 0 {
            "Every student has a clash-free timetable.".to_string()
        } else {
            format!("{} of {} students have a clash.", m.red_students, m.students)
        },
        if m.red_students == 0 { DAY_FILL[1] } else { CLASH_ROW },
    )?;
    s.header(&["Measure", "Value"])?;
    for (label, value) in [
        ("Students", m.students),
        ("Clash-free students", m.students - m.red_students),
        ("Students with a clash", m.red_students),
        ("  Mathematically unavoidable", m.unavoidable_red),
        ("  Minimised clashes", m.red_students - m.unavoidable_red),
    ] {
        s.data(&row![label, value], None)?;
    }
    s.data(&row!["Clash weight (course pairs on the same day)", m.clash_weight], None)?;
    s.data(
        &row!["Proof", super::schedule::proof_badge(view.proof.red_proven, view.has_proof)],
        None,
    )?;

    let mut s = Sheet::add(&mut book, "Clashes Only", &WIDTHS)?;
    s.table_header(&HEADERS)?;
    for (i, c) in view.clashes.iter().enumerate() {
        student_row(&mut s, i, c)?;
    }
    s.autofilter(0)?;

    let mut by_program: BTreeMap<&str, Vec<&ClashStudent>> = BTreeMap::new();
    for c in &view.clashes {
        by_program.entry(&c.program).or_default().push(c);
    }
    let mut s = Sheet::add(&mut book, "By Program", &WIDTHS)?;
    s.brand("CLASHES BY PROGRAM")?;
    for (program, list) in by_program {
        s.section(&format!("{program}  ·  {}", list.len()), DAY_FILL[0])?;
        s.header(&HEADERS)?;
        for (i, c) in list.iter().enumerate() {
            student_row(&mut s, i, c)?;
        }
        s.gap();
    }

    let mut s = Sheet::add(&mut book, "By Day", &WIDTHS)?;
    s.brand("CLASHES BY DAY")?;
    for day in 0..6u8 {
        let list: Vec<(&ClashStudent, String)> = view
            .clashes
            .iter()
            .filter_map(|c| c.clashes.iter().find(|d| d.day == day).map(|d| (c, d.courses.join(" + "))))
            .collect();
        if list.is_empty() {
            continue;
        }
        s.section(&format!("{}  ·  {}", day_name(day), list.len()), DAY_FILL[usize::from(day)])?;
        s.header(&HEADERS)?;
        for (i, (c, courses)) in list.iter().enumerate() {
            s.data(
                &row![i + 1, &c.register_number, &c.name, &c.program, c.courses.join(", "), courses, day_name(day)],
                stripe(i),
            )?;
        }
        s.gap();
    }

    let mut s = Sheet::add(&mut book, "By Course", &[8.0, 18.0, 18.0, 14.0, 20.0])?;
    s.table_header(&["Rank", "Course A", "Course B", "Day", "Affected Students"])?;
    for (i, p) in view.course_pairs.iter().enumerate() {
        s.data(&row![i + 1, &p.a, &p.b, day_name(p.day), p.students], stripe(i))?;
    }
    s.autofilter(0)?;

    let by_register: BTreeMap<&str, &ClashStudent> =
        view.clashes.iter().map(|c| (c.register_number.as_str(), c)).collect();
    let mut s = Sheet::add(&mut book, "Full Report", &[7.0, 20.0, 30.0, 36.0, 44.0, 9.0, 30.0, 18.0])?;
    s.table_header(&[
        "S.No", "Register No.", "Student Name", "Program", "Enrolled Courses", "Status", "Clashing Courses", "Clash Day",
    ])?;
    for (i, student) in view.students.iter().enumerate() {
        let clash = by_register.get(student.register_number.as_str());
        let courses = student.courses.iter().map(|c| c.code.as_str()).collect::<Vec<_>>().join(", ");
        s.data(
            &row![
                i + 1,
                &student.register_number,
                &student.name,
                &student.program,
                courses,
                if clash.is_some() { "CLASH" } else { "OK" },
                clash.map_or(String::new(), |c| clashing_courses(c)),
                clash.map_or(String::new(), |c| clash_days(c)),
            ],
            if clash.is_some() { Some(CLASH_ROW) } else { stripe(i) },
        )?;
    }
    s.autofilter(0)?;
    Ok(book)
}
