#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  echo "usage: install-hooks.sh <path-to-private-hooks>" >&2
  exit 2
fi

repo=$(cd "$(dirname "$0")/.." && pwd -P)
private=$(cd "$1" 2>/dev/null && pwd -P) || {
  echo "install-hooks.sh: not a folder: $1" >&2
  exit 1
}

top=$(git -C "$repo" rev-parse --show-toplevel 2>/dev/null) || {
  echo "install-hooks.sh: $repo is not inside a git repository" >&2
  exit 1
}
top=$(cd "$top" && pwd -P)
real=$(cd "$repo" && pwd -P)
if [ "$top" != "$real" ]; then
  echo "install-hooks.sh: git resolves the repository root to $top, not $real; refusing to change another repository's settings" >&2
  exit 1
fi

for stage in pre-commit commit-msg pre-push; do
  if [ ! -f "$repo/.githooks/$stage" ] || [ ! -x "$repo/.githooks/$stage" ]; then
    echo "install-hooks.sh: $repo/.githooks/$stage is not an executable file" >&2
    exit 1
  fi
  if [ ! -f "$private/$stage" ] || [ ! -x "$private/$stage" ]; then
    echo "install-hooks.sh: $private has no executable $stage hook" >&2
    exit 1
  fi
done
if [ ! -f "$repo/.githooks/lib.sh" ] || [ ! -r "$repo/.githooks/lib.sh" ]; then
  echo "install-hooks.sh: $repo/.githooks/lib.sh is missing or not readable" >&2
  exit 1
fi

git -C "$repo" config --local core.hooksPath "$repo/.githooks"
git -C "$repo" config --local neburyx-kit.privateHooksPath "$private"
echo "core.hooksPath of $repo set to $repo/.githooks; private hooks: $private"
