import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    access,
    mkdir,
    mkdtemp,
    readFile,
    readdir,
    rename,
    rm,
    stat,
    writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { EditorView } from '@codemirror/view';
import { pdfjsBuiltinPolyfillPlugin } from '../scripts/pdfjs-builtin-polyfill.mjs';
import {
    MarkdownCache,
    createMinerUCacheKey,
    createZoteroMarkdownCache,
    sha256Hex,
} from '../src/cache/markdown-cache.js';
import {
    MarkdownTranslationService,
    TRANSLATION_PROFILE_ID,
    TRANSLATION_PROMPT_VERSION,
} from '../src/ai/markdown-translation-service.js';
import { getAISettings } from '../src/config/ai-preferences.js';

test('owns citation graph requests across refresh, window unload, and shutdown', {
    timeout: 15_000,
}, async t => {
    const previousGlobals = captureGlobals([
        'Zotero',
        'IOUtils',
        'PathUtils',
        'fetch',
        'startup',
        'shutdown',
        'onMainWindowUnload',
        'Services',
        '__MKTERO_MARKDOWN_STYLES__',
        '__MKTERO_CITATION_GRAPH_STYLES__',
    ]);
    const profilePath = await mkdtemp(path.join(
        os.tmpdir(),
        'mktero-citation-bootstrap-'
    ));
    const pdfPath = path.join(profilePath, 'paper.pdf');
    const pdfData = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
    await writeFile(pdfPath, pdfData);
    const ioUtils = createNodeIOUtils();
    const pathUtils = {
        join: path.join,
        parent: path.dirname,
        filename: path.basename,
        tempDir: path.join(profilePath, 'tmp'),
    };
    const errors = [];
    const requests = [];
    const referenceSignals = [];
    const referenceNotifier = createZoteroNotifier();
    let toolbarHandler;
    const mainWindow = createMainWindow(AbortController, []);
    const otherWindow = createMainWindow(AbortController, []);
    let activeWindow = mainWindow;
    let graphDraws = 0;
    const graphContext = createCanvasContext();
    graphContext.clearRect = () => { graphDraws++; };
    mainWindow.document.defaultView.HTMLCanvasElement.prototype.getContext
        = () => graphContext;
    const parent = {
        id: 7,
        key: 'LOCAL-ITEM-KEY',
        libraryID: 1,
        deleted: false,
        isRegularItem: () => true,
        getField(name) {
            if (name === 'DOI') return '10.1000/library-paper';
            if (name === 'title') return 'Library paper';
            if (name === 'date') return '2026';
            return '';
        },
        getDisplayTitle: () => 'Library paper',
        getAttachments: () => [42],
    };
    const attachment = {
        id: 42,
        key: 'PDFKEY42',
        libraryID: 1,
        parentItem: parent,
        attachmentFilename: 'paper.pdf',
        isPDFAttachment: () => true,
        getDisplayTitle: () => 'Library paper',
        getFilePathAsync: async () => pdfPath,
        getAnnotations: () => [],
    };
    const items = new Map([[7, parent], [42, attachment]]);
    const preferences = new Map([
        ['extensions.mktero.semanticScholarApiKey', 'semantic-secret'],
        ['extensions.mktero.openAlexApiKey', 'openalex-secret'],
        ['extensions.mktero.openCitationsAccessToken', 'open-citations-secret'],
        ['extensions.mktero.cacheEnabled', true],
        // A signed-in account, so a hosted read really resolves a target first.
        // The access token is unexpired, so the resolve reaches fetch instead of
        // stopping at sign-in; the transport below decides the outcome.
        ['extensions.mktero.accountEmail', 'reader@example.com'],
        ['extensions.mktero.accountAccessToken', 'test-access-token'],
        ['extensions.mktero.accountRefreshToken', 'test-refresh-token'],
        ['extensions.mktero.accountAccessExpiresAtMs', String(Date.now() + 3600_000)],
    ]);
    const zotero = {
        version: '9.0.6',
        locale: 'en-US',
        uiReadyPromise: Promise.resolve(),
        Profile: { dir: profilePath },
        Session: { state: { windows: [] } },
        Prefs: { get: key => preferences.get(key) ?? '' },
        Search: class Search {
            addCondition() {}
            async search() { return [7]; }
        },
        Items: {
            getAsync: async value => Array.isArray(value)
                ? value.map(id => items.get(id)).filter(Boolean)
                : items.get(value) || null,
            loadDataTypes: async () => {},
        },
        Libraries: {
            get: () => ({ name: 'My Library' }),
            userLibraryID: 1,
            getAll: () => [{
                libraryID: 1,
                name: 'My Library',
                libraryType: 'user',
                editable: true,
                filesEditable: true,
            }],
        },
        Notifier: referenceNotifier,
        PreferencePanes: {
            register: async options => options.id,
            unregister() {},
        },
        Reader: {
            registerEventListener(_type, handler) {
                toolbarHandler = handler;
            },
            open: async () => {},
        },
        getMainWindow: () => activeWindow,
        debug() {},
        logError(error) { errors.push(error); },
    };
    globalThis.Zotero = zotero;
    globalThis.IOUtils = ioUtils;
    globalThis.PathUtils = pathUtils;
    globalThis.Services = { obs: createObserverService() };
    globalThis.__MKTERO_MARKDOWN_STYLES__ = readFileSync(
        new URL('../ui/markdown.css', import.meta.url),
        'utf8'
    );
    globalThis.__MKTERO_CITATION_GRAPH_STYLES__ = readFileSync(
        new URL('../ui/citation-graph.css', import.meta.url),
        'utf8'
    );
    globalThis.fetch = async (url, options = {}) => {
        requests.push({ url: String(url), options });
        if (isCitationProviderURL(url)) {
            referenceSignals.push(options.signal);
            return new Promise((_, reject) => {
                const abort = () => reject(
                    options.signal.reason
                    || new DOMException('Aborted', 'AbortError')
                );
                if (options.signal.aborted) abort();
                else options.signal.addEventListener('abort', abort, { once: true });
            });
        }
        throw new Error('Unexpected citation transport');
    };

    t.after(async () => {
        globalThis.shutdown?.();
        mainWindow.document.defaultView.close();
        otherWindow.document.defaultView.close();
        restoreGlobals(previousGlobals);
        await rm(profilePath, { recursive: true, force: true });
    });

    const cacheKey = await createMinerUCacheKey(pdfData);
    await createZoteroMarkdownCache({
        zotero,
        ioUtils,
        pathUtils,
    }).put(cacheKey, {
        markdown: '# Library paper\n\nCached markdown.',
        assets: [],
        sourceMap: [],
        extractedPages: 1,
        totalPages: 1,
    });
    await import('../src/bootstrap.js?citation-graph-lifecycle-regression');
    await globalThis.startup({
        id: 'mktero@tenglvjun.github.io',
        rootURI: 'resource://mktero/',
    });
    assert.equal(referenceNotifier.count(), 1);
    referenceNotifier.notify(null, 'item');
    assert.equal(referenceNotifier.notifications, 1);
    const toolbarButtons = [];
    toolbarHandler({
        reader: { type: 'pdf', itemID: 42 },
        doc: createToolbarDocument(),
        append: button => toolbarButtons.push(button),
    });

    assert.equal(toolbarButtons.length, 1);
    toolbarButtons[0].click();
    const markdownRoot = await waitFor(() => mainWindow.tabRoot('tab-1'));
    // Attach the fake tab to its document so JSDOM can compute its palette.
    mainWindow.document.body.appendChild(markdownRoot);
    const markdownShadow = markdownRoot.shadowRoot;
    const graphButton = await waitFor(() => {
        const button = markdownShadow.querySelector('#mktero-citation-graph');
        return button && !button.hidden && !button.disabled ? button : null;
    });
    const reader = markdownShadow.querySelector('.mktero-tab-view');
    reader.style.setProperty('--accent', '#a9ceff');
    markdownShadow.querySelector('[data-reader-theme="dark"]').click();
    graphButton.click();
    // Focus can change while the bibliographic parent is being resolved.
    activeWindow = otherWindow;
    const firstHost = await waitFor(() => mainWindow.document.querySelector(
        '.mktero-citation-graph-modal-host'
    ));
    assert.equal(otherWindow.document.querySelector('.mktero-citation-graph-modal-host'), null);
    activeWindow = mainWindow;
    const firstShadow = firstHost.shadowRoot
        .querySelector('.citation-graph-host').shadowRoot;
    assert.equal(firstHost.style.colorScheme, 'dark');
    assert.equal(firstHost.style.getPropertyValue('--mktero-reader-accent'), '#a9ceff');
    assert.match(
        firstShadow.querySelector('.citation-graph-title').textContent,
        /My Library/
    );
    await waitFor(() => referenceSignals.length >= 3);
    const firstSignals = referenceSignals.slice(0, 3);

    const drawsBeforeThemeChange = graphDraws;
    reader.style.setProperty('--accent', '#2a526c');
    markdownShadow.querySelector('[data-reader-theme="sepia"]').click();
    assert.equal(firstHost.style.colorScheme, 'light');
    assert.equal(firstHost.style.getPropertyValue('--mktero-reader-accent'), '#2a526c');
    assert.ok(graphDraws > drawsBeforeThemeChange);
    assert.ok(firstSignals.every(signal => !signal.aborted));

    firstShadow.querySelector('[data-action="refresh"]').dispatchEvent(
        new mainWindow.document.defaultView.Event('click', { bubbles: true })
    );
    await waitFor(() => firstSignals.every(signal => signal.aborted));
    await waitFor(() => referenceSignals.length >= 6);
    const secondSignals = referenceSignals.slice(3, 6);

    globalThis.onMainWindowUnload({ window: mainWindow });
    await waitFor(() => secondSignals.every(signal => signal.aborted));
    assert.equal(
        mainWindow.document.querySelector('.mktero-citation-graph-modal-host'),
        null
    );

    // The unloaded window's Markdown tab is released with it, so the graph is
    // opened again from the new tab of the next window.
    toolbarButtons[0].click();
    const reopenedRoot = await waitFor(() => mainWindow.tabRoot('tab-2'));
    const reopenedGraphButton = await waitFor(() => {
        const button = reopenedRoot.shadowRoot
            .querySelector('#mktero-citation-graph');
        return button && !button.hidden && !button.disabled ? button : null;
    });
    reopenedGraphButton.click();
    await waitFor(() => mainWindow.document.querySelector(
        '.mktero-citation-graph-modal-host'
    ));
    await waitFor(() => referenceSignals.length >= 9);
    const shutdownSignals = referenceSignals.slice(6, 9);
    globalThis.shutdown();
    await waitFor(() => shutdownSignals.every(signal => signal.aborted));
    assert.equal(referenceNotifier.count(), 0);
    assert.equal(
        mainWindow.document.querySelector('.mktero-citation-graph-modal-host'),
        null
    );

    const requestsByProvider = Object.groupBy(requests, request => (
        citationProviderID(request.url)
    ));
    assert.equal(requestsByProvider['semantic-scholar'].length, 3);
    assert.equal(requestsByProvider['open-citations'].length, 3);
    assert.equal(requestsByProvider.openalex.length, 3);
    assert.ok(requests.every(request => (
        !request.url.includes('LOCAL-ITEM-KEY')
        && !request.url.includes('libraryID')
        && !request.url.includes('Library%20paper')
        && !String(request.options.body || '').includes('LOCAL-ITEM-KEY')
    )));
    assert.ok(requestsByProvider['semantic-scholar'].every(request => (
        !request.options.headers['x-api-key']
    )));
    assert.ok(requestsByProvider['open-citations'].every(request => (
        !request.options.headers.authorization
    )));
    assert.ok(requestsByProvider.openalex.every(request => (
        !new URL(request.url).searchParams.has('api_key')
    )));
    assert.ok(errors.every(error => (
        !String(error?.message || error).includes('semantic-secret')
        && !String(error?.message || error).includes('openalex-secret')
        && !String(error?.message || error).includes('open-citations-secret')
    )));
});

test('aborts live AI SDK requests across bootstrap translation lifecycles', {
    timeout: 15_000,
}, async t => {
    const previousGlobals = captureGlobals([
        'Zotero',
        'IOUtils',
        'PathUtils',
        'fetch',
        'startup',
        'shutdown',
        'Services',
        '__MKTERO_MARKDOWN_STYLES__',
    ]);
    const profilePath = await mkdtemp(path.join(
        os.tmpdir(),
        'mktero-translation-bootstrap-'
    ));
    const pdfPath = path.join(profilePath, 'paper.pdf');
    const pdfData = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
    await writeFile(pdfPath, pdfData);
    const ioUtils = createNodeIOUtils();
    const pathUtils = {
        join: path.join,
        parent: path.dirname,
        filename: path.basename,
        tempDir: path.join(profilePath, 'tmp'),
    };
    const chatSignals = [];
    const errors = [];
    let toolbarHandler;
    const mainWindow = createMainWindow(AbortController, []);
    const item = {
        id: 42,
        key: 'PDFKEY42',
        libraryID: 1,
        attachmentFilename: 'paper.pdf',
        parentItem: null,
        isPDFAttachment: () => true,
        getDisplayTitle: () => 'Paper',
        getFilePathAsync: async () => pdfPath,
        getAnnotations: () => [],
    };
    const preferences = new Map([
        ['extensions.mktero.cacheEnabled', true],
        // A signed-in account, so a hosted read really resolves a target first.
        // The access token is unexpired, so the resolve reaches fetch instead of
        // stopping at sign-in; the transport below decides the outcome.
        ['extensions.mktero.accountEmail', 'reader@example.com'],
        ['extensions.mktero.accountAccessToken', 'test-access-token'],
        ['extensions.mktero.accountRefreshToken', 'test-refresh-token'],
        ['extensions.mktero.accountAccessExpiresAtMs', String(Date.now() + 3600_000)],
        ['extensions.mktero.aiProvider', 'custom'],
        ['extensions.mktero.aiProtocol', 'openai-chat-completions'],
        ['extensions.mktero.aiApiBase', 'https://ai.example.com/v1'],
        ['extensions.mktero.aiApiKey', 'test-token'],
        ['extensions.mktero.aiModel', 'test-chat'],
        ['extensions.mktero.aiTargetLanguage', 'zh-CN'],
        ['extensions.mktero.aiRequestTimeoutMs', 120_000],
        ['extensions.mktero.aiMaxOutputTokens', 2_048],
    ]);
    const observerService = createObserverService();
    globalThis.Zotero = {
        version: '9.0.6',
        locale: 'en-US',
        uiReadyPromise: Promise.resolve(),
        Profile: { dir: profilePath },
        Session: { state: { windows: [] } },
        Prefs: { get: key => preferences.get(key) ?? '' },
        Items: {
            get: () => item,
            getAsync: async () => item,
            loadDataTypes: async () => {},
        },
        PreferencePanes: {
            register: async options => options.id,
            unregister() {},
        },
        Reader: {
            registerEventListener(_type, handler) {
                toolbarHandler = handler;
            },
        },
        getMainWindow: () => mainWindow,
        debug() {},
        logError(error) { errors.push(error); },
    };
    globalThis.IOUtils = ioUtils;
    globalThis.PathUtils = pathUtils;
    globalThis.Services = { obs: observerService };
    globalThis.__MKTERO_MARKDOWN_STYLES__ = readFileSync(
        new URL('../ui/markdown.css', import.meta.url),
        'utf8'
    );
    globalThis.fetch = async (url, { signal } = {}) => {
        if (!String(url).endsWith('/chat/completions')) {
            throw new Error('offline MinerU test transport');
        }
        chatSignals.push(signal);
        return new Promise((_, reject) => {
            const abort = () => {
                const error = signal.reason || new Error('aborted');
                if (!error.name) error.name = 'AbortError';
                reject(error);
            };
            if (signal.aborted) abort();
            else signal.addEventListener('abort', abort, { once: true });
        });
    };

    t.after(async () => {
        globalThis.shutdown?.();
        mainWindow.document.defaultView.close();
        restoreGlobals(previousGlobals);
        await rm(profilePath, { recursive: true, force: true });
    });

    const cacheKey = await createMinerUCacheKey(pdfData);
    await createZoteroMarkdownCache({
        zotero: globalThis.Zotero,
        ioUtils,
        pathUtils,
    }).put(cacheKey, {
        markdown: '# Paper\n\nTranslate this paragraph.',
        assets: [],
        sourceMap: [],
        extractedPages: 1,
        totalPages: 1,
    });
    await import('../src/bootstrap.js?translation-lifecycle-regression');
    await globalThis.startup({
        id: 'mktero@tenglvjun.github.io',
        rootURI: 'resource://mktero/',
    });
    const toolbarButtons = [];
    toolbarHandler({
        reader: { type: 'pdf', itemID: 42 },
        doc: createToolbarDocument(),
        append: button => toolbarButtons.push(button),
    });

    toolbarButtons[0].click();
    let root = await waitFor(() => mainWindow.tabRoot('tab-1'));
    let shadow = root.shadowRoot;
    await waitFor(() => !shadow.querySelector(
        '#mktero-translate-document'
    )?.disabled);

    startTranslation(shadow);
    const exitSignal = await waitFor(() => chatSignals[0]);
    shadow.querySelector('#mktero-translate-document').click();
    await waitFor(() => exitSignal.aborted);
    await waitFor(() => shadow.querySelector(
        '#mktero-translate-document'
    )?.getAttribute('aria-busy') === 'false');

    startTranslation(shadow);
    const cacheClearSignal = await waitFor(() => chatSignals[1]);
    observerService.notifyObservers(null, 'mktero-cache-cleared');
    await waitFor(() => cacheClearSignal.aborted);
    await waitFor(() => shadow.querySelector(
        '#mktero-translate-document'
    )?.getAttribute('aria-busy') === 'false');
    const translationViewButtons = [...shadow.querySelectorAll(
        '[data-translation-view]'
    )];
    assert.equal(
        translationViewButtons.every(button => button.disabled),
        true
    );
    assert.equal(
        shadow.querySelector('[data-translation-view="original"]')
            ?.getAttribute('aria-checked'),
        'true'
    );

    startTranslation(shadow);
    const reparseSignal = await waitFor(() => chatSignals[2]);
    shadow.querySelector('#mktero-reparse').click();
    await waitFor(() => reparseSignal.aborted);
    await waitFor(() => !shadow.querySelector('#mktero-reparse')?.disabled);
    await waitFor(() => shadow.querySelector(
        '#mktero-translate-document'
    )?.getAttribute('aria-busy') === 'false');

    startTranslation(shadow);
    const closeSignal = await waitFor(() => chatSignals[3]);
    mainWindow.Zotero_Tabs.close('tab-1');
    await waitFor(() => closeSignal.aborted);

    toolbarButtons[0].click();
    root = await waitFor(() => mainWindow.tabRoot('tab-2'));
    shadow = root.shadowRoot;
    await waitFor(() => !shadow.querySelector(
        '#mktero-translate-document'
    )?.disabled);
    startTranslation(shadow);
    const shutdownSignal = await waitFor(() => chatSignals[4]);
    globalThis.shutdown();
    await waitFor(() => shutdownSignal.aborted);
    assert.equal(observerService.count('mktero-cache-cleared'), 0);

    assert.deepEqual(
        [exitSignal, cacheClearSignal, reparseSignal, closeSignal, shutdownSignal]
            .map(signal => signal.aborted),
        [true, true, true, true, true]
    );
    assert.ok(errors.every(error => !String(error).includes('test-token')));
});

test('translates in a main window opened after the startup window closed', {
    timeout: 15_000,
}, async t => {
    const previousGlobals = captureGlobals([
        'Zotero',
        'IOUtils',
        'PathUtils',
        'fetch',
        'startup',
        'shutdown',
        'onMainWindowLoad',
        'onMainWindowUnload',
        'Services',
        '__MKTERO_MARKDOWN_STYLES__',
    ]);
    const profilePath = await mkdtemp(path.join(
        os.tmpdir(),
        'mktero-translation-reopen-'
    ));
    const pdfPath = path.join(profilePath, 'paper.pdf');
    const pdfData = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
    await writeFile(pdfPath, pdfData);
    const ioUtils = createNodeIOUtils();
    const pathUtils = {
        join: path.join,
        parent: path.dirname,
        filename: path.basename,
        tempDir: path.join(profilePath, 'tmp'),
    };
    const chatRequests = [];
    const timers = [];
    const errors = [];
    let toolbarHandler;
    // On macOS Zotero keeps running after its main window closes. The closed
    // window's fetch and timers then throw, as Gecko does.
    const createReopenableWindow = name => {
        const view = createMainWindow(AbortController, []);
        const assertOpen = () => {
            if (!view.closed) return;
            const error = new Error(`NS_ERROR_NOT_INITIALIZED from ${name}`);
            error.name = 'NS_ERROR_NOT_INITIALIZED';
            throw error;
        };
        view.closed = false;
        view.setTimeout = (_callback, delay) => {
            assertOpen();
            timers.push(`${name} ${delay}`);
            return timers.length;
        };
        view.clearTimeout = () => assertOpen();
        view.fetch = async (url, { signal } = {}) => {
            assertOpen();
            const target = String(url);
            // The account endpoints a signed-in session polls are answered as the
            // real service does, so this window's timers stay the transcription's
            // own plus the one heartbeat schedule.
            if (target.endsWith('/api/v1/me/client-version')
                || target.endsWith('/api/v1/me/reading-activity')) {
                return new Response(null, { status: 204 });
            }
            if (!target.endsWith('/chat/completions')) {
                throw new TypeError('The Mktero service is unreachable in this test');
            }
            chatRequests.push({ window: name, signal });
            return new Promise((_, reject) => {
                const abort = () => {
                    const error = signal.reason || new Error('aborted');
                    if (!error.name) error.name = 'AbortError';
                    reject(error);
                };
                if (signal.aborted) abort();
                else signal.addEventListener('abort', abort, { once: true });
            });
        };
        return view;
    };
    const firstWindow = createReopenableWindow('first');
    const secondWindow = createReopenableWindow('second');
    let currentWindow = firstWindow;
    const item = {
        id: 42,
        key: 'PDFKEY42',
        libraryID: 1,
        attachmentFilename: 'paper.pdf',
        parentItem: null,
        isPDFAttachment: () => true,
        getDisplayTitle: () => 'Paper',
        getFilePathAsync: async () => pdfPath,
        getAnnotations: () => [],
    };
    const preferences = new Map([
        ['extensions.mktero.cacheEnabled', true],
        // A signed-in account, so a hosted read really resolves a target first.
        // The access token is unexpired, so the resolve reaches fetch instead of
        // stopping at sign-in; the transport below decides the outcome.
        ['extensions.mktero.accountEmail', 'reader@example.com'],
        ['extensions.mktero.accountAccessToken', 'test-access-token'],
        ['extensions.mktero.accountRefreshToken', 'test-refresh-token'],
        ['extensions.mktero.accountAccessExpiresAtMs', String(Date.now() + 3600_000)],
        ['extensions.mktero.aiProvider', 'custom'],
        ['extensions.mktero.aiProtocol', 'openai-chat-completions'],
        ['extensions.mktero.aiApiBase', 'https://ai.example.com/v1'],
        ['extensions.mktero.aiApiKey', 'test-token'],
        ['extensions.mktero.aiModel', 'test-chat'],
        ['extensions.mktero.aiTargetLanguage', 'zh-CN'],
        ['extensions.mktero.aiRequestTimeoutMs', 120_000],
        ['extensions.mktero.aiMaxOutputTokens', 2_048],
    ]);
    globalThis.Zotero = {
        version: '9.0.6',
        locale: 'en-US',
        uiReadyPromise: Promise.resolve(),
        Profile: { dir: profilePath },
        Session: { state: { windows: [] } },
        Prefs: { get: key => preferences.get(key) ?? '' },
        Items: {
            getAsync: async () => item,
            loadDataTypes: async () => {},
        },
        PreferencePanes: {
            register: async options => options.id,
            unregister() {},
        },
        Reader: {
            registerEventListener(_type, handler) {
                toolbarHandler = handler;
            },
        },
        getMainWindow: () => currentWindow,
        debug() {},
        logError(error) { errors.push(error); },
    };
    globalThis.IOUtils = ioUtils;
    globalThis.PathUtils = pathUtils;
    globalThis.Services = { obs: createObserverService() };
    globalThis.__MKTERO_MARKDOWN_STYLES__ = readFileSync(
        new URL('../ui/markdown.css', import.meta.url),
        'utf8'
    );
    // The hosted (unreachable) service is only asked for the PDF's parse target;
    // nothing is converted. The account endpoints a signed-in session polls are
    // answered as the real service does, so the scheduled timers in this test
    // stay the transcription's own plus the one heartbeat timer.
    globalThis.fetch = async (url, { method } = {}) => {
        const verb = String(method || 'GET').toUpperCase();
        const target = String(url);
        if (verb === 'POST' && (target.endsWith('/api/v1/me/client-version')
            || target.endsWith('/api/v1/me/reading-activity'))) {
            return new Response(null, { status: 204 });
        }
        throw new TypeError('The Mktero service is unreachable in this test');
    };

    t.after(async () => {
        globalThis.shutdown?.();
        firstWindow.document.defaultView.close();
        secondWindow.document.defaultView.close();
        restoreGlobals(previousGlobals);
        await rm(profilePath, { recursive: true, force: true });
    });

    const cacheKey = await createMinerUCacheKey(pdfData);
    await createZoteroMarkdownCache({
        zotero: globalThis.Zotero,
        ioUtils,
        pathUtils,
    }).put(cacheKey, {
        markdown: '# Paper\n\nTranslate this paragraph.',
        assets: [],
        sourceMap: [],
        extractedPages: 1,
        totalPages: 1,
    });
    await import('../src/bootstrap.js?translation-window-reopen-regression');
    await globalThis.startup({
        id: 'mktero@tenglvjun.github.io',
        rootURI: 'resource://mktero/',
    });
    const openTranslatableTab = async view => {
        const toolbarButtons = [];
        toolbarHandler({
            reader: { type: 'pdf', itemID: 42 },
            doc: createToolbarDocument(),
            append: button => toolbarButtons.push(button),
        });
        toolbarButtons[0].click();
        const root = await waitFor(() => view.tabRoot('tab-1'));
        await waitFor(() => !root.shadowRoot.querySelector(
            '#mktero-translate-document'
        )?.disabled);
        return root.shadowRoot;
    };

    startTranslation(await openTranslatableTab(firstWindow));
    const firstRequest = await waitFor(() => chatRequests[0]);
    assert.equal(firstRequest.window, 'first');
    firstWindow.Zotero_Tabs.close('tab-1');
    await waitFor(() => firstRequest.signal.aborted);

    globalThis.onMainWindowUnload({ window: firstWindow });
    firstWindow.closed = true;
    currentWindow = secondWindow;
    globalThis.onMainWindowLoad({ window: secondWindow });

    startTranslation(await openTranslatableTab(secondWindow));
    const secondRequest = await waitFor(() => chatRequests[1]);
    assert.equal(secondRequest.window, 'second');
    // The reasoning catalog loads once at startup, then one timer per request.
    // A signed-in account also keeps its client heartbeat on the window it was
    // started from, so that schedule appears alongside them.
    assert.deepEqual(timers, [
        'first 30000',
        'first 120000',
        'first 21600000',
        'first 120000',
        'second 120000',
    ]);
    secondWindow.Zotero_Tabs.close('tab-1');
    await waitFor(() => secondRequest.signal.aborted);
    assert.deepEqual(
        errors.filter(error => /NS_ERROR_NOT_INITIALIZED/u.test(String(error?.stack || error))),
        []
    );
});

test('uses the language menu without changing the default translation language', {
    timeout: 30_000,
}, async t => {
    const previousGlobals = captureGlobals([
        'Zotero',
        'IOUtils',
        'PathUtils',
        'fetch',
        'startup',
        'shutdown',
        'Services',
        '__MKTERO_MARKDOWN_STYLES__',
    ]);
    const profilePath = await mkdtemp(path.join(
        os.tmpdir(),
        'mktero-translation-language-'
    ));
    const pdfPath = path.join(profilePath, 'paper.pdf');
    const pdfData = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
    const markdown = '# Paper';
    await writeFile(pdfPath, pdfData);
    const ioUtils = createNodeIOUtils();
    const pathUtils = {
        join: path.join,
        parent: path.dirname,
        filename: path.basename,
        tempDir: path.join(profilePath, 'tmp'),
    };
    const preferences = new Map([
        ['extensions.mktero.cacheEnabled', true],
        // A signed-in account, so a hosted read really resolves a target first.
        // The access token is unexpired, so the resolve reaches fetch instead of
        // stopping at sign-in; the transport below decides the outcome.
        ['extensions.mktero.accountEmail', 'reader@example.com'],
        ['extensions.mktero.accountAccessToken', 'test-access-token'],
        ['extensions.mktero.accountRefreshToken', 'test-refresh-token'],
        ['extensions.mktero.accountAccessExpiresAtMs', String(Date.now() + 3600_000)],
        ['extensions.mktero.aiProvider', 'custom'],
        ['extensions.mktero.aiProtocol', 'openai-chat-completions'],
        ['extensions.mktero.aiApiBase', 'https://ai.example.com/v1'],
        ['extensions.mktero.aiApiKey', 'test-token'],
        ['extensions.mktero.aiModel', 'test-chat'],
        ['extensions.mktero.aiTargetLanguage', 'ko-KR'],
        ['extensions.mktero.aiStreaming', false],
    ]);
    const preferenceObservers = new Map();
    const unregisteredObservers = [];
    const errors = [];
    const readerOpenCounts = [];
    let toolbarHandler;
    const providerRequests = [];
    const providerReplies = [];
    const mainWindow = createMainWindow(AbortController, []);
    const secondMainWindow = createMainWindow(AbortController, []);
    let activeMainWindow = mainWindow;
    globalThis.Zotero = {
        version: '9.0.6',
        locale: 'en-US',
        uiReadyPromise: Promise.resolve(),
        Profile: { dir: profilePath },
        Session: { state: { windows: [] } },
        Prefs: {
            get: key => preferences.get(key) ?? '',
            registerObserver(key, callback) {
                const id = `${key}-${preferenceObservers.size}`;
                preferenceObservers.set(key, { callback, id });
                return id;
            },
            unregisterObserver(id) {
                unregisteredObservers.push(id);
                for (const [key, observer] of preferenceObservers) {
                    if (observer.id === id) preferenceObservers.delete(key);
                }
            },
        },
        Items: {
            getAsync: async itemID => ({
                id: itemID,
                key: `PDFKEY${itemID}`,
                libraryID: 1,
                attachmentFilename: 'paper.pdf',
                parentItem: null,
                isPDFAttachment: () => true,
                getDisplayTitle: () => 'Paper',
                getFilePathAsync: async () => pdfPath,
                getAnnotations: () => [],
            }),
            loadDataTypes: async () => {},
        },
        PreferencePanes: {
            register: async options => options.id,
            unregister() {},
        },
        Reader: {
            registerEventListener(_type, handler) {
                toolbarHandler = handler;
            },
        },
        getMainWindow: () => activeMainWindow,
        debug(message) {
            const prefix = 'Mktero reading activity: opened -> reporter running, ';
            if (message.startsWith(prefix)) {
                readerOpenCounts.push(JSON.parse(message.slice(prefix.length)));
            }
        },
        logError(error) { errors.push(error); },
    };
    globalThis.IOUtils = ioUtils;
    globalThis.PathUtils = pathUtils;
    globalThis.Services = { obs: createObserverService() };
    globalThis.fetch = async (url, { signal, body } = {}) => {
        // Only the translation provider is a real transport here. Anything else
        // (an account call or a hosted resolve) is unreachable, so it fails as a
        // transport error instead of being read as a chat reply and hanging.
        if (!String(url).endsWith('/chat/completions')) {
            throw new TypeError('The Mktero service is unreachable in this test');
        }
        const request = {
            signal,
            body: JSON.parse(body),
        };
        providerRequests.push(request);
        if (providerReplies.length) {
            const reply = providerReplies.shift();
            return new Response(JSON.stringify({
                id: 'chatcmpl-translation-test',
                object: 'chat.completion',
                created: 1,
                model: 'test-chat',
                choices: [{
                    index: 0,
                    message: {
                        role: 'assistant',
                        content: await reply(request.body),
                    },
                    finish_reason: 'stop',
                }],
            }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            });
        }
        return new Promise((_, reject) => {
            const abort = () => reject(signal.reason || Object.assign(
                new Error('aborted'),
                { name: 'AbortError' }
            ));
            if (signal.aborted) abort();
            else signal.addEventListener('abort', abort, { once: true });
        });
    };
    globalThis.__MKTERO_MARKDOWN_STYLES__ = readFileSync(
        new URL('../ui/markdown.css', import.meta.url),
        'utf8'
    );

    t.after(async () => {
        globalThis.shutdown?.();
        mainWindow.document.defaultView.close();
        secondMainWindow.document.defaultView.close();
        restoreGlobals(previousGlobals);
        await rm(profilePath, { recursive: true, force: true });
    });

    const cacheKey = await createMinerUCacheKey(pdfData);
    const cache = createZoteroMarkdownCache({
        zotero: globalThis.Zotero,
        ioUtils,
        pathUtils,
    });
    await cache.put(cacheKey, {
        markdown,
        assets: [],
        sourceMap: [],
        extractedPages: 1,
        totalPages: 1,
    });
    await putCachedTranslation(cache, cacheKey, markdown, {
        targetLanguage: 'zh-CN',
        translatedMarkdown: '# \u8bba\u6587',
    });
    await putCachedTranslation(cache, cacheKey, markdown, {
        targetLanguage: 'ja-JP',
        translatedMarkdown: '# \u8ad6\u6587',
    });
    await putCachedTranslation(cache, cacheKey, markdown, {
        targetLanguage: 'fr-FR',
        translatedMarkdown: '# Paper',
        partial: true,
    });
    await putOutdatedTranslation(cache, cacheKey, markdown, 'ko-KR');
    await putOutdatedTranslation(cache, cacheKey, markdown, 'zh-CN');
    assert.deepEqual((await cache.listOutdatedTranslationLanguages(
        cacheKey, TRANSLATION_PROFILE_ID
    )).sort(), ['ko-KR', 'zh-CN']);

    const { MarkdownTabPresenter } = await import('../src/ui/markdown-tab-presenter.js');
    const update = MarkdownTabPresenter.prototype.update;
    let translationAction;
    let readerPresentation;
    t.mock.method(MarkdownTabPresenter.prototype, 'update', function (presentation, changes) {
        const result = update.call(this, presentation, changes);
        if (changes.status === 'ready' && presentation.model.documentID === 42) {
            translationAction = presentation.model.onTranslateDocument;
            readerPresentation = presentation;
        }
        return result;
    });
    const saves = t.mock.method(MarkdownCache.prototype, 'putTranslation');
    await import('../src/bootstrap.js?translation-language-cache-regression');
    await globalThis.startup({
        id: 'mktero@tenglvjun.github.io',
        rootURI: 'resource://mktero/',
    });
    const toolbarButtons = [];
    toolbarHandler({
        reader: { type: 'pdf', itemID: 42 },
        doc: createToolbarDocument(),
        append: button => toolbarButtons.push(button),
    });
    toolbarButtons[0].click();
    const root = await waitFor(() => mainWindow.tabRoot('tab-1'));
    const shadow = root.shadowRoot;
    const translatedMode = shadow.querySelector(
        '[data-translation-view="translated"]'
    );
    const translate = shadow.querySelector('#mktero-translate-document');
    const status = shadow.querySelector('.markdown-translation-status');
    const koreanHint = 'Outdated Korean translation. Translate again to read it.';
    await waitFor(() => translatedMode.textContent === 'Simplified Chinese');
    await assert.rejects(async () => readerPresentation.model.onTranslateRange({
        scope: { type: 'section', sourceMarkdown: 'stale', documentKey: cacheKey, from: 0, to: 2 },
    }), { code: 'AI_INVALID_REQUEST' });
    assert.equal(providerRequests.length, 0);
    assert.equal(status.textContent, koreanHint);
    assert.equal(status.hidden, false);
    assert.doesNotMatch(shadow.textContent, /Outdated fixture text/);
    assert.equal(providerRequests.length, 0);
    await t.test('rejects stale block-upgrade calls before sending the document', async () => {
        providerReplies.push(headingTranslationReply('한국어 논문'));
        try {
            await assert.rejects(translationAction({
                alignmentBlockID: 'translation-0-0-7-heading',
                targetLanguage: 'ko-KR',
            }), { code: 'AI_INVALID_REQUEST' });
            assert.equal(providerRequests.length, 0);
            assert.equal(translate.getAttribute('aria-busy'), 'false');
            assert.equal(status.textContent, koreanHint);
        }
        finally {
            providerReplies.pop();
        }
    });
    assert.equal(
        shadow.querySelector('[data-translation-view="original"]')
            .getAttribute('aria-checked'),
        'true'
    );
    assert.equal(translate.hidden, true);
    translatedMode.click();
    const languageOptions = () => [...shadow.querySelectorAll(
        '[data-translation-language]'
    )];
    assert.deepEqual(languageOptions().map(option => (
        [
            option.getAttribute('data-translation-language'),
            option.getAttribute('data-translation-status'),
        ]
    )), [
        ['zh-CN', 'complete'],
        ['ja-JP', 'complete'],
        ['zh-TW', 'missing'],
        ['ko-KR', 'missing'],
        ['es-ES', 'missing'],
        ['fr-FR', 'partial'],
        ['pt-BR', 'missing'],
    ]);
    languageOptions()[0].click();
    await waitFor(() => shadow.textContent.includes('\u8bba\u6587'));

    translatedMode.click();
    languageOptions()[1].click();
    await waitFor(() => translatedMode.textContent === 'Japanese');
    assert.match(shadow.textContent, /\u8ad6\u6587/);
    assert.equal(preferences.get('extensions.mktero.aiTargetLanguage'), 'ko-KR');
    assert.equal(translate.hidden, true);
    assert.equal(providerRequests.length, 0);

    preferences.set('extensions.mktero.aiTargetLanguage', 'zh-CN');
    const chineseChange = preferenceObservers.get(
        'extensions.mktero.aiTargetLanguage'
    ).callback('zh-CN');
    await chineseChange;
    assert.equal(status.hidden, true);
    assert.equal(translatedMode.textContent, 'Japanese');
    assert.match(shadow.textContent, /\u8ad6\u6587/);
    assert.equal(translate.hidden, true);

    activeMainWindow = secondMainWindow;
    const secondToolbarButtons = [];
    toolbarHandler({
        reader: { type: 'pdf', itemID: 43 },
        doc: createToolbarDocument(),
        append: button => secondToolbarButtons.push(button),
    });
    secondToolbarButtons[0].click();
    const secondRoot = await waitFor(() => secondMainWindow.tabRoot('tab-1'));
    const secondShadow = secondRoot.shadowRoot;
    const secondTranslatedMode = secondShadow.querySelector(
        '[data-translation-view="translated"]'
    );
    // Both Zotero items point at the same PDF and conversion. The second window
    // opens at the latest choice, even before the first window's scroll timer.
    await waitFor(() => !secondTranslatedMode.disabled);
    assert.equal(secondTranslatedMode.textContent, 'Japanese');
    assert.equal(secondTranslatedMode.getAttribute('aria-checked'), 'true');
    assert.deepEqual(readerOpenCounts.map(counts => counts.translations), [0, 0]);
    secondTranslatedMode.click();
    secondShadow.querySelector(
        '[data-translation-language="zh-CN"]'
    ).click();
    await waitFor(() => secondShadow.textContent.includes('\u8bba\u6587'));

    preferences.set('extensions.mktero.aiTargetLanguage', 'ja-JP');
    const japaneseChange = preferenceObservers.get(
        'extensions.mktero.aiTargetLanguage'
    ).callback('ja-JP');
    assert.equal(translate.hidden, true);
    assert.equal(translatedMode.textContent, 'Japanese');
    assert.match(shadow.textContent, /\u8ad6\u6587/);
    await japaneseChange;
    assert.equal(translatedMode.textContent, 'Japanese');
    assert.equal(translate.hidden, true);
    assert.equal(translatedMode.getAttribute('aria-checked'), 'true');
    assert.match(shadow.textContent, /\u8ad6\u6587/);
    assert.equal(secondTranslatedMode.textContent, 'Simplified Chinese');
    assert.equal(secondTranslatedMode.getAttribute('aria-checked'), 'true');
    assert.match(secondShadow.textContent, /\u8bba\u6587/);

    translatedMode.click();
    languageOptions().find(option => (
        option.getAttribute('data-translation-language') === 'ko-KR'
    )).click();
    const koreanRequest = await waitFor(() => providerRequests[0]);
    assert.match(koreanRequest.body.messages[0].content, /Korean/);
    assert.equal(preferences.get('extensions.mktero.aiTargetLanguage'), 'ja-JP');
    assert.equal(translate.hidden, true);
    assert.equal(translatedMode.textContent, 'Japanese');
    assert.match(shadow.textContent, /\u8ad6\u6587/);
    preferences.set('extensions.mktero.aiTargetLanguage', 'es-ES');
    await preferenceObservers.get(
        'extensions.mktero.aiTargetLanguage'
    ).callback('es-ES');
    assert.equal(koreanRequest.signal.aborted, false);
    assert.equal(translatedMode.textContent, 'Japanese');
    translatedMode.click();
    shadow.querySelector('#mktero-cancel-translation-language').click();
    await waitFor(() => koreanRequest.signal.aborted);
    await waitFor(() => translatedMode.getAttribute('aria-expanded') === 'false');
    await waitFor(() => languageOptions().every(option => !option.disabled));
    assert.equal(status.textContent, koreanHint);
    assert.equal(preferences.get('extensions.mktero.aiTargetLanguage'), 'es-ES');

    preferences.set('extensions.mktero.aiApiKey', '');
    translatedMode.click();
    languageOptions().find(option => (
        option.getAttribute('data-translation-language') === 'ko-KR'
    )).click();
    await waitFor(() => shadow.textContent.includes('Configure and enable AI translation'));
    assert.equal(status.textContent, koreanHint);
    assert.equal(providerRequests.length, 1);
    preferences.set('extensions.mktero.aiApiKey', 'test-token');

    translatedMode.click();
    languageOptions().find(option => (
        option.getAttribute('data-translation-language') === 'fr-FR'
    )).click();
    const frenchRequest = await waitFor(() => providerRequests[1]);
    assert.match(frenchRequest.body.messages[0].content, /French/);
    assert.equal(preferences.get('extensions.mktero.aiTargetLanguage'), 'es-ES');
    assert.equal(translatedMode.textContent, 'Japanese');
    assert.match(shadow.textContent, /\u8ad6\u6587/);
    translatedMode.click();
    shadow.querySelector('#mktero-cancel-translation-language').click();
    await waitFor(() => frenchRequest.signal.aborted);
    await waitFor(() => languageOptions().every(option => !option.disabled));

    providerReplies.push(headingTranslationReply('한국어 논문'));
    translatedMode.click();
    languageOptions().find(option => (
        option.getAttribute('data-translation-language') === 'ko-KR'
    )).click();
    await waitFor(() => translatedMode.textContent === 'Korean');
    assert.equal(status.hidden, true);
    assert.match(shadow.textContent, /한국어 논문/);
    assert.equal(preferences.get('extensions.mktero.aiTargetLanguage'), 'es-ES');
    assert.equal(translate.hidden, true);
    preferences.set('extensions.mktero.aiTargetLanguage', 'ko-KR');
    await preferenceObservers.get(
        'extensions.mktero.aiTargetLanguage'
    ).callback('ko-KR');
    assert.equal(status.hidden, true);

    const invalidReply = headingTranslationReply('<script>invalid</script>');
    providerReplies.push(invalidReply, invalidReply, invalidReply);
    shadow.querySelector('#mktero-translation-scope').click();
    shadow.querySelector('[data-section-action="document-again"]').click();
    shadow.querySelector('[data-confirmation-action="confirm"]').click();
    await waitFor(() => providerRequests.length === 6);
    await waitFor(() => languageOptions().every(option => !option.disabled));
    assert.equal(translatedMode.textContent, 'Korean');
    assert.match(shadow.textContent, /한국어 논문/);
    assert.equal(translate.hidden, true);
    translatedMode.click();
    assert.equal(languageOptions().find(option => (
        option.getAttribute('data-translation-language') === 'ko-KR'
    )).getAttribute('data-translation-status'), 'complete');
    assert.ok(errors.some(error => error?.name === 'AbortError'));
    assert.ok(errors.every(error => !String(error).includes('test-token')));

    providerReplies.push(headingTranslationReply('수정된 논문'));
    shadow.querySelector('[data-translation-view="original"]').click();
    shadow.querySelector('#mktero-correction-toggle').click();
    const editorElement = shadow.querySelector('.cm-editor');
    const editorView = EditorView.findFromDOM(editorElement);
    editorView.posAtCoords = () => 3;
    const content = shadow.querySelector('.cm-content');
    content.dispatchEvent(new mainWindow.document.defaultView.MouseEvent(
        'dblclick', {
            bubbles: true,
            cancelable: true,
            button: 0,
        }
    ));
    assert.equal(content.getAttribute('contenteditable'), 'true');
    editorView.dispatch({
        changes: { from: 2, to: 7, insert: 'Study' },
    });
    const saveCorrection = shadow.querySelector(
        '.mktero-correction-editor-save'
    );
    assert.equal(saveCorrection.disabled, false);
    const errorsBeforeCorrection = errors.length;
    saveCorrection.click();
    const correctionConfirmation = await waitFor(() => shadow.querySelector(
        '.mktero-confirmation-dialog'
    ));
    assert.equal(
        correctionConfirmation.querySelector(
            '.mktero-confirmation-title'
        ).textContent,
        'Retranslate changed block?'
    );
    correctionConfirmation.querySelector(
        '[data-confirmation-action="confirm"]'
    ).click();
    const correctionRequest = await waitFor(() => providerRequests[6]);
    assert.deepEqual(
        JSON.parse(correctionRequest.body.messages.at(-1).content).map(
            entry => entry.units.map(unit => unit.sourceMarkdown)
        ),
        [['Study']]
    );
    await waitFor(() => shadow.querySelector(
        '#mktero-translate-document'
    )?.getAttribute('aria-busy') === 'false');
    const correctedCached = await cache.getTranslationByLanguage(
        cacheKey,
        'ko-KR'
    );
    assert.equal(correctedCached.translationProfile, TRANSLATION_PROFILE_ID);
    assert.equal(correctedCached.translatedMarkdown, '# 수정된 논문',
        JSON.stringify(errors.slice(errorsBeforeCorrection).map(error => (
            error?.message || String(error)
        ))));

    mainWindow.Zotero_Tabs.close('tab-1');
    activeMainWindow = mainWindow;
    toolbarButtons[0].click();
    const reopenedRoot = await waitFor(() => mainWindow.tabRoot('tab-2'));
    const reopenedShadow = reopenedRoot.shadowRoot;
    const reopenedTranslatedMode = reopenedShadow.querySelector(
        '[data-translation-view="translated"]'
    );
    await waitFor(() => reopenedTranslatedMode.textContent === 'Korean');
    reopenedTranslatedMode.click();
    reopenedShadow.querySelector(
        '[data-translation-language="ko-KR"]'
    ).click();
    await waitFor(() => reopenedShadow.querySelector(
        '.cm-content'
    ).textContent.includes('수정된 논문'));
    assert.match(
        reopenedShadow.querySelector('.cm-content').textContent,
        /수정된 논문/
    );
    assert.equal(providerRequests.length, 7);

    await t.test(
        'restores cached translation after restoring all corrections',
        async () => {
            await putCachedTranslation(cache, cacheKey, markdown, {
                targetLanguage: 'ko-KR',
                translatedMarkdown: '# 한국어 논문',
            });
            mainWindow.Zotero_Tabs.close('tab-2');
            toolbarButtons[0].click();
            const restoredRoot = await waitFor(() => (
                mainWindow.tabRoot('tab-3')
            ));
            const restoredShadow = restoredRoot.shadowRoot;
            const restoreTranslate = restoredShadow.querySelector(
                '#mktero-translate-document'
            );
            await waitFor(() => !restoredShadow.querySelector('[data-translation-view="translated"]').disabled);
            assert.equal(readerPresentation.model.translationView, 'translated');
            assert.match(restoredShadow.querySelector('.cm-content').textContent, /수정된 논문/);
            restoredShadow.querySelector('[data-translation-view="original"]').click();
            await waitFor(() => restoredShadow.querySelector(
                '.cm-content'
            ).textContent.includes('Study'));
            assert.equal(restoreTranslate.hidden, true);
            assert.equal(providerRequests.length, 7);

            restoredShadow.querySelector('#mktero-document-actions').click();
            const restoreCorrections = restoredShadow.querySelector(
                '#mktero-restore-corrections'
            );
            assert.equal(restoreCorrections.hidden, false);
            assert.equal(restoreCorrections.disabled, false);
            restoreCorrections.click();
            const restoreConfirmation = await waitFor(() => (
                restoredShadow.querySelector('.mktero-confirmation-dialog')
            ));
            restoreConfirmation.querySelector(
                '[data-confirmation-action="confirm"]'
            ).click();

            const restoredTranslatedMode = restoredShadow.querySelector(
                '[data-translation-view="translated"]'
            );
            await waitFor(() => restoredTranslatedMode.textContent
                === 'Korean');
            await waitFor(() => restoredTranslatedMode.disabled === false);
            assert.equal(restoreTranslate.hidden, true);
            restoredTranslatedMode.click();
            const restoredChineseOption = restoredShadow.querySelector(
                '[data-translation-language="zh-CN"]'
            );
            await waitFor(() => restoredChineseOption.disabled === false);
            restoredChineseOption.click();
            await waitFor(() => restoredShadow.querySelector(
                '.cm-content'
            ).textContent.includes('论文'));
            assert.equal(providerRequests.length, 7);
        }
    );

    await t.test('prefers downloaded translation attachments even with translation sync off', async () => {
        const cachedBefore = await cache.getTranslationByLanguage(cacheKey, 'zh-CN');
        const service = new MarkdownTranslationService({
            getSettings: () => getAISettings(globalThis.Zotero),
            aiGateway: {
                generateText: async ({ messages }) => ({
                    text: headingTranslationReply(
                        messages[0].content.includes('Japanese') ? '同期済みの論文' : '同步新版论文'
                    )({ messages }),
                }),
            },
        });
        const format = await service.prepareTranslationAttachment({ documentKey: cacheKey, markdown });
        const attachments = [];
        for (const [index, targetLanguage] of ['zh-CN', 'ja-JP'].entries()) {
            const fresh = await service.translateDocument({ documentKey: cacheKey, markdown, targetLanguage });
            const attachmentPath = path.join(profilePath, targetLanguage + '.json');
            await writeFile(attachmentPath, JSON.stringify(format.encode(fresh)));
            attachments.push({
                id: 99 + index, key: 'TRANSKEY' + index, dateAdded: '2026-11-26', libraryID: 1,
                attachmentFilename: 'mktero-translation-PDFKEY42-' + format.identity + '-' + targetLanguage + '.json',
                attachmentContentType: 'application/json',
                isStoredFileAttachment: () => true,
                getField: () => 'Mktero Translation · ' + targetLanguage,
                getFilePathAsync: async () => attachmentPath,
            });
        }
        Object.assign(globalThis.Zotero, {
            Libraries: { get: () => ({ libraryType: 'user' }) },
            URI: { getItemURI: item => 'pdf/' + item.key },
            Relations: {
                relatedItemPredicate: 'dc:relation',
                getByPredicateAndObject: async (_type, _predicate, uri) => uri === 'pdf/PDFKEY42' ? attachments : [],
            },
        });
        preferences.set('extensions.mktero.translationAttachmentSync', false);
        preferences.set('sync.storage.enabled', true);

        mainWindow.Zotero_Tabs.close('tab-3');
        toolbarButtons[0].click();
        const syncedShadow = (await waitFor(() => mainWindow.tabRoot('tab-4'))).shadowRoot;
        const syncedMode = syncedShadow.querySelector('[data-translation-view="translated"]');
        await waitFor(() => readerPresentation.model.translatedMarkdown === '# 同步新版论文');
        assert.equal(syncedMode.disabled, false);
        syncedMode.click();
        syncedShadow.querySelector('[data-translation-language="zh-CN"]').click();
        await waitFor(() => syncedShadow.querySelector('.cm-content').textContent.includes('同步新版论文'));
        syncedMode.click();
        syncedShadow.querySelector('[data-translation-language="ja-JP"]').click();
        await waitFor(() => syncedShadow.querySelector('.cm-content').textContent.includes('同期済みの論文'));
        assert.equal(providerRequests.length, 7);
        assert.deepEqual(await cache.getTranslationByLanguage(cacheKey, 'zh-CN'), cachedBefore);

        await rm(path.join(profilePath, 'zh-CN.json'));
        mainWindow.Zotero_Tabs.close('tab-4');
        toolbarButtons[0].click();
        const localShadow = (await waitFor(() => mainWindow.tabRoot('tab-5'))).shadowRoot;
        const localMode = localShadow.querySelector('[data-translation-view="translated"]');
        await waitFor(() => !localMode.disabled);
        assert.equal(readerPresentation.model.translationTargetLanguage, 'ja-JP');
        assert.equal(readerPresentation.model.translationView, 'translated');
        assert.equal(localMode.getAttribute('aria-checked'), 'true');
        await waitFor(() => localShadow.querySelector('.cm-content').textContent.includes('同期済みの論文'));
        assert.equal(localShadow.querySelector('.markdown-translation-toast').hidden, true);
        assert.equal(providerRequests.length, 7);
        localMode.click();
        localShadow.querySelector('[data-translation-language="zh-CN"]').click();
        await waitFor(() => localShadow.querySelector('.cm-content').textContent.includes('论文'));
        assert.doesNotMatch(localShadow.querySelector('.cm-content').textContent, /同步新版/);
        assert.equal(providerRequests.length, 7);
    });

    await t.test('translates a child section, resumes a parent and finishes after reopening', async () => {
        mainWindow.Zotero_Tabs.close('tab-5');
        const { PAPER_MARKDOWN: source } = await import('../preview/fixture/paper.js');
        await cache.put(cacheKey, { markdown: source, assets: [], sourceMap: [], extractedPages: 1, totalPages: 1 });
        const requests = [];
        const reply = body => {
            const entries = JSON.parse(body.messages.at(-1).content);
            requests.push(entries.length);
            return JSON.stringify(entries.map(entry => entry.units ? {
                id: entry.id,
                units: entry.units.map(unit => ({
                    id: unit.id, translatedMarkdown: unit.sourceMarkdown.replace('Method', '方法'),
                })),
            } : { id: entry.id, translatedMarkdown: entry.sourceMarkdown }));
        };
        const open = async id => {
            toolbarButtons[0].click();
            const root = (await waitFor(() => mainWindow.tabRoot(id))).shadowRoot;
            await waitFor(() => root.querySelector('[data-translate-section]'));
            return root;
        };
        const section = (root, title) => root.querySelector('[data-translate-section="' + source.indexOf(title) + '"]');
        const coverage = (root, count) => waitFor(() => readerPresentation.model.translationStatus !== 'loading'
            && root.querySelector('#mktero-translation-scope').title.includes(count + '/24'));
        const toast = root => root.querySelector('.markdown-translation-toast');
        const first = await open('tab-6');
        providerReplies.push(reply, reply);
        section(first, '### 2.1').click();
        await coverage(first, 3);
        assert.equal(toast(first).hidden, false);
        assert.equal(toast(first).textContent, 'Section translated');
        assert.equal(first.querySelector('.markdown-translation-context').hidden, true);
        assert.equal(readerPresentation.model.translationView, 'compare');
        assert.equal(readerPresentation.model.translationFailedBlocks.length, 0);
        assert.equal(readerPresentation.model.translationUntranslatedBlockIDs.length, 21);
        assert.equal(section(first, '## 2. Method').dataset.state, 'partial');
        section(first, '## 2. Method').click();
        await coverage(first, 6);
        assert.deepEqual(requests, [3, 3]);
        first.querySelector('#mktero-translation-scope').click();
        first.querySelector('[data-section-action="follow"]').click();
        mainWindow.Zotero_Tabs.close('tab-6');
        let second = await open('tab-7');
        await coverage(second, 6);
        assert.equal(readerPresentation.model.translationView, 'compare');
        second.querySelector('#mktero-translation-scope').click();
        assert.equal(second.querySelector('[data-section-action="follow"]').getAttribute('aria-checked'), 'false');
        second.querySelector('#mktero-translation-scope').click();
        assert.equal(toast(second).hidden, true);
        section(second, '## 2. Method').click();
        second.querySelector('[data-section-action="show"]').click();
        assert.equal(readerPresentation.model.translationView, 'compare');
        assert.equal(readerPresentation.model.translationStatus, 'partial');
        assert.deepEqual(requests, [3, 3]);
        let finish = second.querySelector('#mktero-translate-document');
        saves.mock.resetCalls();
        providerReplies.push(reply);
        startTranslation(second, /18 blocks left/);
        const running = readerPresentation.model;
        await waitFor(() => running.translationStatus === 'loading'
            && running.translationUntranslatedBlockIDs.length === 10);
        assert.equal(running.translationView, 'compare');
        assert.equal(running.translationCompletedBlocks, 14);
        assert.equal(finish.hidden, false);
        assert.equal(second.querySelector('.markdown-translation-failure-navigation').hidden, true);
        second.querySelector('[data-translation-view="translated"]').click();
        assert.equal(running.translationView, 'translated');
        second.querySelector('[data-translation-view="original"]').click();
        // The fixture cache and the plugin have separate I/O queues. Read the
        // checkpoint only once the plugin has committed its metadata.
        const checkpoint = await waitFor(() => saves.mock.calls[0]);
        await checkpoint.result;
        assert.equal((await cache.getTranslationByLanguage(cacheKey, 'ko-KR')).untranslatedBlockIDs.length, 10);
        finish.click();
        await coverage(second, 14);
        assert.equal(toast(second).hidden, true);
        assert.equal(running.translationView, 'original');
        assert.equal(running.translationStatus, 'partial');
        assert.equal(running.translationError, '');
        mainWindow.Zotero_Tabs.close('tab-7');
        second = await open('tab-8');
        await coverage(second, 14);
        assert.equal(readerPresentation.model.translationView, 'original');
        finish = second.querySelector('#mktero-translate-document');
        providerReplies.push(reply, reply);
        startTranslation(second, /10 blocks left/);
        await coverage(second, 24);
        assert.equal(toast(second).hidden, false);
        assert.equal(toast(second).textContent, 'Document translated');
        assert.equal(second.querySelector('.markdown-translation-context').hidden, true);
        assert.equal(readerPresentation.model.translationStatus, 'ready');
        second.querySelector('#mktero-translation-scope').click();
        assert.match(second.querySelector('#mktero-section-menu').textContent, /Document translated · Korean/);
        assert.equal(second.querySelectorAll('[data-section-action]').length, 1);
        second.querySelector('#mktero-translation-scope').click();
        assert.equal(requests.slice(2).reduce((sum, size) => sum + size, 0), 18);
        assert.equal((await cache.getTranslationByLanguage(cacheKey, 'ko-KR')).partial, false);

        providerReplies.push(reply);
        const { model } = readerPresentation;
        await model.onTranslateRange({
            targetLanguage: 'ja-JP',
            scope: {
                type: 'section', sourceMarkdown: source, documentKey: cacheKey,
                from: source.indexOf('### 2.1'), to: source.indexOf('### 2.2'),
            },
        });
        assert.equal(model.translationTargetLanguage, 'ja-JP');
        assert.equal(finish.hidden, true);
        assert.equal(second.querySelector('#mktero-translation-scope').hidden, false);
        const count = providerRequests.length;
        await model.onSelectTranslationLanguage('ko-KR');
        assert.equal(model.translationStatus, 'ready');
        await model.onSelectTranslationLanguage('ja-JP');
        assert.equal(model.translationStatus, 'partial');
        assert.equal(model.translationCompletedBlocks, 3);
        assert.equal(providerRequests.length, count);

        section(second, '## 2. Method').click();
        const pending = await waitFor(() => providerRequests[count]);
        assert.equal(finish.hidden, false);
        finish.click();
        await waitFor(() => pending.signal.aborted && model.translationStatus === 'partial');
        assert.equal(model.translationCompletedBlocks, 3);
        assert.equal(model.translationScopeTotal, 0);
        assert.equal(model.translationView, 'translated');

        await model.onSelectTranslationLanguage('ko-KR');
        const previous = model.translatedMarkdown;
        preferences.set('extensions.mktero.aiModel', 'new-model');
        providerReplies.push(...Array(16).fill(() => '[]'));
        section(second, '### 2.1').click();
        second.querySelector('[data-section-action="again"]').click();
        second.querySelector('[data-confirmation-action="confirm"]').click();
        await waitFor(() => model.translationStatus === 'loading');
        second.querySelector('[data-translation-view="original"]').click();
        await waitFor(() => model.translationStatus === 'ready' && model.translationError);
        assert.equal(toast(second).hidden, true);
        assert.equal(model.translationView, 'original');
        assert.equal(model.translatedMarkdown, previous);
        assert.equal(model.translationCompletedBlocks, 24);
        assert.match(model.translationError, /Previous translations were kept/);
    });

    await t.test('a first translation opens at the current passage and respects a manual view change', async () => {
        mainWindow.Zotero_Tabs.close('tab-8');
        const markdown = Array.from({ length: 10 }, (_, i) => 'Passage ' + i + '.').join('\n\n');
        await cache.put(cacheKey, { markdown, assets: [], sourceMap: [], extractedPages: 1, totalPages: 1 });
        toolbarButtons[0].click();
        const root = (await waitFor(() => mainWindow.tabRoot('tab-9'))).shadowRoot;
        await waitFor(() => readerPresentation.model.markdown === markdown);
        const { model, view } = readerPresentation;
        view.syncActiveNavigation(markdown.indexOf('Passage 9.'));
        const gate = Promise.withResolvers();
        const reply = body => JSON.stringify(JSON.parse(body.messages.at(-1).content).map(entry => ({
            id: entry.id,
            units: entry.units.map(unit => ({
                id: unit.id, translatedMarkdown: unit.sourceMarkdown.replace('Passage', '段落'),
            })),
        })));
        providerReplies.length = 0;
        providerReplies.push(reply, async body => {
            await gate.promise;
            return reply(body);
        });
        const task = model.onTranslateDocument();
        try {
            await waitFor(() => model.translationView === 'compare');
            assert.equal(model.translationStatus, 'loading');
            assert.equal(model.translationCompletedBlocks, 2);
            assert.match(root.querySelector('.cm-content').textContent, /段落 9/);
            root.querySelector('[data-translation-view="original"]').click();
        }
        finally {
            gate.resolve();
            await task;
        }
        assert.equal(model.translationStatus, 'ready');
        assert.equal(model.translationView, 'original');
        assert.equal(model.translationCompletedBlocks, 10);
        assert.doesNotMatch(root.querySelector('.cm-content').textContent, /段落/);

        mainWindow.Zotero_Tabs.close('tab-9');
        const longer = Array.from({ length: 18 }, (_, i) => 'Passage number ' + i + '.').join('\n\n');
        await cache.put(cacheKey, { markdown: longer, assets: [], sourceMap: [], extractedPages: 1, totalPages: 1 });
        toolbarButtons[0].click();
        await waitFor(() => readerPresentation.model.markdown === longer);
        const background = readerPresentation.model;
        const tail = Promise.withResolvers();
        providerReplies.push(reply, reply, async body => {
            await tail.promise;
            return reply(body);
        });
        const translating = background.onTranslateDocument();
        activeMainWindow = secondMainWindow;
        try {
            await waitFor(() => background.translationCompletedBlocks === 16);
            secondMainWindow.document.defaultView.close();
            activeMainWindow = mainWindow;
            await waitFor(() => background.translationUntranslatedBlockIDs.length === 2, { attempts: 300 });
            assert.equal(background.translationStatus, 'loading');
            assert.match(background.translatedMarkdown, /段落 number 15/);
        }
        finally {
            activeMainWindow = mainWindow;
            tail.resolve();
            await translating;
        }
        mainWindow.Zotero_Tabs.close('tab-10');
        const short = 'Passage 10.';
        await cache.put(cacheKey, { markdown: short, assets: [], sourceMap: [], extractedPages: 1, totalPages: 1 });
        toolbarButtons[0].click();
        await waitFor(() => readerPresentation.model.markdown === short);
        providerReplies.push(reply);
        await readerPresentation.model.onTranslateDocument();
        assert.equal(readerPresentation.model.translationView, 'compare');
    });

    await t.test('follow reading stops on takeover, provider changes and closing a tab', async () => {
        mainWindow.Zotero_Tabs.close('tab-11');
        const markdown = Array.from({ length: 8 }, (_, i) => 'Viewport ' + i + '.').join('\n\n');
        await cache.put(cacheKey, { markdown, assets: [], sourceMap: [], extractedPages: 1, totalPages: 1 });
        toolbarButtons[0].click();
        const root = (await waitFor(() => mainWindow.tabRoot('tab-12'))).shadowRoot;
        await waitFor(() => readerPresentation.model.markdown === markdown);
        const { model, view } = readerPresentation;
        const win = mainWindow.document.defaultView;
        win.dispatchEvent(new win.Event('focus'));
        const toggle = () => {
            root.querySelector('#mktero-translation-scope').click();
            return root.querySelector('[data-section-action="follow"]');
        };
        const first = providerRequests.length;
        const reply = body => JSON.stringify(JSON.parse(body.messages.at(-1).content).map(entry => ({
            id: entry.id,
            units: entry.units.map(unit => ({ id: unit.id, translatedMarkdown: unit.sourceMarkdown.replace('Viewport', '区域') })),
        })));
        const nativeTimer = win.setTimeout.bind(win);
        const nativeClear = win.clearTimeout.bind(win);
        let dwell;
        t.mock.method(win, 'setTimeout', (fn, ms, ...args) => {
            if (ms !== 600) return nativeTimer(fn, ms, ...args);
            dwell = fn;
            return fn;
        });
        t.mock.method(win, 'clearTimeout', id => {
            if (id === dwell) dwell = null;
            else nativeClear(id);
        });
        let visible = { from: 0, to: 11 };
        view.editor.measureReadingWindow = () => ({ visible });
        const placeholders = () => [...root.querySelectorAll('.cm-content .cm-mktero-translation-pending')];
        const gate = Promise.withResolvers();
        providerReplies.push(async body => {
            await gate.promise;
            return reply(body);
        });
        toggle().click();
        assert.equal(placeholders().length, 0);
        const opening = dwell();
        try {
            await waitFor(() => providerRequests[first]);
            assert.equal(placeholders().length, 1);
            const [placeholder] = placeholders();
            assert.equal(placeholder.previousElementSibling.textContent, 'Viewport 0.');
            assert.equal(placeholder.textContent, 'Translating…');
            assert.ok(placeholder.querySelector('.lucide-loader-circle'));
            assert.equal(root.querySelector('.markdown-follow-status'), null);
            assert.equal(view.editor.getMarkdown(), markdown);
        }
        finally {
            gate.resolve();
            await opening;
        }
        assert.equal(placeholders().length, 0);
        assert.equal(root.querySelector('.cm-mktero-translation-line').textContent, '区域 0.');
        assert.equal(root.querySelector('.markdown-translation-toast').hidden, true);
        assert.equal(model.translationView, 'compare');
        assert.equal(model.translationCompletedBlocks, 1);
        assert.equal(providerRequests.length, first + 1);
        root.querySelector('[data-translation-view="original"]').click();
        assert.equal(model.translationView, 'original');
        assert.equal(toggle().getAttribute('aria-checked'), 'false');
        root.querySelector('[data-section-action="follow"]').click();
        assert.equal(toggle().getAttribute('aria-checked'), 'true');
        preferenceObservers.get('extensions.mktero.aiModel').callback('other');
        assert.equal(root.querySelector('#mktero-section-menu').hidden, true);
        assert.equal(toggle().getAttribute('aria-checked'), 'false');
        root.querySelector('[data-section-action="follow"]').click();
        await model.onSelectTranslationLanguage(model.translationTargetLanguage);
        assert.equal(model.translationView, 'translated');
        assert.equal(toggle().getAttribute('aria-checked'), 'true');
        root.querySelector('#mktero-translation-scope').click();
        visible = { from: model.translatedMarkdown.indexOf('Viewport 6.'), to: model.translatedMarkdown.length };
        const scroller = root.querySelector('.cm-scroller');
        // JSDOM has no layout. Simulate a scrollable surface for CodeMirror.
        let scrollTop = 0;
        Object.defineProperty(scroller, 'scrollTop', { get: () => scrollTop, set() {} });
        scroller.dispatchEvent(new win.WheelEvent('wheel', { deltaY: 30 }));
        scrollTop = 300;
        scroller.dispatchEvent(new win.Event('scroll'));
        const inFlight = dwell();
        const pending = await waitFor(() => providerRequests[first + 1]);
        assert.equal(JSON.parse(pending.body.messages.at(-1).content).length, 2);
        assert.deepEqual(placeholders().map(row => row.nextElementSibling.textContent), ['Viewport 6.', 'Viewport 7.']);
        assert.equal(view.editor.getMarkdown(), model.translatedMarkdown);
        root.querySelector('[data-translation-view="compare"]').click();
        assert.deepEqual(placeholders().map(row => row.previousElementSibling.textContent), ['Viewport 6.', 'Viewport 7.']);
        assert.equal(root.querySelector('.cm-mktero-translation-line').textContent, '区域 0.');
        await model.onSelectTranslationLanguage(model.translationTargetLanguage);
        assert.deepEqual(placeholders().map(row => row.nextElementSibling.textContent), ['Viewport 6.', 'Viewport 7.']);
        assert.equal(providerRequests.length, first + 2);
        assert.equal(root.querySelector('.markdown-translation-progress').hidden, true);
        assert.equal(root.querySelector('.markdown-translation-context').hidden, true);
        assert.equal(root.querySelector('.markdown-translation-toast').hidden, true);
        providerReplies.push(reply);
        await model.onTranslateDocument();
        await inFlight;
        assert.equal(placeholders().length, 0);
        assert.equal(pending.signal.aborted, true);
        assert.equal(model.translationCompletedBlocks, 8);
        assert.equal(providerRequests.length, first + 3);
        assert.equal(toggle(), null);
        assert.ok(root.querySelector('[data-section-action="document-again"]'));
        mainWindow.Zotero_Tabs.close('tab-12');
        toolbarButtons[0].click();
        const reopened = (await waitFor(() => mainWindow.tabRoot('tab-13'))).shadowRoot;
        await waitFor(() => readerPresentation.model !== model && readerPresentation.model.translationCompletedBlocks === 8);
        assert.equal(readerPresentation.model.translationView, 'translated');
        reopened.querySelector('#mktero-translation-scope').click();
        assert.equal(reopened.querySelector('#mktero-section-menu').hidden, false);
        assert.equal(reopened.querySelectorAll('[data-section-action="follow"]').length, 0);
        assert.ok(reopened.querySelector('[data-section-action="document-again"]'));
        assert.equal(providerRequests.length, first + 3);
    });

    await t.test('restores a translation available only as an attachment until the reader chooses another view', async () => {
        const requestCount = providerRequests.length;
        mainWindow.Zotero_Tabs.close('tab-13');
        await cache.put(cacheKey, { markdown, assets: [], sourceMap: [], extractedPages: 1, totalPages: 1 });
        await cache.deleteTranslation(cacheKey);
        await putCachedTranslation(cache, cacheKey, markdown, {
            targetLanguage: 'zh-CN', translatedMarkdown: '# 论文',
        });
        const open = async id => {
            toolbarButtons[0].click();
            const shadow = (await waitFor(() => mainWindow.tabRoot(id))).shadowRoot;
            await waitFor(() => readerPresentation.tabID === id && readerPresentation.model.status === 'ready');
            return shadow;
        };
        const original = await open('tab-14');
        await waitFor(() => readerPresentation.model.translationCachedLanguages.includes('ja-JP'));
        original.querySelector('[data-translation-view="translated"]').click();
        original.querySelector('[data-translation-language="ja-JP"]').click();
        await waitFor(() => readerPresentation.model.translationTargetLanguage === 'ja-JP');
        original.querySelector('[data-translation-view="compare"]').click();
        mainWindow.Zotero_Tabs.close('tab-14');

        const restored = await open('tab-15');
        await waitFor(() => readerPresentation.model.translationCachedLanguages.includes('ja-JP'));
        assert.equal(readerPresentation.model.translationView, 'compare');
        assert.match(restored.querySelector('.cm-content').textContent, /同期済みの論文/);
        mainWindow.Zotero_Tabs.close('tab-15');

        const delay = Promise.withResolvers();
        const relations = globalThis.Zotero.Relations;
        const lookup = relations.getByPredicateAndObject;
        relations.getByPredicateAndObject = async (...args) => {
            await delay.promise;
            return lookup(...args);
        };
        const pending = await open('tab-16');
        try {
            assert.equal(readerPresentation.model.translationView, 'original');
            pending.querySelector('[data-translation-view="compare"]').click();
        }
        finally {
            relations.getByPredicateAndObject = lookup;
            delay.resolve();
        }
        await waitFor(() => readerPresentation.model.translationCachedLanguages.includes('ja-JP'));
        assert.equal(readerPresentation.model.translationTargetLanguage, 'zh-CN');
        assert.match(pending.querySelector('.cm-content').textContent, /论文/);
        assert.equal(providerRequests.length, requestCount);
    });

    const targetObserverID = preferenceObservers.get(
        'extensions.mktero.aiTargetLanguage'
    ).id;
    globalThis.shutdown();
    assert.ok(unregisteredObservers.includes(targetObserverID));
});

test('uses the Zotero window AbortController when the plugin sandbox has none', {
    timeout: 5_000,
}, async t => {
    // Keep jsdom's host globals intact: its stylesheet loader also uses the
    // Node AbortController. Only the plugin sandbox should lack one.
    const context = vm.createContext({
        console,
        URL,
        TextEncoder,
        TextDecoder,
        ReadableStream,
        TransformStream,
        WritableStream,
        Blob,
        FormData,
        Response,
        Request,
        Headers,
        btoa,
        fetch: async () => { throw new Error('Unexpected network request'); },
        setTimeout,
        clearTimeout,
    });
    const alerts = [];
    const debugLogs = [];
    const actionsTagsEvents = [];
    let toolbarHandler;
    let resolveOpenedPreferences;
    const openedPreferences = new Promise(resolve => {
        resolveOpenedPreferences = resolve;
    });
    let controllersCreated = 0;
    const mainWindow = createMainWindow(class extends AbortController {
        constructor() {
            super();
            controllersCreated++;
        }
    }, alerts);
    context.Zotero = {
        version: '9.0.6',
        uiReadyPromise: Promise.resolve(),
        Profile: { dir: '/tmp/mktero-test-profile' },
        Session: { state: { windows: [] } },
        Prefs: {
            get(key) {
                if (key === 'extensions.mktero.cacheEnabled') return false;
                return '';
            },
        },
        Items: {
            getAsync: async () => ({
                id: 42,
                key: 'PDFKEY42',
                libraryID: 1,
                attachmentFilename: 'paper.pdf',
                parentItem: null,
                isPDFAttachment: () => true,
                getDisplayTitle: () => 'Paper',
                getFilePathAsync: async () => '/tmp/paper.pdf',
            }),
        },
        ActionsTags: {
            api: {
                actionManager: {
                    async dispatchActionByEvent(event, args) {
                        actionsTagsEvents.push({ event, args });
                    },
                },
            },
        },
        PreferencePanes: {
            register: async options => options.id,
            unregister() {},
        },
        Utilities: {
            Internal: {
                openPreferences(id) {
                    resolveOpenedPreferences(id);
                },
            },
        },
        Reader: {
            registerEventListener(_type, handler) {
                toolbarHandler = handler;
            },
        },
        getMainWindow: () => mainWindow,
        debug(message) {
            debugLogs.push(message);
        },
        logError() {},
    };
    context.IOUtils = {
        exists: async () => false,
        getChildren: async () => [],
        read: async () => new Uint8Array([1]),
        stat: async () => ({ size: 0 }),
        write: async () => {},
    };
    context.PathUtils = {
        join: path.join,
        parent: path.dirname,
        filename: path.basename,
    };
    context.__MKTERO_MARKDOWN_STYLES__ = readFileSync(
        new URL('../ui/markdown.css', import.meta.url),
        'utf8'
    );

    t.after(() => {
        context.shutdown?.();
        mainWindow.document.defaultView.close();
    });

    const { outputFiles } = await build({
        entryPoints: [fileURLToPath(new URL('../src/bootstrap.js', import.meta.url))],
        bundle: true,
        format: 'iife',
        platform: 'browser',
        target: ['firefox115'],
        write: false,
        plugins: [pdfjsBuiltinPolyfillPlugin()],
        define: { process: 'undefined', Buffer: 'undefined' },
    });
    vm.runInContext(outputFiles[0].text, context);
    // PDF.js bridges this during module evaluation. Remove only that sandbox
    // copy so runtime actions must still fall back to the Zotero window.
    delete context.AbortController;
    assert.equal(context.AbortController, undefined);
    await context.startup({
        id: 'mktero@tenglvjun.github.io',
        rootURI: 'resource://mktero/',
    });
    const appended = [];
    toolbarHandler({
        reader: { type: 'pdf', itemID: 42 },
        doc: createToolbarDocument(),
        append: button => appended.push(button),
    });

    appended[0].click();

    assert.deepEqual(alerts, []);
    assert.equal(await openedPreferences, 'mktero-preferences');
    assert.equal(context.AbortController, undefined);
    assert.ok(controllersCreated > 0);
    assert.ok(debugLogs.some(message => message.includes('conversion started for item 42')));
    assert.ok(debugLogs.some(message => message.includes('conversion failed for item 42')));
    assert.deepEqual(actionsTagsEvents, []);
});

function isCitationProviderURL(value) {
    return Boolean(citationProviderID(value));
}

function citationProviderID(value) {
    const hostname = new URL(String(value)).hostname;
    if (hostname === 'api.semanticscholar.org') return 'semantic-scholar';
    if (hostname === 'api.opencitations.net') return 'open-citations';
    if (hostname === 'api.openalex.org') return 'openalex';
    return '';
}

function createMainWindow(AbortController, alerts) {
    const { document } = new JSDOM(
        '<!doctype html><html><body></body></html>',
        { pretendToBeVisual: true }
    ).window;
    const tabs = new Map();
    let nextTabID = 1;
    const Zotero_Tabs = {
        add(options) {
            const id = `tab-${nextTabID++}`;
            const children = [];
            tabs.set(id, { options, children });
            return {
                id,
                container: {
                    appendChild(child) {
                        children.push(child);
                    },
                },
            };
        },
        select() {},
        rename() {},
        getState: () => [],
        close(tabID) {
            tabs.get(tabID)?.options.onClose?.();
            tabs.delete(tabID);
        },
    };
    return {
        AbortController,
        Zotero_Tabs,
        document,
        tabRoot(tabID) {
            return tabs.get(tabID)?.children[0] || null;
        },
        alert(message) {
            alerts.push(message);
        },
    };
}

function createObserverService() {
    const listeners = new Map();
    return {
        addObserver(observer, topic) {
            listeners.set(topic, observer);
        },
        removeObserver(observer, topic) {
            if (listeners.get(topic) === observer) listeners.delete(topic);
        },
        notifyObservers(subject, topic) {
            listeners.get(topic)?.observe(subject, topic);
        },
        count(topic) {
            return Number(listeners.has(topic));
        },
    };
}

function createZoteroNotifier() {
    let observer = null;
    let observerID = null;
    return {
        notifications: 0,
        registerObserver(nextObserver, _types, id) {
            observer = nextObserver;
            observerID = id;
            return id;
        },
        unregisterObserver(id) {
            if (id === observerID) {
                observer = null;
                observerID = null;
            }
        },
        notify(event, type) {
            this.notifications++;
            observer?.notify(event, type);
        },
        count() {
            return Number(Boolean(observer));
        },
    };
}

function headingTranslationReply(translatedMarkdown) {
    return body => JSON.stringify(
        JSON.parse(body.messages.at(-1).content).map(({ id, units }) => ({
            id,
            units: units.map(unit => ({ id: unit.id, translatedMarkdown })),
        }))
    );
}

async function putCachedTranslation(cache, documentKey, source, {
    targetLanguage,
    translatedMarkdown,
    partial = false,
}) {
    const service = new MarkdownTranslationService({
        cache,
        getSettings: () => getAISettings(globalThis.Zotero),
        aiGateway: {
            generateText: async ({ messages }) => ({
                text: partial ? '[]' : headingTranslationReply(
                    translatedMarkdown.replace(/^# /u, '')
                )({ messages }),
            }),
        },
    });
    const result = await service.translateDocument({
        documentKey, markdown: source, targetLanguage, forceRetranslate: true,
    });
    assert.equal(result.partial, partial);
    assert.equal(result.translatedMarkdown, translatedMarkdown);
    assert.equal(result.translationProfile, TRANSLATION_PROFILE_ID);
}

async function putOutdatedTranslation(cache, documentKey, source, targetLanguage) {
    const translationKey = await sha256Hex(new TextEncoder().encode(
        JSON.stringify({
            documentKey,
            source,
            provider: 'custom',
            protocol: 'openai-chat-completions',
            apiBase: 'https://ai.example.com/v1',
            model: 'test-chat',
            reasoning: 'none',
            targetLanguage,
            promptVersion: TRANSLATION_PROMPT_VERSION,
        })
    ));
    const translatedMarkdown = '# Outdated fixture text';
    await cache.putTranslation(documentKey, translationKey, {
        translatedMarkdown,
        comparisonMarkdown: `${source}\n\n${translatedMarkdown}`,
        blocks: [{ id: 'translation-0-0-7-heading', markdown: translatedMarkdown }],
        model: 'test-chat',
        targetLanguage,
        promptVersion: TRANSLATION_PROMPT_VERSION,
        partial: false,
        failedBlocks: [],
    });
}

function startTranslation(shadow, expected = /Translate document/) {
    const trigger = shadow.querySelector('#mktero-translation-scope');
    assert.equal(trigger.hidden, false);
    assert.equal(shadow.querySelector('#mktero-translate-document').hidden, true);
    trigger.click();
    const action = shadow.querySelector('[data-section-action="document"]');
    assert.match(action.textContent, expected);
    action.click();
}

async function waitFor(read, { attempts = 100 } = {}) {
    for (let attempt = 0; attempt < attempts; attempt++) {
        const value = read();
        if (value) return value;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('Timed out waiting for the bootstrap test state');
}

function captureGlobals(names) {
    return new Map(names.map(name => [name, globalThis[name]]));
}

function restoreGlobals(values) {
    for (const [name, value] of values) {
        if (value === undefined) delete globalThis[name];
        else globalThis[name] = value;
    }
}

function createNodeIOUtils() {
    const atomicWrite = async (filePath, data, temporaryPath) => {
        if (!temporaryPath) {
            await writeFile(filePath, data);
            return;
        }
        await writeFile(temporaryPath, data);
        await rename(temporaryPath, filePath);
    };
    return {
        async exists(filePath) {
            try {
                await access(filePath);
                return true;
            }
            catch {
                return false;
            }
        },
        makeDirectory: (filePath, options = {}) => mkdir(filePath, {
            recursive: options.ignoreExisting !== false,
        }),
        read: async filePath => new Uint8Array(await readFile(filePath)),
        readUTF8: filePath => readFile(filePath, 'utf8'),
        getChildren: async filePath => (await readdir(filePath))
            .map(name => path.join(filePath, name)),
        stat: async filePath => {
            const value = await stat(filePath);
            return {
                type: value.isDirectory() ? 'directory' : 'regular',
                size: value.size,
            };
        },
        remove: (filePath, options = {}) => rm(filePath, {
            recursive: Boolean(options.recursive),
            force: Boolean(options.ignoreAbsent),
        }),
        write: (filePath, data, options = {}) => (
            atomicWrite(filePath, data, options.tmpPath)
        ),
        writeUTF8: (filePath, data, options = {}) => (
            atomicWrite(filePath, data, options.tmpPath)
        ),
    };
}

function createToolbarDocument() {
    return {
        createElement() {
            let click;
            return {
                dataset: {},
                children: [],
                setAttribute() {},
                appendChild(child) {
                    this.children.push(child);
                    return child;
                },
                addEventListener(type, handler) {
                    if (type === 'click') click = handler;
                },
                click() {
                    click?.();
                },
            };
        },
        createElementNS(_namespace, tagName) {
            return this.createElement(tagName);
        },
    };
}

function createCanvasContext() {
    const context = {};
    for (const method of [
        'arc',
        'beginPath',
        'clearRect',
        'closePath',
        'fill',
        'fillText',
        'lineTo',
        'moveTo',
        'restore',
        'save',
        'scale',
        'setTransform',
        'stroke',
        'translate',
    ]) {
        context[method] = () => {};
    }
    return context;
}
