-- ClientSphere database integrity tests (Assessments 03, 04, 12, 15)
-- Each test tries something the database MUST refuse (or must allow) and fails loudly otherwise.
-- Runs inside one transaction that is rolled back, so seed data is untouched.
-- Run: npm run db:test   (or: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/tests/integrity.test.sql)

\set QUIET on
BEGIN;
SET LOCAL client_min_messages = warning;

CREATE TEMP TABLE _results (name text, passed boolean, detail text);

-- expect_error: run SQL, pass only if it fails with the expected SQLSTATE.
CREATE FUNCTION pg_temp.expect_error(test_name text, stmt text, expected_state text) RETURNS void AS $$
BEGIN
  BEGIN
    EXECUTE stmt;
    INSERT INTO _results VALUES (test_name, false, 'statement succeeded but should have failed');
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected_state THEN
      INSERT INTO _results VALUES (test_name, true, SQLSTATE || ' ' || SQLERRM);
    ELSE
      INSERT INTO _results VALUES (test_name, false, 'wrong error ' || SQLSTATE || ': ' || SQLERRM);
    END IF;
  END;
END $$ LANGUAGE plpgsql;

-- expect_ok: run SQL, pass only if it succeeds (rolled back via inner block).
CREATE FUNCTION pg_temp.expect_ok(test_name text, stmt text) RETURNS void AS $$
DECLARE ok boolean := false; err text;
BEGIN
  BEGIN
    EXECUTE stmt;
    ok := true;
    RAISE EXCEPTION 'cs_rollback_marker';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'cs_rollback_marker' THEN err := SQLSTATE || ': ' || SQLERRM; END IF;
  END;
  INSERT INTO _results VALUES (test_name, ok, COALESCE(err, 'ok'));
END $$ LANGUAGE plpgsql;

-- Short aliases for seed ids
\set ORG_A '''a0000000-0000-4000-8000-000000000001'''
\set ORG_B '''b0000000-0000-4000-8000-000000000002'''
\set REP1  '''10000000-0000-4000-8000-000000000003'''
\set REP2  '''10000000-0000-4000-8000-000000000004'''
\set GLOBEX_REP '''20000000-0000-4000-8000-000000000002'''

\o /dev/null
-- ===== Duplicate detection (A12 "duplicate contacts/leads", Incident 1) =====
SELECT pg_temp.expect_error('duplicate contact email in same org is rejected',
  $q$INSERT INTO contacts (organization_id, owner_id, first_name, last_name, email, email_normalized)
     VALUES ('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','Dup','Priya','PRIYA.SHARMA@northwind.example','priya.sharma@northwind.example')$q$,
  '23505');

SELECT pg_temp.expect_ok('same contact email allowed in a DIFFERENT org (tenant isolation)',
  $q$INSERT INTO contacts (organization_id, owner_id, first_name, last_name, email_normalized)
     VALUES ('b0000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','Priya','Clone','priya.sharma@northwind.example')$q$);

SELECT pg_temp.expect_ok('email can be reused after the original contact is soft-deleted',
  $q$UPDATE contacts SET deleted_at = now() WHERE id = '60000000-0000-4000-8000-000000000001';
     INSERT INTO contacts (organization_id, owner_id, first_name, last_name, email_normalized)
     VALUES ('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','New','Priya','priya.sharma@northwind.example')$q$);

SELECT pg_temp.expect_error('duplicate lead email in same org is rejected',
  $q$INSERT INTO leads (organization_id, first_name, last_name, email_normalized)
     VALUES ('a0000000-0000-4000-8000-000000000001','Arjun','Again','arjun@bluesky.example')$q$,
  '23505');

SELECT pg_temp.expect_error('non-lowercase normalized email is rejected',
  $q$INSERT INTO leads (organization_id, first_name, last_name, email_normalized)
     VALUES ('a0000000-0000-4000-8000-000000000001','Up','Case','Mixed@Case.example')$q$,
  '23514');

SELECT pg_temp.expect_error('normalized phone must be E.164',
  $q$INSERT INTO leads (organization_id, first_name, last_name, phone_normalized)
     VALUES ('a0000000-0000-4000-8000-000000000001','Bad','Phone','98765 43210')$q$,
  '23514');

SELECT pg_temp.expect_error('duplicate company domain in same org is rejected',
  $q$INSERT INTO companies (organization_id, owner_id, name, domain_normalized)
     VALUES ('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','Northwind Copy','northwind.example')$q$,
  '23505');

SELECT pg_temp.expect_error('same file imported twice in one org is rejected (Incident 1)',
  $q$INSERT INTO import_jobs (organization_id, created_by_id, file_name, file_sha256, column_mapping) VALUES
       ('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000006','a.csv',repeat('a',64),'{}'),
       ('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000006','a-copy.csv',repeat('a',64),'{}')$q$,
  '23505');

-- ===== Relationship integrity (A03, capstone challenge) =====
SELECT pg_temp.expect_ok('contact can be linked to multiple companies',
  $q$INSERT INTO contact_companies (contact_id, company_id, organization_id)
     VALUES ('60000000-0000-4000-8000-000000000003','50000000-0000-4000-8000-000000000006','a0000000-0000-4000-8000-000000000001')$q$);

SELECT pg_temp.expect_error('same contact-company link cannot be inserted twice',
  $q$INSERT INTO contact_companies (contact_id, company_id, organization_id)
     VALUES ('60000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001')$q$,
  '23505');

SELECT pg_temp.expect_error('contact cannot be linked to a company in ANOTHER org',
  $q$INSERT INTO contact_companies (contact_id, company_id, organization_id)
     VALUES ('60000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001')$q$,
  '23503');

SELECT pg_temp.expect_error('contact cannot have two primary companies',
  $q$UPDATE contact_companies SET is_primary = true
     WHERE contact_id = '60000000-0000-4000-8000-000000000007' AND company_id = '50000000-0000-4000-8000-000000000002'$q$,
  '23505');

SELECT pg_temp.expect_error('employment end date before start date is rejected',
  $q$UPDATE contact_companies SET started_at = '2024-01-01', ended_at = '2023-01-01'
     WHERE contact_id = '60000000-0000-4000-8000-000000000003'$q$,
  '23514');

SELECT pg_temp.expect_error('a user from another org cannot collaborate on an opportunity',
  $q$INSERT INTO opportunity_collaborators (opportunity_id, user_id, organization_id)
     VALUES ('80000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001')$q$,
  '23503');

SELECT pg_temp.expect_error('same rep cannot be added twice as collaborator',
  $q$INSERT INTO opportunity_collaborators (opportunity_id, user_id, organization_id)
     VALUES ('80000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000001')$q$,
  '23505');

SELECT pg_temp.expect_error('collaborator revenue splits cannot exceed 100%',
  $q$INSERT INTO opportunity_collaborators (opportunity_id, user_id, organization_id, split_percent)
     VALUES ('80000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001', 10)$q$,
  '23514');

SELECT pg_temp.expect_error('opportunity stage must belong to its own pipeline',
  $q$UPDATE opportunities SET stage_id = '42000000-0000-4000-8000-000000000001'
     WHERE id = '80000000-0000-4000-8000-000000000001'$q$,
  '23503');

SELECT pg_temp.expect_error('opportunity cannot reference a company in another org',
  $q$UPDATE opportunities SET company_id = '51000000-0000-4000-8000-000000000001'
     WHERE id = '80000000-0000-4000-8000-000000000001'$q$,
  '23503');

SELECT pg_temp.expect_error('record owner must belong to the record org',
  $q$UPDATE leads SET owner_id = '20000000-0000-4000-8000-000000000002'
     WHERE id = '70000000-0000-4000-8000-000000000001'$q$,
  '23503');

SELECT pg_temp.expect_error('activity must be attached to at least one record',
  $q$INSERT INTO activities (organization_id, owner_id, type, subject)
     VALUES ('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','NOTE','orphan')$q$,
  '23514');

SELECT pg_temp.expect_error('company with linked opportunities cannot be hard-deleted',
  $q$DELETE FROM companies WHERE id = '50000000-0000-4000-8000-000000000002'$q$,
  '23503');

SELECT pg_temp.expect_error('pipeline cannot have two stages at the same position',
  $q$INSERT INTO pipeline_stages (pipeline_id, name, position)
     VALUES ('40000000-0000-4000-8000-000000000001','Duplicate Position', 2)$q$,
  '23505');

SELECT pg_temp.expect_error('org cannot have two default pipelines',
  $q$INSERT INTO pipelines (organization_id, name, is_default)
     VALUES ('a0000000-0000-4000-8000-000000000001','Second default', true)$q$,
  '23505');

-- ===== Business rule constraints =====
SELECT pg_temp.expect_error('probability above 100 is rejected',
  $q$UPDATE opportunities SET probability = 120 WHERE id = '80000000-0000-4000-8000-000000000001'$q$, '23514');
SELECT pg_temp.expect_error('negative deal amount is rejected',
  $q$UPDATE opportunities SET amount = -5 WHERE id = '80000000-0000-4000-8000-000000000001'$q$, '23514');
SELECT pg_temp.expect_error('lead marked CONVERTED without converted_at is rejected',
  $q$UPDATE leads SET status = 'CONVERTED' WHERE id = '70000000-0000-4000-8000-000000000003'$q$, '23514');
SELECT pg_temp.expect_error('task DONE without completed_at is rejected',
  $q$UPDATE tasks SET status = 'DONE' WHERE title = 'Call Arjun back'$q$, '23514');
SELECT pg_temp.expect_error('custom field value must hold exactly one typed value',
  $q$INSERT INTO custom_field_values (definition_id, entity_id, value_text, value_boolean)
     VALUES ('90000000-0000-4000-8000-000000000002','70000000-0000-4000-8000-000000000001','yes', true)$q$, '23514');
SELECT pg_temp.expect_error('duplicate custom field key per entity type is rejected',
  $q$INSERT INTO custom_field_definitions (organization_id, entity_type, key, label, field_type)
     VALUES ('a0000000-0000-4000-8000-000000000001','COMPANY','tier','Tier again','TEXT')$q$, '23505');

-- ===== Access-control data model (A04) =====
SELECT pg_temp.expect_error('a share must target exactly one user OR team',
  $q$INSERT INTO record_shares (organization_id, entity_type, entity_id, created_by_id)
     VALUES ('a0000000-0000-4000-8000-000000000001','LEAD','70000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003')$q$, '23514');
SELECT pg_temp.expect_error('cannot share with a user in another org',
  $q$INSERT INTO record_shares (organization_id, entity_type, entity_id, shared_with_user_id, created_by_id)
     VALUES ('a0000000-0000-4000-8000-000000000001','LEAD','70000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003')$q$, '23503');
SELECT pg_temp.expect_error('cannot add a user to a team in another org',
  $q$INSERT INTO team_members (team_id, user_id, organization_id)
     VALUES ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001')$q$, '23503');

-- ===== Audit history is append-only =====
SELECT pg_temp.expect_ok('audit log insert works',
  $q$INSERT INTO audit_logs (organization_id, actor_id, action, entity_type) VALUES ('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','SENSITIVE_READ','CONTACT')$q$);
INSERT INTO audit_logs (organization_id, action, entity_type) VALUES ('a0000000-0000-4000-8000-000000000001', 'UPDATE', 'LEAD');
SELECT pg_temp.expect_error('audit log rows cannot be updated',
  $q$UPDATE audit_logs SET action = 'TAMPERED'$q$, '42501');
SELECT pg_temp.expect_error('audit log rows cannot be deleted without explicit purge flag',
  $q$DELETE FROM audit_logs$q$, '42501');

-- ===== Automation & webhook idempotency (A07, A08, Incident 3) =====
SELECT pg_temp.expect_error('same webhook event id from same provider is stored only once',
  $q$INSERT INTO webhook_events (organization_id, provider, external_event_id, event_type, payload, signature_valid) VALUES
       ('a0000000-0000-4000-8000-000000000001','telephony-mock','evt_1','call.completed','{}',true),
       ('a0000000-0000-4000-8000-000000000001','telephony-mock','evt_1','call.completed','{}',true)$q$, '23505');
SELECT pg_temp.expect_error('automation execution idempotency key is unique',
  $q$WITH e AS (INSERT INTO domain_events (organization_id, trigger, entity_type, entity_id, payload)
               VALUES ('a0000000-0000-4000-8000-000000000001','LEAD_CREATED','LEAD','70000000-0000-4000-8000-000000000007','{}') RETURNING id)
     INSERT INTO workflow_executions (organization_id, workflow_id, event_id, entity_id, idempotency_key)
     SELECT 'a0000000-0000-4000-8000-000000000001'::uuid, (SELECT id FROM workflows ORDER BY name LIMIT 1), e.id,
            '70000000-0000-4000-8000-000000000007'::uuid, k
     FROM e CROSS JOIN (VALUES ('wf:evt:step1'), ('wf:evt:step1')) AS keys(k)$q$, '23505');
SELECT pg_temp.expect_error('automation attempts cannot exceed max_attempts',
  $q$WITH e AS (INSERT INTO domain_events (organization_id, trigger, entity_type, entity_id, payload)
               VALUES ('a0000000-0000-4000-8000-000000000001','LEAD_CREATED','LEAD','70000000-0000-4000-8000-000000000007','{}') RETURNING id)
     INSERT INTO workflow_executions (organization_id, workflow_id, event_id, entity_id, idempotency_key, attempts, max_attempts)
     SELECT 'a0000000-0000-4000-8000-000000000001'::uuid, (SELECT id FROM workflows ORDER BY name LIMIT 1), e.id,
            '70000000-0000-4000-8000-000000000007'::uuid, 'k-over', 4, 3 FROM e$q$, '23514');
SELECT pg_temp.expect_error('event causation depth is capped (loop prevention backstop)',
  $q$INSERT INTO domain_events (organization_id, trigger, entity_type, entity_id, payload, causation_depth)
     VALUES ('a0000000-0000-4000-8000-000000000001','LEAD_CREATED','LEAD',gen_random_uuid(),'{}', 11)$q$, '23514');

-- ===== Report =====
\o
\set QUIET off
\pset footer off
SELECT CASE WHEN passed THEN 'PASS' ELSE 'FAIL' END AS result, name, detail FROM _results ORDER BY passed, name;
SELECT count(*) FILTER (WHERE passed) AS passed, count(*) FILTER (WHERE NOT passed) AS failed, count(*) AS total FROM _results;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM _results WHERE NOT passed) THEN
    RAISE EXCEPTION 'database integrity tests FAILED';
  END IF;
END $$;
ROLLBACK;
