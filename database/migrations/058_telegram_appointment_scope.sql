CREATE TABLE telegram_appointment_scope (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    appointment_id BIGINT UNSIGNED NOT NULL,
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    PRIMARY KEY (business_id,branch_id,appointment_id),
    KEY ix_telegram_appointment_scope (environment_scope,created_at_utc),
    CONSTRAINT fk_telegram_scope_appointment FOREIGN KEY (business_id,branch_id,appointment_id)
        REFERENCES appointments (business_id,branch_id,id) ON DELETE CASCADE
) ENGINE=InnoDB;
