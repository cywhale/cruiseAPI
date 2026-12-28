# Repository Guidelines

## Project Structure & Module Organization
- `src/index.mjs` starts Fastify over HTTP on 127.0.0.1. nginx terminates public TLS. `src/srvapp.mjs` and `src/router.mjs` register infrastructure and routes.
- API handlers live in `src/routes/`; Fastify decorators and adapters live in `src/plugins/`; shared database and transformation logic lives in `src/module/`.
- Mongoose schemas are in `src/models/`. XML fixtures belong in `data/`, executable regression checks in `tests/`, static files in `public/`, and generated output in `build/`.
- Keep runtime secrets and database settings in untracked `config/.env`. Fastify needs no PEM files.

## Build, Test, and Development Commands
- `pnpm install` installs dependencies without introducing another lockfile.
- `pnpm dev` runs source with Node watch mode. `PORT=3310 pnpm start` serves local HTTP. An alternate port still uses the configured databases.
- `pnpm test` runs all upload, normalization, timezone, overwrite, route-error, CSV-cleanup, and CSR security checks.
- `pnpm build` recreates `build/`; `PORT=3311 pnpm prod` smoke-tests the compiled bundle.
- `pnpm estart` watches the esbuild pipeline. After building, run `pnpm test:proxy` on Linux with nginx, OpenSSL, patch and mongod for isolated HTTP and TLS tests.

## Coding Style & Naming Conventions
Use ES modules (`.mjs`), two-space indentation, single quotes, and no semicolons unless required. Keep route filenames lowercase and prefix-oriented (`csrqry.mjs`); use descriptive camelCase for plugins, models, and helpers. Prefer pure helpers and expose shared Fastify services through decorators.

## Testing Guidelines
Tests are executable Node scripts named `tests/verify-*.mjs`; Fastify route tests should use `fastify.inject` with mocked database methods. Use the XML fixtures in `data/` for parser/upload coverage. Never run destructive DELETE or overwrite tests against production data. Before deployment, run `pnpm test`, `pnpm build`, then smoke-test both source and compiled servers on unused ports.

## Error Handling & Production Operations
Always `await` or return database, stream, and filesystem promises; detached `.then()` chains can bypass Fastify and terminate the process through `unhandledRejection`. Keep one Mongo connection in `src/plugins/db.mjs`; models must reuse it. CSV temporary descriptors and files must be cleaned on success, failure, and client disconnect. Preserve SIGINT/SIGTERM shutdown hooks for Mongo and Knex.

Coordinate the HTTP upstream switch with PM2 as described in `CSR-ACCESS.md`. Use `pm2 restart csrqry` when authorized. Do not reload, restart, or test-write production unless explicitly authorized; use `PORT` overrides for local verification and inspect fatal logs before restarting a failed service.

## CSR access
See [CSR-ACCESS.md](CSR-ACCESS.md) for token management and rollout. Use `pnpm run csr-token` only. Keep the token store, lock, audit logs and secrets out of Git. Maintain one write process, authorize before multipart parsing and again in the shared queue, and keep database mutations out of response hooks. Test writes only with synthetic identities and isolated stores. Preserve public names, complete unpaginated GET results and the default-off batch deletion switch.

## Commit & Pull Request Guidelines
Use imperative subjects under about 65 characters. PRs should summarize API behavior, schema/config effects, tests run, and curl examples. Update Swagger and `CHANGES.md` when contracts or release behavior change.
