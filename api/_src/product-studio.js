// Product Studio (Shopify-style editor) — real persistence + image uploads.
//
// Milestone 2 makes the editor real. Everything a staff member builds here is
// saved to the app database (products, product_options, option_stock and
// product_images) and so
// survives a reload and a different browser. Photos are uploaded straight to a
// Vercel Blob store from the browser; this file only issues the short-lived
// upload token and records the resulting public URL on save.
//
// This file NEVER writes to the POS (SQL Server) and does not require it: the
// linked VinSim item code is trusted as given, so the editor keeps working on a
// preview where the read-only POS credentials are intentionally absent.
import { Router } from 'express';
import { handleUpload } from '@vercel/blob/client';
import { all, get, batch, toRow, now, lookups } from './store.js';
import { loadOptions, optionId, resolveFlavourId, resolveSizeId } from './options.js';

const router = Router();

const PRODUCT_STATUSES = ['draft', 'active', 'archived'];
const VARIANT_TYPES = ['flavour', 'weight', 'both'];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
// Id given to a pre-Studio photo carried on products.image_url when the product
// has no product_images rows of its own. See loadProduct.
const LEGACY_COVER_ID = 'legacy-cover';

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

async function loadProduct(itemCode) {
  const product = toRow(await get(`SELECT p.*, c.name AS category_name FROM products p
    LEFT JOIN categories c ON c.slug = p.category_slug WHERE p.item_code = ?`, itemCode));
  if (!product) return null;
  const images = (await all('SELECT * FROM product_images WHERE item_code = ? ORDER BY sort_order, created_at', itemCode)).map(toRow);
  const options = await loadOptions([itemCode]);

  // Products that predate the Studio (and everything the catalogue migration
  // brought over) carry a single photo as products.image_url, with no row in
  // product_images — which is where the editor looks. Show that photo as the
  // cover so the editor and the storefront agree, and so saving the product
  // doesn't silently clear the picture the shopper can see. The next save
  // writes it as a real product_images row.
  if (!images.length && product.image_url) {
    images.push({
      id: LEGACY_COVER_ID,
      item_code: itemCode,
      url: product.image_url,
      pathname: null,
      name: 'Current website photo',
      scope: 'cover',
      flavour: '',
      weight: '',
      sort_order: 0,
    });
  }
  return {
    itemCode,
    title: product.title ?? '',
    brand: product.brand ?? '',
    category: product.category_name ?? '',
    description: product.description ?? '',
    benefits: product.benefits ?? '',
    ingredients: product.ingredients ?? '',
    usage: product.usage ?? '',
    warnings: product.warnings ?? '',
    status: product.status ?? 'draft',
    variantType: product.variant_type ?? 'flavour',
    // Which flavours and weights this product sells is no longer a stored JSON
    // list that could disagree with the rows; it IS the distinct set of options.
    flavourOptions: [...new Set(options.map((o) => o.flavour_name).filter(Boolean))],
    weightOptions: [...new Set(options.map((o) => o.size_label).filter(Boolean))],
    coverId: product.cover_image_id ?? images[0]?.id ?? null,
    images: images.map((i) => ({ id: i.id, url: i.url, name: i.name, scope: i.scope, flavour: i.flavour ?? '', weight: i.weight ?? '' })),
    options: options.map((o) => ({
      id: o.id,
      flavour: o.flavour_name ?? '',
      weight: o.size_label ?? '',
      sku: o.sku,
      // The editor shows one stock figure; it is the total across every shop.
      qty: Object.values(o.stock).reduce((sum, qty) => sum + Number(qty || 0), 0),
      price: o.price == null ? '' : o.price,
      salePrice: o.salePrice == null ? '' : o.salePrice,
      imageId: o.image_id ?? null,
      visible: Boolean(o.visible),
    })),
    updatedAt: product.updated_at ?? null,
  };
}

// List of every saved Studio product, so the list page can show saved state and
// work even when the POS is unavailable.
router.get('/', wrap(async (_req, res) => {
  const rows = (await all(`
    SELECT p.item_code, p.title, p.brand, c.name AS category, p.status, p.updated_at,
           (SELECT COUNT(*) FROM product_options o WHERE o.item_code = p.item_code) AS optionCount,
           (SELECT COUNT(*) FROM product_images i WHERE i.item_code = p.item_code) AS imageCount,
           p.image_url AS coverUrl
    FROM products p
    LEFT JOIN categories c ON c.slug = p.category_slug
    ORDER BY p.updated_at DESC`)).map(toRow);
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

  if (category && !(await lookups()).categoryNames.includes(category)) return res.status(400).json({ error: 'Pick an approved website category' });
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
    const salePrice = priceValue(raw?.salePrice);
    if (salePrice === undefined) return res.status(400).json({ error: 'Sale price must be 0 or more' });
    // A sale price that isn't below the normal price isn't a discount. Refuse it
    // rather than store it, so nobody believes a product is on sale when the
    // shop will show it at full price.
    if (salePrice != null && price != null && salePrice >= price) {
      return res.status(400).json({ error: 'Sale price must be below the normal price.' });
    }
    const imageId = imageIds.has(cleanText(raw?.imageId, 64)) ? cleanText(raw.imageId, 64) : null;
    options.push({
      id: cleanText(raw?.id, 130) || key,
      flavour, weight,
      sku: cleanText(raw?.sku, 80) || null,
      qty, price, sale_price: salePrice, image_id: imageId,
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
  const { webLocation, slugByCategory } = await lookups();

  // Resolve the typed flavour and weight to real rows BEFORE the batch, so the
  // option carries ids rather than the strings it was typed as. New vocabulary
  // is created once here and reused by every product from then on.
  const resolved = [];
  for (const option of options) {
    resolved.push({
      ...option,
      flavourId: option.flavour ? await resolveFlavourId(option.flavour) : null,
      sizeId: option.weight ? await resolveSizeId(itemCode, option.weight) : null,
    });
  }

  // Options this product no longer sells. Their stock rows go with them
  // (option_stock cascades), but the flavour and size rows stay: they are
  // shared vocabulary, not this product's property.
  const keepIds = new Set(resolved.map((o) => optionId(itemCode, o.flavourId, o.sizeId)));
  const existing = await loadOptions([itemCode]);
  const dropped = existing.filter((o) => !keepIds.has(o.id)).map((o) => o.id);

  const statements = [
    {
      sql: `INSERT INTO products (item_code, title, brand, category_slug, description, benefits, ingredients,
              usage, warnings, image_url, cover_image_id, variant_type, status, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT (item_code) DO UPDATE SET title=excluded.title, brand=excluded.brand,
              category_slug=excluded.category_slug, description=excluded.description, benefits=excluded.benefits,
              ingredients=excluded.ingredients, usage=excluded.usage, warnings=excluded.warnings,
              image_url=excluded.image_url, cover_image_id=excluded.cover_image_id,
              variant_type=excluded.variant_type, status=excluded.status, updated_at=excluded.updated_at`,
      args: [itemCode, title, brand, category ? (slugByCategory.get(category) ?? null) : null, description,
        benefits, ingredients, usage, warnings, coverUrl, coverId, variantType, status, ts],
    },
    // Photos are still replaced wholesale: the editor always sends the full set
    // and they carry no references from elsewhere.
    { sql: 'DELETE FROM product_images WHERE item_code = ?', args: [itemCode] },
    ...images.map((i) => ({
      sql: `INSERT INTO product_images (id, item_code, url, pathname, name, scope, flavour, weight, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [i.id, itemCode, i.url, i.pathname, i.name, i.scope, i.flavour, i.weight, i.sort_order],
    })),
    // Options are UPSERTED, never deleted and recreated: their ids are now
    // referenced by option_stock, so churning them would discard the stock.
    ...dropped.map((id) => ({ sql: 'DELETE FROM product_options WHERE id = ?', args: [id] })),
    ...resolved.map((o) => ({
      sql: `INSERT INTO product_options (id, item_code, flavour_id, size_id, sku, price, sale_price, image_id, visible, active, sort_order, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,1,?,?)
            ON CONFLICT (id) DO UPDATE SET sku=excluded.sku, price=excluded.price,
              sale_price=excluded.sale_price, image_id=excluded.image_id,
              visible=excluded.visible, sort_order=excluded.sort_order, updated_at=excluded.updated_at`,
      args: [optionId(itemCode, o.flavourId, o.sizeId), itemCode, o.flavourId, o.sizeId,
        o.sku, o.price, o.sale_price, o.image_id, o.visible, o.sort_order, ts],
    })),
    // The editor shows one stock figure per Option and has no location picker,
    // so it allocates to the shop that fulfils the website. Stock the option
    // holds in OTHER shops is left exactly as it is.
    ...resolved.map((o) => ({
      sql: `INSERT INTO option_stock (option_id, location, qty, updated_at) VALUES (?,?,?,?)
            ON CONFLICT (option_id, location) DO UPDATE SET qty=excluded.qty, updated_at=excluded.updated_at`,
      args: [optionId(itemCode, o.flavourId, o.sizeId), webLocation, o.qty, ts],
    })),
  ];

  await batch(statements);
  const product = await loadProduct(itemCode);
  res.json({ product });
}));

export default router;
