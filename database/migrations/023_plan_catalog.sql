CREATE TABLE platform_plan_catalog (
    plan_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    monthly_minor INT UNSIGNED NOT NULL,
    yearly_minor INT UNSIGNED NOT NULL,
    branch_limit TINYINT UNSIGNED NOT NULL,
    staff_limit SMALLINT UNSIGNED NULL,
    reports_enabled TINYINT UNSIGNED NOT NULL DEFAULT 1,
    finance_enabled TINYINT UNSIGNED NOT NULL DEFAULT 1,
    branding_enabled TINYINT UNSIGNED NOT NULL DEFAULT 1,
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    updated_by VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    updated_at_utc DATETIME(6) NULL,
    CONSTRAINT ck_platform_plan_code CHECK (plan_code IN ('starter', 'multi')),
    CONSTRAINT ck_platform_plan_prices CHECK (monthly_minor > 0 AND yearly_minor > 0),
    CONSTRAINT ck_platform_plan_branches CHECK (branch_limit BETWEEN 1 AND 100),
    CONSTRAINT ck_platform_plan_staff CHECK (staff_limit IS NULL OR staff_limit BETWEEN 1 AND 10000),
    CONSTRAINT ck_platform_plan_features CHECK (reports_enabled IN (0, 1) AND finance_enabled IN (0, 1) AND branding_enabled IN (0, 1)),
    CONSTRAINT ck_platform_plan_revision CHECK (
        (revision = 0 AND updated_by IS NULL AND updated_at_utc IS NULL)
        OR (revision > 0 AND updated_by IS NOT NULL AND updated_at_utc IS NOT NULL)
    )
) ENGINE=InnoDB;
