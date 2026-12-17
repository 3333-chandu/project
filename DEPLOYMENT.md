# Deploying ReadLess AI

The production setup is three containers, started with Docker Compose:

```
browser ──► web (Nginx: React app + /api proxy) ──► backend (FastAPI) ──► db (PostgreSQL)
                                                       │
                                                       └─ app-data volume: PDFs, extracted text, videos
```

Everything is free and open source. No API keys are needed.
- **Narration:** natural offline voices (Piper and Kokoro), downloaded while the image is
  built, with eSpeak NG as a fallback.
- **Video encoding:** FFmpeg, bundled through `imageio-ffmpeg`.

## Quick start (any machine with Docker)

```bash
cp .env.example .env          # Windows: copy .env.example .env
# edit .env and set POSTGRES_PASSWORD to a long random value
docker compose up -d --build
```

Open http://localhost:8080 (or the port in `WEB_PORT`).

Useful commands:

| Task | Command |
|------|---------|
| Status and health | `docker compose ps` |
| Readiness (DB, storage, FFmpeg) | `curl http://localhost:8080/api/health/ready` |
| Logs | `docker compose logs -f backend` |
| Update to new code | `git pull && docker compose up -d --build` |
| Stop (keep data) | `docker compose down` |
| Stop and delete all data | `docker compose down -v` |

Database migrations run automatically when the backend starts.

## Configuration

Settings are environment variables. Compose reads them from `.env`.

| Variable | Default | Notes |
|----------|---------|-------|
| `POSTGRES_PASSWORD` | (required) | Database password |
| `WEB_PORT` | `8080` | Published port |
| `READLESS_MAX_UPLOAD_MB` | `25` | Keep below Nginx's `client_max_body_size` (30m) |
| `READLESS_MAX_VIDEO_PAGES` | `50` | Longest page range per video |
| `READLESS_TTS_ENGINE` | `auto` | `auto` uses the natural voices; `system` uses eSpeak only |
| `READLESS_LOG_LEVEL` | `INFO` | `DEBUG`, `INFO`, `WARNING`, `ERROR` |
| `READLESS_ENABLE_DOCS` | `false` | Interactive API docs at `/api/docs` |
| `READLESS_CORS_ORIGINS` | empty | Only if the frontend is served from another origin |

## HTTPS

Put the `web` service behind a TLS-terminating proxy. Caddy, Traefik, a cloud load
balancer or Nginx with Let's Encrypt all work. Forward port 443 to `web:80`. The app
uses relative URLs, so no app setting changes are needed.

## Backups

Back up both volumes together:

```bash
docker compose exec db pg_dump -U readless readless > readless-db.sql
docker run --rm -v readless_app-data:/data -v "$PWD":/backup alpine tar czf /backup/readless-files.tgz -C /data .
```

Restore with `psql` and by extracting the archive into the `app-data` volume.

## Scaling notes and limits

- **Run exactly one backend container with one worker.** Video generation runs on a
  background thread inside the API process, and job status is stored in files on the
  data volume. Moving jobs to a queue (for example Redis + RQ or Celery) with job rows
  in PostgreSQL is the next step before running several backend replicas.
- One video is generated at a time; further requests queue up. Generation is
  CPU-bound: about 10 seconds for a 1-page document in the container on a laptop.
- Reading progress is shared by everyone using the server, because there are no
  accounts yet. The database already stores a `reader_id` for per-user progress.
- Uploaded files are kept on the `app-data` volume. For multiple hosts, move them to
  object storage (S3-compatible). `DocumentStore` is the single place that reads and
  writes them.

- The natural voices use roughly 0.5 to 1 GB of memory once loaded. The video voice is slower
  than real time on a laptop CPU, so long videos take a while.

## Health checks

- `GET /api/health`: liveness (the process responds). Used by the backend container's
  `HEALTHCHECK`.
- `GET /api/health/ready`: readiness. Checks the database, a writable data folder and
  FFmpeg. Returns 503 with the failing check named, for example
  `{"storage": "error: PermissionError"}`.

## Security measures in place

- The backend runs as an unprivileged user. The application code is read-only to it,
  and only `/data` is writable.
- Nginx sends `Content-Security-Policy`, `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy` and `Permissions-Policy`.
- Uploads are validated by extension and PDF signature, with size and page limits.
  Uploaded filenames and IDs can never form paths outside the data folder.
- API docs are off by default in production, and CORS is closed unless configured.
- There is no authentication yet. Don't expose an instance to the public internet with
  sensitive documents until accounts are added. Until then, put it behind a VPN or
  your proxy's basic auth.
