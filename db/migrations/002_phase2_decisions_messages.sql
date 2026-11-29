CREATE TABLE IF NOT EXISTS agent_decisions (
  id CHAR(36) PRIMARY KEY,
  run_id CHAR(36) NOT NULL,
  agent_id VARCHAR(64) NOT NULL,
  trigger_name VARCHAR(64) NOT NULL,
  provider_requested VARCHAR(24) NOT NULL,
  provider_actual VARCHAR(24) NOT NULL,
  model VARCHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL,
  selected_candidate_id VARCHAR(128) NOT NULL,
  action VARCHAR(32) NOT NULL,
  target_id VARCHAR(128) NULL,
  rationale VARCHAR(240) NOT NULL,
  dialogue VARCHAR(160) NULL,
  latency_ms INT UNSIGNED NOT NULL DEFAULT 0,
  input_tokens INT UNSIGNED NULL,
  output_tokens INT UNSIGNED NULL,
  fallback_reason VARCHAR(128) NULL,
  rejection_reason VARCHAR(128) NULL,
  candidates_json JSON NOT NULL,
  sim_time BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_dec_run_agent_time (run_id, agent_id, sim_time),
  CONSTRAINT fk_dec_run FOREIGN KEY (run_id) REFERENCES simulation_runs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_messages (
  id CHAR(36) PRIMARY KEY,
  run_id CHAR(36) NOT NULL,
  sender_id VARCHAR(64) NOT NULL,
  sender_name VARCHAR(64) NOT NULL,
  recipient_id VARCHAR(64) NOT NULL,
  text VARCHAR(240) NOT NULL,
  sim_time BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_msg_run_recipient_time (run_id, recipient_id, sim_time),
  CONSTRAINT fk_msg_run FOREIGN KEY (run_id) REFERENCES simulation_runs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS llm_usage (
  id CHAR(36) PRIMARY KEY,
  run_id CHAR(36) NOT NULL,
  agent_id VARCHAR(64) NOT NULL,
  decision_id CHAR(36) NOT NULL,
  provider VARCHAR(24) NOT NULL,
  model VARCHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL,
  input_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  output_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  reserved_micro_usd BIGINT UNSIGNED NOT NULL DEFAULT 0,
  actual_micro_usd BIGINT UNSIGNED NULL,
  latency_ms INT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_usage_run_time (run_id, created_at),
  INDEX idx_usage_agent_time (agent_id, created_at),
  CONSTRAINT fk_usage_run FOREIGN KEY (run_id) REFERENCES simulation_runs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
