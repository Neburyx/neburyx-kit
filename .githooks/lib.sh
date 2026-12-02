private_hook() {
  stage=$1
  private=$(git config --local --get neburyx-kit.privateHooksPath || true)
  hook="$private/$stage"
  if [ -z "$private" ] || [ ! -x "$hook" ]; then
    echo "neburyx-kit $stage: the private hooks path is not set or its $stage hook is missing; run scripts/install-hooks.sh <path-to-private-hooks>" >&2
    exit 1
  fi
}

vocabulary_check() {
  stage=$1
  shift
  pnpm --silent check:vocabulary "$@" || {
    echo "neburyx-kit $stage: the vocabulary check refused" >&2
    exit 1
  }
}
