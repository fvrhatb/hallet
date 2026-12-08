CREATE TABLE market_products (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    kind ENUM('badge','theme','limited') NOT NULL,
    name VARCHAR(80) NOT NULL,
    description VARCHAR(240) NOT NULL,
    price INT UNSIGNED NOT NULL,
    badge_style ENUM('copper','amethyst','crown') NULL,
    theme_style ENUM('ember','plum','forest') NULL,
    starts_at_utc DATETIME(6) NULL,
    ends_at_utc DATETIME(6) NULL,
    enabled TINYINT UNSIGNED NOT NULL,
    revision INT UNSIGNED NOT NULL DEFAULT 1,
    updated_by VARCHAR(254) NOT NULL,
    CONSTRAINT ck_market_product_price CHECK (price BETWEEN 1 AND 1000000),
    CONSTRAINT ck_market_product_kind CHECK (
        (kind='badge' AND badge_style IS NOT NULL AND theme_style IS NULL AND starts_at_utc IS NULL AND ends_at_utc IS NULL)
        OR (kind='theme' AND theme_style IS NOT NULL AND badge_style IS NULL AND starts_at_utc IS NULL AND ends_at_utc IS NULL)
        OR (kind='limited' AND badge_style IS NOT NULL AND theme_style IS NOT NULL AND starts_at_utc IS NOT NULL
          AND ends_at_utc IS NOT NULL AND ends_at_utc > starts_at_utc)),
    CONSTRAINT ck_market_product_enabled CHECK (enabled IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE market_inventory (
    business_id BIGINT UNSIGNED NOT NULL,
    product_id BIGINT UNSIGNED NOT NULL,
    kind ENUM('badge','theme','limited') NOT NULL,
    name VARCHAR(80) NOT NULL,
    badge_style ENUM('copper','amethyst','crown') NULL,
    theme_style ENUM('ember','plum','forest') NULL,
    price INT UNSIGNED NOT NULL,
    purchased_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    PRIMARY KEY (business_id,product_id),
    CONSTRAINT fk_market_inventory_business FOREIGN KEY (business_id) REFERENCES businesses (id),
    CONSTRAINT fk_market_inventory_product FOREIGN KEY (product_id) REFERENCES market_products (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE market_wallets (
    business_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    balance INT UNSIGNED NOT NULL DEFAULT 0,
    badge_product_id BIGINT UNSIGNED NULL,
    theme_product_id BIGINT UNSIGNED NULL,
    CONSTRAINT fk_market_wallet_business FOREIGN KEY (business_id) REFERENCES businesses (id),
    CONSTRAINT fk_market_wallet_badge FOREIGN KEY (business_id,badge_product_id) REFERENCES market_inventory (business_id,product_id),
    CONSTRAINT fk_market_wallet_theme FOREIGN KEY (business_id,theme_product_id) REFERENCES market_inventory (business_id,product_id),
    CONSTRAINT ck_market_wallet_balance CHECK (balance <= 1000000000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE market_credit_entries (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    business_id BIGINT UNSIGNED NOT NULL,
    delta INT NOT NULL,
    reason VARCHAR(180) NOT NULL,
    actor_email VARCHAR(254) NOT NULL,
    product_id BIGINT UNSIGNED NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    UNIQUE KEY uq_market_credit_request (business_id,request_id),
    UNIQUE KEY uq_market_credit_purchase (business_id,product_id),
    KEY ix_market_credit_history (business_id,id),
    CONSTRAINT fk_market_credit_wallet FOREIGN KEY (business_id) REFERENCES market_wallets (business_id),
    CONSTRAINT fk_market_credit_product FOREIGN KEY (business_id,product_id) REFERENCES market_inventory (business_id,product_id),
    CONSTRAINT ck_market_credit_delta CHECK (delta BETWEEN -1000000 AND 1000000 AND delta <> 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
