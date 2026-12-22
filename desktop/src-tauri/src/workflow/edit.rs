//! Surgical single-registration edits (same semantics as the CLI's fix/drop commands).

use super::history;
use super::schedule::{schedule, SolveContext};
use crate::domain::{sections, EnrollmentRow, RunLogEntry, Section, Snapshot};
use crate::excel::reader::{clean_course_code, clean_register_number};
use serde_json::json;
use std::collections::BTreeMap;

fn enrolled(snapshot: &Snapshot, register: &str, code: &str) -> bool {
    snapshot.students.get(register).is_some_and(|s| s.enrolled_courses.iter().any(|c| c == code))
}

/// Removes one registration everywhere; prunes the course when it loses its last student.
pub(super) fn remove(snapshot: &mut Snapshot, register: &str, code: &str) -> Result<Option<EnrollmentRow>, String> {
    if !snapshot.students.contains_key(register) {
        return Err(format!("Register number {register} is not on this timetable."));
    }
    if !enrolled(snapshot, register, code) {
        return Err(format!("{register} is not enrolled in {code}."));
    }
    let row = snapshot
        .enrollment_rows
        .iter()
        .position(|r| r.register_number == register && r.course_code == code)
        .map(|i| snapshot.enrollment_rows.remove(i));
    if let Some(student) = snapshot.students.get_mut(register) {
        student.enrolled_courses.retain(|c| c != code);
    }
    snapshot.late_enrollments.retain(|l| !(l.register_number == register && l.course_code == code));
    let mut remaining = 0;
    if let Some(list) = snapshot.course_sections.get_mut(code) {
        for section in list {
            let before = section.enrolled_students.len();
            section.enrolled_students.retain(|r| r != register);
            if before != section.enrolled_students.len() {
                sections::refresh_programs(section, &snapshot.students);
            }
            remaining += section.enrolled_students.len();
        }
    }
    let still_wanted = snapshot.students.values().any(|s| s.enrolled_courses.iter().any(|c| c == code));
    if remaining == 0 && !still_wanted {
        if let Some(list) = snapshot.course_sections.shift_remove(code) {
            for section in list {
                snapshot.slot_assignments.shift_remove(&section.section_id);
                snapshot.section_lanes.shift_remove(&section.section_id);
            }
        }
    }
    Ok(row)
}

pub fn drop_course(old: &Snapshot, register: &str, code: &str) -> Result<Snapshot, String> {
    let register = clean_register_number(register);
    let code = clean_course_code(code);
    let mut next = old.clone();
    remove(&mut next, &register, &code)?;
    if next.students.get(&register).is_some_and(|s| s.enrolled_courses.is_empty()) {
        next.students.shift_remove(&register);
    }
    next.clear_proof();
    let mut entry = RunLogEntry { mode: "drop-course".into(), ..RunLogEntry::default() };
    entry.notes.push(format!("Dropped {code} for {register}."));
    history::record(Some(old), &mut next, entry);
    Ok(next)
}

/// Removes a student and every one of their registrations.
pub fn remove_student(old: &Snapshot, register: &str) -> Result<Snapshot, String> {
    let register = clean_register_number(register);
    let courses = old
        .students
        .get(&register)
        .ok_or_else(|| format!("Register number {register} is not on this timetable."))?
        .enrolled_courses
        .clone();
    let mut next = old.clone();
    for code in &courses {
        remove(&mut next, &register, code)?;
    }
    next.students.shift_remove(&register);
    next.clear_proof();
    let mut entry = RunLogEntry { mode: "remove-student".into(), ..RunLogEntry::default() };
    entry.notes.push(format!("Removed {register} from {}.", courses.join(", ")));
    history::record(Some(old), &mut next, entry);
    Ok(next)
}

pub struct FixRequest {
    pub register: String,
    pub from: String,
    pub to: String,
    pub to_title: Option<String>,
    pub to_faculty: Option<String>,
}

pub fn fix_course(old: &Snapshot, request: &FixRequest, ctx: &SolveContext) -> Result<Snapshot, String> {
    let register = clean_register_number(&request.register);
    let from = clean_course_code(&request.from);
    let to = clean_course_code(&request.to);
    if to.is_empty() {
        return Err("Enter the correct course code.".into());
    }
    if from == to {
        return Err(format!("The wrong and correct course codes are the same ({from})."));
    }
    if enrolled(old, &register, &to) {
        return Err(format!("{register} is already enrolled in {to}."));
    }
    let title = request.to_title.as_deref().map(str::trim).filter(|t| !t.is_empty());
    let faculty = request.to_faculty.as_deref().map(str::trim).filter(|f| !f.is_empty()).map(str::to_string);
    let is_new = !old.course_sections.contains_key(&to);
    if is_new && title.is_none() {
        return Err(format!("{to} is not on this timetable yet. Enter its course title to add it."));
    }

    let mut next = old.clone();
    let removed = remove(&mut next, &register, &from)?;
    let course_title = title.map(str::to_string).unwrap_or_else(|| next.course_title(&to));

    if is_new {
        let id = to.clone();
        next.course_sections.insert(
            to.clone(),
            vec![Section {
                section_id: id.clone(),
                course_code: to.clone(),
                course_title: course_title.clone(),
                section_number: 1,
                faculty: Some(faculty.clone().unwrap_or_else(|| format!("Planning:{id}"))),
                capacity: sections::SINGLE_SECTION_MAX,
                enrolled_students: Vec::new(),
                programs: Vec::new(),
            }],
        );
    }
    let student = next.students.get_mut(&register).ok_or("Student record missing.")?;
    student.enrolled_courses.push(to.clone());
    student.enrolled_courses.sort();
    let student = student.clone();

    let list = next.course_sections.get_mut(&to).ok_or("Target course missing.")?;
    let index = (0..list.len())
        .min_by_key(|&i| list[i].enrolled_students.len())
        .ok_or("Target course has no section.")?;
    list[index].enrolled_students.push(register.clone());
    sections::refresh_programs(&mut list[index], &next.students);
    let target = &list[index];
    let waiver = (target.enrolled_students.len() > target.capacity).then(|| {
        json!({
            "section_id": target.section_id,
            "enrollment": target.enrolled_students.len(),
            "capacity": target.capacity,
        })
    });

    let base = removed.unwrap_or_else(|| EnrollmentRow {
        program: student.program.clone(),
        register_number: register.clone(),
        student_name: student.name.clone(),
        mobile_number: student.mobile.clone(),
        email_id: student.email.clone(),
        ..EnrollmentRow::default()
    });
    next.enrollment_rows.push(EnrollmentRow {
        course_code: to.clone(),
        course_title,
        // Carry over the new course's own instructor, never the wrong course's.
        faculty: faculty.or_else(|| {
            old.enrollment_rows.iter().find(|r| r.course_code == to).and_then(|r| r.faculty.clone())
        }),
        ..base
    });

    if is_new {
        let pins: BTreeMap<String, u8> = old
            .course_days()
            .into_iter()
            .filter(|(code, _)| next.course_sections.contains_key(code))
            .collect();
        schedule(&mut next, &pins, ctx)?;
    }
    next.clear_proof();
    let mut entry = RunLogEntry { mode: "fix-course".into(), ..RunLogEntry::default() };
    entry.capacity_waivers.extend(waiver);
    entry.notes.push(format!("Moved {register} from {from} to {to}."));
    history::record(Some(old), &mut next, entry);
    Ok(next)
}
