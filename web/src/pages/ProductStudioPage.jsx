/**
 * Products (Shopify-style) — Milestone 1 prototype.
 *
 * One place to add a product, link its read-only VinSim stock item, write the
 * storefront content, upload photos, and build Options (flavour / weight /
 * both) with per-row stock, price, image and visibility.
 *
 * IMPORTANT — this is a REVIEWABLE PROTOTYPE.
 * Everything a staff member does here is kept in the browser only
 * (React state + localStorage). Nothing is written to the live store, the
 * VinSim POS, or any production table. That is deliberate: it lets Sandun try
 * the whole workflow on a preview URL without touching real data. Wiring the
 * saves to the API, and deciding where uploaded images are stored, is the next
 * milestone — see the banner in the editor.
 *
 * Naming follows Lead's review: "Option" (not variant/sub-product),
 * "Linked stock item (VinSim)", and Stock is a field on each Option.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon, Alert, Badge, Box, Button, Card, Code, FileButton, Group, Image, Loader, Paper,
  Radio, ScrollArea, Select, SimpleGrid, Stack, Switch, Table, TagsInput, Text, TextInput,
  Textarea, ThemeIcon, Tooltip, Title,
} from '@mantine/core';
import {
  IconArrowLeft, IconChecks, IconExclamationCircle, IconEye, IconPhoto,
  IconPhotoPlus, IconPlus, IconSearch, IconStar, IconStarFilled, IconTrash, IconWand,
} from '@tabler/icons-react';
import { requestJson } from '../api.js';
import { money } from '../format.jsx';
import { notify } from '../notify.js';

const statusColor = { draft: 'gray', active: 'green', archived: 'orange' };
const STORE_KEY = 'ff.product-studio.drafts.v1';

/* Sample catalogue used only when the live /catalog/products call fails — e.g.
 * on a preview deployment with no database wired. It keeps this prototype fully
 * explorable without ever connecting to production data. The real page uses the
 * live payload whenever it is available. */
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

/* localStorage is the prototype's "database": it survives a refresh so Sandun
 * can come back to a half-built product, but it never leaves the browser. */
const loadDrafts = () => {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch { return {}; }
};
const saveDrafts = (drafts) => {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(drafts)); } catch { /* quota — prototype only */ }
};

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
  images: [],            // { id, name, dataUrl, scope:'cover'|'flavour'|'weight'|'combo', flavour, weight }
  coverId: null,
  variantType: 'flavour', // 'flavour' | 'weight' | 'both'
  flavourOptions: [],     // flavours the product actually sells
  weightOptions: [],      // weights the product actually sells
  options: [],            // { id, flavour, weight, sku, qty, price, imageId, visible }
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
      rows.push(existing ? { ...existing, sku } : { id: key, flavour, weight, sku, qty: 0, price: '', imageId: null, visible: true });
    }
  }
  return rows;
}

/* ------------------------------------------------------------------- Editor */
function ProductEditor({ product, data, initialDraft, onBack, onSaved }) {
  const [draft, setDraft] = useState(() => initialDraft || blankDraft(product));
  const [showPreview, setShowPreview] = useState(true);
  const [preview, setPreview] = useState({ flavour: '', weight: '' });
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));

  const linked = useMemo(
    () => data.products.find((p) => p.itemCode === draft.itemCode) || product || null,
    [data, draft.itemCode, product],
  );
  const posTotal = linked ? Object.values(linked.pos || {}).reduce((a, b) => a + (Number(b) || 0), 0) : 0;

  // If the linked item already has website content, it is already set up.
  const alreadySetUp = linked && draft.itemCode && (linked.website?.title || linked.website?.status === 'active') && !initialDraft;

  const addFiles = useCallback((files) => {
    Array.from(files || []).forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => setDraft((d) => {
        const img = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: file.name, dataUrl: reader.result, scope: 'flavour', flavour: '', weight: '' };
        return { ...d, images: [...d.images, img], coverId: d.coverId || img.id };
      });
      reader.readAsDataURL(file);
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

  // Inline "not ready to publish" flags — same rules the API enforces today.
  const issues = [];
  if (!draft.itemCode) issues.push('Link a stock item (VinSim) — you can’t publish until it’s linked.');
  if (!draft.title) issues.push('Add a website title.');
  if (!draft.brand) issues.push('Add a brand.');
  if (!draft.category) issues.push('Choose one of the six website categories.');
  if (!draft.options.length) issues.push('Add at least one Option.');
  if (!draft.images.length) issues.push('Upload at least one photo and pick a cover.');
  const allocated = draft.options.reduce((sum, v) => sum + (Number(v.qty) || 0), 0);
  const overStock = draft.itemCode && allocated > posTotal;

  const imageChoices = draft.images.map((i, idx) => ({ value: i.id, label: i.name || `Photo ${idx + 1}` }));
  const posItemOptions = data.products.map((p) => ({ value: p.itemCode, label: `${p.itemName} · ${p.itemCode}` }));

  const save = () => { onSaved(draft); notify.success('Draft saved in this browser (prototype — not published).'); };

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
          <Button color="orange" onClick={save}>Save draft</Button>
        </Group>
      </Group>

      <Alert color="yellow" variant="light" icon={<IconExclamationCircle size={18} />} title="Prototype preview — nothing is saved to the live store">
        Try the full workflow here. Drafts are kept in this browser only; the live website, the VinSim POS and production data are untouched. Photos are previewed locally — in production they’ll be stored in a dedicated image store (recommended: Vercel Blob). Saving to the real catalogue is the next milestone.
      </Alert>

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
              <Title order={3} fz="md">Photos</Title>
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
                      <Card.Section><Image src={img.dataUrl} h={110} fit="cover" alt={img.name} /></Card.Section>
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
                    <Table.Th>Price override</Table.Th><Table.Th>Photo</Table.Th><Table.Th>Shown</Table.Th><Table.Th>Visible</Table.Th><Table.Th />
                  </Table.Tr></Table.Thead>
                  <Table.Tbody>
                    {draft.options.map((v) => {
                      const resolved = resolveImage(draft, v.flavour, v.weight);
                      const shown = v.imageId ? draft.images.find((i) => i.id === v.imageId) : resolved.img;
                      return (
                        <Table.Tr key={v.id}>
                          <Table.Td><Text size="sm" fw={600}>{[v.flavour, v.weight].filter(Boolean).join(' · ') || '—'}</Text></Table.Td>
                          <Table.Td><Code>{v.sku}</Code></Table.Td>
                          <Table.Td><TextInput w={80} size="xs" type="number" min={0} value={v.qty} onChange={(e) => setOption(v.id, { qty: e.currentTarget.value })} /></Table.Td>
                          <Table.Td><TextInput w={110} size="xs" type="number" min={0} placeholder={linked?.price ? money.format(linked.price) : 'POS'} value={v.price} onChange={(e) => setOption(v.id, { price: e.currentTarget.value })} /></Table.Td>
                          <Table.Td><Select w={140} size="xs" clearable placeholder="Auto" data={imageChoices} value={v.imageId} onChange={(id) => setOption(v.id, { imageId: id })} /></Table.Td>
                          <Table.Td>{shown ? <Image src={shown.dataUrl} w={32} h={32} radius="sm" fit="cover" alt="" /> : <Text size="xs" c="dimmed">—</Text>}</Table.Td>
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
                <Card.Section>
                  {previewResolved.img ? <Image src={previewResolved.img.dataUrl} h={220} fit="cover" alt={draft.title} />
                    : <Group justify="center" h={220}><IconPhoto size={30} /></Group>}
                </Card.Section>
                <Stack gap={6} mt="md">
                  {draft.brand && <Text size="xs" tt="uppercase" c="dimmed" fw={600}>{draft.brand}</Text>}
                  <Text fw={700}>{draft.title || 'Product title'}</Text>
                  <Text fw={700} c="orange">{previewPrice != null ? money.format(previewPrice) : 'Price from POS'}</Text>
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
  const [editing, setEditing] = useState(null); // product | 'new'
  const [drafts, setDrafts] = useState(loadDrafts);
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;

  useEffect(() => {
    requestJson('/catalog/products')
      .then(setData)
      .catch(() => setData(SAMPLE_DATA)); // preview with no DB — fall back to sample so the UI is still explorable
  }, []);

  const persist = (draft) => {
    const next = { ...draftsRef.current, [draft.itemCode || `new-${Date.now()}`]: draft };
    setDrafts(next); saveDrafts(next);
  };

  const rows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.products.filter((p) => !q || [p.itemCode, p.itemName, p.website?.title, p.website?.brand, p.website?.category]
      .some((v) => String(v ?? '').toLowerCase().includes(q)));
  }, [data, search]);

  if (!data && !error) return <Loader />;
  if (!data) return <Alert color="red" title="Could not load products">{error}</Alert>;

  if (editing) {
    const product = editing === 'new' ? null : editing;
    const initial = drafts[product?.itemCode];
    return (
      <ProductEditor product={product} data={data} initialDraft={initial}
        onBack={() => setEditing(null)}
        onSaved={(draft) => { persist(draft); setEditing(null); }} />
    );
  }

  return (
    <Stack gap="lg">
      <Alert color="yellow" variant="light" icon={<IconExclamationCircle size={18} />} title="Prototype preview">
        This is the new Shopify-style Products area for review. Opening a product or adding one lets you try the full add → upload → Options flow. Nothing is saved to the live store yet.
        {data.sample && ' Showing sample products — the live catalogue isn’t connected on this preview, so you can try the workflow safely without touching real data.'}
      </Alert>
      <Paper>
        <Group justify="space-between" align="end" wrap="wrap">
          <div><Title order={2} fz="lg">Products</Title><Text size="sm" c="dimmed">Add a product, upload photos and build Options in one place.</Text></div>
          <Group>
            <Badge color="orange" variant="light">{rows.length} of {data.products.length}</Badge>
            <Button color="orange" leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>Add product</Button>
          </Group>
        </Group>
        <TextInput mt="md" placeholder="Search product, code, brand or category" leftSection={<IconSearch size={16} />}
          value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
      </Paper>
      <Paper p={0} style={{ overflow: 'hidden' }}>
        <ScrollArea>
          <Table verticalSpacing="sm" horizontalSpacing="md" miw={820} highlightOnHover>
            <Table.Thead><Table.Tr>
              <Table.Th>Product</Table.Th><Table.Th>Brand</Table.Th><Table.Th>Category</Table.Th>
              <Table.Th>Options</Table.Th><Table.Th>POS price</Table.Th><Table.Th>Status</Table.Th><Table.Th>Draft</Table.Th>
            </Table.Tr></Table.Thead>
            <Table.Tbody>
              {!rows.length && (
                <Table.Tr><Table.Td colSpan={7}><Text size="sm" c="dimmed" ta="center" py="md">No products match your search. Clear the search, or use “Add product” to set up a new one.</Text></Table.Td></Table.Tr>
              )}
              {rows.map((p) => {
                const d = drafts[p.itemCode];
                return (
                  <Table.Tr key={p.itemCode} style={{ cursor: 'pointer' }} onClick={() => setEditing(p)}>
                    <Table.Td><Text size="sm" fw={600}>{p.website?.title || p.itemName}</Text><Code>{p.itemCode}</Code></Table.Td>
                    <Table.Td>{p.website?.brand || '—'}</Table.Td>
                    <Table.Td>{p.website?.category || '—'}</Table.Td>
                    <Table.Td>{d?.options?.length ?? p.variants.length ?? 0}</Table.Td>
                    <Table.Td>{p.price ? money.format(p.price) : '—'}</Table.Td>
                    <Table.Td><Badge color={statusColor[(d?.status) || p.website?.status] ?? 'gray'} variant="light">{(d?.status) || p.website?.status || 'draft'}</Badge></Table.Td>
                    <Table.Td>{d ? <Badge size="sm" variant="dot" color="yellow">Saved locally</Badge> : <Text size="xs" c="dimmed">—</Text>}</Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Paper>
    </Stack>
  );
}
