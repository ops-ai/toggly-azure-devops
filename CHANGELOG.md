# Changelog

## 2.2.0

2026-12-30

### Added

- `TogglyUpdateFeatureEnv@1` accepts an optional `idempotencyKey` UUID. Use it for classic releases, loops and retries across pipeline runs. Named build steps can derive a stable key automatically.
- `TogglyCLI@1` reports CLI exit code 3 as pending approval and preserves the CLI output.

### Changed

- Typed tasks stop the pipeline on a pending approval and show its change ID. Check that the change was approved and applied before resuming dependent work.
- Use final service URLs. The tasks reject redirects, unexpected success responses and malformed replies. They no longer retry denied requests, conflicts or unkeyed writes.

### Fixed

- Environment updates send the filter array directly. Versioned API URLs no longer receive a second version prefix.
- Errors omit raw server responses. Service connections with a complete authorization record avoid individual credential reads in debug output.
