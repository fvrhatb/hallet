CREATE TABLE business_special_badges (
    business_id BIGINT UNSIGNED NOT NULL,
    badge_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    awarded_at DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    PRIMARY KEY (business_id, badge_code),
    CONSTRAINT fk_business_special_badge FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
    CONSTRAINT ck_business_special_badge_code CHECK (badge_code IN ('hundred-bookings','returning-customers','pilot-partner'))
) ENGINE=InnoDB;

CREATE TABLE early_supporter_campaign (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    starts_on DATE NOT NULL,
    ends_on DATE NOT NULL,
    CONSTRAINT ck_early_supporter_single CHECK (id=1),
    CONSTRAINT ck_early_supporter_dates CHECK (starts_on < ends_on)
) ENGINE=InnoDB;
