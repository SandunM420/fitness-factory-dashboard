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
  `CREATE TABLE IF NOT EXISTS product_options (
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
  'CREATE INDEX IF NOT EXISTS product_options_item_idx ON product_options (item_code, sort_order)',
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
    delivery_city TEXT NOT NULL, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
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
let ready;
const init = () => {
  ready ??= client.batch(SCHEMA, 'write').catch((error) => { ready = undefined; throw error; });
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
