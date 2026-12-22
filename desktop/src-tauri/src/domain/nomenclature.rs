//! Short program labels for exports, matching the CLI's abbreviation rules.

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;
use std::sync::{LazyLock, RwLock, RwLockReadGuard};

static MAP: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../assets/programNomenclatureMap.json")).expect("bundled nomenclature map")
});

static COMPACT: LazyLock<HashMap<String, String>> =
    LazyLock::new(|| MAP.iter().map(|(k, v)| (compact(k), v.clone())).collect());

static DEGREE_PREFIX: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(b\.?tech|m\.?tech(\(integrated\))?|b\.?arch|b\.?des|int\.?\s*m\.?tech)\.?-?").expect("regex")
});

const FALLBACK: [(&str, &str); 12] = [
    ("computer science and engineering", "CSE"),
    ("artificial intelligence and machine learning", "AIML"),
    ("electronics and communication engineering", "ECE"),
    ("electrical and electronics engineering", "EEE"),
    ("electronics and communication", "ECE"),
    ("artificial intelligence", "AI"),
    ("information technology", "IT"),
    ("mechanical engineering", "MECH"),
    ("computer science", "CS"),
    ("machine learning", "ML"),
    ("civil engineering", "CIVIL"),
    ("data science", "DS"),
];

/// A short name the user added or changed.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Entry {
    pub program: String,
    pub short: String,
}

/// The user's entries, keyed by `compact` program name. They win over the bundled map.
static CUSTOM: LazyLock<RwLock<BTreeMap<String, Entry>>> = LazyLock::new(RwLock::default);

fn custom() -> RwLockReadGuard<'static, BTreeMap<String, Entry>> {
    CUSTOM.read().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Reads the saved entries; a missing or unreadable file means there are none.
pub fn load(file: &Path) {
    let entries: Vec<Entry> =
        std::fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    *CUSTOM.write().unwrap_or_else(|poisoned| poisoned.into_inner()) =
        entries.into_iter().map(|e| (compact(&e.program), e)).collect();
}

/// Applies `change` to the user's entries and saves them. Nothing changes if saving fails.
fn update(file: &Path, change: impl FnOnce(&mut BTreeMap<String, Entry>)) -> Result<(), String> {
    let mut current = CUSTOM.write().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut next = current.clone();
    change(&mut next);
    let failed = |e: &dyn std::fmt::Display| format!("The nomenclature could not be saved: {e}");
    let json = serde_json::to_vec_pretty(&next.values().collect::<Vec<_>>()).map_err(|e| failed(&e))?;
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder).map_err(|e| failed(&e))?;
    }
    std::fs::write(file, json).map_err(|e| failed(&e))?;
    *current = next;
    Ok(())
}

/// Adds or replaces entries.
pub fn save(file: &Path, entries: &[Entry]) -> Result<(), String> {
    let cleaned: Vec<Entry> = entries
        .iter()
        .map(|e| Entry { program: e.program.trim().to_string(), short: e.short.trim().to_string() })
        .collect();
    if cleaned.iter().any(|e| compact(&e.program).is_empty() || e.short.is_empty()) {
        return Err("Enter both the program and its short name.".into());
    }
    update(file, |map| map.extend(cleaned.into_iter().map(|e| (compact(&e.program), e))))
}

/// Drops the user's entry; a bundled short name applies again if there is one.
pub fn remove(file: &Path, program: &str) -> Result<(), String> {
    update(file, |map| {
        map.remove(&compact(program));
    })
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    BuiltIn,
    Custom,
    /// No entry: the short name was worked out from the program's words.
    Guessed,
}

#[derive(Serialize, Clone, Debug)]
pub struct Row {
    pub program: String,
    pub short: String,
    pub source: Source,
    pub in_timetable: bool,
}

/// The entry, custom first, that names `program`.
fn matching(program: &str) -> Option<String> {
    let base = normalize(program);
    let stripped = DEGREE_PREFIX.replace(&base, "").trim().to_string();
    let keys = [compact(&base), compact(&stripped)];
    let custom = custom();
    keys.iter().find(|k| custom.contains_key(*k)).or_else(|| keys.iter().find(|k| COMPACT.contains_key(*k))).cloned()
}

/// The bundled map's lower-case keys, capitalised for display.
fn title_case(key: &str) -> String {
    let mut start = true;
    let mut out = String::new();
    for word in key.replacen(".-", ". - ", 1).split(' ') {
        if !out.is_empty() {
            out.push(' ');
        }
        if !start && matches!(word, "and" | "of" | "with" | "in") {
            out.push_str(word);
            continue;
        }
        start = false;
        let mut capital = true;
        for c in word.chars() {
            out.push(if capital { c.to_ascii_uppercase() } else { c });
            capital = matches!(c, '.' | '(');
        }
    }
    out
}

/// Every known short name, plus the timetable's programs that have none.
pub fn rows(programs: &BTreeSet<&str>) -> Vec<Row> {
    let mut out: BTreeMap<String, Row> = BTreeMap::new();
    let bundled: BTreeMap<&String, &String> = MAP.iter().collect();
    // Dotted spellings sort first, so they are the ones shown.
    for (key, short) in bundled {
        out.entry(compact(key)).or_insert_with(|| Row {
            program: title_case(key),
            short: short.clone(),
            source: Source::BuiltIn,
            in_timetable: false,
        });
    }
    for (key, entry) in custom().iter() {
        let row = Row { program: entry.program.clone(), short: entry.short.clone(), source: Source::Custom, in_timetable: false };
        out.insert(key.clone(), row);
    }
    for &program in programs.iter().filter(|p| !p.trim().is_empty()) {
        match matching(program) {
            Some(key) => {
                if let Some(row) = out.get_mut(&key) {
                    row.in_timetable = true;
                }
            }
            None => {
                out.entry(compact(program)).or_insert_with(|| Row {
                    program: program.to_string(),
                    short: abbreviate(program),
                    source: Source::Guessed,
                    in_timetable: true,
                });
            }
        }
    }
    let mut rows: Vec<Row> = out.into_values().collect();
    rows.sort_by(|a, b| a.program.to_lowercase().cmp(&b.program.to_lowercase()));
    rows
}

fn compact(s: &str) -> String {
    s.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_lowercase()).collect()
}

fn normalize(s: &str) -> String {
    let lower = s.trim().to_lowercase().replace(['–', '—'], "-");
    let spaced = lower.split_whitespace().collect::<Vec<_>>().join(" ");
    spaced.replace(" - ", "-").replace("- ", "-").replace(" -", "-").replace(". ", ".").replace(" .", ".")
}

pub fn abbreviate(program: &str) -> String {
    if program.trim().is_empty() {
        return String::new();
    }
    let base = normalize(program);
    let stripped = DEGREE_PREFIX.replace(&base, "").trim().to_string();
    if let Some(e) = [&base, &stripped].iter().find_map(|k| custom().get(&compact(k)).cloned()) {
        return e.short;
    }
    for key in [&base, &base.replace('.', ""), &stripped, &stripped.replace('.', "")] {
        if let Some(v) = MAP.get(key.as_str()) {
            return v.clone();
        }
    }
    for key in [&base, &stripped] {
        if let Some(v) = COMPACT.get(&compact(key)) {
            return v.clone();
        }
    }

    let mut lower = program.trim().to_lowercase();
    for prefix in ["b.tech.-", "b.tech-", "b.tech.", "b.tech "] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            lower = rest.to_string();
            break;
        }
    }
    if let Some((_, abbr)) = FALLBACK.iter().find(|(key, _)| lower.contains(key)) {
        return (*abbr).to_string();
    }
    let skip = ["b", "tech", "m", "of", "and", "in", "the", "with", "engineering"];
    let caps: String = lower
        .split_whitespace()
        .filter(|w| !skip.contains(w) && w.len() > 1 && w.starts_with(|c: char| c.is_ascii_alphabetic()))
        .filter_map(|w| w.chars().next())
        .map(|c| c.to_ascii_uppercase())
        .take(4)
        .collect();
    if caps.is_empty() {
        program.chars().take(6).collect::<String>().to_uppercase()
    } else {
        caps
    }
}

/// Comma-separated, de-duplicated abbreviations.
pub fn format_programs(programs: &[String]) -> String {
    let mut out: Vec<String> = Vec::new();
    for p in programs {
        let a = abbreviate(p);
        if !a.is_empty() && !out.contains(&a) {
            out.push(a);
        }
    }
    out.join(", ")
}
