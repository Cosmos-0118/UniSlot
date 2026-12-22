//! Stage 2: parallel multi-chain simulated annealing with Kempe-chain swaps.
//! Produces the warm-start hint for CP-SAT and the fallback answer if the prover cannot run.

use super::{Group, Problem};
use rayon::prelude::*;

const DAYS: usize = 6;
/// Temperature-scale value of one RED student relative to one unit of clash weight.
const RED_COST: f64 = 8.0;

/// Search space restricted to the clash core, using local indices.
struct Model {
    domain: Vec<u8>,
    pinned: Vec<bool>,
    /// Weighted conflict neighbours.
    conflicts: Vec<Vec<(usize, i64)>>,
    faculty: Vec<Vec<usize>>,
    /// Conflict and faculty neighbours, for Kempe chains.
    all: Vec<Vec<usize>>,
    group_weight: Vec<i64>,
    groups_of: Vec<Vec<usize>>,
    /// Clash weight between courses of one group is counted through `conflicts`.
    movable: Vec<usize>,
}

#[derive(Clone)]
struct State<'a> {
    model: &'a Model,
    day: Vec<u8>,
    /// Weight of conflict neighbours of each course per day.
    weight_on: Vec<[i64; DAYS]>,
    faculty_on: Vec<[u16; DAYS]>,
    count: Vec<[u16; DAYS]>,
    doubled: Vec<u8>,
    red: i64,
    clash: i64,
}

impl<'a> State<'a> {
    fn new(model: &'a Model, day: Vec<u8>) -> Self {
        let n = model.domain.len();
        let mut weight_on = vec![[0i64; DAYS]; n];
        let mut faculty_on = vec![[0u16; DAYS]; n];
        let mut clash = 0;
        for u in 0..n {
            for &(v, w) in &model.conflicts[u] {
                weight_on[u][day[v] as usize] += w;
                if u < v && day[u] == day[v] {
                    clash += w;
                }
            }
            for &v in &model.faculty[u] {
                faculty_on[u][day[v] as usize] += 1;
            }
        }
        let mut count = vec![[0u16; DAYS]; model.group_weight.len()];
        for u in 0..n {
            for &g in &model.groups_of[u] {
                count[g][day[u] as usize] += 1;
            }
        }
        let doubled: Vec<u8> = count.iter().map(|c| c.iter().filter(|&&x| x > 1).count() as u8).collect();
        let red = doubled
            .iter()
            .zip(&model.group_weight)
            .filter(|(&d, _)| d > 0)
            .map(|(_, &w)| w)
            .sum();
        State { model, day, weight_on, faculty_on, count, doubled, red, clash }
    }

    /// Change in (RED, clash weight) if `u` moved to `to`.
    fn delta(&self, u: usize, to: u8) -> (i64, i64) {
        let (from, to) = (self.day[u] as usize, to as usize);
        let mut red = 0;
        for &g in &self.model.groups_of[u] {
            let doubled = self.doubled[g] - u8::from(self.count[g][from] == 2) + u8::from(self.count[g][to] == 1);
            red += match (self.doubled[g] > 0, doubled > 0) {
                (false, true) => self.model.group_weight[g],
                (true, false) => -self.model.group_weight[g],
                _ => 0,
            };
        }
        (red, self.weight_on[u][to] - self.weight_on[u][from])
    }

    fn apply(&mut self, u: usize, to: u8) {
        let (red, clash) = self.delta(u, to);
        let (from, to_index) = (self.day[u] as usize, to as usize);
        self.red += red;
        self.clash += clash;
        for &g in &self.model.groups_of[u] {
            if self.count[g][from] == 2 {
                self.doubled[g] -= 1;
            }
            if self.count[g][to_index] == 1 {
                self.doubled[g] += 1;
            }
            self.count[g][from] -= 1;
            self.count[g][to_index] += 1;
        }
        for &(v, w) in &self.model.conflicts[u] {
            self.weight_on[v][from] -= w;
            self.weight_on[v][to_index] += w;
        }
        for &v in &self.model.faculty[u] {
            self.faculty_on[v][from] -= 1;
            self.faculty_on[v][to_index] += 1;
        }
        self.day[u] = to;
    }
}

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        // splitmix64
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize {
        ((self.next() >> 32).wrapping_mul(n as u64) >> 32) as usize
    }
    fn unit(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
}

fn pick_day(rng: &mut Rng, mask: u8) -> u8 {
    let mut k = rng.below(mask.count_ones() as usize);
    for day in 0..DAYS as u8 {
        if mask & (1 << day) != 0 {
            if k == 0 {
                return day;
            }
            k -= 1;
        }
    }
    unreachable!("empty domain")
}

/// Backtracking placement honouring pins and faculty exclusivity.
/// `Err(true)` means proven impossible, `Err(false)` that the search budget ran out.
fn faculty_feasible(model: &Model, rng: &mut Rng) -> Result<Vec<u8>, bool> {
    let n = model.domain.len();
    let mut order: Vec<usize> = (0..n).filter(|&u| !model.faculty[u].is_empty()).collect();
    order.sort_by_key(|&u| (model.domain[u].count_ones(), usize::MAX - model.faculty[u].len(), u));
    let mut day = vec![u8::MAX; n];
    let mut budget = 200_000u32;

    fn place(model: &Model, order: &[usize], i: usize, day: &mut [u8], budget: &mut u32, offset: usize) -> bool {
        let Some(&u) = order.get(i) else { return true };
        for k in 0..DAYS {
            let d = ((k + offset + i) % DAYS) as u8;
            if model.domain[u] & (1 << d) == 0 || model.faculty[u].iter().any(|&v| day[v] == d) {
                continue;
            }
            if *budget == 0 {
                return false;
            }
            *budget -= 1;
            day[u] = d;
            if place(model, order, i + 1, day, budget, offset) {
                return true;
            }
            day[u] = u8::MAX;
        }
        false
    }

    if !place(model, &order, 0, &mut day, &mut budget, rng.below(DAYS)) {
        return Err(budget > 0);
    }
    for u in 0..n {
        if day[u] == u8::MAX {
            day[u] = pick_day(rng, model.domain[u]);
        }
    }
    Ok(day)
}

fn run_chain(model: &Model, start: Vec<u8>, seed: u64, iterations: u32) -> (i64, i64, Vec<u8>) {
    let mut rng = Rng(seed);
    let mut state = State::new(model, start);
    let mut best = (state.red, state.clash, state.day.clone());
    if model.movable.is_empty() {
        return best;
    }
    let (hot, cold) = (20.0f64, 0.05f64);
    let cooling = (cold / hot).powf(256.0 / f64::from(iterations));
    let mut temperature = hot;
    let mut chain: Vec<usize> = Vec::new();
    let mut in_chain = vec![false; model.domain.len()];

    for step in 0..iterations {
        if step % 256 == 0 {
            temperature = (temperature * cooling).max(cold);
        }
        let u = model.movable[rng.below(model.movable.len())];
        let from = state.day[u];
        let to = pick_day(&mut rng, model.domain[u]);
        if to == from {
            continue;
        }
        let accept = |rng: &mut Rng, cost: f64| cost <= 0.0 || rng.unit() < (-cost / temperature).exp();

        if rng.below(16) == 0 {
            // Kempe chain: swap two days across a connected block, which preserves faculty validity.
            chain.clear();
            chain.push(u);
            in_chain[u] = true;
            let mut head = 0;
            let mut valid = true;
            let pair = (1u8 << from) | (1u8 << to);
            while head < chain.len() && valid {
                let x = chain[head];
                head += 1;
                valid = model.domain[x] & pair == pair && !model.pinned[x] && chain.len() <= 64;
                let other = if state.day[x] == from { to } else { from };
                for &v in &model.all[x] {
                    if !in_chain[v] && state.day[v] == other {
                        in_chain[v] = true;
                        chain.push(v);
                    }
                }
            }
            for &x in &chain {
                in_chain[x] = false;
            }
            if !valid {
                continue;
            }
            let before = (state.red, state.clash);
            for &x in &chain {
                let other = if state.day[x] == from { to } else { from };
                state.apply(x, other);
            }
            let cost = RED_COST * (state.red - before.0) as f64 + (state.clash - before.1) as f64;
            if !accept(&mut rng, cost) {
                for &x in &chain {
                    let other = if state.day[x] == from { to } else { from };
                    state.apply(x, other);
                }
                continue;
            }
        } else {
            if state.faculty_on[u][to as usize] > 0 {
                continue;
            }
            let (red, clash) = state.delta(u, to);
            if !accept(&mut rng, RED_COST * red as f64 + clash as f64) {
                continue;
            }
            state.apply(u, to);
        }

        if (state.red, state.clash) < (best.0, best.1) {
            best.0 = state.red;
            best.1 = state.clash;
            best.2.copy_from_slice(&state.day);
        }
    }
    best
}

pub struct Annealed {
    /// Weekday per course index; `None` for courses outside the clash core.
    pub day: Vec<Option<u8>>,
}

/// `core` is the set of courses to search. Returns `Err` only when the faculty/pin rules are provably
/// unsatisfiable.
pub fn anneal(
    problem: &Problem,
    core: &[usize],
    groups: &[Group],
    seed: u64,
    iterations: u32,
) -> Result<Option<Annealed>, String> {
    let mut local = vec![usize::MAX; problem.codes.len()];
    for (i, &c) in core.iter().enumerate() {
        local[c] = i;
    }
    let n = core.len();
    let mut weights: Vec<std::collections::BTreeMap<usize, i64>> = vec![Default::default(); n];
    let mut groups_of = vec![Vec::new(); n];
    let mut group_weight = Vec::with_capacity(groups.len());
    for group in groups {
        let members: Vec<usize> = group.courses.iter().map(|&c| local[c]).filter(|&i| i != usize::MAX).collect();
        if members.len() < 2 {
            continue;
        }
        let g = group_weight.len();
        group_weight.push(group.weight as i64);
        for &a in &members {
            groups_of[a].push(g);
            for &b in &members {
                if a != b {
                    *weights[a].entry(b).or_insert(0) += group.weight as i64;
                }
            }
        }
    }
    let mut faculty = vec![Vec::new(); n];
    for clique in &problem.faculty {
        let members: Vec<usize> = clique.iter().map(|&c| local[c]).filter(|&i| i != usize::MAX).collect();
        for &a in &members {
            faculty[a].extend(members.iter().copied().filter(|&b| b != a));
        }
    }
    for list in &mut faculty {
        list.sort_unstable();
        list.dedup();
    }
    let conflicts: Vec<Vec<(usize, i64)>> = weights.into_iter().map(|m| m.into_iter().collect()).collect();
    let all = (0..n)
        .map(|u| {
            let mut v: Vec<usize> = conflicts[u].iter().map(|&(v, _)| v).chain(faculty[u].iter().copied()).collect();
            v.sort_unstable();
            v.dedup();
            v
        })
        .collect();
    let model = Model {
        domain: core.iter().map(|&c| problem.domain[c]).collect(),
        pinned: core.iter().map(|&c| problem.pinned[c]).collect(),
        movable: (0..n).filter(|&i| !problem.pinned[core[i]]).collect(),
        conflicts,
        faculty,
        all,
        group_weight,
        groups_of,
    };

    let start = match faculty_feasible(&model, &mut Rng(seed)) {
        Ok(day) => day,
        Err(true) => {
            return Err("No timetable satisfies the faculty and locked-day rules: \
                        a faculty member has more courses than available weekdays."
                .into())
        }
        Err(false) => return Ok(None),
    };
    let chains = rayon::current_num_threads().clamp(4, 16) as u64;
    let best = (0..chains)
        .into_par_iter()
        .map(|i| (run_chain(&model, start.clone(), seed.wrapping_mul(1009).wrapping_add(i), iterations), i))
        .min_by_key(|((red, clash, _), i)| (*red, *clash, *i))
        .expect("at least one chain");

    let mut day = vec![None; problem.codes.len()];
    for (i, &c) in core.iter().enumerate() {
        day[c] = Some(best.0 .2[i]);
    }
    Ok(Some(Annealed { day }))
}

#[cfg(test)]
mod tests {
    use super::super::test_support::{evaluate, problem};
    use super::*;

    #[test]
    fn finds_the_unavoidable_minimum() {
        let p = problem(6, &[(&[0, 1, 2, 3, 4, 5], 1), (&[0, 1], 5), (&[2, 3], 5)]);
        let core: Vec<usize> = (0..6).collect();
        let result = anneal(&p, &core, &p.groups, 1, 100_000).unwrap().unwrap();
        let day: Vec<u8> = result.day.iter().map(|d| d.unwrap()).collect();
        assert_eq!(evaluate(&p, &day), (1, 1));
    }

    #[test]
    fn respects_pins_and_faculty() {
        let mut p = problem(3, &[(&[0, 1, 2], 1)]);
        p.domain[0] = 1 << 2;
        p.pinned[0] = true;
        p.faculty = vec![vec![0, 1]];
        let result = anneal(&p, &[0, 1, 2], &p.groups, 7, 20_000).unwrap().unwrap();
        assert_eq!(result.day[0], Some(2));
        assert_ne!(result.day[1], Some(2));
    }

    #[test]
    fn reports_impossible_faculty_load() {
        let mut p = problem(6, &[]);
        p.faculty = vec![(0..6).collect()];
        assert!(anneal(&p, &[0, 1, 2, 3, 4, 5], &p.groups, 1, 1000).is_err());
    }
}
