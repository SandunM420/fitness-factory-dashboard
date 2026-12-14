import { Router } from 'express';
import { getPool, sql } from './db.js';
import { metrics } from './metrics.js';
import { login, logout, publicUser, requireAuth, roleForUser, updatePassword } from './auth.js';
import adminRoutes from './admin.js';
import catalogRoutes from './catalog.js';
import productStudioRoutes from './product-studio.js';
import storefrontRoutes from './storefront.js';
import orderRoutes from './orders.js';
import commerceRoutes from './commerce.js';
import { canAccessPage, explorerEnabled, pagesForRole } from './permissions.js';

const router = Router();
// Mounted at the bottom of this file, and only when the explorer is enabled, so
// in production these endpoints do not exist at all rather than merely being
// hidden from the menu or refused by a role check.
const explorer = Router();
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Tables that must never be exposed through the explorer (credentials, permissions).
const BLOCKED_TABLES = new Set(['dbo.users', 'dbo.userpermissions']);
const isBlocked = (schema, table) => BLOCKED_TABLES.has(`${schema}.${table}`.toLowerCase());

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

router.get('/health', wrap(async (_req, res) => {
  const pool = await getPool();
  await pool.request().query('SELECT 1');
  res.json({ ok: true });
}));

// Authentication is handled server-side. The session token is kept in an HttpOnly
// cookie and is never exposed to the React application.
router.post('/auth/login', wrap(login));
router.post('/auth/logout', wrap(logout));
router.get('/auth/session', requireAuth, wrap(async (req, res) => res.json({ user: await publicUser(req.user) })));
router.post('/auth/password', requireAuth, wrap(updatePassword));

// Public storefront data is a narrow read-only projection. It is mounted
// before admin authentication and never returns POS costs, locations or counts.
router.use('/storefront', storefrontRoutes);
router.use('/storefront', orderRoutes);

// Everything below this line contains business data and requires a valid user.
router.use(requireAuth);
router.use('/admin', adminRoutes);

// Page access is checked on the server for every data route, so hiding a menu
// entry in the browser is never the only thing standing between a role and the data.
// Not built on wrap(): wrap only forwards (req, res), and middleware needs next.
// Accepts several page ids: some endpoints back more than one page.
const requirePage = (...pageIds) => (req, res, next) => {
  pagesForRole(roleForUser(req.user))
    .then((allowed) => pageIds.some((id) => allowed.includes(id))
      ? next()
      : res.status(403).json({ error: 'You do not have access to this page' }))
    .catch(next);
};

// Mounted after requirePage is defined - a const is not hoisted.
// Product Studio sits under /catalog but has its own page permission, so it is
// mounted first (its paths never reach the catalog router).
router.use('/catalog/product-studio', requirePage('product-studio'), productStudioRoutes);
router.use('/catalog', requirePage('catalogue', 'webstock', 'subproducts', 'flavours'), catalogRoutes);
router.use('/commerce', requirePage('orders'), commerceRoutes);

// List metric definitions (without SQL), limited to pages the caller may open.
router.get('/metrics', wrap(async (req, res) => {
  const allowed = new Set(await pagesForRole(roleForUser(req.user)));
  res.json(metrics
    .filter((m) => !m.hidden && allowed.has(m.page))
    .map(({ sql: _omit, ...meta }) => meta));
}));

// A deliberately narrow, aggregated view for the authenticated commerce dashboard.
// It never returns customer details or invoice lines. Cancelled invoices are moved by
// VinSim into dbo.Canceled_Invoice, so dbo.Invoice is the source of completed sales.
router.get('/sales-insights', requirePage('dashboard'), wrap(async (req, res) => {
  let period = typeof req.query.period === 'string' ? req.query.period.trim() : '';
  if (/^\d{4}-\d{2}/.test(period)) period = period.slice(0, 7);
  const shop = typeof req.query.shop === 'string' ? req.query.shop.trim() : 'all';
  if (!/^\d{4}-\d{2}$/.test(period)) return res.status(400).json({ error: 'Invalid period: expected YYYY-MM' });
  if (!shop || shop.length > 30) return res.status(400).json({ error: 'Invalid shop: expected a branch code' });

  const [year, month] = period.split('-').map(Number);
  if (year < 2000 || year > 2100 || month < 1 || month > 12) {
    return res.status(400).json({ error: 'Invalid period: expected YYYY-MM' });
  }
  const start = new Date(Date.UTC(year, month - 1, 1));
  const request = (await getPool()).request()
    .input('start', sql.Date, start)
    .input('shop', sql.VarChar(30), shop);
  const result = await request.query(`
    DECLARE @end date = DATEADD(month, 1, @start);
    DECLARE @previousStart date = DATEADD(month, -1, @start);
    DECLARE @historyStart date = DATEADD(month, -12, @start);

    ;WITH selected AS (
      SELECT RTRIM(i.ino) AS invoiceNo, i.idate AS saleDate,
             COALESCE(NULLIF(RTRIM(i.staff), ''), 'Unassigned') AS staff,
             RTRIM(i.iitcode) AS itemCode,
             RTRIM(COALESCE(s.itname, i.iitdes, i.iitcode)) AS itemName,
             i.iquan AS qty,
             i.iquan * i.icost - ISNULL(i.itemdiscount, 0) AS revenue,
             i.iquan * NULLIF(i.costprice, 0) AS cost
      FROM dbo.Invoice i
      LEFT JOIN dbo.Stock s ON RTRIM(s.itcode) = RTRIM(i.iitcode)
      WHERE i.idate >= @start AND i.idate < @end
        AND (@shop = 'all' OR i.branch = @shop)
    ), previous AS (
      SELECT RTRIM(i.ino) AS invoiceNo,
             i.iquan * i.icost - ISNULL(i.itemdiscount, 0) AS revenue
      FROM dbo.Invoice i
      WHERE i.idate >= @previousStart AND i.idate < @start
        AND (@shop = 'all' OR i.branch = @shop)
    ), allTime AS (
      SELECT MIN(i.idate) AS firstSale,
             SUM(i.iquan * i.icost - ISNULL(i.itemdiscount, 0)) AS revenue
      FROM dbo.Invoice i
      WHERE (@shop = 'all' OR i.branch = @shop)
    ), excluded AS (
      -- refund is stored at invoice level and repeated on its lines, so group first.
      SELECT RTRIM(c.ino) AS invoiceNo, MAX(ISNULL(c.refund, 0)) AS refund
      FROM dbo.Canceled_Invoice c
      WHERE c.idate >= @start AND c.idate < @end
        AND (@shop = 'all' OR c.branch = @shop)
      GROUP BY RTRIM(c.ino)
    )
    SELECT ISNULL(SUM(revenue), 0) AS revenue,
           COUNT(DISTINCT invoiceNo) AS orders,
           CASE WHEN COUNT(DISTINCT invoiceNo) > 0
             THEN ISNULL(SUM(revenue), 0) / COUNT(DISTINCT invoiceNo) END AS averageOrder,
           SUM(CASE WHEN cost IS NOT NULL THEN revenue - cost END) AS grossProfit,
           SUM(CASE WHEN cost IS NOT NULL THEN revenue END) AS costedRevenue,
           ISNULL(SUM(revenue), 0) AS totalRevenue,
           SUM(CASE WHEN cost IS NULL THEN 1 ELSE 0 END) AS uncostedLines,
           (SELECT ISNULL(SUM(revenue), 0) FROM previous) AS previousRevenue,
           (SELECT COUNT(DISTINCT invoiceNo) FROM previous) AS previousOrders,
           (SELECT ISNULL(revenue, 0) FROM allTime) AS allTimeRevenue,
           (SELECT firstSale FROM allTime) AS firstSale,
           (SELECT COUNT(*) FROM excluded) AS excludedCanceledOrders,
           (SELECT ISNULL(SUM(refund), 0) FROM excluded) AS excludedRefundAmount
    FROM selected;

    ;WITH days AS (
      SELECT CAST(i.idate AS date) AS day,
             SUM(i.iquan * i.icost - ISNULL(i.itemdiscount, 0)) AS revenue
      FROM dbo.Invoice i
      WHERE i.idate >= @start AND i.idate < @end
        AND (@shop = 'all' OR i.branch = @shop)
      GROUP BY CAST(i.idate AS date)
    )
    SELECT CONVERT(varchar(10), day, 23) AS day, revenue FROM days ORDER BY day;

    ;WITH months AS (
      SELECT DATEFROMPARTS(YEAR(i.idate), MONTH(i.idate), 1) AS monthStart,
             SUM(i.iquan * i.icost - ISNULL(i.itemdiscount, 0)) AS revenue,
             COUNT(DISTINCT RTRIM(i.ino)) AS orders
      FROM dbo.Invoice i
      WHERE i.idate >= @historyStart AND i.idate < @end
        AND (@shop = 'all' OR i.branch = @shop)
      GROUP BY YEAR(i.idate), MONTH(i.idate)
    )
    SELECT CONVERT(varchar(7), monthStart, 23) AS month, revenue, orders
    FROM months ORDER BY monthStart;

    SELECT TOP 6 staff, SUM(revenue) AS revenue, COUNT(DISTINCT invoiceNo) AS orders
    FROM (
      SELECT COALESCE(NULLIF(RTRIM(i.staff), ''), 'Unassigned') AS staff,
             RTRIM(i.ino) AS invoiceNo,
             i.iquan * i.icost - ISNULL(i.itemdiscount, 0) AS revenue
      FROM dbo.Invoice i
      WHERE i.idate >= @start AND i.idate < @end
        AND (@shop = 'all' OR i.branch = @shop)
    ) x
    GROUP BY staff ORDER BY revenue DESC, orders DESC, staff;

    SELECT TOP 8 RTRIM(i.iitcode) AS itemCode,
           RTRIM(COALESCE(s.itname, i.iitdes, i.iitcode)) AS itemName,
           SUM(i.iquan) AS units,
           SUM(i.iquan * i.icost - ISNULL(i.itemdiscount, 0)) AS revenue
    FROM dbo.Invoice i
    LEFT JOIN dbo.Stock s ON RTRIM(s.itcode) = RTRIM(i.iitcode)
    WHERE i.idate >= @start AND i.idate < @end
      AND (@shop = 'all' OR i.branch = @shop)
    GROUP BY RTRIM(i.iitcode), RTRIM(COALESCE(s.itname, i.iitdes, i.iitcode))
    ORDER BY revenue DESC, units DESC, itemName;
  `);

  const [summary = [], daily = [], monthly = [], staff = [], products = []] = result.recordsets;
  res.json({ period, shop, summary: summary[0] ?? {}, daily, monthly, staff, products });
}));

// Customer database for the dashboard's Customers section.
//
// WHY THE PHONE NUMBER IS THE CUSTOMER: VinSim records nearly every walk-in sale
// against a per-till account (cuscode 'CASH-OGF' / 'CAS-HCM', cusdes 'Cash
// Customer - ...'), so cuscode identifies the register, not the shopper. The only
// per-sale identifier is Invoice.Cus_phone_no, which staff capture at the till.
// Rows are therefore grouped by that number, and a name is shown only where a
// real one was typed into cusdes - never guessed from anything else.
//
// This is the one endpoint that returns personal data, so it is gated on the
// 'customers' page rather than 'dashboard': a role with the dashboard but not the
// Customers page gets 403 and the browser hides the section entirely. Responses
// are no-store so phone numbers are never written to a shared or disk cache.
const CUSTOMER_SORTS = {
  orders: 'orders DESC, spend DESC, phone',
  spend: 'spend DESC, orders DESC, phone',
  recent: 'lastPurchase DESC, orders DESC, phone',
  oldest: 'firstPurchase ASC, orders DESC, phone',
  name: 'CASE WHEN name IS NULL THEN 1 ELSE 0 END, name ASC, phone',
};
// A number used on more than this many invoices is treated as a counter or
// placeholder number re-used at the till, not one person. It is still shown -
// the data is the data - but the UI flags it so nobody reads it as one shopper.
const SHARED_NUMBER_ORDERS = 50;

router.get('/customer-insights', requirePage('customers'), wrap(async (req, res) => {
  const shop = typeof req.query.shop === 'string' ? req.query.shop.trim() : 'all';
  if (!shop || shop.length > 30) return res.status(400).json({ error: 'Invalid shop: expected a branch code' });

  const sort = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'orders';
  if (!Object.hasOwn(CUSTOMER_SORTS, sort)) {
    return res.status(400).json({ error: `Invalid sort: expected one of ${Object.keys(CUSTOMER_SORTS).join(', ')}` });
  }
  // Never interpolated from the request: `sort` is a key into a fixed map above.
  const orderBy = CUSTOMER_SORTS[sort];

  const rawSearch = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 40) : '';
  // LIKE wildcards in a search box would otherwise let '%' scan everything.
  const search = rawSearch ? rawSearch.replace(/[\[\]%_]/g, (ch) => `[${ch}]`) : null;

  const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);

  const request = (await getPool()).request()
    .input('shop', sql.VarChar(30), shop)
    .input('search', sql.NVarChar(60), search)
    .input('sharedAt', sql.Int, SHARED_NUMBER_ORDERS)
    .input('limit', sql.Int, limit)
    .input('offset', sql.Int, offset);

  const result = await request.query(`
    -- Same source and same net-sales formula as /sales-insights, so the totals
    -- here reconcile with the All-time sales tile. Cancelled invoices live in
    -- dbo.Canceled_Invoice and so are already excluded.
    DECLARE @lines TABLE (
      phone varchar(20), invoiceNo varchar(40), saleDate date,
      accountName varchar(50), revenue float
    );
    INSERT INTO @lines
    SELECT LTRIM(RTRIM(ISNULL(i.Cus_phone_no, ''))),
           RTRIM(i.ino),
           CAST(i.idate AS date),
           CASE WHEN RTRIM(ISNULL(i.cusdes, '')) <> ''
                 AND RTRIM(ISNULL(i.cusdes, '')) NOT LIKE 'Cash Customer%'
                THEN RTRIM(i.cusdes) END,
           i.iquan * i.icost - ISNULL(i.itemdiscount, 0)
    FROM dbo.Invoice i
    WHERE (@shop = 'all' OR i.branch = @shop)
      AND LTRIM(RTRIM(ISNULL(i.Cus_phone_no, ''))) <> '';

    DECLARE @people TABLE (
      phone varchar(20), name varchar(50), orders int, spend float,
      firstPurchase date, lastPurchase date
    );
    INSERT INTO @people
    SELECT phone, MAX(accountName), COUNT(DISTINCT invoiceNo), SUM(revenue),
           MIN(saleDate), MAX(saleDate)
    FROM @lines GROUP BY phone;

    SELECT COUNT(*) AS customers,
           ISNULL(SUM(CASE WHEN name IS NOT NULL THEN 1 ELSE 0 END), 0) AS named,
           ISNULL(SUM(CASE WHEN orders > 1 THEN 1 ELSE 0 END), 0) AS repeatCustomers,
           ISNULL(SUM(CASE WHEN orders > @sharedAt THEN 1 ELSE 0 END), 0) AS sharedNumbers,
           ISNULL(SUM(orders), 0) AS totalOrders,
           ISNULL(SUM(spend), 0) AS totalSpend,
           -- Invoices with no number recorded at all, so the gap is stated rather than hidden.
           (SELECT COUNT(DISTINCT RTRIM(i.ino)) FROM dbo.Invoice i
             WHERE (@shop = 'all' OR i.branch = @shop)
               AND LTRIM(RTRIM(ISNULL(i.Cus_phone_no, ''))) = '') AS ordersWithoutPhone
    FROM @people;

    SELECT COUNT(*) AS matches FROM @people
    WHERE (@search IS NULL OR phone LIKE '%' + @search + '%' ESCAPE '[' OR name LIKE '%' + @search + '%' ESCAPE '[');

    SELECT phone, name, orders, spend,
           CONVERT(varchar(10), firstPurchase, 23) AS firstPurchase,
           CONVERT(varchar(10), lastPurchase, 23) AS lastPurchase
    FROM @people
    WHERE (@search IS NULL OR phone LIKE '%' + @search + '%' ESCAPE '[' OR name LIKE '%' + @search + '%' ESCAPE '[')
    ORDER BY ${orderBy}
    OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;
  `);

  const [summary = [], matched = [], customers = []] = result.recordsets;
  res.set('Cache-Control', 'no-store');
  res.json({
    shop, sort, limit, offset,
    search: rawSearch,
    sharedNumberThreshold: SHARED_NUMBER_ORDERS,
    summary: summary[0] ?? {},
    matches: matched[0]?.matches ?? 0,
    customers,
  });
}));

router.get('/metrics/:id', wrap(async (req, res) => {
  const metric = metrics.find((m) => m.id === req.params.id);
  if (!metric) return res.status(404).json({ error: 'Unknown metric' });
  if (!(await canAccessPage(roleForUser(req.user), metric.page))) {
    return res.status(403).json({ error: 'You do not have access to this page' });
  }

  const request = (await getPool()).request();
  for (const name of metric.params ?? []) {
    const handler = PARAMS[name];
    const raw = req.query[name];
    const error = handler(request, typeof raw === 'string' ? raw.trim() : raw === undefined ? '' : null);
    if (error) return res.status(400).json({ error: `Invalid ${name}: ${error}` });
  }

  const result = await request.query(metric.sql);
  res.json({ rows: result.recordset });
}));

// Every query parameter a metric may accept. Each handler validates the raw
// string and binds typed SQL inputs; it returns an error message if invalid.
const PARAMS = {
  from: (request, raw) => dateParam(request, 'from', raw),
  to: (request, raw) => dateParam(request, 'to', raw),
  // A calendar year, bound as @yearStart / @yearEnd (exclusive) so date indexes can be used.
  year: (request, raw) => {
    const year = raw ? Number(raw) : new Date().getFullYear();
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return 'expected a year like 2025';
    request.input('yearStart', sql.Date, new Date(Date.UTC(year, 0, 1)));
    request.input('yearEnd', sql.Date, new Date(Date.UTC(year + 1, 0, 1)));
  },
  month: (request, raw) => {
    const month = raw ? Number(raw) : 0;
    if (!Number.isInteger(month) || month < 0 || month > 12) return 'expected 0 for all months or a month from 1 to 12';
    request.input('month', sql.Int, month);
  },
  rankBy: (request, raw) => {
    const value = raw || 'qty';
    if (!['qty', 'revenue'].includes(value)) return "expected 'qty' or 'revenue'";
    request.input('rankBy', sql.VarChar(10), value);
  },
  // A single day (YYYY-MM-DD); empty means "today" in Sri Lanka time, resolved in SQL.
  date: (request, raw) => dateParam(request, 'date', raw),
  // 'all' or any branch code as stored in dbo.Invoice.branch. Not restricted to a
  // fixed list: a sale invoiced from a location other than the two malls (e.g. a
  // transfer destination used for website orders) must still be filterable.
  // This is a bound SQL parameter, not interpolated, so an unknown value is safe
  // and simply matches zero rows.
  shop: (request, raw) => {
    const value = raw || 'all';
    if (value.length > 30) return 'expected a branch code';
    request.input('shop', sql.VarChar(30), value);
  },
  category: (request, raw) => {
    if (!raw || raw.length > 100) return 'expected a category name';
    request.input('category', sql.NVarChar(100), raw);
  },
  top: (request, raw) => {
    const top = raw ? Number(raw) : 1;
    if (!Number.isInteger(top) || top < 1 || top > 10) return 'expected a number from 1 to 10';
    request.input('top', sql.Int, top);
  },
};

function dateParam(request, name, raw) {
  if (raw === null || (raw && !DATE_RE.test(raw))) return 'expected YYYY-MM-DD';
  request.input(name, sql.Date, raw ? new Date(raw) : null);
}

// Schema explorer: tables and their columns.
explorer.get('/schema', requirePage('explorer'), wrap(async (_req, res) => {
  const result = await (await getPool()).request().query(`
    SELECT c.TABLE_SCHEMA AS [schema], c.TABLE_NAME AS [table], c.COLUMN_NAME AS [column],
           c.DATA_TYPE AS [type], c.IS_NULLABLE AS [nullable]
    FROM INFORMATION_SCHEMA.COLUMNS c
    JOIN INFORMATION_SCHEMA.TABLES t
      ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
    WHERE t.TABLE_TYPE IN ('BASE TABLE', 'VIEW')
    ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION`);

  const tables = new Map();
  for (const r of result.recordset) {
    if (isBlocked(r.schema, r.table)) continue;
    const key = `${r.schema}.${r.table}`;
    if (!tables.has(key)) tables.set(key, { schema: r.schema, table: r.table, columns: [] });
    tables.get(key).columns.push({ name: r.column, type: r.type, nullable: r.nullable === 'YES' });
  }
  res.json([...tables.values()]);
}));

// Binary/spatial columns (e.g. Stock.pics images) are not sent to the browser.
const HIDDEN_TYPES = new Set(['image', 'varbinary', 'binary', 'timestamp', 'geography', 'geometry', 'hierarchyid']);
// Types SQL Server can't sort by.
const UNSORTABLE_TYPES = new Set(['text', 'ntext', 'xml', ...HIDDEN_TYPES]);
const quote = (id) => `[${id.replace(/]/g, ']]')}]`;

// Page through all rows of a table. The table and column names come from the
// catalog, never from user input, so identifiers can't be injected.
explorer.get('/tables/:schema/:table/rows', requirePage('explorer'), wrap(async (req, res) => {
  const { schema, table } = req.params;
  if (isBlocked(schema, table)) return res.status(404).json({ error: 'Unknown table' });
  const pageSize = Math.min(Math.max(parseInt(req.query.pageSize, 10) || 100, 1), 1000);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const pool = await getPool();

  const meta = await pool.request()
    .input('schema', sql.NVarChar, schema)
    .input('table', sql.NVarChar, table)
    .query(`
      SELECT c.COLUMN_NAME AS name, c.DATA_TYPE AS type,
             CASE WHEN k.COLUMN_NAME IS NULL THEN 0 ELSE 1 END AS isPk, k.ORDINAL_POSITION AS pkOrder
      FROM INFORMATION_SCHEMA.COLUMNS c
      LEFT JOIN INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
        ON tc.TABLE_SCHEMA = c.TABLE_SCHEMA AND tc.TABLE_NAME = c.TABLE_NAME AND tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
      LEFT JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
        ON k.CONSTRAINT_NAME = tc.CONSTRAINT_NAME AND k.TABLE_SCHEMA = c.TABLE_SCHEMA
       AND k.TABLE_NAME = c.TABLE_NAME AND k.COLUMN_NAME = c.COLUMN_NAME
      WHERE c.TABLE_SCHEMA = @schema AND c.TABLE_NAME = @table
      ORDER BY c.ORDINAL_POSITION`);
  const columns = meta.recordset;
  if (!columns.length) return res.status(404).json({ error: 'Unknown table' });

  const visible = columns.filter((c) => !HIDDEN_TYPES.has(c.type));
  const hidden = columns.filter((c) => HIDDEN_TYPES.has(c.type)).map((c) => c.name);

  // Stable ordering so pages don't overlap: primary key if there is one, otherwise every sortable column.
  const pk = columns.filter((c) => c.isPk).sort((a, b) => a.pkOrder - b.pkOrder);
  const orderCols = pk.length ? pk : columns.filter((c) => !UNSORTABLE_TYPES.has(c.type));
  const orderBy = orderCols.length ? orderCols.map((c) => quote(c.name)).join(', ') : '(SELECT NULL)';

  const from = `${quote(schema)}.${quote(table)}`;
  const selectList = visible.map((c) => quote(c.name)).join(', ');
  const [countResult, rowsResult] = await Promise.all([
    pool.request().query(`SELECT COUNT_BIG(*) AS total FROM ${from}`),
    pool.request()
      .input('start', sql.BigInt, (page - 1) * pageSize + 1)
      .input('end', sql.BigInt, page * pageSize)
      .query(`
        SELECT ${selectList} FROM (
          SELECT ${selectList}, ROW_NUMBER() OVER (ORDER BY ${orderBy}) AS __rn FROM ${from}
        ) x WHERE __rn BETWEEN @start AND @end ORDER BY __rn`),
  ]);

  res.json({
    rows: rowsResult.recordset,
    total: Number(countResult.recordset[0].total),
    page,
    pageSize,
    hiddenColumns: hidden,
  });
}));

if (explorerEnabled) router.use(explorer);

export default router;
