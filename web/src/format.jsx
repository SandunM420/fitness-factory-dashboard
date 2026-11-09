// Number formats and small display helpers shared by every page.
import { Text } from '@mantine/core';

export const num = new Intl.NumberFormat();
export const money = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', maximumFractionDigits: 0 });
export const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

/** "10:42" style time for "updated ..." labels. */
export const shortTime = (date) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * A 'YYYY-MM-DD' day from SQL Server, as "3 Nov 2026". Read in UTC on purpose:
 * the API sends a bare calendar day, so shifting it into the browser's zone
 * would move a Sri Lankan sale onto the day before.
 */
export const dayLabel = (value) => (value
  ? new Date(value).toLocaleDateString('en-LK', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  : '–');

/**
 * A headline amount with "LKR" set small and dim beside tabular digits, so
 * columns of money line up and the currency never competes with the number.
 */
export function MoneyValue({ value }) {
  return (
    <span className="money-value">
      <span className="money-code">LKR</span>
      <span className="money-amount">{num.format(Math.round(value ?? 0))}</span>
    </span>
  );
}

/** Placeholder for an empty value. */
export const Dash = () => <Text span c="dimmed">–</Text>;

/** Month picker options; '0' means the whole year. */
export const MONTHS = [
  'All months', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
].map((label, index) => ({ value: String(index), label }));
