CREATE TABLE verification_delivery_history (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    business_id BIGINT UNSIGNED NULL,
    channel ENUM('sms','email') NOT NULL,
    purpose VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    recipient_mask VARCHAR(12) CHARACTER SET utf8mb4 NOT NULL,
    status ENUM('sent','failed','unknown') NOT NULL,
    error_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    KEY ix_verification_delivery_date (created_at_utc,id),
    KEY ix_verification_delivery_business_date (business_id,created_at_utc,id),
    CONSTRAINT fk_verification_delivery_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE platform_notification_retries (
    outbox_id BIGINT UNSIGNED NOT NULL,
    retry_number TINYINT UNSIGNED NOT NULL,
    requested_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    actor_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    previous_error_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    previous_attempts INT UNSIGNED NOT NULL,
    previous_sent_at_utc DATETIME(6) NULL,
    PRIMARY KEY (outbox_id,retry_number),
    CONSTRAINT fk_platform_retry_outbox FOREIGN KEY (outbox_id) REFERENCES reminder_outbox (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
