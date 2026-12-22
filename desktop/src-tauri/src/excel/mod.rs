//! Excel input (calamine) and styled output (rust_xlsxwriter).

pub mod clash;
pub mod reader;
pub mod schedule;
pub mod style;

use crate::domain::{EnrollmentRow, Snapshot};
use rust_xlsxwriter::{Workbook, XlsxError};
use std::collections::BTreeSet;
use style::{row, stripe, Sheet, Value};

/// Excel rejects cells longer than 32,767 characters.
const CELL_LIMIT: usize = 32_000;

pub fn course_emails(snapshot: &Snapshot) -> Result<Workbook, XlsxError> {
    let mut book = Workbook::new();
    let mut by_course: std::collections::BTreeMap<&str, Vec<&EnrollmentRow>> = Default::default();
    for r in &snapshot.enrollment_rows {
        by_course.entry(&r.course_code).or_default().push(r);
    }

    let mut s = Sheet::add(&mut book, "Course Emails", &[16.0, 46.0, 14.0, 12.0, 120.0])?;
    s.table_header(&["Course Code", "Course Title", "Student Count", "Email Count", "Emails"])?;
    for (index, (code, rows)) in by_course.iter().enumerate() {
        let students: BTreeSet<&str> = rows.iter().map(|r| r.register_number.as_str()).collect();
        let emails: BTreeSet<&str> = rows.iter().filter_map(|r| r.email_id.as_deref()).filter(|e| !e.is_empty()).collect();
        // Very large courses continue on extra rows rather than being truncated.
        let mut chunks = vec![String::new()];
        for email in &emails {
            let last = chunks.last_mut().expect("non-empty");
            if last.len() + email.len() + 2 > CELL_LIMIT {
                chunks.push(email.to_string());
            } else {
                if !last.is_empty() {
                    last.push_str(", ");
                }
                last.push_str(email);
            }
        }
        for chunk in chunks {
            s.data(&row![*code, snapshot.course_title(code), students.len(), emails.len(), chunk], stripe(index))?;
        }
    }
    s.autofilter(0)?;

    let mut s = Sheet::add(&mut book, "Missing Emails", &[16.0, 46.0, 20.0, 30.0, 40.0])?;
    s.table_header(&["Course Code", "Course Title", "Register Number", "Student Name", "Program"])?;
    for (code, rows) in &by_course {
        for r in rows.iter().filter(|r| r.email_id.as_deref().is_none_or(str::is_empty)) {
            s.data(&row![*code, &r.course_title, &r.register_number, &r.student_name, &r.program], None)?;
        }
    }
    s.autofilter(0)?;
    Ok(book)
}

/// Clean input-format enrollment workbook that re-imports without loss.
pub fn name_list(rows: &[EnrollmentRow]) -> Result<Workbook, XlsxError> {
    let mut book = Workbook::new();
    // "Adl Remarks" is appended only when present so it survives a round trip.
    let adl = rows.iter().any(|r| r.adl_remarks.is_some());
    let mut widths = vec![36.0, 20.0, 28.0, 16.0, 30.0, 16.0, 46.0, 28.0, 18.0, 24.0];
    let mut headers = vec![
        "Program", "Register Number", "Student Name", "Mobile Number", "Email ID", "Course Code", "Course Title",
        "Faculty", "Registration Type", "Remarks",
    ];
    if adl {
        widths.push(24.0);
        headers.push("Adl Remarks");
    }
    let mut s = Sheet::add(&mut book, "Name List", &widths)?;
    s.table_header(&headers)?;
    for r in rows {
        let text = |v: &Option<String>| Value::Text(v.clone().unwrap_or_default());
        let mut values = vec![
            Value::from(&r.program),
            Value::from(&r.register_number),
            Value::from(&r.student_name),
            text(&r.mobile_number),
            text(&r.email_id),
            Value::from(&r.course_code),
            Value::from(&r.course_title),
            text(&r.faculty),
            text(&r.registration_type),
            text(&r.remarks),
        ];
        if adl {
            values.push(text(&r.adl_remarks));
        }
        s.data(&values, None)?;
    }
    s.autofilter(0)?;
    Ok(book)
}
