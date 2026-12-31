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
- Typed tasks preserve the configured URL prefix and encode resource names containing reserved characters such as `#`.
- Feature creation and definition updates accept an empty HTTP 200 when the caller cannot read the saved definition. The creation task sets `Toggly.FeatureKey` only when the server returns a feature.
- Errors omit raw server responses. Tasks avoid echoing service credentials, CLI arguments and filter inputs in debug output.
