CREATE TABLE IF NOT EXISTS agent_memories (
  id CHAR(36) PRIMARY KEY,
  run_id CHAR(36) NOT NULL,
  owner_agent_id VARCHAR(64) NOT NULL,
  kind VARCHAR(24) NOT NULL,
  source_type VARCHAR(24) NOT NULL,
  source_event_id VARCHAR(128) NULL,
  source_agent_id VARCHAR(64) NULL,
  entity_ids_json JSON NOT NULL,
  tags_json JSON NOT NULL,
  summary VARCHAR(320) NOT NULL,
  facts_json JSON NOT NULL,
  importance DECIMAL(4,3) NOT NULL DEFAULT 0.500,
  confidence DECIMAL(4,3) NOT NULL DEFAULT 1.000,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  sim_time BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_mem_dedup (run_id, owner_agent_id, source_event_id, kind),
  INDEX idx_mem_run_owner_time (run_id, owner_agent_id, archived, sim_time),
  CONSTRAINT fk_mem_run FOREIGN KEY (run_id) REFERENCES simulation_runs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_beliefs (
  id CHAR(36) PRIMARY KEY,
  run_id CHAR(36) NOT NULL,
  owner_agent_id VARCHAR(64) NOT NULL,
  association_key VARCHAR(128) NOT NULL,
  subject_tag VARCHAR(64) NOT NULL,
  context_tags_json JSON NOT NULL,
  outcome_type VARCHAR(64) NOT NULL,
  suggested_action VARCHAR(32) NULL,
  supporting_ids_json JSON NOT NULL,
  contradicting_ids_json JSON NOT NULL,
  confidence DECIMAL(4,3) NOT NULL DEFAULT 0.500,
  status VARCHAR(24) NOT NULL,
  last_updated_sim_time BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY uq_belief_key (run_id, owner_agent_id, association_key),
  INDEX idx_belief_run_owner (run_id, owner_agent_id, status),
  CONSTRAINT fk_belief_run FOREIGN KEY (run_id) REFERENCES simulation_runs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE agent_decisions
  ADD COLUMN referenced_memory_ids_json JSON NULL;
