/**
 * gantt-text.js — what the Gantt readers for Mermaid and PlantUML share: dates and lengths, days off, the dates of
 * tasks that wait for each other, and the rows and arrows all this becomes (nodes and links of the IR in common.js).
 * Pure, no DOM.
 *
 * A moment is a whole number of milliseconds since 1970, without time zones: a plan does not depend on where it is
 * read. A task lasts from one moment up to, and without, another. The model has whole days, the first and the last
 * included: planOf() rounds, and says so once.
 */
import { dateOf, dayNumber, partsOf, startOfNextMonth, today, weekdayOf } from '../model/dates.js';

export const DAY = 86_400_000;
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** A year outside these is a mistake in the text, and would make a chart nobody can look at. */
const FIRST = dayNumber('1900-01-01');
const LAST = dayNumber('2199-12-31');
const MOST = (LAST - FIRST) * DAY;                       // … and a task cannot last longer

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthOf = (word) => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;           // 0 is no month
const isoOf = (year, month, day) => `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
export const dayOf = (moment) => Math.floor(moment / DAY);
export const todayAt = () => dayNumber(today()) * DAY;

/** The moment of a day and a time, or null when there is no such day. */
function momentOf(year, month, day, { hour = 0, minute = 0, second = 0, ms = 0 } = {}) {
    const at = dayNumber(isoOf(year, month, day));
    if (at === null || at < FIRST || at > LAST || hour > 24 || minute > 59 || second > 59) return null;
    return at * DAY + ((hour * 60 + minute) * 60 + second) * 1000 + ms;
}

const WRITTEN = /^(?:the )?(?:(\d{4})([-/.])(\d\d?)\2(\d\d?)(?:[T ](\d\d?):(\d\d)(?::(\d\d)(?:\.\d+)?)?Z?)?|(\d\d?)(?:st|nd|rd|th)?(?: of)? ([a-z]{3,9}),? (\d{4})|([a-z]{3,9}) (\d\d?)(?:st|nd|rd|th)?,? (\d{4}))(?!\w)/i;

/**
 * The date a text begins with, as people write it: 2026-01-05, 2026/1/5 14:30, the 5th of January 2026, May 5, 2026.
 * @returns {{ at: number, length: number }|null} the moment, and how many characters it takes
 */
export function takeDate(text) {
    const m = WRITTEN.exec(text);
    if (!m) return null;
    let at;
    if (m[1]) at = momentOf(m[1], m[3], m[4], { hour: Number(m[5] ?? 0), minute: Number(m[6] ?? 0), second: Number(m[7] ?? 0) });
    else at = m[8] ? momentOf(m[10], monthOf(m[9]), m[8]) : momentOf(m[13], monthOf(m[11]), m[12]);
    return at === null ? null : { at, length: m[0].length };
}

const TOKEN = /YYYY|YY|M{1,4}|Do|D{1,2}|H{1,2}|h{1,2}|m{1,2}|s{1,2}|S{1,3}|[AaXx]|[^]/g;
const FIELD = { Y: 'year', M: 'month', D: 'day', H: 'hour', h: 'hour', m: 'minute', s: 'second', S: 'ms' };

/** A date in the form a format such as `DD.MM.YYYY HH:mm` gives (the tokens of Mermaid's dateFormat), or null. */
function byFormat(text, format) {
    const found = {};
    let i = 0;
    const take = (most, fits) => { const from = i; while (i < text.length && i < from + most && fits.test(text[i])) i += 1; return text.slice(from, i); };
    let half = '';
    for (const [token] of format.matchAll(TOKEN)) {
        const field = FIELD[token[0]];
        if (token === 'X' || token === 'x') {                                               // a time stamp stands alone
            const at = /^-?\d{1,15}$/.test(text) ? Number(text) * (token === 'X' ? 1000 : 1) : NaN;
            return dayOf(at) >= FIRST && dayOf(at) <= LAST ? at : null;
        }
        if (token === 'A' || token === 'a') {
            half = take(2, /[apm]/i).toLowerCase();
            if (half !== 'am' && half !== 'pm') return null;
        } else if (token.startsWith('MMM')) {
            found.month = monthOf(take(9, /[a-z]/i));
        } else if (field && (token.length > 1 || token !== 'Y')) {
            const digits = take(token === 'YYYY' ? 4 : token[0] === 'S' ? token.length : 2, /\d/);
            if (!digits) return null;
            found[field] = Number(digits) * (token[0] === 'S' ? 10 ** (3 - token.length) : 1);
            if (token === 'YY') found.year += found.year > 68 ? 1900 : 2000;
            if (token === 'Do') take(2, /[a-z]/i);
        } else if (text[i] === token) i += 1;
        else return null;
    }
    if (i < text.length || !Object.keys(found).length) return null;
    if (half) found.hour = ((found.hour ?? 0) % 12) + (half === 'pm' ? 12 : 0);
    // what the format leaves out is as now, below what it names it is the first: `MM-DD` is this year, `YYYY` its first day
    const now = partsOf(dayNumber(today()));
    const month = found.month ?? (found.year === undefined ? now.month : 1);
    const day = found.day ?? (found.year === undefined && found.month === undefined ? now.day : 1);
    return momentOf(found.year ?? now.year, month, day, found);
}

/** The moment a text says in the given format or in a form of its own (takeDate), or null. */
export function readDate(text, format) {
    const at = byFormat(text, format);
    if (at !== null) return at;
    const written = takeDate(text);
    return written?.length === text.length ? written.at : null;
}

/** So many months after a moment; from the 31st, the last day of a shorter month. */
function monthsAfter(from, months) {
    const { year, month, day } = partsOf(dayOf(from));
    const count = year * 12 + month - 1 + months;
    const first = dayNumber(isoOf(Math.floor(count / 12), (count % 12) + 1, 1));
    return (first + Math.min(day, startOfNextMonth(first) - first) - 1) * DAY + from - dayOf(from) * DAY;
}

const UNITS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: DAY, w: 7 * DAY };

/** `3d`, `1.5h`, `2w`, `1M` → milliseconds; for months and years, which are not all as long, a function of the beginning. */
export function readLength(text) {
    const m = /^(\d+(?:\.\d+)?) ?(ms|[smhdwMy])$/.exec(text);
    if (!m) return null;
    const amount = Number(m[1]);
    if (UNITS[m[2]]) return Math.min(MOST, Math.round(amount * UNITS[m[2]]));
    const months = Math.min(3600, Math.trunc(amount) * (m[2] === 'y' ? 12 : 1));
    return (from) => monthsAfter(from, months) - from;
}

/**
 * The days off: days of the week, and single days that are closed or, against their weekday, open. Work on a task
 * passes over them, except on its first day: a task that is said to begin on a Sunday does (as in Mermaid).
 * Everything is said before the first question is asked. The open days are then counted once, so the end of a long
 * task is looked up, not walked to.
 */
export function createCalendar() {
    const weekdays = new Set();
    const spans = [];
    const none = () => !weekdays.size && !spans.length;
    let open = null;                                      // the open days, in order
    let ranks = null;                                     // day − FIRST → how many open days come before it
    const count = () => {
        const size = LAST - FIRST + 1;
        const closed = new Uint8Array(size);
        for (const weekday of weekdays) for (let i = (weekday - weekdayOf(FIRST) + 7) % 7; i < size; i += 7) closed[i] = 1;
        for (const { from, to, off } of spans) closed.fill(off ? 1 : 0, from - FIRST, to - FIRST + 1);
        open = [];
        ranks = new Int32Array(size);
        for (let i = 0; i < size; i += 1) { ranks[i] = open.length; if (!closed[i]) open.push(FIRST + i); }
    };
    const rankOf = (day) => {
        if (none() || day < FIRST) return day - FIRST;
        if (!open) count();
        return day > LAST ? open.length + day - LAST - 1 : ranks[day - FIRST];
    };
    const nth = (rank) => (none() || rank < 0 ? FIRST + rank : rank < open.length ? open[rank] : LAST + 1 + rank - open.length);
    return {
        /** Close a day of the week (0 = Sunday), or open it again. Not the last open one: false. */
        weekday(day, off) {
            if (!off) weekdays.delete(day);
            else if (weekdays.size === 6 && !weekdays.has(day)) return false;
            else weekdays.add(day);
            return true;
        },
        /** Close or open the days from one moment to another, both included. */
        days(from, to, off) { spans.push({ from: dayOf(from), to: dayOf(to), off }); },
        /** How many days of a week are worked. */
        week: () => 7 - weekdays.size,
        /** The moment itself, or the beginning of the next open day when its day is closed. */
        nextOpen(moment) { const next = nth(rankOf(dayOf(moment))); return next === dayOf(moment) ? moment : next * DAY; },
        /** When work of this length is done that begins at `from`. */
        after(from, length) {
            const day = dayOf(from);
            const rest = length - ((day + 1) * DAY - from);                                 // after the first day
            if (rest <= 0) return from + length;
            const more = Math.ceil(rest / DAY);
            return nth(rankOf(day + 1) + more - 1) * DAY + rest - (more - 1) * DAY;
        },
        /** When work of this length has to begin that is done at `to`. */
        before(to, length) {
            const day = dayOf(to - 1);
            const rest = length - (to - day * DAY);                                         // before the last day
            if (rest <= 0) return to - length;
            const more = Math.ceil(rest / DAY);
            return (nth(rankOf(day) - more) + more) * DAY - rest;
        },
    };
}

/**
 * Give every task its `from` and `to`, those it waits for first. What a task may say:
 *   from, to    moments the text names
 *   length      see readLength; without one, and without an end, it takes a day
 *   waits       [{ task, type: 'FS' | 'SS' | 'FF' | 'SF', lag?, working? }]   lag in milliseconds, working: of open days.
 *               It begins when the last one it waits for allows it; it ends when the first of those does before whose
 *               beginning it has to end (SF)
 *   milestone   true: it does not wait for the next open day
 * A task that says nothing about its place begins at `start`, one that would end before it begins takes a day (and is
 * marked: backwards). Of tasks that wait for each other in a circle one does not wait. The way from task to task is a
 * list, not a recursion: a text can make a chain of a hundred thousand.
 */
export function schedule(tasks, { calendar, start }) {
    const inside = (moment) => Math.max(FIRST * DAY, Math.min(LAST * DAY, moment));
    const settle = (task) => {
        let from = task.from ?? null;
        let to = task.to ?? null;
        let waited = false;
        for (const wait of task.waits) {
            if (wait.task.state !== 'done') continue;
            wait.met = true;
            const base = wait.type[0] === 'F' ? wait.task.to : wait.task.from;
            if (wait.working && wait.lag) wait.lag = (wait.lag > 0 ? calendar.after(calendar.nextOpen(base), wait.lag) : calendar.before(base, -wait.lag)) - base;
            const at = base + (wait.lag || 0);
            if (wait.type[1] === 'S') { if (from === null || at > from) { from = at; waited = true; task.atEnd = wait.type[0] === 'F'; } }
            else if (wait.type === 'FF') to = to === null ? at : Math.max(to, at);
            else to = to === null ? at : Math.min(to, at);
        }
        if (from === null && to === null) { from = start; waited = true; }
        if (waited && !task.milestone) from = calendar.nextOpen(from);
        const length = task.length ?? (task.milestone ? 0 : DAY);
        if (from === null) from = calendar.before(to, length);
        else if (to === null) to = calendar.after(from, typeof length === 'function' ? length(from) : length);
        task.from = inside(from);
        task.to = inside(to);
        if (task.to < task.from) { task.backwards = true; task.to = task.from + (task.milestone ? 0 : DAY); }
    };
    for (const first of tasks) {
        const way = [first];
        while (way.length) {
            const task = way[way.length - 1];
            if (task.state !== 'done') {
                task.state = 'open';
                task.asked ??= 0;
                while (task.asked < task.waits.length && task.waits[task.asked].task.state) task.asked += 1;
                if (task.asked < task.waits.length) { way.push(task.waits[task.asked].task); continue; }
                settle(task);
                task.state = 'done';
            }
            way.pop();
        }
    }
}

/**
 * The dated tasks as an IR: a task or milestone each, a summary task for every group, an arrow for every wait that is
 * not marked `silent`. Of a task it takes key, name, line, progress, assignee, style, milestone and group { key, name,
 * line }. A milestone that is reached when a task ends stands on the last day of that task, not on the day after: the
 * arrow then has the lag −1, or the model would hold that it comes too early. The same goes for tasks shorter than a
 * day that follow each other on one day. `status` = the day (its number) to mark in the chart, or null.
 */
export function planOf(tasks, issues, status = null) {
    const rows = [];                                      // { node, span }, span = its first and last day
    const spans = new Map();                              // task or group → span
    const row = (item, node, span) => { spans.set(item, span); rows.push({ node, span }); };
    for (const task of tasks) {
        const { from, to, group, milestone, name, progress, assignee, style, line } = task;
        if (task.backwards) issues.add('unparsed', line, name);
        let start = dayOf(from);
        let end = Math.max(start, Math.ceil(to / DAY) - 1);
        if (milestone) start = end = dayOf((from + to) / 2 - (task.atEnd && to === from ? 1 : 0));
        if (from % DAY || (to % DAY && !milestone)) issues.count('whole-days', line);
        if (group && !spans.has(group)) row(group, { key: group.key, kinds: ['task'], props: { name: group.name }, line: group.line }, { start, end });
        const around = spans.get(group);
        if (around) { around.start = Math.min(around.start, start); around.end = Math.max(around.end, end); }
        row(task, { key: task.key, kinds: [milestone ? 'milestone' : 'task'], props: { name, progress, assignee, style }, parent: group?.key, line }, { start, end });
    }
    issues.list.sort((a, b) => a.line - b.line);          // found in several rounds, told in the order of the text
    let first = status ?? Infinity;
    let last = status ?? -Infinity;
    for (const { node, span } of rows) {
        node.props.start = dateOf(span.start);
        if (node.kinds[0] === 'task') node.props.end = dateOf(span.end);
        first = Math.min(first, span.start);
        last = Math.max(last, span.end);
    }
    const links = [];
    const drawn = new Set();
    for (const task of tasks) {
        for (const { task: other, type, lag = 0, met, silent, line } of task.waits) {
            const id = `${other.key} ${type} ${task.key}`;
            if (silent || drawn.has(id)) continue;
            drawn.add(id);
            const a = spans.get(other);
            const b = spans.get(task);
            const gap = (type[1] === 'S' ? b.start : b.end + 1) - (type[0] === 'F' ? a.end + 1 : a.start);
            const wait = Math.max(-3660, Math.min(3660, Math.round(lag / DAY), met ? gap : Infinity));
            links.push({ from: other.key, to: task.key, kinds: ['precedes'], props: { dependencyType: type === 'FS' ? undefined : type, lag: wait || undefined }, line: line ?? task.line });
        }
    }
    // the scale at which a chart of this length can be looked at: days up to two months, weeks up to eight
    const settings = last - first < 62 ? {} : { unit: last - first < 240 ? 'week' : 'month' };
    if (status !== null) settings.statusDate = dateOf(status);
    return { nodes: rows.map(({ node }) => node), links, settings };
}
