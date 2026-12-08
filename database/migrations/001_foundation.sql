-- Global login identity. email_key is normalized by the authentication service.
CREATE TABLE users (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    email_key VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    UNIQUE KEY uq_users_email_key (email_key),
    CONSTRAINT ck_users_email_key CHECK (email_key REGEXP '^[^@[:space:]]+@[^@[:space:]]+$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE businesses (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    slug VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    name VARCHAR(160) NOT NULL,
    time_zone VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'Europe/Istanbul',
    slot_step_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 15,
    min_notice_minutes INT UNSIGNED NOT NULL DEFAULT 0,
    booking_horizon_days SMALLINT UNSIGNED NOT NULL DEFAULT 60,
    cancel_notice_minutes INT UNSIGNED NOT NULL DEFAULT 0,
    is_active TINYINT UNSIGNED NOT NULL DEFAULT 1,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    UNIQUE KEY uq_businesses_slug (slug),
    CONSTRAINT ck_businesses_slug CHECK (slug REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$'),
    CONSTRAINT ck_businesses_name CHECK (CHAR_LENGTH(TRIM(name)) > 0),
    CONSTRAINT ck_businesses_zone CHECK (CHAR_LENGTH(TRIM(time_zone)) > 0),
    CONSTRAINT ck_businesses_step CHECK (slot_step_minutes BETWEEN 1 AND 1440),
    CONSTRAINT ck_businesses_horizon CHECK (booking_horizon_days > 0),
    CONSTRAINT ck_businesses_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

-- Nullable settings inherit the corresponding business setting.
CREATE TABLE branches (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    slug VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    name VARCHAR(160) NOT NULL,
    address VARCHAR(500) NULL,
    time_zone VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    slot_step_minutes SMALLINT UNSIGNED NULL,
    min_notice_minutes INT UNSIGNED NULL,
    booking_horizon_days SMALLINT UNSIGNED NULL,
    cancel_notice_minutes INT UNSIGNED NULL,
    is_active TINYINT UNSIGNED NOT NULL DEFAULT 1,
    PRIMARY KEY (id),
    UNIQUE KEY uq_branches_scope (business_id, id),
    UNIQUE KEY uq_branches_slug (business_id, slug),
    CONSTRAINT fk_branches_business FOREIGN KEY (business_id) REFERENCES businesses (id),
    CONSTRAINT ck_branches_slug CHECK (slug REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$'),
    CONSTRAINT ck_branches_name CHECK (CHAR_LENGTH(TRIM(name)) > 0),
    CONSTRAINT ck_branches_zone CHECK (time_zone IS NULL OR CHAR_LENGTH(TRIM(time_zone)) > 0),
    CONSTRAINT ck_branches_step CHECK (slot_step_minutes IS NULL OR slot_step_minutes BETWEEN 1 AND 1440),
    CONSTRAINT ck_branches_horizon CHECK (booking_horizon_days IS NULL OR booking_horizon_days > 0),
    CONSTRAINT ck_branches_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE memberships (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    `role` VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    is_active TINYINT UNSIGNED NOT NULL DEFAULT 1,
    PRIMARY KEY (id),
    UNIQUE KEY uq_memberships_scope (business_id, id),
    UNIQUE KEY uq_memberships_user (business_id, user_id),
    CONSTRAINT fk_memberships_business FOREIGN KEY (business_id) REFERENCES businesses (id),
    CONSTRAINT fk_memberships_user FOREIGN KEY (user_id) REFERENCES users (id),
    CONSTRAINT ck_memberships_role CHECK (`role` IN ('owner', 'manager', 'receptionist', 'staff')),
    CONSTRAINT ck_memberships_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

-- A customer belongs to one business. A walk-in can supply a name alone.
-- A shared family phone number can legitimately belong to several customers.
CREATE TABLE customers (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    display_name VARCHAR(160) NOT NULL,
    phone_e164 VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
    email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    is_booking_blocked TINYINT UNSIGNED NOT NULL DEFAULT 0,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (id),
    UNIQUE KEY uq_customers_scope (business_id, id),
    KEY ix_customers_phone (business_id, phone_e164),
    KEY ix_customers_name (business_id, display_name),
    CONSTRAINT fk_customers_business FOREIGN KEY (business_id) REFERENCES businesses (id),
    CONSTRAINT ck_customers_name CHECK (CHAR_LENGTH(TRIM(display_name)) > 0),
    CONSTRAINT ck_customers_phone CHECK (phone_e164 IS NULL OR phone_e164 REGEXP '^[+][1-9][0-9]{1,14}$'),
    CONSTRAINT ck_customers_block CHECK (is_booking_blocked IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE services (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    name VARCHAR(160) NOT NULL,
    description TEXT NULL,
    is_active TINYINT UNSIGNED NOT NULL DEFAULT 1,
    PRIMARY KEY (id),
    UNIQUE KEY uq_services_scope (business_id, id),
    CONSTRAINT fk_services_business FOREIGN KEY (business_id) REFERENCES businesses (id),
    CONSTRAINT ck_services_name CHECK (CHAR_LENGTH(TRIM(name)) > 0),
    CONSTRAINT ck_services_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE offerings (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    service_id BIGINT UNSIGNED NOT NULL,
    duration_minutes SMALLINT UNSIGNED NOT NULL,
    buffer_before_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    buffer_after_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    price_mode VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'fixed',
    price_amount DECIMAL(12,2) NULL,
    currency_code CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'TRY',
    price_note VARCHAR(500) NULL,
    is_active TINYINT UNSIGNED NOT NULL DEFAULT 1,
    PRIMARY KEY (id),
    UNIQUE KEY uq_offerings_scope (business_id, branch_id, id),
    UNIQUE KEY uq_offerings_service (business_id, branch_id, service_id),
    CONSTRAINT fk_offerings_branch FOREIGN KEY (business_id, branch_id) REFERENCES branches (business_id, id),
    CONSTRAINT fk_offerings_service FOREIGN KEY (business_id, service_id) REFERENCES services (business_id, id),
    CONSTRAINT ck_offerings_duration CHECK (duration_minutes > 0),
    CONSTRAINT ck_offerings_price CHECK (
        (price_mode IN ('fixed', 'from') AND price_amount IS NOT NULL AND price_amount >= 0)
        OR (price_mode = 'quote' AND price_amount IS NULL)
    ),
    CONSTRAINT ck_offerings_currency CHECK (currency_code REGEXP '^[A-Z]{3}$'),
    CONSTRAINT ck_offerings_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

-- Each row is one independently bookable person or physical unit. Staff can work
-- at several branches with the same resource ID and can have no login at all.
CREATE TABLE resources (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    membership_id BIGINT UNSIGNED NULL,
    kind VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    name VARCHAR(160) NOT NULL,
    is_active TINYINT UNSIGNED NOT NULL DEFAULT 1,
    PRIMARY KEY (id),
    UNIQUE KEY uq_resources_scope (business_id, id),
    UNIQUE KEY uq_resources_membership (business_id, membership_id),
    CONSTRAINT fk_resources_business FOREIGN KEY (business_id) REFERENCES businesses (id),
    CONSTRAINT fk_resources_membership FOREIGN KEY (business_id, membership_id) REFERENCES memberships (business_id, id),
    CONSTRAINT ck_resources_kind CHECK (kind IN ('staff', 'chair', 'equipment', 'other')),
    CONSTRAINT ck_resources_staff_login CHECK (membership_id IS NULL OR kind = 'staff'),
    CONSTRAINT ck_resources_name CHECK (CHAR_LENGTH(TRIM(name)) > 0),
    CONSTRAINT ck_resources_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE branch_resources (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    resource_id BIGINT UNSIGNED NOT NULL,
    is_active TINYINT UNSIGNED NOT NULL DEFAULT 1,
    PRIMARY KEY (business_id, branch_id, resource_id),
    CONSTRAINT fk_branch_resources_branch FOREIGN KEY (business_id, branch_id) REFERENCES branches (business_id, id),
    CONSTRAINT fk_branch_resources_resource FOREIGN KEY (business_id, resource_id) REFERENCES resources (business_id, id),
    CONSTRAINT ck_branch_resources_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE offering_resources (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    offering_id BIGINT UNSIGNED NOT NULL,
    resource_id BIGINT UNSIGNED NOT NULL,
    is_active TINYINT UNSIGNED NOT NULL DEFAULT 1,
    PRIMARY KEY (business_id, branch_id, offering_id, resource_id),
    CONSTRAINT fk_offering_resources_offering FOREIGN KEY (business_id, branch_id, offering_id)
        REFERENCES offerings (business_id, branch_id, id),
    CONSTRAINT fk_offering_resources_assignment FOREIGN KEY (business_id, branch_id, resource_id)
        REFERENCES branch_resources (business_id, branch_id, resource_id),
    CONSTRAINT ck_offering_resources_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

-- Branch-local half-open intervals. Monday = 0. Minute 1440 is midnight at
-- the end of the day. Split overnight shifts across two dates or weekdays.
CREATE TABLE branch_weekly_hours (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    weekday TINYINT UNSIGNED NOT NULL,
    start_minute SMALLINT UNSIGNED NOT NULL,
    end_minute SMALLINT UNSIGNED NOT NULL,
    PRIMARY KEY (business_id, branch_id, weekday, start_minute),
    CONSTRAINT fk_branch_weekly_branch FOREIGN KEY (business_id, branch_id) REFERENCES branches (business_id, id),
    CONSTRAINT ck_branch_weekly_day CHECK (weekday <= 6),
    CONSTRAINT ck_branch_weekly_time CHECK (start_minute < end_minute AND end_minute <= 1440)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE resource_weekly_hours (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    resource_id BIGINT UNSIGNED NOT NULL,
    weekday TINYINT UNSIGNED NOT NULL,
    start_minute SMALLINT UNSIGNED NOT NULL,
    end_minute SMALLINT UNSIGNED NOT NULL,
    PRIMARY KEY (business_id, branch_id, resource_id, weekday, start_minute),
    CONSTRAINT fk_resource_weekly_assignment FOREIGN KEY (business_id, branch_id, resource_id)
        REFERENCES branch_resources (business_id, branch_id, resource_id),
    CONSTRAINT ck_resource_weekly_day CHECK (weekday <= 6),
    CONSTRAINT ck_resource_weekly_time CHECK (start_minute < end_minute AND end_minute <= 1440)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

-- An override replaces ALL weekly intervals for its date. A header with zero
-- intervals is a full-day closure/absence. Multiple intervals allow breaks.
CREATE TABLE branch_date_overrides (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    local_date DATE NOT NULL,
    PRIMARY KEY (business_id, branch_id, local_date),
    CONSTRAINT fk_branch_overrides_branch FOREIGN KEY (business_id, branch_id) REFERENCES branches (business_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE branch_override_hours (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    local_date DATE NOT NULL,
    start_minute SMALLINT UNSIGNED NOT NULL,
    end_minute SMALLINT UNSIGNED NOT NULL,
    PRIMARY KEY (business_id, branch_id, local_date, start_minute),
    CONSTRAINT fk_branch_override_hours_day FOREIGN KEY (business_id, branch_id, local_date)
        REFERENCES branch_date_overrides (business_id, branch_id, local_date) ON DELETE CASCADE,
    CONSTRAINT ck_branch_override_time CHECK (start_minute < end_minute AND end_minute <= 1440)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE resource_date_overrides (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    resource_id BIGINT UNSIGNED NOT NULL,
    local_date DATE NOT NULL,
    PRIMARY KEY (business_id, branch_id, resource_id, local_date),
    CONSTRAINT fk_resource_overrides_assignment FOREIGN KEY (business_id, branch_id, resource_id)
        REFERENCES branch_resources (business_id, branch_id, resource_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE resource_override_hours (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    resource_id BIGINT UNSIGNED NOT NULL,
    local_date DATE NOT NULL,
    start_minute SMALLINT UNSIGNED NOT NULL,
    end_minute SMALLINT UNSIGNED NOT NULL,
    PRIMARY KEY (business_id, branch_id, resource_id, local_date, start_minute),
    CONSTRAINT fk_resource_override_hours_day FOREIGN KEY (business_id, branch_id, resource_id, local_date)
        REFERENCES resource_date_overrides (business_id, branch_id, resource_id, local_date) ON DELETE CASCADE,
    CONSTRAINT ck_resource_override_time CHECK (start_minute < end_minute AND end_minute <= 1440)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
