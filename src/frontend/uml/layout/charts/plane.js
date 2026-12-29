/**
 * plane.js — a plane on which things stand by two numbers from 0 to 1 (quadrant chart, Wardley map): where that is, and
 * what a drop and an arrow key make of the numbers (pure, no DOM).
 */
import { clamp } from '../geometry.js';

/** A number from 0 to 1; what is not said stands in the middle. */
const unit = (value) => clamp(Number.isFinite(value) ? value : 0.5, 0, 1);
const thousandth = (value) => Math.round(clamp(value, 0, 1) * 1000) / 1000;

/** The plane in the rect `plot`: `across` and `upward` are the properties an item stands by. */
export function planeOf(plot, across, upward) {
    const x = (value) => plot.x + unit(value) * plot.w;
    const y = (value) => plot.y + (1 - unit(value)) * plot.h;
    return {
        x, y, unit,
        at: (element) => ({ x: x(element[across]), y: y(element[upward]) }),
        place: (p) => ({ props: { [across]: thousandth((p.x - plot.x) / plot.w), [upward]: thousandth((plot.y + plot.h - p.y) / plot.h) } }),
        /** One hundredth that way; null at the edge. */
        nudge: (element, dx, dy) => {
            const from = [unit(element[across]), unit(element[upward])];
            const to = [thousandth(from[0] + dx * 0.01), thousandth(from[1] - dy * 0.01)];
            return to[0] === from[0] && to[1] === from[1] ? null : { props: { [across]: to[0], [upward]: to[1] } };
        },
    };
}
