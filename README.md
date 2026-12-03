# Probare — Enterprise Quality & Error Management System (QEMS)

Probare is an enterprise-grade **Quality & Error Management Operating System (QEMS)** built around ISO 9001 / Six Sigma governance. It orchestrates the end-to-end quality lifecycle—defect logging, multi-criteria & natural-language search, employee rebuttals & QA arbitration, project-scoped RAG SOP advisory, 5-Whys/Fishbone root cause analysis (RCA), corrective & preventive actions (CAPA), 30-day effectiveness verification, blind auditor calibration, and immutable compliance auditing.

Probare runs across a **React 19 web application** (Vercel), an **async Python FastAPI backend** (Render + PostgreSQL + Redis + Supabase Storage), and a hardened **Windows Electron Desktop app**.

---

## 🌐 Deployment & Live Links

- **Product Landing Page / Web App (Vercel):** [https://probare-website.vercel.app/](https://probare-website.vercel.app/)
- **Backend API (Render):** FastAPI async API backed by PostgreSQL, Redis, Supabase Storage, Gemini 2.5 Flash, and Resend/SMTP email delivery
- **Desktop Application (Windows):** Download the installer from [GitHub Releases](https://github.com/AnumitaChoubey/Probare/releases/download/v1.0.0/QEMS.Desktop.Setup.0.0.0.exe)

---

## ✨ Core Capabilities & Modules

1. **Command Center & My Work**
   - Role-personalized priority triage queues (`Needs Action`, `Due Soon`, `Overdue`, `Completed`).
   - Live health telemetry (Total, Open, Critical, SLA Compliance %, First-Time-Right %, Avg Resolution Window), 14-day defect velocity chart, Pareto 80/20 process drilldown, root cause distribution, and live CAPA completion/recurrence KPIs.
   - Real-time `/health` latency & online/offline indicator in the bottom `StatusBar`, plus `Ctrl + K` global Command Palette.
2. **New Error Entry + AI Auto-Classify**
   - Sequential human-readable event codes (`QE-10001`, ...), Gemini 2.5 Flash defect classification & SOP matching, OS clipboard image paste (`Ctrl + V`), and targeted email/in-app notification strictly to the evaluated employee.
3. **Quality Events Workspace**
   - **Multi-Criteria Filtering:** Simultaneous filtering across Severity, Lifecycle Status, Process Area, SOP Standard, SLA Status, Owner, Employee, Team, Date Range, and text search.
   - **Natural-Language Error Search (`POST /api/v1/projects/{project_id}/quality-events/nl-search`):** Interprets plain-English queries via Gemini (with automatic deterministic parser fallback) into structured filter chips and relevance-ranked results.
   - **Full Detail Workspace (`ErrorDetailWorkspace`):** 8-stage visual lifecycle stepper enforced by a backend finite-state machine, Optimistic Concurrency Control (`version` -> `HTTP 409`), idempotency protection, Expected vs. Actual outcomes, Evidence, Rebuttal/Decision, Discussion, RCA, CAPA, 30-Day Effectiveness Review, and History.
4. **Dispute Center (Right-of-Reply & QA Arbitration)**
   - Frontline employees submit formal disputes with supporting evidence while active SLA clocks are tracked fairly; QA Auditors/Managers issue formal decisions (`Accept Error`, `Overturn`, `Partially Accept`, `Escalate`) with mandatory rationale.
5. **Evidence Gallery (Forensic Chain of Custody)**
   - Multi-gate upload validation: path-traversal stripping, extension allowlist, binary magic-byte inspection, size enforcement (15 MB UI / 25 MB backend), SHA-256 checksums, private object storage (`Supabase Storage` or `MinIO`), and short-lived signed URLs.
6. **Project-Scoped SOP & CAPA Advisor (RAG + AI)**
   - Upload & index official SOP and requirement documents (`.pdf`, `.docx`, `.txt`, `.md`, `.csv`) strictly scoped per `project_id` (**upload/delete restricted to `QA Manager` and `System Administrator`**).
   - Hybrid chunk retrieval (`0.60 * cosine + 0.30 * keyword + 0.20 * SOP_boost`) using `gemini-embedding-001` / `text-embedding-004` (with deterministic local hash-vector fallback) sends only top-K relevant clauses to Gemini 2.5 Flash—reducing prompt tokens by ~80–95% with page/section citations and one-click **Apply to Event RCA** & **Create CAPA**.
7. **Root Cause (RCA) & Corrective Actions (CAPA + 30-Day Effectiveness)**
   - Interactive 5-Whys tree, 6M Ishikawa Fishbone, Contributing Factors, Recurrence Risk score, Preventative Measures, CAPA ownership tracking, and mandatory post-remediation Effectiveness Review (`Error Rate Before/After`, `Recurrence Rate`, `Decision`) before closure.
8. **Calibration Center (`CAL-10001`, ...)**
   - Multi-auditor **blind evaluation** on sample Quality Events, ±3.0% variance tolerance analysis against benchmark, and documented alignment consensus.
9. **Quality Intelligence, Reports & Immutable Audit Trail**
   - Executive 30d / 90d / 12m analytics: Team × Process Defect Heatmap, Non-Punitive Repeat Defect Coaching Radar, SOP Procedural Clarity Gap Index, on-demand CSV/JSON report runs, and append-only `AuditEvent` ledger.
10. **Administration & Dynamic Taxonomy**
    - Manage Projects (`PRJ-10001`, ...), per-project Taxonomies (`teams`, `processes`, `subCategories`, `errorTypes`, `defaultSop`, `root_causes`, `sla_policies`), 5-Role RBAC (`Frontline Employee`, `QA Auditor`, `QA Manager`, `Quality Governance`, `System Administrator`), and AI capability toggles/daily caps.

---

## 🏗️ Tech Stack & Architecture

| Layer | Technologies |
| :--- | :--- |
| **Frontend Web** | React 19, TypeScript 5.8, Vite 6, Tailwind CSS v4, TanStack React Query v5, Recharts, Clerk React SDK, Lucide React |
| **Desktop Shell** | Electron 44, `electron-builder` (NSIS Windows installer), local `127.0.0.1` Express loopback server, OS `safeStorage`, `contextBridge` (`sandbox: true`, `contextIsolation: true`) |
| **Backend API** | Python 3.12+, FastAPI, Uvicorn, Pydantic v2 (`pydantic-settings`), Async SQLAlchemy 2, `asyncpg`, Alembic |
| **Data & Coordination** | PostgreSQL (`JSONB`, `ARRAY`, composite tenant/project foreign keys, `FOR UPDATE SKIP LOCKED`), Redis (sliding/fixed-window `RateLimiter` + Lua lease-locked `APScheduler` jobs) |
| **AI & Document Parsing** | Google Gemini 2.5 Flash, `gemini-embedding-001`, `pypdf`, XML `.docx` extractor, `AICapabilityGate`, SHA-256 prompt audit logging (`AIInvocationLog`) |
| **Storage & Messaging** | Supabase Storage (signed URLs) / MinIO (`aioboto3`), dual-transport Email (`Resend` HTTPS API + `SMTP` TLS/SSL), Microsoft Graph (Teams/Outlook + webhooks) |

---

## 🔐 Security Highlights

- **JWT & Production Fail-Closed Validation:** RS256 JWKS verification (Clerk / Microsoft Entra ID); `Settings.validate_production_mock()` blocks startup if `APPLICATION_ENV=production` uses mock AI, mock Graph, or non-production auth.
- **Two-Layer Access Control:** Route-level permission & project-membership checks plus Tier-2 SQL `DataScopeRule` row filtering for scoped roles (`Frontline Employee`).
- **Concurrency & Idempotency:** Explicit `version` optimistic locking (`HTTP 409` on stale writes) and `Idempotency-Key` deduplication (`idempotency_records`).
- **Upload & HTTP Hardening:** Binary magic-byte signature validation + SHA-256 chain of custody, rate limiting (`RateLimiter`), and `SecurityHeadersMiddleware` (`CSP`, `X-Frame-Options: DENY`, `nosniff`, `HSTS`, `Referrer-Policy`).

---

## 🚀 Getting Started (Local Development)

### Prerequisites
- **Node.js** 18+
- **Python** 3.10+ (3.12 recommended)
- **PostgreSQL** & **Redis**

### 1. Backend Setup
```bash
cd backend
python -m venv .venv
.\.venv\Scripts\activate      # Windows PowerShell
pip install -r requirements.txt

# Configure backend/.env from backend/.env.example, then run migrations:
alembic upgrade head

# Start FastAPI dev server:
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 2. Frontend & Electron Desktop Setup
```bash
cd frontend
npm install

# Run web dev server
npm run dev

# OR run Electron desktop app in dev mode
npm run dev:electron

# Build production web + Electron bundle + Windows NSIS installer
npm run build:app
```

---

## 🧪 Verification & Tests

```bash
# Backend unit tests
cd backend
.venv\Scripts\pytest.exe tests/unit/ -v

# Frontend TypeScript check, production build, Electron build, and readiness tests
cd frontend
npm run lint
npm run build
npm run build:electron
npm test
```

---

## ⚙️ Key Environment Variables

### Frontend (`frontend/.env.local`)
- `VITE_API_URL` — Backend API base URL (e.g., `http://localhost:8000/api/v1` or `https://probare.onrender.com/api/v1`)
- `VITE_CLERK_PUBLISHABLE_KEY` — Clerk publishable key

### Backend (`backend/.env` — see [`backend/.env.example`](backend/.env.example))
- `APPLICATION_ENV` — `development` | `testing` | `production`
- `DATABASE_URL` — `postgresql+asyncpg://...` connection string
- `REDIS_URL` — `redis://...` connection string
- `AUTH_PROVIDER`, `CLERK_ISSUER_URL`, `CLERK_SECRET_KEY` — Authentication provider configuration
- `AI_PROVIDER`, `AI_API_KEY` — `gemini` + Gemini API key (`mock` forbidden in production)
- `STORAGE_PROVIDER`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` (or `STORAGE_ENDPOINT`/`STORAGE_ACCESS_KEY`/`STORAGE_SECRET_KEY` for MinIO)
- `RESEND_API_KEY`, `EMAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` — Email delivery configuration
- `MS_GRAPH_PROVIDER`, `MICROSOFT_SENDER_EMAIL`, `TEAMS_WEBHOOK_URL` — Microsoft Teams / Outlook integration

---

## 📂 Project Structure

```text
├── backend/
│   ├── alembic/                  # Database migrations
│   ├── app/
│   │   ├── api/
│   │   │   ├── deps/             # Auth (Clerk/Entra/Dev), RBAC, RateLimiter, Idempotency
│   │   │   ├── middleware/       # SecurityHeaders & RequestContext
│   │   │   └── v1/routers/       # QualityEvents, RAG, Rebuttals, RCA, CAPA, Calibrations, Reports, Audit, Sync, Admin
│   │   ├── core/                 # Config, DB, Redis scheduler & lease locks, roles, state_machine.json
│   │   ├── integrations/         # Gemini/Mock AI, Supabase/MinIO storage, MS Graph/Mock
│   │   ├── models/               # SQLAlchemy models (core, quality, rag, calibration, integration)
│   │   ├── repositories/         # DataScope & repository layer
│   │   ├── schemas/              # Pydantic v2 contracts
│   │   ├── services/             # Workflow, RAG, NL Search, SLA, Evidence, Reporting, Email, Notification
│   │   └── workers/              # SLAWorker, OutboxWorker, InboxWorker
│   └── tests/                    # Unit, service, and API integration suites
├── frontend/
│   ├── electron/                 # Electron main.ts, preload.ts, auth.ts (safeStorage), database.ts
│   ├── src/
│   │   ├── components/           # CommandCenter, MyWork, QualityEvents, DisputeCenter, EvidenceGallery,
│   │   │                         # SopAdvisorHub, RootCauseHub, CorrectiveActionsHub, CalibrationCenter,
│   │   │                         # QualityIntelligence, ReportsAudits, Administration, AiAssistantDrawer
│   │   ├── context/              # QEMSContext & global state
│   │   ├── hooks/                # Role-based navigation matrix
│   │   └── services/             # API clients, eventFilters, workflowEngine, validationService, securityService
│   └── tests/                    # Production readiness verification suite
└── README.md
```
