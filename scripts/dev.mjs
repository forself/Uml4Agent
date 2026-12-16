// dev.mjs — 開發靜態伺服器(root=專案根,lib 連結與 src 同源)。跨平台零依賴。
// Uml4Agent 客製(已列入 mechanism.json 的 customized,升級機制腳本時會跳過本檔):
//   範本原本沿用 python http.server,但它不送快取標頭,瀏覽器會用啟發式快取把剛改過的 ES module
//   當成新鮮的 → 「改了程式畫面沒變」。這裡改用 scripts/static-server.mjs(Cache-Control: no-store,
//   與瀏覽器 smoke 共用同一份),不再需要 python。
//   用法: node scripts/dev.mjs [--port 8123]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticServer } from './static-server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const i = process.argv.indexOf('--port');
const port = i > -1 ? Number(process.argv[i + 1]) : 8123;

try {
    const { baseUrl } = await createStaticServer({ root, port });
    console.log(`App:  ${baseUrl}/src/frontend/index.html`);
} catch (error) {
    console.error(error.code === 'EADDRINUSE' ? `port ${port} 已被占用(可能已有一個 dev 伺服器在跑)。` : error.message);
    process.exit(1);
}
