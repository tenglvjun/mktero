import test from 'node:test';
import assert from 'node:assert/strict';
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
import { webcrypto } from 'node:crypto';
import {
    createMarkdownCacheKey,
    createMinerUCacheKey,
    createZoteroMarkdownCache,
    MarkdownCache,
    sha256Hex,
} from '../src/cache/markdown-cache.js';
import { MISTRAL_PARSER_PROFILE_ID } from '../src/mistral/parser-profile.js';
import { makeRestoredFigureDocument } from './helpers/restored-figure-fixture.js';
import { makeFigureInput } from './helpers/figure-fixtures.js';
import { FigureRestorationService } from '../src/figures/figure-restoration-service.js';
import { finalizeRestoredDocument } from '../src/figures/figure-finalization.js';
import { prepareFigureFixture } from './helpers/figure-preparer.js';
import { createMarkdownTabView } from '../src/ui/markdown-window.js';
import { parseHTML } from 'linkedom';
import { MarkdownTranslationService, TRANSLATION_PROFILE_ID, TRANSLATION_PROMPT_VERSION } from '../src/ai/markdown-translation-service.js';
import { collectMarkdownTranslationBlocks } from '../src/markdown/markdown-translation-blocks.js';

const CACHE_KEY = 'a'.repeat(64);
const SECOND_CACHE_KEY = 'b'.repeat(64);

for (const failure of ['render-failed', 'missing-geometry', 'resource-limit']) {
    test(`reopens an all-preserved ${failure} result from disk without a figure warning`, async t => {
        const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-preserved-cache-'));
        t.after(() => rm(rootPath, { recursive: true, force: true }));
        const options = { rootPath, ioUtils: createNodeIOUtils(),
            pathUtils: { join: path.join, filename: path.basename } };
        const { input } = makeFigureInput();
        if (failure !== 'render-failed') input.pages[0].coordinateFrame = 'unknown';
        if (failure === 'resource-limit') {
            const panel = input.blocks.find(block => block.role === 'panel');
            input.pages = Array.from({ length: 1001 }, (_, pageIndex) => ({ ...input.pages[0], pageIndex }));
            input.blocks = input.pages.map(({ pageIndex }) => ({
                ...panel, id: `panel-${pageIndex}`, pageIndex, parentId: null, sourceOrdinal: pageIndex,
            }));
        }
        const hash = data => sha256Hex(data, { crypto: webcrypto });
        const service = new FigureRestorationService({ hash, openPDF: async () => ({
            getPageGeometry: async () => ({ pageIndex: 0, width: 1000, height: 1000,
                rotation: 0, userUnit: 1, coordinateFrame: 'display-cropbox',
                viewBox: [0, 0, 1000, 1000], mediaBox: null, viewportTransform: [1, 0, 0, -1, 0, 1000] }),
            renderRegion: async () => { throw new Error('Unavailable canvas'); },
            close: async () => {},
        }) });
        const draft = await service.restore(input, { fileData: Uint8Array.of(1) });
        assert.equal(draft.input.markdown, input.markdown);
        assert.deepEqual(draft.input.assets, input.assets);
        const result = await finalizeRestoredDocument(input, draft, { prepare: prepareFigureFixture, hash });
        await new MarkdownCache(options).put(CACHE_KEY, result);
        const loaded = await new MarkdownCache(options).get(CACHE_KEY);
        assert.equal(loaded.markdown, result.markdown);
        assert.deepEqual(loaded.assets, result.assets);
        assert.deepEqual(loaded.figureMap.figures, []);
        assert.equal(loaded.figureMap.preserved.length, failure === 'resource-limit' ? 1000 : 1);
        assert.ok(loaded.figureMap.preserved.some(entry => entry.reason === failure));
        assert.equal(loaded.figureMap.markdownHash, await hash(new TextEncoder().encode(loaded.markdown)));
        const { document, window } = parseHTML('<html><body></body></html>');
        const timers = [];
        const previousSetTimeout = window.setTimeout;
        const previousClearTimeout = window.clearTimeout;
        window.setTimeout = callback => { timers.push(callback); return timers.length; };
        window.clearTimeout = () => {};
        const model = { ...loaded, itemID: 42, sourceItemID: 42, cacheKey: CACHE_KEY,
            status: 'ready', progress: 100, renderMode: 'markdown', sourceKind: 'markdown' };
        const view = createMarkdownTabView({ document, model, stylesheetText: ':host { display: block; }',
            editorFactory: ({ parent }) => {
                const content = document.createElement('div');
                parent.append(content);
                return { setDocument: ({ markdown }) => { content.textContent = markdown; },
                    refreshRendering() {}, getMarkdown: () => content.textContent,
                    destroy: () => content.remove(), setDocumentSearchHighlights() {} };
            } });
        try {
            view.render(model);
            const shadow = view.host.shadowRoot;
            const warning = shadow.querySelector('#mktero-warning');
            assert.equal(warning.hidden, true);
            assert.equal(shadow.querySelector('#mktero-warning .message-body').textContent, '');
            assert.equal(timers.length, 0);
            view.render(model);
            assert.equal(warning.hidden, true);
            assert.equal(timers.length, 0);
        }
        finally {
            view.destroy();
            window.setTimeout = previousSetTimeout;
            window.clearTimeout = previousClearTimeout;
        }
    });
}

test('round trips figure maps and keeps visible images when optional metadata is missing or invalid', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-figure-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({ rootPath, ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename } });
    const document = await makeRestoredFigureDocument();
    const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
    const metadataPath = path.join(entryPath, 'entry.json');
    await cache.put(CACHE_KEY, document);
    const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
    assert.deepEqual((await cache.get(CACHE_KEY)).figureMap, document.figureMap);
    assert.ok(metadata.figureMapBytes > 0);
    assert.equal((await cache.getStats()).sizeBytes, metadata.sizeBytes);
    await rm(path.join(entryPath, metadata.figureMapFile));
    let loaded = await cache.get(CACHE_KEY);
    assert.equal(loaded.figureMap, undefined);
    assert.equal(loaded.markdown, document.markdown);
    assert.equal(loaded.assets.length, document.assets.length);
    await cache.put(CACHE_KEY, document);
    const current = JSON.parse(await readFile(metadataPath, 'utf8'));
    const badMap = { ...document.figureMap, markdownHash: 'b'.repeat(64) };
    await writeFile(path.join(entryPath, current.figureMapFile), JSON.stringify(badMap));
    loaded = await cache.get(CACHE_KEY);
    assert.equal(loaded.figureMap, undefined);
    assert.equal(loaded.markdown, document.markdown);
    await writeFile(metadataPath, JSON.stringify({ ...current, figureMapFile: '../../outside.json' }));
    assert.equal((await cache.get(CACHE_KEY)).markdown, document.markdown);
});

test('cancellation before figure cache commit leaves the previous generation intact', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-figure-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const controller = new AbortController();
    const io = createNodeIOUtils();
    const write = io.writeUTF8.bind(io);
    io.writeUTF8 = async (file, text, options) => {
        await write(file, text, options);
        if (path.basename(file).startsWith('figure-map-')) controller.abort();
    };
    const cache = new MarkdownCache({ rootPath, ioUtils: io,
        pathUtils: { join: path.join, filename: path.basename } });
    await cache.put(CACHE_KEY, { markdown: '# Previous' });
    const document = await makeRestoredFigureDocument();
    await assert.rejects(cache.put(CACHE_KEY, document, { signal: controller.signal }), { name: 'AbortError' });
    assert.equal((await cache.get(CACHE_KEY)).markdown, '# Previous');
    assert.equal((await readdir(path.join(rootPath, 'entries', CACHE_KEY)))
        .filter(file => file.startsWith('figure-map-')).length, 0);
});

test('skips all mutations when Markdown publish rights are lost while queued', async t => {
    const { cache, ioUtils, rootPath } = await createCacheFixture(t);
    await cache.put(CACHE_KEY, { markdown: '# Corrected result', userEdited: true });
    const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
    const metadataPath = path.join(entryPath, 'entry.json');
    const before = await snapshotEntry(entryPath);
    const events = [];
    cache.setStoreChangeListener(event => events.push(event));
    const originalReadUTF8 = ioUtils.readUTF8;
    const readStarted = Promise.withResolvers();
    const resumeRead = Promise.withResolvers();
    ioUtils.readUTF8 = async filePath => {
        if (filePath === metadataPath) {
            ioUtils.readUTF8 = originalReadUTF8;
            readStarted.resolve();
            await resumeRead.promise;
        }
        return originalReadUTF8(filePath);
    };
    const mutations = [];
    for (const method of ['makeDirectory', 'write', 'writeUTF8', 'remove']) {
        const original = ioUtils[method];
        ioUtils[method] = (...args) => {
            mutations.push([method, args[0]]);
            return original(...args);
        };
    }

    const reading = cache.getStats();
    await readStarted.promise;
    let allowed = true;
    let checks = 0;
    const replacing = cache.put(CACHE_KEY, { markdown: '# Stale result' }, {
        canCommit: () => { checks++; return allowed; },
    });
    assert.equal(checks, 0);
    allowed = false;
    resumeRead.resolve();

    await reading;
    assert.equal(await replacing, undefined);
    assert.deepEqual(mutations, []);
    assert.deepEqual(events, []);
    assert.deepEqual(await snapshotEntry(entryPath), before);
    const stored = await cache.get(CACHE_KEY);
    assert.equal(stored.markdown, '# Corrected result');
    assert.equal(stored.userEdited, true);
});

test('keeps user edits and cleans unpublished Markdown payloads before metadata commit', async t => {
    for (const lastPayload of ['figure-map-', 'restoration-']) {
        await t.test(lastPayload, async t => {
            const { cache, ioUtils, rootPath } = await createCacheFixture(t);
            const previous = {
                markdown: '# Corrected result',
                userEdited: true,
                assets: [{ path: 'images/old.png', mimeType: 'image/png', data: new Uint8Array([1]) }],
            };
            await cache.put(CACHE_KEY, previous);
            const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
            const metadataPath = path.join(entryPath, 'entry.json');
            const before = await snapshotEntry(entryPath);
            const previousMetadata = await readFile(metadataPath, 'utf8');
            const { input } = makeFigureInput();
            const document = lastPayload === 'figure-map-'
                ? await makeRestoredFigureDocument()
                : prepareFigureFixture(input);
            document.sourceMap = [{
                type: 'text', markdownFrom: 0, markdownTo: 1,
                locations: [{ pageIndex: 0, bbox: [100, 200, 900, 260] }],
            }];
            document.chromeRanges = [{ from: 0, to: 1 }];
            const events = [];
            cache.setStoreChangeListener(event => events.push(event));
            const originalWriteUTF8 = ioUtils.writeUTF8;
            const payloadWritten = Promise.withResolvers();
            const resumePayload = Promise.withResolvers();
            const metadataWrites = [];
            ioUtils.writeUTF8 = async (filePath, data, options) => {
                if (filePath === metadataPath) metadataWrites.push(data);
                const result = await originalWriteUTF8(filePath, data, options);
                if (path.basename(filePath).startsWith(lastPayload)) {
                    payloadWritten.resolve(filePath);
                    await resumePayload.promise;
                }
                return result;
            };
            let allowed = true;
            const replacing = cache.put(CACHE_KEY, document, {
                canCommit: () => allowed,
                ...(lastPayload === 'restoration-'
                    ? { figureRestoration: { status: 'pending', input } }
                    : {}),
            });
            const payloadPath = await payloadWritten.promise;
            try {
                assert.ok((await readFile(payloadPath)).length > 0);
                assert.equal(await readFile(metadataPath, 'utf8'), previousMetadata);
                const unpublished = await snapshotEntry(entryPath);
                assert.ok(unpublished.length > before.length);
                for (const prefix of ['document-', 'source-map-', 'chrome-ranges-', lastPayload]) {
                    assert.ok(unpublished.some(([name]) => path.basename(name).startsWith(prefix)));
                }
                allowed = false;
            }
            finally {
                resumePayload.resolve();
            }

            assert.equal(await replacing, undefined);
            assert.deepEqual(metadataWrites, []);
            assert.deepEqual(events, []);
            assert.deepEqual(await snapshotEntry(entryPath), before);
            const stored = await cache.get(CACHE_KEY);
            assert.equal(stored.markdown, previous.markdown);
            assert.equal(stored.userEdited, true);
            assert.deepEqual(stored.assets, previous.assets);
        });
    }
});

test('finishes an invoked Markdown metadata commit before publishing a later queued generation', async t => {
    const { cache, ioUtils, rootPath } = await createCacheFixture(t);
    await cache.put(CACHE_KEY, { markdown: '# Previous result' });
    const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
    const metadataPath = path.join(entryPath, 'entry.json');
    const previousMetadata = await readFile(metadataPath, 'utf8');
    const events = [];
    cache.setStoreChangeListener(event => events.push(event));
    const originalWriteUTF8 = ioUtils.writeUTF8;
    const commitStarted = Promise.withResolvers();
    const resumeCommit = Promise.withResolvers();
    const committedGenerations = [];
    ioUtils.writeUTF8 = async (filePath, data, options) => {
        if (filePath === metadataPath) {
            const metadata = JSON.parse(data);
            if (committedGenerations.at(-1) !== metadata.markdownFile) {
                committedGenerations.push(metadata.markdownFile);
                if (committedGenerations.length === 1) {
                    commitStarted.resolve();
                    await resumeCommit.promise;
                }
            }
        }
        return originalWriteUTF8(filePath, data, options);
    };
    let allowed = true;
    const replacing = cache.put(CACHE_KEY, { markdown: '# Committed result' }, {
        canCommit: () => allowed,
    });
    await commitStarted.promise;
    let committed;
    let newer;
    try {
        assert.equal(await readFile(metadataPath, 'utf8'), previousMetadata);
        allowed = false;
        committed = cache.get(CACHE_KEY);
        newer = cache.put(CACHE_KEY, { markdown: '# Newest result' });
    }
    finally {
        resumeCommit.resolve();
    }

    await replacing;
    assert.equal((await committed).markdown, '# Committed result');
    await newer;
    assert.equal(committedGenerations.length, 2);
    const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
    assert.equal(metadata.markdownFile, committedGenerations[1]);
    assert.deepEqual((await readdir(entryPath)).sort(), ['assets', 'entry.json', metadata.markdownFile].sort());
    assert.deepEqual(events, [
        { type: 'written', cacheKey: CACHE_KEY },
        { type: 'written', cacheKey: CACHE_KEY },
    ]);
    assert.equal((await cache.get(CACHE_KEY)).markdown, '# Newest result');
});

test('restores cached Markdown and images across cache instances', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
        now: () => 1_700_000_000_000,
    };
    const result = {
        markdown: '# Cached paper',
        sourceMap: [{
            type: 'text',
            markdownFrom: 2,
            markdownTo: 14,
            locations: [{
                pageIndex: 1,
                bbox: [100, 200, 900, 260],
            }],
        }],
        assets: [{
            path: 'result/images/figure.png',
            mimeType: 'image/png',
            data: new Uint8Array([1, 2, 3]),
        }],
        assetBasePath: 'result',
        extractedPages: 2,
        totalPages: 3,
    };

    await new MarkdownCache(options).put(CACHE_KEY, result);
    const restored = await new MarkdownCache(options).get(CACHE_KEY);

    assert.equal(restored.markdown, '# Cached paper');
    assert.equal(restored.assetBasePath, 'result');
    assert.equal(restored.extractedPages, 2);
    assert.equal(restored.totalPages, 3);
    assert.deepEqual(restored.sourceMap, result.sourceMap);
    assert.deepEqual(restored.assets.map(asset => ({
        path: asset.path,
        mimeType: asset.mimeType,
        data: [...asset.data],
    })), [{
        path: 'result/images/figure.png',
        mimeType: 'image/png',
        data: [1, 2, 3],
    }]);
});

test('stores an intentionally empty user-edited Markdown document', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    });

    await cache.put(CACHE_KEY, {
        markdown: '',
        userEdited: true,
    }, { allowEmptyMarkdown: true });

    assert.deepEqual(await cache.get(CACHE_KEY), {
        markdown: '',
        assets: [],
        assetBasePath: '',
        extractedPages: null,
        totalPages: null,
        userEdited: true,
    });
});

test('stores a document translation inside its Markdown cache entry', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    };
    const cache = new MarkdownCache(options);
    const translationKey = 'c'.repeat(64);
    const translation = {
        translatedMarkdown: '# 论文',
        comparisonMarkdown: '# Paper\n\n> # 论文',
        blocks: [{ id: 'translation-0', markdown: '# 论文' }],
        model: 'example-model',
        targetLanguage: 'zh-CN',
        promptVersion: 'translation-v1',
        partial: false,
        failedBlocks: [],
    };
    await cache.put(CACHE_KEY, { markdown: '# Paper' });

    await cache.putTranslation(CACHE_KEY, translationKey, translation);

    assert.deepEqual(
        await new MarkdownCache(options).getTranslation(CACHE_KEY, translationKey),
        translation
    );
    assert.equal((await cache.getStats()).entries, 1);
    assert.ok((await cache.getStats()).sizeBytes > 7);
});

test('finds the current cached translation by target language', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    };
    const cache = new MarkdownCache(options);
    const translationKey = 'c'.repeat(64);
    const translation = {
        translatedMarkdown: '# 论文',
        comparisonMarkdown: '# Paper\n\n# 论文',
        blocks: [{ id: 'translation-0', markdown: '# 论文' }],
        sourceBlocks: [{ id: 'translation-0', markdown: '# Paper' }],
        settingsIdentity: '{"targetLanguage":"zh-CN"}',
        model: 'example-model',
        targetLanguage: 'zh-CN',
        promptVersion: 'translation-v1',
        partial: false,
        failedBlocks: [],
    };
    await cache.put(CACHE_KEY, { markdown: '# Paper' });
    await cache.putTranslation(CACHE_KEY, translationKey, translation);

    const restored = new MarkdownCache(options);

    assert.deepEqual(
        await restored.getTranslationByLanguage(CACHE_KEY, 'zh-CN'),
        { ...translation, comparisonMarkdown: '' }
    );
    assert.equal(
        await restored.getTranslationByLanguage(CACHE_KEY, 'ja-JP'),
        null
    );
});

test('retranslates a previous profile only on request and restores verified sentence ranges offline', async t => {
    const { cache, ioUtils, rootPath } = await createCacheFixture(t);
    const doc = { documentKey: CACHE_KEY, markdown: 'Accuracy improved. Latency fell.\n\nKeep this old block.' };
    const settings = { enabled: true, apiKey: 'fixture', model: 'offline-test', provider: 'custom',
        protocol: 'openai-chat-completions', apiBase: 'https://invalid.example/v1', targetLanguage: 'zh-CN' };
    const blocks = collectMarkdownTranslationBlocks(doc.markdown);
    const hash = value => sha256Hex(new TextEncoder().encode(value), { crypto: webcrypto });
    const identity = { provider: settings.provider, protocol: settings.protocol, apiBase: settings.apiBase,
        model: settings.model, reasoning: 'none', targetLanguage: settings.targetLanguage, promptVersion: 'mktero-translation-v7' };
    const oldKey = await hash(JSON.stringify({ documentKey: doc.documentKey, source: doc.markdown, ...identity }));
    const original = { translatedMarkdown: '旧译。\n\n旧段。', comparisonMarkdown: '', blocks: [
        { id: blocks[0].id, markdown: '旧译。' }, { id: blocks[1].id, markdown: '旧段。' },
    ], sourceBlocks: blocks.map(({ id, markdown }) => ({ id, markdown })), settingsIdentity: JSON.stringify(identity),
    model: settings.model, targetLanguage: settings.targetLanguage, promptVersion: identity.promptVersion,
    partial: false, failedBlocks: [] };
    await cache.put(CACHE_KEY, { markdown: doc.markdown });
    await cache.putTranslation(CACHE_KEY, oldKey, original);
    const dir = path.join(rootPath, 'entries', CACHE_KEY);
    const meta = JSON.parse(await readFile(path.join(dir, 'entry.json'), 'utf8'));
    const oldPath = path.join(dir, meta.translations[0].translationFile);
    const oldBytes = (await readFile(oldPath, 'utf8')).replace('"schemaVersion":2', '"schemaVersion":1');
    await writeFile(oldPath, oldBytes);
    let requests = 0;
    const service = () => new MarkdownTranslationService({
        getSettings: () => settings, createCacheKey: hash,
        cache: new MarkdownCache({ rootPath, ioUtils, pathUtils: { join: path.join, filename: path.basename } }),
        aiGateway: { async generateText({ messages }) {
            requests++;
            const entries = JSON.parse(messages[1].content);
            const translated = new Map([
                ['Accuracy improved.', '准确率提高了。'], ['Latency fell.', '延迟下降了。'],
                ['Keep this old block.', '重新翻译的段落。'],
            ]);
            return { text: JSON.stringify(entries.map(({ id, text }) => ({ id, text: translated.get(text) })).reverse()) };
        } },
    });
    const baseline = await service().getCachedDocumentTranslation(doc);
    assert.equal(baseline, null);
    assert.equal(requests, 0);
    const updated = await service().translateDocument(doc);
    assert.equal(requests, 1);
    assert.equal(await readFile(oldPath, 'utf8'), oldBytes);
    const fresh = await service().getCachedDocumentTranslation(doc);
    assert.deepEqual(fresh.blockRanges, updated.blockRanges);
    assert.equal(fresh.blocks[1].markdown, '重新翻译的段落。');
    assert.equal(fresh.blockRanges[1].alignmentUnits.length, 1);
    const unit = fresh.blockRanges[0].alignmentUnits[1];
    assert.deepEqual(unit.sourceRanges, [{ from: 19, to: 32 }]);
    assert.deepEqual([unit.translatedFrom, unit.translatedTo], [7, 13]);
    assert.equal(fresh.translatedMarkdown.slice(9, 11), '下降');
    assert.equal(fresh.comparisonMarkdown.slice(unit.comparisonTranslationFrom, unit.comparisonTranslationTo), '延迟下降了。');
    assert.deepEqual(fresh.blocks[0].alignment.units[1].sourceRanges, [{ from: 19, to: 32 }]);
    // Keep the valid text but damage a legal-looking offset without changing the file size.
    const latest = JSON.parse(await readFile(path.join(dir, 'entry.json'), 'utf8')).translations.at(-1);
    const sidecar = path.join(dir, latest.translationFile);
    const stored = JSON.parse(await readFile(sidecar, 'utf8'));
    stored.blocks[0].alignment.units[1].sourceRanges[0].from = 18;
    await writeFile(sidecar, JSON.stringify(stored));
    const damaged = await service().getCachedDocumentTranslation(doc);
    assert.equal(damaged.translatedMarkdown, fresh.translatedMarkdown);
    assert.equal(damaged.blockRanges[0].alignmentUnits, undefined);
    assert.equal(requests, 1);
});

test('a previous v8/v3 translation stays on disk across an explicit refresh', async t => {
    const { cache } = await createCacheFixture(t);
    const doc = { documentKey: CACHE_KEY, markdown: 'Compare $x$.' };
    const settings = {
        enabled: true, streaming: false, apiKey: 'fixture', model: 'fixture',
        provider: 'custom', protocol: 'openai-chat-completions', apiBase: 'https://invalid.example/v1',
        targetLanguage: 'zh-CN',
    };
    const [block] = collectMarkdownTranslationBlocks(doc.markdown);
    const identity = {
        provider: settings.provider, protocol: settings.protocol, apiBase: settings.apiBase,
        model: settings.model, reasoning: 'none', targetLanguage: 'zh-CN',
        promptVersion: 'mktero-translation-v8', translationProfile: 'mktero-translation-profile-v3',
    };
    const oldKey = await sha256Hex(new TextEncoder().encode(JSON.stringify({
        documentKey: CACHE_KEY, source: doc.markdown, ...identity,
    })), { crypto: webcrypto });
    await cache.put(CACHE_KEY, { markdown: doc.markdown });
    await cache.putTranslation(CACHE_KEY, oldKey, {
        model: settings.model, targetLanguage: identity.targetLanguage, promptVersion: identity.promptVersion,
        translationProfile: identity.translationProfile, settingsIdentity: JSON.stringify(identity),
        sourceBlocks: [{ id: block.id, markdown: doc.markdown }], partial: false, failedBlocks: [],
        blocks: [{ id: block.id, markdown: block.requestMarkdown.replace('Compare', '旧译') }],
        translatedMarkdown: '旧译 $x$.', comparisonMarkdown: '',
    });
    const before = await cache.getTranslation(CACHE_KEY, oldKey);
    assert.ok(before);
    let calls = 0;
    const service = new MarkdownTranslationService({
        cache, getSettings: () => settings,
        aiGateway: { async generateText({ messages }) {
            calls++;
            const rows = JSON.parse(messages[1].content);
            return { text: JSON.stringify(rows.map(({ id, text }) => ({ id, text: text.replace('Compare', '新译') }))) };
        } },
    });
    assert.equal(await service.getCachedDocumentTranslation(doc), null);
    assert.deepEqual(await service.listCachedDocumentTranslationVariants(doc), []);
    assert.deepEqual(await cache.listOutdatedTranslationLanguages(CACHE_KEY, TRANSLATION_PROFILE_ID), ['zh-CN']);
    assert.equal(calls, 0);
    const fresh = await service.translateDocument(doc);
    assert.notEqual(fresh.translationKey, oldKey);
    assert.equal(fresh.translatedMarkdown, '新译 $x$.');
    assert.deepEqual(await cache.getTranslation(CACHE_KEY, oldKey), before);
    assert.equal((await service.getCachedDocumentTranslation(doc)).translatedMarkdown, '新译 $x$.');
    assert.equal(calls, 1);
});

test('a canceled translation write keeps the previous record even after staging the replacement', async t => {
    const { cache, ioUtils, rootPath } = await createCacheFixture(t);
    const key = 'c'.repeat(64);
    const old = { translatedMarkdown: 'old', comparisonMarkdown: '', blocks: [{ id: 'b', markdown: 'old' }],
        model: 'local', targetLanguage: 'zh-CN', promptVersion: 'mktero-translation-v8', partial: false, failedBlocks: [] };
    await cache.put(CACHE_KEY, { markdown: 'source' });
    await cache.putTranslation(CACHE_KEY, key, old);
    const dir = path.join(rootPath, 'entries', CACHE_KEY);
    const before = await snapshotEntry(dir);
    const controller = new AbortController();
    const write = ioUtils.writeUTF8;
    ioUtils.writeUTF8 = async (file, data, options) => {
        await write(file, data, options);
        if (path.basename(file).startsWith('translation-')) controller.abort();
    };
    await assert.rejects(cache.putTranslation(CACHE_KEY, key, { ...old, translatedMarkdown: 'new' },
        { signal: controller.signal }), { name: 'AbortError' });
    assert.deepEqual(await snapshotEntry(dir), before);
    assert.deepEqual(await cache.getTranslation(CACHE_KEY, key), old);
});

test('stores independent translations per target language', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    };
    const cache = new MarkdownCache(options);
    const chineseKey = 'c'.repeat(64);
    const japaneseKey = 'd'.repeat(64);
    const chinese = {
        translatedMarkdown: '# 论文',
        comparisonMarkdown: '# Paper\n\n# 论文',
        blocks: [{ id: 'translation-0', markdown: '# 论文' }],
        model: 'example-model',
        targetLanguage: 'zh-CN',
        promptVersion: 'translation-v1',
        partial: false,
        failedBlocks: [],
    };
    const japanese = {
        ...chinese,
        translatedMarkdown: '# 論文',
        comparisonMarkdown: '# Paper\n\n# 論文',
        blocks: [{ id: 'translation-0', markdown: '# 論文' }],
        targetLanguage: 'ja-JP',
    };
    await cache.put(CACHE_KEY, { markdown: '# Paper' });

    await cache.putTranslation(CACHE_KEY, chineseKey, chinese);
    await cache.putTranslation(CACHE_KEY, japaneseKey, japanese);

    const restored = new MarkdownCache(options);
    assert.deepEqual(
        await restored.getTranslation(CACHE_KEY, chineseKey),
        chinese
    );
    assert.deepEqual(
        await restored.getTranslation(CACHE_KEY, japaneseKey),
        japanese
    );
});

test('retains prior source translations for the same language', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    };
    const cache = new MarkdownCache(options);
    const oldChineseKey = 'c'.repeat(64);
    const newChineseKey = 'd'.repeat(64);
    const japaneseKey = 'e'.repeat(64);
    const base = {
        translatedMarkdown: '# Translation',
        comparisonMarkdown: '# Paper\n\n# Translation',
        blocks: [{ id: 'translation-0', markdown: '# Translation' }],
        model: 'example-model',
        promptVersion: 'translation-v1',
        partial: false,
        failedBlocks: [],
    };
    await cache.put(CACHE_KEY, { markdown: '# Paper' });
    await cache.putTranslation(CACHE_KEY, oldChineseKey, {
        ...base,
        targetLanguage: 'zh-CN',
        settingsIdentity: 'previous settings',
    });
    await cache.putTranslation(CACHE_KEY, japaneseKey, {
        ...base,
        targetLanguage: 'ja-JP',
    });

    await cache.putTranslation(CACHE_KEY, newChineseKey, {
        ...base,
        model: 'new-model',
        targetLanguage: 'zh-CN',
        settingsIdentity: 'new settings',
    });

    assert.equal((await cache.getTranslationByLanguage(CACHE_KEY, 'zh-CN', {
        promptVersion: base.promptVersion, settingsIdentity: 'previous settings',
    })).model, 'example-model');
    assert.equal(await cache.getTranslationByLanguage(CACHE_KEY, 'zh-CN', {
        promptVersion: 'unknown', settingsIdentity: 'previous settings',
    }), null);

    assert.equal(
        (await cache.getTranslation(CACHE_KEY, oldChineseKey)).model,
        'example-model'
    );
    assert.equal(
        (await cache.getTranslation(CACHE_KEY, newChineseKey)).model,
        'new-model'
    );
    assert.equal(
        (await cache.getTranslationByLanguage(CACHE_KEY, 'zh-CN')).model,
        'new-model'
    );
    assert.equal(
        (await cache.getTranslation(CACHE_KEY, japaneseKey)).targetLanguage,
        'ja-JP'
    );
});

test('filters cached translations by profile without opening obsolete files or deleting them', async t => {
    const { cache, ioUtils, rootPath } = await createCacheFixture(t);
    const language = 'zh-CN';
    const identity = { promptVersion: TRANSLATION_PROMPT_VERSION, settingsIdentity: 'same settings' };
    const current = { ...identity, translationProfile: TRANSLATION_PROFILE_ID };
    const translation = { ...identity, targetLanguage: language, model: 'example',
        translatedMarkdown: '译文', comparisonMarkdown: '', blocks: [{ id: 'p', markdown: '译文' }] };
    await cache.put(CACHE_KEY, { markdown: 'Original' });
    await cache.putTranslation(CACHE_KEY, '1'.repeat(64), { ...translation, ...current });
    await cache.putTranslation(CACHE_KEY, '2'.repeat(64), translation);
    await cache.putTranslation(CACHE_KEY, '3'.repeat(64), { ...translation, translationProfile: 'previous-profile' });
    const dir = path.join(rootPath, 'entries', CACHE_KEY);
    const before = await snapshotEntry(dir);
    const reads = [];
    const read = ioUtils.readUTF8;
    ioUtils.readUTF8 = file => {
        if (path.basename(file).startsWith('translation-')) reads.push(file);
        return read(file);
    };
    assert.deepEqual(await cache.listOutdatedTranslationLanguages(CACHE_KEY, TRANSLATION_PROFILE_ID), [language]);
    assert.equal(reads.length, 0);
    const cached = await cache.getTranslationByLanguage(CACHE_KEY, language, current);
    assert.equal(cached?.translationProfile, TRANSLATION_PROFILE_ID);
    assert.equal(reads.length, 1);
    assert.deepEqual(await snapshotEntry(dir), before);
    await cache.put(SECOND_CACHE_KEY, { markdown: 'Original' });
    assert.equal(await cache.copyTranslations(CACHE_KEY, SECOND_CACHE_KEY), 1);
    assert.deepEqual(await cache.listOutdatedTranslationLanguages(SECOND_CACHE_KEY, TRANSLATION_PROFILE_ID), []);
});

test('retains all cached translation variants and removes replaced files', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    });
    await cache.put(CACHE_KEY, { markdown: '# Paper' });
    for (let index = 0; index < 33; index++) {
        await cache.putTranslation(
            CACHE_KEY,
            (index + 1).toString(16).padStart(64, '0'),
            {
                translatedMarkdown: '# Translation',
                comparisonMarkdown: '# Paper\n\n# Translation',
                blocks: [{
                    id: 'translation-0',
                    markdown: '# Translation',
                }],
                model: 'example-model',
                targetLanguage: `language-${index}`,
                promptVersion: 'translation-v1',
                partial: false,
                failedBlocks: [],
            }
        );
    }
    const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
    const metadata = JSON.parse(await readFile(
        path.join(entryPath, 'entry.json'),
        'utf8'
    ));
    const translationFiles = (await readdir(entryPath)).filter(file => (
        /^translation-.*\.json$/.test(file)
    ));

    assert.equal(metadata.translations.length, 33);
    assert.equal(translationFiles.length, 33, JSON.stringify({
        referenced: metadata.translations.map(value => value.translationFile),
        translationFiles,
    }));
    assert.equal(
        (await cache.getTranslation(CACHE_KEY, '1'.padStart(64, '0')))
            .targetLanguage,
        'language-0'
    );
    assert.equal(
        (await cache.getTranslation(CACHE_KEY, '21'.padStart(64, '0')))
            .targetLanguage,
        'language-32'
    );
});

test('repairs duplicate translation metadata and removes its files', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    });
    await cache.put(CACHE_KEY, { markdown: '# Paper' });
    for (let index = 0; index < 32; index++) {
        await cache.putTranslation(
            CACHE_KEY,
            (index + 1).toString(16).padStart(64, '0'),
            {
                translatedMarkdown: '# Translation',
                comparisonMarkdown: '# Paper\n\n# Translation',
                blocks: [{
                    id: 'translation-0',
                    markdown: '# Translation',
                }],
                model: 'example-model',
                targetLanguage: `language-${index}`,
                promptVersion: 'translation-v1',
                partial: false,
                failedBlocks: [],
            }
        );
    }
    const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
    const metadataPath = path.join(entryPath, 'entry.json');
    const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
    const excessFile = 'translation-excess.json';
    await writeFile(path.join(entryPath, excessFile), '{}');
    metadata.translations.push({
        translationFile: excessFile,
        translationKey: '1'.padStart(64, '0'),
        translationBytes: 2,
        targetLanguage: 'excess-language',
    });
    metadata.sizeBytes += 2;
    await writeFile(metadataPath, JSON.stringify(metadata));

    assert.equal((await cache.get(CACHE_KEY)).markdown, '# Paper');
    const repaired = JSON.parse(await readFile(metadataPath, 'utf8'));
    assert.equal(repaired.translations.length, 32);
    await assert.rejects(access(path.join(entryPath, excessFile)));
});

test('stores partial translation failures inside the Markdown cache entry', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    };
    const cache = new MarkdownCache(options);
    const translationKey = 'd'.repeat(64);
    const translation = {
        translatedMarkdown: '# Paper',
        comparisonMarkdown: '# Paper\n\n> # Paper',
        blocks: [{ id: 'translation-0', markdown: '# Paper' }],
        model: 'example-model',
        targetLanguage: 'zh-CN',
        promptVersion: 'translation-v2',
        partial: true,
        failedBlocks: [{
            id: 'translation-0',
            message: 'The response was invalid',
        }],
    };
    await cache.put(CACHE_KEY, { markdown: '# Paper' });

    await cache.putTranslation(CACHE_KEY, translationKey, translation);

    assert.deepEqual(
        await new MarkdownCache(options).getTranslation(CACHE_KEY, translationKey),
        translation
    );
});

test('rejects a non-boolean partial translation cache marker', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    });
    await cache.put(CACHE_KEY, { markdown: '# Paper' });

    assert.throws(() => cache.putTranslation(
        CACHE_KEY,
        'd'.repeat(64),
        {
            translatedMarkdown: '# Paper',
            comparisonMarkdown: '# Paper\n\n> # Paper',
            blocks: [{ id: 'translation-0', markdown: '# Paper' }],
            model: 'example-model',
            targetLanguage: 'zh-CN',
            promptVersion: 'translation-v2',
            partial: 'false',
            failedBlocks: [{
                id: 'translation-0',
                message: 'The response was invalid',
            }],
        }
    ), /invalid cached document translation/i);
});

test('replacing or clearing Markdown removes its stored translation', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    });
    const translationKey = 'c'.repeat(64);
    const translation = {
        translatedMarkdown: '# 论文',
        comparisonMarkdown: '# Paper\n\n> # 论文',
        blocks: [{ id: 'translation-0', markdown: '# 论文' }],
        model: 'example-model',
        targetLanguage: 'zh-CN',
        promptVersion: 'translation-v1',
        partial: false,
        failedBlocks: [],
    };
    await cache.put(CACHE_KEY, { markdown: '# Paper' });
    await cache.putTranslation(CACHE_KEY, translationKey, translation);

    await cache.put(CACHE_KEY, { markdown: '# Reparsed paper' });
    assert.equal(await cache.getTranslation(CACHE_KEY, translationKey), null);

    await cache.putTranslation(CACHE_KEY, translationKey, translation);
    await cache.clear();
    assert.equal(await cache.getTranslation(CACHE_KEY, translationKey), null);
});

test('copies translations to a new profile entry of the same PDF', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    });
    const translation = language => ({
        translatedMarkdown: `# ${language}`,
        comparisonMarkdown: '',
        blocks: [{ id: 'translation-0', markdown: `# ${language}` }],
        sourceBlocks: [{ id: 'translation-0', markdown: '# Paper' }],
        settingsIdentity: 'settings',
        translationProfile: TRANSLATION_PROFILE_ID,
        model: 'example-model',
        targetLanguage: language,
        promptVersion: 'translation-v1',
        partial: false,
        failedBlocks: [],
    });
    await cache.put(CACHE_KEY, { markdown: '# Paper' });
    await cache.putTranslation(CACHE_KEY, 'c'.repeat(64), translation('zh-CN'));
    await cache.putTranslation(CACHE_KEY, 'd'.repeat(64), translation('ja-JP'));
    await cache.put(SECOND_CACHE_KEY, { markdown: '# Paper\n\nReparsed.' });

    assert.equal(await cache.copyTranslations(CACHE_KEY, SECOND_CACHE_KEY), 2);
    assert.deepEqual(await cache.getTranslationByLanguage(SECOND_CACHE_KEY, 'zh-CN'), translation('zh-CN'));
    assert.deepEqual(await cache.getTranslationByLanguage(SECOND_CACHE_KEY, 'ja-JP'), translation('ja-JP'));
    // The earlier entry keeps its own translations.
    assert.deepEqual(await cache.getTranslationByLanguage(CACHE_KEY, 'zh-CN'), translation('zh-CN'));
    // An entry that already has translations, a missing entry, and the same
    // entry are left alone.
    assert.equal(await cache.copyTranslations(CACHE_KEY, SECOND_CACHE_KEY), 0);
    assert.equal(await cache.copyTranslations('e'.repeat(64), SECOND_CACHE_KEY), 0);
    assert.equal(await cache.copyTranslations(CACHE_KEY, 'f'.repeat(64)), 0);
    assert.equal(await cache.copyTranslations(CACHE_KEY, CACHE_KEY), 0);
});

test('a copied translation reuses only the blocks whose source text is unchanged', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    });
    const settings = {
        enabled: true, provider: 'custom', protocol: 'openai-chat-completions',
        apiBase: 'https://api.example.com/v1', apiKey: 'token', model: 'example-chat',
        targetLanguage: 'zh-CN', requestTimeoutMs: 30_000, maxOutputTokens: 2_048,
    };
    const settingsIdentity = JSON.stringify({
        provider: settings.provider, protocol: settings.protocol, apiBase: settings.apiBase,
        model: settings.model, reasoning: 'none', targetLanguage: 'zh-CN', promptVersion: TRANSLATION_PROMPT_VERSION,
        translationProfile: TRANSLATION_PROFILE_ID,
    });
    const oldSource = 'First paragraph of the paper.\n\nA second paragraph split in two.';
    const newSource = 'First paragraph of the paper.\n\nA second paragraph joined across the page.';
    const oldBlocks = collectMarkdownTranslationBlocks(oldSource).filter(block => block.translatable);
    await cache.put(CACHE_KEY, { markdown: oldSource });
    await cache.putTranslation(CACHE_KEY, 'c'.repeat(64), {
        translatedMarkdown: '论文的第一段。\n\n第二段。',
        comparisonMarkdown: '',
        blocks: [{ id: oldBlocks[0].id, markdown: '论文的第一段。' }, { id: oldBlocks[1].id, markdown: '第二段。' }],
        sourceBlocks: oldBlocks.map(block => ({ id: block.id, markdown: block.markdown })),
        settingsIdentity,
        model: settings.model,
        targetLanguage: 'zh-CN',
        promptVersion: TRANSLATION_PROMPT_VERSION,
        translationProfile: TRANSLATION_PROFILE_ID,
        partial: false,
        failedBlocks: [],
    });
    await cache.put(SECOND_CACHE_KEY, { markdown: newSource });
    assert.equal(await cache.copyTranslations(CACHE_KEY, SECOND_CACHE_KEY), 1);

    const service = new MarkdownTranslationService({
        aiGateway: { generateText: async () => { throw new Error('No request expected'); } },
        cache,
        getSettings: () => settings,
        createCacheKey: async () => 'd'.repeat(64),
    });
    const cached = await service.getCachedDocumentTranslation({ documentKey: SECOND_CACHE_KEY, markdown: newSource });
    assert.equal(cached.partial, true);
    assert.equal(cached.translatedMarkdown, '论文的第一段。\n\nA second paragraph joined across the page.');
    const newBlocks = collectMarkdownTranslationBlocks(newSource).filter(block => block.translatable);
    assert.deepEqual(cached.pendingBlockIDs, [newBlocks[1].id]);
});

test('removes only the corrupted language from a multilingual cache', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    });
    const translationKey = 'c'.repeat(64);
    const secondTranslationKey = 'd'.repeat(64);
    await cache.put(CACHE_KEY, { markdown: '# Paper' });
    await cache.putTranslation(CACHE_KEY, translationKey, {
        translatedMarkdown: '# 论文',
        comparisonMarkdown: '# Paper\n\n> # 论文',
        blocks: [{ id: 'translation-0', markdown: '# 论文' }],
        model: 'example-model',
        targetLanguage: 'zh-CN',
        promptVersion: 'translation-v1',
        partial: false,
        failedBlocks: [],
    });
    await cache.putTranslation(CACHE_KEY, secondTranslationKey, {
        translatedMarkdown: '# 論文',
        comparisonMarkdown: '# Paper\n\n> # 論文',
        blocks: [{ id: 'translation-0', markdown: '# 論文' }],
        model: 'example-model',
        targetLanguage: 'ja-JP',
        promptVersion: 'translation-v1',
        partial: false,
        failedBlocks: [],
    });
    const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
    const metadataPath = path.join(entryPath, 'entry.json');
    const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
    await writeFile(
        path.join(
            entryPath,
            metadata.translations.find(candidate => (
                candidate.translationKey === translationKey
            )).translationFile
        ),
        '{not-json'
    );

    assert.equal(
        await cache.getTranslation(CACHE_KEY, translationKey),
        null
    );
    assert.equal(
        (await cache.getTranslation(CACHE_KEY, secondTranslationKey))
            .targetLanguage,
        'ja-JP'
    );
    assert.equal((await cache.get(CACHE_KEY)).markdown, '# Paper');
    const repairedMetadata = JSON.parse(await readFile(metadataPath, 'utf8'));
    assert.deepEqual(
        repairedMetadata.translations.map(candidate => candidate.translationKey),
        [secondTranslationKey]
    );
    assert.equal((await cache.getStats()).entries, 1);
    assert.ok((await cache.getStats()).sizeBytes > '# Paper'.length);
});

test('migrates and reads legacy single-translation metadata', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    };
    const cache = new MarkdownCache(options);
    const translationKey = 'c'.repeat(64);
    const translation = {
        translatedMarkdown: '# 论文',
        comparisonMarkdown: '# Paper\n\n# 论文',
        blocks: [{ id: 'translation-0', markdown: '# 论文' }],
        model: 'legacy-model',
        targetLanguage: 'zh-CN',
        promptVersion: 'translation-v1',
        partial: false,
        failedBlocks: [],
    };
    await cache.put(CACHE_KEY, { markdown: '# Paper' });
    await cache.putTranslation(CACHE_KEY, translationKey, translation);
    const metadataPath = path.join(rootPath, 'entries', CACHE_KEY, 'entry.json');
    const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
    const [descriptor] = metadata.translations;
    delete metadata.translations;
    Object.assign(metadata, {
        translationFile: descriptor.translationFile,
        translationKey: descriptor.translationKey,
        translationBytes: descriptor.translationBytes,
    });
    await writeFile(metadataPath, JSON.stringify(metadata));

    assert.deepEqual(
        await new MarkdownCache(options).getTranslation(CACHE_KEY, translationKey),
        translation
    );
    const migrated = JSON.parse(await readFile(metadataPath, 'utf8'));
    assert.equal(migrated.translations[0].targetLanguage, 'zh-CN');
    assert.equal('translationFile' in migrated, false);
});

test('persists a pending figure restoration input and rehydrates it from cached assets', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-restoration-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
        now: () => 1_700_000_000_000,
    };
    const { input } = makeFigureInput();
    const document = prepareFigureFixture(input);
    await new MarkdownCache(options).put(CACHE_KEY, document, {
        figureRestoration: { status: 'pending', input, completedFigureIds: ['fig-p0-b0'] },
    });
    const restored = await new MarkdownCache(options).get(CACHE_KEY);
    assert.equal(restored.markdown, document.markdown);
    assert.equal(restored.figureRestoration.status, 'pending');
    assert.deepEqual(restored.figureRestoration.completedFigureIds, ['fig-p0-b0']);
    assert.equal(restored.restorationInput.provider, input.provider);
    assert.equal(restored.restorationInput.markdown, input.markdown);
    assert.equal(restored.restorationInput.blocks.length, input.blocks.length);
    assert.equal(restored.restorationInput.assets.length, input.assets.length);
    assert.equal(restored.restorationInput.assets[0].path, input.assets[0].path);
    assert.ok(restored.restorationInput.assets[0].data.byteLength > 0);
});

test('keeps the readable document when the stored restoration input is corrupted', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-restoration-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    };
    const { input } = makeFigureInput();
    const document = prepareFigureFixture(input);
    await new MarkdownCache(options).put(CACHE_KEY, document, {
        figureRestoration: { status: 'pending', input },
    });
    const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
    const restorationFile = (await readdir(entryPath)).find(file => file.startsWith('restoration-'));
    await writeFile(path.join(entryPath, restorationFile), '{}');
    const restored = await new MarkdownCache(options).get(CACHE_KEY);
    assert.equal(restored.markdown, document.markdown);
    assert.equal(restored.figureRestoration.status, 'pending');
    assert.equal('restorationInput' in restored, false);
});

test('writes a completed figure restoration status without an input file', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-restoration-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = { rootPath, ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename } };
    await new MarkdownCache(options).put(CACHE_KEY, { markdown: '# Paper' }, {
        figureRestoration: { status: 'complete' },
    });
    const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
    assert.equal((await readdir(entryPath)).some(file => file.startsWith('restoration-')), false);
    const restored = await new MarkdownCache(options).get(CACHE_KEY);
    assert.equal('figureRestoration' in restored, false);
});

test('records where an unfinished figure restoration starts again, and the document structure', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-restoration-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = { rootPath, ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename } };
    await new MarkdownCache(options).put(CACHE_KEY, { markdown: '# Paper', documentStructure: 'mineru-ir-v1' }, {
        figureRestoration: { status: 'pending', source: 'mineru-result-store', completedFigureIds: [] },
    });
    const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
    assert.equal((await readdir(entryPath)).some(file => file.startsWith('restoration-')), false);
    const restored = await new MarkdownCache(options).get(CACHE_KEY);
    assert.deepEqual(restored.figureRestoration, {
        status: 'pending', completedFigureIds: [], source: 'mineru-result-store',
    });
    assert.equal('restorationInput' in restored, false);
    assert.equal(restored.documentStructure, 'mineru-ir-v1');
    await new MarkdownCache(options).put(CACHE_KEY, { markdown: '# Paper', documentStructure: 'Not Valid!' });
    assert.equal('documentStructure' in await new MarkdownCache(options).get(CACHE_KEY), false);
});

test('restores cached chromeRanges next to the source map', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
        now: () => 1_700_000_000_000,
    };
    const result = {
        markdown: 'Hello\n\n12\n\nWorld',
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: 5,
            locations: [{ pageIndex: 0, bbox: [100, 200, 900, 260] }],
        }],
        chromeRanges: [{ from: 5, to: 11 }],
    };
    await new MarkdownCache(options).put(CACHE_KEY, result);
    const restored = await new MarkdownCache(options).get(CACHE_KEY);
    assert.deepEqual(restored.chromeRanges, [{ from: 5, to: 11 }]);
    assert.equal(restored.markdown, result.markdown);
});

test('opens a cache entry when the chromeRanges sidecar is missing', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    };
    await new MarkdownCache(options).put(CACHE_KEY, { markdown: '# Paper' });
    const restored = await new MarkdownCache(options).get(CACHE_KEY);
    assert.equal(restored.markdown, '# Paper');
    assert.equal('chromeRanges' in restored, false);
});

test('keeps cached Markdown when chromeRanges bytes do not match', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    };
    await new MarkdownCache(options).put(CACHE_KEY, {
        markdown: 'Hello\n\n12\n\nWorld',
        chromeRanges: [{ from: 5, to: 11 }],
    });
    const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
    const chromeFile = (await readdir(entryPath)).find(file => (
        file.startsWith('chrome-ranges-')
    ));
    await writeFile(path.join(entryPath, chromeFile), ' '.repeat(1024));
    const restored = await new MarkdownCache(options).get(CACHE_KEY);
    assert.equal(restored.markdown, 'Hello\n\n12\n\nWorld');
    assert.equal('chromeRanges' in restored, false);
});

test('reads a cache entry created before source maps were available', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    });

    await cache.put(CACHE_KEY, { markdown: '# Legacy cache' });
    const restored = await cache.get(CACHE_KEY);

    assert.equal(restored.markdown, '# Legacy cache');
    assert.equal('sourceMap' in restored, false);
});

test('rejects an invalid source rectangle before caching it', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    });

    await assert.rejects(() => cache.put(CACHE_KEY, {
        markdown: 'Mapped source text.',
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: 19,
            locations: [{ pageIndex: 0, bbox: [100, 100, 1001, 200] }],
        }],
    }), /source location/i);
});

test('rejects source maps that exceed byte or aggregate location budgets', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const options = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    };
    const result = {
        markdown: 'Mapped source text.',
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: 19,
            locations: [
                { pageIndex: 0, bbox: [100, 100, 900, 200] },
                { pageIndex: 1, bbox: [100, 100, 900, 200] },
            ],
        }],
    };

    await assert.rejects(
        () => new MarkdownCache({
            ...options,
            maxSourceMapBytes: 2,
        }).put(CACHE_KEY, result),
        /source map size limit/i
    );
    await assert.rejects(
        () => new MarkdownCache({
            ...options,
            maxSourceLocations: 1,
        }).put(CACHE_KEY, result),
        /source map location limit/i
    );
});

test('checks a cached source-map file size before reading it', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const ioUtils = createNodeIOUtils();
    const cache = new MarkdownCache({
        rootPath,
        ioUtils,
        pathUtils: { join: path.join, filename: path.basename },
    });
    await cache.put(CACHE_KEY, {
        markdown: 'Mapped source text.',
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: 19,
            locations: [{ pageIndex: 0, bbox: [100, 100, 900, 200] }],
        }],
    });
    const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
    const sourceMapFile = (await readdir(entryPath)).find(file => (
        file.startsWith('source-map-')
    ));
    await writeFile(path.join(entryPath, sourceMapFile), ' '.repeat(1024));
    const originalReadUTF8 = ioUtils.readUTF8;
    let sourceMapReads = 0;
    ioUtils.readUTF8 = filePath => {
        if (path.basename(filePath).startsWith('source-map-')) sourceMapReads++;
        return originalReadUTF8(filePath);
    };

    assert.equal(await cache.get(CACHE_KEY), null);
    assert.equal(sourceMapReads, 0);
});

test('keeps entries when the cache grows beyond the former entry limit', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    let timestamp = 1_700_000_000_000;
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
        now: () => timestamp,
    });

    await cache.put(CACHE_KEY, { markdown: '# First' });
    timestamp++;
    await cache.put(SECOND_CACHE_KEY, { markdown: '# Second' });

    assert.equal((await cache.get(CACHE_KEY)).markdown, '# First');
    assert.equal((await cache.get(SECOND_CACHE_KEY)).markdown, '# Second');
});

test('reports cache usage and clears every cached result', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    });
    await cache.put(CACHE_KEY, {
        markdown: '# Paper',
        assets: [{
            path: 'result/images/figure.png',
            mimeType: 'image/png',
            data: new Uint8Array([1, 2, 3]),
        }],
    });

    assert.deepEqual(await cache.getStats(), { entries: 1, sizeBytes: 10 });

    await cache.clear();

    assert.deepEqual(await cache.getStats(), { entries: 0, sizeBytes: 0 });
    assert.equal(await cache.get(CACHE_KEY), null);
});

test('keys cache entries by PDF content and MinerU processing profile', async () => {
    const abc = new TextEncoder().encode('abc');
    assert.equal(
        await sha256Hex(abc, { crypto: webcrypto }),
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );

    const first = await createMinerUCacheKey(abc, { crypto: webcrypto });
    const same = await createMinerUCacheKey(abc, { crypto: webcrypto });
    const changedContent = await createMinerUCacheKey(
        new TextEncoder().encode('changed'),
        { crypto: webcrypto }
    );
    const changedProfile = await createMinerUCacheKey(abc, {
        crypto: webcrypto,
        parserProfile: 'mineru-vlm-ocr-formula-table-v2',
    });

    assert.match(first, /^[a-f0-9]{64}$/);
    assert.equal(first, same);
    assert.notEqual(first, changedContent);
    assert.notEqual(first, changedProfile);
});

test('isolates cache keys for MinerU and Mistral parser profiles', async () => {
    const pdf = new TextEncoder().encode('same PDF bytes');
    const mineruKey = await createMinerUCacheKey(pdf, { crypto: webcrypto });
    const mistralKey = await createMarkdownCacheKey(pdf, {
        crypto: webcrypto,
        parserProfile: MISTRAL_PARSER_PROFILE_ID,
    });

    assert.notEqual(mineruKey, mistralKey);
});

test('treats a corrupted cache entry as a miss and removes it', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
    });
    await cache.put(CACHE_KEY, { markdown: '# Paper' });
    await writeFile(
        path.join(rootPath, 'entries', CACHE_KEY, 'entry.json'),
        '{not-json'
    );

    assert.equal(await cache.get(CACHE_KEY), null);
    assert.deepEqual(await cache.getStats(), { entries: 0, sizeBytes: 0 });
});

test('strict reads retain damaged Markdown entries while default reads still self-heal', async t => {
    for (const failure of ['metadata', 'size', 'read']) {
        await t.test(failure, async t => {
            const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
            t.after(() => rm(rootPath, { recursive: true, force: true }));
            const io = createNodeIOUtils();
            const cache = new MarkdownCache({ rootPath, ioUtils: io,
                pathUtils: { join: path.join, filename: path.basename } });
            await cache.put(CACHE_KEY, { markdown: '# Paper' });
            const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
            const metadataPath = path.join(entryPath, 'entry.json');
            const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
            const markdownPath = path.join(entryPath, metadata.markdownFile);
            const ioError = Object.assign(new Error('Disk read failed'), { code: 'EIO' });
            if (failure === 'metadata') await writeFile(metadataPath, '{');
            else if (failure === 'size') await writeFile(markdownPath, '# Changed');
            else {
                const read = io.readUTF8;
                io.readUTF8 = async filePath => {
                    if (filePath === markdownPath) throw ioError;
                    return read(filePath);
                };
            }
            const before = await Promise.all([readFile(metadataPath), readFile(markdownPath)]);
            for (let attempt = 0; attempt < 2; attempt++) {
                await assert.rejects(cache.get(CACHE_KEY, { throwOnReadError: true }), error => {
                    if (failure === 'read') assert.equal(error, ioError);
                    else if (failure === 'metadata') assert.ok(error instanceof SyntaxError);
                    else assert.match(error.message, /size/);
                    return true;
                });
                assert.deepEqual(await Promise.all([readFile(metadataPath), readFile(markdownPath)]), before);
            }
            assert.equal(await cache.get(CACHE_KEY), null);
            assert.equal(await io.exists(entryPath), false);
        });
    }
});

test('strict Markdown reads still return null for missing entries and retain old entries', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    let timestamp = 1_000;
    const cache = new MarkdownCache({ rootPath, ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename }, now: () => timestamp });
    assert.equal(await cache.get(CACHE_KEY, { throwOnReadError: true }), null);
    await cache.put(CACHE_KEY, { markdown: '# Paper' });
    timestamp += 101;
    assert.equal((await cache.get(CACHE_KEY, { throwOnReadError: true })).markdown, '# Paper');
    assert.deepEqual(await cache.getStats(), { entries: 1, sizeBytes: 7 });
});

test('Markdown reads propagate AbortError without removing the entry', async t => {
    for (const throwOnReadError of [false, true]) {
        for (const failure of ['metadata', 'markdown', 'chrome-ranges', 'figure-map', 'restoration', 'legacy-translation', 'touch', 'cleanup']) {
            if (throwOnReadError && failure === 'cleanup') continue;
            await t.test(`${failure}, strict=${throwOnReadError}`, async t => {
                const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
                t.after(() => rm(rootPath, { recursive: true, force: true }));
                const io = createNodeIOUtils();
                const cache = new MarkdownCache({ rootPath, ioUtils: io,
                    pathUtils: { join: path.join, filename: path.basename } });
                await cache.put(CACHE_KEY, { markdown: '# Paper' });
                const entryPath = path.join(rootPath, 'entries', CACHE_KEY);
                const metadataPath = path.join(entryPath, 'entry.json');
                const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
                let targetPath = metadataPath;
                if (failure === 'cleanup') {
                    await writeFile(metadataPath, '{');
                    targetPath = entryPath;
                }
                else if (failure === 'markdown') targetPath = path.join(entryPath, metadata.markdownFile);
                else if (!['metadata', 'touch'].includes(failure)) {
                    const sidecar = `${failure === 'legacy-translation' ? 'translation' : failure}-test.json`;
                    targetPath = path.join(entryPath, sidecar);
                    await writeFile(targetPath, '{}');
                    if (failure === 'chrome-ranges') Object.assign(metadata, { chromeRangesFile: sidecar, chromeRangesBytes: 2 });
                    else if (failure === 'figure-map') Object.assign(metadata, { figureMapFile: sidecar, figureMapBytes: 2 });
                    else if (failure === 'restoration') metadata.figureRestoration = {
                        status: 'pending', inputFile: sidecar, inputBytes: 2,
                    };
                    else Object.assign(metadata, {
                        translationFile: sidecar, translationBytes: 2, translationKey: SECOND_CACHE_KEY,
                    });
                    metadata.sizeBytes += 2;
                    await writeFile(metadataPath, JSON.stringify(metadata));
                }
                const error = Object.assign(new Error('Read cancelled'), { name: 'AbortError' });
                const ioMethod = failure === 'cleanup' ? 'remove' : failure === 'touch' ? 'writeUTF8' : 'readUTF8';
                const original = io[ioMethod];
                io[ioMethod] = async (filePath, ...args) => {
                    if (filePath === targetPath) throw error;
                    return original(filePath, ...args);
                };
                await assert.rejects(cache.get(CACHE_KEY, { throwOnReadError }), value => value === error);
                assert.equal(await io.exists(path.join(entryPath, metadata.markdownFile)), true);
                io[ioMethod] = original;
            });
        }
    }
});

test('keeps the previous result when replacing a cache entry fails', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const ioUtils = createNodeIOUtils();
    const cache = new MarkdownCache({
        rootPath,
        ioUtils,
        pathUtils: { join: path.join, filename: path.basename },
    });
    await cache.put(CACHE_KEY, { markdown: '# Previous result' });
    const originalWriteUTF8 = ioUtils.writeUTF8;
    ioUtils.writeUTF8 = async (filePath, data, options) => {
        if (data === '# Replacement result') throw new Error('disk full');
        return originalWriteUTF8(filePath, data, options);
    };

    await assert.rejects(
        () => cache.put(CACHE_KEY, { markdown: '# Replacement result' }),
        /disk full/
    );

    assert.equal((await cache.get(CACHE_KEY)).markdown, '# Previous result');
});

test('creates a Zotero cache under the current profile directory', () => {
    const ioUtils = createNodeIOUtils();
    const pathUtils = { join: path.join, filename: path.basename };
    const cache = createZoteroMarkdownCache({
        zotero: { Profile: { dir: '/profiles/test-profile' } },
        ioUtils,
        pathUtils,
    });

    assert.ok(cache instanceof MarkdownCache);
    assert.equal(
        cache.rootPath,
        path.join('/profiles/test-profile', 'mktero-cache', 'v1')
    );
});

test('serializes reads with replacement writes for the same PDF', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const ioUtils = createNodeIOUtils();
    const cache = new MarkdownCache({
        rootPath,
        ioUtils,
        pathUtils: { join: path.join, filename: path.basename },
    });
    await cache.put(CACHE_KEY, { markdown: '# Previous result' });

    const originalReadUTF8 = ioUtils.readUTF8;
    const originalWriteUTF8 = ioUtils.writeUTF8;
    let releaseRead;
    let markReadStarted;
    const readStarted = new Promise(resolve => { markReadStarted = resolve; });
    const resumeRead = new Promise(resolve => { releaseRead = resolve; });
    let pauseMarkdownRead = true;
    let replacementStarted = false;
    ioUtils.readUTF8 = async filePath => {
        if (pauseMarkdownRead && path.basename(filePath).startsWith('document-')) {
            pauseMarkdownRead = false;
            markReadStarted();
            await resumeRead;
        }
        return originalReadUTF8(filePath);
    };
    ioUtils.writeUTF8 = async (filePath, data, options) => {
        if (data === '# Replacement result') replacementStarted = true;
        return originalWriteUTF8(filePath, data, options);
    };

    const reading = cache.get(CACHE_KEY);
    await readStarted;
    const replacing = cache.put(CACHE_KEY, { markdown: '# Replacement result' });
    for (let index = 0; index < 20 && !replacementStarted; index++) {
        await new Promise(resolve => setImmediate(resolve));
    }
    const replacementStartedBeforeReadFinished = replacementStarted;
    releaseRead();

    assert.equal((await reading).markdown, '# Previous result');
    await replacing;
    assert.equal(replacementStartedBeforeReadFinished, false);
    assert.equal((await cache.get(CACHE_KEY)).markdown, '# Replacement result');
});

test('retains an entry beyond the former inactivity limit', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    let timestamp = 1_700_000_000_000;
    const cache = new MarkdownCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
        now: () => timestamp,
    });
    await cache.put(CACHE_KEY, { markdown: '# Expired result' });

    timestamp += 1001;

    assert.equal((await cache.get(CACHE_KEY)).markdown, '# Expired result');
    assert.deepEqual(await cache.getStats(), { entries: 1, sizeBytes: 16 });
});

test('does not prune an entry while another cache operation is writing it', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const ioUtils = createNodeIOUtils();
    const cache = new MarkdownCache({
        rootPath,
        ioUtils,
        pathUtils: { join: path.join, filename: path.basename },
    });
    const originalWriteUTF8 = ioUtils.writeUTF8;
    let releaseWrite;
    let markWriteStarted;
    const writeStarted = new Promise(resolve => { markWriteStarted = resolve; });
    const resumeWrite = new Promise(resolve => { releaseWrite = resolve; });
    ioUtils.writeUTF8 = async (filePath, data, options) => {
        if (data === '# In progress') {
            markWriteStarted();
            await resumeWrite;
        }
        return originalWriteUTF8(filePath, data, options);
    };

    const writing = cache.put(CACHE_KEY, { markdown: '# In progress' });
    await writeStarted;
    let pruneFinished = false;
    const pruning = cache.prune().then(() => { pruneFinished = true; });
    for (let index = 0; index < 20 && !pruneFinished; index++) {
        await new Promise(resolve => setImmediate(resolve));
    }
    const pruneFinishedBeforeWrite = pruneFinished;
    releaseWrite();

    await writing;
    await pruning;
    assert.equal(pruneFinishedBeforeWrite, false);
    assert.equal((await cache.get(CACHE_KEY)).markdown, '# In progress');
});

test('cache statistics do not remove another instance in progress entry', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const ioUtils = createNodeIOUtils();
    const options = {
        rootPath,
        ioUtils,
        pathUtils: { join: path.join, filename: path.basename },
    };
    const writer = new MarkdownCache(options);
    const statistics = new MarkdownCache(options);
    const originalWriteUTF8 = ioUtils.writeUTF8;
    let releaseWrite;
    let markWriteStarted;
    const writeStarted = new Promise(resolve => { markWriteStarted = resolve; });
    const resumeWrite = new Promise(resolve => { releaseWrite = resolve; });
    ioUtils.writeUTF8 = async (filePath, data, writeOptions) => {
        if (data === '# In progress') {
            markWriteStarted();
            await resumeWrite;
        }
        return originalWriteUTF8(filePath, data, writeOptions);
    };

    const writing = writer.put(CACHE_KEY, { markdown: '# In progress' });
    await writeStarted;
    assert.deepEqual(await statistics.getStats(), { entries: 0, sizeBytes: 0 });
    releaseWrite();

    await writing;
    assert.equal((await writer.get(CACHE_KEY)).markdown, '# In progress');
});

async function createCacheFixture(t) {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-cache-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const ioUtils = createNodeIOUtils();
    const cache = new MarkdownCache({
        rootPath,
        ioUtils,
        pathUtils: { join: path.join, filename: path.basename },
    });
    return { cache, ioUtils, rootPath };
}

async function snapshotEntry(entryPath) {
    const names = (await readdir(entryPath, { recursive: true })).sort();
    return Promise.all(names.map(async name => {
        const filePath = path.join(entryPath, name);
        return [name, (await stat(filePath)).isDirectory() ? null : await readFile(filePath)];
    }));
}

function createNodeIOUtils() {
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
        async write(filePath, data, options = {}) {
            await atomicWrite(filePath, data, options.tmpPath);
        },
        async writeUTF8(filePath, data, options = {}) {
            await atomicWrite(filePath, data, options.tmpPath);
        },
    };
}

async function atomicWrite(filePath, data, temporaryPath) {
    if (!temporaryPath) {
        await writeFile(filePath, data);
        return;
    }
    await writeFile(temporaryPath, data);
    await rename(temporaryPath, filePath);
}

test('persists unrequested blocks separately from actual failures', async t => {
    const { cache, rootPath, ioUtils } = await createCacheFixture(t);
    const key = 'd'.repeat(64);
    await cache.put(CACHE_KEY, { markdown: 'One.\n\nTwo.' });
    const value = {
        translatedMarkdown: '一。\n\nTwo.', comparisonMarkdown: '',
        blocks: [{ id: 'a', markdown: '一。' }, { id: 'b', markdown: 'Two.' }],
        sourceBlocks: [{ id: 'a', markdown: 'One.' }, { id: 'b', markdown: 'Two.' }],
        model: 'fixture', targetLanguage: 'zh-CN', promptVersion: TRANSLATION_PROMPT_VERSION,
        translationProfile: TRANSLATION_PROFILE_ID, partial: true,
        failedBlocks: [], untranslatedBlockIDs: ['b'],
    };
    await cache.putTranslation(CACHE_KEY, key, value);
    const other = new MarkdownCache({
        rootPath, ioUtils,
        pathUtils: { join: path.join, filename: path.basename },
    });
    assert.deepEqual(await other.getTranslation(CACHE_KEY, key), value);
    await assert.rejects(cache.putTranslation(CACHE_KEY, key, {
        ...value, translatedMarkdown: 'a'.repeat(16 * 1024 * 1024),
    }), /exceeds the size limit/);
    for (const ids of [['b', 'b'], ['missing'], 'b', null]) {
        await assert.rejects(async () => cache.putTranslation(CACHE_KEY, key,
            { ...value, untranslatedBlockIDs: ids }));
    }
    await assert.rejects(async () => cache.putTranslation(CACHE_KEY, key,
        { ...value, failedBlocks: [{ id: 'b', message: 'failed' }] }));
    assert.deepEqual(await other.getTranslation(CACHE_KEY, key), value);
});
