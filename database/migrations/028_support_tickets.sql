CREATE TABLE support_tickets (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    business_id BIGINT UNSIGNED NOT NULL,
    opened_by_membership_id BIGINT UNSIGNED NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    request_hash BINARY(32) NOT NULL,
    subject VARCHAR(140) NOT NULL,
    category ENUM('booking','billing','technical','account','other') NOT NULL,
    status ENUM('open','answered','resolved') NOT NULL DEFAULT 'open',
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    updated_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    resolved_at_utc DATETIME(6) NULL,
    resolved_by VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    UNIQUE KEY uq_support_ticket_request (business_id,request_id),
    KEY ix_support_ticket_scope (business_id,updated_at_utc,id),
    KEY ix_support_ticket_status (status,updated_at_utc,id),
    KEY ix_support_ticket_latest (updated_at_utc,id),
    CONSTRAINT fk_support_ticket_opener FOREIGN KEY (business_id,opened_by_membership_id) REFERENCES memberships (business_id,id),
    CONSTRAINT ck_support_ticket_resolution CHECK (
        (status='resolved' AND resolved_at_utc IS NOT NULL AND resolved_by IS NOT NULL)
        OR (status<>'resolved' AND resolved_at_utc IS NULL AND resolved_by IS NULL)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE support_messages (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    ticket_id BIGINT UNSIGNED NOT NULL,
    author_role ENUM('business','support') NOT NULL,
    author_label VARCHAR(160) NOT NULL,
    actor_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    body TEXT NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    KEY ix_support_thread (ticket_id,id),
    UNIQUE KEY uq_support_message_request (ticket_id,author_role,request_id),
    CONSTRAINT fk_support_message_ticket FOREIGN KEY (ticket_id) REFERENCES support_tickets (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE support_reply_mail (
    message_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    recipient_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    status ENUM('pending','processing','sent','failed','unknown') NOT NULL DEFAULT 'pending',
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    available_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    claimed_at_utc DATETIME(6) NULL,
    sent_at_utc DATETIME(6) NULL,
    last_error_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    KEY ix_support_reply_mail_due (status,available_at_utc,message_id),
    KEY ix_support_reply_mail_lease (status,claimed_at_utc),
    CONSTRAINT fk_support_reply_mail_message FOREIGN KEY (message_id) REFERENCES support_messages (id) ON DELETE CASCADE,
    CONSTRAINT ck_support_reply_mail_recipient CHECK (status='failed' OR recipient_email IS NOT NULL),
    CONSTRAINT ck_support_reply_mail_claim CHECK ((status='processing') = (claimed_at_utc IS NOT NULL)),
    CONSTRAINT ck_support_reply_mail_sent CHECK ((status='sent') = (sent_at_utc IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
