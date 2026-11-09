import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Box, Group, Paper, SegmentedControl, SimpleGrid, Skeleton, Stack, Text, Title } from '@mantine/core';
import { MonthPickerInput } from '@mantine/dates';
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getJson } from '../api.js';
import StatCard from '../components/StatCard.jsx';
import { compact, money, num } from '../format.jsx';
import { axisTick, gridStroke, tooltipProps } from '../charts.js';

const SHOPS = [
  { value: 'all', label: 'All shops' },
  { value: 'HCM', label: 'HCM' },
  { value: 'One_Galle_Face', label: 'OGF' },
];
const COLORS = ['#3b82f6', '#f97316', '#22c55e', '#a855f7', '#eab308', '#06b6d4', '#ec4899', '#6366f1'];
const todayPeriod = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit' }).format(new Date());

function toPeriodString(val) {
  if (!val) return '';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d{4}-\d{2}$/.test(trimmed)) return trimmed;
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 7);
    const d = new Date(trimmed);
    if (!isNaN(d.getTime())) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      return `${y}-${m}`;
    }
  }
  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }
  return '';
}

function parsePeriodToDate(periodStr) {
  if (!periodStr) return new Date();
  if (periodStr instanceof Date && !isNaN(periodStr.getTime())) return periodStr;
  const match = String(periodStr).match(/^(\d{4})-(\d{2})$/);
  if (!match) return new Date();
  const [, y, m] = match;
  return new Date(Number(y), Number(m) - 1, 1);
}

const monthLabel = (value) => {
  const p = toPeriodString(value);
  if (!p) return '—';
  return new Date(`${p}-01T00:00:00Z`).toLocaleDateString('en-LK', { month: 'short', year: 'numeric', timeZone: 'UTC' });
};
const dateLabel = (value) => value ? new Date(value).toLocaleDateString('en-LK', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'first recorded sale';
const pctChange = (value, previous) => previous > 0 ? ((value - previous) / previous) * 100 : null;

function forecast(months, selectedPeriod) {
  const completed = months.filter((row) => row.month < todayPeriod() && row.month <= selectedPeriod).slice(-6);
  if (completed.length < 6) return null;
  const recent = completed.slice(-3);
  const estimate = recent.reduce((sum, row) => sum + row.revenue, 0) / recent.length;
  const errors = completed.slice(3).map((row, index) => Math.abs(row.revenue - (
    completed.slice(index, index + 3).reduce((sum, candidate) => sum + candidate.revenue, 0) / 3
  )));
  const mae = errors.length ? errors.reduce((sum, value) => sum + value, 0) / errors.length : estimate * 0.15;
  // Forecast the next calendar month (not the unfinished current month).
  const nextDate = new Date(`${todayPeriod()}-01T00:00:00Z`);
  nextDate.setUTCMonth(nextDate.getUTCMonth() + 1);
  return {
    month: nextDate.toISOString().slice(0, 7), estimate,
    low: Math.max(0, estimate - mae), high: estimate + mae,
  };
}

function Delta({ value, previous, noun = 'last month' }) {
  const change = pctChange(value, previous);
  if (change === null) return <Text size="xs" c="dimmed">No comparable {noun} data</Text>;
  const up = change >= 0;
  return <Text component="span" size="xs" c={up ? 'green.5' : 'red.5'}>{up ? '▲' : '▼'} {Math.abs(change).toFixed(1)}% vs {noun}</Text>;
}

function MoneyValue({ value }) {
  return (
    <span className="money-value">
      <span className="money-code">LKR</span>
      <span className="money-amount">{num.format(value)}</span>
    </span>
  );
}

export default function SalesInsightsDashboard() {
  const [period, setPeriod] = useState(todayPeriod);
  const [shop, setShop] = useState('all');
  const [productMetric, setProductMetric] = useState('revenue');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const cleanPeriod = toPeriodString(period) || todayPeriod();
  const periodDate = useMemo(() => parsePeriodToDate(cleanPeriod), [cleanPeriod]);
  const maxSelectableDate = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
  }, []);

  useEffect(() => {
    const signal = { cancelled: false };
    setLoading(true); setError('');
    getJson(`/sales-insights?period=${cleanPeriod}&shop=${encodeURIComponent(shop)}`)
      .then((next) => { if (!signal.cancelled) setData(next); })
      .catch((e) => { if (!signal.cancelled) setError(e.message); })
      .finally(() => { if (!signal.cancelled) setLoading(false); });
    return () => { signal.cancelled = true; };
  }, [cleanPeriod, shop]);

  const prediction = useMemo(() => cleanPeriod === todayPeriod() ? forecast(data?.monthly ?? [], cleanPeriod) : null, [data, cleanPeriod]);
  const history = useMemo(() => {
    const rows = (data?.monthly ?? []).map((row) => ({ ...row, label: monthLabel(row.month), actual: row.revenue }));
    if (prediction && !rows.some((row) => row.month === prediction.month)) {
      if (rows.length) rows[rows.length - 1].forecast = rows[rows.length - 1].actual;
      rows.push({ ...prediction, label: monthLabel(prediction.month), forecast: prediction.estimate });
    }
    else if (prediction) rows.forEach((row) => { if (row.month === prediction.month) row.forecast = prediction.estimate; });
    return rows.slice(-10);
  }, [data, prediction]);
  const summary = data?.summary ?? {};
  const coverage = summary.totalRevenue > 0 ? (summary.costedRevenue / summary.totalRevenue) * 100 : 0;
  const currentMonth = cleanPeriod === todayPeriod();

  const products = data?.products ?? [];
  const productRevenueTotal = useMemo(() => products.reduce((sum, p) => sum + (p.revenue || 0), 0), [products]);
  const productUnitsTotal = useMemo(() => products.reduce((sum, p) => sum + (p.units || 0), 0), [products]);

  return (
    <Stack gap="lg">
      <Paper p="md" className="sales-toolbar">
        <Group justify="space-between" align="flex-end" gap="md">
          <Box>
            <Text fw={700}>Sales performance</Text>
            <Text size="sm" c="dimmed">Completed POS sales · Sri Lanka dates · LKR</Text>
          </Box>
          <Group gap="sm" align="flex-end">
            <SegmentedControl aria-label="Shop" value={shop} onChange={setShop} data={SHOPS} />
            <MonthPickerInput
              label="Month"
              aria-label="Select month"
              value={periodDate}
              onChange={(value) => {
                const next = toPeriodString(value);
                setPeriod(next || todayPeriod());
              }}
              maxDate={maxSelectableDate}
              valueFormat="MMMM YYYY"
              w={180}
            />
          </Group>
        </Group>
      </Paper>
      {error && <Alert color="red" title="Could not load sales dashboard">{error}</Alert>}
      {loading && !data ? <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }}>{[1,2,3,4].map((i) => <Skeleton key={i} height={116} radius="md" />)}</SimpleGrid> : (
        <>
          <Box className={`sales-kpi-grid${loading ? ' is-refreshing' : ''}`}>
            <StatCard label="Net sales" value={<MoneyValue value={summary.revenue ?? 0} />} hint={<Delta value={summary.revenue ?? 0} previous={summary.previousRevenue ?? 0} />} />
            <StatCard label="Gross profit" value={summary.grossProfit == null ? 'Unavailable' : <MoneyValue value={summary.grossProfit} />} hint={summary.grossProfit == null ? 'No historical costs recorded' : `${coverage.toFixed(1)}% of sales has cost data`} />
            <StatCard label="Completed orders" value={num.format(summary.orders ?? 0)} hint={<Delta value={summary.orders ?? 0} previous={summary.previousOrders ?? 0} />} />
            <StatCard label="Average order" value={summary.averageOrder == null ? '—' : <MoneyValue value={summary.averageOrder} />} hint="Net sales ÷ completed orders" />
            <StatCard label="All-time sales" value={<MoneyValue value={summary.allTimeRevenue ?? 0} />} hint={`Since ${dateLabel(summary.firstSale)}`} />
          </Box>

          <Paper className={loading ? 'is-refreshing' : ''}>
            <Group justify="space-between" mb="xs">
              <Box><Title order={3} size="h5">Monthly sales and next-month outlook</Title><Text size="sm" c="dimmed">Actual sales are solid; forecast is dashed and uses the latest 3 completed months.</Text></Box>
              {prediction ? <Badge color="orange" variant="light">Forecast {money.format(prediction.estimate)}</Badge> : <Badge color="gray" variant="light">Forecast unavailable</Badge>}
            </Group>
            <ResponsiveContainer width="100%" height={300}>
              <ComposedChart data={history} margin={{ top: 12, right: 16, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
                <XAxis dataKey="label" tick={axisTick} /><YAxis tickFormatter={(v) => compact.format(v)} tick={axisTick} width={70} />
                <Tooltip {...tooltipProps} formatter={(v, name, item) => name === 'Forecast' ? [money.format(v), `Forecast (${money.format(item.payload.low)}–${money.format(item.payload.high)})`] : [money.format(v), name]} />
                <Bar dataKey="actual" name="Actual sales" fill="#3b82f6" radius={[5,5,0,0]} maxBarSize={48} />
                <Line dataKey="forecast" name="Forecast" stroke="#f97316" strokeWidth={3} strokeDasharray="7 5" connectNulls dot={{ r: 5, fill: '#f97316' }} />
              </ComposedChart>
            </ResponsiveContainer>
            <Text size="xs" c="dimmed">{prediction
              ? `Likely range: ${money.format(prediction.low)} to ${money.format(prediction.high)}, based on recent forecast error. This is a planning estimate, not a target.`
              : currentMonth ? 'A forecast appears after six complete months of real sales history.' : 'Choose the current month to see the next-month forecast.'}</Text>
          </Paper>

          <SimpleGrid cols={{ base: 1, lg: 2 }}>
            <Paper className={loading ? 'is-refreshing' : ''}>
              <Title order={3} size="h5">Best performers</Title>
              <Text size="sm" c="dimmed" mb="sm">Ranked by net sales{data?.staff?.[0] ? ` · Top: ${data.staff[0].staff}` : ''}</Text>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={data?.staff ?? []} layout="vertical" margin={{ left: 8, right: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={gridStroke} />
                  <XAxis type="number" tickFormatter={(v) => compact.format(v)} tick={axisTick} />
                  <YAxis type="category" dataKey="staff" width={105} tick={axisTick} />
                  <Tooltip {...tooltipProps} formatter={(v, _n, item) => [money.format(v), `${item.payload.orders} orders`]} />
                  <Bar dataKey="revenue" name="Net sales" radius={[0,5,5,0]}>{(data?.staff ?? []).map((row, i) => <Cell key={row.staff} fill={COLORS[i % COLORS.length]} />)}</Bar>
                </BarChart>
              </ResponsiveContainer>
            </Paper>

            <Paper className={loading ? 'is-refreshing' : ''}>
              <Group justify="space-between" align="flex-start" mb="sm" wrap="wrap" gap="xs">
                <Box>
                  <Title order={3} size="h5">Best-selling products</Title>
                  <Text size="sm" c="dimmed">
                    Top {products.length > 0 ? products.length : 8} breakdown · {productMetric === 'revenue' ? 'by net sales' : 'by units sold'}
                  </Text>
                </Box>
                <SegmentedControl
                  size="xs"
                  value={productMetric}
                  onChange={setProductMetric}
                  data={[
                    { label: 'Revenue', value: 'revenue' },
                    { label: 'Units', value: 'units' },
                  ]}
                />
              </Group>

              {products.length === 0 ? (
                <Box py="xl" ta="center">
                  <Text c="dimmed" size="sm">No completed sales recorded for this month.</Text>
                </Box>
              ) : (
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" align="center">
                  <Box style={{ height: 260, position: 'relative' }}>
                    <ResponsiveContainer width="100%" height={260}>
                      <PieChart margin={{ top: 0, bottom: 0, left: 0, right: 0 }}>
                        <Pie
                          data={products}
                          dataKey={productMetric}
                          nameKey="itemName"
                          cx="50%"
                          cy="50%"
                          innerRadius={55}
                          outerRadius={85}
                          paddingAngle={3}
                          isAnimationActive={false}
                        >
                          {products.map((entry, index) => (
                            <Cell key={`cell-${entry.itemCode || index}`} fill={COLORS[index % COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip
                          {...tooltipProps}
                          formatter={(val, _name, item) => {
                            const total = productMetric === 'revenue' ? productRevenueTotal : productUnitsTotal;
                            const share = total > 0 ? ((val / total) * 100).toFixed(1) : '0.0';
                            const formatted = productMetric === 'revenue' ? money.format(val) : `${num.format(val)} units`;
                            return [`${formatted} (${share}%)`, item.payload.itemName];
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    <Box style={{
                      position: 'absolute',
                      top: '50%',
                      left: '50%',
                      transform: 'translate(-50%, -50%)',
                      textAlign: 'center',
                      pointerEvents: 'none',
                    }}>
                      <Text size="xs" c="dimmed" fw={600} tt="uppercase">
                        {productMetric === 'revenue' ? 'Top Sales' : 'Top Units'}
                      </Text>
                      <Text size="sm" fw={700}>
                        {productMetric === 'revenue' ? compact.format(productRevenueTotal) : num.format(productUnitsTotal)}
                      </Text>
                    </Box>
                  </Box>

                  <Stack gap="xs" style={{ maxHeight: 270, overflowY: 'auto', paddingRight: 4 }}>
                    {products.map((product, index) => {
                      const total = productMetric === 'revenue' ? productRevenueTotal : productUnitsTotal;
                      const currentVal = product[productMetric] || 0;
                      const share = total > 0 ? ((currentVal / total) * 100).toFixed(1) : '0.0';
                      return (
                        <Group key={product.itemCode} wrap="nowrap" justify="space-between" gap="xs">
                          <Group wrap="nowrap" gap="xs" style={{ minWidth: 0, flex: 1 }}>
                            <Box className="rank-dot" style={{ background: COLORS[index % COLORS.length], flexShrink: 0 }}>
                              {index + 1}
                            </Box>
                            <Box style={{ minWidth: 0, flex: 1 }}>
                              <Text size="xs" fw={600} truncate title={product.itemName}>
                                {product.itemName}
                              </Text>
                              <Text size="xs" c="dimmed">
                                {productMetric === 'revenue'
                                  ? `${num.format(product.units)} units · ${share}%`
                                  : `${money.format(product.revenue)} · ${share}%`}
                              </Text>
                            </Box>
                          </Group>
                          <Text size="xs" fw={700} style={{ whiteSpace: 'nowrap' }}>
                            {productMetric === 'revenue' ? money.format(product.revenue) : `${num.format(product.units)} u`}
                          </Text>
                        </Group>
                      );
                    })}
                  </Stack>
                </SimpleGrid>
              )}
            </Paper>
          </SimpleGrid>
          <Text size="xs" c="dimmed">{currentMonth ? 'Current month totals are month-to-date.' : `Showing the full month of ${monthLabel(cleanPeriod)}.`} Cancelled and refunded invoices are excluded from net sales ({summary.excludedCanceledOrders ?? 0} cancelled records, {money.format(summary.excludedRefundAmount ?? 0)} marked as refunded for this sale month). Gross profit excludes lines without a recorded cost ({summary.uncostedLines ?? 0} this month).</Text>
        </>
      )}
    </Stack>
  );
}
