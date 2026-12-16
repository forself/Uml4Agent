/**
 * diff.js — line diff of two texts for the "write back to code" preview (pure, no dependencies).
 *
 *   diffLines(before, after)       → [{ op: ' ' | '+' | '-', text }]
 *   unifiedDiff(before, after, n)  → the changed lines with `n` lines of context, hunks separated by `@@ -a +b @@`
 *   diffStat(before, after)        → { added, removed }
 *
 * Common head and tail are stripped first, so the quadratic part only sees the region that changed; a region too
 * large for the table is reported as "remove all, add all" rather than blocking the page.
 */
const MAX_CELLS = 4_000_000;

const linesOf = (text) => { const lines = String(text ?? '').split(/\r?\n/); if (lines.length && lines[lines.length - 1] === '') lines.pop(); return lines; };

export function diffLines(before, after) {
    const a = linesOf(before);
    const b = linesOf(after);
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
    const out = [];
    for (let i = 0; i < head; i += 1) out.push({ op: ' ', text: a[i] });
    const x = a.slice(head, a.length - tail);
    const y = b.slice(head, b.length - tail);
    if (x.length * y.length > MAX_CELLS) {
        for (const text of x) out.push({ op: '-', text });
        for (const text of y) out.push({ op: '+', text });
    } else {
        // longest common subsequence, table filled from the end so the walk below runs forward
        const w = y.length + 1;
        const table = new Uint32Array((x.length + 1) * w);
        for (let i = x.length - 1; i >= 0; i -= 1) {
            for (let j = y.length - 1; j >= 0; j -= 1) {
                table[i * w + j] = x[i] === y[j] ? table[(i + 1) * w + j + 1] + 1 : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
            }
        }
        let i = 0;
        let j = 0;
        while (i < x.length && j < y.length) {
            if (x[i] === y[j]) { out.push({ op: ' ', text: x[i] }); i += 1; j += 1; }
            else if (table[(i + 1) * w + j] >= table[i * w + j + 1]) { out.push({ op: '-', text: x[i] }); i += 1; }
            else { out.push({ op: '+', text: y[j] }); j += 1; }
        }
        for (; i < x.length; i += 1) out.push({ op: '-', text: x[i] });
        for (; j < y.length; j += 1) out.push({ op: '+', text: y[j] });
    }
    for (let i = a.length - tail; i < a.length; i += 1) out.push({ op: ' ', text: a[i] });
    return out;
}

export function diffStat(before, after) {
    let added = 0;
    let removed = 0;
    for (const line of diffLines(before, after)) { if (line.op === '+') added += 1; else if (line.op === '-') removed += 1; }
    return { added, removed };
}

export function unifiedDiff(before, after, context = 3) {
    const lines = diffLines(before, after);
    const keep = new Array(lines.length).fill(false);
    lines.forEach((line, i) => {
        if (line.op === ' ') return;
        for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k += 1) keep[k] = true;
    });
    const out = [];
    let oldNo = 0;
    let newNo = 0;
    let inHunk = false;
    lines.forEach((line, i) => {
        if (line.op !== '+') oldNo += 1;
        if (line.op !== '-') newNo += 1;
        if (!keep[i]) { inHunk = false; return; }
        if (!inHunk) {
            out.push(`@@ -${line.op === '+' ? oldNo + 1 : oldNo} +${line.op === '-' ? newNo + 1 : newNo} @@`);
            inHunk = true;
        }
        out.push(`${line.op} ${line.text}`);
    });
    return out.join('\n');
}
