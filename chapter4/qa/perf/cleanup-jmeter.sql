-- Removes everything a JMeter run created in a STAGING database (rows are tagged JMETER_TEST in the justification).
-- On the throwaway perf stack just `docker compose ... down -v` instead. NEVER run on production.
-- The audit log is append-only (trigger) and is intentionally left alone: its rows reference no FK.
BEGIN;
CREATE TEMP TABLE jmeter_reqs AS SELECT id FROM requisitions WHERE justification LIKE '%JMETER_TEST%';
DELETE FROM notifications WHERE related_record_id IN (SELECT id FROM jmeter_reqs);
DELETE FROM requisition_approvals WHERE requisition_id IN (SELECT id FROM jmeter_reqs);
DELETE FROM requisition_items WHERE requisition_id IN (SELECT id FROM jmeter_reqs);
DELETE FROM requisitions WHERE id IN (SELECT id FROM jmeter_reqs);
SELECT count(*) AS requisitions_left_tagged FROM requisitions WHERE justification LIKE '%JMETER_TEST%';
COMMIT;
