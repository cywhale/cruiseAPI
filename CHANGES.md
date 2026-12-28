# Changelog

## v0.4.1

- Terminate public TLS at nginx. Fastify listens on loopback HTTP without PEM files. Switch the nginx upstream protocol with this release.
- Use the current origin for Swagger UI requests on both HTTPS and local HTTP.
- Ignore empty ship, crid, leader, user and plan filters in CSR searches while still requiring an effective criterion.
- Record X-Real-IP and bounded, sanitized, untrusted X-Forwarded-For in request and audit logs for investigation only.

## v0.4.0

### Security
- Require scoped, revocable Bearer tokens for CSR writes. Add local token management, Swagger authorization, a Windows uploader and daily audit logs. See [CSR access](CSR-ACCESS.md).
- Validate uploads before writing, restrict PATCH fields, protect cruise renames, and disable bulk deletion by default.
- Validate CSR filters and escape search patterns. Keep public names and full JSON/CSV results without pagination. Combine participant and equipment criteria correctly.
- Restrict CORS, ignore forwarded identities and sanitize API errors and request logs.

## v0.3.6

### Changed
- Reused one managed MongoDB connection for CSR models and added graceful MongoDB/SQL shutdown handling.
- Added regression coverage for awaited DELETE operations and CSV success/error cleanup paths.

### Fixed
- Prevented SQL probes, MongoDB startup failures, CSV streams, and DELETE operations from escaping Fastify as detached promise rejections.
- Closed and removed CSV temporary resources after successful, failed, or interrupted responses.
- Fixed compiled production startup by loading Swagger UI assets from its external package.
- Added configurable local `PORT` support for isolated source and compiled smoke tests.

## v0.3.5

### Changed
- Updated Fastify-related dependencies for maintenance and security updates.
- Added script-based regression tests for CSR upload parsing, timezone formatting, and overwrite behavior.
- Added backward-compatible support for per-instrument malfunction and processing descriptions in CSR XML uploads.

### Fixed
- Fixed CSR upload `mode=overwrite` so existing MongoDB documents are fully replaced instead of partially updated.
- Empty XML sections such as `<Biology/>` now correctly clear previously stored section data when overwriting an existing CSR report.
