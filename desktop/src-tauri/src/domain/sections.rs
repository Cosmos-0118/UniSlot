//! Capacity splitting, per-section faculty and student sectioning (mirrors the CLI rules).

use super::{EnrollmentRow, Section, Student};
use indexmap::IndexMap;
use std::collections::{BTreeSet, HashMap, HashSet};

pub const SINGLE_SECTION_MAX: usize = 64;
pub const SPLIT_SECTION_CAP: usize = 60;

pub struct CourseInfo {
    pub title: String,
    pub faculty: Option<String>,
    pub enrollment: usize,
}

/// Canonical students and courses, both in first-appearance order.
pub fn canonical(rows: &[EnrollmentRow]) -> (IndexMap<String, Student>, IndexMap<String, CourseInfo>) {
    let mut students: IndexMap<String, Student> = IndexMap::new();
    let mut courses: IndexMap<String, CourseInfo> = IndexMap::new();
    let mut seen: HashSet<(&str, &str)> = HashSet::new();
    for row in rows {
        let student = students.entry(row.register_number.clone()).or_insert_with(|| Student {
            register_number: row.register_number.clone(),
            name: row.student_name.clone(),
            program: row.program.clone(),
            email: row.email_id.clone(),
            mobile: row.mobile_number.clone(),
            enrolled_courses: Vec::new(),
        });
        let course = courses.entry(row.course_code.clone()).or_insert_with(|| CourseInfo {
            title: row.course_title.clone(),
            faculty: None,
            enrollment: 0,
        });
        if course.faculty.is_none() {
            course.faculty = row
                .faculty
                .as_deref()
                .map(str::trim)
                .filter(|f| !f.is_empty() && !super::is_placeholder_faculty(f))
                .map(str::to_string);
        }
        if seen.insert((row.register_number.as_str(), row.course_code.as_str())) {
            student.enrolled_courses.push(row.course_code.clone());
            course.enrollment += 1;
        }
    }
    (students, courses)
}

/// Enrollment <= 64 keeps one section; larger courses split into `ceil(n / 60)` sections of 60.
pub fn split_course(code: &str, title: &str, enrollment: usize) -> Vec<Section> {
    let (count, capacity) = if enrollment <= SINGLE_SECTION_MAX {
        (1, SINGLE_SECTION_MAX)
    } else {
        (enrollment.div_ceil(SPLIT_SECTION_CAP), SPLIT_SECTION_CAP)
    };
    (0..count)
        .map(|i| Section {
            section_id: if count > 1 { format!("{code}_S{}", i + 1) } else { code.to_string() },
            course_code: code.to_string(),
            course_title: title.to_string(),
            section_number: i as u32 + 1,
            faculty: None,
            capacity,
            enrolled_students: Vec::new(),
            programs: Vec::new(),
        })
        .collect()
}

/// The named instructor keeps one split; every other split gets its own `Planning:` placeholder.
/// Section-level assignments already present are preserved.
pub fn assign_faculty(sections: &mut [Section], base: Option<&str>) {
    let base = base.map(str::trim).filter(|b| !b.is_empty());
    let has = |s: &Section| s.faculty.as_deref().is_some_and(|f| !f.trim().is_empty());
    if sections.len() == 1 {
        if !has(&sections[0]) {
            let section = &mut sections[0];
            section.faculty = Some(base.map_or_else(|| format!("Planning:{}", section.section_id), str::to_string));
        }
        return;
    }
    if let Some(base) = base {
        if !sections.iter().any(|s| s.faculty.as_deref().map(str::trim) == Some(base)) {
            let target = sections
                .iter()
                .position(|s| !has(s))
                .or_else(|| {
                    sections
                        .iter()
                        .position(|s| s.faculty.as_deref().is_some_and(super::is_placeholder_faculty))
                });
            if let Some(i) = target {
                sections[i].faculty = Some(base.to_string());
            }
        }
    }
    for section in sections.iter_mut() {
        if !has(section) {
            section.faculty = Some(format!("Planning:{}", section.section_id));
        }
    }
}

/// Puts every enrolled student into exactly one section: balance load first, then program cohesion.
pub fn assign_students(
    students: &IndexMap<String, Student>,
    course_sections: &mut IndexMap<String, Vec<Section>>,
    rows: &[EnrollmentRow],
) -> Result<(), String> {
    let mut row_program: HashMap<(&str, &str), BTreeSet<&str>> = HashMap::new();
    for row in rows {
        let program = row.program.trim();
        if !program.is_empty() {
            row_program
                .entry((row.course_code.as_str(), row.register_number.as_str()))
                .or_default()
                .insert(program);
        }
    }
    let mut roster: HashMap<&str, Vec<&Student>> = HashMap::new();
    for student in students.values() {
        for code in &student.enrolled_courses {
            roster.entry(code.as_str()).or_default().push(student);
        }
    }

    for (code, sections) in course_sections.iter_mut() {
        let mut members: Vec<(&str, String)> = roster
            .get(code.as_str())
            .map(|list| {
                list.iter()
                    .map(|s| {
                        let program = row_program
                            .get(&(code.as_str(), s.register_number.as_str()))
                            .and_then(|p| p.iter().next().copied())
                            .unwrap_or(if s.program.trim().is_empty() { "Unknown" } else { s.program.trim() });
                        (s.register_number.as_str(), program.to_string())
                    })
                    .collect()
            })
            .unwrap_or_default();
        members.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(b.0)));

        let capacity: usize = sections.iter().map(|s| s.capacity).sum();
        if members.len() > capacity {
            return Err(format!(
                "Course {code}: {} students exceed the total section capacity of {capacity}.",
                members.len()
            ));
        }
        let mut counts: Vec<HashMap<String, usize>> = vec![HashMap::new(); sections.len()];
        sections.iter_mut().for_each(|s| s.enrolled_students.clear());
        for (register, program) in members {
            let best = (0..sections.len())
                .filter(|&i| sections[i].enrolled_students.len() < sections[i].capacity)
                .min_by_key(|&i| {
                    let in_program = counts[i].get(&program).copied().unwrap_or(0);
                    (sections[i].enrolled_students.len(), usize::MAX - in_program, i)
                })
                .ok_or_else(|| format!("Course {code}: section capacity exhausted."))?;
            sections[best].enrolled_students.push(register.to_string());
            *counts[best].entry(program).or_insert(0) += 1;
        }
        for (i, section) in sections.iter_mut().enumerate() {
            section.programs = counts[i].keys().cloned().collect();
            section.programs.sort();
        }
    }
    Ok(())
}

/// Rebuilds a section's program list after its roster changed.
pub fn refresh_programs(section: &mut Section, students: &IndexMap<String, Student>) {
    let programs: BTreeSet<String> = section
        .enrolled_students
        .iter()
        .filter_map(|r| students.get(r))
        .map(|s| s.program.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();
    section.programs = programs.into_iter().collect();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capacity_splits_follow_the_64_and_60_rules() {
        let ids = |n| split_course("C", "t", n).iter().map(|s| (s.section_id.clone(), s.capacity)).collect::<Vec<_>>();
        assert_eq!(ids(1), vec![("C".to_string(), 64)]);
        assert_eq!(ids(64), vec![("C".to_string(), 64)]);
        assert_eq!(ids(65), vec![("C_S1".to_string(), 60), ("C_S2".to_string(), 60)]);
        assert_eq!(ids(121).len(), 3);
    }

    #[test]
    fn split_sections_get_distinct_faculty() {
        let mut sections = split_course("C", "t", 150);
        assign_faculty(&mut sections, Some("Dr A"));
        let names: Vec<_> = sections.iter().map(|s| s.faculty.clone().unwrap()).collect();
        assert_eq!(names, vec!["Dr A", "Planning:C_S2", "Planning:C_S3"]);
    }

    #[test]
    fn students_are_balanced_across_sections() {
        let rows: Vec<EnrollmentRow> = (0..100)
            .map(|i| EnrollmentRow {
                program: if i % 2 == 0 { "A" } else { "B" }.into(),
                register_number: format!("R{i:03}"),
                student_name: "n".into(),
                course_code: "C".into(),
                course_title: "t".into(),
                ..Default::default()
            })
            .collect();
        let (students, _) = canonical(&rows);
        let mut map = IndexMap::from([("C".to_string(), split_course("C", "t", 100))]);
        assign_students(&students, &mut map, &rows).unwrap();
        assert_eq!(map["C"][0].enrolled_students.len(), 50);
        assert_eq!(map["C"][1].enrolled_students.len(), 50);
    }
}
