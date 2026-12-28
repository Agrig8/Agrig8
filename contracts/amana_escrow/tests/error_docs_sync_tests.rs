//! Issue #273 — fails when `docs/contract-error-codes.md` drifts from the
//! error code constants in `src/lib.rs`.
//!
//! Every string constant inside a `pub mod *_errors` block of the contract
//! must appear as a backticked row in the documented code tables.

extern crate std;

use std::collections::BTreeSet;
use std::string::String;
use std::vec::Vec;

/// Collects the string values of every `pub const NAME: &str = "VALUE";` found
/// inside a `pub mod <name>_errors { ... }` block.
fn contract_error_codes(src: &str) -> BTreeSet<String> {
    let mut codes = BTreeSet::new();
    let mut in_errors_mod = false;
    for line in src.lines() {
        let t = line.trim();
        if t.starts_with("pub mod ") && t.contains("_errors") && t.ends_with('{') {
            in_errors_mod = true;
            continue;
        }
        if in_errors_mod {
            if t == "}" {
                in_errors_mod = false;
            } else if t.starts_with("pub const ") && t.contains(": &str") {
                if let Some(start) = t.find('"') {
                    if let Some(len) = t[start + 1..].find('"') {
                        codes.insert(String::from(&t[start + 1..start + 1 + len]));
                    }
                }
            }
        }
    }
    codes
}

/// Collects the first backticked cell of every markdown table row.
fn documented_codes(doc: &str) -> BTreeSet<String> {
    let mut codes = BTreeSet::new();
    for line in doc.lines() {
        let t = line.trim();
        if !t.starts_with("| `") {
            continue;
        }
        let rest = &t[3..];
        if let Some(end) = rest.find('`') {
            codes.insert(String::from(&rest[..end]));
        }
    }
    codes
}

/// Collects `(const_name, string_value)` pairs from every `pub mod *_errors`
/// block of the contract source.
fn contract_error_consts(src: &str) -> Vec<(String, String)> {
    let mut consts = Vec::new();
    let mut in_errors_mod = false;
    for line in src.lines() {
        let t = line.trim();
        if t.starts_with("pub mod ") && t.contains("_errors") && t.ends_with('{') {
            in_errors_mod = true;
            continue;
        }
        if in_errors_mod {
            if t == "}" {
                in_errors_mod = false;
            } else if t.starts_with("pub const ") && t.contains(": &str") {
                let name = t["pub const ".len()..]
                    .split(':')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if let Some(start) = t.find('"') {
                    if let Some(len) = t[start + 1..].find('"') {
                        consts.push((
                            name,
                            String::from(&t[start + 1..start + 1 + len]),
                        ));
                    }
                }
            }
        }
    }
    consts
}

/// Collects the first backticked cell of every markdown table row, in order.
fn documented_code_rows(doc: &str) -> Vec<String> {
    let mut rows = Vec::new();
    for line in doc.lines() {
        let t = line.trim();
        if !t.starts_with("| `") {
            continue;
        }
        let rest = &t[3..];
        if let Some(end) = rest.find('`') {
            rows.push(String::from(&rest[..end]));
        }
    }
    rows
}

/// Issue #264 — the code/name/message mapping must be bijective: every
/// contract constant maps to exactly one documented row, every documented row
/// maps back to exactly one contract constant, and no code or name repeats.
#[test]
fn error_code_name_message_mapping_is_bijective() {
    let src = include_str!("../src/lib.rs");
    let doc = include_str!("../../../docs/contract-error-codes.md");

    let consts = contract_error_consts(src);
    assert!(!consts.is_empty(), "no error constants found in lib.rs");

    // No duplicate constant names or duplicate string values on-chain.
    let mut names = BTreeSet::new();
    let mut values = BTreeSet::new();
    for (name, value) in &consts {
        assert!(names.insert(name.clone()), "duplicate const name: {name}");
        assert!(values.insert(value.clone()), "duplicate error code: {value}");
    }

    // Every documented row is unique.
    let rows = documented_code_rows(doc);
    let mut seen_rows = BTreeSet::new();
    for row in &rows {
        assert!(seen_rows.insert(row.clone()), "duplicate documented row: {row}");
    }

    // Forward: each contract code appears exactly once in the docs.
    for value in &values {
        let hits = rows.iter().filter(|r| *r == value).count();
        assert_eq!(
            hits, 1,
            "error code {value} must appear exactly once in docs/contract-error-codes.md, found {hits}"
        );
    }

    // Backward: each documented contract-prefixed row maps to a real constant.
    let prefixes = ["CLAWBACK_", "TIMELOCK_", "FEES_"];
    for row in &rows {
        if prefixes.iter().any(|p| row.starts_with(p)) {
            assert!(
                values.contains(row),
                "documented error code {row} has no matching constant in lib.rs"
            );
        }
    }

    // Name <-> code: the const identifier is the code with its module prefix
    // stripped, so the mapping is recoverable in both directions.
    for (name, value) in &consts {
        assert!(
            value.ends_with(name.as_str()),
            "const {name} does not match its code {value}"
        );
    }
}

#[test]
fn every_contract_error_code_is_documented_by_name() {
    let src = include_str!("../src/lib.rs");
    let doc = include_str!("../../../docs/contract-error-codes.md");

    let in_contract = contract_error_codes(src);
    let in_docs = documented_codes(doc);
    assert!(!in_contract.is_empty(), "no error codes found in lib.rs");

    let undocumented: Vec<&String> = in_contract.difference(&in_docs).collect();
    assert!(
        undocumented.is_empty(),
        "error codes missing from docs/contract-error-codes.md: {undocumented:?}"
    );
}

#[test]
fn documented_error_codes_exist_in_contract() {
    let src = include_str!("../src/lib.rs");
    let doc = include_str!("../../../docs/contract-error-codes.md");

    let in_contract = contract_error_codes(src);
    let in_docs = documented_codes(doc);

    // Only the contract-string tables are checked: rows whose code shares a
    // prefix with a contract error module.
    let prefixes = ["CLAWBACK_", "TIMELOCK_", "FEES_"];
    let stale: Vec<&String> = in_docs
        .iter()
        .filter(|c| prefixes.iter().any(|p| c.starts_with(p)))
        .filter(|c| !in_contract.contains(*c))
        .collect();
    assert!(
        stale.is_empty(),
        "documented error codes not found in lib.rs (renamed or removed?): {stale:?}"
    );
}
