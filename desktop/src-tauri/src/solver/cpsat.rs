//! Stage 3 client: launches the CP-SAT sidecar and streams its NDJSON progress.

use super::kernel::{self, Kernel};
use super::{Problem, Progress, SolveOptions};
use serde::{Deserialize, Serialize};
use crate::domain::{MON_FRI, MON_SAT, SATURDAY};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

const BINARY: &str = "unislot-solver.exe";
const TRIPLE_BINARY: &str = "unislot-solver-x86_64-pc-windows-msvc.exe";
/// Length of the value-precedence chain (measured best on the real college data).
const SYMMETRY_CHAIN: usize = 6;
const CLIQUE_LIMIT: usize = 20_000;
const CLIQUE_CUT_LIMIT: usize = 500;

#[derive(Debug)]
pub enum SidecarError {
    Cancelled,
    /// The model itself has no solution; falling back to a heuristic would be wrong.
    Infeasible(String),
    /// The prover could not run; the caller may fall back to the annealed answer.
    Unavailable(String),
}

#[derive(Serialize)]
struct Request {
    seed: u64,
    workers: usize,
    time_limit: f64,
    courses: Vec<CourseSpec>,
    faculty: Vec<Vec<usize>>,
    phase1: Vec<Component>,
    phase2: Vec<Component>,
}

#[derive(Serialize)]
struct CourseSpec {
    domain: Vec<u8>,
    hint: i8,
}

#[derive(Serialize)]
struct GroupSpec {
    c: Vec<usize>,
    w: u64,
}

#[derive(Serialize)]
struct PairSpec {
    a: usize,
    b: usize,
    w: u64,
}

#[derive(Serialize)]
struct CutSpec {
    c: Vec<usize>,
    /// Clashing pairs forced with one Saturday-eligible member on Saturday.
    min: u64,
    /// Clashing pairs forced when every member stays on Monday-Friday.
    weekday_min: u64,
    saturday: Vec<usize>,
}

#[derive(Serialize)]
struct Component {
    courses: Vec<usize>,
    groups: Vec<GroupSpec>,
    pairs: Vec<PairSpec>,
    cuts: Vec<CutSpec>,
    symmetry: Vec<usize>,
    phase1_components: Vec<usize>,
}

#[derive(Debug, Deserialize, Clone, Copy)]
pub struct Outcome {
    pub objective: u64,
    pub bound: u64,
    pub optimal: bool,
}

#[derive(Debug, Deserialize)]
pub struct SidecarResult {
    pub phase1: Vec<Outcome>,
    pub phase2: Vec<Outcome>,
    pub assignment: HashMap<String, u8>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Event {
    Phase { phase: u8, component: usize, components: usize, size: usize },
    Incumbent { phase: u8, component: usize, objective: f64, bound: f64, seconds: f64 },
    Bound { phase: u8, component: usize, bound: f64, seconds: f64 },
    ComponentDone { phase: u8, component: usize, objective: u64, bound: u64, optimal: bool, seconds: f64 },
    Result(SidecarResult),
    Error { message: String },
}

/// Courses carrying the value-precedence chain that breaks weekday-permutation symmetry: a greedy
/// dense ordering (most neighbours already chosen, then highest degree), so they tend to form a clique.
/// Returns nothing for components that contain a locked day.
pub fn symmetry_vertices(problem: &Problem, members: &[usize], adj: &[Vec<usize>]) -> Vec<usize> {
    if members.iter().any(|&c| problem.pinned[c]) {
        return Vec::new();
    }
    let mut order: Vec<usize> = Vec::new();
    while order.len() < SYMMETRY_CHAIN.min(members.len()) {
        let next = members
            .iter()
            .copied()
            .filter(|c| !order.contains(c))
            .max_by_key(|&c| {
                let linked = order.iter().filter(|&o| adj[c].binary_search(o).is_ok()).count();
                (linked, adj[c].len(), usize::MAX - c)
            });
        order.extend(next);
    }
    order
}

/// All maximal cliques (Bron-Kerbosch with pivoting), stopping after `limit`.
fn maximal_cliques(adj: &BTreeMap<usize, BTreeSet<usize>>, limit: usize) -> Vec<Vec<usize>> {
    fn expand(
        adj: &BTreeMap<usize, BTreeSet<usize>>,
        clique: &mut Vec<usize>,
        mut candidates: BTreeSet<usize>,
        mut excluded: BTreeSet<usize>,
        out: &mut Vec<Vec<usize>>,
        limit: usize,
    ) {
        if candidates.is_empty() && excluded.is_empty() {
            out.push(clique.clone());
            return;
        }
        let pivot = candidates
            .iter()
            .chain(&excluded)
            .copied()
            .max_by_key(|v| adj[v].intersection(&candidates).count());
        let Some(pivot) = pivot else { return };
        let branch: Vec<usize> = candidates.difference(&adj[&pivot]).copied().collect();
        for v in branch {
            if out.len() >= limit {
                return;
            }
            clique.push(v);
            expand(
                adj,
                clique,
                candidates.intersection(&adj[&v]).copied().collect(),
                excluded.intersection(&adj[&v]).copied().collect(),
                out,
                limit,
            );
            clique.pop();
            candidates.remove(&v);
            excluded.insert(v);
        }
    }
    let mut out = Vec::new();
    expand(adj, &mut Vec::new(), adj.keys().copied().collect(), BTreeSet::new(), &mut out, limit);
    out
}

/// Redundant pigeonhole cuts: any conflict clique wider than its weekdays must pay some clashing pairs.
/// Covers the large maximal cliques and every student group that cannot be clash-free.
fn pigeonhole_cuts(problem: &Problem, pairs: &[(usize, usize)], groups: Vec<Vec<usize>>) -> Vec<CutSpec> {
    let mut adj: BTreeMap<usize, BTreeSet<usize>> = BTreeMap::new();
    for &(a, b) in pairs {
        adj.entry(a).or_default().insert(b);
        adj.entry(b).or_default().insert(a);
    }
    let cut = |c: Vec<usize>| -> Option<CutSpec> {
        let weekdays = |m: u8| u64::from((m & MON_FRI).count_ones());
        let union = c.iter().fold(0u8, |m, &course| m | problem.domain[course]);
        // A clique containing a course locked to Saturday is bounded over its full day union only.
        let saturday: Vec<usize> = c.iter().copied().filter(|&course| problem.domain[course] == MON_SAT).collect();
        let k = c.len() as u64;
        let min = minimum_pairs(k, u64::from(union.count_ones()));
        let locked_saturday = c.iter().any(|&course| problem.domain[course] == 1 << SATURDAY);
        let weekday_min = if saturday.is_empty() || locked_saturday { min } else { minimum_pairs(k, weekdays(union)) };
        (weekday_min > 0).then_some(CutSpec { c, min, weekday_min, saturday })
    };
    let mut cliques = maximal_cliques(&adj, CLIQUE_LIMIT);
    cliques.retain_mut(|c| {
        c.sort_unstable();
        cut(c.clone()).is_some()
    });
    cliques.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
    cliques.truncate(CLIQUE_CUT_LIMIT);
    let all: BTreeSet<Vec<usize>> = cliques.into_iter().chain(groups).collect();
    all.into_iter().filter_map(cut).collect()
}

/// Minimum same-day pairs when `k` courses share `days` weekdays.
fn minimum_pairs(k: u64, days: u64) -> u64 {
    let (q, r) = (k / days, k % days);
    r * (q + 1) * q / 2 + (days - r) * q * q.saturating_sub(1) / 2
}

fn member_mask(n: usize, members: &[usize]) -> Vec<bool> {
    let mut mask = vec![false; n];
    for &c in members {
        mask[c] = true;
    }
    mask
}

fn build_request(problem: &Problem, kernel: &Kernel, hint: &[Option<u8>], options: &SolveOptions) -> Request {
    let n = problem.codes.len();
    let savable = || {
        problem
            .groups
            .iter()
            .zip(&kernel.guaranteed)
            .filter(|(_, &dead)| !dead)
            .map(|(g, _)| g)
    };
    let spec = |groups: Vec<super::Group>| -> Vec<GroupSpec> {
        groups.into_iter().map(|g| GroupSpec { c: g.courses, w: g.weight }).collect()
    };

    let phase1 = kernel
        .red
        .components
        .iter()
        .map(|members| Component {
            courses: members.clone(),
            groups: spec(kernel::restrict(savable(), &member_mask(n, members))),
            pairs: Vec::new(),
            cuts: Vec::new(),
            symmetry: symmetry_vertices(problem, members, &kernel.red.adj),
            phase1_components: Vec::new(),
        })
        .collect();

    let mut home = vec![usize::MAX; n];
    for (i, members) in kernel.clash.components.iter().enumerate() {
        for &c in members {
            home[c] = i;
        }
    }

    let phase2 = kernel
        .clash
        .components
        .iter()
        .enumerate()
        .map(|(index, members)| {
            let mask = member_mask(n, members);
            let mut pairs: BTreeMap<(usize, usize), u64> = BTreeMap::new();
            for group in kernel::restrict(problem.groups.iter(), &mask) {
                for (i, &a) in group.courses.iter().enumerate() {
                    for &b in &group.courses[i + 1..] {
                        *pairs.entry((a, b)).or_insert(0) += group.weight;
                    }
                }
            }
            let dead = problem
                .groups
                .iter()
                .zip(&kernel.guaranteed)
                .filter(|(_, &dead)| dead)
                .map(|(g, _)| g);
            let dead = kernel::restrict(dead, &mask).into_iter().map(|g| g.courses).collect();
            let edges: Vec<(usize, usize)> = pairs.keys().copied().collect();
            let cuts = pigeonhole_cuts(problem, &edges, dead);
            Component {
                courses: members.clone(),
                groups: spec(kernel::restrict(savable(), &mask)),
                pairs: pairs.into_iter().map(|((a, b), w)| PairSpec { a, b, w }).collect(),
                cuts,
                symmetry: symmetry_vertices(problem, members, &kernel.clash.adj),
                // Phase-1 graphs are subgraphs, so each of their components lies inside one of these.
                phase1_components: kernel
                    .red
                    .components
                    .iter()
                    .enumerate()
                    .filter(|(_, c)| home[c[0]] == index)
                    .map(|(i, _)| i)
                    .collect(),
            }
        })
        .collect();

    Request {
        seed: options.seed,
        workers: options.workers,
        time_limit: options.time_limit_seconds,
        courses: (0..n)
            .map(|c| CourseSpec {
                domain: (0..6).filter(|&d| problem.domain[c] & (1 << d) != 0).collect(),
                hint: hint[c].map_or(-1, |d| d as i8),
            })
            .collect(),
        faculty: problem.faculty.clone(),
        phase1,
        phase2,
    }
}

/// `UNISLOT_SOLVER` override, then next to the app executable, then the development build output.
pub fn locate_sidecar() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("UNISLOT_SOLVER") {
        return Some(PathBuf::from(path)).filter(|p| p.is_file());
    }
    let beside_exe = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join(BINARY)));
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries").join(TRIPLE_BINARY);
    beside_exe.into_iter().chain([dev]).find(|p| p.is_file())
}

fn spawn(path: &std::path::Path) -> std::io::Result<Child> {
    let mut command = Command::new(path);
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.spawn()
}

pub fn prove(
    problem: &Problem,
    kernel: &Kernel,
    hint: &[Option<u8>],
    options: &SolveOptions,
    on_progress: &dyn Fn(Progress),
    cancel: &AtomicBool,
) -> Result<SidecarResult, SidecarError> {
    let path = options
        .sidecar
        .clone()
        .or_else(locate_sidecar)
        .ok_or_else(|| SidecarError::Unavailable("The exact solver component was not found.".into()))?;
    let request = serde_json::to_string(&build_request(problem, kernel, hint, options))
        .map_err(|e| SidecarError::Unavailable(e.to_string()))?;
    let unavailable = |e: std::io::Error| SidecarError::Unavailable(format!("Could not run the exact solver: {e}"));
    let mut child = spawn(&path).map_err(unavailable)?;
    // Held open until the run ends: the sidecar exits as soon as its stdin closes.
    let mut stdin = child.stdin.take().expect("piped stdin");
    let stdout = child.stdout.take().expect("piped stdout");
    let mut stderr = child.stderr.take().expect("piped stderr");
    let errors = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text);
        text
    });
    writeln!(stdin, "{request}").and_then(|()| stdin.flush()).map_err(unavailable)?;

    let child = Mutex::new(child);
    let finished = AtomicBool::new(false);
    let outcome = std::thread::scope(|scope| {
        // Watchdog: kills the sidecar on cancel or if it overruns its own time limit badly.
        scope.spawn(|| {
            let started = std::time::Instant::now();
            let hard_limit = Duration::from_secs_f64(options.time_limit_seconds + 30.0);
            while !finished.load(Ordering::Relaxed) {
                if cancel.load(Ordering::Relaxed) || started.elapsed() > hard_limit {
                    let _ = child.lock().map(|mut c| c.kill());
                    break;
                }
                std::thread::sleep(Duration::from_millis(40));
            }
        });
        let mut outcome = Err(SidecarError::Unavailable("The exact solver stopped without a result.".into()));
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            match serde_json::from_str::<Event>(&line) {
                Ok(Event::Result(result)) => outcome = Ok(result),
                Ok(Event::Error { message }) => {
                    outcome = Err(if message.contains("infeasible") {
                        SidecarError::Infeasible(message)
                    } else {
                        SidecarError::Unavailable(message)
                    });
                }
                Ok(Event::Phase { phase, component, components, size }) => {
                    on_progress(Progress::Phase { phase, component, components, size });
                }
                Ok(Event::Incumbent { phase, component, objective, bound, seconds }) => {
                    on_progress(Progress::Incumbent {
                        phase,
                        component,
                        objective: Some(objective),
                        bound,
                        seconds,
                    });
                }
                Ok(Event::Bound { phase, component, bound, seconds }) => {
                    on_progress(Progress::Incumbent { phase, component, objective: None, bound, seconds });
                }
                Ok(Event::ComponentDone { phase, component, objective, bound, optimal, seconds }) => {
                    on_progress(Progress::ComponentDone { phase, component, objective, bound, optimal, seconds });
                }
                Err(_) => {}
            }
        }
        finished.store(true, Ordering::Relaxed);
        outcome
    });
    drop(stdin);
    if let Ok(mut child) = child.into_inner() {
        let _ = child.wait();
    }
    let error_text = errors.join().unwrap_or_default();
    if cancel.load(Ordering::Relaxed) {
        return Err(SidecarError::Cancelled);
    }
    match outcome {
        Err(SidecarError::Unavailable(message)) if !error_text.trim().is_empty() => Err(SidecarError::Unavailable(
            format!("{message} {}", error_text.lines().next().unwrap_or_default()),
        )),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::super::test_support::problem;
    use super::*;

    #[test]
    fn symmetry_chain_follows_the_densest_courses_and_skips_locked_components() {
        let mut p = problem(9, &[(&[1, 2, 3, 4, 5, 6], 1), (&[1, 7], 1), (&[7, 8], 1)]);
        let adj = kernel::adjacency(9, p.groups.iter(), &[]);
        let members: Vec<usize> = (0..9).collect();
        assert_eq!(symmetry_vertices(&p, &members, &adj), vec![1, 2, 3, 4, 5, 6]);
        p.pinned[6] = true;
        assert!(symmetry_vertices(&p, &members, &adj).is_empty());
    }

    #[test]
    fn only_over_full_cliques_become_cuts() {
        let p = problem(8, &[]);
        let mut pairs: Vec<(usize, usize)> = (0..6).flat_map(|a| (a + 1..6).map(move |b| (a, b))).collect();
        pairs.extend([(5, 6), (6, 7), (5, 7)]);
        let cuts = pigeonhole_cuts(&p, &pairs, vec![]);
        assert_eq!(cuts.len(), 1);
        assert_eq!((cuts[0].c.clone(), cuts[0].min), (vec![0, 1, 2, 3, 4, 5], 1));

        // With a Saturday-eligible member the six-clique is only clash-free if that member uses Saturday.
        let mut p = p;
        p.domain[0] = MON_SAT;
        let cuts = pigeonhole_cuts(&p, &pairs, vec![]);
        assert_eq!((cuts[0].min, cuts[0].weekday_min, cuts[0].saturday.clone()), (0, 1, vec![0]));
    }

    #[test]
    fn pigeonhole_cut_sizes() {
        assert_eq!(minimum_pairs(5, 5), 0);
        assert_eq!(minimum_pairs(6, 5), 1);
        assert_eq!(minimum_pairs(11, 5), 7);
    }
}
