import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import * as preferencesUI from '../src/ui/preferences.js';
import {
    withSuccessfulClearNotification,
} from '../src/cache/cache-events.js';

const {
    createCombinedLocalCache,
    createPreferencesController,
    formatCacheStats,
} = preferencesUI;

function withoutServiceSourceWrites(writes) {
    return writes.filter(write => (
        !String(write.key).includes('ServiceSource')
    ));
}

test('formats cache statistics for the preferences pane', () => {
    assert.equal(
        formatCacheStats({ entries: 0, sizeBytes: 0 }),
        'Cache cleared'
    );
    assert.equal(
        formatCacheStats({ entries: 2, sizeBytes: 1536 }),
        '2 local cache entries, 1.5 KB'
    );
});

test('combines every local cache usage and clears every store', async () => {
    const cleared = [];
    const cache = createCombinedLocalCache([{
        getStats: async () => ({ entries: 2, sizeBytes: 1536 }),
        clear: async () => { cleared.push('markdown'); },
    }, {
        getStats: async () => ({ entries: 3, sizeBytes: 2560 }),
        clear: async () => { cleared.push('pdf-index'); },
    }, {
        getStats: async () => ({ entries: 4, sizeBytes: 4096 }),
        clear: async () => { cleared.push('translations'); },
    }, {
        getStats: async () => ({ entries: 5, sizeBytes: 1024 }),
        clear: async () => { cleared.push('citations'); },
    }]);

    assert.deepEqual(await cache.getStats(), {
        entries: 14,
        sizeBytes: 9216,
    });
    await cache.clear();
    assert.deepEqual(cleared.sort(), [
        'citations',
        'markdown',
        'pdf-index',
        'translations',
    ]);
});

test('loads cache usage and clears it from the preferences pane', async () => {
    const status = createControl({ textContent: '' });
    const button = {
        disabled: false,
        addEventListener(_type, listener) {
            this.listener = listener;
        },
    };
    const document = {
        getElementById(id) {
            if (id === 'mktero-cache-status') return status;
            if (id === 'mktero-clear-cache') return button;
        },
    };
    let stats = { entries: 2, sizeBytes: 1536 };
    let clearCalls = 0;
    let finishClear;
    const cache = {
        getStats: async () => stats,
        clear: async () => {
            clearCalls++;
            await new Promise(resolve => {
                finishClear = resolve;
            });
            stats = { entries: 0, sizeBytes: 0 };
        },
    };
    const controller = createPreferencesController({
        document,
        zotero: { logError: assert.fail },
        cache,
        confirmClearCache: async () => true,
    });

    await controller.init();
    assert.equal(status.textContent, '2 local cache entries, 1.5 KB');
    assert.equal(status.attributes['aria-busy'], 'false');

    const clearing = button.listener();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(clearCalls, 1);
    assert.equal(button.disabled, true);
    assert.equal(status.textContent, 'Clearing cache...');
    assert.equal(status.attributes['aria-busy'], 'true');

    finishClear();
    await clearing;
    assert.equal(button.disabled, false);
    assert.equal(status.textContent, 'Cache cleared');
    assert.equal(status.attributes['aria-busy'], 'false');
});

test('notifies after Markdown cache deletion when another cache fails', async () => {
    const notifications = [];
    const cache = createCombinedLocalCache([
        withSuccessfulClearNotification({
            getStats: async () => ({ entries: 1, sizeBytes: 10 }),
            clear: async () => {},
        }, () => notifications.push('markdown-cleared')),
        {
            getStats: async () => ({ entries: 1, sizeBytes: 10 }),
            clear: async () => { throw new Error('PDF index unavailable'); },
        },
    ]);

    await assert.rejects(() => cache.clear(), /PDF index unavailable/);
    assert.deepEqual(notifications, ['markdown-cleared']);
});

test('restores cache controls when clearing the cache fails', async () => {
    const status = createControl({ textContent: '' });
    const button = createControl();
    const document = {
        getElementById(id) {
            if (id === 'mktero-cache-status') return status;
            if (id === 'mktero-clear-cache') return button;
        },
    };
    const failure = new Error('cache unavailable');
    let loggedError;
    const controller = createPreferencesController({
        document,
        zotero: { logError: error => { loggedError = error; } },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => { throw failure; },
        },
        confirmClearCache: async () => true,
    });

    await controller.init();
    await button.dispatch('click');

    assert.equal(loggedError, failure);
    assert.equal(button.disabled, false);
    assert.equal(status.textContent, 'Cache could not be cleared');
    assert.equal(status.attributes['aria-busy'], 'false');
});

test('configures the Markdown reader font size from preferences', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <input id="mktero-reader-font-size" type="range" min="16" max="22">
            <output id="mktero-reader-font-size-value"></output>
             <select id="mktero-reader-font-family">
                <option value="system-serif">System serif</option>
                <option value="georgia">Georgia</option>
                <option value="cambria">Cambria</option>
            </select>
            <select id="mktero-reader-line-height">
                <option value="tight">Tight</option>
                <option value="standard">Standard</option>
                <option value="loose">Loose</option>
            </select>
            <select id="mktero-reader-width">
                <option value="narrow">Narrow</option>
                <option value="standard">Standard</option>
                <option value="wide">Wide</option>
            </select>
            <select id="mktero-reader-alignment">
                <option value="justify">Justified</option>
                <option value="start">Left</option>
            </select>
            <input id="mktero-reader-source-peek" type="checkbox">
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const writes = [];
    const zotero = {
        Prefs: {
            get: key => key === 'extensions.mktero.readerFontSize' ? 20 : null,
            set: (key, value, global) => writes.push({ key, value, global }),
        },
        logError: assert.fail,
    };
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero,
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    const input = dom.window.document.getElementById('mktero-reader-font-size');
    const value = dom.window.document.getElementById(
        'mktero-reader-font-size-value'
    );
    assert.equal(input.value, '20');
    assert.equal(value.textContent, '20 px');

    input.value = '22';
    input.dispatchEvent(new dom.window.Event('input'));
    assert.deepEqual(withoutServiceSourceWrites(writes), [{
        key: 'extensions.mktero.readerFontSize',
        value: 22,
        global: true,
    }]);
    assert.equal(value.textContent, '22 px');

    const font = dom.window.document.getElementById('mktero-reader-font-family');
    assert.equal(input.min, '14');
    assert.equal(input.max, '28');
    assert.equal(font.value, 'system-serif');
    font.value = 'cambria';
    font.dispatchEvent(new dom.window.Event('change'));
    const lineHeight = dom.window.document.getElementById(
        'mktero-reader-line-height'
    );
    assert.equal(lineHeight.value, 'standard');
    lineHeight.value = 'loose';
    lineHeight.dispatchEvent(new dom.window.Event('change'));
    const width = dom.window.document.getElementById('mktero-reader-width');
    assert.equal(width.value, 'standard');
    width.value = 'narrow';
    width.dispatchEvent(new dom.window.Event('change'));
    const alignment = dom.window.document.getElementById(
        'mktero-reader-alignment'
    );
    assert.equal(alignment.value, 'start');
    alignment.value = 'justify';
    alignment.dispatchEvent(new dom.window.Event('change'));
    const sourcePeek = dom.window.document.getElementById(
        'mktero-reader-source-peek'
    );
    assert.equal(sourcePeek.checked, true);
    sourcePeek.checked = false;
    sourcePeek.dispatchEvent(new dom.window.Event('change'));
    assert.deepEqual(withoutServiceSourceWrites(writes), [
        {
            key: 'extensions.mktero.readerFontSize',
            value: 22,
            global: true,
        },
        {
            key: 'extensions.mktero.readerFont',
            value: 'cambria',
            global: true,
        },
        {
            key: 'extensions.mktero.readerLineHeight',
            value: 'loose',
            global: true,
        },
        {
            key: 'extensions.mktero.readerWidth',
            value: 'narrow',
            global: true,
        },
        {
            key: 'extensions.mktero.readerAlignment',
            value: 'justify',
            global: true,
        },
        {
            key: 'extensions.mktero.readerSourcePeek',
            value: false,
            global: true,
        },
    ]);

    controller.destroy();
    input.value = '21';
    input.dispatchEvent(new dom.window.Event('input'));
    font.value = 'georgia';
    font.dispatchEvent(new dom.window.Event('change'));
    sourcePeek.checked = true;
    sourcePeek.dispatchEvent(new dom.window.Event('change'));
    assert.equal(withoutServiceSourceWrites(writes).length, 6);
});

test('synchronizes paper preferences without writing on initialization', async t => {
    const markup = await readFile(new URL('../ui/preferences.xhtml', import.meta.url), 'utf8');
    const { window } = new JSDOM(markup, { contentType: 'application/xhtml+xml' });
    const { document } = window;
    const key = 'extensions.mktero.readerTheme';
    const weightKey = 'extensions.mktero.readerFontWeight';
    const values = new Map([[key, 'invalid'], [weightKey, '500']]);
    const observers = new Map();
    const writes = [];
    const Prefs = {
        get: name => values.get(name),
        set(name, value, global) {
            if (name === key || name === weightKey) writes.push([name, value, global]);
            values.set(name, value);
            observers.get(name)?.(value);
        },
        registerObserver(name, callback) {
            observers.set(name, callback);
            return name;
        },
        unregisterObserver: name => observers.delete(name),
    };
    const controller = createPreferencesController({
        document, zotero: { Prefs, logError: assert.fail }, accountFetch: assert.fail,
        cache: { getStats: async () => ({ entries: 0, sizeBytes: 0 }) },
    });
    t.after(() => { controller.destroy(); window.close(); });
    await controller.init();
    const theme = document.getElementById('mktero-reader-theme');
    const weight = document.getElementById('mktero-reader-font-weight');
    assert.deepEqual([...theme.options].map(option => option.value), [
        'auto', 'soft', 'white', 'snow', 'sepia', 'dark',
    ]);
    assert.deepEqual([...weight.options].map(option => option.value), ['400', '500', '600']);
    for (const input of [theme, weight]) {
        assert.ok(input.labels[0].textContent.trim());
        const help = document.getElementById(input.getAttribute('aria-describedby'));
        assert.ok(help.textContent.trim());
    }
    assert.equal(theme.value, 'auto');
    assert.equal(weight.value, '500');
    assert.deepEqual(writes, []);
    theme.value = 'white';
    theme.dispatchEvent(new window.Event('change'));
    assert.deepEqual(writes, [[key, 'white', true]]);
    Prefs.set(weightKey, '600', true);
    assert.equal(weight.value, '600');
    assert.equal(writes.length, 2);
    controller.destroy();
    assert.equal(observers.has(key) || observers.has(weightKey), false);
    weight.value = '400';
    weight.dispatchEvent(new window.Event('change'));
    assert.equal(writes.length, 2);
    await controller.init();
    assert.equal(weight.value, '600');
    assert.equal(theme.value, 'white');
    weight.value = '500';
    weight.dispatchEvent(new window.Event('change'));
    assert.deepEqual(writes.slice(2), [[weightKey, '500', true]]);
    Prefs.set(key, 'snow', true);
    assert.equal(theme.value, 'snow');
});

test('defaults double-click correction to off and remembers a manual choice', async t => {
    const markup = await readFile(new URL('../ui/preferences.xhtml', import.meta.url), 'utf8');
    const { window } = new JSDOM(markup, { contentType: 'application/xhtml+xml' });
    const { document } = window;
    const pref = 'extensions.mktero.readerDoubleClickCorrection';
    const prefs = new Map();
    const writes = [];
    const controller = createPreferencesController({
        document,
        zotero: {
            Prefs: {
                get: key => prefs.get(key),
                set(key, value, global) {
                    prefs.set(key, value);
                    if (key === pref) writes.push({ value, global });
                },
            },
            logError: assert.fail,
        },
        cache: { getStats: async () => ({ entries: 0, sizeBytes: 0 }) },
        accountFetch: assert.fail,
    });
    t.after(() => { controller.destroy(); window.close(); });

    await controller.init();
    const input = document.querySelector('#mktero-general-section #mktero-reader-double-click-correction');
    assert.ok(input, 'The switch is available under General');
    assert.match(input.labels[0].textContent, /Double-click to correct while reading/);
    assert.equal(input.checked, false);
    input.click();
    assert.equal(input.checked, true);
    assert.deepEqual(writes, [{ value: true, global: true }]);
    controller.destroy();

    input.click();
    assert.equal(prefs.get(pref), true);
    await controller.init();
    assert.equal(input.checked, true);
    input.click();
    assert.deepEqual(writes, [{ value: true, global: true }, { value: false, global: true }]);

    controller.destroy();
    prefs.set(pref, 'true');
    await controller.init();
    assert.equal(input.checked, false);
});

test('switches one conversion API key field with the selected provider', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-conversion-provider">
                <option value="mktero">Mktero</option>
                <option value="mineru">MinerU</option>
                <option value="mistral">Mistral OCR 4.1</option>
            </select>
            <input id="mktero-api-key">
            <a id="mktero-api-key-manage"></a>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const values = new Map([
        ['extensions.mktero.conversionProvider', 'mistral'],
        ['extensions.mktero.mineruApiKey', 'mineru-secret'],
        ['extensions.mktero.mistralApiKey', 'mistral-secret'],
    ]);
    const writes = [];
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value, global) => writes.push({ key, value, global }),
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    assert.equal(
        dom.window.document.getElementById('mktero-conversion-provider').value,
        'mistral'
    );
    assert.equal(
        dom.window.document.getElementById('mktero-api-key').value,
        'mistral-secret'
    );
    assert.equal(
        dom.window.document.getElementById('mktero-api-key-manage').href,
        'https://console.mistral.ai/api-keys/'
    );

    const provider = dom.window.document.getElementById(
        'mktero-conversion-provider'
    );
    provider.value = 'mineru';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(
        dom.window.document.getElementById('mktero-api-key').value,
        'mineru-secret'
    );
    assert.equal(
        dom.window.document.getElementById('mktero-api-key-manage').href,
        'https://mineru.net/apiManage/token'
    );

    const apiKey = dom.window.document.getElementById('mktero-api-key');
    apiKey.value = 'updated-mineru-secret';
    apiKey.dispatchEvent(new dom.window.Event('change'));
    assert.deepEqual(withoutServiceSourceWrites(writes), [{
        key: 'extensions.mktero.conversionProvider',
        value: 'mineru',
        global: true,
    }, {
        key: 'extensions.mktero.mineruApiKey',
        value: 'updated-mineru-secret',
        global: true,
    }]);

    controller.destroy();
    provider.value = 'mistral';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(apiKey.value, 'updated-mineru-secret');
});

test('tests the current AI SDK settings without exposing the key', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-ai-provider">
                <option value="custom">Custom</option>
            </select>
            <select id="mktero-ai-protocol">
                <option value="openai-chat-completions">OpenAI Chat Completions</option>
            </select>
            <input id="mktero-ai-api-base" value="https://api.example.com/v1">
            <input id="mktero-ai-api-key" value="private-token">
            <input id="mktero-ai-model" value="example-chat">
            <select id="mktero-ai-reasoning">
                <option value="none">Off</option>
                <option value="high" selected>High</option>
            </select>
            <select id="mktero-ai-target-language">
                <option value="zh-CN">Simplified Chinese</option>
            </select>
            <input id="mktero-ai-request-timeout" value="600">
            <input id="mktero-ai-streaming" type="checkbox" checked>
            <input id="mktero-ai-auto-translate-selection" type="checkbox" checked>
            <button id="mktero-ai-test"></button>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    let testedSettings;
    const alerts = [];
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => (
                    key === 'extensions.mktero.aiReasoning' ? 'high' : undefined
                ),
            },
            logError: () => {},
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
        testAIConnection: async settings => {
            testedSettings = settings;
            return { text: 'OK' };
        },
        notifyAITestResult: alert => alerts.push(alert),
    });

    await controller.init();
    dom.window.document.getElementById('mktero-ai-test').click();
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(testedSettings.apiBase, 'https://api.example.com/v1');
    assert.equal(testedSettings.provider, 'custom');
    assert.equal(testedSettings.protocol, 'openai-chat-completions');
    assert.equal(testedSettings.apiKey, 'private-token');
    assert.equal(testedSettings.model, 'example-chat');
    assert.equal(testedSettings.reasoning, 'high');
    assert.equal(testedSettings.requestTimeoutMs, 600_000);
    assert.equal(testedSettings.maxOutputTokens, 0);
    assert.equal(
        dom.window.document.getElementById('mktero-ai-request-timeout').max,
        '3600'
    );
    assert.equal(
        dom.window.document.getElementById('mktero-ai-request-timeout').value,
        '600'
    );
    assert.equal(testedSettings.streaming, true);
    assert.equal(testedSettings.autoTranslateSelection, true);
    assert.equal(
        dom.window.document.getElementById('mktero-ai-test')
            .getAttribute('aria-label'),
        'Test connection'
    );
    assert.equal(
        dom.window.document.getElementById('mktero-ai-test')
            .querySelector('svg[data-lucide="zap"]') instanceof
            dom.window.SVGElement,
        true
    );
    assert.deepEqual(alerts, [{
        title: 'Test connection',
        message: 'Connection successful',
    }]);
    assert.doesNotMatch(JSON.stringify(alerts), /private-token/);
    controller.destroy();
});

test('shows legacy OpenAI-compatible settings as custom Chat Completions', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-ai-provider">
                <option value="openai">OpenAI</option>
                <option value="custom">Custom</option>
            </select>
            <select id="mktero-ai-protocol">
                <option value="openai-responses">OpenAI Responses</option>
                <option value="openai-chat-completions">Chat Completions</option>
                <option value="open-responses">Open Responses</option>
                <option value="anthropic-messages">Anthropic Messages</option>
                <option value="google-generative-ai">Google</option>
            </select>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const values = new Map([
        ['extensions.mktero.aiProvider', 'openai-compatible'],
        ['extensions.mktero.aiProtocol', 'openai-responses'],
    ]);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: { get: key => values.get(key) },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();

    assert.equal(
        dom.window.document.getElementById('mktero-ai-provider').value,
        'custom'
    );
    assert.equal(
        dom.window.document.getElementById('mktero-ai-protocol').value,
        'openai-chat-completions'
    );
    controller.destroy();
});

test('localizes preferences from Zotero without storing a language choice', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <h2 data-i18n="preferences.features.title"></h2>
            <strong data-i18n="preferences.cache.usageLabel"></strong>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache" data-i18n="preferences.cache.clear"></button>
        </section>
    </body>`);
    const { document } = dom.window;
    const zotero = {
        locale: 'zh-CN',
        Prefs: {
            set(key) {
                if (String(key).includes('ServiceSource')) return;
                assert.fail(key);
            },
        },
        logError: assert.fail,
    };
    const controller = createPreferencesController({
        document,
        zotero,
        cache: {
            getStats: async () => ({ entries: 2, sizeBytes: 1536 }),
            clear: async () => {},
        },
    });

    await controller.init();
    assert.equal(document.querySelector('h2').textContent, 'Markdown 转换');
    assert.equal(
        document.getElementById('mktero-cache-status').textContent,
        '2 个本地缓存条目，1.5 KB'
    );

    controller.destroy();
});

test('paints preference controls before cache statistics finish', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <h2 data-i18n="preferences.features.title"></h2>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache" data-i18n="preferences.cache.clear"></button>
        </section>
    </body>`);
    const { document } = dom.window;
    let releaseStats;
    const statsReady = new Promise(resolve => {
        releaseStats = resolve;
    });
    const controller = createPreferencesController({
        document,
        zotero: {
            locale: 'zh-CN',
            Prefs: {
                set(key) {
                    if (String(key).includes('ServiceSource')) return;
                    assert.fail(key);
                },
            },
            logError: assert.fail,
        },
        cache: {
            getStats: () => statsReady.then(() => ({ entries: 2, sizeBytes: 1536 })),
            clear: async () => {},
        },
    });

    const pending = controller.start();
    assert.equal(document.querySelector('h2').textContent, 'Markdown 转换');
    assert.equal(document.getElementById('mktero-cache-status').textContent, '');
    releaseStats();
    await pending;
    assert.equal(
        document.getElementById('mktero-cache-status').textContent,
        '2 个本地缓存条目，1.5 KB'
    );
    controller.destroy();
});

test('initializes an imported preferences fragment from Zotero capture-phase load', async () => {
    assert.equal(typeof preferencesUI.registerPreferencesPaneLoader, 'function');
    const dom = new JSDOM('<!doctype html><div id="mktero-preferences-pane"></div>');
    const pane = dom.window.document.getElementById('mktero-preferences-pane');
    let initializeCalls = 0;
    let cleanupCalls = 0;
    const dispose = preferencesUI.registerPreferencesPaneLoader({
        document: dom.window.document,
        initialize: async () => {
            initializeCalls++;
            return () => { cleanupCalls++; };
        },
    });

    let initialization;
    const load = new dom.window.Event('load');
    load.waitUntil = promise => { initialization = promise; };
    pane.dispatchEvent(load);
    await initialization;

    pane.dispatchEvent(new dom.window.Event('load'));
    assert.equal(initializeCalls, 1);
    pane.dispatchEvent(new dom.window.Event('unload'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cleanupCalls, 1);

    const reload = new dom.window.Event('load');
    reload.waitUntil = promise => { initialization = promise; };
    pane.dispatchEvent(reload);
    await initialization;
    assert.equal(initializeCalls, 2);
    dispose();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cleanupCalls, 2);

    const replacementPane = dom.window.document.createElement('div');
    replacementPane.id = 'mktero-preferences-pane';
    dom.window.document.body.append(replacementPane);
    replacementPane.dispatchEvent(new dom.window.Event('load'));
    assert.equal(initializeCalls, 2);
});

test('switches preference sections with the tab list', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <div id="mktero-pref-tablist" role="tablist">
                <button id="mktero-tab-conversion" class="mktero-pref-tab" type="button"
                        role="tab" aria-selected="true"
                        aria-controls="mktero-conversion-section" tabindex="0">PDF</button>
                <button id="mktero-tab-ai" class="mktero-pref-tab" type="button"
                        role="tab" aria-selected="false"
                        aria-controls="mktero-ai-section" tabindex="-1">AI</button>
            </div>
            <div id="mktero-conversion-section" role="tabpanel"></div>
            <div id="mktero-ai-section" role="tabpanel" hidden></div>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const { document } = dom.window;
    const controller = createPreferencesController({
        document,
        zotero: {
            Prefs: { get: () => undefined },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    const conversionTab = document.getElementById('mktero-tab-conversion');
    const aiTab = document.getElementById('mktero-tab-ai');
    const conversion = document.getElementById('mktero-conversion-section');
    const ai = document.getElementById('mktero-ai-section');
    assert.equal(document.getElementById('mktero-pref-tablist')
        .getAttribute('aria-label'), 'Settings sections');
    assert.equal(conversion.hidden, false);
    assert.equal(ai.hidden, true);

    aiTab.click();
    assert.equal(aiTab.getAttribute('aria-selected'), 'true');
    assert.equal(conversionTab.getAttribute('aria-selected'), 'false');
    assert.equal(conversion.hidden, true);
    assert.equal(ai.hidden, false);

    conversionTab.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'ArrowRight',
        bubbles: true,
    }));
    assert.equal(ai.hidden, false);
    controller.destroy();
});

test('toggles the AI advanced settings disclosure', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <button id="mktero-ai-advanced-toggle"
                    type="button"
                    aria-expanded="false"
                    aria-controls="mktero-ai-advanced">Advanced</button>
            <div id="mktero-ai-advanced" hidden></div>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const { document } = dom.window;
    const controller = createPreferencesController({
        document,
        zotero: {
            Prefs: { get: () => undefined },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    const toggle = document.getElementById('mktero-ai-advanced-toggle');
    const panel = document.getElementById('mktero-ai-advanced');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(panel.hidden, true);

    toggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(panel.hidden, false);

    toggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(panel.hidden, true);

    controller.destroy();
    toggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
});

test('isolates AI connection settings per provider and restores the previous slot', async () => {
    const values = new Map([
        ['extensions.mktero.aiProvider', 'openai'],
        ['extensions.mktero.aiProtocol', 'openai-responses'],
        ['extensions.mktero.aiApiBase', 'https://api.openai.com/v1'],
        ['extensions.mktero.aiApiKey', 'openai-secret'],
        ['extensions.mktero.aiModel', 'gpt-5-pro'],
        ['extensions.mktero.aiReasoning', 'high'],
        ['extensions.mktero.aiRequestTimeoutMs', 45_000],
        ['extensions.mktero.aiStreaming', false],
    ]);
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <div id="mktero-ai-settings">
                <input id="mktero-ai-streaming" type="checkbox">
                <select id="mktero-ai-provider">
                    <option value="openai">OpenAI</option>
                    <option value="deepseek">DeepSeek</option>
                    <option value="custom">Custom</option>
                </select>
                <select id="mktero-ai-protocol">
                    <option value="openai-responses">Responses</option>
                    <option value="openai-chat-completions">Chat</option>
                </select>
                <div id="mktero-ai-api-base-row" hidden>
                    <input id="mktero-ai-api-base" value="https://api.openai.com/v1">
                </div>
                <input id="mktero-ai-model" value="gpt-5-pro">
                <input id="mktero-ai-api-key" value="openai-secret">
                <div id="mktero-ai-protocol-row" hidden></div>
                <select id="mktero-ai-reasoning">
                    <option value="none">Off</option>
                    <option value="high">High</option>
                </select>
                <input id="mktero-ai-request-timeout" value="45">
            </div>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    const document = dom.window.document;
    const provider = document.getElementById('mktero-ai-provider');
    const apiBase = document.getElementById('mktero-ai-api-base');
    const apiBaseRow = document.getElementById('mktero-ai-api-base-row');
    const protocolRow = document.getElementById('mktero-ai-protocol-row');
    const model = document.getElementById('mktero-ai-model');
    const apiKey = document.getElementById('mktero-ai-api-key');
    const streaming = document.getElementById('mktero-ai-streaming');
    const timeout = document.getElementById('mktero-ai-request-timeout');
    assert.equal(apiBaseRow.hidden, true);
    assert.equal(protocolRow.hidden, true);

    provider.value = 'deepseek';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(model.value, '');
    assert.equal(apiKey.value, '');
    assert.equal(streaming.checked, true);
    assert.equal(timeout.value, '600');
    assert.equal(apiBase.value, 'https://api.deepseek.com');
    assert.equal(apiBaseRow.hidden, true);

    model.value = 'deepseek-v4-pro';
    apiKey.value = 'deepseek-secret';
    streaming.checked = false;
    provider.value = 'openai';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(model.value, 'gpt-5-pro');
    assert.equal(apiKey.value, 'openai-secret');
    assert.equal(streaming.checked, false);
    assert.equal(timeout.value, '45');
    assert.equal(apiBase.value, 'https://api.openai.com/v1');

    provider.value = 'deepseek';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(model.value, 'deepseek-v4-pro');
    assert.equal(apiKey.value, 'deepseek-secret');
    assert.equal(streaming.checked, false);

    provider.value = 'custom';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(apiBaseRow.hidden, false);
    assert.equal(protocolRow.hidden, false);
    assert.equal(apiBase.value, '');
    assert.equal(model.value, '');
    controller.destroy();
});

test('lets Moonshot use the China API endpoint', async () => {
    const values = new Map([
        ['extensions.mktero.aiProvider', 'moonshotai'],
        ['extensions.mktero.aiProtocol', 'openai-chat-completions'],
        ['extensions.mktero.aiApiBase', 'https://api.moonshot.ai/v1'],
        ['extensions.mktero.aiApiKey', 'moonshot-secret'],
        ['extensions.mktero.aiModel', 'kimi-k3'],
    ]);
    const writes = [];
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-ai-provider">
                <option value="openai">OpenAI</option>
                <option value="moonshotai">Moonshot</option>
                <option value="minimax">MiniMax</option>
            </select>
            <select id="mktero-ai-protocol">
                <option value="openai-chat-completions">Chat</option>
            </select>
            <div id="mktero-ai-moonshot-endpoint-row" hidden>
                <select id="mktero-ai-moonshot-endpoint">
                    <option value="international">International</option>
                    <option value="china">China</option>
                </select>
            </div>
            <div id="mktero-ai-api-base-row" hidden>
                <input id="mktero-ai-api-base" value="https://api.moonshot.ai/v1">
            </div>
            <div id="mktero-ai-protocol-row" hidden></div>
            <input id="mktero-ai-model" value="kimi-k3">
            <input id="mktero-ai-api-key" value="moonshot-secret">
            <select id="mktero-ai-reasoning">
                <option value="none">Off</option>
            </select>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value, global) => {
                    writes.push({ key, value, global });
                    values.set(key, value);
                },
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    const document = dom.window.document;
    const row = document.getElementById('mktero-ai-moonshot-endpoint-row');
    const endpoint = document.getElementById('mktero-ai-moonshot-endpoint');
    const provider = document.getElementById('mktero-ai-provider');
    assert.equal(row.hidden, false);
    assert.equal(endpoint.value, 'international');

    endpoint.value = 'china';
    endpoint.dispatchEvent(new dom.window.Event('change'));
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://api.moonshot.cn/v1'
    );
    assert.equal(
        document.getElementById('mktero-ai-api-base').value,
        'https://api.moonshot.cn/v1'
    );

    provider.value = 'minimax';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(row.hidden, true);
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://api.minimax.io/anthropic/v1'
    );

    endpoint.value = 'international';
    endpoint.dispatchEvent(new dom.window.Event('change'));
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://api.minimax.io/anthropic/v1'
    );

    provider.value = 'moonshotai';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(row.hidden, false);
    assert.equal(endpoint.value, 'china');
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://api.moonshot.cn/v1'
    );

    controller.destroy();
});

test('lets MiniMax use the China API endpoint', async () => {
    const values = new Map([
        ['extensions.mktero.aiProvider', 'minimax'],
        ['extensions.mktero.aiProtocol', 'anthropic-messages'],
        ['extensions.mktero.aiApiBase', 'https://api.minimax.io/anthropic/v1'],
        ['extensions.mktero.aiApiKey', 'minimax-secret'],
        ['extensions.mktero.aiModel', 'MiniMax-M3'],
    ]);
    const writes = [];
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-ai-provider">
                <option value="openai">OpenAI</option>
                <option value="moonshotai">Moonshot</option>
                <option value="minimax">MiniMax</option>
            </select>
            <select id="mktero-ai-protocol">
                <option value="openai-chat-completions">Chat</option>
                <option value="anthropic-messages">Anthropic</option>
            </select>
            <div id="mktero-ai-moonshot-endpoint-row" hidden>
                <select id="mktero-ai-moonshot-endpoint">
                    <option value="international">International</option>
                    <option value="china">China</option>
                </select>
            </div>
            <div id="mktero-ai-minimax-endpoint-row" hidden>
                <select id="mktero-ai-minimax-endpoint">
                    <option value="international">International</option>
                    <option value="china">China</option>
                </select>
            </div>
            <div id="mktero-ai-api-base-row" hidden>
                <input id="mktero-ai-api-base" value="https://api.minimax.io/anthropic/v1">
            </div>
            <div id="mktero-ai-protocol-row" hidden></div>
            <input id="mktero-ai-model" value="MiniMax-M3">
            <input id="mktero-ai-api-key" value="minimax-secret">
            <select id="mktero-ai-reasoning">
                <option value="none">Off</option>
            </select>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value, global) => {
                    writes.push({ key, value, global });
                    values.set(key, value);
                },
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    const document = dom.window.document;
    const moonshotRow = document.getElementById('mktero-ai-moonshot-endpoint-row');
    const row = document.getElementById('mktero-ai-minimax-endpoint-row');
    const endpoint = document.getElementById('mktero-ai-minimax-endpoint');
    const provider = document.getElementById('mktero-ai-provider');
    assert.equal(moonshotRow.hidden, true);
    assert.equal(row.hidden, false);
    assert.equal(endpoint.value, 'international');

    endpoint.value = 'china';
    endpoint.dispatchEvent(new dom.window.Event('change'));
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://api.minimax.cn/anthropic/v1'
    );
    assert.equal(
        document.getElementById('mktero-ai-api-base').value,
        'https://api.minimax.cn/anthropic/v1'
    );

    provider.value = 'openai';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(row.hidden, true);
    assert.equal(moonshotRow.hidden, true);
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://api.openai.com/v1'
    );

    endpoint.value = 'international';
    endpoint.dispatchEvent(new dom.window.Event('change'));
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://api.openai.com/v1'
    );

    provider.value = 'minimax';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(row.hidden, false);
    assert.equal(moonshotRow.hidden, true);
    assert.equal(endpoint.value, 'china');
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://api.minimax.cn/anthropic/v1'
    );

    controller.destroy();
});

test('lets Alibaba use the China API endpoint', async () => {
    const values = new Map([
        ['extensions.mktero.aiProvider', 'alibaba'],
        ['extensions.mktero.aiProtocol', 'openai-chat-completions'],
        ['extensions.mktero.aiApiBase',
            'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'],
        ['extensions.mktero.aiApiKey', 'alibaba-secret'],
        ['extensions.mktero.aiModel', 'qwen-plus'],
    ]);
    const writes = [];
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-ai-provider">
                <option value="openai">OpenAI</option>
                <option value="alibaba">Alibaba</option>
                <option value="minimax">MiniMax</option>
            </select>
            <select id="mktero-ai-protocol">
                <option value="openai-chat-completions">Chat</option>
            </select>
            <div id="mktero-ai-alibaba-endpoint-row" hidden>
                <select id="mktero-ai-alibaba-endpoint">
                    <option value="international">International</option>
                    <option value="china">China</option>
                </select>
            </div>
            <div id="mktero-ai-minimax-endpoint-row" hidden>
                <select id="mktero-ai-minimax-endpoint">
                    <option value="international">International</option>
                    <option value="china">China</option>
                </select>
            </div>
            <div id="mktero-ai-api-base-row" hidden>
                <input id="mktero-ai-api-base" value="https://dashscope-intl.aliyuncs.com/compatible-mode/v1">
            </div>
            <div id="mktero-ai-protocol-row" hidden></div>
            <input id="mktero-ai-model" value="qwen-plus">
            <input id="mktero-ai-api-key" value="alibaba-secret">
            <select id="mktero-ai-reasoning">
                <option value="none">Off</option>
            </select>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value, global) => {
                    writes.push({ key, value, global });
                    values.set(key, value);
                },
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    const document = dom.window.document;
    const miniMaxRow = document.getElementById('mktero-ai-minimax-endpoint-row');
    const row = document.getElementById('mktero-ai-alibaba-endpoint-row');
    const endpoint = document.getElementById('mktero-ai-alibaba-endpoint');
    const provider = document.getElementById('mktero-ai-provider');
    assert.equal(miniMaxRow.hidden, true);
    assert.equal(row.hidden, false);
    assert.equal(endpoint.value, 'international');

    endpoint.value = 'china';
    endpoint.dispatchEvent(new dom.window.Event('change'));
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://dashscope.aliyuncs.com/compatible-mode/v1'
    );
    assert.equal(
        document.getElementById('mktero-ai-api-base').value,
        'https://dashscope.aliyuncs.com/compatible-mode/v1'
    );

    provider.value = 'openai';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(row.hidden, true);
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://api.openai.com/v1'
    );

    endpoint.value = 'international';
    endpoint.dispatchEvent(new dom.window.Event('change'));
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://api.openai.com/v1'
    );

    provider.value = 'alibaba';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(row.hidden, false);
    assert.equal(miniMaxRow.hidden, true);
    assert.equal(endpoint.value, 'china');
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://dashscope.aliyuncs.com/compatible-mode/v1'
    );

    controller.destroy();
});

test('does not copy a regional endpoint into another provider profile', async () => {
    const values = new Map([
        ['extensions.mktero.aiProvider', 'deepseek'],
        ['extensions.mktero.aiProtocol', 'openai-chat-completions'],
        ['extensions.mktero.aiApiBase', 'https://api.deepseek.com'],
        ['extensions.mktero.aiApiKey', 'deepseek-secret'],
        ['extensions.mktero.aiModel', 'deepseek-v4-pro'],
    ]);
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-ai-provider">
                <option value="deepseek">DeepSeek</option>
                <option value="moonshotai">Moonshot</option>
            </select>
            <select id="mktero-ai-protocol">
                <option value="openai-chat-completions">Chat</option>
            </select>
            <div id="mktero-ai-moonshot-endpoint-row" hidden>
                <select id="mktero-ai-moonshot-endpoint">
                    <option value="international">International</option>
                    <option value="china">China</option>
                </select>
            </div>
            <div id="mktero-ai-api-base-row" hidden>
                <input id="mktero-ai-api-base" value="https://api.deepseek.com">
            </div>
            <div id="mktero-ai-protocol-row" hidden></div>
            <input id="mktero-ai-model" value="deepseek-v4-pro">
            <input id="mktero-ai-api-key" value="deepseek-secret">
            <select id="mktero-ai-reasoning">
                <option value="none">Off</option>
            </select>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    const document = dom.window.document;
    const provider = document.getElementById('mktero-ai-provider');
    const endpoint = document.getElementById('mktero-ai-moonshot-endpoint');
    endpoint.value = 'china';
    provider.value = 'moonshotai';
    provider.dispatchEvent(new dom.window.Event('change'));
    const profiles = JSON.parse(
        values.get('extensions.mktero.aiProviderProfiles') || '{}'
    );
    assert.equal(profiles.deepseek.apiBase, 'https://api.deepseek.com');
    assert.equal(profiles.deepseek.apiKey, 'deepseek-secret');
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://api.moonshot.ai/v1'
    );

    provider.value = 'deepseek';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(
        values.get('extensions.mktero.aiApiBase'),
        'https://api.deepseek.com'
    );
    assert.equal(
        document.getElementById('mktero-ai-api-key').value,
        'deepseek-secret'
    );

    controller.destroy();
});

test('does not clear the cache when confirmation is cancelled', async () => {
    const status = createControl({ textContent: '' });
    const button = {
        disabled: false,
        addEventListener(_type, listener) {
            this.listener = listener;
        },
    };
    const document = {
        getElementById(id) {
            if (id === 'mktero-cache-status') return status;
            if (id === 'mktero-clear-cache') return button;
        },
    };
    let clearCalls = 0;
    const controller = createPreferencesController({
        document,
        zotero: { logError: assert.fail },
        cache: {
            getStats: async () => ({ entries: 2, sizeBytes: 1536 }),
            clear: async () => { clearCalls++; },
        },
        confirmClearCache: async () => false,
    });

    await controller.init();
    await button.listener();
    assert.equal(clearCalls, 0);
    assert.equal(status.textContent, '2 local cache entries, 1.5 KB');
});

test('adapts the reasoning menu to the selected model', async () => {
    const writes = [];
    const values = new Map([
        ['extensions.mktero.aiProvider', 'openai'],
        ['extensions.mktero.aiModel', 'gpt-5-pro'],
        ['extensions.mktero.aiReasoning', 'none'],
    ]);
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-ai-provider">
                <option value="openai">OpenAI</option>
                <option value="custom">Custom</option>
            </select>
            <select id="mktero-ai-protocol">
                <option value="openai-responses">OpenAI Responses</option>
            </select>
            <input id="mktero-ai-api-base" value="https://api.openai.com/v1">
            <input id="mktero-ai-model" value="gpt-5-pro">
            <select id="mktero-ai-reasoning">
                <option value="none">Off</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="xhigh">Extra high</option>
            </select>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value, global) => {
                    writes.push({ key, value, global });
                    values.set(key, value);
                },
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
        reasoningCatalog: {
            labProviders: ['openai'],
            hosts: { 'api.openai.com': 'openai' },
            providers: {
                openai: {
                    'gpt-5-pro': {
                        reasoning: true,
                        options: [{ type: 'effort', values: ['high'] }],
                    },
                    'gpt-4o': { reasoning: false },
                },
            },
        },
    });

    await controller.init();
    const select = dom.window.document.getElementById('mktero-ai-reasoning');
    const model = dom.window.document.getElementById('mktero-ai-model');
    assert.deepEqual([...select.options].map(option => option.value), ['high']);
    assert.equal(select.value, 'high');
    assert.equal(
        writes.some(write => (
            write.key === 'extensions.mktero.aiReasoning'
            && write.value === 'high'
        )),
        true
    );

    model.value = 'gpt-4o';
    model.dispatchEvent(new dom.window.Event('change'));
    assert.deepEqual([...select.options].map(option => option.value), ['none']);
    assert.equal(select.value, 'none');

    model.value = 'unknown-chat';
    model.dispatchEvent(new dom.window.Event('change'));
    assert.deepEqual(
        [...select.options].map(option => option.value),
        ['none', 'low', 'medium', 'high', 'xhigh']
    );
    controller.destroy();
});

test('keeps a stored reasoning level when the unbound menu still shows off', async () => {
    const writes = [];
    const values = new Map([
        ['extensions.mktero.aiProvider', 'custom'],
        ['extensions.mktero.aiProtocol', 'openai-responses'],
        ['extensions.mktero.aiApiBase', 'https://gateway.example.com/v1'],
        ['extensions.mktero.aiModel', 'grok-4.6'],
        ['extensions.mktero.aiReasoning', 'low'],
    ]);
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-ai-provider">
                <option value="custom">Custom</option>
            </select>
            <select id="mktero-ai-protocol">
                <option value="openai-responses">OpenAI Responses</option>
            </select>
            <input id="mktero-ai-api-base" value="https://gateway.example.com/v1">
            <input id="mktero-ai-model" value="grok-4.6">
            <select id="mktero-ai-reasoning">
                <option value="none">Off</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="xhigh">Extra high</option>
            </select>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value, global) => {
                    writes.push({ key, value, global });
                    values.set(key, value);
                },
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
        reasoningCatalog: {
            labProviders: ['openai'],
            hosts: {},
            providers: {
                xai: {
                    'grok-4.6': {
                        reasoning: true,
                        options: [{
                            type: 'effort',
                            values: ['low', 'medium', 'high', 'xhigh'],
                        }],
                    },
                },
            },
        },
    });

    await controller.init();
    const select = dom.window.document.getElementById('mktero-ai-reasoning');
    assert.deepEqual(
        [...select.options].map(option => option.value),
        ['low', 'medium', 'high', 'xhigh']
    );
    assert.equal(select.value, 'low');
    assert.equal(values.get('extensions.mktero.aiReasoning'), 'low');
    assert.equal(
        writes.some(write => (
            write.key === 'extensions.mktero.aiReasoning'
            && write.value === 'medium'
        )),
        false
    );
    controller.destroy();
});

test('filters reasoning options from saved settings before the model field is bound', async () => {
    const values = new Map([
        ['extensions.mktero.aiProvider', 'deepseek'],
        ['extensions.mktero.aiModel', 'deepseek-v4-pro'],
        ['extensions.mktero.aiReasoning', 'none'],
    ]);
    const catalog = {
        labProviders: ['deepseek'],
        hosts: {},
        providers: {
            deepseek: {
                'deepseek-v4-pro': {
                    reasoning: true,
                    options: [
                        { type: 'toggle' },
                        { type: 'effort', values: ['high', 'max'] },
                    ],
                },
            },
        },
    };
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-ai-provider">
                <option value="deepseek">DeepSeek</option>
            </select>
            <select id="mktero-ai-protocol">
                <option value="openai-chat-completions">Chat</option>
            </select>
            <input id="mktero-ai-model">
            <select id="mktero-ai-reasoning">
                <option value="none">Off</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="xhigh">Extra high</option>
            </select>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Mktero: {
                getAIReasoningCatalog: () => catalog,
                subscribeAIReasoningCatalog: listener => {
                    listener(catalog);
                    return () => {};
                },
            },
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    const select = dom.window.document.getElementById('mktero-ai-reasoning');
    assert.deepEqual(
        [...select.options].map(option => option.value),
        ['none', 'high', 'max']
    );
    controller.destroy();
});

test('refreshes reasoning options when the in-memory catalog arrives', async () => {
    const listeners = new Set();
    let catalog = null;
    const values = new Map([
        ['extensions.mktero.aiProvider', 'openai'],
        ['extensions.mktero.aiModel', 'gpt-5-pro'],
        ['extensions.mktero.aiReasoning', 'none'],
    ]);
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-ai-provider">
                <option value="openai">OpenAI</option>
            </select>
            <select id="mktero-ai-protocol">
                <option value="openai-responses">OpenAI Responses</option>
            </select>
            <input id="mktero-ai-model" value="gpt-5-pro">
            <select id="mktero-ai-reasoning">
                <option value="none">Off</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="xhigh">Extra high</option>
            </select>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Mktero: {
                getAIReasoningCatalog: () => catalog,
                subscribeAIReasoningCatalog: listener => {
                    listeners.add(listener);
                    return () => listeners.delete(listener);
                },
            },
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    const select = dom.window.document.getElementById('mktero-ai-reasoning');
    assert.deepEqual(
        [...select.options].map(option => option.value),
        ['none', 'low', 'medium', 'high', 'xhigh']
    );

    catalog = {
        labProviders: ['openai'],
        hosts: {},
        providers: {
            openai: {
                'gpt-5-pro': {
                    reasoning: true,
                    options: [{ type: 'effort', values: ['high'] }],
                },
            },
        },
    };
    for (const listener of listeners) listener(catalog);
    assert.deepEqual([...select.options].map(option => option.value), ['high']);
    assert.equal(select.value, 'high');
    controller.destroy();
    assert.equal(listeners.size, 0);
});

test('switches MinerU between cloud and a local service without mixing keys', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-conversion-provider">
                <option value="mineru">MinerU</option>
                <option value="mistral">Mistral OCR 4.1</option>
            </select>
            <div id="mktero-mineru-endpoint-row">
                <select id="mktero-mineru-endpoint">
                    <option value="cloud">Cloud</option>
                    <option value="local">Local</option>
                </select>
            </div>
            <div id="mktero-mineru-local-base-row">
                <input id="mktero-mineru-local-base">
            </div>
            <div id="mktero-api-key-row">
                <input id="mktero-api-key">
                <small id="mktero-api-key-help"></small>
                <a id="mktero-api-key-manage"></a>
            </div>
            <small id="mktero-conversion-privacy-note"></small>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const values = new Map([
        ['extensions.mktero.conversionProvider', 'mineru'],
        ['extensions.mktero.mineruEndpoint', 'cloud'],
        ['extensions.mktero.mineruApiKey', 'cloud-secret'],
        ['extensions.mktero.mineruLocalApiKey', 'local-secret'],
        ['extensions.mktero.mineruLocalApiBase', 'http://10.0.0.8:8000'],
    ]);
    const writes = [];
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value, global) => {
                    values.set(key, value);
                    writes.push({ key, value, global });
                },
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    const endpoint = dom.window.document.getElementById('mktero-mineru-endpoint');
    const baseRow = dom.window.document.getElementById('mktero-mineru-local-base-row');
    const apiKeyRow = dom.window.document.getElementById('mktero-api-key-row');
    assert.equal(endpoint.value, 'cloud');
    assert.equal(baseRow.hidden, true);
    assert.equal(apiKeyRow.hidden, false);
    assert.equal(dom.window.document.getElementById('mktero-api-key').value, 'cloud-secret');

    endpoint.value = 'local';
    endpoint.dispatchEvent(new dom.window.Event('change'));
    assert.equal(baseRow.hidden, false);
    assert.equal(apiKeyRow.hidden, true);
    assert.equal(
        dom.window.document.getElementById('mktero-mineru-local-base').value,
        'http://10.0.0.8:8000'
    );
    assert.match(
        dom.window.document.getElementById('mktero-conversion-privacy-note').textContent,
        /local MinerU address/i
    );
    assert.deepEqual(withoutServiceSourceWrites(writes)[0], {
        key: 'extensions.mktero.mineruEndpoint',
        value: 'local',
        global: true,
    });

    controller.destroy();
});

test('hides every custom PDF row when the hosted subscription is selected', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-conversion-provider">
                <option value="mktero">Mktero</option>
                <option value="mineru">MinerU</option>
                <option value="mistral">Mistral OCR 4.1</option>
            </select>
            <div id="mktero-account-panel"></div>
            <div id="mktero-mineru-endpoint-row">
                <select id="mktero-mineru-endpoint">
                    <option value="cloud">Cloud</option>
                    <option value="local">Local</option>
                </select>
            </div>
            <div id="mktero-mineru-local-base-row">
                <input id="mktero-mineru-local-base">
            </div>
            <div id="mktero-api-key-row">
                <input id="mktero-api-key">
                <small id="mktero-api-key-help"></small>
                <a id="mktero-api-key-manage"></a>
            </div>
            <small id="mktero-conversion-privacy-note"></small>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const values = new Map([
        ['extensions.mktero.conversionProvider', 'mineru'],
        ['extensions.mktero.mineruEndpoint', 'cloud'],
        ['extensions.mktero.mineruApiKey', 'cloud-secret'],
    ]);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });

    await controller.init();
    const provider = dom.window.document.getElementById(
        'mktero-conversion-provider'
    );
    const endpointRow = dom.window.document.getElementById(
        'mktero-mineru-endpoint-row'
    );
    const apiKeyRow = dom.window.document.getElementById('mktero-api-key-row');
    const privacyNote = dom.window.document.getElementById(
        'mktero-conversion-privacy-note'
    );

    provider.value = 'mktero';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(
        dom.window.document.getElementById('mktero-account-panel').hidden,
        false
    );
    assert.equal(endpointRow.hidden, true);
    assert.equal(apiKeyRow.hidden, true);
    assert.equal(privacyNote.hidden, true);
    assert.equal(values.get('extensions.mktero.conversionProvider'), 'mktero');

    provider.value = 'mineru';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(endpointRow.hidden, false);
    assert.equal(apiKeyRow.hidden, false);
    assert.equal(values.get('extensions.mktero.conversionProvider'), 'mineru');

    provider.value = 'mktero';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(endpointRow.hidden, true);
    assert.equal(apiKeyRow.hidden, true);
    assert.equal(privacyNote.hidden, true);

    controller.destroy();
});

test('drives the account card tabs and the signed-in identity', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-conversion-provider">
                <option value="mktero">Mktero</option>
                <option value="mineru">MinerU</option>
                <option value="mistral">Mistral OCR 4.1</option>
            </select>
            <div id="mktero-account-panel">
                <div id="mktero-account-tabs">
                    <button id="mktero-account-tab-login" aria-selected="true"></button>
                    <button id="mktero-account-tab-register" aria-selected="false"></button>
                </div>
                <div id="mktero-account-signed-in" hidden>
                    <div class="mktero-account-top">
                        <div class="mktero-account-identity">
                            <span id="mktero-account-avatar"></span>
                            <div class="mktero-account-identity-copy">
                                <strong id="mktero-account-signed-in-nickname"></strong>
                                <button id="mktero-account-edit-nickname"></button>
                                <p id="mktero-account-signed-in-email"></p>
                                <strong id="mktero-account-created"></strong>
                            </div>
                        </div>
                        <button id="mktero-account-logout"></button>
                    </div>
                    <p id="mktero-account-nickname-status"></p>
                    <span id="mktero-stat-total">0</span>
                    <span id="mktero-stat-month">0</span>
                    <span id="mktero-stat-today">0</span>
                </div>
                <div id="mktero-account-form">
                    <input id="mktero-account-email">
                    <div id="mktero-account-code-row" hidden><input id="mktero-account-code"><button id="mktero-account-send-code"></button></div>
                    <div id="mktero-account-password-row"><input id="mktero-account-password"></div>
                    <div id="mktero-account-password-confirm-row" hidden><input id="mktero-account-password-confirm"></div>
                    <div id="mktero-account-register-nickname-row" hidden><input id="mktero-account-register-nickname"></div>
                    <button id="mktero-account-forgot"></button>
                    <button id="mktero-account-login"></button>
                    <button id="mktero-account-register" hidden></button>
                    <button id="mktero-account-send-reset" hidden></button>
                    <button id="mktero-account-forgot-back" hidden></button>
                    <p id="mktero-account-status"></p>
                </div>
                <div id="mktero-account-api-base-row" hidden><input id="mktero-account-api-base"></div>
                <div id="mktero-account-nickname-dialog" hidden>
                    <div>
                        <input id="mktero-account-nickname">
                        <p id="mktero-account-dialog-status"></p>
                        <button id="mktero-account-nickname-dialog-close"></button>
                        <button id="mktero-account-nickname-dialog-cancel"></button>
                        <button id="mktero-account-save-nickname"></button>
                    </div>
                </div>
            </div>
            <div id="mktero-mineru-endpoint-row" hidden><select id="mktero-mineru-endpoint"><option value="cloud">Cloud</option></select></div>
            <div id="mktero-mineru-local-base-row" hidden><input id="mktero-mineru-local-base"></div>
            <div id="mktero-api-key-row" hidden><input id="mktero-api-key"></div>
            <small id="mktero-conversion-privacy-note"></small>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const values = new Map([['extensions.mktero.conversionProvider', 'mktero']]);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: () => {},
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
        accountFetch: () => {
            throw new Error('signed out: the pane must not call the server');
        },
    });

    await controller.init();
    const doc = dom.window.document;
    const tabs = doc.getElementById('mktero-account-tabs');
    const tabLogin = doc.getElementById('mktero-account-tab-login');
    const tabRegister = doc.getElementById('mktero-account-tab-register');
    const form = doc.getElementById('mktero-account-form');
    const signedIn = doc.getElementById('mktero-account-signed-in');

    // Signed out: tabs and the form show, the identity block does not.
    assert.equal(tabs.hidden, false);
    assert.equal(form.hidden, false);
    assert.equal(signedIn.hidden, true);
    assert.equal(doc.getElementById('mktero-account-code-row').hidden, true);

    // The register tab reveals the code, confirm, and optional nickname fields.
    tabRegister.dispatchEvent(new dom.window.Event('click'));
    assert.equal(tabRegister.getAttribute('aria-selected'), 'true');
    assert.equal(tabLogin.getAttribute('aria-selected'), 'false');
    assert.equal(doc.getElementById('mktero-account-code-row').hidden, false);
    assert.equal(doc.getElementById('mktero-account-password-confirm-row').hidden, false);
    assert.equal(doc.getElementById('mktero-account-register-nickname-row').hidden, false);
    assert.equal(doc.getElementById('mktero-account-login').hidden, true);
    assert.equal(doc.getElementById('mktero-account-register').hidden, false);

    tabLogin.dispatchEvent(new dom.window.Event('click'));
    assert.equal(tabLogin.getAttribute('aria-selected'), 'true');
    assert.equal(doc.getElementById('mktero-account-register-nickname-row').hidden, true);

    // Signing in swaps the whole card to the identity block.
    values.set('extensions.mktero.accountEmail', 'user@example.com');
    values.set('extensions.mktero.accountNickname', 'paper-reader');
    values.set('extensions.mktero.accountRefreshToken', 'refresh');
    values.set('extensions.mktero.accountAccessToken', 'access');
    values.set('extensions.mktero.accountAccessExpiresAtMs', String(Date.now() + 3600_000));
    controller.destroy();

    const requested = [];
    const signedInController = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: () => {},
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
        accountFetch: async url => {
            requested.push(String(url));
            if (String(url).includes('/me/stats')) {
                return {
                    ok: true,
                    json: async () => ({ total: 3, month: 1, today: 0 }),
                };
            }
            return {
                ok: true,
                json: async () => ({
                    email: 'user@example.com',
                    nickname: 'paper-reader',
                    created_at: '2026-09-01T00:00:00Z',
                }),
            };
        },
    });
    await signedInController.init();

    assert.equal(tabs.hidden, true);
    assert.equal(form.hidden, true);
    assert.equal(signedIn.hidden, false);
    assert.equal(doc.getElementById('mktero-account-avatar').textContent, 'P');
    assert.equal(doc.getElementById('mktero-account-signed-in-nickname').textContent, 'paper-reader');
    assert.equal(doc.getElementById('mktero-account-signed-in-email').textContent, 'user@example.com');

    assert.deepEqual(
        requested.filter(url => url.includes('/me/stats')).length,
        1
    );
    assert.match(
        requested.find(url => url.includes('/me/stats')),
        /\/api\/v1\/me\/stats$/
    );
    assert.equal(doc.getElementById('mktero-stat-total').textContent, '3');
    assert.equal(doc.getElementById('mktero-stat-month').textContent, '1');
    assert.equal(doc.getElementById('mktero-stat-today').textContent, '0');
    assert.match(doc.querySelector('#mktero-stat-month').parentElement.textContent, /\d/);

    // The rename dialog opens from the icon button, seeded with the nickname.
    const dialog = doc.getElementById('mktero-account-nickname-dialog');
    const nicknameInput = doc.getElementById('mktero-account-nickname');
    assert.equal(dialog.hasAttribute('hidden'), true);
    doc.getElementById('mktero-account-edit-nickname')
        .dispatchEvent(new dom.window.Event('click'));
    assert.equal(dialog.hasAttribute('hidden'), false);
    assert.equal(nicknameInput.value, 'paper-reader');

    doc.getElementById('mktero-account-nickname-dialog-cancel')
        .dispatchEvent(new dom.window.Event('click'));
    assert.equal(dialog.hasAttribute('hidden'), true);

    const top = doc.querySelector('.mktero-account-top');
    assert.ok(top, '.mktero-account-top wrapper is missing');
    assert.equal(doc.getElementById('mktero-account-logout') != null, true);
    assert.equal(top.contains(doc.getElementById('mktero-account-avatar')), true);
    assert.equal(top.contains(doc.getElementById('mktero-account-signed-in-nickname')), true);
    // The counters stay outside that row, below it.
    assert.equal(top.contains(doc.getElementById('mktero-stat-total')), false);

    signedInController.destroy();
});

test('keeps the account card at zero when the activity request fails', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-conversion-provider"><option value="mktero">Mktero</option></select>
            <div id="mktero-account-panel">
                <div id="mktero-account-signed-in" hidden>
                    <span id="mktero-account-avatar"></span>
                    <strong id="mktero-account-signed-in-nickname"></strong>
                    <p id="mktero-account-signed-in-email"></p>
                    <strong id="mktero-account-created"></strong>
                    <span id="mktero-stat-total">0</span>
                    <span id="mktero-stat-month">0</span>
                    <span id="mktero-stat-today">0</span>
                </div>
                <div id="mktero-account-form" hidden></div>
                <div id="mktero-account-api-base-row" hidden><input id="mktero-account-api-base"></div>
            </div>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const values = new Map([
        ['extensions.mktero.conversionProvider', 'mktero'],
        ['extensions.mktero.accountEmail', 'user@example.com'],
        ['extensions.mktero.accountNickname', 'paper-reader'],
        ['extensions.mktero.accountRefreshToken', 'refresh'],
        ['extensions.mktero.accountAccessToken', 'access'],
        ['extensions.mktero.accountAccessExpiresAtMs', String(Date.now() + 3600_000)],
    ]);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: () => {},
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
        accountFetch: async () => {
            throw new Error('offline');
        },
    });

    // A failed activity request must not reject the whole pane.
    await controller.init();
    const doc = dom.window.document;
    assert.equal(doc.getElementById('mktero-stat-total').textContent, '0');
    assert.equal(doc.getElementById('mktero-stat-month').textContent, '0');
    assert.equal(doc.getElementById('mktero-stat-today').textContent, '0');
    // The stored session still renders, so the card stays usable.
    assert.equal(doc.getElementById('mktero-account-signed-in-nickname').textContent, 'paper-reader');
    assert.equal(doc.getElementById('mktero-account-signed-in-email').textContent, 'user@example.com');

    controller.destroy();
});

test('keeps the stored session when a token refresh fails transiently', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-conversion-provider"><option value="mktero">Mktero</option></select>
            <div id="mktero-account-panel">
                <div id="mktero-account-signed-in" hidden>
                    <span id="mktero-account-avatar"></span>
                    <strong id="mktero-account-signed-in-nickname"></strong>
                    <p id="mktero-account-signed-in-email"></p>
                    <strong id="mktero-account-created"></strong>
                    <span id="mktero-stat-total">0</span>
                    <span id="mktero-stat-month">0</span>
                    <span id="mktero-stat-today">0</span>
                </div>
                <div id="mktero-account-form" hidden></div>
                <div id="mktero-account-api-base-row" hidden><input id="mktero-account-api-base"></div>
            </div>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const values = new Map([
        ['extensions.mktero.conversionProvider', 'mktero'],
        ['extensions.mktero.accountEmail', 'user@example.com'],
        ['extensions.mktero.accountNickname', 'paper-reader'],
        ['extensions.mktero.accountRefreshToken', 'refresh'],
        ['extensions.mktero.accountAccessToken', 'access'],
        // Already past expiry, so the pane attempts a refresh during start().
        ['extensions.mktero.accountAccessExpiresAtMs', String(Date.now() - 1000)],
    ]);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: () => {},
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
        accountFetch: async () => {
            throw new Error('offline');
        },
    });

    await controller.init();

    // An unreachable server must not sign the user out. The tokens stay stored
    // so the next attempt retries instead of demanding the password again.
    assert.equal(values.get('extensions.mktero.accountRefreshToken'), 'refresh');
    assert.equal(values.get('extensions.mktero.accountAccessToken'), 'access');
    assert.equal(values.get('extensions.mktero.accountEmail'), 'user@example.com');
    assert.equal(
        dom.window.document.getElementById('mktero-account-signed-in-nickname').textContent,
        'paper-reader'
    );

    controller.destroy();
});

test('clears the stored session when the server rejects the refresh token', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-conversion-provider"><option value="mktero">Mktero</option></select>
            <div id="mktero-account-panel">
                <div id="mktero-account-signed-in" hidden>
                    <span id="mktero-account-avatar"></span>
                    <strong id="mktero-account-signed-in-nickname"></strong>
                    <p id="mktero-account-signed-in-email"></p>
                    <strong id="mktero-account-created"></strong>
                    <span id="mktero-stat-total">0</span>
                    <span id="mktero-stat-month">0</span>
                    <span id="mktero-stat-today">0</span>
                </div>
                <div id="mktero-account-form" hidden></div>
                <div id="mktero-account-api-base-row" hidden><input id="mktero-account-api-base"></div>
            </div>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const values = new Map([
        ['extensions.mktero.conversionProvider', 'mktero'],
        ['extensions.mktero.accountEmail', 'user@example.com'],
        ['extensions.mktero.accountNickname', 'paper-reader'],
        ['extensions.mktero.accountRefreshToken', 'refresh'],
        ['extensions.mktero.accountAccessToken', 'access'],
        ['extensions.mktero.accountAccessExpiresAtMs', String(Date.now() - 1000)],
    ]);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: () => {},
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
        accountFetch: async () => ({
            ok: false,
            status: 401,
            json: async () => ({ error: { code: 'invalid_token' } }),
        }),
    });

    await controller.init();

    // A rejected refresh token can never succeed again, so the dead session is
    // dropped and the pane falls back to the sign-in form.
    assert.equal(values.get('extensions.mktero.accountRefreshToken'), '');
    assert.equal(values.get('extensions.mktero.accountAccessToken'), '');
    assert.equal(values.get('extensions.mktero.accountAccessExpiresAtMs'), '');

    controller.destroy();
});

test('loads the profile and conversion counters after the first sign-in', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-conversion-provider"><option value="mktero">Mktero</option></select>
            <div id="mktero-account-panel">
                <div id="mktero-account-signed-in" hidden>
                    <span id="mktero-account-avatar"></span>
                    <strong id="mktero-account-signed-in-nickname"></strong>
                    <p id="mktero-account-signed-in-email"></p>
                    <strong id="mktero-account-created"></strong>
                    <span id="mktero-stat-total">0</span>
                    <span id="mktero-stat-month">0</span>
                    <span id="mktero-stat-today">0</span>
                </div>
                <div id="mktero-account-form">
                    <input id="mktero-account-email">
                    <input id="mktero-account-password">
                    <button id="mktero-account-login"></button>
                    <p id="mktero-account-status"></p>
                </div>
            </div>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const values = new Map([['extensions.mktero.conversionProvider', 'mktero']]);
    const requested = [];
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: () => {},
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
        accountFetch: async url => {
            requested.push(String(url));
            if (String(url).includes('/auth/login')) {
                return {
                    ok: true,
                    json: async () => ({
                        access_token: 'access',
                        refresh_token: 'refresh',
                        expires_in: 3600,
                        user: { email: 'user@example.com', nickname: 'paper-reader' },
                    }),
                };
            }
            if (String(url).includes('/me/stats')) {
                return {
                    ok: true,
                    json: async () => ({ total: 1, month: 1, today: 1 }),
                };
            }
            return {
                ok: true,
                json: async () => ({
                    email: 'user@example.com',
                    nickname: 'paper-reader',
                    created_at: '2026-10-03T00:00:00Z',
                }),
            };
        },
    });

    await controller.init();
    const doc = dom.window.document;
    assert.equal(doc.getElementById('mktero-stat-total').textContent, '0');

    doc.getElementById('mktero-account-email').value = 'user@example.com';
    doc.getElementById('mktero-account-password').value = 'long-enough';
    doc.getElementById('mktero-account-login')
        .dispatchEvent(new dom.window.Event('click'));
    for (let attempt = 0; attempt < 20; attempt += 1) {
        if (doc.getElementById('mktero-stat-total').textContent === '1') break;
        await new Promise(resolve => setTimeout(resolve, 0));
    }

    assert.equal(requested.some(url => url.includes('/auth/login')), true);
    assert.equal(requested.some(url => /\/api\/v1\/me$/.test(url)), true);
    assert.equal(requested.some(url => url.endsWith('/me/stats')), true);
    assert.equal(doc.getElementById('mktero-account-created').textContent.length > 0, true);
    assert.equal(doc.getElementById('mktero-stat-total').textContent, '1');

    controller.destroy();
});

test('chooses an Obsidian vault from one button and keeps notes in Mktero', async () => {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <strong data-i18n="preferences.obsidian.vaultLabel"></strong>
            <small id="mktero-obsidian-vault-help" hidden></small>
            <button id="mktero-obsidian-vault-browse"
                    type="button"
                    data-i18n="preferences.obsidian.browse"></button>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const { document } = dom.window;
    const values = new Map();
    let pickerFile = '/Users/tenglvjun/Research';
    let pickerResult = 0;
    let pickerCalls = 0;
    const controller = createPreferencesController({
        document,
        zotero: {
            locale: 'zh-CN',
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
        createFilePicker: () => ({
            modeGetFolder: 2,
            returnCancel: 1,
            get file() {
                return pickerFile;
            },
            init(_window, title, mode) {
                pickerCalls += 1;
                assert.equal(title, '选择 Obsidian 库');
                assert.equal(mode, 2);
            },
            show: async () => pickerResult,
        }),
    });

    await controller.init();
    const button = document.getElementById('mktero-obsidian-vault-browse');
    const help = document.getElementById('mktero-obsidian-vault-help');
    assert.equal(
        document.querySelector('strong').textContent,
        'Obsidian'
    );
    assert.equal(button.textContent, '选择库');
    assert.equal(button.hasAttribute('aria-label'), false);
    assert.equal(help.hidden, true);
    assert.equal(help.textContent, '');
    assert.equal(document.getElementById('mktero-obsidian-subdirectory'), null);
    assert.equal(document.getElementById('mktero-obsidian-vault'), null);

    button.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(
        values.get('extensions.mktero.obsidianVaultPath'),
        '/Users/tenglvjun/Research'
    );
    assert.equal(values.has('extensions.mktero.obsidianSubdirectory'), false);
    assert.equal(button.textContent, '更改库');
    assert.equal(button.title, '/Users/tenglvjun/Research');
    assert.equal(
        button.getAttribute('aria-label'),
        '更改库，当前为 /Users/tenglvjun/Research'
    );
    assert.equal(help.hidden, false);
    assert.equal(help.textContent, '/Users/tenglvjun/Research');

    pickerResult = 1;
    button.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(pickerCalls, 2);
    assert.equal(
        values.get('extensions.mktero.obsidianVaultPath'),
        '/Users/tenglvjun/Research'
    );
    assert.equal(button.textContent, '更改库');

    controller.destroy();
    button.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(pickerCalls, 2);
});

function createControl(properties = {}) {
    const listeners = new Map();
    return {
        disabled: false,
        ...properties,
        addEventListener(type, listener) {
            listeners.set(type, listener);
        },
        removeEventListener(type, listener) {
            if (listeners.get(type) === listener) listeners.delete(type);
        },
        attributes: {},
        setAttribute(name, value) {
            this.attributes[name] = String(value);
        },
        dispatch(type) {
            return listeners.get(type)?.();
        },
    };
}

function accountRaceFixture({ fetchImpl }) {
    const dom = new JSDOM(`<!doctype html><body>
        <section id="mktero-preferences-pane">
            <select id="mktero-conversion-provider"><option value="mktero">Mktero</option></select>
            <div id="mktero-account-panel">
                <div id="mktero-account-signed-in" hidden>
                    <span id="mktero-account-avatar"></span>
                    <strong id="mktero-account-signed-in-nickname"></strong>
                    <button id="mktero-account-edit-nickname"></button>
                    <p id="mktero-account-signed-in-email"></p>
                    <strong id="mktero-account-created"></strong>
                    <button id="mktero-account-logout"></button>
                    <span id="mktero-stat-total">0</span>
                    <span id="mktero-stat-month">0</span>
                    <span id="mktero-stat-today">0</span>
                </div>
                <div id="mktero-account-form" hidden></div>
                <div id="mktero-account-api-base-row" hidden><input id="mktero-account-api-base"></div>
                <div id="mktero-account-nickname-dialog" hidden>
                    <input id="mktero-account-nickname">
                    <p id="mktero-account-dialog-status"></p>
                    <button id="mktero-account-nickname-dialog-cancel"></button>
                    <button id="mktero-account-save-nickname"></button>
                </div>
            </div>
            <span id="mktero-cache-status"></span>
            <button id="mktero-clear-cache"></button>
        </section>
    </body>`);
    const values = new Map([
        ['extensions.mktero.conversionProvider', 'mktero'],
        ['extensions.mktero.accountEmail', 'user@example.com'],
        ['extensions.mktero.accountNickname', 'paper-reader'],
        ['extensions.mktero.accountRefreshToken', 'refresh-1'],
        ['extensions.mktero.accountAccessToken', 'access-1'],
        ['extensions.mktero.accountAccessExpiresAtMs', String(Date.now() + 3600_000)],
    ]);
    const controller = createPreferencesController({
        document: dom.window.document,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value) => values.set(key, value),
            },
            logError: () => {},
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
        accountFetch: fetchImpl,
    });
    return { dom, values, controller };
}

function rotateStoredSession(values) {
    values.set('extensions.mktero.accountRefreshToken', 'refresh-2');
    values.set('extensions.mktero.accountAccessToken', 'access-2');
    values.set('extensions.mktero.accountAccessExpiresAtMs', String(Date.now() + 7200_000));
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test('a profile response does not overwrite tokens a conversion refreshed meanwhile', async () => {
    let releaseProfile;
    const profileGate = new Promise(resolve => {
        releaseProfile = resolve;
    });
    const { values, controller, dom } = accountRaceFixture({
        fetchImpl: async url => {
            if (String(url).includes('/me/stats')) {
                return { ok: true, json: async () => ({ total: 1, month: 1, today: 0 }) };
            }
            await profileGate;
            return {
                ok: true,
                json: async () => ({
                    email: 'user@example.com',
                    nickname: 'server-name',
                    created_at: '2026-09-01T00:00:00Z',
                }),
            };
        },
    });

    const starting = controller.init();
    await tick();
    // The refresh lands while GET /me is still in flight.
    rotateStoredSession(values);
    releaseProfile();
    await starting;

    assert.equal(values.get('extensions.mktero.accountRefreshToken'), 'refresh-2');
    assert.equal(values.get('extensions.mktero.accountAccessToken'), 'access-2');
    assert.equal(values.get('extensions.mktero.accountNickname'), 'server-name');
    assert.equal(
        dom.window.document.getElementById('mktero-account-signed-in-nickname').textContent,
        'server-name'
    );
    controller.destroy();
});

test('a late profile response does not bring back a session the user signed out of', async () => {
    let releaseProfile;
    const profileGate = new Promise(resolve => {
        releaseProfile = resolve;
    });
    const { values, controller, dom } = accountRaceFixture({
        fetchImpl: async url => {
            if (String(url).includes('/me/stats')) {
                return { ok: true, json: async () => ({ total: 1, month: 1, today: 0 }) };
            }
            if (!String(url).endsWith('/api/v1/me')) {
                return { ok: true, status: 204, json: async () => null };
            }
            await profileGate;
            return {
                ok: true,
                json: async () => ({
                    email: 'user@example.com',
                    nickname: 'server-name',
                    created_at: '2026-09-01T00:00:00Z',
                }),
            };
        },
    });

    const starting = controller.init();
    await tick();
    dom.window.document.getElementById('mktero-account-logout')
        .dispatchEvent(new dom.window.Event('click'));
    await tick();
    assert.equal(values.get('extensions.mktero.accountRefreshToken'), '');
    releaseProfile();
    await starting;

    assert.equal(values.get('extensions.mktero.accountRefreshToken'), '');
    assert.equal(values.get('extensions.mktero.accountAccessToken'), '');
    assert.equal(values.get('extensions.mktero.accountEmail'), '');
    assert.equal(values.get('extensions.mktero.accountNickname'), '');
    controller.destroy();
});

test('saving a nickname does not overwrite tokens a conversion refreshed meanwhile', async () => {
    let releasePatch;
    const patchGate = new Promise(resolve => {
        releasePatch = resolve;
    });
    const { values, controller, dom } = accountRaceFixture({
        fetchImpl: async (url, init) => {
            if (String(url).includes('/me/stats')) {
                return { ok: true, json: async () => ({ total: 1, month: 1, today: 0 }) };
            }
            if (init?.method === 'PATCH') {
                await patchGate;
                return { ok: true, json: async () => ({ nickname: 'renamed' }) };
            }
            return {
                ok: true,
                json: async () => ({
                    email: 'user@example.com',
                    nickname: 'paper-reader',
                    created_at: '2026-09-01T00:00:00Z',
                }),
            };
        },
    });
    await controller.init();
    const doc = dom.window.document;

    doc.getElementById('mktero-account-edit-nickname')
        .dispatchEvent(new dom.window.Event('click'));
    doc.getElementById('mktero-account-nickname').value = 'renamed';
    doc.getElementById('mktero-account-save-nickname')
        .dispatchEvent(new dom.window.Event('click'));
    await tick();
    rotateStoredSession(values);
    releasePatch();
    await tick();
    await tick();

    assert.equal(values.get('extensions.mktero.accountNickname'), 'renamed');
    assert.equal(values.get('extensions.mktero.accountRefreshToken'), 'refresh-2');
    assert.equal(values.get('extensions.mktero.accountAccessToken'), 'access-2');
    controller.destroy();
});

async function mineruPreferencesFixture(values, writes = []) {
    const markup = await readFile(new URL('../ui/preferences.xhtml', import.meta.url), 'utf8');
    const dom = new JSDOM(markup, { contentType: 'application/xhtml+xml' });
    const controller = createPreferencesController({
        document: dom.window.document,
        accountFetch: assert.fail,
        zotero: {
            Prefs: {
                get: key => values.get(key),
                set: (key, value, global) => {
                    values.set(key, value);
                    if (key.startsWith('extensions.mktero.mineru')) {
                        writes.push({ key, value, global });
                    }
                },
            },
            logError: assert.fail,
        },
        cache: {
            getStats: async () => ({ entries: 0, sizeBytes: 0 }),
            clear: async () => {},
        },
    });
    return { dom, controller };
}

test('shows the MinerU cloud parsing model only for direct cloud conversion', async () => {
    const values = new Map([
        ['extensions.mktero.conversionProvider', 'mineru'],
        ['extensions.mktero.mineruEndpoint', 'cloud'],
        ['extensions.mktero.mineruCloudModelVersion', 'pipeline'],
    ]);
    const { dom, controller } = await mineruPreferencesFixture(values);
    await controller.init();
    const doc = dom.window.document;
    const provider = doc.getElementById('mktero-conversion-provider');
    const endpoint = doc.getElementById('mktero-mineru-endpoint');
    const modelRow = doc.getElementById('mktero-mineru-cloud-model-row');
    const model = doc.getElementById('mktero-mineru-cloud-model');

    assert.equal(modelRow.hidden, false);
    assert.equal(model.value, 'pipeline');

    // The local MinerU service has its own request profile, so it hides the row.
    endpoint.value = 'local';
    endpoint.dispatchEvent(new dom.window.Event('change'));
    assert.equal(modelRow.hidden, true);

    // Hosted Mktero and Mistral never show it either.
    provider.value = 'mistral';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(modelRow.hidden, true);
    provider.value = 'mktero';
    provider.dispatchEvent(new dom.window.Event('change'));
    assert.equal(modelRow.hidden, true);

    // Switching back keeps the stored choice instead of resetting it.
    provider.value = 'mineru';
    provider.dispatchEvent(new dom.window.Event('change'));
    endpoint.value = 'cloud';
    endpoint.dispatchEvent(new dom.window.Event('change'));
    assert.equal(modelRow.hidden, false);
    assert.equal(model.value, 'pipeline');
    assert.equal(values.get('extensions.mktero.mineruCloudModelVersion'), 'pipeline');

    controller.destroy();
});

test('defaults an unknown MinerU cloud model preference to vlm', async () => {
    const values = new Map([
        ['extensions.mktero.conversionProvider', 'mineru'],
        ['extensions.mktero.mineruEndpoint', 'cloud'],
        ['extensions.mktero.mineruCloudModelVersion', 'hybrid'],
    ]);
    const { dom, controller } = await mineruPreferencesFixture(values);
    await controller.init();

    assert.equal(
        dom.window.document.getElementById('mktero-mineru-cloud-model').value,
        'vlm'
    );
    assert.equal(values.get('extensions.mktero.mineruCloudModelVersion'), 'hybrid');

    controller.destroy();
});

test('saves the MinerU cloud parsing model and stops listening on destroy', async () => {
    const values = new Map([
        ['extensions.mktero.conversionProvider', 'mineru'],
        ['extensions.mktero.mineruEndpoint', 'cloud'],
        ['extensions.mktero.mineruCloudModelVersion', 'vlm'],
    ]);
    const writes = [];
    const { dom, controller } = await mineruPreferencesFixture(values, writes);
    await controller.init();
    const model = dom.window.document.getElementById('mktero-mineru-cloud-model');

    model.value = 'pipeline';
    model.dispatchEvent(new dom.window.Event('change'));
    assert.deepEqual(writes, [{
        key: 'extensions.mktero.mineruCloudModelVersion',
        value: 'pipeline',
        global: true,
    }]);
    assert.equal(values.get('extensions.mktero.mineruCloudModelVersion'), 'pipeline');

    // An unsupported value in the control normalizes before it is stored.
    model.value = 'vlm';
    model.dispatchEvent(new dom.window.Event('change'));
    assert.equal(writes.length, 2);

    controller.destroy();
    model.value = 'pipeline';
    model.dispatchEvent(new dom.window.Event('change'));
    assert.equal(writes.length, 2);
});

test('shows MinerU defaults as settings rows alongside the parsing model', async t => {
    const values = new Map([
        ['extensions.mktero.conversionProvider', 'mineru'],
        ['extensions.mktero.mineruEndpoint', 'cloud'],
    ]);
    const { dom, controller } = await mineruPreferencesFixture(values);
    t.after(() => { controller.destroy(); dom.window.close(); });
    await controller.init();
    const doc = dom.window.document;
    const model = doc.getElementById('mktero-mineru-cloud-model');
    const language = doc.getElementById('mktero-mineru-cloud-language');
    const ocr = doc.getElementById('mktero-mineru-cloud-ocr');
    const mode = doc.getElementById('mktero-mineru-local-ocr-mode');
    const reset = doc.getElementById('mktero-mineru-reset');
    const row = input => input.closest('.mktero-setting-row');
    assert.equal(doc.querySelector('#mktero-mineru-advanced'), null);
    for (const input of [language, ocr, mode, reset]) {
        assert.equal(row(input).parentElement, row(model).parentElement);
        assert.equal(row(input).hidden, input === mode);
        assert.ok(row(input).querySelector('.mktero-setting-copy strong').textContent.trim());
        assert.ok(doc.getElementById(input.getAttribute('aria-describedby')).textContent.trim());
    }
    for (const input of [language, mode]) {
        assert.equal(row(input).className, row(model).className);
        assert.equal(input.parentElement.className, model.parentElement.className);
        assert.ok(input.labels[0].textContent.trim());
    }
    assert.equal(language.options.length, 16);
    assert.equal(language.value, 'ch');
    assert.equal(ocr.getAttribute('role'), 'switch');
    assert.ok(ocr.closest('.mktero-switch-control'));
    assert.equal(ocr.checked, true);
    language.value = 'japan';
    language.dispatchEvent(new dom.window.Event('change'));
    ocr.click();
    assert.equal(values.get('extensions.mktero.mineruCloudLanguage'), 'japan');
    assert.equal(values.get('extensions.mktero.mineruCloudIsOCR'), false);
    controller.destroy();
    language.value = 'en';
    language.dispatchEvent(new dom.window.Event('change'));
    ocr.click();
    reset.click();
    assert.equal(values.get('extensions.mktero.mineruCloudLanguage'), 'japan');
    assert.equal(values.get('extensions.mktero.mineruCloudIsOCR'), false);
    await controller.init();
    assert.equal(language.options.length, 16);
    assert.equal(language.value, 'japan');
    assert.equal(ocr.checked, false);
});

test('MinerU parsing defaults reset only the active endpoint and preserve its connection', async () => {
    const values = new Map([
        ['extensions.mktero.conversionProvider', 'mineru'],
        ['extensions.mktero.mineruEndpoint', 'cloud'],
        ['extensions.mktero.mineruCloudModelVersion', 'pipeline'],
        ['extensions.mktero.mineruCloudLanguage', 'japan'],
        ['extensions.mktero.mineruCloudIsOCR', false],
        ['extensions.mktero.mineruLocalApiBase', 'https://example.test'],
    ]);
    const { dom, controller } = await mineruPreferencesFixture(values);
    await controller.init();
    const doc = dom.window.document;
    const language = doc.getElementById('mktero-mineru-cloud-language');
    const ocr = doc.getElementById('mktero-mineru-cloud-ocr');
    const mode = doc.getElementById('mktero-mineru-local-ocr-mode');
    const hidden = input => input.closest('.mktero-setting-row').hidden;
    const change = (select, value) => {
        select.value = value;
        select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    };
    const endpoint = doc.querySelector('#mktero-mineru-endpoint');
    const reset = doc.getElementById('mktero-mineru-reset');
    change(endpoint, 'local');
    assert.equal(mode.options.length, 3);
    assert.equal(hidden(mode), false);
    assert.equal(hidden(reset), false);
    assert.equal(hidden(language), true);
    assert.equal(hidden(ocr), true);
    change(mode, 'txt');
    assert.equal(values.get('extensions.mktero.mineruLocalOCRMode'), 'txt');
    change(endpoint, 'cloud');
    assert.equal(hidden(mode), true);
    assert.equal(hidden(language), false);
    assert.equal(hidden(ocr), false);
    assert.equal(language.value, 'japan');
    assert.equal(ocr.checked, false);
    reset.click();
    assert.equal(language.value, 'ch');
    assert.equal(ocr.checked, true);
    assert.equal(doc.getElementById('mktero-mineru-cloud-model').value, 'vlm');
    assert.equal(values.get('extensions.mktero.mineruCloudLanguage'), 'ch');
    assert.equal(values.get('extensions.mktero.mineruCloudIsOCR'), true);
    assert.equal(values.get('extensions.mktero.mineruCloudModelVersion'), 'vlm');
    assert.equal(values.get('extensions.mktero.mineruLocalOCRMode'), 'txt');
    change(endpoint, 'local');
    reset.click();
    assert.equal(values.get('extensions.mktero.mineruLocalOCRMode'), 'auto');
    assert.equal(values.get('extensions.mktero.mineruLocalApiBase'), 'https://example.test');
    assert.equal(mode.value, 'auto');
    for (const provider of ['mktero', 'mistral']) {
        change(doc.getElementById('mktero-conversion-provider'), provider);
        for (const input of [language, ocr, mode, reset]) assert.equal(hidden(input), true);
    }
    controller.destroy();
    dom.window.close();
});
