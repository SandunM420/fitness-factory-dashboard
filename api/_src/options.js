/**
 * Sellable options — the normalised replacement for product_variants.
 *
 * An option is one thing a customer can buy: a product in a given flavour
 * and/or weight. Its identity is (item_code, flavour_id, size_id); its stock
 * lives in option_stock, one row per location. Everything that used to read or
 * write product_variants goes through here.
 *
 * ONE DELIBERATE BEHAVIOUR CHANGE: price, web visibility and active were
 * previously stored per (product, flavour, LOCATION), so the same flavour could
 * carry a different price in two shops. They now belong to the option, which is
 * what the business actually means -- a flavour is not a different product in
 * another shop. Only quantity stays per location.
 */
import { all, batch, get, run, toRow, now } from './store.js';

/** Stable, readable id. Must match the scheme normalise-catalogue.mjs backfilled with. */
export const optionId = (itemCode, flavourId, sizeId) => {
  let id = String(itemCode);
  if (flavourId) id += `~f${flavourId}`;
  if (sizeId) id += `~s${sizeId}`;
  return id;
};

const SELECT_OPTIONS = `
  SELECT o.id, o.item_code, o.flavour_id, o.size_id, o.sku, o.price, o.sale_price, o.image_id,
         o.visible, o.active, o.sort_order, o.updated_at,
         f.name AS flavour_name, f.code AS flavour_code,
         z.label AS size_label, z.code AS size_code
  FROM product_options o
  LEFT JOIN flavours f ON f.id = o.flavour_id
  LEFT JOIN product_sizes z ON z.id = o.size_id`;

/**
 * Options with their per-location stock folded in.
 * Pass item codes to limit it; omit for the whole catalogue.
 */
export async function loadOptions(itemCodes) {
  const limited = Array.isArray(itemCodes) && itemCodes.length;
  const placeholders = limited ? itemCodes.map(() => '?').join(',') : '';
  const [options, stock] = await Promise.all([
    all(limited ? `${SELECT_OPTIONS} WHERE o.item_code IN (${placeholders}) ORDER BY o.item_code, o.sort_order`
      : `${SELECT_OPTIONS} ORDER BY o.item_code, o.sort_order`, ...(limited ? itemCodes : [])),
    all(limited
      ? `SELECT s.* FROM option_stock s JOIN product_options o ON o.id = s.option_id
         WHERE o.item_code IN (${placeholders})`
      : 'SELECT * FROM option_stock', ...(limited ? itemCodes : [])),
  ]);
  const byOption = new Map();
  for (const row of stock) {
    if (!byOption.has(row.option_id)) byOption.set(row.option_id, {});
    byOption.get(row.option_id)[row.location] = row.qty;
  }
  return options.map(toRow).map((o) => ({ ...o, stock: byOption.get(o.id) ?? {} }));
}

/**
 * The shape the admin pages have always consumed: one entry per
 * (option x location). Keeps `key`, `variantCode` and the rest identical so the
 * existing grids keep working, and adds `optionId` for the new write paths.
 */
export function asVariantRows(option, productPrice) {
  return Object.entries(option.stock).map(([location, qty]) => ({
    key: `${option.item_code}|${option.flavour_id}|${location}`,
    optionId: option.id,
    itemCode: option.item_code,
    flavourId: option.flavour_id,
    flavour: option.flavour_name ?? 'Unknown',
    sizeId: option.size_id,
    sizeLabel: option.size_label ?? null,
    variantCode: option.sku ?? option.item_code,
    location,
    qty,
    price: option.price,
    salePrice: option.sale_price,
    effectivePrice: sellingPrice(option, productPrice),
    visibleOnWeb: option.visible,
    active: option.active,
  }));
}

/** One option row by its parts, or undefined. */
export const findOption = async (itemCode, flavourId, sizeId = null) =>
  toRow(await get('SELECT * FROM product_options WHERE id = ?', optionId(itemCode, flavourId, sizeId)));

/** Quantity held at one location, 0 when there is no row. */
export const stockAt = async (id, location) =>
  (await get('SELECT qty FROM option_stock WHERE option_id = ? AND location = ?', id, location))?.qty ?? 0;

/**
 * Create or update an option and set its quantity at ONE location. Other
 * locations are untouched, so editing HCM never disturbs One Galle Face.
 */
export async function upsertOption({ itemCode, flavourId, sizeId = null, location, qty, price, visible, active, sortOrder, sku }) {
  const id = optionId(itemCode, flavourId, sizeId);
  const ts = now();
  const statements = [{
    sql: `INSERT INTO product_options (id, item_code, flavour_id, size_id, sku, price, visible, active, sort_order, updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT (id) DO UPDATE SET
            sku = COALESCE(excluded.sku, product_options.sku),
            price = excluded.price, visible = excluded.visible, active = excluded.active,
            sort_order = excluded.sort_order, updated_at = excluded.updated_at`,
    args: [id, itemCode, flavourId ?? null, sizeId, sku ?? null, price ?? null,
      visible ? 1 : 0, active === undefined ? 1 : (active ? 1 : 0), sortOrder ?? 0, ts],
  }];
  if (location !== undefined && qty !== undefined) {
    statements.push({
      sql: `INSERT INTO option_stock (option_id, location, qty, updated_at) VALUES (?,?,?,?)
            ON CONFLICT (option_id, location) DO UPDATE SET qty = excluded.qty, updated_at = excluded.updated_at`,
      args: [id, location, qty, ts],
    });
  }
  await batch(statements);
  return id;
}

/**
 * Remove one location's stock. The option itself is deleted only when no
 * location holds it any more, so dropping a flavour from one shop does not
 * delete it everywhere.
 */
export async function removeOptionStock(itemCode, flavourId, location, sizeId = null) {
  const id = optionId(itemCode, flavourId, sizeId);
  await run('DELETE FROM option_stock WHERE option_id = ? AND location = ?', id, location);
  const { n } = await get('SELECT COUNT(*) AS n FROM option_stock WHERE option_id = ?', id);
  if (!n) await run('DELETE FROM product_options WHERE id = ?', id);
  return { optionRemoved: !n };
}

/** How many options use a flavour — the flavour delete guard. */
export const countOptionsUsingFlavour = async (flavourId) =>
  (await get('SELECT COUNT(*) AS count FROM product_options WHERE flavour_id = ?', flavourId)).count;

/* ------------------------------------------- vocabulary resolution (Studio) */
// The Studio lets staff type a flavour or a weight as free text. Those strings
// used to be stored as-is on every option, which is what let the same flavour
// exist under three spellings. They are now resolved to a flavours / product_sizes
// row -- created on first use -- so the text is stored exactly once.

const codeFrom = (text, max) => String(text).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, max) || 'X';

/** flavour name -> flavours.id, creating the flavour when it is new. */
export async function resolveFlavourId(name) {
  const clean = String(name ?? '').trim();
  if (!clean) return null;
  const existing = await get('SELECT id FROM flavours WHERE name = ? COLLATE NOCASE', clean);
  if (existing) return existing.id;

  // Codes must be unique and are permanent once a sub-product is built on them.
  let code = codeFrom(clean, 10);
  for (let suffix = 2; await get('SELECT 1 AS taken FROM flavours WHERE code = ?', code); suffix += 1) {
    code = `${codeFrom(clean, 8)}${suffix}`;
  }
  const { lastInsertRowid } = await run(
    'INSERT INTO flavours (name, code, sort_order) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM flavours))',
    clean, code);
  return lastInsertRowid;
}

/** weight label -> product_sizes.id for that product, creating it when new. */
export async function resolveSizeId(itemCode, label) {
  const clean = String(label ?? '').trim();
  if (!clean) return null;
  const existing = await get('SELECT id FROM product_sizes WHERE item_code = ? AND label = ? COLLATE NOCASE', itemCode, clean);
  if (existing) return existing.id;

  // "2 lb" -> value 2, unit lb. Anything we cannot read keeps unit 'unit', which
  // is a real row in `units`; the manager can correct it on the catalogue tab.
  const match = clean.match(/^\s*([\d.]+)\s*([a-zA-Z]+)/);
  const known = new Set((await all('SELECT code FROM units')).map((u) => u.code));
  const value = match && Number.isFinite(Number(match[1])) ? Number(match[1]) : null;
  const unit = match && known.has(match[2]) ? match[2] : 'unit';

  let code = codeFrom(clean, 16);
  for (let suffix = 2; await get('SELECT 1 AS taken FROM product_sizes WHERE item_code = ? AND code = ?', itemCode, code); suffix += 1) {
    code = `${codeFrom(clean, 14)}${suffix}`;
  }
  const { lastInsertRowid } = await run(
    'INSERT INTO product_sizes (item_code, label, value, unit, code, sort_order) VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM product_sizes WHERE item_code = ?))',
    itemCode, clean, value, unit, code, itemCode);
  return lastInsertRowid;
}

/* ------------------------------------------------------------------ pricing */

// An option is on sale when sale_price is set AND below price. Anything else —
// no sale price, a sale price at or above the normal price, a normal price that
// has since been cut below it — is simply not a discount, so the shopper is
// never shown a crossed-out price that isn't a saving. Every price the shop
// quotes and every price an order charges comes from here, so the badge in the
// shop and the money taken at checkout can never disagree.
// Number(null) and Number('') are both 0, so an unset price would read as free
// and an unset sale price as a 100% discount. Everything here goes through this.
const amount = (raw) => {
  if (raw === null || raw === undefined || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
};

export function regularPrice(option, productPrice = null) {
  return amount(option?.price) ?? amount(productPrice);
}

export function saleOf(option, productPrice = null) {
  const regular = regularPrice(option, productPrice);
  const sale = amount(option?.sale_price ?? option?.salePrice);
  if (regular == null || sale == null || sale >= regular) return null;
  return { regular, sale, percentOff: Math.round(((regular - sale) / regular) * 100) };
}

// What the shopper actually pays.
export function sellingPrice(option, productPrice = null) {
  const discount = saleOf(option, productPrice);
  return discount ? discount.sale : regularPrice(option, productPrice);
}
