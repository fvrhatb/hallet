CREATE TABLE business_onboarding (
    business_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    completed_at_utc DATETIME(6) NULL,
    CONSTRAINT fk_business_onboarding_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
) ENGINE=InnoDB;
