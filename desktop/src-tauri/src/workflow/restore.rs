//! Selective revert: bring registrations back from an earlier version without losing later work.

use super::{edit, history, view};
use crate::domain::{sections, RunLogEntry, Snapshot};
use serde::Serialize;
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};

/// One difference between an earlier version and the open timetable.
#[derive(Serialize, Clone, Debug)]
pub struct Change {
    pub id: String,
    pub register_number: String,
    pub name: String,
    /// Course the student had then and does not now.
    pub lost: Option<String>,
    /// Course the student has now and did not then.
    pub gained: Option<String>,
}

/// An earlier state only: every run it recorded must also be in the current log.
fn check_lineage(earlier: &Snapshot, current: &Snapshot) -> Result<(), String> {
    let known: BTreeSet<(u32, &str)> = current.run_log.iter().map(|e| (e.seq, e.at.as_str())).collect();
    if earlier.run_log.iter().all(|e| known.contains(&(e.seq, e.at.as_str()))) {
        Ok(())
    } else {
        Err("That version is not an earlier state of the open timetable.".into())
    }
}

fn registrations(snapshot: &Snapshot) -> BTreeSet<(&str, &str)> {
    snapshot.enrollment_rows.iter().map(|r| (r.register_number.as_str(), r.course_code.as_str())).collect()
}

pub fn changes(earlier: &Snapshot, current: &Snapshot) -> Result<Vec<Change>, String> {
    check_lineage(earlier, current)?;
    let then = registrations(earlier);
    let now = registrations(current);
    // (lost, gained) course codes per student.
    let mut students: BTreeMap<&str, (Vec<&str>, Vec<&str>)> = BTreeMap::new();
    for &(register, code) in then.difference(&now) {
        students.entry(register).or_default().0.push(code);
    }
    for &(register, code) in now.difference(&then) {
        students.entry(register).or_default().1.push(code);
    }
    let mut out = Vec::new();
    for (register, (lost, gained)) in students {
        let name = current
            .students
            .get(register)
            .or_else(|| earlier.students.get(register))
            .map(|s| s.name.clone())
            .unwrap_or_default();
        let mut add = |lost: Option<&str>, gained: Option<&str>| {
            out.push(Change {
                id: format!("{register}|{}|{}", lost.unwrap_or(""), gained.unwrap_or("")),
                register_number: register.to_string(),
                name: name.clone(),
                lost: lost.map(str::to_string),
                gained: gained.map(str::to_string),
            });
        };
        // One course swapped for one other reads as a single change.
        if lost.len() == 1 && gained.len() == 1 {
            add(Some(lost[0]), Some(gained[0]));
        } else {
            lost.iter().for_each(|c| add(Some(c), None));
            gained.iter().for_each(|c| add(None, Some(c)));
        }
    }
    Ok(out)
}

/// Puts one registration back as it was, in its old section when that still exists.
fn reinstate(next: &mut Snapshot, earlier: &Snapshot, register: &str, code: &str) -> Result<(), String> {
    let row = earlier
        .enrollment_rows
        .iter()
        .find(|r| r.register_number == register && r.course_code == code)
        .ok_or("That registration is not in the earlier version.")?;
    let old_student = earlier.students.get(register).ok_or("Student record missing.")?;
    let student = next.students.entry(register.to_string()).or_insert_with(|| {
        let mut student = old_student.clone();
        student.enrolled_courses.clear();
        student
    });
    student.enrolled_courses.push(code.to_string());
    student.enrolled_courses.sort();
    next.enrollment_rows.push(row.clone());

    let old_list = earlier.course_sections.get(code).ok_or("Course missing from the earlier version.")?;
    let old_seat = old_list.iter().find(|s| s.enrolled_students.iter().any(|r| r == register));
    if !next.course_sections.contains_key(code) {
        // The course left with its last student: it returns on the weekday it had.
        let mut list = old_list.clone();
        for section in &mut list {
            section.enrolled_students.clear();
            section.programs.clear();
            let id = &section.section_id;
            if let Some(&day) = earlier.slot_assignments.get(id) {
                next.slot_assignments.insert(id.clone(), day);
            }
            if let Some(&lane) = earlier.section_lanes.get(id) {
                next.section_lanes.insert(id.clone(), lane);
            }
        }
        next.course_sections.insert(code.to_string(), list);
    }
    // A registration that was unseated then stays unseated.
    let section_id = match old_seat {
        None => None,
        Some(seat) => {
            let list = next.course_sections.get_mut(code).ok_or("Course missing.")?;
            let index = list
                .iter()
                .position(|s| s.section_id == seat.section_id)
                .or_else(|| (0..list.len()).min_by_key(|&i| list[i].enrolled_students.len()))
                .ok_or("That course has no section.")?;
            let section = &mut list[index];
            section.enrolled_students.push(register.to_string());
            sections::refresh_programs(section, &next.students);
            Some(section.section_id.clone())
        }
    };
    if let Some(record) = earlier.late_enrollments.iter().find(|l| l.register_number == register && l.course_code == code) {
        let mut record = record.clone();
        record.section_id = section_id;
        next.late_enrollments.push(record);
    }
    Ok(())
}

/// Undoes the chosen differences, leaving every other later edit in place.
pub fn restore(earlier: &Snapshot, current: &Snapshot, ids: &[String]) -> Result<Snapshot, String> {
    let chosen: Vec<Change> = changes(earlier, current)?.into_iter().filter(|c| ids.contains(&c.id)).collect();
    if chosen.is_empty() {
        return Err("Choose at least one change to bring back.".into());
    }
    let mut next = current.clone();
    let mut entry = RunLogEntry { mode: "restore".into(), ..RunLogEntry::default() };
    for change in &chosen {
        let register = change.register_number.as_str();
        if let Some(code) = &change.gained {
            edit::remove(&mut next, register, code)?;
        }
        if let Some(code) = &change.lost {
            reinstate(&mut next, earlier, register, code)?;
        }
        if next.students.get(register).is_some_and(|s| s.enrolled_courses.is_empty()) {
            next.students.shift_remove(register);
        }
        let detail = match (&change.lost, &change.gained) {
            (Some(l), Some(g)) => format!("{g} changed back to {l}"),
            (Some(l), None) => format!("{l} added back"),
            (None, Some(g)) => format!("{g} removed"),
            (None, None) => continue,
        };
        entry.decisions.push(json!({ "subject": register, "choice": "restore", "detail": detail }));
    }
    let before = view::build(current, 0).hard_violations;
    if let Some(problem) = view::build(&next, 0).hard_violations.into_iter().find(|v| !before.contains(v)) {
        return Err(format!("These changes cannot be brought back: {problem}"));
    }
    next.clear_proof();
    history::record(Some(current), &mut next, entry);
    Ok(next)
}
