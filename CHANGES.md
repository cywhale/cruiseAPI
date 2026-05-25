# Changelog

## v0.3.5

### Changed
- Updated Fastify-related dependencies for maintenance and security updates.
- Added script-based regression tests for CSR upload parsing, timezone formatting, and overwrite behavior.

### Fixed
- Fixed CSR upload `mode=overwrite` so existing MongoDB documents are fully replaced instead of partially updated.
- Empty XML sections such as `<Biology/>` now correctly clear previously stored section data when overwriting an existing CSR report.
