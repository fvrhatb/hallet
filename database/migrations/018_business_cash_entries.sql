CREATE TABLE business_cash_entries (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NULL,
    appointment_id BIGINT UNSIGNED NULL,
    item_id BIGINT UNSIGNED NULL,
    offering_id BIGINT UNSIGNED NULL,
    service_id BIGINT UNSIGNED NULL,
    kind ENUM('payment', 'refund', 'expense') NOT NULL,
    method ENUM('cash', 'card', 'transfer', 'other') NOT NULL,
    expense_category ENUM('supplies', 'rent', 'payroll', 'utilities', 'marketing', 'other') NULL,
    entry_date DATE NOT NULL,
    amount DECIMAL(12,2) NOT NULL,
    currency_code CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    note VARCHAR(240) NULL,
    request_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    request_hash BINARY(32) NOT NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    voided_by BIGINT UNSIGNED NULL,
    voided_at_utc DATETIME(6) NULL,
    void_reason VARCHAR(240) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_cash_entry_request (business_id, request_key),
    KEY ix_cash_entry_range (business_id, entry_date),
    KEY ix_cash_entry_branch_range (business_id, branch_id, entry_date),
    KEY ix_cash_entry_appointment (business_id, appointment_id, item_id, entry_date),
    CONSTRAINT fk_cash_entry_business FOREIGN KEY (business_id) REFERENCES businesses (id),
    CONSTRAINT fk_cash_entry_branch FOREIGN KEY (business_id, branch_id) REFERENCES branches (business_id, id),
    CONSTRAINT fk_cash_entry_item FOREIGN KEY (business_id, branch_id, appointment_id, item_id, offering_id)
        REFERENCES appointment_items (business_id, branch_id, appointment_id, id, offering_id),
    CONSTRAINT fk_cash_entry_service FOREIGN KEY (business_id, service_id) REFERENCES services (business_id, id),
    CONSTRAINT fk_cash_entry_creator FOREIGN KEY (business_id, created_by) REFERENCES memberships (business_id, id),
    CONSTRAINT fk_cash_entry_void_actor FOREIGN KEY (business_id, voided_by) REFERENCES memberships (business_id, id),
    CONSTRAINT ck_cash_entry_amount CHECK (amount > 0),
    CONSTRAINT ck_cash_entry_currency CHECK (currency_code REGEXP '^[A-Z]{3}$'),
    CONSTRAINT ck_cash_entry_link CHECK (
        (kind = 'expense' AND expense_category IS NOT NULL AND appointment_id IS NULL AND item_id IS NULL AND offering_id IS NULL)
        OR
        (kind IN ('payment', 'refund') AND expense_category IS NULL AND branch_id IS NOT NULL AND appointment_id IS NOT NULL
          AND item_id IS NOT NULL AND offering_id IS NOT NULL AND service_id IS NOT NULL)
    ),
    CONSTRAINT ck_cash_entry_void CHECK (
        (voided_at_utc IS NULL AND voided_by IS NULL AND void_reason IS NULL)
        OR (voided_at_utc IS NOT NULL AND voided_by IS NOT NULL AND CHAR_LENGTH(TRIM(COALESCE(void_reason,''))) > 0)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
