CREATE TABLE IF NOT EXISTS archived_account (
  archive_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  display_name VARCHAR(511) NOT NULL DEFAULT '',
  email VARCHAR(320) NULL,
  status VARCHAR(50) NOT NULL,
  account_data JSON NOT NULL,
  archived_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (archive_id),
  KEY idx_archived_account_archived_at (archived_at),
  KEY idx_archived_account_user_id (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
