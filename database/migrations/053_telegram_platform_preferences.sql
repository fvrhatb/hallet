CREATE TABLE telegram_platform_preferences (
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    event_mask TINYINT UNSIGNED NOT NULL DEFAULT 15,
    PRIMARY KEY (environment_scope),
    CONSTRAINT ck_telegram_platform_events CHECK (event_mask<=15)
) ENGINE=InnoDB;
