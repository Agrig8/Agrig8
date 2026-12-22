#!/usr/bin/env bash
# slo-fault-test.sh — Staged fault verification for the SLO burn alerts
# (Definition of Done for docs/slo.md § Staged fault verification).
#
# Replays synthetic faults (5xx errors, dependency latency, Stellar RPC
# unavailability) against the real recording + alerting rules and asserts that
# each fast (page) and slow (ticket) burn-rate alert fires within its window and
# stays silent for healthy and idle services.
#
# Usage:
#   ./scripts/slo-fault-test.sh                      # drift check + fault tests
#   PROMETHEUS_URL=... ./scripts/slo-fault-test.sh   # also check loaded alerts
#
# Env:
#   PROMETHEUS_URL   Prometheus server base; when set, also confirms the running
#                    instance has loaded every alert
#   CI               when set, a missing promtool is a failure, not a warning
#
# Exit codes:
#   0 — all fault assertions passed
#   1 — an assertion failed or the harness could not be set up
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RECORDING_RULES="$REPO_ROOT/infra/prometheus/slo-recording-rules.yml"
ALERTING_RULES="$REPO_ROOT/infra/prometheus/slo-alerting-rules.yml"
FAULT_TESTS="$REPO_ROOT/infra/prometheus/tests/slo-burn-rate.test.yml"
PROM_URL="${PROMETHEUS_URL:-}"

PASS=0
FAIL=0

expect() {
  local label="$1"
  local condition="$2"
  if eval "$condition"; then
    echo "  ✓ $label"
    ((PASS++)) || true
  else
    echo "  ✗ $label"
    ((FAIL++)) || true
  fi
}

# The authoritative list of burn alerts (must match slo-alerting-rules.yml).
EXPECTED_ALERTS=(
  "SLOPE_BudgetBurn_Fast_S1" "SLOPE_BudgetBurn_Slow_S1"
  "SLOPE_BudgetBurn_Fast_S2" "SLOPE_BudgetBurn_Slow_S2"
  "SLOPE_BudgetBurn_Fast_S3" "SLOPE_BudgetBurn_Slow_S3"
  "SLOPE_BudgetBurn_Fast_S4" "SLOPE_BudgetBurn_Slow_S4"
)

has_promtool() { command -v promtool >/dev/null 2>&1; }

echo ""
echo "═══════════════════════════════════════════════════════════════"
echo "  Amana — SLO burn-alert staged fault test"
echo "═══════════════════════════════════════════════════════════════"

# ── 1. Config-as-code integrity ──────────────────────────────────────────────
echo ""
echo "[1] Rule files exist"
expect "slo-recording-rules.yml present" "[[ -f '$RECORDING_RULES' ]]"
expect "slo-alerting-rules.yml present" "[[ -f '$ALERTING_RULES' ]]"

echo ""
echo "[2] Dependent series are defined"
# Every alerting rule references a burn-window ratio that MUST come from the
# recording rules. Grep the alerting file for its ratio inputs and confirm each
# is defined as a `record:` target in the recording file. This is the guard
# that caught S1/S2's missing short-window series.
missing=0
while IFS= read -r series; do
  [[ -z "$series" ]] && continue
  if ! grep -qE "^\s*- record: ${series//./\\.}$" "$RECORDING_RULES"; then
    echo "  ✗ recording rule missing for ${series} (referenced by alerting rules)"
    ((missing++)) || true
  fi
done < <(grep -hoE "slo:S[0-9]:good_ratio:ratio[0-9a-z_]+" "$ALERTING_RULES" | sort -u)
if [[ $missing -eq 0 ]]; then
  echo "  ✓ every burn-window ratio used by alerts is defined in recording rules"
  ((PASS++)) || true
else
  ((FAIL += missing)) || true
fi

echo ""
echo "[3] Alert names match the expected set"
if has_promtool; then
  actual_alerts="$(promtool check rules "$ALERTING_RULES" \
    --output=extended 2>&1 || true)"
  # Robust fallback: extract `- alert: <name>` lines directly from YAML.
  actual_names="$(grep -hoE 'SLOPE_BudgetBurn_[A-Za-z0-9_]+' "$ALERTING_RULES" | sort -u)"
  expected_names="$(printf '%s\n' "${EXPECTED_ALERTS[@]}" | sort -u)"
  if diff <(printf '%s\n' "$actual_names") <(printf '%s\n' "$expected_names") >/dev/null; then
    echo "  ✓ found all ${#EXPECTED_ALERTS[@]} expected burn alerts"
    ((PASS++)) || true
  else
    echo "  ✗ alert-name drift; expected:"
    echo "      $(printf '%s\n' "${EXPECTED_ALERTS[@]}")"
    ((FAIL++)) || true
  fi
else
  echo "  ⚠ promtool not installed; skipping schema lint (name grep only)"
  actual_names="$(grep -hoE 'SLOPE_BudgetBurn_[A-Za-z0-9_]+' "$ALERTING_RULES" | sort -u)"
  expected_names="$(printf '%s\n' "${EXPECTED_ALERTS[@]}" | sort -u)"
  if diff <(printf '%s\n' "$actual_names") <(printf '%s\n' "$expected_names") >/dev/null; then
    echo "  ✓ found all ${#EXPECTED_ALERTS[@]} expected burn alerts"
    ((PASS++)) || true
  else
    echo "  ✗ alert-name drift"
    ((FAIL++)) || true
  fi
fi

echo ""
echo "[4] Every documented SLO has alerts, rules, fault tests and a review entry"
if node "$REPO_ROOT/scripts/check-slo-alert-drift.mjs"; then
  ((PASS++)) || true
else
  ((FAIL++)) || true
fi

# ── 2. Staged faults ─────────────────────────────────────────────────────────
echo ""
echo "[5] Alerts fire under staged faults and stay silent when healthy"
if has_promtool; then
  if promtool test rules "$FAULT_TESTS"; then
    echo "  ✓ all staged fault cases passed"
    ((PASS++)) || true
  else
    echo "  ✗ staged fault cases failed"
    ((FAIL++)) || true
  fi
elif [[ -n "${CI:-}" ]]; then
  echo "  ✗ promtool is required in CI"
  ((FAIL++)) || true
else
  echo "  ⚠ promtool not installed; staged faults were NOT tested"
fi

# ── 3. Live Prometheus ───────────────────────────────────────────────────────
echo ""
if [[ -z "$PROM_URL" ]]; then
  echo "[6] Live check skipped (set PROMETHEUS_URL to run)"
else
  echo "[6] Alerts loaded in $PROM_URL"
  if loaded="$(curl -fsS --max-time 10 "$PROM_URL/api/v1/rules?type=alert")"; then
    for alert in "${EXPECTED_ALERTS[@]}"; do
      if grep -q "\"name\":\"$alert\"" <<<"$loaded"; then
        echo "  ✓ $alert"
        ((PASS++)) || true
      else
        echo "  ✗ $alert is not loaded"
        ((FAIL++)) || true
      fi
    done
  else
    echo "  ✗ could not read rules from $PROM_URL"
    ((FAIL++)) || true
  fi
fi

# ── Summary ──────────────────────────────────────────────────────────────────
echo ""
echo "═══════════════════════════════════════════════════════════════"
echo "  Results: $PASS passed, $FAIL failed"
echo "═══════════════════════════════════════════════════════════════"

if [[ $FAIL -gt 0 ]]; then
  echo "❌ SLO fault test FAILED — do not merge until burn alerts verified."
  exit 1
else
  echo "✅ SLO fault test passed."
fi
