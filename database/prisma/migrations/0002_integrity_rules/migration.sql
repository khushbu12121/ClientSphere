-- ClientSphere 0002_integrity_rules
-- Rules that Prisma's schema language cannot express. Kept in a separate, reviewed
-- migration so `prisma migrate diff` noise is limited to this file (see docs/database.md).

-- ---------- Deduplication keys (partial unique indexes) ----------
-- Only live (not soft-deleted) rows take part in dedup.
CREATE UNIQUE INDEX "contacts_org_email_normalized_live_key"
  ON "contacts"("organization_id", "email_normalized")
  WHERE "deleted_at" IS NULL AND "email_normalized" IS NOT NULL;

CREATE UNIQUE INDEX "leads_org_email_normalized_live_key"
  ON "leads"("organization_id", "email_normalized")
  WHERE "deleted_at" IS NULL AND "email_normalized" IS NOT NULL;

CREATE UNIQUE INDEX "companies_org_domain_normalized_live_key"
  ON "companies"("organization_id", "domain_normalized")
  WHERE "deleted_at" IS NULL AND "domain_normalized" IS NOT NULL;

-- A contact has at most one primary company; an org has at most one default pipeline.
CREATE UNIQUE INDEX "contact_companies_one_primary_key"
  ON "contact_companies"("contact_id") WHERE "is_primary";
CREATE UNIQUE INDEX "pipelines_one_default_key"
  ON "pipelines"("organization_id") WHERE "is_default";

-- ---------- CHECK constraints ----------
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_email_normalized_lower_chk"
  CHECK ("email_normalized" IS NULL OR "email_normalized" = lower("email_normalized"));
ALTER TABLE "leads" ADD CONSTRAINT "leads_email_normalized_lower_chk"
  CHECK ("email_normalized" IS NULL OR "email_normalized" = lower("email_normalized"));
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_phone_normalized_e164_chk"
  CHECK ("phone_normalized" IS NULL OR "phone_normalized" ~ '^\+[1-9][0-9]{6,14}$');
ALTER TABLE "leads" ADD CONSTRAINT "leads_phone_normalized_e164_chk"
  CHECK ("phone_normalized" IS NULL OR "phone_normalized" ~ '^\+[1-9][0-9]{6,14}$');

ALTER TABLE "leads" ADD CONSTRAINT "leads_score_range_chk" CHECK ("score" BETWEEN 0 AND 100);
ALTER TABLE "leads" ADD CONSTRAINT "leads_converted_consistency_chk"
  CHECK (("status" = 'CONVERTED') = ("converted_at" IS NOT NULL));

ALTER TABLE "companies" ADD CONSTRAINT "companies_employee_count_chk" CHECK ("employee_count" IS NULL OR "employee_count" >= 0);
ALTER TABLE "companies" ADD CONSTRAINT "companies_annual_revenue_chk" CHECK ("annual_revenue" IS NULL OR "annual_revenue" >= 0);

ALTER TABLE "contact_companies" ADD CONSTRAINT "contact_companies_dates_chk"
  CHECK ("ended_at" IS NULL OR "started_at" IS NULL OR "ended_at" >= "started_at");

ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_probability_chk" CHECK ("default_probability" BETWEEN 0 AND 100);
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_position_chk" CHECK ("position" >= 0);

ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_amount_chk" CHECK ("amount" >= 0);
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_probability_chk" CHECK ("probability" BETWEEN 0 AND 100);
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_currency_chk" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_version_chk" CHECK ("version" >= 1);

ALTER TABLE "opportunity_collaborators" ADD CONSTRAINT "opportunity_collaborators_split_chk" CHECK ("split_percent" BETWEEN 0 AND 100);

ALTER TABLE "record_shares" ADD CONSTRAINT "record_shares_one_target_chk"
  CHECK (num_nonnulls("shared_with_user_id", "shared_with_team_id") = 1);

ALTER TABLE "activities" ADD CONSTRAINT "activities_has_parent_chk"
  CHECK (num_nonnulls("lead_id", "contact_id", "company_id", "opportunity_id") >= 1);
ALTER TABLE "activities" ADD CONSTRAINT "activities_duration_chk" CHECK ("duration_minutes" IS NULL OR "duration_minutes" >= 0);

ALTER TABLE "tasks" ADD CONSTRAINT "tasks_done_consistency_chk"
  CHECK (("status" = 'DONE') = ("completed_at" IS NOT NULL));

ALTER TABLE "custom_field_values" ADD CONSTRAINT "custom_field_values_one_value_chk"
  CHECK (num_nonnulls("value_text", "value_number", "value_date", "value_boolean") = 1);

ALTER TABLE "consents" ADD CONSTRAINT "consents_one_subject_chk"
  CHECK (num_nonnulls("contact_id", "lead_id") = 1);

ALTER TABLE "integration_logs" ADD CONSTRAINT "integration_logs_direction_chk" CHECK ("direction" IN ('IN', 'OUT'));

ALTER TABLE "workflow_executions" ADD CONSTRAINT "workflow_executions_attempts_chk"
  CHECK ("attempts" >= 0 AND "attempts" <= "max_attempts");
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_max_exec_chk" CHECK ("max_executions_per_record" BETWEEN 1 AND 100);
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_depth_chk" CHECK ("causation_depth" BETWEEN 0 AND 10);

-- ---------- Opportunity collaborator splits may not exceed 100% ----------
CREATE OR REPLACE FUNCTION cs_check_collaborator_split() RETURNS trigger AS $$
BEGIN
  IF (SELECT COALESCE(SUM(split_percent), 0) FROM opportunity_collaborators
      WHERE opportunity_id = NEW.opportunity_id) > 100 THEN
    RAISE EXCEPTION 'collaborator split for opportunity % exceeds 100%%', NEW.opportunity_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER opportunity_collaborators_split_trg
  AFTER INSERT OR UPDATE ON opportunity_collaborators
  DEFERRABLE INITIALLY IMMEDIATE
  FOR EACH ROW EXECUTE FUNCTION cs_check_collaborator_split();

-- ---------- Audit log is append-only ----------
-- UPDATE is never allowed. DELETE only when an operator explicitly sets
-- `SET LOCAL clientsphere.allow_audit_purge = 'on'` (retention jobs, tenant deletion).
CREATE OR REPLACE FUNCTION cs_audit_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('clientsphere.allow_audit_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_append_only_trg
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION cs_audit_append_only();
