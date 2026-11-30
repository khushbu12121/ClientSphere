# ClientSphere — Enterprise CRM, Sales Pipeline & Workflow Automation

ClientSphere is a multi-tenant Customer Relationship Management (CRM) application designed to help organizations manage leads, contacts, companies, sales opportunities, activities, tasks, imports, and workflow automation through a centralized platform.

The project focuses on reliable CRM operations, organization-level data isolation, role-based access control, relational data integrity, background processing, and automated testing.

## Project Overview

| Item | Details |
|---|---|
| Project | ClientSphere |
| Category | Enterprise CRM |
| Architecture | Multi-service application |
| Frontend | Next.js, React, TypeScript, Tailwind CSS |
| Backend | Node.js, Express, TypeScript |
| Database | PostgreSQL 16 |
| Query Builder | Kysely |
| Validation | Zod |
| Authentication | JWT with refresh-token cookies |
| Background Jobs | BullMQ |
| Queue and Cache | Redis 7 |
| Intelligence Service | Python, FastAPI, Pydantic |
| API Documentation | OpenAPI / Swagger and Postman |
| Containerization | Docker and Docker Compose |
| CI | GitHub Actions |

## Core Features

### 1. CRM Management
- Create, view, update, and manage leads.
- Manage contacts and companies.
- Associate contacts with multiple companies.
- Track ownership and team assignments.
- Convert qualified leads into CRM records.

### 2. Sales Pipeline Management
- Manage sales pipelines and their stages.
- View opportunities in a Kanban-style pipeline.
- Move opportunities between stages.
- Track stage history and opportunity collaborators.
- Apply stage-transition validation and optimistic concurrency checks.

### 3. Activities and Tasks
- Manage calls, meetings, emails, notes, and follow-ups.
- Assign tasks to users.
- Track task status and priority.
- Associate activities with relevant CRM records.

### 4. Import and Data Quality
- Import lead data using CSV files.
- Validate and normalize imported records.
- Preview import results and invalid rows.
- Identify duplicate records using normalized contact information.
- Track import jobs and row-level results.

### 5. Role-Based Access Control
The application supports the following organizational roles:

- Administrator
- Sales Manager
- Sales Representative
- Marketing
- Support

Permissions are checked on the server. Organization boundaries, record ownership, team visibility, record sharing, and field-level restrictions help protect CRM information.

### 6. Workflow Automation
- Configure workflow rules and triggers.
- Process domain events.
- Execute background automation jobs.
- Support delayed actions, retries, and execution tracking.
- Use idempotency controls to reduce duplicate processing.

### 7. Analytics and Intelligence
The Python FastAPI service provides stateless computation for CSV processing, normalization, lead scoring, deduplication, and analytics.

It does not act as the authoritative CRM database. PostgreSQL remains the system of record.

### 8. External Integrations
The integration layer supports sandbox or mock-based integration capabilities, including:

- Email sandbox
- Calendar sandbox
- Telephony mock
- Inbound webhooks
- External lead-capture endpoint

Consent and integration status are tracked within the application.

## Architecture

ClientSphere is divided into independent services with clearly defined responsibilities.

| Component | Technology | Responsibility |
|---|---|---|
| Web | Next.js, React, TypeScript | User interface and client-side state |
| API | Express, Node.js, Kysely | Business logic, authentication, authorization, CRM data operations |
| Intelligence | Python, FastAPI | Stateless processing and analytics |
| Worker | Node.js, BullMQ | Background jobs, automation and retries |
| PostgreSQL | PostgreSQL 16 | Authoritative application data |
| Redis | Redis 7 | Queues, temporary cache and rate limiting |

### Architecture Diagrams

Detailed diagrams are available in:

- `docs/architecture/diagrams.md` — system architecture, database ER diagram, and service data flow.
- `docs/architecture/architecture.md` — service responsibilities and architecture decisions.
- `docs/architecture/database.md` — database design and relationship details.
- `docs/architecture/automation.md` — workflow automation design.

## Database Design

ClientSphere uses PostgreSQL 16 as its primary relational database.

The current database design contains:

- 33 tables
- 16 enum types
- 2 SQL migrations

Important database design mechanisms include:

- Organization-level data isolation using composite foreign keys.
- Many-to-many contact-company relationships.
- Opportunity collaborators and team ownership.
- Normalized fields and unique indexes for deduplication.
- Typed custom-field values.
- Append-only audit history.
- Optimistic concurrency using version columns.
- Idempotency for automation executions and incoming webhooks.

Migration files are maintained under:

`database/migrations/`

Database initialization is handled by:

`docker/db-init.sh`

Sample seed data is maintained under:

`database/seed/`

## Local Development Setup

### Prerequisites

Install the following tools:

- Node.js and npm
- Python 3
- Docker Desktop with Docker Compose
- Git

### 1. Clone the Repository

```bash
git clone https://github.com/khushbu12121/ClientSphere.git
cd ClientSphere
```

### 2. Configure Environment Variables

Create the local environment file using the provided example, if available:

```powershell
if (Test-Path .env.example) {
    Copy-Item .env.example .env
}
```

Review the environment variables required by Docker Compose and the individual services.

Do not commit `.env` files, passwords, JWT secrets, API keys, or other credentials.

### 3. Install Node Dependencies

```bash
npm ci
```

### 4. Build and Start the Docker Stack

```bash
docker compose up -d --build
```

Check running services:

```bash
docker compose ps
```

View service logs:

```bash
docker compose logs -f
```

Database migrations are managed through the database initialization process.

### 5. Open the Application

The local development ports are:

| Service | Local URL / Port |
|---|---|
| Web Application | http://localhost:3100 |
| API | http://localhost:4100 |
| Intelligence Service | http://localhost:8100 |
| PostgreSQL | localhost:55432 |
| Redis | localhost:56379 |

The API uses the `/api/v1` route prefix. Refer to the OpenAPI specification for available endpoints and request formats.

### 6. Stop the Application

```bash
docker compose down
```

To remove persisted Docker volumes as well, use `docker compose down -v` only when you intentionally want to delete the local database and other persisted volume data.

## API Documentation

The API follows a versioned REST architecture.

- Base route: `/api/v1`
- API specification: `docs/api/openapi.yaml`
- API documentation and endpoint notes: `docs/api/`
- Postman collection and environment: `docs/api/`

The API includes operations for CRM entities, pipeline management, imports, tasks, integrations, and automation.

## Testing and Quality Assurance

ClientSphere includes automated testing across multiple layers:

| Test Area | Coverage |
|---|---|
| API | Backend routes, validation, authorization, and business logic |
| Web | Frontend component and application behavior |
| Intelligence | CSV processing, normalization, deduplication, and analytics |
| Database | Constraints, relationships, tenant boundaries and integrity |
| End-to-End | Authentication, role-based behavior, pipeline journeys, imports and automation |
| Security | Dependency auditing, secret scanning and static analysis |

### Useful Documentation Commands

Validate the API documentation:

```bash
npm run docs:validate
```

Generate and validate the Postman documentation artifacts:

```bash
npm run docs:postman
```

Run the end-to-end test suite:

```bash
npm run e2e
```

Playwright browser binaries may need to be installed before running end-to-end tests:

```bash
npx playwright install chromium
```

Additional test commands are defined in the root and workspace `package.json` files. Run `npm run` to inspect the available scripts.

### Test Evidence

The recorded test evidence includes:

- API tests: 229 passed.
- Web tests: 17 passed.
- Intelligence service tests: 91 passed.
- Database integrity tests: 39 passed.
- End-to-end journeys: 10 passed, with the optional screenshot test skipped in the recorded run.

The latest verified GitHub Actions CI run completed successfully, with all displayed jobs green.

Evidence and reports are maintained under:

- `docs/testing/`
- `docs/testing/evidence/`
- `docs/screenshots/`
- `.github/workflows/`

## Continuous Integration

GitHub Actions workflows are maintained in:

`.github/workflows/`

The CI workflow includes automated checks for:

- Linting and TypeScript validation.
- API and frontend tests.
- Python tests.
- Database integrity tests.
- End-to-end tests.
- API documentation validation.
- Dependency and secret security checks.
- CodeQL analysis.
- Docker image build and Docker Compose validation.

The release workflow contains a simulated staging process. It should not be interpreted as proof of a production deployment.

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
│   ├── incidents/           # Incident reports
│   ├── operations/          # Operational documentation
│   ├── screenshots/         # Application screenshots
│   └── testing/             # Test plans and evidence
│
├── scripts/                 # Development and validation scripts
│
├── .github/
│   └── workflows/           # GitHub Actions workflows
│
├── docker-compose.yml
├── package.json
└── README.md
```

## Security and Reliability

The application incorporates security and reliability mechanisms such as:

- JWT-based authentication and refresh-token handling.
- Server-side role and resource authorization.
- Organization-level tenant isolation.
- Input validation using Zod and Pydantic.
- Password hashing.
- HTTP security headers.
- Rate limiting and request identifiers.
- Safe error responses without exposing stack traces.
- Database constraints and transaction boundaries.
- Idempotent background jobs and webhook processing.
- Audit logging for important operations.

All assessment and demonstration data should be synthetic. External integrations are sandbox or mock-based.

## Known Limitations and Scope

- The project is verified through local execution and automated CI; it has not been deployed to a public production environment.
- The release workflow's staging simulation is not a live production deployment.
- External email, calendar, and telephony capabilities use sandbox or mock integrations.
- Formal Git collaboration evidence for the dedicated PR review and branch-protection assessment remains incomplete.
- Production domain, HTTPS, backup/restore, and deployment evidence are not claimed.

## Project Documentation

Additional technical documentation is available in the `docs/` directory, including architecture, database design, API specifications, testing strategy, operational notes, incident reports, and assessment evidence.

## Author

**Khushbu Bansal**

GitHub: [khushbu12121](https://github.com/khushbu12121)

Repository: [ClientSphere](https://github.com/khushbu12121/ClientSphere)

---

*ClientSphere — Enterprise CRM, Sales Pipeline & Workflow Automation.*
