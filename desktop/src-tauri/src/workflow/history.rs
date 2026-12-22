//! Append-only run log and clash provenance, compatible with the CLI's fields.

use super::view::day_name;
use crate::domain::{now_iso, ClashOrigin, RunLogEntry, Snapshot};
use crate::solver::audit;
use std::collections::{BTreeMap, HashSet};

pub fn next_seq(snapshot: &Snapshot) -> u32 {
    snapshot.run_log.iter().map(|e| e.seq).max().unwrap_or(0) + 1
}

pub fn next_late_batch(snapshot: &Snapshot) -> u32 {
    snapshot
        .run_log
        .iter()
        .filter(|e| e.mode == "late")
        .filter_map(|e| e.batch)
        .max()
        .unwrap_or(0)
        + 1
}

/// Completes `entry` with before/after counts, appends it and updates clash provenance.
pub fn record(before: Option<&Snapshot>, after: &mut Snapshot, mut entry: RunLogEntry) {
    entry.seq = next_seq(after);
    entry.at = now_iso();
    let pins = BTreeMap::new();
    let current = audit::audit(after, &pins);
    let previous = before.map(|b| audit::audit(b, &pins));

    entry.red_before = previous.as_ref().map_or(0, |p| p.red.len());
    entry.red_after = current.red.len();
    entry.students_before = before.map_or(0, |b| b.students.len());
    entry.students_after = after.students.len();
    entry.students_added = after
        .students
        .keys()
        .filter(|r| before.is_none_or(|b| !b.students.contains_key(*r)))
        .count();
    entry.courses_added = after
        .course_sections
        .keys()
        .filter(|c| before.is_none_or(|b| !b.course_sections.contains_key(*c)))
        .count();

    let mut live = HashSet::new();
    for red in &current.red {
        let name = after.students.get(&red.register_number).map(|s| s.name.clone()).unwrap_or_default();
        for clash in &red.clashes {
            let day = day_name(clash.day).to_string();
            let key = format!("{}\t{day}", red.register_number);
            live.insert(key.clone());
            let fresh = after.clash_provenance.get(&key).is_none_or(|c| c.resolved_seq.is_some());
            if fresh {
                entry.clashes_introduced += 1;
                let cause = format!(
                    "{} share {day} ({}).",
                    clash.courses.join(" and "),
                    match entry.mode.as_str() {
                        "solve" => "first timetable",
                        "late" => "after late enrollment",
                        "rectify" => "after rectification",
                        _ => "after a manual edit",
                    }
                );
                after.clash_provenance.insert(
                    key,
                    ClashOrigin {
                        register_number: red.register_number.clone(),
                        student_name: name.clone(),
                        day,
                        courses: clash.courses.clone(),
                        first_seen_seq: entry.seq,
                        first_seen_at: entry.at.clone(),
                        operation: entry.mode.clone(),
                        batch: entry.batch,
                        cause,
                        resolved_seq: None,
                        resolved_at: None,
                    },
                );
            }
        }
    }
    for (key, origin) in &mut after.clash_provenance {
        if origin.resolved_seq.is_none() && !live.contains(key) {
            origin.resolved_seq = Some(entry.seq);
            origin.resolved_at = Some(entry.at.clone());
            entry.clashes_resolved += 1;
        }
    }
    after.run_log.push(entry);
}
