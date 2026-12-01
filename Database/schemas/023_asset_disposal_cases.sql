-- Committee review and official decision belong to the disposal case.
-- Existing flagged assets enter the queue awaiting review.
CREATE TABLE IF NOT EXISTS asset_disposal_cases (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  asset_id UUID NOT NULL REFERENCES assets(id),
  status VARCHAR(24) NOT NULL CHECK (status IN (
    'pending_approval', 'not_recommended', 'approved', 'rejected',
    'completed', 'withdrawn'
  )),
  recommendation JSONB NOT NULL,
  decision JSONB,
  completion JSONB,
  closed_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_asset_disposal_open
  ON asset_disposal_cases (asset_id) WHERE closed_at IS NULL;

-- Restrict disposal records to the backend database connection.
ALTER TABLE public.asset_disposal_cases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.asset_disposal_cases FROM PUBLIC;

DO $$
DECLARE
  api_role text;
BEGIN
  FOR api_role IN
    SELECT rolname FROM pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role')
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.asset_disposal_cases FROM %I', api_role);
  END LOOP;
END
$$;
