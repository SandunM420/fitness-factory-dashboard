/**
 * Normalise the catalogue — migration steps 1-3.
 *
 * Builds the normalised tables from the legacy ones. Safe to re-run: it only
 * fills in rows that are MISSING and never overwrites one that already exists.
 *
 * That matters now that step 4 has landed. products / product_options /
 * option_stock are the live tables the app reads and writes; website_products,
 * product_merchandising and product_variants are frozen history that no longer
 * receives writes. If this script still overwrote on conflict, re-running it
 * would quietly revert live stock and content to their pre-migration values.
 *
 *   node scripts/normalise-catalogue.mjs                 # dry run, local api/data/app.db
 *   node scripts/normalise-catalogue.mjs --apply         # write
 *   cd api && node --env-file=.env ../scripts/normalise-catalogue.mjs --apply   # against Turso
 *
 * What it does:
 *   1. Pre-flight: frees the `product_options` name by renaming the legacy,
 *      empty Studio table to `product_studio_options` (refuses if it has rows).
 *   2. products        <- website_products + product_merchandising + product_studio
 *   3. product_options <- product_variants collapsed to (item_code, flavour)
 *      option_stock    <- the per-location quantities of those variants
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const applying = process.argv.includes('--apply');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The dependency lives in api/node_modules, not the repo root, so resolve it
// from there - the same place api/_src/store.js gets it from.
const { createClient } = createRequire(path.join(root, 'api', 'package.json'))('@libsql/client');

function connect() {
  if (process.env.TURSO_DATABASE_URL) {
    return { client: createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN }), where: 'Turso (remote)' };
  }
  const file = process.env.APP_DB_PATH || path.join(root, 'api', 'data', 'app.db');
  return { client: createClient({ url: pathToFileURL(file).href }), where: file };
}

const { client, where } = connect();
const rows = async (sql, args = []) => {
  const r = await client.execute({ sql, args });
  return r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])));
};
const one = async (sql, args = []) => (await rows(sql, args))[0];
const tableExists = async (name) =>
  Boolean(await one("SELECT 1 AS yes FROM sqlite_master WHERE type='table' AND name=?", [name]));
const columnsOf = async (name) => (await rows(`PRAGMA table_info(${name})`)).map((c) => c.name);

const plan = [];
const say = (line) => console.log(line);

/* ------------------------------------------------- 1. pre-flight: free the name */
// The old Studio options table is keyed on free text (flavour, weight) and is
// empty in every environment. Renaming it lets the normalised model take the
// `product_options` name; product-studio.js already points at the new name.
async function preflight() {
  if (!(await tableExists('product_options'))) return;
  const cols = await columnsOf('product_options');
  const isLegacy = cols.includes('flavour') && cols.includes('weight') && !cols.includes('flavour_id');
  if (!isLegacy) return;                       // already the normalised shape

  const { n } = await one('SELECT COUNT(*) AS n FROM product_options');
  if (n > 0) {
    throw new Error(
      `product_options still has the legacy text-keyed shape and holds ${n} row(s).\n`
      + '  Migrating those is not automated because the Studio has never been used in production.\n'
      + '  Export them, empty the table, and re-run.',
    );
  }
  if (await tableExists('product_studio_options')) {
    // store.js created the new empty one on boot; drop the legacy duplicate.
    plan.push({ note: 'drop legacy empty product_options (product_studio_options already exists)',
      statements: ['DROP INDEX IF EXISTS product_options_item_idx', 'DROP TABLE product_options'] });
  } else {
    plan.push({ note: 'rename legacy empty product_options -> product_studio_options',
      statements: ['DROP INDEX IF EXISTS product_options_item_idx',
                   'ALTER TABLE product_options RENAME TO product_studio_options'] });
  }
}

/* ------------------------------------------------------------- 2. products */
async function buildProducts() {
  const website = await rows('SELECT * FROM website_products');
  const merch = new Map((await rows('SELECT * FROM product_merchandising')).map((m) => [m.item_code, m]));
  const studio = (await tableExists('product_studio'))
    ? new Map((await rows('SELECT * FROM product_studio')).map((p) => [p.item_code, p]))
    : new Map();
  const categorySlug = (await tableExists('categories'))
    ? new Map((await rows('SELECT slug, name FROM categories')).map((c) => [c.name, c.slug]))
    // Dry run on a database that has not booted the new schema yet: fall back to
    // the same seed LOOKUP_SEED uses, so the plan still reports real numbers.
    : new Map([['Protein', 'protein'], ['Creatine', 'creatine'], ['Pre-Workouts', 'pre-workouts'],
      ['Fat Burners', 'fat-burners'], ['Recovery', 'recovery'], ['Accessories', 'accessories']]);

  // An item can have flavour rows without ever being given website content.
  // It still needs a products row, or its options would have no parent.
  const orphans = await rows(`SELECT DISTINCT v.item_code FROM product_variants v
    LEFT JOIN website_products w ON w.item_code = v.item_code WHERE w.item_code IS NULL`);

  const statements = [];
  const unknownCategories = new Set();

  for (const w of website) {
    const m = merch.get(w.item_code) ?? {};
    const s = studio.get(w.item_code) ?? {};
    let slug = null;
    if (w.category) {
      slug = categorySlug.get(w.category) ?? null;
      if (!slug) unknownCategories.add(w.category);
    }
    statements.push({
      sql: `INSERT INTO products (item_code, title, brand, category_slug, description, benefits,
              ingredients, usage, warnings, image_url, cover_image_id, variant_type, status, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT (item_code) DO NOTHING`,
      args: [w.item_code, w.title, w.brand, slug, w.description, m.benefits ?? null,
        m.ingredients ?? null, m.usage ?? null, m.warnings ?? null, m.image_url ?? null,
        s.cover_image_id ?? null, s.variant_type ?? 'flavour', w.status ?? 'draft',
        w.updated_at ?? new Date().toISOString()],
    });
  }
  for (const { item_code } of orphans) {
    statements.push({
      sql: `INSERT INTO products (item_code, status) VALUES (?, 'draft')
            ON CONFLICT (item_code) DO NOTHING`,
      args: [item_code],
    });
  }
  if (unknownCategories.size) {
    say(`  ! category with no row in categories, left null: ${[...unknownCategories].join(', ')}`);
  }
  plan.push({ note: `products: ${website.length} from website_products + ${orphans.length} variant-only item(s)`, statements });
}

/* ------------------------------------- 3. product_options + option_stock */
async function buildOptions() {
  const variants = await rows('SELECT * FROM product_variants');
  const flavours = new Map((await rows('SELECT id, code, name FROM flavours')).map((f) => [f.id, f]));
  const knownLocations = (await tableExists('locations'))
    ? new Set((await rows('SELECT code FROM locations')).map((l) => l.code))
    : new Set(['HCM', 'One_Galle_Face', 'Hill_Street', 'Gym_Store']);

  // One option per (item_code, flavour). These variants carry no weight, so
  // size_id stays null; the per-location quantities become option_stock rows.
  const byOption = new Map();
  const unknownLocations = new Set();
  for (const v of variants) {
    if (!knownLocations.has(v.location)) unknownLocations.add(v.location);
    const id = `${v.item_code}~f${v.flavour_id}`;
    const existing = byOption.get(id);
    if (existing) {
      // Verified absent in production, but a later run could hit it. First
      // location wins for the shared fields; the quantities are kept separate.
      if (existing.price !== v.price || existing.visible !== v.visible_on_web) {
        say(`  ! ${id}: price/visibility differs between locations; keeping the first and flagging`);
      }
      existing.stock.push([v.location, v.qty]);
      continue;
    }
    byOption.set(id, {
      id,
      item_code: v.item_code,
      flavour_id: v.flavour_id,
      sku: flavours.has(v.flavour_id) ? `${v.item_code}-${flavours.get(v.flavour_id).code}` : v.item_code,
      price: v.price,
      image_id: null,
      visible: v.visible_on_web,
      active: v.active,
      sort_order: v.sort_order ?? 0,
      updated_at: v.updated_at ?? new Date().toISOString(),
      stock: [[v.location, v.qty]],
    });
  }
  if (unknownLocations.size) {
    throw new Error(`product_variants reference locations not in the locations table: ${[...unknownLocations].join(', ')}`);
  }

  const statements = [];
  let stockRows = 0;
  for (const o of byOption.values()) {
    statements.push({
      sql: `INSERT INTO product_options (id, item_code, flavour_id, size_id, sku, price, image_id,
              visible, active, sort_order, updated_at)
            VALUES (?,?,?,NULL,?,?,?,?,?,?,?)
            ON CONFLICT (id) DO NOTHING`,
      args: [o.id, o.item_code, o.flavour_id, o.sku, o.price, o.image_id, o.visible, o.active, o.sort_order, o.updated_at],
    });
    for (const [location, qty] of o.stock) {
      stockRows += 1;
      statements.push({
        sql: `INSERT INTO option_stock (option_id, location, qty, updated_at) VALUES (?,?,?,?)
              ON CONFLICT (option_id, location) DO NOTHING`,
        args: [o.id, location, qty, o.updated_at],
      });
    }
  }
  plan.push({ note: `product_options: ${byOption.size} from ${variants.length} variant row(s); option_stock: ${stockRows}`, statements });
}

/* ----------------------------------------------------------------- verify */
async function verify() {
  const check = async (label, sql) => say(`  ${label}: ${Object.values(await one(sql))[0]}`);
  say('\nAfter:');
  await check('products                ', 'SELECT COUNT(*) FROM products');
  await check('product_options         ', 'SELECT COUNT(*) FROM product_options');
  await check('option_stock            ', 'SELECT COUNT(*) FROM option_stock');
  await check('options w/o products row', 'SELECT COUNT(*) FROM product_options o LEFT JOIN products p ON p.item_code=o.item_code WHERE p.item_code IS NULL');
  await check('options w/o flavour row ', 'SELECT COUNT(*) FROM product_options o LEFT JOIN flavours f ON f.id=o.flavour_id WHERE o.flavour_id IS NOT NULL AND f.id IS NULL');
  await check('stock qty vs variant qty', 'SELECT (SELECT COALESCE(SUM(qty),0) FROM option_stock) - (SELECT COALESCE(SUM(qty),0) FROM product_variants)');
}

/* ------------------------------------------------------------------- main */
try {
  say(`Database: ${where}`);
  await preflight();

  // The pre-flight statements have to run before the schema does: while the
  // legacy table still holds the `product_options` name, creating the
  // normalised index on it fails. On --apply we run them now; on a dry run we
  // skip the schema entirely and compute the plan from the fallbacks above.
  const blocked = plan.length > 0;
  if (applying && blocked) {
    const [step] = plan.splice(0, 1);
    await client.batch(step.statements.map((sql) => ({ sql, args: [] })), 'write');
    say(`  done: ${step.note}`);
  }
  if (applying || !blocked) {
    // Importing store.js runs the schema, creating the normalised tables and
    // seeding locations / categories / units.
    const store = await import('../api/_src/store.js');
    await store.lookups();
  } else {
    say('  (dry run: schema not created, legacy product_options still holds the name)');
  }
  await buildProducts();
  await buildOptions();

  const total = plan.reduce((n, step) => n + step.statements.length, 0);
  say('\nPlan:');
  for (const step of plan) say(`  - ${step.note}`);

  if (!applying) {
    // No verify here: in a dry run the pre-flight rename has not happened, so
    // `product_options` may still be the legacy shape and the checks would not
    // describe anything real.
    say(`\nDry run: ${total} statement(s) would run. Pass --apply to write.`);
    process.exit(0);
  }

  for (const step of plan) {
    const statements = step.statements.map((s) => (typeof s === 'string' ? { sql: s, args: [] } : s));
    if (statements.length) await client.batch(statements, 'write');
    say(`  done: ${step.note}`);
  }
  say(`\nApplied ${total} statement(s).`);
  await verify();
  process.exit(0);
} catch (error) {
  console.error(`\nFAILED: ${error.message}`);
  process.exit(1);
}
