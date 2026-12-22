//! First solve of a workbook, and rectification (re-solve keeping published weekdays).

use super::history;
use super::schedule::{schedule, SolveContext, SolveReport};
use crate::domain::{
    normalize_codes, sections, EnrollmentRow, RunLogEntry, Section, Snapshot, SnapshotSource,
};
use crate::excel::reader::ParsedWorkbook;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Settings {
    pub allow_saturday_for_math: bool,
    pub saturday_extra_course_codes: Vec<String>,
}

/// Builds students, split sections, faculty and seating from rows. No weekdays yet.
/// Section-level faculty from `previous` is kept where the section id survives.
pub fn section_rows(rows: &[EnrollmentRow], previous: Option<&Snapshot>) -> Result<Snapshot, String> {
    let (students, courses) = sections::canonical(rows);
    let old_faculty: HashMap<&str, &str> = previous
        .iter()
        .flat_map(|p| p.course_sections.values().flatten())
        .filter_map(|s| Some((s.section_id.as_str(), s.faculty.as_deref()?)))
        .collect();

    let mut course_sections: IndexMap<String, Vec<Section>> = courses
        .iter()
        .map(|(code, info)| {
            let mut list = sections::split_course(code, &info.title, info.enrollment);
            for section in &mut list {
                section.faculty = old_faculty
                    .get(section.section_id.as_str())
                    .filter(|f| !crate::domain::is_placeholder_faculty(f))
                    // A name in the new sheet wins over what the previous run had.
                    .filter(|_| info.faculty.is_none())
                    .map(|f| f.to_string());
            }
            sections::assign_faculty(&mut list, info.faculty.as_deref());
            (code.clone(), list)
        })
        .collect();
    sections::assign_students(&students, &mut course_sections, rows)?;

    Ok(Snapshot { students, course_sections, enrollment_rows: rows.to_vec(), ..Snapshot::default() })
}

fn solve_entry(mode: &str, report: &SolveReport, seed: u64, rows: usize, file: &str) -> RunLogEntry {
    let mut inputs = serde_json::Map::new();
    let key = if mode == "rectify" { "rectified" } else { "enrollment" };
    inputs.insert(key.into(), file.into());
    RunLogEntry {
        mode: mode.into(),
        inputs,
        seed: Some(seed),
        solver_status: Some(if report.proof.red_proven { "OPTIMAL" } else { "FEASIBLE" }.into()),
        registrations_added: rows,
        ..RunLogEntry::default()
    }
}

pub fn solve_new(
    parsed: &ParsedWorkbook,
    settings: &Settings,
    ctx: &SolveContext,
) -> Result<(Snapshot, SolveReport), String> {
    if !parsed.report.ok {
        return Err(parsed.report.blocking_message());
    }
    let mut snapshot = section_rows(&parsed.rows, None)?;
    snapshot.source = Some(parsed.source.clone());
    snapshot.allow_saturday_for_math = Some(settings.allow_saturday_for_math);
    snapshot.saturday_extra_course_codes = Some(normalize_codes(&settings.saturday_extra_course_codes));

    let report = schedule(&mut snapshot, &BTreeMap::new(), ctx)?;
    let entry = solve_entry("solve", &report, ctx.options.seed, parsed.rows.len(), &parsed.source.file_name);
    history::record(None, &mut snapshot, entry);
    Ok((snapshot, report))
}

#[derive(Serialize, Clone, Debug)]
pub struct ChangePreview {
    pub added_registrations: usize,
    pub dropped_registrations: usize,
    pub changed_students: usize,
    pub new_students: usize,
    pub removed_students: usize,
    pub new_courses: Vec<String>,
    pub removed_courses: Vec<String>,
    pub locked_courses: usize,
    pub source: SnapshotSource,
}

pub fn rectify_preview(old: &Snapshot, parsed: &ParsedWorkbook) -> ChangePreview {
    let keys = |rows: &[EnrollmentRow]| -> BTreeSet<(String, String)> {
        rows.iter().map(|r| (r.register_number.clone(), r.course_code.clone())).collect()
    };
    let before = keys(&old.enrollment_rows);
    let after = keys(&parsed.rows);
    let added: Vec<_> = after.difference(&before).collect();
    let dropped: Vec<_> = before.difference(&after).collect();
    let students = |set: &BTreeSet<(String, String)>| -> BTreeSet<String> { set.iter().map(|k| k.0.clone()).collect() };
    let courses = |set: &BTreeSet<(String, String)>| -> BTreeSet<String> { set.iter().map(|k| k.1.clone()).collect() };
    let changed: BTreeSet<&String> = added.iter().chain(&dropped).map(|k| &k.0).collect();
    ChangePreview {
        added_registrations: added.len(),
        dropped_registrations: dropped.len(),
        changed_students: changed.len(),
        new_students: students(&after).difference(&students(&before)).count(),
        removed_students: students(&before).difference(&students(&after)).count(),
        new_courses: courses(&after).difference(&courses(&before)).cloned().collect(),
        removed_courses: courses(&before).difference(&courses(&after)).cloned().collect(),
        locked_courses: courses(&before).intersection(&courses(&after)).count(),
        source: parsed.source.clone(),
    }
}

/// Re-solves an updated workbook: courses that already had a weekday keep it.
pub fn rectify(old: &Snapshot, parsed: &ParsedWorkbook, ctx: &SolveContext) -> Result<(Snapshot, SolveReport), String> {
    if !parsed.report.ok {
        return Err(parsed.report.blocking_message());
    }
    let mut next = section_rows(&parsed.rows, Some(old))?;
    next.source = old.source.clone();
    next.allow_saturday_for_math = Some(old.allow_saturday());
    next.saturday_extra_course_codes = Some(old.saturday_extras());
    next.run_log = old.run_log.clone();
    next.clash_provenance = old.clash_provenance.clone();
    next.section_lanes = old.section_lanes.clone();
    next.extra = old.extra.clone();

    let pins: BTreeMap<String, u8> = old
        .course_days()
        .into_iter()
        .filter(|(code, _)| next.course_sections.contains_key(code))
        .collect();
    let report = schedule(&mut next, &pins, ctx)?;
    let preview = rectify_preview(old, parsed);
    let mut entry =
        solve_entry("rectify", &report, ctx.options.seed, preview.added_registrations, &parsed.source.file_name);
    entry.notes.push(format!(
        "{} registration(s) added, {} dropped; {} course day(s) kept.",
        preview.added_registrations,
        preview.dropped_registrations,
        pins.len()
    ));
    history::record(Some(old), &mut next, entry);
    Ok((next, report))
}
