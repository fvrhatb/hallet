CREATE TABLE business_campaigns (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    title VARCHAR(100) NOT NULL,
    description VARCHAR(500) NOT NULL DEFAULT '',
    kind ENUM('percent','amount') NOT NULL,
    discount_value DECIMAL(12,2) NOT NULL,
    basis ENUM('booking','appointment') NOT NULL,
    starts_at_utc DATETIME(6) NOT NULL,
    ends_at_utc DATETIME(6) NOT NULL,
    weekdays_mask TINYINT UNSIGNED NOT NULL DEFAULT 0,
    start_minute SMALLINT UNSIGNED NULL,
    end_minute SMALLINT UNSIGNED NULL,
    state ENUM('draft','published','paused') NOT NULL DEFAULT 'draft',
    PRIMARY KEY (id),
    UNIQUE KEY uq_business_campaign_scope (business_id,id),
    KEY ix_business_campaign_visibility (business_id,state,ends_at_utc),
    CONSTRAINT fk_business_campaign_business FOREIGN KEY (business_id) REFERENCES businesses (id),
    CONSTRAINT ck_business_campaign_title CHECK (CHAR_LENGTH(TRIM(title))>0),
    CONSTRAINT ck_business_campaign_value CHECK (discount_value>0 AND (kind='amount' OR discount_value<=100)),
    CONSTRAINT ck_business_campaign_dates CHECK (starts_at_utc<ends_at_utc),
    CONSTRAINT ck_business_campaign_weekdays CHECK (weekdays_mask<=127),
    CONSTRAINT ck_business_campaign_daily_hours CHECK (
        (start_minute IS NULL AND end_minute IS NULL) OR
        (start_minute IS NOT NULL AND end_minute IS NOT NULL AND start_minute<end_minute AND end_minute<1440)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE business_campaign_branches (
    business_id BIGINT UNSIGNED NOT NULL,
    campaign_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (business_id,campaign_id,branch_id),
    CONSTRAINT fk_campaign_branch_campaign FOREIGN KEY (business_id,campaign_id)
        REFERENCES business_campaigns (business_id,id) ON DELETE CASCADE,
    CONSTRAINT fk_campaign_branch_target FOREIGN KEY (business_id,branch_id)
        REFERENCES branches (business_id,id)
) ENGINE=InnoDB;

CREATE TABLE business_campaign_services (
    business_id BIGINT UNSIGNED NOT NULL,
    campaign_id BIGINT UNSIGNED NOT NULL,
    service_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (business_id,campaign_id,service_id),
    CONSTRAINT fk_campaign_service_campaign FOREIGN KEY (business_id,campaign_id)
        REFERENCES business_campaigns (business_id,id) ON DELETE CASCADE,
    CONSTRAINT fk_campaign_service_target FOREIGN KEY (business_id,service_id)
        REFERENCES services (business_id,id)
) ENGINE=InnoDB;

CREATE TABLE appointment_campaign_prices (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    appointment_id BIGINT UNSIGNED NOT NULL,
    item_id BIGINT UNSIGNED NOT NULL,
    offering_id BIGINT UNSIGNED NOT NULL,
    campaign_id BIGINT UNSIGNED NOT NULL,
    snapshot JSON NOT NULL,
    discount_amount DECIMAL(12,2) NOT NULL,
    PRIMARY KEY (business_id,branch_id,appointment_id,item_id,offering_id),
    KEY ix_appointment_campaign (business_id,campaign_id,discount_amount),
    CONSTRAINT fk_appointment_campaign_item FOREIGN KEY (business_id,branch_id,appointment_id,item_id,offering_id)
        REFERENCES appointment_items (business_id,branch_id,appointment_id,id,offering_id) ON DELETE CASCADE,
    CONSTRAINT fk_appointment_campaign_rule FOREIGN KEY (business_id,campaign_id)
        REFERENCES business_campaigns (business_id,id),
    CONSTRAINT ck_appointment_campaign_discount CHECK (discount_amount>=0),
    CONSTRAINT ck_appointment_campaign_snapshot CHECK (JSON_TYPE(snapshot)='OBJECT')
) ENGINE=InnoDB;
