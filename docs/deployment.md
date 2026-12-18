# Orbyn Planner deployment

Orbyn Planner is a static single-page application served by an unprivileged nginx container (or an equivalent static host). This repository owns the web origins `planner.orbyn.dev` (production) and `planner-staging.orbyn.dev` (staging) 1-to-1.

Related repositories:

- [orbyn-engine](https://github.com/orbyn-dev/orbyn-engine): backend API and sync service (`api.orbyn.dev` / `api-staging.orbyn.dev`).
- [orbyn-account](https://github.com/orbyn-dev/orbyn-account): standalone account portal (`account.orbyn.dev` / `account-staging.orbyn.dev`).
- [orbyn-doc](https://github.com/orbyn-dev/orbyn-doc): cross-repo product-line setup and deployment architecture.

## Prerequisites

- **Docker with Docker Compose v2** for the containerised nginx deployment (`web/Dockerfile`, `compose.staging.yaml`), or **Node.js 22+ and npm** if building `web/dist` directly for static/Workers hosting.
- A reachable [orbyn-engine](https://github.com/orbyn-dev/orbyn-engine) over `https://` with `ORBYN_ALLOWED_ORIGINS` configured for the planner origins (see [Cloudflare wiring](#cloudflare-wiring)).
- A reachable [orbyn-account](https://github.com/orbyn-dev/orbyn-account) portal for standalone account pages.
- **Cloudflare Tunnel** (`cloudflared`) for container deployments, or **Cloudflare Workers / Pages** for static hosting.

## Environment variables

All `VITE_*` variables are baked into the JavaScript bundle at build time, not read at runtime.

| Variable | Scope | Default | Notes |
| --- | --- | --- | --- |
| `VITE_ENGINE_URL` | Build (`web/src/lib/engine.ts`, `web/scripts/headers.mjs`) | Local dev: `http://localhost:8080`; Docker build: empty | Must be an `https://` origin for Docker builds. `web/scripts/headers.mjs` rejects non-HTTPS values and adds both `https:` and `wss:` (for `/v1/sync`) to `Content-Security-Policy` `connect-src`. Leaving it empty produces a standalone build with no engine connection. Staging: `https://api-staging.orbyn.dev`; production: `https://api.orbyn.dev`. |
| `VITE_ACCOUNT_URL` | Build (`web/src/lib/site.ts`) | `https://account.orbyn.dev` | Standalone account portal base URL (trailing slashes stripped). Staging: `https://account-staging.orbyn.dev`. |
| `VITE_ORBYN_SITE_URL` | Build (`web/src/lib/site.ts`) | `https://orbyn.dev` | Orbyn site base URL used for `/download` links (trailing slashes stripped). Read from the Vite build environment (not a `Dockerfile` `ARG` by default). |
| `VITE_ORBYN_APPS_AVAILABLE` | Build (`web/src/lib/site.ts`) | Unset (`false`) | Launch switch for app download links. Set to `true` to enable. |
| `GIT_SHA` | Docker build (`web/Dockerfile`) | `dev` | Written to `/version.txt` in the built image so deployed revisions can be verified over HTTP. |

`compose.staging.yaml` reads these host environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PLANNER_PORT` | `18081` | Loopback host port mapped to container port `8080` (`127.0.0.1:${PLANNER_PORT:-18081}:8080`). |
| `PLANNER_GIT_SHA` | `dev` | Passed to the Docker build as `GIT_SHA`. |
| `VITE_ENGINE_URL` | `https://api-staging.orbyn.dev` | Passed to the Docker build as `VITE_ENGINE_URL`. |
| `VITE_ACCOUNT_URL` | `https://account-staging.orbyn.dev` | Passed to the Docker build as `VITE_ACCOUNT_URL`. |

## Staging and production

### Staging with Docker Compose

`compose.staging.yaml` builds `web/` into `orbyn-planner-web:staging` and serves it on loopback port `18081`:

```bash
PLANNER_GIT_SHA=$(git rev-parse --short HEAD) \
  docker compose -f compose.staging.yaml up -d --build
```

Override any build or host variable in the environment as needed (for example, `PLANNER_PORT`, `VITE_ENGINE_URL`, or `VITE_ACCOUNT_URL`).

The container is hardened in `web/Dockerfile`, `web/deploy/nginx.conf`, and `compose.staging.yaml`:

- Runtime image: `nginxinc/nginx-unprivileged:1.28-alpine` (non-root, listens on port `8080`, `server_tokens off`).
- Capabilities and privilege escalation: `cap_drop: [ALL]` and `security_opt: ["no-new-privileges:true"]`.
- Filesystem: `read_only: true` with `tmpfs: [/tmp]`.
- Network exposure: bound to `127.0.0.1` only (`127.0.0.1:${PLANNER_PORT:-18081}:8080`).
- Lifecycle: `restart: unless-stopped` and a built-in healthcheck polling `http://127.0.0.1:8080/healthz` every `10s` (`timeout: 3s`, `retries: 5`).

### Production Docker build and container

Build the production image from `web/` with the production engine and account origins:

```bash
cd web
docker build \
  --build-arg VITE_ENGINE_URL=https://api.orbyn.dev \
  --build-arg VITE_ACCOUNT_URL=https://account.orbyn.dev \
  --build-arg GIT_SHA=$(git rev-parse --short HEAD) \
  -t orbyn-planner-web:prod .
```

Run the image with the same hardening flags, bound only to `127.0.0.1:<prod-port>` (for example, `18082`, keeping `18080` free for `orbyn-engine` staging and `18081` for Planner staging):

```bash
docker run -d --name orbyn-planner-prod \
  --restart unless-stopped \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --read-only \
  --tmpfs /tmp \
  -p 127.0.0.1:18082:8080 \
  orbyn-planner-web:prod
```

## Cloudflare wiring

### Cloudflare Tunnel ingress

Keep container ports bound strictly to `127.0.0.1` and never expose them on `0.0.0.0`. Route public traffic through Cloudflare Tunnel ingress rules:

```yaml
ingress:
  - hostname: planner.orbyn.dev
    service: http://127.0.0.1:18082
  - hostname: planner-staging.orbyn.dev
    service: http://127.0.0.1:18081
  - service: http_status:404
```

Replace `18082` with the host loopback port chosen for the production container.

### Cloudflare Workers and Pages static hosting

If serving `web/dist` directly from Cloudflare Workers or Pages instead of the nginx container, configure routing, caching, and headers to match `web/deploy/nginx.conf` and `web/scripts/headers.mjs`:

- **SPA fallback**: serve `/index.html` for unknown application routes (such as `/cancel-deletion`), while returning `404` for missing files under `/assets/*`.
- **Cache-Control**:
  - `/assets/*`: `public, max-age=31536000, immutable` (hashed filenames).
  - `/index.html` and other non-hashed responses: `no-cache`.
- **Security headers** (sent on every response, including `/assets/*`):
  - `Content-Security-Policy`:
    - `default-src 'self'`
    - `script-src 'self' <sha256-hashes-of-inline-scripts-in-index.html> 'wasm-unsafe-eval'`
    - `style-src 'self' 'unsafe-inline'`
    - `img-src 'self' data:`
    - `font-src 'self' data:`
    - `connect-src 'self' https://<engine-host> wss://<engine-host>` (when `VITE_ENGINE_URL` is set)
    - `object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; frame-src 'none'`
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
  - `Cross-Origin-Opener-Policy: same-origin`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()`

`web/scripts/headers.mjs` computes the exact inline-script SHA-256 hashes (normalising CRLF/CR to LF) and `connect-src` directives from the built `dist/index.html` and `VITE_ENGINE_URL`; run it during the build to keep static-host headers in sync.

### Required `orbyn-engine` CORS origins

Configure `ORBYN_ALLOWED_ORIGINS` on [orbyn-engine](https://github.com/orbyn-dev/orbyn-engine) to include the web and Tauri desktop origins (see `desktop/src-tauri/src/main.rs`):

- `https://planner.orbyn.dev` (production web)
- `https://planner-staging.orbyn.dev` (staging web)
- `http://localhost:5173` (local Vite dev server)
- `tauri://localhost` (Tauri desktop on macOS and Linux)
- `http://tauri.localhost` (Tauri desktop on Windows and Android)
- `https://tauri.localhost` (Tauri desktop on Windows and Android)

## Health checks and verification

Validate the staging Compose file before deploying:

```bash
docker compose -f compose.staging.yaml config
```

Verify the running container locally (or substitute `https://planner-staging.orbyn.dev` / `https://planner.orbyn.dev` once Cloudflare Tunnel is active):

```bash
# Liveness endpoint (expects HTTP 200 and body "ok")
curl -fsS http://127.0.0.1:18081/healthz

# Deployed build revision (GIT_SHA)
curl -fsS http://127.0.0.1:18081/version.txt

# Security headers and no-cache on the HTML entry point
curl -sI http://127.0.0.1:18081/
```

Confirm that `curl -sI` returns `Content-Security-Policy` (with the expected engine `https:` and `wss:` origins and inline script SHA-256 hashes), `Strict-Transport-Security`, `Cross-Origin-Opener-Policy`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, and `Cache-Control: no-cache`, and that a hashed file under `/assets/` returns the same security headers plus `Cache-Control: public, max-age=31536000, immutable`.
