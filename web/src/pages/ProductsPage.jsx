/**
 * Products — one page, four tabs.
 *
 * Website catalogue, Website stock and Sub-products used to be three separate
 * menu entries editing three views of what is now a single table
 * (product_options + option_stock). They are tabs here instead.
 *
 * Their PERMISSION ids are unchanged — 'catalogue', 'webstock', 'subproducts'
 * and 'product-studio' are still what the server grants and checks, so existing
 * role grants keep working and a user only sees the tabs they are allowed.
 * Flavours, Items & prices and Stock by location stay as their own pages: the
 * first is shared vocabulary, the other two are read-only POS reports.
 */
import { useMemo, useState } from 'react';
import { Tabs, Text } from '@mantine/core';
import ProductStudioPage from './ProductStudioPage.jsx';
import WebsiteCataloguePage from './WebsiteCataloguePage.jsx';
import WebsiteStockPage from './WebsiteStockPage.jsx';
import SubProductsPage from './SubProductsPage.jsx';

const TABS = [
  { id: 'product-studio', label: 'Products', hint: 'Add a product, upload photos and build Options', render: () => <ProductStudioPage /> },
  { id: 'catalogue', label: 'Website content', hint: 'Storefront copy, category and sizes', render: () => <WebsiteCataloguePage /> },
  { id: 'webstock', label: 'Stock', hint: 'Split each shop’s POS stock into Options', render: () => <WebsiteStockPage /> },
  { id: 'subproducts', label: 'All options', hint: 'Every Option across all products and shops', render: () => <SubProductsPage /> },
];

export default function ProductsPage({ user }) {
  // The server is the authority; this only decides what is worth drawing.
  const allowed = useMemo(
    () => TABS.filter((tab) => user?.pages?.includes(tab.id)),
    [user],
  );
  const [active, setActive] = useState(allowed[0]?.id ?? null);

  if (!allowed.length) return <Text c="dimmed">You do not have access to any product pages.</Text>;

  // Only the open tab is mounted: each of these fetches the whole catalogue on
  // mount, and rendering all four would make the same request four times.
  const current = allowed.find((tab) => tab.id === active) ?? allowed[0];

  return (
    <Tabs value={current.id} onChange={setActive} keepMounted={false}>
      <Tabs.List mb="lg">
        {allowed.map((tab) => (
          <Tabs.Tab key={tab.id} value={tab.id}>{tab.label}</Tabs.Tab>
        ))}
      </Tabs.List>
      <Text size="sm" c="dimmed" mb="md">{current.hint}</Text>
      {current.render()}
    </Tabs>
  );
}
