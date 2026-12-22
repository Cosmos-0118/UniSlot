//! Read-only projection of a snapshot for the UI and the Excel exports.

use crate::domain::{course_domain, nomenclature, Snapshot, DAY_NAMES};
use crate::solver::{audit, kernel, Proof};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};

#[derive(Serialize, Clone, Debug)]
pub struct Metrics {
    pub students: usize,
    pub courses: usize,
    pub sections: usize,
    pub registrations: usize,
    pub red_students: usize,
    pub unavoidable_red: usize,
    pub clash_weight: u64,
    pub day_loads: [u64; 6],
}

#[derive(Serialize, Clone, Debug)]
pub struct ScheduleRow {
    pub section_id: String,
    pub course_code: String,
    pub course_title: String,
    pub section_number: u32,
    pub split: bool,
    pub day: u8,
    pub lane: u32,
    pub students: usize,
    pub faculty: String,
    pub programs: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct ClashDay {
    pub day: u8,
    pub courses: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct ClashStudent {
    pub register_number: String,
    pub name: String,
    pub program: String,
    pub courses: Vec<String>,
    pub clashes: Vec<ClashDay>,
    /// True when no timetable under the current Saturday policy could avoid it.
    pub unavoidable: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct CoursePair {
    pub a: String,
    pub b: String,
    pub day: u8,
    pub students: usize,
}

#[derive(Serialize, Clone, Debug)]
pub struct StudentCourse {
    pub code: String,
    pub title: String,
    /// Section the student sits in; empty when the registration is parked.
    pub section_id: String,
    pub day: Option<u8>,
    pub clash: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct StudentView {
    pub register_number: String,
    pub name: String,
    pub program: String,
    pub email: Option<String>,
    pub courses: Vec<StudentCourse>,
    pub red: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct CourseView {
    pub code: String,
    pub title: String,
    pub students: usize,
}

#[derive(Serialize, Clone, Debug)]
pub struct WorkspaceView {
    pub source_name: String,
    pub allow_saturday: bool,
    pub saturday_extras: Vec<String>,
    pub saturday_open: bool,
    pub metrics: Metrics,
    pub proof: Proof,
    pub has_proof: bool,
    pub schedule: Vec<ScheduleRow>,
    pub clashes: Vec<ClashStudent>,
    pub course_pairs: Vec<CoursePair>,
    pub students: Vec<StudentView>,
    pub courses: Vec<CourseView>,
    pub hard_violations: Vec<String>,
    pub run_log: Vec<crate::domain::RunLogEntry>,
    pub undo_depth: usize,
    /// The History version on screen; filled in by the app, which owns the history.
    pub active_history_id: Option<String>,
    pub active_version: Option<u32>,
    pub active_name: Option<String>,
}

pub fn proof_of(snapshot: &Snapshot) -> (Proof, bool) {
    let levels = snapshot.proven_levels.clone().unwrap_or_default();
    let has = |name: &str| levels.iter().any(|l| l == name);
    let proof = Proof {
        red_proven: has("red_students"),
        clash_proven: has("clash_weight"),
        balance_proven: has("balance"),
        red_bound: snapshot.red_bound.unwrap_or(0),
        clash_bound: snapshot.clash_bound.unwrap_or(0),
    };
    (proof, snapshot.red_bound.is_some() || snapshot.proven_levels.is_some())
}

/// Parallel lane numbers per weekday; existing numbers are kept and new sections appended.
pub fn lanes(snapshot: &Snapshot) -> HashMap<String, u32> {
    let mut by_day: BTreeMap<u32, Vec<(u32, &str, u32, &str)>> = BTreeMap::new();
    for sections in snapshot.course_sections.values() {
        for s in sections {
            let day = snapshot.slot_assignments.get(&s.section_id).copied().unwrap_or(0);
            let previous = snapshot.section_lanes.get(&s.section_id).copied().unwrap_or(u32::MAX);
            by_day.entry(day).or_default().push((previous, &s.course_code, s.section_number, &s.section_id));
        }
    }
    let mut out = HashMap::new();
    for list in by_day.values_mut() {
        list.sort();
        let mut used: Vec<u32> = Vec::new();
        for &(previous, _, _, id) in list.iter() {
            let lane = if previous != u32::MAX && !used.contains(&previous) {
                previous
            } else {
                list.iter()
                    .map(|e| e.0)
                    .filter(|&l| l != u32::MAX)
                    .chain(used.iter().copied())
                    .max()
                    .unwrap_or(0)
                    + 1
            };
            used.push(lane);
            out.insert(id.to_string(), lane);
        }
    }
    out
}

pub fn build(snapshot: &Snapshot, undo_depth: usize) -> WorkspaceView {
    let allow_saturday = snapshot.allow_saturday();
    let extras = snapshot.saturday_extras();
    let audit = audit::audit(snapshot, &BTreeMap::new());
    let course_days = snapshot.course_days();
    let lane_of = lanes(snapshot);

    let mut schedule: Vec<ScheduleRow> = snapshot
        .course_sections
        .values()
        .flat_map(|sections| {
            sections.iter().map(|s| ScheduleRow {
                section_id: s.section_id.clone(),
                course_code: s.course_code.clone(),
                course_title: s.course_title.clone(),
                section_number: s.section_number,
                split: sections.len() > 1,
                day: snapshot.slot_assignments.get(&s.section_id).copied().unwrap_or(0).min(5) as u8,
                lane: lane_of.get(&s.section_id).copied().unwrap_or(0),
                students: s.enrolled_students.len(),
                faculty: s.faculty.clone().unwrap_or_default(),
                programs: nomenclature::format_programs(&s.programs),
            })
        })
        .collect();
    schedule.sort_by_key(|r| (r.day, r.lane));

    let domain_of: HashMap<&str, u8> = snapshot
        .course_sections
        .keys()
        .map(|c| (c.as_str(), course_domain(c, allow_saturday, &extras)))
        .collect();
    let unavoidable = |courses: &[String]| {
        let domains: Vec<u8> = courses.iter().filter_map(|c| domain_of.get(c.as_str()).copied()).collect();
        !kernel::has_distinct_days(&(0..domains.len()).collect::<Vec<_>>(), &domains)
    };

    let mut pairs: BTreeMap<(String, String, u8), usize> = BTreeMap::new();
    let clashes: Vec<ClashStudent> = audit
        .red
        .iter()
        .filter_map(|red| {
            let student = snapshot.students.get(&red.register_number)?;
            for clash in &red.clashes {
                for (i, a) in clash.courses.iter().enumerate() {
                    for b in &clash.courses[i + 1..] {
                        *pairs.entry((a.clone(), b.clone(), clash.day)).or_insert(0) += 1;
                    }
                }
            }
            Some(ClashStudent {
                register_number: student.register_number.clone(),
                name: student.name.clone(),
                program: student.program.clone(),
                courses: student.enrolled_courses.clone(),
                clashes: red.clashes.iter().map(|c| ClashDay { day: c.day, courses: c.courses.clone() }).collect(),
                unavoidable: unavoidable(&student.enrolled_courses),
            })
        })
        .collect();
    let mut course_pairs: Vec<CoursePair> =
        pairs.into_iter().map(|((a, b, day), students)| CoursePair { a, b, day, students }).collect();
    course_pairs.sort_by(|x, y| y.students.cmp(&x.students).then_with(|| (&x.a, &x.b).cmp(&(&y.a, &y.b))));

    let mut seat: HashMap<(&str, &str), &str> = HashMap::new();
    for (code, sections) in &snapshot.course_sections {
        for s in sections {
            for register in &s.enrolled_students {
                seat.insert((register.as_str(), code.as_str()), s.section_id.as_str());
            }
        }
    }
    let unseated = snapshot.unseated();
    let students: Vec<StudentView> = snapshot
        .students
        .values()
        .map(|student| {
            let mut per_day = [0u32; 6];
            let attends = |code: &str| !unseated.contains(&(student.register_number.as_str(), code));
            for code in student.enrolled_courses.iter().filter(|c| attends(c)) {
                if let Some(&d) = course_days.get(code) {
                    per_day[d.min(5) as usize] += 1;
                }
            }
            let courses = student
                .enrolled_courses
                .iter()
                .map(|code| {
                    let day = course_days.get(code).copied();
                    StudentCourse {
                        code: code.clone(),
                        title: snapshot.course_title(code),
                        section_id: seat
                            .get(&(student.register_number.as_str(), code.as_str()))
                            .map(|s| s.to_string())
                            .unwrap_or_default(),
                        day,
                        clash: attends(code) && day.is_some_and(|d| per_day[d.min(5) as usize] > 1),
                    }
                })
                .collect();
            StudentView {
                register_number: student.register_number.clone(),
                name: student.name.clone(),
                program: student.program.clone(),
                email: student.email.clone(),
                courses,
                red: per_day.iter().any(|&n| n > 1),
            }
        })
        .collect();

    let mut courses: Vec<CourseView> = snapshot
        .course_sections
        .iter()
        .map(|(code, sections)| CourseView {
            code: code.clone(),
            title: snapshot.course_title(code),
            students: sections.iter().map(|s| s.enrolled_students.len()).sum(),
        })
        .collect();
    courses.sort_by(|a, b| a.code.cmp(&b.code));

    let (proof, has_proof) = proof_of(snapshot);
    WorkspaceView {
        source_name: snapshot.source.as_ref().map(|s| s.file_name.clone()).unwrap_or_default(),
        allow_saturday,
        saturday_open: allow_saturday || !extras.is_empty() || audit.loads[5] > 0,
        saturday_extras: extras,
        metrics: Metrics {
            students: snapshot.students.len(),
            courses: snapshot.course_sections.len(),
            sections: schedule.len(),
            registrations: snapshot.enrollment_rows.len(),
            red_students: clashes.len(),
            unavoidable_red: clashes.iter().filter(|c| c.unavoidable).count(),
            clash_weight: audit.clash_weight,
            day_loads: audit.loads,
        },
        proof,
        has_proof,
        schedule,
        clashes,
        course_pairs,
        students,
        courses,
        hard_violations: audit.violations,
        run_log: snapshot.run_log.clone(),
        undo_depth,
        active_history_id: None,
        active_version: None,
        active_name: None,
    }
}

pub fn day_name(day: u8) -> &'static str {
    DAY_NAMES[usize::from(day.min(5))]
}
