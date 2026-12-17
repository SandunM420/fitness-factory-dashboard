// Locations come from the database (dbo.Loca → the per-location columns of dbo.Stock),
// so nothing here decides WHICH locations exist. This only makes a code readable:
// a known code gets its shop name, anything else falls back to the code itself, so a
// location added to the POS still shows up correctly without a code change.
const NAMES = {
  HCM: 'Havelock City Mall',
  One_Galle_Face: 'One Galle Face',
};

export const locationName = (code) => NAMES[code] ?? String(code).replace(/_/g, ' ');

// Short label for tight spaces (the filter buttons): initials of the full name.
export const locationShort = (code) => {
  const name = locationName(code);
  if (name === code) return code;
  return name.split(/\s+/).map((w) => w[0]).join('').toUpperCase();
};

// A stable colour per location, for charts and cards. The two malls keep their
// established colours; anything else (a transfer/warehouse location that starts
// invoicing) gets one from a fixed palette, picked deterministically from the
// code so the same location always gets the same colour across reloads.
const KNOWN_COLORS = { HCM: '#3b82f6', One_Galle_Face: '#e5e7eb' };
const PALETTE = ['#f59e0b', '#10b981', '#a855f7', '#ef4444', '#14b8a6', '#ec4899'];
export const locationColor = (code) => {
  if (KNOWN_COLORS[code]) return KNOWN_COLORS[code];
  let hash = 0;
  for (let i = 0; i < code.length; i++) hash = (hash * 31 + code.charCodeAt(i)) >>> 0;
  return PALETTE[hash % PALETTE.length];
};
