CREATE TABLE platform_admin_sessions (
    token_hash BINARY(32) NOT NULL PRIMARY KEY,
    browser_id BINARY(32) NOT NULL,
    operator_key BINARY(32) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    KEY ix_platform_admin_session_browser (browser_id),
    KEY ix_platform_admin_session_expiry (expires_at),
    CONSTRAINT fk_platform_admin_session_browser FOREIGN KEY (browser_id) REFERENCES browser_auth_sessions (id) ON DELETE CASCADE
) ENGINE=InnoDB;
