CREATE TABLE customer_appointments (
    appointment_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    account_id BIGINT UNSIGNED NOT NULL,
    KEY ix_customer_appointments_account (account_id, appointment_id),
    CONSTRAINT fk_customer_appointments_appointment FOREIGN KEY (appointment_id)
        REFERENCES appointments (id) ON DELETE CASCADE,
    CONSTRAINT fk_customer_appointments_account FOREIGN KEY (account_id)
        REFERENCES customer_accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB;
