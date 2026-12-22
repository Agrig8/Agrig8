#!/usr/bin/env bash
# Fails if a package-lock.json exists anywhere outside node_modules.
# This repository uses pnpm only (docs/adr/ADR-007-package-manager-unification.md).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

found="$(git ls-files --cached --others --exclude-standard -- \
  'package-lock.json' '*/package-lock.json' | grep -vE '(^|/)node_modules/' || true)"

if [ -n "$found" ]; then
  echo "npm lockfiles are not allowed. Delete these and use 'pnpm install':" >&2
  while IFS= read -r file; do echo "  $file" >&2; done <<<"$found"
  exit 1
fi
echo "No npm lockfiles found."
