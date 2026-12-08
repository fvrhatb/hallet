CREATE TABLE platform_operators (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    name VARCHAR(100) NOT NULL,
    google_sub VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
    permissions_json JSON NOT NULL,
    is_active TINYINT UNSIGNED NOT NULL DEFAULT 1,
    revision BIGINT UNSIGNED NOT NULL DEFAULT 1,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    updated_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    last_login_at_utc DATETIME(6) NULL,
    UNIQUE KEY uq_platform_operator_email (email),
    UNIQUE KEY uq_platform_operator_google (google_sub),
    CONSTRAINT ck_platform_operator_active CHECK (is_active IN (0,1)),
    CONSTRAINT ck_platform_operator_permissions CHECK (JSON_TYPE(permissions_json)='OBJECT')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE platform_operator_sessions (
    token_hash BINARY(32) NOT NULL PRIMARY KEY,
    browser_id BINARY(32) NOT NULL,
    operator_id BIGINT UNSIGNED NOT NULL,
    operator_key BINARY(32) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    KEY ix_platform_operator_session_browser (browser_id),
    KEY ix_platform_operator_session_actor (operator_id),
    KEY ix_platform_operator_session_expiry (expires_at),
    CONSTRAINT fk_delegated_session_browser FOREIGN KEY (browser_id) REFERENCES browser_auth_sessions (id) ON DELETE CASCADE,
    CONSTRAINT fk_delegated_session_operator FOREIGN KEY (operator_id) REFERENCES platform_operators (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE platform_operator_actions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    operator_id BIGINT UNSIGNED NOT NULL,
    action ENUM('created','updated','revoked','restored') NOT NULL,
    actor_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    permissions_json JSON NOT NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    KEY ix_platform_operator_history (operator_id,id),
    CONSTRAINT fk_platform_operator_history FOREIGN KEY (operator_id) REFERENCES platform_operators (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
