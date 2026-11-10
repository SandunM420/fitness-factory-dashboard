import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Badge, Box, Button, Group, Paper, Select, Skeleton, Stack, Switch, Table, Text, TextInput, Title, Tooltip,
} from '@mantine/core';
import { getJson } from '../api.js';
import { dayLabel, money, num } from '../format.jsx';

/**
 * The Customers section of the sales dashboard: one row per customer with their
 * contact number, how many completed orders they have bought, and the first and
 * last dates they bought.
 *
 * WHO COUNTS AS A CUSTOMER. VinSim books almost every walk-in against a per-till
 * account ("Cash Customer - OGF"), so the invoice's customer code is the register,
 * not the shopper. The phone number staff capture at the till is the only
 * per-sale identifier, so rows are grouped by it. A name appears only where one
 * was actually typed in; the rest read "Not recorded" rather than being guessed.
 *
 * PERSONAL DATA. This is the only part of the dashboard that shows contact
 * details. The API requires the Customers page permission, so a role with the
 * dashboard but not Customers gets 403 and this component renders nothing at
 * all. Numbers are also hidden behind a switch, so the page can be shown on a
 * shared screen or screenshotted without spilling them.
 */

const SORTS = [
  { value: 'orders', label: 'Most orders' },
  { value: 'spend', label: 'Highest spend' },
  { value: 'recent', label: 'Bought most recently' },
  { value: 'oldest', label: 'Longest-standing' },
  { value: 'name', label: 'Name (A–Z)' },
];
const PAGE_SIZE = 25;

/** 0771234567 -> 077 ••• 567: enough to recognise a row, not enough to dial or copy. */
const maskPhone = (phone) => (phone && phone.length >= 6
  ? `${phone.slice(0, 3)} ••• ${phone.slice(-3)}`
  : '•••');

/** A compact label-over-number stat, so the card carries its own context. */
function MiniStat({ label, value, hint }) {
  return (
    <Box style={{ minWidth: 0 }}>
      <Text size="xs" c="dimmed" tt="uppercase" fw={600} lts={0.5}>{label}</Text>
      <Text fz={22} fw={700} lh={1.25} style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Text>
      {hint && <Text size="xs" c="dimmed">{hint}</Text>}
    </Box>
  );
}

export default function CustomerDatabase({ shop }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('orders');
  const [page, setPage] = useState(0);
  const [reveal, setReveal] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);
  // The very first render is a skeleton; later loads dim the card in place so
  // the table does not collapse and jump every time a filter changes.
  const loadedOnce = useRef(false);

  // One request per pause in typing rather than one per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search.trim()); setPage(0); }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => { setPage(0); }, [shop, sort]);

  useEffect(() => {
    const signal = { cancelled: false };
    setLoading(true); setError('');
    const params = new URLSearchParams({
      shop, sort, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE),
    });
    if (query) params.set('search', query);
    getJson(`/customer-insights?${params}`)
      .then((next) => { if (!signal.cancelled) { setData(next); loadedOnce.current = true; } })
      .catch((e) => {
        if (signal.cancelled) return;
        // Not an error worth shouting about: this role simply may not see contact data.
        if (e.status === 403) setForbidden(true);
        else setError(e.message);
      })
      .finally(() => { if (!signal.cancelled) setLoading(false); });
    return () => { signal.cancelled = true; };
  }, [shop, sort, query, page]);

  const summary = data?.summary ?? {};
  const rows = data?.customers ?? [];
  const matches = data?.matches ?? 0;
  const threshold = data?.sharedNumberThreshold ?? 50;
  const from = matches === 0 ? 0 : page * PAGE_SIZE + 1;
  const to = Math.min(matches, (page + 1) * PAGE_SIZE);
  const unnamed = useMemo(
    () => Math.max((summary.customers ?? 0) - (summary.named ?? 0), 0),
    [summary.customers, summary.named],
  );

  if (forbidden) return null;

  return (
    <Paper className={loading && loadedOnce.current ? 'is-refreshing' : ''}>
      <Group justify="space-between" align="flex-start" mb="sm" wrap="wrap" gap="sm">
        <Box style={{ minWidth: 0 }}>
          <Group gap="xs" wrap="nowrap">
            <Title order={3} size="h5">Customer database</Title>
            <Badge color="orange" variant="light">Personal data</Badge>
          </Group>
          <Text size="sm" c="dimmed">
            One row per contact number captured at the till · all-time, not the selected month · follows the shop filter
          </Text>
        </Box>
        <Switch
          checked={reveal}
          onChange={(event) => setReveal(event.currentTarget.checked)}
          label="Show full numbers"
          aria-label="Show full contact numbers"
        />
      </Group>

      {error && <Alert color="red" title="Could not load the customer database" mb="sm">{error}</Alert>}

      {!data && loading ? <Skeleton height={320} radius="md" /> : (
        <>
          <Group gap="xl" mb="md" wrap="wrap">
            <MiniStat label="Customers" value={num.format(summary.customers ?? 0)} hint="Distinct contact numbers" />
            <MiniStat
              label="Repeat buyers"
              value={num.format(summary.repeatCustomers ?? 0)}
              hint={summary.customers > 0
                ? `${(((summary.repeatCustomers ?? 0) / summary.customers) * 100).toFixed(1)}% bought more than once`
                : 'No sales recorded'}
            />
            <MiniStat
              label="With a name"
              value={num.format(summary.named ?? 0)}
              hint={`${num.format(unnamed)} have a number only`}
            />
            <MiniStat
              label="Orders covered"
              value={num.format(summary.totalOrders ?? 0)}
              hint={`${money.format(summary.totalSpend ?? 0)} of net sales`}
            />
          </Group>

          <Group gap="sm" mb="sm" wrap="wrap">
            <TextInput
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
              placeholder="Search name or number"
              aria-label="Search customers by name or contact number"
              w={240}
            />
            <Select
              value={sort}
              onChange={(value) => value && setSort(value)}
              data={SORTS}
              aria-label="Sort customers"
              allowDeselect={false}
              w={200}
            />
            <Text size="sm" c="dimmed">
              {matches === 0 ? 'No matching customers' : `Showing ${num.format(from)}–${num.format(to)} of ${num.format(matches)}`}
            </Text>
          </Group>

          <Box style={{ overflowX: 'auto' }}>
            <Table striped highlightOnHover style={{ minWidth: 680 }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Customer</Table.Th>
                  <Table.Th>Contact number</Table.Th>
                  <Table.Th ta="right">Orders</Table.Th>
                  <Table.Th ta="right">Total spend</Table.Th>
                  <Table.Th>First purchase</Table.Th>
                  <Table.Th>Last purchase</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={6}>
                      <Text c="dimmed" size="sm" py="md" ta="center">
                        {query ? `No customer matches “${query}”.` : 'No completed sales recorded yet.'}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ) : rows.map((row) => (
                  <Table.Tr key={row.phone}>
                    <Table.Td>
                      {row.name
                        ? <Text size="sm" fw={600} truncate title={row.name}>{row.name}</Text>
                        : <Text size="sm" c="dimmed">Not recorded</Text>}
                    </Table.Td>
                    <Table.Td style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                      {reveal ? row.phone : maskPhone(row.phone)}
                    </Table.Td>
                    <Table.Td ta="right" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                      {num.format(row.orders)}
                      {row.orders > threshold && (
                        <Tooltip
                          multiline
                          w={240}
                          label={`Used on ${num.format(row.orders)} invoices — almost certainly a counter or staff number re-used at the till, not one shopper.`}
                        >
                          <Badge color="yellow" variant="light" size="xs" ml={6} style={{ cursor: 'help' }}>shared?</Badge>
                        </Tooltip>
                      )}
                    </Table.Td>
                    <Table.Td ta="right" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                      {money.format(row.spend ?? 0)}
                    </Table.Td>
                    <Table.Td style={{ whiteSpace: 'nowrap' }}>{dayLabel(row.firstPurchase)}</Table.Td>
                    <Table.Td style={{ whiteSpace: 'nowrap' }}>{dayLabel(row.lastPurchase)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Box>

          {matches > PAGE_SIZE && (
            <Group justify="flex-end" gap="xs" mt="sm">
              <Button variant="default" size="xs" disabled={page === 0 || loading} onClick={() => setPage((p) => Math.max(p - 1, 0))}>
                Previous
              </Button>
              <Button variant="default" size="xs" disabled={to >= matches || loading} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </Group>
          )}

          <Text size="xs" c="dimmed" mt="sm">
            Grouped by the contact number on each completed invoice, using the same net-sales figure as the tiles above,
            so total spend reconciles with all-time sales. A name is shown only where staff typed one
            ({num.format(summary.named ?? 0)} of {num.format(summary.customers ?? 0)}); nothing is inferred.
            {(summary.sharedNumbers ?? 0) > 0 && ` ${num.format(summary.sharedNumbers)} number${summary.sharedNumbers === 1 ? '' : 's'} appear on more than ${num.format(threshold)} invoices and are flagged "shared?" — treat those as till or staff numbers rather than individuals.`}
            {(summary.ordersWithoutPhone ?? 0) > 0 && ` ${num.format(summary.ordersWithoutPhone)} completed orders have no number recorded and are not counted here.`}
          </Text>
        </>
      )}
    </Paper>
  );
}
