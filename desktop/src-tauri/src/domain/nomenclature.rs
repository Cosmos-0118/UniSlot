//! Short program labels for exports, matching the CLI's abbreviation rules.

use regex::Regex;
use std::collections::HashMap;
use std::sync::LazyLock;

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
