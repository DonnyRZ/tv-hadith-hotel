# EGI TV Production Pipeline

The production workflow is defined in
[`../.github/workflows/ci.yml`](../.github/workflows/ci.yml). It is the only
active CI/CD workflow for this project.

## Deployment flow

1. Create a feature branch and open a PR directly to `main`.
2. The `PR checks` job runs formatting, lint, API contract validation,
   TypeScript checks, the test suite, and production Compose validation. It
   does not use the VPS runner or change production.
3. After the PR is merged, the workflow verifies that the commit came through
   a merged PR targeting `main`.
4. Three independent GitHub-hosted jobs build the API, Staff Web, and Guest Web
   images. Each is pushed once to GitHub Container Registry, tagged with the
   commit SHA, and identified by its OCI digest.
5. The `egi-tv-deploy` self-hosted runner verifies the current `main` ref,
   serializes deploys with a lock, pulls those exact digests, and installs the
   release under `/var/www/egi-tv/releases/<commit-sha>`.
6. Docker Compose starts the API and both web services. Local health checks
   verify the API dependencies, Staff Web proxy, Guest Web proxy, and matching
   release ID. If `APP_URL` is set in the GitHub `production` environment, the
   workflow also checks the public Staff Web origin over HTTPS.
7. A failed smoke check restores the last healthy image set. The previous
   release is retained for rollback.

## One-time setup

- Register a dedicated self-hosted runner for this repository on the VPS with
  labels `self-hosted`, `Linux`, `X64`, and `egi-tv-deploy`. Its service account
  must be able to run Docker and own `/var/www/egi-tv`; the `api.env` file must
  be owned by that account with mode `0600`.
- Prepare `/var/www/egi-tv/shared/api.env` outside the repository with mode
  `0600`. It must point to the existing shared PostgreSQL and Redis services
  and include the production MinIO settings. Do not reset, recreate, or migrate
  the shared database as part of application deployment.
- The first deploy creates `/var/www/egi-tv/shared/compose.env` with loopback
  ports `4300`, `4310`, and `4320`. Change them there if the host already uses
  any of those ports.
- Configure the host reverse proxy to route the public API, Staff Web, and
  Guest Web HTTPS origins to ports `4300`, `4310`, and `4320`. Set
  `CORS_ORIGINS`, `STAFF_WEB_URL`, and `GUEST_WEB_URL` in the VPS API file to
  those confirmed origins.
- After the production domain and reverse-proxy route are confirmed, set the
  non-secret Staff Web origin as `APP_URL` once in the GitHub `production`
  environment. It is used on every release; no per-release manual input is
  required.
- Require the `PR checks` status before merging to `main`. Production deploys
  fail closed when a commit does not map to a merged PR targeting `main`.

The workflow stores no VPS or database password in GitHub. It uses the
automatic Actions token to publish and retrieve images. The API runtime file
stays on the VPS.

## Duration reporting

The production job records the actual time from PR creation to a healthy
production release for information. There is no end-to-end duration target or
duration-based rejection. Review and merge time are included in the measurement
and are controlled by GitHub/user activity. The build jobs run in parallel and
use BuildKit cache. Individual GitHub job timeouts only stop a job that hangs.

## Android TV self-update

The former tag-based APK publishing and hosted-service promotion flow has been
removed. The API self-update feed remains disabled until its production domain
and immutable artifact storage are confirmed. Preserve the installed package
and signing certificate; see [`tv-self-update-runbook.md`](tv-self-update-runbook.md)
before publishing any future APK update.
