//! Stage 4b: independent ground-truth verifier. Works from the snapshot only and shares no
//! model or solver state with the optimiser.

use crate::domain::{course_domain, Snapshot, DAY_NAMES};
use std::collections::{BTreeMap, BTreeSet, HashMap};

#[derive(Debug, Default)]
pub struct DayClash {
    pub day: u8,
    pub courses: Vec<String>,
}

#[derive(Debug)]
pub struct RedStudent {
    pub register_number: String,
    pub clashes: Vec<DayClash>,
}

#[derive(Debug, Default)]
pub struct Audit {
    pub violations: Vec<String>,
    pub red: Vec<RedStudent>,
    pub clash_weight: u64,
    pub loads: [u64; 6],
}

/// Verifies every hard rule and recomputes RED students and clash weight from scratch.
/// `pins` maps course code to the weekday it was required to keep.
pub fn audit(snapshot: &Snapshot, pins: &BTreeMap<String, u8>) -> Audit {
    let mut out = Audit::default();
    let allow_saturday = snapshot.allow_saturday();
    let extras = snapshot.saturday_extras();
    let mut course_day: HashMap<&str, u8> = HashMap::new();
    let mut faculty_days: HashMap<(&str, u8), BTreeSet<&str>> = HashMap::new();
    // How many sections of each course list each student.
    let mut placements: HashMap<(&str, &str), usize> = HashMap::new();

    for (code, sections) in &snapshot.course_sections {
        let mut days = BTreeSet::new();
        let mut names = BTreeSet::new();
        for section in sections {
            let id = &section.section_id;
            let Some(&day) = snapshot.slot_assignments.get(id).filter(|&&d| d < 6) else {
                out.violations.push(format!("Section {id} has no weekday."));
                continue;
            };
            let day = day as u8;
            days.insert(day);
            out.loads[day as usize] += 1;
            if course_domain(code, allow_saturday, &extras) & (1 << day) == 0 {
                out.violations.push(format!("Section {id} is on {} which is not allowed for {code}.", DAY_NAMES[day as usize]));
            }
            if section.enrolled_students.len() > section.capacity && !waived(snapshot, id) {
                out.violations.push(format!(
                    "Section {id} has {} students for {} seats.",
                    section.enrolled_students.len(),
                    section.capacity
                ));
            }
            match section.faculty.as_deref().filter(|f| !f.trim().is_empty()) {
                Some(faculty) => {
                    if !names.insert(faculty) {
                        out.violations.push(format!("Course {code} has the same faculty on two sections."));
                    }
                    faculty_days.entry((faculty, day)).or_default().insert(code);
                }
                None => out.violations.push(format!("Section {id} has no faculty or placeholder.")),
            }
            for register in &section.enrolled_students {
                *placements.entry((register, code)).or_insert(0) += 1;
            }
        }
        if days.len() > 1 {
            out.violations.push(format!("Sections of {code} are not on the same weekday."));
        }
        if let Some(&day) = days.first() {
            course_day.insert(code, day);
            if pins.get(code).is_some_and(|&pinned| pinned != day) {
                out.violations.push(format!("Course {code} moved away from its locked weekday."));
            }
        }
    }

    for ((faculty, day), courses) in &faculty_days {
        if courses.len() > 1 {
            out.violations.push(format!(
                "Faculty {faculty} teaches {} on the same {}.",
                courses.iter().copied().collect::<Vec<_>>().join(" and "),
                DAY_NAMES[*day as usize]
            ));
        }
    }

    for (register, student) in &snapshot.students {
        let mut by_day: [Vec<&str>; 6] = Default::default();
        let courses: BTreeSet<&str> = student.enrolled_courses.iter().map(String::as_str).collect();
        for code in courses {
            let seated = placements.remove(&(register.as_str(), code)).unwrap_or(0);
            // A parked late registration is on the books but deliberately unseated.
            if seated != 1 && !parked(snapshot, register, code) {
                out.violations.push(format!("Student {register} is in {seated} sections of {code}."));
            }
            match course_day.get(code) {
                Some(&day) => by_day[day as usize].push(code),
                None => out.violations.push(format!("Course {code} has no timetable entry.")),
            }
        }
        let mut clashes = Vec::new();
        for (day, list) in by_day.iter().enumerate() {
            let n = list.len() as u64;
            out.clash_weight += n * n.saturating_sub(1) / 2;
            if n > 1 {
                clashes.push(DayClash { day: day as u8, courses: list.iter().map(|c| c.to_string()).collect() });
            }
        }
        if !clashes.is_empty() {
            out.red.push(RedStudent { register_number: register.clone(), clashes });
        }
    }
    for (register, code) in placements.keys() {
        out.violations.push(format!("Student {register} is seated in {code} without being enrolled."));
    }
    out.violations.sort();
    out
}

fn waived(snapshot: &Snapshot, section_id: &str) -> bool {
    snapshot.run_log.iter().any(|entry| {
        entry
            .capacity_waivers
            .iter()
            .any(|w| w.get("section_id").and_then(|v| v.as_str()) == Some(section_id))
    })
}

fn parked(snapshot: &Snapshot, register: &str, code: &str) -> bool {
    snapshot.run_log.iter().any(|entry| {
        entry.parked.iter().any(|p| {
            p.get("register_number").and_then(|v| v.as_str()) == Some(register)
                && p.get("course_code").and_then(|v| v.as_str()) == Some(code)
        })
    })
}
