import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createAnnotationPopup, selectionAnnotationDraft } from '../src/editor/annotation-popup.js';

test('builds a yellow annotation from the resolved source selection', () => {
    const selection = { text: 'data', ranges: [{ from: 3, to: 7 }] };
    assert.equal(selectionAnnotationDraft(selection).type, 'highlight');
    assert.deepEqual(selectionAnnotationDraft(selection, 'underline'), {
        ...selection, source: 'markdown', type: 'underline', comment: '', color: '#ffd400',
    });
    assert.equal(selection.type, undefined);
});

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

function flush() {
    return new Promise(resolve => setImmediate(resolve));
}

function createPopupFixture(options = {}) {
    const dom = new JSDOM('<!doctype html><div id="popup-parent"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const parent = document.querySelector('#popup-parent');
    const anchor = document.createElement('span');
    parent.appendChild(anchor);
    const popup = createAnnotationPopup(parent, options);
    const openSelection = () => popup.openSelection({
        anchor,
        selection: {
            text: 'Selected text',
            ranges: [{ from: 0, to: 13 }],
        },
        selectionContext: { side: 'source' },
    });
    return { dom, document, parent, anchor, popup, openSelection };
}

const creationButtons = parent => [...parent.querySelectorAll('[data-action^="annotation-type-"]')];

test('creates an underline with one press and keeps the same popup for consecutive color changes', async t => {
    const saved = [];
    const recolored = [];
    const pending = deferred();
    const { dom, document, parent, popup, openSelection } = createPopupFixture({
        async createMarkdownAnnotation(draft) {
            saved.push(draft);
            await pending.promise;
            return { ...draft, id: 'mktero-line' };
        },
        async changeAnnotationColor(id, color) { recolored.push({ id, color }); },
    });
    t.after(() => { popup.destroy(); dom.window.close(); });

    openSelection();
    const dialog = parent.querySelector('[role="dialog"]');
    const toolbar = dialog.querySelector('.mktero-markdown-selection-toolbar');
    assert.equal(parent.querySelectorAll('[data-color]').length, 0);
    for (const name of ['Add highlight', 'Add underline']) {
        const button = parent.querySelector(`button[aria-label="${name}"]`);
        assert.ok(button);
        assert.equal(button.parentElement, toolbar);
        assert.equal(button.title, name);
        assert.equal(button.textContent, '');
        assert.ok(button.querySelector('svg[aria-hidden="true"][focusable="false"]'));
    }
    const underline = parent.querySelector('button[aria-label="Add underline"]');
    underline.focus();
    underline.click();
    underline.click();
    assert.equal(underline.disabled, true);
    pending.resolve();
    await flush();
    assert.deepEqual(saved.map(({ type, color }) => ({ type, color })), [
        { type: 'underline', color: '#ffd400' },
    ]);
    assert.equal(parent.querySelector('[role="dialog"]'), dialog);
    const palette = dialog.querySelector('.mktero-annotation-color-palette');
    assert.ok(palette);
    assert.equal(palette.parentElement.firstElementChild, palette);
    assert.equal(palette.getAttribute('aria-label'), 'Change underline color');
    assert.equal(dialog.querySelector('[role="img"], [data-action^="annotation-type-"]'), null);
    assert.equal(document.activeElement, dialog.querySelector('[data-color="#ffd400"]'));
    assert.equal(document.activeElement.getAttribute('aria-pressed'), 'true');

    for (const color of ['#2ea8e5', '#5fb236']) {
        const swatch = dialog.querySelector(`[data-color="${color}"]`);
        swatch.focus();
        swatch.click();
        await flush();
        assert.equal(parent.querySelector('[role="dialog"]'), dialog);
        assert.equal(dialog.querySelector('[aria-pressed="true"]'), swatch);
        assert.equal(document.activeElement, swatch);
    }
    assert.deepEqual(recolored, [
        { id: 'mktero-line', color: '#2ea8e5' },
        { id: 'mktero-line', color: '#5fb236' },
    ]);
});

test('keeps the same saved actions through the overlay gap and recolors using the local ID', async t => {
    const localID = 'mktero-line';
    const recolored = [];
    let aliases;
    const { dom, parent, popup, openSelection } = createPopupFixture({
        createMarkdownAnnotation: async draft => ({ ...draft, id: localID }),
        getSynchronizedAnnotationIDs: id => id === localID ? aliases : null,
        changeAnnotationColor: async (id, color) => { recolored.push({ id, color }); },
        openAnnotationInPDF: async () => {},
    });
    t.after(() => { popup.destroy(); dom.window.close(); });
    openSelection();
    parent.querySelector('[data-action="annotation-type-underline"]').click();
    await flush();
    const dialog = parent.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.equal(dialog.querySelector('[data-action="view-in-pdf"]'), null);

    aliases = ['PAGE0001', 'PAGE0002'];
    popup.refreshOverlay({ matched: [], unmatched: [] });
    assert.equal(parent.querySelector('[role="dialog"]'), dialog);
    assert.equal(dialog.querySelector('[aria-pressed="true"]').dataset.color, '#ffd400');

    popup.refreshOverlay({ matched: [{
        id: 'PAGE0001', source: 'zotero', type: 'underline', color: '#ff6666',
    }], unmatched: [] });
    assert.equal(parent.querySelector('[role="dialog"]'), dialog);
    assert.equal(dialog.querySelector('[aria-pressed="true"]').dataset.color, '#ff6666');
    assert.ok(dialog.querySelector('[data-action="view-in-pdf"]'));
    dialog.querySelector('[data-color="#5fb236"]').click();
    await flush();
    assert.deepEqual(recolored, [{ id: localID, color: '#5fb236' }]);
    assert.equal(dialog.querySelector('[aria-pressed="true"]').dataset.color, '#5fb236');
});

for (const kind of ['create', 'recolor']) {
    test(`completing a pending ${kind} respects focus moved outside the popup`, async t => {
        const pending = deferred();
        const { dom, document, parent, anchor, popup, openSelection } = createPopupFixture({
            async createMarkdownAnnotation(draft) {
                await pending.promise;
                return { ...draft, id: 'mktero-line' };
            },
            changeAnnotationColor: () => pending.promise,
        });
        t.after(() => { popup.destroy(); dom.window.close(); });
        const outside = document.createElement('button');
        document.body.append(outside);
        let control;
        if (kind === 'create') {
            openSelection();
            control = parent.querySelector('[data-action="annotation-type-underline"]');
        }
        else {
            popup.openActions({ anchor, annotation: { id: 'LINE0001', type: 'underline', color: '#ffd400' } });
            control = parent.querySelector('[data-color="#2ea8e5"]');
        }
        control.focus();
        control.click();
        assert.equal(control.disabled, true);
        outside.focus();
        pending.resolve();
        await flush();
        assert.equal(document.activeElement, outside);
    });
}

test('can save a comment directly from a new selection using the default highlight', async t => {
    const saved = [];
    const { dom, parent, popup, openSelection } = createPopupFixture({
        createMarkdownAnnotation: async draft => { saved.push(draft); },
    });
    t.after(() => { popup.destroy(); dom.window.close(); });
    openSelection();
    parent.querySelector('button[aria-label="Add comment"]').click();
    parent.querySelector('textarea').value = 'Check this term';
    parent.querySelector('button[type="submit"]').click();
    await flush();
    assert.equal(saved[0]?.type, 'highlight');
    assert.equal(saved[0]?.color, '#ffd400');
    assert.equal(saved[0]?.comment, 'Check this term');
});

test('typesets completed streamed math and retains literal text when the stream ends early', async t => {
    const request = deferred();
    let emit;
    const fixture = createPopupFixture({
        translateSelection: (_text, _context, { onTextDelta }) => {
            emit = text => onTextDelta('', text);
            return request.promise;
        },
    });
    const { dom, parent, popup, openSelection } = fixture;
    t.after(() => { popup.destroy(); dom.window.close(); });
    const timers = new Map();
    let sequence = 0;
    dom.window.setTimeout = callback => { timers.set(++sequence, callback); return sequence; };
    dom.window.clearTimeout = handle => timers.delete(handle);
    const paint = () => { for (const callback of [...timers.values()]) callback(); };
    openSelection();
    parent.querySelector('[data-action="translate-selection"]').click();
    const result = parent.querySelector('.mktero-selection-translation-result');
    const literal = '<img src=x> `$z$` file_name costs $5 or $10. ';
    emit(literal + '\\(x_');
    paint();
    assert.equal(result.textContent, literal + '\\(x_');
    assert.equal(result.querySelector('img, math'), null);
    emit(literal + '\\(x_i\\)');
    paint();
    assert.equal(result.querySelectorAll('math').length, 1);
    assert.ok(result.querySelector('math msub'));
    assert.equal(result.firstChild.textContent, literal);
    emit(literal + '\\(x_i\\) and $\\unknowncommand{a}$');
    request.reject(new Error('stream interrupted'));
    await flush();
    assert.equal(timers.size, 0);
    assert.equal(result.querySelector('.math-fallback')?.textContent, '\\unknowncommand{a}');
    assert.equal(result.querySelector('img'), null);
    assert.ok(result.querySelector('msub'));
});

test('keeps both creation icons disabled when an automatic translation finishes during a save', async () => {
    const creates = [];
    const translation = deferred();
    const fixture = createPopupFixture({
        createMarkdownAnnotation: () => {
            const pending = deferred();
            creates.push(pending);
            return pending.promise;
        },
        translateSelection: () => translation.promise,
        shouldAutoTranslateSelection: () => true,
    });
    const { dom, parent, popup } = fixture;
    const timers = [];
    dom.window.setTimeout = callback => {
        timers.push(callback);
        return timers.length;
    };
    dom.window.clearTimeout = () => {};
    fixture.openSelection();

    creationButtons(parent)[0].click();
    assert.equal(creates.length, 1);
    // The automatic translation was scheduled when the popup opened.
    for (const callback of timers.splice(0)) callback();
    translation.resolve({ text: 'Translated' });
    await flush();

    assert.ok(creationButtons(parent).every(button => button.disabled));
    creationButtons(parent)[1].click();
    assert.equal(creates.length, 1);

    creates[0].reject(new Error('store failed'));
    await flush();
    assert.ok(creationButtons(parent).every(button => !button.disabled));
    assert.equal(
        parent.querySelector('.mktero-annotation-action-error').hidden,
        false
    );

    popup.destroy();
    dom.window.close();
});

test('reports a highlight create failure after its popup was closed', async () => {
    const pending = deferred();
    const reported = [];
    const fixture = createPopupFixture({
        createMarkdownAnnotation: () => pending.promise,
        onDetachedActionError: (messageKey, error) => {
            reported.push({ messageKey, error });
        },
    });
    const { dom, parent, popup, openSelection } = fixture;
    openSelection();
    creationButtons(parent)[0].click();

    // An annotation refresh or an outside click closed the popup.
    popup.close();
    const failure = new Error('store failed');
    pending.reject(failure);
    await flush();

    assert.deepEqual(reported, [{
        messageKey: 'annotation.createFailed',
        error: failure,
    }]);
    assert.equal(parent.querySelector('.mktero-annotation-popup'), null);

    popup.destroy();
    dom.window.close();
});

test('keeps a newer popup open when an older highlight create finishes', async () => {
    const pending = deferred();
    const fixture = createPopupFixture({
        createMarkdownAnnotation: () => pending.promise,
        onDetachedActionError: () => assert.fail('nothing failed'),
    });
    const { dom, parent, popup, openSelection } = fixture;
    openSelection();
    creationButtons(parent)[0].click();

    const nextAnchor = dom.window.document.createElement('span');
    parent.appendChild(nextAnchor);
    popup.openSelection({
        anchor: nextAnchor,
        selection: { text: 'Next', ranges: [{ from: 20, to: 24 }] },
        selectionContext: { side: 'source' },
    });
    pending.resolve({ id: 'mktero-local-1' });
    await flush();

    assert.equal(popup.isSelectionOpen(), true);

    popup.destroy();
    dom.window.close();
});

test('shows a localized hint when a selection has no original text', () => {
    const fixture = createPopupFixture();
    const { dom, parent, popup } = fixture;
    const anchor = parent.querySelector('span');

    popup.openSelectionHint({ anchor });

    const hint = parent.querySelector('.mktero-annotation-selection-hint');
    assert.ok(hint);
    assert.equal(
        hint.textContent,
        'Annotations and translation need original text.'
    );
    assert.equal(
        parent.querySelector('.mktero-markdown-selection-actions'),
        null
    );
    assert.equal(popup.isSelectionOpen(), false);
    popup.close();
    assert.equal(parent.querySelector('.mktero-annotation-selection-hint'), null);

    popup.destroy();
    dom.window.close();
});

test('announces the original-text hint through a status region that already exists', () => {
    const fixture = createPopupFixture();
    const { dom, parent, popup } = fixture;
    const anchor = parent.querySelector('span');
    const status = parent.querySelector('.mktero-annotation-popup-status');
    assert.ok(status, 'the live region exists before any hint opens');
    assert.equal(status.getAttribute('role'), 'status');
    assert.equal(status.getAttribute('aria-live'), 'polite');
    assert.equal(status.textContent, '');

    popup.openSelectionHint({ anchor });

    const dialog = parent.querySelector('.mktero-annotation-popup--hint');
    assert.equal(dialog.getAttribute('aria-label'), 'Original text only');
    assert.equal(
        parent.querySelector('.mktero-annotation-popup-status'),
        status,
        'the same live region announces the hint'
    );
    assert.equal(
        status.textContent,
        'Annotations and translation need original text.'
    );
    assert.equal(
        parent.querySelector('.mktero-annotation-selection-hint')
            .getAttribute('aria-live'),
        null,
        'the visible hint is not a second live region'
    );
    assert.equal(popup.isSelectionHintOpen(), true);

    popup.close();
    assert.equal(popup.isSelectionHintOpen(), false);
    assert.equal(status.textContent, '');

    popup.destroy();
    dom.window.close();
});

test('keeps a newer popup open when an older draft note save finishes', async () => {
    const pending = deferred();
    const fixture = createPopupFixture({
        createMarkdownAnnotation: () => pending.promise,
    });
    const { dom, document, parent, popup, openSelection } = fixture;
    openSelection();
    parent.querySelector('.mktero-annotation-note-button').click();
    const input = parent.querySelector('.mktero-annotation-note-input');
    input.value = 'Draft';
    parent.querySelector('.mktero-annotation-note-save').click();

    const nextAnchor = document.createElement('span');
    parent.appendChild(nextAnchor);
    popup.openSelection({
        anchor: nextAnchor,
        selection: { text: 'Next', ranges: [{ from: 20, to: 24 }] },
        selectionContext: { side: 'source' },
    });
    assert.equal(popup.isSelectionOpen(), true);
    pending.resolve({ id: 'mktero-local-1' });
    await flush();

    assert.equal(popup.isSelectionOpen(), true);
    assert.ok(parent.querySelector('.mktero-markdown-selection-actions'));

    popup.destroy();
    dom.window.close();
});

test('restores only available annotation actions after a color change fails', async t => {
    const pending = deferred();
    const { dom, parent, anchor, popup } = createPopupFixture({
        changeAnnotationColor: () => pending.promise,
    });
    t.after(() => { popup.destroy(); dom.window.close(); });
    popup.openActions({ anchor, annotation: { id: 'LINE0001', type: 'underline' } });
    const comment = parent.querySelector('[data-action="add-note"]');
    const remove = parent.querySelector('.mktero-annotation-delete-button');
    assert.equal(remove.disabled, true);
    parent.querySelector('[data-color="#2ea8e5"]').click();
    assert.equal(comment.disabled, true);
    comment.click();
    assert.equal(popup.isNoteOpen(), false);

    pending.reject(new Error('Color change failed'));
    await flush();
    assert.equal(comment.disabled, false);
    assert.equal(remove.disabled, true);
    assert.equal(parent.querySelector('[aria-pressed="true"]').dataset.color, '#ffd400');
    assert.equal(parent.querySelector('.mktero-annotation-action-error').hidden, false);
});

test('reports a detached PDF navigation failure without logging it again', async t => {
    const pending = deferred();
    const logged = [];
    const reported = [];
    const { dom, parent, anchor, popup, openSelection } = createPopupFixture({
        openAnnotationInPDF: () => pending.promise,
        onSourceNavigationError: error => logged.push(error),
        onDetachedActionError: (key, error) => {
            reported.push(key);
            if (error) logged.push(error);
        },
    });
    t.after(() => { popup.destroy(); dom.window.close(); });
    popup.openActions({ anchor, annotation: { id: 'LINE0001', type: 'underline' } });
    parent.querySelector('[data-action="view-in-pdf"]').click();
    popup.close();
    openSelection();

    const failure = new Error('PDF navigation failed');
    pending.reject(failure);
    await flush();
    assert.deepEqual(logged, [failure]);
    assert.deepEqual(reported, ['source.navigationFailed']);
    assert.equal(popup.isSelectionOpen(), true);
});

test('logs a PDF source failure once after its popup was closed', async () => {
    const pending = deferred();
    const logged = [];
    const reported = [];
    const fixture = createPopupFixture({
        openSourceLocation: () => pending.promise,
        onSourceNavigationError: error => logged.push(error),
        onDetachedActionError: (messageKey, error) => {
            reported.push({ messageKey, error });
            if (error) logged.push(error);
        },
    });
    const { dom, parent, popup } = fixture;
    popup.openSelection({
        anchor: parent.querySelector('span'),
        selection: { text: 'Selected text', ranges: [{ from: 0, to: 13 }] },
        selectionContext: { side: 'source' },
        sourceLocation: { pageIndex: 0 },
    });
    parent.querySelector('.mktero-annotation-source-button').click();

    popup.close();
    const failure = new Error('reader unavailable');
    pending.reject(failure);
    await flush();

    assert.deepEqual(logged, [failure]);
    assert.equal(reported.length, 1);
    assert.equal(reported[0].messageKey, 'source.navigationFailed');

    popup.destroy();
    dom.window.close();
});

test('shows a localized message for a selection with too many segments', async () => {
    const fixture = createPopupFixture({
        createMarkdownAnnotation: async () => {
            const error = new Error('too many segments');
            error.code = 'MKTERO_ANNOTATION_TOO_MANY_SEGMENTS';
            throw error;
        },
    });
    const { dom, parent, popup, openSelection } = fixture;
    openSelection();
    creationButtons(parent)[0].click();
    await flush();

    const error = parent.querySelector('.mktero-annotation-action-error');
    assert.equal(error.hidden, false);
    assert.equal(
        error.textContent,
        'This selection has too many separate parts to annotate. Select a shorter passage.'
    );

    popup.destroy();
    dom.window.close();
});

function addToNoteButton(parent) {
    return parent.querySelector('.mktero-annotation-add-to-note-button');
}

function finishPopup(fixture) {
    fixture.popup.destroy();
    fixture.dom.window.close();
}

function openAddToNotePopup(kind, options) {
    const fixture = createPopupFixture(options);
    if (kind === 'selection') fixture.openSelection();
    else {
        fixture.popup.openActions({
            anchor: fixture.parent.querySelector('span'),
            annotation: {
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Cited passage',
                color: '#ffd400',
                pageLabel: '2',
            },
        });
    }
    return fixture;
}

const ADD_TO_NOTE_ERROR_MESSAGES = [
    [
        'MKTERO_NOTE_TARGET_CHANGED',
        'The note destination changed. Close this popup and select the content again.',
    ],
    [
        'MKTERO_NOTE_EDITOR_UNAVAILABLE',
        'Open or create a note in the Notes column first.',
    ],
    [
        'MKTERO_NOTE_ANNOTATION_NOT_IN_PDF',
        'This annotation has not reached the PDF yet. Retry its sync first.',
    ],
    [
        'MKTERO_NOTE_SELECTION_NOT_LOCATED',
        'This passage could not be located in the PDF, so it cannot be cited in a note.',
    ],
];

for (const kind of ['selection', 'actions']) {
    const label = kind === 'selection' ? 'selection popup' : 'annotation popup';

    test(`hides Add to Note in the ${label} when notes are unavailable`, () => {
        const called = [];
        const fixture = openAddToNotePopup(kind, {
            addToNoteState: () => ({ status: 'hidden' }),
            addSelectionToNote: () => called.push('selection'),
            addAnnotationToNote: () => called.push('annotation'),
        });

        assert.equal(addToNoteButton(fixture.parent), null);
        assert.ok(fixture.parent.querySelector('.mktero-annotation-popup'));
        assert.deepEqual(called, []);

        finishPopup(fixture);
    });

    test(`explains a disabled Add to Note in the ${label} without acting`, () => {
        const called = [];
        const fixture = openAddToNotePopup(kind, {
            addToNoteState: () => ({
                status: 'disabled',
                reasonKey: 'notes.addToNoteNeedsNote',
            }),
            addSelectionToNote: () => called.push('selection'),
            addAnnotationToNote: () => called.push('annotation'),
        });
        const button = addToNoteButton(fixture.parent);

        assert.ok(button);
        assert.equal(button.getAttribute('data-action'), 'add-to-note');
        assert.equal(button.getAttribute('aria-disabled'), 'true');
        assert.equal(button.disabled, false);
        assert.equal(
            button.getAttribute('aria-label'),
            'Open or create a note in the Notes column first.'
        );
        button.click();

        const error = fixture.parent.querySelector('.mktero-annotation-action-error');
        assert.equal(error.hidden, false);
        assert.equal(
            error.textContent,
            'Open or create a note in the Notes column first.'
        );
        assert.ok(fixture.parent.querySelector('.mktero-annotation-popup'));
        assert.deepEqual(called, []);

        finishPopup(fixture);
    });

    test(`keeps the displayed target identity when the ${label} is used after a pin change`, async () => {
        let identity = 'note:8';
        const called = [];
        const fixture = openAddToNotePopup(kind, {
            addToNoteState: () => ({ status: 'enabled', targetIdentity: identity,
                targetTitle: identity === 'note:8' ? 'Question A' : 'Question B' }),
            addSelectionToNote: async (_annotation, _context, target) => called.push(target),
            addAnnotationToNote: async (_id, target) => called.push(target),
        });
        const button = addToNoteButton(fixture.parent);
        assert.equal(button.title, 'Add to note: Question A');
        identity = 'note:9';
        button.click();
        await flush();
        assert.deepEqual(called, ['note:8']);
        finishPopup(fixture);
    });

    test(`adds to the open note from the ${label} and closes`, async () => {
        const called = [];
        const fixture = openAddToNotePopup(kind, {
            addToNoteState: () => ({ status: 'enabled' }),
            addSelectionToNote: async (annotation, selectionContext) => {
                called.push({ annotation, selectionContext });
            },
            addAnnotationToNote: async annotationID => {
                called.push(annotationID);
            },
        });
        const button = addToNoteButton(fixture.parent);
        assert.equal(button.getAttribute('aria-disabled'), 'false');
        assert.equal(button.getAttribute('aria-label'), 'Add to Note');

        button.click();
        await flush();

        if (kind === 'selection') {
            assert.equal(called.length, 1);
            assert.equal(called[0].annotation.text, 'Selected text');
            assert.deepEqual(called[0].selectionContext, { side: 'source' });
        }
        else {
            assert.deepEqual(called, ['HIGH0001']);
        }
        assert.equal(fixture.parent.querySelector('.mktero-annotation-popup'), null);

        finishPopup(fixture);
    });
}

test('maps an Add to Note failure in both popups', async () => {
    for (const kind of ['selection', 'actions']) {
        for (const [code, message] of ADD_TO_NOTE_ERROR_MESSAGES) {
            const fixture = openAddToNotePopup(kind, {
                addToNoteState: () => ({ status: 'enabled' }),
                addSelectionToNote: async () => {
                    const error = new Error(code);
                    error.code = code;
                    throw error;
                },
                addAnnotationToNote: async () => {
                    const error = new Error(code);
                    error.code = code;
                    throw error;
                },
            });
            addToNoteButton(fixture.parent).click();
            await flush();

            const error = fixture.parent.querySelector(
                '.mktero-annotation-action-error'
            );
            assert.equal(error.hidden, false, `${kind} ${code}`);
            assert.equal(error.textContent, message, `${kind} ${code}`);
            assert.ok(
                fixture.parent.querySelector('.mktero-annotation-popup'),
                `${kind} ${code} keeps the popup open`
            );
            finishPopup(fixture);
        }
    }
});

test('refreshes the saved annotation’s Add to Note destination without moving focus', async t => {
    const annotation = { id: 'HIGH0001', source: 'zotero', color: '#ffd400' };
    const destinations = [];
    let note = { status: 'disabled', reasonKey: 'notes.addToNoteNeedsNote' };
    const { dom, document, parent, anchor, popup } = createPopupFixture({
        addToNoteState: () => note,
        addAnnotationToNote: async (id, target) => { destinations.push({ id, target }); },
    });
    t.after(() => { popup.destroy(); dom.window.close(); });
    popup.openActions({ anchor, annotation });
    const button = addToNoteButton(parent);
    button.focus();
    assert.equal(button.getAttribute('aria-disabled'), 'true');

    note = { status: 'enabled', targetTitle: 'Question A', targetIdentity: 'note:8' };
    popup.refreshOverlay({ matched: [annotation], unmatched: [] });
    assert.equal(addToNoteButton(parent), button);
    assert.equal(document.activeElement, button);
    assert.equal(button.getAttribute('aria-disabled'), 'false');
    assert.equal(button.title, 'Add to note: Question A');

    // A change that has not yet reached the UI must not retarget the action.
    note = { status: 'enabled', targetTitle: 'Question B', targetIdentity: 'note:9' };
    button.click();
    await flush();
    assert.deepEqual(destinations, [{ id: 'HIGH0001', target: 'note:8' }]);
});

function dispatchClipboardCopy(window, target) {
    const data = new Map();
    const event = new window.Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
        value: {
            setData: (type, value) => data.set(type, String(value)),
            getData: type => data.get(type) || '',
        },
    });
    target.dispatchEvent(event);
    return { event, data };
}

test('an empty note input copies the quote as a keyboard copy of it would', () => {
    const quotes = [];
    const fixture = createPopupFixture({
        createMarkdownAnnotation: async annotation => annotation,
        copyQuote: annotation => {
            quotes.push(annotation.text);
            return { text: 'Selected $x$ text', html: '<p>Selected <span class="math">$x$</span></p>' };
        },
    });
    const { dom, parent, popup, openSelection } = fixture;
    openSelection();
    parent.querySelector('.mktero-annotation-note-button').click();
    const input = parent.querySelector('.mktero-annotation-note-input');
    const { event, data } = dispatchClipboardCopy(dom.window, input);

    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(quotes, ['Selected text']);
    assert.equal(data.get('text/plain'), 'Selected $x$ text');
    assert.match(data.get('text/html'), /class="math"/u);

    popup.destroy();
    dom.window.close();
});

test('an empty note input copies the plain quote when no copy is available', () => {
    for (const copyQuote of [() => null, () => { throw new Error('stale'); }, undefined]) {
        const fixture = createPopupFixture({
            createMarkdownAnnotation: async annotation => annotation,
            copyQuote,
        });
        const { dom, parent, popup, openSelection } = fixture;
        openSelection();
        parent.querySelector('.mktero-annotation-note-button').click();
        const input = parent.querySelector('.mktero-annotation-note-input');
        const { event, data } = dispatchClipboardCopy(dom.window, input);

        assert.equal(event.defaultPrevented, true);
        assert.equal(data.get('text/plain'), 'Selected text');
        assert.equal(data.has('text/html'), false);

        popup.destroy();
        dom.window.close();
    }
});
