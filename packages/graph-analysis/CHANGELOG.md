# Changelog

## Unreleased

### Added

- The algorithm registry and the bounded analysis runner: an algorithm registered by name and version runs on a projection and returns one analysis result.
- Cooperative algorithms (checkpoints between batches) and synchronous algorithms (a worker thread the runner terminates), with limits, a deadline and cancellation; a run past a limit is refused or partial, never truncated silently.
- The shared result rules: skipped values and links counted, counts labelled exact, estimated, lower bound or unknown, cited evidence, deterministic results.
- The `./testing` entry: a contract suite (`runAlgorithmContract`) for a built-in algorithm or a fork, the projections it runs on and a sample algorithm.
