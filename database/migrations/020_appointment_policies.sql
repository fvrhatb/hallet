CREATE TABLE business_appointment_policies (
    business_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    cancel_notice_minutes INT UNSIGNED NULL,
    change_notice_minutes INT UNSIGNED NULL,
    CONSTRAINT fk_appointment_policy_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
) ENGINE=InnoDB;
