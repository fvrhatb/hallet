CREATE TABLE integration_job_scope (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    whatsapp_job_id BIGINT UNSIGNED NULL,
    support_message_id BIGINT UNSIGNED NULL,
    UNIQUE KEY uq_integration_whatsapp_job (whatsapp_job_id),
    UNIQUE KEY uq_integration_support_job (support_message_id),
    CONSTRAINT fk_integration_whatsapp_job FOREIGN KEY (whatsapp_job_id) REFERENCES reminder_outbox (id) ON DELETE CASCADE,
    CONSTRAINT fk_integration_support_job FOREIGN KEY (support_message_id) REFERENCES support_reply_mail (message_id) ON DELETE CASCADE,
    CONSTRAINT ck_integration_job_kind CHECK ((whatsapp_job_id IS NULL) <> (support_message_id IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
