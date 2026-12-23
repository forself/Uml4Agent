/**
 * safe-start.js — what a start of the Studio does with the document that was being worked on (pure, no DOM).
 *
 *   readSaved(text)                   → saved | null           what the autosave slot holds, null when that is nothing
 *   beginRestore(local)               → saved | null           read it for a start; `saved.reason` = do not open it by itself
 *   endRestore(local)                                          the start came through: the document is open and drawn
 *   holdBack(local, saved, { name })  → entry | null           keep what is not opened among the documents of this browser
 *   adoptSlots(local, alive, nameFor) → entry[]                the same for the unsaved work of tabs that are gone
 *
 * saved = { text, content, record, dirty, diagramId, reason }: the document as text and (when it could be read) as an
 * object, which stored document it is a version of, whether it had unsaved changes, the diagram that was shown, and why
 * it is not to be opened (a reason of document-check.js, or { code: 'unfinished' }).
 *
 * The document is opened again at every start, so one that cannot be opened — or that keeps the tab busy for ever —
 * would stop every start. Two rules follow:
 *   1. a mark is set before it is opened and taken away once it has been drawn. A mark that is still there at the next
 *      start means that this one never came to its end: the document is not opened again without asking. A second tab
 *      or a reload at the wrong moment can leave the mark too — that costs a needless question, never the document;
 *   2. what is not opened is kept first and removed from the slot second. When there is no room to keep it, the slot is
 *      not touched and must not be written during this session (holdBack returns null: the caller stops autosaving).
 * `local` is the LocalStorageAdapter of storage.js.
 */

import { kindOfValue } from './document-check.js';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A stored document's record as the Studio uses it; anything else in its place is no record. */
const recordOf = (value) => (isObject(value) && typeof value.kind === 'string' && value.id !== undefined ? value : null);

export function readSaved(text) {
    if (!text) return null;
    const nothing = { text, content: null, record: null, dirty: false, diagramId: null, reason: null };
    let value;
    try { value = JSON.parse(text); } catch (error) { return { ...nothing, reason: { code: 'not-json', detail: error.message } }; }
    if (value === null) return null;
    // not the envelope writeAutosave makes: nobody knows what it is, so all of it is kept
    if (!isObject(value)) return { ...nothing, reason: { code: 'not-document', found: kindOfValue(value) } };
    if (value.content === undefined || value.content === null) return Object.keys(value).some((key) => !['savedAt', 'tab', 'content', 'record', 'dirty', 'diagramId'].includes(key)) ? { ...nothing, reason: { code: 'not-saved-here' } } : null;
    let content;
    try { content = JSON.stringify(value.content); } catch { return { ...nothing, reason: { code: 'too-deep' } }; }
    return {
        text: content, content: value.content, record: recordOf(value.record), dirty: value.dirty === true,
        diagramId: typeof value.diagramId === 'string' ? value.diagramId : null, reason: null,
    };
}

export function beginRestore(local) {
    const saved = readSaved(local.readAutosaveText());
    const cut = local.restoreWasCut();
    if (saved && !saved.reason) {
        if (cut) saved.reason = { code: 'unfinished' };
        else local.markRestore(true);
    } else if (cut) {
        local.markRestore(false);        // nothing that could keep the tab busy is there any more
    }
    return saved;
}

export function endRestore(local) {
    local.markRestore(false);
}

export function holdBack(local, saved, { name }) {
    const entry = local.keepText({ name, text: saved.text });
    // (another tab may have written its own document there in the meantime: that one is not this one's to remove)
    if (entry && readSaved(local.readAutosaveText())?.text === saved.text) local.clearAutosave();
    // without a copy the question is asked again at the next start, for the document is still where it was
    local.markRestore(!entry && saved.reason?.code === 'unfinished');
    return entry;
}

/**
 * Tabs that shared the browser with another one wrote to a slot of their own (storage.js). When such a tab is gone, its
 * unsaved work becomes a document of this browser; what was saved, or is what this tab has open, just goes. It is not
 * opened: it could be what kept that tab busy. Without room for the copy the slot stays, and the next start tries again.
 * @param {Set<string>} alive  the slots of tabs that are open
 * @param {(saved: object) => string} nameFor  what the document is to be called
 */
export function adoptSlots(local, alive, nameFor) {
    const here = readSaved(local.readAutosaveText())?.text;
    const kept = [];
    for (const { slot, text } of local.otherSlots()) {
        if (alive.has(slot)) continue;
        const saved = readSaved(text);
        if (saved && (saved.dirty || saved.reason) && saved.text !== here) {
            const entry = local.keepText({ name: nameFor(saved), text: saved.text });
            if (!entry) continue;
            kept.push(entry);
        }
        local.removeSlot(slot);
    }
    return kept;
}
