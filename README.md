# ClientSphere — Enterprise CRM, Sales Pipeline & Workflow Automation

<p align="center">

**A Multi-Tenant Enterprise CRM Platform with Sales Intelligence, Workflow Automation, Data Integrity and Reliable Background Processing**

</p>

ClientSphere is a full-stack, multi-tenant Customer Relationship Management (CRM) platform designed to centralize customer relationships, sales operations, lead management, opportunity tracking, workflow automation, integrations and business intelligence.

The platform provides organizations with a unified environment to manage leads, contacts, companies, sales pipelines, activities, tasks, imports and automated workflows while maintaining strict organization-level data isolation and role-based access control.

Built using Next.js, React, TypeScript, Node.js, Express, Python FastAPI, PostgreSQL and Redis, ClientSphere follows a modular multi-service architecture with asynchronous workers, transactional data operations, automated testing and continuous integration.

The project emphasizes enterprise application engineering principles, including authorization, relational integrity, idempotency, concurrency control, reliable background processing, observability, performance optimization and maintainable service boundaries.

---

## Project Overview

| Item | Details |
|---|---|
| Project | ClientSphere |
| Category | Enterprise CRM and Sales Automation |
| Architecture | Multi-tenant, multi-service application |
| Frontend | Next.js, React, TypeScript, Tailwind CSS |
| State Management | TanStack Query |
| Backend | Node.js, Express 5, TypeScript |
| Database | PostgreSQL 16 |
| Query Builder | Kysely |
| Validation | Zod, Pydantic |
| Authentication | JWT authentication with refresh-token cookies |
| Background Processing | BullMQ |
| Queue and Cache | Redis 7 |
| Intelligence Service | Python, FastAPI, Pydantic |
| API Documentation | OpenAPI / Swagger, Postman |
| Containerization | Docker and Docker Compose |
| Testing | Vitest, Supertest, Pytest, Playwright |
| CI/CD | GitHub Actions |
| Static Analysis | CodeQL |
| Security | Dependency auditing, secret scanning and authorization testing |

## Core Features

### 1. Enterprise CRM Management

ClientSphere provides centralized customer relationship management capabilities.

- Create, view, update and manage leads.
- Manage customer contacts and company profiles.
- Associate contacts with multiple companies.
- Track lead ownership, team assignments and record visibility.
- Convert qualified leads into CRM records.
- Maintain customer interaction histories.
- Support organization-specific CRM data.
- Maintain relationships between companies, contacts, leads and opportunities.

### 2. Sales Pipeline and Opportunity Management

The sales pipeline module supports structured opportunity tracking and collaborative sales operations.

- Configure sales pipelines and pipeline stages.
- Manage opportunities through a Kanban-style interface.
- Move opportunities between stages.
- Track expected close dates, amounts and probabilities.
- Maintain opportunity stage history.
- Support multiple representatives collaborating on opportunities.
- Enforce ownership and team visibility rules.
- Validate stage transitions.
- Implement optimistic concurrency using version fields.
- Track closed-won and closed-lost opportunities.

### 3. Activities and Task Management

- Manage calls, meetings, emails, notes and follow-ups.
- Create and assign tasks to team members.
- Track task status, priority and due dates.
- Identify overdue tasks.
- Associate activities with leads, contacts, companies and opportunities.
- Apply role-based visibility to activities and tasks.

### 4. CSV Import and Data Quality

The import subsystem supports reliable lead ingestion and duplicate detection.

- Upload CSV files containing lead records.
- Validate and normalize imported data.
- Preview import results and invalid rows.
- Detect duplicate records using normalized contact information.
- Maintain import jobs and row-level processing results.
- Track successful, skipped and failed records.
- Prevent duplicate import jobs through SHA-256 content hashing.
- Support idempotent import commits.
- Handle concurrent import requests using database-level uniqueness protection.
- Preserve data consistency through conflict-safe database operations.

### 5. Role-Based Access Control and Multi-Tenancy

The application supports organization-level permissions and record visibility.

Supported roles:

- Administrator
- Sales Manager
- Sales Representative
- Marketing
- Support

Security mechanisms include:

- Server-side permission validation.
- Organization-level tenant isolation.
- Ownership and team visibility rules.
- Record-sharing permissions.
- Field-level restrictions.
- Validation of eligible lead owners.
- Protection against cross-organization record access.
- Controlled access to sensitive CRM information.

Authorization is enforced by the backend rather than relying exclusively on frontend visibility.

### 6. Workflow Automation Engine

ClientSphere includes an event-driven workflow automation subsystem.

- Configure workflow rules and triggers.
- Process domain events.
- Execute automation actions through background workers.
- Support delayed execution.
- Track workflow execution states.
- Handle transient and non-retryable failures.
- Apply exponential retry scheduling.
- Maintain execution attempt history.
- Move exhausted executions into a DEAD state.
- Support manual retry of failed executions.
- Recover due executions after worker restarts.
- Use idempotency and transaction boundaries to prevent duplicate side effects.

PostgreSQL maintains execution scheduling and state, while BullMQ and Redis facilitate background job delivery.

### 7. Sales Intelligence and Analytics

The Python FastAPI Intelligence service provides specialized processing and analytical computation.

Capabilities include:

- Lead scoring and prioritization.
- Data normalization.
- Duplicate detection.
- CSV processing.
- Win/loss analysis.
- Sales velocity calculations.
- Pipeline stage conversion.
- Sales forecasting.
- Lead metrics.
- Historical forecast calculations.

The Intelligence service is stateless and does not replace PostgreSQL as the authoritative CRM database.

The analytics implementation uses explicit reporting dates, handles missing forecast information and avoids silently combining incompatible currencies.

The dashboard also handles Intelligence service failures gracefully rather than displaying fabricated forecast results.

### 8. External Integrations and Webhooks

The integration subsystem provides extensible integration capabilities.

- Email sandbox integration.
- Calendar sandbox integration.
- Telephony mock integration.
- Inbound webhook handling.
- External lead-capture endpoints.
- Integration status tracking.
- Consent management.
- Provider error handling.
- Retry handling for transient integration failures.
- Webhook idempotency and execution tracking.

External provider capabilities are sandboxed or mocked where applicable and should not be interpreted as verified live third-party production integrations.

---

## System Architecture

ClientSphere follows a modular multi-service architecture in which each service has a clearly defined responsibility.

| Component | Technology | Responsibility |
|---|---|---|
| Web Application | Next.js, React, TypeScript | User interface, CRM screens and dashboards |
| Backend API | Express, Node.js, Kysely | Authentication, authorization, business logic and database operations |
| Intelligence Service | Python, FastAPI | Lead processing, deduplication and analytics |
| Background Worker | Node.js, BullMQ | Asynchronous jobs and workflow execution |
| Database | PostgreSQL 16 | Authoritative application data and relational integrity |
| Queue and Cache | Redis 7 | Background queue delivery and temporary data |
| Container Infrastructure | Docker Compose | Local multi-service environment |

### Service and Data Flow

1. Users interact with the Next.js frontend.
2. The frontend communicates with the Express REST API.
3. The API authenticates users and enforces organization-level authorization.
4. Kysely handles typed database operations against PostgreSQL.
5. The API communicates with the Python Intelligence service when analytical computation is required.
6. Background tasks are processed by the BullMQ worker.
7. Redis supports queue processing and temporary data.
8. PostgreSQL retains business records, execution states and audit information.

### Architecture Diagrams

Detailed architecture documentation is maintained under `docs/architecture/`.

- `docs/architecture/diagrams.md` — System architecture, database ER diagram and service/data-flow diagrams.
- `docs/architecture/architecture.md` — Service responsibilities and architectural decisions.
- `docs/architecture/database.md` — Database relationships and design.
- `docs/architecture/automation.md` — Workflow automation design.

---

## Database Architecture and Integrity

PostgreSQL 16 is the primary relational database and the authoritative source of application data.

Recorded database design:

| Component | Details |
|---|---|
| Database tables | 33 |
| Enum types | 16 |
| SQL migrations | 2 |
| Database technology | PostgreSQL 16 |
| Query layer | Kysely |

Important database mechanisms include:

- Organization-level isolation using composite foreign keys.
- Many-to-many contact-company relationships.
- Opportunity collaboration relationships.
- Foreign-key and uniqueness constraints.
- Normalized data and deduplication indexes.
- Typed custom-field values.
- Append-only audit history.
- Optimistic concurrency with version columns.
- Idempotency mechanisms for automation executions and incoming webhooks.
- Transactional operations for important business state changes.

Migration files:

`database/migrations/`

Seed data:

`database/seed/`

Database initialization:

`docker/db-init.sh`

Database integrity tests:

`database/tests/`

---

## Assessment-Wise Implementation Coverage

ClientSphere was developed against a structured technical assessment containing 15 independent assessments.

| Assessment | Area | Implementation and evidence | Status |
|---|---|---|---|
| 01 | Frontend and CRM Dashboard | Next.js frontend, dashboard, CRM screens, responsive application structure | Strong |
| 02 | Backend APIs | Express REST APIs, validation, business logic and error handling | Strong |
| 03 | Relational Database Model | PostgreSQL schema, relationships, constraints and migrations | Strong |
| 04 | Access Control | Multi-tenancy, RBAC, ownership and team visibility | Strong |
| 05 | Python Lead Processing | CSV processing, normalization, deduplication and lead scoring | Strong |
| 06 | Sales Intelligence | Analytics, forecasting, velocity and conversion metrics | Strong |
| 07 | Workflow Automation | Event-driven workflows, background jobs, retries and execution tracking | Strong |
| 08 | External Integrations | Webhooks and sandbox/mock provider integrations | Implemented |
| 09 | Docker Stack | Multi-service Docker Compose environment | Strong |
| 10 | Git Collaboration | Repository and commit history implemented; dedicated PR review and branch-protection evidence remains incomplete | Partial |
| 11 | CI/CD | GitHub Actions, automated validation, security checks and builds; full production release/rollback evidence remains incomplete | Partial |
| 12 | Test Strategy | API, frontend, Python, database and end-to-end testing | Strong |
| 13 | API Documentation | OpenAPI/Swagger and Postman documentation | Strong |
| 14 | Production Deployment | Production deployment intentionally not performed | Not deployed |
| 15 | Incident Simulation | RCA documentation, regression tests, import performance work and analytics benchmark evidence | Implemented with reporting limitation |

The individual assessment and incident documents are available in `docs/assessments/` and `docs/incidents/`.

---

## Assessment 15 — CRM Incident Simulation and Reliability Engineering

Assessment 15 involved investigating five CRM incident scenarios and documenting root causes, fixes, regression tests and prevention mechanisms.

The work is documented in `docs/incidents/`.

| Incident | Investigation and engineering response |
|---|---|
| Duplicate imports | SHA-256 file identity, database uniqueness constraints and idempotent commit handling |
| Incorrect lead assignment | Centralized owner eligibility validation, team visibility enforcement and automation validation |
| Failed automation | Transaction-safe execution, controlled retry scheduling, DEAD state and manual recovery |
| Inaccurate forecast | Overdue and undated opportunity exclusion, explicit as-of date and historical forecast fallback |
| Slow reporting | Actual import deduplication performance optimization and additional large-input analytics computation benchmarking |

### Major Reliability Improvements

**Duplicate Import Protection**

- Repeated uploads reuse the same import job.
- Database uniqueness constraints protect against concurrent duplicate requests.
- Completed import commits are idempotent.
- Late duplicate rows are safely skipped.

**Lead Assignment Validation**

- Owners must be active and eligible Sales users.
- Team information is derived from validated owners.
- The same validation is applied to automation-driven assignments.
- Regression tests cover unauthorized owner assignment.

**Automation Recovery**

- Side effects and successful execution state are committed transactionally.
- PostgreSQL is the retry scheduling source of truth.
- Non-retryable failures move directly to DEAD.
- Exhausted executions can be manually retried.
- The worker sweeper recovers due executions.

**Forecast Reliability**

- Overdue and undated open opportunities are excluded.
- Forecast assumptions and excluded data are reported explicitly.
- Historical calculations use an explicit reporting date.
- Unsupported multi-currency aggregation is rejected.

**Performance Optimization**

The CSV duplicate-detection algorithm was improved to reduce unnecessary fuzzy comparisons.

The implementation uses a more selective bucket key, bounded comparisons and inexpensive similarity checks before expensive comparisons.

### Repeated Performance Benchmark Evidence

**CSV Import Benchmark**

Workload: 10,000 imported records compared against 20,000 existing records.

| Run | Recorded time |
|---|---:|
| Initial | 8.02 seconds |
| Repeat 1 | 9.02 seconds |
| Repeat 2 | 8.70 seconds |

All three runs passed the 60-second benchmark threshold and the correctness assertion of exactly 199 duplicate rows.

An earlier recorded run showed 1.31 seconds. The newer repeated measurements are retained separately because identical benchmark conditions have not been established.

**Analytics Computation Benchmark**

Workload: 50,000 synthetic opportunities passed to the Intelligence service's `compute_all()` calculation.

| Run | Recorded time |
|---|---:|
| Initial | 0.60 seconds |
| Repeat 1 | 0.51 seconds |
| Repeat 2 | 0.83 seconds |

All three runs passed the 20-second benchmark threshold.

Regression tests:

- `apps/intelligence/tests/test_benchmark.py`
- `test_import_10k_rows_against_20k_existing_is_fast_and_correct`
- `test_analytics_50k_opportunities_is_fast`

**Performance Evidence Limitation**

The 50K analytics benchmark measures in-memory analytics computation. It does not measure the complete API-to-PostgreSQL reporting path, database query latency, network transfer or frontend chart rendering.

A measured pre-fix slow-reporting implementation and a full end-to-end reporting before/after comparison have not been established. The complete reporting performance requirement therefore remains partially verified.

### Incident Documentation

- `docs/incidents/01-duplicate-imports.md`
- `docs/incidents/02-incorrect-lead-assignment.md`
- `docs/incidents/03-failed-automation.md`
- `docs/incidents/04-inaccurate-forecast.md`
- `docs/incidents/05-slow-reporting.md`
- `docs/incidents/assessment-15-summary.md`

---

## Local Development Setup

### Prerequisites

Install the following:

- Node.js and npm.
- Python 3.
- Docker Desktop with Docker Compose.
- Git.

### 1. Clone the Repository

```bash
git clone https://github.com/khushbu12121/ClientSphere.git
cd ClientSphere
```

### 2. Configure Environment Variables

Create a local environment file from the supplied example if available:

```powershell
if (Test-Path .env.example) {
    Copy-Item .env.example .env
}
```

Review the configuration for Docker Compose and individual services.

Configure the required database credentials, JWT secrets, webhook signing secret, Intelligence service token and service URLs.

Never commit `.env` files, passwords, API keys, JWT secrets or other credentials.

### 3. Install Dependencies

```bash
npm ci
```

### 4. Build and Start the Application

```bash
docker compose up -d --build
```

Check service health:

```bash
docker compose ps
```

View service logs:

```bash
docker compose logs -f
```

### 5. Access Local Services

The recorded local Docker configuration uses the following ports:

| Service | Local Address |
|---|---|
| Web Application | http://localhost:3100 |
| Backend API | http://localhost:4100 |
| Intelligence Service | http://localhost:8100 |
| PostgreSQL | localhost:55432 |
| Redis | localhost:56379 |

The API uses the `/api/v1` route prefix.

Actual ports can be changed through Docker Compose environment configuration.

### 6. Stop the Application

```bash
docker compose down
```

To remove persisted Docker volumes, use:

```bash
docker compose down -v
```

**Warning:** This deletes local persisted database and other volume data. Use it only when intentionally resetting the development environment.

---

## API Documentation

ClientSphere follows a versioned REST API architecture.

| Item | Location |
|---|---|
| Base Route | `/api/v1` |
| OpenAPI Specification | `docs/api/openapi.yaml` |
| API Documentation | `docs/api/` |
| Postman Collection | `docs/api/` |
| Endpoint Validation | Root documentation scripts |

The API supports CRM records, opportunities, leads, contacts, companies, imports, activities, tasks, analytics, integrations and workflow automation.

Documentation validation:

```bash
npm run docs:validate
```

Postman artifact generation:

```bash
npm run docs:postman
```

---

## Testing and Quality Assurance

ClientSphere includes a multi-layer automated testing strategy.

| Test Layer | Tools | Coverage |
|---|---|---|
| API | Vitest, Supertest | Routes, authentication, authorization, validation and business logic |
| Frontend | Vitest | UI components and frontend behavior |
| Intelligence | Pytest | CSV processing, deduplication, scoring and analytics |
| Database | PostgreSQL SQL tests | Constraints, relationships, tenant boundaries and integrity |
| End-to-End | Playwright | Full-stack browser workflows |
| Security | Dependency auditing, Gitleaks and CodeQL | Vulnerabilities, secrets and static analysis |

### Latest Recorded Verification Evidence

The following results were recorded across project verification runs:

| Test Area | Recorded Result |
|---|---:|
| API | 229 passed |
| Web | 17 passed |
| Intelligence / Python | 91 passed |
| Database Integrity | 39 passed |
| End-to-End | 10 passed |
| **Total previously recorded passed tests** | **386** |

The optional screenshot test was skipped in the earlier recorded E2E run. These individual test totals come from recorded test executions and should not be interpreted as one single aggregated execution.

### Latest GitHub Actions Verification

The GitHub Actions workflow for commit `97c4a2f` completed successfully.

The verified workflow included:

- Linting and TypeScript checks.
- API tests.
- Database migrations and integrity tests.
- Python Intelligence tests.
- Frontend unit tests and production build.
- End-to-end Playwright tests.
- Dependency security checks.
- CodeQL static analysis for JavaScript/TypeScript and Python.
- Docker image builds and Compose configuration validation.

**Latest recorded CI status: Successful — all displayed jobs passed.**

### Useful Test Commands

Run API tests:

```bash
npm run api:test
```

Run API type checking:

```bash
npm run typecheck -w @clientsphere/api
```

Run API linting:

```bash
npm run lint -w @clientsphere/api
```

Run Python tests from the Intelligence service directory:

```bash
cd apps/intelligence
python -m pytest -q
```

Run end-to-end tests:

```bash
npm run e2e
```

Install Playwright Chromium if necessary:

```bash
npx playwright install chromium
```

Run `npm run` at the repository root to inspect other available scripts.

---

## Continuous Integration and Static Analysis

GitHub Actions workflows are maintained under:

`.github/workflows/`

The CI pipeline validates the application through multiple automated stages.

| CI Area | Verification |
|---|---|
| Code Quality | Lint and TypeScript checks |
| API | Vitest and Supertest |
| Database | Migration and integrity tests |
| Intelligence | Pytest |
| Frontend | Unit tests and production build |
| E2E | Playwright browser workflows |
| Security | Dependency and secret scanning |
| Static Analysis | CodeQL |
| Containers | Docker image build and Compose validation |

The release workflow includes a simulated staging process. This is not evidence of a live production deployment.

---

## Repository Structure

```text
ClientSphere/
│
├── apps/
│   ├── web/                 # Next.js frontend
│   ├── api/                 # Express REST API
│   ├── intelligence/        # Python FastAPI service
│   └── worker/              # BullMQ background worker
│
├── packages/
│   ├── shared-types/        # Shared TypeScript types
│   └── validation/          # Shared validation utilities
│
├── database/
│   ├── migrations/          # SQL migrations
│   ├── seed/                # Sample seed data
│   └── tests/               # Database integrity tests
│
├── docker/                  # Docker initialization scripts
│
├── docs/
│   ├── api/                 # OpenAPI and Postman documentation
│   ├── architecture/        # Architecture and database design
│   ├── assessments/         # Assessment documentation
│   ├── git/                 # Git workflow documentation
│   ├── incidents/           # Incident RCA reports
│   ├── operations/          # Operational documentation
│   ├── screenshots/         # Application screenshots
│   └── testing/             # Test plans and evidence
│
├── samples/                 # Sample import datasets
├── scripts/                 # Development and validation scripts
│
├── .github/
│   └── workflows/           # GitHub Actions workflows
│
├── docker-compose.yml
├── docker-compose.prod.yml
├── package.json
├── package-lock.json
└── README.md
```

---

## Security and Reliability Engineering

Security and reliability are incorporated into the platform's application and data layers.

### Security

- JWT-based authentication.
- Refresh-token handling.
- Password hashing.
- Server-side role and resource authorization.
- Organization-level data isolation.
- Input validation using Zod and Pydantic.
- HTTP security headers.
- API rate limiting.
- Request identifiers.
- Safe error responses.
- Protection against unauthorized cross-organization access.
- Automated dependency and secret scanning.

### Reliability and Data Integrity

- Transactional business operations.
- Database foreign-key and uniqueness constraints.
- Optimistic concurrency controls.
- Idempotent import and automation operations.
- Controlled retry and failure states.
- Worker restart recovery.
- Graceful handling of unavailable external services.
- Audit history for important operations.
- Automated database integrity tests.

All demonstration data should be synthetic. Sandbox and mock integrations are used where applicable.

---

## Known Limitations and Deployment Scope

ClientSphere has been developed and verified through local execution, automated tests and GitHub Actions CI.

The following items are intentionally not claimed as completed:

- The application has not been deployed to a public production environment.
- A production domain and HTTPS deployment have not been established.
- Production backup and restore evidence has not been established.
- The release workflow's simulated staging process is not a live deployment.
- External email, calendar and telephony integrations remain sandbox or mock-based where applicable.
- Dedicated Git collaboration evidence, including the complete PR review and branch-protection workflow, remains incomplete.
- The complete slow-reporting API-to-PostgreSQL performance benchmark remains unverified.

The source code and container configuration are maintained in the repository to support future deployment and operational improvements.

---

## Future Improvements

Potential next engineering improvements include:

- End-to-end reporting performance benchmarks with realistic PostgreSQL datasets.
- Query profiling and measured database index optimization.
- Further analytics API scalability and pagination improvements.
- Production deployment with secure domains and HTTPS.
- Backup and restore validation.
- Formal branch protection and pull-request review evidence.
- Expanded observability with actionable metrics and alerting.
- Live external provider integrations.

---

## Project Documentation

Additional technical documentation is maintained under `docs/`, including:

- Architecture and data-flow diagrams.
- Database design and migration details.
- API and Postman documentation.
- Testing strategy and evidence.
- Operational documentation.
- Assessment-specific implementation reports.
- Incident RCA and regression test documentation.

---

## Author

**Khushbu Bansal**

GitHub: https://github.com/khushbu12121

Project Repository: https://github.com/khushbu12121/ClientSphere

---

*ClientSphere — Enterprise CRM, Sales Pipeline & Workflow Automation.*