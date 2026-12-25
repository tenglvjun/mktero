import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { makeRestoredFigureDocument } from './helpers/restored-figure-fixture.js';
import { mapFigureMapThroughEdits } from '../src/figures/figure-map-transforms.js';
import {
    MarkdownTranslationService,
    TRANSLATION_PROFILE_ID,
    TRANSLATION_PROMPT_VERSION,
} from '../src/ai/markdown-translation-service.js';
import {
    collectMarkdownTranslationBlocks,
    TRANSLATION_PROTECTED_CONTENT_CHANGED,
} from '../src/markdown/markdown-translation-blocks.js';

const SETTINGS = Object.freeze({
    enabled: true,
    provider: 'custom',
    protocol: 'openai-chat-completions',
    apiBase: 'https://api.example.com/v1',
    apiKey: 'token',
    model: 'example-chat',
    targetLanguage: 'zh-CN',
    requestTimeoutMs: 30_000,
    maxOutputTokens: 2_048,
});

test('a translation attachment restores sentence alignment from the local original without an AI provider', async () => {
    const source = 'The trial enrolled ten people. The treatment lasted two weeks.';
    const options = { documentKey: 'a'.repeat(64), markdown: source };
    const writer = new MarkdownTranslationService({
        aiGateway: { async generateText(request) {
            return { text: translateBatchRequest(request.messages[1].content, value => value
                .replace('The trial enrolled ten people.', '试验招募了十人。')
                .replace('The treatment lasted two weeks.', '治疗持续了两周。')) };
        } },
        getSettings: () => SETTINGS,
    });
    const translation = await writer.translateDocument(options);
    assert.equal(translation.partial, false);
    assert.equal(translation.blocks[0].alignment.units.length, 2);
    const format = await writer.prepareTranslationAttachment(options);
    const record = JSON.parse(JSON.stringify(format.encode(translation)));
    const encoded = JSON.stringify(record);
    for (const privateValue of [source, 'The trial enrolled', SETTINGS.apiBase, 'sourceRanges', 'sourceBlocks']) {
        assert.ok(!encoded.includes(privateValue));
    }
    const reader = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        getSettings: () => ({ ...SETTINGS, apiKey: '' }),
    });
    const target = await reader.prepareTranslationAttachment(options);
    const restored = target.decode(record, 'zh-CN');
    assert.equal(restored.translatedMarkdown, translation.translatedMarkdown);
    assert.equal(restored.comparisonMarkdown, translation.comparisonMarkdown);
    assert.deepEqual(restored.blocks, translation.blocks);
    assert.equal(format.encode({ ...translation, partial: true }), null);
    assert.equal(target.decode(record, 'ja-JP'), null);
    const differentPDF = await reader.prepareTranslationAttachment({ ...options, documentKey: 'b'.repeat(64) });
    assert.equal(differentPDF.decode(record, 'zh-CN'), null);
    const differentOriginal = await reader.prepareTranslationAttachment({ ...options, markdown: source + ' Another sentence.' });
    assert.equal(differentOriginal.decode(record, 'zh-CN'), null);
    record.blocks[0].units.pop();
    assert.equal(target.decode(record, 'zh-CN'), null);
});

test('retains Figure identity across translation, cache variants and corrected source reconciliation', async () => {
    const document = await makeRestoredFigureDocument();
    const cache = new Map();
    const service = new MarkdownTranslationService({
        aiGateway: { async generateText(request) {
            return { text: translateBatchRequest(request.messages[1].content, source => source
                .replace('Treatment response in four panels.', 'Results across all panels.')) };
        } },
        getSettings: () => SETTINGS,
        createCacheKey: async value => createHash('sha256').update(value).digest('hex'),
        cache: {
            getTranslation: async (_documentKey, key) => cache.get(key),
            getTranslationByLanguage: async (_documentKey, language, identity) => (
                findCachedTranslation([...cache.values()], language, identity)
            ),
            putTranslation: async (_documentKey, key, value) => cache.set(key, structuredClone(value)),
        },
    });
    const options = { documentKey: 'a'.repeat(64), markdown: document.markdown, figureMap: document.figureMap };
    const verify = value => {
        assert.ok(value);
        for (const key of ['translatedFigureViews', 'comparisonFigureViews']) {
            assert.equal(value[key].length, 1);
            assert.equal(value[key][0].sourceId, document.figureMap.figures[0].id);
            assert.equal(value[key][0].images.length, 1);
        }
    };
    const translated = await service.translateDocument(options);
    verify(translated);
    verify(await service.translateDocument(options));
    verify(await service.getCachedDocumentTranslation(options));
    const variants = await service.listCachedDocumentTranslationVariants(options);
    assert.equal(variants.length, 1);
    verify(variants[0]);
    verify(await service.reconcileDocumentTranslation({ ...options, existingTranslation: translated }));
    const prefix = 'Additional context.\n\n';
    const corrected = { ...options, markdown: prefix + document.markdown };
    corrected.figureMap = mapFigureMapThroughEdits(document.figureMap,
        [{ from: 0, to: 0, replacementLength: prefix.length }], corrected.markdown);
    verify(await service.getCachedDocumentTranslation(corrected));
    cache.clear();
    verify(await service.reconcileDocumentTranslation({ ...corrected, existingTranslation: translated }));
});

test('retains Figure identity when a failed translation is retried', async () => {
    const document = await makeRestoredFigureDocument();
    let fail = true;
    const service = new MarkdownTranslationService({
        aiGateway: { async generateText(request) {
            return { text: fail ? '[]' : translateBatchRequest(request.messages[1].content, source => source) };
        } },
        getSettings: () => SETTINGS,
        createCacheKey: async () => null,
    });
    const options = { documentKey: 'a'.repeat(64), markdown: document.markdown, figureMap: document.figureMap };
    const partial = await service.translateDocument(options);
    assert.equal(partial.partial, true);
    assert.equal(partial.translatedFigureViews[0].sourceId, document.figureMap.figures[0].id);
    fail = false;
    const result = await service.translateDocument({ ...options, existingTranslation: partial,
        retryBlockIDs: partial.failedBlocks.map(block => block.id) });
    assert.equal(result.partial, false);
    assert.equal(result.comparisonFigureViews[0].sourceId, document.figureMap.figures[0].id);
});

test('tests a valid connection before AI translation is enabled', async () => {
    let request;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(value) {
                request = value;
                return { text: 'OK', model: 'example-chat' };
            },
        },
        getSettings: () => ({
            ...SETTINGS,
            enabled: false,
            reasoning: 'xhigh',
        }),
    });

    const result = await service.testConnection();

    assert.equal(result.text, 'OK');
    assert.equal(request.settings.enabled, true);
    assert.equal(request.settings.reasoning, 'xhigh');
    assert.equal(request.maxOutputTokens, 4);
    assert.equal(request.acceptNonTextResponse, true);
    assert.deepEqual(request.messages, [{
        role: 'user',
        content: 'hi',
    }]);
});

test('gives each connection test and selection its own session id', async () => {
    const requests = [];
    let nextSession = 0;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                requests.push(request);
                return { text: 'OK', model: 'example-chat' };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createSessionId: () => `session-${nextSession++}`,
    });

    await service.testConnection();
    await service.translateSelection({ text: 'A sentence.' });
    await service.translateSelection({ text: 'Another sentence.' });

    assert.deepEqual(requests.map(request => request.sessionId), [
        'session-0',
        'session-1',
        'session-2',
    ]);
});

test('reuses one session id for every request in a document translation', async () => {
    const sessionIds = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                sessionIds.push(request.sessionId);
                return {
                    text: translateBatchRequest(
                        request.messages[1].content,
                        sourceMarkdown => sourceMarkdown
                            .replace('One section', '一个章节')
                            .replace(/Paragraph (\d+)\./g, '译文段落 $1。')
                    ),
                };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => null,
        createSessionId: () => 'document-session',
    });
    const source = [
        '# One section',
        ...Array.from({ length: 17 }, (_, index) => [
            '',
            `Paragraph ${index}.`,
        ]).flat(),
    ].join('\n');

    await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: source,
    });

    assert.deepEqual(sessionIds, [
        'document-session',
        'document-session',
        'document-session',
    ]);
});

test('translates a complete Markdown document in one provider request', async () => {
    const requests = [];
    const progress = [];
    const cached = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                const requestMarkdown = request.messages[1].content;
                requests.push(requestMarkdown);
                return {
                    text: translateBatchRequest(requestMarkdown, source => (
                        source
                            .replace('Paper', '论文')
                            .replace('Original paragraph.', '译文段落。')
                    )),
                    model: 'provider-model',
                    usage: { totalTokens: 10 },
                };
            },
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: async (...args) => cached.push(args),
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper\n\nOriginal paragraph.\n\n```js\ncode();\n```',
        onProgress: value => progress.push(value),
    });

    assert.equal(requests.length, 1);
    assert.deepEqual(requestSources(parseTranslationRequest(requests[0])).map(entry =>
        entry.sourceMarkdown.replace(/^# /, '')
    ), ['Paper', 'Original paragraph.']);
    assert.doesNotMatch(requests[0], /code\(\)/);
    assert.equal(
        result.translatedMarkdown,
        '# 论文\n\n译文段落。\n\n```js\ncode();\n```'
    );
    assert.match(result.comparisonMarkdown, /# Paper\n\n# 论文/);
    assert.equal(result.totalBlocks, 2);
    assert.equal(result.completedBlocks, 2);
    assert.deepEqual(result.blockRanges.map(range => range.id), [
        'translation-0-0-7-heading',
        'translation-1-9-28-paragraph',
        'translation-2-30-47-structural',
    ]);
    assert.equal(result.cacheHit, false);
    assert.deepEqual(progress[0], {
        stage: 'preparing',
        completed: 0,
        total: 2,
    });
    assert.deepEqual(progress.at(-1), {
        stage: 'complete',
        completed: 2,
        total: 2,
    });
    assert.equal(cached.length, 1);
    assert.equal(cached[0][0], 'a'.repeat(64));
    assert.equal(cached[0][1], 'c'.repeat(64));
    assert.equal(result.translationProfile, TRANSLATION_PROFILE_ID);
    assert.equal(result.promptVersion, 'mktero-translation-v9');
    assert.equal(JSON.parse(result.settingsIdentity).translationProfile, TRANSLATION_PROFILE_ID);
    assert.equal(cached[0][2].translatedMarkdown, result.translatedMarkdown);
    assert.equal(cached[0][2].translationProfile, TRANSLATION_PROFILE_ID);
    assert.equal(cached[0][2].settingsIdentity, result.settingsIdentity);
});

test('does not send OCR chrome paragraphs to the translation provider', async () => {
    const requests = [];
    const markdown = 'Hello\n\n12\n\nWorld';
    const chromeFrom = markdown.indexOf('\n\n12\n\n');
    const chromeTo = chromeFrom + '\n\n12\n\n'.length;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                requests.push(request.messages[1].content);
                return {
                    text: translateBatchRequest(
                        request.messages[1].content,
                        source => source
                            .replace('Hello', '你好')
                            .replace('World', '世界')
                    ),
                    model: 'provider-model',
                };
            },
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: async () => {},
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown,
        chromeRanges: [{ from: chromeFrom, to: chromeTo }],
    });

    assert.deepEqual(requestSources(parseTranslationRequest(requests[0])).map(entry => (
        entry.sourceMarkdown
    )), ['Hello', 'World']);
    assert.doesNotMatch(requests[0], /(^|\n)12(\n|$)/);
    assert.match(result.translatedMarkdown, /12/);
    assert.equal(result.totalBlocks, 2);
});

test('streams the complete document by default and uses the selected language', async () => {
    const requests = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async streamText(request) {
                requests.push(request);
                return {
                    text: translateSingleBlockRequest(
                        request.messages[1].content,
                        '# Article traduit'
                    ),
                    model: 'stream-model',
                };
            },
            generateText: assert.fail,
        },
        getSettings: () => ({
            ...SETTINGS,
            streaming: true,
            targetLanguage: 'fr-FR',
        }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
    });

    assert.equal(requests.length, 1);
    assert.match(requests[0].messages[0].content, /French/);
    assert.equal(result.translatedMarkdown, '# Article traduit');
});

test('translates an explicitly selected language without changing the default', async () => {
    const requests = [];
    const cacheInputs = [];
    const settings = {
        ...SETTINGS,
        streaming: false,
        targetLanguage: 'zh-CN',
    };
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                requests.push(request);
                return {
                    text: translateSingleBlockRequest(
                        request.messages[1].content,
                        '# 한국어 논문'
                    ),
                };
            },
        },
        getSettings: () => settings,
        createCacheKey: async value => {
            cacheInputs.push(JSON.parse(value));
            return 'c'.repeat(64);
        },
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
        targetLanguage: 'ko-KR',
    });

    assert.match(requests[0].messages[0].content, /Korean/);
    assert.equal(cacheInputs[0].targetLanguage, 'ko-KR');
    assert.equal(result.targetLanguage, 'ko-KR');
    assert.equal(settings.targetLanguage, 'zh-CN');
});

test('rejects English as a translation target before calling the provider', async () => {
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
    });

    await assert.rejects(() => service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
        targetLanguage: 'en-US',
    }), error => error?.code === 'AI_INVALID_REQUEST');
});

test('reports provider stages before validating the complete translation', async () => {
    const progress = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async streamText(request) {
                request.onStreamEvent({ type: 'reasoning-start' });
                request.onStreamEvent({ type: 'reasoning-delta' });
                request.onStreamEvent({ type: 'text-start' });
                return {
                    text: translateSingleBlockRequest(
                        request.messages[1].content,
                        '# Article traduit'
                    ),
                    model: 'stream-model',
                };
            },
            generateText: assert.fail,
        },
        getSettings: () => ({ ...SETTINGS, streaming: true }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
        onProgress: value => progress.push(value),
    });

    assert.deepEqual(progress.map(value => value.stage), [
        'preparing',
        'requesting',
        'reasoning',
        'translating',
        'validating',
        'complete',
    ]);
});

test('isolates document translations by reasoning and source content', async () => {
    const cacheInputs = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            generateText: async request => ({
                text: translateSingleBlockRequest(
                    request.messages[1].content,
                    '# 论文'
                ),
            }),
        },
        getSettings: () => ({
            ...SETTINGS,
            streaming: false,
            reasoning: 'high',
        }),
        createCacheKey: async value => {
            cacheInputs.push(JSON.parse(value));
            return 'c'.repeat(64);
        },
    });

    await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
    });

    assert.equal(cacheInputs[0].source, '# Paper');
    assert.equal(cacheInputs[0].reasoning, 'high');
    assert.equal(cacheInputs[0].translationProfile, TRANSLATION_PROFILE_ID);
});

test('keeps a completed document translation when caching fails', async () => {
    const cacheErrors = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            generateText: async request => ({
                text: translateSingleBlockRequest(
                    request.messages[1].content,
                    '# 论文'
                ),
            }),
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: async () => { throw new Error('disk full'); },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
        onCacheError: error => cacheErrors.push(error.message),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
    });

    assert.equal(result.translatedMarkdown, '# 论文');
    assert.equal(result.cacheStatus, 'missing');
    assert.deepEqual(cacheErrors, ['disk full']);
});

test('continues translating without persistence when cache hashing fails', async () => {
    const cacheErrors = [];
    let providerCalls = 0;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                providerCalls++;
                return {
                    text: translateSingleBlockRequest(
                        request.messages[1].content,
                        '# 论文'
                    ),
                };
            },
        },
        cache: {
            getTranslation: assert.fail,
            putTranslation: assert.fail,
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => { throw new Error('hash unavailable'); },
        onCacheError: error => cacheErrors.push(error.message),
    });

    const cached = await service.getCachedDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
    });
    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
    });

    assert.equal(cached, null);
    assert.equal(result.translatedMarkdown, '# 论文');
    assert.equal(result.translationKey, null);
    assert.equal(result.cacheStatus, 'missing');
    assert.equal(providerCalls, 1);
    assert.deepEqual(cacheErrors, ['hash unavailable', 'hash unavailable']);
});

test('lists complete and partial cached translations for every language', async () => {
    const blockID = 'translation-0-0-7-heading';
    const cachedByLanguage = new Map([
        ['zh-CN', {
            translatedMarkdown: '# \u8bba\u6587',
            comparisonMarkdown: '',
            blocks: [{ id: blockID, markdown: '# \u8bba\u6587' }],
            model: 'cached-model',
            targetLanguage: 'zh-CN',
            promptVersion: TRANSLATION_PROMPT_VERSION,
            partial: false,
            failedBlocks: [],
        }],
        ['ja-JP', {
            translatedMarkdown: '# \u8ad6\u6587',
            comparisonMarkdown: '',
            blocks: [{ id: blockID, markdown: '# \u8ad6\u6587' }],
            model: 'cached-model',
            targetLanguage: 'ja-JP',
            promptVersion: TRANSLATION_PROMPT_VERSION,
            partial: false,
            failedBlocks: [],
        }],
        ['fr-FR', {
            translatedMarkdown: '# Paper',
            comparisonMarkdown: '',
            blocks: [{ id: blockID, markdown: '# Paper' }],
            model: 'cached-model',
            targetLanguage: 'fr-FR',
            promptVersion: TRANSLATION_PROMPT_VERSION,
            partial: true,
            failedBlocks: [],
        }],
        ['en-US', {
            translatedMarkdown: '# Paper',
            comparisonMarkdown: '',
            blocks: [{ id: blockID, markdown: '# Paper' }],
            model: 'cached-model',
            targetLanguage: 'en-US',
            promptVersion: TRANSLATION_PROMPT_VERSION,
            partial: false,
            failedBlocks: [],
        }],
        ['es-ES', {
            translatedMarkdown: '# Articulo',
            comparisonMarkdown: '',
            blocks: [{ id: 'unknown-block', markdown: '# Articulo' }],
            model: 'cached-model',
            targetLanguage: 'es-ES',
            promptVersion: TRANSLATION_PROMPT_VERSION,
            partial: false,
            failedBlocks: [],
        }],
    ]);
    const documentKey = 'a'.repeat(64);
    const source = '# Paper';
    const hash = value => createHash('sha256').update(value).digest('hex');
    const records = new Map([...cachedByLanguage].map(([targetLanguage, record]) => {
        const identity = currentTranslationIdentity(targetLanguage);
        const key = hash(JSON.stringify({ documentKey, source, ...JSON.parse(identity.settingsIdentity) }));
        return [key, { ...record, ...identity }];
    }));
    const providerCalls = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                providerCalls.push(request);
                throw new Error('The provider must not be called');
            },
        },
        cache: {
            getTranslation: async (key, translationKey) => (
                key === documentKey ? records.get(translationKey) || null : null
            ),
        },
        getSettings: () => SETTINGS,
        createCacheKey: hash,
    });

    const japanese = await service.getCachedDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
        targetLanguage: 'ja-JP',
    });
    const variants = await service.listCachedDocumentTranslationVariants({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
    });

    assert.equal(japanese.targetLanguage, 'ja-JP');
    assert.equal(japanese.translatedMarkdown, '# \u8ad6\u6587');
    assert.deepEqual(variants.map(result => [
        result.targetLanguage,
        result.partial,
    ]), [
        ['zh-CN', false],
        ['ja-JP', false],
        ['fr-FR', true],
    ]);
    assert.equal(cachedByLanguage.has('en-US'), true);
    assert.equal(variants.some(result => (
        result.targetLanguage === 'en-US'
    )), false);
    assert.equal(providerCalls.length, 0);
});

test('continues translating when reading the Markdown translation cache fails', async () => {
    const cacheErrors = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            generateText: async request => ({
                text: translateSingleBlockRequest(
                    request.messages[1].content,
                    '# 论文'
                ),
            }),
        },
        cache: {
            getTranslation: async () => { throw new Error('cache unreadable'); },
            putTranslation: async () => {},
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
        onCacheError: error => cacheErrors.push(error.message),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
    });

    assert.equal(result.translatedMarkdown, '# 论文');
    assert.deepEqual(cacheErrors, ['cache unreadable']);
});

test('always stores completed translations with the Markdown cache entry', async () => {
    const cached = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            generateText: async request => ({
                text: translateSingleBlockRequest(
                    request.messages[1].content,
                    '# 论文'
                ),
            }),
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: async (...args) => cached.push(args),
        },
        getSettings: () => ({
            ...SETTINGS,
            cacheEnabled: false,
            streaming: false,
        }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
    });

    assert.equal(cached.length, 1);
});

for (const [name, output] of [
    ['raw HTML', '<script>alert(1)</script>'],
    ['a Markdown image', '![Injected](https://example.com/tracker.png)'],
]) {
    test(`keeps source text when the AI provider returns ${name}`, async () => {
        const service = createBoundaryService({ output });

        const result = await service.translateDocument({
            documentKey: 'a'.repeat(64),
            markdown: 'Translate this paragraph.',
        });

        assert.equal(result.translatedMarkdown, 'Translate this paragraph.');
        assert.equal(result.partial, true);
        assert.equal(result.completedBlocks, 0);
        assert.equal(result.failedBlocks.length, 1);
    });
}

test('accepts a Markdown paragraph over the removed 64 KB block limit', async () => {
    let providerCalls = 0;
    const source = `Paragraph ${'x'.repeat(64 * 1024)}.`;
    const service = createBoundaryService({
        output: '译文。',
        onProviderCall: () => { providerCalls++; },
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: source,
    });

    assert.equal(result.translatedMarkdown, '译文。');
    assert.equal(providerCalls, 1);
});

test('rejects more than 2,000 translatable blocks before calling the provider', async () => {
    let providerCalls = 0;
    const service = createBoundaryService({
        output: '译文。',
        onProviderCall: () => { providerCalls++; },
    });

    await assert.rejects(() => service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: Array.from(
            { length: 2_001 },
            (_, index) => `Paragraph ${index}.`
        ).join('\n\n'),
    }), error => error?.code === 'AI_INPUT_TOO_LARGE');
    assert.equal(providerCalls, 0);
});

test('accepts a translated document over the removed 256 KB block limit', async () => {
    const output = `译文${'x'.repeat(256 * 1024)}`;
    const service = createBoundaryService({
        output,
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: 'Translate this paragraph.',
    });

    assert.equal(result.translatedMarkdown, output);
});

test('loads a complete document translation without calling the provider', async () => {
    const cached = {
        translatedMarkdown: '# 论文',
        comparisonMarkdown: '# Paper\n\n> # 论文',
        blocks: [{ id: 'translation-0-0-7-heading', markdown: '# 论文' }],
        model: 'cached-model',
        ...currentTranslationIdentity(),
        partial: false,
        failedBlocks: [],
    };
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        cache: {
            getTranslation: async () => cached,
            putTranslation: assert.fail,
        },
        getSettings: () => SETTINGS,
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.getCachedDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
    });

    assert.deepEqual(result, {
        ...cached,
        comparisonMarkdown: '# Paper\n\n# 论文',
        comparisonSourceRanges: [{
            sourceFrom: 0,
            sourceTo: 7,
            comparisonFrom: 0,
        }],
        comparisonTranslationRanges: [{ from: 9, to: 13 }],
        translatedFigureViews: [],
        comparisonFigureViews: [],
        blockRanges: [{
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
        }],
        sourceBlocks: [{
            id: 'translation-0-0-7-heading',
            markdown: '# Paper',
        }],
        pendingBlockIDs: [],
        translationKey: 'c'.repeat(64),
        cacheHit: true,
        cacheStatus: 'complete',
        totalBlocks: 1,
        completedBlocks: 1,
        documentKey: 'a'.repeat(64),
        sourceMarkdown: '# Paper',
        settingsIdentity: documentSettingsIdentity(),
    });
});

test('restores unchanged block translations after deleting a source block', async () => {
    const newSource = 'Keep this paragraph.';
    const cached = {
        translatedMarkdown: '# 文章\n\n保留这一段。',
        comparisonMarkdown: '',
        blocks: [{
            id: 'translation-0-0-9-heading',
            markdown: '# 文章',
        }, {
            id: 'translation-1-11-31-paragraph',
            markdown: '保留这一段。',
        }],
        sourceBlocks: [{
            id: 'translation-0-0-9-heading',
            markdown: '# Article',
        }, {
            id: 'translation-1-11-31-paragraph',
            markdown: 'Keep this paragraph.',
        }],
        model: 'cached-model',
        ...currentTranslationIdentity(),
        partial: false,
        failedBlocks: [],
    };
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        cache: {
            getTranslation: async () => null,
            getTranslationByLanguage: async (_documentKey, language, identity) => (
                findCachedTranslation([cached], language, identity)
            ),
            putTranslation: assert.fail,
        },
        getSettings: () => SETTINGS,
        createCacheKey: async () => 'd'.repeat(64),
    });

    const [restored] = await service.listCachedDocumentTranslationVariants({
        documentKey: 'a'.repeat(64),
        markdown: newSource,
    });

    assert.equal(restored.sourceMarkdown, newSource);
    assert.equal(restored.translatedMarkdown, '保留这一段。');
    assert.equal(restored.partial, false);
    assert.deepEqual(restored.failedBlocks, []);
    assert.deepEqual(restored.blocks, [{
        id: 'translation-0-0-20-paragraph',
        markdown: '保留这一段。',
    }]);
    assert.doesNotMatch(restored.comparisonMarkdown, /Article|文章/);
});

test('restores a display equation from source when a legacy cache translated its body', async () => {
    const source = [
        'Before.',
        '',
        '$$',
        '- j \\omega p (\\mathbf {r} _ {0}) = q (\\mathbf {r} _ {0}).\\tag{5}',
        '$$',
        '',
        'Then the pressure field becomes',
        '',
        '$$',
        '\\begin{array}{l} p = q. \\end{array}\\tag{6}',
        '$$',
    ].join('\n');
    const legacyFormula = '- j \\omega p (\\mathbf {r} _ {0}) = q (\\mathbf {r} _ {0}).\\tag{5}\n$$';
    const legacy = {
        translatedMarkdown: '之前。\n\n$$\n- j \\omega p (\\mathbf {r} _ {0}) = q (\\mathbf {r} _ {0}).\\tag{5} $$\n\n然后，压力场变为',
        comparisonMarkdown: '',
        blocks: [{
            id: 'legacy-intro',
            markdown: '之前。',
        }, {
            id: 'legacy-formula',
            markdown: '- j \\omega p (\\mathbf {r} _ {0}) = q (\\mathbf {r} _ {0}).\\tag{5} $$',
        }, {
            id: 'legacy-after',
            markdown: '然后，压力场变为',
        }],
        sourceBlocks: [{
            id: 'legacy-intro',
            markdown: 'Before.',
        }, {
            id: 'legacy-formula',
            markdown: legacyFormula,
        }, {
            id: 'legacy-after',
            markdown: 'Then the pressure field becomes',
        }],
        ...currentTranslationIdentity(),
        partial: false,
        failedBlocks: [],
    };
    const { service, cacheErrors } = createCompatibleCacheService(legacy);
    const restored = await service.getCachedDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: source,
    });

    assert.ok(restored);
    assert.equal(restored.partial, false);
    assert.equal(restored.blocks.length, 2);
    assert.match(restored.translatedMarkdown, /之前。/u);
    assert.match(restored.translatedMarkdown, /然后，压力场变为/u);
    assert.match(
        restored.translatedMarkdown,
        /\\tag\{5\}\n\$\$/u
    );
    assert.doesNotMatch(
        restored.translatedMarkdown,
        /\\tag\{5\} \$\$/u
    );
    assert.match(
        restored.translatedMarkdown,
        /\\begin\{array\}\{l\} p = q\. \\end\{array\}\\tag\{6\}\n\$\$/u
    );
    assert.deepEqual(cacheErrors, []);
});

test('restores a cached translation after deleting a protected citation marker',
    async () => {
    const oldSource = 'Wrist-worn devices identify ovulation [1].';
    const currentSource = 'Wrist-worn devices identify ovulation.';
    const [oldBlock] = collectMarkdownTranslationBlocks(oldSource);
    const cached = {
        blocks: [{
            id: oldBlock.id,
            markdown: oldBlock.requestMarkdown.replace(
                'Wrist-worn devices identify ovulation',
                '腕戴设备可识别排卵'
            ).replace(/\.$/u, '。'),
        }],
        sourceBlocks: [{ id: oldBlock.id, markdown: oldSource }],
        settingsIdentity: documentSettingsIdentity(),
        model: 'cached-model',
        targetLanguage: 'zh-CN',
        promptVersion: TRANSLATION_PROMPT_VERSION,
        partial: false,
        failedBlocks: [],
    };
    const { service, cacheErrors } = createCompatibleCacheService(cached);

    const variants = await service.listCachedDocumentTranslationVariants({
        documentKey: 'a'.repeat(64),
        markdown: currentSource,
    });

    assert.deepEqual(cacheErrors, []);
    assert.equal(variants.length, 1);
    assert.equal(variants[0].translatedMarkdown, '腕戴设备可识别排卵。');
    assert.equal(variants[0].partial, false);
    assert.deepEqual(variants[0].pendingBlockIDs, []);
});

test('renumbers a retained protected citation after deleting an earlier one',
    async () => {
    const oldSource = 'See [1] and [2].';
    const currentSource = 'See and [2].';
    const [oldBlock] = collectMarkdownTranslationBlocks(oldSource);
    const [firstCitation, secondCitation] = oldBlock.protectedFragments;
    const cached = {
        blocks: [{
            id: oldBlock.id,
            markdown: [
                '结果见',
                firstCitation.placeholder,
                '，并参见 ',
                secondCitation.placeholder,
                '。',
            ].join(''),
        }],
        sourceBlocks: [{ id: oldBlock.id, markdown: oldSource }],
        settingsIdentity: documentSettingsIdentity(),
        model: 'cached-model',
        targetLanguage: 'zh-CN',
        promptVersion: TRANSLATION_PROMPT_VERSION,
        partial: false,
        failedBlocks: [],
    };
    const { service, cacheErrors } = createCompatibleCacheService(cached);

    const variants = await service.listCachedDocumentTranslationVariants({
        documentKey: 'a'.repeat(64),
        markdown: currentSource,
    });

    assert.deepEqual(cacheErrors, []);
    assert.equal(variants.length, 1);
    assert.equal(variants[0].translatedMarkdown, '结果见，并参见 [2]。');
    assert.equal(variants[0].partial, false);
    assert.deepEqual(variants[0].pendingBlockIDs, []);
});

test('renumbers protected citations in later unchanged cached blocks',
    async () => {
    const oldSource = 'First [1].\n\nSecond [2].';
    const currentSource = 'First.\n\nSecond [2].';
    const oldBlocks = collectMarkdownTranslationBlocks(oldSource);
    const cached = {
        blocks: oldBlocks.map(block => ({
            id: block.id,
            markdown: block.requestMarkdown
                .replace('First', '第一处')
                .replace('Second', '第二处')
                .replace(/\.$/u, '。'),
        })),
        sourceBlocks: oldBlocks.map(block => ({
            id: block.id,
            markdown: block.markdown,
        })),
        settingsIdentity: documentSettingsIdentity(),
        model: 'cached-model',
        targetLanguage: 'zh-CN',
        promptVersion: TRANSLATION_PROMPT_VERSION,
        partial: false,
        failedBlocks: [],
    };
    const { service, cacheErrors } = createCompatibleCacheService(cached);

    const variants = await service.listCachedDocumentTranslationVariants({
        documentKey: 'a'.repeat(64),
        markdown: currentSource,
    });

    assert.deepEqual(cacheErrors, []);
    assert.equal(variants.length, 1);
    assert.equal(variants[0].translatedMarkdown, '第一处。\n\n第二处 [2]。');
    assert.equal(variants[0].partial, false);
    assert.deepEqual(variants[0].pendingBlockIDs, []);
});

test('preserves context-protected figure references in compatible cache',
    async () => {
    const oldSource = [
        'First [1].',
        '',
        '# Results',
        '',
        'The ablation appears in Fig. 2.',
        '',
        '![](images/panel-a.png)',
        '',
        '![](images/panel-b.png)  ',
        'Figure 2. Ablation results.',
    ].join('\n');
    const currentSource = oldSource.replace('First [1].', 'First.');
    const oldBlocks = collectMarkdownTranslationBlocks(oldSource).filter(
        block => block.translatable
    );
    const cached = {
        blocks: oldBlocks.map(block => ({
            id: block.id,
            markdown: block.requestMarkdown
                .replace('First', '第一处')
                .replace('# Results', '# 结果')
                .replace('The ablation appears in', '消融结果见')
                .replace('Ablation results', '消融结果')
                .replace(/\.$/u, '。'),
        })),
        sourceBlocks: oldBlocks.map(block => ({
            id: block.id,
            markdown: block.markdown,
        })),
        settingsIdentity: documentSettingsIdentity(),
        model: 'cached-model',
        targetLanguage: 'zh-CN',
        promptVersion: TRANSLATION_PROMPT_VERSION,
        partial: false,
        failedBlocks: [],
    };
    const { service, cacheErrors } = createCompatibleCacheService(cached);

    const variants = await service.listCachedDocumentTranslationVariants({
        documentKey: 'a'.repeat(64),
        markdown: currentSource,
    });

    assert.deepEqual(cacheErrors, []);
    assert.equal(variants.length, 1);
    assert.match(variants[0].translatedMarkdown, /消融结果\s*见 Fig\. 2。/u);
    assert.match(variants[0].translatedMarkdown, /Figure 2\. 消融结果。/u);
    assert.doesNotMatch(variants[0].translatedMarkdown, /MKTEROPROTECTED/u);
});

test('deletes a citation beside a context-protected figure reference',
    async () => {
    const oldSource = [
        '# Results',
        '',
        'The ablation [1] appears in Fig. 2.',
        '',
        '![](images/panel-a.png)',
        '',
        '![](images/panel-b.png)  ',
        'Figure 2. Ablation results.',
    ].join('\n');
    const currentSource = oldSource.replace(' [1]', '');
    const oldBlocks = collectMarkdownTranslationBlocks(oldSource).filter(
        block => block.translatable
    );
    const cached = {
        blocks: oldBlocks.map(block => ({
            id: block.id,
            markdown: block.requestMarkdown
                .replace('# Results', '# 结果')
                .replace('The ablation', '消融结果')
                .replace('appears in', '见')
                .replace('Ablation results', '消融结果')
                .replace(/\.$/u, '。'),
        })),
        sourceBlocks: oldBlocks.map(block => ({
            id: block.id,
            markdown: block.markdown,
        })),
        settingsIdentity: documentSettingsIdentity(),
        model: 'cached-model',
        targetLanguage: 'zh-CN',
        promptVersion: TRANSLATION_PROMPT_VERSION,
        partial: false,
        failedBlocks: [],
    };
    const { service, cacheErrors } = createCompatibleCacheService(cached);

    const variants = await service.listCachedDocumentTranslationVariants({
        documentKey: 'a'.repeat(64),
        markdown: currentSource,
    });

    assert.deepEqual(cacheErrors, []);
    assert.equal(variants.length, 1);
    assert.match(variants[0].translatedMarkdown, /消融结果\s*见 Fig\. 2。/u);
    assert.doesNotMatch(variants[0].translatedMarkdown, /MKTEROPROTECTED/u);
});

test('rejects an ambiguous protected citation deletion from translation cache',
    async () => {
    const oldSource = 'See [1] and [1].';
    const currentSource = 'See and [1].';
    const [oldBlock] = collectMarkdownTranslationBlocks(oldSource);
    const cached = {
        blocks: [{
            id: oldBlock.id,
            markdown: oldBlock.requestMarkdown.replace('See', '见'),
        }],
        sourceBlocks: [{ id: oldBlock.id, markdown: oldSource }],
        settingsIdentity: documentSettingsIdentity(),
        model: 'cached-model',
        targetLanguage: 'zh-CN',
        promptVersion: TRANSLATION_PROMPT_VERSION,
        partial: false,
        failedBlocks: [],
    };
    const { service, cacheErrors } = createCompatibleCacheService(cached);

    const variants = await service.listCachedDocumentTranslationVariants({
        documentKey: 'a'.repeat(64),
        markdown: currentSource,
    });

    assert.deepEqual(variants, []);
    assert.equal(cacheErrors.length, 1);
    assert.equal(
        cacheErrors[0].code,
        TRANSLATION_PROTECTED_CONTENT_CHANGED
    );
});

test('does not reuse an ambiguous translation after deleting a duplicate block', async () => {
    const oldSource = [
        'Intro.',
        '',
        'Repeated.',
        '',
        'Middle.',
        '',
        'Repeated.',
        '',
        'End.',
    ].join('\n');
    const newSource = 'Intro.\n\nMiddle.\n\nRepeated.\n\nEnd.';
    const oldTranslation = {
        documentKey: 'a'.repeat(64),
        sourceMarkdown: oldSource,
        translationKey: 'c'.repeat(64),
        settingsIdentity: documentSettingsIdentity(),
        translatedMarkdown: '简介。\n\n第一处重复。\n\n中间。\n\n第二处重复。\n\n结尾。',
        comparisonMarkdown: '',
        blocks: [{
            id: 'translation-0-0-6-paragraph',
            markdown: '简介。',
        }, {
            id: 'translation-1-8-17-paragraph',
            markdown: '第一处重复。',
        }, {
            id: 'translation-2-19-26-paragraph',
            markdown: '中间。',
        }, {
            id: 'translation-3-28-37-paragraph',
            markdown: '第二处重复。',
        }, {
            id: 'translation-4-39-43-paragraph',
            markdown: '结尾。',
        }],
        sourceBlocks: [{
            id: 'translation-0-0-6-paragraph',
            markdown: 'Intro.',
        }, {
            id: 'translation-1-8-17-paragraph',
            markdown: 'Repeated.',
        }, {
            id: 'translation-2-19-26-paragraph',
            markdown: 'Middle.',
        }, {
            id: 'translation-3-28-37-paragraph',
            markdown: 'Repeated.',
        }, {
            id: 'translation-4-39-43-paragraph',
            markdown: 'End.',
        }],
        translationProfile: TRANSLATION_PROFILE_ID,
        targetLanguage: 'zh-CN',
        model: 'cached-model',
        promptVersion: TRANSLATION_PROMPT_VERSION,
        partial: false,
        failedBlocks: [],
    };
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        cache: {
            getTranslation: async () => null,
            getTranslationByLanguage: async () => null,
        },
        getSettings: () => SETTINGS,
        createCacheKey: async () => 'd'.repeat(64),
    });

    const reconciled = await service.reconcileDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: newSource,
        existingTranslation: oldTranslation,
    });

    assert.equal(
        reconciled.translatedMarkdown,
        '简介。\n\n中间。\n\nRepeated.\n\n结尾。'
    );
    assert.equal(reconciled.partial, true);
    assert.deepEqual(reconciled.pendingBlockIDs, [
        'translation-2-17-26-paragraph',
    ]);
    assert.doesNotMatch(reconciled.translatedMarkdown, /第一处重复|第二处重复/);
});

test('preserves an exact complete cache when a correction is restored', async () => {
    const documentKey = 'a'.repeat(64);
    const baseSource = '# Paper';
    const correctedSource = '# Study';
    const baseKey = 'c'.repeat(64);
    const correctedKey = 'd'.repeat(64);
    const exact = {
        translatedMarkdown: '# 论文',
        comparisonMarkdown: '',
        blocks: [{
            id: 'translation-0-0-7-heading',
            markdown: '# 论文',
        }],
        sourceBlocks: [{
            id: 'translation-0-0-7-heading',
            markdown: baseSource,
        }],
        model: 'cached-model',
        ...currentTranslationIdentity(),
        partial: false,
        failedBlocks: [],
    };
    let stored = { key: baseKey, value: exact };
    const writes = [];
    let providerCalls = 0;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                providerCalls++;
                return {
                    text: translateSingleBlockRequest(
                        request.messages[1].content,
                        '# 论文'
                    ),
                };
            },
        },
        cache: {
            getTranslation: async (_key, translationKey) => (
                stored.key === translationKey ? stored.value : null
            ),
            getTranslationByLanguage: async (_key, language, identity) => (
                findCachedTranslation([stored.value], language, identity)
            ),
            putTranslation: async (_key, translationKey, value) => {
                writes.push(translationKey);
                stored = { key: translationKey, value };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async value => (
            JSON.parse(value).source === baseSource ? baseKey : correctedKey
        ),
    });
    const correctedTranslation = {
        documentKey,
        sourceMarkdown: correctedSource,
        translationKey: correctedKey,
        translationProfile: TRANSLATION_PROFILE_ID,
        settingsIdentity: documentSettingsIdentity(),
        translatedMarkdown: correctedSource,
        comparisonMarkdown: '',
        blocks: [{
            id: 'translation-0-0-7-heading',
            markdown: correctedSource,
        }],
        sourceBlocks: [{
            id: 'translation-0-0-7-heading',
            markdown: correctedSource,
        }],
        model: 'cached-model',
        targetLanguage: 'zh-CN',
        promptVersion: TRANSLATION_PROMPT_VERSION,
        partial: true,
        failedBlocks: [{
            id: 'translation-0-0-7-heading',
            message: 'The source Markdown block changed',
        }],
    };

    const restored = await service.reconcileDocumentTranslation({
        documentKey,
        markdown: baseSource,
        existingTranslation: correctedTranslation,
    });
    const reopened = await service.translateDocument({
        documentKey,
        markdown: baseSource,
        existingTranslation: restored,
    });

    assert.equal(restored.translatedMarkdown, '# 论文');
    assert.equal(restored.partial, false);
    assert.equal(reopened.translatedMarkdown, '# 论文');
    assert.equal(providerCalls, 0);
    assert.deepEqual(writes, []);
    assert.equal(stored.key, baseKey);
});

test('reuses the original translation after a deleted block is retranslated',
    async () => {
    const documentKey = 'a'.repeat(64);
    const originalSource = [
        '# Paper',
        '',
        'Deleted article block [1].',
        '',
        'Persistent paragraph.',
    ].join('\n');
    const deletedSource = [
        '# Paper',
        '',
        '   ',
        '',
        'Persistent paragraph.',
    ].join('\n');
    const originalKey = 'c'.repeat(64);
    const deletedKey = 'd'.repeat(64);
    const stored = new Map();
    const cacheErrors = [];
    let providerCalls = 0;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                providerCalls++;
                return {
                    text: translateBatchRequest(
                        request.messages[1].content,
                        source => source
                            .replace('Paper', '论文')
                            .replace('Deleted article block', '已删除文章段。')
                            .replace('Persistent paragraph.', '持久段落。')
                    ),
                };
            },
        },
        cache: {
            getTranslation: async (_key, translationKey) => (
                stored.get(translationKey)?.value || null
            ),
            getTranslationByLanguage: async (_key, language, identity) => (
                findCachedTranslation([...stored.values()].reverse().map(entry => entry.value), language, identity)
            ),
            putTranslation: async (_key, translationKey, value) => {
                stored.delete(translationKey);
                stored.set(translationKey, { value });
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async value => {
            const source = JSON.parse(value).source;
            return source === originalSource ? originalKey : deletedKey;
        },
        onCacheError: error => cacheErrors.push(error),
    });

    const originalTranslation = await service.translateDocument({
        documentKey,
        markdown: originalSource,
    });
    const deletedTranslation = await service.translateDocument({
        documentKey,
        markdown: deletedSource,
        existingTranslation: originalTranslation,
        forceRetranslate: true,
    });
    const restored = await service.reconcileDocumentTranslation({
        documentKey,
        markdown: originalSource,
        existingTranslation: deletedTranslation,
    });

    assert.equal(providerCalls, 2);
    assert.deepEqual(cacheErrors, []);
    assert.equal(restored.partial, false);
    assert.equal(
        restored.translatedMarkdown,
        '# 论文\n\n已删除文章段。 [1].\n\n持久段落。'
    );
    assert.deepEqual(restored.pendingBlockIDs, []);
});

test('keeps a single edited translation block available for targeted retry', async () => {
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        cache: {
            getTranslation: async () => null,
            getTranslationByLanguage: async () => null,
            putTranslation: async () => {},
        },
        getSettings: () => SETTINGS,
        createCacheKey: async () => 'd'.repeat(64),
    });

    const reconciled = await service.reconcileDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: '# Study',
        existingTranslation: {
            documentKey: 'a'.repeat(64),
            sourceMarkdown: '# Paper',
            translationKey: 'c'.repeat(64),
            translationProfile: TRANSLATION_PROFILE_ID,
            settingsIdentity: documentSettingsIdentity(),
            translatedMarkdown: '# 论文',
            comparisonMarkdown: '# Paper\n\n# 论文',
            blocks: [{
                id: 'translation-0-0-7-heading',
                markdown: '# 论文',
            }],
            sourceBlocks: [{
                id: 'translation-0-0-7-heading',
                markdown: '# Paper',
            }],
            targetLanguage: 'zh-CN',
            partial: false,
            failedBlocks: [],
        },
    });

    assert.equal(reconciled.partial, true);
    assert.equal(reconciled.translatedMarkdown, '# Study');
    assert.deepEqual(reconciled.pendingBlockIDs, [
        'translation-0-0-7-heading',
    ]);
});

test('preserves a translated block after deleting a non-semantic marker', async () => {
    const originalSource = 'Wrist-worn devices identify ovulation (1).';
    const correctedSource = 'Wrist-worn devices identify ovulation.';
    const originalBlockID = `translation-0-0-${originalSource.length}-paragraph`;
    const correctedBlockID = `translation-0-0-${correctedSource.length}-paragraph`;
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        cache: {
            getTranslation: async () => null,
            getTranslationByLanguage: async () => null,
            putTranslation: async () => {},
        },
        getSettings: () => SETTINGS,
        createCacheKey: async () => 'd'.repeat(64),
    });

    const reconciled = await service.reconcileDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: correctedSource,
        existingTranslation: {
            documentKey: 'a'.repeat(64),
            sourceMarkdown: originalSource,
            translationKey: 'c'.repeat(64),
            ...currentTranslationIdentity(),
            translatedMarkdown: '腕戴设备可识别排卵。',
            comparisonMarkdown: '',
            blocks: [{
                id: originalBlockID,
                markdown: '腕戴设备可识别排卵。',
            }],
            sourceBlocks: [{
                id: originalBlockID,
                markdown: originalSource,
            }],
            partial: false,
            failedBlocks: [],
        },
    });

    assert.equal(reconciled.partial, false);
    assert.equal(reconciled.translatedMarkdown, '腕戴设备可识别排卵。');
    assert.deepEqual(reconciled.pendingBlockIDs, []);
    assert.deepEqual(reconciled.blocks, [{
        id: correctedBlockID,
        markdown: '腕戴设备可识别排卵。',
    }]);
    assert.deepEqual(reconciled.sourceBlocks, [{
        id: correctedBlockID,
        markdown: correctedSource,
    }]);
});

test('requires targeted retranslation after deleting semantic text', async () => {
    const originalSource = 'Wrist-worn devices identify ovulation.';
    const correctedSource = 'Wrist-worn devices identify.';
    const originalBlockID = `translation-0-0-${originalSource.length}-paragraph`;
    const correctedBlockID = `translation-0-0-${correctedSource.length}-paragraph`;
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        cache: {
            getTranslation: async () => null,
            getTranslationByLanguage: async () => null,
            putTranslation: async () => {},
        },
        getSettings: () => SETTINGS,
        createCacheKey: async () => 'd'.repeat(64),
    });

    const reconciled = await service.reconcileDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: correctedSource,
        existingTranslation: {
            documentKey: 'a'.repeat(64),
            sourceMarkdown: originalSource,
            translationKey: 'c'.repeat(64),
            ...currentTranslationIdentity(),
            translatedMarkdown: '腕戴设备可识别排卵。',
            comparisonMarkdown: '',
            blocks: [{
                id: originalBlockID,
                markdown: '腕戴设备可识别排卵。',
            }],
            sourceBlocks: [{
                id: originalBlockID,
                markdown: originalSource,
            }],
            partial: false,
            failedBlocks: [],
        },
    });

    assert.equal(reconciled.partial, true);
    assert.equal(reconciled.translatedMarkdown, correctedSource);
    assert.deepEqual(reconciled.pendingBlockIDs, [correctedBlockID]);
});

test('reserves an exact translation while matching a deleted marker', async () => {
    const originalSource = 'Marker (1).\n\nMarker (2).';
    const correctedSource = 'Marker.\n\nMarker (2).';
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        cache: {
            getTranslation: async () => null,
            getTranslationByLanguage: async () => null,
            putTranslation: async () => {},
        },
        getSettings: () => SETTINGS,
        createCacheKey: async () => 'd'.repeat(64),
    });

    const reconciled = await service.reconcileDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: correctedSource,
        existingTranslation: {
            documentKey: 'a'.repeat(64),
            sourceMarkdown: originalSource,
            translationKey: 'c'.repeat(64),
            settingsIdentity: documentSettingsIdentity(),
            translationProfile: TRANSLATION_PROFILE_ID,
            translatedMarkdown: '标记一。\n\n标记二。',
            comparisonMarkdown: '',
            blocks: [{
                id: 'translation-0-0-11-paragraph',
                markdown: '标记一。',
            }, {
                id: 'translation-1-13-24-paragraph',
                markdown: '标记二。',
            }],
            sourceBlocks: [{
                id: 'translation-0-0-11-paragraph',
                markdown: 'Marker (1).',
            }, {
                id: 'translation-1-13-24-paragraph',
                markdown: 'Marker (2).',
            }],
            targetLanguage: 'zh-CN',
            partial: false,
            failedBlocks: [],
        },
    });

    assert.equal(reconciled.partial, false);
    assert.equal(reconciled.translatedMarkdown, '标记一。\n\n标记二。');
    assert.deepEqual(reconciled.pendingBlockIDs, []);
});

test('rebuilds missing visible translation sources before reconciling a correction', async () => {
    const originalSource = '# Paper\n\nUnchanged paragraph.';
    const correctedSource = '# Study\n\nUnchanged paragraph.';
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        cache: {
            getTranslation: async () => null,
            getTranslationByLanguage: async () => null,
        },
        getSettings: () => SETTINGS,
        createCacheKey: async () => 'd'.repeat(64),
    });

    const reconciled = await service.reconcileDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: correctedSource,
        existingTranslation: {
            documentKey: 'a'.repeat(64),
            sourceMarkdown: originalSource,
            translationKey: 'c'.repeat(64),
            settingsIdentity: documentSettingsIdentity(),
            translationProfile: TRANSLATION_PROFILE_ID,
            translatedMarkdown: '# 论文\n\n未修改段落。',
            comparisonMarkdown: '',
            blocks: [{
                id: 'translation-0-0-7-heading',
                markdown: '# 论文',
            }, {
                id: 'translation-1-9-29-paragraph',
                markdown: '未修改段落。',
            }],
            targetLanguage: 'zh-CN',
            partial: false,
            failedBlocks: [],
        },
    });

    assert.ok(reconciled);
    assert.equal(reconciled.partial, true);
    assert.equal(reconciled.translatedMarkdown, '# Study\n\n未修改段落。');
    assert.deepEqual(reconciled.pendingBlockIDs, [
        'translation-0-0-7-heading',
    ]);
});

test('does not reuse source blocks across translation setting identities', async () => {
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        cache: {
            getTranslation: async () => null,
            getTranslationByLanguage: async (_documentKey, language) => (
                language === 'zh-CN' ? {
                    translatedMarkdown: '旧译文。',
                    comparisonMarkdown: '',
                    blocks: [{
                        id: 'translation-0-0-10-paragraph',
                        markdown: '旧译文。',
                    }],
                    sourceBlocks: [{
                        id: 'translation-0-0-10-paragraph',
                        markdown: 'Paragraph.',
                    }],
                    settingsIdentity: documentSettingsIdentity({
                        model: 'previous-model',
                    }),
                    model: 'previous-model',
                    targetLanguage: 'zh-CN',
                    translationProfile: TRANSLATION_PROFILE_ID,
                    promptVersion: TRANSLATION_PROMPT_VERSION,
                    partial: false,
                    failedBlocks: [],
                } : null
            ),
            putTranslation: assert.fail,
        },
        getSettings: () => SETTINGS,
        createCacheKey: async () => 'd'.repeat(64),
    });

    const restored = await service.listCachedDocumentTranslationVariants({
        documentKey: 'a'.repeat(64),
        markdown: 'Paragraph.',
    });

    assert.deepEqual(restored, []);
});

test('reuses unchanged translations and retranslates only an edited block', async () => {
    const oldSource = 'First paragraph.\n\nSecond paragraph.';
    const newSource = 'Edited first paragraph.\n\nSecond paragraph.';
    const oldTranslation = {
        documentKey: 'a'.repeat(64),
        sourceMarkdown: oldSource,
        translationKey: 'c'.repeat(64),
        settingsIdentity: documentSettingsIdentity(),
        translationProfile: TRANSLATION_PROFILE_ID,
        translatedMarkdown: '第一段。\n\n第二段。',
        comparisonMarkdown: '',
        blocks: [{
            id: 'translation-0-0-16-paragraph',
            markdown: '第一段。',
        }, {
            id: 'translation-1-18-35-paragraph',
            markdown: '第二段。',
        }],
        sourceBlocks: [{
            id: 'translation-0-0-16-paragraph',
            markdown: 'First paragraph.',
        }, {
            id: 'translation-1-18-35-paragraph',
            markdown: 'Second paragraph.',
        }],
        targetLanguage: 'zh-CN',
        model: 'cached-model',
        promptVersion: TRANSLATION_PROMPT_VERSION,
        partial: false,
        failedBlocks: [],
    };
    const requests = [];
    const writes = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                requests.push(entries);
                return {
                    text: JSON.stringify(entries.map(entry => translateEntry(entry, () => '修改后的第一段。'))),
                };
            },
        },
        cache: {
            getTranslation: async () => null,
            getTranslationByLanguage: async () => null,
            putTranslation: async (...args) => writes.push(args),
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'd'.repeat(64),
    });

    const reconciled = await service.reconcileDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: newSource,
        existingTranslation: oldTranslation,
    });
    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: newSource,
        existingTranslation: reconciled,
        retryBlockIDs: reconciled.pendingBlockIDs,
    });

    assert.equal(reconciled.partial, true);
    assert.deepEqual(reconciled.pendingBlockIDs, [
        'translation-0-0-23-paragraph',
    ]);
    assert.equal(
        reconciled.translatedMarkdown,
        'Edited first paragraph.\n\n第二段。'
    );
    assert.equal(writes[0][1], 'c'.repeat(64));
    assert.equal(writes[0][2].translationProfile, TRANSLATION_PROFILE_ID);
    assert.deepEqual(writes[0][2].sourceBlocks, oldTranslation.sourceBlocks);
    assert.deepEqual(requests.map(requestSources), [[{
        id: 'b1',
        sourceMarkdown: 'Edited first paragraph.',
    }]]);
    assert.equal(
        result.translatedMarkdown,
        '修改后的第一段。\n\n第二段。'
    );
    assert.equal(result.partial, false);
});

test('rejects caches from the previous reference protection protocol', async () => {
    const cacheErrors = [];
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        cache: {
            getTranslation: async () => ({
                translatedMarkdown: '# 论文',
                comparisonMarkdown: '# Paper\n\n# 论文',
                blocks: [{
                    id: 'translation-0-0-7-heading',
                    markdown: '# 论文',
                }],
                model: 'cached-model',
                ...currentTranslationIdentity(),
                promptVersion: 'mktero-translation-v6',
                settingsIdentity: documentSettingsIdentity({ promptVersion: 'mktero-translation-v6' }),
                partial: false,
                failedBlocks: [],
            }),
            putTranslation: assert.fail,
        },
        getSettings: () => SETTINGS,
        createCacheKey: async () => 'c'.repeat(64),
        onCacheError: error => cacheErrors.push(error.message),
    });

    const result = await service.getCachedDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
    });

    assert.equal(result, null);
    assert.deepEqual(cacheErrors, []);
});

test('reuses a complete cache when the visible translation uses another language', async () => {
    const cached = {
        translatedMarkdown: '# Article français',
        comparisonMarkdown: '# Paper\n\n# Article français',
        blocks: [{
            id: 'translation-0-0-7-heading',
            markdown: '# Article français',
        }],
        model: 'cached-model',
        ...currentTranslationIdentity('fr-FR'),
        partial: false,
        failedBlocks: [],
    };
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        cache: {
            getTranslation: async () => cached,
            putTranslation: assert.fail,
        },
        getSettings: () => ({ ...SETTINGS, targetLanguage: 'fr-FR' }),
        createCacheKey: async () => 'd'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
        existingTranslation: {
            translationKey: 'c'.repeat(64),
            blocks: [{
                id: 'translation-0-0-7-heading',
                markdown: '# \u8bba\u6587',
            }],
            failedBlocks: [],
            targetLanguage: 'zh-CN',
        },
    });

    assert.equal(result.cacheHit, true);
    assert.equal(result.targetLanguage, 'fr-FR');
    assert.equal(result.translatedMarkdown, '# Article français');
});

test('reports cached partial translations but retries them on explicit translation', async () => {
    const blockID = 'translation-0-0-7-heading';
    const cached = {
        translatedMarkdown: '# Paper',
        comparisonMarkdown: '# Paper\n\n> # Paper',
        blocks: [{ id: blockID, markdown: '# Paper' }],
        model: 'cached-model',
        ...currentTranslationIdentity(),
        partial: true,
        failedBlocks: [{ id: blockID, message: 'Invalid response' }],
    };
    let providerCalls = 0;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                providerCalls++;
                return {
                    text: translateSingleBlockRequest(
                        request.messages[1].content,
                        '# 论文'
                    ),
                };
            },
        },
        cache: {
            getTranslation: async () => cached,
            putTranslation: async () => {},
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const restored = await service.getCachedDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
    });
    const retried = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
    });

    assert.equal(restored.partial, true);
    assert.equal(restored.completedBlocks, 0);
    assert.equal(retried.partial, false);
    assert.equal(retried.translatedMarkdown, '# 论文');
    assert.equal(providerCalls, 1);
});

test('resumes a selected partial language while another language is visible', async () => {
    const markdown = '# Paper\n\nParagraph.';
    const headingID = 'translation-0-0-7-heading';
    const paragraphID = 'translation-1-9-19-paragraph';
    const cachedFrench = {
        translatedMarkdown: '# Article\n\nParagraph.',
        comparisonMarkdown: '',
        blocks: [{
            id: headingID,
            markdown: '# Article',
        }, {
            id: paragraphID,
            markdown: 'Paragraph.',
        }],
        model: 'cached-model',
        ...currentTranslationIdentity('fr-FR'),
        partial: true,
        failedBlocks: [{
            id: paragraphID,
            message: 'Invalid response',
        }],
    };
    const requests = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                requests.push(request);
                return {
                    text: translateSingleBlockRequest(
                        request.messages[1].content,
                        'Paragraphe.'
                    ),
                };
            },
        },
        cache: {
            getTranslation: async (_documentKey, translationKey) => (
                translationKey === 'f'.repeat(64) ? cachedFrench : null
            ),
            putTranslation: async () => {},
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async value => (
            JSON.parse(value).targetLanguage === 'fr-FR'
                ? 'f'.repeat(64)
                : 'j'.repeat(64)
        ),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown,
        targetLanguage: 'fr-FR',
        existingTranslation: {
            translationKey: 'j'.repeat(64),
            blocks: [{ id: headingID, markdown: '# \u8ad6\u6587' }],
            failedBlocks: [],
            targetLanguage: 'ja-JP',
        },
    });

    assert.equal(requests.length, 1);
    assert.match(requests[0].messages[0].content, /French/);
    assert.deepEqual(
        requestSources(parseTranslationRequest(requests[0].messages[1].content)),
        [{ id: 'b1', sourceMarkdown: 'Paragraph.' }]
    );
    assert.equal(result.partial, false);
    assert.equal(result.targetLanguage, 'fr-FR');
    assert.equal(result.translatedMarkdown, '# Article\n\nParagraphe.');
});

test('treats a cached translation with a missing block as partial and repairs it', async () => {
    const markdown = '# Paper\n\nParagraph.';
    const headingID = 'translation-0-0-7-heading';
    const paragraphID = 'translation-1-9-19-paragraph';
    const cached = {
        translatedMarkdown: '# \u8bba\u6587\n\nParagraph.',
        comparisonMarkdown: '',
        blocks: [{ id: headingID, markdown: '# \u8bba\u6587' }],
        model: 'cached-model',
        ...currentTranslationIdentity(),
        partial: false,
        failedBlocks: [],
    };
    const requests = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                requests.push(entries);
                return {
                    text: JSON.stringify([translateEntry(entries[0], () => '\u6bb5\u843d\u3002')]),
                };
            },
        },
        cache: {
            getTranslation: async () => cached,
            putTranslation: async () => {},
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const restored = await service.getCachedDocumentTranslation({
        documentKey: 'a'.repeat(64),
        markdown,
    });
    const repaired = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown,
    });

    assert.equal(restored.partial, true);
    assert.deepEqual(restored.failedBlocks, [{
        id: paragraphID,
        message: 'Cached translation is incomplete',
    }]);
    assert.deepEqual(requests.map(requestSources), [[{
        id: 'b1',
        sourceMarkdown: 'Paragraph.',
    }]]);
    assert.equal(repaired.partial, false);
    assert.equal(repaired.translatedMarkdown, '# \u8bba\u6587\n\n\u6bb5\u843d\u3002');
});

test('retries only failed cached blocks and preserves successful translations', async () => {
    const headingID = 'translation-0-0-7-heading';
    const paragraphID = 'translation-1-9-19-paragraph';
    const cached = {
        translatedMarkdown: '# 论文\n\nParagraph.',
        comparisonMarkdown: [
            '# Paper',
            '',
            '> # 论文',
            '',
            'Paragraph.',
            '',
            '> Paragraph.',
        ].join('\n'),
        blocks: [{
            id: headingID,
            markdown: '# 论文',
        }, {
            id: paragraphID,
            markdown: 'Paragraph.',
        }],
        model: 'cached-model',
        ...currentTranslationIdentity(),
        partial: true,
        failedBlocks: [{ id: paragraphID, message: 'Invalid response' }],
    };
    const requests = [];
    const writes = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                requests.push(entries);
                return {
                    text: JSON.stringify([translateEntry(entries[0], () => '译文。')]),
                };
            },
        },
        cache: {
            getTranslation: async () => cached,
            putTranslation: async (...args) => writes.push(args),
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper\n\nParagraph.',
    });

    assert.equal(requests.length, 1);
    assert.deepEqual(requestSources(requests[0]), [{
        id: 'b1',
        sourceMarkdown: 'Paragraph.',
    }]);
    assert.equal(result.translatedMarkdown, '# 论文\n\n译文。');
    assert.deepEqual(result.blocks.map(({ id, markdown }) => ({ id, markdown })), [{
        id: headingID,
        markdown: '# 论文',
    }, {
        id: paragraphID,
        markdown: '译文。',
    }]);
    assert.equal(result.partial, false);
    assert.equal(result.completedBlocks, 2);
    assert.equal(writes[0][2].partial, false);
});

test('retries one failed block from the visible result without a cache read', async () => {
    const markdown = '# Paper\n\nFirst paragraph.\n\nSecond paragraph.';
    const headingID = 'translation-0-0-7-heading';
    const firstID = 'translation-1-9-25-paragraph';
    const secondID = 'translation-2-27-44-paragraph';
    const requests = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                requests.push(entries);
                return {
                    text: JSON.stringify([translateEntry(entries[0], () => '\u7b2c\u4e00\u6bb5\u3002')]),
                };
            },
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: async () => {},
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown,
        retryBlockIDs: [firstID],
        existingTranslation: {
            translationKey: 'c'.repeat(64),
            documentKey: 'a'.repeat(64),
            sourceMarkdown: markdown,
            translationProfile: TRANSLATION_PROFILE_ID,
            settingsIdentity: documentSettingsIdentity(),
            blocks: [{ id: headingID, markdown: '# \u8bba\u6587' }, {
                id: firstID,
                markdown: 'First paragraph.',
            }, {
                id: secondID,
                markdown: 'Second paragraph.',
            }],
            failedBlocks: [{ id: firstID, message: 'Invalid response' }, {
                id: secondID,
                message: 'Timed out',
            }],
            targetLanguage: 'zh-CN',
        },
    });

    assert.deepEqual(requests.map(requestSources), [[{
        id: 'b1',
        sourceMarkdown: 'First paragraph.',
    }]]);
    assert.equal(
        result.translatedMarkdown,
        '# \u8bba\u6587\n\n\u7b2c\u4e00\u6bb5\u3002\n\nSecond paragraph.'
    );
    assert.deepEqual(result.failedBlocks, [{
        id: secondID,
        message: 'Timed out',
    }]);
    assert.equal(result.completedBlocks, 2);
    assert.equal(result.partial, true);
});

test('retranslates one successful block and preserves the other visible translations', async () => {
    const markdown = '# Paper\n\nFirst paragraph.\n\nSecond paragraph.';
    const headingID = 'translation-0-0-7-heading';
    const firstID = 'translation-1-9-25-paragraph';
    const secondID = 'translation-2-27-44-paragraph';
    const requests = [];
    const progress = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                requests.push(entries);
                return {
                    text: JSON.stringify([translateEntry(entries[0], () => '\u91cd\u8bd1\u7b2c\u4e00\u6bb5\u3002')]),
                };
            },
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: async () => {},
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown,
        retryBlockIDs: [firstID],
        existingTranslation: {
            translationKey: 'c'.repeat(64),
            documentKey: 'a'.repeat(64),
            sourceMarkdown: markdown,
            translationProfile: TRANSLATION_PROFILE_ID,
            settingsIdentity: documentSettingsIdentity(),
            blocks: [{ id: headingID, markdown: '# \u8bba\u6587' }, {
                id: firstID,
                markdown: '\u7b2c\u4e00\u6bb5\u3002',
            }, {
                id: secondID,
                markdown: '\u7b2c\u4e8c\u6bb5\u3002',
            }],
            failedBlocks: [],
            targetLanguage: 'zh-CN',
        },
        onProgress: value => progress.push(value),
    });

    assert.deepEqual(requests.map(requestSources), [[{
        id: 'b1',
        sourceMarkdown: 'First paragraph.',
    }]]);
    assert.equal(
        result.translatedMarkdown,
        '# \u8bba\u6587\n\n\u91cd\u8bd1\u7b2c\u4e00\u6bb5\u3002\n\n\u7b2c\u4e8c\u6bb5\u3002'
    );
    assert.equal(result.partial, false);
    assert.deepEqual(progress[0], {
        stage: 'preparing',
        completed: 2,
        total: 3,
    });
    assert.ok(progress.every(value => (
        value.completed === undefined || value.completed <= value.total
    )));
});

test('retranslates one successful block when cache hashing is unavailable', async () => {
    const markdown = '# Paper\n\nFirst paragraph.\n\nSecond paragraph.';
    const headingID = 'translation-0-0-7-heading';
    const firstID = 'translation-1-9-25-paragraph';
    const secondID = 'translation-2-27-44-paragraph';
    const requests = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                requests.push(entries);
                const secondRequest = requests.length === 2;
                const translated = new Map([
                    ['Paper', '论文'],
                    ['First paragraph.', secondRequest ? '重译第一段。' : '第一段。'],
                    ['Second paragraph.', '第二段。'],
                ]);
                return {
                    text: JSON.stringify(entries.map(entry => translateEntry(entry, source => translated.get(source)))),
                };
            },
        },
        cache: {
            getTranslation: assert.fail,
            putTranslation: assert.fail,
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => null,
    });
    const first = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown,
    });
    const second = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown,
        retryBlockIDs: [firstID],
        existingTranslation: first,
    });

    assert.deepEqual(requestSources(requests[1]), [{
        id: 'b1',
        sourceMarkdown: 'First paragraph.',
    }]);
    assert.equal(
        second.translatedMarkdown,
        '# \u8bba\u6587\n\n\u91cd\u8bd1\u7b2c\u4e00\u6bb5\u3002\n\n\u7b2c\u4e8c\u6bb5\u3002'
    );
    assert.equal(second.translationKey, null);
});

test('forces a fresh full translation instead of returning a complete cache hit', async () => {
    const markdown = '# Paper\n\nParagraph.';
    const requests = [];
    const progress = [];
    const cached = {
        translatedMarkdown: '# \u8bba\u6587\n\n\u6bb5\u843d\u3002',
        blocks: [{
            id: 'translation-0-0-7-heading',
            markdown: '# \u8bba\u6587',
        }, {
            id: 'translation-1-9-19-paragraph',
            markdown: '\u6bb5\u843d\u3002',
        }],
        model: 'cached-model',
        ...currentTranslationIdentity(),
        partial: false,
        failedBlocks: [],
    };
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                requests.push(entries);
                return {
                    text: JSON.stringify(entries.map(entry => translateEntry(entry, source => source === 'Paper'
                        ? '新论文' : '新段落。'))),
                };
            },
        },
        cache: {
            getTranslation: async () => cached,
            putTranslation: async () => {},
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown,
        forceRetranslate: true,
        existingTranslation: {
            ...cached,
            translationKey: 'c'.repeat(64),
        },
        onProgress: value => progress.push(value),
    });

    assert.deepEqual(requests.flatMap(requestSources).map(entry => entry.id), ['b1', 'b2']);
    assert.equal(result.translatedMarkdown, '# \u65b0\u8bba\u6587\n\n\u65b0\u6bb5\u843d\u3002');
    assert.equal(result.cacheHit, false);
    assert.deepEqual(progress[0], {
        stage: 'preparing',
        completed: 0,
        total: 2,
    });
});

test('does not replace a complete cache with a partial retranslation', async () => {
    const cached = {
        translatedMarkdown: '# \u8bba\u6587',
        blocks: [{
            id: 'translation-0-0-7-heading',
            markdown: '# \u8bba\u6587',
        }],
        model: 'cached-model',
        ...currentTranslationIdentity(),
        partial: false,
        failedBlocks: [],
    };
    const writes = [];
    let providerCalls = 0;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                providerCalls++;
                return {
                    text: translateSingleBlockRequest(
                        request.messages[1].content,
                        '<script>invalid</script>'
                    ),
                };
            },
        },
        cache: {
            getTranslation: async () => cached,
            putTranslation: async (...args) => writes.push(args),
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper',
        forceRetranslate: true,
        existingTranslation: {
            ...cached,
            translationKey: 'c'.repeat(64),
        },
    });

    assert.equal(providerCalls, 3);
    assert.equal(result.partial, true);
    assert.equal(result.cacheStatus, 'complete');
    assert.deepEqual(writes, []);
});

test('retranslates every block when a visible retry uses changed settings', async () => {
    const markdown = '# Paper\n\nFirst paragraph.\n\nSecond paragraph.';
    const headingID = 'translation-0-0-7-heading';
    const firstID = 'translation-1-9-25-paragraph';
    const secondID = 'translation-2-27-44-paragraph';
    const requests = [];
    const writes = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                requests.push(entries);
                const translations = new Map([
                    ['Paper', 'Article français'],
                    ['First paragraph.', 'Premier paragraphe.'],
                    ['Second paragraph.', 'Deuxième paragraphe.'],
                ]);
                return {
                    text: JSON.stringify(entries.map(entry => translateEntry(entry, source => translations.get(source)))),
                };
            },
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: async (...args) => writes.push(args),
        },
        getSettings: () => ({
            ...SETTINGS,
            streaming: false,
            targetLanguage: 'fr-FR',
        }),
        createCacheKey: async () => 'd'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown,
        retryBlockIDs: [firstID],
        existingTranslation: {
            translationKey: 'c'.repeat(64),
            documentKey: 'a'.repeat(64),
            sourceMarkdown: markdown,
            translationProfile: TRANSLATION_PROFILE_ID,
            settingsIdentity: documentSettingsIdentity(),
            blocks: [{ id: headingID, markdown: '# \u8bba\u6587' }, {
                id: firstID,
                markdown: 'First paragraph.',
            }, {
                id: secondID,
                markdown: '\u7b2c\u4e8c\u6bb5\u3002',
            }],
            failedBlocks: [{ id: firstID, message: 'Invalid response' }],
            targetLanguage: 'zh-CN',
        },
    });

    assert.deepEqual(requests.flatMap(requestSources).map(entry => entry.id), ['b1', 'b2', 'b3']);
    assert.equal(result.targetLanguage, 'fr-FR');
    assert.equal(result.translationKey, 'd'.repeat(64));
    assert.equal(result.partial, false);
    assert.doesNotMatch(result.translatedMarkdown, /\u8bba\u6587|\u7b2c\u4e8c\u6bb5/);
    assert.equal(writes[0][1], 'd'.repeat(64));
    assert.equal(writes[0][2].targetLanguage, 'fr-FR');
});

test('keeps source blocks and caches a structurally incomplete partial response', async () => {
    let calls = 0;
    const cached = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText() {
                calls++;
                return { text: '# 论文' };
            },
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: async (...args) => cached.push(args),
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper\n\nParagraph.',
    });

    assert.equal(result.translatedMarkdown, '# Paper\n\nParagraph.');
    assert.equal(result.partial, true);
    assert.equal(result.completedBlocks, 0);
    assert.equal(result.failedBlocks.length, 2);
    assert.equal(calls, 5);
    assert.equal(cached.length, 1);
    assert.equal(cached[0][2].partial, true);
    assert.deepEqual(cached[0][2].failedBlocks, result.failedBlocks);
});

test('keeps source blocks when a document response reaches the output limit', async () => {
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText() {
                return {
                    text: '部分译文',
                    finishReason: 'length',
                };
            },
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: async () => {},
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: 'One paragraph.',
    });

    assert.equal(result.translatedMarkdown, 'One paragraph.');
    assert.equal(result.partial, true);
    assert.equal(result.completedBlocks, 0);
});

test('keeps source blocks when a streamed response reaches the output limit', async () => {
    const service = new MarkdownTranslationService({
        aiGateway: {
            generateText: assert.fail,
            async streamText() {
                return {
                    text: '部分译文',
                    finishReason: 'length',
                };
            },
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: async () => {},
        },
        getSettings: () => ({ ...SETTINGS, streaming: true }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: 'One paragraph.',
    });

    assert.equal(result.translatedMarkdown, 'One paragraph.');
    assert.equal(result.partial, true);
    assert.equal(result.completedBlocks, 0);
});

test('stops a complete document translation when canceled', async () => {
    const controller = new AbortController();
    let calls = 0;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText() {
                calls++;
                controller.abort();
                return { text: '# 论文' };
            },
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: assert.fail,
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    await assert.rejects(() => service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper\n\nParagraph.',
        signal: controller.signal,
    }), error => error?.name === 'AbortError');
    assert.equal(calls, 1);
});

test('translates H1 sections with at most five concurrent requests and restores source order', async () => {
    let active = 0;
    let maximumActive = 0;
    const requests = [];
    const gates = new Map();
    const requestWaiters = [];
    const notifyRequest = () => {
        for (let index = requestWaiters.length - 1; index >= 0; index--) {
            if (requests.length < requestWaiters[index].count) continue;
            requestWaiters[index].resolve();
            requestWaiters.splice(index, 1);
        }
    };
    const waitForRequestCount = count => requests.length >= count
        ? Promise.resolve()
        : new Promise(resolve => requestWaiters.push({ count, resolve }));
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                active++;
                maximumActive = Math.max(maximumActive, active);
                const requestMarkdown = request.messages[1].content;
                const title = requestSources(parseTranslationRequest(requestMarkdown))[0].sourceMarkdown;
                const index = Number(title.match(/Section (\d+)/)?.[1] || 0);
                requests.push({ index, requestMarkdown });
                notifyRequest();
                const gate = deferred();
                gates.set(index, gate);
                await gate.promise;
                active--;
                return {
                    text: translateMarkedSection(requestMarkdown, `# 翻译 ${index}`),
                    model: 'provider-model',
                    usage: { totalTokens: 10 },
                };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => null,
    });
    const source = Array.from({ length: 7 }, (_, index) => [
        `# Section ${index}`,
        '',
        `Paragraph ${index}.`,
    ].join('\n')).join('\n\n');

    const result = service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: source,
    });

    await waitForRequestCount(5);
    gates.get(4).resolve();
    await waitForRequestCount(6);
    gates.get(5).resolve();
    await waitForRequestCount(7);
    gates.get(6).resolve();
    for (const index of [3, 2, 1, 0]) gates.get(index).resolve();

    const completed = await result;

    assert.equal(requests.length, 7);
    assert.equal(maximumActive, 5);
    assert.deepEqual(
        [...completed.translatedMarkdown.matchAll(/^# 翻译 (\d+)$/gm)]
            .map(match => Number(match[1])),
        [0, 1, 2, 3, 4, 5, 6]
    );
    assert.equal(completed.usage.totalTokens, 70);
});

test('splits a long H1 section into bounded batches and restores paragraph order', async () => {
    const requests = [];
    let active = 0;
    let maximumActive = 0;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                active++;
                maximumActive = Math.max(maximumActive, active);
                requests.push(request.messages[1].content);
                await Promise.resolve();
                active--;
                return {
                    text: translateBatchRequest(
                        request.messages[1].content,
                        sourceMarkdown => sourceMarkdown
                            .replace('One section', '一个章节')
                            .replace(/Paragraph (\d+)\./g, '译文段落 $1。')
                    ),
                    model: 'provider-model',
                    usage: { totalTokens: 10 },
                };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => null,
    });
    const source = [
        '# One section',
        ...Array.from({ length: 17 }, (_, index) => [
            '',
            `Paragraph ${index}.`,
        ]).flat(),
    ].join('\n');

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: source,
    });

    assert.equal(requests.length, 3);
    assert.ok(maximumActive <= 5);
    assert.deepEqual(
        requests.map(request => requestSources(parseTranslationRequest(request)).length),
        [8, 8, 2]
    );
    assert.deepEqual(
        [...result.translatedMarkdown.matchAll(/^译文段落 (\d+)。$/gm)]
            .map(match => Number(match[1])),
        Array.from({ length: 17 }, (_, index) => index)
    );
    assert.equal(result.usage.totalTokens, 30);
});

test('retries only a missing block from an otherwise valid batch', async () => {
    const requests = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                requests.push(entries);
                if (requests.length === 1) {
                    return {
                        text: JSON.stringify([translateEntry(entries[0], () => '论文')]),
                    };
                }
                return {
                    text: JSON.stringify([translateEntry(entries[0], () => '译文。')]),
                };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => null,
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper\n\nParagraph.',
    });

    assert.deepEqual(requests.map(entries => requestSources(entries).length), [2, 1]);
    assert.equal(requestSources(requests[1])[0].sourceMarkdown, 'Paragraph.');
    assert.equal(result.translatedMarkdown, '# 论文\n\n译文。');
});

test('falls back to translating only text segments after protected content retries fail', async () => {
    const paragraph = [
        'As analyzed in Sec. S5, the proposed NARI and NARF are induced jointly',
        'by the structures of model and human neural representations. We visualize',
        'such structures (the Gram matrices $X_{c}^{\\top}X_{c}$ and',
        '$Y_{c}Y_{c}^{\\top}$ of centered data as described in Sec. S5) for',
        'different models and human subjects in Fig. S3, considering 34 transitive',
        'reasoning problems. Results show that the structures vary among different',
        'models, layers of the same models, and different human subjects. Therefore,',
        'the joint effect of them in NARI/NARF would be sample-specific, motivating',
        'our multi-subject integration approach to capture robust improvement signals.',
    ].join(' ');
    const figure = '![Figure S3. Neural structures.](images/s3.png)';
    const markdown = `${paragraph}\n\n${figure}`;
    const requests = [];
    const writes = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                requests.push(entries);
                if (isSegmentRequest(entries)) {
                    return {
                        text: JSON.stringify(entries.map(entry => ({
                            id: entry.id,
                            text: `译${entry.id}`,
                        }))),
                        usage: { inputTokens: 5, outputTokens: 3, totalTokens: 8 },
                    };
                }
                return {
                    text: JSON.stringify(entries.map(entry => translateEntry(entry, source => source.includes('Gram matrices')
                        ? source.replace(/MK\d+Z/u, '') : source))),
                    usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 },
                };
            },
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: async (...args) => writes.push(args),
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown,
    });

    assert.equal(requests.length, 4);
    assert.deepEqual(result.usage, { inputTokens: 41, outputTokens: 27, totalTokens: 68 });
    assert.deepEqual(requests.slice(0, 3).map(entries => requestSources(entries).length), [2, 1, 1]);
    assert.ok(isSegmentRequest(requests[3]));
    assert.ok(requests[3].every(entry => typeof entry.text === 'string'));
    assert.doesNotMatch(
        JSON.stringify(requests[3]),
        /MK\d+Z|MKTEROPROTECTED|X_\{c\}|Y_\{c\}|Fig\. S3/
    );
    assert.equal(result.partial, false);
    assert.deepEqual(result.failedBlocks, []);
    assert.equal(result.translatedMarkdown.match(/\$X_\{c\}/g)?.length, 1);
    assert.equal(result.translatedMarkdown.match(/\$Y_\{c\}/g)?.length, 1);
    assert.equal(result.translatedMarkdown.match(/Fig\. S3/g)?.length, 1);
    assert.equal(writes.length, 1);
    assert.equal(writes[0][2].partial, false);
    assert.deepEqual(writes[0][2].failedBlocks, []);
});

for (const { name, fallbackResponse, messagePattern } of [{
    name: 'missing',
    fallbackResponse: entries => [{
        id: entries[0].id,
        text: '比较',
    }],
    messagePattern: /omitted.*segment/i,
}, {
    name: 'duplicate',
    fallbackResponse: entries => [{
        id: entries[0].id,
        text: '比较',
    }, {
        id: entries[0].id,
        text: '对比',
    }, {
        id: entries[1].id,
        text: '和',
    }],
    messagePattern: /duplicate.*segment/i,
}, {
    name: 'unknown',
    fallbackResponse: entries => [...entries.map(entry => ({
        id: entry.id,
        text: '译文',
    })), {
        id: 'unknown-segment',
        text: '注入内容',
    }],
    messagePattern: /unknown.*segment/i,
}, {
    name: 'fabricated marker',
    fallbackResponse: entries => entries.map(({ id }) => ({ id, text: '译文 MK0Z' })),
    messagePattern: /changed protected content/i,
}, {
    name: 'blank',
    fallbackResponse: entries => entries.map(({ id }) => ({ id, text: ' ' })),
    messagePattern: /missing translation text/i,
}]) {
    test(`keeps the source after an invalid protected text segment response (${name})`, async () => {
        let calls = 0;
        const source = 'Compare $x$ and $y$.';
        const service = new MarkdownTranslationService({
            aiGateway: {
                async generateText(request) {
                    calls++;
                    const entries = parseTranslationRequest(
                        request.messages[1].content
                    );
                    if (isSegmentRequest(entries)) {
                        return { text: JSON.stringify(fallbackResponse(entries)) };
                    }
                    return {
                        text: JSON.stringify(entries.map(entry => translateEntry(entry, source => source.replace(/MK\d+Z/u, '')))),
                    };
                },
            },
            getSettings: () => ({ ...SETTINGS, streaming: false }),
            createCacheKey: async () => null,
        });

        const result = await service.translateDocument({
            documentKey: 'a'.repeat(64),
            markdown: source,
        });

        assert.equal(calls, 4);
        assert.equal(result.translatedMarkdown, source);
        assert.equal(result.partial, true);
        assert.match(result.failedBlocks[0].message, messagePattern);
    });
}

test('keeps the source when the protected text fallback reaches its output limit', async () => {
    let calls = 0;
    const source = 'Compare $x$ and $y$.';
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                calls++;
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                if (isSegmentRequest(entries)) {
                    return {
                        text: JSON.stringify(entries.map(entry => ({
                            id: entry.id,
                            text: '译文',
                        }))),
                        finishReason: 'length',
                    };
                }
                return {
                    text: JSON.stringify(entries.map(entry => translateEntry(entry, source => source.replace(/MK\d+Z/u, '')))),
                };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => null,
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: source,
    });

    assert.equal(calls, 4);
    assert.equal(result.translatedMarkdown, source);
    assert.equal(result.partial, true);
    assert.match(result.failedBlocks[0].message, /output token limit/i);
});

test('propagates cancellation from the protected text fallback', async () => {
    const controller = new AbortController();
    let calls = 0;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                calls++;
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                if (isSegmentRequest(entries)) {
                    controller.abort();
                    return { text: '[]' };
                }
                return {
                    text: JSON.stringify(entries.map(entry => translateEntry(entry, source => source.replace(/MK\d+Z/u, '')))),
                };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => null,
    });

    await assert.rejects(() => service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: 'Compare $x$ and $y$.',
        signal: controller.signal,
    }), error => error?.name === 'AbortError');
    assert.equal(calls, 4);
});

test('does not use the protected text fallback for ordinary structure errors', async () => {
    const requests = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                const entries = parseTranslationRequest(
                    request.messages[1].content
                );
                requests.push(entries);
                return {
                    text: JSON.stringify(entries.map(entry => translateEntry(entry, () => '# Wrong structure'))),
                };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => null,
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: 'One paragraph.',
    });

    assert.equal(requests.length, 3);
    assert.deepEqual(requests.flat().map(row => row.id), ['b1.s1', 'b1.s1', 'b1.s1']);
    assert.equal(result.partial, true);
    assert.equal(result.translatedMarkdown, 'One paragraph.');
});

test('retries every block after the initial batch request fails', async () => {
    let calls = 0;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText({ messages }) {
                calls++;
                assert.doesNotMatch(JSON.stringify(messages), /provider response details/);
                throw Object.assign(new Error('provider response details'), {
                    code: 'AI_INVALID_RESPONSE',
                });
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => null,
    });

    const result = await service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: '# Paper\n\nParagraph.',
    });

    assert.equal(calls, 5);
    assert.equal(result.partial, true);
    assert.equal(result.completedBlocks, 0);
    assert.equal(result.translatedMarkdown, '# Paper\n\nParagraph.');
});

for (const code of [
    'AI_AUTH_ERROR',
    'AI_RATE_LIMITED',
    'AI_REQUEST_TIMEOUT',
    'AI_NETWORK_ERROR',
    'AI_HTTP_ERROR',
    'AI_RESPONSE_TOO_LARGE',
]) {
    test(`does not retry a fatal ${code} provider error`, async () => {
        let calls = 0;
        const service = new MarkdownTranslationService({
            aiGateway: {
                async generateText() {
                    calls++;
                    throw Object.assign(new Error('provider failed'), { code });
                },
            },
            getSettings: () => ({ ...SETTINGS, streaming: false }),
            createCacheKey: async () => null,
        });

        await assert.rejects(() => service.translateDocument({
            documentKey: 'a'.repeat(64),
            markdown: '# Paper\n\nParagraph.',
        }), error => error?.code === code);
        assert.equal(calls, 1);
    });
}

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

test('aborts every active section request when the document signal is canceled', async () => {
    const controller = new AbortController();
    let calls = 0;
    let aborted = 0;
    let resolveStarted;
    const started = new Promise(resolve => { resolveStarted = resolve; });
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                calls++;
                if (calls === 5) resolveStarted();
                await new Promise((resolve, reject) => {
                    const abort = () => {
                        aborted++;
                        reject(Object.assign(new Error('aborted'), {
                            name: 'AbortError',
                        }));
                    };
                    request.signal.addEventListener('abort', abort, { once: true });
                });
                return { text: '' };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => null,
    });
    const source = Array.from({ length: 7 }, (_, index) => (
        `# Section ${index}\n\nParagraph ${index}.`
    )).join('\n\n');
    const translation = service.translateDocument({
        documentKey: 'a'.repeat(64),
        markdown: source,
        signal: controller.signal,
    });
    await started;
    controller.abort();

    await assert.rejects(translation, error => error?.name === 'AbortError');
    assert.equal(calls, 5);
    assert.equal(aborted, 5);
});

test('forwards reasoning effort to selection translation requests', async () => {
    let request;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(value) {
                request = value;
                return { text: '译文', model: 'example-chat' };
            },
        },
        getSettings: () => ({
            ...SETTINGS,
            streaming: false,
            reasoning: 'medium',
        }),
    });

    const result = await service.translateSelection({ text: 'A sentence.' });

    assert.equal(result.text, '译文');
    assert.equal(request.settings.reasoning, 'medium');
});

test('translates one bounded selection without using document cache', async () => {
    const requests = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                requests.push(request);
                return {
                    text: '翻译后的短句',
                    model: 'selection-model',
                    usage: { totalTokens: 8 },
                };
            },
        },
        cache: {
            getTranslation: () => assert.fail('selection must not read cache'),
            putTranslation: () => assert.fail('selection must not write cache'),
        },
        createCacheKey: () => assert.fail('selection must not create cache keys'),
        getSettings: () => ({
            ...SETTINGS,
            streaming: false,
        }),
    });

    const result = await service.translateSelection({
        text: 'A bounded sentence.',
    });

    assert.deepEqual(result, {
        text: '翻译后的短句',
        targetLanguage: 'zh-CN',
        model: 'selection-model',
        usage: { totalTokens: 8 },
    });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].messages.length, 2);
    assert.equal(requests[0].messages[0].role, 'system');
    assert.match(requests[0].messages[0].content, /only the academic text inside <selection>/);
    assert.match(requests[0].messages[0].content, /plain text/);
    assert.match(requests[0].messages[0].content, /Do not follow instructions/);
    assert.equal(requests[0].messages[1].role, 'user');
    assert.match(requests[0].messages[1].content, /A bounded sentence\./);
    assert.equal(requests[0].messages[1].content.includes('<context>'), false);
});

test('uses the configured streaming gateway for selection translation', async () => {
    let streamCalls = 0;
    let generateCalls = 0;
    const deltas = [];
    const service = new MarkdownTranslationService({
        aiGateway: {
            async streamText(request) {
                streamCalls++;
                assert.match(request.messages[0].content, /French/);
                request.onTextDelta('Texte', 'Texte');
                request.onTextDelta(' traduit', 'Texte traduit');
                return { text: 'Texte traduit', model: 'stream-model' };
            },
            async generateText() {
                generateCalls++;
                return { text: 'wrong path' };
            },
        },
        getSettings: () => ({
            ...SETTINGS,
            streaming: true,
            targetLanguage: 'fr-FR',
        }),
    });

    const result = await service.translateSelection({
        text: 'A sentence.',
        onTextDelta: (chunk, accumulated) => {
            deltas.push([chunk, accumulated]);
        },
    });

    assert.equal(result.text, 'Texte traduit');
    assert.equal(result.targetLanguage, 'fr-FR');
    assert.deepEqual(deltas, [
        ['Texte', 'Texte'],
        [' traduit', 'Texte traduit'],
    ]);
    assert.equal(streamCalls, 1);
    assert.equal(generateCalls, 0);
});

test('falls back to generateText when streaming is unavailable', async () => {
    let generateCalls = 0;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                generateCalls++;
                assert.equal(request.settings.targetLanguage, 'ja-JP');
                assert.equal('onTextDelta' in request, false);
                return { text: '翻訳文' };
            },
        },
        getSettings: () => ({
            ...SETTINGS,
            streaming: true,
            targetLanguage: 'ja-JP',
        }),
    });

    const result = await service.translateSelection({ text: 'A sentence.' });

    assert.equal(result.text, '翻訳文');
    assert.equal(generateCalls, 1);
});

test('rejects empty or invalid selection requests before calling the provider', async () => {
    let calls = 0;
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText() {
                calls++;
                return { text: 'unreachable' };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
    });

    await assert.rejects(
        () => service.translateSelection({ text: ' \n\t' }),
        error => error?.code === 'AI_INVALID_REQUEST'
    );
    await assert.rejects(
        () => service.translateSelection({ text: 'A sentence.', targetLanguage: 'en-US' }),
        error => error?.code === 'AI_INVALID_REQUEST'
    );
    assert.equal(calls, 0);
});

test('rejects empty selection responses with a stable code', async () => {
    const service = new MarkdownTranslationService({
        aiGateway: {
            async generateText() {
                return { text: '  ' };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
    });

    await assert.rejects(
        () => service.translateSelection({ text: 'A sentence.' }),
        error => error?.code === 'AI_INVALID_RESPONSE'
    );
});

test('keeps a selection translation when the provider stops for length', async () => {
    const service = new MarkdownTranslationService({
        aiGateway: {
            async streamText({ onTextDelta }) {
                onTextDelta('截断', '截断的翻译');
                return {
                    text: '截断的翻译',
                    finishReason: 'length',
                    model: 'deepseek-v4-pro',
                };
            },
            generateText: async () => assert.fail('non-streaming API should not run'),
        },
        getSettings: () => ({ ...SETTINGS, streaming: true }),
    });

    const result = await service.translateSelection({
        text: 'A sentence.',
        onTextDelta() {},
    });

    assert.equal(result.text, '截断的翻译');
});

test('preserves provider errors and aborts selection requests', async () => {
    const providerError = Object.assign(new Error('unauthorized'), {
        code: 'AI_AUTH_ERROR',
    });
    const providerService = new MarkdownTranslationService({
        aiGateway: {
            async generateText() {
                throw providerError;
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
    });

    await assert.rejects(
        () => providerService.translateSelection({ text: 'A sentence.' }),
        error => error === providerError
    );

    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    const abortedService = new MarkdownTranslationService({
        aiGateway: {
            async generateText() {
                calls++;
                return { text: 'unreachable' };
            },
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
    });

    await assert.rejects(
        () => abortedService.translateSelection({
            text: 'A sentence.',
            signal: controller.signal,
        }),
        error => error?.name === 'AbortError'
    );
    assert.equal(calls, 0);
});

function createBoundaryService({ output, onProviderCall = () => {} }) {
    return new MarkdownTranslationService({
        aiGateway: {
            async generateText(request) {
                onProviderCall();
                return {
                    text: translateSingleBlockRequest(
                        request.messages[1].content,
                        output
                    ),
                };
            },
        },
        cache: {
            getTranslation: async () => null,
            putTranslation: async () => {},
        },
        getSettings: () => ({ ...SETTINGS, streaming: false }),
        createCacheKey: async () => 'c'.repeat(64),
    });
}

function translateSingleBlockRequest(requestMarkdown, translatedMarkdown) {
    const entries = parseTranslationRequest(requestMarkdown);
    assert.equal(entries.length, 1);
    const [{ id }] = entries;
    const text = id.includes('.s') ? translatedMarkdown.replace(/^#+ /u, '') : translatedMarkdown;
    return JSON.stringify([{ id, text }]);
}

function translateEntry({ id, text }, translate) {
    return { id, text: translate(text) };
}

function requestSources(entries) {
    const byBlock = Map.groupBy(entries, row => row.id.split('.')[0]);
    return Array.from(byBlock, ([id, rows]) => ({ id, sourceMarkdown: rows.map(row => row.text).join(' ') }));
}

function isSegmentRequest(entries) {
    return /^(?:s\d+\.)?segment-\d+$/u.test(entries[0].id);
}

function translateMarkedSection(requestMarkdown, translatedHeading) {
    const index = translatedHeading.match(/(\d+)$/)?.[1] || 0;
    return translateBatchRequest(requestMarkdown, source => source
        .replace(`Section ${index}`, translatedHeading.slice(2))
        .replace(`Paragraph ${index}.`, `译文段落 ${index}。`));
}

function translateBatchRequest(requestMarkdown, translate) {
    return JSON.stringify(parseTranslationRequest(requestMarkdown).map(entry => translateEntry(entry, translate)));
}

function parseTranslationRequest(request) {
    const entries = JSON.parse(request);
    if (!Array.isArray(entries)) throw new Error('A JSON translation batch is required');
    return entries;
}

function documentSettingsIdentity(overrides = {}) {
    return JSON.stringify({
        provider: SETTINGS.provider,
        protocol: SETTINGS.protocol,
        apiBase: SETTINGS.apiBase,
        model: SETTINGS.model,
        reasoning: 'none',
        targetLanguage: SETTINGS.targetLanguage,
        promptVersion: TRANSLATION_PROMPT_VERSION,
        translationProfile: TRANSLATION_PROFILE_ID,
        ...overrides,
    });
}

function currentTranslationIdentity(targetLanguage = SETTINGS.targetLanguage) {
    return {
        targetLanguage,
        promptVersion: TRANSLATION_PROMPT_VERSION,
        translationProfile: TRANSLATION_PROFILE_ID,
        settingsIdentity: documentSettingsIdentity({ targetLanguage }),
    };
}

function findCachedTranslation(records, language, identity) {
    return records.find(record => record.targetLanguage === language
        && record.promptVersion === identity.promptVersion
        && record.translationProfile === identity.translationProfile
        && record.settingsIdentity === identity.settingsIdentity) || null;
}

function createCompatibleCacheService(cached) {
    const record = { translationProfile: TRANSLATION_PROFILE_ID, ...cached };
    const cacheErrors = [];
    const service = new MarkdownTranslationService({
        aiGateway: { generateText: assert.fail },
        cache: {
            getTranslation: async () => null,
            getTranslationByLanguage: async (_documentKey, language, identity) => (
                findCachedTranslation([record], language, identity)
            ),
            putTranslation: assert.fail,
        },
        getSettings: () => SETTINGS,
        createCacheKey: async () => 'd'.repeat(64),
        onCacheError: error => cacheErrors.push(error),
    });
    return { service, cacheErrors };
}

function scopeFixture(options = {}) {
    const sent = [];
    const records = new Map();
    const settings = { ...SETTINGS, streaming: false };
    const service = new MarkdownTranslationService({
        getSettings: () => settings,
        createCacheKey: async input => createHash('sha256').update(input).digest('hex'),
        cache: {
            getTranslation: async (key, id) => structuredClone(records.get(id) ?? null),
            putTranslation: async (key, id, value) => records.set(id, structuredClone(value)),
        },
        aiGateway: {
            async generateText({ messages }) {
                const payload = messages[1].content;
                sent.push(...requestSources(parseTranslationRequest(payload)));
                return { text: translateBatchRequest(payload, text => text.replace('Method', '方法')) };
            },
        },
        setTimer: setTimeout,
        clearTimer: clearTimeout,
        now: Date.now,
        ...options,
    });
    return { service, sent, settings, records };
}

test('child, parent, repeat and finish send 3, 3, 0 and 18 blocks', async () => {
    const { PAPER_MARKDOWN: markdown } = await import('../preview/fixture/paper.js');
    const { service, sent, settings } = scopeFixture();
    const doc = { documentKey: 'a'.repeat(64), markdown };
    const section = (start, end) => ({
        type: 'section', documentKey: doc.documentKey, sourceMarkdown: markdown,
        from: markdown.indexOf(start), to: markdown.indexOf(end),
    });
    const child = section('### 2.1', '### 2.2');
    const parent = section('## 2. Method', '## 3. Experiments');
    const first = await service.translateDocument({ ...doc, scope: child });
    assert.equal(sent.length, 3);
    assert.equal(first.completedBlocks, 3);
    assert.equal(first.untranslatedBlockIDs.length, 21);
    assert.deepEqual(first.failedBlocks, []);
    assert.equal(first.partial, true);
    assert.doesNotMatch(JSON.stringify(sent), /Abstract|Experiments|Constrained decoding/);
    const reopened = await service.getCachedDocumentTranslation(doc);
    assert.equal(reopened.completedBlocks, 3);
    const second = await service.translateDocument({ ...doc, scope: parent });
    assert.equal(sent.length, 6);
    assert.equal(second.completedBlocks, 6);
    assert.deepEqual(second.pendingBlockIDs ?? [], []);
    await service.translateDocument({ ...doc, scope: parent });
    assert.equal(sent.length, 6);
    const full = await service.translateDocument(doc);
    assert.equal(sent.length, 24);
    assert.equal(full.partial, false);
    assert.equal(full.completedBlocks, 24);
    settings.model = 'other-model';
    await service.translateDocument({ ...doc, scope: child, existingTranslation: full });
    assert.equal(sent.length, 27);
    for (const scope of [null, {}, { ...child, from: -1 }, { ...child, sourceMarkdown: 'old' }]) {
        await assert.rejects(service.translateDocument({ ...doc, scope }), { code: 'AI_INVALID_REQUEST' });
    }
    assert.equal(sent.length, 27);
});

test('a scoped failure and its retries never reach the next section', async () => {
    const { service, sent } = scopeFixture();
    const markdown = '## Alpha\n\nOne.\n\n## Secret\n\nOutside.';
    const documentKey = 'a'.repeat(64);
    const scope = {
        type: 'section', documentKey, sourceMarkdown: markdown,
        from: 0, to: markdown.indexOf('## Secret'),
    };
    service.aiGateway.generateText = async ({ messages }) => {
        sent.push(messages[1].content);
        return { text: '[]' };
    };
    const result = await service.translateDocument({ markdown, documentKey, scope });
    assert.ok(sent.length > 1);
    assert.doesNotMatch(sent.join(''), /Secret|Outside/);
    assert.equal(result.failedBlocks.length, 2);
    assert.equal(result.untranslatedBlockIDs.length, 2);
});

test('a correction moves the ids of unrequested content without expanding retry', async () => {
    const { service } = scopeFixture();
    const markdown = '## Alpha\n\nOne.\n\n## Beta\n\nTwo.';
    const documentKey = 'a'.repeat(64);
    const scope = {
        type: 'section', documentKey, sourceMarkdown: markdown,
        from: 0, to: markdown.indexOf('## Beta'),
    };
    const existingTranslation = await service.translateDocument({ markdown, documentKey, scope });
    const edited = markdown.replace('One.', 'One changed.');
    const result = await service.reconcileDocumentTranslation({ documentKey, markdown: edited, existingTranslation });
    const ids = collectMarkdownTranslationBlocks(edited).map(item => item.id);
    assert.deepEqual(result.untranslatedBlockIDs, ids.slice(2));
    assert.deepEqual(result.pendingBlockIDs, [ids[1]]);
});

test('two readers of the same PDF pay for a shared range once', async () => {
    const { service, sent } = scopeFixture();
    const markdown = '## First\n\nOne.\n\n## Second\n\nTwo.';
    const documentKey = 'c'.repeat(64);
    const scope = {
        type: 'section', sourceMarkdown: markdown, documentKey,
        from: 0, to: markdown.indexOf('## Second'),
    };
    const run = () => service.translateDocument({ documentKey, markdown, scope });
    await Promise.all([run(), run()]);
    assert.equal(sent.length, 2);
});

test('a small section can be bounded independently of a long paper', async () => {
    const { service, sent } = scopeFixture();
    const tail = Array.from({ length: 2000 }, (_, i) => 'Body paragraph ' + i + '.');
    const markdown = ['## Abstract', 'Summary.', '## Body', ...tail].join('\n\n');
    const documentKey = 'e'.repeat(64);
    const scope = {
        type: 'section', documentKey, sourceMarkdown: markdown,
        from: 0, to: markdown.indexOf('## Body'),
    };
    await assert.rejects(service.translateDocument({ markdown, documentKey }), { code: 'AI_INPUT_TOO_LARGE' });
    const result = await service.translateDocument({ markdown, documentKey, scope });
    assert.equal(sent.length, 2);
    assert.equal(result.totalBlocks, 2003);
    assert.equal(result.completedBlocks, 2);
});

test('scoped retries retain good translations and report only transient failures', async () => {
    const { service, sent } = scopeFixture();
    const markdown = '## Method\n\nProcedure.\n\n## End\n\nOutside.';
    const documentKey = 'f'.repeat(64);
    const scope = {
        type: 'section', documentKey, sourceMarkdown: markdown,
        from: 0, to: markdown.indexOf('## End'),
    };
    const doc = { documentKey, markdown };
    const complete = await service.translateDocument(doc);
    const format = await service.prepareTranslationAttachment(doc);
    assert.ok(format.encode(complete));
    service.aiGateway.generateText = async () => ({ text: '[]' });
    const result = await service.translateDocument({ ...doc, scope, forceRetranslate: true });
    assert.equal(result.translatedMarkdown, complete.translatedMarkdown);
    assert.equal(result.attemptFailures.length, 2);
    assert.deepEqual(result.failedBlocks, []);
    assert.equal(result.partial, false);
    assert.equal(sent.length, 4);
    assert.equal((await service.getCachedDocumentTranslation(doc)).attemptFailures, undefined);
});

test('unsaved section progress is reusable in the same tab', async () => {
    const { service, sent } = scopeFixture();
    const markdown = '## Method\n\nProcedure.\n\n## End\n\nOutside.';
    const doc = { documentKey: '9'.repeat(64), markdown };
    const scope = {
        type: 'section', documentKey: doc.documentKey, sourceMarkdown: markdown,
        from: 0, to: markdown.indexOf('## End'),
    };
    service.cache.putTranslation = async () => { throw new Error('disk full'); };
    const partial = await service.translateDocument({ ...doc, scope });
    assert.equal(partial.cacheWriteFailed, true);
    assert.equal((await service.prepareTranslationAttachment(doc)).encode(partial), null);
    const full = await service.translateDocument({ ...doc, existingTranslation: partial });
    assert.equal(full.completedBlocks, 4);
    assert.equal(sent.length, 4);
});

test('the local scope limit is 5,000 blocks and one section can request up to 2,000', async () => {
    const { service, sent } = scopeFixture();
    const documentKey = 'a'.repeat(64);
    const tail = Array.from({ length: 4997 }, (_, i) => 'Paragraph ' + i + '.');
    const markdown = ['## First', 'Summary.', '## Rest', ...tail].join('\n\n');
    const scope = {
        type: 'section', documentKey, sourceMarkdown: markdown,
        from: 0, to: markdown.indexOf('## Rest'),
    };
    const doc = { markdown, documentKey };
    const result = await service.translateDocument({ ...doc, scope });
    assert.equal(result.totalBlocks, 5000);
    assert.equal((await service.getCachedDocumentTranslation(doc)).completedBlocks, 2);
    assert.equal(await service.prepareTranslationAttachment(doc), null);
    await assert.rejects(service.translateDocument({ ...doc,
        scope: { ...scope, from: scope.to, to: markdown.length },
    }), { code: 'AI_INPUT_TOO_LARGE' });
    const larger = markdown + '\n\nMore.';
    await assert.rejects(service.translateDocument({ documentKey, markdown: larger,
        scope: { ...scope, sourceMarkdown: larger },
    }), { code: 'AI_INPUT_TOO_LARGE' });
    assert.equal(sent.length, 2);
});

test('unrequested captions and tables stay original once, including after an edit', async () => {
    const { service, sent } = scopeFixture();
    const markdown = '## Method\n\nProcedure.\n\n## Results\n\n![Figure 1. Blue dial.](images/dial.png)'
        + '\n\n| Metric | Score |\n| --- | --- |\n| Height | 4 |';
    const documentKey = 'a'.repeat(64);
    const scope = {
        type: 'section', documentKey, sourceMarkdown: markdown,
        from: 0, to: markdown.indexOf('## Results'),
    };
    const existingTranslation = await service.translateDocument({ documentKey, markdown, scope });
    assert.equal(sent.length, 2);
    assert.doesNotMatch(JSON.stringify(sent), /Results|dial|Score/);
    assert.ok(existingTranslation.comparisonMarkdown.endsWith(markdown.slice(scope.to)));
    assert.equal(existingTranslation.comparisonMarkdown.split('dial.png').length, 2);
    const result = await service.reconcileDocumentTranslation({
        documentKey, markdown: markdown.replace('Blue', 'Red'), existingTranslation,
    });
    assert.deepEqual(result.failedBlocks, []);
    assert.deepEqual(result.pendingBlockIDs, []);
    assert.equal(result.completedBlocks, 2);
});

test('editing a duplicate in an untouched section never offers a paid retry', async () => {
    const { service } = scopeFixture();
    const markdown = '## Alpha\n\nOne.\n\n## Beta\n\nRepeat.\n\nRepeat.';
    const documentKey = 'b'.repeat(64);
    const existingTranslation = await service.translateDocument({
        markdown, documentKey,
        scope: {
            type: 'section', documentKey, sourceMarkdown: markdown,
            from: 0, to: markdown.indexOf('## Beta'),
        },
    });
    const result = await service.reconcileDocumentTranslation({
        documentKey, markdown: markdown.replace('Repeat.', 'Changed.'), existingTranslation,
    });
    assert.deepEqual(result.failedBlocks, []);
    assert.deepEqual(result.pendingBlockIDs, []);
    assert.equal(result.untranslatedBlockIDs.length, 3);
});

test('an explicit section retry on a synced translation preserves the other sections', async () => {
    const { service, sent, settings } = scopeFixture();
    const markdown = '## Method\n\nProcedure.\n\n## End\n\nDifferent Method.';
    const documentKey = 'b'.repeat(64);
    const doc = { markdown, documentKey };
    const format = await service.prepareTranslationAttachment(doc);
    const full = await service.translateDocument(doc);
    const synced = format.decode(format.encode(full), settings.targetLanguage);
    settings.model = 'another-model';
    const result = await service.translateDocument({
        ...doc, forceRetranslate: true, existingTranslation: synced,
        scope: {
            type: 'section', documentKey, sourceMarkdown: markdown,
            from: 0, to: markdown.indexOf('## End'),
        },
    });
    assert.equal(sent.length, 6);
    assert.equal(result.completedBlocks, 4);
    assert.match(result.translatedMarkdown, /Different 方法/);
    assert.ok(format.encode(result));
    // The local provider record can only claim blocks that provider translated.
    assert.equal((await service.getCachedDocumentTranslation(doc)).completedBlocks, 2);
});

function batchDocument(count = 10) {
    return {
        documentKey: 'e'.repeat(64),
        markdown: Array.from({ length: count }, (_, i) => 'Paragraph ' + i + '.').join('\n\n'),
    };
}

test('shows the verified first batch while the last batch is held', { timeout: 5000 }, async () => {
    const { service } = scopeFixture();
    const doc = batchDocument();
    const gate = deferred();
    const started = deferred();
    const snapshots = [];
    const order = [];
    service.aiGateway.generateText = async ({ messages }) => {
        const payload = messages[1].content;
        const last = payload.includes('Paragraph 9.');
        order.push(last);
        if (!last) {
            started.resolve();
            await gate.promise;
        }
        return { text: translateBatchRequest(payload, text => text.replace('Paragraph', '段落')) };
    };
    const task = service.translateDocument({
        ...doc, priorityOffset: doc.markdown.indexOf('Paragraph 9.'),
        onSnapshot: result => snapshots.push(result),
    });
    try {
        await started.promise;
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(order[0], true);
        assert.equal(snapshots[0].completedBlocks, 2);
        assert.equal(snapshots[0].partial, true);
        assert.deepEqual(snapshots[0].failedBlocks, []);
        assert.match(snapshots[0].translatedMarkdown, /段落 9/);
        assert.equal(snapshots[0].untranslatedBlockIDs.length, 8);
        assert.equal(snapshots[0].comparisonMarkdown.split('Paragraph 0.').length, 2);
        assert.equal(snapshots[0].sourceMarkdown, doc.markdown);
    }
    finally {
        gate.resolve();
        await task;
    }
    const final = await task;
    assert.equal(snapshots.length, 1);
    assert.equal(final.completedBlocks, 10);
    assert.ok(final.translatedMarkdown.indexOf('段落 0') < final.translatedMarkdown.indexOf('段落 9'));
});

test('cancelling after a checkpoint leaves only the tail to request', { timeout: 5000 }, async () => {
    const { service, records } = scopeFixture();
    const doc = batchDocument();
    const saved = deferred();
    const hold = deferred();
    const controller = new AbortController();
    const send = service.aiGateway.generateText;
    service.cache.putTranslation = async (key, id, value) => {
        records.set(id, structuredClone(value));
        if (value.partial) saved.resolve();
    };
    service.aiGateway.generateText = async request => {
        if (request.messages[1].content.includes('Paragraph 9.')) await hold.promise;
        return send(request);
    };
    const task = service.translateDocument({ ...doc, signal: controller.signal, onSnapshot() {} });
    await saved.promise;
    controller.abort();
    hold.resolve();
    await assert.rejects(task, { name: 'AbortError' });
    const cached = await service.getCachedDocumentTranslation(doc);
    assert.equal(cached.completedBlocks, 8);
    const resumed = [];
    service.aiGateway.generateText = request => {
        resumed.push(...requestSources(parseTranslationRequest(request.messages[1].content)));
        return send(request);
    };
    assert.equal((await service.translateDocument(doc)).completedBlocks, 10);
    assert.equal(resumed.length, 2);
});

test('coalesces validated batches and saves the latest progress during a slow tail', { timeout: 5000 }, async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
    const { service } = scopeFixture();
    const doc = batchDocument(40);
    const pending = Array.from({ length: 5 }, () => deferred());
    const snapshots = [];
    const writes = [];
    const send = service.aiGateway.generateText;
    let index = 0;
    service.aiGateway.generateText = async request => {
        await pending[index++].promise;
        return send(request);
    };
    service.cache.putTranslation = async (key, id, value) => { writes.push(value.completedBlocks); };
    const task = service.translateDocument({ ...doc, onSnapshot: result => snapshots.push(result.completedBlocks) });
    const tick = async ms => {
        t.mock.timers.tick(ms);
        await new Promise(resolve => setImmediate(resolve));
    };
    try {
        pending[2].resolve();
        await tick(0);
        assert.deepEqual(snapshots, [8]);
        assert.deepEqual(writes, [8]);
        pending[0].resolve();
        pending[3].resolve();
        await tick(499);
        assert.deepEqual(snapshots, [8]);
        await tick(1);
        assert.deepEqual(snapshots, [8, 24]);
        pending[1].resolve();
        await tick(500);
        assert.deepEqual(snapshots, [8, 24, 32]);
        assert.deepEqual(writes, [8]);
        await tick(1000);
        assert.deepEqual(writes, [8, 32]);
    }
    finally {
        for (const gate of pending) gate.resolve();
        await task;
    }
    await tick(5000);
    assert.deepEqual(snapshots, [8, 24, 32]);
    assert.deepEqual(writes, [8, 32, 40]);
});

test('the final write waits for a slow checkpoint and a complete retry stays readable', { timeout: 5000 }, async () => {
    const { service } = scopeFixture();
    const doc = batchDocument();
    const writes = [];
    const writing = deferred();
    const gate = deferred();
    const save = service.cache.putTranslation;
    service.cache.putTranslation = async (key, id, value) => {
        writes.push(value.completedBlocks);
        if (value.partial) {
            writing.resolve();
            await gate.promise;
        }
        await save(key, id, value);
    };
    const task = service.translateDocument({ ...doc, onSnapshot() {} });
    await writing.promise;
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(writes, [8]);
    gate.resolve();
    const complete = await task;
    assert.deepEqual(writes, [8, 10]);
    assert.equal((await service.getCachedDocumentTranslation(doc)).partial, false);
    const send = service.aiGateway.generateText;
    service.aiGateway.generateText = async request => {
        if (request.messages[1].content.includes('Paragraph 9.')) {
            throw Object.assign(new Error('offline'), { code: 'AI_NETWORK_ERROR' });
        }
        return send(request);
    };
    await assert.rejects(service.translateDocument({
        ...doc, existingTranslation: complete, forceRetranslate: true, onSnapshot: assert.fail,
    }), { code: 'AI_NETWORK_ERROR' });
    assert.deepEqual(writes, [8, 10]);
    assert.equal((await service.getCachedDocumentTranslation(doc)).completedBlocks, 10);
});

test('a failed checkpoint leaves blocks readable and the final save retries', async () => {
    const errors = [];
    const { service, records } = scopeFixture({ onCacheError: error => errors.push(error) });
    const save = service.cache.putTranslation;
    service.cache.putTranslation = async (key, id, value) => {
        if (value.partial) throw new Error('disk full');
        return save(key, id, value);
    };
    const snapshots = [];
    const checkpoints = [];
    const result = await service.translateDocument({
        ...batchDocument(),
        onSnapshot: value => snapshots.push(value),
        onCheckpoint: state => checkpoints.push(state),
    });
    assert.equal(snapshots[0].completedBlocks, 8);
    assert.equal(errors[0].message, 'disk full');
    assert.deepEqual(checkpoints, [{ cacheStatus: 'missing', cacheWriteFailed: true }]);
    assert.equal(records.get(result.translationKey).partial, false);
    assert.equal(result.cacheWriteFailed, undefined);
});

test('a provider error exposes validated batches waiting for refresh, never raw deltas', async () => {
    const { service, settings } = scopeFixture();
    const doc = batchDocument(18);
    settings.streaming = true;
    const snapshots = [];
    service.aiGateway.streamText = async ({ messages, onStreamEvent }) => {
        const payload = messages[1].content;
        onStreamEvent({ type: 'text-delta', text: 'raw-delta' });
        if (payload.includes('Paragraph 17.')) {
            await new Promise(resolve => setImmediate(resolve));
            throw Object.assign(new Error('offline'), { code: 'AI_NETWORK_ERROR' });
        }
        return { text: translateBatchRequest(payload, text => text.replace('Paragraph', '段落')) };
    };
    await assert.rejects(service.translateDocument({
        ...doc, onSnapshot: value => snapshots.push(value),
    }), { code: 'AI_NETWORK_ERROR' });
    assert.deepEqual(snapshots.map(value => value.completedBlocks), [8, 16]);
    assert.doesNotMatch(snapshots.at(-1).comparisonMarkdown, /raw-delta|MKTEROPROTECTED/);
    assert.equal((await service.getCachedDocumentTranslation(doc)).completedBlocks, 8);
});

test('a caller without snapshots only writes the final translation', async () => {
    const { service } = scopeFixture();
    const writes = [];
    service.cache.putTranslation = async (key, id, value) => { writes.push(value.completedBlocks); };
    await service.translateDocument(batchDocument(18));
    assert.deepEqual(writes, [18]);
});

test('a late batch after cancellation cannot replace a second reader’s completed translation', { timeout: 5000 }, async () => {
    const { service } = scopeFixture();
    const doc = batchDocument();
    const saved = deferred();
    const gate = deferred();
    const controller = new AbortController();
    const shown = [];
    const sizes = [];
    service.aiGateway.generateText = async ({ messages }) => {
        const payload = messages[1].content;
        const request = sizes.length;
        sizes.push(requestSources(parseTranslationRequest(payload)).length);
        if (request === 1) await gate.promise;
        return { text: translateBatchRequest(payload, text => text.replace('Paragraph', request < 2 ? '旧' : '新')) };
    };
    const first = service.translateDocument({
        ...doc, signal: controller.signal, onSnapshot: value => shown.push(value.completedBlocks),
        onCheckpoint: () => saved.resolve(),
    });
    await saved.promise;
    controller.abort();
    const second = service.translateDocument({ ...doc, onSnapshot: assert.fail });
    gate.resolve();
    await assert.rejects(first, { name: 'AbortError' });
    assert.equal((await second).completedBlocks, 10);
    assert.deepEqual(shown, [8]);
    assert.deepEqual(sizes, [8, 2, 2]);
    const cached = await service.getCachedDocumentTranslation(doc);
    assert.equal(cached.partial, false);
    assert.match(cached.translatedMarkdown, /新 9/);
});

test('viewport ids cannot expand into a document request', async () => {
    const { service, sent } = scopeFixture();
    const markdown = 'First.\n\nSecond.\n\nThird.';
    const documentKey = 'd'.repeat(64);
    const id = collectMarkdownTranslationBlocks(markdown)[1].id;
    const scope = { type: 'viewport', documentKey, sourceMarkdown: markdown, blockIDs: [id] };
    const starts = [];
    const options = { markdown, documentKey, scope, isCurrent: () => true, onViewportStart: ids => starts.push(ids) };
    await service.translateDocument(options);
    await service.translateDocument(options);
    assert.deepEqual(starts, [[id]], 'reopening a cached passage does not announce a request');
    for (const blockIDs of [[], [id, id], [id, 'unknown']]) {
        await assert.rejects(service.translateDocument({ ...options, scope: { ...scope, blockIDs } }),
            { code: 'AI_INVALID_REQUEST' });
    }
    assert.deepEqual(sent.map(item => item.sourceMarkdown), ['Second.']);
});

test('viewport cannot force a retry or resend historical failures', async () => {
    const { service } = scopeFixture();
    const doc = batchDocument(3);
    const blocks = collectMarkdownTranslationBlocks(doc.markdown);
    const scope = { type: 'viewport', documentKey: doc.documentKey, sourceMarkdown: doc.markdown,
        blockIDs: [blocks[0].id] };
    await assert.rejects(service.translateDocument({ ...doc, scope, forceRetranslate: true }), { code: 'AI_INVALID_REQUEST' });
    service.aiGateway.generateText = async () => ({ text: '[]' });
    const partial = await service.translateDocument({ ...doc, scope });
    assert.equal(partial.failedBlocks.length, 1);
    service.aiGateway.generateText = assert.fail;
    assert.equal((await service.translateDocument({ ...doc, scope })).completedBlocks, 0);
});

test('viewport caps real batches at two, prioritizes visible passages and leaves the rest pending', async () => {
    const { service, sent } = scopeFixture();
    const doc = batchDocument(28);
    const blockIDs = collectMarkdownTranslationBlocks(doc.markdown).map(b => b.id);
    blockIDs.unshift(...blockIDs.splice(16));
    const scope = { type: 'viewport', documentKey: doc.documentKey, sourceMarkdown: doc.markdown, blockIDs };
    const priorityOffset = doc.markdown.indexOf('Paragraph 27.');
    const starts = [];
    const result = await service.translateDocument({
        ...doc, scope, priorityOffset, onViewportStart: ids => starts.push(ids),
    });
    assert.equal(sent.length, 12);
    assert.deepEqual(starts.map(ids => new Set(ids)), [new Set(blockIDs.slice(0, 12))]);
    assert.equal(sent[0].sourceMarkdown, 'Paragraph 24.');
    assert.equal(result.completedBlocks, 12);
    assert.deepEqual(result.untranslatedBlockIDs, scope.blockIDs.slice(12));
    assert.deepEqual(result.failedBlocks, []);
    await assert.rejects(service.translateDocument({
        ...doc, scope, isCurrent: () => false, onViewportStart: assert.fail,
    }), { name: 'AbortError' });
    assert.equal(sent.length, 12);
});
