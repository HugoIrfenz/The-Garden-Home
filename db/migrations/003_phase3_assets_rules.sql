CREATE TABLE IF NOT EXISTS assets (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  storage_key VARCHAR(128) NOT NULL UNIQUE,
  format VARCHAR(16) NOT NULL,
  checksum CHAR(64) NOT NULL,
  metadata_json JSON NOT NULL,
  license VARCHAR(120) NOT NULL,
  size_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_asset_checksum (checksum)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS event_rules (
  id VARCHAR(64) PRIMARY KEY,
  world_id VARCHAR(64) NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  definition_json JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_rules_world_enabled (world_id, enabled),
  CONSTRAINT fk_rules_world FOREIGN KEY (world_id) REFERENCES worlds(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS scheduled_effects (
  id CHAR(36) PRIMARY KEY,
  run_id CHAR(36) NOT NULL,
  rule_id VARCHAR(64) NOT NULL,
  target_id VARCHAR(64) NOT NULL,
  due_sim_time BIGINT UNSIGNED NOT NULL,
  status VARCHAR(24) NOT NULL,
  dedup_key VARCHAR(192) NOT NULL,
  payload_json JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_sched_dedup (dedup_key),
  INDEX idx_sched_run_status_due (run_id, status, due_sim_time),
  CONSTRAINT fk_sched_run FOREIGN KEY (run_id) REFERENCES simulation_runs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
