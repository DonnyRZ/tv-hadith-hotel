# Room Service Hadith

Initial configuration for the Hotel Guest Service Platform MVP.

## Current status

This configuration establishes the workspace, shared TypeScript settings, linting,
formatting, API contract tests, local infrastructure, environment template, and
application boundaries. The API includes staff authentication/RBAC, Smart TV
provisioning, and the Guest prerequisite API (QR context, localized catalog, and
request isolation). Guest screens and remaining staff screens remain incremental
implementation work.

## Workspace

- apps/api: NestJS modular monolith boundary.
- apps/guest-web: responsive guest PWA opened from a room QR code.
- apps/staff-web: one role-aware internal workspace for all staff roles,
  including the Superadmin user and role management surface.
- apps/tv-shell: native Kotlin Android TV application using Jetpack Compose for TV.
- packages/contracts: shared REST OpenAPI and realtime API contracts.
- packages/api-client: shared browser API and Socket.IO client boundary.
- packages/domain: shared domain types and rules boundary.
- packages/translations: shared translations boundary.
- packages/shared-utils: small cross-application utilities.
- packages/ui: shared UI primitives boundary.

Product invariants currently locked:

- Every user-facing application supports Uzbek (`O'zbekcha`) as the primary
  language, plus Russian and English.
- Internal staff authentication uses email, not a staff ID.
- `SUPERADMIN` manages staff users and roles; it does not automatically receive
  department workflow permissions.

## Tooling decisions

- Node.js 24 and pnpm 11.
- TypeScript with strict compiler settings.
- React 19 and Vite 8 for web applications.
- TanStack Query 5 for server-state management.
- Kotlin, Gradle, Java 17, and Jetpack Compose for TV for the native TV client.
- NestJS 12 with REST, OpenAPI, and Socket.IO boundaries.
- PostgreSQL with memory/PostgreSQL repository adapters; no Prisma schema or
  migration baseline is introduced in this stage.
- Vitest for unit and integration test configuration.
- Playwright for browser E2E test configuration.
- Docker Compose for local PostgreSQL, MinIO, and optional monitoring.
- Prometheus, Grafana, and Loki under the monitoring Compose profile.

The package manifests use semver ranges while the generated pnpm lockfile is
the install-time source of truth. The TV production distribution decision is
documented in [`Docs/google-tv-distribution.md`](Docs/google-tv-distribution.md):
one universal signed APK with verified HTTPS self-update for 114 internal hotel
TVs, with controlled USB as recovery fallback. No Google Play Store, private
app store, or Full Distribution registration is required for the current MVP.

## Local setup

1. Copy .env.example to .env and replace development-only secrets if needed.
2. Run pnpm install.
3. Run pnpm validate to check formatting, linting, the OpenAPI contract,
   TypeScript configuration, API contract scenarios, and the test suite.
4. Run docker compose up -d to start PostgreSQL and MinIO.
5. Run docker compose --profile monitoring up -d to start observability tools.

The default local ports are:

- Guest web dev server: 5173.
- Staff web dev server: 5174.
- API: 3000.
- PostgreSQL: 5432.
- MinIO API and console: 9000 and 9001.
- Grafana: 3001.
- Prometheus: 9090.
- Loki: 3100.

## Production deployment

Production uses the VPS and one GitHub production environment. Feature branches
open PRs directly to `main`; the mandatory CI checks run before merge. A merge
to `main` builds the API, Staff Web, and Guest Web images once, publishes
commit-pinned images to GitHub Container Registry, and deploys those exact image
digests through the self-hosted runner labeled `egi-tv-deploy`.

The VPS keeps runtime settings outside Git at
`/var/www/egi-tv/shared/api.env` with mode `0600`. The deploy job uses the
automatic GitHub token to pull images; it does not store application or VPS
passwords in GitHub. Set the non-secret `APP_URL` once in the GitHub
`production` environment after the production domain is confirmed. The runtime
must use PostgreSQL through `AUTH_STORE=postgres` and `SESSION_STORE=postgres`;
the shared database is external to the application containers and is not
created, reset, or replaced by this pipeline.

The workflow checks the app through its local VPS ports on every deploy and
checks the public Staff Web URL when `APP_URL` is configured. It serializes
production releases, verifies the pushed image digests and source commit, and
restores the last healthy image set if the new release fails its health checks.
It does not run database migrations automatically.

Mandatory operational references:

- [`Docs/runtime-environment-contract.md`](Docs/runtime-environment-contract.md)
- [`Docs/tv-pairing-runbook.md`](Docs/tv-pairing-runbook.md)
- [`Docs/tv-pairing-troubleshooting.md`](Docs/tv-pairing-troubleshooting.md)
- [`Docs/tv-release-checklist.md`](Docs/tv-release-checklist.md)
- [`Docs/tv-apk-best-practices.md`](Docs/tv-apk-best-practices.md)
- [`Docs/tv-self-update-research.md`](Docs/tv-self-update-research.md)
- [`Docs/tv-self-update-runbook.md`](Docs/tv-self-update-runbook.md)
- [`Docs/tv-release-automation.md`](Docs/tv-release-automation.md)
- [`Docs/staff-realtime-runbook.md`](Docs/staff-realtime-runbook.md)

The API can be started with `pnpm --filter @room-service/api dev` after copying
`.env.example` to `.env`. Build the native TV APK from `apps/tv-shell` with
`./gradlew.bat :app:assembleDebug` on Windows or `./gradlew :app:assembleDebug`
on macOS/Linux. The TV installation and hardware gate are documented in
`apps/tv-shell/README.md`.

The previous tag-based Android APK publishing flow has been removed with the
legacy hosted-service pipeline. TV self-update remains disabled until its
production HTTPS domain and artifact storage route are confirmed; see
[`Docs/tv-self-update-runbook.md`](Docs/tv-self-update-runbook.md).
