// Role-based page access.
//
// The catalogue below is the SERVER's source of truth for which pages exist.
// web/src/pages/registry.jsx must use the same ids, but the server never trusts
// the browser: every data route checks the caller's role against this list.
//
// The role -> pages matrix is stored in the app database (role_permissions) so it
// survives restarts and can be edited from the Users page. A role with no saved
// row gets the DEFAULTS below, so access control never silently falls open.
import { all, run, now } from './store.js';

// The Data explorer can read any POS table, including customer phone numbers and
// the SMS history, so it is a development tool rather than a feature of the live
// site: without ENABLE_EXPLORER=true its routes are never registered and no role
// can be granted the page. Set it in api/.env locally, never in production.
export const explorerEnabled = process.env.ENABLE_EXPLORER === 'true';

/** Every page a role can be granted. `group` only affects how the matrix is drawn. */
export const PAGES = [
  { id: 'dashboard', label: 'Dashboard', group: 'Dashboard' },
  { id: 'orders', label: 'Orders', group: 'Commerce' },
  { id: 'today', label: "Today's sales", group: 'Sales' },
  { id: 'product-studio', label: 'Products (new)', group: 'Products', note: 'Shopify-style product editor (prototype)' },
  { id: 'items', label: 'Items & prices', group: 'Products', note: 'Shows cost prices and margins' },
  { id: 'catalogue', label: 'Website catalogue', group: 'Products', note: 'Website content, categories and sizes' },
  { id: 'stock', label: 'Stock by location', group: 'Products' },
  { id: 'webstock', label: 'Website stock', group: 'Products', note: 'Split POS stock into flavours' },
  { id: 'subproducts', label: 'Sub-products', group: 'Products', note: 'Flat list of every flavour created' },
  { id: 'flavours', label: 'Flavours', group: 'Products', note: 'Master flavour list' },
  { id: 'transfers', label: 'Transfers', group: 'Commerce', note: 'Transfer and invoice queue' },
  { id: 'customers', label: 'Customers', group: 'Commerce', note: 'Contains personal information' },
  { id: 'discounts', label: 'Discounts', group: 'Commerce' },
  { id: 'content', label: 'Content', group: 'Storefront' },
  { id: 'store-settings', label: 'Store settings', group: 'Settings', note: 'Operational configuration' },
  { id: 'explorer', label: 'Data explorer', group: 'Data explorer', note: 'Raw access to every POS table' },
].filter((page) => page.id !== 'explorer' || explorerEnabled);

export const PAGE_IDS = PAGES.map((page) => page.id);

/** Roles whose access can be edited. super_admin is deliberately absent - it always gets everything. */
export const EDITABLE_ROLES = ['admin', 'manager', 'viewer'];

/** Applied when the matrix has never been saved, tiered by how sensitive each page is. */
export const DEFAULTS = {
  admin: ['dashboard', 'orders', 'today', 'product-studio', 'items', 'catalogue', 'stock', 'webstock', 'subproducts', 'flavours', 'transfers', 'customers', 'discounts', 'content', 'store-settings'],
  manager: ['dashboard', 'orders', 'today', 'product-studio', 'catalogue', 'stock', 'webstock', 'subproducts', 'flavours', 'transfers', 'customers'],
  viewer: ['dashboard', 'today'],
};

/** Drop unknown ids so a renamed page can't linger as a stale grant. */
const clean = (pages) => PAGE_IDS.filter((id) => Array.isArray(pages) && pages.includes(id));

/** The whole matrix, as { admin: [...], manager: [...], viewer: [...] }. A local read, so no cache. */
export async function getMatrix() {
  const matrix = { ...DEFAULTS };
  for (const row of await all('SELECT role, pages FROM role_permissions')) {
    if (EDITABLE_ROLES.includes(row.role)) matrix[row.role] = clean(JSON.parse(row.pages));
  }
  return matrix;
}

export async function saveRole(role, pages) {
  if (!EDITABLE_ROLES.includes(role)) throw new Error(`Cannot edit the ${role} role`);
  const next = clean(pages);
  await run(`
    INSERT INTO role_permissions (role, pages, updated_at) VALUES (?, ?, ?)
    ON CONFLICT (role) DO UPDATE SET pages = excluded.pages, updated_at = excluded.updated_at`,
    role, JSON.stringify(next), now());
  return next;
}

/** Page ids a role may open. super_admin always gets every page. */
export async function pagesForRole(role) {
  if (role === 'super_admin') return [...PAGE_IDS];
  const matrix = await getMatrix();
  return matrix[role] ?? [];
}

export async function canAccessPage(role, pageId) {
  return (await pagesForRole(role)).includes(pageId);
}
