import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const origin = 'https://fitnessfactory.lk';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const admin = await readFile('deploy/dist/admin/index.html', 'utf8');
const bundle = admin.match(/src="([^"]+\.js)"/)?.[1];
if (!bundle?.startsWith('/admin/assets/')) throw new Error('Admin bundle missing from release');
for (const [url, file, type] of [
  ['/admin/', 'deploy/dist/admin/index.html', 'text/html'],
  [bundle, `deploy/dist${bundle}`, 'javascript'],
  ['/brand/logo.png', 'deploy/dist/brand/logo.png', 'image/png'],
]) {
  const response = await fetch(`${origin}${url}?release=${process.env.GITHUB_RUN_ID || Date.now()}`, {
    cache: 'no-store', signal: AbortSignal.timeout(30000),
  });
  if (!response.ok || !response.headers.get('content-type')?.includes(type)) {
    throw new Error(`${url}: unexpected HTTP status or content type (${response.status})`);
  }
  if (hash(Buffer.from(await response.arrayBuffer())) !== hash(await readFile(file))) {
    throw new Error(`${url}: live file differs from this release; check application root and Passenger restart`);
  }
  console.log(`Verified ${url}`);
}
