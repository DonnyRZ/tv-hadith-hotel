# Docker configuration

`docker-compose.yml` provisions local PostgreSQL, MinIO, and optional monitoring
services only. Production builds the three explicit application images in this
directory and deploys them through
[`../deploy/compose.production.yml`](../deploy/compose.production.yml):

- `api.Dockerfile` builds the NestJS API and starts `dist/main.js`.
- `staff-web.Dockerfile` builds the Staff SPA and serves it with the shared
  `tools/static-server.mjs` process.
- `guest-web.Dockerfile` builds the Guest SPA and serves it with the same static
  server.

The production Compose file sets each process `PORT` explicitly and keeps all
service ports bound to loopback for the VPS reverse proxy. The root
`.dockerignore` excludes credentials, local databases, dependency folders, and
build output.

The two SPA images read `VITE_API_BASE_URL` during their Vite build. The
production images use `/api/v1` and proxy API and Socket.IO requests to the API
container on the private Compose network.

The Staff Web image can optionally proxy `/api/` requests through the static
server by setting the runtime variable `API_PROXY_TARGET` to the API origin.
When enabled, Staff Web should be built with `VITE_API_BASE_URL=/api/v1` so
session cookies remain same-origin with the Staff Web domain.
