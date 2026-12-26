import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

// Serves the built site from `out/` the way GitHub Pages does. `next start` can't: it needs a server build.
const out = fileURLToPath(new URL('../out/', import.meta.url));
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.map': 'application/json', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8',
};

export async function serveSite(port = 0) {
  const page = await readFile(join(out, 'index.html'), 'utf8')
    .catch(() => { throw new Error('Run `npm run build` first. There is no site in out/.'); });
  // The build has its folder name, such as /Terrain-Lab, in every address.
  const base = /src="([^"]*)\/_next\//.exec(page)?.[1] ?? '';
  const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    const file = path.startsWith(`${base}/`) && normalize(path.slice(base.length + 1) || 'index.html');
    try {
      if (!file || file.startsWith('..')) throw new Error('Outside the site');
      const body = await readFile(join(out, file));
      response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch { response.writeHead(404).end('Not found'); }
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${base}/`,
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }),
  };
}

if (import.meta.main) console.log(`Serving the built site at ${(await serveSite(4321)).url}`);
