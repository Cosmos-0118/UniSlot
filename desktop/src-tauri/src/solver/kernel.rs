//! Stage 1: exact graph kernelisation (guaranteed-RED pruning, k-core peeling, components).

use super::{Group, Problem};
use std::collections::BTreeMap;

/// One optimisation phase's view of the graph.
#[derive(Debug, Default)]
pub struct CoreGraph {
    pub adj: Vec<Vec<usize>>,
    /// Vertices that survive peeling.
    pub core: Vec<usize>,
    /// Peeled vertices in removal order; re-inserting in reverse always finds a clash-free day.
    pub peel_stack: Vec<usize>,
    pub components: Vec<Vec<usize>>,
}

#[derive(Debug)]
pub struct Kernel {
    /// Per group: true when those students are RED under every possible timetable.
    pub guaranteed: Vec<bool>,
    pub guaranteed_students: u64,
    /// Graph of savable student groups plus faculty edges (phase 1, RED).
    pub red: CoreGraph,
    /// Graph of all student groups plus faculty edges (phase 2, clash weight).
    pub clash: CoreGraph,
}

/// Whether the courses can all sit on different weekdays (bipartite matching / Hall condition).
pub fn has_distinct_days(courses: &[usize], domain: &[u8]) -> bool {
    fn augment(i: usize, courses: &[usize], domain: &[u8], seen: &mut u8, owner: &mut [Option<usize>; 6]) -> bool {
        for day in 0..6 {
            let bit = 1u8 << day;
            if domain[courses[i]] & bit == 0 || *seen & bit != 0 {
                continue;
            }
            *seen |= bit;
            if owner[day].is_none_or(|j| augment(j, courses, domain, seen, owner)) {
                owner[day] = Some(i);
                return true;
            }
        }
        false
    }
    if courses.len() > 6 {
        return false;
    }
    let mut owner = [None; 6];
    (0..courses.len()).all(|i| augment(i, courses, domain, &mut 0, &mut owner))
}

pub fn adjacency<'a>(n: usize, groups: impl Iterator<Item = &'a Group>, faculty: &[Vec<usize>]) -> Vec<Vec<usize>> {
    let mut adj = vec![Vec::new(); n];
    for clique in groups.map(|g| g.courses.as_slice()).chain(faculty.iter().map(Vec::as_slice)) {
        for &a in clique {
            adj[a].extend(clique.iter().copied().filter(|&b| b != a));
        }
    }
    for list in &mut adj {
        list.sort_unstable();
        list.dedup();
    }
    adj
}

/// Repeatedly removes unpinned vertices with fewer neighbours than allowed days.
pub fn peel(adj: &[Vec<usize>], domain: &[u8], pinned: &[bool]) -> (Vec<usize>, Vec<usize>) {
    let n = adj.len();
    let mut degree: Vec<usize> = adj.iter().map(Vec::len).collect();
    let peelable = |u: usize, degree: &[usize]| !pinned[u] && degree[u] < domain[u].count_ones() as usize;
    let mut queued: Vec<bool> = (0..n).map(|u| peelable(u, &degree)).collect();
    let mut stack: Vec<usize> = (0..n).filter(|&u| queued[u]).collect();
    let mut head = 0;
    while head < stack.len() {
        let u = stack[head];
        head += 1;
        for &v in &adj[u] {
            degree[v] -= 1;
            if !queued[v] && peelable(v, &degree) {
                queued[v] = true;
                stack.push(v);
            }
        }
    }
    let core = (0..n).filter(|&u| !queued[u]).collect();
    (core, stack)
}

/// Connected components of the subgraph induced by `vertices`.
pub fn components(vertices: &[usize], adj: &[Vec<usize>]) -> Vec<Vec<usize>> {
    let mut pending = vec![false; adj.len()];
    for &v in vertices {
        pending[v] = true;
    }
    let mut out = Vec::new();
    for &start in vertices {
        if !std::mem::take(&mut pending[start]) {
            continue;
        }
        let mut component = vec![start];
        let mut head = 0;
        while head < component.len() {
            for &v in &adj[component[head]] {
                if std::mem::take(&mut pending[v]) {
                    component.push(v);
                }
            }
            head += 1;
        }
        component.sort_unstable();
        out.push(component);
    }
    out
}

/// Student groups cut down to `members`, merging identical restrictions.
pub fn restrict<'a>(groups: impl Iterator<Item = &'a Group>, members: &[bool]) -> Vec<Group> {
    let mut merged: BTreeMap<Vec<usize>, u64> = BTreeMap::new();
    for group in groups {
        let courses: Vec<usize> = group.courses.iter().copied().filter(|&c| members[c]).collect();
        if courses.len() > 1 {
            *merged.entry(courses).or_insert(0) += group.weight;
        }
    }
    merged.into_iter().map(|(courses, weight)| Group { courses, weight }).collect()
}

fn core_graph(problem: &Problem, adj: Vec<Vec<usize>>) -> CoreGraph {
    let (core, peel_stack) = peel(&adj, &problem.domain, &problem.pinned);
    let components = components(&core, &adj);
    CoreGraph { adj, core, peel_stack, components }
}

pub fn kernelize(problem: &Problem) -> Kernel {
    let n = problem.codes.len();
    let guaranteed: Vec<bool> = problem
        .groups
        .iter()
        .map(|g| !has_distinct_days(&g.courses, &problem.domain))
        .collect();
    let guaranteed_students = problem
        .groups
        .iter()
        .zip(&guaranteed)
        .filter(|(_, &dead)| dead)
        .map(|(g, _)| g.weight)
        .sum();
    let savable = problem.groups.iter().zip(&guaranteed).filter(|(_, &dead)| !dead).map(|(g, _)| g);
    let red = core_graph(problem, adjacency(n, savable, &problem.faculty));
    let clash = core_graph(problem, adjacency(n, problem.groups.iter(), &problem.faculty));
    Kernel { guaranteed, guaranteed_students, red, clash }
}

#[cfg(test)]
mod tests {
    use super::super::test_support::problem;
    use super::*;
    use crate::domain::{MON_FRI, MON_SAT};

    #[test]
    fn hall_condition_finds_guaranteed_red() {
        let domain = [MON_FRI; 6];
        assert!(has_distinct_days(&[0, 1, 2, 3, 4], &domain));
        assert!(!has_distinct_days(&[0, 1, 2, 3, 4, 5], &domain));
        let mut saturday = domain;
        saturday[5] = MON_SAT;
        assert!(has_distinct_days(&[0, 1, 2, 3, 4, 5], &saturday));
        // Two courses locked to Monday can never be separated.
        assert!(!has_distinct_days(&[0, 1], &[1, 1]));
    }

    #[test]
    fn peeling_keeps_only_the_dense_core() {
        // A K6 (needs more than five days) with a tail hanging off it.
        let p = problem(8, &[(&[0, 1, 2, 3, 4], 1), (&[0, 5], 1), (&[1, 5], 1), (&[2, 5], 1), (&[3, 5], 1), (&[4, 5], 1), (&[5, 6], 1), (&[6, 7], 1)]);
        let k = kernelize(&p);
        assert_eq!(k.clash.core, vec![0, 1, 2, 3, 4, 5]);
        assert_eq!(k.clash.components.len(), 1);
        assert_eq!(k.clash.peel_stack.len(), 2);
        assert_eq!(k.guaranteed_students, 0);
    }

    #[test]
    fn faculty_edges_count_towards_degree() {
        let mut p = problem(6, &[(&[0, 1], 1)]);
        p.faculty = vec![(0..6).collect()];
        assert_eq!(kernelize(&p).clash.core.len(), 6);
    }

    #[test]
    fn independent_groups_split_into_components() {
        let six: &[usize] = &[0, 1, 2, 3, 4, 5];
        let other: &[usize] = &[6, 7, 8, 9, 10, 11];
        let k = kernelize(&problem(12, &[(six, 2), (other, 3)]));
        assert_eq!(k.guaranteed_students, 5);
        assert!(k.red.core.is_empty(), "guaranteed students are excluded from phase 1");
        assert_eq!(k.clash.components.len(), 2);
    }

    #[test]
    fn restriction_merges_identical_groups() {
        let p = problem(4, &[(&[0, 1, 2], 2), (&[0, 1, 3], 3)]);
        let groups = restrict(p.groups.iter(), &[true, true, false, false]);
        assert_eq!(groups.len(), 1);
        assert_eq!((groups[0].courses.clone(), groups[0].weight), (vec![0, 1], 5));
    }
}
