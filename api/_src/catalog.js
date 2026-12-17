// Website stock: flavours and per-location variant quantities.
//
// The POS (SQL Server) is read-only and has no concept of flavours, so the
// quantities here live in the app database and are the manager's manual split
// of the POS per-location total. Nothing in this file ever writes to SQL Server.
import { Router } from 'express';
import { getPool, sql } from './db.js';
import { all, get, run, toRow, now, lookups } from './store.js';
import {
  asVariantRows, countOptionsUsingFlavour, findOption, loadOptions,
  removeOptionStock, upsertOption,
} from './options.js';

const router = Router();

// Locations, website categories and size units used to be hardcoded here and in
// six other places. They now come from the locations / categories / units
// tables via lookups(), which is cached, so adding a shop is a row insert.
const PRODUCT_STATUSES = ['draft', 'active', 'archived'];
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

// SQLite constraint failures worth translating into something a manager can act on.
function friendly(error) {
  const message = String(error?.message ?? error);
  if (message.includes('UNIQUE constraint failed') || message.includes('PRIMARY KEY')) return 'That already exists';
  if (message.includes('FOREIGN KEY constraint failed')) return 'That flavour is still used by a product';
  if (message.includes('CHECK constraint failed')) return 'That value is not allowed';
  return message;
}

/** Run a write; on a constraint failure answer 400 with a readable message instead of a 500. */
async function attempt(res, fn) {
  try {
    return await fn();
  } catch (error) {
    res.status(400).json({ error: friendly(error) });
    return undefined;
  }
}

const flavourById = async (id) => toRow(await get('SELECT * FROM flavours WHERE id = ?', id));

const cleanText = (raw, max) => String(raw ?? '').trim().slice(0, max);
const productExists = async (itemCode) => {
  const result = await (await getPool()).request()
    .input('code', sql.VarChar(40), itemCode)
    .query('SELECT TOP 1 1 AS found FROM dbo.Stock WHERE RTRIM(itcode) = @code');
  return Boolean(result.recordset[0]);
};

/* --------------------------------------------------------- website catalogue */

router.patch('/products/:itemCode', wrap(async (req, res) => {
  const itemCode = cleanText(req.params.itemCode, 40);
  if (!itemCode || !(await productExists(itemCode))) return res.status(404).json({ error: 'POS product not found' });

  const title = cleanText(req.body?.title, 160) || null;
  const brand = cleanText(req.body?.brand, 100) || null;
  const description = cleanText(req.body?.description, 4000) || null;
  const imageUrl = cleanText(req.body?.image_url, 1000) || null;
  const benefits = cleanText(req.body?.benefits, 4000) || null;
  const ingredients = cleanText(req.body?.ingredients, 8000) || null;
  const usage = cleanText(req.body?.usage, 4000) || null;
  const warnings = cleanText(req.body?.warnings, 4000) || null;
  const category = req.body?.category ? cleanText(req.body.category, 40) : null;
  const status = cleanText(req.body?.status || 'draft', 20).toLowerCase();
  const { categoryNames } = await lookups();
  if (category && !categoryNames.includes(category)) return res.status(400).json({ error: 'Pick an approved website category' });
  if (!PRODUCT_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid product status' });
  if (imageUrl && !/^https:\/\//i.test(imageUrl) && !imageUrl.startsWith('/')) {
    return res.status(400).json({ error: 'Image must use HTTPS or a local / path' });
  }
  if (status === 'active') {
    if (!title || !brand || !category) return res.status(400).json({ error: 'Active products require a title, brand and website category' });
    const { count } = await get('SELECT COUNT(*) AS count FROM product_sizes WHERE item_code = ? AND active = 1', itemCode);
    if (!count) return res.status(400).json({ error: 'Add at least one active size before publishing this product' });
  }

  const { slugByCategory } = await lookups();
  await run(`
    INSERT INTO products (item_code, title, brand, category_slug, description, benefits, ingredients,
      usage, warnings, image_url, status, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (item_code) DO UPDATE SET
      title = excluded.title, brand = excluded.brand, category_slug = excluded.category_slug,
      description = excluded.description, benefits = excluded.benefits, ingredients = excluded.ingredients,
      usage = excluded.usage, warnings = excluded.warnings, image_url = excluded.image_url,
      status = excluded.status, updated_at = excluded.updated_at`,
  itemCode, title, brand, category ? (slugByCategory.get(category) ?? null) : null, description,
  benefits, ingredients, usage, warnings, imageUrl, status, now());
  // Answer in the shape the editor has always consumed: `category` as its name.
  const saved = toRow(await get(`SELECT p.*, c.name AS category FROM products p
    LEFT JOIN categories c ON c.slug = p.category_slug WHERE p.item_code = ?`, itemCode));
  return res.json({ product: saved });
}));

const sizeById = async (id) => toRow(await get('SELECT * FROM product_sizes WHERE id = ?', id));
const sizeInput = (body, unitCodes) => {
  const label = cleanText(body?.label, 80);
  const code = cleanText(body?.code, 16).toUpperCase();
  const unit = cleanText(body?.unit || 'unit', 20);
  const value = body?.value === '' || body?.value == null ? null : Number(body.value);
  if (!label) return { error: 'Enter a size label' };
  if (!/^[A-Z0-9]{1,16}$/.test(code)) return { error: 'Size code must be 1-16 letters or numbers' };
  if (!unitCodes.includes(unit)) return { error: 'Pick a valid unit' };
  if (value !== null && (!Number.isFinite(value) || value <= 0)) return { error: 'Size value must be greater than zero' };
  return { label, code, unit, value, sort_order: Number(body?.sort_order) || 0 };
};

router.post('/products/:itemCode/sizes', wrap(async (req, res) => {
  const itemCode = cleanText(req.params.itemCode, 40);
  if (!itemCode || !(await productExists(itemCode))) return res.status(404).json({ error: 'POS product not found' });
  const input = sizeInput(req.body, (await lookups()).unitCodes);
  if (input.error) return res.status(400).json({ error: input.error });
  const result = await attempt(res, () => run(`
    INSERT INTO product_sizes (item_code, label, value, unit, code, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)`, itemCode, input.label, input.value, input.unit, input.code, input.sort_order));
  if (!result) return;
  return res.status(201).json({ size: await sizeById(result.lastInsertRowid) });
}));

router.patch('/sizes/:id', wrap(async (req, res) => {
  const current = await sizeById(req.params.id);
  if (!current) return res.status(404).json({ error: 'Size not found' });
  const input = sizeInput({ ...current, ...req.body }, (await lookups()).unitCodes);
  if (input.error) return res.status(400).json({ error: input.error });
  if (input.code !== current.code) return res.status(400).json({ error: 'A size code cannot be changed once created' });
  const active = req.body?.active === undefined ? current.active : Boolean(req.body.active);
  const result = await attempt(res, () => run(`
    UPDATE product_sizes SET label = ?, value = ?, unit = ?, active = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
  input.label, input.value, input.unit, active ? 1 : 0, input.sort_order, now(), req.params.id));
  if (!result) return;
  return res.json({ size: await sizeById(req.params.id) });
}));

router.delete('/sizes/:id', wrap(async (req, res) => {
  const current = await sizeById(req.params.id);
  if (!current) return res.status(404).json({ error: 'Size not found' });
  const product = await get('SELECT status FROM products WHERE item_code = ?', current.item_code);
  if (product?.status === 'active') {
    const { count } = await get('SELECT COUNT(*) AS count FROM product_sizes WHERE item_code = ? AND active = 1', current.item_code);
    if (current.active && count <= 1) return res.status(409).json({ error: 'An active product must keep at least one active size' });
  }
  if (!(await attempt(res, () => run('DELETE FROM product_sizes WHERE id = ?', req.params.id)))) return;
  return res.status(204).end();
}));

/* ------------------------------------------------------------------ flavours */

router.get('/flavours', wrap(async (_req, res) => {
  const flavours = (await all('SELECT * FROM flavours ORDER BY sort_order, name')).map(toRow);
  return res.json({ flavours });
}));

router.post('/flavours', wrap(async (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const code = String(req.body?.code ?? '').trim().toUpperCase();
  if (!name) return res.status(400).json({ error: 'Enter a flavour name' });
  if (!/^[A-Z0-9]{1,10}$/.test(code)) return res.status(400).json({ error: 'Code must be 1-10 letters or numbers' });

  const result = await attempt(res, () => run('INSERT INTO flavours (name, code, sort_order) VALUES (?, ?, ?)',
    name, code, Number(req.body?.sort_order) || 0));
  if (!result) return;
  return res.status(201).json({ flavour: await flavourById(result.lastInsertRowid) });
}));

router.patch('/flavours/:id', wrap(async (req, res) => {
  const current = await flavourById(req.params.id);
  if (!current) return res.status(404).json({ error: 'Flavour not found' });

  const patch = {};
  if (req.body?.name !== undefined) {
    patch.name = String(req.body.name).trim();
    if (!patch.name) return res.status(400).json({ error: 'Enter a flavour name' });
  }
  // The code is deliberately NOT editable. Sub-product codes are built from it
  // (PRT060-CHOC), so changing it would silently rename every sub-product using
  // this flavour - including any already published to the website.
  if (req.body?.code !== undefined && String(req.body.code).trim().toUpperCase() !== current.code) {
    return res.status(400).json({ error: 'A flavour code cannot be changed once created' });
  }
  if (req.body?.active !== undefined) patch.active = req.body.active ? 1 : 0;
  if (req.body?.sort_order !== undefined) patch.sort_order = Number(req.body.sort_order) || 0;
  if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update' });

  // Column names come from the fixed keys above, never from the request.
  const columns = Object.keys(patch);
  const result = await attempt(res, () => run(`UPDATE flavours SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
    ...columns.map((c) => patch[c]), req.params.id));
  if (!result) return;
  return res.json({ flavour: await flavourById(req.params.id) });
}));

// A flavour in use cannot be deleted - the foreign key refuses it, and that is
// deliberate: deleting one would orphan every sub-product built on it. We count
// the users first so the refusal says WHY and what to do instead.
router.delete('/flavours/:id', wrap(async (req, res) => {
  const flavour = await flavourById(req.params.id);
  const count = await countOptionsUsingFlavour(req.params.id);

  if (count > 0) {
    const name = flavour?.name ?? 'That flavour';
    return res.status(409).json({
      error: `${name} is used by ${count} sub-product${count === 1 ? '' : 's'}. `
        + 'Delete those first, or untick Active to hide it from the dropdown without losing them.',
    });
  }

  if (!(await attempt(res, () => run('DELETE FROM flavours WHERE id = ?', req.params.id)))) return;
  return res.status(204).end();
}));

/* ------------------------------------------------------------------ products */

// One row per product per location. The location columns of dbo.Stock are
// discovered by matching sys.columns against dbo.Loca, so a shop added to the
// POS appears here on its own. Column names come from the catalog and go
// through QUOTENAME - never from user input.
const PRODUCTS_SQL = `
  DECLARE @cols nvarchar(max), @sql nvarchar(max);

  -- FOR XML PATH rather than STRING_AGG: the database runs at an older compatibility level.
  SELECT @cols = STUFF((
           SELECT ', (N''' + REPLACE(c.name, '''', '''''') + ''', ISNULL(s.' + QUOTENAME(c.name) + ', 0))'
           FROM sys.columns c
           WHERE c.object_id = OBJECT_ID('dbo.Stock')
             AND EXISTS (SELECT 1 FROM dbo.Loca l WHERE RTRIM(l.LocaName) = c.name)
           ORDER BY c.name
           FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, '');

  IF @cols IS NULL
    SELECT TOP 0 CAST(NULL AS varchar(40)) AS itemCode, CAST(NULL AS varchar(200)) AS itemName,
                 CAST(NULL AS varchar(100)) AS category, CAST(NULL AS float) AS price, CAST(NULL AS float) AS cost,
                 CAST(NULL AS nvarchar(128)) AS location, CAST(NULL AS float) AS qty;
  ELSE
  BEGIN
    SET @sql = N'
      SELECT RTRIM(s.itcode) AS itemCode,
             RTRIM(s.itname) AS itemName,
             COALESCE(NULLIF(RTRIM(s.cdes), ''''), ''Uncategorised'') AS category,
             s.uprice AS price,
             s.cprice AS cost,
             v.location,
             v.qty
      FROM dbo.Stock s
      CROSS APPLY (VALUES ' + @cols + ') v(location, qty)';
    EXEC sp_executesql @sql;
  END`;

/**
 * POS products merged with their flavour rows.
 * `assigned` is what the manager has split into flavours at each location;
 * `unassigned` is POS minus assigned - the number that drives the warning.
 */
router.get('/products', wrap(async (req, res) => {
  // The POS and the app database are independent, so ask both at once.
  // A POS outage must not blank the Products page: the website catalogue lives
  // in our own database and is still editable without stock figures. So the POS
  // read is allowed to fail on its own, and the page is told it did.
  let posError = null;
  const [posRows, options, flavours, websiteProducts, sizes, lookup] = await Promise.all([
    getPool()
      .then((pool) => pool.request().query(PRODUCTS_SQL))
      .then((r) => r.recordset)
      .catch((err) => { posError = err.message; return []; }),
    loadOptions(),
    all('SELECT * FROM flavours').then((rows) => rows.map(toRow)),
    all(`SELECT p.*, c.name AS category FROM products p
         LEFT JOIN categories c ON c.slug = p.category_slug`).then((rows) => rows.map(toRow)),
    all('SELECT * FROM product_sizes ORDER BY item_code, sort_order, label').then((rows) => rows.map(toRow)),
    lookups(),
  ]);

  const websiteMap = new Map(websiteProducts.map((p) => [p.item_code, p]));
  const byItem = new Map();
  const locations = new Set();

  for (const row of posRows) {
    locations.add(row.location);
    if (!byItem.has(row.itemCode)) {
      const website = websiteMap.get(row.itemCode);
      byItem.set(row.itemCode, {
        itemCode: row.itemCode,
        itemName: row.itemName,
        category: row.category,
        price: row.price,
        cost: row.cost,
        pos: {},
        variants: [],
        website: website ?? { item_code: row.itemCode, title: null, brand: null, category: null, description: null, status: 'draft' },
        sizes: sizes.filter((size) => size.item_code === row.itemCode),
      });
    }
    byItem.get(row.itemCode).pos[row.location] = Number(row.qty) || 0;
  }

  // One entry per (option x location), the shape the admin grids expect.
  for (const option of options) {
    const product = byItem.get(option.item_code);
    if (!product) continue; // option left behind by a product removed from the POS
    product.variants.push(...asVariantRows(option, product.price));
  }

  // assigned / unassigned per location, so the page can flag what does not add up.
  for (const product of byItem.values()) {
    product.assigned = {};
    product.unassigned = {};
    for (const location of locations) {
      const assigned = product.variants
        .filter((v) => v.location === location)
        .reduce((sum, v) => sum + v.qty, 0);
      product.assigned[location] = assigned;
      product.unassigned[location] = (product.pos[location] ?? 0) - assigned;
    }
  }

  const products = [...byItem.values()].sort((a, b) => a.itemName.localeCompare(b.itemName));
  res.json({
    products,
    posUnavailable: posError ? true : undefined,
    posError: posError ?? undefined,
    locations: [...locations].sort(),
    categories: [...new Set(products.map((p) => p.category))].sort(),
    flavours: flavours.filter((f) => f.active),
    websiteCategories: lookup.categoryNames,
    sizeUnits: lookup.unitCodes,
  });
}));

/* ------------------------------------------------------------------ variants */

// How many units the POS holds of this product at this location, and how many
// are already split into flavours. A sub-product can never claim more than the
// POS actually has - the split has to add up.
async function capacity(item_code, location, exceptFlavourId) {
  // location is validated against the locations table before this runs, so it is
  // a known dbo.Stock column name - never anything a caller supplied.
  const { locationCodes } = await lookups();
  if (!locationCodes.includes(location)) throw new Error('Unknown location');
  const pool = await getPool();
  const result = await pool.request()
    .input('code', sql.VarChar(40), item_code)
    .query(`SELECT ISNULL([${location}], 0) AS qty FROM dbo.Stock WHERE RTRIM(itcode) = @code`);
  const pos = Number(result.recordset[0]?.qty ?? 0);

  // Everything already split into options at this location, optionally
  // ignoring the one being edited so its own quantity does not block itself.
  const { assigned } = await get(`
    SELECT COALESCE(SUM(s.qty), 0) AS assigned
    FROM option_stock s JOIN product_options o ON o.id = s.option_id
    WHERE o.item_code = ? AND s.location = ? AND o.flavour_id IS NOT ?`,
  item_code, location, exceptFlavourId);

  return { pos, assigned, free: pos - assigned };
}

// price is optional: null/blank means the sub-product inherits the POS price.
function priceValue(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const price = Number(raw);
  if (!Number.isFinite(price) || price < 0) return undefined; // undefined = invalid
  return price;
}

/**
 * The old (item_code, flavour_id, location) row, rebuilt from the option and
 * its stock at that location, so the admin pages keep the payload they expect.
 * Returns undefined when the option does not exist or holds nothing there.
 */
async function variantByKey({ item_code, flavour_id, location }) {
  const option = await findOption(item_code, flavour_id);
  if (!option) return undefined;
  const row = await get('SELECT qty FROM option_stock WHERE option_id = ? AND location = ?',
    option.id, location);
  if (!row) return undefined;
  return {
    item_code, flavour_id, location,
    qty: row.qty,
    price: option.price,
    visible_on_web: Boolean(option.visible),
    active: Boolean(option.active),
    updated_at: option.updated_at,
  };
}

router.post('/variants', wrap(async (req, res) => {
  const item_code = String(req.body?.item_code ?? '').trim();
  const flavour_id = Number(req.body?.flavour_id);
  const location = String(req.body?.location ?? '').trim();
  const qty = Number(req.body?.qty ?? 0);

  if (!item_code) return res.status(400).json({ error: 'Missing product' });
  if (!Number.isInteger(flavour_id)) return res.status(400).json({ error: 'Pick a flavour' });
  if (!(await lookups()).locationCodes.includes(location)) return res.status(400).json({ error: 'Pick a location' });
  if (!Number.isInteger(qty) || qty < 0) return res.status(400).json({ error: 'Quantity must be 0 or more' });
  const price = priceValue(req.body?.price);
  if (price === undefined) return res.status(400).json({ error: 'Price must be 0 or more' });

  const room = await capacity(item_code, location, null);
  if (qty > room.free) {
    return res.status(400).json({
      error: room.free <= 0
        ? `All ${room.pos} in stock at ${location.replace(/_/g, ' ')} are already assigned to flavours.`
        : `Only ${room.free} left to assign at ${location.replace(/_/g, ' ')} (${room.pos} in POS, ${room.assigned} already assigned).`,
    });
  }

  if (await variantByKey({ item_code, flavour_id, location })) {
    return res.status(400).json({ error: 'That flavour already exists for this product and location' });
  }
  const visible = req.body?.visible_on_web === undefined ? true : Boolean(req.body.visible_on_web);
  // The option may already exist for another shop; this adds its stock here.
  const flavour = await flavourById(flavour_id);
  const result = await attempt(res, () => upsertOption({
    itemCode: item_code, flavourId: flavour_id, location, qty, price, visible, active: true,
    sku: flavour ? `${item_code}-${flavour.code}` : item_code,
  }));
  if (!result) return;
  return res.status(201).json({ variant: await variantByKey({ item_code, flavour_id, location }) });
}));

// A variant is addressed by its primary key (item_code, flavour_id, location),
// so the three parts come in as query params rather than a single id.
async function variantKey(req, res) {
  const item_code = String(req.query.item_code ?? '').trim();
  const flavour_id = Number(req.query.flavour_id);
  const location = String(req.query.location ?? '').trim();
  const { locationCodes } = await lookups();
  if (!item_code || !Number.isInteger(flavour_id) || !locationCodes.includes(location)) {
    res.status(400).json({ error: 'Missing product, flavour or location' });
    return null;
  }
  return { item_code, flavour_id, location };
}

router.patch('/variants', wrap(async (req, res) => {
  const patch = { updated_at: now() };
  if (req.body?.qty !== undefined) {
    const qty = Number(req.body.qty);
    if (!Number.isInteger(qty) || qty < 0) return res.status(400).json({ error: 'Quantity must be 0 or more' });
    patch.qty = qty;
  }
  if (req.body?.active !== undefined) patch.active = req.body.active ? 1 : 0;
  if (req.body?.visible_on_web !== undefined) patch.visible_on_web = req.body.visible_on_web ? 1 : 0;
  if (req.body?.price !== undefined) {
    const price = priceValue(req.body.price);
    if (price === undefined) return res.status(400).json({ error: 'Price must be 0 or more' });
    patch.price = price;
  }

  const key = await variantKey(req, res);
  if (!key) return;
  if (!(await variantByKey(key))) return res.status(404).json({ error: 'Not found' });

  if (patch.qty !== undefined) {
    const room = await capacity(key.item_code, key.location, key.flavour_id);
    if (patch.qty > room.free) {
      return res.status(400).json({
        error: room.free <= 0
          ? `All ${room.pos} in stock at ${key.location.replace(/_/g, ' ')} are already assigned to flavours.`
          : `Only ${room.free} left to assign at ${key.location.replace(/_/g, ' ')} (${room.pos} in POS).`,
      });
    }
  }

  // Only the fields actually sent change; the rest keep the option's values.
  // Note price / visibility / active belong to the OPTION, so editing them here
  // applies to every shop that stocks this flavour - see options.js.
  const current = await variantByKey(key);
  const result = await attempt(res, () => upsertOption({
    itemCode: key.item_code,
    flavourId: key.flavour_id,
    location: key.location,
    qty: patch.qty === undefined ? current.qty : patch.qty,
    price: patch.price === undefined ? current.price : patch.price,
    visible: patch.visible_on_web === undefined ? current.visible_on_web : Boolean(patch.visible_on_web),
    active: patch.active === undefined ? current.active : Boolean(patch.active),
  }));
  if (!result) return;
  return res.json({ variant: await variantByKey(key) });
}));

router.delete('/variants', wrap(async (req, res) => {
  const key = await variantKey(req, res);
  if (!key) return;
  // Drops this shop's stock; the option itself goes only when no shop holds it.
  const result = await attempt(res, () => removeOptionStock(key.item_code, key.flavour_id, key.location));
  if (!result) return;
  return res.status(204).end();
}));

export default router;
