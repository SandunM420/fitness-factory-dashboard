import { cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'dist');

// The policy pages quote real-world facts. Shipping one that still reads
// "[delivery charge]" would fail a payment-gateway review and mislead
// customers, so the deployable site is not assembled until every detail is
// filled in. Developing and previewing stay unblocked: only this step stops.
const { business } = await import(pathToFileURL(path.join(root, 'storefront/src/business.js')).href);
const unfilled = Object.entries(business)
  .filter(([, v]) => typeof v === 'string' && v.startsWith('[') && v.endsWith(']'));
// Blocking locally would be wrong: it leaves the previous dist/ in place, so
// the site served at localhost silently stays stale. Warn here, and fail only
// where the output is actually published (CI, or an explicit --strict).
const strict = process.env.CI === 'true' || process.argv.includes('--strict');
if (unfilled.length) {
  console.error(`\n${strict ? 'Cannot assemble the site' : 'WARNING — not ready to publish'}: ${unfilled.length} business detail(s) in storefront/src/business.js are still placeholders.\n`);
  for (const [key, value] of unfilled) console.error(`  ${key.padEnd(18)} ${value}`);
  console.error(strict
    ? '\nFill them in, then run this again.\n'
    : '\nBuilding anyway so you can preview it. Do NOT deploy or submit to PayHere until these are filled.\n');
  if (strict) process.exit(1);
}

await rm(output, { recursive: true, force: true });
await mkdir(path.join(output, 'admin'), { recursive: true });
await cp(path.join(root, 'storefront/dist'), output, { recursive: true });
await cp(path.join(root, 'web/dist'), path.join(output, 'admin'), { recursive: true });
