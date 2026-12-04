#!/usr/bin/env bash
set -euo pipefail

if [[ "$#" -ne 3 || "$1" != success || ! "$3" =~ ^[0-9a-f]{40}$ || "$2" != "$3" ]]; then
  echo 'Guest Site regression did not pass for this merge revision.' >&2
  exit 1
fi
echo 'Guest Site regression passed for this merge revision.'
