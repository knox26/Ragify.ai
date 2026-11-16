# Ragify — Chat With Your Documents

Ragify is a full-stack **Retrieval-Augmented Generation (RAG)** application. Upload documents (PDF, DOCX, TXT) and chat with them through cited, streaming AI answers — scoped to one document or across your whole library.

## Features

- **Document ingestion** — Chunked multipart uploads to Cloudflare R2, async background processing via BullMQ + Redis.
- **Structure-aware chunking** — Heading/table detection, parent-child chunks, semantic chunking for prose, statement-type metadata.
- **Hybrid retrieval** — Dense vectors (Gemini embeddings) + BM25 sparse vectors in Qdrant, fused with RRF.
- **Query intelligence** — Query routing (lookup / calc / multi-hop / comparison), multi-query + HyDE + step-back rewriting, sub-query decomposition.
- **Reranking** — Cross-encoder rerank (Cohere, with local cosine fallback) over a wide candidate pool, with parent-context reattachment.
- **Corrective RAG** — Gap detection with re-retrieval rounds when evidence is thin.
- **Streaming answers** — NDJSON event stream (`meta` → `delta`* → `done`) with per-chunk citations (`[1]`, `[2]`, …).
- **Auth** — JWT access tokens + rotating refresh tokens, bcrypt passwords, per-user data isolation on every query.
- **Eval harness** — Golden-set retrieval eval with regression gate (`recall@k`, judged accuracy).
- **Resilient pipeline** — Cron jobs reconcile stale uploads and re-enqueue stuck documents; content-hash idempotency (re-ingest is a no-op when text is unchanged).

## Tech Stack

| Layer | Tech |
|---|---|
| Backend | Bun, Hono, Prisma, PostgreSQL, BullMQ, Redis |
| AI | Google Gemini (chat + embeddings), Cohere Rerank, LlamaIndex |
| Vector store | Qdrant (dense + sparse named vectors) |
| File storage | Cloudflare R2 (S3-compatible multipart upload) |
| Frontend | React 19, Vite, Tailwind CSS v4, React Router, Zustand, TanStack Query, Axios |
| Parsers | `unpdf` (PDF), `mammoth` (DOCX), native text |

## Architecture

```text
┌──────────┐   REST + NDJSON stream   ┌──────────────────────────────┐
│ Frontend │ ◀──────────────────────▶ │  Backend (Bun + Hono :3000)  │
│ React    │   cookies (JWT)          │  routes → controllers →      │
│ :5173    │                          │  services → Prisma / Qdrant  │
└──────────┘                          └──────┬───────────────┬───────┘
                                             │ enqueue       │ vector ops
                                      ┌──────▼──────┐  ┌─────▼──────┐
                                      │ Redis/BullMQ│  │  Qdrant    │
                                      │ + worker    │  └────────────┘
                                      └──────┬──────┘
                                             │ download/parse/chunk/embed
                                      ┌──────▼──────┐  ┌────────────┐
                                      │ Cloudflare  │  │ PostgreSQL │
                                      │ R2 (files)  │  │ (metadata) │
                                      └─────────────┘  └────────────┘
```

## Prerequisites

- [Bun](https://bun.sh) (backend runtime)
- [Node.js](https://nodejs.org) 20.19+ (frontend; required by Vite 8)
- PostgreSQL, Redis, and Qdrant (local or hosted)
- Cloudflare R2 bucket + API keys
- Google Gemini API key(s) — the client rotates across `GEMINI_API_KEY` … `GEMINI_API_KEY32` with cooldown on quota errors
- Cohere API key (optional — reranking falls back to local cosine)

## Quickstart

### 1. Backend

```sh
cd Backend
bun install
cp .env.example .env   # then fill in values (see Configuration)
bunx prisma migrate deploy
bun run dev            # API on http://localhost:3000
```

In two more terminals (required for ingestion and recovery):

```sh
bun run worker         # BullMQ document worker
bun run cron           # scheduler: stale-upload + pending-document jobs
```

### 2. Frontend

```sh
cd Frontend
npm install
npm run dev            # app on http://localhost:5173
```

No `Frontend/.env` is needed for local dev — Vite proxies `/api` to the backend. Set `VITE_API_URL` only when the frontend and backend are served from different origins (e.g. production builds):

```env
VITE_API_URL=https://api.example.com
```

## Configuration

Backend configuration lives in `Backend/.env` — see `Backend/.env.example` for the full template with defaults. Required variables:

```env
DATABASE_URL=postgresql://...
REDIS_URL=redis://...
QDRANT_URL=http://localhost:6333
QDRANT_API_KEY=...
QDRANT_COLLECTION=documents

R2_ACCOUNT_ID=...
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
R2_BUCKET_NAME=...

GEMINI_API_KEY=...
GEMINI_CHAT_MODEL=gemini-2.5-flash

JWT_SECRET=...
REFRESH_TOKEN_SECRET=...
PASSWORD_PEPPER=...
FRONTEND_URL=http://localhost:5173
```

`FRONTEND_URL` must exactly match the origin serving the frontend, otherwise CORS blocks the auth cookies. Optional retrieval/chunking toggles (rerank, sub-queries, HyDE, gap-fill, parent context, chunk sizes) all have defaults in `.env.example`.

## Usage

1. Sign up and log in.
2. Open Documents and upload a file — it streams to R2 in 5 MB concurrent chunks.
3. Wait for status `COMPLETED` (poll via the UI or `GET /api/documents/statuses`).
4. Open Chat: pick a document for scoped Q&A, or chat globally across your library. Answers stream with `[n]` citations linked to source chunks.

Document status lifecycle: `PENDING_UPLOAD → UPLOAD_COMPLETED → QUEUED → PROCESSING → COMPLETED` (or `FAILED` with a `DocumentFailureReason` such as `PASSWORD_PROTECTED` or `EMPTY_DOCUMENT`).

## API Reference

Base URL: `http://localhost:3000`. Signup, login, logout, and refreshtoken are public; logout-all and all document/chat routes require the access-token cookie.

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/auth/signup` | Create account |
| `POST` | `/api/auth/login` | Login (sets cookies) |
| `POST` | `/api/auth/logout` | Revoke current refresh token |
| `POST` | `/api/auth/logout-all` | Revoke all tokens |
| `POST` | `/api/auth/refreshtoken` | Rotate refresh token |
| `POST` | `/api/documents/init-upload` | Start R2 multipart upload |
| `POST` | `/api/documents/complete-upload` | Finish upload, enqueue processing |
| `GET` | `/api/documents/get-documents` | Paginated document list |
| `GET` | `/api/documents/count` | Document count |
| `GET` | `/api/documents/statuses` | Poll processing statuses |
| `GET` | `/api/documents/:id` | Document detail |
| `POST` | `/api/chats/message` | Send message, NDJSON stream |
| `GET` | `/api/chats/` | List chat sessions |
| `GET` | `/api/chats/:id` | Session detail |
| `GET` | `/api/chats/:id/messages` | Session messages |
| `PATCH` | `/api/chats/:id` | Rename chat |
| `DELETE` | `/api/chats/:id` | Delete chat |

## Project Structure

```text
Ragify/
├── Backend/
│   ├── prisma/              # schema.prisma + migrations
│   └── src/
│       ├── routes/          # authRoutes, documentRoutes, chatRoutes
│       ├── controller/      # thin request handlers
│       ├── services/        # business logic
│       │   ├── chunking/    # heading/table/semantic chunkers, payload mapper
│       │   ├── chatService.ts, retrievalPipeline.ts, retrievalService.ts
│       │   ├── queryRouter.ts, queryRewriter.ts, subqueryService.ts
│       │   └── reranker.ts, gapFillService.ts, embeddingService.ts, ...
│       ├── workers/         # documentWorker (BullMQ) + processDocument pipeline
│       ├── jobs/            # cron: scheduler, reconcileStaleUploads, enqueuePendingDocuments
│       ├── parsers/         # pdf, docx, text parsers + dispatcher
│       ├── queues/          # BullMQ queue definitions
│       ├── middleware/      # JWT auth
│       ├── validators/      # Zod schemas (hono/zod-validator)
│       ├── eval/            # golden-set eval harness + regression gate
│       └── tests/           # Bun tests (services, chunkers, pipeline)
├── Frontend/
│   └── src/
│       ├── pages/           # Landing, Login, Signup, Documents, Chat
│       ├── components/      # landing, auth, documentsPage, chatPage, ui
│       ├── lib/             # api client, citations renderer, constants
│       ├── services/ + utils/ # chunked upload (p-map concurrency)
│       └── stores/          # Zustand auth store
└── *.md                     # design docs + phase plans
```

## How It Works

### Upload (multipart, resumable)

```text
Frontend (5 MB chunks, p-map concurrency)
  │ 1. POST /api/documents/init-upload { fileName, fileSize, mimeType }
  ▼
Backend creates Document (PENDING_UPLOAD) + R2 multipart uploadId,
returns presigned part URLs
  │ 2. Frontend PUTs each part directly to R2
  │ 3. POST /api/documents/complete-upload { documentId, uploadId, parts }
  ▼
Backend completes R2 upload → UPLOAD_COMPLETED → enqueues BullMQ job (QUEUED)
```

### Ingestion (`workers/processDocument.ts`)

```text
download from R2 → parse to pages → content-hash check*
  → chunk (structure-aware + table-aware + parent-child + semantic)
  → embed (Gemini, batched) → sparse vectors (BM25)
  → upsert to Qdrant (deterministic UUIDv5 point IDs)
  → delete trailing stale chunks → mark COMPLETED
```

\* If the stored `contentHash` matches, re-ingest is a no-op. Stale chunks are deleted **after** upsert, so a failed re-ingest never leaves an empty searchable window.

### Chat (`POST /api/chats/message` → NDJSON stream)

1. `authMiddleware` (JWT cookie) → `messageController`.
2. Resolve session (lazy-created on first message; `documentId` set = scoped, `null` = global).
3. Persist the `USER` message.
4. Retrieval pipeline: route query → rewrite (multi-query / HyDE / step-back) → hybrid search (dense + BM25 → RRF, top-50) → rerank (→ top-k) → parent-context reattach → gap-fill re-retrieval if evidence is thin.
5. Stream NDJSON: `meta` → `delta`* → `done`.
6. Persist the `ASSISTANT` message (+ sources JSON for citations).

Every retrieval query and cache key is filtered by `userId` (tenant isolation). Pre-stream failures return plain JSON; mid-stream failures set `error: true` on the assistant message.

### Auth

Signup/login → `bcrypt` verify → short-lived access JWT (cookie) + refresh token (hashed in DB, rotating). `POST /api/auth/refreshtoken` rotates; `logout` revokes one token; `logout-all` bumps `tokenVersion` to revoke all.

## Testing & Eval

```sh
cd Backend
bun test                   # unit + integration tests (src/tests)
bun run src/eval/run.ts    # golden-set retrieval eval (see src/eval/*.ts)
```

```sh
cd Frontend
npm test                   # vitest run
npm run lint               # eslint
npm run build              # typecheck (tsc) + production build
```

## Deployment Notes

- Set `NODE_ENV=production` and provide secrets via the host environment manager — Bun reads `process.env` first, so host values win over `.env`. Never deploy the `.env` file.
- Run migrations on release: `bunx prisma migrate deploy`.
- The API, worker (`bun run worker`), and scheduler (`bun run cron`) are three separate processes — all must run in production.
- If the frontend is served from a different origin than the API, set `VITE_API_URL` at build time and matching `FRONTEND_URL` on the backend.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Login succeeds but later calls 401 | `FRONTEND_URL` mismatch; cookies blocked by CORS |
| Upload stuck below `COMPLETED` | Worker or cron process not running |
| Empty or poor answers | Qdrant unreachable, missing embeddings, reranker key unset |
| `EVAL_DETERMINISTIC` flaky runs | Model nondeterminism; compare `recall@k` trends, not single runs |

## Roadmap

Tracked in `ENTERPRISE_RAG_PLAN.md` + `PHASE_*_PLAN.md`: eval/observability hardening, context compression (summarize vs truncate), semantic caching, robust incremental ingestion, production metrics + feedback loop.

## Contributing

No formal process yet — keep changes small, add tests under `Backend/src/tests` or colocated `*.test.*` files, and run `bun test` / `npm test` plus `npm run lint` before opening a PR.

## License

Private / unlicensed — all rights reserved.
