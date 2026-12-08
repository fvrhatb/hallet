CREATE TABLE telegram_challenges (
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    business_id BIGINT UNSIGNED NOT NULL,
    membership_id BIGINT UNSIGNED NOT NULL,
    token_hash BINARY(32) NOT NULL,
    expires_at_utc DATETIME(6) NOT NULL,
    PRIMARY KEY (environment_scope,business_id,membership_id),
    UNIQUE KEY uq_telegram_challenge_token (environment_scope,token_hash),
    KEY ix_telegram_challenge_expiry (expires_at_utc),
    CONSTRAINT fk_telegram_challenge_member FOREIGN KEY (business_id,membership_id) REFERENCES memberships (business_id,id) ON DELETE CASCADE
) ENGINE=InnoDB;
