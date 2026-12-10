-- Schema PostgreSQL 12+ (Raportarea I + Raportarea II)
-- Rulează: npm run db:init   (sau execută acest fișier în pgAdmin, în baza de date pc_store, cu Query Tool)
-- Fișierul este idempotent (CREATE TABLE IF NOT EXISTS): poate fi rulat peste o bază existentă,
-- iar tabelele noi de la Raportarea II (wishlist_items, cart_items, promo_codes, orders, order_items) se adaugă singure.

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  name          VARCHAR(100) NOT NULL,
  role          VARCHAR(10)  NOT NULL DEFAULT 'USER' CHECK (role IN ('USER', 'ADMIN')),
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        VARCHAR(100) NOT NULL UNIQUE,
  description VARCHAR(500)
);

CREATE TABLE IF NOT EXISTS suppliers (
  id      INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name    VARCHAR(150) NOT NULL UNIQUE,
  contact VARCHAR(255)
);

CREATE TABLE IF NOT EXISTS delivery_methods (
  id   INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  cost NUMERIC(8,2) NOT NULL DEFAULT 0 CHECK (cost >= 0)
);

CREATE TABLE IF NOT EXISTS products (
  id                 INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name               VARCHAR(200) NOT NULL,
  description        TEXT,
  specifications     JSONB NOT NULL DEFAULT '{}'::jsonb,
  price              NUMERIC(10,2) NOT NULL CHECK (price >= 0),
  stock              INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  category_id        INTEGER NOT NULL REFERENCES categories (id),
  supplier_id        INTEGER NOT NULL REFERENCES suppliers (id),
  delivery_method_id INTEGER NOT NULL REFERENCES delivery_methods (id),
  image_url          VARCHAR(500),            -- poza produsului (cale /uploads/... sau URL); NULL = fără poză
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products (category_id);
CREATE INDEX IF NOT EXISTS idx_products_supplier ON products (supplier_id);
CREATE INDEX IF NOT EXISTS idx_products_delivery ON products (delivery_method_id);
CREATE INDEX IF NOT EXISTS idx_products_name     ON products (name);

-- =====================  Raportarea II  =====================

-- Lista de favorite: un utilizator poate avea un produs o singură dată (cheie primară compusă).
-- La ștergerea produsului sau a utilizatorului dispare și rândul din favorite.
CREATE TABLE IF NOT EXISTS wishlist_items (
  user_id    INTEGER NOT NULL REFERENCES users (id)    ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, product_id)
);

-- Coșul de cumpărături: un rând per (utilizator, produs), cu cantitatea.
CREATE TABLE IF NOT EXISTS cart_items (
  user_id    INTEGER NOT NULL REFERENCES users (id)    ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  added_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, product_id)
);

-- Coduri bonus. Condițiile de aplicare: activ, perioadă de valabilitate, valoare minimă a comenzii,
-- număr maxim de utilizări (NULL = nelimitat) și o singură utilizare per cont.
CREATE TABLE IF NOT EXISTS promo_codes (
  id               INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code             VARCHAR(40)  NOT NULL UNIQUE,
  description      VARCHAR(255),
  discount_percent INTEGER      NOT NULL CHECK (discount_percent BETWEEN 1 AND 100),
  min_order_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (min_order_amount >= 0),
  max_uses         INTEGER CHECK (max_uses > 0),
  used_count       INTEGER      NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  valid_from       TIMESTAMPTZ,
  valid_until      TIMESTAMPTZ,
  one_per_user     BOOLEAN      NOT NULL DEFAULT TRUE,
  active           BOOLEAN      NOT NULL DEFAULT TRUE
);

-- Comenzile. Prețurile, numele metodei de livrare și codul bonus se copiază în comandă (instantaneu),
-- ca istoricul să rămână corect chiar dacă produsul sau codul se modifică / se șterge ulterior.
-- Din card se păstrează doar ultimele 4 cifre (numărul complet și CVV nu se salvează niciodată).
CREATE TABLE IF NOT EXISTS orders (
  id                   INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id              INTEGER NOT NULL REFERENCES users (id),
  -- Stări: PROCESSING (în procesare) -> SHIPPED (expediată) -> DELIVERED (livrată); CANCELLED (anulată).
  status               VARCHAR(20) NOT NULL DEFAULT 'PROCESSING'
                       CHECK (status IN ('PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED')),
  status_updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  subtotal             NUMERIC(12,2) NOT NULL CHECK (subtotal >= 0),
  discount             NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  delivery_cost        NUMERIC(8,2)  NOT NULL DEFAULT 0 CHECK (delivery_cost >= 0),
  total                NUMERIC(12,2) NOT NULL CHECK (total >= 0),
  promo_code_id        INTEGER REFERENCES promo_codes (id) ON DELETE SET NULL,
  promo_code           VARCHAR(40),
  delivery_method_id   INTEGER REFERENCES delivery_methods (id) ON DELETE SET NULL,
  delivery_method_name VARCHAR(100) NOT NULL,
  ship_full_name       VARCHAR(100) NOT NULL,
  ship_phone           VARCHAR(20)  NOT NULL,
  ship_street          VARCHAR(200) NOT NULL,
  ship_city            VARCHAR(100) NOT NULL,
  ship_county          VARCHAR(100) NOT NULL,
  ship_postal_code     VARCHAR(10)  NOT NULL,
  card_holder          VARCHAR(100) NOT NULL,
  card_last4           CHAR(4)      NOT NULL,
  created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
  id           INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id     INTEGER NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  product_id   INTEGER REFERENCES products (id) ON DELETE SET NULL,
  product_name VARCHAR(200) NOT NULL,
  unit_price   NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0),
  quantity     INTEGER NOT NULL CHECK (quantity > 0)
);

CREATE INDEX IF NOT EXISTS idx_orders_user      ON orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items (order_id);

-- ---- Stări de comandă: migrare pentru bazele create înainte de această funcție ----
-- (pe o bază nouă, comenzile de mai jos nu fac nimic; sunt sigure la rulări repetate)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS status_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE orders ALTER COLUMN status SET DEFAULT 'PROCESSING';
UPDATE orders SET status = 'PROCESSING' WHERE status = 'PLACED';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_status_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_status_check
      CHECK (status IN ('PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status);

-- ---- Poze de produs: migrare pentru bazele create înainte (pe o bază nouă nu face nimic) ----
ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url VARCHAR(500);
-- (o versiune anterioară punea ilustrații generate în /img/...; au fost eliminate, deci scoatem referințele)
UPDATE products SET image_url = NULL WHERE image_url LIKE '/img/%';
