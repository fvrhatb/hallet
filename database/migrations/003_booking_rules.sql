-- Minutes are offsets from the customer's service start. Negative offsets
-- permit setup before arrival. Positive offsets can include cleanup or idle dye time.
CREATE TABLE offering_capacity_rules (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    offering_id BIGINT UNSIGNED NOT NULL,
    resource_kind VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    start_offset_minutes INT NOT NULL,
    end_offset_minutes INT NOT NULL,
    units_required SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    PRIMARY KEY (id),
    UNIQUE KEY uq_capacity_rule (business_id, branch_id, offering_id, resource_kind, start_offset_minutes, end_offset_minutes),
    CONSTRAINT fk_capacity_rule_offering FOREIGN KEY (business_id, branch_id, offering_id)
        REFERENCES offerings (business_id, branch_id, id),
    CONSTRAINT ck_capacity_rule_kind CHECK (resource_kind IN ('staff','chair','equipment','other')),
    CONSTRAINT ck_capacity_rule_range CHECK (start_offset_minutes < end_offset_minutes AND units_required > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE business_policy_versions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    policy_kind ENUM('privacy_notice','cancellation') NOT NULL,
    revision INT UNSIGNED NOT NULL,
    body TEXT NOT NULL,
    effective_at_utc DATETIME(6) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_policy_scope (business_id,id),
    UNIQUE KEY uq_policy_revision (business_id,policy_kind,revision),
    CONSTRAINT fk_policy_business FOREIGN KEY (business_id) REFERENCES businesses (id),
    CONSTRAINT ck_policy_content CHECK (revision > 0 AND CHAR_LENGTH(TRIM(body)) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

-- Records the published text shown at booking. This is not marketing consent.
CREATE TABLE appointment_policy_records (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    appointment_id BIGINT UNSIGNED NOT NULL,
    policy_version_id BIGINT UNSIGNED NOT NULL,
    displayed_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    acknowledged_at_utc DATETIME(6) NULL,
    PRIMARY KEY (business_id,branch_id,appointment_id,policy_version_id),
    CONSTRAINT fk_policy_record_booking FOREIGN KEY (business_id,branch_id,appointment_id)
        REFERENCES appointments (business_id,branch_id,id),
    CONSTRAINT fk_policy_record_version FOREIGN KEY (business_id,policy_version_id)
        REFERENCES business_policy_versions (business_id,id),
    CONSTRAINT ck_policy_record_time CHECK (acknowledged_at_utc IS NULL OR acknowledged_at_utc >= displayed_at_utc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE appointment_manage_tokens (
    token_digest BINARY(32) NOT NULL,
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    appointment_id BIGINT UNSIGNED NOT NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    expires_at_utc DATETIME(6) NOT NULL,
    revoked_at_utc DATETIME(6) NULL,
    PRIMARY KEY (token_digest),
    KEY ix_manage_token_expiry (expires_at_utc),
    CONSTRAINT fk_manage_token_booking FOREIGN KEY (business_id,branch_id,appointment_id)
        REFERENCES appointments (business_id,branch_id,id),
    CONSTRAINT ck_manage_token_expiry CHECK (expires_at_utc > created_at_utc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
