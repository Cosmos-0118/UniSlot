//! Core data types. JSON field names match the UniSlot CLI `snapshot.json` schema.

pub mod nomenclature;
pub mod sections;

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashSet;

pub const DAY_NAMES: [&str; 6] = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
pub const SATURDAY: u8 = 5;
pub const MON_FRI: u8 = 0b01_1111;
pub const MON_SAT: u8 = 0b11_1111;
pub const TIMING: &str = "5:00 PM - 7:00 PM";
pub const OBJECTIVE_POLICY: &str = "red-first-v1";
pub const SLOT_MODEL: &str = "weekday-v2";
pub const SCHEMA_VERSION: u32 = 2;

/// Mathematics codes (`21MAB101T`, `MA101`, `MAT201`) may use Saturday when enabled.
pub fn is_math_course(code: &str) -> bool {
    code.to_ascii_uppercase()
        .trim_start_matches(|c: char| c.is_ascii_digit())
        .starts_with("MA")
}

/// Allowed-weekday bitmask for a course under the Saturday policy.
pub fn course_domain(code: &str, allow_saturday_for_math: bool, extras: &[String]) -> u8 {
    let extra = extras.iter().any(|e| e.eq_ignore_ascii_case(code));
    if extra || (allow_saturday_for_math && is_math_course(code)) {
        MON_SAT
    } else {
        MON_FRI
    }
}

/// Splits pasted course codes on commas, semicolons and whitespace; upper-cased and de-duplicated.
pub fn normalize_codes(raw: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for part in raw
        .iter()
        .flat_map(|r| r.split(|c: char| c == ',' || c == ';' || c.is_whitespace()))
    {
        let code = part.trim().to_ascii_uppercase();
        if !code.is_empty() && !out.contains(&code) {
            out.push(code);
        }
    }
    out
}

pub fn is_placeholder_faculty(name: &str) -> bool {
    name.starts_with("Planning:")
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct EnrollmentRow {
    pub program: String,
    pub register_number: String,
    pub student_name: String,
    #[serde(default)]
    pub mobile_number: Option<String>,
    #[serde(default)]
    pub email_id: Option<String>,
    pub course_code: String,
    pub course_title: String,
    #[serde(default)]
    pub faculty: Option<String>,
    #[serde(default)]
    pub registration_type: Option<String>,
    #[serde(default)]
    pub remarks: Option<String>,
    #[serde(default)]
    pub adl_remarks: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Student {
    pub register_number: String,
    pub name: String,
    #[serde(default)]
    pub program: String,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub mobile: Option<String>,
    pub enrolled_courses: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Section {
    pub section_id: String,
    pub course_code: String,
    #[serde(default)]
    pub course_title: String,
    pub section_number: u32,
    #[serde(default)]
    pub faculty: Option<String>,
    pub capacity: usize,
    #[serde(default)]
    pub enrolled_students: Vec<String>,
    #[serde(default)]
    pub programs: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SnapshotSource {
    pub file_name: String,
    pub sha256: String,
    pub bytes: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LateRecord {
    pub register_number: String,
    pub course_code: String,
    pub batch: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section_id: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct RunLogEntry {
    pub seq: u32,
    pub at: String,
    pub mode: String,
    /// The name the user gave this change in the desktop app.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub batch: Option<u32>,
    pub inputs: Map<String, Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seed: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub solver_status: Option<String>,
    pub students_before: usize,
    pub students_after: usize,
    pub students_added: usize,
    pub registrations_added: usize,
    pub courses_added: usize,
    pub sections_created: Vec<String>,
    pub students_moved_between_sections: usize,
    pub capacity_waivers: Vec<Value>,
    pub parked: Vec<Value>,
    pub red_before: usize,
    pub red_after: usize,
    pub clashes_introduced: usize,
    pub clashes_resolved: usize,
    pub decisions: Vec<Value>,
    pub notes: Vec<String>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ClashOrigin {
    pub register_number: String,
    pub student_name: String,
    pub day: String,
    pub courses: Vec<String>,
    pub first_seen_seq: u32,
    pub first_seen_at: String,
    pub operation: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub batch: Option<u32>,
    pub cause: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolved_seq: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolved_at: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Snapshot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub objective_policy: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schema_version: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<SnapshotSource>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot_model: Option<String>,
    pub slot_assignments: IndexMap<String, u32>,
    #[serde(rename = "courseSections")]
    pub course_sections: IndexMap<String, Vec<Section>>,
    #[serde(default)]
    pub students: IndexMap<String, Student>,
    #[serde(default, rename = "enrollmentRows")]
    pub enrollment_rows: Vec<EnrollmentRow>,
    #[serde(default, rename = "allowSaturdayForMath", skip_serializing_if = "Option::is_none")]
    pub allow_saturday_for_math: Option<bool>,
    #[serde(default, rename = "saturdayExtraCourseCodes", skip_serializing_if = "Option::is_none")]
    pub saturday_extra_course_codes: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub late_enrollments: Vec<LateRecord>,
    #[serde(default)]
    pub run_log: Vec<RunLogEntry>,
    #[serde(default)]
    pub clash_provenance: IndexMap<String, ClashOrigin>,
    #[serde(default)]
    pub section_lanes: IndexMap<String, u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proven_optimal: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proven_levels: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub red_bound: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub red_gap: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clash_bound: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clash_gap: Option<u64>,
    /// Fields written by other UniSlot versions are preserved verbatim.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Snapshot {
    pub fn allow_saturday(&self) -> bool {
        match self.allow_saturday_for_math {
            Some(v) => v,
            None => self.course_days().iter().any(|(code, &d)| d == SATURDAY && is_math_course(code)),
        }
    }

    pub fn saturday_extras(&self) -> Vec<String> {
        normalize_codes(self.saturday_extra_course_codes.as_deref().unwrap_or(&[]))
    }

    /// Weekday of each course (all of its sections share it).
    pub fn course_days(&self) -> IndexMap<String, u8> {
        self.course_sections
            .iter()
            .filter_map(|(code, sections)| {
                let day = sections.iter().find_map(|s| self.slot_assignments.get(&s.section_id))?;
                Some((code.clone(), *day as u8))
            })
            .collect()
    }

    /// Registrations left unseated on purpose; they neither attend nor clash.
    pub fn unseated(&self) -> HashSet<(&str, &str)> {
        let mut out: HashSet<(&str, &str)> = self
            .run_log
            .iter()
            .flat_map(|entry| &entry.parked)
            .filter_map(|p| Some((p.get("register_number")?.as_str()?, p.get("course_code")?.as_str()?)))
            .collect();
        for (code, sections) in &self.course_sections {
            for register in sections.iter().flat_map(|s| &s.enrolled_students) {
                out.remove(&(register.as_str(), code.as_str()));
            }
        }
        out
    }
    pub fn set_extra_u64(&mut self, key: &str, value: u64) {
        self.extra.insert(key.into(), value.into());
    }

    /// Bounds only describe the timetable the solver produced; edits invalidate them.
    pub fn clear_proof(&mut self) {
        self.proven_optimal = None;
        self.proven_levels = None;
        self.red_bound = None;
        self.red_gap = None;
        self.clash_bound = None;
        self.clash_gap = None;
    }

    pub fn course_title(&self, code: &str) -> String {
        self.course_sections
            .get(code)
            .and_then(|s| s.first())
            .map(|s| s.course_title.clone())
            .unwrap_or_default()
    }
}
