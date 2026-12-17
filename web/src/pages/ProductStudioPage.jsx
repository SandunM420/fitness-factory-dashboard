/**
 * Products (Shopify-style) — Milestone 2.
 *
 * One place to add a product, link its read-only VinSim stock item, write the
 * storefront content, upload photos, and build Options (flavour / weight /
 * both) with per-row stock, price, image and visibility.
 *
 * WHAT'S REAL NOW (M2):
 *  - Saving writes the product to the website catalogue (app database), so a
 *    draft survives a reload AND a different browser. Reopen it to carry on.
 *  - Photos upload straight to a Vercel Blob store and render from there in the
 *    admin and the storefront preview, with the fallback chain exact Option
 *    photo -> flavour -> weight -> cover ("using cover photo" is shown).
 *  - The POS (VinSim) stays read-only and is only ever read for stock/price.
 *
 * Naming follows Lead's review: "Option" (not variant/sub-product),
 * "Linked stock item (VinSim)", and Stock is a field on each Option.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActionIcon, Alert, Badge, Box, Button, Card, Code, FileButton, Group, Image, Loader, Paper,
  Radio, ScrollArea, Select, SimpleGrid, Stack, Switch, Table, TagsInput, Text, TextInput,
  Textarea, ThemeIcon, Tooltip, Title,
} from '@mantine/core';
import {
  IconArrowLeft, IconChecks, IconExclamationCircle, IconEye, IconPhoto,
  IconPhotoPlus, IconPlus, IconSearch, IconStar, IconStarFilled, IconTrash, IconWand,
} from '@tabler/icons-react';
import { upload } from '@vercel/blob/client';
import { requestJson } from '../api.js';
import { money } from '../format.jsx';
import { notify } from '../notify.js';

const statusColor = { draft: 'gray', active: 'green', archived: 'orange' };

// Mirrors saleOf() in api/_src/options.js: a sale counts only when there is a
// normal price to discount and the sale price is below it. Keep the two in step
// — this one decides what staff are shown, that one what shoppers are charged.
function saleOf(option, posPrice) {
  const regular = option?.price === '' || option?.price == null ? Number(posPrice) : Number(option.price);
  const sale = option?.salePrice === '' || option?.salePrice == null ? NaN : Number(option.salePrice);
  if (!Number.isFinite(regular) || !Number.isFinite(sale) || sale >= regular) return null;
  return { regular, sale, percentOff: Math.round(((regular - sale) / regular) * 100) };
}

// Sentinel for "this field is empty" in the Status/Category/Brand filters. A
// real value can never be this, so it can't collide with one.
const NOT_SET = '\u0000not-set';

const SETUP_FILTERS = [
  { value: 'saved', label: 'Set up' },
  { value: 'new', label: 'Not set up' },
  { value: 'no-options', label: 'No Options yet' },
];

/* Sample catalogue used only when the live /catalog/products call fails — e.g.
 * on a preview deployment where the read-only POS credentials are intentionally
 * absent. It keeps the product list explorable; saving, loading and photo
 * uploads still use the real database and Blob store. */
const SAMPLE_DATA = {
  sample: true,
  websiteCategories: ['Protein', 'Creatine', 'Pre-Workouts', 'Fat Burners', 'Recovery', 'Accessories'],
  sizeUnits: ['g', 'kg', 'lb', 'ml', 'L', 'capsules', 'tablets', 'servings', 'pieces', 'unit'],
  locations: ['HCM', 'One_Galle_Face', 'Hill_Street', 'Gym_Store'],
  flavours: [
    { id: 1, name: 'Chocolate', code: 'CHOC' }, { id: 2, name: 'Vanilla', code: 'VAN' },
    { id: 3, name: 'Strawberry', code: 'STRW' }, { id: 4, name: 'Cookies & Cream', code: 'CC' },
  ],
  products: [
    {
      itemCode: 'PRT060', itemName: 'Gold Standard Whey', price: 24500, cost: 18000,
      pos: { HCM: 20, One_Galle_Face: 15, Hill_Street: 10, Gym_Store: 0 },
      website: { title: 'Gold Standard 100% Whey', brand: 'Optimum Nutrition', category: 'Protein', status: 'active' },
      variants: [{}, {}], sizes: [{ label: '1 lb' }, { label: '2 lb' }, { label: '5 lb' }],
    },
    {
      itemCode: 'CRE005', itemName: 'Micronised Creatine', price: 8900, cost: 6000,
      pos: { HCM: 30, One_Galle_Face: 12, Hill_Street: 8, Gym_Store: 5 },
      website: { title: '', brand: '', category: '', status: 'draft' },
      variants: [], sizes: [{ label: '250 g' }, { label: '500 g' }],
    },
    {
      itemCode: 'PRE012', itemName: 'Pre-Workout Nitro', price: 11500, cost: 7800,
      pos: { HCM: 9, One_Galle_Face: 6, Hill_Street: 0, Gym_Store: 0 },
      website: { title: 'Nitro Pre-Workout', brand: 'Nutrex', category: 'Pre-Workouts', status: 'draft' },
      variants: [{}], sizes: [{ label: '300 g' }],
    },
  ],
};
const slug = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8);

const blankDraft = (product) => ({
  itemCode: product?.itemCode ?? '',
  title: product?.website?.title ?? product?.itemName ?? '',
  brand: product?.website?.brand ?? '',
  category: product?.website?.category ?? '',
  description: product?.website?.description ?? '',
  benefits: product?.website?.benefits ?? '',
  ingredients: product?.website?.ingredients ?? '',
  usage: product?.website?.usage ?? '',
  warnings: product?.website?.warnings ?? '',
  status: product?.website?.status ?? 'draft',
  images: [],            // { id, url, name, scope:'cover'|'flavour'|'weight'|'combo', flavour, weight }
  coverId: null,
  variantType: 'flavour', // 'flavour' | 'weight' | 'both'
  flavourOptions: [],     // flavours the product actually sells
  weightOptions: [],      // weights the product actually sells
  options: [],            // { id, flavour, weight, sku, qty, price, salePrice, imageId, visible }
});

/* Which photo a shopper sees for a flavour/weight choice. Lead's fallback:
 * exact Option photo → flavour photo → cover. We keep a weight photo as a
 * middle step so a weight-only product still shows something, and we always
 * fall back to the cover / first image so a shopper never sees a broken image.
 * `usedCover` lets the preview say "using cover photo". */
function resolveImage(draft, flavour, weight) {
  const imgs = draft.images;
  const exact = flavour && weight && imgs.find((i) => i.scope === 'combo' && i.flavour === flavour && i.weight === weight);
  const byFlavour = flavour && imgs.find((i) => i.scope === 'flavour' && i.flavour === flavour);
  const byWeight = weight && imgs.find((i) => i.scope === 'weight' && i.weight === weight);
  const cover = imgs.find((i) => i.id === draft.coverId) || imgs[0] || null;
  const specific = exact || byFlavour || byWeight;
  return { img: specific || cover, usedCover: !specific && Boolean(cover) };
}

/* Build Options from the flavours and weights staff said they sell — only
 * those, never a full matrix to clean up. Keeps stock/price/image already set
 * on an Option that still exists. */
function buildOptions(draft) {
  const flavours = draft.variantType === 'weight' ? [''] : (draft.flavourOptions.length ? draft.flavourOptions : ['']);
  const weights = draft.variantType === 'flavour' ? [''] : (draft.weightOptions.length ? draft.weightOptions : ['']);
  const base = slug(draft.itemCode || draft.title) || 'SKU';
  const prev = new Map(draft.options.map((v) => [`${v.flavour}|${v.weight}`, v]));
  const rows = [];
  for (const flavour of flavours) {
    for (const weight of weights) {
      if (!flavour && !weight) continue;
      const key = `${flavour}|${weight}`;
      const existing = prev.get(key);
      const sku = [base, slug(flavour), slug(weight)].filter(Boolean).join('-');
      rows.push(existing ? { ...existing, sku } : { id: key, flavour, weight, sku, qty: 0, price: '', salePrice: '', imageId: null, visible: true });
    }
  }
  return rows;
}

/* ------------------------------------------------------------------- Editor */
function ProductEditor({ product, data, initialDraft, onBack, onSaved }) {
  const [draft, setDraft] = useState(() => initialDraft || blankDraft(product));
  const [showPreview, setShowPreview] = useState(true);
  const [preview, setPreview] = useState({ flavour: '', weight: '' });
  const [uploading, setUploading] = useState(0);
  const [saving, setSaving] = useState(false);
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));

  const linked = useMemo(
    () => data.products.find((p) => p.itemCode === draft.itemCode) || product || null,
    [data, draft.itemCode, product],
  );
  const posTotal = linked ? Object.values(linked.pos || {}).reduce((a, b) => a + (Number(b) || 0), 0) : 0;

  // If the linked item already has website content, it is already set up.
  const alreadySetUp = linked && draft.itemCode && (linked.website?.title || linked.website?.status === 'active') && !initialDraft;

  // Upload each file straight to Vercel Blob; store the returned public URL.
  const addFiles = useCallback((files) => {
    Array.from(files || []).forEach(async (file) => {
      setUploading((n) => n + 1);
      try {
        const result = await upload(file.name, file, {
          access: 'public',
          handleUploadUrl: '/api/catalog/product-studio/upload',
          contentType: file.type,
        });
        setDraft((d) => {
          const img = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: file.name, url: result.url, pathname: result.pathname,
            scope: 'flavour', flavour: '', weight: '',
          };
          return { ...d, images: [...d.images, img], coverId: d.coverId || img.id };
        });
      } catch (error) {
        notify.error(error?.message || `Could not upload ${file.name}`);
      } finally {
        setUploading((n) => n - 1);
      }
    });
  }, []);

  const removeImage = (id) => set({
    images: draft.images.filter((i) => i.id !== id),
    coverId: draft.coverId === id ? (draft.images.find((i) => i.id !== id)?.id ?? null) : draft.coverId,
    options: draft.options.map((v) => (v.imageId === id ? { ...v, imageId: null } : v)),
  });
  const setImage = (id, patch) => set({ images: draft.images.map((i) => (i.id === id ? { ...i, ...patch } : i)) });
  const setOption = (id, patch) => set({ options: draft.options.map((v) => (v.id === id ? { ...v, ...patch } : v)) });
  const regenerate = () => set({ options: buildOptions(draft) });

  const previewOption = draft.options.find((v) => v.flavour === preview.flavour && v.weight === preview.weight) || draft.options[0];
  const previewResolved = resolveImage(draft, previewOption?.flavour, previewOption?.weight);
  const previewPrice = previewOption?.price !== '' && previewOption?.price != null ? Number(previewOption.price) : linked?.price;
  const previewDiscount = previewOption ? saleOf(previewOption, linked?.price) : null;

  // Inline "not ready to publish" flags — same rules the API enforces.
  const issues = [];
  if (!draft.itemCode) issues.push('Link a stock item (VinSim) — you can’t publish until it’s linked.');
  if (!draft.title) issues.push('Add a website title.');
  if (!draft.brand) issues.push('Add a brand.');
  if (!draft.category) issues.push('Choose one of the six website categories.');
  if (!draft.options.length) issues.push('Add at least one Option.');
  if (draft.options.some((v) => v.salePrice !== '' && v.salePrice != null && !saleOf(v, linked?.price))) {
    issues.push('A sale price is not below its normal price — fix it or clear it.');
  }
  if (!draft.images.length) issues.push('Upload at least one photo and pick a cover.');
  const allocated = draft.options.reduce((sum, v) => sum + (Number(v.qty) || 0), 0);
  const overStock = draft.itemCode && allocated > posTotal;

  const imageChoices = draft.images.map((i, idx) => ({ value: i.id, label: i.name || `Photo ${idx + 1}` }));
  const posItemOptions = data.products.map((p) => ({ value: p.itemCode, label: `${p.itemName} · ${p.itemCode}` }));

  const save = async () => {
    if (!draft.itemCode) { notify.error('Link a stock item (VinSim) before saving.'); return; }
    setSaving(true);
    try {
      const { product: saved } = await requestJson(`/catalog/product-studio/${encodeURIComponent(draft.itemCode)}`, {
        method: 'PUT', body: draft,
      });
      setDraft(saved);
      notify.success(saved.status === 'active' ? 'Saved and published to the website catalogue.' : 'Draft saved to the website catalogue.');
      onSaved(saved);
    } catch (error) {
      notify.error(error?.message || 'Could not save — please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap="lg">
      <Group justify="space-between" wrap="wrap">
        <Group>
          <ActionIcon variant="default" size="lg" aria-label="Back to products" onClick={onBack}><IconArrowLeft size={18} /></ActionIcon>
          <div>
            <Title order={2} fz="lg">{draft.title || 'New product'}</Title>
            <Text size="sm" c="dimmed">{draft.itemCode ? <>Linked to <Code>{draft.itemCode}</Code></> : 'Not linked to a stock item yet'}</Text>
          </div>
        </Group>
        <Group>
          <Select w={150} aria-label="Status" allowDeselect={false} value={draft.status}
            onChange={(v) => set({ status: v })}
            data={[{ value: 'draft', label: 'Draft' }, { value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }]} />
          <Button variant="default" leftSection={<IconEye size={16} />} onClick={() => setShowPreview((s) => !s)}>
            {showPreview ? 'Hide preview' : 'Storefront preview'}
          </Button>
          <Button color="orange" onClick={save} loading={saving} disabled={!draft.itemCode}>
            {draft.status === 'active' ? 'Save & publish' : 'Save draft'}
          </Button>
        </Group>
      </Group>

      <SimpleGrid cols={{ base: 1, lg: showPreview ? 2 : 1 }} spacing="lg">
        <Stack gap="lg">
          {/* 1 — Linked stock item + website details */}
          <Paper>
            <Title order={3} fz="md" mb="md">Product details</Title>
            <Stack>
              <Select label="Linked stock item (VinSim)" description="Stock and the base price come from this read-only POS item." searchable
                placeholder="Search a product or code" nothingFoundMessage="No matching stock item — check the code, or ask whoever maintains VinSim."
                data={posItemOptions} value={draft.itemCode || null}
                onChange={(v) => set({ itemCode: v || '', title: draft.title || data.products.find((p) => p.itemCode === v)?.itemName || '' })} />
              {alreadySetUp && (
                <Alert color="orange" variant="light" py="xs">
                  This item is already set up as <b>{linked.website?.title || linked.itemName}</b>. Go back and open it instead of creating a duplicate.
                </Alert>
              )}
              {linked && (
                <Group gap="xs">
                  <Badge variant="light" color="gray">POS price {linked.price ? money.format(linked.price) : '—'}</Badge>
                  <Badge variant="light" color="gray">POS stock {posTotal} across {Object.keys(linked.pos || {}).length} locations</Badge>
                </Group>
              )}
              <TextInput label="Website title" maxLength={160} value={draft.title} onChange={(e) => set({ title: e.currentTarget.value })} />
              <Group grow>
                <TextInput label="Brand" maxLength={100} value={draft.brand} onChange={(e) => set({ brand: e.currentTarget.value })} />
                <Select label="Website category" placeholder="Select category" clearable data={data.websiteCategories}
                  value={draft.category || null} onChange={(v) => set({ category: v ?? '' })} />
              </Group>
              <Textarea label="Description" minRows={3} autosize maxLength={4000} value={draft.description} onChange={(e) => set({ description: e.currentTarget.value })} />
              <Textarea label="Benefits" description="One per line" minRows={2} autosize maxLength={4000} value={draft.benefits} onChange={(e) => set({ benefits: e.currentTarget.value })} />
              <Textarea label="Ingredients" minRows={2} autosize maxLength={8000} value={draft.ingredients} onChange={(e) => set({ ingredients: e.currentTarget.value })} />
              <Group grow align="start">
                <Textarea label="How to use" minRows={2} autosize maxLength={4000} value={draft.usage} onChange={(e) => set({ usage: e.currentTarget.value })} />
                <Textarea label="Warnings" minRows={2} autosize maxLength={4000} value={draft.warnings} onChange={(e) => set({ warnings: e.currentTarget.value })} />
              </Group>
            </Stack>
          </Paper>

          {/* 2 — Photos (flavour-level is the default; exact photo is secondary) */}
          <Paper>
            <Group justify="space-between" mb="md">
              <Group gap="xs">
                <Title order={3} fz="md">Photos</Title>
                {uploading > 0 && <Group gap={6}><Loader size="xs" /><Text size="xs" c="dimmed">Uploading {uploading}…</Text></Group>}
              </Group>
              <FileButton multiple accept="image/*" onChange={addFiles}>
                {(props) => <Button {...props} size="xs" variant="light" leftSection={<IconPhotoPlus size={15} />}>Upload</Button>}
              </FileButton>
            </Group>
            <Box
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
              style={{ border: '1px dashed var(--mantine-color-default-border)', borderRadius: 'var(--mantine-radius-md)', padding: draft.images.length ? 12 : 28 }}
            >
              {!draft.images.length && (
                <Group justify="center" gap="xs"><IconPhoto size={20} /><Text size="sm" c="dimmed">Drag photos here, or use Upload. Click the star to set the cover photo.</Text></Group>
              )}
              {!!draft.images.length && (
                <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="sm">
                  {draft.images.map((img) => (
                    <Card key={img.id} p="xs" withBorder radius="md">
                      <Card.Section bg="var(--mantine-color-default-hover)" p={6}>
                        <Image src={img.url} h={110} fit="contain" alt={img.name} />
                      </Card.Section>
                      <Group justify="space-between" mt="xs" gap={4}>
                        <Tooltip label={draft.coverId === img.id ? 'Cover photo' : 'Set as cover'}>
                          <ActionIcon variant="subtle" color="orange" aria-label="Set cover" onClick={() => set({ coverId: img.id })}>
                            {draft.coverId === img.id ? <IconStarFilled size={16} /> : <IconStar size={16} />}
                          </ActionIcon>
                        </Tooltip>
                        <ActionIcon variant="subtle" color="red" aria-label="Remove photo" onClick={() => removeImage(img.id)}><IconTrash size={15} /></ActionIcon>
                      </Group>
                      {/* Default path: whole product or a flavour. */}
                      <Select size="xs" mt={4} aria-label="Photo applies to" value={img.scope} allowDeselect={false}
                        onChange={(v) => setImage(img.id, { scope: v, ...(v === 'cover' ? { flavour: '', weight: '' } : {}) })}
                        data={[
                          { value: 'cover', label: 'Whole product' },
                          { value: 'flavour', label: 'A flavour' },
                          { value: 'weight', label: 'A weight' },
                          { value: 'combo', label: 'Exact flavour + weight (specific)' },
                        ]} />
                      {(img.scope === 'flavour' || img.scope === 'combo') && (
                        <Select size="xs" mt={4} placeholder="Which flavour" data={draft.flavourOptions} value={img.flavour || null} onChange={(v) => setImage(img.id, { flavour: v || '' })} />
                      )}
                      {(img.scope === 'weight' || img.scope === 'combo') && (
                        <Select size="xs" mt={4} placeholder="Which weight" data={draft.weightOptions} value={img.weight || null} onChange={(v) => setImage(img.id, { weight: v || '' })} />
                      )}
                    </Card>
                  ))}
                </SimpleGrid>
              )}
            </Box>
            <Text size="xs" c="dimmed" mt="xs">A flavour photo covers every weight of that flavour. If a shopper picks a flavour with no photo, the cover photo is used.</Text>
          </Paper>

          {/* 3 — Options */}
          <Paper>
            <Title order={3} fz="md" mb="xs">Options</Title>
            <Text size="xs" c="dimmed" mb="md">Tick only the flavours and weights you actually sell, then generate those Options (e.g. “Chocolate, 2 kg”). Each Option gets its own stock, price and photo.</Text>
            <Radio.Group value={draft.variantType} onChange={(v) => set({ variantType: v })} mb="md">
              <Group>
                <Radio value="flavour" label="Flavour" />
                <Radio value="weight" label="Weight" />
                <Radio value="both" label="Both" />
              </Group>
            </Radio.Group>
            <Group grow align="start" mb="md">
              {draft.variantType !== 'weight' && (
                <TagsInput label="Flavours you sell" placeholder="Type and press Enter" data={data.flavours?.map((f) => f.name) || []}
                  value={draft.flavourOptions} onChange={(v) => set({ flavourOptions: v })} />
              )}
              {draft.variantType !== 'flavour' && (
                <TagsInput label="Weights you sell" placeholder="e.g. 1 kg, 2 kg" data={(product?.sizes || linked?.sizes || []).map((s) => s.label)}
                  value={draft.weightOptions} onChange={(v) => set({ weightOptions: v })} />
              )}
            </Group>
            <Button variant="light" color="orange" leftSection={<IconWand size={16} />} onClick={regenerate} mb="md">Generate Options</Button>

            {overStock && (
              <Alert color="red" variant="light" py="xs" mb="md" icon={<IconExclamationCircle size={16} />}>
                You’ve allocated {allocated} of {posTotal} in stock. Reduce the quantities so they don’t exceed what the POS holds.
              </Alert>
            )}

            {!draft.options.length ? (
              <Text size="sm" c="dimmed">No Options yet. Tick the flavours/weights above, then Generate Options.</Text>
            ) : (
              <ScrollArea>
                <Table verticalSpacing="xs" horizontalSpacing="sm" miw={720}>
                  <Table.Thead><Table.Tr>
                    <Table.Th>Option</Table.Th><Table.Th>SKU</Table.Th><Table.Th>Stock</Table.Th>
                    <Table.Th>Price</Table.Th><Table.Th>Sale price</Table.Th><Table.Th>Photo</Table.Th><Table.Th>Shown</Table.Th><Table.Th>Visible</Table.Th><Table.Th />
                  </Table.Tr></Table.Thead>
                  <Table.Tbody>
                    {draft.options.map((v) => {
                      const resolved = resolveImage(draft, v.flavour, v.weight);
                      const discount = saleOf(v, linked?.price);
                      const regular = v.price === '' || v.price == null ? Number(linked?.price) : Number(v.price);
                      const badPrice = v.salePrice !== '' && v.salePrice != null && !discount;
                      const shown = v.imageId ? draft.images.find((i) => i.id === v.imageId) : resolved.img;
                      return (
                        <Table.Tr key={v.id}>
                          <Table.Td><Text size="sm" fw={600}>{[v.flavour, v.weight].filter(Boolean).join(' · ') || '—'}</Text></Table.Td>
                          <Table.Td><Code>{v.sku}</Code></Table.Td>
                          <Table.Td><TextInput w={80} size="xs" type="number" min={0} value={v.qty} onChange={(e) => setOption(v.id, { qty: e.currentTarget.value })} /></Table.Td>
                          <Table.Td><TextInput w={110} size="xs" type="number" min={0} placeholder={linked?.price ? money.format(linked.price) : 'POS'} value={v.price} onChange={(e) => setOption(v.id, { price: e.currentTarget.value })} /></Table.Td>
                          <Table.Td>
                            <TextInput w={110} size="xs" type="number" min={0} placeholder="No sale"
                              error={badPrice} value={v.salePrice ?? ''}
                              onChange={(e) => setOption(v.id, { salePrice: e.currentTarget.value })} />
                            {discount && <Badge size="xs" color="red" variant="light" mt={4}>-{discount.percentOff}%</Badge>}
                            {badPrice && <Text size="xs" c="red" mt={4}>
                              {Number.isFinite(regular) ? `Must be below ${money.format(regular)}` : 'Set a price first'}
                            </Text>}
                          </Table.Td>
                          <Table.Td><Select w={140} size="xs" clearable placeholder="Auto" data={imageChoices} value={v.imageId} onChange={(id) => setOption(v.id, { imageId: id })} /></Table.Td>
                          <Table.Td>{shown ? <Image src={shown.url} w={32} h={32} radius="sm" fit="contain" bg="var(--mantine-color-default-hover)" alt="" /> : <Text size="xs" c="dimmed">—</Text>}</Table.Td>
                          <Table.Td><Switch size="sm" checked={v.visible} onChange={(e) => setOption(v.id, { visible: e.currentTarget.checked })} /></Table.Td>
                          <Table.Td><ActionIcon variant="subtle" color="red" aria-label="Remove Option" onClick={() => set({ options: draft.options.filter((x) => x.id !== v.id) })}><IconTrash size={15} /></ActionIcon></Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
                <Text size="xs" c={overStock ? 'red' : 'dimmed'} mt="xs">Allocated {allocated} of {posTotal} POS units. Splitting stock per location comes in a later milestone.</Text>
              </ScrollArea>
            )}
          </Paper>
        </Stack>

        {/* Right rail: readiness + live storefront preview */}
        {showPreview && (
          <Stack gap="lg">
            <Paper>
              <Group gap="xs" mb="sm">
                <ThemeIcon variant="light" color={issues.length || overStock ? 'yellow' : 'green'} size="sm">{issues.length || overStock ? <IconExclamationCircle size={14} /> : <IconChecks size={14} />}</ThemeIcon>
                <Title order={3} fz="md">{issues.length ? `${issues.length} thing${issues.length === 1 ? '' : 's'} before publish` : (overStock ? 'Fix the stock allocation' : 'Ready to publish')}</Title>
              </Group>
              {issues.length
                ? <Stack gap={4}>{issues.map((t) => <Text key={t} size="sm" c="dimmed">• {t}</Text>)}</Stack>
                : <Text size="sm" c="dimmed">All required fields are set. Publishing stays gated by your role permissions.</Text>}
            </Paper>

            <Paper>
              <Title order={3} fz="md" mb="md">Storefront preview</Title>
              <Card withBorder radius="md" p="md">
                {/* Matches the shop's product tile: a 0.86 portrait frame with the
                    photo contained, never cropped (.product-visual in the
                    storefront's styles.css). Packshots are tall, so cropping
                    them here would show staff a picture the shopper never
                    sees. */}
                <Card.Section bg="var(--mantine-color-default-hover)"
                  style={{ aspectRatio: '0.86', display: 'grid', placeItems: 'center', padding: 'var(--mantine-spacing-md)' }}>
                  {previewResolved.img
                    ? <Image src={previewResolved.img.url} w="100%" h="100%" fit="contain" alt={draft.title} />
                    : <IconPhoto size={30} />}
                </Card.Section>
                <Stack gap={6} mt="md">
                  {draft.brand && <Text size="xs" tt="uppercase" c="dimmed" fw={600}>{draft.brand}</Text>}
                  <Text fw={700}>{draft.title || 'Product title'}</Text>
                  {previewDiscount ? (
                    <Group gap="xs" align="center">
                      <Text fw={700} c="orange">{money.format(previewDiscount.sale)}</Text>
                      <Text size="sm" c="dimmed" td="line-through">{money.format(previewDiscount.regular)}</Text>
                      <Badge size="sm" color="red">-{previewDiscount.percentOff}%</Badge>
                    </Group>
                  ) : (
                    <Text fw={700} c="orange">{previewPrice != null ? money.format(previewPrice) : 'Price from POS'}</Text>
                  )}
                  {!!draft.flavourOptions.length && draft.variantType !== 'weight' && (
                    <Select size="xs" label="Flavour" data={draft.flavourOptions} value={preview.flavour || null} onChange={(v) => setPreview((p) => ({ ...p, flavour: v || '' }))} />
                  )}
                  {!!draft.weightOptions.length && draft.variantType !== 'flavour' && (
                    <Select size="xs" label="Weight" data={draft.weightOptions} value={preview.weight || null} onChange={(v) => setPreview((p) => ({ ...p, weight: v || '' }))} />
                  )}
                  {previewResolved.usedCover
                    ? <Text size="xs" c="dimmed">Using cover photo — no specific photo for this choice.</Text>
                    : <Text size="xs" c="dimmed">This is the photo and price the shopper sees for the chosen options.</Text>}
                </Stack>
              </Card>
            </Paper>
          </Stack>
        )}
      </SimpleGrid>
    </Stack>
  );
}

/* --------------------------------------------------------------------- List */
export default function ProductStudioPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState(null);
  const [categoryFilter, setCategoryFilter] = useState(null);
  const [brandFilter, setBrandFilter] = useState(null);
  const [setupFilter, setSetupFilter] = useState(null);
  const [editing, setEditing] = useState(null); // { product, draft }
  const [saved, setSaved] = useState({});        // item_code -> saved summary
  const [opening, setOpening] = useState(false);

  const loadSaved = useCallback(() => {
    requestJson('/catalog/product-studio')
      .then((r) => setSaved(Object.fromEntries((r.products || []).map((p) => [p.item_code, p]))))
      .catch(() => { /* studio list is best-effort; the POS/sample list still shows */ });
  }, []);

  // Pulled out of the effect so the banners can offer a Retry: a POS outage is
  // usually a blip, and re-reading beats telling staff to reload the browser.
  const loadCatalogue = useCallback(() => {
    setData(null);
    requestJson('/catalog/products')
      .then(setData)
      .catch(() => setData(SAMPLE_DATA)); // no POS and no API — fall back to sample so the UI is explorable
    loadSaved();
  }, [loadSaved]);

  useEffect(() => { loadCatalogue(); }, [loadCatalogue]);

  // Open a product: load its saved record if there is one, else start blank.
  const openProduct = async (product) => {
    const itemCode = product?.itemCode;
    if (!itemCode) { setEditing({ product: null, draft: blankDraft(null) }); return; }
    setOpening(true);
    try {
      const { product: existing } = await requestJson(`/catalog/product-studio/${encodeURIComponent(itemCode)}`);
      setEditing({ product, draft: existing });
    } catch {
      setEditing({ product, draft: blankDraft(product) }); // not set up yet
    } finally {
      setOpening(false);
    }
  };

  // Merge the POS/sample products with any saved-only products (saved under an
  // item code the current POS list doesn't include — e.g. on the sample preview).
  const merged = useMemo(() => {
    if (!data) return [];
    const list = [...data.products];
    const known = new Set(list.map((p) => p.itemCode));
    for (const [code, s] of Object.entries(saved)) {
      if (!known.has(code)) {
        list.push({ itemCode: code, itemName: s.title || code, price: null, pos: {}, variants: [], sizes: [],
          website: { title: s.title, brand: s.brand, category: s.category, status: s.status } });
      }
    }
    return list;
  }, [data, saved]);

  // One row model, so the filters, the table and the counts all read the same
  // values. A saved record wins over whatever the POS/sample list carries.
  const view = useMemo(() => merged.map((p) => {
    const s = saved[p.itemCode];
    return {
      p,
      s,
      code: p.itemCode,
      title: s?.title || p.website?.title || p.itemName,
      brand: s?.brand || p.website?.brand || '',
      category: s?.category || p.website?.category || '',
      status: s?.status || p.website?.status || 'draft',
      optionCount: s?.optionCount ?? p.variants?.length ?? 0,
      isSaved: Boolean(s),
    };
  }), [merged, saved]);

  // Only offer values that exist in the list, plus "not set" when some row is
  // missing one — that is how you find the products still to be filled in.
  const [statusOptions, categoryOptions, brandOptions] = useMemo(() => {
    const choices = (key) => {
      const values = [...new Set(view.map((r) => r[key]).filter(Boolean))].sort();
      const list = values.map((v) => ({ value: v, label: v }));
      if (view.some((r) => !r[key])) list.push({ value: NOT_SET, label: 'Not set' });
      return list;
    };
    return [choices('status'), choices('category'), choices('brand')];
  }, [view]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matches = (value, filter) => !filter || (filter === NOT_SET ? !value : value === filter);
    return view.filter((r) => {
      if (q && ![r.code, r.title, r.brand, r.category, r.p.itemName]
        .some((v) => String(v ?? '').toLowerCase().includes(q))) return false;
      if (!matches(r.status, statusFilter)) return false;
      if (!matches(r.category, categoryFilter)) return false;
      if (!matches(r.brand, brandFilter)) return false;
      if (setupFilter === 'saved' && !r.isSaved) return false;
      if (setupFilter === 'new' && r.isSaved) return false;
      if (setupFilter === 'no-options' && r.optionCount > 0) return false;
      return true;
    });
  }, [view, search, statusFilter, categoryFilter, brandFilter, setupFilter]);

  const filtersOn = Boolean(search || statusFilter || categoryFilter || brandFilter || setupFilter);
  const clearFilters = () => {
    setSearch('');
    setStatusFilter(null);
    setCategoryFilter(null);
    setBrandFilter(null);
    setSetupFilter(null);
  };

  if (!data && !error) return <Loader />;
  if (!data) return <Alert color="red" title="Could not load products">{error}</Alert>;

  if (editing) {
    return (
      <ProductEditor product={editing.product} data={data} initialDraft={editing.draft}
        onBack={() => setEditing(null)}
        onSaved={() => { loadSaved(); }} />
    );
  }

  return (
    <Stack gap="lg">
      {data.sample && (
        <Alert color="yellow" variant="light" icon={<IconExclamationCircle size={18} />} title="Sample stock list — this is not your catalogue"
          /* Shown whenever the catalogue call fails outright: no POS and no API.
             Nothing below is real, so say so before anyone edits against it. */>
          The product list could not be loaded, so the rows below are sample data — not your real stock items. Saving, reopening and photo uploads are fully real, so the workflow is safe to test, but check the list is live before editing a real product.
          <Button mt="sm" size="xs" variant="light" color="yellow" onClick={loadCatalogue}>Try again</Button>
        </Alert>
      )}
      {data.posUnavailable && (
        <Alert color="orange" variant="light" icon={<IconExclamationCircle size={18} />} title="Stock figures unavailable — VinSim could not be reached">
          Your saved website products are listed below and are fully editable, but stock items that only exist in the POS are missing, and stock counts and POS prices are blank. This is usually a brief network blip.
          <Button mt="sm" size="xs" variant="light" color="orange" onClick={loadCatalogue}>Try again</Button>
        </Alert>
      )}
      <Paper>
        <Group justify="space-between" align="end" wrap="wrap">
          <div><Title order={2} fz="lg">Products</Title><Text size="sm" c="dimmed">Add a product, upload photos and build Options in one place.</Text></div>
          <Group>
            <Badge color="orange" variant="light">{filtered.length} of {view.length}</Badge>
            <Button color="orange" leftSection={<IconPlus size={16} />} loading={opening} onClick={() => openProduct(null)}>Add product</Button>
          </Group>
        </Group>
        <Group mt="md" align="end" wrap="wrap" gap="sm">
          <TextInput style={{ flex: '1 1 260px' }} placeholder="Search product, code, brand or category"
            leftSection={<IconSearch size={16} />}
            value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
          <Select w={150} clearable placeholder="Status" aria-label="Filter by status"
            data={statusOptions} value={statusFilter} onChange={setStatusFilter} />
          <Select w={170} clearable searchable placeholder="Category" aria-label="Filter by category"
            data={categoryOptions} value={categoryFilter} onChange={setCategoryFilter} />
          <Select w={170} clearable searchable placeholder="Brand" aria-label="Filter by brand"
            data={brandOptions} value={brandFilter} onChange={setBrandFilter} />
          <Select w={170} clearable placeholder="Setup" aria-label="Filter by setup state"
            data={SETUP_FILTERS} value={setupFilter} onChange={setSetupFilter} />
          {filtersOn && <Button variant="subtle" color="gray" onClick={clearFilters}>Clear</Button>}
        </Group>
      </Paper>
      <Paper p={0} style={{ overflow: 'hidden' }}>
        <ScrollArea>
          <Table verticalSpacing="sm" horizontalSpacing="md" miw={820} highlightOnHover>
            <Table.Thead><Table.Tr>
              <Table.Th>Product</Table.Th><Table.Th>Brand</Table.Th><Table.Th>Category</Table.Th>
              <Table.Th>Options</Table.Th><Table.Th>POS price</Table.Th><Table.Th>Status</Table.Th><Table.Th>Saved</Table.Th>
            </Table.Tr></Table.Thead>
            <Table.Tbody>
              {!filtered.length && (
                <Table.Tr><Table.Td colSpan={7}><Text size="sm" c="dimmed" ta="center" py="md">
                  {filtersOn ? 'No products match these filters. Clear them, or use “Add product” to set up a new one.'
                    : 'No products yet. Use “Add product” to set one up.'}
                </Text></Table.Td></Table.Tr>
              )}
              {filtered.map((r) => (
                <Table.Tr key={r.code} style={{ cursor: 'pointer' }} onClick={() => openProduct(r.p)}>
                  <Table.Td><Text size="sm" fw={600}>{r.title}</Text><Code>{r.code}</Code></Table.Td>
                  <Table.Td>{r.brand || '—'}</Table.Td>
                  <Table.Td>{r.category || '—'}</Table.Td>
                  <Table.Td>{r.optionCount}</Table.Td>
                  <Table.Td>{r.p.price ? money.format(r.p.price) : '—'}</Table.Td>
                  <Table.Td><Badge color={statusColor[r.status] ?? 'gray'} variant="light">{r.status}</Badge></Table.Td>
                  <Table.Td>{r.isSaved ? <Badge size="sm" variant="dot" color="green">Saved</Badge> : <Text size="xs" c="dimmed">—</Text>}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Paper>
    </Stack>
  );
}
