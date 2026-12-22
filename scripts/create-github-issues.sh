#!/usr/bin/env bash
# =============================================================================
# create-github-issues.sh — Batch-file GitHub issues from roadmap Markdown files
# =============================================================================
#
# USAGE
#   ./scripts/create-github-issues.sh [OPTIONS] [FILE ...]
#
# DESCRIPTION
#   Parses one or more roadmap Markdown files and creates GitHub issues for
#   every ### heading found.  When no FILE arguments are given the script
#   globs all ISSUES*.md files in the repository root.
#
#   Each ### heading becomes the issue title.  The text that follows (up to
#   the next ### or end of file) becomes the issue body.  An optional
#   metadata line of the form:
#
#       **Labels:** label-one, label-two
#
#   anywhere in the body is parsed and the named labels are applied to the
#   created issue.  Missing labels are created in the repository before the
#   first issue that needs them.
#
# OPTIONS
#   --dry-run   Print the title, labels, and body-character count for every
#               parsed issue.  No GitHub API calls are made.
#   --help      Show this message and exit.
#
# ENVIRONMENT
#   GITHUB_REPO   Override the target repository (owner/name).  Defaults to
#                 the origin remote of the current git checkout.
#
# EXIT CODES
#   0   At least one issue was processed (created or skipped) across all files.
#   1   A required tool is missing, or no issues were found in a given file,
#       or the repository cannot be determined.
#
# EXAMPLES
#   # Dry-run over all ISSUES*.md files in the repo root
#   ./scripts/create-github-issues.sh --dry-run
#
#   # File explicit roadmaps
#   ./scripts/create-github-issues.sh ISSUES_112-115.md ISSUES_116-119.md
#
#   # Create issues for one file, targeting a specific repo
#   GITHUB_REPO=owner/repo ./scripts/create-github-issues.sh ISSUES_233-252_DOCS_PRODUCT.md
# =============================================================================

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

# ---------------------------------------------------------------------------
# Argument parsing
# ---------------------------------------------------------------------------
DRY_RUN=false
INPUT_FILES=()

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --help)
      sed -n '2,/^# ===\+$/{ /^# ===\+$/d; s/^# \{0,1\}//; p }' "$0"
      exit 0
      ;;
    --*) echo "Unknown option: $arg" >&2; exit 1 ;;
    *) INPUT_FILES+=("$arg") ;;
  esac
done

# Default: glob ISSUES*.md in repo root
if [[ ${#INPUT_FILES[@]} -eq 0 ]]; then
  while IFS= read -r -d '' f; do
    INPUT_FILES+=("$f")
  done < <(find "$ROOT_DIR" -maxdepth 1 -name 'ISSUES*.md' -print0 | sort -z)

  if [[ ${#INPUT_FILES[@]} -eq 0 ]]; then
    echo "No ISSUES*.md files found in $ROOT_DIR" >&2
    exit 1
  fi
fi

# ---------------------------------------------------------------------------
# Prerequisites
# ---------------------------------------------------------------------------
if [[ "$DRY_RUN" == false ]]; then
  if ! command -v gh >/dev/null 2>&1; then
    echo "GitHub CLI (gh) is required. Install it and authenticate with: gh auth login" >&2
    exit 1
  fi
fi

# ---------------------------------------------------------------------------
# Resolve repo slug
# ---------------------------------------------------------------------------
resolve_repo() {
  local repo="${GITHUB_REPO:-}"
  if [[ -z "$repo" ]]; then
    repo=$(git -C "$ROOT_DIR" remote get-url origin 2>/dev/null || true)
    if [[ -z "$repo" ]]; then
      echo "Cannot determine repository. Set GITHUB_REPO or configure git remote origin." >&2
      exit 1
    fi
    if [[ "$repo" =~ ^git@github\.com:(.+)(\.git)?$ ]]; then
      repo="${BASH_REMATCH[1]}"
    elif [[ "$repo" =~ ^https://github\.com/(.+)(\.git)?$ ]]; then
      repo="${BASH_REMATCH[1]}"
    fi
    # Strip trailing .git if present
    repo="${repo%.git}"
  fi
  echo "$repo"
}

if [[ "$DRY_RUN" == false ]]; then
  REPO=$(resolve_repo)
fi

# ---------------------------------------------------------------------------
# Label management
# ---------------------------------------------------------------------------
# Track which labels have already been confirmed/created this run
declare -A KNOWN_LABELS=()

ensure_label() {
  local label="$1"
  [[ "${KNOWN_LABELS[$label]+set}" == "set" ]] && return 0

  if gh label list --repo "$REPO" --json name --jq '.[].name' 2>/dev/null \
      | grep -qxF "$label"; then
    KNOWN_LABELS["$label"]=1
    return 0
  fi

  echo "  → Creating missing label: $label"
  gh label create "$label" --repo "$REPO" --color "#ededed" --description "" 2>/dev/null || true
  KNOWN_LABELS["$label"]=1
}

# ---------------------------------------------------------------------------
# Idempotency: check if an issue with this exact title already exists
# ---------------------------------------------------------------------------
issue_exists() {
  local title="$1"
  # Fetch JSON list then filter with a separate jq call so the pipeline works
  # correctly regardless of whether gh's built-in --jq flag is available.
  local json count
  json=$(gh issue list --repo "$REPO" --state all \
    --search "\"$title\" in:title" --json title 2>/dev/null || echo "[]")
  count=$(echo "$json" | jq -r --arg t "$title" \
    '[.[] | select(.title == $t)] | length' 2>/dev/null || echo 0)
  [[ "${count:-0}" -gt 0 ]]
}

# ---------------------------------------------------------------------------
# Parse a single file into parallel TITLES / BODIES arrays
# Returns 1 (via caller check) if no issues found
# ---------------------------------------------------------------------------
parse_file() {
  local file="$1"
  TITLES=()
  BODIES=()
  local current_title=""
  local current_body=""

  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" =~ ^###[[:space:]](.+)$ ]]; then
      if [[ -n "$current_title" ]]; then
        TITLES+=("$current_title")
        BODIES+=("$current_body")
      fi
      current_title="${BASH_REMATCH[1]}"
      current_body=""
    elif [[ -n "$current_title" ]]; then
      current_body+="$line"$'\n'
    fi
  done < "$file"

  if [[ -n "$current_title" ]]; then
    TITLES+=("$current_title")
    BODIES+=("$current_body")
  fi
}

# Extract labels from a body: looks for a line like **Labels:** foo, bar
# Outputs one label per line; prints nothing when no Labels: line is found.
extract_labels() {
  local body="$1"
  local labels_line
  labels_line=$(echo "$body" | grep -oP '(?i)\*\*Labels:\*\*\s*\K.+' | head -1 || true)
  if [[ -z "$labels_line" ]]; then
    return 0
  fi
  # Normalise: split on comma, trim whitespace, output one label per line
  echo "$labels_line" | tr ',' '\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' | grep -v '^$'
}

# ---------------------------------------------------------------------------
# Main processing loop
# ---------------------------------------------------------------------------
GRAND_CREATED=0
GRAND_SKIPPED=0
OVERALL_EXIT=0

for file in "${INPUT_FILES[@]}"; do
  if [[ ! -f "$file" ]]; then
    echo "File not found: $file" >&2
    OVERALL_EXIT=1
    continue
  fi

  echo ""
  echo "── Processing: $file"

  parse_file "$file"

  if [[ ${#TITLES[@]} -eq 0 ]]; then
    echo "  ERROR: No ### headings found in $file" >&2
    OVERALL_EXIT=1
    continue
  fi

  echo "  Found ${#TITLES[@]} issue(s)"

  FILE_CREATED=0
  FILE_SKIPPED=0

  for idx in "${!TITLES[@]}"; do
    title="${TITLES[$idx]}"
    body="${BODIES[$idx]}"

    # Collect labels for this issue
    mapfile -t labels < <(extract_labels "$body")

    if [[ "$DRY_RUN" == true ]]; then
      local_label_display=""
      if [[ ${#labels[@]} -eq 0 ]]; then
        local_label_display="(none)"
      else
        # Join with ", " — handle single-element case without trailing comma
        local_label_display="${labels[0]}"
        for _lbl in "${labels[@]:1}"; do
          local_label_display+=", $_lbl"
        done
      fi
      body_len=${#body}
      echo "  [DRY-RUN] $((idx+1))/${#TITLES[@]}: $title"
      echo "            Labels : $local_label_display"
      echo "            Body   : ${body_len} chars"
      continue
    fi

    # Idempotency check
    if issue_exists "$title"; then
      echo "  [SKIP] $title  (already exists)"
      (( FILE_SKIPPED++ )) || true
      continue
    fi

    # Ensure all referenced labels exist
    for lbl in "${labels[@]+"${labels[@]}"}"; do
      ensure_label "$lbl"
    done

    # Build gh flags
    gh_args=(issue create --repo "$REPO" --title "$title" --body "$body")
    for lbl in "${labels[@]+"${labels[@]}"}"; do
      gh_args+=(--label "$lbl")
    done

    echo "  [CREATE] $((idx+1))/${#TITLES[@]}: $title"
    gh "${gh_args[@]}"
    (( FILE_CREATED++ )) || true
  done

  if [[ "$DRY_RUN" == false ]]; then
    echo "  Summary: created=$FILE_CREATED  skipped=$FILE_SKIPPED"
    (( GRAND_CREATED += FILE_CREATED )) || true
    (( GRAND_SKIPPED += FILE_SKIPPED )) || true
  fi
done

if [[ "$DRY_RUN" == false && ${#INPUT_FILES[@]} -gt 1 ]]; then
  echo ""
  echo "── Grand total: created=$GRAND_CREATED  skipped=$GRAND_SKIPPED"
fi

exit "$OVERALL_EXIT"
