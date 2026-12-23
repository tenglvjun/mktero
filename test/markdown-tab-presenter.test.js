import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createLocalization } from '../src/i18n/localization.js';
import {
    TranslationRequestTracker,
} from '../src/ai/translation-request-tracker.js';
import {
    MarkdownTabPresenter,
    MKTERO_TAB_SELECTED_ATTRIBUTE,
} from '../src/ui/markdown-tab-presenter.js';

function createMainWindow(document = {}) {
    const added = [];
    const selected = [];
    const renamed = [];
    const closed = [];
    let nextID = 1;

    const Zotero_Tabs = {
        add(options) {
            const children = [];
            const tab = {
                id: `tab-${nextID++}`,
                options,
                children,
                container: {
                    appendChild(child) {
                        children.push(child);
                    },
                },
            };
            added.push(tab);
            return { id: tab.id, container: tab.container };
        },
        select(tabID) {
            selected.push(tabID);
        },
        rename(tabID, title) {
            renamed.push({ tabID, title });
        },
        getState() {
            return [
                { type: 'library', data: {} },
                { type: 'mktero', data: { mkteroItemID: 42 } },
                { type: 'other', data: {} },
            ];
        },
        close(tabIDs) {
            for (const tabID of Array.isArray(tabIDs) ? tabIDs : [tabIDs]) {
                closed.push(tabID);
                added.find(tab => tab.id === tabID)?.options.onClose?.();
            }
        },
    };

    return {
        document,
        Zotero_Tabs,
        added,
        selected,
        renamed,
        closed,
    };
}

function createViewHarness() {
    const views = [];
    const calls = [];
    return {
        views,
        calls,
        createView(options) {
            calls.push(options);
            const renderCalls = [];
            const root = { kind: 'inline-markdown-view' };
            const view = {
                root,
                renderCalls,
                destroyCalls: 0,
                readerFontCalls: [],
                readerFontSizeCalls: [],
                readerFontWeightCalls: [],
                readerThemeCalls: [],
                readerLineHeightCalls: [],
                readerWidthCalls: [],
                readerAlignmentCalls: [],
                readerSourcePeekCalls: [],
                render(model) {
                    renderCalls.push({ ...model });
                },
                setReaderFontSize(size) {
                    this.readerFontSizeCalls.push(size);
                },
                setReaderFont(font) {
                    this.readerFontCalls.push(font);
                },
                setReaderFontWeight(value) {
                    this.readerFontWeightCalls.push(value);
                },
                setReaderTheme(value) {
                    this.readerThemeCalls.push(value);
                },
                setReaderLineHeight(value) {
                    this.readerLineHeightCalls.push(value);
                },
                setReaderWidth(value) {
                    this.readerWidthCalls.push(value);
                },
                setReaderAlignment(value) {
                    this.readerAlignmentCalls.push(value);
                },
                setReaderSourcePeek(enabled) {
                    this.readerSourcePeekCalls.push(enabled);
                },
                destroy() {
                    this.destroyCalls++;
                },
                tabSelectionCalls: [],
                handleTabSelection(selected) {
                    this.tabSelectionCalls.push(selected);
                },
            };
            views.push(view);
            return view;
        },
    };
}

function createPresenter(mainWindow, harness, zoteroOverrides = {}) {
    const zotero = {
        getMainWindow: () => mainWindow,
        ...zoteroOverrides,
    };
    return new MarkdownTabPresenter({
        zotero,
        rootURI: 'jar:file:///profile/extensions/mktero.xpi!/',
        createView: harness.createView.bind(harness),
    });
}

test('the tab notifier cancels only background gestures, even when another window is gone', () => {
    const previous = createMainWindow();
    const win = createMainWindow();
    let activeWindow = previous;
    const harness = createViewHarness();
    let observer;
    const unregistered = [];
    const presenter = createPresenter(win, harness, {
        getMainWindow: () => activeWindow,
        Notifier: {
            registerObserver(value, types) {
                if (types.includes('tab')) observer = value;
                return 1;
            },
            unregisterObserver: id => unregistered.push(id),
        },
    });
    try {
        presenter.open(21);
        activeWindow = win;
        presenter.open(42);
        presenter.open(84);
        const cancelled = [];
        const active = [];
        harness.views.forEach((view, index) => {
            view.cancelAnnotationGesture = () => cancelled.push(index);
            view.setViewportTranslationActive = value => { active[index] = value; };
        });
        win.Zotero_Tabs.selectedID = 'tab-2';
        previous.Zotero_Tabs.selectedID = 'tab-1';
        observer.notify('select', 'tab');
        assert.deepEqual(cancelled, [1]);
        assert.deepEqual(active, [true, false, true]);
        Object.defineProperty(previous.Zotero_Tabs, 'selectedID', {
            get() { throw new Error('unloaded window'); },
        });
        win.Zotero_Tabs.selectedID = 'tab-1';
        observer.notify('select', 'tab');
        assert.deepEqual(cancelled, [1, 2]);
        assert.deepEqual(active.slice(1), [true, false]);
    }
    finally { presenter.dispose(); }
    assert.deepEqual(unregistered, [1]);
});

test('finds the selected reader and PDF in the right window when tab IDs overlap', t => {
    const first = createMainWindow();
    const second = createMainWindow();
    let activeWindow = first;
    const presenter = createPresenter(first, createViewHarness(), {
        getMainWindow: () => activeWindow,
    });
    t.after(() => presenter.dispose());
    const paper = presenter.open(21);
    activeWindow = second;
    const snapshot = presenter.open(84, { sourceItemID: 42 });
    assert.equal(paper.tabID, snapshot.tabID);
    first.Zotero_Tabs.selectedID = paper.tabID;
    second.Zotero_Tabs.selectedID = snapshot.tabID;
    assert.equal(presenter.getSelected(first).view, paper.view);
    const selected = presenter.getSelected(second);
    assert.equal(selected.view, snapshot.view);
    assert.equal(selected.model.sourceItemID, 42);
    second.Zotero_Tabs.selectedID = 'zotero-pane';
    assert.equal(presenter.getSelected(second), null);
});

test('opens in the initiating window even when another library is most recent', t => {
    const first = createMainWindow();
    const second = createMainWindow();
    const presenter = createPresenter(second, createViewHarness());
    t.after(() => presenter.dispose());
    const paper = presenter.open(21, { ownerWindow: first });
    assert.equal(paper.owner, first);
    assert.equal(first.added.length, 1);
    const reused = presenter.open(21, { ownerWindow: second });
    assert.equal(reused.created, false);
    assert.equal(reused.owner, first);
    assert.equal(reused.view, paper.view);
    assert.equal(second.added.length, 0);
    assert.deepEqual(first.selected, [paper.tabID]);
});

test('a failed tab notification keeps session-only tabs and icons scoped to their live window', t => {
    const win = createMainWindow(parseHTML('<html><body></body></html>').document);
    const presenter = createPresenter(win, createViewHarness());
    t.after(() => presenter.dispose());
    const paper = presenter.open(42);
    win.Zotero_Tabs.selectedID = paper.tabID;
    paper.view.setViewportTranslationActive = () => { throw new Error('render failed'); };
    presenter.syncTabWindows('select');
    assert.deepEqual(win.Zotero_Tabs.getState().map(tab => tab.type), ['library', 'other']);
    assert.ok(win.document.getElementById('mktero-markdown-tab-icon-style'));
});

test('filters session tabs and releases tab styles independently in both windows', () => {
    const first = createMainWindow(parseHTML('<html><body></body></html>').document);
    const second = createMainWindow(parseHTML('<html><body></body></html>').document);
    const original = [first, second].map(win => win.Zotero_Tabs.getState);
    let active = first;
    const presenter = createPresenter(first, createViewHarness(), { getMainWindow: () => active });
    presenter.open(21);
    active = second;
    presenter.open(42);
    const icon = win => win.document.getElementById('mktero-markdown-tab-icon-style');
    for (const win of [first, second]) {
        assert.deepEqual(win.Zotero_Tabs.getState().map(tab => tab.type), ['library', 'other']);
        assert.ok(icon(win));
    }
    presenter.closeForWindow(first);
    assert.equal(first.Zotero_Tabs.getState, original[0]);
    assert.equal(icon(first), null);
    assert.notEqual(second.Zotero_Tabs.getState, original[1]);
    assert.ok(icon(second));
    presenter.dispose();
    assert.equal(second.Zotero_Tabs.getState, original[1]);
    assert.equal(icon(second), null);
});

test('focuses the reader when its Zotero tab is selected', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);

    presenter.open(42);
    const view = harness.views[0];
    const container = mainWindow.added[0].container;

    assert.deepEqual(view.tabSelectionCalls, [true]);
    container.onTabSelectionChanged(false);
    container.onTabSelectionChanged(true);
    assert.deepEqual(view.tabSelectionCalls, [true, false, true]);
    presenter.dispose();
});

test('opens Markdown directly in a Zotero tab and reuses it for the same PDF', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);

    const first = presenter.open(42);
    const second = presenter.open(42);

    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(mainWindow.added.length, 1);
    assert.equal(mainWindow.added[0].options.type, 'mktero');
    assert.equal(mainWindow.added[0].options.title, 'Converting PDF…');
    assert.equal(mainWindow.added[0].options.data.mkteroItemID, 42);
    assert.equal(mainWindow.added[0].options.data.icon, 'markdown');
    assert.equal(mainWindow.added[0].children[0], first.view.root);
    assert.equal(harness.calls[0].document, mainWindow.document);
    assert.equal(
        harness.calls[0].rootURI,
        'jar:file:///profile/extensions/mktero.xpi!/'
    );
    assert.deepEqual(mainWindow.selected, [first.tabID]);
    assert.deepEqual(mainWindow.Zotero_Tabs.getState().map(tab => tab.type), [
        'library',
        'other',
    ]);
});

test('passes the citation graph action to the Markdown reader model', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const onOpenCitationGraph = () => {};

    const presentation = presenter.open(42, { onOpenCitationGraph });

    assert.equal(presentation.model.onOpenCitationGraph, onOpenCitationGraph);
    presenter.dispose();
});

test('passes the Markdown export action to new and reused reader models', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const firstExport = () => ({ status: 'exported' });
    const presentation = presenter.open(42, {
        onExportMarkdown: firstExport,
    });

    assert.equal(presentation.model.onExportMarkdown, firstExport);

    const secondExport = () => ({ status: 'cancelled' });
    presenter.open(42, { onExportMarkdown: secondExport });
    assert.equal(presentation.model.onExportMarkdown, secondExport);
    presenter.dispose();
});

test('passes the Obsidian export action to new and reused reader models', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const firstExport = () => ({ status: 'exported' });
    const presentation = presenter.open(42, {
        onExportObsidian: firstExport,
    });

    assert.equal(presentation.model.onExportObsidian, firstExport);

    const secondExport = () => ({ status: 'cancelled' });
    presenter.open(42, { onExportObsidian: secondExport });
    assert.equal(presentation.model.onExportObsidian, secondExport);
    presenter.dispose();
});

test('passes the EPUB export action to new and reused reader models', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const firstExport = () => ({ status: 'exported' });
    try {
        const presentation = presenter.open(42, { onExportEpub: firstExport });
        assert.equal(presentation.model.onExportEpub, firstExport);
        assert.equal(harness.calls[0].model.onExportEpub, firstExport);

        presenter.update(presentation, { status: 'ready', markdown: '# Paper' });
        assert.equal(harness.views[0].renderCalls.at(-1).onExportEpub, firstExport);

        presenter.open(42);
        assert.equal(presentation.model.onExportEpub, firstExport);

        const secondExport = () => ({ status: 'cancelled' });
        presenter.open(42, { onExportEpub: secondExport });
        assert.equal(presentation.model.onExportEpub, secondExport);
        assert.equal(harness.views[0].renderCalls.at(-1).onExportEpub, secondExport);

        presenter.open(42, { onExportEpub: null });
        assert.equal(presentation.model.onExportEpub, null);
        assert.equal(harness.views[0].renderCalls.at(-1).onExportEpub, null);
    }
    finally {
        presenter.dispose();
    }
});

test('passes the print action to new and reused reader models', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const firstPrint = () => ({ status: 'closed' });
    try {
        const presentation = presenter.open(42, { onPrint: firstPrint });
        assert.equal(presentation.model.onPrint, firstPrint);
        assert.equal(harness.calls[0].model.onPrint, firstPrint);

        presenter.update(presentation, { status: 'ready', markdown: '# Paper' });
        assert.equal(harness.views[0].renderCalls.at(-1).onPrint, firstPrint);

        presenter.open(42);
        assert.equal(presentation.model.onPrint, firstPrint);

        const secondPrint = () => ({ status: 'cancelled' });
        presenter.open(42, { onPrint: secondPrint });
        assert.equal(presentation.model.onPrint, secondPrint);
        assert.equal(harness.views[0].renderCalls.at(-1).onPrint, secondPrint);

        presenter.open(42, { onPrint: null });
        assert.equal(presentation.model.onPrint, null);
        assert.equal(harness.views[0].renderCalls.at(-1).onPrint, null);
    }
    finally {
        presenter.dispose();
    }
});

test('passes the bookmarked PDF action to new and reused reader models', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const firstSavePDF = () => ({ status: 'saved' });
    try {
        const presentation = presenter.open(42, { onSavePDF: firstSavePDF });
        assert.equal(presentation.model.onSavePDF, firstSavePDF);
        assert.equal(harness.calls[0].model.onSavePDF, firstSavePDF);

        presenter.update(presentation, { status: 'ready', markdown: '# Paper' });
        assert.equal(harness.views[0].renderCalls.at(-1).onSavePDF, firstSavePDF);

        const secondSavePDF = () => ({ status: 'cancelled' });
        presenter.open(42, { onSavePDF: secondSavePDF });
        assert.equal(presentation.model.onSavePDF, secondSavePDF);
        assert.equal(
            harness.views[0].renderCalls.at(-1).onSavePDF,
            secondSavePDF
        );

        presenter.open(42, { onSavePDF: null });
        assert.equal(presentation.model.onSavePDF, null);
        assert.equal(harness.views[0].renderCalls.at(-1).onSavePDF, null);
    }
    finally {
        presenter.dispose();
    }
});

test('passes reference library actions to the Markdown reader model and refreshes reuse', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const firstLibraries = () => [];
    const firstStatus = () => ({ state: 'unknown' });
    const firstSearch = () => ({ status: 'unresolved' });
    const firstImport = () => null;
    const firstOpen = () => null;
    const presentation = presenter.open(42, {
        onListReferenceLibraries: firstLibraries,
        onGetReferenceStatus: firstStatus,
        onSearchReferenceMetadata: firstSearch,
        onImportReference: firstImport,
        onOpenReferenceMatch: firstOpen,
    });
    assert.equal(presentation.model.onListReferenceLibraries, firstLibraries);
    assert.equal(presentation.model.onGetReferenceStatus, firstStatus);
    assert.equal(presentation.model.onSearchReferenceMetadata, firstSearch);
    assert.equal(presentation.model.onImportReference, firstImport);
    assert.equal(presentation.model.onOpenReferenceMatch, firstOpen);

    const secondStatus = () => ({ state: 'present' });
    presenter.open(42, { onGetReferenceStatus: secondStatus });
    assert.equal(presentation.model.onGetReferenceStatus, secondStatus);
    presenter.dispose();
});

test('installs the custom Markdown tab icon stylesheet in the Zotero window', () => {
    const { document } = parseHTML('<html><body></body></html>');
    const mainWindow = createMainWindow(document);
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);

    presenter.open(42);

    const style = document.querySelector('#mktero-markdown-tab-icon-style');
    assert.ok(style);
    assert.match(style.textContent, /data-item-type="markdown"/);
    assert.match(
        style.textContent,
        /jar:file:\/\/\/profile\/extensions\/mktero\.xpi!\/ui\/icons\/mktero\.svg/
    );

    presenter.dispose();
    assert.equal(document.querySelector('#mktero-markdown-tab-icon-style'), null);
});

test('renders model updates immediately without a browser load boundary or watchdog', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const presentation = presenter.open(42);

    presenter.update(presentation, { status: 'loading', progress: 10 });
    presenter.update(presentation, {
        status: 'ready',
        markdown: '# Loaded without waiting',
        cacheHit: true,
    });

    assert.equal('browser' in presentation, false);
    assert.equal('loadTimeoutID' in presentation, false);
    assert.deepEqual(
        presentation.view.renderCalls.map(call => [call.status, call.progress]),
        [
            ['loading', 0],
            ['loading', 10],
            ['ready', 10],
        ]
    );
    assert.equal(
        presentation.view.renderCalls.at(-1).markdown,
        '# Loaded without waiting'
    );
});

test('persists reader font size changes across Markdown tabs and sessions', () => {
    const mainWindow = createMainWindow();
    const stored = new Map([['extensions.mktero.readerFontSize', 20]]);
    const preferenceObservers = new Map();
    const unregisteredObservers = [];
    const zoteroOverrides = {
        Prefs: {
            get: key => stored.get(key),
            set: (key, value) => {
                stored.set(key, value);
                preferenceObservers.get(key)?.(value);
            },
            registerObserver(key, observer, global) {
                assert.equal(global, true);
                preferenceObservers.set(key, observer);
                return `${key}-observer`;
            },
            unregisterObserver: observer => unregisteredObservers.push(observer),
        },
    };
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness, zoteroOverrides);

    presenter.open(42);
    presenter.open(43);
    assert.equal(harness.calls[0].readerFontSize, 20);
    assert.equal(harness.calls[1].readerFontSize, 20);

    harness.calls[0].onReaderFontSizeChange(21);

    assert.equal(stored.get('extensions.mktero.readerFontSize'), 21);
    assert.deepEqual(harness.views[0].readerFontSizeCalls, [21]);
    assert.deepEqual(harness.views[1].readerFontSizeCalls, [21]);

    stored.set('extensions.mktero.readerFontSize', 22);
    preferenceObservers.get('extensions.mktero.readerFontSize')(22);
    assert.deepEqual(harness.views[0].readerFontSizeCalls, [21, 22]);
    assert.deepEqual(harness.views[1].readerFontSizeCalls, [21, 22]);

    presenter.dispose();
    assert.deepEqual(unregisteredObservers, [
        'extensions.mktero.readerFont-observer',
        'extensions.mktero.readerFontSize-observer',
        'extensions.mktero.readerFontWeight-observer',
        'extensions.mktero.readerTheme-observer',
        'extensions.mktero.readerLineHeight-observer',
        'extensions.mktero.readerWidth-observer',
        'extensions.mktero.readerAlignment-observer',
        'extensions.mktero.readerSourcePeek-observer',
    ]);
    const nextHarness = createViewHarness();
    const nextPresenter = createPresenter(
        createMainWindow(),
        nextHarness,
        zoteroOverrides
    );
    nextPresenter.open(44);

    assert.equal(nextHarness.calls[0].readerFontSize, 22);
    nextPresenter.dispose();
});

test('persists reader font changes across Markdown tabs and sessions', () => {
    const mainWindow = createMainWindow();
    const stored = new Map([['extensions.mktero.readerFont', 'cambria']]);
    const preferenceObservers = new Map();
    const unregisteredObservers = [];
    const zoteroOverrides = {
        Prefs: {
            get: key => stored.get(key),
            set: (key, value) => {
                stored.set(key, value);
                preferenceObservers.get(key)?.(value);
            },
            registerObserver(key, observer, global) {
                assert.equal(global, true);
                preferenceObservers.set(key, observer);
                return `${key}-observer`;
            },
            unregisterObserver: observer => unregisteredObservers.push(observer),
        },
    };
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness, zoteroOverrides);

    presenter.open(42);
    presenter.open(43);
    assert.equal(harness.calls[0].readerFont, 'cambria');
    assert.equal(harness.calls[1].readerFont, 'cambria');
    assert.equal(harness.calls[0].readerTheme, 'auto');
    assert.equal(harness.calls[0].readerFontWeight, '400');

    harness.calls[0].onReaderThemeChange('white');
    harness.calls[0].onReaderFontWeightChange('600');
    assert.equal(stored.get('extensions.mktero.readerTheme'), 'white');
    assert.equal(stored.get('extensions.mktero.readerFontWeight'), '600');
    for (const view of harness.views) {
        assert.deepEqual(view.readerThemeCalls, ['white']);
        assert.deepEqual(view.readerFontWeightCalls, ['600']);
    }

    harness.calls[0].onReaderFontChange('times-new-roman');
    harness.calls[0].onReaderLineHeightChange('loose');
    harness.calls[0].onReaderWidthChange('narrow');
    harness.calls[0].onReaderAlignmentChange('justify');

    assert.equal(stored.get('extensions.mktero.readerFont'), 'times-new-roman');
    assert.equal(stored.get('extensions.mktero.readerLineHeight'), 'loose');
    assert.equal(stored.get('extensions.mktero.readerWidth'), 'narrow');
    assert.equal(stored.get('extensions.mktero.readerAlignment'), 'justify');
    assert.deepEqual(harness.views[0].readerFontCalls, ['times-new-roman']);
    assert.deepEqual(harness.views[1].readerFontCalls, ['times-new-roman']);
    assert.deepEqual(harness.views[0].readerLineHeightCalls, ['loose']);
    assert.deepEqual(harness.views[1].readerLineHeightCalls, ['loose']);
    assert.deepEqual(harness.views[0].readerWidthCalls, ['narrow']);
    assert.deepEqual(harness.views[1].readerWidthCalls, ['narrow']);
    assert.deepEqual(harness.views[0].readerAlignmentCalls, ['justify']);
    assert.deepEqual(harness.views[1].readerAlignmentCalls, ['justify']);

    stored.set('extensions.mktero.readerFont', 'system-serif');
    preferenceObservers.get('extensions.mktero.readerFont')('system-serif');
    assert.deepEqual(harness.views[0].readerFontCalls, [
        'times-new-roman',
        'system-serif',
    ]);
    assert.deepEqual(harness.views[1].readerFontCalls, [
        'times-new-roman',
        'system-serif',
    ]);

    presenter.open(44);
    assert.equal(harness.calls[2].readerTheme, 'white');
    assert.equal(harness.calls[2].readerFontWeight, '600');
    presenter.dispose();
    assert.deepEqual(unregisteredObservers, [
        'extensions.mktero.readerFont-observer',
        'extensions.mktero.readerFontSize-observer',
        'extensions.mktero.readerFontWeight-observer',
        'extensions.mktero.readerTheme-observer',
        'extensions.mktero.readerLineHeight-observer',
        'extensions.mktero.readerWidth-observer',
        'extensions.mktero.readerAlignment-observer',
        'extensions.mktero.readerSourcePeek-observer',
    ]);
});

test('keeps typography available for this session when preference writes fail', () => {
    const harness = createViewHarness();
    const errors = [];
    const presenter = createPresenter(createMainWindow(), harness, {
        Prefs: { set(key) { throw new Error(key); } },
        logError: error => errors.push(error.message),
    });
    try {
        presenter.open(42);
        harness.calls[0].onReaderThemeChange('dark');
        harness.calls[0].onReaderFontWeightChange('500');
        presenter.open(43);
        assert.equal(harness.calls[1].readerTheme, 'dark');
        assert.equal(harness.calls[1].readerFontWeight, '500');
        assert.deepEqual(errors, ['extensions.mktero.readerTheme', 'extensions.mktero.readerFontWeight']);
    }
    finally {
        presenter.dispose();
    }
});

test('synchronizes reader typography across Zotero windows and cleans up', () => {
    const firstWindow = createMainWindow({ id: 'first-document' });
    const secondWindow = createMainWindow({ id: 'second-document' });
    let activeWindow = firstWindow;
    const preferenceObservers = new Map();
    const unregisteredObservers = [];
    const harness = createViewHarness();
    const presenter = createPresenter(firstWindow, harness, {
        getMainWindow: () => activeWindow,
        Prefs: {
            get: () => 18,
            registerObserver(key, observer) {
                preferenceObservers.set(key, observer);
                return `multi-window-${key}-observer`;
            },
            unregisterObserver: observer => unregisteredObservers.push(observer),
        },
    });

    const first = presenter.open(42);
    activeWindow = secondWindow;
    const second = presenter.open(43);

    assert.equal(harness.calls[0].document, firstWindow.document);
    assert.equal(harness.calls[1].document, secondWindow.document);
    preferenceObservers.get('extensions.mktero.readerFont')('cambria');
    assert.deepEqual(first.view.readerFontCalls, ['cambria']);
    assert.deepEqual(second.view.readerFontCalls, ['cambria']);
    preferenceObservers.get('extensions.mktero.readerFontSize')(20);
    assert.deepEqual(first.view.readerFontSizeCalls, [20]);
    assert.deepEqual(second.view.readerFontSizeCalls, [20]);
    preferenceObservers.get('extensions.mktero.readerSourcePeek')(false);
    assert.deepEqual(first.view.readerSourcePeekCalls, [false]);
    assert.deepEqual(second.view.readerSourcePeekCalls, [false]);
    preferenceObservers.get('extensions.mktero.readerFontWeight')('500');
    preferenceObservers.get('extensions.mktero.readerTheme')('sepia');
    for (const { view } of [first, second]) {
        assert.deepEqual(view.readerFontWeightCalls, ['500']);
        assert.deepEqual(view.readerThemeCalls, ['sepia']);
    }
    preferenceObservers.get('extensions.mktero.readerLineHeight')('loose');
    assert.deepEqual(first.view.readerLineHeightCalls, ['loose']);
    assert.deepEqual(second.view.readerLineHeightCalls, ['loose']);
    preferenceObservers.get('extensions.mktero.readerWidth')('wide');
    assert.deepEqual(first.view.readerWidthCalls, ['wide']);
    assert.deepEqual(second.view.readerWidthCalls, ['wide']);
    preferenceObservers.get('extensions.mktero.readerAlignment')('justify');
    assert.deepEqual(first.view.readerAlignmentCalls, ['justify']);
    assert.deepEqual(second.view.readerAlignmentCalls, ['justify']);

    presenter.dispose();
    assert.deepEqual(firstWindow.closed, [first.tabID]);
    assert.deepEqual(secondWindow.closed, [second.tabID]);
    assert.deepEqual(unregisteredObservers, [
        'multi-window-extensions.mktero.readerFont-observer',
        'multi-window-extensions.mktero.readerFontSize-observer',
        'multi-window-extensions.mktero.readerFontWeight-observer',
        'multi-window-extensions.mktero.readerTheme-observer',
        'multi-window-extensions.mktero.readerLineHeight-observer',
        'multi-window-extensions.mktero.readerWidth-observer',
        'multi-window-extensions.mktero.readerAlignment-observer',
        'multi-window-extensions.mktero.readerSourcePeek-observer',
    ]);
});

test('keeps code-copy callbacks isolated across windows and closes them', () => {
    const firstWindow = createMainWindow({ id: 'first-document' });
    const secondWindow = createMainWindow({ id: 'second-document' });
    let activeWindow = firstWindow;
    const copied = { first: [], second: [] };
    const harness = createViewHarness();
    const presenter = createPresenter(firstWindow, harness, {
        getMainWindow: () => activeWindow,
    });

    const first = presenter.open(42, {
        onCopyCode: code => copied.first.push(code),
    });
    activeWindow = secondWindow;
    const second = presenter.open(43, {
        onCopyCode: code => copied.second.push(code),
    });

    first.model.onCopyCode('const firstWindow = true;\n');
    second.model.onCopyCode('const secondWindow = true;\n');
    assert.deepEqual(copied, {
        first: ['const firstWindow = true;\n'],
        second: ['const secondWindow = true;\n'],
    });

    presenter.dispose();
    assert.equal(presenter.get(42), null);
    assert.equal(presenter.get(43), null);
    assert.equal(first.view.destroyCalls, 1);
    assert.equal(second.view.destroyCalls, 1);
    assert.deepEqual(firstWindow.closed, [first.tabID]);
    assert.deepEqual(secondWindow.closed, [second.tabID]);
});

// The reader checks its copies only when the tab model carries both clipboard
// hooks, so the presenter has to pass them through on open and on reopen.
test('passes the clipboard hooks that let the reader check its copies', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const reads = [];
    const writes = [];

    const plain = presenter.open(41, { onCopyCode: () => {} });
    assert.equal(plain.model.onReadClipboard, undefined);
    assert.equal(plain.model.onWriteClipboard, undefined);

    const checked = presenter.open(42, {
        onReadClipboard: () => {
            reads.push('first');
            return 'Copied passage';
        },
        onWriteClipboard: text => writes.push(['first', text]),
    });
    assert.equal(checked.model.onReadClipboard(), 'Copied passage');
    checked.model.onWriteClipboard('Copied passage');

    const reopened = presenter.open(42, {
        onReadClipboard: () => {
            reads.push('reopened');
            return 'Copied passage';
        },
        onWriteClipboard: text => writes.push(['reopened', text]),
    });
    assert.equal(reopened.model, checked.model);
    reopened.model.onReadClipboard();
    reopened.model.onWriteClipboard('Copied passage');

    assert.deepEqual(reads, ['first', 'reopened']);
    assert.deepEqual(writes, [
        ['first', 'Copied passage'],
        ['reopened', 'Copied passage'],
    ]);
    presenter.dispose();
});

test('does not create a Zotero tab when the inline view cannot be initialized', () => {
    const mainWindow = createMainWindow();
    const presenter = new MarkdownTabPresenter({
        zotero: { getMainWindow: () => mainWindow },
        rootURI: 'resource://mktero/',
        createView() {
            throw new Error('Shadow DOM unavailable');
        },
    });

    assert.throws(() => presenter.open(42), /Shadow DOM unavailable/);
    assert.equal(mainWindow.added.length, 0);
});

test('rolls back the Zotero tab when mounting the inline view fails', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const originalAdd = mainWindow.Zotero_Tabs.add;
    mainWindow.Zotero_Tabs.add = options => {
        const result = originalAdd(options);
        result.container.appendChild = () => {
            throw new Error('Mount failed');
        };
        return result;
    };
    const presenter = createPresenter(mainWindow, harness);

    assert.throws(() => presenter.open(42), /Mount failed/);
    assert.equal(harness.views[0].destroyCalls, 1);
    assert.deepEqual(mainWindow.closed, ['tab-1']);
});

test('exposes and refreshes the reparse action on the tab model', async () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const calls = [];
    const presenter = createPresenter(mainWindow, harness);
    const first = presenter.open(42, {
        onReparse: () => calls.push('first'),
    });
    const second = presenter.open(42, {
        onReparse: () => calls.push('second'),
    });

    await second.model.onReparse();

    assert.equal(first.model, second.model);
    assert.deepEqual(calls, ['second']);
    assert.equal(second.model.cacheHit, false);
    assert.equal(second.model.cacheKey, null);
});

test('exposes and refreshes document translation actions on the tab model', async () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const calls = [];
    const presenter = createPresenter(mainWindow, harness);
    const first = presenter.open(42, {
        onTranslateDocument: options => calls.push([
            'translate-first',
            options,
        ]),
        onCancelDocumentTranslation: () => calls.push(['cancel-first']),
        onSetTranslationView: view => calls.push(['view-first', view]),
        onSelectTranslationLanguage: language => calls.push([
            'language-first',
            language,
        ]),
    });
    const second = presenter.open(42, {
        onTranslateDocument: options => calls.push([
            'translate-second',
            options,
        ]),
        onCancelDocumentTranslation: () => calls.push(['cancel-second']),
        onSetTranslationView: view => calls.push(['view-second', view]),
        onSelectTranslationLanguage: language => calls.push([
            'language-second',
            language,
        ]),
    });

    second.model.onTranslateDocument({ forceRetranslate: true });
    second.model.onCancelDocumentTranslation();
    second.model.onSetTranslationView('compare');
    second.model.onSelectTranslationLanguage('ja-JP');

    assert.equal(first.model, second.model);
    assert.equal(second.model.translationView, 'original');
    assert.equal(second.model.translationStatus, 'none');
    assert.deepEqual(calls, [
        ['translate-second', { forceRetranslate: true }],
        ['cancel-second'],
        ['view-second', 'compare'],
        ['language-second', 'ja-JP'],
    ]);
});

test('exposes and refreshes selection translation actions on the tab model', async () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const calls = [];
    const presenter = createPresenter(mainWindow, harness);
    const first = presenter.open(42, {
        onTranslateSelection: request => calls.push(['translate-first', request]),
        onCancelSelectionTranslation: () => calls.push(['cancel-first']),
        shouldAutoTranslateSelection: () => false,
        onCopySelectionTranslation: text => calls.push(['copy-first', text]),
    });
    const second = presenter.open(42, {
        onTranslateSelection: request => calls.push(['translate-second', request]),
        onCancelSelectionTranslation: () => calls.push(['cancel-second']),
        shouldAutoTranslateSelection: () => true,
        onCopySelectionTranslation: text => calls.push(['copy-second', text]),
    });

    await second.model.onTranslateSelection({
        text: 'Selected text.',
    });
    second.model.onCancelSelectionTranslation();
    assert.equal(second.model.shouldAutoTranslateSelection(), true);
    await second.model.onCopySelectionTranslation('已翻译文本');

    assert.equal(first.model, second.model);
    assert.deepEqual(calls, [
        ['translate-second', {
            text: 'Selected text.',
        }],
        ['cancel-second'],
        ['copy-second', '已翻译文本'],
    ]);
    presenter.dispose();
});

test('closes another Mktero tab for the same source PDF', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const pdf = presenter.open(42, { sourceItemID: 42 });
    const savedNote = presenter.open(900, { sourceItemID: 42 });

    assert.equal(presenter.get(42), null);
    assert.equal(presenter.get(900).closed, false);
});

test('exposes and refreshes PDF annotation actions on the tab model', async () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const calls = [];
    const presenter = createPresenter(mainWindow, harness);
    const first = presenter.open(42, {
        onChangeAnnotationColor: () => calls.push('stale-color'),
        onUpdateAnnotationComment: () => calls.push('stale-comment'),
        onDeleteAnnotation: () => calls.push('stale-delete'),
        onOpenAnnotationInPDF: () => calls.push('stale-open'),
        onOpenSourceInPDF: () => calls.push('stale-source'),
        onRenderSourcePeek: () => calls.push('stale-peek'),
        onCopySourcedMarkdown: () => calls.push('stale-copy'),
    });
    const second = presenter.open(42, {
        onChangeAnnotationColor: (id, color) => calls.push({ id, color }),
        onUpdateAnnotationComment: (id, comment) => calls.push({ id, comment }),
        onDeleteAnnotation: id => calls.push({ deleted: id }),
        onOpenAnnotationInPDF: id => calls.push({ opened: id }),
        onOpenSourceInPDF: location => calls.push({ source: location }),
        onRenderSourcePeek: location => calls.push({ peek: location }),
        onCopySourcedMarkdown: target => calls.push({ copied: target }),
    });

    await second.model.onChangeAnnotationColor('ANN00001', '#ff6666');
    await second.model.onUpdateAnnotationComment('ANN00001', 'Review this');
    await second.model.onDeleteAnnotation('ANN00001');
    await second.model.onOpenAnnotationInPDF('ANN00001');
    await second.model.onOpenSourceInPDF({
        pageIndex: 2,
        bbox: [100, 200, 900, 300],
    });
    await second.model.onRenderSourcePeek({
        pageIndex: 2,
        bbox: [100, 200, 900, 300],
    });
    await second.model.onCopySourcedMarkdown({
        kind: 'block',
        from: 0,
        to: 16,
    });

    assert.equal(first.model, second.model);
    assert.deepEqual(calls, [
        { id: 'ANN00001', color: '#ff6666' },
        { id: 'ANN00001', comment: 'Review this' },
        { deleted: 'ANN00001' },
        { opened: 'ANN00001' },
        {
            source: {
                pageIndex: 2,
                bbox: [100, 200, 900, 300],
            },
        },
        {
            peek: {
                pageIndex: 2,
                bbox: [100, 200, 900, 300],
            },
        },
        { copied: { kind: 'block', from: 0, to: 16 } },
    ]);
});

test('exposes and refreshes code copy actions on the tab model', async () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const calls = [];
    const presenter = createPresenter(mainWindow, harness);
    const first = presenter.open(42, {
        onCopyCode: () => calls.push('stale-copy'),
    });
    const second = presenter.open(42, {
        onCopyCode: code => calls.push(code),
    });

    await second.model.onCopyCode('const answer = 42;\n');

    assert.equal(first.model, second.model);
    assert.deepEqual(calls, ['const answer = 42;\n']);
});

test('exposes and refreshes local Markdown annotation actions', async () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const calls = [];
    const presenter = createPresenter(mainWindow, harness);
    const first = presenter.open(42, {
        onCreateMarkdownAnnotation: () => calls.push('stale-create'),
        onUpdateMarkdownAnnotation: () => calls.push('stale-update'),
        onDeleteMarkdownAnnotation: () => calls.push('stale-delete'),
        onRetryMarkdownAnnotationSynchronization: () => (
            calls.push('stale-retry')
        ),
    });
    const second = presenter.open(42, {
        onCreateMarkdownAnnotation: draft => calls.push({ draft }),
        onUpdateMarkdownAnnotation: (id, changes) => calls.push({ id, changes }),
        onDeleteMarkdownAnnotation: id => calls.push({ deleted: id }),
        onRetryMarkdownAnnotationSynchronization: id => (
            calls.push({ retried: id })
        ),
    });
    const draft = { text: 'Selected', ranges: [{ from: 0, to: 8 }] };

    await second.model.onCreateMarkdownAnnotation(draft);
    await second.model.onUpdateMarkdownAnnotation(
        'mktero-local-1',
        { comment: 'Review this' }
    );
    await second.model.onDeleteMarkdownAnnotation('mktero-local-1');
    await second.model.onRetryMarkdownAnnotationSynchronization(
        'mktero-local-2'
    );

    assert.equal(first.model, second.model);
    assert.deepEqual(calls, [
        { draft },
        { id: 'mktero-local-1', changes: { comment: 'Review this' } },
        { deleted: 'mktero-local-1' },
        { retried: 'mktero-local-2' },
    ]);
});

test('exposes a synchronous annotation ID lookup returning parts or null on creation', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const parts = ['ANN00001', 'ANN00002'];
    const calls = [];
    const onGetSynchronizedAnnotationIDs = annotationID => {
        calls.push(annotationID);
        return annotationID === 'mktero-local-1' ? parts : null;
    };
    try {
        const presentation = presenter.open(42, {
            onGetSynchronizedAnnotationIDs,
        });

        assert.equal(presentation.created, true);
        assert.equal(
            harness.calls[0].model.onGetSynchronizedAnnotationIDs,
            onGetSynchronizedAnnotationIDs
        );
        assert.equal(
            presentation.model.onGetSynchronizedAnnotationIDs('mktero-local-1'),
            parts
        );
        assert.equal(
            presentation.model.onGetSynchronizedAnnotationIDs('mktero-local-2'),
            null
        );
        assert.deepEqual(calls, ['mktero-local-1', 'mktero-local-2']);
        assert.equal(presenter.open(43).model.onGetSynchronizedAnnotationIDs, undefined);
    }
    finally {
        presenter.dispose();
    }
});

test('refreshes the synchronous annotation ID lookup when reusing a reader', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const firstParts = ['ANN00001'];
    const secondParts = ['ANN00002', 'ANN00003'];
    try {
        const first = presenter.open(42, {
            onGetSynchronizedAnnotationIDs: () => firstParts,
        });
        assert.equal(
            first.model.onGetSynchronizedAnnotationIDs('mktero-local-1'),
            firstParts
        );

        const updatedLookup = annotationID => (
            annotationID === 'mktero-local-2' ? secondParts : null
        );
        const second = presenter.open(42, {
            onGetSynchronizedAnnotationIDs: updatedLookup,
        });

        assert.equal(second.created, false);
        assert.equal(first.model, second.model);
        assert.equal(harness.views.length, 1);
        assert.equal(first.model.onGetSynchronizedAnnotationIDs, updatedLookup);
        assert.equal(
            harness.calls[0].model.onGetSynchronizedAnnotationIDs('mktero-local-2'),
            secondParts
        );
        assert.equal(
            second.model.onGetSynchronizedAnnotationIDs('mktero-local-1'),
            null
        );

        presenter.open(42);
        assert.equal(first.model.onGetSynchronizedAnnotationIDs, updatedLookup);
        presenter.open(42, { onGetSynchronizedAnnotationIDs: null });
        assert.equal(first.model.onGetSynchronizedAnnotationIDs, null);
    }
    finally {
        presenter.dispose();
    }
});

test('removes stale Mktero tabs before Zotero restores the previous session', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const state = {
        windows: [{
            type: 'pane',
            tabs: [
                { type: 'library', data: {} },
                { type: 'mktero', data: { mkteroItemID: 42 } },
                { type: 'reader', data: { itemID: 42 } },
            ],
        }],
    };

    createPresenter(mainWindow, harness, { Session: { state } });

    assert.deepEqual(state.windows[0].tabs.map(tab => tab.type), ['library', 'reader']);
});

test('updates, destroys, and closes the owned Markdown tab', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    let closeCalls = 0;
    const presenter = createPresenter(mainWindow, harness);
    const presentation = presenter.open(42, {
        onClose: () => closeCalls++,
    });

    presenter.update(presentation, {
        title: 'Example Paper',
        status: 'ready',
        markdown: '# Example Paper',
    });
    presenter.closeAll();

    assert.equal(presentation.model.status, 'ready');
    assert.equal(presentation.model.markdown, '# Example Paper');
    assert.deepEqual(mainWindow.renamed, [{
        tabID: presentation.tabID,
        title: 'Example Paper',
    }]);
    assert.equal(presentation.view.destroyCalls, 1);
    assert.equal(closeCalls, 1);
    assert.deepEqual(mainWindow.closed, [presentation.tabID]);
});

test('reports a user close reason once', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const closeReasons = [];
    const presenter = createPresenter(mainWindow, harness);
    presenter.open(42, {
        onClose: ({ reason }) => closeReasons.push(reason),
    });

    mainWindow.added[0].options.onClose();
    mainWindow.added[0].options.onClose();

    assert.equal(presenter.get(42), null);
    assert.deepEqual(closeReasons, ['user']);
});

test('classifies replacement and shutdown closes separately', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const closeReasons = [];
    const presenter = createPresenter(mainWindow, harness);

    presenter.open(42, {
        sourceItemID: 42,
        onClose: ({ reason }) => closeReasons.push(['pdf', reason]),
    });
    presenter.open(900, {
        sourceItemID: 42,
        onClose: ({ reason }) => closeReasons.push(['note', reason]),
    });
    presenter.dispose();

    assert.deepEqual(closeReasons, [
        ['pdf', 'replacement'],
        ['note', 'shutdown'],
    ]);
});

test('cancels only the owned translation requests on close and all on dispose', async () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const tracker = new TranslationRequestTracker({
        createAbortController: () => new AbortController(),
    });
    const operations = [];
    const start = documentID => {
        let finish;
        const operation = {};
        operation.promise = tracker.run(documentID, 'paragraph-1', signal => {
            operation.signal = signal;
            return new Promise(resolve => { finish = resolve; });
        });
        operation.finish = finish;
        operations.push(operation);
    };
    presenter.open(42, {
        onClose: () => tracker.cancelDocument(42),
    });
    presenter.open(84, {
        onClose: () => tracker.cancelDocument(84),
    });
    start(42);
    start(84);

    mainWindow.added[0].options.onClose();

    assert.equal(operations[0].signal.aborted, true);
    assert.equal(operations[1].signal.aborted, false);

    presenter.dispose();

    assert.equal(operations[1].signal.aborted, true);
    for (const operation of operations) operation.finish();
    await Promise.all(operations.map(operation => operation.promise));
});

test('ignores conversion updates after the Markdown tab is closed', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const presentation = presenter.open(42);

    mainWindow.added[0].options.onClose();
    presenter.update(presentation, {
        title: 'Late Result',
        status: 'ready',
        markdown: '# Late Result',
    });

    assert.equal(presentation.model.status, 'loading');
    assert.equal(presentation.model.markdown, '');
    assert.deepEqual(mainWindow.renamed, []);
    assert.equal(presentation.view.renderCalls.length, 1);
});

test('localizes new loading tabs from the Zotero locale', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const localization = createLocalization({ zoteroLocale: 'zh-CN' });
    const presenter = new MarkdownTabPresenter({
        zotero: { getMainWindow: () => mainWindow },
        rootURI: 'resource://mktero/',
        createView: harness.createView.bind(harness),
        localization,
    });

    const presentation = presenter.open(42);
    assert.equal(mainWindow.added[0].options.title, '正在转换 PDF…');
    assert.equal(harness.calls[0].localization, localization);

    assert.equal(presentation.view.renderCalls.length, 1);
});

test('hints the history chord of the platform it runs on', () => {
    const mac = createPresenter(createMainWindow(), createViewHarness(), {
        isMac: true,
    });
    const other = createPresenter(createMainWindow(), createViewHarness(), {
        isMac: false,
    });

    assert.deepEqual(mac.navigationShortcuts, {
        back: '⌘[',
        forward: '⌘]',
    });
    assert.deepEqual(other.navigationShortcuts, {
        back: 'Alt+←',
        forward: 'Alt+→',
    });
});

test('opens a new tab when the window that held the document has closed', () => {
    const firstWindow = createMainWindow({ id: 'first-document' });
    const secondWindow = createMainWindow({ id: 'second-document' });
    let activeWindow = firstWindow;
    const harness = createViewHarness();
    const reasons = [];
    const presenter = createPresenter(firstWindow, harness, {
        getMainWindow: () => activeWindow,
    });

    const first = presenter.open(42, {
        onClose: ({ reason }) => reasons.push(reason),
    });
    // macOS keeps Zotero running after its main window closes. If that
    // window's teardown never reached the tab, the document is still known.
    firstWindow.closed = true;
    activeWindow = secondWindow;
    const reopened = presenter.open(42, {
        onClose: ({ reason }) => reasons.push(reason),
    });

    assert.equal(reopened.created, true);
    assert.equal(first.view.destroyCalls, 1);
    assert.deepEqual(reasons, ['user']);
    assert.equal(secondWindow.added.length, 1);
    assert.equal(harness.calls[1].document, secondWindow.document);
    assert.equal(presenter.get(42).view, reopened.view);
});

test('releases the documents of a closing window without calling its tabs', () => {
    const firstWindow = createMainWindow({ id: 'first-document' });
    const secondWindow = createMainWindow({ id: 'second-document' });
    let activeWindow = firstWindow;
    const harness = createViewHarness();
    const reasons = [];
    const presenter = createPresenter(firstWindow, harness, {
        getMainWindow: () => activeWindow,
    });
    const onClose = itemID => ({ reason }) => reasons.push([itemID, reason]);

    const kept = presenter.open(42, { onClose: onClose(42) });
    const closedByZotero = presenter.open(44, { onClose: onClose(44) });
    activeWindow = secondWindow;
    const other = presenter.open(43, { onClose: onClose(43) });
    firstWindow.Zotero_Tabs.close(closedByZotero.tabID);
    firstWindow.closed.length = 0;

    presenter.closeForWindow(firstWindow);
    presenter.closeForWindow(firstWindow);

    assert.deepEqual(reasons, [[44, 'user'], [42, 'user']]);
    assert.equal(kept.view.destroyCalls, 1);
    assert.equal(closedByZotero.view.destroyCalls, 1);
    assert.equal(presenter.get(42), null);
    assert.equal(presenter.get(44), null);
    assert.deepEqual(firstWindow.closed, []);
    assert.equal(presenter.get(43).view, other.view);
    assert.equal(other.view.destroyCalls, 0);
});

test('forgets and reports a closed document when its view fails to destroy', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const reasons = [];
    const errors = [];
    const presenter = createPresenter(mainWindow, harness, {
        logError: error => errors.push(error.message),
    });

    const first = presenter.open(42, {
        onClose: ({ reason }) => reasons.push(reason),
    });
    first.view.destroy = () => {
        throw new Error('NS_ERROR_NOT_INITIALIZED');
    };
    assert.doesNotThrow(() => mainWindow.Zotero_Tabs.close(first.tabID));

    assert.equal(presenter.get(42), null);
    assert.deepEqual(reasons, ['user']);
    assert.deepEqual(errors, ['NS_ERROR_NOT_INITIALIZED']);
    assert.equal(presenter.open(42).created, true);
});

test('opens a new tab when Zotero no longer knows the document tab', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const reasons = [];
    const errors = [];
    const presenter = createPresenter(mainWindow, harness, {
        logError: error => errors.push(error.message),
    });

    const first = presenter.open(42, {
        onClose: ({ reason }) => reasons.push(reason),
    });
    mainWindow.Zotero_Tabs.select = () => {
        // Zotero_Tabs.select reads the type of the tab it looked up.
        throw new TypeError("Cannot read properties of undefined (reading 'type')");
    };
    const reopened = presenter.open(42, {
        onClose: ({ reason }) => reasons.push(reason),
    });

    assert.equal(reopened.created, true);
    assert.equal(first.view.destroyCalls, 1);
    assert.deepEqual(reasons, ['user']);
    assert.equal(errors.length, 1);
    assert.equal(mainWindow.added.length, 2);
});

test('releases a document whose tab Zotero closed without reporting it', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const reasons = [];
    const errors = [];
    const presenter = createPresenter(mainWindow, harness, {
        logError: error => errors.push(error.message),
    });
    presenter.open(42, {
        sourceItemID: 42,
        onClose: ({ reason }) => reasons.push(['pdf', reason]),
    });
    presenter.open(43, {
        onClose: ({ reason }) => reasons.push(['other', reason]),
    });
    let closeCalls = 0;
    mainWindow.Zotero_Tabs.close = () => {
        closeCalls++;
        if (closeCalls === 2) throw new Error('Tab bar is gone');
    };

    presenter.open(900, {
        sourceItemID: 42,
        onClose: ({ reason }) => reasons.push(['note', reason]),
    });
    assert.doesNotThrow(() => presenter.dispose());

    assert.deepEqual(reasons, [
        ['pdf', 'replacement'],
        ['other', 'shutdown'],
        ['note', 'shutdown'],
    ]);
    assert.deepEqual(errors, ['Tab bar is gone']);
    assert.deepEqual(harness.views.map(view => view.destroyCalls), [1, 1, 1]);
    assert.equal(presenter.list().length, 0);
});

test('opens the reader with the saved panel layout and writes layout changes', () => {
    const stored = new Map([
        ['extensions.mktero.readerOutlineVisible', false],
        ['extensions.mktero.readerOutlineWidth', 190],
        ['extensions.mktero.readerOutlineSegment', 'annotations'],
        ['extensions.mktero.readerNotesVisible', true],
        ['extensions.mktero.readerNotesWidth', 240],
    ]);
    const writes = [];
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness, {
        Prefs: {
            get: key => stored.get(key),
            set(key, value, global) {
                writes.push({ key, value, global });
                stored.set(key, value);
            },
        },
    });

    presenter.open(42);

    assert.deepEqual(harness.calls[0].panelLayout, {
        outline: { visible: false, width: 190 },
        notes: { visible: true, width: 240 },
        outlineSegment: 'annotations',
    });
    const returned = harness.calls[0].onPanelLayoutChange({
        notes: { visible: false },
        outlineSegment: 'figures',
    });
    assert.deepEqual(writes, [
        {
            key: 'extensions.mktero.readerNotesVisible',
            value: false,
            global: true,
        },
        {
            key: 'extensions.mktero.readerOutlineSegment',
            value: 'figures',
            global: true,
        },
    ]);
    assert.deepEqual(returned, {
        outline: { visible: false, width: 190 },
        notes: { visible: false, width: 240 },
        outlineSegment: 'figures',
    });
    presenter.dispose();
});

test('puts the notes bridge on a new Markdown tab model', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const notes = { async list() { return { status: 'unavailable' }; } };

    const presentation = presenter.open(42, { zoteroNotes: notes });

    assert.equal(presentation.model.zoteroNotes, notes);
    assert.equal(harness.views[0].renderCalls[0].zoteroNotes, notes);
    presenter.dispose();
});

test('does not replace an existing notes bridge when the tab is opened again', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const first = { id: 'first', async list() {} };
    const second = { id: 'second', async list() {} };
    const presentation = presenter.open(42, { zoteroNotes: first });

    const again = presenter.open(42, { zoteroNotes: second });
    presenter.open(42, { zoteroNotes: null });

    assert.equal(again.created, false);
    assert.equal(again.model, presentation.model);
    assert.equal(presentation.model.zoteroNotes, first);
    assert.equal(harness.views[0].renderCalls.length, 1);
    assert.equal(harness.calls.length, 1);
    presenter.dispose();
});

test('fills in a notes bridge when the open tab does not have one yet', () => {
    const mainWindow = createMainWindow();
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness);
    const notes = { id: 'filled', async list() {} };
    const presentation = presenter.open(42);

    assert.equal(presentation.model.zoteroNotes, null);
    presenter.open(42, { zoteroNotes: notes });

    assert.equal(presentation.model.zoteroNotes, notes);
    assert.equal(harness.views[0].renderCalls.length, 2);
    assert.equal(harness.views[0].renderCalls[1].zoteroNotes, notes);
    presenter.dispose();
});

test('shows the context pane only after a Mktero source has been bound and clears it on dispose', () => {
    assert.equal(MKTERO_TAB_SELECTED_ATTRIBUTE, 'mktero-tab-selected');
    const { document } = parseHTML('<html><body></body></html>');
    const mainWindow = createMainWindow(document);
    mainWindow.Zotero_Tabs.selectedType = 'library';
    const registrations = [];
    const unregistered = [];
    const harness = createViewHarness();
    const presenter = createPresenter(mainWindow, harness, {
        Notifier: {
            registerObserver(observer, types, id) {
                registrations.push({ observer, types, id });
                return 'tab-notifier';
            },
            unregisterObserver(id) {
                unregistered.push(id);
            },
        },
    });

    presenter.open(42);
    presenter.open(43);

    const style = document.getElementById('mktero-context-pane-style');
    assert.ok(style);
    assert.equal(style.parentNode, document.documentElement);
    assert.equal(document.querySelectorAll('#mktero-context-pane-style').length, 1);
    assert.match(style.textContent, /mktero-tab-selected/);
    assert.match(style.textContent, /#zotero-context-pane/);
    assert.match(style.textContent, /display:\s*none/);
    assert.equal(
        document.documentElement.hasAttribute('mktero-tab-selected'),
        false
    );
    assert.equal(registrations.length, 1);
    assert.deepEqual(registrations[0].types, ['tab']);
    assert.equal(registrations[0].id, 'mktero-context-pane');

    mainWindow.Zotero_Tabs.selectedType = 'mktero';
    mainWindow.Zotero_Tabs.selectedID = 'tab-1';
    registrations[0].observer.notify('modify', 'tab');
    assert.equal(
        document.documentElement.hasAttribute('mktero-tab-selected'),
        false
    );
    registrations[0].observer.notify('select', 'tab', ['tab-1']);
    assert.equal(
        document.documentElement.hasAttribute('mktero-tab-selected'),
        true
    );

    mainWindow.Zotero_Tabs.selectedType = 'reader';
    mainWindow.added[0].container.onTabSelectionChanged(false);
    assert.equal(
        document.documentElement.hasAttribute('mktero-tab-selected'),
        false
    );
    mainWindow.Zotero_Tabs.selectedType = 'mktero';
    mainWindow.added[0].container.onTabSelectionChanged(true);
    assert.equal(
        document.documentElement.hasAttribute('mktero-tab-selected'),
        true
    );

    presenter.dispose();

    assert.deepEqual(unregistered, ['tab-notifier']);
    assert.equal(document.getElementById('mktero-context-pane-style'), null);
    assert.equal(
        document.documentElement.hasAttribute('mktero-tab-selected'),
        false
    );
});

test('only the current tab callback handles a scoped request', t => {
    const presenter = createPresenter(createMainWindow(), createViewHarness());
    t.after(() => presenter.dispose());
    const first = presenter.open(42, { onTranslateRange: assert.fail });
    const second = presenter.open(42, { onTranslateRange: () => 'current' });
    assert.equal(first.model, second.model);
    assert.equal(second.model.onTranslateRange(), 'current');
});
