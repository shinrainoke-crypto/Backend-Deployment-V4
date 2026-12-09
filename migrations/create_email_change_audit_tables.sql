CREATE TABLE IF NOT EXISTS email_change_request (
  request_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  target_user_id BIGINT UNSIGNED NOT NULL,
  requested_by_user_id BIGINT UNSIGNED NOT NULL,
  requested_by_role_id INT NOT NULL,
  old_email VARCHAR(320) NOT NULL,
  new_email VARCHAR(320) NOT NULL,
  token_hash CHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending',
  requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  confirmed_at DATETIME NULL,
  PRIMARY KEY (request_id),
  UNIQUE KEY uq_email_change_token_hash (token_hash),
  KEY idx_email_change_target_status (target_user_id, status),
  KEY idx_email_change_expiry (status, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS user_admin_audit_log (
  audit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_user_id BIGINT UNSIGNED NULL,
  target_user_id BIGINT UNSIGNED NOT NULL,
  action VARCHAR(64) NOT NULL,
  before_data JSON NOT NULL,
  after_data JSON NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (audit_id),
  KEY idx_user_admin_audit_target_created (target_user_id, created_at),
  KEY idx_user_admin_audit_actor_created (actor_user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
