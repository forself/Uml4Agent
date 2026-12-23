/**
 * history.js — undo / redo as whole-document JSON snapshots (PLAN.md §8.3). Pure, no DOM.
 *
 * The document is the single source of truth and is small (kilobytes), so a snapshot per edit is cheaper and far
 * safer than inverse commands: whatever an edit touched, restoring the snapshot gives exactly the previous document.
 */
export class History {
    constructor({ limit = 100 } = {}) {
        this.limit = limit;
        this._undo = [];
        this._redo = [];
        this._cut = null;        // what the latest snapshot removed: { redo, first }, in case its edit is abandoned
    }

    get canUndo() { return this._undo.length > 0; }

    get canRedo() { return this._redo.length > 0; }

    get size() { return this._undo.length; }

    /** Remember `doc` as the state to return to; call right before changing it. */
    snapshot(doc) {
        const text = JSON.stringify(doc);
        if (this._undo[this._undo.length - 1] === text) return false;
        this._undo.push(text);
        this._cut = { redo: this._redo, first: this._undo.length > this.limit ? this._undo.shift() : null };
        this._redo = [];
        return true;
    }

    /** The latest snapshot without removing it, or null. */
    peek() {
        const text = this._undo[this._undo.length - 1];
        return text === undefined ? null : JSON.parse(text);
    }

    /** Drop the latest snapshot and return it: an edit was abandoned, so what could be redone before it still can. */
    discard() {
        const text = this._undo.pop();
        if (text === undefined) return null;
        if (this._cut) {
            this._redo = this._cut.redo;
            if (this._cut.first !== null) this._undo.unshift(this._cut.first);
            this._cut = null;
        }
        return JSON.parse(text);
    }

    /** @returns the previous document, or null when there is nothing to undo */
    undo(current) {
        const text = this._undo.pop();
        if (text === undefined) return null;
        this._cut = null;
        this._redo.push(JSON.stringify(current));
        return JSON.parse(text);
    }

    redo(current) {
        const text = this._redo.pop();
        if (text === undefined) return null;
        this._cut = null;
        this._undo.push(JSON.stringify(current));
        return JSON.parse(text);
    }

    clear() {
        this._undo.length = 0;
        this._redo.length = 0;
        this._cut = null;
    }
}

export default History;
