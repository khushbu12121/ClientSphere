
# ClientSphere — Architecture Diagrams

This document contains the system architecture, core database relationships, and service data-flow diagrams for ClientSphere.

## 1. System Architecture

```mermaid
flowchart LR
    B[Browser] -->|HTTPS in production simulation / HTTP locally| W[Web UI - Next.js]
    W -->|REST API / JWT| A[Express API - Node.js]
    A -->|Kysely / PostgreSQL driver| P[(PostgreSQL 16)]
    A -->|Internal HTTP / token| I[FastAPI Intelligence]
    A -->|Queue jobs| R[(Redis 7)]
    R --> K[BullMQ Worker]
    K -->|Kysely repositories| P
    X[External sandbox senders] -->|HMAC-signed webhooks| A
```

### Service Responsibilities

| Service | Responsibility |
|---|---|
| Web | User interface and client-side state |
| API | Business logic, authentication, authorization and authoritative CRM operations |
| Intelligence | Stateless CSV processing, scoring and analytics computation |
| Worker | Background automation, delayed jobs and retries |
| PostgreSQL | Primary system of record |
| Redis | Background queues, short-lived cache and rate-limit counters |

## 2. Database Entity Relationship Diagram

The following diagram highlights the core CRM relationships. Supporting tables such as audit logs, permissions, integrations and consent records are not all drawn here.

```mermaid
erDiagram
    organizations ||--o{ users : has
    organizations ||--o{ teams : has
    teams ||--o{ team_members : includes
    users ||--o{ team_members : joins
    users ||--o{ refresh_tokens : owns

    companies ||--o{ contact_companies : linked
    contacts ||--o{ contact_companies : linked

    companies ||--o{ opportunities : associated
    opportunities ||--o{ opportunity_collaborators : has
    users ||--o{ opportunity_collaborators : collaborates

    opportunities ||--o{ opportunity_contacts : includes
    contacts ||--o{ opportunity_contacts : linked

    pipelines ||--o{ pipeline_stages : contains
    pipeline_stages ||--o{ opportunities : current_stage
    opportunities ||--o{ opportunity_stage_history : records

    users o|--o{ leads : owns
    leads o|--o| contacts : converted_to
    leads o|--o| opportunities : converted_to

    leads o|--o{ activities : has
    contacts o|--o{ activities : has
    companies o|--o{ activities : has
    opportunities o|--o{ activities : has

    users ||--o{ tasks : assigned
    custom_field_definitions ||--o{ custom_field_values : defines

    import_jobs ||--o{ import_rows : contains
    workflows ||--o{ workflow_executions : executes
    domain_events ||--o{ workflow_executions : triggers
```

### Database Design Notes

- PostgreSQL 16 is the primary system of record.
- The database contains 33 tables and 16 enum types.
- Multi-tenancy is enforced using `organization_id` and composite foreign-key relationships.
- Contact-company and opportunity-contact relationships support many-to-many associations.
- Optimistic locking helps prevent conflicting concurrent updates.
- Audit logs provide an append-only history of important actions.
- Workflow executions and webhook events use idempotency controls to avoid duplicate processing.
- Polymorphic references such as custom field values and record shares are validated at the API layer.

## 3. Opportunity Stage Change — Service Data Flow

This flow describes what happens when a user moves an opportunity to another pipeline stage.

```mermaid
sequenceDiagram
    actor User
    participant Web as Next.js Web
    participant API as Express API
    participant DB as PostgreSQL
    participant Redis
    participant Worker as BullMQ Worker

    User->>Web: Move opportunity to another stage
    Web->>API: PATCH /api/v1/opportunities/:id/stage
    Note over Web,API: Request contains stageId and version

    API->>API: Validate JWT and load user context
    API->>API: Check organization and record permissions
    API->>DB: Validate target pipeline stage

    API->>DB: Begin transaction
    API->>DB: Update opportunity using version check
    API->>DB: Insert stage history
    API->>DB: Insert audit log and domain event
    API->>DB: Commit transaction

    API->>Redis: Enqueue automation evaluation
    Redis->>Worker: Deliver queued job
    Worker->>DB: Evaluate workflow and record execution

    API-->>Web: Return updated opportunity
    Web->>Web: Invalidate and refresh relevant queries
    Web-->>User: Display updated opportunity
```

## 4. Important Data Flow Rules

1. The Web application communicates with the API through REST endpoints.
2. The API is responsible for authentication, authorization and business rules.
3. PostgreSQL stores authoritative CRM data.
4. Redis is used for queues and temporary data, not as the system of record.
5. The Intelligence service performs stateless processing and does not own persistent CRM data.
6. Background workers execute automation jobs using the same repository and business rules as the API.
7. Organization-level access checks prevent users from accessing another organization's records.

## 5. Local Development Ports

| Service | Port |
|---|---:|
| Web | 3100 |
| API | 4100 |
| Intelligence | 8100 |
| PostgreSQL | 55432 |
| Redis | 56379 |
