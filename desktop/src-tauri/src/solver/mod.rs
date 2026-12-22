//! The four-stage exact pipeline: kernelise, warm-start, prove, balance (+ audit).

pub mod anneal;
pub mod audit;
pub mod balance;
pub mod cpsat;
pub mod kernel;

use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

/// Students sharing an identical course set.
#[derive(Clone, Debug)]
pub struct Group {
    /// Sorted course indices, at least two.
    pub courses: Vec<usize>,
    pub weight: u64,
}

#[derive(Clone, Debug, Default)]
pub struct Problem {
    pub codes: Vec<String>,
    /// Allowed weekdays as a bitmask; a pinned course has exactly one bit.
    pub domain: Vec<u8>,
    pub pinned: Vec<bool>,
    /// Section count per course (the weekday load unit).
    pub sections: Vec<u32>,
    /// Courses sharing a real faculty member (each entry has at least two).
    pub faculty: Vec<Vec<usize>>,
    pub groups: Vec<Group>,
}

#[derive(Clone, Debug)]
pub struct SolveOptions {
    pub seed: u64,
    pub workers: usize,
    pub time_limit_seconds: f64,
    pub anneal_iterations: u32,
    /// Explicit sidecar path; `None` searches the usual locations.
    pub sidecar: Option<PathBuf>,
}

impl Default for SolveOptions {
    fn default() -> Self {
        let cores = std::thread::available_parallelism().map_or(8, |n| n.get());
        SolveOptions {
            seed: 1,
            // CP-SAT's portfolio needs at least eight workers to include all its strategies.
            workers: cores.clamp(8, 16),
            time_limit_seconds: 120.0,
            anneal_iterations: 2_000_000,
            sidecar: None,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct KernelStats {
    pub courses: usize,
    pub student_groups: usize,
    pub guaranteed_red: u64,
    pub red_core: usize,
    pub red_components: usize,
    pub clash_core: usize,
    pub clash_components: usize,
    pub milliseconds: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Progress {
    Stage { message: String },
    Kernel { stats: KernelStats },
    /// Courses (nodes), their starting weekday, and (a, b, shared students) edges.
    Graph { courses: Vec<String>, days: Vec<Option<u8>>, edges: Vec<(usize, usize, u64)> },
    Phase { phase: u8, component: usize, components: usize, size: usize },
    Incumbent { phase: u8, component: usize, objective: Option<f64>, bound: f64, seconds: f64 },
    ComponentDone { phase: u8, component: usize, objective: u64, bound: u64, optimal: bool, seconds: f64 },
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Proof {
    pub red_proven: bool,
    pub clash_proven: bool,
    pub balance_proven: bool,
    pub red_bound: u64,
    pub clash_bound: u64,
}

#[derive(Clone, Debug)]
pub struct Solution {
    /// Weekday index per course.
    pub day: Vec<u8>,
    pub proof: Proof,
    pub stats: KernelStats,
    pub engine: &'static str,
    /// Set when the exact prover could not be used.
    pub warning: Option<String>,
    pub seconds: f64,
}

pub fn solve(
    problem: &Problem,
    options: &SolveOptions,
    on_progress: &dyn Fn(Progress),
    cancel: &AtomicBool,
) -> Result<Solution, String> {
    let started = Instant::now();
    let n = problem.codes.len();
    let kernel = kernel::kernelize(problem);
    let stats = KernelStats {
        courses: n,
        student_groups: problem.groups.len(),
        guaranteed_red: kernel.guaranteed_students,
        red_core: kernel.red.core.len(),
        red_components: kernel.red.components.len(),
        clash_core: kernel.clash.core.len(),
        clash_components: kernel.clash.components.len(),
        milliseconds: started.elapsed().as_secs_f64() * 1000.0,
    };
    on_progress(Progress::Kernel { stats: stats.clone() });

    on_progress(Progress::Stage { message: "Searching for a strong starting timetable".into() });
    let annealed = anneal::anneal(problem, &kernel.clash.core, &problem.groups, options.seed, options.anneal_iterations)?;
    let hint = annealed.as_ref().map_or_else(|| vec![None; n], |a| a.day.clone());
    if !kernel.clash.core.is_empty() {
        on_progress(search_graph(problem, &kernel.clash.core, &hint));
    }
    if cancel.load(Ordering::Relaxed) {
        return Err(CANCELLED.into());
    }

    let mut proof = Proof { red_bound: kernel.guaranteed_students, ..Proof::default() };
    let mut day = vec![u8::MAX; n];
    let mut warning = None;
    let engine;
    let proven = if kernel.clash.core.is_empty() {
        Ok(None)
    } else {
        on_progress(Progress::Stage { message: "Proving the best possible timetable".into() });
        cpsat::prove(problem, &kernel, &hint, options, on_progress, cancel).map(Some)
    };
    match proven {
        Ok(Some(result)) => {
            engine = "Exact kernel + CP-SAT";
            for (course, d) in result.assignment {
                if let Some(slot) = course.parse::<usize>().ok().and_then(|c| day.get_mut(c)) {
                    *slot = d;
                }
            }
            if kernel.clash.core.iter().any(|&c| day[c] >= 6) {
                return Err("The exact solver returned an incomplete timetable.".into());
            }
            proof.red_proven = result.phase1.iter().all(|o| o.optimal);
            proof.red_bound += result.phase1.iter().map(|o| o.bound).sum::<u64>();
            proof.clash_proven = proof.red_proven && result.phase2.iter().all(|o| o.optimal);
            proof.clash_bound = result.phase2.iter().map(|o| o.bound).sum();
            // Under a time limit phase 2 can trail the annealer; keep whichever is better.
            if !proof.clash_proven {
                if let Some(a) = &annealed {
                    let score = |d: &dyn Fn(usize) -> u8| evaluate_core(problem, &kernel.clash.core, d);
                    if score(&|c| a.day[c].unwrap_or(0)) < score(&|c| day[c]) {
                        for &c in &kernel.clash.core {
                            day[c] = a.day[c].unwrap_or(0);
                        }
                    }
                }
            }
            debug_assert!(result.phase2.iter().all(|o| o.objective >= o.bound));
        }
        Ok(None) => {
            engine = "Exact kernel (no dense core)";
            proof.red_proven = true;
            proof.clash_proven = true;
        }
        Err(cpsat::SidecarError::Cancelled) => return Err(CANCELLED.into()),
        Err(cpsat::SidecarError::Infeasible(message)) => return Err(message),
        Err(cpsat::SidecarError::Unavailable(message)) => {
            engine = "Heuristic search (not proven)";
            let a = annealed.ok_or_else(|| message.clone())?;
            for &c in &kernel.clash.core {
                day[c] = a.day[c].ok_or_else(|| message.clone())?;
            }
            warning = Some(message);
        }
    }

    on_progress(Progress::Stage { message: "Balancing weekday loads".into() });
    balance::complete(problem, &kernel.clash.adj, &kernel.clash.peel_stack, &mut day)?;
    let everything: Vec<usize> = (0..n).collect();
    let components = kernel::components(&everything, &kernel.clash.adj);
    balance::polish(problem, &kernel.clash.adj, &components, &mut day);

    let mut load = [0u64; 6];
    for (c, &d) in day.iter().enumerate() {
        load[d as usize] += u64::from(problem.sections[c]);
    }
    proof.balance_proven =
        proof.clash_proven && balance::deviation(&load, balance::active_days(problem)) == balance::deviation_lower_bound(problem);

    Ok(Solution { day, proof, stats, engine, warning, seconds: started.elapsed().as_secs_f64() })
}

pub const CANCELLED: &str = "Cancelled.";

/// The densest part of the clash graph, small enough to draw while the search runs.
fn search_graph(problem: &Problem, core: &[usize], days: &[Option<u8>]) -> Progress {
    const MAX_NODES: usize = 140;
    const MAX_EDGES: usize = 420;
    let in_core: std::collections::HashSet<usize> = core.iter().copied().collect();
    let mut shared: std::collections::BTreeMap<(usize, usize), u64> = Default::default();
    for group in &problem.groups {
        for (i, &a) in group.courses.iter().enumerate() {
            for &b in &group.courses[i + 1..] {
                if in_core.contains(&a) && in_core.contains(&b) {
                    *shared.entry((a, b)).or_default() += group.weight;
                }
            }
        }
    }
    let mut degree = vec![0u64; problem.codes.len()];
    for (&(a, b), &w) in &shared {
        degree[a] += w;
        degree[b] += w;
    }
    let mut nodes = core.to_vec();
    nodes.sort_by_key(|&c| std::cmp::Reverse(degree[c]));
    nodes.truncate(MAX_NODES);
    let index: std::collections::HashMap<usize, usize> = nodes.iter().enumerate().map(|(i, &c)| (c, i)).collect();
    let mut edges: Vec<(usize, usize, u64)> = shared
        .iter()
        .filter_map(|(&(a, b), &w)| Some((*index.get(&a)?, *index.get(&b)?, w)))
        .collect();
    // Heaviest first, but edges that clash in the starting timetable are never cut.
    let clashes = |a: usize, b: usize| days[nodes[a]].is_some() && days[nodes[a]] == days[nodes[b]];
    edges.sort_by_key(|&(a, b, w)| (!clashes(a, b), std::cmp::Reverse(w)));
    edges.truncate(MAX_EDGES);
    Progress::Graph {
        courses: nodes.iter().map(|&c| problem.codes[c].clone()).collect(),
        days: nodes.iter().map(|&c| days[c]).collect(),
        edges,
    }
}
fn evaluate_core(problem: &Problem, core: &[usize], day: &dyn Fn(usize) -> u8) -> (u64, u64) {
    let mut inside = vec![false; problem.codes.len()];
    for &c in core {
        inside[c] = true;
    }
    let (mut red, mut clash) = (0, 0);
    for group in &problem.groups {
        let mut count = [0u64; 6];
        for &c in group.courses.iter().filter(|&&c| inside[c]) {
            count[day(c) as usize] += 1;
        }
        let pairs: u64 = count.iter().map(|&k| k * k.saturating_sub(1) / 2).sum();
        clash += pairs * group.weight;
        if pairs > 0 {
            red += group.weight;
        }
    }
    (red, clash)
}

#[cfg(test)]
pub mod test_support {
    use super::{Group, Problem};
    use crate::domain::MON_FRI;

    pub fn problem(n: usize, groups: &[(&[usize], u64)]) -> Problem {
        Problem {
            codes: (0..n).map(|i| format!("C{i}")).collect(),
            domain: vec![MON_FRI; n],
            pinned: vec![false; n],
            sections: vec![1; n],
            faculty: Vec::new(),
            groups: groups.iter().map(|&(c, w)| Group { courses: c.to_vec(), weight: w }).collect(),
        }
    }

    pub fn evaluate(problem: &Problem, day: &[u8]) -> (u64, u64) {
        let core: Vec<usize> = (0..problem.codes.len()).collect();
        super::evaluate_core(problem, &core, &|c| day[c])
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::{evaluate, problem};
    use super::*;

    fn run(p: &Problem) -> Solution {
        solve(p, &SolveOptions::default(), &|_| {}, &AtomicBool::new(false)).expect("solve")
    }

    /// Brute force over every timetable, to check the exact pipeline (including symmetry breaking).
    fn brute(p: &Problem) -> (u64, u64) {
        let n = p.codes.len();
        let mut day = vec![0u8; n];
        let mut best = (u64::MAX, u64::MAX);
        loop {
            let ok = (0..n).all(|c| p.domain[c] & (1 << day[c]) != 0)
                && p.faculty.iter().all(|f| {
                    f.iter().enumerate().all(|(i, &a)| f[i + 1..].iter().all(|&b| day[a] != day[b]))
                });
            if ok {
                best = best.min(evaluate(p, &day));
            }
            let Some(i) = day.iter().position(|&d| d < 5) else { return best };
            day[i] += 1;
            day[..i].fill(0);
        }
    }

    fn random_problem(seed: u64) -> Problem {
        let mut state = seed;
        let mut next = |m: u64| {
            state = state.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            (state >> 33) % m
        };
        let n = 8;
        let mut groups = Vec::new();
        for _ in 0..14 {
            let mut courses: Vec<usize> = (0..2 + next(6)).map(|_| next(n as u64) as usize).collect();
            courses.sort_unstable();
            courses.dedup();
            if courses.len() > 1 {
                groups.push(Group { courses, weight: 1 + next(3) });
            }
        }
        let mut p = problem(n, &[]);
        p.groups = groups;
        if seed.is_multiple_of(2) {
            p.faculty = vec![vec![0, 1, 2]];
        }
        if seed.is_multiple_of(3) {
            p.domain[3] = crate::domain::MON_SAT;
            p.domain[5] = crate::domain::MON_SAT;
        }
        p
    }

    #[test]
    fn exact_pipeline_matches_brute_force() {
        for seed in 1..=24 {
            let p = random_problem(seed);
            let solution = run(&p);
            assert!(solution.proof.clash_proven, "seed {seed}: {:?}", solution.warning);
            let got = evaluate(&p, &solution.day);
            assert_eq!(got, brute(&p), "seed {seed}");
            assert_eq!((solution.proof.red_bound, solution.proof.clash_bound), got, "seed {seed}");
        }
    }

    #[test]
    fn pinned_courses_stay_put() {
        let mut p = problem(3, &[(&[0, 1, 2], 4)]);
        p.domain[0] = 1 << 3;
        p.domain[1] = 1 << 3;
        p.pinned[0] = true;
        p.pinned[1] = true;
        let solution = run(&p);
        assert_eq!(solution.day[0], 3);
        assert_eq!(solution.day[1], 3);
        assert_ne!(solution.day[2], 3);
        assert_eq!((solution.proof.red_bound, solution.proof.clash_bound), (4, 4));
    }
}
