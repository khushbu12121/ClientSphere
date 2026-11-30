-- ClientSphere synthetic seed data. ALL data is fictional.
-- Every demo user's password is:  Demo@12345   (scrypt hash, see apps/api/src/auth/password.ts)
-- Re-runnable: wipes tenant data first. Dates are relative to now() so the demo stays current.
-- Run:  docker compose run --rm db-init   (or: psql "$DATABASE_URL" -f database/seed/seed.sql)

BEGIN;
SET LOCAL client_min_messages = warning;
SET LOCAL clientsphere.allow_audit_purge = 'on';
TRUNCATE organizations, role_permissions CASCADE;

-- ---------- Role permissions ----------
INSERT INTO role_permissions (role, permission)
SELECT r::"UserRole", p FROM (VALUES
  ('ADMIN', '*'),
  ('SALES_MANAGER', 'lead:read'), ('SALES_MANAGER', 'lead:write'), ('SALES_MANAGER', 'lead:delete'), ('SALES_MANAGER', 'lead:assign'), ('SALES_MANAGER', 'lead:import'),
  ('SALES_MANAGER', 'contact:read'), ('SALES_MANAGER', 'contact:write'), ('SALES_MANAGER', 'contact:delete'),
  ('SALES_MANAGER', 'company:read'), ('SALES_MANAGER', 'company:write'), ('SALES_MANAGER', 'company:delete'),
  ('SALES_MANAGER', 'opportunity:read'), ('SALES_MANAGER', 'opportunity:write'), ('SALES_MANAGER', 'opportunity:delete'), ('SALES_MANAGER', 'opportunity:reopen'),
  ('SALES_MANAGER', 'activity:read'), ('SALES_MANAGER', 'activity:write'), ('SALES_MANAGER', 'task:read'), ('SALES_MANAGER', 'task:write'),
  ('SALES_MANAGER', 'analytics:read'), ('SALES_MANAGER', 'workflow:read'), ('SALES_MANAGER', 'workflow:write'), ('SALES_MANAGER', 'share:write'),
  ('SALES_REP', 'lead:read'), ('SALES_REP', 'lead:write'), ('SALES_REP', 'contact:read'), ('SALES_REP', 'contact:write'),
  ('SALES_REP', 'company:read'), ('SALES_REP', 'company:write'), ('SALES_REP', 'opportunity:read'), ('SALES_REP', 'opportunity:write'),
  ('SALES_REP', 'activity:read'), ('SALES_REP', 'activity:write'), ('SALES_REP', 'task:read'), ('SALES_REP', 'task:write'), ('SALES_REP', 'share:write'),
  ('MARKETING', 'lead:read'), ('MARKETING', 'lead:write'), ('MARKETING', 'lead:import'), ('MARKETING', 'contact:read'), ('MARKETING', 'company:read'),
  ('MARKETING', 'analytics:read'), ('MARKETING', 'workflow:read'),
  ('SUPPORT', 'contact:read'), ('SUPPORT', 'company:read'), ('SUPPORT', 'activity:read'), ('SUPPORT', 'activity:write'), ('SUPPORT', 'task:read'), ('SUPPORT', 'task:write')
) AS t(r, p);

-- ---------- Organizations ----------
INSERT INTO organizations (id, name, slug) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'Acme Demo Org', 'acme'),
  ('b0000000-0000-4000-8000-000000000002', 'Globex Demo Org', 'globex');

-- ---------- Users (password for all: Demo@12345) ----------
INSERT INTO users (id, organization_id, email, full_name, role, password_hash) VALUES
  ('10000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'admin@clientsphere.local',     'Asha Admin',      'ADMIN',         'scrypt$16384$8$1$n7cfMfBCT3A5u+PRjhPBzQ==$iqmi750vLjqNuvPRqIiBEPyGtRhmUQSfTQXF4Rwf8OQS7HYFLQYiL3xyDftEZ59o/Y8rlgRvO0Ui6zzR3u698A=='),
  ('10000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'manager@clientsphere.local',   'Manoj Manager',   'SALES_MANAGER', 'scrypt$16384$8$1$n7cfMfBCT3A5u+PRjhPBzQ==$iqmi750vLjqNuvPRqIiBEPyGtRhmUQSfTQXF4Rwf8OQS7HYFLQYiL3xyDftEZ59o/Y8rlgRvO0Ui6zzR3u698A=='),
  ('10000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'rep1@clientsphere.local',      'Riya Rep',        'SALES_REP',     'scrypt$16384$8$1$n7cfMfBCT3A5u+PRjhPBzQ==$iqmi750vLjqNuvPRqIiBEPyGtRhmUQSfTQXF4Rwf8OQS7HYFLQYiL3xyDftEZ59o/Y8rlgRvO0Ui6zzR3u698A=='),
  ('10000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'rep2@clientsphere.local',      'Rahul Rep',       'SALES_REP',     'scrypt$16384$8$1$n7cfMfBCT3A5u+PRjhPBzQ==$iqmi750vLjqNuvPRqIiBEPyGtRhmUQSfTQXF4Rwf8OQS7HYFLQYiL3xyDftEZ59o/Y8rlgRvO0Ui6zzR3u698A=='),
  ('10000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 'rep3@clientsphere.local',      'Wes WestRep',     'SALES_REP',     'scrypt$16384$8$1$n7cfMfBCT3A5u+PRjhPBzQ==$iqmi750vLjqNuvPRqIiBEPyGtRhmUQSfTQXF4Rwf8OQS7HYFLQYiL3xyDftEZ59o/Y8rlgRvO0Ui6zzR3u698A=='),
  ('10000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'marketing@clientsphere.local', 'Meera Marketing', 'MARKETING',     'scrypt$16384$8$1$n7cfMfBCT3A5u+PRjhPBzQ==$iqmi750vLjqNuvPRqIiBEPyGtRhmUQSfTQXF4Rwf8OQS7HYFLQYiL3xyDftEZ59o/Y8rlgRvO0Ui6zzR3u698A=='),
  ('10000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 'support@clientsphere.local',   'Sam Support',     'SUPPORT',       'scrypt$16384$8$1$n7cfMfBCT3A5u+PRjhPBzQ==$iqmi750vLjqNuvPRqIiBEPyGtRhmUQSfTQXF4Rwf8OQS7HYFLQYiL3xyDftEZ59o/Y8rlgRvO0Ui6zzR3u698A=='),
  ('10000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 'westmanager@clientsphere.local','Wendy WestManager','SALES_MANAGER','scrypt$16384$8$1$n7cfMfBCT3A5u+PRjhPBzQ==$iqmi750vLjqNuvPRqIiBEPyGtRhmUQSfTQXF4Rwf8OQS7HYFLQYiL3xyDftEZ59o/Y8rlgRvO0Ui6zzR3u698A=='),
  ('20000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'admin@globex.local',           'Gita GlobexAdmin','ADMIN',         'scrypt$16384$8$1$n7cfMfBCT3A5u+PRjhPBzQ==$iqmi750vLjqNuvPRqIiBEPyGtRhmUQSfTQXF4Rwf8OQS7HYFLQYiL3xyDftEZ59o/Y8rlgRvO0Ui6zzR3u698A=='),
  ('20000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'rep@globex.local',             'Gopal GlobexRep', 'SALES_REP',     'scrypt$16384$8$1$n7cfMfBCT3A5u+PRjhPBzQ==$iqmi750vLjqNuvPRqIiBEPyGtRhmUQSfTQXF4Rwf8OQS7HYFLQYiL3xyDftEZ59o/Y8rlgRvO0Ui6zzR3u698A==');

-- ---------- Teams ----------
INSERT INTO teams (id, organization_id, name, manager_id) VALUES
  ('30000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'East Sales', '10000000-0000-4000-8000-000000000002'),
  ('30000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'West Sales', '10000000-0000-4000-8000-000000000008'),
  ('30000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000002', 'Globex Sales', '20000000-0000-4000-8000-000000000001');
INSERT INTO team_members (team_id, user_id, organization_id) VALUES
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002');

-- ---------- Field restrictions ----------
INSERT INTO field_restrictions (organization_id, role, entity_type, field_name, can_read, can_write) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'SUPPORT',   'OPPORTUNITY', 'amount', false, false),
  ('a0000000-0000-4000-8000-000000000001', 'MARKETING', 'CONTACT',     'phone',  false, false),
  ('a0000000-0000-4000-8000-000000000001', 'SALES_REP', 'COMPANY',     'annual_revenue', true, false);

-- ---------- Pipeline ----------
INSERT INTO pipelines (id, organization_id, name, is_default) VALUES
  ('40000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Default Sales Pipeline', true),
  ('40000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'Globex Pipeline', true);
INSERT INTO pipeline_stages (id, pipeline_id, name, position, stage_type, default_probability) VALUES
  ('41000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'Prospecting',   0, 'OPEN', 10),
  ('41000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', 'Qualification', 1, 'OPEN', 25),
  ('41000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000001', 'Proposal',      2, 'OPEN', 50),
  ('41000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000001', 'Negotiation',   3, 'OPEN', 75),
  ('41000000-0000-4000-8000-000000000005', '40000000-0000-4000-8000-000000000001', 'Closed Won',    4, 'WON', 100),
  ('41000000-0000-4000-8000-000000000006', '40000000-0000-4000-8000-000000000001', 'Closed Lost',   5, 'LOST',  0),
  ('42000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000002', 'Open',          0, 'OPEN', 30),
  ('42000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000002', 'Won',           1, 'WON', 100),
  ('42000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000002', 'Lost',          2, 'LOST',  0);

-- ---------- Companies ----------
INSERT INTO companies (id, organization_id, owner_id, team_id, name, domain, domain_normalized, industry, employee_count, annual_revenue, website) VALUES
  ('50000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', 'Northwind Traders', 'northwind.example', 'northwind.example', 'Retail', 420, 52000000, 'https://northwind.example'),
  ('50000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', 'Contoso Health',    'contoso.example',   'contoso.example',   'Healthcare', 1200, 180000000, 'https://contoso.example'),
  ('50000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000001', 'Fabrikam Logistics','fabrikam.example',  'fabrikam.example',  'Logistics', 300, 31000000, 'https://fabrikam.example'),
  ('50000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', '30000000-0000-4000-8000-000000000002', 'Tailspin Toys',     'tailspin.example',  'tailspin.example',  'Manufacturing', 85, 9000000, 'https://tailspin.example'),
  ('50000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', '30000000-0000-4000-8000-000000000002', 'Litware Labs',      'litware.example',   'litware.example',   'Software', 60, 7500000, 'https://litware.example'),
  ('50000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000001', 'Adventure Works',   'adventure.example', 'adventure.example', 'Travel', 150, 20000000, 'https://adventure.example'),
  ('51000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003', 'Globex Secret Client', 'secret.example', 'secret.example', 'Energy', 999, 99000000, 'https://secret.example');

-- ---------- Contacts ----------
INSERT INTO contacts (id, organization_id, owner_id, team_id, first_name, last_name, email, email_normalized, phone, phone_normalized, job_title) VALUES
  ('60000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', 'Priya',  'Sharma',  'Priya.Sharma@northwind.example', 'priya.sharma@northwind.example', '+91 98765 43210', '+919876543210', 'Head of Procurement'),
  ('60000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', 'Daniel', 'Okafor',  'daniel@contoso.example',  'daniel@contoso.example',  '+1 (415) 555-0101', '+14155550101', 'CIO'),
  ('60000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000001', 'Lena',   'Fischer', 'lena@fabrikam.example',   'lena@fabrikam.example',   '+49 30 1234567', '+49301234567', 'COO'),
  ('60000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', '30000000-0000-4000-8000-000000000002', 'Tom',    'Nguyen',  'tom@tailspin.example',    'tom@tailspin.example',    '+1 206 555 0144', '+12065550144', 'Founder'),
  ('60000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', '30000000-0000-4000-8000-000000000002', 'Aiko',   'Tanaka',  'aiko@litware.example',    'aiko@litware.example',    NULL, NULL, 'VP Engineering'),
  ('60000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000001', 'Carlos', 'Mendes',  'carlos@adventure.example','carlos@adventure.example','+55 11 91234 5678', '+5511912345678', 'Director of Ops'),
  ('60000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', 'Fatima', 'Khan',    'fatima.khan@consultant.example', 'fatima.khan@consultant.example', NULL, NULL, 'Independent Advisor'),
  ('61000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003', 'Hidden', 'Person',  'hidden@secret.example',   'hidden@secret.example',   NULL, NULL, 'CEO');

-- Many-to-many: Fatima advises THREE companies; Daniel was at Northwind before Contoso.
INSERT INTO contact_companies (contact_id, company_id, organization_id, job_title, is_primary, started_at, ended_at) VALUES
  ('60000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Head of Procurement', true,  '2021-03-01', NULL),
  ('60000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'CIO',                 true,  '2022-06-01', NULL),
  ('60000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'IT Manager',          false, '2018-01-01', '2022-05-31'),
  ('60000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'COO',                 true,  NULL, NULL),
  ('60000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'Founder',             true,  NULL, NULL),
  ('60000000-0000-4000-8000-000000000005', '50000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 'VP Engineering',      true,  NULL, NULL),
  ('60000000-0000-4000-8000-000000000006', '50000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'Director of Ops',     true,  NULL, NULL),
  ('60000000-0000-4000-8000-000000000007', '50000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Advisor',             true,  NULL, NULL),
  ('60000000-0000-4000-8000-000000000007', '50000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'Advisor',             false, NULL, NULL),
  ('60000000-0000-4000-8000-000000000007', '50000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'Advisor',             false, NULL, NULL),
  ('61000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'CEO',                 true,  NULL, NULL);

-- ---------- Leads ----------
INSERT INTO leads (id, organization_id, owner_id, team_id, first_name, last_name, email, email_normalized, phone, phone_normalized, company_name, job_title, source, status, score, created_at) VALUES
  ('70000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', 'Arjun', 'Mehta',   'arjun@bluesky.example',  'arjun@bluesky.example',  '+919812345670', '+919812345670', 'BlueSky Retail', 'CTO',            'website',  'NEW',         72, now() - interval '2 days'),
  ('70000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', 'Sara',  'Lopez',   'sara@greenfield.example','sara@greenfield.example', NULL, NULL, 'Greenfield Farms', 'Owner',          'referral', 'CONTACTED',   64, now() - interval '9 days'),
  ('70000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000001', 'Ken',   'Watanabe','ken@orbit.example',      'ken@orbit.example',      '+81312345678', '+81312345678', 'Orbit Analytics', 'Head of Data',   'event',    'QUALIFIED',   88, now() - interval '15 days'),
  ('70000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000001', 'Maya',  'Cohen',   'maya@pixel.example',     'maya@pixel.example',     NULL, NULL, 'Pixel Studio', 'Designer',       'website',  'UNQUALIFIED', 18, now() - interval '20 days'),
  ('70000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', '30000000-0000-4000-8000-000000000002', 'Olu',   'Adeyemi', 'olu@savanna.example',    'olu@savanna.example',    '+2348012345678', '+2348012345678', 'Savanna Foods', 'VP Sales',       'linkedin', 'QUALIFIED',   81, now() - interval '5 days'),
  ('70000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', '30000000-0000-4000-8000-000000000002', 'Eva',   'Novak',   'eva@quartz.example',     'eva@quartz.example',     NULL, NULL, 'Quartz Bank', 'Analyst',        'cold_call','NEW',         35, now() - interval '1 days'),
  ('70000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', NULL, NULL,                                                                            'Liam',  'Brown',   'liam@harbor.example',    'liam@harbor.example',    NULL, NULL, 'Harbor Freight Co', 'Manager',     'lead_capture','NEW',      50, now() - interval '3 hours'),
  ('70000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000006', NULL,                                                   'Nora',  'Ali',     'nora@meridian.example',  'nora@meridian.example',  NULL, NULL, 'Meridian Media', 'CMO',           'webinar',  'CONTACTED',   58, now() - interval '12 days'),
  ('70000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', 'Ishaan','Verma',   'ishaan@cobalt.example',  'ishaan@cobalt.example',  '+919900112233', '+919900112233', 'Cobalt Systems', 'CEO',             'referral', 'QUALIFIED',   92, now() - interval '30 days'),
  ('70000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000001', 'Grace', 'Kim',     'grace@lumen.example',    'grace@lumen.example',    NULL, NULL, 'Lumen Energy', 'Procurement',    'website',  'NEW',         41, now() - interval '6 hours'),
  ('71000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003', 'Secret','Lead',   'secret.lead@other.example', 'secret.lead@other.example', NULL, NULL, 'Other Corp', 'CFO', 'website', 'NEW', 60, now() - interval '1 days');

-- ---------- Opportunities ----------
-- c = created days ago. Closed deals have closed_at so velocity/win-rate are computable.
INSERT INTO opportunities (id, organization_id, owner_id, team_id, company_id, pipeline_id, stage_id, name, amount, probability, expected_close_date, closed_at, lost_reason, created_at) VALUES
  ('80000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000003', 'Northwind POS rollout',      48000, 50, current_date + 20, NULL, NULL, now() - interval '25 days'),
  ('80000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000004', 'Contoso analytics suite',   120000, 75, current_date + 10, NULL, NULL, now() - interval '40 days'),
  ('80000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000002', 'Fabrikam fleet tracking',    36000, 25, current_date + 45, NULL, NULL, now() - interval '10 days'),
  ('80000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000006', '40000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000005', 'Adventure Works booking',    54000, 100, current_date - 12, now() - interval '12 days', NULL, now() - interval '50 days'),
  ('80000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000005', 'Northwind loyalty add-on',   22000, 100, current_date - 30, now() - interval '30 days', NULL, now() - interval '58 days'),
  ('80000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000006', 'Fabrikam warehouse pilot',   18000, 0, current_date - 20, now() - interval '20 days', 'Budget frozen', now() - interval '45 days'),
  ('80000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', '30000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000001', 'Tailspin e-commerce',        15000, 10, current_date + 60, NULL, NULL, now() - interval '4 days'),
  ('80000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', '30000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000005', '40000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000003', 'Litware dev tooling',        42000, 50, current_date + 25, NULL, NULL, now() - interval '18 days'),
  ('80000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', '30000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000006', 'Tailspin ERP',               30000, 0, current_date - 8, now() - interval '8 days', 'Chose competitor', now() - interval '35 days'),
  ('80000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', '30000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000005', '40000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000005', 'Litware support plan',       26000, 100, current_date - 5, now() - interval '5 days', NULL, now() - interval '33 days'),
  ('81000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003', '51000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000002', '42000000-0000-4000-8000-000000000001', 'Globex confidential deal', 999999, 30, current_date + 30, NULL, NULL, now() - interval '3 days');

-- Collaboration: Rahul helps Riya on Contoso (multiple reps on one opportunity).
INSERT INTO opportunity_collaborators (opportunity_id, user_id, organization_id, role, split_percent) VALUES
  ('80000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'owner',            70),
  ('80000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'solution engineer', 30),
  ('80000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'cross-team advisor', 0);

INSERT INTO opportunity_contacts (opportunity_id, contact_id, organization_id, role) VALUES
  ('80000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Decision maker'),
  ('80000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 'Influencer'),
  ('80000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'Decision maker'),
  ('80000000-0000-4000-8000-000000000003', '60000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'Champion');

-- ---------- Stage history (drives velocity + stage-conversion analytics) ----------
-- Every opportunity starts in Prospecting, then walks forward to its current stage.
INSERT INTO opportunity_stage_history (opportunity_id, from_stage_id, to_stage_id, changed_by_id, amount_at_change, changed_at)
SELECT o.id, NULL, '41000000-0000-4000-8000-000000000001', o.owner_id, o.amount, o.created_at
FROM opportunities o WHERE o.pipeline_id = '40000000-0000-4000-8000-000000000001';

INSERT INTO opportunity_stage_history (opportunity_id, from_stage_id, to_stage_id, changed_by_id, amount_at_change, changed_at)
SELECT o.id, prev.id, s.id, o.owner_id, o.amount,
       o.created_at + (COALESCE(o.closed_at, now()) - o.created_at) * (s.position::numeric / GREATEST(cur.position, 1))
FROM opportunities o
JOIN pipeline_stages cur ON cur.id = o.stage_id
JOIN pipeline_stages s   ON s.pipeline_id = o.pipeline_id AND s.stage_type = 'OPEN' AND s.position BETWEEN 1 AND cur.position
JOIN pipeline_stages prev ON prev.pipeline_id = o.pipeline_id AND prev.position = s.position - 1
WHERE o.pipeline_id = '40000000-0000-4000-8000-000000000001' AND cur.stage_type = 'OPEN';

-- Closed deals: walk to Negotiation (won) or Proposal (lost) then close.
INSERT INTO opportunity_stage_history (opportunity_id, from_stage_id, to_stage_id, changed_by_id, amount_at_change, changed_at)
SELECT o.id, prev.id, s.id, o.owner_id, o.amount,
       o.created_at + (o.closed_at - o.created_at) * (s.position::numeric / (lastopen + 1))
FROM opportunities o
JOIN pipeline_stages cur ON cur.id = o.stage_id
CROSS JOIN LATERAL (SELECT CASE WHEN cur.stage_type = 'WON' THEN 3 ELSE 2 END AS lastopen) l
JOIN pipeline_stages s ON s.pipeline_id = o.pipeline_id AND s.stage_type = 'OPEN' AND s.position BETWEEN 1 AND l.lastopen
JOIN pipeline_stages prev ON prev.pipeline_id = o.pipeline_id AND prev.position = s.position - 1
WHERE o.pipeline_id = '40000000-0000-4000-8000-000000000001' AND cur.stage_type IN ('WON', 'LOST');

INSERT INTO opportunity_stage_history (opportunity_id, from_stage_id, to_stage_id, changed_by_id, amount_at_change, changed_at)
SELECT o.id,
       CASE WHEN cur.stage_type = 'WON' THEN '41000000-0000-4000-8000-000000000004'::uuid ELSE '41000000-0000-4000-8000-000000000003'::uuid END,
       o.stage_id, o.owner_id, o.amount, o.closed_at
FROM opportunities o JOIN pipeline_stages cur ON cur.id = o.stage_id
WHERE o.pipeline_id = '40000000-0000-4000-8000-000000000001' AND cur.stage_type IN ('WON', 'LOST');

-- ---------- Activities ----------
INSERT INTO activities (organization_id, owner_id, type, subject, body, occurred_at, duration_minutes, contact_id, company_id, opportunity_id, lead_id) VALUES
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'CALL',    'Discovery call with Priya', 'Discussed POS pain points.', now() - interval '20 days', 30, '60000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', NULL),
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'MEETING', 'Contoso solution workshop', 'Rahul joined as SE.',      now() - interval '14 days', 90, '60000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000002', NULL),
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'EMAIL',   'Sent proposal v2',          NULL,                       now() - interval '3 days',  NULL, '60000000-0000-4000-8000-000000000001', NULL, '80000000-0000-4000-8000-000000000001', NULL),
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', 'NOTE',    'Fabrikam budget cycle',     'Budget resets in Q1.',     now() - interval '6 days',  NULL, NULL, '50000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000003', NULL),
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', 'CALL',    'Intro call Tailspin',       NULL,                       now() - interval '4 days',  15, '60000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000004', '80000000-0000-4000-8000-000000000007', NULL),
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'FOLLOW_UP','Follow up with Arjun',     NULL,                       now() - interval '1 days',  NULL, NULL, NULL, NULL, '70000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000007', 'NOTE',    'Support ticket summary',    'Customer asked about SSO.', now() - interval '2 days', NULL, '60000000-0000-4000-8000-000000000002', NULL, NULL, NULL);

-- ---------- Tasks (two overdue to demo TASK_OVERDUE automation) ----------
INSERT INTO tasks (organization_id, assignee_id, created_by_id, title, due_at, priority, status, completed_at, opportunity_id, lead_id) VALUES
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', 'Send revised Contoso pricing', now() + interval '1 day',  'HIGH',   'OPEN', NULL, '80000000-0000-4000-8000-000000000002', NULL),
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003', 'Call Arjun back',              now() - interval '1 day',  'MEDIUM', 'OPEN', NULL, NULL, '70000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000004', 'Prepare Fabrikam demo',        now() + interval '5 days', 'MEDIUM', 'IN_PROGRESS', NULL, '80000000-0000-4000-8000-000000000003', NULL),
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000008', 'Qualify Savanna Foods',        now() - interval '2 days', 'URGENT', 'OPEN', NULL, NULL, '70000000-0000-4000-8000-000000000005'),
  ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003', 'Log Northwind kickoff notes',  now() - interval '9 days', 'LOW',    'DONE', now() - interval '9 days', '80000000-0000-4000-8000-000000000005', NULL);

-- ---------- Custom fields ----------
INSERT INTO custom_field_definitions (id, organization_id, entity_type, key, label, field_type, options) VALUES
  ('90000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'COMPANY', 'tier', 'Customer tier', 'SELECT', ARRAY['Bronze','Silver','Gold']),
  ('90000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'LEAD', 'budget_confirmed', 'Budget confirmed', 'BOOLEAN', ARRAY[]::TEXT[]);
INSERT INTO custom_field_values (definition_id, entity_id, value_text, value_boolean) VALUES
  ('90000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000002', 'Gold', NULL),
  ('90000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000003', NULL, true);

-- ---------- Sharing: West rep shares one lead with East rep ----------
INSERT INTO record_shares (organization_id, entity_type, entity_id, shared_with_user_id, access, created_by_id) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'LEAD', '70000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000003', 'READ', '10000000-0000-4000-8000-000000000005');

-- ---------- Workflows ----------
INSERT INTO workflows (organization_id, name, trigger, conditions, actions, created_by_id) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'Route unassigned web leads to East', 'LEAD_CREATED',
   '[{"field":"owner_id","op":"is_empty"},{"field":"source","op":"in","value":["website","lead_capture"]}]',
   '[{"type":"assign_owner","userId":"10000000-0000-4000-8000-000000000003"},{"type":"create_task","title":"Contact new web lead","dueInHours":24}]',
   '10000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000001', 'Big deal in negotiation alert', 'OPPORTUNITY_STAGE_CHANGED',
   '[{"field":"stage_name","op":"eq","value":"Negotiation"},{"field":"amount","op":"gte","value":50000}]',
   '[{"type":"send_sandbox_email","to":"manager@clientsphere.local","subject":"Large deal entered negotiation"},{"type":"schedule_follow_up","delayMinutes":2880,"title":"Check negotiation progress"}]',
   '10000000-0000-4000-8000-000000000001');

-- ---------- Integrations (all sandbox / mock) ----------
INSERT INTO integration_connections (organization_id, kind, status, is_sandbox) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'EMAIL_SANDBOX', 'CONNECTED', true),
  ('a0000000-0000-4000-8000-000000000001', 'CALENDAR_SANDBOX', 'CONNECTED', true),
  ('a0000000-0000-4000-8000-000000000001', 'TELEPHONY_MOCK', 'CONNECTED', true),
  ('a0000000-0000-4000-8000-000000000001', 'WEBHOOK_INBOUND', 'CONNECTED', true),
  ('a0000000-0000-4000-8000-000000000001', 'LEAD_CAPTURE', 'CONNECTED', true);

INSERT INTO consents (organization_id, contact_id, channel, granted, source) VALUES
  ('a0000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001', 'EMAIL', true, 'web_form'),
  ('a0000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000002', 'EMAIL', false, 'unsubscribe_link');

COMMIT;
