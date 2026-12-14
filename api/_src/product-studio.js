// Product Studio (Shopify-style editor) — real persistence + image uploads.
//
// Milestone 2 makes the editor real. Everything a staff member builds here is
// saved to the app database (website_products + product_merchandising, plus the
// Studio's own product_studio / product_images / product_options tables) and so
// survives a reload and a different browser. Photos are uploaded straight to a
// Vercel Blob store from the browser; this file only issues the short-lived
// upload token and records the resulting public URL on save.
//
// This file NEVER writes to the POS (SQL Server) and does not require it: the
// linked VinSim item code is trusted as given, so the editor keeps working on a
// preview where the read-only POS credentials are intentionally absent.
import { Router } from 'express';
import { handleUpload } from '@vercel/blob/client';
import { all, get, batch, toRow, now } from './store.js';

const router = Router();

const WEB_CATEGORIES = ['Protein', 'Creatine', 'Pre-Workouts', 'Fat Burners', 'Recovery', 'Accessories'];
const PRODUCT_STATUSES = ['draft', 'active', 'archived'];
const VARIANT_TYPES = ['flavour', 'weight', 'both'];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const cleanText = (raw, max) => String(raw ?? '').trim().slice(0, max);
const isHttps = (url) => /^https:\/\//i.test(url) || String(url).startsWith('/');

function priceValue(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const price = Number(raw);
  if (!Number.isFinite(price) || price < 0) return undefined; // undefined = invalid
  return price;
}

/* -------------------------------------------------------- image upload token */

// The browser (@vercel/blob/client `upload`) posts here for a short-lived token,
// then uploads the file straight to Blob. Requires BLOB_READ_WRITE_TOKEN in the
// environment. The public URL comes back to the browser and is stored on save.
router.post('/upload', wrap(async (req, res) => {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(503).json({ error: 'Image storage is not configured on this environment yet.' });
  }
  try {
    const jsonResponse = await handleUpload({
      body: req.body,
      request: req,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'],
        maximumSizeInBytes: MAX_IMAGE_BYTES,
        addRandomSuffix: true,
      }),
      // The browser persists the URL through PUT /:itemCode, so nothing to do
      // here. (On localhost this server-to-server callback never fires anyway.)
      onUploadCompleted: async () => {},
    });
    return res.json(jsonResponse);
  } catch (error) {
    return res.status(400).json({ error: String(error?.message ?? error) });
  }
}));

/* ------------------------------------------------------------------- reading */

const parseJson = (raw, fallback) => { try { return JSON.parse(raw); } catch { return fallback; } };

async function loadProduct(itemCode) {
  const product = toRow(await get('SELECT * FROM website_products WHERE item_code = ?', itemCode));
  const merch = toRow(await get('SELECT * FROM product_merchandising WHERE item_code = ?', itemCode));
  const studio = toRow(await get('SELECT * FROM product_studio WHERE item_code = ?', itemCode));
  if (!product && !studio) return null;
  const images = (await all('SELECT * FROM product_images WHERE item_code = ? ORDER BY sort_order, created_at', itemCode)).map(toRow);
  const options = (await all('SELECT * FROM product_options WHERE item_code = ? ORDER BY sort_order', itemCode)).map(toRow);
  return {
    itemCode,
    title: product?.title ?? '',
    brand: product?.brand ?? '',
    category: product?.category ?? '',
    description: product?.description ?? '',
    benefits: merch?.benefits ?? '',
    ingredients: merch?.ingredients ?? '',
    usage: merch?.usage ?? '',
    warnings: merch?.warnings ?? '',
    status: product?.status ?? 'draft',
    variantType: studio?.variant_type ?? 'flavour',
    flavourOptions: parseJson(studio?.flavour_options, []),
    weightOptions: parseJson(studio?.weight_options, []),
    coverId: studio?.cover_image_id ?? null,
    images: images.map((i) => ({ id: i.id, url: i.url, name: i.name, scope: i.scope, flavour: i.flavour ?? '', weight: i.weight ?? '' })),
    options: options.map((o) => ({
      id: o.id, flavour: o.flavour ?? '', weight: o.weight ?? '', sku: o.sku,
      qty: o.qty, price: o.price == null ? '' : o.price, imageId: o.image_id ?? null, visible: Boolean(o.visible),
    })),
    updatedAt: product?.updated_at ?? studio?.updated_at ?? null,
  };
}

// List of every saved Studio product, so the list page can show saved state and
// work even when the POS is unavailable.
router.get('/', wrap(async (_req, res) => {
  const rows = (await all(`
    SELECT wp.item_code, wp.title, wp.brand, wp.category, wp.status, wp.updated_at,
           (SELECT COUNT(*) FROM product_options po WHERE po.item_code = wp.item_code) AS optionCount,
           (SELECT COUNT(*) FROM product_images pi WHERE pi.item_code = wp.item_code) AS imageCount,
           m.image_url AS coverUrl
    FROM website_products wp
    LEFT JOIN product_merchandising m ON m.item_code = wp.item_code
    WHERE EXISTS (SELECT 1 FROM product_studio ps WHERE ps.item_code = wp.item_code)
    ORDER BY wp.updated_at DESC`)).map(toRow);
  res.json({ products: rows });
}));

router.get('/:itemCode', wrap(async (req, res) => {
  const itemCode = cleanText(req.params.itemCode, 40);
  const product = await loadProduct(itemCode);
  if (!product) return res.status(404).json({ error: 'Not set up yet' });
  res.json({ product });
}));

/* ------------------------------------------------------------------- writing */

router.put('/:itemCode', wrap(async (req, res) => {
  const itemCode = cleanText(req.params.itemCode, 40);
  if (!itemCode) return res.status(400).json({ error: 'Link a stock item before saving.' });

  const b = req.body ?? {};
  const title = cleanText(b.title, 160) || null;
  const brand = cleanText(b.brand, 100) || null;
  const description = cleanText(b.description, 4000) || null;
  const benefits = cleanText(b.benefits, 4000) || null;
  const ingredients = cleanText(b.ingredients, 8000) || null;
  const usage = cleanText(b.usage, 4000) || null;
  const warnings = cleanText(b.warnings, 4000) || null;
  const category = b.category ? cleanText(b.category, 40) : null;
  const status = cleanText(b.status || 'draft', 20).toLowerCase();
  const variantType = cleanText(b.variantType || 'flavour', 10);

  if (category && !WEB_CATEGORIES.includes(category)) return res.status(400).json({ error: 'Pick an approved website category' });
  if (!PRODUCT_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid product status' });
  if (!VARIANT_TYPES.includes(variantType)) return res.status(400).json({ error: 'Invalid option type' });

  const flavourOptions = Array.isArray(b.flavourOptions) ? b.flavourOptions.map((s) => cleanText(s, 60)).filter(Boolean).slice(0, 50) : [];
  const weightOptions = Array.isArray(b.weightOptions) ? b.weightOptions.map((s) => cleanText(s, 60)).filter(Boolean).slice(0, 50) : [];

  // Images: validate each URL and keep a stable id so Options can reference them.
  const images = [];
  for (const [idx, raw] of (Array.isArray(b.images) ? b.images : []).entries()) {
    const url = cleanText(raw?.url, 1000);
    if (!url) continue;
    if (!isHttps(url)) return res.status(400).json({ error: 'Photos must be served over HTTPS' });
    const scope = ['cover', 'flavour', 'weight', 'combo'].includes(raw?.scope) ? raw.scope : 'cover';
    images.push({
      id: cleanText(raw?.id, 64) || `img-${idx}-${Date.now()}`,
      url,
      pathname: cleanText(raw?.pathname, 400) || null,
      name: cleanText(raw?.name, 200) || null,
      scope,
      flavour: scope === 'flavour' || scope === 'combo' ? cleanText(raw?.flavour, 60) : '',
      weight: scope === 'weight' || scope === 'combo' ? cleanText(raw?.weight, 60) : '',
      sort_order: idx,
    });
  }
  const imageIds = new Set(images.map((i) => i.id));
  const coverId = imageIds.has(cleanText(b.coverId, 64)) ? cleanText(b.coverId, 64) : (images[0]?.id ?? null);
  const coverUrl = images.find((i) => i.id === coverId)?.url ?? null;

  // Options: one row per (flavour, weight). De-duplicate on that key.
  const seen = new Set();
  const options = [];
  for (const [idx, raw] of (Array.isArray(b.options) ? b.options : []).entries()) {
    const flavour = cleanText(raw?.flavour, 60);
    const weight = cleanText(raw?.weight, 60);
    if (!flavour && !weight) continue;
    const key = `${flavour}|${weight}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const qtyNum = Number(raw?.qty);
    const qty = Number.isInteger(qtyNum) && qtyNum >= 0 ? qtyNum : 0;
    const price = priceValue(raw?.price);
    if (price === undefined) return res.status(400).json({ error: 'Option price must be 0 or more' });
    const imageId = imageIds.has(cleanText(raw?.imageId, 64)) ? cleanText(raw.imageId, 64) : null;
    options.push({
      id: cleanText(raw?.id, 130) || key,
      flavour, weight,
      sku: cleanText(raw?.sku, 80) || null,
      qty, price, image_id: imageId,
      visible: raw?.visible === false ? 0 : 1,
      sort_order: idx,
    });
  }

  // Publish rules — the same checklist the editor shows before publishing.
  if (status === 'active') {
    const missing = [];
    if (!title) missing.push('a website title');
    if (!brand) missing.push('a brand');
    if (!category) missing.push('a website category');
    if (!options.length) missing.push('at least one Option');
    if (!images.length) missing.push('at least one photo');
    if (missing.length) return res.status(400).json({ error: `Before publishing, add ${missing.join(', ')}.` });
  }

  const ts = now();
  const statements = [
    {
      sql: `INSERT INTO website_products (item_code, title, brand, category, description, status, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (item_code) DO UPDATE SET title=excluded.title, brand=excluded.brand,
              category=excluded.category, description=excluded.description, status=excluded.status, updated_at=excluded.updated_at`,
      args: [itemCode, title, brand, category, description, status, ts],
    },
    {
      sql: `INSERT INTO product_merchandising (item_code, image_url, benefits, ingredients, usage, warnings, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (item_code) DO UPDATE SET image_url=excluded.image_url, benefits=excluded.benefits,
              ingredients=excluded.ingredients, usage=excluded.usage, warnings=excluded.warnings, updated_at=excluded.updated_at`,
      args: [itemCode, coverUrl, benefits, ingredients, usage, warnings, ts],
    },
    {
      sql: `INSERT INTO product_studio (item_code, variant_type, flavour_options, weight_options, cover_image_id, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (item_code) DO UPDATE SET variant_type=excluded.variant_type, flavour_options=excluded.flavour_options,
              weight_options=excluded.weight_options, cover_image_id=excluded.cover_image_id, updated_at=excluded.updated_at`,
      args: [itemCode, variantType, JSON.stringify(flavourOptions), JSON.stringify(weightOptions), coverId, ts],
    },
    // Children are fully replaced each save — the editor always sends the whole set.
    { sql: 'DELETE FROM product_images WHERE item_code = ?', args: [itemCode] },
    { sql: 'DELETE FROM product_options WHERE item_code = ?', args: [itemCode] },
    ...images.map((i) => ({
      sql: `INSERT INTO product_images (id, item_code, url, pathname, name, scope, flavour, weight, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [i.id, itemCode, i.url, i.pathname, i.name, i.scope, i.flavour, i.weight, i.sort_order],
    })),
    ...options.map((o) => ({
      sql: `INSERT INTO product_options (id, item_code, flavour, weight, sku, qty, price, image_id, visible, sort_order, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [o.id, itemCode, o.flavour, o.weight, o.sku, o.qty, o.price, o.image_id, o.visible, o.sort_order, ts],
    })),
  ];

  await batch(statements);
  const product = await loadProduct(itemCode);
  res.json({ product });
}));

export default router;
