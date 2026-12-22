//! Enrollment workbook reader and pre-solve data-quality audit.
//! Column aliases and value cleaning mirror `src/modules/scheduling/parse/parser.ts`.

use crate::domain::{self, EnrollmentRow, SnapshotSource, MON_FRI};
use calamine::{open_workbook_auto_from_rs, Data, Reader};
use regex::Regex;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::io::Cursor;
use std::path::Path;
use std::sync::LazyLock;

const MAX_LISTED_ISSUES: usize = 200;

#[derive(Clone, Debug, Serialize)]
pub struct Issue {
    pub row: Option<usize>,
    pub category: &'static str,
    /// The register number or course code concerned; empty for whole-file problems.
    pub subject: String,
    pub detail: String,
    pub message: String,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct DataStats {
    pub total_rows: usize,
    pub students: usize,
    pub courses: usize,
    pub registrations: usize,
    pub split_courses: usize,
    pub sections: usize,
    pub over_limit_students: usize,
    pub math_courses: usize,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct DataReport {
    pub ok: bool,
    pub file_name: String,
    pub errors: Vec<Issue>,
    pub warnings: Vec<Issue>,
    pub error_count: usize,
    pub warning_count: usize,
    pub stats: DataStats,
}

impl DataReport {
    fn error(&mut self, row: Option<usize>, category: &'static str, subject: &str, detail: String, message: String) {
        self.error_count += 1;
        if self.errors.len() < MAX_LISTED_ISSUES {
            self.errors.push(Issue { row, category, subject: subject.into(), detail, message });
        }
    }
    fn warn(&mut self, row: Option<usize>, category: &'static str, subject: &str, detail: String, message: String) {
        self.warning_count += 1;
        if self.warnings.len() < MAX_LISTED_ISSUES {
            self.warnings.push(Issue { row, category, subject: subject.into(), detail, message });
        }
    }
    /// The blocking problems as one human-readable message.
    pub fn blocking_message(&self) -> String {
        let listed: Vec<String> = self
            .errors
            .iter()
            .take(5)
            .map(|e| match e.row {
                Some(row) => format!("Row {row}: {}", e.message),
                None => e.message.clone(),
            })
            .collect();
        format!("The workbook has {} blocking problem(s). {}", self.error_count, listed.join("; "))
    }
}

#[derive(Clone, Debug)]
pub struct ParsedWorkbook {
    /// Cleaned rows, de-duplicated on (register number, course code).
    pub rows: Vec<EnrollmentRow>,
    pub report: DataReport,
    pub source: SnapshotSource,
}

const ALIASES: &[(&str, &str)] = &[
    ("program", "program"),
    ("programme", "program"),
    ("branch", "program"),
    ("dept", "program"),
    ("department", "program"),
    ("course", "program"),
    ("degree", "program"),
    ("stream", "program"),
    ("register number", "register_number"),
    ("register no", "register_number"),
    ("reg no", "register_number"),
    ("registration number", "register_number"),
    ("registration no", "register_number"),
    ("student id", "register_number"),
    ("regno", "register_number"),
    ("roll no", "register_number"),
    ("roll number", "register_number"),
    ("id", "register_number"),
    ("student name", "student_name"),
    ("name", "student_name"),
    ("full name", "student_name"),
    ("student", "student_name"),
    ("name of student", "student_name"),
    ("mobile number", "mobile_number"),
    ("mobile no", "mobile_number"),
    ("mobile", "mobile_number"),
    ("phone", "mobile_number"),
    ("contact", "mobile_number"),
    ("email id", "email_id"),
    ("email", "email_id"),
    ("email address", "email_id"),
    ("course code", "course_code"),
    ("code", "course_code"),
    ("subject code", "course_code"),
    ("course id", "course_code"),
    ("course title", "course_title"),
    ("title", "course_title"),
    ("course name", "course_title"),
    ("subject", "course_title"),
    ("faculty", "faculty"),
    ("faculty name", "faculty"),
    ("instructor", "faculty"),
    ("teacher", "faculty"),
    ("registration type", "registration_type"),
    ("remarks", "remarks"),
    ("adl remarks", "adl_remarks"),
    ("additional remarks", "adl_remarks"),
    ("comments", "remarks"),
];

const REQUIRED: [(&str, &str); 5] = [
    ("program", "Program"),
    ("register_number", "Register Number"),
    ("student_name", "Student Name"),
    ("course_code", "Course Code"),
    ("course_title", "Course Title"),
];

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("valid regex")
}

static NAME_NOISE: LazyLock<[Regex; 3]> = LazyLock::new(|| {
    [regex(r"(?i)\b[A-Z]{2}\d+[A-Z]*\d*\b"), regex(r"\S+@\S+\.\S+"), regex(r"\b\d{10,}\b")]
});
static EMAIL: LazyLock<Regex> = LazyLock::new(|| regex(r"[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}"));
static PROGRAM_FIXES: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
    [
        (r"(?i)b\.?\s*tech\.?", "B.Tech"),
        (r"(?i)m\.?\s*tech\.?", "M.Tech"),
        (r"(?i)cse", "CSE"),
        (r"(?i)ece", "ECE"),
        (r"(?i)eee", "EEE"),
        (r"(?i)\bit\b", "IT"),
        (r"(?i)aiml", "AIML"),
    ]
    .into_iter()
    .map(|(p, r)| (regex(p), r))
    .collect()
});

fn clean_string(value: &str) -> String {
    value
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .filter(char::is_ascii)
        .collect()
}

pub fn clean_register_number(value: &str) -> String {
    clean_string(value)
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect::<String>()
        .to_ascii_uppercase()
}

pub fn clean_course_code(value: &str) -> String {
    clean_string(value).replace(' ', "").to_ascii_uppercase()
}

fn capitalize_words(value: &str) -> String {
    let mut in_word = false;
    value
        .chars()
        .map(|c| {
            let start = !in_word;
            in_word = c.is_ascii_alphanumeric() || c == '_';
            if start {
                c.to_ascii_uppercase()
            } else {
                c
            }
        })
        .collect()
}

fn clean_name(value: &str) -> String {
    let mut s = clean_string(value);
    for noise in NAME_NOISE.iter() {
        s = noise.replace_all(&s, "").into_owned();
    }
    capitalize_words(&s.split_whitespace().collect::<Vec<_>>().join(" "))
}

fn clean_program(value: &str) -> String {
    let mut s = clean_string(value);
    for (pattern, replacement) in PROGRAM_FIXES.iter() {
        s = pattern.replace_all(&s, *replacement).into_owned();
    }
    s.trim().to_string()
}

fn clean_mobile(value: &str) -> Option<String> {
    let mut digits: String = value.chars().filter(char::is_ascii_digit).collect();
    if digits.len() == 12 && digits.starts_with("91") {
        digits.drain(..2);
    } else if digits.len() == 11 && digits.starts_with('0') {
        digits.drain(..1);
    }
    (digits.len() == 10).then_some(digits)
}

fn clean_email(value: &str) -> Option<String> {
    EMAIL.find(&clean_string(value).to_lowercase()).map(|m| m.as_str().to_string())
}

fn optional(value: &str) -> Option<String> {
    Some(clean_string(value)).filter(|s| !s.is_empty())
}

fn header_key(cell: &str) -> String {
    cell.chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || c.is_whitespace())
        .collect::<String>()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Maps field name to column index. Exact aliases win over fuzzy (word-subset) matches.
fn map_columns(headers: &[String]) -> HashMap<&'static str, usize> {
    let keys: Vec<String> = headers.iter().map(|h| header_key(h)).collect();
    let mut columns: HashMap<&'static str, usize> = HashMap::new();
    let mut used = HashSet::new();
    for (i, key) in keys.iter().enumerate() {
        if let Some(&(_, field)) = ALIASES.iter().find(|(alias, _)| alias == key) {
            if !columns.contains_key(field) {
                columns.insert(field, i);
                used.insert(i);
            }
        }
    }
    for (i, key) in keys.iter().enumerate() {
        if used.contains(&i) || key.is_empty() {
            continue;
        }
        let words: HashSet<&str> = key.split(' ').collect();
        let fuzzy = ALIASES
            .iter()
            .find(|(alias, field)| !columns.contains_key(field) && alias.split(' ').all(|w| words.contains(w)));
        if let Some(&(_, field)) = fuzzy {
            columns.insert(field, i);
            used.insert(i);
        }
    }
    for (field, _) in REQUIRED {
        if columns.contains_key(field) {
            continue;
        }
        let joined = |k: &str| k.replace(' ', "_");
        if let Some(i) = (0..keys.len())
            .find(|i| !used.contains(i) && !keys[*i].is_empty() && (joined(&keys[*i]).contains(field) || field.contains(&joined(&keys[*i]))))
        {
            columns.insert(field, i);
            used.insert(i);
        }
    }
    columns
}

/// Program and short-name pairs from the first sheet's `Courses Offered` and `Nomenclature` columns.
pub fn read_nomenclature(path: &std::path::Path) -> Result<Vec<(String, String)>, String> {
    let failed = |e: &dyn std::fmt::Display| format!("The file could not be read as an Excel workbook: {e}");
    let bytes = std::fs::read(path).map_err(|e| failed(&e))?;
    let mut workbook = open_workbook_auto_from_rs(Cursor::new(bytes)).map_err(|e| failed(&e))?;
    let sheet = workbook.worksheet_range_at(0).ok_or("The workbook has no sheets.")?.map_err(|e| failed(&e))?;
    let mut columns = None;
    let mut out = Vec::new();
    for row in sheet.rows() {
        let cells: Vec<String> = row.iter().map(|c| cell_text(c).trim().to_string()).collect();
        let Some((program, short)) = columns else {
            let find = |names: &[&str]| cells.iter().position(|c| names.contains(&c.to_lowercase().as_str()));
            columns = find(&["courses offered", "program", "programme"]).zip(find(&["nomenclature", "short name"]));
            continue;
        };
        match (cells.get(program), cells.get(short)) {
            (Some(p), Some(s)) if !p.is_empty() && !s.is_empty() => out.push((p.clone(), s.clone())),
            _ => {}
        }
    }
    if out.is_empty() {
        return Err("No rows found. The sheet needs 'Courses Offered' and 'Nomenclature' columns.".into());
    }
    Ok(out)
}
fn cell_text(cell: &Data) -> String {
    match cell {
        Data::Empty | Data::Error(_) => String::new(),
        Data::String(s) => s.clone(),
        // Numeric register/mobile numbers must not pick up a ".0" suffix.
        Data::Float(f) if f.fract() == 0.0 && f.abs() < 1e18 => format!("{}", *f as i64),
        other => other.to_string(),
    }
}

fn header_row(rows: &[Vec<String>]) -> usize {
    const KEYWORDS: [&str; 7] = ["register", "name", "course", "code", "program", "student", "branch"];
    rows.iter()
        .take(10)
        .position(|row| {
            let text = row.join(" ").to_lowercase();
            KEYWORDS.iter().filter(|k| text.contains(*k)).count() >= 3
        })
        .unwrap_or(0)
}

pub fn read_workbook(path: &Path) -> Result<ParsedWorkbook, String> {
    let file_name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let bytes = std::fs::read(path).map_err(|e| format!("Could not read {file_name}: {e}"))?;
    let source = SnapshotSource {
        file_name: file_name.clone(),
        sha256: Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect(),
        bytes: bytes.len() as u64,
    };
    let not_excel = |e: &dyn std::fmt::Display| format!("{file_name} is not a readable Excel workbook: {e}");
    let mut workbook = open_workbook_auto_from_rs(Cursor::new(bytes)).map_err(|e| not_excel(&e))?;
    let (first_row, sheet) = match workbook.worksheet_range_at(0) {
        Some(Ok(range)) => (
            range.start().map_or(0, |s| s.0 as usize),
            range.rows().map(|r| r.iter().map(cell_text).collect()).collect::<Vec<Vec<String>>>(),
        ),
        Some(Err(e)) => return Err(not_excel(&e)),
        None => (0, Vec::new()),
    };
    let (rows, mut report) = parse_rows(&sheet, first_row);
    report.file_name = file_name;
    Ok(ParsedWorkbook { rows, report, source })
}

/// Cleans and audits the first sheet's cells. `first_row` is the zero-based sheet row of `sheet[0]`.
pub fn parse_rows(sheet: &[Vec<String>], first_row: usize) -> (Vec<EnrollmentRow>, DataReport) {
    let mut report = DataReport::default();
    let mut rows: Vec<EnrollmentRow> = Vec::new();
    if sheet.is_empty() {
        let message = "The workbook is empty.";
        report.error(None, "file", "", message.into(), message.into());
        return (rows, report);
    }
    let header = header_row(sheet);
    let columns = map_columns(&sheet[header]);
    let missing: Vec<&str> = REQUIRED.iter().filter(|(f, _)| !columns.contains_key(f)).map(|(_, l)| *l).collect();
    if !missing.is_empty() {
        let fields = missing.join(", ");
        let message = format!("Missing required column(s): {fields}.");
        report.error(None, "columns", "", fields, message);
        return (rows, report);
    }

    let mut seen: HashSet<(String, String)> = HashSet::new();
    let mut names: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
    let mut titles: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
    let mut faculty: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();

    for (offset, cells) in sheet.iter().enumerate().skip(header + 1) {
        if cells.iter().all(|c| c.trim().is_empty()) {
            continue;
        }
        report.stats.total_rows += 1;
        let row_number = first_row + offset + 1;
        let get = |field: &str| columns.get(field).and_then(|&i| cells.get(i)).map_or("", String::as_str);

        let row = EnrollmentRow {
            program: clean_program(get("program")),
            register_number: clean_register_number(get("register_number")),
            student_name: clean_name(get("student_name")),
            mobile_number: clean_mobile(get("mobile_number")),
            email_id: clean_email(get("email_id")),
            course_code: clean_course_code(get("course_code")),
            course_title: capitalize_words(&clean_string(get("course_title"))),
            faculty: optional(get("faculty")).filter(|f| !domain::is_placeholder_faculty(f)),
            registration_type: optional(get("registration_type")),
            remarks: optional(get("remarks")),
            adl_remarks: optional(get("adl_remarks")),
        };
        let values = [&row.program, &row.register_number, &row.student_name, &row.course_code, &row.course_title];
        let empty: Vec<&str> = values.iter().zip(REQUIRED).filter(|(v, _)| v.is_empty()).map(|(_, (_, l))| l).collect();
        if !empty.is_empty() {
            let fields = empty.join(", ");
            let message = format!("Empty required field(s): {fields}.");
            report.error(Some(row_number), "empty", &row.register_number, fields, message);
            continue;
        }

        // Keyed case-insensitively; the value keeps the spelling for display.
        names.entry(row.register_number.clone()).or_default().insert(row.student_name.to_lowercase(), row.student_name.clone());
        titles.entry(row.course_code.clone()).or_default().insert(row.course_title.to_lowercase(), row.course_title.clone());
        if let Some(f) = &row.faculty {
            faculty.entry(row.course_code.clone()).or_default().insert(f.clone());
        }
        if !seen.insert((row.register_number.clone(), row.course_code.clone())) {
            report.warn(
                Some(row_number),
                "duplicate",
                &row.register_number,
                row.course_code.clone(),
                format!("{} is listed twice for {}; the extra row is ignored.", row.register_number, row.course_code),
            );
            continue;
        }
        rows.push(row);
    }

    for (course, set) in faculty.iter().filter(|(_, s)| s.len() > 1) {
        let list = set.iter().map(String::as_str).collect::<Vec<_>>().join(", ");
        let message = format!("Course {course} has conflicting faculty: {list}.");
        report.error(None, "faculty", course, list, message);
    }
    for (register, set) in names.iter().filter(|(_, s)| s.len() > 1) {
        let list = set.values().map(String::as_str).collect::<Vec<_>>().join(" / ");
        report.warn(None, "name", register, list, format!("Register number {register} appears with different names."));
    }
    for (course, set) in titles.iter().filter(|(_, s)| s.len() > 1) {
        let list = set.values().map(String::as_str).collect::<Vec<_>>().join(" / ");
        report.warn(None, "title", course, list, format!("Course {course} appears with different titles."));
    }
    if rows.is_empty() && report.error_count == 0 {
        let message = "No enrollment rows were found below the header.";
        report.error(None, "file", "", message.into(), message.into());
    }

    let (students, courses) = domain::sections::canonical(&rows);
    let over: Vec<&domain::Student> = students
        .values()
        .filter(|s| s.enrolled_courses.len() > MON_FRI.count_ones() as usize)
        .collect();
    for student in &over {
        let count = student.enrolled_courses.len();
        report.warn(
            None,
            "overload",
            &student.register_number,
            format!("{count} courses"),
            format!(
                "{} is enrolled in {count} courses, so a clash is certain on a Monday-Friday timetable.",
                student.register_number
            ),
        );
    }
    let section_counts: Vec<usize> = courses
        .iter()
        .map(|(code, c)| domain::sections::split_course(code, "", c.enrollment).len())
        .collect();
    report.stats = DataStats {
        total_rows: report.stats.total_rows,
        students: students.len(),
        courses: courses.len(),
        registrations: rows.len(),
        split_courses: section_counts.iter().filter(|&&n| n > 1).count(),
        sections: section_counts.iter().sum(),
        over_limit_students: over.len(),
        math_courses: courses.keys().filter(|c| domain::is_math_course(c)).count(),
    };
    report.ok = report.error_count == 0;
    (rows, report)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet(lines: &[&str]) -> Vec<Vec<String>> {
        lines.iter().map(|l| l.split('|').map(str::to_string).collect()).collect()
    }

    #[test]
    fn aliases_and_cleaning() {
        let (rows, report) = parse_rows(
            &sheet(&[
                "Name list||||||",
                "Sno.|Programme|Reg. No.|Name of Student|Subject Code|Course Name|Mobile No",
                "1|b tech cse|0012 ab|jane  doe|21mab 101t|calculus|+91 98765 43210",
            ]),
            0,
        );
        assert!(report.ok, "{report:?}");
        let row = &rows[0];
        assert_eq!(row.register_number, "0012AB");
        assert_eq!(row.course_code, "21MAB101T");
        assert_eq!(row.student_name, "Jane Doe");
        assert_eq!(row.program, "B.Tech CSE");
        assert_eq!(row.mobile_number.as_deref(), Some("9876543210"));
    }

    #[test]
    fn blocking_errors_and_warnings() {
        let header = "Program|Register Number|Student Name|Course Code|Course Title|Faculty";
        let (_, report) = parse_rows(&sheet(&["Program|Name"]), 0);
        assert!(!report.ok && report.errors[0].category == "columns");
        let (rows, report) = parse_rows(
            &sheet(&[header, "P|R1|A|C1|T|X", "P|R1|A|C1|T|X", "P|R2|B|C1|T|Y", "P||C|C1|T|"]),
            0,
        );
        assert_eq!(rows.len(), 2);
        assert_eq!(report.error_count, 2, "{:?}", report.errors);
        assert_eq!(report.warning_count, 1);
    }
}
