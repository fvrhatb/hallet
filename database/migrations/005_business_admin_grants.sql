CREATE TABLE business_admin_grants (
    business_id BIGINT UNSIGNED NOT NULL,
    membership_id BIGINT UNSIGNED NOT NULL,
    is_primary TINYINT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (business_id, membership_id),
    CONSTRAINT fk_admin_grants_membership FOREIGN KEY (business_id, membership_id)
        REFERENCES memberships (business_id, id) ON DELETE CASCADE,
    CONSTRAINT ck_admin_grants_primary CHECK (is_primary IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
