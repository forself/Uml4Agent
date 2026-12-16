// sync-backend-lib.mjs — keep backend/Data/BaseOrm.cs (the single-file "copy mode" of Bricks4Agent's BaseOrm)
// in step with the scaffold. Zero dependencies.
//
//   node scripts/sync-backend-lib.mjs            copy the scaffold's net10/BaseOrm.cs over the local file
//   node scripts/sync-backend-lib.mjs --ensure   copy only when the local file is missing (used before a build)
//   node scripts/sync-backend-lib.mjs --check    exit 1 when the local file is missing or differs from the scaffold
//
// The copy is a vendored source file and is committed with the project, so a clone builds without the scaffold;
// this script is how it gets refreshed (or restored). The scaffold is located the same way as for the frontend
// (env B4A_ROOT > <project>/.b4a-root > sibling search) — see scripts/resolve-b4a.mjs.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveB4a } from './resolve-b4a.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'backend', 'Data', 'BaseOrm.cs');
const relTarget = path.relative(root, target);
const mode = process.argv.includes('--check') ? 'check' : process.argv.includes('--ensure') ? 'ensure' : 'sync';
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex').slice(0, 16);

if (mode === 'ensure' && existsSync(target)) {
    console.log(`✓ ${relTarget} present (${sha(readFileSync(target))})`);
    process.exit(0);
}

let source;
try {
    const { b4aRoot } = resolveB4a(root);
    source = path.join(b4aRoot, 'packages', 'csharp', 'database', 'BaseOrm', 'net10', 'BaseOrm.cs');
    if (!existsSync(source)) throw new Error(`BaseOrm.cs not found in the scaffold (${source})`);
} catch (error) {
    if (mode === 'check' && existsSync(target)) {
        console.log(`✓ ${relTarget} present (${sha(readFileSync(target))}); scaffold not available, drift not checked`);
        process.exit(0);
    }
    console.error(`✗ ${error.message}`);
    process.exit(1);
}

const upstream = readFileSync(source);
const local = existsSync(target) ? readFileSync(target) : null;
const same = local !== null && Buffer.compare(local, upstream) === 0;

if (mode === 'check') {
    if (same) { console.log(`✓ ${relTarget} matches the scaffold (${sha(upstream)})`); process.exit(0); }
    console.error(local === null
        ? `✗ ${relTarget} is missing — run: node scripts/sync-backend-lib.mjs`
        : `✗ ${relTarget} (${sha(local)}) differs from the scaffold (${sha(upstream)}) — run: node scripts/sync-backend-lib.mjs`);
    process.exit(1);
}

if (same) {
    console.log(`✓ ${relTarget} already matches the scaffold (${sha(upstream)})`);
} else {
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, upstream);
    console.log(`✓ ${relTarget} ${local === null ? 'restored' : 'updated'} from the scaffold (${sha(upstream)})`);
}
