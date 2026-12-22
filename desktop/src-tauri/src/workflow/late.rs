//! Late enrollment: seat new registrations without moving any published course.

use super::history;
use super::schedule::{schedule, SolveContext, SolveReport};
use crate::domain::{sections, EnrollmentRow, LateRecord, RunLogEntry, Section, Snapshot, Student};
use crate::excel::reader::ParsedWorkbook;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet, HashSet};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum OnFull {
    /// Open another section on the same weekday.
    NewSection,
    /// Seat over capacity and record a waiver.
    Fit,
    /// Leave the registration unseated for staff to resolve.
    Park,
}

#[derive(Serialize, Clone, Debug)]
pub struct FullCourse {
    pub course_code: String,
    pub incoming: usize,
    pub free_seats: usize,
}

#[derive(Serialize, Clone, Debug)]
pub struct LatePreview {
    pub full_workbook: bool,
    pub additions: usize,
    pub new_students: usize,
    pub new_courses: Vec<String>,
    pub full_courses: Vec<FullCourse>,
    /// Snapshot registrations absent from a full workbook; late enrollment never removes them.
    pub ignored_removals: usize,
}

/// Rows not already on the schedule. Works for both a delta file and a full updated workbook.
fn additions<'a>(old: &Snapshot, rows: &'a [EnrollmentRow]) -> (Vec<&'a EnrollmentRow>, bool, usize) {
    let existing: HashSet<(&str, &str)> = old
        .enrollment_rows
        .iter()
        .map(|r| (r.register_number.as_str(), r.course_code.as_str()))
        .collect();
    let incoming: HashSet<(&str, &str)> =
        rows.iter().map(|r| (r.register_number.as_str(), r.course_code.as_str())).collect();
    let overlap = existing.intersection(&incoming).count();
    let full = !existing.is_empty() && incoming.len() >= existing.len() && overlap * 5 >= existing.len() * 4;
    let fresh = rows
        .iter()
        .filter(|r| !existing.contains(&(r.register_number.as_str(), r.course_code.as_str())))
        .collect();
    (fresh, full, if full { existing.len() - overlap } else { 0 })
}

pub fn preview(old: &Snapshot, parsed: &ParsedWorkbook) -> LatePreview {
    let (fresh, full_workbook, ignored_removals) = additions(old, &parsed.rows);
    let mut per_course: BTreeMap<&str, usize> = BTreeMap::new();
    for row in &fresh {
        *per_course.entry(&row.course_code).or_insert(0) += 1;
    }
    let new_students: BTreeSet<&str> = fresh
        .iter()
        .map(|r| r.register_number.as_str())
        .filter(|r| !old.students.contains_key(*r))
        .collect();
    let mut new_courses = Vec::new();
    let mut full_courses = Vec::new();
    for (code, incoming) in per_course {
        match old.course_sections.get(code) {
            None => new_courses.push(code.to_string()),
            Some(list) => {
                let free_seats = list.iter().map(|s| s.capacity.saturating_sub(s.enrolled_students.len())).sum();
                if incoming > free_seats {
                    full_courses.push(FullCourse { course_code: code.to_string(), incoming, free_seats });
                }
            }
        }
    }
    LatePreview {
        full_workbook,
        additions: fresh.len(),
        new_students: new_students.len(),
        new_courses,
        full_courses,
        ignored_removals,
    }
}

fn next_section_id(code: &str, existing: &[Section]) -> String {
    let mut n = existing.len() + 1;
    loop {
        let id = format!("{code}_S{n}");
        if existing.iter().all(|s| s.section_id != id) {
            return id;
        }
        n += 1;
    }
}

pub fn apply(
    old: &Snapshot,
    parsed: &ParsedWorkbook,
    on_full: OnFull,
    ctx: &SolveContext,
) -> Result<(Snapshot, Option<SolveReport>), String> {
    if !parsed.report.ok {
        return Err(parsed.report.blocking_message());
    }
    let (fresh, _, _) = additions(old, &parsed.rows);
    if fresh.is_empty() {
        return Err("This file has no registrations that are not already on the timetable.".into());
    }
    let mut next = old.clone();
    let batch = history::next_late_batch(old);
    let mut entry = RunLogEntry { mode: "late".into(), batch: Some(batch), ..RunLogEntry::default() };
    entry.inputs.insert("late".into(), parsed.source.file_name.clone().into());
    entry.inputs.insert("on_full".into(), json!(on_full));

    let mut new_course_rows: BTreeMap<String, Vec<EnrollmentRow>> = BTreeMap::new();
    for row in fresh {
        let student = next.students.entry(row.register_number.clone()).or_insert_with(|| Student {
            register_number: row.register_number.clone(),
            name: row.student_name.clone(),
            program: row.program.clone(),
            email: row.email_id.clone(),
            mobile: row.mobile_number.clone(),
            enrolled_courses: Vec::new(),
        });
        student.enrolled_courses.push(row.course_code.clone());
        next.enrollment_rows.push(row.clone());
        entry.registrations_added += 1;

        let Some(list) = next.course_sections.get_mut(&row.course_code) else {
            new_course_rows.entry(row.course_code.clone()).or_default().push(row.clone());
            continue;
        };
        let open = (0..list.len())
            .filter(|&i| list[i].enrolled_students.len() < list[i].capacity)
            .min_by_key(|&i| list[i].enrolled_students.len());
        let target = match (open, on_full) {
            (Some(i), _) => Some(i),
            (None, OnFull::NewSection) => {
                let id = next_section_id(&row.course_code, list);
                let day = list.first().and_then(|s| next.slot_assignments.get(&s.section_id)).copied().unwrap_or(0);
                list.push(Section {
                    section_id: id.clone(),
                    course_code: row.course_code.clone(),
                    course_title: list.first().map(|s| s.course_title.clone()).unwrap_or_default(),
                    section_number: list.iter().map(|s| s.section_number).max().unwrap_or(0) + 1,
                    faculty: Some(format!("Planning:{id}")),
                    capacity: sections::SPLIT_SECTION_CAP,
                    enrolled_students: Vec::new(),
                    programs: Vec::new(),
                });
                next.slot_assignments.insert(id.clone(), day);
                entry.sections_created.push(id);
                Some(list.len() - 1)
            }
            (None, OnFull::Fit) => (0..list.len()).min_by_key(|&i| list[i].enrolled_students.len()),
            (None, OnFull::Park) => None,
        };
        let section_id = target.map(|i| {
            let section = &mut list[i];
            section.enrolled_students.push(row.register_number.clone());
            sections::refresh_programs(section, &next.students);
            if section.enrolled_students.len() > section.capacity {
                entry.capacity_waivers.retain(|w| w["section_id"] != section.section_id.as_str());
                entry.capacity_waivers.push(json!({
                    "section_id": section.section_id,
                    "enrollment": section.enrolled_students.len(),
                    "capacity": section.capacity,
                }));
            }
            section.section_id.clone()
        });
        if section_id.is_none() {
            entry.parked.push(json!({
                "register_number": row.register_number,
                "course_code": row.course_code,
                "reason": "All sections are full",
            }));
        }
        next.late_enrollments.push(LateRecord {
            register_number: row.register_number.clone(),
            course_code: row.course_code.clone(),
            batch,
            section_id,
        });
    }

    let mut report = None;
    if !new_course_rows.is_empty() {
        let rows: Vec<EnrollmentRow> = new_course_rows.values().flatten().cloned().collect();
        let added = super::solve::section_rows(&rows, None)?;
        let pins = old.course_days();
        for (code, list) in added.course_sections {
            for section in &list {
                for register in &section.enrolled_students {
                    next.late_enrollments.push(LateRecord {
                        register_number: register.clone(),
                        course_code: code.clone(),
                        batch,
                        section_id: Some(section.section_id.clone()),
                    });
                }
            }
            next.course_sections.insert(code, list);
        }
        // Only the brand-new courses are free to choose a weekday.
        let pins: BTreeMap<String, u8> = pins.into_iter().collect();
        // Verification reads this run's capacity waivers and parked rows from the log.
        next.run_log.push(entry.clone());
        let solved = schedule(&mut next, &pins, ctx);
        next.run_log.pop();
        report = Some(solved?);
    }
    next.clear_proof();
    history::record(Some(old), &mut next, entry);
    Ok((next, report))
}
