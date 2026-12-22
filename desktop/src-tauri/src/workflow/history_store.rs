//! Persistent, non-destructive version history. Every change keeps its complete snapshot on disk
//! (`snapshots/<id>.json`); `index.json` lists them so History opens without reading any of them.
//! Nothing here ever deletes a version: going back and branching only move the active pointer.

use super::view;
use crate::domain::{now_iso, ClashOrigin, Snapshot};
use crate::solver::Proof;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

const SCHEMA: u32 = 1;
const NAME_LIMIT: usize = 120;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct HistoryIndex {
    pub schema_version: u32,
    pub next_version: u32,
    pub active_id: Option<String>,
    pub entries: Vec<HistoryEntry>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct HistoryMetrics {
    pub students: usize,
    pub courses: usize,
    pub sections: usize,
    pub registrations: usize,
    pub red_students: usize,
    pub unavoidable_red: usize,
    pub clash_weight: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct HistoryChangeDetails {
    pub students_added: usize,
    pub students_removed: usize,
    pub registrations_added: usize,
    pub registrations_removed: usize,
    pub courses_added: Vec<String>,
    pub courses_removed: Vec<String>,
    pub sections_created: Vec<String>,
    pub students_moved_between_sections: usize,
    pub clashes_introduced: usize,
    pub clashes_resolved: usize,
    pub late_batch: Option<u32>,
    /// `new_section`, `fit` or `park`.
    pub on_full: Option<String>,
    pub solver_status: Option<String>,
    pub capacity_waivers: Vec<Value>,
    pub parked: Vec<Value>,
    pub decisions: Vec<Value>,
    pub notes: Vec<String>,
    pub edited_student: Option<String>,
    pub edited_student_name: Option<String>,
    pub course_from: Option<String>,
    pub course_to: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct HistoryEntry {
    pub id: String,
    pub version: u32,
    pub name: String,
    /// `solve`, `open`, `late`, `rectify`, `fix-course`, `drop-course`, `remove-student` or `restore`.
    pub action: String,
    pub created_at: String,
    pub parent_id: Option<String>,
    pub parent_version: Option<u32>,
    pub parent_name: Option<String>,
    pub source_file: Option<String>,
    pub allow_saturday: bool,
    pub saturday_extras: Vec<String>,
    pub metrics_before: Option<HistoryMetrics>,
    pub metrics_after: HistoryMetrics,
    pub changes: HistoryChangeDetails,
}

#[derive(Serialize, Clone, Debug)]
pub struct HistoryState {
    pub active_id: Option<String>,
    pub entries: Vec<HistoryEntry>,
}

#[derive(Serialize, Clone, Debug)]
pub struct HistoryRef {
    pub id: String,
    pub version: u32,
    pub name: String,
    pub action: String,
    pub created_at: String,
}

impl From<&HistoryEntry> for HistoryRef {
    fn from(e: &HistoryEntry) -> Self {
        Self {
            id: e.id.clone(),
            version: e.version,
            name: e.name.clone(),
            action: e.action.clone(),
            created_at: e.created_at.clone(),
        }
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct LateDetailRecord {
    pub student_name: String,
    pub register_number: String,
    pub course_code: String,
    pub section_id: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct HistoryDetail {
    pub entry: HistoryEntry,
    pub day_loads: [u64; 6],
    pub saturday_open: bool,
    pub has_proof: bool,
    pub proof: Proof,
    pub clashes_introduced: Vec<ClashOrigin>,
    pub clashes_resolved: Vec<ClashOrigin>,
    pub late_records_added: Vec<LateDetailRecord>,
    pub children: Vec<HistoryRef>,
    pub parent: Option<HistoryRef>,
}

/// What a new version is, apart from its timetable.
pub struct NewVersion<'a> {
    pub name: &'a str,
    pub action: &'a str,
    pub parent_id: Option<&'a str>,
    /// The timetable the change was applied to; absent for a first solve or an opened folder.
    pub before: Option<&'a Snapshot>,
}

/// A trimmed, non-empty, reasonably short version name.
pub fn clean_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Enter a name for this version.".into());
    }
    Ok(name.chars().take(NAME_LIMIT).collect())
}

pub struct HistoryStore {
    root: PathBuf,
    index: HistoryIndex,
    /// Set when the existing index could not be read, so it is never overwritten.
    broken: Option<String>,
}

impl Default for HistoryStore {
    fn default() -> Self {
        Self {
            root: PathBuf::new(),
            index: HistoryIndex::default(),
            broken: Some("History storage is not available.".into()),
        }
    }
}

impl HistoryStore {
    /// Never fails: an unreadable index is set aside (or left alone) and reported on the next write.
    pub fn open(root: PathBuf) -> Self {
        let path = root.join("index.json");
        let mut broken = None;
        let mut index = match std::fs::read_to_string(&path) {
            Ok(text) if text.trim().is_empty() => HistoryIndex::default(),
            Ok(text) => serde_json::from_str(&text).unwrap_or_else(|_| {
                let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S");
                if let Err(e) = std::fs::copy(&path, root.join(format!("index.corrupt-{stamp}.json"))) {
                    broken = Some(format!("The version history is damaged and could not be backed up: {e}"));
                }
                HistoryIndex::default()
            }),
            Err(e) if e.kind() == ErrorKind::NotFound => HistoryIndex::default(),
            Err(e) => {
                broken = Some(format!("Could not read the version history: {e}"));
                HistoryIndex::default()
            }
        };

        // A version number is never reused, even for a snapshot the index no longer lists.
        let on_disk = std::fs::read_dir(root.join("snapshots"))
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|f| f.file_name().to_str()?.strip_prefix("v-")?.split('-').next()?.parse::<u32>().ok());
        let used = index.entries.iter().map(|e| e.version).chain(on_disk).max().unwrap_or(0);
        index.next_version = index.next_version.max(used + 1);
        index.schema_version = SCHEMA;
        if index.active_id.as_ref().is_some_and(|id| index.entries.iter().all(|e| &e.id != id)) {
            index.active_id = None;
        }
        Self { root, index, broken }
    }

    pub fn state(&self) -> HistoryState {
        HistoryState { active_id: self.index.active_id.clone(), entries: self.index.entries.clone() }
    }

    pub fn active_id(&self) -> Option<&str> {
        self.index.active_id.as_deref()
    }

    pub fn entry(&self, id: &str) -> Option<&HistoryEntry> {
        self.index.entries.iter().find(|e| e.id == id)
    }

    pub fn parent_of(&self, id: &str) -> Option<String> {
        let parent = self.entry(id)?.parent_id.as_deref()?;
        self.entry(parent).map(|e| e.id.clone())
    }

    /// Number of versions between `active_id` and the start of its lineage.
    pub fn undo_depth(&self, active_id: Option<&str>) -> usize {
        let Some(start) = active_id else { return 0 };
        let mut seen = HashSet::from([start.to_string()]);
        let mut next = self.parent_of(start);
        while let Some(id) = next {
            next = self.parent_of(&id);
            if !seen.insert(id) {
                break;
            }
        }
        seen.len() - 1
    }

    /// Saves `after` as the next version and makes it active. The name is also written to the
    /// run log entry the change produced, so it travels with an exported `snapshot.json`.
    pub fn record(&mut self, new: NewVersion, after: &mut Snapshot) -> Result<HistoryEntry, String> {
        self.writable()?;
        let name = clean_name(new.name)?;
        if new.action != "open" {
            if let Some(step) = after.run_log.last_mut() {
                step.name = Some(name.clone());
            }
        }

        let version = self.index.next_version;
        let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default();
        let parent = new.parent_id.and_then(|id| self.entry(id));
        let entry = HistoryEntry {
            id: format!("v-{version:04}-{:08x}", nanos as u32),
            version,
            name,
            action: new.action.to_string(),
            created_at: now_iso(),
            parent_id: parent.map(|p| p.id.clone()),
            parent_version: parent.map(|p| p.version),
            parent_name: parent.map(|p| p.name.clone()),
            source_file: source_file(new.action, after),
            allow_saturday: after.allow_saturday(),
            saturday_extras: after.saturday_extras(),
            metrics_before: new.before.map(metrics),
            metrics_after: metrics(after),
            changes: changes(new.action, new.before, after),
        };

        let folder = self.root.join("snapshots");
        std::fs::create_dir_all(&folder).map_err(|e| format!("Could not create {}: {e}", folder.display()))?;
        let file = self.snapshot_path(&entry.id);
        write_json(&file, after)?;

        let previous = self.index.clone();
        self.index.next_version += 1;
        self.index.active_id = Some(entry.id.clone());
        self.index.entries.push(entry.clone());
        if let Err(e) = self.save_or_restore(previous) {
            std::fs::remove_file(file).ok();
            return Err(e);
        }
        Ok(entry)
    }

    pub fn load_snapshot(&self, id: &str) -> Result<Snapshot, String> {
        // Only ids from the index reach the filesystem.
        let entry = self.entry(id).ok_or("That version is not in History.")?;
        let path = self.snapshot_path(&entry.id);
        let text = std::fs::read_to_string(&path)
            .map_err(|e| format!("Could not open version #{}: {e}", entry.version))?;
        serde_json::from_str(&text).map_err(|e| format!("Version #{} is damaged: {e}", entry.version))
    }

    pub fn set_active(&mut self, id: Option<String>) -> Result<(), String> {
        self.writable()?;
        if id.as_deref().is_some_and(|id| self.entry(id).is_none()) {
            return Err("That version is not in History.".into());
        }
        let previous = self.index.clone();
        self.index.active_id = id;
        self.save_or_restore(previous)
    }

    /// Drops the active pointer in memory only, for a version whose file cannot be opened.
    pub fn forget_active(&mut self) {
        self.index.active_id = None;
    }

    /// Moves the active version to `id`'s parent. The version left behind stays in History.
    pub fn step_back(&mut self, id: &str) -> Result<(String, Snapshot), String> {
        let parent = self.parent_of(id).ok_or("There is nothing to undo.")?;
        let snapshot = self.load_snapshot(&parent)?;
        self.set_active(Some(parent.clone()))?;
        Ok((parent, snapshot))
    }

    pub fn rename(&mut self, id: &str, new_name: &str) -> Result<HistoryState, String> {
        self.writable()?;
        let name = clean_name(new_name)?;
        let previous = self.index.clone();
        let entry = self
            .index
            .entries
            .iter_mut()
            .find(|e| e.id == id)
            .ok_or("That version is not in History.")?;
        entry.name = name.clone();
        let stamped = entry.action != "open";
        for child in self.index.entries.iter_mut().filter(|e| e.parent_id.as_deref() == Some(id)) {
            child.parent_name = Some(name.clone());
        }
        self.save_or_restore(previous)?;

        // The index is authoritative; updating the name inside the snapshot is best effort.
        if stamped {
            if let Ok(mut snapshot) = self.load_snapshot(id) {
                if let Some(step) = snapshot.run_log.last_mut() {
                    step.name = Some(name);
                    write_json(&self.snapshot_path(id), &snapshot).ok();
                }
            }
        }
        Ok(self.state())
    }

    pub fn detail(&self, id: &str) -> Result<HistoryDetail, String> {
        let entry = self.entry(id).ok_or("That version is not in History.")?.clone();
        let snapshot = self.load_snapshot(id)?;
        let view = view::build(&snapshot, 0);
        // An opened folder's last log entry belongs to an earlier session, not to this step.
        let step = snapshot.run_log.last().filter(|_| entry.action != "open").map(|e| e.seq);
        let origins = |pick: fn(&ClashOrigin) -> Option<u32>| -> Vec<ClashOrigin> {
            snapshot.clash_provenance.values().filter(|c| step.is_some() && pick(c) == step).cloned().collect()
        };
        let late_records_added = snapshot
            .late_enrollments
            .iter()
            .filter(|l| entry.action == "late" && Some(l.batch) == entry.changes.late_batch)
            .map(|l| LateDetailRecord {
                student_name: snapshot.students.get(&l.register_number).map(|s| s.name.clone()).unwrap_or_default(),
                register_number: l.register_number.clone(),
                course_code: l.course_code.clone(),
                section_id: l.section_id.clone(),
            })
            .collect();
        Ok(HistoryDetail {
            day_loads: view.metrics.day_loads,
            saturday_open: view.saturday_open,
            has_proof: view.has_proof,
            proof: view.proof,
            clashes_introduced: origins(|c| Some(c.first_seen_seq)),
            clashes_resolved: origins(|c| c.resolved_seq),
            late_records_added,
            children: self.index.entries.iter().filter(|e| e.parent_id.as_deref() == Some(id)).map(Into::into).collect(),
            parent: entry.parent_id.as_deref().and_then(|p| self.entry(p)).map(Into::into),
            entry,
        })
    }

    fn snapshot_path(&self, id: &str) -> PathBuf {
        self.root.join("snapshots").join(format!("{id}.json"))
    }

    fn writable(&self) -> Result<(), String> {
        self.broken.clone().map_or(Ok(()), Err)
    }

    fn save_or_restore(&mut self, previous: HistoryIndex) -> Result<(), String> {
        let saved = write_json(&self.root.join("index.json"), &self.index);
        if saved.is_err() {
            self.index = previous;
        }
        saved
    }
}

/// Writes through a temporary file, so a crash leaves either the old contents or the new.
fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let failed = |e: &dyn std::fmt::Display| format!("Could not save the version history: {e}");
    let text = serde_json::to_vec(value).map_err(|e| failed(&e))?;
    let temporary = path.with_extension("json.tmp");
    let mut file = std::fs::File::create(&temporary).map_err(|e| failed(&e))?;
    file.write_all(&text).and_then(|()| file.sync_all()).map_err(|e| failed(&e))?;
    drop(file);
    // Windows refuses the replace while a virus scanner or indexer briefly holds the target.
    let mut attempts = 0;
    while let Err(e) = std::fs::rename(&temporary, path) {
        attempts += 1;
        if attempts == 5 {
            std::fs::remove_file(&temporary).ok();
            return Err(failed(&e));
        }
        std::thread::sleep(std::time::Duration::from_millis(40));
    }
    Ok(())
}

fn metrics(snapshot: &Snapshot) -> HistoryMetrics {
    let m = view::build(snapshot, 0).metrics;
    HistoryMetrics {
        students: m.students,
        courses: m.courses,
        sections: m.sections,
        registrations: m.registrations,
        red_students: m.red_students,
        unavoidable_red: m.unavoidable_red,
        clash_weight: m.clash_weight,
    }
}

/// The workbook this step read, falling back to the one the timetable was first built from.
fn source_file(action: &str, after: &Snapshot) -> Option<String> {
    let read = after.run_log.last().filter(|_| action != "open").and_then(|e| {
        ["late", "rectified", "enrollment"].iter().find_map(|k| e.inputs.get(*k)?.as_str().map(str::to_string))
    });
    read.or_else(|| after.source.as_ref().map(|s| s.file_name.clone()))
}

fn registrations(snapshot: &Snapshot) -> BTreeSet<(&str, &str)> {
    snapshot.enrollment_rows.iter().map(|r| (r.register_number.as_str(), r.course_code.as_str())).collect()
}

fn seats(snapshot: &Snapshot) -> BTreeMap<(&str, &str), &str> {
    snapshot
        .course_sections
        .iter()
        .flat_map(|(code, list)| {
            list.iter().flat_map(move |s| {
                s.enrolled_students.iter().map(move |r| ((r.as_str(), code.as_str()), s.section_id.as_str()))
            })
        })
        .collect()
}

fn changes(action: &str, before: Option<&Snapshot>, after: &Snapshot) -> HistoryChangeDetails {
    let mut out = HistoryChangeDetails::default();
    if action == "open" {
        return out;
    }
    if let Some(step) = after.run_log.last() {
        out.late_batch = step.batch.filter(|_| action == "late");
        out.on_full = step.inputs.get("on_full").and_then(Value::as_str).map(str::to_string);
        out.solver_status = step.solver_status.clone();
        out.capacity_waivers = step.capacity_waivers.clone();
        out.parked = step.parked.clone();
        out.decisions = step.decisions.clone();
        out.notes = step.notes.clone();
        out.clashes_introduced = step.clashes_introduced;
        out.clashes_resolved = step.clashes_resolved;
    }
    out.students_added =
        after.students.keys().filter(|r| before.is_none_or(|b| !b.students.contains_key(*r))).count();
    let now = registrations(after);
    // A first timetable adds everything; listing every course and section would say nothing.
    let Some(before) = before else {
        out.registrations_added = now.len();
        return out;
    };
    let was = registrations(before);
    let added: Vec<_> = now.difference(&was).copied().collect();
    let removed: Vec<_> = was.difference(&now).copied().collect();
    out.registrations_added = added.len();
    out.registrations_removed = removed.len();
    out.students_removed = before.students.keys().filter(|r| !after.students.contains_key(*r)).count();
    out.courses_added =
        after.course_sections.keys().filter(|c| !before.course_sections.contains_key(*c)).cloned().collect();
    out.courses_removed =
        before.course_sections.keys().filter(|c| !after.course_sections.contains_key(*c)).cloned().collect();

    let ids = |s: &Snapshot| -> BTreeSet<String> {
        s.course_sections.values().flatten().map(|x| x.section_id.clone()).collect()
    };
    out.sections_created = ids(after).difference(&ids(before)).cloned().collect();
    let old_seats = seats(before);
    out.students_moved_between_sections = seats(after)
        .iter()
        .filter(|(key, section)| old_seats.get(*key).is_some_and(|old| old != *section))
        .map(|(key, _)| key.0)
        .collect::<BTreeSet<_>>()
        .len();

    if matches!(action, "fix-course" | "drop-course") {
        if let Some(&(register, code)) = removed.first() {
            out.edited_student = Some(register.to_string());
            out.edited_student_name = before.students.get(register).map(|s| s.name.clone());
            out.course_from = Some(code.to_string());
            out.course_to = added.first().map(|a| a.1.to_string());
        }
    }
    if action == "remove-student" {
        if let Some(&(register, _)) = removed.first() {
            out.edited_student = Some(register.to_string());
            out.edited_student_name = before.students.get(register).map(|s| s.name.clone());
        }
    }
    out
}
