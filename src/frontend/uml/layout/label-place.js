/**
 * label-place.js — where on its line a label of several lines goes (a relation whose legend entry has `lines`). Pure,
 * no DOM.
 *
 * Such a label takes more room than the middle of a line often has. It stays there when nothing is in its way; else
 * it goes to the place along the line, on one side or the other, where it covers least: no shape, no name of a box, no
 * other label, and as few lines and borders of boxes as possible. What the user moved it by is added to that place.
 */
import { unionRects, expandRect, passesThrough } from './geometry.js';

const PLACES = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].flatMap((along) => [{ along }, { along, other: true }]);
const COVERED = 3;          // a shape or a text counts as much as so many lines
const MOST = 50_000;        // lines × (shapes + lines): this is done whenever the diagram is laid out, also while something is dragged

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const sidesOf = ({ x, y, w, h }) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x, y }];

/**
 * @param {object[]} edges     laid-out edges; the labels of those with spec.lines are replaced when they move
 * @param {object[]} nodes     laid-out nodes
 * @param {Function} labelsAt  (edge, { along, other }, view) → the labels of an edge at a place of its line (edgeLabels)
 * @param {object} measurer    text measurer
 */
export function placeLabels(edges, nodes, labelsAt, measurer) {
    const moving = edges.filter((edge) => edge.spec.lines && edge.labels.length);
    if (!moving.length || moving.length * (nodes.length + edges.length) > MOST) return;
    const nameOf = ({ rect, content }) => {                 // the lines of text at the top of a box that holds others
        const w = Math.max(0, ...(content.lines || []).map((line) => measurer.width(line.text, line.font))) + (content.padding ?? 0) * 2;
        return { x: content.lines?.[0]?.align === 'left' ? rect.x : rect.x + (rect.w - w) / 2, y: rect.y, w, h: content.headerH ?? 0 };
    };
    const covered = nodes.flatMap((node) => (node.isContainer ? [nameOf(node)] : [node.rect, node.labelBounds].filter(Boolean)));
    const lines = [...edges.map((edge) => edge.points), ...nodes.filter((node) => node.isContainer).map((node) => sidesOf(node.rect))];
    for (const edge of moving) {
        let best = null;
        for (const place of PLACES) {
            const box = expandRect(unionRects(labelsAt(edge, place, {}).map((label) => label.bounds)), 2);
            const cost = COVERED * covered.filter((rect) => overlap(rect, box)).length
                + lines.filter((points) => points.some((point, i) => i > 0 && passesThrough(points[i - 1], point, box))).length;
            if (!best || cost < best.cost) best = { cost, place, box };
            if (!cost) break;
        }
        covered.push(best.box);
        if (best.place !== PLACES[0]) edge.labels = labelsAt(edge, best.place, edge.view);
    }
}
