// static-server.mjs — zero-dependency static server shared by `npm run dev` and the browser smoke.
// Serves the project root (lib/ is the Bricks4Agent junction, so app and scaffold are same-origin) with
// Cache-Control: no-store, so an edited module is never served stale. Loopback only; path traversal is refused.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';

const MIME = new Map([
    ['.css', 'text/css; charset=utf-8'], ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
    ['.mjs', 'text/javascript; charset=utf-8'], ['.json', 'application/json; charset=utf-8'], ['.md', 'text/markdown; charset=utf-8'],
    ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.gif', 'image/gif'], ['.ico', 'image/x-icon'],
    ['.woff2', 'font/woff2'], ['.woff', 'font/woff'], ['.ttf', 'font/ttf'], ['.txt', 'text/plain; charset=utf-8'],
]);

/**
 * @param {object} options
 * @param {string} options.root            directory to serve
 * @param {RegExp} [options.allow]         relative paths that may be served (default: src/, lib/, docs/)
 * @param {number} [options.port]          0 = random free port
 * @param {string} [options.index]         where "/" redirects to
 * @returns {Promise<{ server: import('node:http').Server, baseUrl: string, port: number }>}
 */
export function createStaticServer({ root, allow = /^(src|lib|docs)\//, port = 0, host = '127.0.0.1', index = '/src/frontend/index.html' }) {
    const rootPrefix = `${root}${path.sep}`;
    const server = createServer((request, response) => {
        try {
            const url = new URL(request.url ?? '/', 'http://127.0.0.1');
            if (url.pathname === '/') { response.writeHead(302, { Location: index }).end(); return; }
            // the Studio probes /health to see whether the Uml4Agent backend is serving it; this server is not one
            if (url.pathname === '/health') {
                response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end('{"status":"static"}');
                return;
            }
            const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
            const resolved = path.resolve(root, relative);
            if (!allow.test(relative) || !resolved.startsWith(rootPrefix)) { response.writeHead(403).end('Forbidden'); return; }
            if (!existsSync(resolved) || !statSync(resolved).isFile()) { response.writeHead(404).end('Not Found'); return; }
            response.writeHead(200, {
                'Content-Type': MIME.get(path.extname(resolved).toLowerCase()) ?? 'application/octet-stream',
                'Cache-Control': 'no-store',
            });
            createReadStream(resolved).pipe(response);
        } catch {
            response.writeHead(500).end('Server error');
        }
    });
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
            const actual = server.address().port;
            resolve({ server, port: actual, baseUrl: `http://${host}:${actual}` });
        });
    });
}
