CREATE TABLE browser_auth_sessions (
    id BINARY(32) NOT NULL PRIMARY KEY,
    expires_at DATETIME(6) NOT NULL,
    customer_token_hash BINARY(32) NULL,
    KEY ix_browser_auth_expiry (expires_at)
) ENGINE=InnoDB;

CREATE TABLE staff_auth_sessions (
    token_hash BINARY(32) NOT NULL PRIMARY KEY,
    browser_id BINARY(32) NOT NULL,
    membership_id BIGINT UNSIGNED NOT NULL,
    credential_hash BINARY(32) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    KEY ix_staff_auth_browser (browser_id),
    KEY ix_staff_auth_member (membership_id),
    KEY ix_staff_auth_expiry (expires_at),
    CONSTRAINT fk_staff_auth_browser FOREIGN KEY (browser_id) REFERENCES browser_auth_sessions (id) ON DELETE CASCADE,
    CONSTRAINT fk_staff_auth_member FOREIGN KEY (membership_id) REFERENCES memberships (id) ON DELETE CASCADE
) ENGINE=InnoDB;
