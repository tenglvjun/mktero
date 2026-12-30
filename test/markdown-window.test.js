import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { parseHTML } from 'linkedom';
import { createLocalization } from '../src/i18n/localization.js';
import {
    createMarkdownTabView,
    MARKDOWN_TOOLBAR_EXPORT_FOLD_WIDTH,
} from '../src/ui/markdown-window.js';
import { createConversionProgressChanges } from '../src/ui/markdown-tab-state.js';
import { createEvidenceSnippet } from '../src/markdown/markdown-evidence.js';
import { renderInlineMathTextHTML } from '../src/markdown/markdown-html.js';
import { FIGURE_PIPELINE_PROFILE } from '../src/figures/figure-limits.js';
import { selectExportMarkdown } from '../src/markdown/export-markdown-selector.js';
import {
    collectMarkdownTranslationBlocks,
    createDocumentTranslationViews,
} from '../src/markdown/markdown-translation-blocks.js';
import {
    assembleAlignedBlock,
    createAlignmentPlan,
} from '../src/markdown/translation-alignment.js';

const MARKDOWN_STYLES = readFileSync(
    new URL('../ui/markdown.css', import.meta.url),
    'utf8'
);

// A notes bridge with no notes, so the right column is available as it is
// in Zotero. One shared object: a new bridge per render would reset the
// column each time.
const EMPTY_ZOTERO_NOTES = Object.freeze({
    async list() {
        return { status: 'ready', notes: [], editable: true, annotationCount: 0 };
    },
    canHostEditor: () => false,
    async mountEditor() {
        throw new Error('No note editor in tests');
    },
    async openInWindow() {},
    async createFromAnnotations() {
        return { noteID: null };
    },
    async annotationsForNote() {
        return [];
    },
    async selectionForNote() {
        return [];
    },
    observe: () => () => {},
});

function createModel(changes = {}) {
    return {
        zoteroNotes: EMPTY_ZOTERO_NOTES,
        itemID: 42,
        title: 'Converting PDF…',
        status: 'loading',
        progress: 0,
        markdown: '',
        assets: [],
        assetBasePath: '',
        sourceKind: null,
        cacheHit: false,
        cacheKey: null,
        sourceMap: [],
        annotationOverlay: { matched: [], unmatched: [] },
        preserveContent: false,
        warnings: [],
        error: '',
        errorAction: null,
        warningAction: null,
        onReparse: null,
        onOpenSettings: null,
        ...changes,
    };
}

function createView(model = createModel(), zotero = {}, options = {}) {
    const { document } = parseHTML('<html><body></body></html>');
    if (options.xul) {
        document.createXULElement = tagName => {
            options.xulCalls?.push(tagName);
            const element = document.createElement(tagName);
            element.setAttribute('data-test-xul-element', 'true');
            return element;
        };
    }
    options.configureWindow?.(document.defaultView);
    const view = createMarkdownTabView({
        document,
        rootURI: 'jar:file:///profile/extensions/mktero.xpi!/',
        model,
        zotero,
        stylesheetText: options.stylesheetText ?? MARKDOWN_STYLES,
        editorFactory: options.editorFactory ?? createTestInlineEditor,
        localization: options.localization,
        readerFont: options.readerFont,
        readerFontSize: options.readerFontSize,
        readerFontWeight: options.readerFontWeight,
        readerTheme: options.readerTheme,
        onReaderFontWeightChange: options.onReaderFontWeightChange,
        onReaderThemeChange: options.onReaderThemeChange,
        readerLineHeight: options.readerLineHeight,
        readerWidth: options.readerWidth,
        readerAlignment: options.readerAlignment,
        onReaderFontChange: options.onReaderFontChange,
        onReaderFontSizeChange: options.onReaderFontSizeChange,
        onReaderLineHeightChange: options.onReaderLineHeightChange,
        onReaderWidthChange: options.onReaderWidthChange,
        onReaderAlignmentChange: options.onReaderAlignmentChange,
        navigationShortcuts: options.navigationShortcuts,
        readerSourcePeek: options.readerSourcePeek,
        onReaderSourcePeekChange: options.onReaderSourcePeekChange,
        sourcePeekDelay: options.sourcePeekDelay,
        readingPositionDelay: options.readingPositionDelay,
        panelLayout: options.panelLayout,
        onPanelLayoutChange: options.onPanelLayoutChange,
        onNativeSidebarChange: options.onNativeSidebarChange,
    });
    view.render(model);
    return { document, view, shadow: view.host.shadowRoot };
}

function createTestInlineEditor({ document, parent, initialMarkdown }) {
    const editor = document.createElement('div');
    editor.className = 'cm-editor';
    const scroller = document.createElement('div');
    scroller.className = 'cm-scroller';
    const content = document.createElement('div');
    content.className = 'cm-content';
    content.setAttribute('contenteditable', 'false');
    content.textContent = initialMarkdown;
    scroller.appendChild(content);
    editor.appendChild(scroller);
    parent.appendChild(editor);
    return {
        getMarkdown: () => content.textContent,
        setMarkdown(markdown) {
            content.textContent = markdown;
        },
        setDocument({ markdown }) {
            content.textContent = markdown;
        },
        focus: () => content.focus(),
        refreshRendering: () => {},
        destroy: () => editor.remove(),
        searchHighlights: [],
        scrolledOffsets: [],
        setDocumentSearchHighlights(value) {
            this.searchHighlights.push(value);
        },
        scrollToOffset(offset) {
            this.scrolledOffsets.push(offset);
        },
    };
}

function dispatchShortcut(target, {
    key,
    code = '',
    metaKey = false,
    ctrlKey = false,
    shiftKey = false,
    altKey = false,
    originalTarget,
} = {}) {
    const ownerWindow = target.ownerDocument?.defaultView || target;
    const event = new ownerWindow.Event('keydown', {
        bubbles: true,
        cancelable: true,
    });
    Object.defineProperties(event, {
        key: { value: key },
        code: { value: code },
        metaKey: { value: metaKey },
        ctrlKey: { value: ctrlKey },
        shiftKey: { value: shiftKey },
        altKey: { value: altKey },
        isComposing: { value: false },
    });
    if (originalTarget) {
        Object.defineProperty(event, 'originalTarget', {
            value: originalTarget,
        });
    }
    target.dispatchEvent(event);
    return event;
}

function focusElement(document, element) {
    Object.defineProperty(document, 'activeElement', {
        configurable: true,
        get() {
            return element;
        },
    });
}

function dispatchMouseEvent(target, type, clientX, clientY = 0, buttons) {
    const ownerWindow = target.ownerDocument?.defaultView || target;
    const event = new ownerWindow.Event(type, {
        bubbles: true,
        cancelable: true,
    });
    Object.defineProperties(event, {
        button: { value: 0 },
        clientX: { value: clientX },
        clientY: { value: clientY },
    });
    if (buttons !== undefined) {
        Object.defineProperty(event, 'buttons', { value: buttons });
    }
    target.dispatchEvent(event);
}

function dispatchKeyboardEvent(target, key) {
    const event = new target.ownerDocument.defaultView.Event('keydown', {
        bubbles: true,
        cancelable: true,
    });
    Object.defineProperty(event, 'key', { value: key });
    target.dispatchEvent(event);
}

function dispatchWindowKeyboardEvent(window, key) {
    const event = new window.Event('keydown', {
        bubbles: true,
        cancelable: true,
    });
    Object.defineProperty(event, 'key', { value: key });
    window.dispatchEvent(event);
}

test('keeps the annotation tool local to the current reading view', t => {
    const model = createModel({
        status: 'ready', sourceKind: 'markdown', markdown: 'alpha beta',
        onCreateMarkdownAnnotation: async draft => draft,
    });
    const { shadow, view } = createView(model);
    t.after(() => view.destroy());
    const high = shadow.querySelector('[data-annotation-tool-button="highlight"]');
    const line = shadow.querySelector('[data-annotation-tool-button="underline"]');
    const host = shadow.querySelector('#mktero-editor');
    const state = () => [high, line].map(button => button.getAttribute('aria-pressed'));
    assert.deepEqual(state(), ['false', 'false']);
    high.click();
    assert.equal(host.dataset.annotationTool, 'highlight');
    view.render({ ...model, annotationOverlay: { matched: [], unmatched: [] } });
    assert.deepEqual(state(), ['true', 'false']);
    line.click();
    assert.deepEqual(state(), ['false', 'true']);
    line.click();
    assert.equal(host.hasAttribute('data-annotation-tool'), false);
    high.click();
    view.render({ ...model, correctionMode: true });
    assert.deepEqual(state(), ['false', 'false']);
    view.render(model);
    line.click();
    view.render({ ...model, itemID: 84, sourceItemID: 84 });
    assert.deepEqual(state(), ['false', 'false']);
});

test('only the foreground reader exits its tool before focus mode on Escape', t => {
    const model = createModel({ status: 'ready', markdown: 'alpha', onCreateMarkdownAnnotation: async draft => draft });
    const { document, shadow, view } = createView(model);
    t.after(() => view.destroy());
    const button = shadow.querySelector('[data-annotation-tool-button="highlight"]');
    document.body.appendChild(view.host);
    view.host.getClientRects = () => [{ width: 900, height: 600 }];
    button.click();
    view.handleTabSelection(false);
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    view.setFocusMode(true);
    dispatchWindowKeyboardEvent(document.defaultView, 'Escape');
    assert.equal(button.getAttribute('aria-pressed'), 'false');
    assert.equal(view.focusMode, true);
    dispatchWindowKeyboardEvent(document.defaultView, 'Escape');
    assert.equal(view.focusMode, false);
});

test('hides continuous tools in loading, snapshot and translation-only views', t => {
    const model = createModel({ status: 'ready', markdown: 'alpha', onCreateMarkdownAnnotation: async draft => draft });
    const { shadow, view } = createView(model);
    t.after(() => view.destroy());
    const group = shadow.querySelector('.markdown-annotation-tools');
    for (const changes of [{ status: 'loading' }, { renderMode: 'html' },
        { translationView: 'translated' }, { onCreateMarkdownAnnotation: null }]) {
        view.render(model);
        assert.equal(group.hidden, false);
        view.render({ ...model, ...changes });
        assert.equal(group.hidden, true);
    }
});

test('scrolls once to a requested Markdown passage', () => {
    const scrolled = [];
    const flashed = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nThe selected paragraph.',
        sourceKind: 'markdown',
        revealMarkdownOffset: 9,
        revealMarkdownTo: 28,
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            const scrollToOffset = editor.scrollToOffset.bind(editor);
            editor.scrollToOffset = offset => {
                scrolled.push(offset);
                scrollToOffset(offset);
            };
            editor.flashRange = (from, to) => flashed.push([from, to]);
            return editor;
        },
    });

    try {
        assert.deepEqual(scrolled, [9]);
        assert.deepEqual(flashed, [[9, 28]]);
        assert.equal('revealMarkdownOffset' in model, false);
        assert.equal('revealMarkdownTo' in model, false);
        view.render(model);
        assert.deepEqual(scrolled, [9]);
        assert.deepEqual(flashed, [[9, 28]]);
    }
    finally {
        view.destroy();
    }
});

test('shows Markdown without editing controls', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nEditable.',
        sourceKind: 'markdown',
    }));

    try {
        assert.ok(shadow.querySelector('#mktero-editor .cm-editor'));
        assert.equal(
            shadow.querySelector('.cm-content').textContent,
            '# Paper\n\nEditable.'
        );
        assert.equal(shadow.querySelector('#mktero-show-preview'), null);
        assert.equal(shadow.querySelector('#mktero-show-source'), null);
        assert.equal(shadow.querySelector('#mktero-preview'), null);
        assert.equal(shadow.querySelector('#mktero-source'), null);
        assert.ok(!shadow.querySelector('.app-header'));
        assert.ok(!shadow.querySelector('#mktero-editor-toolbar'));
        assert.ok(!shadow.querySelector('#mktero-save'));
    }
    finally {
        view.destroy();
    }
});

test('opens a single GitHub repository from the reader toolbar', async () => {
    const launched = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Code: https://github.com/owner/repo',
        sourceKind: 'markdown',
    }), {
        launchURL: href => launched.push(href),
    });

    try {
        const button = shadow.querySelector('#mktero-github-repos');
        const menu = shadow.querySelector('#mktero-github-repos-menu');
        assert.equal(button.hidden, false);
        assert.equal(
            shadow.querySelector('.markdown-github-repos').hidden,
            false
        );
        assert.equal(
            shadow.querySelector('.markdown-reader-resources').contains(button),
            true
        );
        assert.equal(
            shadow.querySelector('.markdown-reader-controls').contains(button),
            false
        );
        assert.equal(button.getAttribute('aria-haspopup'), 'false');
        assert.equal(menu.hidden, true);

        button.click();
        assert.deepEqual(launched, ['https://github.com/owner/repo']);
        assert.equal(menu.hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('lists GitHub repositories from a toolbar popup when there are several', async () => {
    const launched = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: [
            'Code: https://github.com/owner/repo',
            'Pages: https://xzf-thu.github.io/VoiceMem/',
            'Again: https://github.com/owner/repo/blob/main/src/app.js',
        ].join('\n'),
        sourceKind: 'markdown',
    }), {
        launchURL: href => launched.push(href),
    });

    try {
        const button = shadow.querySelector('#mktero-github-repos');
        const menu = shadow.querySelector('#mktero-github-repos-menu');
        const actions = shadow.querySelector('#mktero-document-action-menu');
        assert.equal(button.hidden, false);
        assert.equal(actions.contains(button), false);
        assert.equal(
            button.querySelector('[data-lucide]').dataset.lucide,
            'github'
        );
        assert.equal(button.getAttribute('aria-haspopup'), 'true');
        assert.equal(menu.hidden, true);

        button.click();
        assert.equal(menu.hidden, false);
        assert.deepEqual(
            [...menu.querySelectorAll('.markdown-github-repos-item')]
                .map(item => item.textContent),
            ['owner/repo', 'xzf-thu/VoiceMem']
        );

        menu.querySelector('.markdown-github-repos-item').click();
        assert.deepEqual(launched, ['https://github.com/owner/repo']);
        assert.equal(menu.hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('hides the GitHub repository button when the paper has none', async () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nNo repository.',
        sourceKind: 'markdown',
    }));

    try {
        assert.equal(shadow.querySelector('#mktero-github-repos').hidden, true);
        assert.equal(
            shadow.querySelector('.markdown-github-repos').hidden,
            true
        );
        assert.equal(
            shadow.querySelector('#mktero-github-repos-menu').hidden,
            true
        );
    }
    finally {
        view.destroy();
    }
});

test('opens Mktero settings directly from the reader toolbar', async () => {
    let opened = 0;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        onReparse: () => {},
        onOpenSettings: () => { opened++; },
    });
    const { view, shadow } = createView(model);
    const preview = createView({ ...model, onOpenSettings: null });
    const settings = shadow.querySelector('#mktero-reader-settings');

    try {
        assert.ok(shadow.querySelector('.markdown-reader-toolbar').contains(settings));
        assert.equal(settings.hidden, false);
        assert.equal(settings.getAttribute('aria-label'), 'Open Mktero settings');
        assert.equal(settings.getAttribute('title'), 'Open Mktero settings');
        assert.equal(settings.querySelector('svg')?.getAttribute('data-lucide'), 'settings');
        assert.equal(preview.shadow.querySelector('#mktero-reader-settings').hidden, true);

        const typography = shadow.querySelector('#mktero-typography-toggle');
        typography.click();
        assert.equal(typography.getAttribute('aria-expanded'), 'true');
        settings.click();
        assert.equal(opened, 1);
        assert.equal(typography.getAttribute('aria-expanded'), 'false');
        await new Promise(resolve => setImmediate(resolve));
    }
    finally {
        view.destroy();
        preview.view.destroy();
    }

    settings.click();
    assert.equal(opened, 1);
});

test('opens the current-paper citation graph from the reader toolbar', async () => {
    const opened = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onOpenCitationGraph: itemID => opened.push(itemID),
    }));

    try {
        const button = shadow.querySelector('#mktero-citation-graph');
        const actions = shadow.querySelector('#mktero-document-action-menu');
        const resources = shadow.querySelector('.markdown-reader-resources');
        const toggle = shadow.querySelector('#mktero-document-actions');
        assert.equal(button.hidden, false);
        assert.equal(resources.hidden, false);
        assert.equal(actions.contains(button), false);
        assert.equal(resources.contains(button), true);
        // The resources group sits right before the document actions.
        assert.ok(
            resources.nextElementSibling
                === shadow.querySelector('.markdown-export-actions')
        );
        assert.ok(
            shadow.querySelector('.markdown-export-actions').nextElementSibling
                === toggle
        );
        assert.equal(button.getAttribute('aria-haspopup'), 'dialog');
        assert.equal(
            button.getAttribute('aria-label'),
            'Open this paper\'s citation graph'
        );
        assert.equal(button.hasAttribute('tabindex'), false);
        assert.equal(
            button.querySelector('[data-lucide]').dataset.lucide,
            'network'
        );
        button.click();
        await Promise.resolve();
        assert.deepEqual(opened, [42]);
    }
    finally {
        view.destroy();
    }
});

test('closes the document actions when the citation graph opens', async () => {
    const opened = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onSaveSnapshot: () => {},
        onReparse: () => {},
        onOpenCitationGraph: itemID => opened.push(itemID),
    }));

    try {
        const toggle = shadow.querySelector('#mktero-document-actions');
        const exportToggle = shadow.querySelector('#mktero-export-actions');
        toggle.click();
        assert.equal(toggle.getAttribute('aria-expanded'), 'true');
        shadow.querySelector('#mktero-citation-graph').click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(opened, [42]);
        assert.equal(toggle.getAttribute('aria-expanded'), 'false');

        exportToggle.click();
        assert.equal(exportToggle.getAttribute('aria-expanded'), 'true');
        shadow.querySelector('#mktero-citation-graph').click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(opened, [42, 42]);
        assert.equal(exportToggle.getAttribute('aria-expanded'), 'false');
    }
    finally {
        view.destroy();
    }
});

test('divides paper resources from the document actions only when both show', () => {
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onOpenCitationGraph: () => {},
    });
    const { view, shadow } = createView(model);

    try {
        const resources = shadow.querySelector('.markdown-reader-resources');
        const toggle = shadow.querySelector('#mktero-document-actions');
        const exportToggle = shadow.querySelector('#mktero-export-actions');
        assert.equal(resources.hidden, false);
        assert.equal(toggle.hidden, true);
        assert.equal(exportToggle.hidden, true);
        assert.equal(resources.classList.contains('has-document-actions'), false);

        // Save and export alone is enough for a divider.
        view.render({ ...model, onSaveSnapshot: () => {} });
        assert.equal(exportToggle.hidden, false);
        assert.equal(toggle.hidden, true);
        assert.equal(resources.classList.contains('has-document-actions'), true);

        view.render({ ...model, onReparse: () => {} });
        assert.equal(toggle.hidden, false);
        assert.equal(exportToggle.hidden, true);
        assert.equal(resources.classList.contains('has-document-actions'), true);

        view.render({
            ...model,
            onOpenCitationGraph: null,
            onSaveSnapshot: () => {},
        });
        assert.equal(resources.hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('passes reference library callbacks and the current source item to the editor', async () => {
    const calls = [];
    const callbacks = {
        onListReferenceLibraries(options) {
            calls.push(['libraries', options]);
            return { libraries: [], defaultLibraryID: 1 };
        },
        onGetReferenceStatus(reference, options) {
            calls.push(['status', reference, options]);
            return { state: 'unknown' };
        },
        onSearchReferenceMetadata(reference, options) {
            calls.push(['search', reference, options]);
            return { status: 'unresolved', candidates: [] };
        },
        onImportReference(reference, options) {
            calls.push(['import', reference, options]);
            return { state: 'failed' };
        },
        onOpenReferenceMatch(match) {
            calls.push(['open', match]);
            return match.itemID;
        },
        onSubscribeReferenceUpdates(listener) {
            calls.push(['subscribe', listener]);
            return () => {};
        },
    };
    let editorOptions;
    const { view } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        sourceItemID: 42,
        ...callbacks,
    }), {}, {
        editorFactory(options) {
            editorOptions = options;
            return createTestInlineEditor(options);
        },
    });

    try {
        const signal = new AbortController().signal;
        await editorOptions.onListReferenceLibraries({ signal });
        await editorOptions.onGetReferenceStatus({ id: 'r' }, { signal });
        await editorOptions.onSearchReferenceMetadata({ id: 'r' }, { signal });
        await editorOptions.onImportReference({ id: 'r' }, { signal });
        await editorOptions.onOpenReferenceMatch({ itemID: 7 });
        editorOptions.onSubscribeReferenceUpdates(() => {});
        assert.equal(calls[0][0], 'libraries');
        assert.equal(calls[0][1].sourceItemID, 42);
        assert.equal(calls[1][0], 'status');
        assert.equal(calls[2][0], 'search');
        assert.equal(calls[3][0], 'import');
        assert.equal(calls[4][0], 'open');
        assert.equal(calls[5][0], 'subscribe');
    }
    finally {
        view.destroy();
    }
});

test('toggles block correction mode and restores all saved corrections', async () => {
    const modeChanges = [];
    const editorStates = [];
    let restoreCalls = 0;
    const markdown = '# Paper\n\nThe sample included 5O people.';
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
        editableBlocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: markdown.indexOf('The sample'),
            to: markdown.length,
        }],
        correctedBlockIDs: ['paragraph-1'],
        correctionCount: 1,
        hasCorrections: true,
        correctionMode: false,
        onSetCorrectionMode: enabled => modeChanges.push(enabled),
        onCommitCorrection: async () => {},
        onRestoreCorrection: async () => {},
        onRestoreAllCorrections: async () => { restoreCalls++; },
    });
    const { view, shadow } = createView(model, {}, {
        editorFactory() {
            return {
                setDocument() {},
                setCorrectionState(state) {
                    editorStates.push(state);
                },
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    const toggle = shadow.querySelector('#mktero-correction-toggle');
    const restoreAll = shadow.querySelector('#mktero-restore-corrections');
    assert.equal(toggle.hidden, false);
    assert.match(toggle.textContent, /Manage corrections/);
    assert.equal(restoreAll.hidden, false);
    assert.equal(
        shadow.querySelector('.markdown-correction-banner').hidden,
        true
    );

    toggle.click();
    assert.deepEqual(modeChanges, [true]);
    view.render({ ...model, correctionMode: true });
    assert.equal(editorStates.at(-1).enabled, true);
    assert.match(toggle.textContent, /Finish correction/);
    const correctionBanner = shadow.querySelector('.markdown-correction-banner');
    assert.match(
        correctionBanner.textContent,
        /double-click text or a table cell/i
    );
    const finish = correctionBanner.querySelector('#mktero-correction-finish');
    assert.equal(finish?.textContent, 'Finish correction');
    assert.equal(finish.disabled, false);
    // Only the message is the live region, so the button label is not
    // re-announced with each saved-correction count.
    assert.equal(correctionBanner.hasAttribute('aria-live'), false);
    assert.equal(
        correctionBanner.querySelector('.markdown-correction-banner-message')
            .getAttribute('aria-live'),
        'polite'
    );
    assert.equal(
        correctionBanner.parentElement.classList.contains('markdown-reader-toolbar'),
        false
    );
    assert.equal(
        correctionBanner.previousElementSibling?.classList.contains('markdown-reader-toolbar'),
        true
    );
    finish.click();
    assert.deepEqual(modeChanges, [true, false]);
    view.render({ ...model, correctionMode: false });
    assert.equal(correctionBanner.hidden, true);
    assert.equal(
        correctionBanner.querySelector('.markdown-correction-banner-message')
            .textContent,
        ''
    );
    assert.ok(correctionBanner.querySelector('#mktero-correction-finish') === finish);
    finish.click();
    assert.deepEqual(modeChanges, [true, false]);
    view.render({ ...model, correctionMode: true });

    restoreAll.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(restoreCalls, 0);
    const confirmation = shadow.querySelector('.mktero-confirmation-dialog');
    assert.equal(
        confirmation.querySelector('.mktero-confirmation-title').textContent,
        'Restore all corrections?'
    );
    assert.equal(
        confirmation.querySelector('.mktero-confirmation-message').textContent,
        'Restore all 1 corrections to the original recognition result?'
    );
    confirmation.querySelector('[data-confirmation-action="confirm"]').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(restoreCalls, 1);

    view.destroy();
});

test('defers document replacement until the open correction block closes', () => {
    const markdown = 'Editable paragraph.';
    const documents = [];
    let active = false;
    let notify = () => {};
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
        correctionMode: true,
        editableBlocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: markdown.length,
        }],
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            notify = options.onActiveCorrectionChange;
            return {
                hasActiveCorrection: () => active,
                setDocument(document) {
                    documents.push(document.markdown);
                },
                setCorrectionState() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });
    const appliedBeforeEdit = documents.length;
    active = true;
    view.render({
        ...model,
        markdown: 'Editable paragraph.\n\n![figure](figures/a.png)',
    });
    assert.equal(documents.length, appliedBeforeEdit);

    active = false;
    notify(false);
    assert.equal(
        documents.at(-1),
        'Editable paragraph.\n\n![figure](figures/a.png)'
    );
    view.destroy();
});

test('adds matched annotation ranges to correction protection state', () => {
    const markdown = 'Editable before protected text and after.';
    const protectedFrom = markdown.indexOf('protected text');
    const editorStates = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
        correctionMode: true,
        editableBlocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: markdown.length,
            markdown,
        }],
        annotationOverlay: {
            matched: [{
                id: 'mktero-local-1',
                source: 'markdown',
                ranges: [{
                    from: protectedFrom,
                    to: protectedFrom + 'protected text'.length,
                }],
            }],
            unmatched: [],
        },
    });
    const { view } = createView(model, {}, {
        editorFactory() {
            return {
                setDocument() {},
                setCorrectionState(state) {
                    editorStates.push(state);
                },
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    assert.deepEqual(editorStates.at(-1).annotationRanges, [{
        id: 'mktero-local-1',
        source: 'markdown',
        rangeIndex: 0,
        from: protectedFrom,
        to: protectedFrom + 'protected text'.length,
    }]);
    assert.deepEqual(editorStates.at(-1).blocks[0].protectedRanges, [{
        from: protectedFrom,
        to: protectedFrom + 'protected text'.length,
        kind: 'annotation',
    }]);

    view.destroy();
});

test('translates the document and switches between three reading modes', async () => {
    const actions = [];
    const editors = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nTranslate this paragraph.',
        sourceKind: 'markdown',
        translationStatus: 'none',
        translationView: 'original',
        onTranslateDocument: options => actions.push(
            options?.forceRetranslate ? 'retranslate-all' : 'translate'
        ),
        onCancelDocumentTranslation: () => actions.push('cancel'),
        onSetTranslationView: view => actions.push(view),
    });
    const { view, shadow } = createView(model, {}, {
        editorFactory(options) {
            const editor = {
                parent: options.parent,
                renderedDocuments: [],
                destroyed: false,
                setDocument(document) {
                    this.renderedDocuments.push(document);
                },
                setCorrectionState() {},
                refreshRendering() {},
                destroy() {
                    this.destroyed = true;
                },
            };
            editors.push(editor);
            return editor;
        },
    });

    try {
        const controls = shadow.querySelector('.markdown-translation-controls');
        const translate = shadow.querySelector('#mktero-translate-document');
        const selector = shadow.querySelector('#mktero-translation-view');
        const status = shadow.querySelector('.markdown-translation-status');
        const failureNavigation = shadow.querySelector(
            '.markdown-translation-failure-navigation'
        );
        const failurePosition = shadow.querySelector(
            '.markdown-translation-failure-position'
        );
        const originalMode = shadow.querySelector(
            '[data-translation-view="original"]'
        );
        const translatedMode = shadow.querySelector(
            '[data-translation-view="translated"]'
        );
        const compareMode = shadow.querySelector(
            '[data-translation-view="compare"]'
        );
        assert.equal(controls.hidden, true);
        assert.equal(
            shadow.querySelector('.markdown-reader-controls').contains(translate),
            true
        );
        assert.equal(controls.contains(translate), false);
        assert.equal(translate.hidden, false);
        assert.equal(translate.textContent, 'Translate document');
        assert.equal(
            translate.querySelector('.markdown-translation-idle-icon')
                ?.hasAttribute('hidden'),
            false
        );
        assert.equal(
            translate.querySelector('.markdown-translation-loading-icon')
                ?.hasAttribute('hidden'),
            true
        );
        assert.equal(translate.classList.contains('is-translating'), false);
        assert.equal(translate.getAttribute('aria-busy'), 'false');
        assert.equal(translate.getAttribute('aria-label'), 'Translate document');
        assert.equal(translate.getAttribute('title'), 'Translate document');
        assert.equal(
            translate.querySelector('svg')?.getAttribute('data-lucide'),
            'languages'
        );
        assert.equal(selector.hidden, true);
        assert.equal(status.hidden, true);
        assert.equal(
            shadow.querySelector('.markdown-translation-language'),
            null
        );
        assert.equal(view.elements.sectionToggle.hidden, true);
        assert.equal(selector.getAttribute('role'), 'radiogroup');
        assert.equal(originalMode.getAttribute('role'), 'radio');
        assert.equal(originalMode.getAttribute('aria-checked'), 'true');
        assert.equal(translatedMode.getAttribute('aria-checked'), 'false');
        assert.equal(compareMode.getAttribute('aria-checked'), 'false');
        assert.equal(originalMode.disabled, true);
        assert.equal(translatedMode.disabled, true);
        assert.equal(compareMode.disabled, true);

        translate.click();
        assert.deepEqual(actions, ['translate']);

        view.render({
            ...model,
            translationStatus: 'loading',
            translationProgress: 37,
            translationCompletedBlocks: 42,
            translationTotalBlocks: 113,
            translationStage: 'reasoning',
            translationRequestedTargetLanguage: 'ja-JP',
        });
        assert.equal(translate.disabled, false);
        assert.equal(translate.getAttribute('aria-busy'), 'true');
        assert.equal(
            translate.getAttribute('aria-label'),
            'Cancel translation (model is reasoning…)'
        );
        assert.equal(
            translate.querySelector('.markdown-translation-action-label')
                ?.textContent,
            'Cancel'
        );
        assert.equal(translate.classList.contains('is-translating'), true);
        assert.equal(
            shadow.querySelector('.markdown-reader-toolbar')
                ?.classList.contains('is-translating'),
            true
        );
        assert.equal(
            translate.querySelector('.markdown-translation-idle-icon')
                ?.hasAttribute('hidden'),
            true
        );
        const loadingIcon = translate.querySelector(
            '.markdown-translation-loading-icon'
        );
        assert.equal(loadingIcon?.hasAttribute('hidden'), false);
        assert.equal(loadingIcon?.getAttribute('data-lucide'), 'loader-circle');
        assert.equal(status.hidden, false);
        assert.equal(
            status.textContent,
            'Japanese · 42/113 · 37%'
        );
        assert.equal(selector.hidden, true);

        translate.click();
        assert.deepEqual(actions, ['translate', 'cancel']);

        const translatedModel = {
            ...model,
            translationStatus: 'ready',
            translationCompletedBlocks: 2,
            translationTotalBlocks: 2,
            translationTargetLanguage: 'zh-CN',
            translationBlocks: [{
                id: 'translation-0-0-7-heading',
                markdown: '# 论文',
            }, {
                id: 'translation-1-9-34-paragraph',
                markdown: '翻译这一段。',
            }],
            translatedMarkdown: '# 论文\n\n翻译这一段。',
            comparisonMarkdown: [
                '# Paper',
                '',
                '# 论文',
                '',
                'Translate this paragraph.',
                '',
                '翻译这一段。',
            ].join('\n'),
            comparisonSourceRanges: [{
                sourceFrom: 0,
                sourceTo: 7,
                comparisonFrom: 0,
            }, {
                sourceFrom: 9,
                sourceTo: 34,
                comparisonFrom: 15,
            }],
            comparisonTranslationRanges: [{ from: 9, to: 13 }, {
                from: 42,
                to: 48,
            }],
            translationBlockRanges: [{
                id: 'translation-0-0-7-heading',
                type: 'heading',
                sourceFrom: 0,
                sourceTo: 7,
                translatedFrom: 0,
                translatedTo: 4,
                comparisonSourceFrom: 0,
                comparisonSourceTo: 7,
                comparisonTranslationFrom: 9,
                comparisonTranslationTo: 13,
            }, {
                id: 'translation-1-9-34-paragraph',
                type: 'paragraph',
                sourceFrom: 9,
                sourceTo: 34,
                translatedFrom: 6,
                translatedTo: 12,
                comparisonSourceFrom: 15,
                comparisonSourceTo: 40,
                comparisonTranslationFrom: 42,
                comparisonTranslationTo: 48,
            }],
        };
        view.render(translatedModel);
        assert.equal(
            shadow.querySelector('.markdown-reader-toolbar')
                ?.classList.contains('is-translating'),
            false
        );
        assert.equal(controls.hidden, false);
        assert.equal(translate.hidden, true);
        assert.equal(translate.getAttribute('aria-label'), 'Translated');
        assert.equal(translate.getAttribute('title'), 'Translated');
        assert.equal(selector.hidden, false);
        assert.equal(status.hidden, true);
        assert.equal(status.textContent, '');
        assert.equal(translatedMode.textContent, 'Simplified Chinese');
        assert.equal(
            translatedMode.getAttribute('aria-label'),
            'Translation: Simplified Chinese'
        );
        assert.equal(
            translatedMode.getAttribute('title'),
            'Translation: Simplified Chinese'
        );
        assert.equal(view.elements.sectionToggle.hidden, false);
        assert.equal(originalMode.disabled, false);
        assert.equal(translatedMode.disabled, false);
        assert.equal(compareMode.disabled, false);

        view.render({
            ...translatedModel,
            translationView: 'translated',
            translationConfiguredTargetLanguage: 'ja-JP',
        });
        assert.equal(translate.hidden, true);
        assert.equal(translate.getAttribute('aria-label'), 'Translate document');
        assert.equal(selector.hidden, false);
        assert.equal(translatedMode.textContent, 'Simplified Chinese');
        assert.equal(
            editors[0].renderedDocuments.at(-1).markdown,
            '# \u8bba\u6587\n\n\u7ffb\u8bd1\u8fd9\u4e00\u6bb5\u3002'
        );
        assert.deepEqual(
            editors[0].renderedDocuments.at(-1).translationPairs,
            [{
                id: 'translation-0-0-7-heading',
                type: 'heading',
                sourceFrom: 0,
                sourceTo: 7,
                translatedFrom: 0,
                translatedTo: 4,
            }, {
                id: 'translation-1-9-34-paragraph',
                type: 'paragraph',
                sourceFrom: 9,
                sourceTo: 34,
                translatedFrom: 6,
                translatedTo: 12,
            }]
        );

        view.render({
            ...translatedModel,
            translationTargetLanguage: 'pt-BR',
        });
        assert.equal(translatedMode.textContent, 'Portuguese (Brazil)');
        assert.equal(
            translatedMode.getAttribute('title'),
            'Translation: Portuguese (Brazil)'
        );

        translatedMode.click();
        assert.deepEqual(actions, ['translate', 'cancel', 'translated']);

        view.render({ ...translatedModel, translationView: 'translated' });
        assert.equal(originalMode.getAttribute('aria-checked'), 'false');
        assert.equal(translatedMode.getAttribute('aria-checked'), 'true');
        assert.equal(compareMode.getAttribute('aria-checked'), 'false');
        assert.equal(originalMode.getAttribute('tabindex'), '-1');
        assert.equal(translatedMode.getAttribute('tabindex'), '0');
        assert.equal(compareMode.getAttribute('tabindex'), '-1');
        assert.equal(
            shadow.querySelector('[data-comparison-pane="original"]')
                .getAttribute('aria-label'),
            'Translation'
        );
        assert.equal(
            shadow.querySelector('[data-comparison-pane="original"]')
                .getAttribute('lang'),
            'zh-CN'
        );
        assert.equal(
            editors[0].renderedDocuments.at(-1).markdown,
            '# 论文\n\n翻译这一段。'
        );
        assert.deepEqual(editors[0].renderedDocuments.at(-1).sourceMap, []);
        assert.deepEqual(editors[0].renderedDocuments.at(-1).annotationOverlay, {
            matched: [],
            unmatched: [],
        });

        compareMode.click();
        assert.deepEqual(actions, [
            'translate',
            'cancel',
            'translated',
            'compare',
        ]);
        view.render({ ...translatedModel, translationView: 'compare' });
        const readingLayout = shadow.querySelector('.markdown-reading-layout');
        const originalPane = shadow.querySelector(
            '[data-comparison-pane="original"]'
        );
        assert.equal(readingLayout.classList.contains('is-comparing'), true);
        assert.equal(originalPane.getAttribute('aria-label'), 'Bilingual');
        assert.equal(originalPane.hasAttribute('lang'), false);
        assert.equal(editors.length, 1);
        assert.equal(
            editors[0].renderedDocuments.at(-1).markdown,
            translatedModel.comparisonMarkdown
        );
        assert.deepEqual(
            editors[0].renderedDocuments.at(-1).sourceMap,
            []
        );
        assert.deepEqual(
            editors[0].renderedDocuments.at(-1).translationRanges,
            translatedModel.comparisonTranslationRanges.map(range => ({
                ...range,
                language: 'zh-CN',
            }))
        );
        assert.deepEqual(
            editors[0].renderedDocuments.at(-1).translationPairs,
            translatedModel.translationBlockRanges.map(range => ({
                id: range.id,
                type: range.type,
                sourceFrom: range.sourceFrom,
                sourceTo: range.sourceTo,
                sourceViewFrom: range.comparisonSourceFrom,
                sourceViewTo: range.comparisonSourceTo,
                translatedFrom: range.comparisonTranslationFrom,
                translatedTo: range.comparisonTranslationTo,
            }))
        );
        assert.deepEqual(
            [...shadow.querySelectorAll('.markdown-outline-link')]
                .map(link => link.textContent),
            ['Paper']
        );

        view.render({
            ...translatedModel,
            translationStatus: 'partial',
            translationView: 'compare',
            translationCompletedBlocks: 1,
            translationFailedBlocks: [{
                id: 'translation-1-9-34-paragraph',
            }],
        });
        assert.equal(translate.hidden, false);
        assert.equal(translate.disabled, false);
        assert.equal(
            translate.getAttribute('aria-label'),
            'Retry incomplete translation'
        );
        assert.equal(originalMode.disabled, false);
        assert.equal(translatedMode.disabled, false);
        assert.equal(compareMode.disabled, false);
        assert.equal(status.textContent, '1 untranslated');
        assert.equal(failureNavigation.hidden, false);
        assert.equal(failurePosition.textContent, '1/1');
        assert.equal(
            failurePosition.getAttribute('aria-label'),
            'Untranslated block 1 of 1'
        );
        assert.equal(
            failureNavigation.querySelectorAll('button').length,
            2
        );
        assert.equal(
            editors[0].renderedDocuments.at(-1).markdown,
            translatedModel.comparisonMarkdown
        );
        assert.deepEqual(
            editors[0].renderedDocuments.at(-1).translationFailures,
            [{
                id: 'translation-1-9-34-paragraph',
                from: 15,
                to: 40,
            }]
        );
        assert.equal(
            typeof editors[0].renderedDocuments.at(-1).enableSentenceAlignment,
            'undefined'
        );
        assert.deepEqual(
            editors[0].renderedDocuments.at(-1).translationPairs,
            [{
                id: 'translation-0-0-7-heading',
                type: 'heading',
                sourceFrom: 0,
                sourceTo: 7,
                sourceViewFrom: 0,
                sourceViewTo: 7,
                translatedFrom: 9,
                translatedTo: 13,
            }, {
                id: 'translation-1-9-34-paragraph',
                type: 'paragraph',
                sourceFrom: 9,
                sourceTo: 34,
                sourceViewFrom: 15,
                sourceViewTo: 40,
                translatedFrom: 42,
                translatedTo: 48,
                sourceFallback: true,
            }]
        );

        assert.deepEqual(actions, [
            'translate',
            'cancel',
            'translated',
            'compare',
        ]);

        originalMode.click();
        view.render({ ...translatedModel, translationView: 'original' });
        assert.equal(readingLayout.classList.contains('is-comparing'), false);
        assert.equal(
            editors[0].renderedDocuments.at(-1).markdown,
            '# Paper\n\nTranslate this paragraph.'
        );
        assert.deepEqual(
            editors[0].renderedDocuments.at(-1).translationRanges,
            []
        );

        view.render({ ...model, onTranslateDocument: undefined });
        assert.equal(controls.hidden, true);
    }
    finally {
        view.destroy();
        assert.equal(editors.length, 1);
        assert.equal(editors.every(editor => editor.destroyed), true);
    }
});

test('shows an outdated translation hint without making the old language readable', () => {
    const requests = [];
    const model = createModel({
        status: 'ready',
        markdown: '# Paper',
        translationStatus: 'none',
        translationConfiguredTargetLanguage: 'ko-KR',
        translationOutdatedLanguages: ['ko-KR', 'ja-JP'],
        onTranslateDocument: options => requests.push(options),
    });
    const { shadow, view } = createView(model);
    const status = shadow.querySelector('.markdown-translation-status');
    const controls = shadow.querySelector('.markdown-translation-controls');
    const mode = shadow.querySelector('[data-translation-view="translated"]');
    const translate = shadow.querySelector('#mktero-translate-document');

    try {
        assert.equal(controls.hidden, false);
        assert.equal(mode.disabled, true);
        assert.equal(translate.hidden, false);
        assert.match(status.textContent, /Outdated Korean translation/);
        assert.deepEqual(requests, []);

        translate.click();
        assert.deepEqual(requests, [undefined]);
        view.render({
            ...model,
            translationHintTargetLanguage: 'ja-JP',
            translationError: 'Translation failed',
        });
        assert.match(status.textContent, /Outdated Japanese translation/);
        assert.equal(mode.disabled, true);
        translate.click();
        assert.deepEqual(requests, [undefined, { targetLanguage: 'ja-JP' }]);

        view.render({
            ...model,
            translationPartialLanguages: ['ko-KR'],
        });
        assert.equal(status.hidden, true);

        view.render({
            ...model,
            translationStatus: 'ready',
            translationTargetLanguage: 'ko-KR',
            translationView: 'translated',
            translatedMarkdown: '# 논문',
        });
        assert.equal(status.hidden, true);
        assert.equal(mode.disabled, false);

        view.render({
            ...model,
            translationStatus: 'partial',
            translationTargetLanguage: 'fr-FR',
            translatedMarkdown: '# Étude',
            onSelectTranslationLanguage: targetLanguage => requests.push({ targetLanguage }),
        });
        assert.match(status.textContent, /Outdated Korean translation/);
        mode.click();
        const korean = shadow.querySelector('[data-translation-language="ko-KR"]');
        assert.equal(korean.getAttribute('data-translation-status'), 'missing');
        korean.click();
        assert.deepEqual(requests.at(-1), { targetLanguage: 'ko-KR' });
    }
    finally {
        view.destroy();
    }
});

test('chooses translated, incomplete, and new languages from the translated tab', () => {
    const selectedLanguages = [];
    const canceledTranslations = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        translationStatus: 'ready',
        translationView: 'original',
        translationTargetLanguage: 'zh-CN',
        translationCachedLanguages: [
            'zh-CN',
            'ja-JP',
            'unsupported',
            'ja-JP',
        ],
        translationPartialLanguages: ['fr-FR', 'unsupported'],
        translationBlocks: [{
            id: 'translation-0-0-7-heading',
            markdown: '# \u8bba\u6587',
        }],
        translatedMarkdown: '# \u8bba\u6587',
        comparisonMarkdown: '# Paper\n\n# \u8bba\u6587',
        onTranslateDocument: () => {},
        onCancelDocumentTranslation: () => {
            canceledTranslations.push('cancel');
        },
        onSetTranslationView: () => {},
        onSelectTranslationLanguage: language => {
            selectedLanguages.push(language);
        },
    });
    const first = createView(model);
    const second = createView(model);
    const trigger = first.shadow.querySelector(
        '[data-translation-view="translated"]'
    );
    const menu = first.shadow.querySelector(
        '#mktero-translation-language-options'
    );
    const options = () => [...menu.querySelectorAll(
        '[data-translation-language]'
    )];

    try {
        let focused = '';
        trigger.focus = () => { focused = 'trigger'; };
        for (const option of options()) {
            const language = option.getAttribute('data-translation-language');
            option.focus = () => { focused = language; };
        }
        assert.equal(trigger.getAttribute('aria-haspopup'), 'menu');
        assert.equal(trigger.getAttribute('aria-expanded'), 'false');
        assert.equal(
            trigger.querySelector('[data-lucide="chevron-down"]')?.hidden,
            false
        );
        assert.equal(menu.hidden, true);

        trigger.click();
        assert.equal(trigger.getAttribute('aria-expanded'), 'true');
        assert.equal(menu.hidden, false);
        assert.deepEqual([...menu.querySelectorAll(
            '.markdown-translation-language-group-label'
        )].map(label => label.textContent), ['Translated', 'Translate to']);
        assert.deepEqual(options().map(option => ({
            language: option.getAttribute('data-translation-language'),
            label: option.textContent.trim(),
            status: option.getAttribute('data-translation-status'),
            selected: option.getAttribute('aria-checked'),
        })), [{
            language: 'zh-CN',
            label: 'Simplified Chinese',
            status: 'complete',
            selected: 'true',
        }, {
            language: 'ja-JP',
            label: 'Japanese',
            status: 'complete',
            selected: 'false',
        }, {
            language: 'zh-TW',
            label: 'Traditional Chinese',
            status: 'missing',
            selected: 'false',
        }, {
            language: 'ko-KR',
            label: 'Korean',
            status: 'missing',
            selected: 'false',
        }, {
            language: 'es-ES',
            label: 'Spanish',
            status: 'missing',
            selected: 'false',
        }, {
            language: 'fr-FR',
            label: 'French',
            status: 'partial',
            selected: 'false',
        }, {
            language: 'pt-BR',
            label: 'Portuguese (Brazil)',
            status: 'missing',
            selected: 'false',
        }]);
        assert.equal(
            second.shadow.querySelector('#mktero-translation-language-options')
                .hidden,
            true
        );

        options()[1].click();
        assert.deepEqual(selectedLanguages, ['ja-JP']);
        assert.equal(menu.hidden, true);
        assert.equal(trigger.getAttribute('aria-expanded'), 'false');

        dispatchKeyboardEvent(trigger, 'ArrowDown');
        assert.equal(menu.hidden, false);
        assert.equal(focused, 'zh-CN');
        dispatchKeyboardEvent(options()[0], 'ArrowDown');
        assert.equal(focused, 'ja-JP');
        dispatchKeyboardEvent(options()[1], 'Escape');
        assert.equal(menu.hidden, true);
        assert.equal(focused, 'trigger');

        trigger.click();
        const outside = first.document.createElement('div');
        first.document.body.appendChild(outside);
        outside.dispatchEvent(new first.document.defaultView.Event('mousedown', {
            bubbles: true,
        }));
        assert.equal(menu.hidden, true);

        first.view.render({
            ...model,
            translationStatus: 'loading',
            translationRequestedTargetLanguage: 'ko-KR',
            translationCachedLanguages: [],
        });
        assert.equal(
            first.shadow.querySelector('#mktero-translate-document').hidden,
            true
        );
        assert.equal(trigger.getAttribute('aria-haspopup'), 'menu');
        trigger.click();
        assert.equal(menu.hidden, false);
        assert.equal(
            options()[0].getAttribute('data-translation-status'),
            'complete'
        );
        assert.equal(options().every(option => option.disabled), true);
        const cancel = menu.querySelector(
            '#mktero-cancel-translation-language'
        );
        assert.equal(cancel.hidden, false);
        cancel.click();
        assert.deepEqual(canceledTranslations, ['cancel']);
        assert.equal(menu.hidden, true);
    }
    finally {
        first.view.destroy();
        second.view.destroy();
    }
});

test('keeps language navigation separate from confirmed document retranslation', async () => {
    const actions = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        translationStatus: 'ready',
        translationView: 'translated',
        translationTargetLanguage: 'zh-CN',
        translationCachedLanguages: ['zh-CN'],
        translationBlocks: [{
            id: 'translation-0-0-7-heading',
            markdown: '# \u8bba\u6587',
        }],
        translatedMarkdown: '# \u8bba\u6587',
        comparisonMarkdown: '# Paper\n\n# \u8bba\u6587',
        onTranslateDocument: options => actions.push(
            options?.forceRetranslate ? 'retranslate-all' : 'translate'
        ),
        onCancelDocumentTranslation: () => actions.push('cancel'),
        onSetTranslationView: () => {},
        onSelectTranslationLanguage: language => actions.push(language),
    });
    const { view, shadow } = createView(model);
    const trigger = shadow.querySelector('[data-translation-view="translated"]');
    const menu = shadow.querySelector('#mktero-translation-language-options');
    try {
        trigger.click();
        assert.equal(menu.hidden, false);
        assert.equal(menu.querySelectorAll('[data-translation-retranslate]').length, 0);
        let focused = null;
        for (const option of menu.querySelectorAll(
            '.markdown-translation-language-option'
        )) {
            option.focus = () => { focused = option; };
        }
        const languages = [...menu.querySelectorAll('[data-translation-language]')];
        dispatchKeyboardEvent(languages[0], 'ArrowUp');
        assert.ok(focused === languages.at(-1));
        assert.equal(languages.at(-1).getAttribute('tabindex'), '0');
        assert.equal(languages[0].getAttribute('tabindex'), '-1');
        dispatchKeyboardEvent(languages.at(-1), 'ArrowDown');
        assert.ok(focused === languages[0]);
        dispatchKeyboardEvent(languages[0], 'End');
        assert.ok(focused === languages.at(-1));

        view.elements.sectionToggle.click();
        assert.equal(menu.hidden, true);
        shadow.querySelector('[data-section-action="document-again"]').click();
        assert.match(shadow.querySelector('.mktero-confirmation-message').textContent, /Simplified Chinese/);
        assert.deepEqual(actions, []);
        shadow.querySelector('[data-confirmation-action="confirm"]').click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(actions, ['retranslate-all']);

        view.render({
            ...model,
            translationStatus: 'loading',
            translationRequestedTargetLanguage: 'zh-CN',
        });
        trigger.click();
        assert.ok(
            menu.lastElementChild
                === menu.querySelector('#mktero-cancel-translation-language')
        );

        view.render(model);
        trigger.click();
        assert.equal(menu.querySelectorAll('[data-translation-cancel]').length, 0);
        assert.equal(menu.querySelectorAll('[data-translation-retranslate]').length, 0);
    }
    finally {
        view.destroy();
    }
});

test('cycles translated reading modes with arrow keys and roving focus', () => {
    const modes = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Original.',
        sourceKind: 'markdown',
        translationStatus: 'ready',
        translationView: 'original',
        translationBlocks: [{ id: 'translation-0' }],
        translatedMarkdown: 'Translation.',
        comparisonMarkdown: 'Original.\n\nTranslation.',
        translationBlockRanges: [{
            id: 'translation-0',
            sourceFrom: 0,
            sourceTo: 9,
            translatedFrom: 0,
            translatedTo: 12,
            comparisonSourceFrom: 0,
            comparisonSourceTo: 9,
            comparisonTranslationFrom: 11,
            comparisonTranslationTo: 23,
        }],
        onTranslateDocument: () => {},
        onSetTranslationView: mode => modes.push(mode),
    });
    const { view, shadow } = createView(model);
    const original = shadow.querySelector(
        '[data-translation-view="original"]'
    );
    const translated = shadow.querySelector(
        '[data-translation-view="translated"]'
    );
    const compare = shadow.querySelector(
        '[data-translation-view="compare"]'
    );
    let focused = null;
    for (const button of [original, translated, compare]) {
        button.focus = () => { focused = button; };
    }

    try {
        dispatchKeyboardEvent(original, 'ArrowRight');
        assert.deepEqual(modes, ['translated']);
        assert.equal(focused, translated);

        view.render({ ...model, translationView: 'translated' });
        assert.equal(original.getAttribute('tabindex'), '-1');
        assert.equal(translated.getAttribute('tabindex'), '0');
        dispatchKeyboardEvent(translated, 'ArrowDown');
        assert.deepEqual(modes, ['translated', 'compare']);
        assert.equal(focused, compare);

        view.render({ ...model, translationView: 'compare' });
        dispatchKeyboardEvent(compare, 'ArrowRight');
        assert.deepEqual(modes, ['translated', 'compare', 'original']);
        assert.equal(focused, original);

        dispatchKeyboardEvent(compare, 'ArrowLeft');
        assert.deepEqual(modes, [
            'translated',
            'compare',
            'original',
            'translated',
        ]);
    }
    finally {
        view.destroy();
    }
});

test('navigates failed translation blocks with wraparound', () => {
    const scrolledOffsets = [];
    const highlightedBlocks = [];
    let editorOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'First.\n\nSecond.\n\nThird.',
        sourceKind: 'markdown',
        translationStatus: 'partial',
        translationView: 'compare',
        translationCompletedBlocks: 1,
        translationTotalBlocks: 3,
        translationTargetLanguage: 'zh-CN',
        translationBlocks: [{ id: 'first' }, { id: 'second' }, { id: 'third' }],
        translationFailedBlocks: [{ id: 'first' }, { id: 'third' }],
        translatedMarkdown: 'First.\n\n第二。\n\nThird.',
        comparisonMarkdown: 'First.\n\nFirst.\n\nSecond.\n\n第二。\n\nThird.\n\nThird.',
        comparisonTranslationRanges: [{ from: 23, to: 26 }],
        translationBlockRanges: [{
            id: 'first',
            sourceFrom: 0,
            sourceTo: 6,
            translatedFrom: 0,
            translatedTo: 6,
            comparisonSourceFrom: 0,
            comparisonSourceTo: 6,
            comparisonTranslationFrom: 8,
            comparisonTranslationTo: 14,
        }, {
            id: 'second',
            sourceFrom: 8,
            sourceTo: 15,
            translatedFrom: 8,
            translatedTo: 11,
            comparisonSourceFrom: 16,
            comparisonSourceTo: 23,
            comparisonTranslationFrom: 25,
            comparisonTranslationTo: 28,
        }, {
            id: 'third',
            sourceFrom: 17,
            sourceTo: 23,
            translatedFrom: 13,
            translatedTo: 19,
            comparisonSourceFrom: 30,
            comparisonSourceTo: 36,
            comparisonTranslationFrom: 38,
            comparisonTranslationTo: 44,
        }],
        onTranslateDocument: () => {},
        onSetTranslationView: () => {},
    });
    const { view, shadow } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = offset => scrolledOffsets.push(offset);
            editor.highlightTranslationBlock = blockID => (
                highlightedBlocks.push(blockID)
            );
            return editor;
        },
    });
    const previous = shadow.querySelector(
        '[aria-label="Previous untranslated block"]'
    );
    const next = shadow.querySelector(
        '[aria-label="Next untranslated block"]'
    );
    const position = shadow.querySelector(
        '.markdown-translation-failure-position'
    );

    try {
        assert.equal(position.textContent, '1/2');
        next.click();
        assert.equal(position.textContent, '2/2');
        next.click();
        assert.equal(position.textContent, '1/2');
        previous.click();
        assert.equal(position.textContent, '2/2');
        previous.click();
        assert.equal(position.textContent, '1/2');
        assert.deepEqual(scrolledOffsets, [30, 0, 30, 0]);
        assert.deepEqual(highlightedBlocks, ['third', 'first', 'third', 'first']);

        editorOptions.onViewportChange(20);
        next.click();
        previous.click();
        assert.deepEqual(scrolledOffsets.slice(-2), [30, 0]);
    }
    finally {
        view.destroy();
    }
});

test('only exposes selection translation callbacks when the model provides them', () => {
    let editorOptions;
    const { view } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Paper text.',
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            editorOptions = options;
            return createTestInlineEditor(options);
        },
    });

    try {
        assert.equal(editorOptions.translateSelection, null);
        assert.equal(editorOptions.cancelSelectionTranslation, null);
        assert.equal(editorOptions.shouldAutoTranslateSelection, null);
        assert.equal(editorOptions.copySelectionTranslation, null);
    }
    finally {
        view.destroy();
    }
});

test('keeps a partial translation readable while retrying the document', () => {
    const updates = [];
    let editorOptions;
    const block = {
        id: 'translation-0',
        sourceFrom: 0,
        sourceTo: 9,
        translatedFrom: 0,
        translatedTo: 9,
        comparisonSourceFrom: 0,
        comparisonSourceTo: 9,
        comparisonTranslationFrom: 11,
        comparisonTranslationTo: 20,
    };
    const partialModel = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Fallback.',
        sourceKind: 'markdown',
        translationStatus: 'partial',
        translationView: 'translated',
        translationCompletedBlocks: 0,
        translationTotalBlocks: 1,
        translationTargetLanguage: 'zh-CN',
        translationBlocks: [{ id: block.id }],
        translationFailedBlocks: [{ id: block.id }],
        translationBlockRanges: [block],
        translatedMarkdown: 'Fallback.',
        comparisonMarkdown: 'Fallback.\n\nFallback.',
        onTranslateDocument: () => {},
        onCancelDocumentTranslation: () => {},
        onSetTranslationView: () => {},
    });
    const { view, shadow } = createView(partialModel, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument(document) {
                    updates.push(document);
                },
                setCorrectionState() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    try {
        assert.equal(editorOptions.retryTranslationBlock, undefined);

        view.render({
            ...partialModel,
            translationStatus: 'loading',
            translationProgress: 0,
            translationStage: 'requesting',
            translationRequestedTargetLanguage: 'ja-JP',
        });
        assert.equal(updates.at(-1).markdown, 'Fallback.');
        assert.equal(
            shadow.querySelector('[data-translation-view="translated"]')
                .textContent,
            'Simplified Chinese'
        );
        assert.equal(
            shadow.querySelector('.markdown-translation-status').textContent,
            'Japanese · 0/1 · 0%'
        );
        assert.deepEqual(updates.at(-1).translationFailures, [{
            id: block.id,
            from: 0,
            to: 9,
        }]);
        assert.equal(
            shadow.querySelector('#mktero-translation-view').hidden,
            false
        );
        assert.equal(
            shadow.querySelector('[data-translation-view="translated"]')
                .disabled,
            false
        );
        assert.equal(
            shadow.querySelector('.markdown-translation-status').textContent,
            'Japanese · 0/1 · 0%'
        );
        view.render({
            ...partialModel,
            translationStatus: 'loading',
            translationProgress: 0,
            translationCompletedBlocks: 0,
            translationTotalBlocks: 0,
            translationStage: 'preparing',
            translationRequestedTargetLanguage: 'ja-JP',
        });
        assert.equal(
            shadow.querySelector('.markdown-translation-status').textContent,
            'Japanese · 0/0 · 0%'
        );
        assert.equal(
            shadow.querySelector(
                '[aria-label="Previous untranslated block"]'
            ).disabled,
            false
        );

    }
    finally {
        view.destroy();
    }
});

test('offers a short undo action after deleting a correction block', async () => {
    let editorOptions;
    const restored = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Delete this paragraph.',
        sourceKind: 'markdown',
        onCommitCorrection: async correction => {
            assert.equal(correction.replacementMarkdown, ' \t');
        },
        onRestoreCorrection: async blockID => {
            restored.push(blockID);
        },
    });
    const { view, shadow } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                setCorrectionState() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    try {
        await editorOptions.onCommitCorrection({
            blockID: 'paragraph-1',
            replacementMarkdown: ' \t',
        });

        const undo = shadow.querySelector('.markdown-correction-undo');
        const button = shadow.querySelector('.markdown-correction-undo-button');
        assert.equal(undo.hidden, false);
        assert.equal(
            shadow.querySelector('.markdown-correction-undo-message').textContent,
            'A content block was deleted.'
        );
        assert.equal(button.textContent, 'Undo deletion');

        button.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(restored, ['paragraph-1']);
        assert.equal(undo.hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('offers to retranslate only the translated block changed by a correction', async () => {
    let editorOptions;
    const translationRequests = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Original paragraph.',
        sourceKind: 'markdown',
        onCommitCorrection: async () => ({
            translationRefresh: {
                blockIDs: ['translation-0-0-17-paragraph'],
                targetLanguage: 'zh-CN',
                translationView: 'compare',
            },
        }),
        onTranslateDocument: options => translationRequests.push(options),
    });
    const { view, shadow } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                setCorrectionState() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    try {
        await editorOptions.onCommitCorrection({
            blockID: 'paragraph-1',
            replacementMarkdown: 'Edited paragraph.',
        });
        await new Promise(resolve => setImmediate(resolve));

        assert.deepEqual(translationRequests, []);
        const confirmation = shadow.querySelector(
            '.mktero-confirmation-dialog'
        );
        assert.equal(
            confirmation.querySelector('.mktero-confirmation-title').textContent,
            'Retranslate changed block?'
        );
        assert.equal(
            confirmation.querySelector('.mktero-confirmation-message').textContent,
            'This translated block changed. Retranslate only this block?'
        );
        confirmation.querySelector('[data-confirmation-action="confirm"]').click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(translationRequests, [{
            retryBlockIDs: ['translation-0-0-17-paragraph'],
            targetLanguage: 'zh-CN',
            translationView: 'compare',
        }]);
    }
    finally {
        view.destroy();
    }
});

function createTranslationSourceRevealView(t, { supportsFlashRanges = true } = {}) {
    const source = [
        'Lead paragraph sentence.',
        '',
        'Original first sentence. Intervening original stays clear. Original second sentence.',
    ].join('\n');
    const blocks = collectMarkdownTranslationBlocks(source);
    const translations = blocks.filter(block => block.translatable).map((block, index) => ({
        id: block.id,
        markdown: index === 0 ? '引导段译文。' : '第一句译文。中间译文。第二句译文。',
    }));
    const views = createDocumentTranslationViews(source, blocks, translations);
    const target = views.blockRanges[1];
    const ranges = ['Original first sentence.', 'Original second sentence.'].map(text => ({
        from: source.indexOf(text), to: source.indexOf(text) + text.length,
    }));
    assert.notEqual(target.sourceFrom, target.comparisonSourceFrom,
        'the fixture distinguishes canonical source from comparison offsets');
    const updates = [];
    const scrolled = [];
    const flashed = [];
    const flashedRanges = [];
    const switches = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: source,
        sourceKind: 'markdown',
        translationStatus: 'ready',
        translationView: 'translated',
        translationBlocks: translations,
        translationFailedBlocks: [],
        translationBlockRanges: views.blockRanges,
        translatedMarkdown: views.translatedMarkdown,
        comparisonMarkdown: views.comparisonMarkdown,
        comparisonSourceRanges: views.comparisonSourceRanges,
        comparisonTranslationRanges: views.comparisonTranslationRanges,
    });
    model.onSetTranslationView = view => {
        // The presenter consumes the canonical reveal during this synchronous render.
        switches.push({
            view, from: model.revealMarkdownOffset, to: model.revealMarkdownTo,
            ranges: model.revealMarkdownRanges,
        });
        model.translationView = view;
        tabView.render(model);
    };
    const { view: tabView } = createView(model, {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            const setDocument = editor.setDocument.bind(editor);
            editor.setDocument = documentUpdate => {
                updates.push(documentUpdate);
                setDocument(documentUpdate);
            };
            const scrollToOffset = editor.scrollToOffset.bind(editor);
            editor.scrollToOffset = offset => {
                scrolled.push(offset);
                scrollToOffset(offset);
            };
            editor.flashRange = (from, to) => flashed.push([from, to]);
            if (supportsFlashRanges) {
                editor.flashRanges = ranges => flashedRanges.push(ranges.map(range => ({ ...range })));
            }
            return editor;
        },
    });
    t.after(() => tabView.destroy());
    const request = {
        id: target.id,
        from: target.translatedFrom,
        to: target.translatedTo,
        sourceFrom: ranges[1].from,
        sourceTo: ranges[1].to,
        sourceBlockFrom: target.sourceFrom,
        sourceBlockTo: target.sourceTo,
        comparisonSourceFrom: target.comparisonSourceFrom,
        comparisonSourceTo: target.comparisonSourceTo,
    };
    return { source, target, views, ranges, request, updates, scrolled, flashed, flashedRanges, switches, model };
}

test('locates the original sentence in canonical coordinates and returns to the full translation', t => {
    const { source, views, ranges, request, updates, scrolled, flashed, flashedRanges, switches, model } =
        createTranslationSourceRevealView(t);
    const expected = ranges[1];

    updates.at(-1).revealTranslationSource(request);
    assert.deepEqual(switches, [{
        view: 'original', from: expected.from, to: expected.to, ranges: [expected],
    }]);
    assert.deepEqual(scrolled, [expected.from]);
    assert.deepEqual(flashedRanges, [[expected]]);
    assert.deepEqual(flashed, [], 'an editor with flashRanges uses the precise-range API');
    assert.equal(updates.at(-1).translationView, 'original');
    assert.equal(updates.at(-1).markdown, source);
    assert.deepEqual(updates.at(-1).translationPairs, []);
    for (const key of ['revealMarkdownOffset', 'revealMarkdownTo', 'revealMarkdownRanges']) {
        assert.equal(key in model, false, `${key} is consumed by the original render`);
    }
    updates.at(-1).setTranslationView('translated');
    assert.deepEqual(switches, [
        { view: 'original', from: expected.from, to: expected.to, ranges: [expected] },
        { view: 'translated', from: undefined, to: undefined, ranges: undefined },
    ]);
    assert.equal(updates.at(-1).translationView, 'translated');
    assert.equal(updates.at(-1).markdown, views.translatedMarkdown);
    assert.deepEqual(flashedRanges, [[expected]], 'returning does not repeat the source flash');
});

test('locates disjoint canonical originals without flashing the intervening source', t => {
    const { source, target, ranges, request, updates, scrolled, flashed, flashedRanges, switches } =
        createTranslationSourceRevealView(t);
    updates.at(-1).revealTranslationSource({
        ...request,
        blocks: ranges.map(range => ({
            id: target.id, sourceFrom: range.from, sourceTo: range.to,
        })),
    });

    assert.deepEqual(switches, [{
        view: 'original', from: ranges[0].from, to: ranges[0].to, ranges,
    }]);
    assert.deepEqual(scrolled, [ranges[0].from]);
    assert.deepEqual(flashedRanges, [ranges]);
    assert.deepEqual(flashed, []);
    assert.equal(updates.at(-1).markdown, source);
    assert.ok(ranges[0].to < source.indexOf('Intervening original stays clear.'));
    assert.ok(source.indexOf('Original second sentence.') === ranges[1].from);
});

test('falls back to flashing the first canonical range for editors without flashRanges', t => {
    const { target, ranges, request, updates, flashed, flashedRanges } =
        createTranslationSourceRevealView(t, { supportsFlashRanges: false });
    updates.at(-1).revealTranslationSource({
        ...request,
        blocks: ranges.map(range => ({
            id: target.id, sourceFrom: range.from, sourceTo: range.to,
        })),
    });
    assert.deepEqual(flashed, [[ranges[0].from, ranges[0].to]]);
    assert.deepEqual(flashedRanges, []);
    assert.equal(updates.at(-1).translationView, 'original');
});

for (const [label, invalid] of [
    ['missing canonical coordinates', { sourceFrom: undefined, sourceTo: undefined }],
    ['negative canonical start', { sourceFrom: -1 }],
    ['canonical end outside the document', { sourceTo: Number.MAX_SAFE_INTEGER }],
    ['empty canonical range', { sourceFrom: 0, sourceTo: 0 }],
    ['fractional canonical coordinates', { sourceFrom: 1.5 }],
]) {
    test(`refuses to locate a translated source with ${label}`, t => {
        const { request, updates, scrolled, flashed, flashedRanges, switches, model } =
            createTranslationSourceRevealView(t);
        const count = updates.length;
        updates.at(-1).revealTranslationSource({ ...request, ...invalid });
        assert.deepEqual(switches, []);
        assert.deepEqual(scrolled, []);
        assert.deepEqual(flashed, []);
        assert.deepEqual(flashedRanges, []);
        assert.equal(updates.length, count);
        assert.equal(model.translationView, 'translated');
        for (const key of ['revealMarkdownOffset', 'revealMarkdownTo', 'revealMarkdownRanges']) {
            assert.equal(key in model, false);
        }
    });
}

test('updates Markdown and PDF annotations as one editor document', () => {
    const updates = [];
    const sourceMap = [{
        type: 'text',
        markdownFrom: 0,
        markdownTo: 9,
        locations: [{ pageIndex: 3, bbox: [100, 120, 900, 220] }],
    }];
    const annotationOverlay = {
        matched: [{
            id: 'HIGH0001',
            type: 'highlight',
            text: 'Important',
            comment: 'Review this',
            color: '#ffd400',
            pageLabel: '4',
            ranges: [{ from: 0, to: 9 }],
        }],
        unmatched: [],
    };
    const { view } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Important result.',
        annotationOverlay,
        sourceMap,
    }), {}, {
        editorFactory() {
            return {
                setMarkdown() {},
                setDocument(document) {
                    updates.push(document);
                },
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    assert.deepEqual(updates, [{
        markdown: 'Important result.',
        canAnnotateTranslation: false,
        annotationOverlay,
        sourceMap,
        originalSourceMap: sourceMap,
        chromeRanges: [],
        documentTitle: 'Converting PDF…',
        sourceActionRanges: null,
        figureViews: [],
        translationRanges: [],
        translationPlaceholders: [],
        translationFailures: [],
        translationPairs: [],
        translationView: 'original',
        sourceMarkdown: 'Important result.',
        translateOriginalBlockText: updates[0].translateOriginalBlockText,
        revealTranslationSource: updates[0].revealTranslationSource,
        setTranslationView: updates[0].setTranslationView,
    }]);
    // The reading-path hooks are the window's own callbacks; their
    // identity is not part of the contract this assertion guards.
    assert.equal(typeof updates[0].translateOriginalBlockText, 'function');
    assert.equal(typeof updates[0].revealTranslationSource, 'function');
    assert.equal(typeof updates[0].setTranslationView, 'function');
    view.destroy();
});

test('forwards the editor document translation view host to the current tab model', () => {
    const updates = [];
    const switches = [];
    const model = createModel({
        status: 'ready',
        markdown: 'Original paragraph.',
        onSetTranslationView: next => switches.push(['initial', next]),
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            const setDocument = editor.setDocument.bind(editor);
            editor.setDocument = documentUpdate => {
                updates.push(documentUpdate);
                setDocument(documentUpdate);
            };
            return editor;
        },
    });
    try {
        const host = updates.at(-1).setTranslationView;
        host('compare');
        view.render({ ...model, onSetTranslationView: next => switches.push(['current', next]) });
        host('translated');
        assert.deepEqual(switches, [['initial', 'compare'], ['current', 'translated']]);
    }
    finally {
        view.destroy();
    }
});

test('forwards mapped source locations to the current tab model', async () => {
    let editorOptions;
    const opened = [];
    const model = createModel({
        status: 'ready',
        markdown: 'Mapped paragraph.',
        onOpenSourceInPDF: location => opened.push(location),
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });
    const location = {
        pageIndex: 2,
        bbox: [100, 200, 900, 300],
    };

    await editorOptions.openSourceLocation(location);

    assert.deepEqual(opened, [location]);
    view.destroy();
});

test('forwards PDF annotation navigation to the current tab model', async () => {
    let editorOptions;
    const opened = [];
    const model = createModel({
        status: 'ready',
        markdown: 'Mapped annotation.',
        onOpenAnnotationInPDF: annotationID => opened.push(annotationID),
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    await editorOptions.openAnnotationInPDF('HIGH0001');

    assert.deepEqual(opened, ['HIGH0001']);
    view.destroy();
});

test('forwards sourced Markdown copy targets to the current tab model', async () => {
    let editorOptions;
    const copied = [];
    const model = createModel({
        status: 'ready',
        markdown: 'Mapped paragraph.',
        onCopySourcedMarkdown: target => copied.push(target),
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });
    const target = { kind: 'block', from: 0, to: 17 };

    await editorOptions.copySourcedMarkdown(target);

    assert.deepEqual(copied, [target]);
    view.destroy();
});

test('keeps source annotations and evidence actions on bilingual source blocks', async () => {
    const updates = [];
    const copied = [];
    const created = [];
    let editorOptions;
    const sourceMap = [{
        type: 'text',
        markdownFrom: 9,
        markdownTo: 28,
        locations: [{ pageIndex: 2, bbox: [100, 200, 900, 300] }],
    }];
    const annotationOverlay = {
        matched: [{
            id: 'HIGH0001',
            type: 'highlight',
            text: 'Original',
            color: '#ffd400',
            ranges: [{ from: 9, to: 17 }],
        }],
        unmatched: [],
    };
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nOriginal paragraph.',
        sourceMap,
        annotationOverlay,
        translationStatus: 'ready',
        translationView: 'compare',
        translatedMarkdown: '# \u8bba\u6587\n\n\u8bd1\u6587\u6bb5\u843d\u3002',
        comparisonMarkdown: [
            '# Paper',
            '',
            '# \u8bba\u6587',
            '',
            'Original paragraph.',
            '',
            '\u8bd1\u6587\u6bb5\u843d\u3002',
        ].join('\n'),
        comparisonTranslationRanges: [{ from: 9, to: 13 }, {
            from: 36,
            to: 41,
        }],
        translationBlockRanges: [{
            id: 'translation-0-0-7-heading',
            sourceFrom: 0,
            sourceTo: 7,
            translatedFrom: 0,
            translatedTo: 4,
            comparisonSourceFrom: 0,
            comparisonSourceTo: 7,
            comparisonTranslationFrom: 9,
            comparisonTranslationTo: 13,
        }, {
            id: 'translation-1-9-28-paragraph',
            sourceFrom: 9,
            sourceTo: 28,
            translatedFrom: 6,
            translatedTo: 11,
            comparisonSourceFrom: 15,
            comparisonSourceTo: 34,
            comparisonTranslationFrom: 36,
            comparisonTranslationTo: 41,
        }],
        onCopySourcedMarkdown: target => copied.push(target),
        onCreateMarkdownAnnotation: annotation => {
            created.push(annotation);
            return {
                ...annotation,
                id: 'mktero-local-bilingual',
                source: 'markdown',
                type: 'highlight',
            };
        },
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument(document) {
                    updates.push(document);
                },
                setCorrectionState() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    assert.deepEqual(updates.at(-1).annotationOverlay.matched[0].ranges, [{
        from: 15,
        to: 23,
    }]);
    assert.deepEqual(updates.at(-1).sourceMap, [{
        ...sourceMap[0],
        markdownFrom: 15,
        markdownTo: 34,
    }]);

    await editorOptions.copySourcedMarkdown({
        kind: 'selection',
        text: 'Original',
        ranges: [{ from: 15, to: 23 }],
    });
    assert.deepEqual(copied, [{
        kind: 'selection',
        text: 'Original',
        ranges: [{ from: 9, to: 17 }],
    }]);

    await editorOptions.createMarkdownAnnotation({
        text: 'Original',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 15, to: 23 }],
    }, { side: 'source' });
    assert.deepEqual(created[0].ranges, [{ from: 9, to: 17 }]);
    await assert.rejects(
        editorOptions.createMarkdownAnnotation({
            text: 'Original',
            color: '#ffd400',
            ranges: [{ from: 15, to: 23 }],
        }, { side: 'translated' }),
        /require original text/
    );
    await assert.rejects(
        editorOptions.createMarkdownAnnotation({
            text: 'Original',
            color: '#ffd400',
            ranges: [{ from: 15, to: 23 }],
        }),
        /require original text/
    );
    assert.equal(created.length, 1);

    assert.throws(() => editorOptions.copySourcedMarkdown({
        kind: 'selection',
        text: '\u8bd1\u6587',
        ranges: [{ from: 36, to: 38 }],
    }), /source/i);
    view.destroy();
});

test('creates bilingual heading annotations from visible text', async () => {
    const created = [];
    let editorOptions;
    const markdown = '### 3.1 Execution State and Schema Authoring\n\nBody paragraph.';
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const views = createDocumentTranslationViews(markdown, blocks, [{
        id: blocks[0].id,
        markdown: '### 3.1 执行状态与模式设计',
    }, {
        id: blocks[1].id,
        markdown: '正文。',
    }]);
    const heading = views.blockRanges[0];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown,
        translationStatus: 'ready',
        translationView: 'compare',
        translatedMarkdown: views.translatedMarkdown,
        comparisonMarkdown: views.comparisonMarkdown,
        translationBlockRanges: views.blockRanges,
        onCreateMarkdownAnnotation: annotation => {
            created.push(annotation);
            return {
                ...annotation,
                id: 'mktero-local-heading',
                source: 'markdown',
                type: 'highlight',
            };
        },
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                setCorrectionState() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    await editorOptions.createMarkdownAnnotation({
        text: '3.1 Execution State and Schema Authoring',
        comment: '',
        color: '#2ea8e5',
        ranges: [{
            from: heading.comparisonSourceFrom,
            to: heading.comparisonSourceTo,
        }],
    }, { side: 'source' });

    assert.deepEqual(created[0].ranges, [{
        from: heading.sourceFrom,
        to: heading.sourceTo,
    }]);
    assert.equal(created[0].text, '3.1 Execution State and Schema Authoring');
    view.destroy();
});

test('creates bilingual display math annotations from formula text', async () => {
    const created = [];
    let editorOptions;
    const formula = '(R_t, \\Delta\\Sigma_t, a_t)';
    const markdown = [
        'Given the current execution context.',
        '',
        '$$',
        formula,
        '$$',
        '',
        'where R_t denotes the trace.',
    ].join('\n');
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const translations = blocks.filter(block => block.translatable).map(block => ({
        id: block.id,
        markdown: `${block.markdown} 译文。`,
    }));
    const views = createDocumentTranslationViews(markdown, blocks, translations);
    const mathBlock = views.blockRanges.find(range => (
        markdown.slice(range.sourceFrom, range.sourceTo).includes('$$')
    ));
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown,
        translationStatus: 'ready',
        translationView: 'compare',
        translatedMarkdown: views.translatedMarkdown,
        comparisonMarkdown: views.comparisonMarkdown,
        translationBlockRanges: views.blockRanges,
        onCreateMarkdownAnnotation: annotation => {
            created.push(annotation);
            return {
                ...annotation,
                id: 'mktero-local-math',
                source: 'markdown',
                type: 'highlight',
            };
        },
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                setCorrectionState() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    await editorOptions.createMarkdownAnnotation({
        text: formula,
        comment: '',
        color: '#2ea8e5',
        ranges: [{
            from: mathBlock.comparisonSourceFrom,
            to: mathBlock.comparisonSourceTo,
        }],
    }, { side: 'source' });

    assert.deepEqual(created[0].ranges, [{
        from: mathBlock.sourceFrom,
        to: mathBlock.sourceTo,
    }]);
    assert.equal(created[0].text, formula);
    view.destroy();
});

test('passes chromeRanges to the editor and quotes body text around them', async () => {
    const markdown = 'Hello\n\n12\n\nWorld';
    const chromeFrom = markdown.indexOf('\n\n12\n\n');
    const chromeTo = chromeFrom + '\n\n12\n\n'.length;
    const created = [];
    const updates = [];
    let editorOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown,
        chromeRanges: [{ from: chromeFrom, to: chromeTo }],
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: 5,
            locations: [{ pageIndex: 0, bbox: [100, 200, 900, 300] }],
        }],
        onCreateMarkdownAnnotation: annotation => {
            created.push(annotation);
            return {
                ...annotation,
                id: 'mktero-local-chrome',
                source: 'markdown',
                type: 'highlight',
            };
        },
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument(document) {
                    updates.push(document);
                },
                setCorrectionState() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });
    assert.deepEqual(
        updates.at(-1).chromeRanges,
        [{ from: chromeFrom, to: chromeTo }]
    );
    await editorOptions.createMarkdownAnnotation({
        text: 'HelloWorld',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 5 }, { from: chromeTo, to: markdown.length }],
    }, { side: 'source' });
    assert.equal(created[0].text, 'HelloWorld');
    assert.equal(created[0].textQuote?.prefix?.includes('12') || false, false);
    assert.equal(created[0].textQuote?.suffix?.includes('12') || false, false);
    view.destroy();
});

test('maps compare-view copy targets to source coordinates so evidence resolves through the real snippet chain', async () => {
    let editorOptions;
    let resolvedSnippet = null;
    const sourceMap = [{
        type: 'text',
        markdownFrom: 9,
        markdownTo: 28,
        locations: [{ pageIndex: 2, bbox: [100, 200, 900, 300] }],
    }];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nOriginal paragraph.',
        sourceMap,
        translationStatus: 'ready',
        translationView: 'compare',
        translatedMarkdown: '# 论文\n\n译文段落。',
        comparisonMarkdown: [
            '# Paper',
            '',
            '# 论文',
            '',
            'Original paragraph.',
            '',
            '译文段落。',
        ].join('\n'),
        translationBlockRanges: [{
            id: 'translation-1-9-28-paragraph',
            sourceFrom: 9,
            sourceTo: 28,
            translatedFrom: 6,
            translatedTo: 11,
            comparisonSourceFrom: 15,
            comparisonSourceTo: 34,
            comparisonTranslationFrom: 36,
            comparisonTranslationTo: 41,
        }],
        onCopySourcedMarkdown: target => {
            resolvedSnippet = createEvidenceSnippet({
                markdown: model.markdown,
                sourceMap: model.sourceMap,
                target,
            });
            return resolvedSnippet;
        },
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                setCorrectionState() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    await editorOptions.copySourcedMarkdown({
        kind: 'selection',
        text: 'Original',
        ranges: [{ from: 15, to: 23 }],
    });

    assert.ok(resolvedSnippet, 'the real evidence chain was invoked');
    assert.deepEqual(resolvedSnippet.pageIndexes, [2]);

    assert.throws(() => createEvidenceSnippet({
        markdown: model.markdown,
        sourceMap: model.sourceMap,
        target: {
            kind: 'selection',
            text: 'Original',
            ranges: [{ from: 15, to: 23 }],
        },
    }), {
        message: /source|Markdown range/i,
    });

    view.destroy();
});

test('exports the Markdown matching the active translation view through the real selector', async () => {
    let editorOptions;
    let exportedMarkdown = null;
    const comparisonMarkdown = [
        '# Paper',
        '',
        '# 论文',
        '',
        'Original paragraph.',
        '',
        '译文段落。',
    ].join('\n');
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nOriginal paragraph.',
        translatedMarkdown: '# 论文\n\n译文段落。',
        comparisonMarkdown,
        translationStatus: 'ready',
        translationView: 'compare',
        onExportMarkdown: () => {
            exportedMarkdown = selectExportMarkdown(model);
            return { status: 'success' };
        },
    });
    const { view, shadow } = createView(model);
    const toggle = shadow.querySelector('#mktero-document-actions');
    const exportButton = shadow.querySelector('#mktero-export-markdown');

    toggle.click();
    exportButton.click();
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(exportedMarkdown, comparisonMarkdown);

    view.destroy();
});

test('disables export and snapshot while figures are still restoring', async () => {
    let exports = 0;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        figureRestoration: { status: 'pending' },
        onPrint: () => ({ status: 'closed' }),
        onExportMarkdown: () => { exports++; return { status: 'success' }; },
        onSaveSnapshot: () => ({ status: 'success' }),
    });
    const { view, shadow } = createView(model);
    const printButton = shadow.querySelector('#mktero-print-markdown');
    const exportButton = shadow.querySelector('#mktero-export-markdown');
    const saveButton = shadow.querySelector('#mktero-save-snapshot');
    const exportToggle = shadow.querySelector('#mktero-export-actions');
    const pendingLabel = 'Figures are still being restored from the PDF. '
        + 'Print, export, and snapshot become available when they finish.';

    // Visible but disabled, so the toolbar does not move when restoration
    // finishes.
    assert.equal(exportToggle.hidden, false);
    assert.equal(exportToggle.disabled, true);
    assert.equal(exportToggle.getAttribute('title'), pendingLabel);
    assert.equal(exportButton.hidden, false);
    assert.equal(saveButton.hidden, false);
    assert.equal(printButton.hidden, false);
    assert.equal(exportButton.disabled, true);
    assert.equal(saveButton.disabled, true);
    assert.equal(printButton.disabled, true);
    assert.equal(exportButton.getAttribute('title'), pendingLabel);
    assert.equal(printButton.getAttribute('title'), pendingLabel);

    exportToggle.click();
    assert.equal(exportToggle.getAttribute('aria-expanded'), 'false');
    exportButton.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(exports, 0);

    view.render({ ...model, figureRestoration: { status: 'complete' } });
    assert.equal(exportToggle.disabled, false);
    assert.equal(printButton.disabled, false);
    assert.equal(
        exportToggle.getAttribute('title'),
        'Save or export this paper'
    );
    assert.notEqual(exportButton.getAttribute('title'), pendingLabel);
    exportToggle.click();
    exportButton.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(exports, 1);
    view.destroy();
});

test('forwards code copy requests to the current tab model', async () => {
    let editorOptions;
    const copied = [];
    const model = createModel({
        status: 'ready',
        markdown: '```js\nconst answer = 42;\n```',
        onCopyCode: code => copied.push(code),
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    await editorOptions.copyCode('const answer = 42;\n');

    assert.deepEqual(copied, ['const answer = 42;\n']);
    view.destroy();
});

test('forwards selection translation callbacks through the current reader model', async () => {
    let editorOptions;
    const calls = [];
    const firstModel = createModel({
        status: 'ready',
        markdown: 'Selected text.',
        onTranslateSelection: request => calls.push(['first', request]),
        onCancelSelectionTranslation: () => calls.push(['cancel-first']),
        shouldAutoTranslateSelection: () => false,
        onCopySelectionTranslation: text => calls.push(['copy-first', text]),
    });
    const { view } = createView(firstModel, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });
    const secondModel = {
        ...firstModel,
        onTranslateSelection: request => calls.push(['second', request]),
        onCancelSelectionTranslation: () => calls.push(['cancel-second']),
        shouldAutoTranslateSelection: () => true,
        onCopySelectionTranslation: text => calls.push(['copy-second', text]),
    };
    const onTextDelta = () => {};

    try {
        view.render(secondModel);
        await editorOptions.translateSelection(
            'Selected text.',
            { side: 'source' },
            { onTextDelta },
        );
        editorOptions.cancelSelectionTranslation();
        assert.equal(editorOptions.shouldAutoTranslateSelection(), true);
        await editorOptions.copySelectionTranslation('已翻译文本');

        assert.deepEqual(calls, [
            ['second', {
                text: 'Selected text.',
                onTextDelta,
            }],
            ['cancel-second'],
            ['copy-second', '已翻译文本'],
        ]);
    }
    finally {
        view.destroy();
    }
});

test('reparses the current PDF from an accessible icon action', async () => {
    let reparseCalls = 0;
    let finishReparse;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onReparse: () => {
            reparseCalls += 1;
            return new Promise(resolve => {
                finishReparse = resolve;
            });
        },
    });
    const { view, shadow } = createView(model);

    const reparse = shadow.querySelector('#mktero-reparse');
    const hint = 'Reparse PDF. This uploads the PDF again and may consume '
        + 'conversion service quota.';
    assert.equal(reparse?.localName, 'button');
    assert.equal(reparse?.getAttribute('aria-label'), hint);
    assert.equal(reparse?.getAttribute('title'), hint);
    assert.equal(shadow.querySelector('.markdown-reader-actions').hidden, false);
    assert.equal(
        reparse?.querySelector('svg')?.getAttribute('data-lucide'),
        'refresh-cw'
    );
    assert.equal(reparse?.disabled, false);

    reparse.click();
    assert.equal(reparseCalls, 1);
    assert.equal(reparse.disabled, true);
    reparse.click();
    assert.equal(reparseCalls, 1);

    view.render({
        ...model,
        status: 'loading',
        progress: 20,
        preserveContent: true,
    });
    assert.equal(reparse.disabled, true);
    assert.equal(reparse.getAttribute('aria-busy'), 'true');
    finishReparse();
    await Promise.resolve();

    view.destroy();
});

test('confirms inside Mktero before reparsing a document with corrections',
    async () => {
        let reparseCalls = 0;
        const model = createModel({
            status: 'ready',
            progress: 100,
            markdown: '# Corrected paper',
            sourceKind: 'markdown',
            hasCorrections: true,
            correctionCount: 2,
            onReparse: () => { reparseCalls++; },
        });
        const { view, shadow } = createView(model);

        try {
            shadow.querySelector('#mktero-reparse').click();
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(reparseCalls, 0);
            const confirmation = shadow.querySelector(
                '.mktero-confirmation-dialog'
            );
            assert.equal(
                confirmation.querySelector('.mktero-confirmation-title').textContent,
                'Reparse PDF?'
            );
            assert.equal(
                confirmation.querySelector('.mktero-confirmation-message').textContent,
                'Reparsing will permanently delete 2 saved corrections. Continue?'
            );
            confirmation.querySelector(
                '[data-confirmation-action="confirm"]'
            ).click();
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(reparseCalls, 1);
        }
        finally {
            view.destroy();
        }
    });

test('delegates corrected local imports to a single reparse callback without a generic dialog',
    async t => {
        for (const [label, changes] of [
            ['imported parser profile', {
                parserProfile: JSON.stringify({
                    source: 'llm-for-zotero',
                    adapter: 'llm-cache-v1',
                    snapshotHash: 'a'.repeat(64),
                    document: 'mineru-document-ir-v11',
                    figureStructure: FIGURE_PIPELINE_PROFILE,
                }),
            }],
            ['local import error action', {
                parserProfile: 'unknown-profile',
                errorAction: 'local-import',
            }],
            ['local import warning action', {
                parserProfile: null,
                warningAction: 'local-import',
            }],
        ]) {
            await t.test(label, async () => {
                const calls = [];
                let finishUploadConfirmation;
                const model = createModel({
                    status: 'ready',
                    progress: 100,
                    markdown: '# Corrected imported paper',
                    sourceKind: 'markdown',
                    hasCorrections: true,
                    correctionCount: 2,
                    onReparse: () => {
                        calls.push('reparse');
                        return new Promise(resolve => {
                            finishUploadConfirmation = resolve;
                        });
                    },
                    onRestoreAllCorrections: () => calls.push('restore'),
                    onTranslateDocument: () => calls.push('translate'),
                    ...changes,
                });
                const { view, shadow } = createView(model);

                try {
                    const reparse = shadow.querySelector('#mktero-reparse');
                    assert.deepEqual(calls, []);
                    assert.equal(
                        shadow.querySelector('.mktero-confirmation-dialog'),
                        null
                    );
                    reparse.click();
                    assert.deepEqual(calls, ['reparse']);
                    assert.equal(
                        shadow.querySelector('.mktero-confirmation-dialog'),
                        null
                    );
                    assert.equal(reparse.disabled, true);
                    reparse.click();
                    assert.deepEqual(calls, ['reparse']);
                    assert.equal(view.model.status, 'ready');

                    finishUploadConfirmation(false);
                    await new Promise(resolve => setImmediate(resolve));
                    assert.deepEqual(calls, ['reparse']);
                    assert.equal(reparse.disabled, false);
                    assert.equal(view.model.status, 'ready');
                    assert.equal(view.model.hasCorrections, true);
                    assert.equal(view.model.correctionCount, 2);
                    assert.equal(
                        shadow.querySelector('.cm-content').textContent,
                        '# Corrected imported paper'
                    );
                    assert.equal(
                        shadow.querySelector('.mktero-confirmation-dialog'),
                        null
                    );
                }
                finally {
                    finishUploadConfirmation?.(false);
                    view.destroy();
                }
            });
        }
    });

test('keeps correction confirmation for provider and unknown parser profiles',
    async t => {
        for (const [label, parserProfile] of [
            ['ordinary provider', JSON.stringify({ source: 'mineru' })],
            ['unknown provider', JSON.stringify({
                source: 'unknown',
                label: 'llm-for-zotero',
            })],
            ['unrecognized profile', 'unknown-profile'],
            ['malformed imported profile', '{"source":"llm-for-zotero"'],
            ['null profile', 'null'],
            ['array profile', JSON.stringify([{ source: 'llm-for-zotero' }])],
        ]) {
            await t.test(label, async () => {
                let reparseCalls = 0;
                const { view, shadow } = createView(createModel({
                    status: 'ready',
                    progress: 100,
                    markdown: '# Corrected paper',
                    sourceKind: 'markdown',
                    hasCorrections: true,
                    correctionCount: 2,
                    parserProfile,
                    onReparse: () => { reparseCalls++; },
                }));

                try {
                    shadow.querySelector('#mktero-reparse').click();
                    await new Promise(resolve => setImmediate(resolve));
                    assert.equal(reparseCalls, 0);
                    const confirmation = shadow.querySelector(
                        '.mktero-confirmation-dialog'
                    );
                    assert.ok(confirmation);
                    assert.equal(
                        confirmation.querySelector(
                            '.mktero-confirmation-message'
                        ).textContent,
                        'Reparsing will permanently delete 2 saved corrections. Continue?'
                    );
                    confirmation.querySelector(
                        '[data-confirmation-action="cancel"]'
                    ).click();
                    await new Promise(resolve => setImmediate(resolve));
                    assert.equal(reparseCalls, 0);
                    assert.equal(view.model.status, 'ready');
                    assert.equal(view.model.hasCorrections, true);
                }
                finally {
                    view.destroy();
                }
            });
        }
    });

test('keeps conversion recovery actions visible when the first conversion fails', async () => {
    const calls = [];
    const model = createModel({
        status: 'error',
        error: 'The conversion service could not be reached.',
        errorAction: 'open-settings',
        onReparse: () => calls.push('retry'),
        onOpenSettings: () => calls.push('settings'),
    });
    const { view, shadow } = createView(model);
    const error = shadow.querySelector('#mktero-error');
    const retry = shadow.querySelector('#mktero-error-retry');
    const settings = shadow.querySelector('#mktero-error-settings');

    assert.equal(error.hidden, false);
    assert.equal(shadow.querySelector('.markdown-workspace').hidden, true);
    assert.equal(retry.hidden, false);
    assert.equal(settings.hidden, false);
    assert.equal(retry.getAttribute('aria-label'), 'Retry PDF conversion');
    assert.equal(settings.getAttribute('aria-label'), 'Open Mktero settings');

    retry.click();
    assert.deepEqual(calls, ['retry']);
    assert.equal(retry.disabled, true);

    await new Promise(resolve => setImmediate(resolve));
    view.render(model);
    settings.click();
    assert.deepEqual(calls, ['retry', 'settings']);

    view.destroy();
});

test('labels local import recovery as an explicit reparse that may upload the PDF', async () => {
    for (const [locale, expected] of [
        ['en-US', 'Parse again with the current provider (may upload PDF)'],
        ['zh-CN', '使用当前服务重新解析（可能上传 PDF）'],
    ]) {
        let reparseCalls = 0;
        let finishReparse;
        const model = createModel({
            status: 'error',
            error: 'Local import failed.',
            errorAction: 'local-import',
            onReparse: () => {
                reparseCalls++;
                return new Promise(resolve => { finishReparse = resolve; });
            },
        });
        const localization = createLocalization({ zoteroLocale: locale });
        const { view, shadow } = createView(model, {}, { localization });
        try {
            const retry = shadow.querySelector('#mktero-error-retry');
            assert.equal(retry.hidden, false);
            assert.equal(retry.textContent, expected);
            assert.equal(retry.getAttribute('aria-label'), expected);
            assert.equal(retry.getAttribute('title'), expected);
            assert.equal(retry.querySelector('svg')?.getAttribute('data-lucide'), 'refresh-cw');
            retry.click();
            assert.equal(reparseCalls, 1);
            assert.equal(retry.disabled, true);
            retry.click();
            assert.equal(reparseCalls, 1);
            finishReparse();
            await new Promise(resolve => setImmediate(resolve));
            view.render({ ...model, errorAction: null });
            assert.equal(retry.disabled, false);
            assert.equal(retry.textContent, localization.t('viewer.retryConversion'));
            assert.equal(retry.getAttribute('title'), localization.t('viewer.retryConversion'));
            assert.equal(retry.getAttribute('aria-label'), localization.t('viewer.retryConversion'));
            view.render(model);
            assert.equal(retry.textContent, expected);
        }
        finally {
            view.destroy();
        }
    }
});

test('offers a problem report beside the retry action on a failed conversion', () => {
    const reports = [];
    const model = createModel({
        status: 'error',
        error: 'The Mktero service could not convert this PDF. Try again.',
        onReparse: () => {},
        onReportProblem: options => reports.push(options),
    });
    const { view, shadow } = createView(model);

    try {
        const actions = shadow.querySelector('#mktero-error .message-actions');
        const report = shadow.querySelector('#mktero-error-report');
        assert.equal(report.hidden, false);
        assert.equal(report.getAttribute('aria-label'), 'Report a problem with this paper');
        assert.equal(report.textContent, 'Report a problem');
        assert.equal(report.classList.contains('message-action--primary'), false);
        assert.deepEqual(
            [...actions.children].filter(child => !child.hidden).map(child => child.id),
            ['mktero-error-retry', 'mktero-error-report']
        );

        report.click();
        assert.equal(reports.length, 1);
        assert.equal(reports[0].source, 'error-card');
        assert.equal(reports[0].returnFocus, report);
        // Opening the local dialog must not lock the retry action.
        assert.equal(shadow.querySelector('#mktero-error-retry').disabled, false);

        view.render({ ...model, onReportProblem: null });
        assert.equal(report.hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('lists a problem report in the document actions menu of a ready paper', () => {
    const reports = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
        onReportProblem: options => reports.push(options),
    }));

    try {
        const toggle = shadow.querySelector('#mktero-document-actions');
        const menu = shadow.querySelector('#mktero-document-action-menu');
        const report = shadow.querySelector('#mktero-report-problem');
        assert.equal(toggle.hidden, false);
        // Report a problem closes the menu, in the maintenance group.
        assert.ok(menu.lastElementChild.lastElementChild === report);
        assert.ok(
            menu.lastElementChild.contains(shadow.querySelector('#mktero-reparse'))
        );
        assert.equal(report.hidden, false);
        assert.equal(report.getAttribute('tabindex'), '-1');

        toggle.click();
        assert.equal(report.getAttribute('tabindex'), '0');
        report.click();
        assert.equal(reports.length, 1);
        assert.equal(reports[0].source, 'document-menu');
        assert.equal(reports[0].returnFocus, toggle);
        assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    }
    finally {
        view.destroy();
    }
});

test('groups document actions by purpose and hides groups with nothing in them', () => {
    const markdown = '# Paper\n\nReadable text.';
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
        editableBlocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: markdown.indexOf('Readable'),
            to: markdown.length,
        }],
        onSetCorrectionMode: () => {},
        onCommitCorrection: async () => {},
        onReparse: () => {},
        onSaveSnapshot: () => {},
        onExportMarkdown: () => {},
        onExportObsidian: () => {},
        onExportEpub: () => {},
        onReportProblem: () => {},
        onOpenCitationGraph: () => {},
        onTranslateDocument: () => {},
    });
    const { view, shadow } = createView(model);

    try {
        const menu = shadow.querySelector('#mktero-document-action-menu');
        const exportMenu = shadow.querySelector('#mktero-export-action-menu');
        const groups = [...menu.children];
        assert.equal(
            groups.every(group => (
                group.classList.contains('markdown-reader-action-group')
            )),
            true
        );
        // With room on the toolbar, the output actions are in their own menu
        // and the first overflow group stays empty.
        assert.deepEqual(
            groups.map(group => [...group.children].map(action => action.id)),
            [
                [],
                ['mktero-correction-toggle', 'mktero-restore-corrections'],
                ['mktero-mineru-options', 'mktero-reparse', 'mktero-report-problem'],
            ]
        );
        assert.deepEqual(
            [...exportMenu.children].map(action => action.id),
            [
                'mktero-save-snapshot',
                'mktero-save-pdf',
                'mktero-export-markdown',
                'mktero-export-obsidian',
                'mktero-export-epub',
            ]
        );
        assert.deepEqual(groups.map(group => group.hidden), [true, false, false]);
        for (const id of [
            '#mktero-citation-graph',
            '#mktero-translation-scope',
            '#mktero-translate-document',
            '#mktero-source-peek-toggle',
            '#mktero-export-actions',
        ]) {
            assert.equal(menu.contains(shadow.querySelector(id)), false, id);
        }

        view.render({
            ...model,
            editableBlocks: [],
            onSaveSnapshot: null,
            onExportMarkdown: null,
            onExportObsidian: null,
            onExportEpub: null,
        });
        assert.deepEqual(groups.map(group => group.hidden), [true, true, false]);
        assert.equal(shadow.querySelector('#mktero-export-actions').hidden, true);
    }
    finally {
        view.destroy();
    }
});

function createResizableView(model) {
    const observers = [];
    const created = createView(model, {}, {
        configureWindow(window) {
            window.ResizeObserver = class ResizeObserver {
                constructor(callback) {
                    this.callback = callback;
                    this.targets = [];
                    observers.push(this);
                }

                observe(target) {
                    this.targets.push(target);
                }

                disconnect() {
                    this.disconnected = true;
                }
            };
        },
    });
    const resizeReader = width => {
        const pane = created.shadow.querySelector('.markdown-editor');
        const observer = observers.find(entry => entry.targets.includes(pane));
        assert.ok(observer, 'the reading pane must be observed');
        observer.callback([{ target: pane, contentRect: { width } }]);
    };
    return { ...created, observers, resizeReader };
}

test('folds Save and export into the document actions in a narrow reading pane', () => {
    const saves = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onSaveSnapshot: () => { saves.push('save'); },
        onPrint: () => ({ status: 'closed' }),
        onExportMarkdown: () => {},
        onExportObsidian: () => {},
        onExportEpub: () => {},
    });
    const { view, shadow, observers, resizeReader } = createResizableView(model);

    try {
        const toggle = shadow.querySelector('#mktero-document-actions');
        const exportToggle = shadow.querySelector('#mktero-export-actions');
        const exportActions = shadow.querySelector('.markdown-export-actions');
        const menu = shadow.querySelector('#mktero-document-action-menu');
        const exportMenu = shadow.querySelector('#mktero-export-action-menu');
        const save = shadow.querySelector('#mktero-save-snapshot');
        const print = shadow.querySelector('#mktero-print-markdown');
        const epub = shadow.querySelector('#mktero-export-epub');
        const outputGroup = menu.firstElementChild;
        assert.equal(MARKDOWN_TOOLBAR_EXPORT_FOLD_WIDTH, 680);

        resizeReader(900);
        assert.equal(exportToggle.hidden, false);
        assert.equal(toggle.hidden, true);
        assert.ok(save.parentElement === exportMenu);
        assert.ok(print.parentElement === exportActions);
        assert.ok(print.nextElementSibling === exportToggle);

        exportToggle.click();
        assert.equal(exportToggle.getAttribute('aria-expanded'), 'true');
        resizeReader(MARKDOWN_TOOLBAR_EXPORT_FOLD_WIDTH);
        // The same buttons move; nothing is duplicated.
        assert.ok(save.parentElement === outputGroup);
        assert.ok(print.parentElement === outputGroup);
        assert.ok(epub.parentElement === outputGroup);
        assert.equal(shadow.querySelectorAll('#mktero-save-snapshot').length, 1);
        assert.equal(shadow.querySelectorAll('#mktero-export-epub').length, 1);
        assert.equal(exportMenu.children.length, 0);
        assert.equal(exportActions.hidden, true);
        assert.equal(exportToggle.hidden, true);
        assert.equal(exportToggle.getAttribute('aria-expanded'), 'false');
        assert.equal(toggle.hidden, false);
        assert.equal(outputGroup.hidden, false);
        assert.equal(save.getAttribute('tabindex'), '-1');
        assert.equal(print.getAttribute('tabindex'), '-1');

        toggle.click();
        assert.equal(toggle.getAttribute('aria-expanded'), 'true');
        assert.equal(save.getAttribute('tabindex'), '0');
        assert.equal(print.getAttribute('tabindex'), '0');
        save.click();
        assert.deepEqual(saves, ['save']);

        resizeReader(MARKDOWN_TOOLBAR_EXPORT_FOLD_WIDTH + 1);
        assert.ok(save.parentElement === exportMenu);
        assert.ok(print.parentElement === exportActions);
        assert.ok(epub.parentElement === exportMenu);
        assert.ok(exportToggle.nextElementSibling === exportMenu);
        assert.equal(exportToggle.hidden, false);
        assert.equal(toggle.hidden, true);
        assert.equal(outputGroup.hidden, true);

        // An unmeasured pane (width 0) keeps the current layout.
        resizeReader(0);
        assert.ok(save.parentElement === exportMenu);
        assert.ok(epub.parentElement === exportMenu);
    }
    finally {
        view.destroy();
    }
    assert.equal(observers.every(observer => observer.disconnected), true);
});

test('keeps the settings action beside previous content after a token reparse failure', () => {
    const calls = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Cached paper',
        warnings: ['Reparse failed: API Token is invalid.'],
        warningAction: 'open-settings',
        onOpenSettings: () => calls.push('settings'),
    }));

    try {
        const settings = shadow.querySelector('#mktero-warning-settings');
        assert.equal(shadow.querySelector('#mktero-error').hidden, true);
        assert.equal(shadow.querySelector('#mktero-warning').hidden, false);
        assert.equal(settings.hidden, false);
        assert.equal(settings.getAttribute('aria-label'), 'Open Mktero settings');

        settings.click();

        assert.deepEqual(calls, ['settings']);
    }
    finally {
        view.destroy();
    }
});

test('shows non-fatal warnings as auto-dismissed toasts without reflowing content', () => {
    const timers = [];
    const clearCalls = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Cached paper',
        warnings: ['Some local Markdown annotations could not be synchronized.'],
    });
    const { view, shadow } = createView(model, {}, {
        configureWindow(window) {
            window.setTimeout = (callback, delay) => {
                const timer = { callback, delay };
                timers.push(timer);
                return timer;
            };
            window.clearTimeout = timer => clearCalls.push(timer);
        },
    });

    try {
        const warning = shadow.querySelector('#mktero-warning');
        assert.equal(warning.hidden, false);
        assert.equal(timers.length, 1);
        assert.equal(timers[0].delay, 5_000);
        assert.equal(shadow.querySelector('.markdown-workspace').hidden, false);

        timers[0].callback();
        assert.equal(warning.hidden, true);

        view.render(model);
        assert.equal(warning.hidden, true);
        assert.equal(timers.length, 1);

        view.render({
            ...model,
            warnings: ['A new warning appeared.'],
        });
        assert.equal(warning.hidden, false);
        assert.equal(timers.length, 2);
    }
    finally {
        view.destroy();
    }

    assert.deepEqual(clearCalls, [timers[1]]);
});

test('isolates warning toast timers across Zotero windows', () => {
    const timers = [[], []];
    const clearCalls = [[], []];
    const createWarningView = index => createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Cached paper',
        warnings: [`Warning ${index}`],
    }), {}, {
        configureWindow(window) {
            window.setTimeout = (callback, delay) => {
                const timer = { callback, delay };
                timers[index].push(timer);
                return timer;
            };
            window.clearTimeout = timer => clearCalls[index].push(timer);
        },
    });
    const first = createWarningView(0);
    const second = createWarningView(1);

    try {
        assert.equal(first.shadow.querySelector('#mktero-warning').hidden, false);
        assert.equal(second.shadow.querySelector('#mktero-warning').hidden, false);
        assert.equal(timers[0].length, 1);
        assert.equal(timers[1].length, 1);

        timers[0][0].callback();

        assert.equal(first.shadow.querySelector('#mktero-warning').hidden, true);
        assert.equal(second.shadow.querySelector('#mktero-warning').hidden, false);
    }
    finally {
        first.view.destroy();
        second.view.destroy();
    }

    assert.deepEqual(clearCalls[0], []);
    assert.deepEqual(clearCalls[1], [timers[1][0]]);
});

test('keeps actionable warning toasts available for settings recovery', () => {
    const timers = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Cached paper',
        warnings: ['The API Token is invalid.'],
        warningAction: 'open-settings',
        onOpenSettings: () => {},
    }), {}, {
        configureWindow(window) {
            window.setTimeout = (callback, delay) => {
                const timer = { callback, delay };
                timers.push(timer);
                return timer;
            };
        },
    });

    try {
        assert.equal(shadow.querySelector('#mktero-warning').hidden, false);
        assert.equal(shadow.querySelector('#mktero-warning-settings').hidden, false);
        assert.equal(timers.length, 0);
    }
    finally {
        view.destroy();
    }
});

test('keeps preserved figures silent while showing other warning toasts', () => {
    const timers = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        sourceHash: 'a'.repeat(64),
        markdown: '# Cached paper',
        figureMap: {
            version: 1,
            pipeline: FIGURE_PIPELINE_PROFILE,
            markdownHash: 'b'.repeat(64),
            figures: [],
            preserved: [{ id: 'fig-p0-b1', pageIndex: 0, reason: 'resource-limit' }],
        },
    }), {}, {
        configureWindow(window) {
            window.setTimeout = (callback, delay) => {
                const timer = { callback, delay };
                timers.push(timer);
                return timer;
            };
            window.clearTimeout = () => {};
        },
    });
    try {
        const warning = shadow.querySelector('#mktero-warning');
        const message = shadow.querySelector('#mktero-warning .message-body');
        assert.equal(warning.hidden, true);
        assert.equal(message.textContent, '');
        assert.equal(timers.length, 0);
        view.render(view.model);
        assert.equal(warning.hidden, true);
        assert.equal(timers.length, 0);
        view.render({ ...view.model, warnings: ['Other warning.'] });
        assert.equal(warning.hidden, false);
        assert.equal(message.textContent, 'Other warning.');
        assert.equal(timers.length, 1);
        view.render({ ...view.model, warnings: [] });
        assert.equal(warning.hidden, true);
        assert.equal(message.textContent, '');
        assert.equal(timers.length, 1);
    }
    finally {
        view.destroy();
    }
});

test('opens the Save and export popover and reports snapshot save state', async () => {
    let saveCalls = 0;
    let finishSave;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onReparse: () => {},
        onSaveSnapshot: () => {
            saveCalls++;
            return new Promise(resolve => {
                finishSave = resolve;
            });
        },
    });
    const { document, view, shadow } = createView(model);
    const toggle = shadow.querySelector('#mktero-document-actions');
    const menu = shadow.querySelector('#mktero-document-action-menu');
    const exportToggle = shadow.querySelector('#mktero-export-actions');
    const exportMenu = shadow.querySelector('#mktero-export-action-menu');
    const exportActions = shadow.querySelector('.markdown-export-actions');
    const reparse = shadow.querySelector('#mktero-reparse');
    const save = shadow.querySelector('#mktero-save-snapshot');

    assert.equal(
        toggle.querySelector('svg')?.getAttribute('data-lucide'),
        'more-horizontal'
    );
    assert.equal(
        exportToggle.querySelector('svg:not([hidden])')
            ?.getAttribute('data-lucide'),
        'share'
    );
    assert.equal(toggle.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(exportToggle.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(exportToggle.getAttribute('aria-label'), 'Save or export this paper');
    assert.equal(menu.getAttribute('role'), 'dialog');
    assert.equal(menu.getAttribute('aria-label'), 'Document actions');
    assert.equal(exportMenu.getAttribute('role'), 'dialog');
    assert.equal(exportMenu.getAttribute('aria-label'), 'Save and export');
    assert.ok(exportToggle.nextElementSibling === exportMenu);
    assert.equal(reparse.textContent, 'Reparse PDF');
    assert.equal(save.textContent, 'Save snapshot');
    assert.equal(reparse.getAttribute('role'), null);
    assert.equal(save.getAttribute('role'), null);
    assert.equal(save.getAttribute('tabindex'), '-1');

    exportToggle.click();
    assert.equal(exportToggle.getAttribute('aria-expanded'), 'true');
    assert.equal(exportMenu.getAttribute('aria-hidden'), 'false');
    assert.equal(exportActions.classList.contains('is-open'), true);
    assert.equal(menu.getAttribute('aria-hidden'), 'true');
    assert.equal(save.getAttribute('tabindex'), '0');
    assert.equal(reparse.getAttribute('tabindex'), '-1');

    // The two toolbar menus share one popover slot.
    toggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(exportToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(exportActions.classList.contains('is-open'), false);
    assert.equal(save.getAttribute('tabindex'), '-1');
    assert.equal(reparse.getAttribute('tabindex'), '0');
    exportToggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(exportToggle.getAttribute('aria-expanded'), 'true');

    let focused = null;
    exportToggle.focus = () => { focused = exportToggle; };
    dispatchWindowKeyboardEvent(document.defaultView, 'Escape');
    assert.equal(exportToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(exportMenu.getAttribute('aria-hidden'), 'true');
    assert.equal(save.getAttribute('tabindex'), '-1');
    assert.ok(focused === exportToggle);

    exportToggle.click();
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    outside.dispatchEvent(new document.defaultView.Event('mousedown', {
        bubbles: true,
    }));
    assert.equal(exportToggle.getAttribute('aria-expanded'), 'false');

    exportToggle.click();
    save.click();
    assert.equal(saveCalls, 1);
    assert.equal(save.disabled, true);
    assert.equal(toggle.disabled, true);
    assert.equal(exportToggle.disabled, true);
    assert.equal(exportToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(exportToggle.getAttribute('aria-busy'), 'true');
    assert.equal(exportToggle.classList.contains('is-busy'), true);
    assert.equal(
        exportToggle.querySelector('svg:not([hidden])')
            ?.getAttribute('data-lucide'),
        'loader-circle'
    );
    assert.equal(
        shadow.querySelector('.markdown-reader-action-status').textContent,
        'Saving Zotero snapshot…'
    );

    finishSave();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(save.disabled, false);
    assert.equal(toggle.disabled, false);
    assert.equal(exportToggle.disabled, false);
    assert.equal(exportToggle.getAttribute('aria-busy'), 'false');
    assert.equal(
        exportToggle.querySelector('svg:not([hidden])')
            ?.getAttribute('data-lucide'),
        'share'
    );
    assert.equal(
        shadow.querySelector('.markdown-reader-action-status').textContent,
        'Zotero snapshot saved'
    );
    view.destroy();
});

test('closes the Save and export popover with other toolbar popups and in focus mode', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onSaveSnapshot: () => {},
    }));

    try {
        const exportToggle = shadow.querySelector('#mktero-export-actions');
        const typographyToggle = shadow.querySelector('#mktero-typography-toggle');
        exportToggle.click();
        typographyToggle.click();
        assert.equal(exportToggle.getAttribute('aria-expanded'), 'false');
        assert.equal(typographyToggle.getAttribute('aria-expanded'), 'true');

        exportToggle.click();
        assert.equal(typographyToggle.getAttribute('aria-expanded'), 'false');
        assert.equal(exportToggle.getAttribute('aria-expanded'), 'true');

        shadow.querySelector('#mktero-focus-toggle').click();
        assert.equal(exportToggle.getAttribute('aria-expanded'), 'false');
    }
    finally {
        view.destroy();
    }
});

test('exports Markdown from the Save and export menu and reports progress', async () => {
    let exportOptions;
    let finishExport;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onExportMarkdown: options => {
            exportOptions = options;
            return new Promise(resolve => {
                finishExport = resolve;
            });
        },
    });
    const { document, view, shadow } = createView(model);
    const toggle = shadow.querySelector('#mktero-export-actions');
    const exportButton = shadow.querySelector('#mktero-export-markdown');

    assert.equal(
        shadow.querySelector('#mktero-document-actions').hidden,
        true
    );
    assert.equal(exportButton.textContent, 'Export Markdown');
    assert.equal(
        exportButton.querySelector('svg')?.getAttribute('data-lucide'),
        'download'
    );
    toggle.click();
    exportButton.click();
    assert.equal(exportOptions.ownerWindow, document.defaultView);
    assert.equal(exportButton.disabled, true);
    assert.equal(toggle.disabled, true);
    assert.equal(
        shadow.querySelector('.markdown-reader-action-status').textContent,
        'Exporting Markdown…'
    );

    finishExport({ status: 'exported', path: '/exports/Paper.md' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(exportButton.disabled, false);
    assert.equal(toggle.disabled, false);
    assert.equal(
        shadow.querySelector('.markdown-reader-action-status').textContent,
        'Markdown exported'
    );
    view.destroy();
});

test('exports EPUB from the Save and export menu and reports progress', async () => {
    let exportOptions;
    let finishExport;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onExportEpub: options => {
            exportOptions = options;
            return new Promise(resolve => {
                finishExport = resolve;
            });
        },
    });
    const { document, view, shadow } = createView(model);
    const toggle = shadow.querySelector('#mktero-export-actions');
    const exportMenu = shadow.querySelector('#mktero-export-action-menu');
    const exportButton = shadow.querySelector('#mktero-export-epub');

    assert.deepEqual(
        [...exportMenu.children].map(action => action.id),
        [
            'mktero-save-snapshot',
            'mktero-save-pdf',
            'mktero-export-markdown',
            'mktero-export-obsidian',
            'mktero-export-epub',
        ]
    );
    assert.equal(exportButton.textContent, 'Export EPUB');
    assert.equal(
        exportButton.querySelector('svg')?.getAttribute('data-lucide'),
        'file-text'
    );

    toggle.click();
    exportButton.click();
    assert.equal(exportOptions.ownerWindow, document.defaultView);
    assert.equal(exportButton.disabled, true);
    assert.equal(exportButton.getAttribute('aria-busy'), 'true');
    assert.equal(toggle.getAttribute('aria-busy'), 'true');
    assert.equal(
        shadow.querySelector('.markdown-reader-action-status').textContent,
        'Exporting EPUB…'
    );

    finishExport({ status: 'exported', path: '/exports/Paper.epub' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(exportButton.disabled, false);
    assert.equal(exportButton.getAttribute('aria-busy'), 'false');
    assert.equal(toggle.getAttribute('aria-busy'), 'false');
    assert.equal(
        shadow.querySelector('.markdown-reader-action-status').textContent,
        'EPUB exported'
    );
    view.destroy();
});

function installTestPrintDialog(window) {
    const { document } = window;
    const createElementNS = document.createElementNS.bind(document);
    document.createElementNS = (namespace, name) => {
        const element = createElementNS(namespace, name);
        if (name === 'dialog') {
            element.showModal = () => {
                element.open = true;
                element.setAttribute('open', '');
            };
            element.close = () => {
                element.open = false;
                element.removeAttribute('open');
            };
        }
        return element;
    };
}

test('previews the displayed Markdown and its sidebar before offering save or print', async () => {
    const calls = [];
    const output = [];
    let finishPrint;
    const translatedModel = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nEnglish.',
        sourceKind: 'markdown',
        translationStatus: 'ready',
        translationCompletedBlocks: 1,
        translationTotalBlocks: 1,
        translationTargetLanguage: 'zh-CN',
        translationView: 'translated',
        translationBlocks: [{
            id: 'translation-0-0-7-heading',
            markdown: '# 论文',
        }],
        translatedMarkdown: '# 论文\n\n中文。',
        comparisonMarkdown: '# Paper\n\nEnglish.\n\n# 论文\n\n中文。',
        translationBlockRanges: [{
            id: 'translation-0-0-7-heading',
            type: 'heading',
            sourceFrom: 0,
            sourceTo: 7,
            translatedFrom: 0,
            translatedTo: 4,
        }],
        onPrint: options => {
            calls.push(options);
            return new Promise(resolve => {
                finishPrint = resolve;
            });
        },
    });
    const { view, shadow } = createView(translatedModel, {}, {
        configureWindow: installTestPrintDialog,
    });
    const print = shadow.querySelector('#mktero-print-markdown');
    const exportToggle = shadow.querySelector('#mktero-export-actions');
    const exportActions = shadow.querySelector('.markdown-export-actions');
    const restoredFigures = new Map([['figure-1', { id: 'figure-1' }]]);
    view.restoredFigureCrops = restoredFigures;

    try {
        assert.ok(print);
        assert.equal(print.parentElement, exportActions);
        assert.equal(print.nextElementSibling, exportToggle);
        assert.equal(
            print.querySelector('svg:not([hidden])')?.getAttribute('data-lucide'),
            'printer'
        );
        assert.equal(
            print.getAttribute('aria-label'),
            'Preview the current view, save a PDF with bookmarks, or print to a printer.'
        );
        assert.equal(print.getAttribute('tabindex'), '0');

        print.click();
        assert.equal(calls.length, 1);
        assert.equal(calls[0].markdown, '# 论文\n\n中文。');
        assert.equal(calls[0].language, 'zh-CN');
        assert.equal(calls[0].restoredFigures, restoredFigures);
        assert.deepEqual(calls[0].outline.map(heading => heading.text), ['论文']);
        assert.equal(print.disabled, true);
        assert.equal(print.getAttribute('aria-busy'), 'true');
        assert.equal(print.classList.contains('is-printing'), true);
        assert.equal(
            print.querySelector('svg:not([hidden])')?.getAttribute('data-lucide'),
            'loader-circle'
        );
        const dialog = shadow.querySelector('.mktero-print-preview[open]');
        view.setReaderTheme('dark');
        assert.equal(dialog.closest('[data-paper]')?.dataset.paper, 'dark');
        const action = name => dialog.querySelector(`[data-print-preview-action="${name}"]`);
        assert.equal(dialog.querySelector('.mktero-print-preview-message').textContent,
            'Preparing print preview…');
        assert.equal(action('save').disabled, true);
        assert.equal(action('print').disabled, true);

        finishPrint({
            outline: [{ title: '论文', level: 1, pageIndex: 1 }],
            pageCount: 2,
            async renderPage(pageIndex) { output.push(['render', pageIndex]); },
            async print() {
                output.push(['print']);
                return { status: 'cancelled' };
            },
            async savePDF() {
                output.push(['save']);
                return { status: 'saved', outlined: true, outlineCount: 1 };
            },
            async dispose() { output.push(['dispose']); },
        });
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(output, [['render', 0]]);
        assert.equal(dialog.querySelector('canvas').getAttribute('aria-label'), 'Page 1 of 2');
        assert.equal(action('save').disabled, false);
        assert.equal(action('print').disabled, false);
        dialog.querySelector('.mktero-print-preview-outline button').click();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(dialog.querySelector('canvas').getAttribute('aria-label'), 'Page 2 of 2');
        action('save').click();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(dialog.querySelector('.mktero-print-preview-output-status').textContent,
            'Bookmarked PDF saved (outline entries: 1)');
        action('print').click();
        await new Promise(resolve => setImmediate(resolve));
        action('close').click();
        assert.deepEqual(output, [['render', 0], ['render', 1], ['save'], ['print'], ['dispose']]);
        assert.equal(shadow.querySelector('.mktero-print-preview'), null);
        assert.equal(calls[0].signal.aborted, true);
        assert.equal(print.disabled, false);
        assert.equal(print.getAttribute('aria-busy'), 'false');
        assert.equal(print.classList.contains('is-printing'), false);
        assert.equal(
            print.querySelector('svg:not([hidden])')?.getAttribute('data-lucide'),
            'printer'
        );

        let originalOptions;
        view.render({
            ...translatedModel,
            translationView: 'original',
            onPrint: options => {
                originalOptions = options;
                return { status: 'cancelled' };
            },
        });
        print.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(originalOptions.markdown, '# Paper\n\nEnglish.');
        assert.equal(originalOptions.language, '');
        assert.deepEqual(originalOptions.outline.map(heading => heading.text), ['Paper']);
        assert.equal(shadow.querySelector('.mktero-print-preview'), null);

        let comparisonOptions;
        view.render({
            ...translatedModel,
            translationView: 'compare',
            onPrint: options => {
                comparisonOptions = options;
                return { status: 'cancelled' };
            },
        });
        print.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(
            comparisonOptions.markdown,
            translatedModel.comparisonMarkdown
        );
        assert.equal(comparisonOptions.language, '');
        assert.deepEqual(comparisonOptions.outline.map(heading => heading.text), ['Paper']);
        assert.equal(shadow.querySelector('.mktero-print-preview'), null);
    }
    finally {
        view.destroy();
    }
});

test('saves a bookmarked PDF from the selected reading view', async () => {
    let finishSave;
    let firstOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nEnglish.',
        sourceKind: 'markdown',
        translationStatus: 'ready',
        translationCompletedBlocks: 1,
        translationTotalBlocks: 1,
        translationTargetLanguage: 'zh-CN',
        translationView: 'translated',
        translationBlocks: [{
            id: 'translation-0-0-7-heading',
            markdown: '# 论文',
        }],
        translatedMarkdown: '# 论文\n\n中文。',
        comparisonMarkdown: '# Paper\n\nEnglish.\n\n# 论文\n\n中文。',
        translationBlockRanges: [{
            id: 'translation-0-0-7-heading',
            type: 'heading',
            sourceFrom: 0,
            sourceTo: 7,
            translatedFrom: 0,
            translatedTo: 4,
        }],
        onSavePDF: options => {
            firstOptions = options;
            return new Promise(resolve => {
                finishSave = resolve;
            });
        },
    });
    const { view, shadow } = createView(model);
    const toggle = shadow.querySelector('#mktero-export-actions');
    const savePDF = shadow.querySelector('#mktero-save-pdf');
    const status = shadow.querySelector('.markdown-reader-action-status');
    view.restoredFigureCrops = new Map([['figure-1', { id: 'figure-1' }]]);

    try {
        assert.ok(savePDF);
        assert.equal(savePDF.parentElement?.id, 'mktero-export-action-menu');
        toggle.click();
        savePDF.click();
        assert.equal(firstOptions.markdown, '# 论文\n\n中文。');
        assert.equal(firstOptions.language, 'zh-CN');
        assert.deepEqual(
            firstOptions.outline.map(heading => heading.text),
            ['论文']
        );
        assert.equal(status.textContent, 'Preparing bookmarked PDF…');

        finishSave({
            status: 'saved',
            path: '/tmp/paper.pdf',
            outlined: true,
            outlineCount: 1,
        });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(
            status.textContent,
            'Bookmarked PDF saved (outline entries: 1)'
        );

        view.render({
            ...model,
            onSavePDF: () => new Promise(resolve => {
                finishSave = resolve;
            }),
        });
        toggle.click();
        savePDF.click();
        finishSave({
            status: 'saved',
            path: '/tmp/paper.pdf',
            outlined: false,
            outlineCount: 0,
        });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(
            status.textContent,
            'The PDF was saved, but its sidebar bookmarks could not be written.'
        );

        let originalOptions;
        view.render({
            ...model,
            translationView: 'original',
            onSavePDF: options => {
                originalOptions = options;
                return { status: 'cancelled' };
            },
        });
        toggle.click();
        savePDF.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(originalOptions.markdown, '# Paper\n\nEnglish.');
        assert.equal(originalOptions.language, '');
        assert.deepEqual(
            originalOptions.outline.map(heading => heading.text),
            ['Paper']
        );

        let comparisonOptions;
        view.render({
            ...model,
            translationView: 'compare',
            onSavePDF: options => {
                comparisonOptions = options;
                return { status: 'cancelled' };
            },
        });
        toggle.click();
        savePDF.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(comparisonOptions.markdown, model.comparisonMarkdown);
        assert.equal(comparisonOptions.language, '');
        assert.deepEqual(
            comparisonOptions.outline.map(heading => heading.text),
            ['Paper']
        );
    }
    finally {
        view.destroy();
    }
});

test('keeps print available when it is the only output action', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onPrint: () => ({ status: 'closed' }),
    }));

    try {
        const print = shadow.querySelector('#mktero-print-markdown');
        const exportActions = shadow.querySelector('.markdown-export-actions');
        const exportToggle = shadow.querySelector('#mktero-export-actions');
        assert.equal(print.hidden, false);
        assert.equal(print.disabled, false);
        assert.equal(print.parentElement, exportActions);
        assert.equal(exportToggle.hidden, true);
        assert.equal(exportActions.hidden, false);
    }
    finally {
        view.destroy();
    }
});

test('disables print during figure restoration and hides it for HTML snapshots', () => {
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onPrint: () => ({ status: 'closed' }),
    });
    const { view, shadow } = createView(model);
    const print = shadow.querySelector('#mktero-print-markdown');

    try {
        assert.equal(print.hidden, false);
        assert.equal(print.disabled, false);

        view.render({
            ...model,
            figureRestoration: { status: 'pending' },
        });
        assert.equal(print.hidden, false);
        assert.equal(print.disabled, true);
        assert.equal(
            print.getAttribute('title'),
            'Figures are still being restored from the PDF. Print, export, '
                + 'and snapshot become available when they finish.'
        );

        view.render({
            ...model,
            renderMode: 'html',
            snapshotHTML: '<h1>Portable</h1>',
            snapshotAssets: [],
        });
        assert.equal(print.hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('reports a print preview failure and releases the toolbar when closed', async () => {
    let logged = null;
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onPrint: async () => {
            throw new Error('print unavailable');
        },
    }), {
        logError: error => {
            logged = error;
        },
    }, { configureWindow: installTestPrintDialog });
    const print = shadow.querySelector('#mktero-print-markdown');

    try {
        print.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(logged?.message, 'print unavailable');
        const dialog = shadow.querySelector('.mktero-print-preview[open]');
        assert.equal(dialog.querySelector('.mktero-print-preview-message').textContent,
            'The print preview could not be opened.');
        assert.equal(dialog.querySelector('[data-print-preview-action="save"]').disabled, true);
        dialog.querySelector('[data-print-preview-action="close"]').click();
        assert.equal(print.disabled, false);
        assert.equal(print.getAttribute('aria-busy'), 'false');
    }
    finally {
        view.destroy();
    }
});

test('closing the reader discards a print preview that finishes preparation later', async () => {
    let finish;
    let signal;
    let disposed = 0;
    const { view, shadow } = createView(createModel({
        status: 'ready',
        markdown: '# Paper',
        sourceKind: 'markdown',
        onPrint: options => {
            signal = options.signal;
            return new Promise(resolve => { finish = resolve; });
        },
    }), {}, { configureWindow: installTestPrintDialog });

    shadow.querySelector('#mktero-print-markdown').click();
    view.destroy();
    assert.equal(signal.aborted, true);
    finish({ async dispose() { disposed++; } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(disposed, 1);
    assert.equal(shadow.querySelector('.mktero-print-preview'), null);
});

test('closes a cancelled Markdown export without reporting success', async () => {
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onExportMarkdown: async () => ({ status: 'cancelled' }),
    });
    const { view, shadow } = createView(model);

    shadow.querySelector('#mktero-document-actions').click();
    shadow.querySelector('#mktero-export-markdown').click();
    await new Promise(resolve => setImmediate(resolve));

    const status = shadow.querySelector('.markdown-reader-action-status');
    assert.equal(status.hidden, true);
    assert.equal(status.textContent, '');
    view.destroy();
});

test('isolates Markdown exports across windows and ignores late view updates', async () => {
    let finishFirstExport;
    let firstOptions;
    let secondOptions;
    const first = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# First',
        sourceKind: 'markdown',
        onExportMarkdown: options => {
            firstOptions = options;
            return new Promise(resolve => {
                finishFirstExport = resolve;
            });
        },
    }));
    const second = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Second',
        sourceKind: 'markdown',
        onExportMarkdown: async options => {
            secondOptions = options;
            return { status: 'cancelled' };
        },
    }));
    const firstTimers = [];
    first.view.ownerWindow.setTimeout = (callback, delay) => {
        const timer = { callback, delay };
        firstTimers.push(timer);
        return timer;
    };

    first.shadow.querySelector('#mktero-document-actions').click();
    first.shadow.querySelector('#mktero-export-markdown').click();
    assert.equal(firstOptions.ownerWindow, first.document.defaultView);
    assert.equal(
        second.shadow.querySelector('#mktero-export-markdown').disabled,
        false
    );

    second.shadow.querySelector('#mktero-document-actions').click();
    second.shadow.querySelector('#mktero-export-markdown').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(secondOptions.ownerWindow, second.document.defaultView);

    first.view.destroy();
    finishFirstExport({ status: 'exported', path: '/exports/First.md' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(firstTimers, []);
    second.view.destroy();
});

test('keeps reading controls in a toolbar above the Markdown body', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
        onReparse: () => {},
        onSaveSnapshot: () => {},
    }));

    try {
        const toolbar = shadow.querySelector('.markdown-reader-toolbar');
        const readingLayout = shadow.querySelector('.markdown-reading-layout');
        const editor = shadow.querySelector('#mktero-editor');
        const menu = shadow.querySelector('#mktero-document-action-menu');
        const size = shadow.querySelector('.markdown-reader-font-size');
        const family = shadow.querySelector('.markdown-reader-font-family');
        const readerControls = shadow.querySelector('.markdown-reader-controls');
        const translationControls = shadow.querySelector(
            '.markdown-translation-controls'
        );
        const translationViewLabel = shadow.querySelector(
            '.markdown-translation-view-label'
        );
        const translationView = shadow.querySelector(
            '#mktero-translation-view'
        );
        const translationStatus = shadow.querySelector(
            '.markdown-translation-status'
        );
        const translationContext = shadow.querySelector(
            '.markdown-translation-context'
        );
        const failureNavigation = shadow.querySelector(
            '.markdown-translation-failure-navigation'
        );
        const translate = shadow.querySelector('#mktero-translate-document');

        assert.equal(toolbar?.getAttribute('role'), 'toolbar');
        assert.equal(
            toolbar?.getAttribute('aria-label'),
            'Markdown reading toolbar'
        );
        const correctionBanner = shadow.querySelector('.markdown-correction-banner');
        assert.equal(toolbar?.nextElementSibling, correctionBanner);
        assert.equal(
            correctionBanner?.nextElementSibling,
            shadow.querySelector('.markdown-translation-progress')
        );
        assert.equal(
            shadow.querySelector('.markdown-translation-progress')
                ?.nextElementSibling,
            readingLayout
        );
        assert.equal(readingLayout?.contains(editor), true);
        const typography = shadow.querySelector('.markdown-typography');
        const typographyPanel = shadow.querySelector('#mktero-typography-panel');
        assert.equal(toolbar?.contains(typography), true);
        assert.equal(typographyPanel?.contains(size), true);
        assert.equal(typographyPanel?.contains(family), true);
        assert.equal(
            toolbar?.querySelector('.markdown-reader-font-label'),
            null
        );
        assert.deepEqual(
            [...size.children],
            [shadow.querySelector('.markdown-reader-font-controls')]
        );
        assert.deepEqual(
            [...family.children],
            [shadow.querySelector('.markdown-reader-font-picker')]
        );
        assert.equal(readerControls?.nextElementSibling, translationControls);
        assert.equal(readerControls?.contains(translate), true);
        assert.equal(translationControls?.contains(translate), false);
        // View settings, a divider, then the reading tools.
        assert.deepEqual(
            [...readerControls.children].map(child => (
                child.id || child.className
            )),
            [
                'markdown-typography',
            'mktero-source-comparison-toggle',
                'mktero-focus-toggle',
                'markdown-toolbar-divider',
                'mktero-document-search-toggle',
                'markdown-annotation-tools',
                'mktero-translate-document',
                'mktero-translation-scope',
                'mktero-section-menu',
            ]
        );
        const sourcePeekToggle = shadow.querySelector('#mktero-source-peek-toggle');
        assert.equal(
            [...readerControls.children].includes(sourcePeekToggle),
            false
        );
        assert.equal(typographyPanel?.contains(sourcePeekToggle), true);
        assert.equal(
            sourcePeekToggle.parentElement.classList
                .contains('markdown-typography-switch-row'),
            true
        );
        assert.equal(
            sourcePeekToggle.getAttribute('aria-labelledby'),
            'mktero-source-peek-label'
        );
        assert.equal(
            shadow.querySelector('#mktero-source-peek-label').textContent,
            'PDF source thumbnail'
        );
        assert.equal(
            shadow.querySelector('.markdown-github-repos')?.hidden,
            true
        );
        assert.deepEqual(
            [...translationControls.children],
            [
                translationViewLabel,
                translationView,
                translationContext,
                failureNavigation,
            ]
        );
        assert.deepEqual(
            [...translationContext.children],
            [translationStatus]
        );
        assert.equal(menu?.contains(size), false);
        assert.equal(menu?.contains(family), false);
        assert.equal(menu?.contains(shadow.querySelector('#mktero-reparse')), true);
        assert.equal(
            menu?.contains(shadow.querySelector('#mktero-save-snapshot')),
            false
        );
        assert.equal(
            shadow.querySelector('#mktero-export-action-menu')
                ?.contains(shadow.querySelector('#mktero-save-snapshot')),
            true
        );
        // Resources, Save and export, then the overflow menu close the row.
        assert.deepEqual(
            [...toolbar.children].slice(-5).map(child => (
                child.id || child.className.split(' ')[0]
            )),
            [
                'markdown-reader-resources',
                'markdown-export-actions',
                'mktero-document-actions',
                'mktero-document-action-menu',
                'mktero-focus-exit',
            ]
        );
    }
    finally {
        view.destroy();
    }
});

test('enables the back and forward buttons from editor navigation state', () => {
    let editorOptions;
    const calls = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            editorOptions = options;
            const editor = createTestInlineEditor(options);
            editor.goNavigationBack = () => {
                calls.push('back');
                editorOptions.onNavigationBackChange(false);
                editorOptions.onNavigationForwardChange(true);
                return true;
            };
            editor.goNavigationForward = () => {
                calls.push('forward');
                editorOptions.onNavigationForwardChange(false);
                return true;
            };
            return editor;
        },
    });

    const back = shadow.querySelector('#mktero-navigation-back');
    const forward = shadow.querySelector('#mktero-navigation-forward');
    try {
        assert.equal(back.disabled, true);
        assert.equal(forward.disabled, true);
        assert.match(back.getAttribute('aria-label'), /^Go back/);
        assert.match(forward.getAttribute('aria-label'), /^Go forward/);

        editorOptions.onNavigationBackChange(true);
        assert.equal(back.disabled, false);
        assert.equal(forward.disabled, true);
        back.click();

        assert.deepEqual(calls, ['back']);
        assert.equal(back.disabled, true);
        assert.equal(forward.disabled, false);
        forward.click();

        assert.deepEqual(calls, ['back', 'forward']);
        assert.equal(forward.disabled, true);
    }
    finally {
        view.destroy();
    }
});

test('handles the navigation chords when focus is outside the editor', () => {
    let editorOptions;
    const calls = [];
    const { view } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            editorOptions = options;
            const editor = createTestInlineEditor(options);
            editor.goNavigationBack = () => calls.push('back');
            editor.goNavigationForward = () => calls.push('forward');
            return editor;
        },
    });

    // The harness's events do not cross the shadow boundary, so dispatch on the
    // host, which is where focus in the outline or toolbar ends up.
    const press = (key, init = {}) => dispatchShortcut(
        view.host,
        { key, ...init }
    );
    try {
        assert.equal(press('ArrowLeft', { altKey: true }).defaultPrevented, false);
        assert.deepEqual(calls, []);

        editorOptions.onNavigationBackChange(true);
        editorOptions.onNavigationForwardChange(true);
        assert.equal(press('ArrowLeft', { altKey: true }).defaultPrevented, true);
        assert.equal(press('ArrowRight', { altKey: true }).defaultPrevented, true);
        assert.equal(press('[', { metaKey: true }).defaultPrevented, true);
        assert.equal(press(']', { metaKey: true }).defaultPrevented, true);
        assert.deepEqual(calls, ['back', 'forward', 'back', 'forward']);

        // Shift, Ctrl, or an unrelated key must not trigger navigation.
        assert.equal(press('ArrowLeft', {
            altKey: true,
            shiftKey: true,
        }).defaultPrevented, false);
        assert.equal(press('ArrowLeft', { ctrlKey: true }).defaultPrevented, false);
        assert.deepEqual(calls, ['back', 'forward', 'back', 'forward']);
    }
    finally {
        view.destroy();
    }
});

test('records the reading position before jumping from the outline or notes', () => {
    const recorded = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\n## Method\n\nBody.',
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.recordNavigationPoint = () => {
                recorded.push(editor.scrolledOffsets.length);
            };
            return editor;
        },
    });

    try {
        const link = shadow.querySelector('.markdown-outline-link[data-offset]');
        assert.ok(link, 'the outline renders a heading link');
        link.click();

        // The point is recorded before the scroll, not after it.
        assert.deepEqual(recorded, [0]);
    }
    finally {
        view.destroy();
    }
});

test('records one navigation point for a whole document search', () => {
    const recorded = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nalpha one\n\nalpha two\n\nalpha three',
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.recordNavigationPoint = () => recorded.push('record');
            return editor;
        },
    });

    try {
        view.openDocumentSearch();
        const input = shadow.querySelector('#mktero-document-search-input');
        input.value = 'alpha';
        input.dispatchEvent(new view.ownerWindow.Event('input', { bubbles: true }));
        view.stepDocumentSearch(1);
        view.stepDocumentSearch(1);
        assert.deepEqual(recorded, ['record']);

        // A new search session starts a new trip.
        view.closeDocumentSearch({ restoreFocus: false });
        view.openDocumentSearch();
        view.stepDocumentSearch(1);
        assert.deepEqual(recorded, ['record', 'record']);
    }
    finally {
        view.destroy();
    }
});

test('shows reading progress only while the document scrolls', () => {
    let editorOptions;
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            editorOptions = options;
            return createTestInlineEditor(options);
        },
    });

    const bar = shadow.querySelector('.markdown-reading-progress');
    const fill = shadow.querySelector('.markdown-reading-progress-bar');
    try {
        assert.equal(bar.hidden, true);
        assert.equal(bar.getAttribute('role'), 'progressbar');

        editorOptions.onScrollProgress(0.426);
        assert.equal(bar.hidden, false);
        assert.equal(fill.style.width, '43%');
        assert.equal(bar.getAttribute('aria-valuenow'), '43');
        assert.equal(bar.getAttribute('aria-valuetext'), '43%');

        editorOptions.onScrollProgress(2);
        assert.equal(fill.style.width, '100%');
        editorOptions.onScrollProgress(-1);
        assert.equal(fill.style.width, '0%');

        editorOptions.onScrollProgress(null);
        assert.equal(bar.hidden, true);
        editorOptions.onScrollProgress(Number.NaN);
        assert.equal(bar.hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('adjusts the persisted reader font size from the typography popover', () => {
    const persistedSizes = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
    }), {}, {
        readerFontSize: 18,
        onReaderFontSizeChange: size => persistedSizes.push(size),
    });

    try {
        const decrease = shadow.querySelector('#mktero-reader-font-decrease');
        const increase = shadow.querySelector('#mktero-reader-font-increase');
        const value = shadow.querySelector('#mktero-reader-font-value');
        const group = shadow.querySelector('.markdown-reader-font-size');
        const panel = shadow.querySelector('#mktero-typography-panel');

        shadow.querySelector('#mktero-typography-toggle').click();
        assert.equal(panel.contains(group), true);
        assert.equal(group.getAttribute('aria-labelledby'), 'mktero-reader-font-size-label');
        assert.equal(
            shadow.querySelector('#mktero-reader-font-size-label').textContent,
            'Text size'
        );
        assert.equal(decrease.textContent, 'A−');
        assert.equal(increase.textContent, 'A+');
        assert.equal(value.textContent, '18 px');
        assert.equal(view.host.style.getPropertyValue('--reader-font-size'), '18px');

        increase.click();
        increase.click();
        increase.click();
        increase.click();

        assert.deepEqual(persistedSizes, [19, 20, 21, 22]);
        assert.equal(value.textContent, '22 px');
        assert.equal(view.host.style.getPropertyValue('--reader-font-size'), '22px');
        assert.equal(increase.disabled, false);
        assert.equal(decrease.disabled, false);

        decrease.click();
        assert.equal(value.textContent, '21 px');
        assert.equal(increase.disabled, false);
        assert.equal(decrease.getAttribute('tabindex'), '0');
        assert.equal(increase.getAttribute('tabindex'), '0');
    }
    finally {
        view.destroy();
    }
});

test('selects pure white and a heavier body in the open typography dialog', () => {
    const writes = [];
    const { view, shadow } = createView(createModel({
        status: 'ready', progress: 100, markdown: 'Paper', sourceKind: 'markdown',
    }), {}, {
        onReaderThemeChange: value => writes.push(['theme', value]),
        onReaderFontWeightChange: value => writes.push(['weight', value]),
    });
    try {
        shadow.querySelector('#mktero-typography-toggle').click();
        const panel = shadow.querySelector('#mktero-typography-panel');
        assert.equal(panel.querySelectorAll('[data-reader-theme]').length, 6);
        assert.equal(panel.querySelectorAll('[data-reader-font-weight]').length, 3);
        const white = panel.querySelector('[data-reader-theme="white"]');
        assert.equal(white.getAttribute('aria-label'), 'Pure White, black text on white');
        assert.equal(panel.querySelector('[data-reader-theme="auto"]').getAttribute('aria-checked'), 'true');
        white.querySelector('.markdown-theme-swatch').click();
        white.click();
        panel.querySelector('[data-reader-font-weight="600"]').click();
        assert.deepEqual(writes, [['theme', 'white'], ['weight', '600']]);
        assert.equal(white.getAttribute('aria-checked'), 'true');
        assert.equal(white.getAttribute('tabindex'), '0');
        assert.equal(panel.hidden, false);
        assert.equal(shadow.querySelector('.mktero-tab-view').dataset.paper, 'white');
        dispatchKeyboardEvent(white, 'ArrowRight');
        const selected = () => panel.querySelector('[data-reader-theme][aria-checked="true"]');
        assert.equal(selected().dataset.readerTheme, 'snow');
        dispatchKeyboardEvent(selected(), 'End');
        assert.equal(selected().dataset.readerTheme, 'dark');
        dispatchKeyboardEvent(selected(), 'ArrowDown');
        assert.equal(selected().dataset.readerTheme, 'auto');
        dispatchKeyboardEvent(selected(), 'ArrowUp');
        assert.equal(selected().dataset.readerTheme, 'dark');
        dispatchKeyboardEvent(selected(), 'Home');
        assert.equal(selected().dataset.readerTheme, 'auto');
        assert.equal(panel.querySelectorAll('[data-reader-theme][tabindex="0"]').length, 1);
        const weight = panel.querySelector('[data-reader-font-weight="600"]');
        assert.equal(weight.textContent, '600');
        assert.equal(weight.getAttribute('aria-label'), '600 Semibold');
        dispatchKeyboardEvent(weight, 'ArrowLeft');
        assert.deepEqual(writes.at(-1), ['weight', '500']);
        assert.equal(view.readerTheme, 'auto');
        dispatchKeyboardEvent(panel.querySelector('[data-reader-line-height="standard"]'), 'End');
        assert.equal(view.readerLineHeight, 'standard');
    }
    finally {
        view.destroy();
    }
});

test('keeps swatches and numeric weights when the reader language changes', () => {
    let locale = createLocalization({ zoteroLocale: 'en-US' });
    const model = createModel({ status: 'ready', progress: 100, markdown: 'Paper' });
    const { view, shadow } = createView(model, {}, {
        readerTheme: 'white',
        readerFontWeight: '500',
        localization: {
            get language() { return locale.language; },
            t: (key, variables) => locale.t(key, variables),
        },
    });
    try {
        locale = createLocalization({ zoteroLocale: 'zh-CN' });
        view.render(model);
        const white = shadow.querySelector('[data-reader-theme="white"]');
        assert.equal(white.getAttribute('aria-label'), '纯白，白底黑字');
        assert.equal(white.querySelector('.markdown-theme-swatch').dataset.paper, 'white');
        assert.ok(white.querySelector('.markdown-theme-check'));
        const weight = shadow.querySelector('[data-reader-font-weight="500"]');
        assert.equal(weight.textContent, '500');
        assert.equal(weight.getAttribute('aria-label'), '500 中等');
        assert.equal(weight.getAttribute('aria-checked'), 'true');
    }
    finally {
        view.destroy();
    }
});

test('adjusts line height, width, and alignment from the typography popover', () => {
    const persisted = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
    }), {}, {
        onReaderLineHeightChange: value => persisted.push(['lineHeight', value]),
        onReaderWidthChange: value => persisted.push(['width', value]),
        onReaderAlignmentChange: value => persisted.push(['alignment', value]),
    });

    try {
        const toggle = shadow.querySelector('#mktero-typography-toggle');
        const panel = shadow.querySelector('#mktero-typography-panel');
        assert.equal(toggle.getAttribute('aria-label'), 'Typography');
        assert.equal(panel.hidden, true);

        toggle.click();
        assert.equal(toggle.getAttribute('aria-expanded'), 'true');
        assert.equal(panel.hidden, false);
        assert.equal(
            panel.contains(shadow.querySelector('.markdown-reader-font-size')),
            true
        );
        assert.equal(
            panel.contains(shadow.querySelector('#mktero-reader-font-family')),
            true
        );

        shadow.querySelector('[data-reader-line-height="loose"]').click();
        shadow.querySelector('[data-reader-width="narrow"]').click();
        shadow.querySelector('[data-reader-alignment="justify"]').click();

        assert.deepEqual(persisted, [
            ['lineHeight', 'loose'],
            ['width', 'narrow'],
            ['alignment', 'justify'],
        ]);
        assert.equal(
            view.host.style.getPropertyValue('--reader-line-height'),
            '2.05'
        );
        assert.equal(view.host.style.getPropertyValue('--reader-width'), '45rem');
        assert.equal(
            view.host.style.getPropertyValue('--reader-text-align'),
            'justify'
        );
        assert.equal(
            shadow.querySelector('[data-reader-line-height="loose"]')
                .getAttribute('aria-checked'),
            'true'
        );
    }
    finally {
        view.destroy();
    }
});

test('shares the resolved theme across the reading surface and both side panels', () => {
    let media;
    let measures = 0;
    let originalMatchMedia;
    const { view, shadow, document } = createView(createModel({
        status: 'ready', progress: 100, markdown: 'Paper', sourceKind: 'markdown',
    }), {}, {
        readerTheme: 'white',
        configureWindow(win) {
            originalMatchMedia = win.matchMedia;
            media = new win.EventTarget();
            media.matches = true;
            win.matchMedia = () => media;
        },
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.requestMeasure = () => { measures += 1; };
            return editor;
        },
    });
    try {
        const tab = shadow.querySelector('.mktero-tab-view');
        const initial = measures;
        for (const selector of ['.markdown-outline', '.markdown-paper', '.markdown-notes']) {
            assert.equal(shadow.querySelector(selector).closest('[data-paper]'), tab);
        }
        assert.equal(tab.dataset.paper, 'white');
        assert.equal(tab.dataset.readerScheme, 'light');
        view.setReaderTheme('auto');
        assert.equal(tab.dataset.paper, 'dark');
        assert.equal(tab.dataset.readerScheme, 'dark');
        media.matches = false;
        media.dispatchEvent(new document.defaultView.Event('change'));
        assert.equal(tab.dataset.paper, 'soft');
        assert.equal(tab.dataset.readerScheme, 'light');
        assert.equal(view.readerTheme, 'auto');
        assert.equal(measures, initial);
        view.setReaderFontWeight('600');
        view.setReaderFontWeight('600');
        assert.equal(view.host.style.getPropertyValue('--reader-font-weight'), '600');
        assert.equal(measures, initial + 1);
        view.destroy();
        media.matches = true;
        media.dispatchEvent(new document.defaultView.Event('change'));
        assert.equal(tab.dataset.paper, 'soft');
    }
    finally {
        document.defaultView.matchMedia = originalMatchMedia;
        view.destroy();
    }
});

test('refreshes editor geometry after reader typography changes', () => {
    let measureRequests = 0;
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.requestMeasure = () => {
                measureRequests++;
            };
            return editor;
        },
    });

    try {
        const initialRequests = measureRequests;
        shadow.querySelector('#mktero-reader-font-increase').click();
        view.setReaderFont('cambria');
        view.setReaderFont('cambria');
        view.setReaderFontSize(view.readerFontSize);

        assert.equal(measureRequests, initialRequests + 2);
        view.setReaderLineHeight('loose');
        view.setReaderWidth('narrow');
        view.setReaderAlignment('justify');
        assert.equal(
            view.host.style.getPropertyValue('--reader-line-height'),
            '2.05'
        );
        assert.equal(view.host.style.getPropertyValue('--reader-width'), '45rem');
        assert.equal(
            view.host.style.getPropertyValue('--reader-text-align'),
            'justify'
        );
        assert.equal(measureRequests, initialRequests + 5);
    }
    finally {
        view.destroy();
    }
});

test('selects a font from the top toolbar without opening document actions', () => {
    const persistedFonts = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
    }), {}, {
        readerFont: 'georgia',
        onReaderFontChange: font => persistedFonts.push(font),
    });

    try {
        const trigger = shadow.querySelector('#mktero-reader-font-family');
        const listbox = shadow.querySelector('#mktero-reader-font-options');
        const toggle = shadow.querySelector('#mktero-document-actions');
        const options = [...(listbox?.querySelectorAll('[role="option"]') || [])];

        assert.equal(trigger.localName, 'button');
        assert.equal(trigger.getAttribute('aria-label'), 'Text font: Georgia');
        assert.equal(trigger.getAttribute('aria-haspopup'), 'listbox');
        assert.equal(trigger.getAttribute('aria-expanded'), 'false');
        assert.equal(
            trigger.querySelector('svg')?.getAttribute('data-lucide'),
            'chevron-down'
        );
        assert.equal(listbox.getAttribute('role'), 'listbox');
        assert.equal(listbox.hidden, true);
        assert.deepEqual(
            options.map(option => option.getAttribute('data-reader-font')),
            ['system-serif', 'georgia', 'cambria', 'times-new-roman']
        );
        assert.equal(
            shadow.host.style.getPropertyValue('--reader-font'),
            'Georgia, Cambria, "Times New Roman", serif'
        );
        assert.equal(
            listbox.querySelector('[data-reader-font="georgia"]')
                .getAttribute('aria-selected'),
            'true'
        );
        assert.equal(
            listbox.querySelector('[data-reader-font="georgia"] svg')
                ?.getAttribute('data-lucide'),
            'check'
        );
        dispatchMouseEvent(trigger, 'mousedown', 0);
        trigger.click();
        assert.equal(toggle.getAttribute('aria-expanded'), 'false');
        assert.equal(trigger.getAttribute('aria-expanded'), 'true');
        assert.equal(listbox.hidden, false);

        const cambria = listbox.querySelector('[data-reader-font="cambria"]');
        dispatchMouseEvent(cambria, 'mousedown', 0);
        cambria.click();

        assert.deepEqual(persistedFonts, ['cambria']);
        assert.equal(
            shadow.host.style.getPropertyValue('--reader-font'),
            'Cambria, Georgia, "Times New Roman", serif'
        );
        assert.equal(
            listbox.querySelector('[data-reader-font="cambria"]')
                .getAttribute('aria-selected'),
            'true'
        );
        assert.equal(trigger.textContent.trim(), 'Cambria');
        assert.equal(trigger.getAttribute('aria-expanded'), 'false');
        assert.equal(listbox.hidden, true);
        assert.equal(
            shadow.querySelector('#mktero-document-actions')
                .getAttribute('aria-expanded'),
            'false'
        );

        const ownerWindow = trigger.ownerDocument.defaultView;
        const outside = trigger.ownerDocument.createElement('div');
        trigger.ownerDocument.body.appendChild(outside);
        const outsidePress = new ownerWindow.Event('mousedown', {
            bubbles: true,
        });
        outside.dispatchEvent(outsidePress);
        assert.equal(
            shadow.querySelector('#mktero-document-actions')
                .getAttribute('aria-expanded'),
            'false'
        );
    }
    finally {
        view.destroy();
    }
});

for (const translated of [false, true]) {
    test(`keeps ${translated ? 'translated' : 'original'} font options open through window press capture`, () => {
        const persistedFonts = [];
        const { document, view, shadow } = createView(createModel({
            status: 'ready',
            progress: 100,
            markdown: '# Paper\n\nReadable text.',
            sourceKind: 'markdown',
            ...(translated ? {
                translationStatus: 'ready',
                translationView: 'translated',
                translationTargetLanguage: 'zh-CN',
                translatedMarkdown: '# 论文',
            } : {}),
        }), {}, {
            onReaderFontChange: font => persistedFonts.push(font),
        });

        try {
            const trigger = shadow.querySelector('#mktero-reader-font-family');
            const listbox = shadow.querySelector('#mktero-reader-font-options');
            const typography = shadow.querySelector('.markdown-typography');
            const font = translated ? 'songti-sc' : 'georgia';
            const option = listbox.querySelector(`[data-reader-font="${font}"]`);
            const label = option.querySelector('.markdown-reader-font-option-label');
            const path = [];
            for (let node = label; node; node = node.parentNode) path.push(node);
            path.push(view.host, document, document.defaultView);

            trigger.click();
            for (const type of ['pointerdown', 'mousedown']) {
                const event = new document.defaultView.Event(type, {
                    bubbles: true,
                    composed: true,
                });
                // Linkedom does not propagate a composed event out of a shadow
                // root. Deliver its path to the window's capture listener.
                Object.defineProperty(event, 'composedPath', {
                    value: () => path,
                });
                document.dispatchEvent(event);
                assert.equal(listbox.hidden, false, `${type} hid the font options`);
                assert.equal(trigger.getAttribute('aria-expanded'), 'true');
                assert.equal(typography.classList.contains('is-open'), true);
            }
            label.click();

            assert.equal(option.getAttribute('aria-selected'), 'true');
            assert.equal(listbox.hidden, true);
            assert.equal(typography.classList.contains('is-open'), true);
            assert.deepEqual(persistedFonts, translated ? [] : ['georgia']);
            assert.match(
                view.host.style.getPropertyValue(translated
                    ? '--reader-selected-translation-font'
                    : '--reader-font'),
                translated ? /^"Songti SC"/ : /^Georgia,/
            );
        }
        finally {
            view.destroy();
        }
    });
}

test('offers fonts for the current language only in translated mode', () => {
    const persistedFonts = [];
    const translatedModel = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        translationStatus: 'ready',
        translationView: 'original',
        translationTargetLanguage: 'zh-CN',
        translatedMarkdown: '# \u8bba\u6587',
        comparisonMarkdown: '# Paper\n\n# \u8bba\u6587',
        onTranslateDocument: () => {},
        onSetTranslationView: () => {},
    });
    const { view, shadow } = createView(translatedModel, {}, {
        readerFont: 'georgia',
        onReaderFontChange: font => persistedFonts.push(font),
    });
    const trigger = shadow.querySelector('#mktero-reader-font-family');
    const listbox = shadow.querySelector('#mktero-reader-font-options');
    const optionValues = () => [...listbox.querySelectorAll('[role="option"]')]
        .map(option => option.getAttribute('data-reader-font'));

    try {
        assert.deepEqual(optionValues(), [
            'system-serif',
            'georgia',
            'cambria',
            'times-new-roman',
        ]);
        assert.equal(trigger.textContent.trim(), 'Georgia');

        view.render({ ...translatedModel, translationView: 'translated' });
        assert.deepEqual(optionValues(), [
            'noto-serif-sc',
            'source-han-serif-sc',
            'songti-sc',
            'simsun',
        ]);
        assert.equal(trigger.textContent.trim(), 'Noto Serif SC');
        assert.equal(
            shadow.host.style.getPropertyValue('--reader-selected-translation-font'),
            'var(--reader-translation-font-zh-cn)'
        );

        const sourceHan = listbox.querySelector(
            '[data-reader-font="source-han-serif-sc"]'
        );
        sourceHan.click();
        assert.deepEqual(persistedFonts, []);
        assert.equal(trigger.textContent.trim(), 'Source Han Serif SC');
        assert.equal(sourceHan.getAttribute('aria-selected'), 'true');
        assert.match(
            shadow.host.style.getPropertyValue('--reader-selected-translation-font'),
            /^"Source Han Serif SC"/
        );

        view.render({ ...translatedModel, translationView: 'compare' });
        assert.deepEqual(optionValues(), [
            'system-serif',
            'georgia',
            'cambria',
            'times-new-roman',
        ]);
        assert.equal(trigger.textContent.trim(), 'Georgia');

        view.render({ ...translatedModel, translationView: 'translated' });
        assert.equal(trigger.textContent.trim(), 'Source Han Serif SC');

        trigger.click();
        let focusedElement = listbox.querySelector(
            '[data-reader-font="source-han-serif-sc"]'
        );
        let triggerFocuses = 0;
        Object.defineProperty(shadow, 'activeElement', {
            configurable: true,
            get: () => focusedElement,
        });
        trigger.focus = () => {
            triggerFocuses++;
            focusedElement = trigger;
        };
        view.render({
            ...translatedModel,
            translationView: 'translated',
            translationTargetLanguage: 'ja-JP',
        });
        assert.equal(triggerFocuses, 1);
        assert.equal(trigger.getAttribute('aria-expanded'), 'false');

        const languageOptions = [
            ['zh-TW', [
                'noto-serif-tc',
                'source-han-serif-tc',
                'songti-tc',
                'pmingliu',
            ], 'Noto Serif TC'],
            ['ja-JP', [
                'noto-serif-jp',
                'source-han-serif-jp',
                'yu-mincho',
                'hiragino-mincho',
            ], 'Noto Serif JP'],
            ['ko-KR', [
                'noto-serif-kr',
                'source-han-serif-k',
                'apple-myungjo',
                'batang',
            ], 'Noto Serif KR'],
            ...['es-ES', 'fr-FR', 'pt-BR'].map(language => ([
                language,
                ['stix-two-text', 'georgia', 'cambria', 'times-new-roman'],
                'STIX Two Text',
            ])),
        ];
        for (const [language, expectedOptions, expectedLabel]
            of languageOptions) {
            view.render({
                ...translatedModel,
                translationView: 'translated',
                translationTargetLanguage: language,
            });
            assert.deepEqual(optionValues(), expectedOptions, language);
            assert.equal(trigger.textContent.trim(), expectedLabel, language);
        }
    }
    finally {
        view.destroy();
    }
});

test('refreshes editor geometry after changing the translated font', () => {
    let measureRequests = 0;
    const translatedModel = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        translationStatus: 'ready',
        translationView: 'translated',
        translationTargetLanguage: 'zh-CN',
        translatedMarkdown: '# 论文',
        comparisonMarkdown: '# Paper\n\n# 论文',
        onTranslateDocument: () => {},
        onSetTranslationView: () => {},
    });
    const { view, shadow } = createView(translatedModel, {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.requestMeasure = () => {
                measureRequests++;
            };
            return editor;
        },
    });

    try {
        const initialRequests = measureRequests;
        const option = shadow.querySelector(
            '[data-reader-font="source-han-serif-sc"]'
        );
        option.click();

        assert.equal(measureRequests, initialRequests + 1);
    }
    finally {
        view.destroy();
    }
});

test('isolates translated font choices across Zotero windows', () => {
    const translatedModel = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        translationStatus: 'ready',
        translationView: 'translated',
        translationTargetLanguage: 'zh-CN',
        translatedMarkdown: '# \u8bba\u6587',
        comparisonMarkdown: '# Paper\n\n# \u8bba\u6587',
        onTranslateDocument: () => {},
        onSetTranslationView: () => {},
    });
    const first = createView(translatedModel);
    const second = createView(translatedModel);

    try {
        first.shadow.querySelector(
            '[data-reader-font="source-han-serif-sc"]'
        ).click();

        assert.equal(
            first.shadow.querySelector('#mktero-reader-font-family')
                .textContent.trim(),
            'Source Han Serif SC'
        );
        assert.equal(
            second.shadow.querySelector('#mktero-reader-font-family')
                .textContent.trim(),
            'Noto Serif SC'
        );
        assert.match(
            first.shadow.host.style.getPropertyValue(
                '--reader-selected-translation-font'
            ),
            /^"Source Han Serif SC"/
        );
        assert.equal(
            second.shadow.host.style.getPropertyValue(
                '--reader-selected-translation-font'
            ),
            'var(--reader-translation-font-zh-cn)'
        );
    }
    finally {
        first.view.destroy();
        second.view.destroy();
    }
});

test('operates the toolbar font picker from the keyboard', () => {
    const persistedFonts = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
    }), {}, {
        readerFont: 'georgia',
        onReaderFontChange: font => persistedFonts.push(font),
    });

    try {
        const toggle = shadow.querySelector('#mktero-document-actions');
        const trigger = shadow.querySelector('#mktero-reader-font-family');
        const listbox = shadow.querySelector('#mktero-reader-font-options');
        const georgia = listbox.querySelector('[data-reader-font="georgia"]');
        const cambria = listbox.querySelector('[data-reader-font="cambria"]');

        dispatchKeyboardEvent(trigger, 'ArrowDown');
        assert.equal(trigger.getAttribute('aria-expanded'), 'true');
        assert.equal(listbox.hidden, false);
        assert.equal(georgia.getAttribute('tabindex'), '0');

        dispatchKeyboardEvent(georgia, 'ArrowDown');
        assert.equal(georgia.getAttribute('tabindex'), '-1');
        assert.equal(cambria.getAttribute('tabindex'), '0');
        dispatchKeyboardEvent(cambria, 'Enter');

        assert.deepEqual(persistedFonts, ['cambria']);
        assert.equal(trigger.textContent.trim(), 'Cambria');
        assert.equal(trigger.getAttribute('aria-expanded'), 'false');
        assert.equal(listbox.hidden, true);
        assert.equal(toggle.getAttribute('aria-expanded'), 'false');

        dispatchKeyboardEvent(trigger, 'ArrowDown');
        dispatchKeyboardEvent(cambria, 'Escape');
        assert.equal(trigger.getAttribute('aria-expanded'), 'false');
        assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    }
    finally {
        view.destroy();
    }
});

test('keeps toolbar popovers mutually exclusive and closes them outside', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
        onReparse: () => {},
    }));

    try {
        const ownerWindow = document.defaultView;
        const toggle = shadow.querySelector('#mktero-document-actions');
        const trigger = shadow.querySelector('#mktero-reader-font-family');
        const listbox = shadow.querySelector('#mktero-reader-font-options');
        const outside = document.createElement('div');
        document.body.appendChild(outside);

        toggle.click();
        assert.equal(toggle.getAttribute('aria-expanded'), 'true');
        trigger.click();
        assert.equal(toggle.getAttribute('aria-expanded'), 'false');
        assert.equal(trigger.getAttribute('aria-expanded'), 'true');
        outside.dispatchEvent(new ownerWindow.Event('pointerdown', {
            bubbles: true,
        }));

        assert.equal(toggle.getAttribute('aria-expanded'), 'false');
        assert.equal(trigger.getAttribute('aria-expanded'), 'false');
        assert.equal(listbox.hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('isolates toolbar popovers across Zotero windows', () => {
    const createToolbarView = () => createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
        onReparse: () => {},
    }));
    const first = createToolbarView();
    const second = createToolbarView();

    try {
        const firstToggle = first.shadow.querySelector(
            '#mktero-document-actions'
        );
        const secondFont = second.shadow.querySelector(
            '#mktero-reader-font-family'
        );
        firstToggle.click();
        secondFont.click();

        assert.equal(firstToggle.getAttribute('aria-expanded'), 'true');
        assert.equal(secondFont.getAttribute('aria-expanded'), 'true');

        const firstOutsidePress = new first.document.defaultView.Event(
            'pointerdown',
            { bubbles: true },
        );
        first.document.body.dispatchEvent(firstOutsidePress);

        assert.equal(firstToggle.getAttribute('aria-expanded'), 'false');
        assert.equal(secondFont.getAttribute('aria-expanded'), 'true');
    }
    finally {
        first.view.destroy();
        second.view.destroy();
    }
});

test('resets the font picker when reader controls become unavailable', () => {
    const readyModel = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
        onReparse: () => {},
    });
    const { view, shadow } = createView(readyModel);

    try {
        const trigger = shadow.querySelector('#mktero-reader-font-family');
        const listbox = shadow.querySelector('#mktero-reader-font-options');
        const family = shadow.querySelector('.markdown-reader-font-family');

        trigger.click();
        assert.equal(trigger.getAttribute('aria-expanded'), 'true');
        assert.equal(listbox.hidden, false);

        view.render(createModel({
            status: 'loading',
            progress: 25,
            onReparse: () => {},
        }));

        assert.equal(family.hidden, true);
        assert.equal(trigger.getAttribute('aria-expanded'), 'false');
        assert.equal(listbox.hidden, true);

        view.render(readyModel);
        assert.equal(family.hidden, false);
        assert.equal(trigger.getAttribute('aria-expanded'), 'false');
        assert.equal(listbox.hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('removes document action outside-press listeners when destroyed', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper\n\nReadable text.',
        sourceKind: 'markdown',
    }));
    const ownerWindow = document.defaultView;
    const toggle = shadow.querySelector('#mktero-document-actions');
    const fontTrigger = shadow.querySelector('#mktero-reader-font-family');
    const outside = document.createElement('div');
    document.body.appendChild(outside);

    toggle.click();
    fontTrigger.click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(fontTrigger.getAttribute('aria-expanded'), 'true');
    view.destroy();

    outside.dispatchEvent(new ownerWindow.Event('pointerdown', {
        bubbles: true,
    }));
    outside.dispatchEvent(new ownerWindow.Event('mousedown', {
        bubbles: true,
    }));
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(fontTrigger.getAttribute('aria-expanded'), 'true');
});

test('clears a failed snapshot save status after reporting the error', async () => {
    let rejectSave;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onSaveSnapshot: () => new Promise((resolve, reject) => {
            rejectSave = reject;
        }),
    });
    const { view, shadow } = createView(model);
    const timers = [];
    const clearCalls = [];
    view.ownerWindow.setTimeout = (callback, delay) => {
        const timer = { callback, delay };
        timers.push(timer);
        return timer;
    };
    view.ownerWindow.clearTimeout = timer => clearCalls.push(timer);

    const toggle = shadow.querySelector('#mktero-document-actions');
    const save = shadow.querySelector('#mktero-save-snapshot');
    toggle.click();
    save.click();
    rejectSave(new Error('snapshot save failed'));
    await new Promise(resolve => setImmediate(resolve));

    const status = shadow.querySelector('.markdown-reader-action-status');
    assert.equal(status.hidden, false);
    assert.equal(status.textContent, 'The Zotero snapshot could not be saved.');
    assert.equal(timers.length, 1);
    assert.equal(timers[0].delay > 0, true);

    timers[0].callback();
    assert.equal(status.hidden, true);
    assert.equal(status.textContent, '');

    view.destroy();
    assert.deepEqual(clearCalls, []);
});

test('cancels a pending snapshot status dismissal when the view is destroyed', async () => {
    let rejectSave;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
        onSaveSnapshot: () => new Promise((resolve, reject) => {
            rejectSave = reject;
        }),
    });
    const { view, shadow } = createView(model);
    const timers = [];
    const clearCalls = [];
    view.ownerWindow.setTimeout = (callback, delay) => {
        const timer = { callback, delay };
        timers.push(timer);
        return timer;
    };
    view.ownerWindow.clearTimeout = timer => clearCalls.push(timer);

    shadow.querySelector('#mktero-document-actions').click();
    shadow.querySelector('#mktero-save-snapshot').click();
    rejectSave(new Error('snapshot save failed'));
    await new Promise(resolve => setImmediate(resolve));

    view.destroy();

    assert.equal(timers.length, 1);
    assert.deepEqual(clearCalls, [timers[0]]);
});

test('renders a saved HTML snapshot without exposing PDF actions or editing controls', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        renderMode: 'html',
        markdown: '',
        snapshotHTML: '<h1>Portable</h1><p>Read only.</p>',
        snapshotAssets: [],
        onReparse: null,
        onSaveSnapshot: null,
    }));

    try {
        assert.equal(shadow.querySelector('.markdown-reading-layout').hidden, true);
        assert.equal(shadow.querySelector('#mktero-snapshot').hidden, false);
        const paragraph = shadow.querySelector('#mktero-snapshot p');
        view.setReaderTheme('sepia');
        view.setReaderFontWeight('500');
        assert.equal(shadow.querySelector('[data-paper="sepia"] #mktero-snapshot p'), paragraph);
        assert.equal(paragraph.textContent, 'Read only.');
        assert.equal(view.host.style.getPropertyValue('--reader-font-weight'), '500');
        assert.match(
            shadow.querySelector('#mktero-snapshot').textContent,
            /Portable/
        );
        assert.equal(shadow.querySelector('.markdown-reader-actions').hidden, false);
        assert.equal(shadow.querySelector('.markdown-reader-font-size').hidden, false);
        assert.equal(shadow.querySelector('#mktero-document-actions').hidden, true);
        assert.equal(shadow.querySelector('#mktero-reparse').hidden, true);
        assert.equal(shadow.querySelector('#mktero-save-snapshot').hidden, true);
        assert.equal(shadow.querySelector('.cm-content').textContent, '');
    }
    finally {
        view.destroy();
    }
});

test('enhances code blocks in saved HTML snapshots', async () => {
    const copied = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        renderMode: 'html',
        snapshotHTML: '<pre><code class="language-javascript">'
            + 'const answer = 42;\n'
            + '</code></pre>',
        snapshotAssets: [],
        onCopyCode: code => copied.push(code),
    }));

    try {
        const block = shadow.querySelector(
            '#mktero-snapshot .cm-mktero-code-block'
        );
        const code = block.querySelector('code');
        const copyButton = block.querySelector('[data-action="copy-code"]');
        assert.equal(
            block.querySelector('.cm-mktero-code-language').textContent,
            'javascript'
        );
        assert.ok(copyButton);
        copyButton.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(copied, ['const answer = 42;\n']);
        assert.equal(copyButton.textContent, 'Copied');

        await new Promise(resolve => setImmediate(resolve));
        assert.equal(code.dataset.highlighted, 'true');
        const token = code.querySelector('.cm-mktero-code-token');
        assert.ok(token.style.getPropertyValue('--token-dark'));
        view.setReaderTheme('dark');
        view.setReaderTheme('white');
        assert.equal(code.querySelector('.cm-mktero-code-token'), token);
        assert.equal(code.textContent, 'const answer = 42;\n');
    }
    finally {
        view.destroy();
    }
});

test('enhances display formulas in saved HTML snapshots', async () => {
    const copied = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        renderMode: 'html',
        snapshotHTML: '<p>Before</p><pre class="math">$$E = mc^2$$</pre>',
        snapshotAssets: [],
        onCopyCode: code => copied.push(code),
    }));

    try {
        const block = shadow.querySelector(
            '#mktero-snapshot .cm-mktero-math-block'
        );
        assert.ok(block);
        assert.equal(
            block.querySelector('pre.math').textContent,
            '$$E = mc^2$$'
        );
        const copyButton = block.querySelector('[data-action="copy-math"]');
        assert.ok(copyButton);
        copyButton.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(copied, ['$$\nE = mc^2\n$$']);
        assert.equal(copyButton.textContent, 'LaTeX copied');
    }
    finally {
        view.destroy();
    }
});

test('enhances tables in saved HTML snapshots', async () => {
    const copied = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        renderMode: 'html',
        snapshotHTML: '<p>Before</p><table><tr><th>A</th><th>B</th></tr>'
            + '<tr><td>1</td><td>2</td></tr></table>',
        snapshotAssets: [],
        onCopyCode: code => copied.push(code),
    }));

    try {
        const wrapper = shadow.querySelector(
            '#mktero-snapshot .cm-mktero-table-copy-block'
        );
        assert.ok(wrapper);
        assert.equal(wrapper.querySelector('table').parentElement, wrapper);
        const markdownButton = wrapper.querySelector(
            '[data-action="copy-table-markdown"]'
        );
        const copyButton = wrapper.querySelector('[data-action="copy-table-csv"]');
        assert.ok(markdownButton);
        assert.ok(copyButton);
        markdownButton.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(copied, ['| A | B |\n| --- | --- |\n| 1 | 2 |']);
        assert.equal(markdownButton.textContent, 'Copied');
        copyButton.click();
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(copied, [
            '| A | B |\n| --- | --- |\n| 1 | 2 |',
            'A,B\r\n1,2',
        ]);
    }
    finally {
        view.destroy();
    }
});

test('sanitizes a modified snapshot before mounting it in the Zotero chrome', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        renderMode: 'html',
        snapshotHTML: '<script>window.pwned = true</script>'
            + '<img src="https://evil.example/image.png" onerror="alert(1)">'
            + '<a href="javascript:alert(1)">unsafe</a>'
            + '<a href="https://example.com">safe</a>',
        snapshotAssets: [],
        onReparse: null,
        onSaveSnapshot: null,
    }));

    try {
        const snapshot = shadow.querySelector('#mktero-snapshot');
        assert.equal(snapshot.querySelector('script'), null);
        assert.equal(snapshot.querySelector('img').getAttribute('src'), null);
        assert.equal(snapshot.querySelector('img').hasAttribute('onerror'), false);
        assert.equal(snapshot.querySelectorAll('a')[0].getAttribute('href'), null);
        assert.equal(
            snapshot.querySelectorAll('a')[1].getAttribute('href'),
            'https://example.com'
        );
    }
    finally {
        view.destroy();
    }
});

test('updates the visible annotation after Zotero saves a new color', async () => {
    const updates = [];
    const saved = [];
    let editorOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Important result.',
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Important',
                comment: 'Review this',
                color: '#ffd400',
                pageLabel: '4',
                ranges: [{ from: 0, to: 9 }],
            }],
            unmatched: [],
        },
        async onChangeAnnotationColor(annotationID, color) {
            saved.push({ annotationID, color });
        },
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument(document) {
                    updates.push(document);
                },
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    await editorOptions.changeAnnotationColor('HIGH0001', '#ff6666');

    assert.deepEqual(saved, [{
        annotationID: 'HIGH0001',
        color: '#ff6666',
    }]);
    assert.equal(model.annotationOverlay.matched[0].color, '#ff6666');
    assert.equal(
        updates.at(-1).annotationOverlay.matched[0].color,
        '#ff6666'
    );
    view.destroy();
});

test('updates the visible note after Zotero saves an annotation comment', async () => {
    const updates = [];
    const saved = [];
    let editorOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Important result.',
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Important',
                comment: '',
                color: '#ffd400',
                pageLabel: '4',
                ranges: [{ from: 0, to: 9 }],
            }],
            unmatched: [],
        },
        async onUpdateAnnotationComment(annotationID, comment) {
            saved.push({ annotationID, comment });
        },
    });
    const { view, shadow } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument(document) {
                    updates.push(document);
                },
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    await editorOptions.updateAnnotationComment(
        'HIGH0001',
        'Review this argument'
    );

    assert.deepEqual(saved, [{
        annotationID: 'HIGH0001',
        comment: 'Review this argument',
    }]);
    assert.equal(
        model.annotationOverlay.matched[0].comment,
        'Review this argument'
    );
    assert.equal(
        updates.at(-1).annotationOverlay.matched[0].comment,
        'Review this argument'
    );
    assert.match(
        shadow.querySelector('.markdown-notes-list').textContent,
        /Review this argument/
    );

    await editorOptions.updateAnnotationComment('HIGH0001', '');

    assert.deepEqual(saved.at(-1), {
        annotationID: 'HIGH0001',
        comment: '',
    });
    assert.equal(model.annotationOverlay.matched.length, 1);
    assert.equal(model.annotationOverlay.matched[0].comment, '');
    assert.doesNotMatch(
        shadow.querySelector('.markdown-notes-list').textContent,
        /Review this argument/
    );
    view.destroy();
});

test('creates and edits persistent local Markdown annotations', async () => {
    const updates = [];
    const actions = [];
    let editorOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Important result.',
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: 17,
            locations: [{ pageIndex: 4, bbox: [100, 100, 900, 220] }],
        }],
        annotationOverlay: { matched: [], unmatched: [] },
        async onCreateMarkdownAnnotation(annotation) {
            actions.push({ action: 'create', annotation });
            return {
                ...annotation,
                id: 'mktero-local-1',
                source: 'markdown',
                type: 'highlight',
                matchKind: 'local',
                sortIndex: '000000000000',
            };
        },
        async onUpdateMarkdownAnnotation(annotationID, changes) {
            actions.push({ action: 'update', annotationID, changes });
            const current = model.annotationOverlay.matched.find(annotation => (
                annotation.id === annotationID
            ));
            return { ...current, ...changes };
        },
        async onDeleteMarkdownAnnotation(annotationID) {
            actions.push({ action: 'delete', annotationID });
        },
    });
    const { view, shadow } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument(document) {
                    updates.push(document);
                },
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    await editorOptions.createMarkdownAnnotation({
        text: 'Important',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 9 }],
    });
    await editorOptions.updateAnnotationComment(
        'mktero-local-1',
        'Local note'
    );
    await editorOptions.changeAnnotationColor(
        'mktero-local-1',
        '#ff6666'
    );

    assert.equal(model.annotationOverlay.matched[0].comment, 'Local note');
    assert.equal(model.annotationOverlay.matched[0].color, '#ff6666');
    assert.match(shadow.querySelector('.markdown-notes-list').textContent, /Local note/);
    assert.deepEqual(actions.map(({ action }) => action), [
        'create',
        'update',
        'update',
    ]);
    assert.equal(actions[0].annotation.pdfPageIndexHint, 4);
    assert.equal(updates.at(-1).annotationOverlay.matched[0].source, 'markdown');

    await editorOptions.deleteAnnotation('mktero-local-1');

    assert.deepEqual(actions.at(-1), {
        action: 'delete',
        annotationID: 'mktero-local-1',
    });
    assert.deepEqual(model.annotationOverlay.matched, []);
    view.destroy();
});

test('adds visible surrounding text to a new Markdown annotation', async () => {
    const created = [];
    let editorOptions;
    const markdown = '**SUMMARY ANSWER:** Repeated result for this study.';
    const from = markdown.indexOf('Repeated result');
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown,
        annotationOverlay: { matched: [], unmatched: [] },
        async onCreateMarkdownAnnotation(annotation) {
            created.push(annotation);
            return {
                ...annotation,
                id: 'mktero-local-1',
                source: 'markdown',
                type: 'highlight',
                matchKind: 'local',
                sortIndex: String(from).padStart(12, '0'),
            };
        },
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    await editorOptions.createMarkdownAnnotation({
        text: 'Repeated result',
        comment: '',
        color: '#ffd400',
        ranges: [{ from, to: from + 'Repeated result'.length }],
    });

    assert.deepEqual(created[0].textQuote, {
        prefix: 'SUMMARY ANSWER: ',
        suffix: ' for this study.',
    });
    view.destroy();
});

test('rejects Markdown annotations created from the translation view', async () => {
    const created = [];
    let editorOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Original text.',
        translationStatus: 'ready',
        translationView: 'translated',
        translatedMarkdown: '译文。',
        translationTargetLanguage: 'zh-CN',
        async onCreateMarkdownAnnotation(annotation) {
            created.push(annotation);
            return annotation;
        },
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    await assert.rejects(
        editorOptions.createMarkdownAnnotation({
            text: '译文',
            color: '#ffd400',
            ranges: [{ from: 0, to: 2 }],
        }),
        /require original text/
    );
    assert.deepEqual(created, []);
    view.destroy();
});

test('removes the visible annotation after Zotero deletes it', async () => {
    const deleted = [];
    let editorOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Important result.',
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Important',
                comment: 'Review this',
                color: '#ffd400',
                pageLabel: '4',
                ranges: [{ from: 0, to: 9 }],
            }],
            unmatched: [],
        },
        async onDeleteAnnotation(annotationID) {
            deleted.push(annotationID);
        },
    });
    const { view, shadow } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return {
                setDocument() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });

    await editorOptions.deleteAnnotation('HIGH0001');

    assert.deepEqual(deleted, ['HIGH0001']);
    assert.deepEqual(model.annotationOverlay, { matched: [], unmatched: [] });
    assert.match(
        shadow.querySelector('.markdown-notes-list').textContent,
        /No annotations/
    );
    view.destroy();
});

test('resizes and toggles the Markdown outline from its edge', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Overview\n\n## Methods',
        sourceKind: 'markdown',
    }));
    const outline = shadow.querySelector('#mktero-outline');
    const resizer = shadow.querySelector('#mktero-outline-resizer');
    const toggle = shadow.querySelector('#mktero-outline-toggle');

    try {
        assert.ok(resizer);
        assert.ok(toggle);
        assert.equal(resizer.contains(toggle), false);
        assert.equal(resizer.parentElement, toggle.parentElement);
        assert.equal(resizer.getAttribute('role'), 'separator');
        assert.equal(resizer.getAttribute('aria-controls'), 'mktero-outline');
        assert.equal(resizer.getAttribute('aria-orientation'), 'vertical');
        assert.equal(resizer.getAttribute('aria-valuemin'), '180');
        assert.equal(resizer.getAttribute('aria-valuemax'), '480');
        assert.equal(resizer.getAttribute('aria-valuenow'), '256');
        assert.equal(toggle.textContent, '');
        assert.equal(
            toggle.querySelector('svg')?.getAttribute('data-lucide'),
            'chevron-left'
        );
        assert.equal(toggle.getAttribute('aria-controls'), 'mktero-outline');
        assert.equal(toggle.getAttribute('aria-expanded'), 'true');
        assert.equal(toggle.getAttribute('aria-label'), 'Collapse outline');
        assert.equal(outline.hidden, false);

        dispatchMouseEvent(resizer, 'mousedown', 256);
        dispatchMouseEvent(document.defaultView, 'mousemove', 376);
        dispatchMouseEvent(document.defaultView, 'mouseup', 376);

        assert.equal(resizer.getAttribute('aria-valuenow'), '376');
        assert.equal(
            outline.style.getPropertyValue('--outline-width'),
            '376px'
        );

        dispatchMouseEvent(toggle, 'mousedown', 376);
        dispatchMouseEvent(document.defaultView, 'mousemove', 416);
        dispatchMouseEvent(document.defaultView, 'mouseup', 416);
        assert.equal(resizer.getAttribute('aria-valuenow'), '376');

        dispatchKeyboardEvent(toggle, 'ArrowRight');
        dispatchKeyboardEvent(toggle, 'Enter');
        assert.equal(resizer.getAttribute('aria-valuenow'), '376');
        assert.equal(outline.hidden, false);

        toggle.click();
        assert.equal(outline.hidden, true);
        assert.equal(toggle.textContent, '');
        assert.equal(
            toggle.querySelector('svg')?.getAttribute('data-lucide'),
            'chevron-right'
        );
        assert.equal(toggle.getAttribute('aria-expanded'), 'false');
        assert.equal(toggle.getAttribute('aria-label'), 'Expand outline');
        assert.equal(resizer.getAttribute('aria-label'), 'Expand outline');

        toggle.click();
        assert.equal(outline.hidden, false);
        assert.equal(toggle.textContent, '');
        assert.equal(
            toggle.querySelector('svg')?.getAttribute('data-lucide'),
            'chevron-left'
        );
        assert.equal(toggle.getAttribute('aria-expanded'), 'true');
        assert.equal(resizer.getAttribute('aria-valuenow'), '376');
        assert.equal(
            outline.style.getPropertyValue('--outline-width'),
            '376px'
        );

        resizer.dispatchEvent(new document.defaultView.Event('dblclick', {
            bubbles: true,
            cancelable: true,
        }));
        assert.equal(outline.hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('resizes and toggles PDF notes from the right edge', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Annotated text',
        sourceKind: 'markdown',
    }));
    const notes = shadow.querySelector('#mktero-notes');
    const resizer = shadow.querySelector('#mktero-notes-resizer');
    const toggle = shadow.querySelector('#mktero-notes-toggle');

    try {
        assert.ok(notes);
        assert.ok(resizer);
        assert.ok(toggle);
        assert.equal(resizer.parentElement, toggle.parentElement);
        assert.equal(resizer.getAttribute('role'), 'separator');
        assert.equal(resizer.getAttribute('aria-controls'), 'mktero-notes');
        assert.equal(resizer.getAttribute('aria-orientation'), 'vertical');
        assert.equal(resizer.getAttribute('aria-valuemin'), '220');
        assert.equal(resizer.getAttribute('aria-valuemax'), '480');
        assert.equal(resizer.getAttribute('aria-valuenow'), '300');
        assert.equal(toggle.textContent, '');
        assert.equal(
            toggle.querySelector('svg')?.getAttribute('data-lucide'),
            'chevron-right'
        );
        assert.equal(toggle.getAttribute('aria-expanded'), 'true');
        assert.equal(toggle.getAttribute('aria-label'), 'Collapse notes');
        assert.equal(notes.hidden, false);

        dispatchMouseEvent(resizer, 'mousedown', 1000);
        dispatchMouseEvent(document.defaultView, 'mousemove', 900);
        dispatchMouseEvent(document.defaultView, 'mouseup', 900);

        assert.equal(resizer.getAttribute('aria-valuenow'), '400');
        assert.equal(
            notes.style.getPropertyValue('--notes-width'),
            '400px'
        );

        dispatchKeyboardEvent(resizer, 'ArrowRight');
        assert.equal(resizer.getAttribute('aria-valuenow'), '384');
        dispatchKeyboardEvent(resizer, 'ArrowLeft');
        assert.equal(resizer.getAttribute('aria-valuenow'), '400');
        dispatchKeyboardEvent(resizer, 'Home');
        assert.equal(resizer.getAttribute('aria-valuenow'), '220');
        dispatchKeyboardEvent(resizer, 'End');
        assert.equal(resizer.getAttribute('aria-valuenow'), '480');

        toggle.click();
        assert.equal(notes.hidden, true);
        assert.equal(toggle.textContent, '');
        assert.equal(
            toggle.querySelector('svg')?.getAttribute('data-lucide'),
            'chevron-left'
        );
        assert.equal(toggle.getAttribute('aria-expanded'), 'false');
        assert.equal(toggle.getAttribute('aria-label'), 'Expand notes');
        assert.equal(resizer.getAttribute('aria-label'), 'Expand notes');

        toggle.click();
        assert.equal(notes.hidden, false);
        assert.equal(toggle.textContent, '');
        assert.equal(
            toggle.querySelector('svg')?.getAttribute('data-lucide'),
            'chevron-right'
        );
        assert.equal(resizer.getAttribute('aria-valuenow'), '480');

        resizer.dispatchEvent(new document.defaultView.Event('dblclick', {
            bubbles: true,
            cancelable: true,
        }));
        assert.equal(notes.hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('does not resize PDF notes during a vertical scrollbar drag', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Annotated text',
        sourceKind: 'markdown',
    }));
    const notes = shadow.querySelector('#mktero-notes');
    const resizer = shadow.querySelector('#mktero-notes-resizer');

    try {
        dispatchMouseEvent(resizer, 'mousedown', 1000, 300);
        dispatchMouseEvent(document.defaultView, 'mousemove', 1014, 420);
        dispatchMouseEvent(document.defaultView, 'mouseup', 1014, 420);

        assert.equal(resizer.getAttribute('aria-valuenow'), '300');
        assert.equal(
            notes.style.getPropertyValue('--notes-width'),
            '300px'
        );
    }
    finally {
        view.destroy();
    }
});

test('cancels a notes resize when a gesture becomes vertical', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Annotated text',
        sourceKind: 'markdown',
    }));
    const notes = shadow.querySelector('#mktero-notes');
    const resizer = shadow.querySelector('#mktero-notes-resizer');

    try {
        dispatchMouseEvent(resizer, 'mousedown', 1000, 300);
        dispatchMouseEvent(document.defaultView, 'mousemove', 1010, 300);
        dispatchMouseEvent(document.defaultView, 'mousemove', 1012, 420);
        dispatchMouseEvent(document.defaultView, 'mouseup', 1012, 420);

        assert.equal(resizer.getAttribute('aria-valuenow'), '300');
        assert.equal(
            notes.style.getPropertyValue('--notes-width'),
            '300px'
        );
    }
    finally {
        view.destroy();
    }
});

function setUpNotesResize() {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Annotated text',
        sourceKind: 'markdown',
    }));
    return {
        document,
        view,
        win: document.defaultView,
        notes: shadow.querySelector('#mktero-notes'),
        resizer: shadow.querySelector('#mktero-notes-resizer'),
        scroller: shadow.querySelector('.cm-scroller'),
        workspace: shadow.querySelector('.markdown-workspace'),
        width: () => shadow.querySelector('#mktero-notes')
            .style.getPropertyValue('--notes-width'),
    };
}

test('keeps an active notes resize when the reflow makes the editor scroll', () => {
    // Widening the panel reflows the editor, and CodeMirror answers with
    // scroll events. They come from the drag itself and must not undo it.
    const ctx = setUpNotesResize();
    try {
        dispatchMouseEvent(ctx.resizer, 'mousedown', 1000, 300);
        dispatchMouseEvent(ctx.win, 'mousemove', 1010, 300);
        assert.equal(ctx.width(), '290px');

        ctx.scroller.dispatchEvent(new ctx.win.Event('scroll'));
        ctx.workspace.dispatchEvent(new ctx.win.Event('scroll'));
        ctx.document.dispatchEvent(new ctx.win.Event('scroll'));
        dispatchMouseEvent(ctx.win, 'mousemove', 1080, 300);
        dispatchMouseEvent(ctx.win, 'mouseup', 1080, 300);

        assert.equal(ctx.width(), '220px', 'the drag reached its target');
        assert.equal(ctx.resizer.getAttribute('aria-valuenow'), '220');
    }
    finally {
        ctx.view.destroy();
    }
});

test('still cancels an active notes resize when the user wheel-scrolls', () => {
    const ctx = setUpNotesResize();
    try {
        dispatchMouseEvent(ctx.resizer, 'mousedown', 1000, 300);
        dispatchMouseEvent(ctx.win, 'mousemove', 1010, 300);
        assert.equal(ctx.width(), '290px');

        ctx.scroller.dispatchEvent(new ctx.win.Event('wheel', { bubbles: true }));
        dispatchMouseEvent(ctx.win, 'mousemove', 1080, 300);
        dispatchMouseEvent(ctx.win, 'mouseup', 1080, 300);

        assert.equal(ctx.width(), '300px');
        assert.equal(ctx.resizer.getAttribute('aria-valuenow'), '300');
    }
    finally {
        ctx.view.destroy();
    }
});

test('cancels a notes press that scrolls before it starts dragging', () => {
    for (const target of ['scroller', 'workspace', 'document']) {
        const ctx = setUpNotesResize();
        try {
            dispatchMouseEvent(ctx.resizer, 'mousedown', 1000, 300);
            // No move yet: this is a press, not a drag, so a scroll means the
            // user grabbed the scrollbar next to the handle.
            (ctx[target]).dispatchEvent(new ctx.win.Event('scroll'));
            dispatchMouseEvent(ctx.win, 'mousemove', 1080, 300);
            dispatchMouseEvent(ctx.win, 'mouseup', 1080, 300);

            assert.equal(ctx.width(), '300px', `scroll on ${target}`);
        }
        finally {
            ctx.view.destroy();
        }
    }
});

test('tolerates vertical hand drift once a notes resize is under way', () => {
    const ctx = setUpNotesResize();
    try {
        dispatchMouseEvent(ctx.resizer, 'mousedown', 1000, 300);
        dispatchMouseEvent(ctx.win, 'mousemove', 1010, 300);
        // A short, slow adjustment where the pointer wanders further up or
        // down than it moves across. Vertical distance beats horizontal here,
        // which a strict "more vertical than horizontal" rule would treat as
        // a scrollbar drag and undo, though 40px is nowhere near one.
        dispatchMouseEvent(ctx.win, 'mousemove', 1020, 340);
        assert.equal(ctx.width(), '280px', 'the resize is still live');
        dispatchMouseEvent(ctx.win, 'mousemove', 1030, 345);
        dispatchMouseEvent(ctx.win, 'mouseup', 1030, 345);

        assert.equal(ctx.width(), '270px');
    }
    finally {
        ctx.view.destroy();
    }
});

test('cancels an active notes resize that turns decisively vertical', () => {
    const ctx = setUpNotesResize();
    try {
        dispatchMouseEvent(ctx.resizer, 'mousedown', 1000, 300);
        dispatchMouseEvent(ctx.win, 'mousemove', 1010, 300);
        assert.equal(ctx.width(), '290px');
        // 120px down against 12px across: a scrollbar drag, not a resize.
        dispatchMouseEvent(ctx.win, 'mousemove', 1012, 420);
        dispatchMouseEvent(ctx.win, 'mouseup', 1012, 420);

        assert.equal(ctx.width(), '300px');
        assert.equal(ctx.resizer.getAttribute('aria-valuenow'), '300');
    }
    finally {
        ctx.view.destroy();
    }
});

test('does not cancel a notes press on a sub-threshold diagonal jitter', () => {
    const ctx = setUpNotesResize();
    try {
        dispatchMouseEvent(ctx.resizer, 'mousedown', 1000, 300);
        // One pixel of sideways and downward jitter before the real drag.
        dispatchMouseEvent(ctx.win, 'mousemove', 1000, 301);
        dispatchMouseEvent(ctx.win, 'mousemove', 990, 303);
        dispatchMouseEvent(ctx.win, 'mouseup', 990, 303);

        assert.equal(ctx.width(), '310px');
    }
    finally {
        ctx.view.destroy();
    }
});

test('cancels a notes resize when the primary pointer button is released', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Annotated text',
        sourceKind: 'markdown',
    }));
    const notes = shadow.querySelector('#mktero-notes');
    const resizer = shadow.querySelector('#mktero-notes-resizer');

    try {
        dispatchMouseEvent(resizer, 'mousedown', 1000, 300);
        dispatchMouseEvent(document.defaultView, 'mousemove', 1010, 300, 1);
        assert.equal(
            notes.style.getPropertyValue('--notes-width'),
            '290px'
        );

        dispatchMouseEvent(document.defaultView, 'mousemove', 1080, 300, 0);
        dispatchMouseEvent(document.defaultView, 'mouseup', 1080, 300, 0);

        assert.equal(resizer.getAttribute('aria-valuenow'), '300');
        assert.equal(
            notes.style.getPropertyValue('--notes-width'),
            '300px'
        );
    }
    finally {
        view.destroy();
    }
});

test('cancels a notes resize when a move loses its vertical coordinate', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Annotated text',
        sourceKind: 'markdown',
    }));
    const notes = shadow.querySelector('#mktero-notes');
    const resizer = shadow.querySelector('#mktero-notes-resizer');

    try {
        dispatchMouseEvent(resizer, 'mousedown', 1000, 300);
        const event = new document.defaultView.Event('mousemove', {
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperties(event, {
            button: { value: 0 },
            clientX: { value: 1010 },
        });
        document.defaultView.dispatchEvent(event);
        dispatchMouseEvent(document.defaultView, 'mouseup', 1010, 300);

        assert.equal(resizer.getAttribute('aria-valuenow'), '300');
        assert.equal(
            notes.style.getPropertyValue('--notes-width'),
            '300px'
        );
    }
    finally {
        view.destroy();
    }
});

test('removes side panel scroll listeners when the view is destroyed', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Annotated text',
        sourceKind: 'markdown',
    }));
    const notes = shadow.querySelector('#mktero-notes');
    const resizer = shadow.querySelector('#mktero-notes-resizer');
    const workspace = shadow.querySelector('.markdown-workspace');

    dispatchMouseEvent(resizer, 'mousedown', 1000, 300);
    dispatchMouseEvent(document.defaultView, 'mousemove', 1010, 300);
    view.destroy();

    workspace.dispatchEvent(new document.defaultView.Event('scroll'));

    assert.equal(
        notes.style.getPropertyValue('--notes-width'),
        '290px'
    );
});

test('collapses side panels responsively and restores automatic changes', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Overview\n\n## Methods',
        sourceKind: 'markdown',
    }), {}, {
        configureWindow(window) {
            Object.defineProperty(window, 'innerWidth', {
                configurable: true,
                value: 800,
                writable: true,
            });
        },
    });
    const outline = shadow.querySelector('#mktero-outline');
    const notes = shadow.querySelector('#mktero-notes');
    const outlineToggle = shadow.querySelector('#mktero-outline-toggle');
    const notesToggle = shadow.querySelector('#mktero-notes-toggle');

    try {
        assert.equal(outline.hidden, true);
        assert.equal(notes.hidden, true);
        assert.equal(outlineToggle.getAttribute('aria-label'), 'Expand outline');
        assert.equal(notesToggle.getAttribute('aria-label'), 'Expand notes');

        outlineToggle.click();
        assert.equal(outline.hidden, false);
        assert.equal(outlineToggle.getAttribute('aria-label'), 'Collapse outline');

        document.defaultView.dispatchEvent(new document.defaultView.Event('resize'));
        assert.equal(outline.hidden, false);

        document.defaultView.innerWidth = 900;
        document.defaultView.dispatchEvent(new document.defaultView.Event('resize'));
        assert.equal(outline.hidden, false);
        assert.equal(notes.hidden, true);

        document.defaultView.innerWidth = 1200;
        document.defaultView.dispatchEvent(new document.defaultView.Event('resize'));
        assert.equal(outline.hidden, false);
        assert.equal(notes.hidden, false);
    }
    finally {
        view.destroy();
    }
});

test('isolates responsive panels across windows and cleans up resize listeners', () => {
    const first = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# First',
        sourceKind: 'markdown',
    }), {}, {
        configureWindow(window) {
            Object.defineProperty(window, 'innerWidth', {
                configurable: true,
                value: 800,
                writable: true,
            });
        },
    });
    const second = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Second',
        sourceKind: 'markdown',
    }), {}, {
        configureWindow(window) {
            Object.defineProperty(window, 'innerWidth', {
                configurable: true,
                value: 1200,
                writable: true,
            });
        },
    });

    try {
        assert.equal(first.shadow.querySelector('#mktero-outline').hidden, true);
        assert.equal(first.shadow.querySelector('#mktero-notes').hidden, true);
        assert.equal(second.shadow.querySelector('#mktero-outline').hidden, false);
        assert.equal(second.shadow.querySelector('#mktero-notes').hidden, false);
    }
    finally {
        first.view.destroy();
        first.document.defaultView.innerWidth = 1200;
        first.document.defaultView.dispatchEvent(
            new first.document.defaultView.Event('resize')
        );
        assert.equal(first.shadow.querySelector('#mktero-outline').hidden, true);
        assert.equal(first.shadow.querySelector('#mktero-notes').hidden, true);
        second.view.destroy();
    }
});

test('uses the measured Markdown container width for responsive panels', () => {
    let resizeObserverCallback;
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Paper',
        sourceKind: 'markdown',
    }), {}, {
        configureWindow(window) {
            Object.defineProperty(window, 'innerWidth', {
                configurable: true,
                value: 1400,
                writable: true,
            });
            window.ResizeObserver = class ResizeObserver {
                constructor(callback) {
                    this.callback = callback;
                }

                // The panels follow the observer on the view host; the
                // toolbar has its own on the reading pane.
                observe(target) {
                    if (!target?.classList?.contains('markdown-editor')) {
                        resizeObserverCallback = this.callback;
                    }
                }

                disconnect() {}
            };
        },
    });
    const outline = shadow.querySelector('#mktero-outline');
    const notes = shadow.querySelector('#mktero-notes');

    try {
        assert.equal(outline.hidden, false);
        assert.equal(notes.hidden, false);

        resizeObserverCallback([{ contentRect: { width: 800 } }]);
        assert.equal(outline.hidden, true);
        assert.equal(notes.hidden, true);

        resizeObserverCallback([{ contentRect: { width: 900 } }]);
        assert.equal(outline.hidden, false);
        assert.equal(notes.hidden, true);
    }
    finally {
        view.destroy();
        assert.equal(typeof resizeObserverCallback, 'function');
        document.defaultView.close?.();
    }
});

test('tracks the active outline and note while the editor viewport changes', () => {
    const markdown = '# Overview\n\nIntro.\n\n## Methods\n\nMethod text.';
    let editorOptions;
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Method text.',
                comment: '',
                color: '#ffd400',
                pageLabel: '1',
                ranges: [{ from: markdown.indexOf('Method text.'), to: markdown.length }],
            }],
            unmatched: [],
        },
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            editorOptions = options;
            return createTestInlineEditor(options);
        },
    });
    const outlineLinks = [...shadow.querySelectorAll('.markdown-outline-link')];
    const noteLink = shadow.querySelector('.markdown-note-link');

    try {
        assert.equal(outlineLinks[0].classList.contains('is-active'), true);
        assert.equal(outlineLinks[0].getAttribute('aria-current'), 'location');
        assert.equal(outlineLinks[1].classList.contains('is-active'), false);
        assert.equal(noteLink.classList.contains('is-active'), false);

        editorOptions.onViewportChange(markdown.indexOf('Method text.'));

        assert.equal(outlineLinks[0].classList.contains('is-active'), false);
        assert.equal(outlineLinks[1].classList.contains('is-active'), true);
        assert.equal(outlineLinks[1].getAttribute('aria-current'), 'location');
        assert.equal(noteLink.classList.contains('is-active'), true);
        assert.equal(noteLink.getAttribute('aria-current'), 'location');
    }
    finally {
        view.destroy();
    }
});

test('restores the current Markdown position after a reparse replaces the document', () => {
    const initialMarkdown = [
        '# Overview',
        '',
        'Original overview.',
        '',
        '# Methods',
        '',
        'Original methods.',
    ].join('\n');
    const replacementMarkdown = [
        '# Overview',
        '',
        'Added overview context.',
        '',
        '# Methods',
        '',
        'New methods.',
        '',
        '## Results',
    ].join('\n');
    const scrolledOffsets = [];
    let editorOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: initialMarkdown,
        sourceKind: 'markdown',
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = offset => scrolledOffsets.push(offset);
            return editor;
        },
    });

    const activeOffset = initialMarkdown.indexOf('Original methods.');
    editorOptions.onViewportChange(activeOffset);
    view.render({
        ...model,
        status: 'loading',
        progress: 30,
        preserveContent: true,
    });
    view.render({
        ...model,
        status: 'ready',
        progress: 100,
        markdown: replacementMarkdown,
        sourceKind: 'markdown',
    });

    assert.deepEqual(scrolledOffsets, [replacementMarkdown.indexOf('New methods.')]);

    view.render({
        ...model,
        status: 'ready',
        progress: 100,
        markdown: replacementMarkdown,
        sourceKind: 'markdown',
        annotationOverlay: {
            matched: [{ id: 'updated' }],
            unmatched: [],
        },
    });
    assert.deepEqual(scrolledOffsets, [replacementMarkdown.indexOf('New methods.')]);
    view.destroy();
});

test('restores a persisted Markdown reading offset when the document first becomes ready', () => {
    const markdown = [
        '# Overview',
        '',
        'Hello.',
        '',
        '# Methods',
        '',
        'Method text.',
    ].join('\n');
    const restoreReadingOffset = markdown.indexOf('Method text.');
    const scrolledOffsets = [];
    const { view } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        cacheKey: 'b'.repeat(64),
        sourceKind: 'markdown',
        restoreReadingOffset,
    }), {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = offset => scrolledOffsets.push(offset);
            return editor;
        },
    });

    assert.deepEqual(scrolledOffsets, [restoreReadingOffset]);
    view.destroy();
});

test('keeps the current viewport on the first annotation refresh', t => {
    const markdown = '# Introduction\n\nFirst paragraph.\n\nSecond paragraph.';
    const model = createModel({
        status: 'ready', markdown, sourceKind: 'markdown', progress: 100,
        onReadingPositionChange() {},
    });
    let viewportChanged;
    const { view } = createView(model, {}, {
        readingPositionDelay: 0,
        editorFactory(options) {
            viewportChanged = options.onViewportChange;
            return createTestInlineEditor(options);
        },
    });
    t.after(() => view.destroy());
    const offset = markdown.indexOf('Second');
    viewportChanged(offset);
    assert.equal(model.restoreReadingOffset, offset);
    view.render({ ...model, annotationOverlay: { matched: [], unmatched: [] } });
    assert.deepEqual(view.editor.scrolledOffsets, []);
});

test('keeps the saved reading position as the model restore target', () => {
    const markdown = [
        '# Overview',
        '',
        'Hello.',
        '',
        '# Methods',
        '',
        'Method text.',
    ].join('\n');
    const anchors = [];
    let editorOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown,
        cacheKey: 'b'.repeat(64),
        sourceKind: 'markdown',
        onReadingPositionChange: anchor => {
            anchors.push(anchor);
        },
    });
    const { view } = createView(model, {}, {
        readingPositionDelay: 0,
        editorFactory(options) {
            editorOptions = options;
            return createTestInlineEditor(options);
        },
    });

    editorOptions.onViewportChange(markdown.indexOf('Method text.'));

    assert.equal(anchors.length, 1);
    assert.equal(model.restoreReadingOffset, anchors[0].offset);
    editorOptions.onViewportChange(0);
    assert.equal(anchors.at(-1).offset, 0);
    assert.equal(model.restoreReadingOffset, 0);
    view.destroy();
});

test('starts from the beginning when the conversion key changes', () => {
    const initialMarkdown = [
        '# Overview',
        '',
        'Original overview.',
        '',
        '# Methods',
        '',
        'Original methods.',
    ].join('\n');
    const replacementMarkdown = [
        '# Overview',
        '',
        'Added overview context.',
        '',
        '# Methods',
        '',
        'New methods.',
    ].join('\n');
    const scrolledOffsets = [];
    let editorOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: initialMarkdown,
        cacheKey: 'b'.repeat(64),
        sourceKind: 'markdown',
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = offset => scrolledOffsets.push(offset);
            return editor;
        },
    });

    editorOptions.onViewportChange(initialMarkdown.indexOf('Original methods.'));
    view.render({
        ...model,
        cacheKey: 'c'.repeat(64),
        markdown: replacementMarkdown,
    });

    assert.equal(scrolledOffsets.at(-1), 0);
    view.destroy();
});

test('reports the current source reading position after viewport changes', () => {
    const markdown = [
        '# Overview',
        '',
        'Hello.',
        '',
        '# Methods',
        '',
        'Method text.',
    ].join('\n');
    const positions = [];
    let editorOptions;
    const { view } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        cacheKey: 'b'.repeat(64),
        sourceKind: 'markdown',
        onReadingPositionChange: anchor => positions.push(anchor),
    }), {}, {
        readingPositionDelay: 0,
        editorFactory(options) {
            editorOptions = options;
            return createTestInlineEditor(options);
        },
    });

    editorOptions.onViewportChange(markdown.indexOf('Method text.'));

    assert.equal(positions.at(-1)?.offset, markdown.indexOf('Method text.'));
    assert.equal(positions.at(-1)?.headingKey, 'methods');
    view.destroy();
});

test('uses the previous block ranges when a retry changes translation lengths', () => {
    const scrolledOffsets = [];
    let editorOptions;
    const oldRanges = [{
        id: 'first',
        sourceFrom: 0,
        sourceTo: 5,
        translatedFrom: 0,
        translatedTo: 5,
        comparisonSourceFrom: 0,
        comparisonSourceTo: 5,
        comparisonTranslationFrom: 7,
        comparisonTranslationTo: 12,
    }, {
        id: 'second',
        sourceFrom: 7,
        sourceTo: 17,
        translatedFrom: 7,
        translatedTo: 17,
        comparisonSourceFrom: 14,
        comparisonSourceTo: 24,
        comparisonTranslationFrom: 26,
        comparisonTranslationTo: 36,
    }];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: `${'S'.repeat(5)}\n\n${'T'.repeat(10)}`,
        sourceKind: 'markdown',
        translationStatus: 'partial',
        translationView: 'translated',
        translationBlocks: [{ id: 'first' }, { id: 'second' }],
        translationFailedBlocks: [{ id: 'first' }],
        translatedMarkdown: `${'A'.repeat(5)}\n\n${'B'.repeat(10)}`,
        comparisonMarkdown: '',
        translationBlockRanges: oldRanges,
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = offset => scrolledOffsets.push(offset);
            return editor;
        },
    });

    editorOptions.onViewportChange(10);
    view.render({
        ...model,
        translationStatus: 'ready',
        translationFailedBlocks: [],
        translatedMarkdown: `${'C'.repeat(30)}\n\n${'D'.repeat(20)}`,
        translationBlockRanges: [{
            ...oldRanges[0],
            translatedTo: 30,
        }, {
            ...oldRanges[1],
            translatedFrom: 32,
            translatedTo: 52,
        }],
    });

    assert.deepEqual(scrolledOffsets, [38]);
    view.destroy();
});

test('opens actions for the specific sidebar annotation when a highlight and underline overlap', () => {
    const opened = [];
    const markdown = 'A result.';
    const position = { text: markdown, ranges: [{ from: 0, to: markdown.length }], color: '#ffd400' };
    const { view, shadow } = createView(createModel({
        status: 'ready', progress: 100, markdown,
        annotationOverlay: {
            matched: [
                { ...position, id: 'HIGHLIGHT', type: 'highlight', comment: 'First' },
                { ...position, id: 'UNDERLINE', type: 'underline', comment: 'Second' },
            ],
            unmatched: [],
        },
    }), {}, {
        editorFactory(options) {
            return {
                ...createTestInlineEditor(options),
                openAnnotationActions: ({ annotation }) => opened.push(annotation.id),
            };
        },
    });

    try {
        const actions = shadow.querySelectorAll('.markdown-note-actions');
        assert.equal(actions.length, 2);
        for (const id of ['UNDERLINE', 'HIGHLIGHT']) {
            const button = shadow.querySelector(`.markdown-note-actions[data-annotation-id="${id}"]`);
            assert.match(button.getAttribute('aria-label'), new RegExp(id, 'i'));
            button.click();
        }
        assert.deepEqual(opened, ['UNDERLINE', 'HIGHLIGHT']);
    }
    finally {
        view.destroy();
    }
});

test('shows PDF notes safely and jumps matched notes to Markdown', () => {
    const scrolledOffsets = [];
    const annotationOverlay = {
        matched: [{
            id: 'HIGH0001',
            type: 'highlight',
            text: 'Important result',
            comment: '<img src=x onerror=alert(1)> Review this',
            color: '#ffd400',
            pageLabel: '4',
            pageIndex: 3,
            sortIndex: '00002',
            ranges: [{ from: 12, to: 28 }],
        }],
        unmatched: [{
            id: 'UNDER001',
            type: 'underline',
            text: 'Missing result',
            comment: 'Needs follow-up',
            color: '#2ea8e5',
            pageLabel: '',
            pageIndex: 1,
            sortIndex: '00001',
            reason: 'not-found',
        }],
    };
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Before text Important result after text.',
        annotationOverlay,
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = offset => scrolledOffsets.push(offset);
            return editor;
        },
    });
    const notes = shadow.querySelector('#mktero-annotations');
    const buttons = [...notes.querySelectorAll('.markdown-note-link')];

    try {
        assert.equal(notes.getAttribute('aria-label'), 'Annotations');
        assert.equal(
            shadow.querySelector('#mktero-outline').contains(notes),
            true
        );
        assert.equal(
            shadow.querySelector('#mktero-notes').contains(notes),
            false
        );
        assert.equal(buttons.length, 2);
        assert.equal(buttons[0].hasAttribute('disabled'), true);
        assert.match(buttons[0].textContent, /Page 2/);
        assert.match(buttons[0].textContent, /Missing result/);
        assert.match(buttons[0].textContent, /Not found in Markdown/);
        assert.equal(buttons[1].hasAttribute('disabled'), false);
        assert.match(buttons[1].textContent, /Page 4/);
        assert.match(buttons[1].textContent, /Important result/);
        assert.match(
            buttons[1].textContent,
            /<img src=x onerror=alert\(1\)> Review this/
        );
        assert.equal(buttons[1].querySelector('img'), null);
        assert.match(
            buttons[1].querySelector('.markdown-note-color')
                .getAttribute('style'),
            /--mktero-annotation-color:\s*#ffd400/
        );

        buttons[1].dispatchEvent(new document.defaultView.Event('click', {
            bubbles: true,
        }));
        assert.deepEqual(scrolledOffsets, [12]);

        view.render(createModel({
            status: 'ready',
            progress: 100,
            markdown: 'Updated note',
            annotationOverlay: {
                matched: [{
                    id: 'HIGH0002',
                    type: 'highlight',
                    text: 'Updated',
                    comment: '',
                    color: '#a28ae5',
                    pageLabel: '5',
                    pageIndex: 4,
                    sortIndex: '00001',
                    ranges: [{ from: 0, to: 7 }],
                }],
                unmatched: [],
            },
            sourceKind: 'markdown',
        }));
        const updated = notes.querySelectorAll('.markdown-note-link');
        assert.equal(updated.length, 1);
        assert.match(updated[0].textContent, /Updated/);
        updated[0].dispatchEvent(new document.defaultView.Event('click', {
            bubbles: true,
        }));
        assert.deepEqual(scrolledOffsets, [12, 12, 0]);
    }
    finally {
        view.destroy();
    }
});

test('labels ambiguous PDF notes separately from missing notes', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Repeated result.',
        annotationOverlay: {
            matched: [],
            unmatched: [{
                id: 'AMBIGUOUS01',
                type: 'highlight',
                text: 'Repeated result',
                comment: '',
                color: '#ffd400',
                pageLabel: '1',
                pageIndex: 0,
                sortIndex: '00001',
                reason: 'ambiguous',
            }],
        },
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            return createTestInlineEditor(options);
        },
    });

    try {
        const note = shadow.querySelector('.markdown-note-link');
        assert.equal(note?.hasAttribute('disabled'), true);
        assert.match(note?.textContent || '', /Multiple matches in Markdown/);
        assert.doesNotMatch(note?.textContent || '', /Not found in Markdown/);
    }
    finally {
        view.destroy();
    }
});

test('opens Zotero annotations in PDF from the notes panel', async () => {
    const opened = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Matched PDF note and pending local note.',
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Matched PDF note',
                comment: '',
                color: '#ffd400',
                pageLabel: '3',
                pageIndex: 2,
                sortIndex: '00001',
                ranges: [{ from: 0, to: 16 }],
            }, {
                id: 'mktero-pending-1',
                source: 'markdown',
                type: 'highlight',
                text: 'pending local note',
                comment: '',
                color: '#2ea8e5',
                ranges: [{ from: 21, to: 39 }],
                synchronization: { status: 'pending' },
            }],
            unmatched: [{
                id: 'UNDER001',
                type: 'underline',
                text: 'Missing PDF note',
                comment: '',
                color: '#2ea8e5',
                pageLabel: '7',
                pageIndex: 6,
                sortIndex: '00002',
                reason: 'not-found',
            }],
        },
        sourceKind: 'markdown',
        async onOpenAnnotationInPDF(annotationID) {
            opened.push(annotationID);
        },
    });
    const { document, view, shadow } = createView(model);

    try {
        const buttons = [
            ...shadow.querySelectorAll('.markdown-note-open-pdf'),
        ];
        assert.equal(buttons.length, 2);
        assert.deepEqual(
            buttons.map(button => button.getAttribute('data-annotation-id')),
            ['HIGH0001', 'UNDER001']
        );
        assert.equal(buttons[0].getAttribute('aria-label'), 'View in PDF');
        assert.equal(
            buttons[0].querySelector('svg')?.getAttribute('data-lucide'),
            'external-link'
        );

        buttons[1].dispatchEvent(new document.defaultView.Event('click', {
            bubbles: true,
        }));
        await Promise.resolve();
        await Promise.resolve();

        assert.deepEqual(opened, ['UNDER001']);
    }
    finally {
        view.destroy();
    }
});

test('shows local annotation synchronization status and retries failures', async () => {
    const retryCalls = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Pending note and failed note.',
        annotationOverlay: {
            matched: [{
                id: 'mktero-pending-1',
                source: 'markdown',
                type: 'highlight',
                text: 'Pending note',
                comment: '',
                color: '#ffd400',
                ranges: [{ from: 0, to: 12 }],
                synchronization: { status: 'pending' },
            }, {
                id: 'mktero-failed-1',
                source: 'markdown',
                type: 'highlight',
                text: 'failed note',
                comment: '',
                color: '#ff6666',
                ranges: [{ from: 17, to: 28 }],
                synchronization: {
                    status: 'failed',
                    reason: 'text-not-found',
                },
            }],
            unmatched: [],
        },
        sourceKind: 'markdown',
        async onRetryMarkdownAnnotationSynchronization(annotationID) {
            retryCalls.push(annotationID);
            return {
                id: annotationID,
                synchronization: { status: 'pending' },
            };
        },
    });
    const { document, view, shadow } = createView(model);

    try {
        assert.equal(
            shadow.querySelectorAll('.markdown-note-sync').length,
            2
        );
        const pending = shadow.querySelector('.markdown-note-sync--pending');
        const failed = shadow.querySelector('.markdown-note-sync--failed');
        assert.match(pending.textContent, /Pending Zotero sync/);
        assert.equal(
            pending.querySelector('svg')?.getAttribute('data-lucide'),
            'clock'
        );
        assert.match(failed.textContent, /PDF text not found/);
        assert.equal(
            failed.querySelector('svg')?.getAttribute('data-lucide'),
            'triangle-alert'
        );

        const retry = shadow.querySelector('.markdown-note-sync-retry');
        assert.equal(retry.getAttribute('type'), 'button');
        assert.equal(retry.getAttribute('data-annotation-id'), 'mktero-failed-1');
        assert.equal(retry.getAttribute('aria-label'), 'Retry Zotero sync');
        assert.equal(
            retry.querySelector('svg')?.getAttribute('data-lucide'),
            'refresh-cw'
        );

        retry.dispatchEvent(new document.defaultView.Event('click', {
            bubbles: true,
        }));
        await Promise.resolve();
        await Promise.resolve();

        assert.deepEqual(retryCalls, ['mktero-failed-1']);
        assert.equal(
            shadow.querySelectorAll('.markdown-note-sync-retry').length,
            0
        );
        assert.equal(
            shadow.querySelectorAll('.markdown-note-sync--pending').length,
            2
        );
    }
    finally {
        view.destroy();
    }
});

test('shows when the local PDF index is unavailable', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Selected text',
        annotationOverlay: {
            matched: [{
                id: 'mktero-failed-1',
                source: 'markdown',
                type: 'highlight',
                text: 'Selected text',
                comment: '',
                color: '#ffd400',
                ranges: [{ from: 0, to: 13 }],
                synchronization: {
                    status: 'failed',
                    reason: 'pdf-index-unavailable',
                },
            }],
            unmatched: [],
        },
        sourceKind: 'markdown',
    }));

    try {
        assert.match(
            shadow.querySelector('.markdown-note-sync--failed').textContent,
            /Local PDF index unavailable/
        );
    }
    finally {
        view.destroy();
    }
});

test('shows a live Markdown outline and scrolls to the selected heading', () => {
    const markdown = '# Overview\n\n## Methods\n\n### Results';
    const scrolledOffsets = [];
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = offset => scrolledOffsets.push(offset);
            return editor;
        },
    });
    const outline = shadow.querySelector('#mktero-outline');
    const buttons = [...outline.querySelectorAll('.markdown-outline-link')];

    assert.equal(outline.getAttribute('aria-label'), 'Markdown outline');
    assert.equal(shadow.querySelector('.markdown-outline-title').textContent, 'Outline');
    assert.deepEqual(buttons.map(button => button.textContent), [
        'Overview',
        'Methods',
        'Results',
    ]);
    assert.deepEqual(buttons.map(button => button.getAttribute('data-level')), [
        '1',
        '2',
        '3',
    ]);
    assert.deepEqual(buttons.map(button => button.getAttribute('style')), [
        '--outline-indent: 0px;',
        '--outline-indent: 12px;',
        '--outline-indent: 24px;',
    ]);

    buttons[1].dispatchEvent(new document.defaultView.Event('click', { bubbles: true }));
    assert.deepEqual(scrolledOffsets, [markdown.indexOf('## Methods')]);

    view.render(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Renamed\n\n## Updated',
        sourceKind: 'markdown',
    }));
    assert.deepEqual(
        [...outline.querySelectorAll('.markdown-outline-link')]
            .map(button => button.textContent),
        ['Renamed', 'Updated']
    );
    view.destroy();
});

test('renders inline math in outline headings and note quotes', () => {
    const markdown = '# An Introduction to B $^{\\varepsilon}$-trees\n\nPD-1 $^{+}$ cells.';
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
        annotationOverlay: {
            matched: [{
                id: 'note-math',
                source: 'pdf',
                type: 'highlight',
                text: 'PD-1 $^{+}$ cells',
                comment: '',
                color: '#ffd400',
                ranges: [{ from: markdown.indexOf('PD-1'), to: markdown.length - 1 }],
            }],
            unmatched: [],
        },
    }));
    try {
        const heading = shadow.querySelector('.markdown-outline-link');
        assert.ok(heading.querySelector('.math-inline math'));
        assert.equal(heading.textContent.includes('$'), false);
        assert.equal(heading.getAttribute('title'), 'An Introduction to B ε-trees');

        const quote = shadow.querySelector('.markdown-note-quote');
        assert.ok(quote.querySelector('.math-inline math'));
        assert.equal(quote.textContent.includes('$^{+}$'), false);
        const button = quote.closest('button');
        assert.match(button.getAttribute('aria-label') || '', /PD-1 \+ cells/u);
        assert.equal(button.getAttribute('aria-label').includes('$'), false);
    }
    finally {
        view.destroy();
    }
});

test('quotes the highlighted source text in the bilingual view', () => {
    const markdown = 'First paragraph.\n\nSecond paragraph with a highlight.';
    const highlight = 'a highlight';
    const from = markdown.indexOf(highlight);
    const comparisonMarkdown = [
        'First paragraph.',
        '第一段。',
        'Second paragraph with a highlight.',
        '第二段，带高亮。',
    ].join('\n\n');
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
        annotationOverlay: {
            matched: [{
                id: 'note-compare',
                source: 'pdf',
                type: 'highlight',
                text: highlight,
                comment: '',
                color: '#ffd400',
                ranges: [{ from, to: from + highlight.length }],
            }],
            unmatched: [],
        },
        translationStatus: 'ready',
        translationView: 'original',
        translationTargetLanguage: 'zh-CN',
        translatedMarkdown: '第一段。\n\n第二段，带高亮。',
        comparisonMarkdown,
        translationBlockRanges: [{
            id: 'first',
            sourceFrom: 0,
            sourceTo: 16,
            translatedFrom: 0,
            translatedTo: 4,
            comparisonSourceFrom: 0,
            comparisonSourceTo: 16,
            comparisonTranslationFrom: 18,
            comparisonTranslationTo: 22,
        }, {
            id: 'second',
            sourceFrom: 18,
            sourceTo: markdown.length,
            translatedFrom: 6,
            translatedTo: 14,
            comparisonSourceFrom: 24,
            comparisonSourceTo: 24 + markdown.length - 18,
            comparisonTranslationFrom: 26 + markdown.length - 18,
            comparisonTranslationTo: comparisonMarkdown.length,
        }],
    });
    const { view, shadow } = createView(model);
    try {
        const quote = () => shadow.querySelector('.markdown-note-quote')?.textContent;
        assert.equal(quote(), highlight);
        view.render({ ...model, translationView: 'compare' });
        assert.equal(quote(), highlight);
    }
    finally {
        view.destroy();
    }
});

test('keeps outline headings and quotes without math as plain text', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Costs of $5 and $6\n\nBody.',
        sourceKind: 'markdown',
    }));
    try {
        const heading = shadow.querySelector('.markdown-outline-link');
        assert.equal(heading.querySelector('math'), null);
        assert.equal(heading.textContent, 'Costs of $5 and $6');
    }
    finally {
        view.destroy();
    }
});

test('aligns the Markdown outline to unique PDF bookmarks', () => {
    const markdown = [
        '# Discussion',
        '',
        '# Introduction',
        '',
        '# Methods',
        '',
        '# Results',
    ].join('\n');
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
        pdfOutline: [
            { title: '1. Introduction', items: [
                { title: 'Methods', items: [] },
            ] },
            { title: 'Results', items: [] },
        ],
    }));
    const buttons = [...shadow.querySelectorAll('.markdown-outline-link')];

    assert.deepEqual(buttons.map(button => button.textContent), [
        'Discussion',
        'Introduction',
        'Methods',
        'Results',
    ]);
    assert.deepEqual(buttons.map(button => button.getAttribute('data-level')), [
        '1',
        '1',
        '2',
        '1',
    ]);
    view.destroy();
});

test('uses one outline in all reading views and projects recovered heading jumps', () => {
    const markdown = [
        '# Paper', '', '## Abstract', '', 'Summary text.', '',
        '## Contents', '', '1 Introduction 4', '',
        'Section begins here.', '', '## 2 Methods', '', 'Methods text.',
    ].join('\n');
    const localized = new Map([
        ['# Paper', '# 论文'],
        ['## Abstract', '## 摘要'],
        ['Summary text.', '摘要正文。'],
        ['## Contents', '## 目录'],
        ['Section begins here.', '本节从此处开始。'],
        ['## 2 Methods', '## 2 方法'],
        ['Methods text.', '方法正文。'],
    ]);
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const translations = blocks.filter(block => block.translatable).map(block => ({
        id: block.id, markdown: localized.get(block.markdown) || block.markdown,
    }));
    const views = createDocumentTranslationViews(markdown, blocks, translations, {
        targetLanguage: 'zh-CN',
    });
    const sourceOffset = markdown.indexOf('Section begins');
    const model = createModel({
        status: 'ready', progress: 100, markdown, sourceKind: 'markdown',
        documentStructure: 'mineru-ir-v1',
        translationStatus: 'ready', translationTargetLanguage: 'zh-CN',
        translationBlocks: translations,
        translationBlockRanges: views.blockRanges,
        translatedMarkdown: views.translatedMarkdown,
        comparisonMarkdown: views.comparisonMarkdown,
        comparisonSourceRanges: views.comparisonSourceRanges,
        comparisonTranslationRanges: views.comparisonTranslationRanges,
        pdfOutline: [{
            title: 'Introduction', items: [],
            heading: { text: '1 Introduction', pageIndex: 3, bbox: [100, 95, 320, 115] },
        }],
        sourceMap: [{
            type: 'text', markdownFrom: sourceOffset,
            markdownTo: sourceOffset + 'Section begins here.'.length,
            locations: [{ pageIndex: 3, bbox: [105, 140, 700, 170] }],
        }],
    });
    const jumps = [];
    const { view, shadow } = createView(model, {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = offset => jumps.push(offset);
            return editor;
        },
    });
    try {
        const sourceLabels = ['Paper', 'Abstract', 'Contents', '1 Introduction', '2 Methods'];
        const modes = [
            ['original', sourceLabels, sourceOffset],
            ['translated', ['论文', '摘要', '目录', '1 引言', '2 方法'],
                views.translatedMarkdown.indexOf('本节从此处开始。')],
            ['compare', sourceLabels, views.comparisonMarkdown.indexOf('Section begins here.')],
        ];
        for (const [mode, labels, offset] of modes) {
            view.render({ ...model, translationView: mode });
            const buttons = [...shadow.querySelectorAll('.markdown-outline-link')];
            assert.deepEqual(buttons.map(button => button.textContent), labels);
            assert.deepEqual(buttons.map(button => button.dataset.level), ['1', '2', '2', '1', '2']);
            assert.ok(offset >= 0);
            buttons[3].click();
            assert.equal(jumps.at(-1), offset);
        }
    }
    finally {
        view.destroy();
    }
});

test('switches the outline between headings and captioned figures', () => {
    const markdown = [
        '# Methods',
        '',
        'See Figure 1.',
        '',
        '![Figure 1. PRISMA flowchart](images/flow.png)',
        '',
        '| Model | Accuracy |',
        '| --- | ---: |',
        '| LLaMA | 0.72 |',
        '',
        'Table 1. Open-source model performance',
    ].join('\n');
    const scrolledOffsets = [];
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = offset => scrolledOffsets.push(offset);
            return editor;
        },
    });
    const outline = shadow.querySelector('#mktero-outline');
    const headingsTab = shadow.querySelector(
        '.markdown-outline-segment[data-outline-segment="headings"]'
    );
    const figuresTab = shadow.querySelector(
        '.markdown-outline-segment[data-outline-segment="figures"]'
    );

    assert.equal(headingsTab.getAttribute('aria-selected'), 'true');
    assert.equal(figuresTab.getAttribute('aria-selected'), 'false');
    assert.deepEqual(
        [...outline.querySelectorAll('.markdown-outline-link')]
            .map(button => button.textContent),
        ['Methods']
    );

    figuresTab.dispatchEvent(new document.defaultView.Event('click', {
        bubbles: true,
    }));
    const figureButtons = [...outline.querySelectorAll('.markdown-outline-link')];
    assert.equal(headingsTab.getAttribute('aria-selected'), 'false');
    assert.equal(figuresTab.getAttribute('aria-selected'), 'true');
    assert.deepEqual(
        figureButtons.map(button => (
            button.querySelector('.markdown-outline-caption')?.textContent
            || button.textContent
        )),
        [
            'Figure 1. PRISMA flowchart',
            'Table 1. Open-source model performance',
        ]
    );

    figureButtons[1].dispatchEvent(new document.defaultView.Event('click', {
        bubbles: true,
    }));
    assert.deepEqual(scrolledOffsets, [markdown.indexOf('| Model |')]);

    view.render(createModel({
        status: 'ready',
        progress: 100,
        markdown: `${markdown}\n\n![Figure 2. Architecture](images/arch.png)`,
        sourceKind: 'markdown',
    }));
    assert.equal(figuresTab.getAttribute('aria-selected'), 'true');
    assert.deepEqual(
        [...outline.querySelectorAll('.markdown-outline-link')]
            .map(button => (
                button.querySelector('.markdown-outline-caption')?.textContent
                || button.textContent
            )),
        [
            'Figure 1. PRISMA flowchart',
            'Table 1. Open-source model performance',
            'Figure 2. Architecture',
        ]
    );
    view.destroy();
});

test('shows local thumbnails for outline figures and tables', () => {
    const markdown = [
        '![Figure 1. PRISMA flowchart](images/flow.png)',
        '',
        '| Model | Accuracy |',
        '| --- | ---: |',
        '| LLaMA | 0.72 |',
        '',
        'Table 1. Open-source model performance',
    ].join('\n');
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        assets: [{
            path: 'images/flow.png',
            mimeType: 'image/png',
            data: new Uint8Array([1, 2, 3]),
        }],
        sourceKind: 'markdown',
    }), {}, {
        configureWindow(window) {
            window.URL = {
                createObjectURL() {
                    return 'blob:mktero-outline-figure';
                },
                revokeObjectURL() {},
            };
            window.Blob = globalThis.Blob;
        },
    });
    const figuresTab = shadow.querySelector(
        '.markdown-outline-segment[data-outline-segment="figures"]'
    );
    figuresTab.dispatchEvent(new figuresTab.ownerDocument.defaultView.Event('click', {
        bubbles: true,
    }));
    const buttons = [...shadow.querySelectorAll('.markdown-outline-link')];
    const figureThumb = buttons[0].querySelector('.markdown-outline-thumb');
    const figureCaption = buttons[0].querySelector('.markdown-outline-caption');
    const tableThumb = buttons[1].querySelector('.markdown-outline-thumb');
    const tableCaption = buttons[1].querySelector('.markdown-outline-caption');

    assert.equal(figureThumb.getAttribute('src'), 'blob:mktero-outline-figure');
    assert.equal(figureThumb.getAttribute('alt'), '');
    assert.equal(figureCaption.textContent, 'Figure 1. PRISMA flowchart');
    assert.equal(
        tableThumb.classList.contains('markdown-outline-table-thumb'),
        true
    );
    assert.equal(tableThumb.querySelector('table')?.textContent.includes('LLaMA'), true);
    assert.equal(tableCaption.textContent, 'Table 1. Open-source model performance');
    view.destroy();
});

test('shows an empty figures outline when Markdown has no captioned figures', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Methods\n\nParagraph only.',
        sourceKind: 'markdown',
    }));
    const figuresTab = shadow.querySelector(
        '.markdown-outline-segment[data-outline-segment="figures"]'
    );
    figuresTab.dispatchEvent(new document.defaultView.Event('click', {
        bubbles: true,
    }));

    assert.equal(shadow.querySelectorAll('.markdown-outline-link').length, 0);
    assert.equal(
        shadow.querySelector('.markdown-outline-empty').textContent,
        'No figures or tables'
    );
    view.destroy();
});

test('shows an empty outline state when Markdown has no headings', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Paragraph only.',
        sourceKind: 'markdown',
    }));

    assert.equal(shadow.querySelectorAll('.markdown-outline-link').length, 0);
    assert.equal(shadow.querySelector('.markdown-outline-empty').textContent, 'No headings');
    assert.equal(shadow.querySelectorAll('.markdown-note-link').length, 0);
    assert.equal(shadow.querySelector('.markdown-notes-empty').textContent, 'No annotations');
    view.destroy();
});

test('mounts the Markdown UI in an isolated inline shadow root', () => {
    const { view, shadow } = createView();

    assert.equal(view.root.localName, 'div');
    assert.equal(view.root.getAttribute('role'), 'region');
    assert.equal(shadow.querySelector('link[rel="stylesheet"]'), null);
    assert.equal(
        shadow.querySelector('style[data-mktero-styles="embedded"]').textContent,
        MARKDOWN_STYLES
    );
    assert.equal(shadow.querySelector('#mktero-loading').getAttribute('role'), 'status');
    assert.equal(shadow.querySelector('#mktero-status'), null);
    assert.equal(shadow.querySelector('#mktero-save-status'), null);
    assert.equal(shadow.querySelector('#mktero-title'), null);
    assert.ok(shadow.querySelector('#mktero-reparse'));
    assert.equal(shadow.querySelector('.markdown-reader-actions').hidden, true);
    assert.equal(shadow.querySelector('#mktero-copy'), null);
    assert.equal(shadow.querySelector('#mktero-show-preview'), null);
    assert.equal(shadow.querySelector('#mktero-show-source'), null);
    assert.ok(!shadow.querySelector('.app-header'));
    assert.ok(!shadow.querySelector('.source-actions'));
    assert.ok(!shadow.querySelector('#mktero-editor-toolbar'));
    assert.ok(shadow.querySelector('#mktero-editor .cm-content'));
    assert.equal(shadow.querySelector('.markdown-workspace').hidden, true);
    assert.ok(shadow.querySelector('#mktero-outline-resizer'));
    assert.ok(shadow.querySelector('#mktero-notes-resizer'));
    assert.ok(!shadow.querySelector('#mktero-toggle-outline'));
    assert.ok(!shadow.querySelector('#mktero-save'));
    view.destroy();
});

test('embeds bundled CSS directly in the Markdown shadow root', () => {
    const stylesheetText = ':host { color: rgb(12 34 56); }';
    const { shadow } = createView(createModel(), {}, { stylesheetText });

    assert.equal(shadow.querySelector('link[rel="stylesheet"]'), null);
    assert.equal(
        shadow.querySelector('style[data-mktero-styles="embedded"]').textContent,
        stylesheetText
    );
});

test('fails clearly when bundled Markdown CSS is unavailable', () => {
    assert.throws(
        () => createView(createModel(), {}, { stylesheetText: '' }),
        /bundled Markdown styles are unavailable/
    );
});

test('uses a flexing XUL layout root in the Zotero main document', () => {
    const xulCalls = [];
    const { view } = createView(createModel(), {}, { xul: true, xulCalls });

    assert.equal(view.root.localName, 'vbox');
    assert.deepEqual(xulCalls, ['vbox']);
    assert.equal(view.root.getAttribute('data-test-xul-element'), 'true');
    assert.equal(view.root.getAttribute('flex'), '1');
    assert.equal(view.root.firstElementChild, view.host);
    assert.ok(view.host.shadowRoot.querySelector('#mktero-loading'));
    view.destroy();
});

test('replaces loading state with cached Markdown as soon as the model is ready', () => {
    const { view, shadow } = createView();

    view.render(createModel({
        title: 'Example Paper',
        status: 'ready',
        progress: 100,
        markdown: '# Example Paper\n\nConverted.',
        sourceKind: 'markdown',
        cacheHit: true,
    }));

    assert.equal(shadow.querySelector('#mktero-loading').hidden, true);
    assert.equal(shadow.querySelector('.markdown-workspace').hidden, false);
    assert.equal(shadow.querySelector('#mktero-status'), null);
    assert.equal(
        shadow.querySelector('.cm-content').textContent,
        '# Example Paper\n\nConverted.'
    );
    view.destroy();
});

test('updates conversion progress directly in the inline view', () => {
    const { view, shadow } = createView();

    view.render(createModel({ progress: 10 }));

    const spinner = shadow.querySelector('.loading-spinner');
    assert.equal(spinner?.localName, 'svg');
    assert.equal(spinner?.getAttribute('data-lucide'), 'loader-circle');
    assert.equal(
        shadow.querySelector('#mktero-loading-detail').textContent,
        'The PDF is being converted to Markdown.'
    );
    assert.equal(shadow.querySelector('#mktero-loading-progress').value, 10);
    assert.equal(shadow.querySelector('#mktero-loading-progress-label').textContent, '10%');
});

test('shows local import copy from the initial render through progress updates in both languages', () => {
    for (const locale of ['en-US', 'zh-CN']) {
        const localization = createLocalization({ zoteroLocale: locale });
        const operation = 'import-llm-cache';
        const { view, shadow } = createView(createModel({ operation }), {}, { localization });
        try {
            for (const progress of [0, 5, 10, 42, 95, 97, 100]) {
                if (progress > 0) {
                    view.render({
                        ...view.model,
                        ...createConversionProgressChanges(progress, { operation }),
                    });
                }
                assert.equal(shadow.querySelector('#mktero-loading-title').textContent, localization.t('importLLM.working'));
                assert.equal(shadow.querySelector('#mktero-loading-hint').textContent, localization.t('importLLM.hint'));
                assert.equal(shadow.querySelector('#mktero-loading-progress').value, progress);
                assert.doesNotMatch(shadow.querySelector('#mktero-loading-detail').textContent, /upload|download|conversion service|上传|下载|转换服务|解析服务/i);
            }
            view.render(createModel());
            assert.equal(shadow.querySelector('#mktero-loading-title').textContent, localization.t('loading.convertingTitle'));
            assert.equal(shadow.querySelector('#mktero-loading-hint').textContent, localization.t('loading.defaultHint'));
            assert.equal(shadow.querySelector('#mktero-loading-detail').textContent, localization.t('loading.preparing'));
        }
        finally {
            view.destroy();
        }
    }
});

test('renders local import progress in both languages and releases the preserved workspace', () => {
    for (const locale of ['en-US', 'zh-CN']) {
        const localization = createLocalization({ zoteroLocale: locale });
        const { view, shadow } = createView(createModel({
            status: 'ready', progress: 100, markdown: '# Previous', sourceKind: 'markdown',
        }), {}, { localization });
        try {
            for (const progress of [0, 5, 10, 95, 97, 100]) {
                view.render({
                    ...view.model,
                    status: 'loading',
                    operation: 'import-llm-cache',
                    progress,
                    preserveContent: true,
                    resumingTask: true,
                });
                assert.equal(shadow.querySelector('#mktero-loading-title').textContent, localization.t('importLLM.working'));
                assert.doesNotMatch(shadow.querySelector('#mktero-loading-detail').textContent, /upload|download|conversion service|上传|下载|转换服务|解析服务/i);
                assert.equal(shadow.querySelector('#mktero-loading-hint').textContent, localization.t('importLLM.lockedHint'));
                assert.equal(shadow.querySelector('.cm-content').textContent, '# Previous');
                assert.equal(shadow.querySelector('.markdown-workspace').inert, true);
                assert.equal(shadow.querySelector('#mktero-loading-progress').value, progress);
            }
            view.render({ ...view.model, status: 'ready', operation: null, preserveContent: false });
            assert.equal(shadow.querySelector('.markdown-workspace').inert, false);
            assert.equal(shadow.querySelector('#mktero-loading').hidden, true);
            view.render(createModel({ progress: 5 }));
            assert.equal(shadow.querySelector('#mktero-loading-detail').textContent, localization.t('loading.uploading'));
        }
        finally {
            view.destroy();
        }
    }
});

test('locks the workspace behind a modal loader while reparsing', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Example',
        sourceKind: 'markdown',
    }));
    const workspace = shadow.querySelector('.markdown-workspace');

    view.render(createModel({
        status: 'loading',
        progress: 30,
        markdown: '# Example',
        sourceKind: 'markdown',
        preserveContent: true,
    }));

    const loading = shadow.querySelector('#mktero-loading');
    assert.equal(loading.hidden, false);
    assert.ok(loading.classList.contains('loading-state--modal'));
    assert.equal(loading.querySelectorAll('.loading-card').length, 1);
    assert.equal(workspace.inert, true);
    assert.equal(workspace.hidden, false);
    assert.equal(shadow.querySelector('#mktero-loading-progress').value, 30);

    view.render(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Example',
        sourceKind: 'markdown',
    }));
    assert.equal(loading.classList.contains('loading-state--modal'), false);
    assert.equal(workspace.inert, false);
    view.destroy();
});

test('keeps the initial conversion loader inline without locking the workspace', () => {
    const { view, shadow } = createView();

    const loading = shadow.querySelector('#mktero-loading');
    assert.equal(loading.classList.contains('loading-state--modal'), false);
    assert.equal(shadow.querySelector('.markdown-workspace').inert, false);
    view.destroy();
});

test('localizes the Markdown viewer chrome from the Zotero locale', () => {
    const localization = createLocalization({ zoteroLocale: 'zh-CN' });
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '正文',
    });
    const { view, shadow } = createView(model, {}, { localization });

    assert.equal(view.root.getAttribute('aria-label'), 'Mktero Markdown 阅读器');
    assert.equal(
        shadow.querySelector('.markdown-editor').getAttribute('aria-label'),
        'Markdown 只读视图'
    );
    assert.equal(shadow.querySelector('.markdown-outline-title').textContent, '目录');
    assert.equal(
        shadow.querySelector(
            '.markdown-outline-segment[data-outline-segment="headings"]'
        ).textContent,
        '标题'
    );
    assert.equal(
        shadow.querySelector(
            '.markdown-outline-segment[data-outline-segment="figures"]'
        ).textContent,
        '图表'
    );
    assert.equal(shadow.querySelector('.markdown-outline-empty').textContent, '暂无目录');
    assert.equal(
        shadow.querySelector(
            '.markdown-outline-segment[data-outline-segment="annotations"]'
        ).textContent,
        '注释'
    );
    assert.equal(shadow.querySelector('.mktero-zotero-notes-title').textContent, '笔记');
    assert.equal(shadow.querySelector('.markdown-notes-empty').textContent, '暂无注释');
    assert.equal(
        shadow.querySelector('#mktero-reparse').getAttribute('title'),
        '重新解析 PDF。这会再次上传 PDF，并可能消耗转换服务额度。'
    );
    assert.equal(
        shadow.querySelector('#mktero-reader-font-family')
            .getAttribute('aria-label'),
        '正文字体: 系统衬线'
    );
    assert.deepEqual(
        [...shadow.querySelectorAll(
            '#mktero-reader-font-options .markdown-reader-font-option-label'
        )]
            .map(option => option.textContent),
        ['系统衬线', 'Georgia', 'Cambria', 'Times New Roman']
    );

    view.destroy();
});

test('routes rendered Markdown links through Zotero instead of navigating the main window', () => {
    const launched = [];
    let openLink;
    const { view } = createView(
        createModel({
            status: 'ready',
            markdown: '[MinerU](https://mineru.net)',
            sourceKind: 'markdown',
        }),
        { launchURL: url => launched.push(url) },
        {
            editorFactory(options) {
                openLink = options.openLink;
                return createTestInlineEditor(options);
            },
        }
    );
    openLink('https://mineru.net');

    assert.deepEqual(launched, ['https://mineru.net']);
    view.destroy();
});

test('ignores an empty Markdown fragment without treating it as a CSS selector', () => {
    let openLink;
    const { view } = createView(createModel({
        status: 'ready',
        markdown: '[Top](#)',
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            openLink = options.openLink;
            return createTestInlineEditor(options);
        },
    });

    assert.doesNotThrow(() => openLink('#'));
    view.destroy();
});

test('scrolls Markdown fragment links through the heading index', () => {
    const markdown = '# Overview\n\n## Methods and Results';
    const scrolledOffsets = [];
    let openLink;
    const { view } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            openLink = options.openLink;
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = offset => scrolledOffsets.push(offset);
            return editor;
        },
    });

    openLink('#methods-and-results');

    assert.deepEqual(scrolledOffsets, [markdown.indexOf('## Methods')]);
    view.destroy();
});

test('adds fragment targets to saved HTML snapshot headings', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        renderMode: 'html',
        snapshotHTML: '<h1>Methods and Results</h1>'
            + '<h2>Methods and Results</h2>',
        snapshotAssets: [],
        onReparse: null,
        onSaveSnapshot: null,
    }));
    const headings = [...shadow.querySelectorAll('#mktero-snapshot h1, #mktero-snapshot h2')];
    const scrolled = [];
    for (const heading of headings) {
        heading.scrollIntoView = () => scrolled.push(heading.id);
    }

    try {
        assert.deepEqual(headings.map(heading => heading.id), [
            'methods-and-results',
            'methods-and-results-1',
        ]);
        view.openLink?.('#methods-and-results-1');
        assert.deepEqual(scrolled, ['methods-and-results-1']);
    }
    finally {
        view.destroy();
    }
});

test('creates and revokes Blob URLs for cached MinerU images', () => {
    const created = [];
    const revoked = [];
    let resolveImageURL;
    const { view } = createView(createModel({
        status: 'ready',
        markdown: '![Figure](images/figure.png)',
        assets: [{
            path: 'images/figure.png',
            mimeType: 'image/png',
            data: new Uint8Array([1, 2, 3]),
        }],
        sourceKind: 'markdown',
    }), {}, {
        configureWindow(window) {
            window.URL = {
                createObjectURL(blob) {
                    created.push(blob);
                    return 'blob:mktero-test-figure';
                },
                revokeObjectURL(url) {
                    revoked.push(url);
                },
            };
            window.Blob = globalThis.Blob;
        },
        editorFactory(options) {
            resolveImageURL = options.resolveImageURL;
            return createTestInlineEditor(options);
        },
    });

    assert.equal(created.length, 1);
    assert.equal(resolveImageURL('images/figure.png'), 'blob:mktero-test-figure');
    view.destroy();
    assert.deepEqual(revoked, ['blob:mktero-test-figure']);
});

test('refreshes inline rendering when cached image assets change', () => {
    const firstAssets = [{
        path: 'images/figure.png',
        mimeType: 'image/png',
        data: new Uint8Array([1]),
    }];
    const model = createModel({
        status: 'ready',
        markdown: '![Figure](images/figure.png)',
        assets: firstAssets,
        sourceKind: 'markdown',
    });
    let refreshes = 0;
    const { view } = createView(model, {}, {
        configureWindow(window) {
            window.URL = {
                createObjectURL: () => `blob:mktero-${refreshes}`,
                revokeObjectURL: () => {},
            };
            window.Blob = globalThis.Blob;
        },
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.refreshRendering = () => refreshes++;
            return editor;
        },
    });

    assert.equal(refreshes, 1);
    view.render(model);
    assert.equal(refreshes, 1);

    view.render({
        ...model,
        assets: [{ ...firstAssets[0], data: new Uint8Array([2]) }],
    });
    assert.equal(refreshes, 2);
    view.destroy();
});

test('shows a PDF source peek for the current paragraph and opens the PDF', async () => {
    let editorOptions;
    const opened = [];
    const rendered = [];
    const markdown = 'Mapped paragraph for source peek.';
    const location = {
        pageIndex: 2,
        bbox: [100, 200, 800, 360],
    };
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: [location],
        }],
        onOpenSourceInPDF: target => opened.push(target),
        onRenderSourcePeek: peek => {
            rendered.push(peek);
            return { dataURL: 'data:image/jpeg;base64,cGVlaw==' };
        },
    }), {}, {
        sourcePeekDelay: 0,
        editorFactory(options) {
            editorOptions = options;
            return createTestInlineEditor(options);
        },
    });
    const peek = shadow.querySelector('#mktero-source-peek');
    const image = shadow.querySelector('.markdown-source-peek-image');
    const caption = shadow.querySelector('.markdown-source-peek-caption');

    try {
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(peek.hidden, false);
        // The peek hangs off the reading layout, below the toolbar. Anchored
        // to the editor it would paint over the toolbar's open dropdown.
        assert.equal(
            peek.parentElement.classList.contains('markdown-reading-layout'),
            true
        );
        assert.equal(image.getAttribute('src'), 'data:image/jpeg;base64,cGVlaw==');
        assert.equal(caption.textContent, 'Page 3');
        assert.equal(rendered.length, 1);
        peek.click();
        assert.deepEqual(opened, [location]);

        editorOptions.onViewportChange(4);
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(rendered.length, 1);
    }
    finally {
        view.destroy();
    }
});

test('opens the synchronized PDF source comparison from the reader toolbar', async () => {
    const opened = [];
    const rendered = [];
    const flashes = [];
    const markdown = 'First paragraph.\n\nSecond paragraph.\n\nThird paragraph.';
    const sourceMap = [
        {
            type: 'text',
            markdownFrom: 0,
            markdownTo: 16,
            locations: [{ pageIndex: 2, bbox: [100, 100, 500, 300] }],
        },
        {
            type: 'text',
            markdownFrom: 18,
            markdownTo: 35,
            locations: [{ pageIndex: 2, bbox: [100, 350, 500, 600] }],
        },
        {
            type: 'text',
            markdownFrom: 37,
            markdownTo: markdown.length,
            locations: [{ pageIndex: 4, bbox: [200, 300, 700, 500] }],
        },
    ];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceMap,
        onOpenSourceInPDF: source => opened.push(source),
        onRenderSourcePeek: (source, options) => {
            rendered.push({ source, options });
            return {
                dataURL: `data:image/jpeg;base64,page-${source.pageIndex}`,
                pageIndex: source.pageIndex,
            };
        },
    }), {}, { readerSourcePeek: false });

    try {
        const toggle = shadow.querySelector('#mktero-source-comparison-toggle');
        const layout = shadow.querySelector('.markdown-reading-layout');
        const panel = shadow.querySelector('.markdown-source-comparison');
        assert.equal(toggle.hidden, false);
        assert.equal(toggle.getAttribute('aria-pressed'), 'false');
        assert.equal(toggle.classList.contains('markdown-reader-action'), false);
        assert.equal(panel.hidden, true);
        assert.ok(layout.firstElementChild.classList.contains('markdown-reading-pane'));
        assert.ok(layout.lastElementChild === panel);
        view.editor.flashRange = (from, to) => flashes.push([from, to]);

        toggle.click();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();

        assert.equal(toggle.getAttribute('aria-pressed'), 'true');
        assert.equal(layout.classList.contains('has-source-comparison'), true);
        assert.equal(panel.hidden, false);
        assert.equal(
            panel.querySelector('.markdown-source-comparison-image').getAttribute('src'),
            'data:image/jpeg;base64,page-2'
        );
        assert.equal(rendered[0].options.maxWidth, 1200);
        const { createCanvas, ownerDocument } = rendered[0].options;
        assert.equal(ownerDocument === panel.ownerDocument, true);
        const canvas = createCanvas(1200, 1500);
        assert.equal(canvas.namespaceURI, 'http://www.w3.org/1999/xhtml');
        assert.equal(canvas.isConnected, false);
        assert.equal(panel.querySelector('.markdown-source-comparison-page-controls').hidden, false);
        assert.equal(panel.querySelector('.markdown-source-comparison-page').textContent, 'Page 3');
        const boxes = panel.querySelectorAll('.markdown-source-comparison-region');
        assert.equal(boxes.length, 2);
        assert.match(boxes[1].getAttribute('aria-label'), /Markdown/);
        boxes[1].click();
        await Promise.resolve();
        assert.equal(view.editor.scrolledOffsets.at(-1), 18);
        assert.deepEqual(flashes, [[18, 35]]);
        assert.equal(boxes[1].classList.contains('is-current'), true);
        assert.equal(rendered.length, 1);
        assert.deepEqual(opened, []);

        view.syncActiveNavigation(38);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(
            panel.querySelector('.markdown-source-comparison-image').getAttribute('src'),
            'data:image/jpeg;base64,page-4'
        );

        toggle.click();
        assert.equal(toggle.getAttribute('aria-pressed'), 'false');
        assert.equal(panel.hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('hides the PDF source peek when the document has no mapping', async () => {
    const rendered = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Unmapped paragraph.',
        sourceMap: [],
        onRenderSourcePeek: () => {
            rendered.push(true);
            return { dataURL: 'data:image/jpeg;base64,cGVlaw==' };
        },
    }), {}, { sourcePeekDelay: 0 });

    try {
        await Promise.resolve();
        assert.equal(shadow.querySelector('#mktero-source-peek').hidden, true);
        assert.deepEqual(rendered, []);
    }
    finally {
        view.destroy();
    }
});

test('keeps the PDF source peek across translation reading modes', async () => {
    let editorOptions;
    const editors = [];
    const opened = [];
    const rendered = [];
    const markdown = '# Paper\n\nTranslate this paragraph.';
    const headingLocation = { pageIndex: 0, bbox: [0, 0, 1000, 200] };
    const paragraphLocation = { pageIndex: 2, bbox: [100, 200, 800, 360] };
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: 7,
            locations: [headingLocation],
        }, {
            type: 'text',
            markdownFrom: 9,
            markdownTo: 34,
            locations: [paragraphLocation],
        }],
        translationStatus: 'ready',
        translationTargetLanguage: 'zh-CN',
        translationView: 'translated',
        translatedMarkdown: '# 论文\n\n翻译这一段。',
        comparisonMarkdown: [
            '# Paper',
            '',
            '# 论文',
            '',
            'Translate this paragraph.',
            '',
            '翻译这一段。',
        ].join('\n'),
        translationBlockRanges: [{
            id: 'translation-0-0-7-heading',
            type: 'heading',
            sourceFrom: 0,
            sourceTo: 7,
            translatedFrom: 0,
            translatedTo: 4,
            comparisonSourceFrom: 0,
            comparisonSourceTo: 7,
            comparisonTranslationFrom: 9,
            comparisonTranslationTo: 13,
        }, {
            id: 'translation-1-9-34-paragraph',
            type: 'paragraph',
            sourceFrom: 9,
            sourceTo: 34,
            translatedFrom: 6,
            translatedTo: 12,
            comparisonSourceFrom: 15,
            comparisonSourceTo: 40,
            comparisonTranslationFrom: 42,
            comparisonTranslationTo: 48,
        }],
        onOpenSourceInPDF: target => opened.push(target),
        onRenderSourcePeek: peek => {
            rendered.push(peek);
            return { dataURL: 'data:image/jpeg;base64,cGVlaw==' };
        },
    });
    const { view, shadow } = createView(model, {}, {
        sourcePeekDelay: 0,
        editorFactory(options) {
            editorOptions = options;
            const editor = createTestInlineEditor(options);
            const setDocument = editor.setDocument.bind(editor);
            editor.renderedDocuments = [];
            editor.setDocument = document => {
                editor.renderedDocuments.push(document);
                setDocument(document);
            };
            editors.push(editor);
            return editor;
        },
    });
    const peek = shadow.querySelector('#mktero-source-peek');
    const caption = shadow.querySelector('.markdown-source-peek-caption');
    const flushPeek = async () => {
        for (let index = 0; index < 4; index++) await Promise.resolve();
    };

    try {
        await flushPeek();
        assert.equal(peek.hidden, false);
        assert.equal(caption.textContent, 'Page 1');
        assert.equal(rendered[0].pageIndex, 0);
        assert.deepEqual(rendered[0].bbox, headingLocation.bbox);
        // The editor still receives no source map in the translated view;
        // only the peek reads the remapped one.
        assert.deepEqual(editors[0].renderedDocuments.at(-1).sourceMap, []);

        // Offset 6 is the translated paragraph start; the remapped entry
        // must point at the same PDF page as the original paragraph.
        editorOptions.onViewportChange(6);
        await flushPeek();
        assert.equal(peek.hidden, false);
        assert.equal(caption.textContent, 'Page 3');
        assert.equal(rendered.at(-1).pageIndex, 2);
        assert.deepEqual(rendered.at(-1).bbox, paragraphLocation.bbox);
        peek.click();
        assert.deepEqual(opened, [paragraphLocation]);

        view.render({ ...model, translationView: 'original' });
        await flushPeek();
        assert.equal(peek.hidden, false);
        assert.equal(caption.textContent, 'Page 3');

        view.render({ ...model, translationView: 'compare' });
        await flushPeek();
        assert.equal(peek.hidden, false);

        view.render({ ...model, translationView: 'translated' });
        await flushPeek();
        assert.equal(peek.hidden, false);
        assert.equal(caption.textContent, 'Page 3');

        shadow.querySelector('#mktero-source-comparison-toggle').click();
        await flushPeek();
        const comparisonPanel = shadow.querySelector(
            '.markdown-source-comparison'
        );
        assert.equal(comparisonPanel.hidden, false);
        assert.equal(
            comparisonPanel.querySelector(
                '.markdown-source-comparison-status'
            ).dataset.state,
            'matched'
        );
        assert.equal(
            comparisonPanel.querySelector(
                '.markdown-source-comparison-page'
            ).textContent,
            'Page 3'
        );
        assert.equal(peek.hidden, true);
        comparisonPanel.querySelector('.markdown-source-comparison-region').click();
        assert.equal(view.editor.scrolledOffsets.at(-1), 6);
        view.render({ ...model, translationView: 'compare' });
        editorOptions.onViewportChange(43);
        await flushPeek();
        assert.equal(comparisonPanel.querySelector('.markdown-source-comparison-status').dataset.state, 'matched');
        assert.equal(comparisonPanel.querySelector('.markdown-source-comparison-page').textContent, 'Page 3');
        assert.equal(rendered.at(-1).pageIndex, 2);
        const boxes = comparisonPanel.querySelectorAll('.markdown-source-comparison-region');
        assert.equal(boxes.length, 1);
        boxes[0].click();
        assert.equal(view.editor.scrolledOffsets.at(-1), 15);
        shadow.querySelector('#mktero-source-comparison-toggle').click();
        await flushPeek();
        assert.equal(peek.hidden, false);
        assert.equal(caption.textContent, 'Page 3');
    }
    finally {
        view.destroy();
    }
});

test('toggles the PDF source peek from the reader toolbar', async () => {
    const persisted = [];
    const markdown = 'Mapped paragraph for source peek.';
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: [{
                pageIndex: 0,
                bbox: [100, 200, 800, 360],
            }],
        }],
        onRenderSourcePeek: () => ({
            dataURL: 'data:image/jpeg;base64,cGVlaw==',
        }),
    }), {}, {
        sourcePeekDelay: 0,
        onReaderSourcePeekChange: enabled => persisted.push(enabled),
    });
    const peek = shadow.querySelector('#mktero-source-peek');
    const toggle = shadow.querySelector('#mktero-source-peek-toggle');

    try {
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(peek.hidden, false);
        assert.equal(
            shadow.querySelector('.markdown-reading-layout')
                .classList.contains('has-source-peek'),
            true
        );
        assert.equal(toggle.getAttribute('aria-pressed'), 'true');

        toggle.click();
        assert.equal(peek.hidden, true);
        assert.equal(
            shadow.querySelector('.markdown-reading-layout')
                .classList.contains('has-source-peek'),
            false
        );
        assert.equal(toggle.getAttribute('aria-pressed'), 'false');
        assert.deepEqual(persisted, [false]);

        toggle.click();
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(peek.hidden, false);
        assert.equal(toggle.getAttribute('aria-pressed'), 'true');
        assert.deepEqual(persisted, [false, true]);
    }
    finally {
        view.destroy();
    }
});

for (const closeDuring of ['queued', 'rendering']) {
    test(`keeps the PDF source peek hidden when closed during ${closeDuring} work`, async () => {
        const pending = Promise.withResolvers();
        const renders = [];
        const markdown = 'Mapped paragraph for source peek.';
        const { view, shadow } = createView(createModel({
            status: 'ready',
            progress: 100,
            markdown,
            sourceMap: [{
                type: 'text',
                markdownFrom: 0,
                markdownTo: markdown.length,
                locations: [{ pageIndex: 0, bbox: [100, 200, 800, 360] }],
            }],
            onRenderSourcePeek() {
                const render = renders.length
                    ? { dataURL: 'data:image/jpeg;base64,bmV3' }
                    : pending.promise;
                renders.push(render);
                return render;
            },
        }), {}, { sourcePeekDelay: 0 });
        const toggle = shadow.querySelector('#mktero-source-peek-toggle');
        const peek = shadow.querySelector('#mktero-source-peek');
        const image = peek.querySelector('img');
        const originalRenderCount = closeDuring === 'rendering' ? 1 : 0;

        try {
            if (closeDuring === 'rendering') await flushView();
            assert.equal(renders.length, originalRenderCount);
            toggle.click();
            await flushView();
            assert.equal(renders.length, originalRenderCount);
            if (closeDuring === 'rendering') {
                pending.resolve({ dataURL: 'data:image/jpeg;base64,b2xk' });
                await flushView();
            }
            assert.equal(toggle.getAttribute('aria-pressed'), 'false');
            assert.equal(peek.hidden, true);
            assert.equal(image.hasAttribute('src'), false);

            pending.resolve({ dataURL: 'data:image/jpeg;base64,b2xk' });
            toggle.click();
            await flushView();
            assert.equal(peek.hidden, false);
            assert.equal(renders.length, originalRenderCount + 1);
        }
        finally {
            view.destroy();
        }
    });
}

test('discards an old PDF source peek result when the thumbnail is enabled again', async () => {
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    let renders = 0;
    const markdown = 'Mapped paragraph for source peek.';
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: [{ pageIndex: 0, bbox: [100, 200, 800, 360] }],
        }],
        onRenderSourcePeek: () => (++renders === 1 ? first.promise : second.promise),
    }), {}, { sourcePeekDelay: 0 });
    const toggle = shadow.querySelector('#mktero-source-peek-toggle');
    const peek = shadow.querySelector('#mktero-source-peek');

    try {
        await flushView();
        assert.equal(renders, 1);
        toggle.click();
        toggle.click();
        first.resolve({ dataURL: 'data:image/jpeg;base64,b2xk' });
        await flushView();
        assert.equal(renders, 2);
        assert.equal(peek.hidden, true);

        const newURL = 'data:image/jpeg;base64,bmV3';
        second.resolve({ dataURL: newURL });
        await flushView();
        assert.equal(peek.hidden, false);
        assert.equal(peek.querySelector('img').getAttribute('src'), newURL);
    }
    finally {
        view.destroy();
    }
});

test('opens document find from the keyboard and searches visible Markdown', () => {
    let editor;
    const markdown = 'See BERT in methods and BERT again.';
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
    }), {}, {
        editorFactory(options) {
            editor = createTestInlineEditor(options);
            return editor;
        },
    });

    try {
        const panel = shadow.querySelector('#mktero-document-search-panel');
        const input = shadow.querySelector('#mktero-document-search-input');
        const count = shadow.querySelector('.markdown-document-search-count');
        assert.equal(panel.hidden, true);

        const shortcut = dispatchShortcut(view.host, { key: 'f', metaKey: true });
        assert.equal(shortcut.defaultPrevented, true);
        assert.equal(panel.hidden, false);

        input.value = 'BERT';
        input.dispatchEvent(new input.ownerDocument.defaultView.Event('input', {
            bubbles: true,
        }));

        assert.equal(count.textContent, '1/2');
        assert.deepEqual(editor.searchHighlights.at(-1), {
            matches: [
                { from: markdown.indexOf('BERT'), to: markdown.indexOf('BERT') + 4 },
                { from: markdown.lastIndexOf('BERT'), to: markdown.lastIndexOf('BERT') + 4 },
            ],
            activeIndex: 0,
        });
        assert.equal(
            editor.scrolledOffsets.at(-1),
            markdown.indexOf('BERT')
        );

        shadow.querySelector('[aria-label="Next match"]').click();
        assert.equal(count.textContent, '2/2');
        assert.equal(editor.searchHighlights.at(-1).activeIndex, 1);
        assert.equal(
            editor.scrolledOffsets.at(-1),
            markdown.lastIndexOf('BERT')
        );

        assert.equal(
            shadow.querySelector('.markdown-reading-layout')?.contains(panel),
            true
        );
        assert.equal(
            shadow.querySelector('.markdown-reader-toolbar')?.contains(panel),
            false
        );

        dispatchShortcut(view.host, { key: 'Escape' });
        assert.equal(panel.hidden, true);
        assert.deepEqual(editor.searchHighlights.at(-1), {
            matches: [],
            activeIndex: -1,
        });
    }
    finally {
        view.destroy();
    }
});

test('document find skips hidden chrome and searches the current translation view', () => {
    let editor;
    const markdown = 'SECRET BERT\n\n# Paper\n\nVisible BERT here.';
    const translatedMarkdown = 'Visible BERT stays.';
    const model = createModel({
        status: 'ready',
        progress: 100,
        title: 'Paper',
        markdown,
        translatedMarkdown,
        translationStatus: 'ready',
        translationView: 'original',
        sourceKind: 'markdown',
    });
    const { view, shadow } = createView(model, {}, {
        editorFactory(options) {
            editor = createTestInlineEditor(options);
            return editor;
        },
    });

    try {
        dispatchShortcut(view.host, { key: 'f', ctrlKey: true });
        const input = shadow.querySelector('#mktero-document-search-input');
        input.value = 'BERT';
        input.dispatchEvent(new input.ownerDocument.defaultView.Event('input', {
            bubbles: true,
        }));

        const visibleFrom = markdown.lastIndexOf('BERT');
        assert.deepEqual(editor.searchHighlights.at(-1).matches, [
            { from: visibleFrom, to: visibleFrom + 4 },
        ]);

        view.render({
            ...model,
            translationView: 'translated',
        });
        assert.deepEqual(editor.searchHighlights.at(-1).matches, [
            { from: translatedMarkdown.indexOf('BERT'), to: translatedMarkdown.indexOf('BERT') + 4 },
        ]);
    }
    finally {
        view.destroy();
    }
});

test('opens document find from a window Cmd+F when the Mktero tab is visible', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Find BERT here.',
        sourceKind: 'markdown',
    }));
    const ownerWindow = document.defaultView;
    document.body.appendChild(view.root);
    view.host.getClientRects = () => [{ width: 800, height: 600 }];
    let stolen = false;
    const steal = () => {
        stolen = true;
    };
    ownerWindow.addEventListener('keydown', steal, true);

    try {
        const shortcut = dispatchShortcut(ownerWindow, {
            key: 'f',
            metaKey: true,
            code: 'KeyF',
        });
        assert.equal(shortcut.defaultPrevented, true);
        assert.equal(stolen, false);
        assert.equal(
            shadow.querySelector('#mktero-document-search-panel').hidden,
            false
        );
    }
    finally {
        ownerWindow.removeEventListener('keydown', steal, true);
        view.destroy();
    }
});

test('leaves find chords to a focused note editor', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Find BERT here.',
        sourceKind: 'markdown',
    }));
    document.body.appendChild(view.root);
    view.host.getClientRects = () => [{ width: 800, height: 600 }];
    const note = document.createElement('iframe');
    document.body.appendChild(note);
    const panel = shadow.querySelector('#mktero-document-search-panel');

    try {
        dispatchShortcut(view.host, { key: 'f', metaKey: true, code: 'KeyF' });
        assert.equal(panel.hidden, false);
        const input = shadow.querySelector('#mktero-document-search-input');
        input.value = 'BERT';
        input.dispatchEvent(new document.defaultView.Event('input', {
            bubbles: true,
        }));

        focusElement(document, note);
        const find = dispatchShortcut(document.body, {
            key: 'f',
            metaKey: true,
            code: 'KeyF',
        });
        const next = dispatchShortcut(note, {
            key: 'g',
            metaKey: true,
            code: 'KeyG',
        });

        assert.equal(find.defaultPrevented, false);
        assert.equal(next.defaultPrevented, false);
        assert.equal(
            shadow.querySelector('.markdown-document-search-count').textContent,
            '1/1'
        );
    }
    finally {
        view.destroy();
    }
});

test('does not steal window Cmd+F when the Mktero tab is not visible', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Find BERT here.',
        sourceKind: 'markdown',
    }));
    const ownerWindow = document.defaultView;
    view.host.getClientRects = () => [];
    let stolen = false;
    const steal = () => {
        stolen = true;
    };
    ownerWindow.addEventListener('keydown', steal, true);

    try {
        const shortcut = dispatchShortcut(ownerWindow, {
            key: 'f',
            metaKey: true,
            code: 'KeyF',
        });
        assert.equal(shortcut.defaultPrevented, false);
        assert.equal(stolen, true);
        assert.equal(
            shadow.querySelector('#mktero-document-search-panel').hidden,
            true
        );
    }
    finally {
        ownerWindow.removeEventListener('keydown', steal, true);
        view.destroy();
    }
});

test('enters focus mode to hide chrome and restore it on exit', async () => {
    const markdown = '# Overview\n\nBody.';
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: [{
                pageIndex: 0,
                bbox: [100, 200, 800, 360],
            }],
        }],
        onRenderSourcePeek: () => ({
            dataURL: 'data:image/jpeg;base64,cGVlaw==',
        }),
    }), {}, {
        sourcePeekDelay: 0,
    });
    const toggle = shadow.querySelector('#mktero-focus-toggle');
    const exit = shadow.querySelector('#mktero-focus-exit');
    const outline = shadow.querySelector('#mktero-outline');
    const notes = shadow.querySelector('#mktero-notes');
    const peek = shadow.querySelector('#mktero-source-peek');

    try {
        assert.equal(toggle.getAttribute('aria-pressed'), 'false');
        assert.equal(view.elements.view.classList.contains('is-focus-mode'), false);
        assert.equal(outline.hidden, false);
        assert.equal(notes.hidden, false);

        await Promise.resolve();
        await Promise.resolve();
        toggle.click();
        await Promise.resolve();
        await Promise.resolve();

        assert.equal(toggle.getAttribute('aria-pressed'), 'true');
        assert.equal(view.elements.view.classList.contains('is-focus-mode'), true);
        assert.equal(outline.hidden, true);
        assert.equal(notes.hidden, true);
        assert.equal(peek.hidden, false);
        assert.equal(
            shadow.querySelector('.markdown-reading-layout')
                .classList.contains('has-source-peek'),
            true
        );
        const toolbar = shadow.querySelector('.markdown-reader-toolbar');
        assert.equal(toolbar.hidden, false);
        assert.equal(toolbar.contains(exit), true);
        assert.equal(toolbar.lastElementChild, exit);
        dispatchShortcut(view.host, { key: 'f', metaKey: true });
        assert.equal(
            shadow.querySelector('#mktero-document-search-panel').hidden,
            false
        );

        exit.click();

        assert.equal(toggle.getAttribute('aria-pressed'), 'false');
        assert.equal(view.elements.view.classList.contains('is-focus-mode'), false);
        assert.equal(outline.hidden, false);
        assert.equal(notes.hidden, false);
    }
    finally {
        view.destroy();
    }
});

test('leaves focus mode from Escape when the Markdown tab is visible', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Overview\n\nBody.',
        sourceKind: 'markdown',
    }));

    try {
        shadow.querySelector('#mktero-focus-toggle').click();
        assert.equal(view.elements.view.classList.contains('is-focus-mode'), true);

        dispatchWindowKeyboardEvent(document.defaultView, 'Escape');

        assert.equal(view.elements.view.classList.contains('is-focus-mode'), false);
        assert.equal(
            shadow.querySelector('#mktero-focus-toggle').getAttribute('aria-pressed'),
            'false'
        );
    }
    finally {
        view.destroy();
    }
});

test('showRestoredFigure reuses crop bytes and refreshes the object URL without rewriting the document', () => {
    const created = [];
    const revoked = [];
    let nextID = 0;
    const pending = new Map([['images/a.png', 'fig-a']]);
    const assets = [{
        path: 'images/a.png',
        mimeType: 'image/png',
        data: Uint8Array.of(9),
    }];
    const figure = {
        id: 'fig-a',
        status: 'composed',
        assetPath: 'generated/figures/fig-a.png',
        crop: {
            data: Uint8Array.of(1, 2, 3),
            mimeType: 'image/png',
            width: 2,
            height: 2,
        },
    };
    const shown = [];
    let setDocumentCalls = 0;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: '![Figure](images/a.png)',
        assets,
        pendingFigureAssets: pending,
        sourceKind: 'markdown',
    });
    const { view } = createView(model, {}, {
        configureWindow(ownerWindow) {
            ownerWindow.URL = {
                createObjectURL(blob) {
                    const url = `blob:mktero-${nextID++}`;
                    created.push({ url, type: blob.type, parts: blob.parts });
                    return url;
                },
                revokeObjectURL(url) {
                    revoked.push(url);
                },
            };
            ownerWindow.Blob = class Blob {
                constructor(parts, options) {
                    this.parts = parts;
                    this.type = options?.type || '';
                }
            };
        },
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            const setDocument = editor.setDocument.bind(editor);
            editor.setDocument = value => {
                setDocumentCalls += 1;
                setDocument(value);
            };
            editor.showRestoredFigure = restored => {
                shown.push(restored);
                options.resolveRestoredFigureURL?.(restored);
            };
            return editor;
        },
    });

    try {
        const documentCallsAfterRender = setDocumentCalls;
        assert.equal(view.resolveRestoredFigureURL({
            id: 'fig-a',
            crop: {
                data: figure.crop.data,
                mimeType: figure.crop.mimeType,
            },
        }), null);

        view.showRestoredFigure(figure);
        const first = view.resolveRestoredFigureURL(figure);
        const second = view.resolveRestoredFigureURL(figure);
        assert.equal(first, second);
        assert.equal(shown.length, 1);
        assert.equal(shown[0], figure);
        assert.equal(
            created.find(entry => entry.url === first)?.parts?.[0],
            figure.crop.data
        );
        assert.equal(
            created.find(entry => entry.url === first)?.type,
            'image/png'
        );
        assert.equal(view.model.markdown, '![Figure](images/a.png)');
        assert.equal(view.model.assets, assets);
        assert.equal(setDocumentCalls, documentCallsAfterRender);

        model.assets = [{
            path: 'images/a.png',
            mimeType: 'image/png',
            data: Uint8Array.of(8),
        }];
        view.render(model);
        assert.equal(revoked.includes(first), true);
        assert.equal(shown.at(-1), figure);
        assert.equal(shown.length, 2);
        const refreshed = view.resolveRestoredFigureURL(figure);
        assert.notEqual(refreshed, first);

        model.pendingFigureAssets = null;
        model.assets = [{
            path: 'images/a.png',
            mimeType: 'image/png',
            data: Uint8Array.of(7),
        }];
        const shownBeforeDrop = shown.length;
        view.render(model);
        assert.equal(shown.length, shownBeforeDrop);
    }
    finally {
        view.destroy();
    }
});

function noteAnnotation(fields) {
    return {
        type: 'highlight',
        comment: '',
        pageLabel: '1',
        ranges: [{ from: 0, to: 1 }],
        ...fields,
    };
}

function readyNotesModel(annotations, fields = {}) {
    return createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Alpha beta gamma.',
        annotationOverlay: {
            matched: annotations,
            unmatched: [],
        },
        ...fields,
    });
}

function createNotesView(model) {
    return createView(model, {}, {
        localization: createLocalization({ zoteroLocale: 'zh-CN' }),
    });
}

test('hides note search and filters when a paper has no notes', () => {
    const { view, shadow } = createNotesView(readyNotesModel([]));

    assert.equal(shadow.querySelector('.markdown-notes-search-toggle'), null);
    assert.equal(shadow.querySelector('.markdown-notes-search').hidden, true);
    assert.equal(shadow.querySelector('.markdown-notes-filters').hidden, true);
    assert.equal(shadow.querySelector('.markdown-notes-count').hidden, true);
    assert.equal(
        shadow.querySelector('.markdown-notes-empty').textContent,
        '暂无注释'
    );
    assert.equal(
        shadow.querySelector('.markdown-notes-empty').getAttribute('data-notes-empty'),
        'none'
    );
    view.destroy();
});

test('filters visible notes by the colors used in the paper', () => {
    const { view, shadow } = createNotesView(readyNotesModel([
        noteAnnotation({
            id: 'yellow',
            text: 'Alpha',
            color: '#ffd400',
            ranges: [{ from: 0, to: 5 }],
        }),
        noteAnnotation({
            id: 'red',
            text: 'Beta',
            color: '#ff6666',
            ranges: [{ from: 6, to: 10 }],
        }),
    ]));
    const red = shadow.querySelector(
        '.markdown-notes-color-filter[data-note-color="#ff6666"]'
    );

    assert.equal(shadow.querySelector('.markdown-notes-search').hidden, false);
    assert.equal(shadow.querySelectorAll('.markdown-notes-color-filter').length, 8);
    assert.equal(
        shadow.querySelector(
            '.markdown-notes-color-filter[data-note-color="#2ea8e5"]'
        ).disabled,
        true
    );
    assert.equal(red.getAttribute('aria-pressed'), 'false');
    red.click();

    assert.deepEqual(
        [...shadow.querySelectorAll('.markdown-note-link')].map(link => (
            link.getAttribute('data-annotation-id')
        )),
        ['red']
    );
    const yellow = shadow.querySelector(
        '.markdown-notes-color-filter[data-note-color="#ffd400"]'
    );
    yellow.click();
    assert.deepEqual(
        [...shadow.querySelectorAll('.markdown-note-link')].map(link => (
            link.getAttribute('data-annotation-id')
        )),
        ['red', 'yellow']
    );
    shadow.querySelector(
        '.markdown-notes-color-filter[data-note-color="#ff6666"]'
    ).click();
    assert.deepEqual(
        [...shadow.querySelectorAll('.markdown-note-link')].map(link => (
            link.getAttribute('data-annotation-id')
        )),
        ['yellow']
    );
    view.destroy();
});

test('filters notes by quote or comment and leaves document search alone', () => {
    const { view, shadow } = createNotesView(readyNotesModel([
        noteAnnotation({ id: 'quote', text: 'Alpha term', comment: '' }),
        noteAnnotation({
            id: 'comment',
            text: 'Beta',
            comment: 'Remember the caveat',
            color: '#ff6666',
        }),
    ]));

    const input = shadow.querySelector('.markdown-notes-search-input');
    assert.equal(input.closest('.markdown-notes-search').hidden, false);
    input.value = 'caveat';
    input.dispatchEvent(new input.ownerDocument.defaultView.Event('input'));

    assert.deepEqual(
        [...shadow.querySelectorAll('.markdown-note-link')].map(link => (
            link.getAttribute('data-annotation-id')
        )),
        ['comment']
    );
    assert.equal(shadow.querySelector('.markdown-document-search-panel').hidden, true);
    assert.equal(shadow.querySelector('.markdown-document-search-input').value, '');
    shadow.querySelector('#mktero-document-search-toggle').click();
    assert.equal(shadow.querySelector('.markdown-document-search-panel').hidden, false);
    view.handleDocumentSearchShortcut({
        key: 'Escape',
        target: input,
        preventDefault() {},
        stopPropagation() {},
    });
    assert.equal(shadow.querySelector('.markdown-document-search-panel').hidden, false);

    assert.equal(
        shadow.querySelector(
            '.markdown-notes-color-filter[data-note-color="#ffd400"]'
        ).disabled,
        true
    );
    const red = shadow.querySelector(
        '.markdown-notes-color-filter[data-note-color="#ff6666"]'
    );
    red.click();
    assert.deepEqual(
        [...shadow.querySelectorAll('.markdown-note-link')].map(link => (
            link.getAttribute('data-annotation-id')
        )),
        ['comment']
    );
    shadow.querySelector(
        '.markdown-notes-color-filter[data-note-color="#ff6666"]'
    ).click();

    dispatchKeyboardEvent(input, 'Escape');
    assert.equal(shadow.querySelector('.markdown-notes-search').hidden, false);
    assert.equal(shadow.querySelector('.markdown-notes-search-input').value, '');
    assert.equal(shadow.querySelector('.markdown-document-search-panel').hidden, false);
    assert.equal(shadow.querySelectorAll('.markdown-note-link').length, 2);
    view.destroy();
});

test('shows a distinct empty state when note search matches nothing', () => {
    const { view, shadow } = createNotesView(readyNotesModel([
        noteAnnotation({ id: 'plain', text: 'Alpha', comment: '   ' }),
        noteAnnotation({
            id: 'noted',
            text: 'Beta',
            comment: 'Keep',
            color: '#ff6666',
        }),
    ]));

    assert.equal(shadow.querySelector('.markdown-notes-comments-toggle'), null);
    const input = shadow.querySelector('.markdown-notes-search-input');
    input.value = 'missing';
    input.dispatchEvent(new input.ownerDocument.defaultView.Event('input'));

    assert.equal(shadow.querySelector('.markdown-note-link'), null);
    assert.equal(
        shadow.querySelector('.markdown-notes-empty').textContent,
        '没有匹配的注释'
    );
    assert.equal(
        shadow.querySelector('.markdown-notes-empty').getAttribute('data-notes-empty'),
        'filtered'
    );
    view.destroy();
});

test('does not mark a filtered-out note as the current reading note', () => {
    const { view, shadow } = createNotesView(readyNotesModel([
        noteAnnotation({
            id: 'early',
            text: 'Alpha',
            color: '#ffd400',
            ranges: [{ from: 0, to: 5 }],
        }),
        noteAnnotation({
            id: 'later',
            text: 'Gamma',
            color: '#ff6666',
            ranges: [{ from: 11, to: 16 }],
        }),
    ]));

    view.syncActiveNavigation(11);
    assert.equal(
        shadow.querySelector('.markdown-note-link.is-active')
            .getAttribute('data-annotation-id'),
        'later'
    );
    shadow.querySelector(
        '.markdown-notes-color-filter[data-note-color="#ffd400"]'
    ).click();
    assert.equal(shadow.querySelector('.markdown-note-link.is-active'), null);
    assert.equal(
        shadow.querySelector('.markdown-note-link').getAttribute('data-annotation-id'),
        'early'
    );
    view.destroy();
});

test('keeps the note filter for the same item and clears it for another item', () => {
    const annotations = [
        noteAnnotation({ id: 'yellow', text: 'Alpha', color: '#ffd400' }),
        noteAnnotation({
            id: 'red',
            text: 'Beta',
            comment: 'Keep',
            color: '#ff6666',
        }),
    ];
    const model = readyNotesModel(annotations, { itemID: 42 });
    const { view, shadow } = createNotesView(model);

    const input = shadow.querySelector('.markdown-notes-search-input');
    input.value = 'keep';
    input.dispatchEvent(new input.ownerDocument.defaultView.Event('input'));
    view.render(model);

    assert.equal(shadow.querySelector('.markdown-notes-search').hidden, false);
    assert.equal(shadow.querySelector('.markdown-notes-search-input').value, 'keep');
    assert.equal(shadow.querySelectorAll('.markdown-note-link').length, 1);

    view.render(readyNotesModel(annotations, { itemID: 99 }));
    assert.equal(shadow.querySelector('.markdown-notes-search').hidden, false);
    assert.equal(shadow.querySelector('.markdown-notes-search-input').value, '');
    assert.equal(shadow.querySelectorAll('.markdown-note-link').length, 2);
    view.destroy();
});

test('names the platform history chord in the navigation hints', () => {
    const mac = createView(createModel(), {}, {
        navigationShortcuts: { back: '⌘[', forward: '⌘]' },
    });
    const other = createView(createModel(), {}, {
        navigationShortcuts: { back: 'Alt+←', forward: 'Alt+→' },
    });

    try {
        const back = mac.shadow.querySelector('#mktero-navigation-back');
        const forward = mac.shadow.querySelector('#mktero-navigation-forward');
        assert.equal(
            back.getAttribute('title'),
            'Go back to the previous position (⌘[)'
        );
        assert.equal(back.getAttribute('aria-label'), back.getAttribute('title'));
        assert.equal(forward.getAttribute('title'), 'Go forward (⌘])');

        assert.equal(
            other.shadow.querySelector('#mktero-navigation-back')
                .getAttribute('title'),
            'Go back to the previous position (Alt+←)'
        );
    }
    finally {
        mac.view.destroy();
        other.view.destroy();
    }
});

test('defaults the navigation hint to the Alt chord', () => {
    const { view, shadow } = createView(createModel());

    try {
        assert.equal(
            shadow.querySelector('#mktero-navigation-forward')
                .getAttribute('title'),
            'Go forward (Alt+→)'
        );
    }
    finally {
        view.destroy();
    }
});

function createNavigationShortcutView({ visible = true } = {}) {
    const created = createView(createModel({ status: 'ready' }), {}, {
        editorFactory: options => {
            const editor = createTestInlineEditor(options);
            editor.backCount = 0;
            editor.forwardCount = 0;
            editor.goNavigationBack = () => { editor.backCount++; };
            editor.goNavigationForward = () => { editor.forwardCount++; };
            return editor;
        },
    });
    // The window-level listener only fires for a pane that is on screen.
    created.document.body.appendChild(created.view.root);
    created.view.navigationBackAvailable = true;
    created.view.navigationForwardAvailable = true;
    // A pane behind another Zotero tab measures as empty.
    created.view.host.getClientRects = () => (visible
        ? [{ width: 800, height: 600 }]
        : []);
    return created;
}

test('handles the history chord pressed outside the reading pane', () => {
    const { document, view } = createNavigationShortcutView();

    try {
        // Focus sits on the Zotero chrome, as it does right after a toolbar
        // click, so the event never enters the pane's shadow root.
        const back = dispatchShortcut(document.body, {
            key: '[',
            metaKey: true,
        });
        assert.equal(back.defaultPrevented, true);
        assert.equal(view.editor.backCount, 1);
        assert.equal(view.editor.forwardCount, 0);

        const forward = dispatchShortcut(document.body, {
            key: ']',
            metaKey: true,
        });
        assert.equal(forward.defaultPrevented, true);
        assert.equal(view.editor.forwardCount, 1);
    }
    finally {
        view.destroy();
    }
});

test('matches the history chord by physical key, not only by character', () => {
    const { document, view } = createNavigationShortcutView();

    try {
        // A non-US layout or an input method can report another `key` for the
        // same physical press.
        const event = dispatchShortcut(document.body, {
            key: 'Process',
            code: 'BracketLeft',
            metaKey: true,
        });

        assert.equal(event.defaultPrevented, true);
        assert.equal(view.editor.backCount, 1);
    }
    finally {
        view.destroy();
    }
});

test('ignores the history chord while another tab is in front', () => {
    const { document, view } = createNavigationShortcutView({
        visible: false,
    });

    try {
        const event = dispatchShortcut(document.body, {
            key: '[',
            metaKey: true,
        });

        assert.equal(event.defaultPrevented, false);
        assert.equal(view.editor.backCount, 0);
    }
    finally {
        view.destroy();
    }
});

test('leaves the history chord to a text field that has focus', () => {
    const { document, view, shadow } = createNavigationShortcutView();

    try {
        const input = shadow.querySelector('#mktero-notes-search');
        assert.ok(input);
        const event = dispatchShortcut(input, { key: '[', metaKey: true });

        assert.equal(event.defaultPrevented, false);
        assert.equal(view.editor.backCount, 0);
    }
    finally {
        view.destroy();
    }
});

test('leaves the history chord to a text editing chord in a field', () => {
    const { document, view, shadow } = createNavigationShortcutView();

    try {
        const input = shadow.querySelector('#mktero-notes-search');
        assert.ok(input);
        const event = dispatchShortcut(input, {
            key: 'ArrowLeft',
            altKey: true,
        });

        assert.equal(event.defaultPrevented, false);
        assert.equal(view.editor.backCount, 0);
    }
    finally {
        view.destroy();
    }
});

test('leaves the history chord to a focused note editor', () => {
    const { document, view } = createNavigationShortcutView();
    const { document: noteDocument } = parseHTML(
        '<html><body><div id="caret"></div></body></html>'
    );
    const caret = noteDocument.getElementById('caret');
    caret.setAttribute('contenteditable', 'true');
    const note = document.createElement('iframe');
    document.body.appendChild(note);

    try {
        focusElement(document, note);
        const chord = dispatchShortcut(document.body, {
            key: '[',
            metaKey: true,
            originalTarget: caret,
        });
        const frameChord = dispatchShortcut(note, {
            key: ']',
            metaKey: true,
        });

        assert.equal(chord.defaultPrevented, false);
        assert.equal(frameChord.defaultPrevented, false);
        assert.equal(view.editor.backCount, 0);
        assert.equal(view.editor.forwardCount, 0);
    }
    finally {
        view.destroy();
    }
});

function createLandmarkView({ markdown, annotationOverlay, correctionMode } = {}) {
    const jumps = [];
    const recorded = [];
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: markdown ?? '# Overview\n\n## Methods\n\n### Results\n\nBody.',
        sourceKind: 'markdown',
        correctionMode: correctionMode === true,
        ...(annotationOverlay ? { annotationOverlay } : {}),
    });
    const created = createView(model, {}, {
        editorFactory: options => {
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = offset => jumps.push(offset);
            editor.recordNavigationPoint = () => { recorded.push(true); };
            return editor;
        },
    });
    created.document.body.appendChild(created.view.root);
    created.view.host.getClientRects = () => [{ width: 800, height: 600 }];
    created.jumps = jumps;
    created.recorded = recorded;
    return created;
}

function dispatchViewShortcut(shadow, init) {
    return dispatchShortcut(shadow.querySelector('#mktero-content'), init);
}

test('N jumps to the next heading and records the position', () => {
    const { view, shadow, jumps, recorded } = createLandmarkView();

    try {
        view.syncActiveNavigation(0);
        const event = dispatchViewShortcut(shadow, { key: 'n' });

        assert.equal(event.defaultPrevented, true);
        assert.equal(recorded.length, 1);
        // From offset 0 the next landmark is the second heading: a landmark
        // at the current offset does not count, so N always moves forward.
        assert.deepEqual(jumps, [12]);
    }
    finally {
        view.destroy();
    }
});

test('P jumps to the previous heading, and the first P does nothing', () => {
    const { view, shadow, jumps } = createLandmarkView();

    try {
        view.syncActiveNavigation(0);
        dispatchViewShortcut(shadow, { key: 'p' });
        assert.deepEqual(jumps, []);

        view.syncActiveNavigation(
            '# Overview\n\n## Methods\n\n### Results'.length
        );
        dispatchViewShortcut(shadow, { key: 'p' });
        assert.deepEqual(jumps, [24]);
    }
    finally {
        view.destroy();
    }
});

test('N and P walk through every heading in order', () => {
    const markdown = '# Overview\n\n## Methods\n\n### Results';
    const { view, shadow, jumps } = createLandmarkView({ markdown });

    try {
        view.syncActiveNavigation(0);
        for (const expected of [
            markdown.indexOf('## Methods'),
            markdown.indexOf('### Results'),
        ]) {
            dispatchViewShortcut(shadow, { key: 'n' });
            assert.equal(jumps.at(-1), expected);
        }
        // Past the last heading: no scroll, still consumed.
        const event = dispatchViewShortcut(shadow, { key: 'n' });
        assert.equal(event.defaultPrevented, true);
        assert.equal(jumps.length, 2);
    }
    finally {
        view.destroy();
    }
});

test('Shift+N jumps to figures and tables only', () => {
    const markdown = '# Overview\n\n## Methods\n\n![Figure 1: Trial](mktero-asset://f1.png)\n\n### Results';
    const { view, shadow, jumps } = createLandmarkView({ markdown });

    try {
        view.syncActiveNavigation(0);
        dispatchViewShortcut(shadow, { key: 'N', shiftKey: true });
        // The asset outline anchors a figure at its image, not at a heading.
        const figureOffset = jumps.at(-1);
        assert.ok(Number.isFinite(figureOffset));
        assert.ok(
            figureOffset > markdown.indexOf('## Methods')
                && figureOffset < markdown.indexOf('### Results')
        );
        // No further figure: a second press scrolls nowhere.
        dispatchViewShortcut(shadow, { key: 'N', shiftKey: true });
        assert.equal(jumps.length, 1);
    }
    finally {
        view.destroy();
    }
});

test('Alt+N jumps to matched annotations', () => {
    const markdown = 'Before text Important result after text.';
    const { view, shadow, jumps } = createLandmarkView({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Important result',
                color: '#ffd400',
                pageLabel: '4',
                pageIndex: 3,
                sortIndex: '00002',
                ranges: [{ from: 12, to: 28 }],
            }],
            unmatched: [],
        },
    });

    try {
        view.syncActiveNavigation(0);
        dispatchViewShortcut(shadow, { key: 'n', altKey: true });
        assert.deepEqual(jumps, [12]);
    }
    finally {
        view.destroy();
    }
});

test('clicking an annotation centers and flashes that range', () => {
    const calls = [];
    const flashes = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Before text Important result after text.',
        sourceKind: 'markdown',
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Important result',
                color: '#ffd400',
                pageLabel: '4',
                pageIndex: 3,
                sortIndex: '00002',
                ranges: [{ from: 12, to: 28 }],
            }],
            unmatched: [],
        },
    }), {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = (offset, scrollOptions) => {
                calls.push({ offset, scrollOptions });
            };
            editor.flashRange = (from, to) => flashes.push([from, to]);
            return editor;
        },
    });

    try {
        shadow.querySelector('.markdown-note-link').click();
        assert.deepEqual(calls, [{
            offset: 12,
            scrollOptions: { align: 'center' },
        }]);
        assert.deepEqual(flashes, [[12, 28]]);
        assert.equal(
            shadow.querySelector('.markdown-note-link.is-active')
                ?.getAttribute('data-annotation-id'),
            'HIGH0001'
        );
    }
    finally {
        view.destroy();
    }
});

test('Alt+N from the window locates the annotation while the tab is open', () => {
    const { view, document, jumps } = createLandmarkView({
        markdown: 'Before text Important result after text.',
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Important result',
                color: '#ffd400',
                pageLabel: '4',
                pageIndex: 3,
                sortIndex: '00002',
                ranges: [{ from: 12, to: 28 }],
            }],
            unmatched: [],
        },
    });

    try {
        view.syncActiveNavigation(0);
        dispatchShortcut(document.defaultView, { key: 'n', altKey: true, code: 'KeyN' });
        assert.deepEqual(jumps, [12]);

        jumps.length = 0;
        view.host.getClientRects = () => [];
        dispatchShortcut(document.defaultView, { key: 'n', altKey: true, code: 'KeyN' });
        assert.deepEqual(jumps, []);
    }
    finally {
        view.destroy();
    }
});

test('landmark keys do nothing in correction mode', () => {
    const { view, shadow, jumps } = createLandmarkView({
        correctionMode: true,
    });

    try {
        for (const event of [
            dispatchViewShortcut(shadow, { key: 'n' }),
            dispatchViewShortcut(shadow, { key: 'N', shiftKey: true }),
            dispatchViewShortcut(shadow, { key: 'n', altKey: true }),
        ]) {
            assert.equal(event.defaultPrevented, false);
        }
        assert.deepEqual(jumps, []);
    }
    finally {
        view.destroy();
    }
});

test('landmark keys do nothing while a reader menu is open', () => {
    const { view, shadow, jumps } = createLandmarkView();

    try {
        view.typographyOpen = true;
        dispatchViewShortcut(shadow, { key: 'n' });
        assert.deepEqual(jumps, []);
    }
    finally {
        view.destroy();
    }
});

test('landmark keys are inert while the document is loading', () => {
    const created = createLandmarkView();
    const { view, shadow, jumps } = created;

    try {
        view.render(createModel({ status: 'loading', progress: 10 }));
        dispatchViewShortcut(shadow, { key: 'n' });
        assert.deepEqual(jumps, []);
    }
    finally {
        view.destroy();
    }
});

test("'?' opens the shortcut cheat sheet and Escape closes it", () => {
    const { document, view, shadow, jumps } = createLandmarkView();

    try {
        const panel = shadow.querySelector('#mktero-shortcuts-panel');
        assert.ok(panel);
        assert.equal(panel.hidden, true);

        dispatchViewShortcut(shadow, { key: '?' });
        assert.equal(panel.hidden, false);
        assert.equal(view.shortcutsPanelOpen, true);
        assert.equal(
            shadow.querySelector('#mktero-shortcuts-title').textContent,
            'Keyboard shortcuts'
        );
        // The panel blocks the landmark keys while open.
        dispatchViewShortcut(shadow, { key: 'n' });
        assert.deepEqual(jumps, []);

        dispatchShortcut(document.body, { key: 'Escape' });
        assert.equal(panel.hidden, true);
        assert.equal(view.shortcutsPanelOpen, false);
    }
    finally {
        view.destroy();
    }
});

test('the cheat sheet lists the platform chords and localized labels', () => {
    const { view, shadow } = createLandmarkView();

    try {
        dispatchViewShortcut(shadow, { key: '?' });
        const keys = [...shadow.querySelectorAll('.mktero-shortcut-key')]
            .map(element => element.textContent);
        const labels = [...shadow.querySelectorAll('.mktero-shortcut-label')]
            .map(element => element.textContent);

        // Non-mac default labels.
        assert.ok(keys.includes('Alt+← / Alt+→'));
        assert.ok(keys.includes('N / P'));
        assert.ok(keys.includes('Shift+N / Shift+P'));
        assert.ok(keys.includes('Alt+N / Alt+P'));
        assert.ok(labels.includes('Next / previous heading'));
    }
    finally {
        view.destroy();
    }
});

test("'?' works from a text field focus target but not from an input", () => {
    const { view, shadow } = createLandmarkView();

    try {
        const input = shadow.querySelector('#mktero-notes-search');
        assert.ok(input);
        const event = dispatchShortcut(input, { key: '?' });

        assert.equal(event.defaultPrevented, false);
        assert.equal(view.shortcutsPanelOpen, false);
    }
    finally {
        view.destroy();
    }
});

function installManualTimers(window) {
    // linkedom's window.setTimeout is the process timer. Replacing it
    // without restoring it leaves every later test waiting forever.
    const previousSetTimeout = window.setTimeout;
    const previousClearTimeout = window.clearTimeout;
    const timers = [];
    window.setTimeout = callback => {
        const timer = { callback };
        timers.push(timer);
        return timer;
    };
    window.clearTimeout = timer => {
        const index = timers.indexOf(timer);
        if (index >= 0) timers.splice(index, 1);
    };
    return {
        timers,
        restore() {
            window.setTimeout = previousSetTimeout;
            window.clearTimeout = previousClearTimeout;
        },
    };
}

function runManualTimer(timers) {
    const timer = timers.at(-1);
    assert.ok(timer);
    timer.callback();
}

test('selecting the markdown tab focuses the reading surface', () => {
    let focused = 0;
    let timers;
    const { document, view } = createView(
        createModel({ status: 'ready', markdown: 'Hello' }),
        {},
        {
            configureWindow(window) {
                timers = installManualTimers(window);
            },
            editorFactory(options) {
                const editor = createTestInlineEditor(options);
                const focus = editor.focus.bind(editor);
                editor.focus = () => {
                    focused += 1;
                    focus();
                };
                return editor;
            },
        }
    );
    document.body.appendChild(view.root);

    try {
        view.handleTabSelection(true);
        runManualTimer(timers.timers);
        assert.equal(focused, 1);

        focused = 0;
        view.handleTabSelection(false);
        assert.equal(focused, 0);
    }
    finally {
        view.destroy();
        timers.restore();
    }
});

test('selecting the markdown tab leaves a note editor focused', () => {
    let focused = 0;
    let timers;
    const { document, view, shadow } = createView(
        createModel({ status: 'ready', markdown: 'Hello' }),
        {},
        {
            configureWindow(window) {
                timers = installManualTimers(window);
            },
            editorFactory(options) {
                const editor = createTestInlineEditor(options);
                editor.focus = () => {
                    focused += 1;
                };
                return editor;
            },
        }
    );
    document.body.appendChild(view.root);
    const note = document.createElement('iframe');
    document.body.appendChild(note);
    Object.defineProperty(document, 'activeElement', {
        configurable: true,
        get() {
            return note;
        },
    });

    try {
        view.handleTabSelection(true);
        runManualTimer(timers.timers);
        assert.equal(focused, 0);

        const field = shadow.querySelector('#mktero-notes-search');
        Object.defineProperty(shadow, 'activeElement', {
            configurable: true,
            get() {
                return field;
            },
        });
        Object.defineProperty(document, 'activeElement', {
            configurable: true,
            get() {
                return view.host;
            },
        });
        view.handleTabSelection(true);
        runManualTimer(timers.timers);
        assert.equal(focused, 0);
    }
    finally {
        view.destroy();
        timers.restore();
    }
});

test('selecting the tab takes focus back from a hidden frame outside it', () => {
    let focused = 0;
    let timers;
    const { document, view } = createView(
        createModel({ status: 'ready', markdown: 'Hello' }),
        {},
        {
            configureWindow(window) {
                timers = installManualTimers(window);
            },
            editorFactory(options) {
                const editor = createTestInlineEditor(options);
                editor.focus = () => {
                    focused += 1;
                };
                return editor;
            },
        }
    );
    const tab = document.createElement('div');
    document.body.appendChild(tab);
    tab.appendChild(view.root);
    const otherFrame = document.createElement('iframe');
    document.body.appendChild(otherFrame);
    Object.defineProperty(document, 'activeElement', {
        configurable: true,
        get() {
            return otherFrame;
        },
    });

    try {
        view.handleTabSelection(true);
        runManualTimer(timers.timers);
        assert.equal(focused, 1);
    }
    finally {
        view.destroy();
        timers.restore();
    }
});

test('closing the hosted note editor returns focus to the reader', async () => {
    let focused = 0;
    let timers;
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Paper',
        sourceKind: 'markdown',
        zoteroNotes: createNotesBridge({
            async list() {
                return {
                    status: 'ready',
                    editable: true,
                    annotationCount: 0,
                    notes: [{ id: 1, title: 'Note' }],
                };
            },
            canHostEditor: () => true,
            async mountEditor(_container, { noteID }) {
                return {
                    noteID,
                    editable: true,
                    insertAnnotations() {},
                    destroy() {},
                };
            },
        }),
    }), {}, {
        configureWindow(window) {
            timers = installManualTimers(window);
        },
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.focus = () => {
                focused += 1;
            };
            return editor;
        },
    });
    document.body.appendChild(view.root);

    try {
        await flushView();
        shadow.querySelector('.mktero-zotero-note-link').click();
        await flushView();
        assert.equal(
            shadow.querySelector('.mktero-zotero-notes-editor-view').hidden,
            false
        );

        shadow.querySelector('.mktero-zotero-note-back').click();
        runManualTimer(timers.timers);

        assert.equal(
            shadow.querySelector('.mktero-zotero-notes-list-view').hidden,
            false
        );
        assert.equal(focused, 1);
    }
    finally {
        view.destroy();
        timers.restore();
    }
});

test('landmark keys do nothing while a note outside the markdown view is focused', () => {
    const { document, view, shadow, jumps } = createLandmarkView();

    try {
        view.syncActiveNavigation(0);
        const note = document.createElement('textarea');
        document.body.appendChild(note);
        const typed = dispatchShortcut(note, { key: 'n' });
        const shifted = dispatchShortcut(note, { key: 'N', shiftKey: true });
        const question = dispatchShortcut(document.body, { key: '?' });

        assert.equal(typed.defaultPrevented, false);
        assert.equal(shifted.defaultPrevented, false);
        assert.equal(question.defaultPrevented, false);
        assert.deepEqual(jumps, []);
        assert.equal(view.shortcutsPanelOpen, false);

        const inside = dispatchViewShortcut(shadow, { key: 'n' });
        assert.equal(inside.defaultPrevented, true);
        assert.equal(jumps.length, 1);
    }
    finally {
        view.destroy();
    }
});

test('flushing succeeds immediately when there is no pending correction', () => {
    const commits = [];
    const { view } = createView(createModel({
        status: 'ready',
        markdown: 'Original text.',
        onCommitCorrection: correction => commits.push(correction),
    }));

    try {
        assert.equal(view.flushPendingCorrection(), true);
        view.editor.getPendingCorrection = () => null;
        assert.equal(view.flushPendingCorrection(), true);
        assert.deepEqual(commits, []);
    }
    finally {
        view.destroy();
    }
});

test('flushing waits for the pending correction write without offering translation', async () => {
    const pending = {
        blockID: 'paragraph-1',
        replacementMarkdown: 'Corrected text.',
    };
    const commits = [];
    let finishCommit;
    let saved = false;
    let settled = false;
    let translationOffers = 0;
    const { view } = createView(createModel({
        status: 'ready',
        markdown: 'Original text.',
        onCommitCorrection(correction) {
            commits.push(correction);
            return new Promise(resolve => {
                finishCommit = () => {
                    saved = true;
                    resolve({
                        translationRefresh: {
                            blockIDs: ['paragraph-1'],
                            targetLanguage: 'zh-CN',
                            translationView: 'compare',
                        },
                    });
                };
            });
        },
    }));
    view.editor.getPendingCorrection = () => pending;
    view.offerChangedBlockTranslation = () => {
        translationOffers += 1;
    };

    try {
        const result = view.flushPendingCorrection();
        assert.ok(result instanceof Promise);
        assert.deepEqual(commits, [pending]);
        void result.then(() => { settled = true; });
        await Promise.resolve();
        assert.equal(saved, false);
        assert.equal(settled, false);

        finishCommit();
        assert.equal(await result, true);
        assert.equal(saved, true);
        assert.equal(translationOffers, 0);
    }
    finally {
        view.editor.getPendingCorrection = () => null;
        finishCommit?.();
        view.destroy();
    }
});

test('flushing reports pending correction failures without rejecting', async t => {
    for (const failure of ['read', 'sync-commit', 'async-commit', 'unavailable']) {
        await t.test(failure, async () => {
            const error = new Error(`${failure} failed`);
            const errors = [];
            const pending = {
                blockID: 'paragraph-1',
                replacementMarkdown: 'Corrected text.',
            };
            let commits = 0;
            const { view } = createView(createModel({
                status: 'ready',
                markdown: 'Original text.',
                onCommitCorrection: failure === 'unavailable' ? null : () => {
                    commits += 1;
                    if (failure === 'sync-commit') throw error;
                    return Promise.reject(error);
                },
            }), { logError: logged => errors.push(logged) });
            view.editor.getPendingCorrection = () => {
                if (failure === 'read') throw error;
                return pending;
            };

            try {
                const result = view.flushPendingCorrection();
                if (failure === 'async-commit') {
                    assert.ok(result instanceof Promise);
                }
                else {
                    assert.equal(result, false);
                }
                assert.equal(await result, false);
                assert.equal(commits, failure.endsWith('-commit') ? 1 : 0);
                if (failure === 'unavailable') {
                    assert.equal(errors.length, 1);
                    assert.match(errors[0].message, /correction saving is unavailable/);
                }
                else {
                    assert.deepEqual(errors, [error]);
                }
            }
            finally {
                view.editor.getPendingCorrection = () => null;
                view.destroy();
            }
        });
    }
});

test('saves an open correction before a closing tab destroys its editor', async () => {
    const markdown = 'The study included 5O participants.';
    const events = [];
    const errors = [];
    let pending = {
        blockID: 'paragraph-1',
        replacementMarkdown: 'The study included 50 participants.',
    };
    let failSave = false;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown,
        sourceKind: 'markdown',
        correctionMode: true,
        editableBlocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: markdown.length,
        }],
        onSetCorrectionMode() {},
        onCommitCorrection(correction) {
            events.push(['commit', correction]);
            return failSave
                ? Promise.reject(new Error('disk full'))
                : Promise.resolve({});
        },
    });
    const editorFactory = () => ({
        getPendingCorrection: () => pending,
        setDocument() {},
        setCorrectionState() {},
        refreshRendering() {},
        destroy() {
            events.push(['destroy-editor']);
        },
    });
    const zotero = { logError: error => errors.push(error.message) };

    const first = createView(model, zotero, { editorFactory });
    first.view.destroy();
    // The tab closes its revision session right after destroy() returns, so
    // the commit must already be queued.
    assert.deepEqual(events, [
        ['commit', pending],
        ['destroy-editor'],
    ]);
    first.view.destroy();
    assert.equal(events.length, 2);

    events.length = 0;
    failSave = true;
    const second = createView(model, zotero, { editorFactory });
    second.view.destroy();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events.map(([type]) => type), ['commit', 'destroy-editor']);
    assert.deepEqual(errors, ['disk full']);

    events.length = 0;
    pending = null;
    const third = createView(model, zotero, { editorFactory });
    third.view.destroy();
    assert.deepEqual(events, [['destroy-editor']]);
});

test('saves an open correction when the closing window cannot clear its timers', () => {
    const markdown = [
        '# Methods',
        '',
        'The study included 5O participants.',
    ].join('\n');
    const commits = [];
    const positions = [];
    const errors = [];
    const pending = {
        blockID: 'paragraph-1',
        replacementMarkdown: 'The study included 50 participants.',
    };
    let editorOptions;
    // linkedom's window timers are the process timers. Replacing them
    // without restoring them makes every later test's clearTimeout throw.
    const previousSetTimeout = globalThis.setTimeout;
    const previousClearTimeout = globalThis.clearTimeout;
    try {
        const { view } = createView(createModel({
            status: 'ready',
            progress: 100,
            markdown,
            cacheKey: 'c'.repeat(64),
            sourceKind: 'markdown',
            onCommitCorrection(correction) {
                commits.push(correction);
                return Promise.resolve({});
            },
            onReadingPositionChange: anchor => positions.push(anchor),
        }), { logError: error => errors.push(error.message) }, {
            readingPositionDelay: 1000,
            // A main window that is unloading still runs scripts, but its timer
            // functions can throw.
            configureWindow(window) {
                window.setTimeout = () => 7;
                window.clearTimeout = () => {
                    throw new Error('NS_ERROR_NOT_INITIALIZED');
                };
            },
            editorFactory(options) {
                editorOptions = options;
                return {
                    ...createTestInlineEditor(options),
                    getPendingCorrection: () => pending,
                };
            },
        });
        editorOptions.onViewportChange(markdown.indexOf('The study'));
        assert.equal(positions.length, 0);

        assert.doesNotThrow(() => view.destroy());

        assert.deepEqual(commits, [pending]);
        assert.ok(errors.includes('NS_ERROR_NOT_INITIALIZED'));
    }
    finally {
        globalThis.setTimeout = previousSetTimeout;
        globalThis.clearTimeout = previousClearTimeout;
    }
});

function createCopyDeliveryView({
    visible = true,
    hooks = true,
    zotero = {},
    configureWindow,
} = {}) {
    const clipboard = { reads: [], writes: [] };
    const model = createModel({
        status: 'ready',
        markdown: 'Copied passage',
        ...(hooks
            ? {
                onReadClipboard: () => {
                    clipboard.reads.push('read');
                    return 'Copied passage';
                },
                onWriteClipboard: text => {
                    clipboard.writes.push(text);
                },
            }
            : {}),
    });
    let editorOptions = null;
    const created = createView(model, zotero, {
        configureWindow,
        editorFactory: options => {
            editorOptions = options;
            const editor = createTestInlineEditor(options);
            editor.watchCount = 0;
            editor.cancelCount = 0;
            editor.watchCopyShortcut = () => { editor.watchCount++; };
            editor.cancelCopyDelivery = () => { editor.cancelCount++; };
            return editor;
        },
    });
    created.document.body.appendChild(created.view.root);
    created.view.host.getClientRects = () => (visible
        ? [{ width: 800, height: 600 }]
        : []);
    return { ...created, clipboard, editorOptions: () => editorOptions };
}

function dispatchClipboardEvent(window, type, path) {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'composedPath', { value: () => path });
    window.document.dispatchEvent(event);
    return event;
}

test('Ctrl+C anywhere in the window asks the reader to watch its copy', () => {
    const { document, view } = createCopyDeliveryView();
    try {
        // Focus on the Zotero chrome: the chord never enters the shadow root.
        const event = dispatchShortcut(document.body, { key: 'c', ctrlKey: true });
        assert.equal(view.editor.watchCount, 1);
        // The reader only watches; Firefox's own copy still runs.
        assert.equal(event.defaultPrevented, false);

        dispatchShortcut(document.body, { key: 'c', metaKey: true });
        dispatchShortcut(document.body, { key: 'C', ctrlKey: true, shiftKey: true });
        assert.equal(view.editor.watchCount, 1);
    }
    finally {
        view.destroy();
    }
});

test('Cmd+C is the copy chord on macOS', () => {
    const { document, view } = createCopyDeliveryView({ zotero: { isMac: true } });
    try {
        dispatchShortcut(document.body, { key: 'c', ctrlKey: true });
        assert.equal(view.editor.watchCount, 0);
        dispatchShortcut(document.body, { key: 'c', metaKey: true });
        assert.equal(view.editor.watchCount, 1);
    }
    finally {
        view.destroy();
    }
});

test('Ctrl+C in a field or another frame stays with that control', () => {
    const { document, view } = createCopyDeliveryView();
    try {
        const search = document.createElement('input');
        search.type = 'search';
        document.body.appendChild(search);
        dispatchShortcut(search, { key: 'c', ctrlKey: true });

        const frame = document.createElement('iframe');
        document.body.appendChild(frame);
        focusElement(document, frame);
        dispatchShortcut(document.body, { key: 'c', ctrlKey: true });

        assert.equal(view.editor.watchCount, 0);
    }
    finally {
        view.destroy();
    }
});

test('a reader behind another tab does not watch Ctrl+C', () => {
    const { document, view } = createCopyDeliveryView({ visible: false });
    try {
        dispatchShortcut(document.body, { key: 'c', ctrlKey: true });
        assert.equal(view.editor.watchCount, 0);
    }
    finally {
        view.destroy();
    }
});

test('the reader checks copies only when the platform offers a clipboard read', async () => {
    const checked = createCopyDeliveryView();
    const unchecked = createCopyDeliveryView({ hooks: false });
    try {
        const deliverCopy = checked.editorOptions().deliverCopy;
        assert.equal(typeof deliverCopy, 'function');
        assert.equal(unchecked.editorOptions().deliverCopy, null);

        assert.equal(await deliverCopy({ action: 'read' }), 'Copied passage');
        await deliverCopy({ action: 'write', text: 'Copied passage' });
        assert.deepEqual(checked.clipboard.reads, ['read']);
        assert.deepEqual(checked.clipboard.writes, ['Copied passage']);
        assert.throws(() => deliverCopy({ action: 'erase' }), /unavailable/);
    }
    finally {
        checked.view.destroy();
        unchecked.view.destroy();
    }
});

test('a copy outside the reader stops its pending delivery', () => {
    const { document, view } = createCopyDeliveryView();
    try {
        const window = document.defaultView;
        dispatchClipboardEvent(window, 'copy', [view.host, document.body]);
        assert.equal(view.editor.cancelCount, 0);

        dispatchClipboardEvent(window, 'copy', [document.body]);
        dispatchClipboardEvent(window, 'cut', [document.body]);
        assert.equal(view.editor.cancelCount, 2);
    }
    finally {
        view.destroy();
    }
});

test('a delivery stops once the reader no longer has the keyboard', () => {
    const { document, view } = createCopyDeliveryView();
    try {
        assert.equal(view.isCopyDeliveryActive(), true);

        const frame = document.createElement('iframe');
        document.body.appendChild(frame);
        focusElement(document, frame);
        assert.equal(view.isCopyDeliveryActive(), false);

        focusElement(document, view.host);
        document.hasFocus = () => false;
        assert.equal(view.isCopyDeliveryActive(), false);
    }
    finally {
        view.destroy();
    }
});

test('a copy that never reached the clipboard is reported in the toolbar', () => {
    let timers;
    const { view } = createCopyDeliveryView({
        configureWindow(window) {
            timers = installManualTimers(window);
        },
    });
    try {
        view.reportCopyDeliveryFailure();
        assert.equal(view.elements.actionStatus.hidden, false);
        assert.equal(
            view.elements.actionStatus.textContent,
            'Copy failed. Press Ctrl+C again.'
        );
        // A later render does not clear it before its timeout.
        view.render(view.model);
        assert.equal(view.elements.actionStatus.hidden, false);
        runManualTimer(timers.timers);
        assert.equal(view.elements.actionStatus.hidden, true);
    }
    finally {
        view.destroy();
        timers.restore();
    }
});

test('destroying the view removes the copy listeners', () => {
    const { document, view } = createCopyDeliveryView();
    const editor = view.editor;
    view.destroy();
    dispatchShortcut(document.body, { key: 'c', ctrlKey: true });
    dispatchClipboardEvent(document.defaultView, 'copy', [document.body]);
    assert.equal(editor.watchCount, 0);
    assert.equal(editor.cancelCount, 0);
});

test('annotationQuoteText prefers the source range over the saved text', () => {
    const markdown = 'The model $\\hat{G} = \\mu + \\sum_{i}\\beta_{i}g_{i}$ is defined.';
    const annotation = {
        text: '\\hat{G} = \\mu + \\sum_{i}\\beta_{i}g_{i}',
        ranges: [{ from: 10, to: 50 }],
    };
    const { view } = createView();
    const quoteText = view.annotationQuoteText(annotation, markdown.length, markdown);
    assert.equal(quoteText, '$\\hat{G} = \\mu + \\sum_{i}\\beta_{i}g_{i}$');
});

test('annotationQuoteText falls back to saved text when ranges are invalid', () => {
    const markdown = 'Some text';
    const annotation = {
        text: 'fallback',
        ranges: [{ from: 20, to: 30 }],
    };
    const { view } = createView();
    const quoteText = view.annotationQuoteText(annotation, markdown.length, markdown);
    assert.equal(quoteText, 'fallback');
});

test('annotationQuoteText falls back to saved text when markdown is empty', () => {
    const annotation = {
        text: 'saved text',
        ranges: [{ from: 0, to: 10 }],
    };
    const { view } = createView();
    const quoteText = view.annotationQuoteText(annotation, 0, '');
    assert.equal(quoteText, 'saved text');
});

test('annotationQuoteText typesets a caption formula the way the reader does', () => {
    const markdown = String.raw`![Figure 1. point $\\hat{G}$ and the deviation $P - \\hat{G}$ isolates.](figures/fig.png)`;
    const from = markdown.indexOf('point');
    const to = markdown.indexOf('isolates.') + 'isolates'.length;
    const { view } = createView();
    const quoteText = view.annotationQuoteText({
        text: String.raw`point \\hat{G} and the deviation P - \\hat{G} isolates`,
        ranges: [{ from, to }],
    }, markdown.length, markdown);
    const html = renderInlineMathTextHTML(quoteText);

    assert.equal(
        quoteText,
        String.raw`point $\hat{G}$ and the deviation $P - \hat{G}$ isolates`
    );
    assert.match(html, /application\/x-tex">\\hat\{G\}<\/annotation>/u);
    assert.match(html, /application\/x-tex">P - \\hat\{G\}<\/annotation>/u);
    assert.doesNotMatch(html, /application\/x-tex">hat\{G\}<\/annotation>/u);
});

test('annotationQuoteText keeps a TeX row break that is not image escaping', () => {
    const markdown = String.raw`Rows $a \\ b$ stay.`;
    const { view } = createView();
    assert.equal(
        view.annotationQuoteText({
            text: 'ignored',
            ranges: [{ from: 0, to: markdown.length }],
        }, markdown.length, markdown),
        markdown
    );
});

function createAnnotationWindow(changes = {}, options = {}) {
    const created = [];
    let editorOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        onCreateMarkdownAnnotation: annotation => {
            created.push(annotation);
            return {
                ...annotation,
                id: `mktero-local-${created.length}`,
                source: 'markdown',
                type: 'highlight',
            };
        },
        ...changes,
    });
    const { view, shadow } = createView(model, {}, {
        ...options,
        editorFactory(editorFactoryOptions) {
            editorOptions = editorFactoryOptions;
            return {
                setDocument() {},
                setCorrectionState() {},
                refreshRendering() {},
                destroy() {},
            };
        },
    });
    return { view, shadow, model, created, editorOptions };
}

test('republishes translated write capability when the host enables or removes annotation creation', t => {
    const model = createModel({ status: 'ready', markdown: 'Original sentence.' });
    const writable = [];
    const { view } = createView(model, {}, {
        editorFactory: () => ({
            setDocument: document => writable.push(document.canAnnotateTranslation),
            setCorrectionState() {}, refreshRendering() {}, destroy() {},
        }),
    });
    t.after(() => view.destroy());
    view.render({ ...model, onCreateMarkdownAnnotation() {} });
    view.render({ ...model, onCreateMarkdownAnnotation() {} });
    view.render(model);
    assert.deepEqual(writable, [false, true, false]);
});

test('a translated highlight reports local storage until the complete PDF identity arrives', async t => {
    let ids = null;
    const { view, model, shadow, editorOptions } = createAnnotationWindow({
        markdown: 'The original sentence.',
        onGetSynchronizedAnnotationIDs: () => ids,
    });
    t.after(() => view.destroy());
    const status = shadow.querySelector('.markdown-reader-action-status');
    await editorOptions.createMarkdownAnnotation({
        text: 'The original sentence.', ranges: [{ from: 0, to: 22 }], color: '#ffd400',
    }, { side: 'source', rangesAreSource: true });
    assert.match(status.textContent, /Saved in Mktero/);
    view.render({ ...model, annotationOverlay: { matched: [], unmatched: [] } });
    assert.match(status.textContent, /Saved in Mktero/);
    ids = ['page-one', 'page-two'];
    view.render(model);
    assert.equal(status.textContent, 'Saved as a Zotero PDF annotation');
});

test('a mixed translated selection reports its saved range and skipped block counts after saving', async t => {
    const markdown = 'First match. Skipped paragraph. Second match.';
    const draft = {
        text: 'First match. Second match.', comment: 'Evidence', color: '#ffd400',
        ranges: [{ from: 0, to: 12 }, { from: markdown.indexOf('Second'), to: markdown.length }],
    };
    let synchronized = false;
    const { view, model, shadow, created, editorOptions } = createAnnotationWindow({
        markdown, onGetSynchronizedAnnotationIDs: () => synchronized ? ['pdf'] : [],
    });
    t.after(() => view.destroy());
    const status = shadow.querySelector('.markdown-reader-action-status');
    assert.equal(status.hidden, true);
    await editorOptions.createMarkdownAnnotation(draft, { side: 'source', rangesAreSource: true, skippedBlockCount: 1 });
    assert.equal(created.length, 1);
    assert.deepEqual(created[0].ranges, draft.ranges);
    assert.equal(created[0].skippedBlockCount, undefined, 'counts belong to the save confirmation only');
    assert.match(status.textContent, /Annotated 2 .*1 skipped.*Saved in Mktero/);
    synchronized = true;
    view.render(model);
    assert.match(status.textContent, /Annotated 2 .*1 skipped.*Saved as a Zotero PDF annotation/);

    await assert.rejects(editorOptions.createMarkdownAnnotation({ ...draft, text: 'Unrelated quote' }, {
        side: 'source', rangesAreSource: true, skippedBlockCount: 4,
    }));
    assert.equal(created.length, 1);
    assert.equal(status.hidden, true, 'failed saves must not announce a partial success');
});

test('a translated highlight keeps the local failure reason and can retry the same annotation', async t => {
    let ids;
    const retries = [];
    const { view, model, shadow, editorOptions, created } = createAnnotationWindow({
        markdown: 'Original sentence.',
        onGetSynchronizedAnnotationIDs: () => ids,
        onRetryMarkdownAnnotationSynchronization: id => retries.push(id),
    });
    t.after(() => view.destroy());
    const saved = await editorOptions.createMarkdownAnnotation({
        text: model.markdown, ranges: [{ from: 0, to: model.markdown.length }], color: '#ffd400',
    }, { side: 'source', rangesAreSource: true });
    const status = shadow.querySelector('.markdown-reader-action-status');
    const failed = { ...saved, synchronization: { status: 'failed', reason: 'text-ambiguous' } };
    view.render({ ...model, annotationOverlay: { matched: [failed], unmatched: [] } });
    assert.match(status.textContent, /PDF matching failed/);
    view.setFocusMode(true);
    assert.equal(status.hidden, false);
    assert.match(shadow.querySelector('.markdown-note-sync--failed').textContent, /Multiple PDF matches/);
    view.noteListFilter = { query: 'unrelated filter', colors: [], commentsOnly: false };
    view.syncNotesFromModel();
    assert.equal(shadow.querySelector('.markdown-note-link'), null);
    status.querySelector('button').click();
    assert.equal(view.outlineSegment, 'annotations');
    assert.equal(view.sidePanels.outline.visible, true);
    assert.equal(view.noteListFilter.query, '');
    assert.equal(shadow.querySelector('.markdown-note-link').getAttribute('data-annotation-id'), saved.id);
    assert.equal(status.hidden, true);
    await view.retryMarkdownAnnotationSynchronization(saved.id);
    assert.deepEqual(retries, [saved.id]);
    assert.match(status.textContent, /Locating/);
    ids = ['confirmed'];
    view.render(model);
    assert.match(status.textContent, /Zotero PDF annotation/);
    assert.equal(created.length, 1);
});

for (const tracksPDF of [false, true]) {
    test(`removing a translated highlight clears its feedback (PDF sync: ${tracksPDF})`, async t => {
        const { view, model, shadow, editorOptions } = createAnnotationWindow({
            markdown: 'Selected.',
            onDeleteMarkdownAnnotation() {},
            ...(tracksPDF ? { onGetSynchronizedAnnotationIDs: () => null } : {}),
        });
        t.after(() => view.destroy());
        const saved = await editorOptions.createMarkdownAnnotation({
            text: model.markdown, ranges: [{ from: 0, to: model.markdown.length }], color: '#ffd400',
        }, { side: 'source', rangesAreSource: true });
        const status = shadow.querySelector('.markdown-reader-action-status');
        assert.match(status.textContent, tracksPDF ? /Locating/ : /Annotation added to this reader/);
        await view.deleteAnnotation(saved.id);
        assert.equal(status.hidden, true);
        view.render(view.model);
        assert.equal(status.hidden, true);
    });
}

test('recognizes a fast PDF save and keeps newer reader feedback when an older save resolves', async t => {
    const pending = Promise.withResolvers();
    const started = Promise.withResolvers();
    const calls = [];
    const { view, model, shadow, editorOptions } = createAnnotationWindow({
        markdown: 'First. Second.',
        onCreateMarkdownAnnotation: async annotation => {
            calls.push(annotation.text);
            if (annotation.text === 'First.') {
                started.resolve();
                await pending.promise;
            }
            return { ...annotation, id: annotation.text, source: 'markdown', type: 'highlight' };
        },
        onGetSynchronizedAnnotationIDs: id => id === 'Second.' ? ['PDF00001'] : null,
    });
    t.after(() => view.destroy());
    const status = shadow.querySelector('.markdown-reader-action-status');
    const save = (text, from) => editorOptions.createMarkdownAnnotation({
        text, ranges: [{ from, to: from + text.length }], color: '#ffd400',
    }, { side: 'source', rangesAreSource: true });
    const first = save('First.', 0);
    await started.promise;
    await save('Second.', 7);
    assert.equal(status.textContent, 'Saved as a Zotero PDF annotation');
    pending.resolve();
    await first;
    assert.equal(status.textContent, 'Saved as a Zotero PDF annotation');
    view.reportCopyDeliveryFailure();
    const newerMessage = status.textContent;
    view.render(model);
    assert.equal(status.hasAttribute('data-annotation-feedback'), false);
    assert.equal(status.textContent, newerMessage);
    assert.deepEqual(calls, ['First.', 'Second.']);
});

test('selects a newly saved highlight without moving the reading viewport', async () => {
    const markdown = 'Previous annotation.\n\nContext before the newly highlighted passage.';
    const from = markdown.indexOf('newly highlighted');
    const { view, shadow, editorOptions } = createAnnotationWindow({
        markdown,
        annotationOverlay: { matched: [{
            id: 'PREVIOUS', type: 'highlight', text: 'Previous annotation.',
            color: '#ffd400', pageLabel: '12', ranges: [{ from: 0, to: 20 }],
        }], unmatched: [] },
    });
    const scrolls = [];
    const retained = [];
    view.editor.scrollToOffset = offset => scrolls.push(offset);
    view.editor.retainNavigationOffset = offset => retained.push(offset);
    const list = shadow.querySelector('.markdown-notes-list');
    list.scrollTop = 0;
    list.getBoundingClientRect = () => ({ top: 100, bottom: 300, height: 200 });
    const createNoteItem = view.createNoteItem.bind(view);
    view.createNoteItem = (...args) => {
        const item = createNoteItem(...args);
        item.getBoundingClientRect = () => ({ top: 350, bottom: 430, height: 80 });
        return item;
    };
    const activeID = () => shadow.querySelector('.markdown-note-link.is-active')
        ?.getAttribute('data-annotation-id');

    try {
        view.syncActiveNavigation(0);
        assert.equal(activeID(), 'PREVIOUS');
        const saved = await editorOptions.createMarkdownAnnotation({
            text: 'newly highlighted passage', color: '#ffd400',
            ranges: [{ from, to: from + 'newly highlighted passage'.length }],
        }, { side: 'source' });

        assert.equal(shadow.querySelectorAll('.markdown-note-link').length, 2);
        assert.equal(activeID(), saved.id, 'Saving must select the new annotation rather than the viewport predecessor');
        assert.equal(shadow.querySelector('.markdown-note-link.is-active')
            .getAttribute('aria-current'), 'location');
        assert.deepEqual(scrolls, [], 'Saving must not recenter the article');
        assert.deepEqual(retained, [from]);
        assert.equal(list.scrollTop, 130, 'Only the annotation list should scroll to reveal the new card');
        view.render({ ...view.model, annotationOverlay: { ...view.model.annotationOverlay } });
        editorOptions.onViewportChange(from);
        assert.equal(activeID(), saved.id, 'A passive refresh must keep the saved annotation selected');
        editorOptions.onViewportChange(0);
        assert.equal(activeID(), 'PREVIOUS', 'Moving back must resume automatic selection');
    }
    finally {
        view.destroy();
    }
});

test('keeps the created annotation identity when highlights share their starting offset', async () => {
    const markdown = 'A highlighted passage.';
    const draft = { text: markdown, color: '#ffd400', ranges: [{ from: 0, to: markdown.length }] };
    const { view, shadow, editorOptions } = createAnnotationWindow({
        markdown,
        annotationOverlay: { matched: [{ ...draft, id: 'OLD', type: 'highlight' }], unmatched: [] },
    });
    try {
        const saved = await editorOptions.createMarkdownAnnotation(draft, { side: 'source' });
        view.syncActiveNavigation(0);
        assert.equal(shadow.querySelector('.markdown-note-link.is-active')
            .getAttribute('data-annotation-id'), saved.id);
        shadow.querySelector('.markdown-note-link[data-annotation-id="OLD"]').click();
        assert.equal(shadow.querySelector('.markdown-note-link.is-active')
            .getAttribute('data-annotation-id'), 'OLD');
    }
    finally { view.destroy(); }
});

test('follows the exact PDF identity when a selected local highlight synchronizes', async () => {
    const markdown = 'Previous.\n\nA newly highlighted passage.';
    const draft = { text: 'newly highlighted passage', color: '#ffd400',
        ranges: [{ from: markdown.indexOf('newly'), to: markdown.length - 1 }] };
    let synchronized = false;
    const { view, shadow, editorOptions } = createAnnotationWindow({
        markdown,
        onGetSynchronizedAnnotationIDs: id => synchronized && id === 'mktero-local-1'
            ? ['PDFPRIMARY', 'PDFSECOND'] : null,
    });
    try {
        await editorOptions.createMarkdownAnnotation(draft, { side: 'source' });
        synchronized = true;
        view.render({ ...view.model, annotationOverlay: { matched: [], unmatched: [] } });
        assert.equal(shadow.querySelector('.markdown-note-link.is-active'), null);
        view.render({ ...view.model, annotationOverlay: { matched: [
            // The PDF may map to a slightly different range or span pages.
            { ...draft, id: 'PDFPRIMARY', type: 'highlight', ranges: [{ from: draft.ranges[0].from + 1, to: markdown.length - 1 }] },
            { ...draft, id: 'PDFSECOND', type: 'highlight', ranges: [{ from: markdown.length - 2, to: markdown.length - 1 }] },
        ], unmatched: [] } });
        editorOptions.onViewportChange(draft.ranges[0].from);
        assert.equal(shadow.querySelector('.markdown-note-link.is-active')
            .getAttribute('data-annotation-id'), 'PDFPRIMARY');
    }
    finally { view.destroy(); }
});

test('does not append an obsolete local highlight when PDF synchronization already refreshed the overlay', async () => {
    const markdown = 'A newly highlighted passage.';
    const draft = { text: markdown, color: '#ffd400', ranges: [{ from: 0, to: markdown.length }] };
    let view;
    const window = createAnnotationWindow({
        markdown,
        onGetSynchronizedAnnotationIDs: id => id === 'mktero-fast' ? ['PDFFAST'] : null,
        onCreateMarkdownAnnotation: annotation => {
            view.render({ ...view.model, annotationOverlay: { matched: [
                { ...annotation, id: 'PDFFAST', type: 'highlight' },
            ], unmatched: [] } });
            return { ...annotation, id: 'mktero-fast', source: 'markdown', type: 'highlight' };
        },
    });
    view = window.view;
    try {
        await window.editorOptions.createMarkdownAnnotation(draft, { side: 'source' });
        assert.equal(window.shadow.querySelectorAll('.markdown-note-link').length, 1);
        assert.equal(window.shadow.querySelector('.markdown-note-link.is-active')
            .getAttribute('data-annotation-id'), 'PDFFAST');
    }
    finally { view.destroy(); }
});

test('a delayed save does not replace the annotation the reader clicked meanwhile', async () => {
    const markdown = 'Previous annotation.\n\nA newly highlighted passage.';
    const pending = Promise.withResolvers();
    const { view, shadow, editorOptions } = createAnnotationWindow({
        markdown,
        annotationOverlay: { matched: [{ id: 'OLD', text: 'Previous annotation.',
            type: 'highlight', color: '#ffd400', ranges: [{ from: 0, to: 20 }] }], unmatched: [] },
        onCreateMarkdownAnnotation: async annotation => {
            await pending.promise;
            return { ...annotation, id: 'mktero-delayed', source: 'markdown', type: 'highlight' };
        },
    });
    try {
        const saving = editorOptions.createMarkdownAnnotation({ text: 'newly highlighted passage',
            color: '#ffd400', ranges: [{ from: markdown.indexOf('newly'), to: markdown.length - 1 }] },
        { side: 'source' });
        shadow.querySelector('.markdown-note-link[data-annotation-id="OLD"]').click();
        pending.resolve();
        await saving;
        assert.equal(shadow.querySelectorAll('.markdown-note-link').length, 2);
        assert.equal(shadow.querySelector('.markdown-note-link.is-active')
            .getAttribute('data-annotation-id'), 'OLD');
    }
    finally { view.destroy(); }
});

test('a source switch during draft creation cannot write to the new PDF', async t => {
    const writes = [];
    const model = createModel({
        status: 'ready', sourceKind: 'markdown', sourceItemID: 42, markdown: 'alpha beta',
        onCreateMarkdownAnnotation: async draft => { writes.push(draft); return { ...draft, id: 'a' }; },
    });
    const { view } = createView(model);
    t.after(() => view.destroy());
    const result = view.createMarkdownAnnotation({
        text: 'alpha', type: 'highlight', color: '#ffd400', comment: '',
        ranges: [{ from: 0, to: 5 }], source: 'markdown',
    }, { side: 'source' });
    model.sourceItemID = 84;
    await result;
    assert.equal(writes.length, 0);
});

test('the latest annotation creation stays selected when saves finish out of order', async () => {
    const markdown = 'First passage. Second passage.';
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    const { view, shadow, editorOptions } = createAnnotationWindow({
        markdown,
        onCreateMarkdownAnnotation: async annotation => {
            const isFirst = annotation.text.startsWith('First');
            await (isFirst ? first.promise : second.promise);
            return { ...annotation, id: isFirst ? 'mktero-first' : 'mktero-second',
                source: 'markdown', type: 'highlight' };
        },
    });
    try {
        const earlier = editorOptions.createMarkdownAnnotation({ text: 'First passage',
            color: '#ffd400', ranges: [{ from: 0, to: 13 }] }, { side: 'source' });
        const later = editorOptions.createMarkdownAnnotation({ text: 'Second passage',
            color: '#ffd400', ranges: [{ from: 15, to: 29 }] }, { side: 'source' });
        second.resolve();
        await later;
        first.resolve();
        await earlier;
        assert.equal(shadow.querySelectorAll('.markdown-note-link').length, 2);
        assert.equal(shadow.querySelector('.markdown-note-link.is-active')
            .getAttribute('data-annotation-id'), 'mktero-second');
    }
    finally { view.destroy(); }
});

test('relocates a draft highlight from its text quote after the Markdown was replaced', async () => {
    const before = 'Short intro.\n\nThe target sentence stays.';
    const after = 'A much longer restored intro.\n\nThe target sentence stays.';
    const { view, model, created, editorOptions } = createAnnotationWindow({
        markdown: before,
    });
    const from = before.indexOf('The target');
    const draft = {
        text: 'target sentence',
        comment: 'Draft note',
        color: '#ffd400',
        ranges: [{ from: from + 4, to: from + 19 }],
        textQuote: { prefix: 'Short intro. The ', suffix: ' stays.' },
    };
    view.render({ ...model, markdown: after });

    await editorOptions.createMarkdownAnnotation(draft, { side: 'source' });

    const relocated = after.indexOf('target sentence');
    assert.equal(created.length, 1);
    assert.deepEqual(created[0].ranges, [{
        from: relocated,
        to: relocated + 'target sentence'.length,
    }]);
    assert.equal(created[0].comment, 'Draft note');
    assert.equal(created[0].textQuote.suffix, ' stays.');
    view.destroy();
});

test('uses the saved text quote to pick between repeated relocated text', async () => {
    const before = 'Alpha one. repeat here. Beta two. repeat here.';
    const after = `Prefix added. ${before}`;
    const { view, model, created, editorOptions } = createAnnotationWindow({
        markdown: before,
    });
    const from = before.lastIndexOf('repeat here');
    view.render({ ...model, markdown: after });

    await editorOptions.createMarkdownAnnotation({
        text: 'repeat here',
        comment: '',
        color: '#ffd400',
        ranges: [{ from, to: from + 11 }],
        textQuote: { prefix: 'Beta two. ', suffix: '.' },
    }, { side: 'source' });

    const expected = after.lastIndexOf('repeat here');
    assert.deepEqual(created[0].ranges, [{ from: expected, to: expected + 11 }]);
    view.destroy();
});

test('still rejects a draft highlight whose text is gone from the Markdown', async () => {
    const before = 'Short intro.\n\nThe target sentence stays.';
    const { view, model, created, editorOptions } = createAnnotationWindow({
        markdown: before,
    });
    const from = before.indexOf('target');
    view.render({ ...model, markdown: 'A different document entirely.' });

    await assert.rejects(
        editorOptions.createMarkdownAnnotation({
            text: 'target sentence',
            comment: '',
            color: '#ffd400',
            ranges: [{ from, to: from + 15 }],
            textQuote: { prefix: 'Short intro. The ', suffix: ' stays.' },
        }, { side: 'source' }),
        /require original text/
    );
    assert.equal(created.length, 0);
    view.destroy();
});

test('maps a multi-range comparison highlight to its source paragraphs', async () => {
    const markdown = 'Alpha source sentence.\n\nBeta source sentence.';
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const views = createDocumentTranslationViews(markdown, blocks, [{
        id: blocks[0].id,
        markdown: 'Alpha translated.',
    }, {
        id: blocks[1].id,
        markdown: 'Beta translated.',
    }]);
    const [first, second] = views.blockRanges;
    const { view, created, editorOptions } = createAnnotationWindow({
        markdown,
        translationStatus: 'ready',
        translationView: 'compare',
        translatedMarkdown: views.translatedMarkdown,
        comparisonMarkdown: views.comparisonMarkdown,
        translationBlockRanges: views.blockRanges,
    });
    const firstStart = first.comparisonSourceFrom + 'Alpha '.length;

    await editorOptions.createMarkdownAnnotation({
        text: 'source sentence.Beta source sentence.',
        comment: '',
        color: '#ffd400',
        ranges: [
            { from: firstStart, to: first.comparisonSourceTo },
            {
                from: second.comparisonSourceFrom,
                to: second.comparisonSourceTo,
            },
        ],
    }, { side: 'source' });

    assert.equal(created.length, 1);
    assert.deepEqual(created[0].ranges, [
        { from: first.sourceFrom + 'Alpha '.length, to: first.sourceTo },
        { from: second.sourceFrom, to: second.sourceTo },
    ]);
    assert.equal(created[0].text, 'source sentence.Beta source sentence.');
    view.destroy();
});

test('shows a highlight failure the selection popup could no longer show', () => {
    let timers;
    const { view, shadow, editorOptions } = createAnnotationWindow({
        markdown: 'Some text.',
    }, {
        configureWindow(window) {
            timers = installManualTimers(window);
        },
    });
    try {
        const logged = [];
        view.zotero = { logError: error => logged.push(error) };
        const failure = new Error('store failed');

        editorOptions.onAnnotationActionError(
            'annotation.createFailed',
            failure
        );

        const status = shadow.querySelector('.markdown-reader-action-status');
        assert.equal(status.hidden, false);
        assert.equal(status.textContent, 'The annotation could not be saved.');
        assert.deepEqual(logged, [failure]);
        runManualTimer(timers.timers);
        assert.equal(status.hidden, true);
    }
    finally {
        view.destroy();
        timers.restore();
    }
});

test('rejects a relocation whose only match sits in a different context', async () => {
    const before = 'Methods. The cohort was small. Results follow.';
    // The selected sentence was rewritten; the same words now appear only in
    // an unrelated passage, so a unique match is the wrong place.
    const after = 'Methods were revised. Discussion: the cohort was small in 2019 too.';
    const { view, model, created, editorOptions } = createAnnotationWindow({
        markdown: before,
    });
    const from = before.indexOf('cohort was small');
    view.render({ ...model, markdown: after });

    await assert.rejects(
        editorOptions.createMarkdownAnnotation({
            text: 'cohort was small',
            comment: '',
            color: '#ffd400',
            ranges: [{ from, to: from + 'cohort was small'.length }],
            textQuote: { prefix: 'Methods. The ', suffix: '. Results follow.' },
        }, { side: 'source' }),
        /require original text/
    );
    assert.equal(created.length, 0);
    view.destroy();
});

function crossPageWindow(callbacks) {
    let editorOptions;
    const model = createModel({
        status: 'ready',
        progress: 100,
        markdown: 'First part. Second part.',
        annotationOverlay: {
            matched: [
                { id: 'PAGE0001', type: 'highlight', text: 'First part.', comment: '', color: '#ffd400', pageLabel: '4', ranges: [{ from: 0, to: 11 }] },
                { id: 'PAGE0002', type: 'highlight', text: 'Second part.', comment: '', color: '#ffd400', pageLabel: '5', ranges: [{ from: 12, to: 24 }] },
            ],
            unmatched: [],
        },
        ...callbacks,
    });
    const { view } = createView(model, {}, {
        editorFactory(options) {
            editorOptions = options;
            return { setDocument() {}, refreshRendering() {}, destroy() {} };
        },
    });
    return { view, model, editorOptions: () => editorOptions };
}

test('recolors every page part a cross-page color change reached', async () => {
    const { view, model, editorOptions } = crossPageWindow({
        async onChangeAnnotationColor() {
            return ['PAGE0001', 'PAGE0002'];
        },
    });

    await editorOptions().changeAnnotationColor('PAGE0001', '#ff6666');

    assert.deepEqual(
        model.annotationOverlay.matched.map(annotation => annotation.color),
        ['#ff6666', '#ff6666']
    );
    view.destroy();
});

test('updates both PDF parts when a local recolor finishes after synchronization', async t => {
    const write = Promise.withResolvers();
    const local = { id: 'mktero-local-1', source: 'markdown', type: 'underline',
        text: 'First. Second.', color: '#ffd400', ranges: [{ from: 0, to: 14 }] };
    let aliases = null;
    const { view, shadow, editorOptions } = createAnnotationWindow({
        markdown: local.text,
        annotationOverlay: { matched: [local], unmatched: [] },
        onGetSynchronizedAnnotationIDs: id => id === local.id ? aliases : null,
        onUpdateMarkdownAnnotation: () => write.promise,
    });
    t.after(() => view.destroy());

    const changing = editorOptions.changeAnnotationColor(local.id, '#5fb236');
    aliases = ['PAGE0001', 'PAGE0002'];
    view.render({ ...view.model, annotationOverlay: { matched: [
        { ...local, source: 'zotero', id: aliases[0], ranges: [{ from: 0, to: 6 }] },
        { ...local, source: 'zotero', id: aliases[1], ranges: [{ from: 7, to: 14 }] },
    ], unmatched: [] } });
    write.resolve(null);
    await changing;

    assert.deepEqual(view.model.annotationOverlay.matched.map(({ id, color }) => [id, color]), [
        ['PAGE0001', '#5fb236'], ['PAGE0002', '#5fb236'],
    ]);
    for (const button of shadow.querySelectorAll('.markdown-note-link')) {
        assert.match(button.getAttribute('style'), /#5fb236/);
    }
});

test('removes every page part a cross-page delete reached', async () => {
    const { view, model, editorOptions } = crossPageWindow({
        async onDeleteAnnotation() {
            return ['PAGE0002', 'PAGE0001'];
        },
    });

    await editorOptions().deleteAnnotation('PAGE0002');

    assert.deepEqual(model.annotationOverlay.matched, []);
    view.destroy();
});

test('changes only the clicked annotation when the action reports nothing', async () => {
    const { view, model, editorOptions } = crossPageWindow({
        async onChangeAnnotationColor() {},
    });

    await editorOptions().changeAnnotationColor('PAGE0001', '#ff6666');

    assert.deepEqual(
        model.annotationOverlay.matched.map(annotation => annotation.color),
        ['#ff6666', '#ffd400']
    );
    view.destroy();
});

test('does not save a highlight that has more segments than the store keeps', async () => {
    const { MAX_MARKDOWN_ANNOTATION_SEGMENTS } = await import('../src/core/markdown-local-annotations.js');
    const words = Array.from(
        { length: MAX_MARKDOWN_ANNOTATION_SEGMENTS + 1 },
        (_value, index) => `w${index}`
    );
    const markdown = words.join(' ');
    const { view, created, editorOptions } = createAnnotationWindow({
        markdown,
    });
    let offset = 0;
    const ranges = words.map(word => {
        const range = { from: offset, to: offset + word.length };
        offset += word.length + 1;
        return range;
    });

    await assert.rejects(
        editorOptions.createMarkdownAnnotation({
            text: words.join(''),
            comment: '',
            color: '#ffd400',
            ranges,
        }, { side: 'source' }),
        error => error.code === 'MKTERO_ANNOTATION_TOO_MANY_SEGMENTS'
    );
    assert.equal(created.length, 0);
    view.destroy();
});

function flushView() {
    return new Promise(resolve => setImmediate(resolve));
}

function wideReaderWindow(window) {
    Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        writable: true,
        value: 1400,
    });
}

function noteBridgeFailure(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
}

function createNotesBridge(overrides = {}) {
    return {
        async list() {
            return {
                status: 'ready',
                notes: [],
                editable: true,
                annotationCount: 0,
            };
        },
        canHostEditor: () => false,
        async mountEditor() {
            throw new Error('No note editor in tests');
        },
        async openInWindow() {},
        async createFromAnnotations() {
            return { noteID: null };
        },
        async annotationsForNote() {
            return [];
        },
        async selectionForNote() {
            return [];
        },
        observe: () => () => {},
        ...overrides,
    };
}

function actionStatus(shadow) {
    return shadow.querySelector('.markdown-reader-action-status');
}

test('switches the outline between headings, figures, and annotations', () => {
    const changes = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Overview\n\n## Methods',
        sourceKind: 'markdown',
    }), {}, {
        configureWindow: wideReaderWindow,
        onPanelLayoutChange: change => changes.push(change),
    });

    try {
        const segments = [
            ...shadow.querySelectorAll('.markdown-outline-segment'),
        ];
        assert.deepEqual(
            segments.map(button => button.getAttribute('data-outline-segment')),
            ['headings', 'figures', 'annotations']
        );
        assert.deepEqual(
            segments.map(button => button.textContent),
            ['Headings', 'Figures', 'Annotations']
        );
        assert.equal(segments[0].getAttribute('aria-selected'), 'true');
        assert.equal(segments[0].getAttribute('aria-controls'), 'mktero-outline-list');
        assert.equal(
            segments[2].getAttribute('aria-controls'),
            'mktero-annotations'
        );
        const outlineList = shadow.querySelector('#mktero-outline-list');
        const annotations = shadow.querySelector('#mktero-annotations');
        assert.equal(outlineList.hidden, false);
        assert.equal(annotations.hidden, true);

        segments[2].click();

        assert.equal(outlineList.hidden, true);
        assert.equal(annotations.hidden, false);
        assert.equal(segments[2].getAttribute('aria-selected'), 'true');
        assert.equal(segments[0].getAttribute('aria-selected'), 'false');
        assert.deepEqual(changes, [{ outlineSegment: 'annotations' }]);

        segments[2].click();
        assert.deepEqual(changes, [{ outlineSegment: 'annotations' }]);
        segments[1].click();
        assert.equal(outlineList.hidden, false);
        assert.equal(annotations.hidden, true);
        assert.deepEqual(changes.at(-1), { outlineSegment: 'figures' });
    }
    finally {
        view.destroy();
    }
});

test('restores a saved panel layout and clamps widths and the segment', () => {
    const changes = [];
    const restored = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Overview',
        sourceKind: 'markdown',
    }), {}, {
        configureWindow: wideReaderWindow,
        panelLayout: {
            outline: { visible: false, width: 200 },
            notes: { visible: true, width: 240 },
            outlineSegment: 'annotations',
        },
        onPanelLayoutChange: change => changes.push(change),
    });
    const clamped = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Overview',
        sourceKind: 'markdown',
    }), {}, {
        configureWindow: wideReaderWindow,
        panelLayout: {
            outline: { visible: true, width: 12 },
            notes: { visible: false, width: 9000 },
            outlineSegment: 'not-a-segment',
        },
    });

    try {
        const outline = restored.shadow.querySelector('#mktero-outline');
        const notes = restored.shadow.querySelector('#mktero-notes');
        assert.equal(outline.hidden, true);
        assert.equal(
            outline.style.getPropertyValue('--outline-width'),
            '200px'
        );
        assert.equal(
            restored.shadow.querySelector('#mktero-outline-resizer')
                .getAttribute('aria-valuenow'),
            '200'
        );
        assert.equal(notes.hidden, false);
        assert.equal(notes.style.getPropertyValue('--notes-width'), '240px');
        assert.equal(
            restored.shadow.querySelector('#mktero-outline-list').hidden,
            true
        );
        assert.equal(
            restored.shadow.querySelector('#mktero-annotations').hidden,
            false
        );
        assert.equal(
            restored.shadow.querySelector(
                '.markdown-outline-segment[data-outline-segment="annotations"]'
            ).getAttribute('aria-selected'),
            'true'
        );
        assert.deepEqual(changes, []);

        const clampedOutline = clamped.shadow.querySelector('#mktero-outline');
        const clampedNotes = clamped.shadow.querySelector('#mktero-notes');
        assert.equal(clampedOutline.hidden, false);
        assert.equal(
            clampedOutline.style.getPropertyValue('--outline-width'),
            '180px'
        );
        assert.equal(clampedNotes.hidden, true);
        assert.equal(
            clampedNotes.style.getPropertyValue('--notes-width'),
            '480px'
        );
        assert.equal(
            clamped.shadow.querySelector(
                '.markdown-outline-segment[data-outline-segment="headings"]'
            ).getAttribute('aria-selected'),
            'true'
        );
        assert.equal(
            clamped.shadow.querySelector('#mktero-annotations').hidden,
            true
        );
    }
    finally {
        restored.view.destroy();
        clamped.view.destroy();
    }
});

test('reports a user panel toggle and a completed drag or keyboard resize', () => {
    const changes = [];
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Overview',
        sourceKind: 'markdown',
    }), {}, {
        configureWindow: wideReaderWindow,
        onPanelLayoutChange: change => changes.push(change),
    });
    const outlineResizer = shadow.querySelector('#mktero-outline-resizer');

    try {
        shadow.querySelector('#mktero-notes-toggle').click();
        assert.deepEqual(changes, [{ notes: { visible: false } }]);

        dispatchMouseEvent(outlineResizer, 'mousedown', 256);
        dispatchMouseEvent(document.defaultView, 'mousemove', 300);
        assert.deepEqual(changes, [{ notes: { visible: false } }]);
        dispatchMouseEvent(document.defaultView, 'mouseup', 300);
        assert.deepEqual(changes, [
            { notes: { visible: false } },
            { outline: { width: 300 } },
        ]);

        dispatchKeyboardEvent(outlineResizer, 'ArrowRight');
        assert.deepEqual(changes.at(-1), { outline: { width: 316 } });
        assert.equal(outlineResizer.getAttribute('aria-valuenow'), '316');
    }
    finally {
        view.destroy();
    }
});

test('does not report a responsive side-panel collapse', () => {
    const changes = [];
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Overview',
        sourceKind: 'markdown',
    }), {}, {
        configureWindow: wideReaderWindow,
        onPanelLayoutChange: change => changes.push(change),
    });

    try {
        assert.equal(shadow.querySelector('#mktero-outline').hidden, false);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, false);
        document.defaultView.innerWidth = 800;
        document.defaultView.dispatchEvent(
            new document.defaultView.Event('resize')
        );

        assert.equal(shadow.querySelector('#mktero-outline').hidden, true);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
        assert.deepEqual(changes, []);

        shadow.querySelector('#mktero-outline-toggle').click();
        assert.deepEqual(changes, [{ outline: { visible: true } }]);
    }
    finally {
        view.destroy();
    }
});

test('temporarily yields notes to the native sidebar and restores only the previous intent', () => {
    for (const initiallyVisible of [true, false]) {
        const changes = [];
        const nativeChanges = [];
        const { view, shadow } = createView(createModel(), {}, {
            configureWindow: wideReaderWindow,
            panelLayout: { notes: { visible: initiallyVisible } },
            onPanelLayoutChange: change => changes.push(change),
            onNativeSidebarChange: change => nativeChanges.push(change),
        });
        const notes = shadow.querySelector('#mktero-notes');
        const toggle = shadow.querySelector('#mktero-notes-toggle');
        try {
            assert.equal(view.nativeSidebarOpen, false);
            assert.deepEqual(nativeChanges, []);
            view.setNativeSidebarOpen(true);
            view.setNativeSidebarOpen(true);
            assert.equal(notes.hidden, true);
            assert.equal(toggle.getAttribute('aria-expanded'), 'false');
            view.setNativeSidebarOpen(false);
            view.setNativeSidebarOpen(false);
            assert.equal(notes.hidden, !initiallyVisible);
            assert.equal(toggle.getAttribute('aria-expanded'), String(initiallyVisible));
            assert.deepEqual(changes, []);
            assert.deepEqual(nativeChanges, []);
        }
        finally {
            view.destroy();
        }
    }
});

test('an explicit notes toggle replaces the native sidebar without a return history', () => {
    const changes = [];
    const nativeChanges = [];
    const { view, shadow } = createView(createModel(), {}, {
        configureWindow: wideReaderWindow,
        onPanelLayoutChange: change => changes.push(change),
        onNativeSidebarChange(change) {
            nativeChanges.push(change);
            // Native observers may report the close synchronously.
            if (change.open === false) view.setNativeSidebarOpen(false);
        },
    });
    const notes = shadow.querySelector('#mktero-notes');
    const toggle = shadow.querySelector('#mktero-notes-toggle');
    try {
        view.setNativeSidebarOpen(true);
        toggle.click();
        assert.equal(view.nativeSidebarOpen, false);
        assert.equal(notes.hidden, false);
        assert.deepEqual(nativeChanges, [{ open: false }]);
        assert.deepEqual(changes, [{ notes: { visible: true } }]);

        toggle.click();
        view.setNativeSidebarOpen(false);
        assert.equal(notes.hidden, true);
        assert.equal(view.nativeSidebarOpen, false);
        assert.deepEqual(changes.at(-1), { notes: { visible: false } });
        assert.deepEqual(nativeChanges, [{ open: false }]);
    }
    finally {
        view.destroy();
    }
});

test('a failed native close keeps the previous sidebar and notes preference', () => {
    for (const initiallyVisible of [true, false]) {
        const changes = [];
        const { view, shadow } = createView(createModel(), {}, {
            configureWindow: wideReaderWindow,
            panelLayout: { notes: { visible: initiallyVisible } },
            onPanelLayoutChange: change => changes.push(change),
            onNativeSidebarChange: () => false,
        });
        try {
            view.setNativeSidebarOpen(true);
            shadow.querySelector('#mktero-notes-toggle').click();
            assert.equal(view.nativeSidebarOpen, true);
            assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
            assert.deepEqual(changes, []);
            view.setNativeSidebarOpen(false);
            assert.equal(shadow.querySelector('#mktero-notes').hidden, !initiallyVisible);
        }
        finally {
            view.destroy();
        }
    }
});

test('native close exceptions preserve restoration intent and are reported once', () => {
    const errors = [];
    const changes = [];
    const error = new Error('Native sidebar is closing');
    const { view, shadow } = createView(createModel(), {
        logError: caught => errors.push(caught),
    }, {
        configureWindow: wideReaderWindow,
        panelLayout: { notes: { visible: false } },
        onPanelLayoutChange: change => changes.push(change),
        onNativeSidebarChange() { throw error; },
    });
    try {
        view.setNativeSidebarOpen(true);
        shadow.querySelector('#mktero-notes-toggle').click();
        assert.equal(view.nativeSidebarOpen, true);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
        assert.deepEqual(changes, []);
        assert.deepEqual(errors, [error]);
        view.setNativeSidebarOpen(false);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('a rejected notes request in focus mode does not leave focus or change the target', () => {
    const changes = [];
    const { view, shadow } = createView(createModel(), {}, {
        configureWindow: wideReaderWindow,
        onPanelLayoutChange: change => changes.push(change),
        onNativeSidebarChange: change => change.open !== false,
    });
    try {
        view.setNativeSidebarOpen(true);
        view.setFocusMode(true);
        shadow.querySelector('#mktero-notes-toggle').click();
        assert.equal(view.focusMode, true);
        assert.equal(view.nativeSidebarOpen, true);
        assert.deepEqual(changes, []);
        view.setFocusMode(false);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
        view.setNativeSidebarOpen(false);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, false);
    }
    finally {
        view.destroy();
    }
});

test('sidebar yielding preserves the hosted note editor and does not claim focus', async () => {
    const destroyed = [];
    let focused = 0;
    const { view, shadow } = createView(createModel({
        zoteroNotes: createNotesBridge({
            canHostEditor: () => true,
            async mountEditor(_container, { noteID }) {
                return { noteID, editable: true, destroy: () => destroyed.push(noteID) };
            },
        }),
    }), {}, {
        configureWindow: wideReaderWindow,
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.focus = () => { focused += 1; };
            return editor;
        },
    });
    try {
        await view.zoteroNotesPanel.openNote(12);
        const handle = view.zoteroNotesPanel.handle;
        const container = view.zoteroNotesPanel.editorContainer;
        view.setNativeSidebarOpen(true);
        view.render(view.model);
        view.setNativeSidebarOpen(false);
        assert.equal(view.zoteroNotesPanel.handle, handle);
        assert.equal(view.zoteroNotesPanel.editorContainer, container);
        assert.equal(shadow.querySelector('.mktero-zotero-notes-editor-view').hidden, false);
        assert.deepEqual(destroyed, []);
        assert.equal(focused, 0);
    }
    finally {
        view.destroy();
    }
    assert.deepEqual(destroyed, [12]);
});

test('responsive restoration waits until the native sidebar has closed', () => {
    const changes = [];
    const { document, view, shadow } = createView(createModel(), {}, {
        configureWindow: wideReaderWindow,
        onPanelLayoutChange: change => changes.push(change),
    });
    const resize = width => {
        document.defaultView.innerWidth = width;
        document.defaultView.dispatchEvent(new document.defaultView.Event('resize'));
    };
    try {
        resize(800);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
        view.setNativeSidebarOpen(true);
        resize(1400);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
        view.setNativeSidebarOpen(false);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, false);
        assert.deepEqual(changes, []);

        view.setNativeSidebarOpen(true);
        resize(800);
        view.setNativeSidebarOpen(false);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
        resize(1400);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, false);
        assert.deepEqual(changes, []);
    }
    finally {
        view.destroy();
    }
});

test('focus mode suspends the complete native sidebar state without changing preferences', () => {
    for (const initiallyVisible of [true, false]) {
        const changes = [];
        const nativeChanges = [];
        const { view, shadow } = createView(createModel(), {}, {
            configureWindow: wideReaderWindow,
            panelLayout: { notes: { visible: initiallyVisible } },
            onPanelLayoutChange: change => changes.push(change),
            onNativeSidebarChange: change => nativeChanges.push(change),
        });
        try {
            view.setNativeSidebarOpen(true);
            view.setFocusMode(true);
            view.syncResponsiveSidePanels(1400);
            assert.equal(view.nativeSidebarOpen, true);
            assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
            assert.equal(shadow.querySelector('#mktero-outline').hidden, true);
            view.setFocusMode(false);
            assert.equal(view.nativeSidebarOpen, true);
            assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
            view.setNativeSidebarOpen(false);
            assert.equal(shadow.querySelector('#mktero-notes').hidden, !initiallyVisible);
            assert.deepEqual(changes, []);
            assert.deepEqual(nativeChanges, [{ focusMode: true }, { focusMode: false }]);
        }
        finally {
            view.destroy();
        }
    }
});

test('explicit notes and native requests exit focus mode and choose the requested sidebar', () => {
    const nativeChanges = [];
    const { view, shadow } = createView(createModel(), {}, {
        configureWindow: wideReaderWindow,
        onNativeSidebarChange: change => nativeChanges.push(change),
    });
    try {
        view.setNativeSidebarOpen(true);
        view.setFocusMode(true);
        shadow.querySelector('#mktero-notes-toggle').click();
        assert.equal(view.focusMode, false);
        assert.equal(view.nativeSidebarOpen, false);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, false);
        assert.deepEqual(nativeChanges, [
            { focusMode: true }, { open: false }, { focusMode: false },
        ]);

        view.setFocusMode(true);
        view.setNativeSidebarOpen(true);
        assert.equal(view.focusMode, false);
        assert.equal(view.nativeSidebarOpen, true);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
        view.setNativeSidebarOpen(false);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, false);
    }
    finally {
        view.destroy();
    }
});

test('notes expansion through resizer and insertion uses the same native close request', async () => {
    const nativeChanges = [];
    const { view, shadow } = createView(createModel({
        zoteroNotes: createNotesBridge({
            canHostEditor: () => true,
            async mountEditor(_container, { noteID }) {
                return { noteID, editable: true, insertAnnotations() {}, destroy() {} };
            },
        }),
    }), {}, {
        configureWindow: wideReaderWindow,
        onNativeSidebarChange: change => nativeChanges.push(change),
    });
    try {
        await view.zoteroNotesPanel.openNote(12);
        view.setNativeSidebarOpen(true);
        dispatchKeyboardEvent(shadow.querySelector('#mktero-notes-resizer'), 'Enter');
        assert.equal(view.nativeSidebarOpen, false);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, false);

        view.setNativeSidebarOpen(true);
        dispatchMouseEvent(shadow.querySelector('#mktero-notes-resizer'), 'dblclick', 1000);
        assert.equal(view.nativeSidebarOpen, false);

        view.setNativeSidebarOpen(true);
        await view.requireInsertableNote();
        assert.equal(view.nativeSidebarOpen, false);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, false);
        assert.deepEqual(nativeChanges, [{ open: false }, { open: false }, { open: false }]);
    }
    finally {
        view.destroy();
    }
});

test('keeps per-view sidebar state isolated and ignores updates after destruction', () => {
    const nativeChanges = [];
    const first = createView(createModel(), {}, {
        configureWindow: wideReaderWindow,
        onNativeSidebarChange: change => nativeChanges.push(change),
    });
    const second = createView(createModel(), {}, { configureWindow: wideReaderWindow });
    try {
        first.view.setNativeSidebarOpen(true);
        assert.equal(first.shadow.querySelector('#mktero-notes').hidden, true);
        assert.equal(second.shadow.querySelector('#mktero-notes').hidden, false);
        assert.equal(second.view.nativeSidebarOpen, false);
        first.view.destroy();
        first.view.setNativeSidebarOpen(false);
        first.view.setSidePanelVisibility('notes', true);
        first.view.setFocusMode(true);
        assert.deepEqual(nativeChanges, []);
    }
    finally {
        first.view.destroy();
        second.view.destroy();
    }
});

test('visible native sidebar controls keep focus while hidden ones release it', () => {
    let focused = 0;
    const { document, view } = createView(createModel({ status: 'ready', markdown: 'Paper' }), {}, {
        configureWindow: wideReaderWindow,
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.focus = () => { focused += 1; };
            return editor;
        },
    });
    const tab = document.createElement('div');
    document.body.appendChild(tab);
    tab.appendChild(view.root);
    const pane = document.createElement('aside');
    pane.id = 'zotero-context-pane';
    const button = document.createElement('button');
    pane.appendChild(button);
    document.body.appendChild(pane);
    focusElement(document, button);
    try {
        view.setNativeSidebarOpen(true);
        view.focusReadingSurface();
        assert.equal(focused, 0);

        pane.hidden = true;
        view.focusReadingSurface();
        assert.equal(focused, 1);
        pane.hidden = false;
        pane.setAttribute('collapsed', 'true');
        view.focusReadingSurface();
        assert.equal(focused, 2);
        pane.removeAttribute('collapsed');
        view.setNativeSidebarOpen(false);
        view.focusReadingSurface();
        assert.equal(focused, 3);
    }
    finally {
        view.destroy();
    }
});

test('native sidebar controls and plugin frames keep their search and annotation shortcuts', () => {
    const { document, view, shadow } = createView(createModel({
        status: 'ready', markdown: '# Overview\n\nPaper',
    }), {}, { configureWindow: wideReaderWindow });
    document.body.appendChild(view.root);
    view.host.getClientRects = () => [{ width: 800, height: 600 }];
    const pane = document.createElement('aside');
    pane.id = 'zotero-context-pane';
    const button = document.createElement('button');
    const frame = document.createElement('iframe');
    const frameDocument = parseHTML('<html><body><div id="plugin"></div></body></html>').document;
    Object.defineProperty(frame, 'contentDocument', { value: frameDocument });
    pane.append(button, frame);
    document.body.appendChild(pane);
    try {
        view.setNativeSidebarOpen(true);
        focusElement(document, button);
        const find = dispatchShortcut(button, { key: 'f', metaKey: true });
        const annotation = dispatchShortcut(button, { key: 'n', altKey: true });
        assert.equal(find.defaultPrevented, false);
        assert.equal(annotation.defaultPrevented, false);
        assert.equal(view.documentSearchOpen, false);

        focusElement(document, view.host);
        const pluginFind = dispatchShortcut(shadow.querySelector('#mktero-content'), {
            key: 'f', metaKey: true, originalTarget: frameDocument.getElementById('plugin'),
        });
        const pluginAnnotation = dispatchShortcut(shadow.querySelector('#mktero-content'), {
            key: 'n', altKey: true, originalTarget: frameDocument.getElementById('plugin'),
        });
        assert.equal(pluginFind.defaultPrevented, false);
        assert.equal(pluginAnnotation.defaultPrevented, false);
        assert.equal(view.documentSearchOpen, false);
    }
    finally {
        view.destroy();
    }
});

test('a hidden hosted note releases focus while the native sidebar uses its space', async () => {
    const { document, view } = createView(createModel({
        zoteroNotes: createNotesBridge({
            canHostEditor: () => true,
            async mountEditor(container, { noteID }) {
                const frame = container.ownerDocument.createElement('iframe');
                container.appendChild(frame);
                return { noteID, editable: true, destroy() {} };
            },
        }),
    }), {}, { configureWindow: wideReaderWindow });
    document.body.appendChild(view.root);
    try {
        await view.zoteroNotesPanel.openNote(12);
        focusElement(document, view.zoteroNotesPanel.editorContainer.querySelector('iframe'));
        assert.equal(view.shouldLeaveFocusAlone(), true);
        view.setNativeSidebarOpen(true);
        assert.equal(view.shouldLeaveFocusAlone(), false);
        view.setNativeSidebarOpen(false);
        assert.equal(view.shouldLeaveFocusAlone(), true);
    }
    finally {
        view.destroy();
    }
});

test('a failed native close refuses note insertion and creation without writing elsewhere', async () => {
    const created = [];
    const { view } = createView(createModel({
        zoteroNotes: createNotesBridge({
            async list() {
                return { status: 'ready', notes: [], editable: true, annotationCount: 2 };
            },
            canHostEditor: () => true,
            async mountEditor(_container, { noteID }) {
                return { noteID, editable: true, insertAnnotations() {}, destroy() {} };
            },
            async createFromAnnotations() { created.push(true); },
        }),
    }), {}, {
        configureWindow: wideReaderWindow,
        onNativeSidebarChange: () => false,
    });
    try {
        await flushView();
        await view.zoteroNotesPanel.openNote(12);
        view.setNativeSidebarOpen(true);
        await assert.rejects(view.requireInsertableNote(), {
            code: 'MKTERO_NOTE_EDITOR_UNAVAILABLE',
        });
        await assert.rejects(view.createNoteFromAnnotations(), {
            code: 'MKTERO_NOTE_EDITOR_UNAVAILABLE',
        });
        assert.deepEqual(created, []);
        assert.equal(view.nativeSidebarOpen, true);
    }
    finally {
        view.destroy();
    }
});

test('hides the notes column when the document has no notes bridge', () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Overview',
        sourceKind: 'markdown',
        zoteroNotes: null,
    }), {}, {
        configureWindow: wideReaderWindow,
    });

    try {
        assert.equal(shadow.querySelector('#mktero-outline').hidden, false);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
        assert.equal(shadow.querySelector('.markdown-notes-edge').hidden, true);
    }
    finally {
        view.destroy();
    }
});

test('shows Zotero note titles and previews as text', async () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Paper',
        sourceKind: 'markdown',
        zoteroNotes: createNotesBridge({
            async list() {
                return {
                    status: 'ready',
                    editable: true,
                    annotationCount: 0,
                    notes: [
                        {
                            id: 1,
                            title: hostile,
                            preview: '<script>alert(1)</script>',
                            dateLabel: 'Today',
                        },
                        { id: 2, title: 'Second note', preview: 'A preview' },
                    ],
                };
            },
        }),
    }), {}, {
        configureWindow: wideReaderWindow,
    });

    try {
        await flushView();
        const links = [
            ...shadow.querySelectorAll('.mktero-zotero-note-link'),
        ];
        assert.equal(links.length, 2);
        assert.equal(
            links[0].querySelector('.mktero-zotero-note-title').textContent,
            hostile
        );
        assert.equal(links[0].querySelector('img'), null);
        assert.equal(
            links[0].querySelector('.mktero-zotero-note-preview').textContent,
            '<script>alert(1)</script>'
        );
        assert.equal(links[0].querySelector('script'), null);
        assert.match(links[0].innerHTML, /&lt;img/);
        assert.equal(
            links[1].querySelector('.mktero-zotero-note-title').textContent,
            'Second note'
        );
        assert.equal(
            shadow.querySelector('.mktero-zotero-notes-count').textContent,
            '2'
        );
        assert.equal(
            shadow.querySelector('.mktero-zotero-notes-count').hidden,
            false
        );
    }
    finally {
        view.destroy();
    }
});

test('hosts an open Zotero note and returns to the list', async () => {
    const destroyed = [];
    const mounted = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Paper',
        sourceKind: 'markdown',
        zoteroNotes: createNotesBridge({
            async list() {
                return {
                    status: 'ready',
                    editable: true,
                    annotationCount: 0,
                    notes: [{ id: 7, title: 'Methods', preview: 'Quoted' }],
                };
            },
            canHostEditor: () => true,
            async mountEditor(container, { noteID }) {
                mounted.push({ container, noteID });
                const editor = container.ownerDocument.createElement('div');
                editor.className = 'fake-note-editor';
                container.appendChild(editor);
                return {
                    noteID,
                    editable: true,
                    insertAnnotations() {},
                    focus() {},
                    save() {},
                    destroy() {
                        destroyed.push(noteID);
                    },
                };
            },
        }),
    }), {}, {
        configureWindow: wideReaderWindow,
    });

    try {
        await flushView();
        shadow.querySelector('.mktero-zotero-note-link').click();
        await flushView();

        const editorHost = view.host.querySelector('.mktero-note-editor-host');
        assert.ok(editorHost);
        assert.equal(editorHost.parentElement, view.host);
        assert.equal(editorHost.getAttribute('slot'), 'mktero-note-editor');
        assert.equal(shadow.querySelector('.mktero-note-editor-host'), null);
        assert.equal(mounted[0].container, editorHost);
        assert.equal(mounted[0].noteID, 7);
        assert.equal(
            shadow.querySelector('.mktero-zotero-notes-editor-view').hidden,
            false
        );
        assert.equal(
            shadow.querySelector('.mktero-zotero-notes-list-view').hidden,
            true
        );

        shadow.querySelector('.mktero-zotero-note-back').click();
        assert.deepEqual(destroyed, [7]);
        assert.equal(
            shadow.querySelector('.mktero-zotero-notes-list-view').hidden,
            false
        );
        assert.equal(
            shadow.querySelector('.mktero-zotero-notes-editor-view').hidden,
            true
        );
    }
    finally {
        view.destroy();
    }
});

test('opens a note in a window when the tab cannot host the editor', async () => {
    const opened = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Paper',
        sourceKind: 'markdown',
        zoteroNotes: createNotesBridge({
            async list() {
                return {
                    status: 'ready',
                    editable: true,
                    annotationCount: 0,
                    notes: [{ id: 11, title: 'Window note' }],
                };
            },
            canHostEditor: () => false,
            async openInWindow(options) {
                opened.push(options);
            },
        }),
    }), {}, {
        configureWindow: wideReaderWindow,
    });

    try {
        await flushView();
        shadow.querySelector('.mktero-zotero-note-link').click();
        await flushView();

        assert.deepEqual(opened.map(options => options.noteID), [11]);
        assert.equal(view.host.querySelector('.mktero-note-editor-host'), null);
        assert.equal(
            shadow.querySelector('.mktero-zotero-notes-editor-view').hidden,
            true
        );
    }
    finally {
        view.destroy();
    }
});

test('explains when a PDF cannot have child notes', async () => {
    const cases = [
        [
            'no-parent',
            'This PDF is not attached to a library item, so it cannot have child notes.',
        ],
        [
            'unavailable',
            'Notes are unavailable for this document.',
        ],
    ];
    for (const [status, message] of cases) {
        const { view, shadow } = createView(createModel({
            status: 'ready',
            progress: 100,
            markdown: 'Paper',
            sourceKind: 'markdown',
            zoteroNotes: createNotesBridge({
                async list() {
                    return {
                        status,
                        notes: [],
                        editable: false,
                        annotationCount: 0,
                    };
                },
            }),
        }), {}, {
            configureWindow: wideReaderWindow,
        });
        try {
            await flushView();
            assert.equal(
                shadow.querySelector('.mktero-zotero-notes-status').textContent,
                message
            );
            assert.equal(
                shadow.querySelector('.mktero-zotero-note-new').hidden,
                true
            );
        }
        finally {
            view.destroy();
        }
    }
});

test('adds a PDF annotation to the open note and refuses one that cannot', async () => {
    const inserted = [];
    const requested = [];
    const logged = [];
    let annotationsForNote = async ids => {
        requested.push(ids);
        return [{ id: ids[0], type: 'highlight', text: 'Alpha' }];
    };
    const model = readyNotesModel([
        noteAnnotation({
            id: 'HIGH0001',
            text: 'Alpha',
            color: '#ffd400',
        }),
        noteAnnotation({
            id: 'mktero-local-1',
            source: 'markdown',
            text: 'Local',
            color: '#a28ae5',
        }),
    ], {
        zoteroNotes: createNotesBridge({
            async list() {
                return {
                    status: 'ready',
                    editable: true,
                    annotationCount: 1,
                    notes: [{ id: 4, title: 'Note' }],
                };
            },
            canHostEditor: () => true,
            async mountEditor(_container, { noteID }) {
                return {
                    noteID,
                    editable: true,
                    async insertAnnotations(annotations) {
                        inserted.push(annotations);
                    },
                    destroy() {},
                };
            },
            annotationsForNote: ids => annotationsForNote(ids),
        }),
    });
    const { view, shadow } = createView(model, {
        logError: error => logged.push(error),
    }, {
        configureWindow: wideReaderWindow,
    });

    try {
        await flushView();
        const pdfButton = shadow.querySelector(
            '.markdown-note-add-to-note[data-annotation-id="HIGH0001"]'
        );
        const localButton = shadow.querySelector(
            '.markdown-note-add-to-note[data-annotation-id="mktero-local-1"]'
        );
        assert.equal(pdfButton.getAttribute('aria-disabled'), 'true');
        assert.equal(
            pdfButton.getAttribute('title'),
            'Open or create a note in the Notes column first.'
        );
        assert.equal(localButton.getAttribute('aria-disabled'), 'true');
        assert.equal(
            localButton.getAttribute('title'),
            'This annotation has not reached the PDF yet. Retry its sync first.'
        );

        pdfButton.click();
        await flushView();
        assert.equal(
            actionStatus(shadow).textContent,
            'Open or create a note in the Notes column first.'
        );
        assert.deepEqual(logged, []);
        assert.deepEqual(requested, []);

        shadow.querySelector('.mktero-zotero-note-link').click();
        await flushView();
        assert.equal(pdfButton.getAttribute('aria-disabled'), 'false');
        assert.equal(pdfButton.getAttribute('title'), 'Add to note: Note');
        assert.equal(localButton.getAttribute('aria-disabled'), 'true');

        localButton.click();
        await flushView();
        assert.equal(
            actionStatus(shadow).textContent,
            'This annotation has not reached the PDF yet. Retry its sync first.'
        );
        assert.deepEqual(logged, []);
        assert.deepEqual(requested, []);

        pdfButton.click();
        await flushView();
        assert.deepEqual(requested, [['HIGH0001']]);
        assert.deepEqual(inserted, [[{
            id: 'HIGH0001',
            type: 'highlight',
            text: 'Alpha',
        }]]);

        const notLocated = noteBridgeFailure(
            'MKTERO_NOTE_SELECTION_NOT_LOCATED',
            'The passage has no PDF position'
        );
        annotationsForNote = async () => {
            throw notLocated;
        };
        pdfButton.click();
        await flushView();
        assert.equal(
            actionStatus(shadow).textContent,
            'This passage could not be located in the PDF, so it cannot be cited in a note.'
        );
        assert.deepEqual(logged, []);

        const unexpected = new Error('disk full');
        annotationsForNote = async () => {
            throw unexpected;
        };
        pdfButton.click();
        await flushView();
        assert.equal(
            actionStatus(shadow).textContent,
            'The note could not be updated.'
        );
        assert.deepEqual(logged, [unexpected]);
    }
    finally {
        view.destroy();
    }
});

test('hands a PDF annotation\'s formulas to the note it is added to', async () => {
    const markdown = 'Mean $\\mu$ at locus $i$ here.';
    const insertedOptions = [];
    const createdOptions = [];
    const model = readyNotesModel([
        noteAnnotation({
            id: 'HIGH0001',
            text: 'Mean \\mu at locus i here.',
            color: '#ffd400',
            ranges: [{ from: 0, to: markdown.length }],
        }),
    ], {
        markdown,
        zoteroNotes: createNotesBridge({
            async list() {
                return {
                    status: 'ready',
                    editable: true,
                    annotationCount: 1,
                    notes: [{ id: 4, title: 'Note' }],
                };
            },
            canHostEditor: () => true,
            async mountEditor(_container, { noteID }) {
                return {
                    noteID,
                    editable: true,
                    async insertAnnotations(_annotations, options) {
                        insertedOptions.push(options);
                    },
                    destroy() {},
                };
            },
            async annotationsForNote(ids) {
                return [{ id: ids[0], type: 'highlight', text: 'Mean \\mu at locus i here.' }];
            },
            async createFromAnnotations(options) {
                createdOptions.push(options);
                return { noteID: null };
            },
        }),
    });
    const { view, shadow } = createView(model, {}, {
        configureWindow: wideReaderWindow,
    });

    try {
        await flushView();
        shadow.querySelector('.mktero-zotero-note-link').click();
        await flushView();
        shadow.querySelector(
            '.markdown-note-add-to-note[data-annotation-id="HIGH0001"]'
        ).click();
        await flushView();

        assert.equal(insertedOptions.length, 1);
        const segments = insertedOptions[0].segmentsFor({ id: 'HIGH0001' });
        assert.deepEqual(
            segments.filter(segment => segment.type === 'math').map(segment => segment.tex),
            ['\\mu', 'i']
        );
        assert.equal(segments.legacySavedText, 'Mean \\mu at locus i here.');
        assert.equal(insertedOptions[0].segmentsFor({ id: 'OTHER' }), null);

        await view.createNoteFromAnnotations();
        assert.equal(createdOptions.length, 1);
        assert.equal(
            createdOptions[0].segmentsFor('HIGH0001')
                .filter(segment => segment.type === 'math').length,
            2
        );
        assert.equal(createdOptions[0].segmentsFor('missing'), null);
    }
    finally {
        view.destroy();
    }
});

test('hands a selection\'s formulas to the note, unless it spans pages', async () => {
    const markdown = 'Mean $\\mu$ at locus $i$ here.';
    const insertedOptions = [];
    let parts = 1;
    const model = readyNotesModel([], {
        markdown,
        zoteroNotes: createNotesBridge({
            async list() {
                return {
                    status: 'ready',
                    editable: true,
                    annotationCount: 0,
                    notes: [{ id: 4, title: 'Note' }],
                };
            },
            canHostEditor: () => true,
            async mountEditor(_container, { noteID }) {
                return {
                    noteID,
                    editable: true,
                    async insertAnnotations(_annotations, options) {
                        insertedOptions.push(options);
                    },
                    destroy() {},
                };
            },
            async selectionForNote(draft) {
                return Array.from({ length: parts }, () => ({
                    type: 'highlight',
                    text: draft.text,
                }));
            },
        }),
    });
    const { view, shadow } = createView(model, {}, {
        configureWindow: wideReaderWindow,
    });

    try {
        await flushView();
        shadow.querySelector('.mktero-zotero-note-link').click();
        await flushView();
        const selection = {
            text: 'Mean \\mu at locus i here.',
            ranges: [{ from: 0, to: markdown.length }],
        };
        await view.addSelectionToNote(selection, { side: 'source' });
        const segments = insertedOptions[0].segmentsFor();
        assert.deepEqual(
            segments.filter(segment => segment.type === 'math').map(segment => segment.tex),
            ['\\mu', 'i']
        );

        parts = 2;
        await view.addSelectionToNote(selection, { side: 'source' });
        assert.equal(insertedOptions[1].segmentsFor(), null);
    }
    finally {
        view.destroy();
    }
});

test('restored research targets accept a source selection on demand and keep its destination', async () => {
    const research = { id: 8, title: 'Research question', kind: 'standalone', editable: true };
    const temporary = { id: 9, title: 'Temporary paper note', kind: 'item', editable: true };
    const target = { status: 'ready', note: research };
    const inserted = [];
    const mounted = [];
    const drafts = [];
    let releaseLocation;
    let holdLocation = false;
    const locations = [
        { pageIndex: 0, bbox: [100, 800, 900, 900] },
        { pageIndex: 1, bbox: [100, 80, 900, 160] },
    ];
    const model = readyNotesModel([], {
        markdown: 'Evidence in the original paper.',
        sourceHash: 'b'.repeat(64),
        sourceMap: [{
            type: 'text', markdownFrom: 0, markdownTo: 31, locations,
            locationRanges: [
                { markdownFrom: 0, markdownTo: 15, location: locations[0] },
                { markdownFrom: 16, markdownTo: 31, location: locations[1] },
            ],
        }],
        zoteroNotes: createNotesBridge({
            async list() {
                return { status: 'ready', editable: true, annotationCount: 0,
                    notes: [research, temporary], researchNote: target };
            },
            getResearchNote: async () => target,
            canHostEditor: () => true,
            async mountEditor(_container, { noteID }) {
                mounted.push(noteID);
                return { noteID, title: noteID === 8 ? research.title : temporary.title,
                    editable: true,
                    async insertAnnotations(annotations) { inserted.push({ noteID, annotations }); },
                    destroy() {} };
            },
            async selectionForNote(draft) {
                drafts.push(draft);
                if (holdLocation) await new Promise(resolve => { releaseLocation = resolve; });
                return [{ type: 'highlight', text: draft.text }];
            },
        }),
    });
    const { view, shadow } = createView(model, {}, { configureWindow: wideReaderWindow });
    try {
        await flushView();
        const shownTarget = view.addToNoteState();
        assert.equal(shownTarget.targetTitle, research.title);
        assert.equal(shownTarget.targetIdentity, 'note:8');
        assert.deepEqual(mounted, []);
        const selection = { text: model.markdown,
            ranges: [{ from: 0, to: model.markdown.length }] };
        await view.addSelectionToNote(selection, { side: 'source' });
        assert.equal(drafts[0].text, model.markdown);
        assert.deepEqual(drafts[0].ranges, selection.ranges);
        assert.deepEqual(drafts[0].pdfPageSelection, {
            sourceHash: model.sourceHash,
            parts: [
                { ...locations[0], text: 'Evidence in the' },
                { ...locations[1], text: ' original paper.' },
            ],
        });
        assert.equal(inserted[0].noteID, research.id);
        assert.equal(shadow.querySelector('.mktero-note-destination').textContent,
            'Writing to: Research question');

        // An external window changes the pin while the original popup still
        // names research. Refuse that old action before opening another note.
        view.zoteroNotesPanel.back();
        target.note = { ...temporary, kind: 'standalone' };
        await view.zoteroNotesPanel.refresh();
        await assert.rejects(view.addSelectionToNote(selection, { side: 'source' },
            shownTarget.targetIdentity), error => error.code === 'MKTERO_NOTE_TARGET_CHANGED');
        await assert.rejects(view.addAnnotationToNote('HIGH0001', shownTarget.targetIdentity),
            error => error.code === 'MKTERO_NOTE_TARGET_CHANGED');
        assert.equal(inserted.length, 1);
        assert.deepEqual(mounted, [research.id]);
        target.note = research;
        await view.zoteroNotesPanel.refresh();
        await view.zoteroNotesPanel.continueResearchNote();

        holdLocation = true;
        const pending = view.addSelectionToNote(selection, { side: 'source' });
        await flushView();
        assert.equal(typeof releaseLocation, 'function');
        await view.zoteroNotesPanel.openNote(temporary.id);
        releaseLocation();
        await assert.rejects(pending, error => error.code === 'MKTERO_NOTE_EDITOR_UNAVAILABLE');
        assert.equal(inserted.length, 1);
        assert.equal(view.addToNoteState().targetTitle, temporary.title);
    }
    finally {
        view.destroy();
    }
});

test('creates a note from annotations and opens it in the notes column', async () => {
    const hidden = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Paper',
        sourceKind: 'markdown',
    }), {}, {
        configureWindow: wideReaderWindow,
    });
    await flushView();
    assert.equal(
        hidden.shadow.querySelector('.markdown-annotations-note-button').hidden,
        true
    );
    hidden.view.destroy();

    const readOnly = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Paper',
        sourceKind: 'markdown',
        zoteroNotes: createNotesBridge({
            async list() {
                return {
                    status: 'ready',
                    notes: [],
                    editable: false,
                    annotationCount: 3,
                };
            },
        }),
    }), {}, {
        configureWindow: wideReaderWindow,
    });
    await flushView();
    assert.equal(
        readOnly.shadow.querySelector('.markdown-annotations-note-button').hidden,
        true
    );
    readOnly.view.destroy();

    const created = [];
    const mounted = [];
    const changes = [];
    const notes = [];
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Paper',
        sourceKind: 'markdown',
        zoteroNotes: createNotesBridge({
            async list() {
                return {
                    status: 'ready',
                    notes: [...notes],
                    editable: true,
                    annotationCount: 2,
                };
            },
            canHostEditor: () => true,
            async mountEditor(_container, { noteID }) {
                mounted.push(noteID);
                return {
                    noteID,
                    editable: true,
                    insertAnnotations() {},
                    destroy() {},
                };
            },
            async createFromAnnotations() {
                created.push(true);
                notes.push({ id: 42, title: 'From annotations' });
                return { noteID: 42 };
            },
        }),
    }), {}, {
        configureWindow: wideReaderWindow,
        onPanelLayoutChange: change => changes.push(change),
    });

    try {
        await flushView();
        shadow.querySelector(
            '.markdown-outline-segment[data-outline-segment="annotations"]'
        ).click();
        const button = shadow.querySelector('.markdown-annotations-note-button');
        assert.equal(button.hidden, false);
        assert.equal(
            shadow.querySelector('#mktero-annotations').hidden,
            false
        );
        assert.equal(
            button.getAttribute('aria-label'),
            'Add Note from Annotations'
        );

        shadow.querySelector('#mktero-notes-toggle').click();
        assert.equal(shadow.querySelector('#mktero-notes').hidden, true);
        button.click();
        await flushView();

        assert.deepEqual(created, [true]);
        assert.equal(shadow.querySelector('#mktero-notes').hidden, false);
        assert.ok(changes.some(change => change.notes?.visible === true));
        assert.deepEqual(mounted, [42]);
        assert.equal(
            shadow.querySelector('.mktero-zotero-notes-editor-view').hidden,
            false
        );
    }
    finally {
        view.destroy();
    }
});

test('typing n in the hosted note editor does not jump the reader', async () => {
    const jumps = [];
    let caret = null;
    const { document, view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '# Overview\n\n## Methods\n\n### Results\n\nBody.',
        sourceKind: 'markdown',
        zoteroNotes: createNotesBridge({
            async list() {
                return {
                    status: 'ready',
                    editable: true,
                    annotationCount: 0,
                    notes: [{ id: 1, title: 'Note' }],
                };
            },
            canHostEditor: () => true,
            async mountEditor(container, { noteID }) {
                caret = container.ownerDocument.createElement('div');
                caret.className = 'fake-note-caret';
                caret.setAttribute('contenteditable', 'true');
                container.appendChild(caret);
                return {
                    noteID,
                    editable: true,
                    insertAnnotations() {},
                    destroy() {},
                };
            },
        }),
    }), {}, {
        configureWindow: wideReaderWindow,
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            editor.scrollToOffset = offset => jumps.push(offset);
            editor.recordNavigationPoint = () => {};
            return editor;
        },
    });
    document.body.appendChild(view.root);

    try {
        await flushView();
        shadow.querySelector('.mktero-zotero-note-link').click();
        await flushView();
        assert.ok(caret);
        view.syncActiveNavigation(0);

        const typed = dispatchShortcut(caret, { key: 'n' });
        assert.equal(typed.defaultPrevented, false);
        assert.deepEqual(jumps, []);

        const inside = dispatchShortcut(
            shadow.querySelector('#mktero-content'),
            { key: 'n' }
        );
        assert.equal(inside.defaultPrevented, true);
        assert.deepEqual(jumps, [12]);

        // linkedom does not retarget a slotted key into the shadow root.
        // The guard still sees the note when the event that reaches the
        // reader names the caret as its original target.
        const retargeted = dispatchShortcut(
            shadow.querySelector('#mktero-content'),
            { key: 'n', originalTarget: caret }
        );
        assert.equal(retargeted.defaultPrevented, false);
        assert.deepEqual(jumps, [12]);

        // A key in the reader can name a node from another frame (the PDF
        // reader, the hidden context pane). That frame is not the note, so
        // the key still jumps.
        const { document: otherDocument } = parseHTML(
            '<html><body><div id="caret"></div></body></html>'
        );
        const foreign = dispatchShortcut(
            shadow.querySelector('#mktero-content'),
            {
                key: 'n',
                originalTarget: otherDocument.getElementById('caret'),
            }
        );
        assert.equal(foreign.defaultPrevented, true);
        assert.equal(jumps.length, 2);

        // A key Firefox retargets out of the note editor's own frame names a
        // node of that frame, and stays with the note.
        const frame = document.createElement('iframe');
        const frameDocument = parseHTML(
            '<html><body><div id="caret"></div></body></html>'
        ).document;
        Object.defineProperty(frame, 'contentDocument', {
            value: frameDocument,
        });
        view.host.querySelector('.mktero-note-editor-host').appendChild(frame);
        const framed = dispatchShortcut(
            shadow.querySelector('#mktero-content'),
            {
                key: 'n',
                originalTarget: frameDocument.getElementById('caret'),
            }
        );
        assert.equal(framed.defaultPrevented, false);
        assert.equal(jumps.length, 2);
    }
    finally {
        view.destroy();
    }
});

test('destroying the reader destroys the open note and its editor host', async () => {
    const destroyed = [];
    const { view } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: 'Paper',
        sourceKind: 'markdown',
        zoteroNotes: createNotesBridge({
            async list() {
                return {
                    status: 'ready',
                    editable: true,
                    annotationCount: 0,
                    notes: [{ id: 5, title: 'Open' }],
                };
            },
            canHostEditor: () => true,
            async mountEditor(container, { noteID }) {
                container.appendChild(
                    container.ownerDocument.createElement('textarea')
                );
                return {
                    noteID,
                    editable: true,
                    insertAnnotations() {},
                    destroy() {
                        destroyed.push(noteID);
                    },
                };
            },
        }),
    }), {}, {
        configureWindow: wideReaderWindow,
    });
    await flushView();
    view.host.shadowRoot.querySelector('.mktero-zotero-note-link').click();
    await flushView();
    const editorHost = view.host.querySelector('.mktero-note-editor-host');
    assert.ok(editorHost);

    view.destroy();

    assert.deepEqual(destroyed, [5]);
    assert.equal(view.host.querySelector('.mktero-note-editor-host'), null);
    assert.equal(editorHost.parentElement, null);
});

test('localizes the notes column and annotation segment in Simplified Chinese', async () => {
    const { view, shadow } = createView(createModel({
        status: 'ready',
        progress: 100,
        markdown: '正文',
        sourceKind: 'markdown',
    }), {}, {
        localization: createLocalization({ zoteroLocale: 'zh-CN' }),
        configureWindow: wideReaderWindow,
    });

    try {
        await flushView();
        assert.equal(
            shadow.querySelector('.mktero-zotero-notes-title').textContent,
            '笔记'
        );
        assert.equal(
            shadow.querySelector('.mktero-zotero-note-new').getAttribute('aria-label'),
            '新建笔记'
        );
        assert.equal(
            shadow.querySelector(
                '.markdown-outline-segment[data-outline-segment="annotations"]'
            ).textContent,
            '注释'
        );
    }
    finally {
        view.destroy();
    }
});

for (const translationView of ['compare', 'translated']) {
    test(`saves a ${translationView} selection as its canonical original block without remapping it`, async t => {
        const paragraph = 'Original first sentence. Original second sentence.';
        const source = `A source introduction.\n\n${paragraph}`;
        const blocks = collectMarkdownTranslationBlocks(source);
        const translations = blocks.filter(block => block.translatable).map((block, index) => ({
            id: block.id,
            markdown: index ? '第一句译文。第二句译文。' : '引言。',
        }));
        const views = createDocumentTranslationViews(source, blocks, translations);
        const target = views.blockRanges[1];
        const sourceRange = { from: target.sourceFrom, to: target.sourceTo };
        assert.notEqual(sourceRange.from, target.comparisonSourceFrom);
        assert.notEqual(sourceRange.from, target.translatedFrom);
        const { view, model, created, editorOptions } = createAnnotationWindow({
            markdown: source,
            translationView,
            translationStatus: 'ready',
            translationBlocks: translations,
            translationBlockRanges: views.blockRanges,
            translatedMarkdown: views.translatedMarkdown,
            comparisonMarkdown: views.comparisonMarkdown,
            comparisonSourceRanges: views.comparisonSourceRanges,
            comparisonTranslationRanges: views.comparisonTranslationRanges,
        });
        t.after(() => view.destroy());
        view.render(model);

        // Both preview save actions resolve the selection to complete original
        // blocks. The window must preserve their canonical source coordinates.
        await editorOptions.createMarkdownAnnotation({
            text: paragraph,
            comment: '',
            color: '#ffd400',
            ranges: [sourceRange],
        }, { side: 'source', rangesAreSource: true });

        assert.equal(created.length, 1);
        assert.deepEqual(created[0].ranges, [sourceRange]);
        assert.equal(created[0].text, paragraph);
        assert.equal(source.slice(created[0].ranges[0].from, created[0].ranges[0].to), paragraph);
    });
}

test('a whole-block annotation immediately appears in Translation and keeps its identity across views', async () => {
    const markdown = 'A rather long introduction.\n\nThe annotated paragraph.';
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const translations = blocks.map(({ id }, i) => ({ id, markdown: i ? '注释段。' : '引言。' }));
    const views = createDocumentTranslationViews(markdown, blocks, translations);
    const block = views.blockRanges[1];
    const sourceRange = { from: block.sourceFrom, to: block.sourceTo };
    const quote = markdown.slice(sourceRange.from, sourceRange.to);
    const model = createModel({
        status: 'ready', markdown, ...views, translationView: 'translated', translationStatus: 'ready',
        translationBlockRanges: views.blockRanges, translationBlocks: translations,
        onCreateMarkdownAnnotation: draft => ({ ...draft, id: 'ann-1', source: 'markdown', type: 'highlight' }),
    });
    let rendered, actions;
    const offsets = [];
    const { view, shadow } = createView(model, {}, { editorFactory(options) {
        actions = options;
        return { ...createTestInlineEditor(options), setDocument(doc) { rendered = doc; },
            scrollToOffset(offset) { offsets.push(offset); } };
    } });
    try {
        await actions.createMarkdownAnnotation({ text: quote, ranges: [sourceRange], color: '#ffd400' },
            { side: 'source', rangesAreSource: true });
        for (const [mode, from, to] of [
            ['translated', block.translatedFrom, block.translatedTo],
            ['original', sourceRange.from, sourceRange.to],
            ['compare', block.comparisonSourceFrom, block.comparisonSourceTo],
            ['translated', block.translatedFrom, block.translatedTo],
        ]) {
            if (rendered.translationView !== mode) view.render({ ...model, translationView: mode });
            const { matched } = rendered.annotationOverlay;
            assert.equal(matched.length, 1, mode);
            assert.equal(matched[0].id, 'ann-1');
            assert.deepEqual(matched[0].ranges, [{ from, to }]);
            const links = shadow.querySelectorAll('.markdown-note-link');
            assert.equal(links.length, 1, mode);
            assert.equal(links[0].getAttribute('data-annotation-id'), 'ann-1');
            assert.match(links[0].textContent, /The annotated paragraph/);
            links[0].click();
            assert.equal(offsets.at(-1), from);
        }
        assert.equal(model.annotationOverlay.matched.length, 1);
        assert.deepEqual(model.annotationOverlay.matched[0].ranges, [sourceRange]);
    }
    finally { view.destroy(); }
});

test('a translated sidebar retains unprojectable annotations without highlighting guessed text', () => {
    const markdown = 'The sample was retained.';
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const translations = [{ id: blocks[0].id, markdown: '样本已保留。' }];
    const views = createDocumentTranslationViews(markdown, blocks, translations);
    const partial = { id: 'n1', type: 'highlight', text: 'sample', ranges: [{ from: 4, to: 10 }] };
    const missing = { id: 'n2', type: 'highlight', text: 'other', reason: 'not-found' };
    const { view, shadow } = createView(createModel({
        status: 'ready', markdown, ...views, translationView: 'translated', translationStatus: 'ready',
        translationBlockRanges: views.blockRanges, translationBlocks: translations,
        annotationOverlay: { matched: [partial], unmatched: [missing] },
    }));
    try {
        assert.equal(view.displayedAnnotationOverlay.matched.length, 0);
        assert.equal(shadow.querySelectorAll('.markdown-note-link').length, 2);
        const link = shadow.querySelector('.markdown-note-link[data-annotation-id="n1"]');
        assert.equal(link.hasAttribute('disabled'), true);
        assert.match(link.textContent, /sample/);
        assert.doesNotMatch(link.textContent, /Not found in Markdown/);
    }
    finally { view.destroy(); }
});

test('projects a partial PDF annotation to its translated sentence and labels it', () => {
    const markdown = 'The sample was retained.';
    const [block] = collectMarkdownTranslationBlocks(markdown);
    const { units } = createAlignmentPlan(block);
    const translation = assembleAlignedBlock(block, [{
        id: units[0].id,
        translatedMarkdown: '保留了样本。',
    }], 'zh-CN');
    const views = createDocumentTranslationViews(
        markdown,
        [block],
        [translation],
        { targetLanguage: 'zh-CN' }
    );
    const sourceFrom = markdown.indexOf('sample');
    const sourceTo = sourceFrom + 'sample'.length;
    const annotation = {
        id: 'pdf-partial',
        type: 'highlight',
        text: 'sample',
        comment: '',
        color: '#ffd400',
        pageLabel: '1',
        ranges: [{ from: sourceFrom, to: sourceTo }],
    };
    const { view, shadow } = createView(createModel({
        status: 'ready',
        markdown,
        ...views,
        translationView: 'translated',
        translationStatus: 'ready',
        translationBlocks: [translation],
        translationBlockRanges: views.blockRanges,
        annotationOverlay: { matched: [annotation], unmatched: [] },
    }), {}, {
        localization: createLocalization({ zoteroLocale: 'zh-CN' }),
    });

    try {
        const projected = view.displayedAnnotationOverlay.matched[0];
        const unit = views.blockRanges[0].alignmentUnits[0];
        const link = shadow.querySelector('.markdown-note-link');
        assert.deepEqual(projected.ranges, [{
            from: unit.translatedFrom,
            to: unit.translatedTo,
        }]);
        assert.equal(projected.translationProjection, 'sentence');
        assert.equal(link.hasAttribute('disabled'), false);
        assert.equal(link.getAttribute('data-offset'), String(unit.translatedFrom));
        assert.equal(
            link.querySelector('.markdown-note-projection').textContent,
            '按整句定位'
        );
    }
    finally { view.destroy(); }
});

test('uses whole caption lines for bilingual layout and the caption text for selection', t => {
    const markdown = '![Fig. 2. Results](images/a.png)\n\nFull text.';
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const translations = blocks.filter(block => block.translatable).map(block => ({
        id: block.id,
        markdown: block.requestMarkdown.replace('Results', '实验结果').replace('Full text.', '正文。'),
    }));
    const views = createDocumentTranslationViews(markdown, blocks, translations);
    const model = createModel({
        status: 'ready', markdown, ...views, translationStatus: 'ready', translationView: 'compare',
        translationTargetLanguage: 'zh-CN', translationBlocks: translations,
        translationBlockRanges: views.blockRanges,
    });
    let shown;
    const { view } = createView(model, {}, {
        editorFactory(options) {
            const editor = createTestInlineEditor(options);
            const setDocument = editor.setDocument;
            editor.setDocument = value => {
                shown = value;
                setDocument(value);
            };
            return editor;
        },
    });
    t.after(() => view.destroy());

    const [caption, body] = shown.translationRanges;
    const [block] = views.blockRanges;
    assert.equal(shown.markdown.slice(caption.from, caption.to), 'Fig. 2. 实验结果');
    assert.equal(caption.captionSourceTo, block.comparisonSourceTo);
    assert.equal(caption.language, 'zh-CN');
    assert.equal(body.captionSourceTo, undefined);
    const [pair] = shown.translationPairs;
    assert.equal(shown.markdown.slice(pair.translatedFrom, pair.translatedTo), '实验结果');

    for (const changes of [
        { translationUntranslatedBlockIDs: [block.id] },
        { translationFailedBlocks: [{ id: block.id }] },
        { comparisonTranslationRanges: [{ from: caption.from, to: caption.to - 1 }] },
    ]) {
        view.render({ ...model, ...changes });
        assert.equal(shown.translationRanges[0].captionSourceTo, undefined);
    }
    view.render(model);
    assert.deepEqual(shown.translationRanges, [caption, body]);
    view.render({ ...model, translationView: 'translated' });
    assert.deepEqual(shown.translationRanges, []);
});

test('shows a saved figure caption highlight on the original side in Bilingual', () => {
    const markdown = '![Fig. 1. Flowchart of study selection.](images/flow.png)';
    const [block] = collectMarkdownTranslationBlocks(markdown);
    const caption = '研究选择流程图。';
    const translations = [{
        id: block.id,
        markdown: block.requestMarkdown.replace('Flowchart of study selection.', caption),
    }];
    const views = createDocumentTranslationViews(markdown, [block], translations);
    const text = 'study selection';
    const from = markdown.indexOf(text);
    const range = { from, to: from + text.length };
    const annotation = { id: 'figure', type: 'highlight', text,
        color: '#ffd400', pageLabel: '3', ranges: [range] };
    const model = createModel({
        status: 'ready', markdown, ...views, translationView: 'translated', translationStatus: 'ready',
        translationBlockRanges: views.blockRanges, translationBlocks: translations,
        annotationOverlay: { matched: [annotation], unmatched: [] },
    });
    const { view, shadow } = createView(model, {}, {
        localization: createLocalization({ zoteroLocale: 'zh-CN' }),
    });
    try {
        for (const [mode, document, expected] of [
            ['translated', views.translatedMarkdown, [caption]],
            ['compare', views.comparisonMarkdown, [text]],
            ['original', markdown, [text]],
            ['translated', views.translatedMarkdown, [caption]],
        ]) {
            view.render({ ...model, translationView: mode });
            const [projected] = view.displayedAnnotationOverlay.matched;
            assert.deepEqual(projected?.ranges.map(({ from, to }) => document.slice(from, to)), expected, mode);
            const links = shadow.querySelectorAll('.markdown-note-link');
            assert.equal(links.length, 1, mode);
            assert.equal(links[0].hasAttribute('disabled'), false, mode);
            assert.equal(links[0].getAttribute('data-annotation-id'), annotation.id, mode);
            assert.equal(links[0].querySelector('.markdown-note-projection')?.textContent,
                mode === 'translated' ? '按整段图注定位' : undefined, mode);
        }
        assert.deepEqual(annotation.ranges, [range]);
    }
    finally { view.destroy(); }
});

test('still refuses a translated-side draft that was not resolved to source', async () => {
    const source = 'Original paragraph here.';
    const translated = '\u8fd9\u91cc\u662f\u8bd1\u6587\u3002';
    const markdown = `${source}\n\n${translated}`;
    const translatedFrom = markdown.indexOf(translated);
    const { view, model, created, editorOptions } = createAnnotationWindow({
        markdown,
        translationView: 'compare',
        translationBlockRanges: [{
            id: 'translation-0',
            sourceFrom: 0,
            sourceTo: source.length,
            comparisonSourceFrom: 0,
            comparisonSourceTo: source.length,
            comparisonTranslationFrom: translatedFrom,
            comparisonTranslationTo: markdown.length,
        }],
    });
    view.render(model);

    // No flag: this is a translated-side range that never reached the source,
    // so it must be refused rather than saved against the wrong text.
    await assert.rejects(
        () => editorOptions.createMarkdownAnnotation({
            text: '\u8fd9\u91cc',
            comment: '',
            color: '#ffd400',
            ranges: [{ from: translatedFrom, to: translatedFrom + 2 }],
        }, { side: 'translation' }),
        /original text/
    );
    assert.equal(created.length, 0);
    view.destroy();
});

test('adjusting one PDF can be cancelled without a reparse', async () => {
    const defaults = { endpoint: 'local', ocrMode: 'auto' };
    const { view, shadow } = createView(createModel({
        status: 'ready', markdown: '# Paper', sourceKind: 'markdown',
        onReparse: assert.fail,
        onParsingOptions: async () => ({
            state: { endpoint: 'local', defaults, selected: null, serviceLabel: 'Local',
                currentLabel: 'Auto', hasImport: false, requiresSwitch: false },
            apply: assert.fail,
        }),
    }));
    shadow.querySelector('#mktero-mineru-options').click();
    await new Promise(resolve => setImmediate(resolve));
    const panel = shadow.querySelector('[data-mineru-dialog]');
    assert.equal(panel.getAttribute('role'), 'dialog');
    const mode = panel.querySelector('[data-field="ocrMode"]');
    const list = panel.querySelector('#' + mode.getAttribute('aria-controls'));
    assert.equal(list.querySelectorAll('[role="option"]').length, 3);
    mode.click();
    assert.equal(list.hidden, false);
    dispatchKeyboardEvent(list.firstElementChild, 'Escape');
    assert.equal(list.hidden, true);
    assert.equal(panel.querySelector('[data-field="language"]'), null);
    panel.querySelector('[data-action="cancel"]').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(shadow.querySelector('[data-mineru-dialog]'), null);
    view.destroy();
});

test('per-PDF settings use reader pickers and a switch with reversible draft changes', async t => {
    const defaults = { endpoint: 'cloud', modelVersion: 'vlm', language: 'ch', isOCR: true };
    const { view, shadow } = createView(createModel({
        status: 'ready', markdown: '# Paper', sourceKind: 'markdown',
        onParsingOptions: async () => ({
            state: { endpoint: 'cloud', defaults, currentLabel: 'VLM' },
            apply: assert.fail,
        }),
    }));
    t.after(() => view.destroy());
    shadow.querySelector('#mktero-mineru-options').click();
    await new Promise(resolve => setImmediate(resolve));
    const panel = shadow.querySelector('[data-mineru-dialog]');
    const field = name => panel.querySelector('[data-field="' + name + '"]');
    const list = input => panel.querySelector('#' + input.getAttribute('aria-controls'));
    const scope = field('scope');
    const model = field('modelVersion');
    const language = field('language');
    const ocr = field('isOCR');
    view.setReaderTheme('sepia');
    assert.equal(ocr.closest('[data-paper]')?.dataset.paper, 'sepia');
    assert.equal(panel.querySelectorAll('select, input[type="checkbox"]').length, 0);
    for (const input of [scope, model, language]) {
        assert.equal(input.className, shadow.querySelector('#mktero-reader-font-family').className);
        assert.equal(input.getAttribute('aria-haspopup'), 'listbox');
        assert.ok(input.querySelector('[data-lucide="chevron-down"]'));
        assert.equal(list(input).hidden, true);
        const selected = list(input).querySelector('[aria-selected="true"]');
        assert.equal(selected.textContent, input.textContent);
        assert.ok(selected.querySelector('[data-lucide="check"]'));
    }
    assert.equal(ocr.className, shadow.querySelector('#mktero-source-peek-toggle').className);
    assert.equal(ocr.getAttribute('aria-pressed'), 'true');
    assert.equal(scope.value, 'follow');
    scope.click();
    model.click();
    assert.equal(list(scope).hidden, true);
    assert.equal(list(model).hidden, false);
    list(model).firstElementChild.click();
    assert.equal(list(model).hidden, true);
    assert.equal(scope.value, 'follow');
    model.click();
    dispatchKeyboardEvent(list(model).firstElementChild, 'End');
    assert.equal(list(model).lastElementChild.getAttribute('tabindex'), '0');
    dispatchKeyboardEvent(list(model).lastElementChild, 'Enter');
    assert.equal(model.value, 'pipeline');
    assert.equal(scope.value, 'fixed');
    dispatchKeyboardEvent(language, 'ArrowDown');
    assert.equal(list(language).hidden, false);
    assert.equal(list(language).children.length, 16);
    list(language).children[3].click();
    assert.equal(language.value, 'japan');
    ocr.click();
    assert.equal(ocr.getAttribute('aria-pressed'), 'false');
    scope.click();
    list(scope).firstElementChild.click();
    assert.equal(scope.value, 'follow');
    assert.equal(language.value, 'ch');
    assert.equal(ocr.getAttribute('aria-pressed'), 'true');
    assert.equal(model.value, 'vlm');
    dispatchKeyboardEvent(scope, 'Escape');
    assert.equal(shadow.querySelector('[data-mineru-dialog]'), null);
});

test('a heading has an independent action in original coordinates', t => {
    const markdown = '## Intro\n\nHello.\n\n## Method\n\nText.\n\n## End\n\nDone.';
    const calls = [];
    const { view, shadow } = createView(createModel({
        status: 'ready', markdown, cacheKey: 'a'.repeat(64), sourceKind: 'markdown',
        onTranslateDocument: assert.fail,
        onTranslateRange: options => calls.push(options),
    }));
    t.after(() => view.destroy());
    const from = markdown.indexOf('## Method');
    const action = shadow.querySelector('[data-translate-section="' + from + '"]');
    assert.ok(action);
    assert.equal(action.closest('.markdown-outline-link'), null);
    action.click();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].scope.type, 'section');
    assert.equal(calls[0].scope.from, from);
    assert.equal(calls[0].scope.to, markdown.indexOf('## End'));
    assert.equal(calls[0].scope.sourceMarkdown, markdown);
    assert.equal(calls[0].translationView, 'compare');
    assert.equal(view.translationSourceOffset(), from);
    view.syncActiveNavigation(markdown.indexOf('Text.'));
    action.click();
    assert.equal(view.translationSourceOffset(), markdown.indexOf('Text.'));
});

test('a section that has not been requested is source text, not a failed translation', async () => {
    const { createVisibleTranslationPairs } = await import('../src/ui/markdown-window.js');
    const model = {
        markdown: 'One.', translationBlocks: [{ id: 'a', markdown: 'One.' }],
        translationUntranslatedBlockIDs: ['a'], translationFailedBlocks: [],
        translationBlockRanges: [{ id: 'a', sourceFrom: 0, sourceTo: 4, translatedFrom: 0, translatedTo: 4 }],
    };
    const [pair] = createVisibleTranslationPairs(model, true, false);
    assert.equal(pair.sourceFallback, true);
    assert.equal(pair.alignmentUnits, undefined);
});

function completedPaper(changes = {}) {
    const markdown = changes.markdown ?? 'Publisher.\n\n## Method\n\nText.\n\n### Data\n\nMore.\n\n## Results\n\nEnd.';
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const translations = blocks.map(block => ({
        id: block.id,
        markdown: block.requestMarkdown.replace('Publisher.', '出版信息。'),
    }));
    const views = createDocumentTranslationViews(markdown, blocks, translations);
    return createModel({
        ...views, status: 'ready', sourceKind: 'markdown', markdown, cacheKey: 'b'.repeat(64),
        translationStatus: 'ready', translationView: 'compare', translationTargetLanguage: 'zh-CN',
        translationBlocks: translations, translationBlockRanges: views.blockRanges,
        translationTotalBlocks: blocks.length, translationCompletedBlocks: blocks.length,
        translationFailedBlocks: [], translationUntranslatedBlockIDs: [],
        onTranslateDocument: assert.fail, onTranslateRange: assert.fail,
        onSetTranslationView() {}, onSelectTranslationLanguage() {}, ...changes,
    });
}

test('completed toolbar stays identical before and inside the first section', t => {
    const model = completedPaper();
    const { view } = createView(model, {}, {
        localization: createLocalization({ zoteroLocale: 'zh-CN' }),
    });
    t.after(() => view.destroy());
    const { sectionToggle, sectionMenu } = view.elements;
    view.editor.measureReadingWindow = () => ({ visible: { from: 0, to: 10 } });
    for (const translationView of ['compare', 'original', 'translated']) {
        view.render({ ...model, translationView });
        for (const offset of [0, view.outlineHeadingItems()[0].offset]) {
            view.syncActiveNavigation(offset);
            sectionToggle.click();
            assert.equal(sectionToggle.hidden, false);
            assert.equal(sectionMenu.hidden, false);
            assert.match(sectionMenu.textContent, /全文已翻译 · 简体中文/);
            const actions = [...sectionMenu.querySelectorAll('[data-section-action]')];
            assert.deepEqual(actions.map(button => button.dataset.sectionAction), ['document-again']);
            dispatchKeyboardEvent(actions[0], 'Home');
            assert.equal(actions[0].getAttribute('tabindex'), '0');
            view.closeSectionMenu();
        }
    }
});

test('a heading covering the whole paper only offers to show its translation', t => {
    const { view, shadow } = createView(completedPaper({ markdown: '# Paper\n\n## Methods\n\nText.' }));
    t.after(() => view.destroy());
    shadow.querySelector('[data-translate-section="0"]').click();
    const { sectionMenu } = view.elements;
    assert.equal(sectionMenu.hidden, false);
    assert.equal(sectionMenu.querySelector('.markdown-section-summary').textContent, 'Paper');
    const actions = [...sectionMenu.querySelectorAll('[data-section-action]')];
    assert.deepEqual(actions.map(button => button.dataset.sectionAction), ['show']);
});

test('follow stops on the last completed batch without cancelling it', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const done = completedPaper({ onCancelDocumentTranslation: assert.fail });
    const partial = {
        ...done, translationStatus: 'partial',
        translationCompletedBlocks: done.translationTotalBlocks - 1,
        translationUntranslatedBlockIDs: [done.translationBlocks.at(-1).id],
        async onTranslateRange() {
            await Promise.resolve();
            view.render(done);
        },
    };
    const { view } = createView(partial);
    t.after(() => view.destroy());
    view.editor.measureReadingWindow = () => ({ visible: { from: 0, to: done.comparisonMarkdown.length } });
    view.handleTabSelection(true);
    const { sectionToggle, sectionMenu } = view.elements;
    sectionToggle.click();
    assert.match(sectionMenu.textContent, /Document 6\/7 blocks translated/);
    sectionMenu.querySelector('[data-section-action="follow"]').click();
    assert.equal(sectionToggle.classList.contains('is-following'), true);
    t.mock.timers.tick(600);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(sectionToggle.classList.contains('is-following'), false);
    assert.equal(sectionToggle.hidden, false);
    sectionToggle.click();
    assert.equal(sectionMenu.querySelectorAll('[data-section-action="follow"]').length, 0);
});

test('retranslation requires a current, confirmed document or section', async t => {
    const calls = [];
    const model = completedPaper({
        onTranslateDocument: options => calls.push(options),
        onTranslateRange: options => calls.push(options),
    });
    const { view, shadow } = createView(model);
    t.after(() => view.destroy());
    const choose = action => shadow.querySelector('[data-section-action="' + action + '"]').click();
    const answer = async action => {
        shadow.querySelector('[data-confirmation-action="' + action + '"]').click();
        await new Promise(resolve => setImmediate(resolve));
    };
    assert.equal(shadow.querySelectorAll('[data-translation-retranslate]').length, 0);
    view.elements.sectionToggle.click();
    choose('document-again');
    assert.equal(calls.length, 0);
    await answer('cancel');
    assert.equal(calls.length, 0);
    const start = model.markdown.indexOf('## Method');
    shadow.querySelector('[data-translate-section="' + start + '"]').click();
    choose('again');
    assert.match(shadow.querySelector('.mktero-confirmation-dialog').textContent, /Method.*subsections/);
    await answer('confirm');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].scope.from, start);
    assert.equal(calls[0].scope.to, model.markdown.indexOf('## Results'));
    assert.equal(calls[0].forceRetranslate, true);
    view.elements.sectionToggle.click();
    choose('document-again');
    view.render({ ...model, translationTargetLanguage: 'ja-JP' });
    await answer('confirm');
    assert.equal(calls.length, 1);
});

test('saves a changed mode without scrolling at the document start', () => {
    const writes = [];
    const model = completedPaper({
        onReadingPositionChange: (anchor, details) => writes.push({ anchor, details }),
    });
    const { view } = createView(model);
    view.syncActiveNavigation(0);
    view.flushPersistedReadingPosition();
    assert.equal(writes.at(-1)?.details?.readingMode?.view, 'compare');
    view.render({ ...model, translationView: 'original' });
    view.destroy();
    assert.equal(writes.at(-1).anchor.offset, 0);
    assert.equal(writes.at(-1).details.positionChanged, false);
    assert.deepEqual(writes.at(-1).details.readingMode, { view: 'original', targetLanguage: 'zh-CN' });
});

test('a temporary source reveal survives refresh without changing the preferred reading mode', t => {
    const writes = [];
    const model = completedPaper({
        translationView: 'translated',
        onReadingPositionChange: (anchor, details) => writes.push({ anchor, details }),
        onSetTranslationView(next) {
            model.translationView = next;
            view.render(model);
        },
    });
    const { view, shadow } = createView(model);
    t.after(() => view.destroy());
    const offset = model.markdown.indexOf('Text.');
    model.revealMarkdownOffset = offset;
    model.onSetTranslationView('original');
    model.annotationOverlay = { matched: [], unmatched: [] };
    view.render(model);
    view.flushPersistedReadingPosition();
    assert.equal(writes.at(-1).anchor.offset, offset);
    assert.equal(writes.at(-1).details.readingMode.view, 'translated');
    shadow.querySelector('[data-translation-view="original"]').click();
    view.flushPersistedReadingPosition();
    assert.equal(writes.at(-1).details.readingMode.view, 'original');
    assert.equal(writes.at(-1).details.positionChanged, false);
});

test('maps the saved source passage into the requested view on reopen', t => {
    const model = completedPaper();
    const sourceOffset = model.markdown.indexOf('## Results');
    const range = model.translationBlockRanges.find(block => block.sourceFrom === sourceOffset);
    for (const [translationView, expected] of [
        ['compare', range.comparisonSourceFrom], ['translated', range.translatedFrom],
    ]) {
        const writes = [];
        const { view } = createView({
            ...model, translationView, restoreReadingOffset: sourceOffset,
            onReadingPositionChange: anchor => writes.push(anchor),
        });
        t.after(() => view.destroy());
        assert.notEqual(expected, sourceOffset);
        assert.equal(view.editor.scrolledOffsets.at(-1), expected);
        assert.equal(view.translationSourceOffset(), sourceOffset);
        view.flushPersistedReadingPosition();
        assert.deepEqual(writes, [], 'restoring an unchanged passage must not overwrite another window');
    }
});

test('toolbar scope and completed section menu use original offsets in a translated view', async t => {
    const markdown = '## First\n\nHello.\n\n## Second\n\nNext.';
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const translations = blocks.map(block => ({
        id: block.id, markdown: block.requestMarkdown.replace('First', '第一节').replace('Hello.', '好。'),
    }));
    const views = createDocumentTranslationViews(markdown, blocks, translations);
    const calls = [];
    const model = createModel({
        ...views, status: 'ready', markdown, cacheKey: 'b'.repeat(64), sourceKind: 'markdown',
        translationStatus: 'partial', translationView: 'translated', translationTargetLanguage: 'zh-CN',
        translationCompletedBlocks: 2, translationTotalBlocks: 4, translationBlocks: translations,
        translationBlockRanges: views.blockRanges, translationUntranslatedBlockIDs: blocks.slice(2).map(b => b.id),
        translationFailedBlocks: [], translationSettingsIdentity: 'saved',
        onTranslateDocument: assert.fail, onTranslateRange: options => calls.push(options),
    });
    const { view, shadow } = createView(model);
    t.after(() => view.destroy());
    assert.equal(view.elements.translationFailureNavigation.hidden, true);
    assert.equal(view.elements.translationContext.hidden, true);
    assert.match(view.elements.sectionToggle.title, /Document 2\/4 blocks translated/);
    assert.equal(view.elements.sectionToggle.getAttribute('aria-description'), 'Document 2/4 blocks translated');
    const start = markdown.indexOf('## Second');
    const action = shadow.querySelector('[data-translate-section="' + start + '"]');
    action.previousElementSibling.click();
    assert.equal(calls.length, 0);
    view.elements.sectionToggle.click();
    const current = shadow.querySelector('[data-section-action="translate"]');
    assert.equal(current.textContent, 'Translate this section · 2 blocks left');
    assert.equal(current.getAttribute('title'), 'Second');
    current.click();
    assert.equal(calls[0].scope.from, start);
    assert.equal(calls[0].translationView, 'translated');
    shadow.querySelector('[data-translate-section="0"]').click();
    const again = shadow.querySelector('[data-section-action="again"]');
    assert.equal(again.getAttribute('title'), 'First');
    again.click();
    assert.equal(calls.length, 1);
    shadow.querySelector('[data-confirmation-action="confirm"]').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls[1].scope.to, start);
    assert.equal(calls[1].forceRetranslate, true);
    view.editor.measureReadingWindow = () => null;
    view.render({
        ...model, translationCachedLanguages: ['ja-JP'],
        translationUntranslatedBlockIDs: [], translationFailedBlocks: [{ id: blocks.at(-1).id }],
    });
    assert.equal(view.elements.translateDocument.hidden, true);
    view.elements.sectionToggle.click();
    assert.equal(shadow.querySelector('[data-section-action="document"]').textContent, 'Retry incomplete translation');
    assert.equal(shadow.querySelectorAll('[data-section-action="follow"]').length, 0);
    assert.equal(shadow.querySelectorAll('[data-section-action="document-again"]').length, 0);
    view.render({ ...model, translationStatus: 'loading', translationScopeCompleted: 1, translationScopeTotal: 2 });
    assert.match(view.elements.translationStatus.textContent, /Section 1\/2/);
    assert.match(view.elements.translateDocument.title, /Section 1\/2/);
    assert.match(view.elements.translationProgress.getAttribute('aria-valuetext'), /Section 1\/2/);
    assert.equal(shadow.querySelector('[data-translate-section="0"]').disabled, true);
});

test('translation completion floats once per request and clears with the reader', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const model = createModel({
        status: 'ready', markdown: '# Paper\n\nText.', cacheKey: 'b'.repeat(64),
        translationStatus: 'ready', translationView: 'original', translationTargetLanguage: 'zh-CN',
        translationCompletedBlocks: 2, translationTotalBlocks: 2, translationBlocks: [],
        onTranslateDocument: assert.fail, onTranslateRange: assert.fail,
    });
    const { view, shadow } = createView(model, {}, {
        localization: createLocalization({ zoteroLocale: 'zh-CN' }),
    });
    t.after(() => view.destroy());
    const toast = shadow.querySelector('.markdown-translation-toast');
    assert.ok(shadow.querySelector('.markdown-reading-layout').contains(toast));
    assert.equal(toast.getAttribute('role'), 'status');
    assert.equal(toast.hidden, true, 'a restored translation is silent');
    assert.equal(view.elements.translationContext.hidden, true);
    view.showTranslationCompletion();
    assert.equal(toast.hidden, false);
    assert.equal(toast.textContent, '全文翻译完成');
    t.mock.timers.tick(2_000);
    view.render({ ...model, translationView: 'compare' });
    t.mock.timers.tick(500);
    assert.equal(toast.hidden, true, 'rendering does not restart the timer');
    view.render(model);
    assert.equal(toast.hidden, true);
    assert.match(view.elements.sectionToggle.title, /全文已译 2\/2 块/);
    view.showTranslationCompletion();
    view.render({ ...model, translationStatus: 'loading' });
    assert.equal(toast.hidden, true, 'the next request clears the last result');
    view.render(model);
    view.showTranslationCompletion();
    view.destroy();
    assert.equal(toast.hidden, true);
});

test('verified batches anchor the first bilingual view and wait for selection through completion', async t => {
    const markdown = 'One.\n\nTwo.\n\nThree.';
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const model = createModel({
        status: 'ready', sourceKind: 'markdown', cacheKey: 'b'.repeat(64), markdown,
        translationStatus: 'loading', translationView: 'original',
        translationRequestedTargetLanguage: 'zh-CN', translationTotalBlocks: 3,
        onTranslateDocument: assert.fail, onCancelDocumentTranslation() {},
    });
    const snapshots = count => {
        const translations = blocks.map((block, i) => ({
            id: block.id, markdown: i < count ? ['一。', '二。', '三。'][i] : block.requestMarkdown,
        }));
        const views = createDocumentTranslationViews(markdown, blocks, translations);
        return {
            ...model, ...views, translationStatus: count === 3 ? 'ready' : 'loading',
            translationView: 'compare', translationTargetLanguage: 'zh-CN',
            translationBlocks: translations, translationBlockRanges: views.blockRanges,
            translationCompletedBlocks: count, translationFailedBlocks: [],
            translationUntranslatedBlockIDs: blocks.slice(count).map(block => block.id),
        };
    };
    let reading = false;
    let events;
    const scrolls = [];
    const documents = [];
    const { shadow, view } = createView(model, {}, {
        editorFactory(options) {
            events = options;
            const editor = createTestInlineEditor(options);
            editor.hasReadingSelection = () => reading;
            editor.readingViewportAnchor = () => ({ viewportOffset: -17 });
            editor.scrollToOffset = (...args) => scrolls.push(args);
            editor.setDocument = value => documents.push(value.markdown);
            return editor;
        },
    });
    t.after(() => view.destroy());
    const offset = markdown.indexOf('Three.') + 2;
    events.onViewportChange(offset);
    const first = snapshots(1);
    view.render(first);
    assert.equal(shadow.querySelector('[data-translation-view="compare"]').disabled, false);
    assert.equal(view.elements.translationFailureNavigation.hidden, true);
    assert.equal(view.elements.translateDocument.hidden, false);
    assert.deepEqual(scrolls, [[first.blockRanges[2].comparisonSourceFrom + 2, { viewportOffset: -17 }]]);
    assert.equal(view.translationSourceOffset(), offset);
    view.render({ ...first, translationProgress: 60 });
    assert.deepEqual(documents, [markdown, first.comparisonMarkdown]);
    reading = true;
    view.render(snapshots(2));
    const final = snapshots(3);
    view.render(final);
    events.onReadingSelectionChange();
    await Promise.resolve();
    assert.deepEqual(documents, [markdown, first.comparisonMarkdown]);
    reading = false;
    events.onReadingSelectionChange();
    await Promise.resolve();
    assert.deepEqual(documents, [markdown, first.comparisonMarkdown, final.comparisonMarkdown]);
    assert.deepEqual(scrolls.at(-1), [final.blockRanges[2].comparisonSourceFrom + 2, { viewportOffset: -17 }]);
    assert.equal(view.translationSourceOffset(), offset);
});

test('a follow snapshot anchors the paragraph below a status row in the translated view', t => {
    const markdown = 'Publisher.\n\nAbove.\n\nReading here.';
    const article = completedPaper({ markdown, translationView: 'translated' });
    const [first, above, current] = article.translationBlocks;
    const model = {
        ...article, translationStatus: 'partial', translationCompletedBlocks: 1,
        translationUntranslatedBlockIDs: [above.id, current.id],
    };
    const paragraph = model.translatedMarkdown.indexOf('Reading here.');
    const scrolls = [];
    let reportViewport;
    const { view, shadow } = createView(model, {}, {
        editorFactory(options) {
            reportViewport = options.onViewportChange;
            return {
                ...createTestInlineEditor(options),
                measureReadingWindow: () => null,
                readingViewportAnchor: offset => ({ viewportOffset: offset === paragraph ? 61 : 29 }),
                scrollToOffset: (...args) => scrolls.push(args),
            };
        },
    });
    t.after(() => view.destroy());
    view.elements.sectionToggle.click();
    shadow.querySelector('[data-section-action="follow"]').click();
    reportViewport(paragraph - 1);
    const translations = [first, { ...above, markdown: '上一段。' }, current];
    const views = createDocumentTranslationViews(markdown, collectMarkdownTranslationBlocks(markdown), translations);
    view.render({
        ...model, ...views, translationBlocks: translations, translationBlockRanges: views.blockRanges,
        translationStatus: 'loading', translationCompletedBlocks: 2, translationUntranslatedBlockIDs: [current.id],
    });
    assert.deepEqual(scrolls.at(-1), [views.translatedMarkdown.indexOf('Reading here.'), { viewportOffset: 61 }]);
});

test('following a reader requires opt-in, a foreground tab and a deliberate reading movement', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
    const markdown = 'First.\n\nSecond.\n\nThird.';
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const calls = [];
    let starts = 0;
    const model = createModel({
        status: 'ready', markdown, cacheKey: 'c'.repeat(64), sourceKind: 'markdown',
        translationConfiguredTargetLanguage: 'zh-CN', onTranslateDocument: assert.fail,
        onTranslateRange: options => calls.push(options), onFollowReading: () => starts++,
    });
    const { view, shadow, document } = createView(model);
    t.after(() => view.destroy());
    const win = document.defaultView;
    const scroller = shadow.querySelector('.cm-scroller');
    const scroll = top => {
        scroller.scrollTop = top;
        scroller.dispatchEvent(new win.Event('scroll'));
    };
    const menu = () => {
        view.elements.sectionToggle.click();
        return shadow.querySelector('[role="menuitemcheckbox"][data-section-action="follow"]');
    };
    view.handleTabSelection(true);
    let position = 0;
    view.editor.measureReadingWindow = () => ({ visible: blocks[position] });
    view.render();
    scroller.dispatchEvent(new win.Event('wheel'));
    scroll(10);
    t.mock.timers.tick(800);
    assert.equal(calls.length, 0);
    const { sectionToggle, translateDocument } = view.elements;
    assert.equal(translateDocument.hidden, true);
    assert.equal(sectionToggle.hidden, false);
    assert.equal(sectionToggle.querySelectorAll('svg').length, 2);
    const toggle = menu();
    assert.equal(toggle.getAttribute('aria-checked'), 'false');
    assert.equal(toggle.textContent, 'Translate as I read');
    assert.match(toggle.getAttribute('title'), /nearby.*AI provider/);
    assert.equal(toggle.getAttribute('aria-description'), toggle.getAttribute('title'));
    assert.equal(shadow.querySelector('[data-section-action="document"]').textContent, 'Translate document');
    toggle.click();
    t.mock.timers.tick(599);
    position = 1;
    scroller.dispatchEvent(new win.Event('wheel'));
    scroll(20);
    t.mock.timers.tick(599);
    assert.equal(calls.length, 0);
    t.mock.timers.tick(1);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].scope.type, 'viewport');
    assert.deepEqual(calls[0].scope.blockIDs, [blocks[1].id]);
    assert.equal(calls[0].translationView, 'compare');
    assert.equal(calls[0].targetLanguage, 'zh-CN');
    position = 2;
    scroll(30);
    t.mock.timers.tick(800);
    assert.equal(calls.length, 1, 'restoring the anchor cannot request a translation');
    view.handleTabSelection(false);
    scroller.dispatchEvent(new win.Event('wheel'));
    scroll(40);
    t.mock.timers.tick(800);
    view.handleTabSelection(true);
    win.dispatchEvent(new win.Event('blur'));
    t.mock.timers.tick(800);
    assert.equal(calls.length, 1);
    win.dispatchEvent(new win.Event('focus'));
    t.mock.timers.tick(600);
    assert.equal(calls.length, 2);
    assert.equal(starts, 1);
    const enabled = menu();
    assert.equal(enabled.getAttribute('aria-checked'), 'true');
    enabled.querySelector('.markdown-section-follow-check')
        .dispatchEvent(new win.Event('click', { bubbles: true }));
    scroller.dispatchEvent(new win.Event('wheel'));
    scroll(50);
    t.mock.timers.tick(800);
    assert.equal(calls.length, 2);
});

function openFollowReader(t, model, measureReadingWindow) {
    const dom = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
    const { document } = dom.window;
    const view = createMarkdownTabView({
        document, model, stylesheetText: MARKDOWN_STYLES,
        localization: createLocalization({ zoteroLocale: 'zh-CN' }),
    });
    t.after(() => {
        view.destroy();
        dom.window.close();
    });
    document.body.appendChild(view.root);
    view.render(model);
    view.editor.measureReadingWindow = measureReadingWindow;
    view.handleTabSelection(true);
    dom.window.dispatchEvent(new dom.window.Event('focus'));
    const shadow = view.host.shadowRoot;
    shadow.querySelector('#mktero-translation-scope').click();
    shadow.querySelector('[data-section-action="follow"]').click();
    const rows = () => [...shadow.querySelectorAll('.cm-content .cm-mktero-translation-pending')];
    return { view, shadow, document, rows };
}

test('follow feedback distinguishes visible work from a new passage waiting behind it', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
    const markdown = 'First.\n\nSecond.\n\nThird.';
    const blocks = collectMarkdownTranslationBlocks(markdown);
    let visible = blocks[0];
    const calls = [];
    const model = createModel({
        status: 'ready', markdown, cacheKey: 'b'.repeat(64), sourceKind: 'markdown',
        translationConfiguredTargetLanguage: 'zh-CN', onTranslateDocument: assert.fail,
        onTranslateRange(request) {
            const task = Promise.withResolvers();
            calls.push(task);
            request.onViewportStart(request.scope.blockIDs);
            return task.promise;
        },
    });
    const { view, shadow, document, rows } = openFollowReader(t, model, () => ({ visible, below: blocks[1] }));
    const scroller = shadow.querySelector('.cm-scroller');
    const status = () => rows().map(row => [row.previousElementSibling.textContent, row.textContent]);
    const scrollTo = block => {
        visible = block;
        scroller.dispatchEvent(new document.defaultView.Event('wheel'));
        scroller.scrollTop = block.from;
        scroller.dispatchEvent(new document.defaultView.Event('scroll'));
    };
    t.mock.timers.tick(599);
    assert.deepEqual(status(), []);
    t.mock.timers.tick(1);
    const started = [['First.', '正在翻译…'], ['Second.', '正在翻译…']];
    assert.deepEqual(status(), started);
    scrollTo(blocks[2]);
    assert.deepEqual(status(), started);
    t.mock.timers.tick(600);
    assert.deepEqual(status(), [...started, ['Third.', '等待翻译']]);
    assert.ok(rows()[2].querySelector('.lucide-clock'));
    assert.equal(calls.length, 1);
    scrollTo(blocks[1]);
    assert.deepEqual(status(), started);
    t.mock.timers.tick(600);
    assert.deepEqual(status(), started, 'a prefetched passage is already in flight');
    scrollTo(blocks[2]);
    t.mock.timers.tick(600);
    calls[0].resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(status(), [['Third.', '等待翻译']], 'only the queued passage remains during handoff');
    t.mock.timers.tick(600);
    assert.equal(calls.length, 2);
    assert.deepEqual(status().at(-1), ['Third.', '正在翻译…']);
    view.handleTabSelection(false);
    assert.deepEqual(status(), []);
    calls[1].resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(status(), []);
});

test('a visible translation replaces only its placeholder while nearby work continues', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const tail = Promise.withResolvers();
    const article = completedPaper({ markdown: 'Publisher.\n\nSecond.\n\nThird.' });
    const [, second, third] = article.translationBlocks;
    const model = {
        ...article, translationStatus: 'partial', translationCompletedBlocks: 1,
        translationUntranslatedBlockIDs: [second.id, third.id],
        onTranslateRange(request) {
            request.onViewportStart(request.scope.blockIDs);
            return tail.promise;
        },
    };
    const ranges = model.translationBlockRanges.map(block => ({
        from: block.comparisonSourceFrom, to: block.comparisonSourceTo,
    }));
    const { view, shadow, rows } = openFollowReader(t, model, () => ({ visible: ranges[1], below: ranges[2] }));
    t.mock.timers.tick(600);
    const sources = () => rows().map(row => row.previousElementSibling.textContent);
    assert.deepEqual(sources(), ['Second.', 'Third.']);
    const translations = [article.translationBlocks[0], { ...second, markdown: '第二段。' }, third];
    const views = createDocumentTranslationViews(article.markdown,
        collectMarkdownTranslationBlocks(article.markdown), translations);
    view.render({
        ...model, ...views, translationBlocks: translations, translationBlockRanges: views.blockRanges,
        translationStatus: 'loading', translationCompletedBlocks: 2,
        translationUntranslatedBlockIDs: [third.id],
    });
    assert.deepEqual(sources(), ['Third.']);
    assert.deepEqual([...shadow.querySelectorAll('.cm-mktero-translation-line')].map(el => el.textContent),
        ['出版信息。', '第二段。']);
    tail.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(rows().length, 0);
});

test('a limited follow request keeps later visible blocks queued across batches', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const markdown = 'First.\n\n- List entry\n- Second entry\n\n| Column |\n| --- |\n| Table entry |';
    const article = completedPaper({ markdown });
    const [first, list, table] = article.translationBlocks;
    const initial = Promise.withResolvers();
    const next = Promise.withResolvers();
    const model = {
        ...article, translationStatus: 'partial', translationCompletedBlocks: 0,
        translationUntranslatedBlockIDs: [first.id, list.id, table.id],
        onTranslateRange(request) {
            if (request.scope.blockIDs.includes(first.id)) {
                request.onViewportStart([first.id, list.id]);
                return initial.promise;
            }
            request.onViewportStart([table.id]);
            return next.promise;
        },
    };
    const { view, rows } = openFollowReader(t, model, () => ({ visible: { from: 0, to: markdown.length } }));
    t.mock.timers.tick(600);
    assert.deepEqual(rows().map(row => row.textContent), ['正在翻译…', '正在翻译…', '等待翻译']);
    assert.match(rows()[1].previousElementSibling.textContent, /Second entry/);
    assert.match(rows()[2].previousElementSibling.textContent, /Table entry/);
    view.render({ ...model, translationCompletedBlocks: 2, translationUntranslatedBlockIDs: [table.id] });
    initial.resolve({ untranslatedBlockIDs: [table.id] });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(rows().map(row => row.textContent), ['等待翻译']);
    t.mock.timers.tick(600);
    assert.deepEqual(rows().map(row => row.textContent), ['正在翻译…']);
    next.resolve({ failedBlocks: [{ id: table.id }] });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(rows().length, 0);
});

test('a reading dialog pauses follow requests and an invalid batch stops them', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const markdown = 'First.\n\nSecond.';
    const blocks = collectMarkdownTranslationBlocks(markdown);
    let calls = 0;
    const model = createModel({
        status: 'ready', markdown, cacheKey: 'e'.repeat(64), sourceKind: 'markdown',
        onTranslateDocument: assert.fail,
        onTranslateRange() {
            calls++;
            return { failedBlocks: [{ id: blocks[0].id }], untranslatedBlockIDs: [blocks[1].id], completedBlocks: 0 };
        },
    });
    const { view, shadow } = createView(model, {}, { editorFactory: options => ({
        ...createTestInlineEditor(options),
        measureReadingWindow: () => ({ visible: { from: 0, to: markdown.length } }),
    }) });
    t.after(() => view.destroy());
    view.handleTabSelection(true);
    view.elements.sectionToggle.click();
    shadow.querySelector('[data-section-action="follow"]').click();
    view.openShortcutsPanel();
    t.mock.timers.tick(600);
    assert.equal(calls, 0);
    view.closeShortcutsPanel();
    await Promise.resolve();
    t.mock.timers.tick(600);
    await Promise.resolve();
    await Promise.resolve();
    t.mock.timers.tick(600);
    assert.equal(calls, 1);
    view.elements.sectionToggle.click();
    assert.equal(shadow.querySelector('[data-section-action="follow"]').getAttribute('aria-checked'), 'false');
});

test('a long paper without headings still offers local as-you-read translation', t => {
    const markdown = Array.from({ length: 2001 }, (_, index) => 'Paragraph ' + index + '.').join('\n\n');
    const model = createModel({
        status: 'ready', markdown, cacheKey: 'b'.repeat(64), sourceKind: 'markdown',
        onTranslateDocument: assert.fail, onTranslateRange: assert.fail,
    });
    const { view, shadow } = createView(model, {}, { editorFactory: options => ({
        ...createTestInlineEditor(options), measureReadingWindow: () => null,
    }) });
    t.after(() => view.destroy());
    assert.match(view.elements.translationStatus.textContent, /saved locally/);
    assert.equal(view.elements.translateDocument.hidden, true);
    view.elements.sectionToggle.click();
    assert.ok(shadow.querySelector('[data-section-action="follow"]'));
    assert.equal(shadow.querySelector('[data-section-action="document"]'), null);
});
