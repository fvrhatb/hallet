CREATE TABLE telegram_business_preferences (
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    business_id BIGINT UNSIGNED NOT NULL,
    enabled TINYINT UNSIGNED NOT NULL DEFAULT 0,
    event_mask TINYINT UNSIGNED NOT NULL DEFAULT 15,
    enabled_at_utc DATETIME(6) NULL,
    PRIMARY KEY (environment_scope,business_id),
    KEY ix_telegram_enabled_businesses (environment_scope,enabled,business_id),
    CONSTRAINT fk_telegram_preferences_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
    CONSTRAINT ck_telegram_business_events CHECK (enabled IN (0,1) AND event_mask<=15)
) ENGINE=InnoDB;
