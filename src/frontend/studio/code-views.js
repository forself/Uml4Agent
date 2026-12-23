/**
 * code-views.js — what the write-back dialog and the code import say (pure data and strings, no DOM).
 *
 *   syncView(folder, plan, languages, lang, { removeMissing }) → { pending, rows, notes, summary }   everything the preview dialog lists
 *   syncDiff(file)                          the difference of one planned file, or the whole text of a new one
 *   notesToCheck(notes)                     the ones that are about a change that was made
 *   writeReport(result)                     → { done, text }: which files were written and which were not, and why
 *   folderProblem(error)                    why a folder could not be read, in words
 *   readProblem(languages, { path, reason }) why one file was not read, in words
 *   fileNames(entries, limit)               "A.java, B.java … and 3 more", with a reason behind each when there is one
 *
 * Nothing is left out silently: a file that was not read, a change that was not made and a file that was not written
 * each appear here with the reason. The codes come from uml/code/sync.js (notes) and uml/code/folder.js (files); what a
 * note gives as its `reason` is a key of code.why.* and stands behind it in brackets.
 */
import { NOTES_TO_CHECK } from '../uml/code/sync.js';
import { unifiedDiff, diffStat } from '../uml/code/diff.js';
import { t } from './locale.js';

const NAMES_SHOWN = 3;

/** What the browser calls it when a file cannot be opened or written → the key of the words for it. */
const FILE_ERRORS = {
    NotAllowedError: 'denied', SecurityError: 'denied', NoModificationAllowedError: 'locked', NotReadableError: 'unreadable', QuotaExceededError: 'full',
};

const isFolder = (path) => path.endsWith('/');

export function readProblem(languages, { path, reason }) {
    return t(`code.unreadReason.${isFolder(path) ? 'folder' : reason}`, { limit: Math.round((languages.maxFileBytes / 1048576) * 10) / 10 });
}

export function fileNames(entries, limit = NAMES_SHOWN) {
    const names = entries.slice(0, limit).map((entry) => (entry.why ? t('code.nameWhy', { name: entry.path, why: entry.why }) : entry.path));
    const text = names.join(t('code.nameSeparator'));
    return entries.length > limit ? t('code.namesMore', { names: text, count: entries.length - limit }) : text;
}

/** The unread files the chosen language would have looked at, and the folders nobody could look into. */
const unreadFor = (unread, lang) => (unread || []).filter(({ path }) => isFolder(path) || lang.extensions.some((ext) => path.toLowerCase().endsWith(ext)));

function noteText(note) {
    const text = t(`code.note.${note.code}`, { name: note.name || note.file || '', detail: note.detail || '' }).trim();
    return note.reason ? t('code.noteWhy', { note: text, why: t(`code.why.${note.reason}`, { line: note.line || '' }) }) : text;
}

function noteRows(folder, plan, languages, lang) {
    const rows = [];
    const add = (group, path, message, code = group) => rows.push({
        id: `note-${rows.length}`, severity: group === 'left' ? 'info' : 'warning', code, message,
        title: path ? t('code.noteTitle', { group: t(`code.noteGroup.${group}`), path }) : t(`code.noteGroup.${group}`),
        source: { path: path || null },
    });
    for (const note of plan.notes) {
        const path = note.file || (note.code === 'parse' ? note.name : '');
        add(NOTES_TO_CHECK.includes(note.code) ? 'check' : 'left', path, noteText(note), note.code);
    }
    for (const file of unreadFor(folder.unread, lang)) add('unread', file.path, readProblem(languages, file));
    if (folder.truncated && !plan.notes.some((note) => note.code === 'truncated')) add('unread', '', t('code.truncated', { count: folder.files.length }));
    return rows;
}

export const notesToCheck = (notes) => notes.filter((note) => NOTES_TO_CHECK.includes(note.code));

export const syncDiff = (file) => (file.status === 'new' ? file.after : unifiedDiff(file.before, file.after, 3));

export function syncView(folder, plan, languages, lang, { removeMissing = false } = {}) {
    const pending = plan.files.filter((file) => file.status !== 'same');
    const notes = noteRows(folder, plan, languages, lang);
    const rows = pending.map((file, i) => {
        const stat = diffStat(file.before, file.after);
        const about = notes.filter((note) => note.source.path === file.path).length;
        const words = [file.status === 'new' ? t('code.fileNew', { lines: stat.added }) : t('code.fileChanged', stat)];
        if (about) words.push(t('code.fileNotes', { count: about }));
        return { id: `file-${i}`, primary: file.path, secondary: words.join(' · ') };
    });
    const { created, added, updated, removed } = plan.stats;
    const summary = pending.length ? t(removeMissing ? 'code.syncSummaryMirror' : 'code.syncSummary', { changed: pending.length - created, created, added, updated, removed }) : t('code.syncNothing');
    return { pending, rows, notes, summary };
}

/**
 * What writeDirectory did, for the user: every file by name. `done` = all of them were written.
 * @param {{ written: string[], conflicts: string[], failed: { path, message, error }[], pending: string[] }} result
 */
export function writeReport({ written, conflicts, failed, pending }) {
    const problems = conflicts.length + failed.length + pending.length;
    if (!problems) return { done: true, text: '' };
    const lines = written.length ? [] : [t('code.nothingWritten')];
    const list = (key, entries) => { if (entries.length) lines.push(t(`code.wrote.${key}`, { count: entries.length }), ...entries.map((entry) => `  ${entry}`)); };
    list('conflicts', conflicts);
    list('failed', failed.map(({ path, message, error }) => t('code.nameWhy', { name: path, why: FILE_ERRORS[error] ? t(`code.fileError.${FILE_ERRORS[error]}`) : message })));
    list('pending', pending);
    list('written', written);
    lines.push(t('code.compareHint'));
    return { done: false, text: lines.join('\n') };
}

export function folderProblem(error) {
    return error?.name === 'NotAllowedError' ? t('code.noAccess') : t('code.folderFailed', { message: String(error?.message || error?.name || error) });
}
