import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import { createZoteroNotes } from '../src/platform/zotero-notes.js';

function codeError(code) {
    return error => {
        assert.equal(error.code, code);
        assert.equal(error instanceof Error, true);
        return true;
    };
}

function createFakeZotero(items = []) {
    const byID = new Map(items.map(item => [item.id, item]));
    const libraries = new Map();
    const constructed = [];
    const createdItems = [];
    let nextItemID = 500;
    const preferenceValues = new Map();
    const preferenceObservers = new Map();
    let nextPreferenceObserver = 1;
    const notifier = {
        registered: [],
        unregistered: [],
        registerObserver(observer, types, id) {
            const notifierID = this.registered.length + 1;
            this.registered.push({ observer, types, id, notifierID });
            return notifierID;
        },
        unregisterObserver(notifierID) {
            this.unregistered.push(notifierID);
        },
    };
    function Item(type) {
        constructed.push(type);
        createdItems.push(this);
        this.itemType = type;
        this.isNote = () => type === 'note';
        this.libraryID = null;
        this.parentID = null;
        this.id = 0;
        let noteHTML = '';
        this.setNote = html => { noteHTML = html; };
        this.getNote = () => noteHTML;
        this.saveTx = async () => {
            this.id = nextItemID++;
            this.key = `NOTE${String(this.id).padStart(4, '0')}`;
            byID.set(this.id, this);
            items.push(this);
        };
    }
    const zotero = {
        byID,
        libraries,
        constructed,
        createdItems,
        notifier,
        preferenceValues,
        preferenceObservers,
        Prefs: {
            get: name => preferenceValues.get(name),
            set(name, value) {
                preferenceValues.set(name, value);
                for (const { pref, listener } of preferenceObservers.values()) {
                    if (pref === name) listener(value);
                }
            },
            registerObserver(pref, listener) {
                const id = nextPreferenceObserver++;
                preferenceObservers.set(id, { pref, listener });
                return id;
            },
            unregisterObserver(id) { preferenceObservers.delete(id); },
        },
        dateCalls: [],
        Item,
        Items: {
            get: id => byID.get(id) || null,
            getByLibraryAndKey(libraryID, key) {
                return [...byID.values()].find(item => (
                    item.libraryID === libraryID && item.key === key
                )) || null;
            },
            async loadDataTypes() {},
            getAll(libraryID) {
                return items.filter(item => (
                    String(item?.libraryID) === String(libraryID)
                ));
            },
        },
        Libraries: {
            get: id => libraries.get(id) || { editable: true },
        },
        Notifier: notifier,
        Annotations: {
            async toJSON(item) {
                return {
                    type: item.annotationType || 'highlight',
                    text: item.text || '',
                    sortIndex: item.sortIndex || '',
                    key: item.key,
                    id: 'json-id',
                };
            },
        },
        EditorInstance: {
            async createNoteFromAnnotations(annotations, options) {
                zotero.createdFromAnnotations = {
                    annotations,
                    options,
                    self: this,
                };
                return { id: 77 };
            },
        },
        Date: {
            sqlToDate(value, isUTC) {
                zotero.dateCalls.push([value, isUTC]);
                return value ? { value } : null;
            },
            toFriendlyDate(date) {
                return `friendly:${date.value}`;
            },
        },
        logError(error) {
            zotero.loggedErrors = zotero.loggedErrors || [];
            zotero.loggedErrors.push(error);
        },
    };
    return zotero;
}

function pauseNoteSave(zotero) {
    const gate = Promise.withResolvers();
    const Item = zotero.Item;
    zotero.Item = function PausedItem(type) {
        Item.call(this, type);
        const saveTx = this.saveTx;
        this.saveTx = async () => {
            await gate.promise;
            return saveTx.call(this);
        };
    };
    return gate;
}

function pdfAttachment(overrides = {}) {
    return {
        id: 42,
        libraryID: 7,
        parentID: 9,
        deleted: false,
        isPDFAttachment: () => true,
        getAnnotations: () => [],
        ...overrides,
    };
}

function parentItem(overrides = {}) {
    return {
        id: 9,
        libraryID: 7,
        deleted: false,
        isRegularItem: () => true,
        getNotes: () => [],
        ...overrides,
    };
}

function noteItem(overrides = {}) {
    return {
        id: 1,
        key: 'NOTE1',
        libraryID: 7,
        parentID: 9,
        deleted: false,
        dateModified: '2024-01-01 00:00:00',
        isNote: () => true,
        isEditable: () => true,
        getNote: () => '<p>Title</p><p>Preview</p>',
        getNoteTitle: () => '',
        ...overrides,
    };
}

function standaloneNoteItem(overrides = {}) {
    return noteItem({
        parentID: null,
        ...overrides,
    });
}
function createEditorWindow({ registered = true, iframe = null } = {}) {
    const editors = [];
    const window = {
        editors,
        document: {
            createXULElement(name) {
                const editor = {
                    name,
                    attributes: {},
                    classes: [],
                    assignments: [],
                    polls: 0,
                    saveSyncCalls: 0,
                    focusCalls: 0,
                    removed: false,
                    instance: null,
                    setAttribute(key, value) {
                        this.attributes[key] = value;
                    },
                    classList: {
                        add: cls => editor.classes.push(cls),
                    },
                    set mode(value) {
                        editor.assignments.push(['mode', value]);
                        editor._mode = value;
                    },
                    get mode() {
                        return editor._mode;
                    },
                    set item(value) {
                        editor.assignments.push(['item', value]);
                        editor._item = value;
                        // Zotero fills the parent line from the item. The
                        // adapter clears it afterwards.
                        editor._parentItem = { id: 'from-item' };
                    },
                    get item() {
                        return editor._item;
                    },
                    set parentItem(value) {
                        editor.assignments.push(['parentItem', value]);
                        editor._parentItem = value;
                    },
                    get parentItem() {
                        return editor._parentItem;
                    },
                    getCurrentInstance() {
                        this.polls += 1;
                        return this.instance;
                    },
                    saveSync() {
                        this.saveSyncCalls += 1;
                    },
                    focus() {
                        this.focusCalls += 1;
                    },
                    remove() {
                        this.removed = true;
                    },
                    _iframe: iframe,
                };
                editors.push(editor);
                return editor;
            },
        },
        customElements: {
            get(name) {
                if (!registered || name !== 'note-editor') return undefined;
                return function NoteEditor() {};
            },
        },
        ZoteroPane: {
            calls: [],
            openNoteWindow(id) {
                this.calls.push(['openNoteWindow', id]);
                return `window:${id}`;
            },
            openNote(id, options) {
                this.calls.push(['openNote', id, options]);
                return `note:${id}`;
            },
        },
    };
    return window;
}

function createContainer() {
    return {
        children: [],
        replaceChildren(...nodes) {
            this.children = [...nodes];
            for (const node of nodes) {
                const originalRemove = node.remove?.bind(node);
                node.remove = () => {
                    node.removed = true;
                    this.children = this.children.filter(child => child !== node);
                    originalRemove?.();
                };
            }
        },
    };
}

function createTimers() {
    let nextID = 1;
    const pending = new Map();
    return {
        pending,
        setTimeout(callback, delay) {
            const id = nextID++;
            pending.set(id, { callback, delay });
            return id;
        },
        clearTimeout(id) {
            pending.delete(id);
        },
        flush() {
            const timers = [...pending.values()];
            pending.clear();
            for (const timer of timers) timer.callback();
        },
    };
}

test('lists current item notes and same-library standalone notes without other item notes', async () => {
    const child = noteItem({ id: 1, dateModified: '2024-01-01 00:00:00' });
    const standalone = standaloneNoteItem({
        id: 2,
        key: 'STANDALONE',
        dateModified: '2024-03-01 00:00:00',
        getNote: () => '<p>Literature review</p><p>Across papers</p>',
    });
    const otherItemNote = noteItem({
        id: 3,
        key: 'OTHER-ITEM',
        parentID: 99,
        dateModified: '2024-04-01 00:00:00',
    });
    const otherLibraryStandalone = standaloneNoteItem({
        id: 4,
        key: 'OTHER-LIBRARY',
        libraryID: 8,
        dateModified: '2024-05-01 00:00:00',
    });
    const parent = parentItem({ getNotes: () => [1] });
    const attachment = pdfAttachment();
    const zotero = createFakeZotero([
        attachment,
        parent,
        child,
        standalone,
        otherItemNote,
        otherLibraryStandalone,
    ]);
    const notes = createZoteroNotes(zotero);

    const result = await notes.list(42);

    assert.equal(result.status, 'ready');
    assert.deepEqual(result.notes.map(note => [note.id, note.kind]), [
        [1, 'item'],
        [2, 'standalone'],
    ]);
    assert.equal(result.canCreateItemNote, true);
    assert.equal(result.canCreateStandaloneNote, true);
});
test('reports notes unavailable when the item is missing or not a PDF', async () => {
    const regular = {
        id: 5,
        isPDFAttachment: () => false,
        isRegularItem: () => true,
    };
    const zotero = createFakeZotero([regular]);
    const notes = createZoteroNotes(zotero);
    const unavailable = {
        status: 'unavailable',
        notes: [],
        editable: false,
        canCreateItemNote: false,
        canCreateStandaloneNote: false,
        annotationCount: 0,
        researchNote: { status: 'unavailable' },
    };

    assert.deepEqual(await notes.list(5), unavailable);
    assert.deepEqual(await notes.list(99), unavailable);
});

test('reports a standalone PDF as having no parent and skips ink annotations', async () => {
    const seen = [];
    const attachment = pdfAttachment({
        parentID: null,
        getAnnotations(includeTrashed) {
            seen.push(includeTrashed);
            return [
                { annotationType: 'highlight' },
                { annotationType: 'ink' },
                { annotationType: 'image' },
                { annotationType: 'ink' },
            ];
        },
    });
    const notes = createZoteroNotes(createFakeZotero([attachment]));

    assert.deepEqual(await notes.list(42), {
        status: 'no-parent',
        notes: [],
        editable: false,
        canCreateItemNote: false,
        canCreateStandaloneNote: true,
        annotationCount: 2,
        researchNote: { status: 'none', libraryID: 7 },
    });
    assert.deepEqual(seen, [false]);
});

test('lists child notes newest first and drops deleted and snapshot notes', async () => {
    const older = noteItem({
        id: 1,
        key: 'OLDER',
        dateModified: '2024-01-02 08:00:00',
        getNote: () => '<p>January</p><p>old preview</p>',
    });
    const newest = noteItem({
        id: 2,
        key: 'NEWEST',
        dateModified: '2024-08-09 12:30:00',
        getNote: () => '<p>Ignored HTML title</p><p>summer</p>',
        getNoteTitle: () => 'August title',
    });
    const deleted = noteItem({
        id: 3,
        key: 'DELETED',
        deleted: true,
        dateModified: '2024-09-01 00:00:00',
    });
    const snapshot = noteItem({
        id: 4,
        key: 'SNAPSHOT',
        dateModified: '2024-07-01 00:00:00',
        getNote: () => '<p>Mktero Markdown Snapshot</p><p>hidden</p>',
    });
    const middle = noteItem({
        id: 5,
        key: 'MIDDLE',
        dateModified: '2024-03-04 00:00:00',
        getNote: () => '<p>March</p><p>middle preview</p>',
    });
    const notANote = {
        id: 6,
        key: 'ATTACHMENT',
        isNote: () => false,
        deleted: false,
    };
    const parent = parentItem({
        // Zotero's getNotes() returns note item ids, not items.
        getNotes: includeTrashed => {
            assert.equal(includeTrashed, false);
            return [1, 2, 3, 4, 5, 6, 404];
        },
    });
    const attachment = pdfAttachment({
        getAnnotations: () => [
            { annotationType: 'highlight' },
            { annotationType: 'ink' },
        ],
    });
    const zotero = createFakeZotero([
        attachment,
        parent,
        older,
        newest,
        deleted,
        snapshot,
        middle,
        notANote,
    ]);
    const seenSnapshots = [];
    const notes = createZoteroNotes(zotero, {
        isSnapshotNote: item => {
            seenSnapshots.push(item.id);
            return item.id === 4;
        },
    });

    const result = await notes.list(42);

    assert.equal(result.status, 'ready');
    assert.equal(result.editable, true);
    assert.equal(result.annotationCount, 1);
    assert.deepEqual(result.notes.map(note => note.id), [2, 5, 1]);
    assert.deepEqual(result.notes[0], {
        id: 2,
        key: 'NEWEST',
        libraryID: 7,
        kind: 'item',
        title: 'August title',
        preview: 'summer',
        dateModified: '2024-08-09 12:30:00',
        dateLabel: 'friendly:2024-08-09 12:30:00',
        editable: true,
    });
    assert.equal(result.notes[1].title, 'March');
    assert.equal(result.notes[1].preview, 'middle preview');
    assert.equal(result.notes[2].title, 'January');
    assert.deepEqual(zotero.dateCalls.map(call => call[0]).sort(), [
        '2024-01-02 08:00:00',
        '2024-03-04 00:00:00',
        '2024-08-09 12:30:00',
    ]);
    assert.equal(zotero.dateCalls.every(([, isUTC]) => isUTC === true), true);
    // Newest first: the snapshot check runs after sorting.
    assert.deepEqual(seenSnapshots, [2, 4, 5, 1]);
});

test('drops a note when the snapshot check throws', async () => {
    // A note that cannot be checked might be a snapshot, and a snapshot must
    // never be listed or receive Add to Note.
    const unreadable = noteItem({
        id: 6,
        key: 'UNREADABLE',
        dateModified: '2024-02-02 00:00:00',
        getNote: () => '<p>Unreadable</p><p>maybe a snapshot</p>',
    });
    const plain = noteItem({
        id: 7,
        key: 'PLAIN',
        dateModified: '2024-01-01 00:00:00',
        getNote: () => '<p>Plain</p><p>listed</p>',
    });
    const parent = parentItem({ getNotes: () => [6, 7] });
    const attachment = pdfAttachment();
    const notes = createZoteroNotes(
        createFakeZotero([attachment, parent, unreadable, plain]),
        {
            isSnapshotNote: item => {
                if (item.id === 6) throw new Error('note HTML is unreadable');
                return false;
            },
        }
    );

    const result = await notes.list(42);

    assert.equal(result.status, 'ready');
    assert.deepEqual(result.notes.map(note => note.id), [7]);
});

test('sorts child notes before applying the list limit', async () => {
    // Ids clear of the attachment (42) and the parent item (9).
    const ids = Array.from({ length: 501 }, (_, index) => index + 1001);
    const items = ids.map(id => noteItem({
        id,
        key: `NOTE${id}`,
        // The newest note is the last id Zotero returns.
        dateModified: id === 1501
            ? '2025-01-01 00:00:00'
            : `2024-01-01 00:00:${String(id % 60).padStart(2, '0')}`,
    }));
    const parent = parentItem({ getNotes: () => ids });
    const attachment = pdfAttachment();
    const notes = createZoteroNotes(createFakeZotero([attachment, parent, ...items]));

    const result = await notes.list(42);

    assert.equal(result.notes.length, 500);
    assert.equal(result.notes[0].id, 1501);
});

test('reports the notes column read-only for a read-only library or a deleted parent', async () => {
    const child = noteItem({ id: 1, dateModified: '2024-01-01 00:00:00' });
    const parent = parentItem({
        libraryID: 3,
        getNotes: () => [1],
    });
    const attachment = pdfAttachment({ libraryID: 3, parentID: 9 });
    child.libraryID = 3;
    const readOnly = createFakeZotero([attachment, parent, child]);
    readOnly.libraries.set(3, { editable: false });
    const readOnlyNotes = createZoteroNotes(readOnly);
    const readOnlyResult = await readOnlyNotes.list(42);
    assert.equal(readOnlyResult.status, 'ready');
    assert.equal(readOnlyResult.editable, false);
    assert.equal(readOnlyResult.notes.length, 1);

    parent.deleted = true;
    const deletedParent = createFakeZotero([attachment, parent, child]);
    const deletedResult = await createZoteroNotes(deletedParent).list(42);
    assert.equal(deletedResult.status, 'ready');
    assert.equal(deletedResult.editable, false);
    assert.equal(deletedResult.notes.length, 1);

    parent.deleted = false;
    attachment.deleted = true;
    const deletedAttachment = createFakeZotero([attachment, parent, child]);
    const deletedAttachmentResult = await createZoteroNotes(deletedAttachment).list(42);
    assert.equal(deletedAttachmentResult.editable, false);
    assert.equal(deletedAttachmentResult.status, 'ready');
});

test('hosts the note editor only when the window can create a note-editor', () => {
    const zotero = createFakeZotero();
    assert.equal(
        createZoteroNotes(zotero, { getMainWindow: () => null }).canHostEditor(),
        false
    );
    assert.equal(createZoteroNotes(zotero, {
        getMainWindow: () => ({
            document: {},
            customElements: { get: () => function NoteEditor() {} },
        }),
    }).canHostEditor(), false);
    assert.equal(createZoteroNotes(zotero, {
        getMainWindow: () => ({
            document: { createXULElement() {} },
            customElements: {
                get: name => (name === 'note-editor' ? undefined : function Other() {}),
            },
        }),
    }).canHostEditor(), false);
    assert.equal(createZoteroNotes(zotero, {
        getMainWindow: () => createEditorWindow(),
    }).canHostEditor(), true);
});

test('pastes copied formula HTML when the note iframe only sees TeX', async () => {
    const parent = parentItem({ id: 9, libraryID: 3 });
    const attachment = pdfAttachment({ id: 42, libraryID: 3, parentID: 9 });
    const zotero = createFakeZotero([attachment, parent]);
    const posted = [];
    const listeners = [];
    const iframe = {
        contentDocument: {
            addEventListener(type, listener, capture) {
                listeners.push({ type, listener, capture });
            },
            removeEventListener(type, listener) {
                const index = listeners.findIndex(item => item.listener === listener);
                if (index >= 0) listeners.splice(index, 1);
            },
        },
        addEventListener() {},
        removeEventListener() {},
    };
    const window = createEditorWindow({ iframe });
    const html = '<pre class="math">$$\\hat{G}_t$$</pre>';
    const notes = createZoteroNotes(zotero, {
        getMainWindow: () => window,
        readClipboardHTML: () => html,
    });
    const handle = await notes.mountEditor(createContainer(), { attachmentID: 42 });
    const editor = window.editors[0];
    editor.instance = { _postMessage(message) { posted.push(message); } };

    assert.equal(listeners.length, 1);
    const event = {
        shiftKey: false,
        defaultPrevented: false,
        prevented: false,
        stopped: false,
        preventDefault() { this.prevented = true; this.defaultPrevented = true; },
        stopPropagation() { this.stopped = true; },
    };
    listeners[0].listener(event);

    assert.equal(event.prevented, true);
    assert.equal(event.stopped, true);
    assert.deepEqual(posted, [{
        action: 'insertHTML',
        pos: null,
        html,
    }]);

    posted.length = 0;
    listeners[0].listener({ ...event, shiftKey: true, preventDefault() {}, stopPropagation() {} });
    assert.deepEqual(posted, []);
    zotero.libraries.set(3, { editable: false });
    const revokedPaste = { ...event, defaultPrevented: false, prevented: false, stopped: false };
    listeners[0].listener(revokedPaste);
    assert.equal(revokedPaste.prevented, false);
    assert.deepEqual(posted, []);
    handle.destroy();
    assert.equal(listeners.length, 0);
});

test('mounts an editable note-editor for a new child note', async () => {
    const parent = parentItem({ id: 9, libraryID: 3 });
    const attachment = pdfAttachment({ id: 42, libraryID: 3, parentID: 9 });
    const zotero = createFakeZotero([attachment, parent]);
    const window = createEditorWindow();
    const container = createContainer();
    const notes = createZoteroNotes(zotero, { getMainWindow: () => window });

    const handle = await notes.mountEditor(container, { attachmentID: 42 });
    const editor = window.editors[0];

    assert.equal(zotero.constructed.length, 1);
    assert.equal(zotero.constructed[0], 'note');
    assert.equal(editor.name, 'note-editor');
    assert.equal(container.children[0], editor);
    assert.equal(editor.attributes.flex, '1');
    assert.deepEqual(editor.classes, ['mktero-note-editor']);
    assert.equal(editor.mode, 'edit');
    assert.equal(handle.editable, true);
    assert.equal(handle.noteID, null);
    assert.equal(editor.item.libraryID, 3);
    assert.equal(editor.item.parentID, 9);
    assert.equal(editor.item.parentID === attachment.id, false);
    assert.equal(editor.parentItem, null);
    assert.deepEqual(
        editor.assignments.map(entry => entry[0]).slice(-2),
        ['item', 'parentItem']
    );
    assert.equal(editor.assignments.at(-1)[1], null);
    assert.equal(editor.focusCalls, 1);
    editor.item.id = 15;
    assert.equal(handle.noteID, 15);
});

test('mounts an editable editor for a new standalone note', async () => {
    const attachment = pdfAttachment({ id: 42, libraryID: 3, parentID: null });
    const zotero = createFakeZotero([attachment]);
    const window = createEditorWindow();
    const notes = createZoteroNotes(zotero, { getMainWindow: () => window });

    const handle = await notes.mountEditor(createContainer(), {
        attachmentID: 42,
        noteKind: 'standalone',
    });
    const editor = window.editors[0];

    assert.equal(handle.editable, true);
    assert.equal(editor.item.libraryID, 3);
    assert.equal(editor.item.parentID, null);
});
test('mounts a read-only note in view mode and refuses insertion', async () => {
    const note = noteItem({ id: 8, libraryID: 3, key: 'RO' });
    const parent = parentItem({ id: 9, libraryID: 3 });
    const attachment = pdfAttachment({ libraryID: 3, parentID: 9 });
    const zotero = createFakeZotero([attachment, parent, note]);
    zotero.libraries.set(3, { editable: false });
    const window = createEditorWindow();
    const delays = [];
    const notes = createZoteroNotes(zotero, {
        getMainWindow: () => window,
        delay: async milliseconds => {
            delays.push(milliseconds);
        },
    });

    const handle = await notes.mountEditor(createContainer(), {
        attachmentID: 42,
        noteID: 8,
    });
    const editor = window.editors[0];
    editor.getCurrentInstance = () => {
        throw new Error('read-only insertion must not wait for the editor');
    };

    assert.equal(zotero.constructed.length, 0);
    assert.equal(editor.mode, 'view');
    assert.equal(editor.item, note);
    assert.equal(editor.parentItem, null);
    assert.equal(handle.editable, false);
    await assert.rejects(
        handle.insertAnnotations([{ type: 'highlight', text: 'nope' }]),
        codeError('MKTERO_NOTE_EDITOR_UNAVAILABLE')
    );
    assert.deepEqual(delays, []);
});

test('waits for the note editor instance before inserting annotations', async () => {
    const note = noteItem({ id: 8 });
    const parent = parentItem();
    const attachment = pdfAttachment();
    const zotero = createFakeZotero([attachment, parent, note]);
    const window = createEditorWindow();
    const delays = [];
    let releaseDelay = () => {};
    const notes = createZoteroNotes(zotero, {
        getMainWindow: () => window,
        delay: milliseconds => {
            delays.push(milliseconds);
            return new Promise(resolve => {
                releaseDelay = resolve;
            });
        },
    });
    const handle = await notes.mountEditor(createContainer(), {
        attachmentID: 42,
        noteID: 8,
        focus: false,
    });
    const editor = window.editors[0];
    const inserted = [];
    let releaseInit = () => {};
    const instance = {
        _initPromise: new Promise(resolve => {
            releaseInit = resolve;
        }),
        focusCalls: 0,
        focus() {
            this.focusCalls += 1;
        },
        async insertAnnotations(annotations) {
            inserted.push(annotations);
        },
    };
    editor.instance = null;
    const payload = [{ type: 'highlight', text: 'quoted' }];
    const pending = handle.insertAnnotations(payload);

    assert.equal(inserted.length, 0);
    assert.deepEqual(delays, [25]);
    editor.instance = instance;
    releaseDelay();
    await Promise.resolve();
    assert.equal(inserted.length, 0);
    releaseInit();
    await pending;

    assert.deepEqual(inserted, [payload]);
    assert.equal(instance.focusCalls, 1);
    assert.equal(editor.polls >= 1, true);
});

test('gives up on a note editor whose instance never finishes loading', async () => {
    const note = noteItem({ id: 8 });
    const zotero = createFakeZotero([pdfAttachment(), parentItem(), note]);
    const window = createEditorWindow();
    const notes = createZoteroNotes(zotero, {
        getMainWindow: () => window,
        delay: () => Promise.resolve(),
    });
    const handle = await notes.mountEditor(createContainer(), {
        attachmentID: 42,
        noteID: 8,
        focus: false,
    });
    window.editors[0].instance = {
        _initPromise: new Promise(() => {}),
        insertAnnotations() {
            throw new Error('must not insert');
        },
    };

    await assert.rejects(
        handle.insertAnnotations([{ type: 'highlight', text: 'x' }]),
        error => error.code === 'MKTERO_NOTE_EDITOR_UNAVAILABLE'
    );
});

test('saves and removes the note editor when the handle is destroyed', async () => {
    const note = noteItem({ id: 8 });
    const parent = parentItem();
    const attachment = pdfAttachment();
    const window = createEditorWindow();
    const container = createContainer();
    const notes = createZoteroNotes(
        createFakeZotero([attachment, parent, note]),
        { getMainWindow: () => window }
    );
    const handle = await notes.mountEditor(container, {
        attachmentID: 42,
        noteID: 8,
    });
    const editor = window.editors[0];

    handle.destroy();
    handle.destroy();

    assert.equal(editor.saveSyncCalls, 1);
    assert.equal(editor.removed, true);
    assert.deepEqual(container.children, []);
});

test('refuses to mount a note editor that the window cannot host', async () => {
    const note = noteItem({ id: 8 });
    const zotero = createFakeZotero([pdfAttachment(), parentItem(), note]);
    const notes = createZoteroNotes(zotero, {
        getMainWindow: () => createEditorWindow({ registered: false }),
    });

    await assert.rejects(
        notes.mountEditor(createContainer(), { attachmentID: 42, noteID: 8 }),
        codeError('MKTERO_NOTE_EDITOR_UNAVAILABLE')
    );
    assert.equal(zotero.constructed.length, 0);
    assert.equal(notes.canHostEditor(), false);
});

test('refuses a new note for a standalone PDF', async () => {
    const attachment = pdfAttachment({ parentID: null });
    const zotero = createFakeZotero([attachment]);
    const notes = createZoteroNotes(zotero, {
        getMainWindow: () => createEditorWindow(),
    });

    await assert.rejects(
        notes.mountEditor(createContainer(), { attachmentID: 42 }),
        codeError('MKTERO_NOTE_NO_PARENT_ITEM')
    );
    assert.equal(zotero.constructed.length, 0);
});

test('shows a note in the library tab of the tab window', async () => {
    const note = noteItem({ id: 8 });
    const zotero = createFakeZotero([note]);
    const mainWindow = createEditorWindow();
    const tabWindow = createEditorWindow();
    const calls = [];
    tabWindow.ZoteroPane.selectItem = async id => {
        calls.push(['selectItem', id]);
    };
    tabWindow.Zotero_Tabs = {
        select: id => calls.push(['tab', id]),
    };
    const notes = createZoteroNotes(zotero, { getMainWindow: () => mainWindow });

    await notes.showInLibrary({ noteID: 8, window: tabWindow });

    assert.deepEqual(calls, [['selectItem', 8], ['tab', 'zotero-pane']]);
    await assert.rejects(
        notes.showInLibrary({ noteID: 404, window: tabWindow }),
        error => error.code === 'MKTERO_NOTES_UNAVAILABLE'
    );
});

test('lets the owning Zotero 11 pane select the right library tab', async () => {
    const zotero = createFakeZotero([noteItem({ id: 8 })]);
    const owner = createEditorWindow();
    const calls = [];
    owner.Zotero_Tabs = {
        selectLibraryTab: () => calls.push('extra library switch'),
        select: id => calls.push(id),
    };
    owner.ZoteroPane.selectItem = async id => { calls.push(id); };
    const notes = createZoteroNotes(zotero, {
        getMainWindow: () => assert.fail('wrong window'),
    });
    await notes.showInLibrary({ noteID: 8, window: owner });
    assert.deepEqual(calls, [8]);
    const failure = new Error('selection failed');
    owner.ZoteroPane.selectItem = async () => { throw failure; };
    await assert.rejects(notes.showInLibrary({ noteID: 8, window: owner }), failure);
    owner.closed = true;
    await assert.rejects(notes.showInLibrary({ noteID: 8, window: owner }),
        codeError('MKTERO_NOTES_UNAVAILABLE'));
    assert.deepEqual(calls, [8]);
});

test('moves an editable note to the trash and refuses a read-only one', async () => {
    const note = noteItem({ id: 8, libraryID: 7 });
    const readOnly = noteItem({ id: 9, libraryID: 3 });
    const zotero = createFakeZotero([note, readOnly]);
    zotero.libraries.set(3, { editable: false });
    const trashed = [];
    zotero.Items.trashTx = async ids => {
        trashed.push(ids);
    };
    const notes = createZoteroNotes(zotero);

    await notes.moveToTrash({ noteID: 8 });
    await assert.rejects(notes.moveToTrash({ noteID: 9 }), /read-only/);
    await notes.moveToTrash({ noteID: 404 });

    assert.deepEqual(trashed, [[8]]);
});

test('prefers ZoteroPane.openNoteWindow when opening a note', async () => {
    const window = createEditorWindow();
    const notes = createZoteroNotes(createFakeZotero(), {
        getMainWindow: () => window,
    });

    const result = await notes.openInWindow({ noteID: 8 });

    assert.equal(result, 'window:8');
    assert.deepEqual(window.ZoteroPane.calls, [['openNoteWindow', 8]]);
});

test('falls back to openNote when Zotero has no note window opener', async () => {
    const window = createEditorWindow();
    window.ZoteroPane.openNoteWindow = undefined;
    const notes = createZoteroNotes(createFakeZotero(), {
        getMainWindow: () => window,
    });

    const result = await notes.openInWindow({ noteID: 8 });

    assert.equal(result, 'note:8');
    assert.deepEqual(window.ZoteroPane.calls, [[
        'openNote',
        8,
        { openInWindow: true },
    ]]);

    window.ZoteroPane.openNote = undefined;
    await assert.rejects(
        notes.openInWindow({ noteID: 8 }),
        codeError('MKTERO_NOTES_UNAVAILABLE')
    );
});

test('saves a new child note before opening it in a window', async () => {
    const parent = parentItem({ id: 9, libraryID: 3 });
    const attachment = pdfAttachment({ id: 42, libraryID: 3, parentID: 9 });
    const zotero = createFakeZotero([attachment, parent]);
    const order = [];
    zotero.Item = function Item(type) {
        order.push(['new', type]);
        this.isNote = () => true;
        this.saveTx = async () => {
            order.push(['save', this.libraryID, this.parentID]);
            this.id = 61;
        };
    };
    const window = createEditorWindow();
    window.ZoteroPane.openNoteWindow = id => {
        order.push(['open', id]);
        return 'opened';
    };
    const notes = createZoteroNotes(zotero, { getMainWindow: () => window });

    const result = await notes.openInWindow({ attachmentID: 42 });

    assert.equal(result, 'opened');
    assert.deepEqual(order, [
        ['new', 'note'],
        ['save', 3, 9],
        ['open', 61],
    ]);
});

test('creates a note from the PDF annotations except ink', async () => {
    const highlight = { id: 1, annotationType: 'highlight' };
    const ink = { id: 2, annotationType: 'ink' };
    const underline = { id: 3, annotationType: 'underline' };
    const textAnnotation = { id: 4, annotationType: 'note' };
    const attachment = pdfAttachment({
        getAnnotations(includeTrashed) {
            assert.equal(includeTrashed, false);
            return [highlight, ink, underline, textAnnotation];
        },
    });
    const parent = parentItem({ id: 9 });
    const zotero = createFakeZotero([attachment, parent]);
    const notes = createZoteroNotes(zotero);

    const result = await notes.createFromAnnotations(42);

    assert.deepEqual(result, { noteID: 77 });
    assert.equal(zotero.createdFromAnnotations.self, zotero.EditorInstance);
    assert.deepEqual(zotero.createdFromAnnotations.options, { parentID: 9 });
    assert.deepEqual(zotero.createdFromAnnotations.annotations, [
        highlight,
        underline,
        textAnnotation,
    ]);
});

test('refuses to create a note when the PDF has no non-ink annotations', async () => {
    const attachment = pdfAttachment({
        getAnnotations: () => [{ annotationType: 'ink' }],
    });
    const zotero = createFakeZotero([attachment, parentItem()]);
    let createCalls = 0;
    zotero.EditorInstance.createNoteFromAnnotations = async () => {
        createCalls += 1;
        return { id: 1 };
    };
    const notes = createZoteroNotes(zotero);

    await assert.rejects(
        notes.createFromAnnotations(42),
        codeError('MKTERO_NOTE_ANNOTATION_NOT_IN_PDF')
    );
    attachment.getAnnotations = () => [];
    await assert.rejects(
        notes.createFromAnnotations(42),
        codeError('MKTERO_NOTE_ANNOTATION_NOT_IN_PDF')
    );
    assert.equal(createCalls, 0);
});

test('builds reader JSON for this PDF only, deduped and in page order', async () => {
    const attachment = pdfAttachment({ id: 42, libraryID: 7 });
    const late = {
        id: 101,
        key: 'LATE',
        libraryID: 7,
        parentID: 42,
        deleted: false,
        annotationType: 'highlight',
        text: 'later',
        sortIndex: '00009|000000|00000',
        isAnnotation: () => true,
    };
    const early = {
        id: 102,
        key: 'EARLY',
        libraryID: 7,
        parentID: 42,
        deleted: false,
        annotationType: 'highlight',
        text: 'earlier',
        sortIndex: '00001|000000|00000',
        isAnnotation: () => true,
    };
    const foreign = {
        id: 103,
        key: 'FOREIGN',
        libraryID: 7,
        parentID: 99,
        deleted: false,
        sortIndex: '00000|000000|00000',
        isAnnotation: () => true,
    };
    const deleted = {
        id: 104,
        key: 'GONE',
        libraryID: 7,
        parentID: 42,
        deleted: true,
        sortIndex: '00000|000001|00000',
        isAnnotation: () => true,
    };
    const notAnnotation = {
        id: 105,
        key: 'NOTANN',
        libraryID: 7,
        parentID: 42,
        deleted: false,
        isAnnotation: () => false,
    };
    const zotero = createFakeZotero([
        attachment,
        late,
        early,
        foreign,
        deleted,
        notAnnotation,
    ]);
    const lookups = [];
    const originalLookup = zotero.Items.getByLibraryAndKey;
    zotero.Items.getByLibraryAndKey = (libraryID, key) => {
        lookups.push([libraryID, key]);
        return originalLookup(libraryID, key);
    };
    const notes = createZoteroNotes(zotero);

    const result = await notes.annotationsForNote(42, [
        'LATE',
        'EARLY',
        'LATE',
        'FOREIGN',
        'GONE',
        'NOTANN',
        '',
        'missing',
    ]);

    assert.deepEqual(result.map(item => item.id), ['EARLY', 'LATE']);
    assert.equal(result[0].attachmentItemID, 42);
    assert.equal(result[1].attachmentItemID, 42);
    assert.equal(result[0].text, 'earlier');
    assert.equal(result[1].sortIndex, '00009|000000|00000');
    assert.deepEqual(lookups, [
        [7, 'LATE'],
        [7, 'EARLY'],
        [7, 'FOREIGN'],
        [7, 'GONE'],
        [7, 'NOTANN'],
        [7, 'missing'],
    ]);
});

test('refuses note annotations that are not in the PDF', async () => {
    const attachment = pdfAttachment({ id: 42, libraryID: 7 });
    const foreign = {
        id: 103,
        key: 'FOREIGN',
        libraryID: 7,
        parentID: 99,
        deleted: false,
        isAnnotation: () => true,
    };
    const zotero = createFakeZotero([attachment, foreign]);
    let jsonCalls = 0;
    zotero.Annotations.toJSON = async () => {
        jsonCalls += 1;
        return {};
    };
    const notes = createZoteroNotes(zotero);

    await assert.rejects(
        notes.annotationsForNote(42, ['FOREIGN', 'missing']),
        codeError('MKTERO_NOTE_ANNOTATION_NOT_IN_PDF')
    );
    await assert.rejects(
        notes.annotationsForNote(42, []),
        codeError('MKTERO_NOTE_ANNOTATION_NOT_IN_PDF')
    );
    assert.equal(jsonCalls, 0);
});

test('registers one item observer and debounces notifications into one call', () => {
    const timers = createTimers();
    const zotero = createFakeZotero();
    const notes = createZoteroNotes(zotero, {
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
    });
    const calls = [];
    const ignored = notes.observe(null);
    ignored();
    notes.observe(() => calls.push('first'));
    notes.observe(() => {
        calls.push('second');
        throw new Error('listener failed');
    });

    assert.equal(zotero.notifier.registered.length, 1);
    assert.deepEqual(zotero.notifier.registered[0].types, ['item']);
    assert.equal(zotero.notifier.registered[0].id, 'mktero-notes');
    const { observer } = zotero.notifier.registered[0];
    observer.notify('select', 'tab', []);
    observer.notify('modify', 'item', [1]);
    observer.notify('add', 'item', [2]);
    observer.notify('delete', 'item', [3]);

    assert.equal(calls.length, 0);
    assert.equal(timers.pending.size, 1);
    assert.equal([...timers.pending.values()][0].delay, 150);
    timers.flush();

    assert.deepEqual(calls, ['first', 'second']);
    assert.equal(zotero.loggedErrors[0].message, 'listener failed');
    observer.notify('modify', 'item', [4]);
    timers.flush();
    assert.deepEqual(calls, ['first', 'second', 'first', 'second']);
    notes.dispose();
});

test('unregisters the item observer when the last listener leaves', () => {
    const timers = createTimers();
    const zotero = createFakeZotero();
    const notes = createZoteroNotes(zotero, {
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
    });
    const stopFirst = notes.observe(() => {});
    const stopSecond = notes.observe(() => {});
    const { observer, notifierID } = zotero.notifier.registered[0];

    stopFirst();
    assert.deepEqual(zotero.notifier.unregistered, []);
    observer.notify('modify', 'item', [1]);
    assert.equal(timers.pending.size, 1);
    stopSecond();

    assert.deepEqual(zotero.notifier.unregistered, [notifierID]);
    assert.equal(timers.pending.size, 0);
    observer.notify('add', 'item', [2]);
    assert.equal(timers.pending.size, 0);

    notes.observe(() => {});
    assert.equal(zotero.notifier.registered.length, 2);
    assert.deepEqual(
        zotero.notifier.registered[1].types,
        ['item']
    );
    notes.dispose();
});

test('dispose unregisters the item observer and drops a pending notification', () => {
    const timers = createTimers();
    const calls = [];
    const zotero = createFakeZotero();
    const notes = createZoteroNotes(zotero, {
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
    });
    notes.observe(() => calls.push('late'));
    const { observer, notifierID } = zotero.notifier.registered[0];
    observer.notify('modify', 'item', [1]);
    observer.notify('delete', 'item', [2]);

    notes.dispose();
    timers.flush();

    assert.deepEqual(zotero.notifier.unregistered, [notifierID]);
    assert.equal(timers.pending.size, 0);
    assert.deepEqual(calls, []);
    observer.notify('add', 'item', [3]);
    assert.equal(timers.pending.size, 0);
});

const RESEARCH_TARGETS_PREF = 'extensions.mktero.researchNoteTargets';

test('creates and pins an ordinary standalone research note only after saving its literal title', async () => {
    const old = standaloneNoteItem({ key: 'RESEARCH' });
    const zotero = createFakeZotero([pdfAttachment(), parentItem(), old]);
    const timers = createTimers();
    const options = { setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout };
    const notes = createZoteroNotes(zotero, options);
    const otherTab = createZoteroNotes(zotero, options);
    await notes.pinResearchNote(42, old.id);
    const notifications = [];
    notes.observe(() => notifications.push('creator'));
    otherTab.observe(() => notifications.push('other-tab'));
    const gate = pauseNoteSave(zotero);
    const title = '研究笔记 <img src=x onerror="alert(1)"> & \'ideas\' &lt;';
    const pending = notes.createResearchNote(42, { title });
    const created = zotero.createdItems[0];

    assert.equal(created.itemType, 'note');
    assert.equal(created.libraryID, 7);
    assert.equal(created.parentID, null);
    assert.equal(created.id, 0);
    assert.equal(created.key, undefined);
    assert.equal(created.getNote(), '<p>研究笔记 &lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;ideas&#39; &amp;lt;</p>');
    assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), '{"7":"RESEARCH"}');
    timers.flush();
    assert.deepEqual(notifications, []);

    gate.resolve();
    assert.deepEqual(await pending, { noteID: created.id });
    assert.equal(zotero.byID.get(created.id), created);
    assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), `{"7":"${created.key}"}`);
    timers.flush();
    assert.deepEqual(notifications, ['creator', 'other-tab']);
    const research = await otherTab.getResearchNote(42);
    assert.equal(research.status, 'ready');
    assert.equal(research.note.id, created.id);
    assert.equal(research.note.title, title);
    assert.equal(zotero.preferenceObservers.size, 2);
    notes.dispose();
    otherTab.dispose();
    assert.equal(zotero.preferenceObservers.size, 0);
});

test('creates a research note for a PDF without a parent and leaves its title editable', async () => {
    const zotero = createFakeZotero([pdfAttachment({ parentID: null })]);
    const notes = createZoteroNotes(zotero);
    const result = await notes.createResearchNote(42, { title: 'Research note' });
    const created = zotero.byID.get(result.noteID);

    assert.equal(created.libraryID, 7);
    assert.equal(created.parentID, null);
    assert.equal(created.getNote(), '<p>Research note</p>');
    created.setNote('<p>My revised question</p>');
    assert.equal((await notes.getResearchNote(42)).note.title, 'My revised question');
    assert.equal(zotero.preferenceObservers.size, 0);
});

test('refuses unavailable sources and read-only libraries without replacing the research target', async t => {
    const cases = [
        ['missing PDF', (zotero, source) => zotero.byID.delete(source.id)],
        ['deleted PDF', (_zotero, source) => { source.deleted = true; }],
        ['invalid library', (_zotero, source) => { source.libraryID = 0; }],
        ['missing library', zotero => { zotero.Libraries.get = () => null; }],
        ['read-only library', zotero => { zotero.libraries.set(7, { editable: false }); }],
    ];
    for (const [name, mutate] of cases) {
        await t.test(name, async () => {
            const source = pdfAttachment();
            const old = standaloneNoteItem({ key: 'RESEARCH' });
            const zotero = createFakeZotero([source, old]);
            const notes = createZoteroNotes(zotero);
            await notes.pinResearchNote(42, old.id);
            mutate(zotero, source);

            await assert.rejects(notes.createResearchNote(42, { title: 'Research note' }),
                codeError('MKTERO_NOTE_EDITOR_UNAVAILABLE'));
            assert.deepEqual(zotero.constructed, []);
            assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), '{"7":"RESEARCH"}');
            assert.equal(zotero.preferenceObservers.size, 0);
        });
    }
});

test('a failed research note save preserves the target and releases the creation guard', async () => {
    const old = standaloneNoteItem({ key: 'RESEARCH' });
    const zotero = createFakeZotero([pdfAttachment(), old]);
    const notes = createZoteroNotes(zotero);
    await notes.pinResearchNote(42, old.id);
    const saveFailure = new Error('save failed');
    const Item = zotero.Item;
    zotero.Item = function FailingItem(type) {
        Item.call(this, type);
        this.saveTx = async () => { throw saveFailure; };
    };

    await assert.rejects(notes.createResearchNote(42, { title: 'Research note' }),
        error => error === saveFailure);
    assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), '{"7":"RESEARCH"}');
    assert.equal(zotero.preferenceObservers.size, 0);
    assert.equal(zotero.createdItems[0].id, 0);

    zotero.Item = Item;
    const result = await notes.createResearchNote(42, { title: 'Try again' });
    assert.equal(result.noteID, zotero.createdItems[1].id);
    assert.equal((await notes.getResearchNote(42)).note.id, result.noteID);
});

test('source, permission and saved-note changes during creation cannot replace the target', async t => {
    const cases = [
        ['source moved', (_zotero, source) => { source.libraryID = 8; }],
        ['source deleted', (_zotero, source) => { source.deleted = true; }],
        ['source removed', (zotero, source) => zotero.byID.delete(source.id)],
        ['library removed', zotero => { zotero.Libraries.get = () => null; }],
        ['permission revoked', zotero => { zotero.libraries.set(7, { editable: false }); }],
        ['note read-only', (_zotero, _source, note) => { note.isEditable = () => false; }],
        ['note moved', (_zotero, _source, note) => { note.libraryID = 8; }],
        ['note attached to item', (_zotero, _source, note) => { note.parentID = 9; }],
        ['note deleted', (_zotero, _source, note) => { note.deleted = true; }],
    ];
    for (const [name, mutate] of cases) {
        await t.test(name, async () => {
            const source = pdfAttachment();
            const old = standaloneNoteItem({ key: 'RESEARCH' });
            const zotero = createFakeZotero([source, parentItem(), old]);
            const notes = createZoteroNotes(zotero);
            await notes.pinResearchNote(42, old.id);
            const gate = pauseNoteSave(zotero);
            const pending = notes.createResearchNote(42, { title: 'Research note' });
            const created = zotero.createdItems[0];
            mutate(zotero, source, created);
            gate.resolve();

            await assert.rejects(pending, codeError('MKTERO_NOTE_EDITOR_UNAVAILABLE'));
            assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), '{"7":"RESEARCH"}');
            assert.equal(zotero.byID.get(created.id), created);
            assert.equal(zotero.preferenceObservers.size, 0);
        });
    }
});

test('another tab changing or clearing the target during save prevents automatic pinning', async t => {
    for (const change of ['pin', 'clear', 'change-and-restore']) {
        await t.test(change, async () => {
            const old = standaloneNoteItem({ key: 'RESEARCH' });
            const other = standaloneNoteItem({ id: 2, key: 'OTHER001' });
            const zotero = createFakeZotero([pdfAttachment(), pdfAttachment({ id: 43 }), old, other]);
            const notes = createZoteroNotes(zotero);
            const otherTab = createZoteroNotes(zotero);
            await notes.pinResearchNote(42, old.id);
            const gate = pauseNoteSave(zotero);
            const pending = notes.createResearchNote(42, { title: 'Research note' });
            if (change === 'clear') otherTab.clearResearchNote(43);
            else await otherTab.pinResearchNote(43, other.id);
            if (change === 'change-and-restore') await otherTab.pinResearchNote(43, old.id);
            const expectedTarget = zotero.preferenceValues.get(RESEARCH_TARGETS_PREF);
            gate.resolve();

            await assert.rejects(pending, codeError('MKTERO_NOTE_TARGET_CHANGED'));
            assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), expectedTarget);
            const created = zotero.createdItems[0];
            assert.equal(zotero.byID.get(created.id), created);
            assert.equal(created.deleted, undefined);
            assert.equal(created.parentID, null);
            assert.equal(zotero.preferenceObservers.size, 0);
        });
    }
});

test('creation rechecks source, target and permission after the persisted note loads', async t => {
    const cases = [
        ['source moved', (zotero, source) => { source.libraryID = 8; }, 'MKTERO_NOTE_EDITOR_UNAVAILABLE'],
        ['permission revoked', zotero => { zotero.libraries.set(7, { editable: false }); }, 'MKTERO_NOTE_EDITOR_UNAVAILABLE'],
        ['target changed', zotero => { zotero.Prefs.set(RESEARCH_TARGETS_PREF, '{"7":"OTHER001"}'); }, 'MKTERO_NOTE_TARGET_CHANGED'],
    ];
    for (const [name, mutate, code] of cases) {
        await t.test(name, async () => {
            const source = pdfAttachment();
            const old = standaloneNoteItem({ key: 'RESEARCH' });
            const zotero = createFakeZotero([source, old]);
            const notes = createZoteroNotes(zotero);
            await notes.pinResearchNote(42, old.id);
            const loading = Promise.withResolvers();
            const gate = Promise.withResolvers();
            zotero.Items.loadDataTypes = async () => {
                loading.resolve();
                await gate.promise;
            };
            const pending = notes.createResearchNote(42, { title: 'Research note' });
            await loading.promise;
            mutate(zotero, source);
            const expectedTarget = zotero.preferenceValues.get(RESEARCH_TARGETS_PREF);
            gate.resolve();

            await assert.rejects(pending, codeError(code));
            assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), expectedTarget);
            assert.equal(zotero.byID.get(zotero.createdItems[0].id), zotero.createdItems[0]);
            assert.equal(zotero.preferenceObservers.size, 0);
        });
    }
});

test('guards concurrent research note creation across services per library', async () => {
    const zotero = createFakeZotero([
        pdfAttachment(), pdfAttachment({ id: 43 }),
        pdfAttachment({ id: 44, libraryID: 8, parentID: null }),
    ]);
    const firstTab = createZoteroNotes(zotero);
    const secondTab = createZoteroNotes(zotero);
    const gate = pauseNoteSave(zotero);
    const first = firstTab.createResearchNote(42, { title: 'First library' });
    await assert.rejects(secondTab.createResearchNote(43, { title: 'Duplicate' }),
        /already being created/);
    assert.equal(zotero.constructed.length, 1);
    const otherLibrary = secondTab.createResearchNote(44, { title: 'Other library' });
    assert.equal(zotero.constructed.length, 2);
    gate.resolve();

    const [firstResult, otherResult] = await Promise.all([first, otherLibrary]);
    assert.equal((await firstTab.getResearchNote(42)).note.id, firstResult.noteID);
    assert.equal((await secondTab.getResearchNote(44)).note.id, otherResult.noteID);
    assert.equal(zotero.preferenceObservers.size, 0);
    const next = await secondTab.createResearchNote(43);
    assert.notEqual(next.noteID, firstResult.noteID);
    assert.equal(zotero.byID.get(next.noteID).getNote(), '<p></p>');
});

test('pins a standalone research note and restores its key through another service and PDF', async () => {
    const firstPDF = pdfAttachment();
    const secondPDF = pdfAttachment({ id: 43, parentID: 10 });
    const note = standaloneNoteItem({ key: 'RESEARCH' });
    const zotero = createFakeZotero([firstPDF, secondPDF, parentItem(), note]);
    const first = createZoteroNotes(zotero);

    assert.deepEqual(await first.getResearchNote(42), { status: 'none', libraryID: 7 });
    const pinned = await first.pinResearchNote(42, note.id);
    assert.equal(pinned.status, 'ready');
    assert.equal(pinned.note.libraryID, 7);
    assert.equal(pinned.note.kind, 'standalone');
    assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), '{"7":"RESEARCH"}');
    first.dispose();

    const restored = createZoteroNotes(zotero);
    const result = await restored.list(43);
    assert.equal(result.researchNote.note.id, note.id);
    assert.equal(result.researchNote.key, 'RESEARCH');
    note.getNote = () => '<p>Renamed question</p><p>new preview</p>';
    assert.equal((await restored.getResearchNote(43)).note.title, 'Renamed question');
    restored.clearResearchNote(43);
    assert.equal((await restored.getResearchNote(42)).status, 'none');
    assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), '{}');
});

test('isolates research targets by library and resolves a target outside the 500-note list', async () => {
    const old = standaloneNoteItem({ id: 1000, key: 'OLDNOTE1', dateModified: '2020-01-01 00:00:00' });
    const recent = Array.from({ length: 501 }, (_, index) => standaloneNoteItem({
        id: index + 1001,
        key: `N${String(index).padStart(7, '0')}`,
        dateModified: '2025-01-01 00:00:00',
    }));
    const other = standaloneNoteItem({ id: 2000, key: 'OTHERLIB', libraryID: 8 });
    const zotero = createFakeZotero([
        pdfAttachment(), pdfAttachment({ id: 43, libraryID: 8, parentID: null }),
        parentItem(), old, other, ...recent,
    ]);
    const notes = createZoteroNotes(zotero);
    await notes.pinResearchNote(42, old.id);
    await notes.pinResearchNote(43, other.id);

    const result = await notes.list(42);
    assert.equal(result.notes.some(note => note.id === old.id), false);
    assert.equal(result.researchNote.note.id, old.id);
    assert.equal((await notes.getResearchNote(43)).note.id, other.id);
    notes.clearResearchNote(42);
    assert.equal((await notes.getResearchNote(43)).status, 'ready');
});

test('retains unavailable, moved, deleted and read-only targets without silently retargeting', async () => {
    const attachment = pdfAttachment();
    const note = standaloneNoteItem({ key: 'RESEARCH' });
    const zotero = createFakeZotero([attachment, parentItem(), note]);
    const notes = createZoteroNotes(zotero);
    await notes.pinResearchNote(42, note.id);
    const saved = zotero.preferenceValues.get(RESEARCH_TARGETS_PREF);

    assert.deepEqual(await notes.getResearchNote(404), { status: 'unavailable' });
    const lookup = zotero.Items.getByLibraryAndKey;
    zotero.Items.getByLibraryAndKey = () => { throw new Error('items not loaded'); };
    assert.equal((await notes.getResearchNote(42)).status, 'unavailable');
    zotero.Items.getByLibraryAndKey = lookup;
    const load = zotero.Items.loadDataTypes;
    zotero.Items.loadDataTypes = async () => { throw new Error('temporary load failure'); };
    assert.equal((await notes.getResearchNote(42)).status, 'unavailable');
    zotero.Items.loadDataTypes = load;

    zotero.libraries.set(7, { editable: false });
    let result = await notes.getResearchNote(42);
    assert.equal(result.status, 'readonly');
    assert.equal(result.note.editable, false);
    zotero.libraries.set(7, { editable: true });
    note.parentID = 9;
    assert.equal((await notes.getResearchNote(42)).status, 'missing');
    note.parentID = null;
    note.deleted = true;
    assert.equal((await notes.getResearchNote(42)).status, 'missing');
    note.deleted = false;
    note.libraryID = 8;
    assert.equal((await notes.getResearchNote(42)).status, 'missing');
    note.libraryID = 7;
    assert.equal((await notes.getResearchNote(42)).status, 'ready');
    assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), saved);
});

test('a changed target or source during resolution cannot publish a stale ready target', async () => {
    const attachment = pdfAttachment();
    const note = standaloneNoteItem({ key: 'RESEARCH' });
    const other = standaloneNoteItem({ id: 2, key: 'OTHER001' });
    const zotero = createFakeZotero([attachment, parentItem(), note, other]);
    const notes = createZoteroNotes(zotero);
    await notes.pinResearchNote(42, note.id);
    zotero.Items.loadDataTypes = async () => {
        zotero.preferenceValues.set(RESEARCH_TARGETS_PREF, '{"7":"OTHER001"}');
    };
    assert.equal((await notes.getResearchNote(42)).status, 'unavailable');
    zotero.Items.loadDataTypes = async () => {};
    assert.equal((await notes.getResearchNote(42)).note.id, other.id);

    zotero.Items.loadDataTypes = async () => { attachment.libraryID = 8; };
    assert.equal((await notes.getResearchNote(42)).status, 'unavailable');
    attachment.libraryID = 7;
    zotero.Items.loadDataTypes = async () => {};
    zotero.Libraries.get = () => null;
    assert.equal((await notes.getResearchNote(42)).status, 'unavailable');
    assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), '{"7":"OTHER001"}');
});

test('refuses to pin foreign, child, deleted, snapshot or read-only notes', async () => {
    const good = standaloneNoteItem({ id: 1, key: 'RESEARCH' });
    const candidates = [
        noteItem({ id: 2, key: 'CHILD001' }),
        standaloneNoteItem({ id: 3, key: 'FOREIGN1', libraryID: 8 }),
        standaloneNoteItem({ id: 4, key: 'DELETED1', deleted: true }),
        standaloneNoteItem({ id: 5, key: 'SNAPSHOT' }),
        standaloneNoteItem({ id: 6, key: 'READONLY', isEditable: () => false }),
        standaloneNoteItem({ id: 7, key: 'bad-key' }),
    ];
    const zotero = createFakeZotero([pdfAttachment(), parentItem(), good, ...candidates]);
    const notes = createZoteroNotes(zotero, { isSnapshotNote: item => item.id === 5 });
    await notes.pinResearchNote(42, good.id);
    for (const item of candidates) {
        await assert.rejects(notes.pinResearchNote(42, item.id));
        assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), '{"7":"RESEARCH"}');
    }
    await assert.rejects(notes.pinResearchNote(404, good.id));
    assert.equal((await notes.getResearchNote(42)).note.id, good.id);
    const snapshotService = createZoteroNotes(zotero, { isSnapshotNote: () => true });
    assert.equal((await snapshotService.getResearchNote(42)).status, 'missing');
    const unavailableService = createZoteroNotes(zotero, {
        isSnapshotNote: () => { throw new Error('snapshot check failed'); },
    });
    assert.equal((await unavailableService.getResearchNote(42)).status, 'unavailable');
});

test('a corrupt research preference neither restores a partial target nor gets overwritten', async () => {
    const note = standaloneNoteItem({ key: 'RESEARCH' });
    const zotero = createFakeZotero([pdfAttachment(), parentItem(), note]);
    const notes = createZoteroNotes(zotero);
    const corrupt = '{"7":"RESEARCH","8":"bad"}';
    zotero.preferenceValues.set(RESEARCH_TARGETS_PREF, corrupt);

    assert.equal((await notes.getResearchNote(42)).status, 'unavailable');
    await assert.rejects(notes.pinResearchNote(42, note.id));
    assert.throws(() => notes.clearResearchNote(42));
    assert.equal(zotero.preferenceValues.get(RESEARCH_TARGETS_PREF), corrupt);
});

test('notifies research target changes across services and releases preference observers', async () => {
    const note = standaloneNoteItem({ key: 'RESEARCH' });
    const zotero = createFakeZotero([pdfAttachment(), parentItem(), note]);
    const timers = createTimers();
    const options = { setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout };
    const first = createZoteroNotes(zotero, options);
    const second = createZoteroNotes(zotero, options);
    const calls = [];
    const stopFirst = first.observe(() => calls.push('first'));
    second.observe(() => calls.push('second'));
    assert.equal(zotero.preferenceObservers.size, 2);

    await first.pinResearchNote(42, note.id);
    timers.flush();
    assert.deepEqual(calls, ['first', 'second']);
    second.clearResearchNote(42);
    timers.flush();
    assert.deepEqual(calls, ['first', 'second', 'first', 'second']);
    zotero.Prefs.set(RESEARCH_TARGETS_PREF, '{"7":"RESEARCH"}');
    stopFirst();
    second.dispose();
    assert.equal(zotero.preferenceObservers.size, 0);
    assert.equal(timers.pending.size, 0);
    assert.equal(zotero.notifier.unregistered.length, 2);
    first.dispose();
});

test('existing-note mounts reject notes outside the paper and library context', async () => {
    const foreign = standaloneNoteItem({ id: 2, libraryID: 8 });
    const otherChild = noteItem({ id: 3, parentID: 99 });
    const snapshot = standaloneNoteItem({ id: 4 });
    const deleted = standaloneNoteItem({ id: 5, deleted: true });
    const zotero = createFakeZotero([pdfAttachment(), parentItem(), foreign, otherChild, snapshot, deleted]);
    const window = createEditorWindow();
    const notes = createZoteroNotes(zotero, {
        getMainWindow: () => window,
        isSnapshotNote: item => item.id === 4,
    });
    for (const note of [foreign, otherChild, snapshot, deleted]) {
        await assert.rejects(
            notes.mountEditor(createContainer(), { attachmentID: 42, noteID: note.id }),
            codeError('MKTERO_NOTE_EDITOR_UNAVAILABLE')
        );
    }
    assert.equal(window.editors.length, 0);
});

test('open handles reflect rename and revoked permission and detect moved standalone notes', async () => {
    const note = standaloneNoteItem({ key: 'RESEARCH' });
    const zotero = createFakeZotero([pdfAttachment(), parentItem(), note]);
    const window = createEditorWindow();
    const notes = createZoteroNotes(zotero, { getMainWindow: () => window });
    const handle = await notes.mountEditor(createContainer(), { attachmentID: 42, noteID: note.id });
    const editor = window.editors[0];
    editor.instance = { insertAnnotations() { throw new Error('must not insert'); } };
    assert.equal(handle.isGone(), false);
    note.getNote = () => '<p>Renamed question</p>';
    assert.equal(handle.title, 'Renamed question');

    zotero.libraries.set(7, { editable: false });
    assert.equal(handle.editable, false);
    assert.equal(editor.mode, 'view');
    await assert.rejects(handle.insertAnnotations([]), codeError('MKTERO_NOTE_EDITOR_UNAVAILABLE'));
    zotero.libraries.set(7, { editable: true });
    assert.equal(handle.editable, true);
    note.parentID = 9;
    assert.equal(handle.isGone(), true);
    assert.equal(handle.editable, false);
    note.parentID = null;
    note.libraryID = 8;
    assert.equal(handle.isGone(), true);
    handle.destroy();
    assert.equal(editor.saveSyncCalls, 0);
});

test('revoked permissions during editor initialization stop a pending insertion', async () => {
    const note = standaloneNoteItem();
    const zotero = createFakeZotero([pdfAttachment(), parentItem(), note]);
    const window = createEditorWindow();
    let release;
    const notes = createZoteroNotes(zotero, {
        getMainWindow: () => window,
        delay: () => new Promise(() => {}),
    });
    const handle = await notes.mountEditor(createContainer(), { attachmentID: 42, noteID: note.id });
    let inserted = false;
    window.editors[0].instance = {
        _initPromise: new Promise(resolve => { release = resolve; }),
        insertAnnotations() { inserted = true; },
    };
    const pending = handle.insertAnnotations([]);
    zotero.libraries.set(7, { editable: false });
    release();
    await assert.rejects(pending, codeError('MKTERO_NOTE_EDITOR_UNAVAILABLE'));
    assert.equal(inserted, false);
    handle.destroy();
});

// A note editor's ProseMirror view as far as the caret uses it. `pending` is
// the document an insert message will produce, applied on the editor's next
// turn, which here is the next poll.
function fakeNode(name, children = [], { textblock = false, leaf = false, spec = {} } = {}) {
    const size = children.reduce((sum, child) => sum + child.nodeSize, 0);
    return {
        type: { name, spec },
        isTextblock: textblock,
        isLeaf: leaf,
        isAtom: leaf || Boolean(spec.atom),
        childCount: children.length,
        child: index => children[index],
        content: { size },
        nodeSize: leaf ? 1 : size + 2,
    };
}

function fakeText(value) {
    return { isLeaf: true, nodeSize: value.length, type: { name: 'text', spec: {} } };
}

function fakeDoc(children) {
    const root = fakeNode('doc', children);
    return { ...root, nodeSize: root.content.size };
}

function fakeParagraph(children = []) {
    return fakeNode('paragraph', children, { textblock: true });
}

function fakeAnnotationParagraph() {
    return fakeParagraph([
        fakeNode('highlight', [fakeText('“genetic anchor is”')]),
        fakeText(' '),
        fakeNode('citation', [], { leaf: true }),
    ]);
}

function createFakeNoteView(doc) {
    const view = { pending: null, dispatched: [] };
    const makeTr = state => {
        const tr = {
            steps: [],
            doc: state.doc,
            insert(pos, node) {
                tr.steps.push(['insert', pos, node]);
                return tr;
            },
            setSelection(selection) {
                tr.steps.push(['select', selection]);
                return tr;
            },
            scrollIntoView() {
                tr.steps.push(['scroll']);
                return tr;
            },
        };
        tr.doc = { ...state.doc, resolve: pos => ({ pos }) };
        return tr;
    };
    class FakeSelection {
        static near($pos, bias) {
            return { near: $pos.pos, bias };
        }
    }
    const setDoc = next => {
        view.state = {
            doc: next,
            selection: new FakeSelection(),
            schema: { nodes: { paragraph: { createAndFill: () => ({ newParagraph: true }) } } },
            get tr() {
                return makeTr(view.state);
            },
        };
    };
    setDoc(doc);
    view.dispatch = tr => view.dispatched.push(tr.steps);
    view.applyPending = () => {
        if (!view.pending) return;
        setDoc(view.pending);
        view.pending = null;
    };
    return view;
}

function noteInstanceWithView(view, extra = {}) {
    return {
        _initPromise: Promise.resolve(),
        _iframeWindow: {
            wrappedJSObject: {
                _currentEditorInstance: { _editorCore: { view } },
            },
        },
        focus() {},
        ...extra,
    };
}

async function mountNoteWithView(view, extra = {}, options = {}) {
    const note = noteItem({ id: 8 });
    const zotero = createFakeZotero([pdfAttachment(), parentItem(), note]);
    const window = createEditorWindow(options.window);
    const notes = createZoteroNotes(zotero, {
        getMainWindow: () => window,
        // The editor handles the insert message on its next turn.
        delay: async () => {
            view.applyPending();
        },
        ...options.notes,
    });
    const handle = await notes.mountEditor(createContainer(), {
        attachmentID: 42,
        noteID: 8,
        focus: false,
    });
    window.editors[0].instance = noteInstanceWithView(view, extra);
    return { handle, editor: window.editors[0], zotero };
}

test('Add to Note puts the caret after the inserted citation, not in the quote', async () => {
    const view = createFakeNoteView(fakeDoc([fakeParagraph()]));
    const inserted = fakeAnnotationParagraph();
    const { handle } = await mountNoteWithView(view, {
        async insertAnnotations() {
            view.pending = fakeDoc([inserted]);
        },
    });

    await handle.insertAnnotations([{ type: 'highlight', text: 'genetic anchor is' }]);

    assert.deepEqual(view.dispatched, [[
        ['select', { near: inserted.nodeSize - 1, bias: -1 }],
        ['scroll'],
    ]]);
});

test('Add to Note ending in a display formula puts the caret on a new line', async () => {
    const view = createFakeNoteView(fakeDoc([fakeParagraph()]));
    const formula = fakeNode('math_display', [fakeText('x')], {
        textblock: true,
        spec: { atom: true, code: true },
    });
    const { handle } = await mountNoteWithView(view, {
        async insertAnnotations() {
            view.pending = fakeDoc([formula]);
        },
    });

    await handle.insertAnnotations([{ type: 'highlight', text: 'x' }]);

    assert.deepEqual(view.dispatched, [[
        ['insert', formula.nodeSize, { newParagraph: true }],
        ['select', { near: formula.nodeSize + 1, bias: -1 }],
        ['scroll'],
    ]]);
});

test('Add to Note keeps the caret when the view is unavailable or nothing arrives', async () => {
    // Without a view, the insert is as before and nothing waits.
    const note = noteItem({ id: 8 });
    const zotero = createFakeZotero([pdfAttachment(), parentItem(), note]);
    const window = createEditorWindow();
    const delays = [];
    const notes = createZoteroNotes(zotero, {
        getMainWindow: () => window,
        delay: async milliseconds => {
            delays.push(milliseconds);
        },
    });
    const handle = await notes.mountEditor(createContainer(), {
        attachmentID: 42,
        noteID: 8,
        focus: false,
    });
    const inserted = [];
    window.editors[0].instance = {
        _initPromise: Promise.resolve(),
        async insertAnnotations(annotations) {
            inserted.push(annotations);
        },
    };
    await handle.insertAnnotations([{ type: 'highlight', text: 'x' }]);
    assert.equal(inserted.length, 1);
    // The instance wait races its own deadline; no caret poll follows.
    assert.equal(delays.includes(25), false);

    // An insert that never reaches the document gives up without a change.
    const view = createFakeNoteView(fakeDoc([fakeParagraph()]));
    const { handle: waiting } = await mountNoteWithView(view, {
        async insertAnnotations() {},
    });
    await waiting.insertAnnotations([{ type: 'highlight', text: 'x' }]);
    assert.deepEqual(view.dispatched, []);
});

test('research note use requires a newly inserted source-linked excerpt in the pinned note', async () => {
    const attachment = pdfAttachment();
    const note = standaloneNoteItem({ id: 8, key: 'RESEARCH' });
    const zotero = createFakeZotero([attachment, parentItem(), note]);
    const attachmentURI = 'http://zotero.org/users/1/items/PDF00001';
    zotero.URI = { getItemURI: () => attachmentURI };
    const position = { pageIndex: 0, rects: [[1, 2, 3, 4]] };
    const source = encodeURIComponent(JSON.stringify({ attachmentURI, position }));
    const excerpt = '<p><span class="highlight" data-annotation="' + source + '">Selection</span></p>';
    const owner = createEditorWindow();
    const view = createFakeNoteView(fakeDoc([fakeParagraph()]));
    let usage = 0;
    let html = '<p>Existing note</p>';
    let insertSource = false;
    const notes = createZoteroNotes(zotero, {
        getMainWindow: () => owner,
        parseHTML: text => new DOMParser().parseFromString(text, 'text/html'),
        delay: async () => view.applyPending(),
        beginResearchNoteUsage: () => () => { usage++; },
    });
    await notes.pinResearchNote(42, note.id);
    const handle = await notes.mountEditor(createContainer(), {
        attachmentID: 42, noteID: note.id, kind: 'research', focus: false,
    });
    const instance = noteInstanceWithView(view, {
        async insertAnnotations() {
            html += insertSource ? excerpt : '<p>Unlinked text</p>';
            view.pending = fakeDoc([fakeParagraph(), fakeAnnotationParagraph()]);
        },
    });
    instance._iframeWindow.wrappedJSObject.getDataSync = () => ({ html });
    owner.editors[0].instance = instance;
    const annotations = [{ attachmentItemID: 42, type: 'highlight', position, text: 'Selection' }];
    assert.equal(usage, 0);

    await handle.insertAnnotations(annotations);
    assert.equal(usage, 0);

    insertSource = true;
    await handle.insertAnnotations(annotations);
    assert.equal(usage, 1);
    handle.destroy();
});

test('a hosted formula paste puts the caret after the pasted formula', async () => {
    const listeners = [];
    const iframe = {
        contentDocument: {
            addEventListener(type, listener) {
                listeners.push(listener);
            },
            removeEventListener() {},
        },
        addEventListener() {},
        removeEventListener() {},
    };
    const view = createFakeNoteView(fakeDoc([fakeParagraph()]));
    const formula = fakeNode('math_display', [fakeText('x')], {
        textblock: true,
        spec: { atom: true, code: true },
    });
    const posted = [];
    const { handle } = await mountNoteWithView(view, {
        _postMessage(message) {
            posted.push(message);
            view.pending = fakeDoc([formula]);
        },
    }, {
        window: { iframe },
        notes: { readClipboardHTML: () => '<pre class="math">$$x$$</pre>' },
    });

    listeners[0]({
        shiftKey: false,
        defaultPrevented: false,
        preventDefault() {},
        stopPropagation() {},
    });
    for (let turn = 0; turn < 5; turn++) await Promise.resolve();

    assert.equal(posted.length, 1);
    assert.deepEqual(view.dispatched, [[
        ['insert', formula.nodeSize, { newParagraph: true }],
        ['select', { near: formula.nodeSize + 1, bias: -1 }],
        ['scroll'],
    ]]);
    handle.destroy();
});

test('rereading prefers local Markdown and falls back to the saved PDF position on another paper', async () => {
    const position = { pageIndex: 3, rects: [[1, 2, 3, 4]] };
    const attachmentURI = 'http://zotero.org/users/1/items/BOOK0002';
    const data = encodeURIComponent(JSON.stringify({ attachmentURI, position, pageLabel: 'iv' }));
    const note = standaloneNoteItem({ key: 'RESEARCH',
        getNote: () => '<p><span class="highlight" data-annotation="' + data + '">Old selection</span></p>' });
    const other = pdfAttachment({ id: 43, parentID: null, getField: () => 'Other PDF' });
    const zotero = createFakeZotero([pdfAttachment(), other, parentItem(), note]);
    zotero.URI = { getURIItem: async uri => uri === attachmentURI ? other : null };
    let destination;
    let usage = 0;
    let markdownAvailable = true;
    let changeTabOnLookup = false;
    const owner = {
        Zotero_Tabs: { selectedID: 'review' },
        ZoteroPane: { viewPDF: (...args) => { destination = args; } },
    };
    const notes = createZoteroNotes(zotero, {
        beginResearchNoteUsage: () => () => { usage++; },
        parseHTML: html => new DOMParser().parseFromString(html, 'text/html'),
        getMainWindow: () => owner,
        openExcerptMarkdown: async (row, { isCurrent }) => {
            assert.equal(row.pdfID, 43);
            assert.equal(row.text, 'Old selection');
            assert.equal(row.source.annotationKey, null);
            assert.deepEqual(row.source.position, position);
            if (changeTabOnLookup) owner.Zotero_Tabs.selectedID = 'different-tab';
            return markdownAvailable && await isCurrent();
        },
    });
    await notes.pinResearchNote(42, note.id);
    const { excerpts } = await notes.listResearchNoteExcerpts(42, note.id);
    assert.equal(excerpts[0].title, 'Other PDF');
    assert.equal(usage, 0);
    await notes.openResearchNoteExcerpt(42, note.id, excerpts[0].id);
    assert.equal(destination, undefined);
    assert.equal(usage, 1);

    markdownAvailable = false;
    await notes.openResearchNoteExcerpt(42, note.id, excerpts[0].id);
    assert.deepEqual(destination, [43, { position }]);
    assert.equal(usage, 2);

    destination = undefined;
    changeTabOnLookup = true;
    await assert.rejects(notes.openResearchNoteExcerpt(42, note.id, excerpts[0].id),
        codeError('MKTERO_NOTE_EDITOR_UNAVAILABLE'));
    assert.equal(destination, undefined);

    await notes.clearResearchNote(42);
    await assert.rejects(notes.openResearchNoteExcerpt(42, note.id, excerpts[0].id),
        codeError('MKTERO_NOTE_TARGET_CHANGED'));
    assert.equal(usage, 2);
});
