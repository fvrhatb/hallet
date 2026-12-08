CREATE TABLE business_subscription_periods (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    business_id BIGINT UNSIGNED NOT NULL,
    plan_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    billing_period VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    starts_on DATE NOT NULL,
    ends_on DATE NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    UNIQUE KEY uq_business_period_start (business_id, starts_on),
    CONSTRAINT fk_business_period_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
    CONSTRAINT ck_business_period_dates CHECK (starts_on < ends_on),
    CONSTRAINT ck_business_period_billing CHECK (billing_period IN ('monthly', 'yearly'))
) ENGINE=InnoDB;
