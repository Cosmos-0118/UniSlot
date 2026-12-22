//! Late enrollment: seat new registrations without moving any published course.

use super::history;
use super::schedule::{schedule, SolveContext, SolveReport};
use crate::domain::{sections, EnrollmentRow, LateRecord, RunLogEntry, Section, Snapshot, Student};
use crate::excel::reader::ParsedWorkbook;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet, HashSet};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum OnFull {
    /// Open another section on the same weekday.
    NewSection,
    /// Open another section, then even out the course by moving existing students.
    Equalize,
    /// Allow a few seats over capacity, then open another section.
    Buffer,
    /// Seat over capacity and record a waiver.
    Fit,
    /// Leave the registration unseated for staff to resolve.
    Park,
}

/// Extra seats per section under `OnFull::Buffer`.
const BUFFER: usize = 2;

#[derive(Serialize, Clone, Debug)]
pub struct SectionLoad {
    pub students: usize,
    pub capacity: usize,
}

#[derive(Serialize, Clone, Debug)]
pub struct FullCourse {
    pub course_code: String,
    pub incoming: usize,
    pub free_seats: usize,
    /// Sections as they stand, so the screen can show what each choice leaves.
    pub sections: Vec<SectionLoad>,
}

/// A new registration that lands on a weekday the student is already busy.
#[derive(Serialize, Clone, Debug)]
pub struct LateClash {
    pub register_number: String,
    pub name: String,
    pub day: u8,
    pub courses: Vec<String>,
    /// The clashing courses this file adds; only these can be left unseated.
    pub late_courses: Vec<String>,
    /// Everything this file adds for the student, which is what parking leaves unseated.
    pub all_late: Vec<String>,
}

/// What to do about one predicted clash. Absent means seat every course anyway.
#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "choice", rename_all = "snake_case")]
pub enum ClashChoice {
    Accept,
    /// Leave these new registrations unseated.
    Unseat { courses: Vec<String> },
    /// Leave every new registration of this student unseated.
    Park,
}

#[derive(Deserialize, Clone, Debug)]
pub struct LateChoices {
    /// Applies to any full course without its own entry in `full`.
    pub on_full: OnFull,
    #[serde(default)]
    pub full: BTreeMap<String, OnFull>,
    /// Keyed by register number.
    #[serde(default)]
    pub clashes: BTreeMap<String, ClashChoice>,
}

impl From<OnFull> for LateChoices {
    fn from(on_full: OnFull) -> Self {
        LateChoices { on_full, full: BTreeMap::new(), clashes: BTreeMap::new() }
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct LatePreview {
    pub full_workbook: bool,
    pub additions: usize,
    pub new_students: usize,
    pub new_courses: Vec<String>,
    pub full_courses: Vec<FullCourse>,
    /// Only courses already scheduled; new ones are placed to avoid clashes.
    pub clashes: Vec<LateClash>,
    /// Snapshot registrations absent from a full workbook; late enrollment never removes them.
    pub ignored_removals: usize,
}

fn predict_clashes(old: &Snapshot, fresh: &[&EnrollmentRow]) -> Vec<LateClash> {
    let days = old.course_days();
    let unseated = old.unseated();
    let mut incoming: BTreeMap<&str, Vec<&EnrollmentRow>> = BTreeMap::new();
    for row in fresh {
        incoming.entry(&row.register_number).or_default().push(row);
    }
    let mut out = Vec::new();
    for (register, rows) in incoming {
        let student = old.students.get(register);
        let late: BTreeSet<&str> = rows.iter().map(|r| r.course_code.as_str()).collect();
        let mut courses: BTreeSet<&str> = late.clone();
        courses.extend(
            student
                .into_iter()
                .flat_map(|s| s.enrolled_courses.iter().map(String::as_str))
                .filter(|c| !unseated.contains(&(register, *c))),
        );
        let mut by_day: BTreeMap<u8, Vec<&str>> = BTreeMap::new();
        for code in courses {
            if let Some(&day) = days.get(code) {
                by_day.entry(day).or_default().push(code);
            }
        }
        for (day, list) in by_day {
            let added: Vec<String> = list.iter().filter(|c| late.contains(*c)).map(|c| c.to_string()).collect();
            if list.len() < 2 || added.is_empty() {
                continue;
            }
            out.push(LateClash {
                register_number: register.to_string(),
                name: student.map_or_else(|| rows[0].student_name.clone(), |s| s.name.clone()),
                day,
                courses: list.iter().map(|c| c.to_string()).collect(),
                late_courses: added,
                all_late: late.iter().map(|c| c.to_string()).collect(),
            });
        }
    }
    out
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
                    let sections = list
                        .iter()
                        .map(|s| SectionLoad { students: s.enrolled_students.len(), capacity: s.capacity })
                        .collect();
                    full_courses.push(FullCourse { course_code: code.to_string(), incoming, free_seats, sections });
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
        clashes: predict_clashes(old, &fresh),
        ignored_removals,
    }
}

/// Adds an empty section on the course's weekday and returns its index.
fn open_section(
    list: &mut Vec<Section>,
    code: &str,
    slots: &mut IndexMap<String, u32>,
    entry: &mut RunLogEntry,
) -> usize {
    let id = next_section_id(code, list);
    let day = list.first().and_then(|s| slots.get(&s.section_id)).copied().unwrap_or(0);
    list.push(Section {
        section_id: id.clone(),
        course_code: code.to_string(),
        course_title: list.first().map(|s| s.course_title.clone()).unwrap_or_default(),
        section_number: list.iter().map(|s| s.section_number).max().unwrap_or(0) + 1,
        faculty: Some(format!("Planning:{id}")),
        capacity: sections::SPLIT_SECTION_CAP,
        enrolled_students: Vec::new(),
        programs: Vec::new(),
    });
    slots.insert(id.clone(), day);
    entry.sections_created.push(id);
    list.len() - 1
}

/// Levels a course by moving as few students as possible off the fullest sections.
/// Returns each moved register number with its new section.
fn equalize(list: &mut [Section]) -> Vec<(String, String)> {
    let total: usize = list.iter().map(|s| s.enrolled_students.len()).sum();
    let target = total.div_ceil(list.len().max(1));
    let mut moves = Vec::new();
    loop {
        let donor = (0..list.len())
            .filter(|&i| list[i].enrolled_students.len() > target)
            .max_by_key(|&i| list[i].enrolled_students.len());
        let receiver = (0..list.len())
            .filter(|&i| list[i].enrolled_students.len() < target.min(list[i].capacity))
            .min_by_key(|&i| list[i].enrolled_students.len());
        let (Some(from), Some(to)) = (donor, receiver) else { return moves };
        let Some(register) = list[from].enrolled_students.pop() else { return moves };
        list[to].enrolled_students.push(register.clone());
        moves.push((register, list[to].section_id.clone()));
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
    choices: &LateChoices,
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
    entry.inputs.insert("on_full".into(), json!(choices.on_full));
    for (code, &strategy) in &choices.full {
        entry.decisions.push(json!({ "subject": code, "choice": "when-full", "detail": strategy }));
    }

    let mut new_course_rows: BTreeMap<String, Vec<EnrollmentRow>> = BTreeMap::new();
    let mut to_equalize: BTreeSet<String> = BTreeSet::new();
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

        let choice = choices.clashes.get(&row.register_number);
        let parked = choice == Some(&ClashChoice::Park);
        let Some(list) = next.course_sections.get_mut(&row.course_code) else {
            if parked {
                entry.parked.push(json!({
                    "register_number": row.register_number,
                    "course_code": row.course_code,
                    "reason": "Student parked",
                }));
                next.late_enrollments.push(LateRecord {
                    register_number: row.register_number.clone(),
                    course_code: row.course_code.clone(),
                    batch,
                    section_id: None,
                });
            } else {
                new_course_rows.entry(row.course_code.clone()).or_default().push(row.clone());
            }
            continue;
        };
        let on_full = choices.full.get(&row.course_code).copied().unwrap_or(choices.on_full);
        let skipped = matches!(choice, Some(ClashChoice::Unseat { courses }) if courses.contains(&row.course_code));
        let open = (0..list.len())
            .filter(|&i| list[i].enrolled_students.len() < list[i].capacity)
            .min_by_key(|&i| list[i].enrolled_students.len());
        let target = match (open, on_full) {
            _ if parked || skipped => None,
            (Some(i), _) => Some(i),
            (None, OnFull::Fit) => (0..list.len()).min_by_key(|&i| list[i].enrolled_students.len()),
            (None, OnFull::Park) => None,
            (None, OnFull::Buffer) => Some(
                (0..list.len())
                    .filter(|&i| list[i].enrolled_students.len() < list[i].capacity + BUFFER)
                    .min_by_key(|&i| list[i].enrolled_students.len())
                    .unwrap_or_else(|| open_section(list, &row.course_code, &mut next.slot_assignments, &mut entry)),
            ),
            (None, OnFull::NewSection | OnFull::Equalize) => {
                if on_full == OnFull::Equalize {
                    to_equalize.insert(row.course_code.clone());
                }
                Some(open_section(list, &row.course_code, &mut next.slot_assignments, &mut entry))
            }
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
                "reason": match () {
                    _ if parked => "Student parked",
                    _ if skipped => "Left unseated to avoid a clash",
                    _ => "All sections are full",
                },
            }));
        }
        next.late_enrollments.push(LateRecord {
            register_number: row.register_number.clone(),
            course_code: row.course_code.clone(),
            batch,
            section_id,
        });
    }

    for code in to_equalize {
        let Some(list) = next.course_sections.get_mut(&code) else { continue };
        for (register, section_id) in equalize(list) {
            entry.students_moved_between_sections += 1;
            for late in &mut next.late_enrollments {
                if late.register_number == register && late.course_code == code {
                    late.section_id = Some(section_id.clone());
                }
            }
        }
        for section in list {
            sections::refresh_programs(section, &next.students);
        }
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
