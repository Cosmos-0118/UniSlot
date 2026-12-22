//! Turns a sectioned snapshot into a solver problem and writes the result back.

use super::view;
use crate::domain::{course_domain, is_placeholder_faculty, Snapshot, OBJECTIVE_POLICY, SCHEMA_VERSION, SLOT_MODEL};
use crate::solver::{self, audit, Group, KernelStats, Problem, Progress, Proof, SolveOptions};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::atomic::AtomicBool;

pub struct SolveContext<'a> {
    pub options: SolveOptions,
    pub on_progress: &'a dyn Fn(Progress),
    pub cancel: &'a AtomicBool,
}

#[derive(Serialize, Clone, Debug)]
pub struct SolveReport {
    pub engine: String,
    pub warning: Option<String>,
    pub proof: Proof,
    pub stats: KernelStats,
    pub seconds: f64,
    pub red_students: usize,
    pub clash_weight: u64,
    /// Courses whose weekday was locked, so the proof is relative to them.
    pub locked_courses: usize,
}

pub fn build_problem(snapshot: &Snapshot, pins: &BTreeMap<String, u8>) -> Problem {
    let allow_saturday = snapshot.allow_saturday();
    let extras = snapshot.saturday_extras();
    let codes: Vec<String> = snapshot.course_sections.keys().cloned().collect();
    let index: HashMap<&str, usize> = codes.iter().enumerate().map(|(i, c)| (c.as_str(), i)).collect();

    let domain = codes
        .iter()
        .map(|c| pins.get(c).map_or_else(|| course_domain(c, allow_saturday, &extras), |&d| 1u8 << d))
        .collect();
    let pinned = codes.iter().map(|c| pins.contains_key(c)).collect();
    let sections = snapshot.course_sections.values().map(|s| s.len() as u32).collect();

    let mut teaching: BTreeMap<&str, BTreeSet<usize>> = BTreeMap::new();
    for (i, list) in snapshot.course_sections.values().enumerate() {
        for faculty in list.iter().filter_map(|s| s.faculty.as_deref()) {
            let faculty = faculty.trim();
            if !faculty.is_empty() && !is_placeholder_faculty(faculty) {
                teaching.entry(faculty).or_default().insert(i);
            }
        }
    }
    let faculty = teaching.into_values().filter(|s| s.len() > 1).map(|s| s.into_iter().collect()).collect();

    let mut groups: BTreeMap<Vec<usize>, u64> = BTreeMap::new();
    let unseated = snapshot.unseated();
    for (register, student) in &snapshot.students {
        let courses: BTreeSet<usize> = student
            .enrolled_courses
            .iter()
            .filter(|c| !unseated.contains(&(register.as_str(), c.as_str())))
            .filter_map(|c| index.get(c.as_str()).copied())
            .collect();
        if courses.len() > 1 {
            *groups.entry(courses.into_iter().collect()).or_insert(0) += 1;
        }
    }
    let groups = groups.into_iter().map(|(courses, weight)| Group { courses, weight }).collect();

    Problem { codes, domain, pinned, sections, faculty, groups }
}

/// Assigns a weekday to every section. `pins` maps course code to a weekday that must be kept.
pub fn schedule(
    snapshot: &mut Snapshot,
    pins: &BTreeMap<String, u8>,
    ctx: &SolveContext,
) -> Result<SolveReport, String> {
    let problem = build_problem(snapshot, pins);
    let solution = solver::solve(&problem, &ctx.options, ctx.on_progress, ctx.cancel)?;

    snapshot.slot_assignments = snapshot
        .course_sections
        .values()
        .enumerate()
        .flat_map(|(i, list)| list.iter().map(move |s| (i, s)))
        .map(|(i, s)| (s.section_id.clone(), u32::from(solution.day[i])))
        .collect();

    let check = audit::audit(snapshot, pins);
    if !check.violations.is_empty() {
        let listed: Vec<&str> = check.violations.iter().take(5).map(String::as_str).collect();
        return Err(format!(
            "The timetable failed verification ({} problem(s)): {}",
            check.violations.len(),
            listed.join(" ")
        ));
    }
    let red = check.red.len() as u64;
    let proof = solution.proof.clone();
    if proof.red_bound > red || (proof.red_proven && proof.red_bound != red) {
        return Err("Verification disagrees with the solver's RED count.".into());
    }
    if proof.clash_proven && proof.clash_bound != check.clash_weight {
        return Err("Verification disagrees with the solver's clash weight.".into());
    }

    snapshot.objective_policy = Some(OBJECTIVE_POLICY.into());
    snapshot.schema_version = Some(SCHEMA_VERSION);
    snapshot.slot_model = Some(SLOT_MODEL.into());
    snapshot.set_extra_u64("seed", ctx.options.seed);
    snapshot.set_extra_u64("workers", ctx.options.workers as u64);
    snapshot.set_extra_u64("portfolio", 0);
    let lanes = view::lanes(snapshot);
    snapshot.section_lanes = snapshot
        .slot_assignments
        .keys()
        .map(|id| (id.clone(), lanes.get(id).copied().unwrap_or(0)))
        .collect();
    snapshot.extra.insert(
        "unislot".into(),
        serde_json::json!({
            "generator": concat!("UniSlot Desktop ", env!("CARGO_PKG_VERSION")),
            "engine": solution.engine,
            "solver_time_seconds": solution.seconds,
            "generated_at": crate::domain::now_iso(),
        }),
    );

    // Bounds proven with locked days are not global, so they are not persisted.
    if pins.is_empty() {
        let levels = [
            ("red_students", proof.red_proven),
            ("clash_weight", proof.clash_proven),
            ("balance", proof.balance_proven),
        ];
        snapshot.proven_optimal = Some(proof.red_proven);
        snapshot.proven_levels =
            Some(levels.iter().filter(|l| l.1).map(|l| l.0.to_string()).collect());
        snapshot.red_bound = Some(proof.red_bound);
        snapshot.red_gap = Some(red - proof.red_bound);
        snapshot.clash_bound = Some(proof.clash_bound);
        snapshot.clash_gap = Some(check.clash_weight.saturating_sub(proof.clash_bound));
    } else {
        snapshot.clear_proof();
    }

    Ok(SolveReport {
        engine: solution.engine.to_string(),
        warning: solution.warning,
        proof,
        stats: solution.stats,
        seconds: solution.seconds,
        red_students: check.red.len(),
        clash_weight: check.clash_weight,
        locked_courses: pins.len(),
    })
}
