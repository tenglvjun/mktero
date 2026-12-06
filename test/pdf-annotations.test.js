import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createAnnotationPopup } from '../src/editor/annotation-popup.js';
import {
    MAX_PDF_ANNOTATION_TEXT_LENGTH,
} from '../src/core/pdf-annotation.js';
import {
    annotationAttributes,
    annotationClassName,
    installRenderedAnnotations,
} from '../src/editor/pdf-annotations.js';

const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const translate = (key, variables = {}) => {
    if (key === 'annotation.page') return `Page ${variables.page}`;
    if (key === 'annotation.openActions') return `Edit ${variables.text}`;
    if (key === 'annotation.actionFailed') return 'Update failed';
    if (key === 'annotation.noteSaveFailed') return 'Note save failed';
    if (key === 'annotation.pdfTextAmbiguous') return 'PDF text is ambiguous';
    return key;
};

test('falls back from an untrusted PDF annotation color', () => {
    const attributes = annotationAttributes({
        id: 'UNSAFE01',
        text: 'Visible',
        color: '#fff; color: red',
    }, translate);

    assert.equal(attributes.style, '--mktero-annotation-color: #ffd400');
});

test('creates rendered annotations in the XHTML namespace', () => {
    const dom = new JSDOM('<!doctype html><div id="content">Visible</div>');
    const { document } = dom.window;
    const container = document.querySelector('#content');
    const createElement = document.createElement;
    document.createElement = () => {
        throw new Error('annotation rendering must use createElementNS');
    };

    installRenderedAnnotations(container, [{
        id: 'HIGH0001',
        type: 'highlight',
        text: 'Visible',
        comment: 'Review this',
        color: '#ffd400',
        ranges: [{ from: 0, to: 7 }],
    }], translate, { source: 'Visible', sourceFrom: 0 });

    const annotation = container.querySelector('.cm-mktero-pdf-annotation');
    assert.equal(annotation?.namespaceURI, XHTML_NAMESPACE);
    const noteMarker = annotation.querySelector(
        '.cm-mktero-pdf-annotation-note'
    );
    assert.equal(noteMarker?.namespaceURI, XHTML_NAMESPACE);
    assert.equal(noteMarker?.getAttribute('role'), 'button');
    assert.equal(noteMarker?.getAttribute('tabindex'), '0');
    assert.equal(noteMarker?.textContent, '');
    assert.equal(annotation.firstElementChild, noteMarker);
    const icon = noteMarker.querySelector(
        '.cm-mktero-pdf-annotation-note-icon'
    );
    assert.equal(icon?.namespaceURI, SVG_NAMESPACE);
    assert.equal(icon?.getAttribute('data-lucide'), 'message-square-text');
    assert.equal(icon?.getAttribute('viewBox'), '0 0 24 24');
    assert.equal(icon?.getAttribute('stroke'), 'currentColor');
    assert.equal(icon?.getAttribute('aria-hidden'), 'true');
    assert.equal(icon?.querySelectorAll('path').length, 4);
    assert.equal(annotation.textContent, 'Visible');

    document.createElement = createElement;
    dom.window.close();
});

test('rejects empty and out-of-bounds rendered annotation ranges', () => {
    const dom = new JSDOM('<!doctype html><div id="content">Visible</div>');
    const container = dom.window.document.querySelector('#content');
    const annotation = {
        id: 'BROKEN01',
        type: 'highlight',
        text: 'Visible',
        comment: '',
        color: '#ffd400',
    };

    for (const range of [
        { from: 0, to: 0 },
        { from: -1, to: 7 },
        { from: 0, to: 8 },
    ]) {
        installRenderedAnnotations(container, [{
            ...annotation,
            ranges: [range],
        }], translate, { source: 'Visible', sourceFrom: 0 });
    }

    assert.equal(container.querySelector('.cm-mktero-pdf-annotation'), null);
    dom.window.close();
});

test('renders annotations across PDF quote and MinerU citation differences', () => {
    const rendered = [
        "brain's 'pleasure and reward center,' lowers",
        'cortisol [26, 27], significantly.',
    ].join(' ');
    const source = [
        "brain's 'pleasure and reward center,' lowers",
        'cortisol $[26, 27]$ , significantly.',
    ].join(' ');
    const annotation = {
        id: 'NORMAL01',
        type: 'highlight',
        text: [
            'brain’s ‘pleasure and reward center,’ lowers',
            'cortisol [26, 27], significantly.',
        ].join(' '),
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: source.length }],
    };
    const dom = new JSDOM(
        '<!doctype html><div id="content"></div>'
    );
    const container = dom.window.document.querySelector('#content');
    container.textContent = rendered;

    installRenderedAnnotations(
        container,
        [annotation],
        translate,
        { source, sourceFrom: 0 }
    );

    assert.equal(
        container.querySelector('.cm-mktero-pdf-annotation')?.textContent,
        rendered
    );
    dom.window.close();
});

test('renders annotations across MinerU trademark superscript markup', () => {
    const rendered = 'Headphones (BOSE ®) from an iPod ®.';
    const source = 'Headphones (BOSE $^{®}$) from an iPod $^{®}$.';
    const annotation = {
        id: 'MARK0003',
        type: 'highlight',
        text: 'Headphones (BOSE®) from an iPod®.',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: source.length }],
    };
    const dom = new JSDOM(
        '<!doctype html><div id="content"></div>'
    );
    const container = dom.window.document.querySelector('#content');
    container.textContent = rendered;

    installRenderedAnnotations(
        container,
        [annotation],
        translate,
        { source, sourceFrom: 0 }
    );

    assert.equal(
        container.querySelector('.cm-mktero-pdf-annotation')?.textContent,
        rendered
    );
    dom.window.close();
});

test('creates editable annotation notes in XHTML and falls back to the page index', () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>'
    );
    const { document } = dom.window;
    const parent = document.querySelector('#parent');
    const anchor = document.querySelector('#anchor');
    const popup = createAnnotationPopup(parent, {
        localization: { t: translate },
    });
    const createElement = document.createElement;
    document.createElement = () => {
        throw new Error('annotation popups must use createElementNS');
    };

    popup.open({
        anchor,
        annotation: {
            id: 'HIGH0002',
            type: 'highlight',
            text: 'Visible',
            comment: 'Review this',
            color: '#ffd400',
            pageLabel: '',
            pageIndex: 3,
        },
    });

    const element = parent.querySelector('.mktero-annotation-popup');
    assert.equal(element?.namespaceURI, XHTML_NAMESPACE);
    assert.match(element?.textContent || '', /Page 4/);
    assert.equal(
        element?.querySelector('.mktero-annotation-note-input')?.value,
        'Review this'
    );
    assert.equal(
        element?.querySelector('.mktero-annotation-note-input')?.maxLength,
        MAX_PDF_ANNOTATION_TEXT_LENGTH
    );

    popup.destroy();
    document.createElement = createElement;
    dom.window.close();
});

test('saves a changed annotation note when dismissed from outside', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const { document } = dom.window;
    const parent = document.querySelector('#parent');
    let saved;
    const popup = createAnnotationPopup(parent, {
        localization: { t: translate },
        async updateAnnotationComment(annotationID, comment) {
            saved = { annotationID, comment };
        },
    });
    popup.openNote({
        anchor: document.querySelector('#anchor'),
        annotation: {
            id: 'HIGH0002',
            type: 'highlight',
            text: 'Visible',
            comment: 'Review this',
            color: '#ffd400',
        },
    });
    const input = parent.querySelector('.mktero-annotation-note-input');
    input.value = 'Saved from outside';

    popup.close({ saveNote: true });
    await Promise.resolve();

    assert.deepEqual(saved, {
        annotationID: 'HIGH0002',
        comment: 'Saved from outside',
    });
    assert.equal(parent.querySelector('.mktero-annotation-popup'), null);

    popup.destroy();
    dom.window.close();
});

test('saves an edited annotation note and closes its popup', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const { document } = dom.window;
    const parent = document.querySelector('#parent');
    let resolveSave;
    const saveFinished = new Promise(resolve => {
        resolveSave = resolve;
    });
    let saved;
    const popup = createAnnotationPopup(parent, {
        localization: { t: translate },
        async updateAnnotationComment(annotationID, comment) {
            saved = { annotationID, comment };
            await saveFinished;
        },
    });
    popup.openNote({
        anchor: document.querySelector('#anchor'),
        annotation: {
            id: 'HIGH0002',
            type: 'highlight',
            text: 'Visible',
            comment: 'Review this',
            color: '#ffd400',
        },
    });
    const input = parent.querySelector('.mktero-annotation-note-input');
    input.value = 'Revised note';
    const closed = new Promise(resolve => {
        const observer = new dom.window.MutationObserver(() => {
            if (parent.querySelector('.mktero-annotation-popup')) return;
            observer.disconnect();
            resolve();
        });
        observer.observe(parent, { childList: true });
    });

    const saveButton = parent.querySelector('.mktero-annotation-note-save');
    saveButton.focus();
    saveButton.click();
    await Promise.resolve();

    assert.deepEqual(saved, {
        annotationID: 'HIGH0002',
        comment: 'Revised note',
    });
    assert.equal(input.readOnly, true);
    assert.equal(document.activeElement, input);
    resolveSave();
    await closed;

    dom.window.close();
});

test('keeps a failed outside note save open with its draft', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const { document } = dom.window;
    const parent = document.querySelector('#parent');
    const popup = createAnnotationPopup(parent, {
        localization: { t: translate },
        async updateAnnotationComment() {
            throw new Error('private database details');
        },
    });
    popup.openNote({
        anchor: document.querySelector('#anchor'),
        annotation: {
            id: 'HIGH0002',
            type: 'highlight',
            text: 'Visible',
            comment: 'Review this',
            color: '#ffd400',
        },
    });
    parent.querySelector('.mktero-annotation-note-input').value = 'Keep this draft';

    popup.close({ saveNote: true });
    await new Promise(resolve => {
        setImmediate(resolve);
    });

    const editor = parent.querySelector('.mktero-annotation-popup');
    const error = editor?.querySelector('.mktero-annotation-note-error');
    assert.equal(error?.hidden, false);
    assert.equal(error?.textContent, 'Note save failed');
    assert.equal(
        editor?.querySelector('.mktero-annotation-note-input')?.value,
        'Keep this draft'
    );
    assert.doesNotMatch(parent.textContent, /private database details/);

    popup.destroy();
    dom.window.close();
});

function dispatchCopy(window, target) {
    const data = new Map();
    const event = new window.Event('copy', {
        bubbles: true,
        cancelable: true,
        composed: true,
    });
    Object.defineProperty(event, 'clipboardData', {
        value: {
            setData(type, value) {
                data.set(type, value);
            },
        },
    });
    target.dispatchEvent(event);
    return { data, defaultPrevented: event.defaultPrevented };
}

function openSelectionNoteEditor(window, parent, options = {}) {
    const anchor = parent.querySelector('#anchor');
    const popup = createAnnotationPopup(parent, {
        localization: { t: translate },
        ...options,
    });
    popup.openSelection({
        anchor,
        selection: {
            text: 'Selected Markdown text',
            ranges: [{ from: 0, to: 22 }],
        },
        selectionContext: { side: 'source' },
    });
    parent.querySelector('[data-action="add-note"]').click();
    return popup;
}

test('copies the quoted text from a note editor with no text selected', () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const parent = dom.window.document.querySelector('#parent');
    const popup = openSelectionNoteEditor(dom.window, parent, {
        createMarkdownAnnotation: async annotation => annotation,
    });
    const input = parent.querySelector('.mktero-annotation-note-input');
    assert.equal(dom.window.document.activeElement, input);
    assert.equal(input.selectionStart, input.selectionEnd);

    const copied = dispatchCopy(dom.window, input);

    assert.equal(copied.defaultPrevented, true);
    assert.equal(copied.data.get('text/plain'), 'Selected Markdown text');

    popup.destroy();
    dom.window.close();
});

test('copies the quote rather than a selection outside the note editor', () => {
    const dom = new JSDOM(
        '<!doctype html><p id="reader">Other reader text</p>'
            + '<div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const { document } = dom.window;
    const parent = document.querySelector('#parent');
    const popup = openSelectionNoteEditor(dom.window, parent, {
        createMarkdownAnnotation: async annotation => annotation,
    });
    const input = parent.querySelector('.mktero-annotation-note-input');
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('#reader'));
    document.getSelection().addRange(range);

    const copied = dispatchCopy(dom.window, input);

    assert.equal(copied.data.get('text/plain'), 'Selected Markdown text');

    popup.destroy();
    dom.window.close();
});

test('leaves a text selection inside the note input to the native copy', () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const { document } = dom.window;
    const parent = document.querySelector('#parent');
    const popup = createAnnotationPopup(parent, {
        localization: { t: translate },
        async updateAnnotationComment() {},
    });
    popup.openNote({
        anchor: document.querySelector('#anchor'),
        annotation: {
            id: 'HIGH0002',
            type: 'highlight',
            text: 'Visible',
            comment: 'Review this',
            color: '#ffd400',
        },
    });
    const input = parent.querySelector('.mktero-annotation-note-input');
    input.setSelectionRange(0, 6);

    const copied = dispatchCopy(dom.window, input);

    assert.equal(copied.defaultPrevented, false);
    assert.equal(copied.data.size, 0);

    popup.destroy();
    dom.window.close();
});

test('discards a draft note closed with Escape instead of saving it later', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const parent = dom.window.document.querySelector('#parent');
    const created = [];
    let closedNoteEditors = 0;
    const popup = openSelectionNoteEditor(dom.window, parent, {
        async createMarkdownAnnotation(annotation) {
            created.push(annotation);
            return annotation;
        },
        onNoteEditorClose: () => {
            closedNoteEditors += 1;
        },
    });
    const input = parent.querySelector('.mktero-annotation-note-input');
    input.value = 'Unsaved draft';

    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
    }));
    assert.equal(parent.querySelector('.mktero-annotation-popup'), null);

    // The next click outside the reader dismisses popups with saveNote.
    popup.close({ saveNote: true });
    await new Promise(resolve => {
        setImmediate(resolve);
    });

    assert.deepEqual(created, []);
    assert.equal(closedNoteEditors, 1);

    popup.destroy();
    dom.window.close();
});

test('does not save an edited note after Escape discarded it', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const { document } = dom.window;
    const parent = document.querySelector('#parent');
    let saved = null;
    const popup = createAnnotationPopup(parent, {
        localization: { t: translate },
        async updateAnnotationComment(annotationID, comment) {
            saved = { annotationID, comment };
        },
    });
    popup.openNote({
        anchor: document.querySelector('#anchor'),
        annotation: {
            id: 'HIGH0002',
            type: 'highlight',
            text: 'Visible',
            comment: 'Review this',
            color: '#ffd400',
        },
    });
    const input = parent.querySelector('.mktero-annotation-note-input');
    input.value = 'Discard this edit';

    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
    }));
    popup.close({ saveNote: true });
    await new Promise(resolve => {
        setImmediate(resolve);
    });

    assert.equal(saved, null);

    popup.destroy();
    dom.window.close();
});

test('saves a changed note when focus leaves its editor', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const { document } = dom.window;
    const parent = document.querySelector('#parent');
    let saved = null;
    let closedNoteEditors = 0;
    const popup = createAnnotationPopup(parent, {
        localization: { t: translate },
        async updateAnnotationComment(annotationID, comment) {
            saved = { annotationID, comment };
        },
        onNoteEditorClose: () => {
            closedNoteEditors += 1;
        },
    });
    popup.openNote({
        anchor: document.querySelector('#anchor'),
        annotation: {
            id: 'HIGH0002',
            type: 'highlight',
            text: 'Visible',
            comment: 'Review this',
            color: '#ffd400',
        },
    });
    const input = parent.querySelector('.mktero-annotation-note-input');
    input.value = 'Saved after focus left';

    input.blur();
    await new Promise(resolve => {
        setTimeout(resolve, 160);
    });

    assert.deepEqual(saved, {
        annotationID: 'HIGH0002',
        comment: 'Saved after focus left',
    });
    assert.equal(parent.querySelector('.mktero-annotation-popup'), null);
    assert.equal(closedNoteEditors, 1);

    popup.destroy();
    dom.window.close();
});

function flushNoteSaves() {
    return new Promise(resolve => {
        setImmediate(resolve);
    });
}

test('discards an empty draft note dismissed from outside', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const parent = dom.window.document.querySelector('#parent');
    const created = [];
    let closedNoteEditors = 0;
    const popup = openSelectionNoteEditor(dom.window, parent, {
        async createMarkdownAnnotation(annotation) {
            created.push(annotation);
            return annotation;
        },
        onNoteEditorClose: () => {
            closedNoteEditors += 1;
        },
    });
    parent.querySelector('.mktero-annotation-note-input').value = '  \n ';

    popup.close({ saveNote: true });
    await flushNoteSaves();

    assert.deepEqual(created, []);
    assert.equal(parent.querySelector('.mktero-annotation-popup'), null);
    assert.equal(closedNoteEditors, 1);

    popup.destroy();
    dom.window.close();
});

test('discards an empty draft note when focus leaves its editor', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const parent = dom.window.document.querySelector('#parent');
    const created = [];
    const popup = openSelectionNoteEditor(dom.window, parent, {
        async createMarkdownAnnotation(annotation) {
            created.push(annotation);
            return annotation;
        },
    });

    parent.querySelector('.mktero-annotation-note-input').blur();
    await new Promise(resolve => {
        setTimeout(resolve, 160);
    });

    assert.deepEqual(created, []);
    assert.equal(parent.querySelector('.mktero-annotation-popup'), null);

    popup.destroy();
    dom.window.close();
});

test('saves a draft note with text when dismissed from outside', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const parent = dom.window.document.querySelector('#parent');
    const created = [];
    const popup = openSelectionNoteEditor(dom.window, parent, {
        async createMarkdownAnnotation(annotation) {
            created.push(annotation);
            return annotation;
        },
    });
    parent.querySelector('.mktero-annotation-note-input').value = 'Worth keeping';

    popup.close({ saveNote: true });
    await flushNoteSaves();

    assert.equal(created.length, 1);
    assert.equal(created[0].comment, 'Worth keeping');
    assert.equal(created[0].text, 'Selected Markdown text');

    popup.destroy();
    dom.window.close();
});

test('still creates a plain highlight when Save is pressed on an empty draft', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const parent = dom.window.document.querySelector('#parent');
    const created = [];
    const popup = openSelectionNoteEditor(dom.window, parent, {
        async createMarkdownAnnotation(annotation) {
            created.push(annotation);
            return annotation;
        },
    });

    parent.querySelector('.mktero-annotation-note-save').click();
    await flushNoteSaves();

    assert.equal(created.length, 1);
    assert.equal(created[0].comment, '');

    popup.destroy();
    dom.window.close();
});

function openExistingNote(window, parent, options = {}) {
    const popup = createAnnotationPopup(parent, {
        localization: { t: translate },
        ...options,
    });
    popup.openNote({
        anchor: parent.querySelector('#anchor'),
        annotation: {
            id: 'HIGH0002',
            type: 'highlight',
            text: 'Visible',
            comment: 'Review this',
            color: '#ffd400',
        },
    });
    return popup;
}

test('leaves an unchanged annotation note alone when dismissed from outside', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const parent = dom.window.document.querySelector('#parent');
    const saved = [];
    let closedNoteEditors = 0;
    const popup = openExistingNote(dom.window, parent, {
        async updateAnnotationComment(annotationID, comment) {
            saved.push({ annotationID, comment });
        },
        onNoteEditorClose: () => {
            closedNoteEditors += 1;
        },
    });
    // Only surrounding whitespace differs from the stored comment.
    parent.querySelector('.mktero-annotation-note-input').value = 'Review this ';

    popup.close({ saveNote: true });
    await flushNoteSaves();

    assert.deepEqual(saved, []);
    assert.equal(parent.querySelector('.mktero-annotation-popup'), null);
    assert.equal(closedNoteEditors, 1);

    popup.destroy();
    dom.window.close();
});

test('clears an annotation note emptied before it was dismissed', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>',
        { pretendToBeVisual: true }
    );
    const parent = dom.window.document.querySelector('#parent');
    const saved = [];
    const popup = openExistingNote(dom.window, parent, {
        async updateAnnotationComment(annotationID, comment) {
            saved.push({ annotationID, comment });
        },
    });
    parent.querySelector('.mktero-annotation-note-input').value = '';

    popup.close({ saveNote: true });
    await flushNoteSaves();

    assert.deepEqual(saved, [{ annotationID: 'HIGH0002', comment: '' }]);

    popup.destroy();
    dom.window.close();
});

test('shows a safe localized error when saving an annotation note fails', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>'
    );
    const { document } = dom.window;
    const parent = document.querySelector('#parent');
    const popup = createAnnotationPopup(parent, {
        localization: { t: translate },
        async updateAnnotationComment() {
            throw new Error('private database details');
        },
    });
    popup.openNote({
        anchor: document.querySelector('#anchor'),
        annotation: {
            id: 'HIGH0002',
            type: 'highlight',
            text: 'Visible',
            comment: '',
            color: '#ffd400',
        },
    });
    const error = parent.querySelector('.mktero-annotation-note-error');
    const errorShown = new Promise(resolve => {
        const observer = new dom.window.MutationObserver(() => {
            if (error.hidden || !error.textContent) return;
            observer.disconnect();
            resolve();
        });
        observer.observe(error, {
            attributes: true,
            childList: true,
            subtree: true,
        });
    });

    const input = parent.querySelector('.mktero-annotation-note-input');
    const saveButton = parent.querySelector('.mktero-annotation-note-save');
    input.value = 'Keep this draft';
    saveButton.focus();
    saveButton.click();
    await errorShown;
    await new Promise(resolve => {
        setImmediate(resolve);
    });
    const restoredInput = parent.querySelector(
        '.mktero-annotation-note-input'
    );
    const restoredError = parent.querySelector(
        '.mktero-annotation-note-error'
    );

    assert.equal(restoredError.hidden, false);
    assert.equal(restoredError.textContent, 'Note save failed');
    assert.doesNotMatch(parent.textContent, /private database details/);
    assert.equal(restoredInput.value, 'Keep this draft');
    assert.equal(restoredInput.readOnly, false);
    assert.equal(document.activeElement, restoredInput);
    assert.ok(parent.querySelector('.mktero-annotation-popup'));

    popup.destroy();
    dom.window.close();
});

test('shows a safe localized error when an annotation action fails', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>'
    );
    const { document } = dom.window;
    const parent = document.querySelector('#parent');
    const popup = createAnnotationPopup(parent, {
        localization: { t: translate },
        async changeAnnotationColor() {
            throw new Error('private database details');
        },
    });
    popup.openActions({
        anchor: document.querySelector('#anchor'),
        annotation: {
            id: 'HIGH0002',
            type: 'highlight',
            text: 'Visible',
            comment: 'Review this',
            color: '#ffd400',
        },
    });
    assert.ok(parent.querySelector(
        '.mktero-annotation-popup.mktero-annotation-popup--actions'
    ));
    const error = parent.querySelector('.mktero-annotation-action-error');
    const errorShown = new Promise(resolve => {
        const observer = new dom.window.MutationObserver(() => {
            if (error.hidden || !error.textContent) return;
            observer.disconnect();
            resolve();
        });
        observer.observe(error, {
            attributes: true,
            childList: true,
            subtree: true,
        });
    });

    parent.querySelector('[data-color="#ff6666"]').click();
    await errorShown;

    assert.equal(error.hidden, false);
    assert.equal(error.textContent, 'Update failed');
    assert.doesNotMatch(parent.textContent, /private database details/);

    popup.destroy();
    dom.window.close();
});

test('explains when selected Markdown text is ambiguous in the PDF', async () => {
    const dom = new JSDOM(
        '<!doctype html><div id="parent"><button id="anchor">Open</button></div>'
    );
    const { document } = dom.window;
    const parent = document.querySelector('#parent');
    const popup = createAnnotationPopup(parent, {
        localization: { t: translate },
        async createMarkdownAnnotation() {
            const error = new Error('private PDF details');
            error.code = 'MKTERO_PDF_TEXT_AMBIGUOUS';
            throw error;
        },
    });
    popup.openSelection({
        anchor: document.querySelector('#anchor'),
        selection: {
            text: 'repeated text',
            ranges: [{ from: 0, to: 13 }],
        },
    });
    const error = parent.querySelector('.mktero-annotation-action-error');
    const errorShown = new Promise(resolve => {
        const observer = new dom.window.MutationObserver(() => {
            if (error.hidden || !error.textContent) return;
            observer.disconnect();
            resolve();
        });
        observer.observe(error, {
            attributes: true,
            childList: true,
            subtree: true,
        });
    });

    parent.querySelector('[data-action="annotation-type-highlight"]').click();
    await errorShown;

    assert.equal(error.textContent, 'PDF text is ambiguous');
    assert.doesNotMatch(parent.textContent, /private PDF details/);

    popup.destroy();
    dom.window.close();
});

test('marks a local highlight that has not reached the PDF', () => {
    const keyTranslate = (key, values) => (values ? `${key}:${values.text}` : key);
    const base = { id: 'mktero-a', type: 'highlight', text: 'Result', color: '#ffd400' };

    assert.equal(
        annotationClassName({ ...base, synchronization: { status: 'failed', reason: 'text-not-found' } }),
        'cm-mktero-pdf-annotation cm-mktero-pdf-annotation--highlight cm-mktero-pdf-annotation--sync-failed'
    );
    assert.match(
        annotationClassName({ ...base, synchronization: { status: 'pending' } }),
        /--sync-pending$/
    );
    assert.equal(
        annotationClassName({ ...base, id: 'ZOTERO01' }),
        'cm-mktero-pdf-annotation cm-mktero-pdf-annotation--highlight'
    );

    const failed = annotationAttributes(
        { ...base, synchronization: { status: 'failed', reason: 'text-not-found' } },
        keyTranslate
    );
    // The title is the description; the name stays the action, so a screen
    // reader does not announce the state twice.
    assert.equal(failed.title, 'annotation.syncFailed.textNotFound');
    assert.equal(failed['aria-label'], 'annotation.openActions:Result');
    assert.equal('title' in annotationAttributes({ ...base, id: 'ZOTERO01' }, keyTranslate), false);
});
