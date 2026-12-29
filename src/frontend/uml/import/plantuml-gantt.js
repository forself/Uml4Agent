/**
 * plantuml-gantt.js — what stands between @startgantt and @endgantt → a diagram description (the IR of common.js).
 * Pure, no DOM.
 *
 * The language is sentences: `[Build] as [B] on {Ann} requires 2 weeks and starts 3 days after [Design]'s end`. A
 * sentence is read as its subject and what is said about it, one thing after the other. Other tasks it names are
 * looked up at the end, when all are known. Dates, days off and what waits for what: gantt-text.js.
 */
import { nameOf, textOf } from './common.js';
import { DAY, WEEKDAYS, createCalendar, dayOf, planOf, schedule, takeDate, todayAt } from './gantt-text.js';

const SUBJECT = /^(then )?\[([^\]]+)\](?: ?as \[([^\]]+)\])? ?/i;
const ARROW = /^-+(?:\[[^\]]*\]-*)?> ?\[([^\]]+)\] ?/;
/** Where another task begins or ends: `[A]'s end`, `3 days after [A]'s start`, `2 working days before [A]'s end`. */
const PLACE = /^(?:(\d{1,5}) (working )?(day|week)s? (after|before) )?\[([^\]]+)\]['’]s (start|end)\b ?/i;
const LASTS = /^(?:requires|lasts) (\d{1,5}) (day|week)s?(?: and (\d{1,5}) (day|week)s?)?\b ?/i;
/** What only concerns the look of a task: its colour, the style of its arrow, the row it is drawn on, a hyperlink. */
const LOOK = /^(?:is colou?red in [^ ]+|with [^[\]{}]*link|displays on (?:the )?same row as \[[^\]]+\]|links to \[\[[^\]]*\]\]) ?/i;
/** Lines about the scale, the words and the colours of the calendar. */
const SCALE = /^(?:printscale|projectscale|ganttscale|print|language|label|weeks? starts?|numbering)\b|^[^[]* (?:is|are) colou?red in /i;

/** `-- Phase one --` → Phase one. */
function between(text) {
    let end = text.length;
    while (end > 0 && '- '.includes(text[end - 1])) end -= 1;
    return text.slice(0, end).replace(/^[- ]+/, '');
}

export function parsePlantUmlGantt(lines, issues) {
    const tasks = [];
    const names = new Map();                              // name or alias → task
    const notes = [];
    const calendar = createCalendar();
    let projectStart = null;
    let status = null;                                    // the day to mark: { at }, or { after }, days after the start
    let group = null;
    let last = null;                                      // the task of the sentence before: what `then` waits for

    /** The task of a name; `[Bake] as [B]` and `[Bake] as [C]` are two that have the same one. */
    const taskOf = (name, line, alias = null) => {
        const key = name.trim();
        let task = names.get(alias ?? key);
        if (!task && alias && !names.get(key)?.alias) task = names.get(key);                // had only its name so far
        if (!task) {
            task = { key: `task ${tasks.length}`, name: nameOf(key), line, group, waits: [], people: [] };
            tasks.push(task);
        }
        if (alias) { Object.assign(task, { alias, name: nameOf(key) }); names.set(alias, task); }
        if (!names.has(key)) names.set(key, task);
        return task;
    };

    /** What follows `starts`, `ends` or `happens`: a place at another task, a date, or D+3 → what is left of the text, or null. */
    const placed = (task, verb, text, line) => {
        const ends = verb === 'ends';
        if (verb === 'happens') task.milestone = true;
        const place = PLACE.exec(text);
        if (place) {
            const [, count = 0, working, unit = '', side = '', name, end] = place;
            const lag = Number(count) * (unit.toLowerCase() === 'week' ? 7 : 1) * DAY * (side.toLowerCase() === 'before' ? -1 : 1);
            task.waits.push({ name: name.trim(), type: `${end.toLowerCase() === 'end' ? 'F' : 'S'}${ends ? 'F' : 'S'}`, lag, working: !!working, line });
            return text.slice(place[0].length);
        }
        const day = /^D ?\+ ?(\d{1,5})\b ?/i.exec(text);
        const date = day ? null : takeDate(text);
        if (!day && !date) return null;
        // the day a task ends on is its last one
        if (day) task[ends ? 'toDay' : 'fromDay'] = Number(day[1]) + (ends ? 1 : 0);
        else task[ends ? 'to' : 'from'] = date.at + (ends ? DAY : 0);
        return text.slice(day ? day[0].length : date.length);
    };

    /** What a sentence says about its task. */
    const said = (task, text, line) => {
        let rest = text;
        const take = (pattern) => { const m = pattern.exec(rest); if (m) rest = rest.slice(m[0].length); return m; };
        while (rest !== null && rest.trim()) {
            if (take(/^ ?(?:and\b|[,.;]) ?/i) || take(/^ /) || take(LOOK)) continue;
            const verb = take(/^(starts|ends|happens) (?:(?:on|at|the|with|after|before) )*/i);
            const lasts = verb ? null : take(LASTS);
            const done = verb || lasts ? null : take(/^is (\d{1,3}) ?% complete(?:d\b|\b) ?/i);
            const person = verb || lasts || done ? null : take(/^(?:on )?\{([^{}]*)\} ?/i);
            if (verb) rest = placed(task, verb[1].toLowerCase(), rest, line);
            else if (lasts) {
                task.work = { day: 0, week: 0 };
                for (const i of [1, 3]) if (lasts[i]) task.work[lasts[i + 1].toLowerCase()] += Number(lasts[i]);
            } else if (done) task.progress = Math.min(100, Number(done[1]));
            else if (person) {
                const [name, share] = person[1].split(':');
                const known = task.people.find((other) => other.name === nameOf(name));
                if (known) known.share = Number.parseInt(share, 10) || known.share;
                else task.people.push({ name: nameOf(name), share: Number.parseInt(share, 10) || 100 });
            } else rest = null;
        }
        return rest !== null;
    };

    /** `saturday are closed`, `2026-04-03 to 2026-04-06 is closed`, `2026-04-04 is opened`. */
    const dayOff = (text) => {
        const m = /^(.*) (?:is|are) (closed|opened|open)$/i.exec(text);
        if (!m) return false;
        const off = m[2].toLowerCase() === 'closed';
        const weekday = WEEKDAYS.indexOf(m[1].toLowerCase().replace(/s$/, ''));
        if (weekday >= 0) return calendar.weekday(weekday, off);
        const from = takeDate(m[1]);
        const rest = from ? m[1].slice(from.length).replace(/^ ?(?:to|until|-) /i, '') : '';
        const to = rest ? takeDate(rest) : from;
        if (!from || !to || (rest && to.length < rest.length)) return false;
        calendar.days(Math.min(from.at, to.at), Math.max(from.at, to.at), off);
        return true;
    };

    for (let i = 0; i < lines.length; i += 1) {
        const { n } = lines[i];
        const text = lines[i].text.replace(/\s+/g, ' ');
        const note = /^note(?: (?:top|bottom|left|right))?(?: of \[([^\]]+)\])?(?: ?: ?(.*))?$/i.exec(text);
        const starts = /^(?:the )?project starts (?:on )?/i.exec(text);
        const marked = /^today is (?:on )?/i.exec(text);
        const later = /^today is (\d{1,5}) days? after (?:the )?start\b/i.exec(text);
        const subject = SUBJECT.exec(text);
        if (subject) {
            const task = taskOf(subject[2], n, subject[3]?.trim());
            if (subject[1] && last && last !== task) task.waits.push({ task: last, type: 'FS', line: n });
            let rest = text.slice(subject[0].length);
            let from = task;
            for (let arrow = ARROW.exec(rest); arrow; arrow = ARROW.exec(rest)) {
                const to = taskOf(arrow[1], n);
                to.waits.push({ task: from, type: 'FS', line: n });
                from = to;
                rest = rest.slice(arrow[0].length);
            }
            last = from;
            if (!said(from, rest, n)) issues.add('unparsed', n, text);
        } else if (starts && takeDate(text.slice(starts[0].length))) projectStart = takeDate(text.slice(starts[0].length)).at;
        else if (marked && takeDate(text.slice(marked[0].length))) status = takeDate(text.slice(marked[0].length));
        else if (later) status = { after: Number(later[1]) };
        else if (note) {
            const body = [note[2] ?? ''];
            if (note[2] === undefined) for (i += 1; i < lines.length && !/^end ?note$/i.test(lines[i].text); i += 1) body.push(lines[i].text);
            notes.push({ text: textOf(body.join('\n')), task: note[1] ? names.get(note[1].trim()) : last, line: n });
        } else if (text.startsWith('--')) group = between(text) ? { key: `group ${n}`, name: nameOf(between(text)), line: n } : null;
        else if (!SCALE.test(text) && !dayOff(text)) issues.add('unparsed', n, text);
    }

    const known = tasks.reduce((first, task) => Math.min(first, task.from ?? task.to ?? Infinity), Infinity);
    const start = projectStart ?? (known < Infinity ? known : todayAt());
    if (tasks.length && projectStart === null && known === Infinity) issues.add('no-start-date', tasks[0].line);
    for (const task of tasks) {
        task.waits = task.waits.filter((wait) => {
            wait.task ??= names.get(wait.name);
            if (!wait.task) issues.add('link-skipped', wait.line, `${task.name} … [${wait.name}]`);
            return !!wait.task;
        });
        if (task.fromDay !== undefined) task.from = start + task.fromDay * DAY;
        if (task.toDay !== undefined) task.to = start + task.toDay * DAY;
        if (task.from !== undefined && !task.milestone) task.from = calendar.nextOpen(task.from);
        // the time a task takes is what one person needs who does nothing else
        const share = task.people.reduce((sum, person) => sum + person.share, 0) || 100;
        if (task.work) task.length = Math.ceil(((task.work.day + task.work.week * calendar.week()) * 100) / share) * DAY;
        if (task.length === 0) task.milestone = true;
        task.assignee = task.people.map((person) => (person.share === 100 ? person.name : `${person.name} (${person.share}%)`)).join(', ');
    }
    schedule(tasks, { calendar, start });
    const plan = planOf(tasks, issues, status && dayOf(status.at ?? start + status.after * DAY));
    return { ...plan, notes: notes.map(({ task, ...note }) => ({ ...note, target: task?.key })) };
}
