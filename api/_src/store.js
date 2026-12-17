// The app's own writable data: users, sessions, the permission matrix,
// flavours and sub-products. The POS (SQL Server) login is read-only, so this
// lives in a separate SQLite database:
//   - Turso (hosted SQLite) when TURSO_DATABASE_URL is set - production on Vercel,
//     where the filesystem is not kept between requests;
//   - otherwise the local file api/data/app.db (or APP_DB_PATH), for offline development.
import { createClient } from '@libsql/client';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function connect() {
  if (process.env.TURSO_DATABASE_URL) {
    return createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
  }
  const file = process.env.APP_DB_PATH
    || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/app.db');
  mkdirSync(path.dirname(file), { recursive: true });
  return createClient({ url: pathToFileURL(file).href });
}

const client = connect();

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id                    TEXT PRIMARY KEY,
    email                 TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash         TEXT NOT NULL,
    role                  TEXT NOT NULL DEFAULT 'viewer',
    must_change_password  INTEGER NOT NULL DEFAULT 1,
    suspended             INTEGER NOT NULL DEFAULT 0,
    created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    last_sign_in_at       TEXT
  )`,
  // Only a SHA-256 of the session token is stored, so a copy of this database
  // cannot be used to hijack a live session.
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash  TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at  INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS role_permissions (
    role        TEXT PRIMARY KEY,
    pages       TEXT NOT NULL DEFAULT '[]',   -- JSON array of page ids
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS flavours (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL UNIQUE,
    code        TEXT NOT NULL UNIQUE,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    active      INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  // Website-owned product content. The POS remains the authority for the base
  // item, price and physical stock; these fields never write back to SQL Server.
  `CREATE TABLE IF NOT EXISTS website_products (
    item_code        TEXT PRIMARY KEY,
    title            TEXT,
    brand            TEXT,
    category         TEXT CHECK (category IS NULL OR category IN ('Protein','Creatine','Pre-Workouts','Fat Burners','Recovery','Accessories')),
    description      TEXT,
    status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','archived')),
    updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS product_merchandising (
    item_code        TEXT PRIMARY KEY,
    image_url        TEXT,
    benefits         TEXT,
    ingredients      TEXT,
    usage            TEXT,
    warnings         TEXT,
    updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  // Size/weight belongs to the website catalogue because VinSim does not carry
  // it. `code` becomes the stable SKU segment (for example 2LB or 500G).
  `CREATE TABLE IF NOT EXISTS product_sizes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    item_code   TEXT NOT NULL,
    label       TEXT NOT NULL,
    value       REAL,
    unit        TEXT NOT NULL CHECK (unit IN ('g','kg','lb','ml','L','capsules','tablets','servings','pieces','unit')),
    code        TEXT NOT NULL,
    active      INTEGER NOT NULL DEFAULT 1,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (item_code, code)
  )`,
  'CREATE INDEX IF NOT EXISTS product_sizes_item_idx ON product_sizes (item_code, sort_order)',
  // One row per (POS product x flavour x location); see catalog.js.
  `CREATE TABLE IF NOT EXISTS product_variants (
    item_code       TEXT NOT NULL,
    flavour_id      INTEGER NOT NULL REFERENCES flavours(id) ON DELETE RESTRICT,
    location        TEXT NOT NULL CHECK (location IN ('HCM','One_Galle_Face','Hill_Street','Gym_Store')),
    qty             INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
    price           REAL CHECK (price IS NULL OR price >= 0),
    visible_on_web  INTEGER NOT NULL DEFAULT 1,
    active          INTEGER NOT NULL DEFAULT 1,
    image_url       TEXT,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (item_code, flavour_id, location)
  )`,
  'CREATE INDEX IF NOT EXISTS product_variants_location_idx ON product_variants (location, qty)',
  // ---- Product Studio (Shopify-style editor) --------------------------------
  // The Studio reuses website_products + product_merchandising for the shared
  // product content (title/brand/category/description + benefits/ingredients/
  // usage/warnings + the cover image_url). These three tables hold what the
  // Studio adds on top: the editor configuration, the uploaded photo gallery,
  // and the sellable Options (flavour x weight). They write ONLY to the app
  // database - never to the POS - exactly like product_variants above.
  `CREATE TABLE IF NOT EXISTS product_studio (
    item_code        TEXT PRIMARY KEY,
    variant_type     TEXT NOT NULL DEFAULT 'flavour' CHECK (variant_type IN ('flavour','weight','both')),
    flavour_options  TEXT NOT NULL DEFAULT '[]',   -- JSON array of flavour names the product sells
    weight_options   TEXT NOT NULL DEFAULT '[]',   -- JSON array of weight labels the product sells
    cover_image_id   TEXT,                         -- product_images.id chosen as the cover
    updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  // One row per uploaded photo. `url` is the public Vercel Blob URL; `pathname`
  // is kept so a photo can be deleted from Blob later. `scope` + flavour/weight
  // drive the storefront fallback (exact combo -> flavour -> weight -> cover).
  `CREATE TABLE IF NOT EXISTS product_images (
    id          TEXT PRIMARY KEY,
    item_code   TEXT NOT NULL,
    url         TEXT NOT NULL,
    pathname    TEXT,
    name        TEXT,
    scope       TEXT NOT NULL DEFAULT 'cover' CHECK (scope IN ('cover','flavour','weight','combo')),
    flavour     TEXT,
    weight      TEXT,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  'CREATE INDEX IF NOT EXISTS product_images_item_idx ON product_images (item_code, sort_order)',
  // The sellable Options. Each is a (flavour, weight) the staff said they sell,
  // with its own stock allocation, optional price override (null = POS price),
  // chosen photo (null = auto fallback) and web visibility. qty here is the
  // Studio's total allocation; the per-location split that orders reserve
  // against stays in product_variants and is reconciled in the order build.
  `CREATE TABLE IF NOT EXISTS product_studio_options (
    id          TEXT PRIMARY KEY,
    item_code   TEXT NOT NULL,
    flavour     TEXT NOT NULL DEFAULT '',
    weight      TEXT NOT NULL DEFAULT '',
    sku         TEXT,
    qty         INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
    price       REAL CHECK (price IS NULL OR price >= 0),
    image_id    TEXT,
    visible     INTEGER NOT NULL DEFAULT 1,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (item_code, flavour, weight)
  )`,
  'CREATE INDEX IF NOT EXISTS product_studio_options_item_idx ON product_studio_options (item_code, sort_order)',
  // ---- Normalised catalogue (migration steps 1-3) ---------------------------
  // Shared vocabularies. Before these existed the same four locations, six
  // categories and ten units were hardcoded in seven places (two CHECK
  // constraints, catalog.js, product-studio.js and three frontend files), so
  // adding a shop meant editing a constraint. They are seeded from LOOKUP_SEED
  // below and are the only authority from here on.
  `CREATE TABLE IF NOT EXISTS locations (
    code        TEXT PRIMARY KEY,              -- dbo.Stock column name, exactly
    name        TEXT NOT NULL,                 -- 'One Galle Face'
    colour      TEXT,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    active      INTEGER NOT NULL DEFAULT 1,
    -- Which shop fulfils website orders. The Studio has no location picker, so
    -- the stock it allocates lands here. A fact about the business, kept in the
    -- data rather than hardcoded in whichever module happens to need it.
    web_default INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS categories (
    slug        TEXT PRIMARY KEY,              -- 'pre-workouts', matches the storefront
    name        TEXT NOT NULL UNIQUE,          -- 'Pre-Workouts', what the POS/admin shows
    sort_order  INTEGER NOT NULL DEFAULT 0,
    active      INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS units (
    code        TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    sort_order  INTEGER NOT NULL DEFAULT 0
  )`,
  // One row per product, replacing the 1:1 split across website_products +
  // product_merchandising + product_studio. Those three are left in place until
  // step 5 repoints the storefront and order readers; normalise-catalogue.mjs
  // keeps this table in sync with them in the meantime.
  `CREATE TABLE IF NOT EXISTS products (
    item_code      TEXT PRIMARY KEY,           -- POS Stock.itcode, trimmed. No FK: the parent lives in VinSim.
    title          TEXT,
    brand          TEXT,
    category_slug  TEXT REFERENCES categories(slug),
    description    TEXT,
    benefits       TEXT,
    ingredients    TEXT,
    usage          TEXT,
    warnings       TEXT,
    image_url      TEXT,                       -- cover photo URL
    cover_image_id TEXT,                       -- product_images.id, when the cover is an uploaded photo
    variant_type   TEXT NOT NULL DEFAULT 'flavour' CHECK (variant_type IN ('flavour','weight','both')),
    status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','archived')),
    created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  // The single sellable-option identity, replacing both product_variants
  // (flavour x location, no weight) and the old text-keyed Studio options
  // (now product_studio_options). A surrogate id so option_stock and, later,
  // order lines can reference it -- and so rows are upserted, never
  // deleted-and-reinserted the way the Studio does today.
  `CREATE TABLE IF NOT EXISTS product_options (
    id          TEXT PRIMARY KEY,
    item_code   TEXT NOT NULL,
    flavour_id  INTEGER REFERENCES flavours(id) ON DELETE RESTRICT,
    size_id     INTEGER REFERENCES product_sizes(id) ON DELETE RESTRICT,
    sku         TEXT,
    price       REAL CHECK (price IS NULL OR price >= 0),   -- NULL = inherit the POS price
    -- The discounted price. NULL = not on sale. It is only honoured when it is
    -- below price, so lowering price below a forgotten sale ends the sale
    -- instead of quietly raising what the shopper pays.
    sale_price  REAL CHECK (sale_price IS NULL OR sale_price >= 0),
    image_id    TEXT,
    visible     INTEGER NOT NULL DEFAULT 1,
    active      INTEGER NOT NULL DEFAULT 1,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  // A plain UNIQUE(item_code, flavour_id, size_id) would NOT work: SQLite treats
  // NULLs as distinct, so a flavour-only product could take the same identity
  // twice. COALESCE gives every option exactly one identity.
  `CREATE UNIQUE INDEX IF NOT EXISTS product_options_identity_idx
     ON product_options (item_code, COALESCE(flavour_id, -1), COALESCE(size_id, -1))`,
  'CREATE INDEX IF NOT EXISTS product_options_item_idx ON product_options (item_code, sort_order)',
  // Stock at one grain, in one place. product_variants holds this per
  // (item, flavour, location) and the Studio held a separate location-less
  // total; both collapse into this.
  `CREATE TABLE IF NOT EXISTS option_stock (
    option_id   TEXT NOT NULL REFERENCES product_options(id) ON DELETE CASCADE,
    location    TEXT NOT NULL REFERENCES locations(code),
    qty         INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (option_id, location)
  )`,
  'CREATE INDEX IF NOT EXISTS option_stock_location_idx ON option_stock (location, qty)',
  `CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
    phone TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS customer_sessions (
    token_hash TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, order_number TEXT NOT NULL UNIQUE, customer_id TEXT NOT NULL REFERENCES customers(id),
    status TEXT NOT NULL DEFAULT 'pending_payment', payment_method TEXT NOT NULL,
    payment_reference TEXT, subtotal REAL NOT NULL, delivery_fee REAL NOT NULL DEFAULT 0, total REAL NOT NULL,
    delivery_name TEXT NOT NULL, delivery_phone TEXT NOT NULL, delivery_address TEXT NOT NULL,
    delivery_city TEXT NOT NULL, notes TEXT,
    -- When the customer ticked the Terms & Refund Policy box at checkout. Kept
    -- because a payment dispute turns on whether the terms were accepted, and
    -- "the form required it" is not evidence months later.
    terms_accepted_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    item_code TEXT NOT NULL, title TEXT NOT NULL, size_id INTEGER, size_label TEXT,
    flavour_id INTEGER, flavour_name TEXT, quantity INTEGER NOT NULL CHECK(quantity > 0),
    unit_price REAL NOT NULL, line_total REAL NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS order_reservations (
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, item_code TEXT NOT NULL,
    flavour_id INTEGER NOT NULL, location TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity > 0),
    PRIMARY KEY(order_id,item_code,flavour_id,location)
  )`,
  'CREATE INDEX IF NOT EXISTS orders_customer_idx ON orders (customer_id, created_at DESC)',
];

// Created once per process (one round trip); every query waits for it. A
// failure (database unreachable) is not cached, so the next request retries.
// The starting rows for the three vocabulary tables, taken from the constants
// they replace. INSERT OR IGNORE, so editing a name or adding a shop in the
// database sticks: this seeds, it does not overwrite.
const LOOKUP_SEED = [
  ...[
    ['HCM', 'HCM', '#3b82f6', 1],
    ['One_Galle_Face', 'One Galle Face', '#e5e7eb', 2],
    ['Hill_Street', 'Hill Street', null, 3],
    ['Gym_Store', 'Gym Store', null, 4],
  ].map(([code, name, colour, sort]) => ({
    sql: 'INSERT OR IGNORE INTO locations (code, name, colour, sort_order) VALUES (?, ?, ?, ?)',
    args: [code, name, colour, sort],
  })),
  ...[
    ['protein', 'Protein', 1], ['creatine', 'Creatine', 2], ['pre-workouts', 'Pre-Workouts', 3],
    ['fat-burners', 'Fat Burners', 4], ['recovery', 'Recovery', 5], ['accessories', 'Accessories', 6],
  ].map(([slug, name, sort]) => ({
    sql: 'INSERT OR IGNORE INTO categories (slug, name, sort_order) VALUES (?, ?, ?)',
    args: [slug, name, sort],
  })),
  ...[
    ['g', 'grams'], ['kg', 'kilograms'], ['lb', 'pounds'], ['ml', 'millilitres'], ['L', 'litres'],
    ['capsules', 'capsules'], ['tablets', 'tablets'], ['servings', 'servings'],
    ['pieces', 'pieces'], ['unit', 'unit'],
  ].map(([code, name], index) => ({
    sql: 'INSERT OR IGNORE INTO units (code, name, sort_order) VALUES (?, ?, ?)',
    args: [code, name, index + 1],
  })),
];

// CREATE TABLE IF NOT EXISTS does nothing to a table that already exists, so a
// column added later needs an explicit ALTER. Each entry is applied only when
// the column is genuinely missing, which makes this safe to run on every boot.
const ADD_COLUMNS = [
  ['locations', 'web_default', 'INTEGER NOT NULL DEFAULT 0'],
  // CHECK constraints can't be added by ALTER TABLE; the app validates this one.
  ['product_options', 'sale_price', 'REAL'],
  ['orders', 'terms_accepted_at', 'TEXT'],
];

async function addMissingColumns() {
  for (const [table, column, definition] of ADD_COLUMNS) {
    const info = await client.execute(`PRAGMA table_info(${table})`);
    const names = info.rows.map((row) => row[info.columns.indexOf('name')]);
    if (names.length && !names.includes(column)) {
      await client.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }
}

let ready;
const init = () => {
  ready ??= client.batch(SCHEMA, 'write')
    .then(() => addMissingColumns())
    .then(() => client.batch(LOOKUP_SEED, 'write'))
    // Exactly one shop fulfils the website. Set only when none is marked yet,
    // so changing it in the database sticks.
    .then(() => client.execute({
      sql: `UPDATE locations SET web_default = 1 WHERE code = ?
            AND NOT EXISTS (SELECT 1 FROM locations WHERE web_default = 1)`,
      args: [process.env.WEB_FULFILMENT_LOCATION || 'HCM'],
    }))
    .catch((error) => { ready = undefined; throw error; });
  return ready;
};

const plain = (result, row) => Object.fromEntries(result.columns.map((name, index) => [name, row[index]]));

async function execute(sql, args) {
  await init();
  return client.execute({ sql, args });
}

/** First matching row as a plain object, or undefined. */
export async function get(sql, ...args) {
  const result = await execute(sql, args);
  return result.rows[0] ? plain(result, result.rows[0]) : undefined;
}

/** Every matching row as plain objects. */
export async function all(sql, ...args) {
  const result = await execute(sql, args);
  return result.rows.map((row) => plain(result, row));
}

/** A write. Returns how many rows changed and the id of an inserted row. */
export async function run(sql, ...args) {
  const result = await execute(sql, args);
  return { changes: result.rowsAffected, lastInsertRowid: result.lastInsertRowid === undefined ? undefined : Number(result.lastInsertRowid) };
}

/** Execute a group of writes atomically. */
export async function batch(statements) {
  await init();
  return client.batch(statements.map(({ sql, args = [] }) => ({ sql, args })), 'write');
}

// SQLite has no boolean type; turn these 0/1 columns back into true/false for JSON.
const BOOLEAN_COLUMNS = ['active', 'visible_on_web', 'visible', 'suspended', 'must_change_password'];
export function toRow(row) {
  if (!row) return row;
  const out = { ...row };
  for (const key of BOOLEAN_COLUMNS) if (key in out) out[key] = Boolean(out[key]);
  return out;
}

export const now = () => new Date().toISOString();

/* ------------------------------------------------------------------ lookups */
// locations / categories / units are read on nearly every catalogue request but
// change about once a year, so they are cached briefly rather than re-queried.
// TTL instead of a permanent cache: editing a row in the database takes effect
// within a minute without a redeploy.
const LOOKUP_TTL_MS = 60_000;
let lookupCache = { at: 0, value: null };

export async function lookups() {
  if (lookupCache.value && Date.now() - lookupCache.at < LOOKUP_TTL_MS) return lookupCache.value;
  const [locations, categories, units] = await Promise.all([
    all('SELECT code, name, colour, sort_order, active, web_default FROM locations ORDER BY sort_order, code'),
    all('SELECT slug, name, sort_order, active FROM categories ORDER BY sort_order, name'),
    all('SELECT code, name FROM units ORDER BY sort_order, code'),
  ]);
  const value = {
    locations: locations.map(toRow),
    categories: categories.map(toRow),
    units,
    locationCodes: locations.filter((l) => l.active).map((l) => l.code),
    // The shop website stock is allocated to; falls back to the first active one.
    webLocation: (locations.find((l) => l.web_default) ?? locations.find((l) => l.active))?.code ?? null,
    categoryNames: categories.filter((c) => c.active).map((c) => c.name),
    unitCodes: units.map((u) => u.code),
    slugByCategory: new Map(categories.map((c) => [c.name, c.slug])),
    categoryBySlug: new Map(categories.map((c) => [c.slug, c.name])),
  };
  lookupCache = { at: Date.now(), value };
  return value;
}

/** Drop the cache after a write to a lookup table. */
export const invalidateLookups = () => { lookupCache = { at: 0, value: null }; };
