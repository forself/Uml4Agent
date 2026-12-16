/**
 * dates.js — calendar dates as day numbers (pure; UTC throughout, so nothing depends on where the browser is).
 *
 * A date is written YYYY-MM-DD. Its day number is the count of days since 1970-01-01; the difference of two day
 * numbers is the number of days between the dates.
 */
const DAY_MS = 86400000;
const pad = (n, width = 2) => String(n).padStart(width, '0');

/** The day number of a date text, or null when the text is not a real date. */
export function dayNumber(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? ''));
    if (!m) return null;
    const time = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const back = new Date(time);
    if (back.getUTCFullYear() !== Number(m[1]) || back.getUTCMonth() !== Number(m[2]) - 1 || back.getUTCDate() !== Number(m[3])) return null;
    return Math.round(time / DAY_MS);
}

/** { year, month (1…12), day } of a day number. */
export function partsOf(day) {
    const date = new Date(day * DAY_MS);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** The date text of a day number. */
export function dateOf(day) {
    const { year, month, day: d } = partsOf(day);
    return `${pad(year, 4)}-${pad(month)}-${pad(d)}`;
}

/** 0 = Sunday … 6 = Saturday. */
export const weekdayOf = (day) => (((day + 4) % 7) + 7) % 7;

export const isWeekend = (day) => weekdayOf(day) === 0 || weekdayOf(day) === 6;

/** The Monday on or before a day. */
export const startOfWeek = (day) => day - ((weekdayOf(day) + 6) % 7);

export function startOfMonth(day) {
    const { year, month } = partsOf(day);
    return Math.round(Date.UTC(year, month - 1, 1) / DAY_MS);
}

/** The first day of the month after the one a day is in. */
export function startOfNextMonth(day) {
    const { year, month } = partsOf(day);
    return Math.round(Date.UTC(year, month, 1) / DAY_MS);
}

export function startOfYear(day) {
    return Math.round(Date.UTC(partsOf(day).year, 0, 1) / DAY_MS);
}

export function startOfNextYear(day) {
    return Math.round(Date.UTC(partsOf(day).year + 1, 0, 1) / DAY_MS);
}

/** A date text moved by a number of days; null when the text is no date. */
export function addDays(text, days) {
    const day = dayNumber(text);
    return day === null ? null : dateOf(day + days);
}

/** The date of "now" where the code runs — the only function here that is not the same everywhere and always. */
export function today() {
    const now = new Date();
    return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
