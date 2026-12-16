export const migration = {
  version: 1,
  name: 'initial_schema',
  sql: `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
  email_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE email_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('verify_email', 'reset_password')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_email_tokens_user_kind ON email_tokens(user_id, kind);

CREATE TABLE user_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  default_model_id TEXT,
  default_model_source TEXT CHECK (default_model_source IN ('system', 'admin_granted', 'user')),
  last_model_id TEXT,
  last_model_source TEXT CHECK (last_model_source IN ('system', 'admin_granted', 'user')),
  updated_at TEXT NOT NULL
);

CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  title_is_default INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_threads_user_updated ON threads(user_id, updated_at DESC);

CREATE TABLE nodes (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES nodes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('message', 'merge')),
  title TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('generating', 'completed', 'stopped', 'failed', 'interrupted')),
  model_snapshot TEXT NOT NULL,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  tokens_estimated INTEGER NOT NULL DEFAULT 1,
  cost_estimate REAL,
  error_message TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  CHECK (
    (kind = 'message' AND parent_id IS NULL)
    OR (kind = 'message' AND parent_id IS NOT NULL)
    OR (kind = 'merge' AND parent_id IS NULL)
  )
);
CREATE INDEX idx_nodes_thread ON nodes(thread_id, created_at);
CREATE INDEX idx_nodes_parent ON nodes(parent_id);
CREATE INDEX idx_nodes_user ON nodes(user_id);
CREATE UNIQUE INDEX idx_nodes_one_root_per_thread
  ON nodes(thread_id) WHERE parent_id IS NULL AND kind = 'message';
CREATE UNIQUE INDEX idx_nodes_one_generating_per_thread
  ON nodes(thread_id) WHERE status = 'generating';

CREATE TABLE node_sources (
  node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  source_node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (node_id, source_node_id),
  UNIQUE (node_id, position)
);
CREATE INDEX idx_node_sources_source ON node_sources(source_node_id);

CREATE TABLE generation_jobs (
  id TEXT PRIMARY KEY,
  node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'stopped', 'failed', 'interrupted')),
  model_snapshot TEXT NOT NULL,
  partial_answer TEXT NOT NULL DEFAULT '',
  error_message TEXT,
  cancel_requested_at TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX idx_jobs_node ON generation_jobs(node_id);
CREATE INDEX idx_jobs_status ON generation_jobs(status);

CREATE TABLE model_configs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('system', 'admin_granted', 'user')),
  owner_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  provider_model TEXT NOT NULL,
  context_window INTEGER NOT NULL CHECK (context_window > 0),
  max_output INTEGER NOT NULL CHECK (max_output > 0 AND max_output < context_window),
  input_price_per_1m REAL CHECK (input_price_per_1m IS NULL OR input_price_per_1m >= 0),
  output_price_per_1m REAL CHECK (output_price_per_1m IS NULL OR output_price_per_1m >= 0),
  encrypted_api_key TEXT,
  api_key_iv TEXT,
  api_key_tag TEXT,
  key_mask TEXT,
  has_key INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (source = 'user' AND owner_user_id IS NOT NULL)
    OR (source IN ('system', 'admin_granted') AND owner_user_id IS NULL)
  )
);
CREATE INDEX idx_model_configs_owner ON model_configs(owner_user_id);

CREATE TABLE model_grants (
  model_id TEXT NOT NULL REFERENCES model_configs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  granted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (model_id, user_id)
);
CREATE INDEX idx_model_grants_user ON model_grants(user_id);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_logs_created ON audit_logs(created_at DESC);
`
} as const;
