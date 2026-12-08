CREATE TABLE platform_billing_charges (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    business_id BIGINT UNSIGNED NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    request_hash BINARY(32) NOT NULL,
    amount_minor INT UNSIGNED NOT NULL,
    label VARCHAR(160) NOT NULL,
    due_on DATE NOT NULL,
    note VARCHAR(300) NULL,
    actor_email VARCHAR(254) NOT NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    voided_at_utc DATETIME(6) NULL,
    void_reason VARCHAR(300) NULL,
    voided_by VARCHAR(254) NULL,
    UNIQUE KEY uq_platform_charge_request (business_id, request_id),
    UNIQUE KEY uq_platform_charge_business (business_id, id),
    CONSTRAINT fk_platform_charge_business FOREIGN KEY (business_id) REFERENCES businesses (id),
    CONSTRAINT ck_platform_charge_amount CHECK (amount_minor > 0),
    CONSTRAINT ck_platform_charge_void CHECK (
        (voided_at_utc IS NULL AND void_reason IS NULL AND voided_by IS NULL) OR
        (voided_at_utc IS NOT NULL AND void_reason IS NOT NULL AND voided_by IS NOT NULL)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE platform_billing_payments (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    business_id BIGINT UNSIGNED NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    request_hash BINARY(32) NOT NULL,
    amount_minor INT UNSIGNED NOT NULL,
    charge_id BIGINT UNSIGNED NOT NULL,
    paid_on DATE NOT NULL,
    method ENUM('transfer', 'cash', 'other') NOT NULL,
    note VARCHAR(300) NULL,
    actor_email VARCHAR(254) NOT NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    voided_at_utc DATETIME(6) NULL,
    void_reason VARCHAR(300) NULL,
    voided_by VARCHAR(254) NULL,
    UNIQUE KEY uq_platform_payment_request (business_id, request_id),
    KEY ix_platform_payment_charge (business_id, charge_id, voided_at_utc),
    KEY ix_platform_payment_business (business_id, id),
    CONSTRAINT fk_platform_payment_charge FOREIGN KEY (business_id, charge_id)
        REFERENCES platform_billing_charges (business_id, id),
    CONSTRAINT ck_platform_payment_amount CHECK (amount_minor > 0),
    CONSTRAINT ck_platform_payment_void CHECK (
        (voided_at_utc IS NULL AND void_reason IS NULL AND voided_by IS NULL) OR
        (voided_at_utc IS NOT NULL AND void_reason IS NOT NULL AND voided_by IS NOT NULL)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
