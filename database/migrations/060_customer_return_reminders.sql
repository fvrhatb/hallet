CREATE TABLE customer_communication_preferences (
    account_id BIGINT UNSIGNED NOT NULL,
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    return_email_enabled_at_utc DATETIME(6) NULL,
    PRIMARY KEY (account_id, environment_scope),
    KEY ix_customer_return_enabled (environment_scope, return_email_enabled_at_utc),
    CONSTRAINT fk_customer_communication_account FOREIGN KEY (account_id)
        REFERENCES customer_accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE customer_return_mail (
    appointment_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    status ENUM('pending', 'processing', 'sent', 'failed', 'unknown', 'cancelled') NOT NULL DEFAULT 'pending',
    available_at_utc DATETIME(6) NOT NULL,
    claimed_at_utc DATETIME(6) NULL,
    sent_at_utc DATETIME(6) NULL,
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    last_error_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
    KEY ix_customer_return_mail_work (environment_scope, status, available_at_utc),
    CONSTRAINT fk_customer_return_mail_booking FOREIGN KEY (appointment_id)
        REFERENCES customer_appointments (appointment_id) ON DELETE CASCADE
) ENGINE=InnoDB;
