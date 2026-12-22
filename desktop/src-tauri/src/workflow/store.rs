//! Opening saved runs and writing the export pack.

use super::view::{self, WorkspaceView};
use crate::domain::{Snapshot, SLOT_MODEL};
use crate::excel;
use crate::excel::reader::clean_course_code;
use std::collections::BTreeSet;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// Slots per weekday in runs saved before weekdays replaced intra-day bands.
const LEGACY_BANDS_PER_DAY: u32 = 11;

pub const EXPORT_FILES: [&str; 6] =
    ["schedule.xlsx", "clash-report.xlsx", "course-emails.xlsx", "name-list.xlsx", "snapshot.json", "summary.json"];

/// Accepts a UniSlot output folder or its `snapshot.json`.
pub fn load(path: &Path) -> Result<Snapshot, String> {
    let file = if path.is_dir() { path.join("snapshot.json") } else { path.to_path_buf() };
    let text = std::fs::read_to_string(&file)
        .map_err(|e| format!("Could not open {}: {e}", file.display()))?;
    let mut snapshot: Snapshot = serde_json::from_str(&text)
        .map_err(|e| format!("This is not a UniSlot snapshot ({}): {e}", file.display()))?;
    if snapshot.course_sections.is_empty() || snapshot.slot_assignments.is_empty() {
        return Err("This snapshot has no timetable in it.".into());
    }
    if snapshot.slot_model.as_deref() != Some(SLOT_MODEL) {
        for slot in snapshot.slot_assignments.values_mut() {
            *slot = (*slot / LEGACY_BANDS_PER_DAY).min(5);
        }
        snapshot.slot_model = Some(SLOT_MODEL.into());
    }
    // Older folders keep proof information only in summary.json.
    if snapshot.red_bound.is_none() {
        let summary = file.with_file_name("summary.json");
        if let Some(summary) = std::fs::read_to_string(summary).ok().and_then(|t| serde_json::from_str(&t).ok()) {
            import_proof(&mut snapshot, &summary);
        }
    }
    Ok(snapshot)
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct SummaryProof {
    proven_optimal: Option<bool>,
    proven_levels: Option<Vec<String>>,
    red_bound: Option<u64>,
    red_gap: Option<u64>,
    clash_bound: Option<u64>,
    clash_gap: Option<u64>,
}

fn import_proof(snapshot: &mut Snapshot, summary: &Value) {
    let p = SummaryProof::deserialize(summary).unwrap_or_default();
    snapshot.proven_optimal = p.proven_optimal;
    snapshot.proven_levels = p.proven_levels;
    snapshot.red_bound = p.red_bound;
    snapshot.red_gap = p.red_gap;
    snapshot.clash_bound = p.clash_bound;
    snapshot.clash_gap = p.clash_gap;
}

fn summary(snapshot: &Snapshot, view: &WorkspaceView) -> Value {
    let proof = &view.proof;
    let status = if proof.red_proven && proof.clash_proven { "OPTIMAL" } else { "FEASIBLE" };
    let unislot = snapshot.extra.get("unislot");
    json!({
        "status": status,
        "objective_policy": snapshot.objective_policy,
        "proven_optimal": snapshot.proven_optimal.unwrap_or(false),
        "proven_levels": snapshot.proven_levels.clone().unwrap_or_default(),
        "red_students": view.metrics.red_students,
        "clash_weight": view.metrics.clash_weight,
        "red_bound": snapshot.red_bound,
        "red_gap": snapshot.red_gap,
        "clash_bound": snapshot.clash_bound,
        "clash_gap": snapshot.clash_gap,
        "hard_constraints_ok": view.hard_violations.is_empty(),
        "hard_constraint_violations": view.hard_violations,
        "solver_used": unislot.and_then(|u| u.get("engine")),
        "solver_time_seconds": unislot.and_then(|u| u.get("solver_time_seconds")),
        "seed": snapshot.extra.get("seed"),
        "allow_saturday_for_math": view.allow_saturday,
        "saturday_extra_course_codes": view.saturday_extras,
        "day_loads": view.metrics.day_loads,
        "students": view.metrics.students,
        "courses": view.metrics.courses,
        "sections": view.metrics.sections,
        "registrations": view.metrics.registrations,
    })
}

/// Writes the chosen files (all of `EXPORT_FILES` when `files` is empty) into `folder`.
pub fn export(snapshot: &Snapshot, folder: &Path, files: &[String]) -> Result<Vec<PathBuf>, String> {
    let chosen: Vec<&str> = EXPORT_FILES
        .iter()
        .copied()
        .filter(|f| files.is_empty() || files.iter().any(|x| x == f))
        .collect();
    if chosen.is_empty() {
        return Err("Choose at least one file to export.".into());
    }
    std::fs::create_dir_all(folder).map_err(|e| format!("Could not create {}: {e}", folder.display()))?;
    let view = view::build(snapshot, 0);
    let mut written = Vec::new();
    for name in chosen {
        let path = folder.join(name);
        let failed = |e: &dyn std::fmt::Display| {
            format!("Could not write {name}: {e}. Close it if it is open in Excel and try again.")
        };
        let workbook = match name {
            "schedule.xlsx" => Some(excel::schedule::build(snapshot, &view)),
            "clash-report.xlsx" => Some(excel::clash::build(&view)),
            "course-emails.xlsx" => Some(excel::course_emails(snapshot)),
            "name-list.xlsx" => Some(excel::name_list(&snapshot.enrollment_rows)),
            _ => None,
        };
        match workbook {
            Some(book) => book.and_then(|mut b| b.save(&path)).map_err(|e| failed(&e))?,
            None => {
                let text = if name == "snapshot.json" {
                    serde_json::to_string(snapshot)
                } else {
                    serde_json::to_string_pretty(&summary(snapshot, &view))
                }
                .map_err(|e| failed(&e))?;
                std::fs::write(&path, text).map_err(|e| failed(&e))?;
            }
        }
        written.push(path);
    }
    Ok(written)
}

/// Writes `schedule-filtered.xlsx` holding only the given courses.
pub fn export_courses(snapshot: &Snapshot, folder: &Path, codes: &[String]) -> Result<PathBuf, String> {
    let wanted: BTreeSet<String> = codes.iter().map(|c| clean_course_code(c)).filter(|c| !c.is_empty()).collect();
    if wanted.is_empty() {
        return Err("Enter at least one course code.".into());
    }
    let missing: Vec<&str> =
        wanted.iter().filter(|c| !snapshot.course_sections.contains_key(*c)).map(String::as_str).collect();
    if !missing.is_empty() {
        return Err(format!("Not on this timetable: {}.", missing.join(", ")));
    }
    let mut view = view::build(snapshot, 0);
    view.schedule.retain(|r| wanted.contains(&r.course_code));
    view.students.iter_mut().for_each(|s| s.courses.retain(|c| wanted.contains(&c.code)));
    view.students.retain(|s| !s.courses.is_empty());
    std::fs::create_dir_all(folder).map_err(|e| format!("Could not create {}: {e}", folder.display()))?;
    let path = folder.join("schedule-filtered.xlsx");
    excel::schedule::build_filtered(snapshot, &view)
        .and_then(|mut b| b.save(&path))
        .map_err(|e| format!("Could not write schedule-filtered.xlsx: {e}. Close it if it is open in Excel and try again."))?;
    Ok(path)
}

/// `Documents/UniSlot/<workbook name>-<timestamp>`, matching the CLI's output folders.
pub fn default_folder(documents: &Path, snapshot: &Snapshot) -> PathBuf {
    let stem = snapshot
        .source
        .as_ref()
        .and_then(|s| Path::new(&s.file_name).file_stem())
        .map(|s| s.to_string_lossy().chars().take(80).collect::<String>())
        .unwrap_or_else(|| "timetable".into());
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    documents.join("UniSlot").join(format!("{}-{stamp}", stem.trim()))
}
