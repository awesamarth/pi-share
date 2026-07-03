CREATE UNIQUE INDEX IF NOT EXISTS idx_shares_name_unique ON shares (name);
ALTER TABLE shares ADD COLUMN client_ip TEXT;
CREATE INDEX IF NOT EXISTS idx_shares_client_ip_created_at ON shares (client_ip, created_at);
