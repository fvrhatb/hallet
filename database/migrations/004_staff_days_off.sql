-- Staff leave takes precedence over weekly hours and date-specific work hours.
CREATE TABLE resource_days_off (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    resource_id BIGINT UNSIGNED NOT NULL,
    local_date DATE NOT NULL,
    PRIMARY KEY (business_id, branch_id, resource_id, local_date),
    CONSTRAINT fk_resource_days_off_assignment FOREIGN KEY (business_id, branch_id, resource_id)
        REFERENCES branch_resources (business_id, branch_id, resource_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
