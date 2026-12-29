/**
 * rack.js — the rack diagram: racks side by side on one floor, seen from the front, with the devices in them.
 *
 * The units are numbered from the bottom, as on the rails of a rack. A device takes `heightUnits` of them, from its
 * `rackPosition` upwards. One that would stand in another device or stick out of the rack is drawn in the nearest place
 * that is free, its outline dashed; one that says no position takes the lowest free place. What fits in nowhere (or is
 * in no rack) is left to the caller, who shows it below.
 */
import { shapeOps } from '../../render/custom-shape.js';
import { beforeAlong, nearest } from './common.js';

const CAP = 6;               // the frame above the highest and below the lowest unit
const POST = 10;             // the right-hand rail (the left one holds the numbers)

const count = (value, otherwise) => (value >= 1 ? Math.round(value) : otherwise);

export function layoutRack(chart) {
    const { style, origin, config } = chart;
    const { width = 230, rail = 26, gap = 50, units: usual = 24, colors = {}, signs = {} } = config;
    const lineHeight = chart.measure('0').h;
    const unit = Math.max(config.unit ?? 20, Math.ceil(lineHeight) + 4);
    const across = rail + width + POST;
    const heightOf = (item) => count(item?.element.heightUnits, 1);

    // ── who stands where: places = Map id → { at (the lowest unit), n (units), moved } ──
    const fits = (rack, at, n, id = null) => at >= 1 && at + n - 1 <= rack.units
        && ![...rack.places].some(([other, place]) => other !== id && place.at < at + n && at < place.at + place.n);
    /** The lowest unit of the free place for n units that is nearest to `want`, or null. */
    const room = (rack, n, want, id = null) => nearest(
        Array.from({ length: Math.max(0, rack.units - n + 1) }, (_, i) => i + 1).filter((at) => fits(rack, at, n, id)), (at) => Math.abs(at - want));
    const racks = chart.of('rack').map((item, i) => {
        const rack = { id: item.id, item, units: count(item.element.rackUnits, usual), x: origin.x + i * (across + gap), places: new Map() };
        const devices = chart.members(item.id).filter((member) => member.kind === 'rackDevice');
        const wish = (device) => count(device.element.rackPosition, null);
        for (const device of devices) if (wish(device) && fits(rack, wish(device), heightOf(device))) rack.places.set(device.id, { at: wish(device), n: heightOf(device), moved: false });
        const waiting = devices.filter((device) => !rack.places.has(device.id));
        for (const device of [...waiting.filter(wish), ...waiting.filter((d) => !wish(d))]) {
            const at = room(rack, heightOf(device), wish(device) || 1);
            if (at) rack.places.set(device.id, { at, n: heightOf(device), moved: !!wish(device) });
        }
        rack.title = chart.measure(item.element.name, { width: across, bold: true }).h || lineHeight;
        rack.tall = rack.units * unit + CAP * 2;
        return rack;
    });
    const floor = origin.y + Math.max(0, ...racks.map((rack) => rack.title + 6 + rack.tall));

    // ── drawing ──
    const parts = new Map();
    for (const rack of racks) {
        const { item, x } = rack;
        const frame = { x, y: floor - rack.tall, w: across, h: rack.tall };
        rack.bottom = floor - CAP;
        const left = x + rail, right = left + width;
        const ops = [{ op: 'rect', ...frame, stroke: item.style.stroke, fill: item.style.fill, lineWidth: item.style.lineWidth }];
        const thin = { stroke: '--cl-border', lineWidth: 1 };
        for (let i = 0; i <= rack.units; i += 1) ops.push({ op: 'line', x1: left, y1: rack.bottom - i * unit, x2: right, y2: rack.bottom - i * unit, ...thin });
        for (const at of [left, right]) ops.push({ op: 'line', x1: at, y1: rack.bottom - rack.units * unit, x2: at, y2: rack.bottom, ...thin });
        for (let i = 1; i <= rack.units; i += 1) {
            ops.push(...chart.text(i, { x, y: rack.bottom - i * unit, w: rail - 5, h: unit, align: 'right', size: -2, color: '--cl-text-secondary' }).ops);
        }
        const title = chart.text(item.element.name, { x, y: frame.y - 6 - rack.title, w: across, h: rack.title, bold: true });
        ops.push(...title.ops);
        parts.set(rack.id, { rect: frame, ops, behind: true, label: title.rect || { x: x + across / 2, y: frame.y - 6 - lineHeight, w: 1, h: lineHeight } });

        for (const [id, place] of rack.places) {
            const device = chart.item(id);
            const type = device.element.rackDeviceType || 'server';
            const rect = { x: left + 2, y: rack.bottom - (place.at + place.n - 1) * unit + 1, w: width - 4, h: place.n * unit - 2 };
            // (a type without a colour of its own is plain, unless the user gave the device one)
            const own = { ...device.element.style, ...device.view.style };
            const paint = type in colors ? chart.paint(device, colors[type]) : { stroke: own.stroke || '--cl-text-secondary', fill: own.fill || item.style.fill, lineWidth: device.style.lineWidth };
            // (the ground first: the lines of the units would shine through)
            const front = [{ op: 'rect', ...rect, stroke: null, fill: item.style.fill }, { op: 'rect', ...rect, ...paint, ...(place.moved ? { dash: [5, 3] } : {}) }];
            const sign = signs[type];
            if (sign) front.push(...shapeOps(sign, { x: rect.x + rect.w - 8 - sign.w, y: rect.y + (rect.h - sign.h) / 2, w: sign.w, h: sign.h }, { ...style, stroke: paint.stroke, lineWidth: 1 }));
            const name = chart.text(device.element.name, {
                x: rect.x + 8, y: rect.y, w: rect.w - 16 - (sign ? sign.w + 8 : 0), h: rect.h, align: 'left', maxLines: Math.max(1, Math.floor(rect.h / lineHeight)),
            });
            parts.set(id, { rect, ops: [...front, ...name.ops], label: name.rect || { x: rect.x + 8, y: rect.y + (rect.h - lineHeight) / 2, w: 1, h: lineHeight } });
        }
    }

    return {
        parts,
        place: (p, { kind, id }) => {
            if (kind === 'rack') return { before: beforeAlong(racks, p.x, (rack) => rack.x + across / 2, id) };
            const rack = nearest(racks, ({ x }) => Math.max(x - p.x, p.x - x - across, 0));
            if (!rack) return {};
            const n = heightOf(chart.item(id));
            const at = Math.round((rack.bottom - p.y) / unit - n / 2) + 1;
            return { container: rack.id, props: { rackPosition: Math.max(1, Math.min(rack.units - n + 1, at)) } };
        },
        // a rack changes places with the one beside it; a device moves up or down to the next place it fits in, or into the next rack
        nudge: (id, dx, dy) => {
            const index = racks.findIndex((rack) => rack.id === id || rack.places.has(id));
            const rack = racks[index];
            if (!rack) return null;
            if (rack.id === id) return racks[index + dx] && dx ? { before: dx < 0 ? racks[index - 1].id : racks[index + 2]?.id ?? null } : null;
            const { at, n } = rack.places.get(id);
            if (dx) {
                const to = racks[index + dx] && room(racks[index + dx], n, at);
                return to ? { container: racks[index + dx].id, props: { rackPosition: to } } : null;
            }
            for (let next = at - dy; next >= 1 && next + n - 1 <= rack.units; next -= dy) {
                if (fits(rack, next, n, id)) return { container: rack.id, props: { rackPosition: next } };
            }
            return null;
        },
    };
}
