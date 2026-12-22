#!/usr/bin/env bash
# =============================================================================
# Tests for scripts/create-github-issues.sh
#
# Self-contained TAP (Test Anything Protocol) test runner — no external
# dependencies required.  Run directly:
#
#   bash scripts/__tests__/create-github-issues.test.sh
#
# Or via the npm script added to package.json:
#
#   npm run test:create-issues
#
# Exit code 0 means all tests passed; non-zero means at least one failed.
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
FIXTURE_DIR="$SCRIPT_DIR/fixtures"
SCRIPT="$SCRIPT_DIR/../create-github-issues.sh"

# ---------------------------------------------------------------------------
# Minimal TAP harness
# ---------------------------------------------------------------------------
PASS=0
FAIL=0
TEST_NUM=0

pass() {
  (( TEST_NUM++ )) || true
  (( PASS++ )) || true
  echo "ok $TEST_NUM - $1"
}

fail() {
  (( TEST_NUM++ )) || true
  (( FAIL++ )) || true
  echo "not ok $TEST_NUM - $1"
  if [[ -n "${2:-}" ]]; then
    echo "  # $2"
  fi
}

assert_eq() {
  local desc="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    pass "$desc"
  else
    fail "$desc" "expected '$expected', got '$actual'"
  fi
}

assert_contains() {
  local desc="$1" needle="$2" haystack="$3"
  if echo "$haystack" | grep -qF "$needle"; then
    pass "$desc"
  else
    fail "$desc" "expected output to contain: $needle"
  fi
}

assert_not_contains() {
  local desc="$1" needle="$2" haystack="$3"
  if ! echo "$haystack" | grep -qF "$needle"; then
    pass "$desc"
  else
    fail "$desc" "output should NOT contain: $needle"
  fi
}

assert_exit() {
  local desc="$1" expected_code="$2"
  shift 2
  local actual_code=0
  "$@" >/dev/null 2>&1 || actual_code=$?
  assert_eq "$desc" "$expected_code" "$actual_code"
}

# ---------------------------------------------------------------------------
# Helper: source only the parse_file and extract_labels functions from the
# script without executing main logic.  We do this by extracting them into
# a temporary file.
# ---------------------------------------------------------------------------
HELPER_FILE="$(mktemp /tmp/cgi_helpers_XXXXXX.sh)"
trap 'rm -f "$HELPER_FILE"' EXIT

# Extract lines between the function definitions we need
# (parse_file and extract_labels are pure bash, no network calls)
awk '
  /^parse_file\(\)/ { capture=1 }
  /^extract_labels\(\)/ { capture=1 }
  capture { print }
  capture && /^\}$/ { capture=0 }
' "$SCRIPT" > "$HELPER_FILE"

# Source them so we can call them in tests
# shellcheck source=/dev/null
source "$HELPER_FILE"

# ---------------------------------------------------------------------------
# SUITE 1: Parsing — issue count matches ### heading count
# ---------------------------------------------------------------------------

echo "# Suite 1: Parsing"

parse_file "$FIXTURE_DIR/three-issues.md"
assert_eq "three-issues.md: title count" "3" "${#TITLES[@]}"
assert_eq "three-issues.md: body count equals title count" "${#TITLES[@]}" "${#BODIES[@]}"
assert_eq "three-issues.md: first title" "Add Redis eviction metric" "${TITLES[0]}"
assert_eq "three-issues.md: second title" "Add staging cleanup job" "${TITLES[1]}"
assert_eq "three-issues.md: third title" "Validate environment example drift" "${TITLES[2]}"

parse_file "$FIXTURE_DIR/single-issue.md"
assert_eq "single-issue.md: exactly one issue" "1" "${#TITLES[@]}"
assert_eq "single-issue.md: title" "Single issue title" "${TITLES[0]}"

parse_file "$FIXTURE_DIR/labels-varied.md"
assert_eq "labels-varied.md: four issues" "4" "${#TITLES[@]}"

# ---------------------------------------------------------------------------
# SUITE 2: Label extraction
# ---------------------------------------------------------------------------

echo "# Suite 2: Label extraction"

parse_file "$FIXTURE_DIR/three-issues.md"

mapfile -t labels0 < <(extract_labels "${BODIES[0]}")
assert_eq "first issue: label count" "2" "${#labels0[@]}"
assert_eq "first issue: first label" "enhancement" "${labels0[0]}"
assert_eq "first issue: second label" "infra" "${labels0[1]}"

mapfile -t labels1 < <(extract_labels "${BODIES[1]}")
assert_eq "second issue: single label" "1" "${#labels1[@]}"
assert_eq "second issue: label value" "maintenance" "${labels1[0]}"

mapfile -t labels2 < <(extract_labels "${BODIES[2]}")
assert_eq "no-labels issue: empty result" "0" "${#labels2[@]}"

# Whitespace trimming
parse_file "$FIXTURE_DIR/labels-varied.md"
mapfile -t spaced < <(extract_labels "${BODIES[3]}")
assert_eq "spaced labels: count" "3" "${#spaced[@]}"
assert_eq "spaced labels: first trimmed" "enhancement" "${spaced[0]}"
assert_eq "spaced labels: second trimmed" "infra" "${spaced[1]}"
assert_eq "spaced labels: third trimmed" "needs-review" "${spaced[2]}"

# ---------------------------------------------------------------------------
# SUITE 3: --dry-run performs no network calls
# ---------------------------------------------------------------------------

echo "# Suite 3: Dry-run"

# Intercept gh to detect if it is ever called during dry-run
FAKE_BIN="$(mktemp -d /tmp/cgi_fakebin_XXXXXX)"
trap 'rm -rf "$FAKE_BIN" "$HELPER_FILE"' EXIT

cat > "$FAKE_BIN/gh" <<'EOF'
#!/usr/bin/env bash
echo "GH_CALLED: $*" >&2
exit 1
EOF
chmod +x "$FAKE_BIN/gh"

# Run dry-run; it must succeed even though gh would fail if called
DRY_OUTPUT=$(PATH="$FAKE_BIN:$PATH" bash "$SCRIPT" --dry-run \
  "$FIXTURE_DIR/three-issues.md" 2>&1) || true

assert_not_contains "dry-run: gh is NOT called" "GH_CALLED" "$DRY_OUTPUT"
assert_contains     "dry-run: shows first title" "Add Redis eviction metric" "$DRY_OUTPUT"
assert_contains     "dry-run: shows DRY-RUN marker" "[DRY-RUN]" "$DRY_OUTPUT"
assert_contains     "dry-run: shows labels for first issue" "enhancement, infra" "$DRY_OUTPUT"
assert_contains     "dry-run: shows (none) for labelless issue" "(none)" "$DRY_OUTPUT"

# Body length must be a positive integer
BODY_LEN_LINE=$(echo "$DRY_OUTPUT" | grep "Body" | head -1)
BODY_LEN=$(echo "$BODY_LEN_LINE" | grep -oP '\d+(?= chars)')
if [[ "$BODY_LEN" -gt 0 ]]; then
  pass "dry-run: body length is positive"
else
  fail "dry-run: body length is positive" "got: $BODY_LEN_LINE"
fi

# Dry-run over both fixture files
DRY_MULTI=$(PATH="$FAKE_BIN:$PATH" bash "$SCRIPT" --dry-run \
  "$FIXTURE_DIR/three-issues.md" \
  "$FIXTURE_DIR/single-issue.md" 2>&1) || true
assert_not_contains "dry-run multi-file: gh not called" "GH_CALLED" "$DRY_MULTI"
assert_contains     "dry-run multi-file: first file issues appear" "Add Redis eviction metric" "$DRY_MULTI"
assert_contains     "dry-run multi-file: second file issues appear" "Single issue title" "$DRY_MULTI"

# ---------------------------------------------------------------------------
# SUITE 4: Exit non-zero when file has no ### headings
# ---------------------------------------------------------------------------

echo "# Suite 4: Error on empty parse"

NO_ISSUES_EXIT=0
bash "$SCRIPT" --dry-run "$FIXTURE_DIR/no-headings.md" >/dev/null 2>&1 || NO_ISSUES_EXIT=$?
if [[ "$NO_ISSUES_EXIT" -ne 0 ]]; then
  pass "no-headings file: script exits non-zero"
else
  fail "no-headings file: script exits non-zero" "got exit code 0"
fi

NO_ISSUES_ERR=$(bash "$SCRIPT" --dry-run "$FIXTURE_DIR/no-headings.md" 2>&1 || true)
assert_contains "no-headings file: error message printed" "No ### headings" "$NO_ISSUES_ERR"

# ---------------------------------------------------------------------------
# SUITE 5: Idempotency — skip path when title is already in the issue list
# ---------------------------------------------------------------------------

echo "# Suite 5: Idempotency (skip)"

# Fake gh that returns a list of existing issues when queried
FAKE_BIN2="$(mktemp -d /tmp/cgi_fakebin2_XXXXXX)"
trap 'rm -rf "$FAKE_BIN" "$FAKE_BIN2" "$HELPER_FILE"' EXIT

cat > "$FAKE_BIN2/git" <<'GITEOF'
#!/usr/bin/env bash
echo "https://github.com/owner/repo.git"
GITEOF
chmod +x "$FAKE_BIN2/git"

# gh implementation:
#   - "gh issue list ... --json title" returns all three fixture titles
#   - "gh label list" returns labels so ensure_label skips creation
#   - Any "gh issue create" call signals a failure (should be skipped)
cat > "$FAKE_BIN2/gh" <<'GHEOF'
#!/usr/bin/env bash
# Detect sub-command pattern
case "$*" in
  *"issue list"*)
    # Return all three titles as JSON so issue_exists returns true for each
    printf '[{"title":"Add Redis eviction metric"},{"title":"Add staging cleanup job"},{"title":"Validate environment example drift"}]\n'
    ;;
  *"label list"*)
    printf '[{"name":"enhancement"},{"name":"infra"},{"name":"maintenance"}]\n'
    ;;
  *"issue create"*)
    echo "UNEXPECTED_CREATE" >&2
    exit 1
    ;;
esac
GHEOF
chmod +x "$FAKE_BIN2/gh"

SKIP_OUTPUT=$(GITHUB_REPO="owner/repo" PATH="$FAKE_BIN2:$PATH" \
  bash "$SCRIPT" "$FIXTURE_DIR/three-issues.md" 2>&1) || true

assert_not_contains "idempotency: no create call made"    "UNEXPECTED_CREATE" "$SKIP_OUTPUT"
assert_contains     "idempotency: SKIP marker printed"    "[SKIP]"            "$SKIP_OUTPUT"
assert_contains     "idempotency: summary shows skipped"  "skipped=3"         "$SKIP_OUTPUT"
assert_contains     "idempotency: summary shows created=0" "created=0"        "$SKIP_OUTPUT"

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------

echo ""
echo "1..$TEST_NUM"
echo ""
if [[ "$FAIL" -eq 0 ]]; then
  echo "# All $PASS tests passed."
  exit 0
else
  echo "# $FAIL of $TEST_NUM tests FAILED."
  exit 1
fi
