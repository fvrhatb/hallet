CREATE TABLE platform_business_event_context (
    audit_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    target_label VARCHAR(220) NOT NULL,
    CONSTRAINT fk_business_event_context_audit FOREIGN KEY (audit_id)
        REFERENCES platform_business_audit (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
