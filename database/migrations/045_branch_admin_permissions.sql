CREATE TABLE business_admin_delegations (
    business_id BIGINT UNSIGNED NOT NULL,
    membership_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (business_id, membership_id),
    CONSTRAINT fk_admin_delegations_grant FOREIGN KEY (business_id, membership_id)
        REFERENCES business_admin_grants (business_id, membership_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE business_admin_branch_permissions (
    business_id BIGINT UNSIGNED NOT NULL,
    membership_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    agenda TINYINT UNSIGNED NOT NULL,
    cash TINYINT UNSIGNED NOT NULL,
    reports TINYINT UNSIGNED NOT NULL,
    PRIMARY KEY (business_id, membership_id, branch_id),
    KEY ix_admin_branch_permissions_branch (business_id, branch_id),
    CONSTRAINT fk_admin_branch_permissions_delegation FOREIGN KEY (business_id, membership_id)
        REFERENCES business_admin_delegations (business_id, membership_id) ON DELETE CASCADE,
    CONSTRAINT fk_admin_branch_permissions_branch FOREIGN KEY (business_id, branch_id)
        REFERENCES branches (business_id, id) ON DELETE CASCADE,
    CONSTRAINT ck_admin_branch_permissions_flags CHECK (
        agenda IN (0, 1) AND cash IN (0, 1) AND reports IN (0, 1) AND (agenda + cash + reports) > 0
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
