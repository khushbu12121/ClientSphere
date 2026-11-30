-- ClientSphere 0001_init
-- Core relational model. Naming follows Prisma conventions (<table>_pkey, _key, _idx, _fkey)
-- so `prisma migrate diff` stays clean. Constraints Prisma cannot express live in 0002.

-- ---------- Enums ----------
CREATE TYPE "UserRole" AS ENUM ('SALES_REP', 'SALES_MANAGER', 'MARKETING', 'SUPPORT', 'ADMIN');
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'UNQUALIFIED', 'CONVERTED');
CREATE TYPE "StageType" AS ENUM ('OPEN', 'WON', 'LOST');
CREATE TYPE "ActivityType" AS ENUM ('CALL', 'MEETING', 'EMAIL', 'NOTE', 'FOLLOW_UP');
CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');
CREATE TYPE "TaskStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED');
CREATE TYPE "EntityType" AS ENUM ('LEAD', 'CONTACT', 'COMPANY', 'OPPORTUNITY', 'ACTIVITY', 'TASK');
CREATE TYPE "ShareAccess" AS ENUM ('READ', 'EDIT');
CREATE TYPE "CustomFieldType" AS ENUM ('TEXT', 'NUMBER', 'DATE', 'BOOLEAN', 'SELECT');
CREATE TYPE "ImportStatus" AS ENUM ('UPLOADED', 'VALIDATED', 'COMMITTING', 'COMPLETED', 'FAILED');
CREATE TYPE "ImportRowStatus" AS ENUM ('VALID', 'INVALID', 'DUPLICATE', 'IMPORTED', 'SKIPPED');
CREATE TYPE "WorkflowTrigger" AS ENUM ('LEAD_CREATED', 'LEAD_STATUS_CHANGED', 'OPPORTUNITY_CREATED', 'OPPORTUNITY_STAGE_CHANGED', 'TASK_OVERDUE', 'ACTIVITY_CREATED');
CREATE TYPE "ExecutionStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED', 'DEAD');
CREATE TYPE "IntegrationKind" AS ENUM ('EMAIL_SANDBOX', 'CALENDAR_SANDBOX', 'TELEPHONY_MOCK', 'WEBHOOK_INBOUND', 'LEAD_CAPTURE');
CREATE TYPE "IntegrationStatus" AS ENUM ('CONNECTED', 'DISCONNECTED', 'ERROR');
CREATE TYPE "ConsentChannel" AS ENUM ('EMAIL', 'PHONE', 'SMS');

-- ---------- Tenancy, teams, users ----------
CREATE TABLE "organizations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" VARCHAR(200) NOT NULL,
  "slug" VARCHAR(80) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

CREATE TABLE "teams" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "manager_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "teams_organization_id_name_key" ON "teams"("organization_id", "name");
CREATE UNIQUE INDEX "teams_id_organization_id_key" ON "teams"("id", "organization_id");

CREATE TABLE "users" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "email" VARCHAR(254) NOT NULL,
  "full_name" VARCHAR(160) NOT NULL,
  "password_hash" TEXT NOT NULL,
  "role" "UserRole" NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "failed_login_count" INTEGER NOT NULL DEFAULT 0,
  "locked_until" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE UNIQUE INDEX "users_id_organization_id_key" ON "users"("id", "organization_id");
CREATE INDEX "users_organization_id_role_idx" ON "users"("organization_id", "role");

CREATE TABLE "team_members" (
  "team_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "joined_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "team_members_pkey" PRIMARY KEY ("team_id", "user_id")
);
CREATE INDEX "team_members_user_id_idx" ON "team_members"("user_id");

-- Refresh tokens: only a SHA-256 hash is stored. family_id enables reuse detection
-- (if a rotated token is presented again, the whole family is revoked).
CREATE TABLE "refresh_tokens" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "family_id" UUID NOT NULL,
  "token_hash" CHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "revoked_at" TIMESTAMPTZ(3),
  "replaced_by_id" UUID,
  "user_agent" VARCHAR(300),
  "ip_address" VARCHAR(64),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");
CREATE INDEX "refresh_tokens_user_id_idx" ON "refresh_tokens"("user_id");
CREATE INDEX "refresh_tokens_family_id_idx" ON "refresh_tokens"("family_id");

-- ---------- Access control ----------
CREATE TABLE "role_permissions" (
  "role" "UserRole" NOT NULL,
  "permission" VARCHAR(80) NOT NULL,
  CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role", "permission")
);

CREATE TABLE "field_restrictions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "role" "UserRole" NOT NULL,
  "entity_type" "EntityType" NOT NULL,
  "field_name" VARCHAR(80) NOT NULL,
  "can_read" BOOLEAN NOT NULL DEFAULT false,
  "can_write" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "field_restrictions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "field_restrictions_scope_key"
  ON "field_restrictions"("organization_id", "role", "entity_type", "field_name");

-- A share targets exactly one user OR one team (CHECK in 0002).
CREATE TABLE "record_shares" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "entity_type" "EntityType" NOT NULL,
  "entity_id" UUID NOT NULL,
  "shared_with_user_id" UUID,
  "shared_with_team_id" UUID,
  "access" "ShareAccess" NOT NULL DEFAULT 'READ',
  "created_by_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "record_shares_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "record_shares_entity_type_entity_id_idx" ON "record_shares"("entity_type", "entity_id");
CREATE INDEX "record_shares_shared_with_user_id_idx" ON "record_shares"("shared_with_user_id");
CREATE INDEX "record_shares_shared_with_team_id_idx" ON "record_shares"("shared_with_team_id");

-- ---------- Companies & contacts (many-to-many) ----------
CREATE TABLE "companies" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "team_id" UUID,
  "name" VARCHAR(200) NOT NULL,
  "domain" VARCHAR(253),
  "domain_normalized" VARCHAR(253),
  "industry" VARCHAR(100),
  "employee_count" INTEGER,
  "annual_revenue" DECIMAL(14,2),
  "phone" VARCHAR(40),
  "website" VARCHAR(300),
  "address" VARCHAR(400),
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "companies_id_organization_id_key" ON "companies"("id", "organization_id");
CREATE INDEX "companies_organization_id_owner_id_idx" ON "companies"("organization_id", "owner_id");
CREATE INDEX "companies_organization_id_name_idx" ON "companies"("organization_id", "name");

CREATE TABLE "contacts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "team_id" UUID,
  "first_name" VARCHAR(100) NOT NULL,
  "last_name" VARCHAR(100) NOT NULL,
  "email" VARCHAR(254),
  "email_normalized" VARCHAR(254),
  "phone" VARCHAR(40),
  "phone_normalized" VARCHAR(20),
  "job_title" VARCHAR(120),
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "contacts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "contacts_id_organization_id_key" ON "contacts"("id", "organization_id");
CREATE INDEX "contacts_organization_id_owner_id_idx" ON "contacts"("organization_id", "owner_id");
CREATE INDEX "contacts_organization_id_last_name_idx" ON "contacts"("organization_id", "last_name");

-- Join table. organization_id is part of BOTH composite FKs, so a contact can never be
-- linked to a company from another organization (enforced by the database itself).
CREATE TABLE "contact_companies" (
  "contact_id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "job_title" VARCHAR(120),
  "is_primary" BOOLEAN NOT NULL DEFAULT false,
  "started_at" DATE,
  "ended_at" DATE,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "contact_companies_pkey" PRIMARY KEY ("contact_id", "company_id")
);
CREATE INDEX "contact_companies_company_id_idx" ON "contact_companies"("company_id");

-- ---------- Leads ----------
CREATE TABLE "leads" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "owner_id" UUID,
  "team_id" UUID,
  "first_name" VARCHAR(100) NOT NULL,
  "last_name" VARCHAR(100) NOT NULL,
  "email" VARCHAR(254),
  "email_normalized" VARCHAR(254),
  "phone" VARCHAR(40),
  "phone_normalized" VARCHAR(20),
  "company_name" VARCHAR(200),
  "job_title" VARCHAR(120),
  "source" VARCHAR(60) NOT NULL DEFAULT 'manual',
  "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
  "score" INTEGER NOT NULL DEFAULT 0,
  "score_factors" JSONB,
  "converted_contact_id" UUID,
  "converted_company_id" UUID,
  "converted_opportunity_id" UUID,
  "converted_at" TIMESTAMPTZ(3),
  "import_job_id" UUID,
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "leads_id_organization_id_key" ON "leads"("id", "organization_id");
CREATE INDEX "leads_organization_id_status_idx" ON "leads"("organization_id", "status");
CREATE INDEX "leads_organization_id_owner_id_idx" ON "leads"("organization_id", "owner_id");
CREATE INDEX "leads_organization_id_created_at_idx" ON "leads"("organization_id", "created_at");
CREATE INDEX "leads_organization_id_phone_normalized_idx" ON "leads"("organization_id", "phone_normalized");

-- ---------- Pipelines & opportunities ----------
CREATE TABLE "pipelines" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pipelines_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pipelines_organization_id_name_key" ON "pipelines"("organization_id", "name");
CREATE UNIQUE INDEX "pipelines_id_organization_id_key" ON "pipelines"("id", "organization_id");

CREATE TABLE "pipeline_stages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "pipeline_id" UUID NOT NULL,
  "name" VARCHAR(80) NOT NULL,
  "position" INTEGER NOT NULL,
  "stage_type" "StageType" NOT NULL DEFAULT 'OPEN',
  "default_probability" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "pipeline_stages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pipeline_stages_pipeline_id_name_key" ON "pipeline_stages"("pipeline_id", "name");
CREATE UNIQUE INDEX "pipeline_stages_pipeline_id_position_key" ON "pipeline_stages"("pipeline_id", "position");
CREATE UNIQUE INDEX "pipeline_stages_id_pipeline_id_key" ON "pipeline_stages"("id", "pipeline_id");

CREATE TABLE "opportunities" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "team_id" UUID,
  "company_id" UUID,
  "pipeline_id" UUID NOT NULL,
  "stage_id" UUID NOT NULL,
  "name" VARCHAR(200) NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  "probability" INTEGER NOT NULL DEFAULT 0,
  "expected_close_date" DATE,
  "closed_at" TIMESTAMPTZ(3),
  "lost_reason" VARCHAR(300),
  "source_lead_id" UUID,
  "version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "opportunities_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "opportunities_id_organization_id_key" ON "opportunities"("id", "organization_id");
CREATE INDEX "opportunities_organization_id_stage_id_idx" ON "opportunities"("organization_id", "stage_id");
CREATE INDEX "opportunities_organization_id_owner_id_idx" ON "opportunities"("organization_id", "owner_id");
CREATE INDEX "opportunities_organization_id_expected_close_date_idx" ON "opportunities"("organization_id", "expected_close_date");
CREATE INDEX "opportunities_company_id_idx" ON "opportunities"("company_id");

CREATE TABLE "opportunity_collaborators" (
  "opportunity_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "role" VARCHAR(60) NOT NULL DEFAULT 'collaborator',
  "split_percent" INTEGER NOT NULL DEFAULT 0,
  "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "opportunity_collaborators_pkey" PRIMARY KEY ("opportunity_id", "user_id")
);
CREATE INDEX "opportunity_collaborators_user_id_idx" ON "opportunity_collaborators"("user_id");

CREATE TABLE "opportunity_contacts" (
  "opportunity_id" UUID NOT NULL,
  "contact_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "role" VARCHAR(60),
  CONSTRAINT "opportunity_contacts_pkey" PRIMARY KEY ("opportunity_id", "contact_id")
);
CREATE INDEX "opportunity_contacts_contact_id_idx" ON "opportunity_contacts"("contact_id");

CREATE TABLE "opportunity_stage_history" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "opportunity_id" UUID NOT NULL,
  "from_stage_id" UUID,
  "to_stage_id" UUID NOT NULL,
  "changed_by_id" UUID,
  "amount_at_change" DECIMAL(14,2) NOT NULL,
  "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "opportunity_stage_history_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "opportunity_stage_history_opportunity_id_changed_at_idx" ON "opportunity_stage_history"("opportunity_id", "changed_at");

-- ---------- Activities & tasks ----------
CREATE TABLE "activities" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "type" "ActivityType" NOT NULL,
  "subject" VARCHAR(200) NOT NULL,
  "body" TEXT,
  "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "duration_minutes" INTEGER,
  "lead_id" UUID,
  "contact_id" UUID,
  "company_id" UUID,
  "opportunity_id" UUID,
  "external_ref" VARCHAR(120),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "activities_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "activities_organization_id_occurred_at_idx" ON "activities"("organization_id", "occurred_at");
CREATE INDEX "activities_lead_id_idx" ON "activities"("lead_id");
CREATE INDEX "activities_contact_id_idx" ON "activities"("contact_id");
CREATE INDEX "activities_company_id_idx" ON "activities"("company_id");
CREATE INDEX "activities_opportunity_id_idx" ON "activities"("opportunity_id");

CREATE TABLE "tasks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "assignee_id" UUID NOT NULL,
  "created_by_id" UUID,
  "title" VARCHAR(200) NOT NULL,
  "description" TEXT,
  "due_at" TIMESTAMPTZ(3),
  "remind_at" TIMESTAMPTZ(3),
  "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
  "status" "TaskStatus" NOT NULL DEFAULT 'OPEN',
  "completed_at" TIMESTAMPTZ(3),
  "lead_id" UUID,
  "contact_id" UUID,
  "opportunity_id" UUID,
  "overdue_notified_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "tasks_organization_id_assignee_id_status_due_at_idx" ON "tasks"("organization_id", "assignee_id", "status", "due_at");

-- ---------- Custom fields ----------
CREATE TABLE "custom_field_definitions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "entity_type" "EntityType" NOT NULL,
  "key" VARCHAR(60) NOT NULL,
  "label" VARCHAR(120) NOT NULL,
  "field_type" "CustomFieldType" NOT NULL,
  "options" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "is_required" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "custom_field_definitions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "custom_field_definitions_organization_id_entity_type_key_key"
  ON "custom_field_definitions"("organization_id", "entity_type", "key");

-- Typed value columns (not a JSON blob) so values are validated and queryable.
CREATE TABLE "custom_field_values" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "definition_id" UUID NOT NULL,
  "entity_id" UUID NOT NULL,
  "value_text" TEXT,
  "value_number" DECIMAL(18,4),
  "value_date" DATE,
  "value_boolean" BOOLEAN,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "custom_field_values_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "custom_field_values_definition_id_entity_id_key" ON "custom_field_values"("definition_id", "entity_id");
CREATE INDEX "custom_field_values_entity_id_idx" ON "custom_field_values"("entity_id");

-- ---------- Audit ----------
CREATE TABLE "audit_logs" (
  "id" BIGSERIAL NOT NULL,
  "organization_id" UUID NOT NULL,
  "actor_id" UUID,
  "action" VARCHAR(60) NOT NULL,
  "entity_type" VARCHAR(40) NOT NULL,
  "entity_id" UUID,
  "changes" JSONB,
  "request_id" VARCHAR(64),
  "ip_address" VARCHAR(64),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "audit_logs_organization_id_entity_type_entity_id_idx" ON "audit_logs"("organization_id", "entity_type", "entity_id");
CREATE INDEX "audit_logs_organization_id_created_at_idx" ON "audit_logs"("organization_id", "created_at");

-- ---------- Imports ----------
CREATE TABLE "import_jobs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "created_by_id" UUID NOT NULL,
  "file_name" VARCHAR(255) NOT NULL,
  "file_sha256" CHAR(64) NOT NULL,
  "column_mapping" JSONB NOT NULL,
  "status" "ImportStatus" NOT NULL DEFAULT 'UPLOADED',
  "total_rows" INTEGER NOT NULL DEFAULT 0,
  "valid_rows" INTEGER NOT NULL DEFAULT 0,
  "invalid_rows" INTEGER NOT NULL DEFAULT 0,
  "duplicate_rows" INTEGER NOT NULL DEFAULT 0,
  "imported_rows" INTEGER NOT NULL DEFAULT 0,
  "error_message" VARCHAR(500),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMPTZ(3),
  CONSTRAINT "import_jobs_pkey" PRIMARY KEY ("id")
);
-- Same file uploaded twice in one org => same job (Incident 1 prevention).
CREATE UNIQUE INDEX "import_jobs_organization_id_file_sha256_key" ON "import_jobs"("organization_id", "file_sha256");

CREATE TABLE "import_rows" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "import_job_id" UUID NOT NULL,
  "row_number" INTEGER NOT NULL,
  "raw" JSONB NOT NULL,
  "normalized" JSONB,
  "status" "ImportRowStatus" NOT NULL,
  "errors" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "duplicate_of_lead_id" UUID,
  "created_lead_id" UUID,
  CONSTRAINT "import_rows_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "import_rows_import_job_id_row_number_key" ON "import_rows"("import_job_id", "row_number");

-- ---------- Automation ----------
-- conditions/actions are JSONB *configuration* validated by Zod in the API; they are
-- rule definitions, not business relationships, so JSON is the right tool here.
CREATE TABLE "workflows" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "trigger" "WorkflowTrigger" NOT NULL,
  "conditions" JSONB NOT NULL DEFAULT '[]',
  "actions" JSONB NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "max_executions_per_record" INTEGER NOT NULL DEFAULT 5,
  "created_by_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workflows_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "workflows_organization_id_name_key" ON "workflows"("organization_id", "name");
CREATE INDEX "workflows_organization_id_trigger_is_active_idx" ON "workflows"("organization_id", "trigger", "is_active");

-- Outbox of domain events. causation_depth > MAX blocks automation loops.
CREATE TABLE "domain_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "trigger" "WorkflowTrigger" NOT NULL,
  "entity_type" "EntityType" NOT NULL,
  "entity_id" UUID NOT NULL,
  "payload" JSONB NOT NULL,
  "causation_depth" INTEGER NOT NULL DEFAULT 0,
  "caused_by_execution_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "dispatched_at" TIMESTAMPTZ(3),
  CONSTRAINT "domain_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "domain_events_dispatched_at_idx" ON "domain_events"("dispatched_at");

CREATE TABLE "workflow_executions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "workflow_id" UUID NOT NULL,
  "event_id" UUID NOT NULL,
  "entity_id" UUID NOT NULL,
  "idempotency_key" VARCHAR(200) NOT NULL,
  "status" "ExecutionStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 3,
  "run_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_error" VARCHAR(1000),
  "result" JSONB,
  "started_at" TIMESTAMPTZ(3),
  "finished_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workflow_executions_pkey" PRIMARY KEY ("id")
);
-- Same (workflow, event, action-step) can only ever be executed once.
CREATE UNIQUE INDEX "workflow_executions_idempotency_key_key" ON "workflow_executions"("idempotency_key");
CREATE INDEX "workflow_executions_workflow_id_entity_id_idx" ON "workflow_executions"("workflow_id", "entity_id");
CREATE INDEX "workflow_executions_organization_id_status_idx" ON "workflow_executions"("organization_id", "status");

-- ---------- Integrations (sandbox / mock only) ----------
CREATE TABLE "integration_connections" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "kind" "IntegrationKind" NOT NULL,
  "status" "IntegrationStatus" NOT NULL DEFAULT 'DISCONNECTED',
  "is_sandbox" BOOLEAN NOT NULL DEFAULT true,
  "last_success_at" TIMESTAMPTZ(3),
  "last_error" VARCHAR(500),
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "integration_connections_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "integration_connections_organization_id_kind_key" ON "integration_connections"("organization_id", "kind");

CREATE TABLE "integration_logs" (
  "id" BIGSERIAL NOT NULL,
  "organization_id" UUID NOT NULL,
  "kind" "IntegrationKind" NOT NULL,
  "direction" VARCHAR(10) NOT NULL,
  "operation" VARCHAR(80) NOT NULL,
  "success" BOOLEAN NOT NULL,
  "http_status" INTEGER,
  "duration_ms" INTEGER,
  "attempt" INTEGER NOT NULL DEFAULT 1,
  "error" VARCHAR(500),
  "request_id" VARCHAR(64),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "integration_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "integration_logs_organization_id_kind_created_at_idx" ON "integration_logs"("organization_id", "kind", "created_at");

CREATE TABLE "webhook_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "provider" VARCHAR(40) NOT NULL,
  "external_event_id" VARCHAR(120) NOT NULL,
  "event_type" VARCHAR(80) NOT NULL,
  "payload" JSONB NOT NULL,
  "signature_valid" BOOLEAN NOT NULL,
  "processed_at" TIMESTAMPTZ(3),
  "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "webhook_events_provider_external_event_id_key" ON "webhook_events"("provider", "external_event_id");

-- Sandbox outbox: emails "sent" and calendar events "created" are recorded here, never delivered.
CREATE TABLE "sandbox_messages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "kind" "IntegrationKind" NOT NULL,
  "idempotency_key" VARCHAR(200) NOT NULL,
  "to_address" VARCHAR(254),
  "subject" VARCHAR(200),
  "body" TEXT,
  "starts_at" TIMESTAMPTZ(3),
  "ends_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sandbox_messages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sandbox_messages_idempotency_key_key" ON "sandbox_messages"("idempotency_key");

CREATE TABLE "consents" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "contact_id" UUID,
  "lead_id" UUID,
  "channel" "ConsentChannel" NOT NULL,
  "granted" BOOLEAN NOT NULL,
  "source" VARCHAR(80) NOT NULL,
  "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "consents_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "consents_contact_id_channel_idx" ON "consents"("contact_id", "channel");
CREATE INDEX "consents_lead_id_channel_idx" ON "consents"("lead_id", "channel");

-- ---------- Foreign keys ----------
ALTER TABLE "teams" ADD CONSTRAINT "teams_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "teams" ADD CONSTRAINT "teams_manager_id_organization_id_fkey" FOREIGN KEY ("manager_id", "organization_id") REFERENCES "users"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "users" ADD CONSTRAINT "users_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_id_organization_id_fkey" FOREIGN KEY ("team_id", "organization_id") REFERENCES "teams"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_user_id_organization_id_fkey" FOREIGN KEY ("user_id", "organization_id") REFERENCES "users"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "field_restrictions" ADD CONSTRAINT "field_restrictions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "record_shares" ADD CONSTRAINT "record_shares_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "record_shares" ADD CONSTRAINT "record_shares_shared_with_user_id_organization_id_fkey" FOREIGN KEY ("shared_with_user_id", "organization_id") REFERENCES "users"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "record_shares" ADD CONSTRAINT "record_shares_shared_with_team_id_organization_id_fkey" FOREIGN KEY ("shared_with_team_id", "organization_id") REFERENCES "teams"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "record_shares" ADD CONSTRAINT "record_shares_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "companies" ADD CONSTRAINT "companies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "companies" ADD CONSTRAINT "companies_owner_id_organization_id_fkey" FOREIGN KEY ("owner_id", "organization_id") REFERENCES "users"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "companies" ADD CONSTRAINT "companies_team_id_organization_id_fkey" FOREIGN KEY ("team_id", "organization_id") REFERENCES "teams"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_owner_id_organization_id_fkey" FOREIGN KEY ("owner_id", "organization_id") REFERENCES "users"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_team_id_organization_id_fkey" FOREIGN KEY ("team_id", "organization_id") REFERENCES "teams"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contact_companies" ADD CONSTRAINT "contact_companies_contact_id_organization_id_fkey" FOREIGN KEY ("contact_id", "organization_id") REFERENCES "contacts"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "contact_companies" ADD CONSTRAINT "contact_companies_company_id_organization_id_fkey" FOREIGN KEY ("company_id", "organization_id") REFERENCES "companies"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "leads" ADD CONSTRAINT "leads_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "leads" ADD CONSTRAINT "leads_owner_id_organization_id_fkey" FOREIGN KEY ("owner_id", "organization_id") REFERENCES "users"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leads" ADD CONSTRAINT "leads_team_id_organization_id_fkey" FOREIGN KEY ("team_id", "organization_id") REFERENCES "teams"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leads" ADD CONSTRAINT "leads_converted_contact_id_organization_id_fkey" FOREIGN KEY ("converted_contact_id", "organization_id") REFERENCES "contacts"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leads" ADD CONSTRAINT "leads_converted_company_id_organization_id_fkey" FOREIGN KEY ("converted_company_id", "organization_id") REFERENCES "companies"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leads" ADD CONSTRAINT "leads_converted_opportunity_id_organization_id_fkey" FOREIGN KEY ("converted_opportunity_id", "organization_id") REFERENCES "opportunities"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "leads" ADD CONSTRAINT "leads_import_job_id_fkey" FOREIGN KEY ("import_job_id") REFERENCES "import_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "pipelines" ADD CONSTRAINT "pipelines_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_pipeline_id_fkey" FOREIGN KEY ("pipeline_id") REFERENCES "pipelines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_owner_id_organization_id_fkey" FOREIGN KEY ("owner_id", "organization_id") REFERENCES "users"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_team_id_organization_id_fkey" FOREIGN KEY ("team_id", "organization_id") REFERENCES "teams"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_company_id_organization_id_fkey" FOREIGN KEY ("company_id", "organization_id") REFERENCES "companies"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_pipeline_id_organization_id_fkey" FOREIGN KEY ("pipeline_id", "organization_id") REFERENCES "pipelines"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Stage must belong to the opportunity's own pipeline.
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_stage_id_pipeline_id_fkey" FOREIGN KEY ("stage_id", "pipeline_id") REFERENCES "pipeline_stages"("id", "pipeline_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_source_lead_id_fkey" FOREIGN KEY ("source_lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "opportunity_collaborators" ADD CONSTRAINT "opportunity_collaborators_opportunity_id_organization_id_fkey" FOREIGN KEY ("opportunity_id", "organization_id") REFERENCES "opportunities"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "opportunity_collaborators" ADD CONSTRAINT "opportunity_collaborators_user_id_organization_id_fkey" FOREIGN KEY ("user_id", "organization_id") REFERENCES "users"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "opportunity_contacts" ADD CONSTRAINT "opportunity_contacts_opportunity_id_organization_id_fkey" FOREIGN KEY ("opportunity_id", "organization_id") REFERENCES "opportunities"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "opportunity_contacts" ADD CONSTRAINT "opportunity_contacts_contact_id_organization_id_fkey" FOREIGN KEY ("contact_id", "organization_id") REFERENCES "contacts"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "opportunity_stage_history" ADD CONSTRAINT "opportunity_stage_history_opportunity_id_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "opportunities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "opportunity_stage_history" ADD CONSTRAINT "opportunity_stage_history_from_stage_id_fkey" FOREIGN KEY ("from_stage_id") REFERENCES "pipeline_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "opportunity_stage_history" ADD CONSTRAINT "opportunity_stage_history_to_stage_id_fkey" FOREIGN KEY ("to_stage_id") REFERENCES "pipeline_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "opportunity_stage_history" ADD CONSTRAINT "opportunity_stage_history_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "activities" ADD CONSTRAINT "activities_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "activities" ADD CONSTRAINT "activities_owner_id_organization_id_fkey" FOREIGN KEY ("owner_id", "organization_id") REFERENCES "users"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "activities" ADD CONSTRAINT "activities_lead_id_organization_id_fkey" FOREIGN KEY ("lead_id", "organization_id") REFERENCES "leads"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "activities" ADD CONSTRAINT "activities_contact_id_organization_id_fkey" FOREIGN KEY ("contact_id", "organization_id") REFERENCES "contacts"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "activities" ADD CONSTRAINT "activities_company_id_organization_id_fkey" FOREIGN KEY ("company_id", "organization_id") REFERENCES "companies"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "activities" ADD CONSTRAINT "activities_opportunity_id_organization_id_fkey" FOREIGN KEY ("opportunity_id", "organization_id") REFERENCES "opportunities"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tasks" ADD CONSTRAINT "tasks_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_id_organization_id_fkey" FOREIGN KEY ("assignee_id", "organization_id") REFERENCES "users"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_lead_id_organization_id_fkey" FOREIGN KEY ("lead_id", "organization_id") REFERENCES "leads"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_contact_id_organization_id_fkey" FOREIGN KEY ("contact_id", "organization_id") REFERENCES "contacts"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_opportunity_id_organization_id_fkey" FOREIGN KEY ("opportunity_id", "organization_id") REFERENCES "opportunities"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "custom_field_definitions" ADD CONSTRAINT "custom_field_definitions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "custom_field_values" ADD CONSTRAINT "custom_field_values_definition_id_fkey" FOREIGN KEY ("definition_id") REFERENCES "custom_field_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_import_job_id_fkey" FOREIGN KEY ("import_job_id") REFERENCES "import_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_duplicate_of_lead_id_fkey" FOREIGN KEY ("duplicate_of_lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_created_lead_id_fkey" FOREIGN KEY ("created_lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workflow_executions" ADD CONSTRAINT "workflow_executions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workflow_executions" ADD CONSTRAINT "workflow_executions_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workflow_executions" ADD CONSTRAINT "workflow_executions_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "domain_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "integration_logs" ADD CONSTRAINT "integration_logs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sandbox_messages" ADD CONSTRAINT "sandbox_messages_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "consents" ADD CONSTRAINT "consents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "consents" ADD CONSTRAINT "consents_contact_id_organization_id_fkey" FOREIGN KEY ("contact_id", "organization_id") REFERENCES "contacts"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "consents" ADD CONSTRAINT "consents_lead_id_organization_id_fkey" FOREIGN KEY ("lead_id", "organization_id") REFERENCES "leads"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
