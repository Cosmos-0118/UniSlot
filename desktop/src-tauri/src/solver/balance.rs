//! Stage 4a: rebuild peeled courses clash-free and flatten weekday loads.

use super::Problem;

fn loads(problem: &Problem, day: &[u8]) -> [u64; 6] {
    let mut out = [0u64; 6];
    for (c, &d) in day.iter().enumerate() {
        if d < 6 {
            out[d as usize] += u64::from(problem.sections[c]);
        }
    }
    out
}

/// L1 deviation `sum_d |K * load[d] - total|` over the active weekdays.
pub fn deviation(loads: &[u64; 6], active_days: usize) -> u64 {
    let total: u64 = loads.iter().sum();
    loads[..active_days]
        .iter()
        .map(|&l| (active_days as u64 * l).abs_diff(total))
        .sum()
}

/// Smallest deviation reachable given how many sections may use Saturday at all.
pub fn deviation_lower_bound(problem: &Problem) -> u64 {
    let total: u64 = problem.sections.iter().map(|&s| u64::from(s)).sum();
    let active = active_days(problem);
    let saturday_cap: u64 = if active == 6 {
        (0..problem.codes.len())
            .filter(|&c| problem.domain[c] & (1 << 5) != 0)
            .map(|c| u64::from(problem.sections[c]))
            .sum()
    } else {
        0
    };
    let even = |sum: u64, days: u64| -> [u64; 6] {
        let mut out = [0; 6];
        for d in 0..days {
            out[d as usize] = sum / days + u64::from(d < sum % days);
        }
        out
    };
    if active == 5 || saturday_cap >= total / 6 {
        return deviation(&even(total, active as u64), active);
    }
    let mut capped = even(total - saturday_cap, 5);
    capped[5] = saturday_cap;
    deviation(&capped, 6)
}

pub fn active_days(problem: &Problem) -> usize {
    if problem.domain.iter().any(|d| d & (1 << 5) != 0) {
        6
    } else {
        5
    }
}

/// `day` holds the solved core; `u8::MAX` marks the courses still to place (those on `peel_stack`).
pub fn complete(problem: &Problem, adj: &[Vec<usize>], peel_stack: &[usize], day: &mut [u8]) -> Result<(), String> {
    let mut load = loads(problem, day);
    let mut place = |u: usize, day: &mut [u8]| -> Result<(), String> {
        let chosen = (0..6u8)
            .filter(|&d| problem.domain[u] & (1 << d) != 0 && adj[u].iter().all(|&v| day[v] != d))
            .min_by_key(|&d| (load[d as usize], d))
            .ok_or_else(|| format!("No clash-free weekday left for course {}.", problem.codes[u]))?;
        day[u] = chosen;
        load[chosen as usize] += u64::from(problem.sections[u]);
        Ok(())
    };
    for &u in peel_stack.iter().rev() {
        if !adj[u].is_empty() {
            place(u, day)?;
        }
    }
    // Isolated courses last, largest first (longest-processing-time balancing).
    let mut free: Vec<usize> = peel_stack.iter().copied().filter(|&u| adj[u].is_empty()).collect();
    free.sort_by_key(|&u| (u32::MAX - problem.sections[u], u));
    for u in free {
        place(u, day)?;
    }
    Ok(())
}

/// Lowers the load deviation without touching RED or clash weight.
pub fn polish(problem: &Problem, adj: &[Vec<usize>], components: &[Vec<usize>], day: &mut [u8]) {
    let active = active_days(problem);
    let score = |load: &[u64; 6]| -> (u64, u64) {
        (deviation(load, active), load[..active].iter().map(|l| l * l).sum())
    };
    let mut load = loads(problem, day);
    let mut improved = true;
    while improved {
        improved = false;

        // Move one course to a weekday none of its neighbours uses.
        for u in 0..day.len() {
            if problem.pinned[u] {
                continue;
            }
            for d in 0..active as u8 {
                if d == day[u] || problem.domain[u] & (1 << d) == 0 || adj[u].iter().any(|&v| day[v] == d) {
                    continue;
                }
                let mut next = load;
                next[day[u] as usize] -= u64::from(problem.sections[u]);
                next[d as usize] += u64::from(problem.sections[u]);
                if score(&next) < score(&load) {
                    day[u] = d;
                    load = next;
                    improved = true;
                }
            }
        }

        // Swap two weekday labels across a whole connected component: all clashes are preserved.
        for component in components {
            if component.iter().any(|&u| problem.pinned[u]) {
                continue;
            }
            for a in 0..active as u8 {
                for b in a + 1..active as u8 {
                    let allowed = component.iter().all(|&u| {
                        (day[u] != a || problem.domain[u] & (1 << b) != 0)
                            && (day[u] != b || problem.domain[u] & (1 << a) != 0)
                    });
                    if !allowed {
                        continue;
                    }
                    let mut next = load;
                    for &u in component {
                        let s = u64::from(problem.sections[u]);
                        if day[u] == a {
                            next[a as usize] -= s;
                            next[b as usize] += s;
                        } else if day[u] == b {
                            next[b as usize] -= s;
                            next[a as usize] += s;
                        }
                    }
                    if score(&next) < score(&load) {
                        for &u in component {
                            if day[u] == a {
                                day[u] = b;
                            } else if day[u] == b {
                                day[u] = a;
                            }
                        }
                        load = next;
                        improved = true;
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::test_support::problem;
    use super::*;

    #[test]
    fn isolated_courses_balance_exactly() {
        let mut p = problem(9, &[]);
        p.sections = vec![3, 3, 2, 2, 1, 1, 1, 1, 1];
        let adj = vec![Vec::new(); 9];
        let mut day = vec![u8::MAX; 9];
        complete(&p, &adj, &(0..9).collect::<Vec<_>>(), &mut day).unwrap();
        let load = loads(&p, &day);
        assert_eq!(&load[..5], &[3, 3, 3, 3, 3]);
        assert_eq!(deviation(&load, 5), deviation_lower_bound(&p));
    }

    #[test]
    fn lower_bound_matches_the_real_shape() {
        let mut p = problem(396, &[]);
        assert_eq!(deviation_lower_bound(&p), 8);
        // Nine Saturday-eligible sections cap Saturday well below an even split.
        for d in p.domain.iter_mut().take(9) {
            *d = crate::domain::MON_SAT;
        }
        let mut load = [78, 78, 77, 77, 77, 9];
        assert_eq!(deviation_lower_bound(&p), deviation(&load, 6));
        load[0] += 1;
        assert!(deviation(&load, 6) > deviation_lower_bound(&p));
    }

    #[test]
    fn polish_permutes_components_without_changing_clashes() {
        let p = problem(4, &[(&[0, 1], 1), (&[2, 3], 1)]);
        let adj = vec![vec![1], vec![0], vec![3], vec![2]];
        let mut day = vec![0, 1, 0, 1];
        polish(&p, &adj, &[vec![0, 1], vec![2, 3]], &mut day);
        let mut sorted = day.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted.len(), 4);
        assert_ne!(day[0], day[1]);
        assert_ne!(day[2], day[3]);
    }
}
