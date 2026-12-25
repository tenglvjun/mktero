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
import { MarkdownCache } from '../src/cache/markdown-cache.js';
import { CONVERSION_PROGRESS } from '../src/core/conversion-progress.js';
import {
    createTaskDataID,
    MinerUConversion,
} from '../src/mineru/mineru-conversion.js';
import { MinerUPendingTaskStore } from '../src/mineru/pending-task-store.js';
import {
    MINERU_COMPATIBLE_CACHE_PROFILE_IDS,
    MINERU_DOCUMENT_IR_V15_FIGURE_V20_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V16_FIGURE_V21_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V17_FIGURE_V22_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V18_FIGURE_V23_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V31_FIGURE_V30_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V30_FIGURE_V30_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V32_FIGURE_V30_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V29_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V28_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V27_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V26_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V25_FIGURE_V28_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V24_FIGURE_V27_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V23_FIGURE_V27_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V22_FIGURE_V27_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V21_FIGURE_V26_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V20_FIGURE_V25_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V19_FIGURE_V24_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V14_FIGURE_V20_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V13_FIGURE_V19_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V13_FIGURE_V20_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V12_FIGURE_V19_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V12_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V11_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V10_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V8_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V9_PARSER_PROFILE_ID,
    MINERU_FIGURE_REGION_V17_PARSER_PROFILE_ID,
    MINERU_PARSER_PROFILE_ID,
    MINERU_PREVIOUS_PARSER_PROFILE_IDS,
    MINERU_REQUEST_PROFILE_ID,
} from '../src/mineru/parser-profile.js';
import {
    MISTRAL_COMPATIBLE_CACHE_PROFILE_IDS,
    MISTRAL_FIGURE_REGION_V20_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V21_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V22_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V23_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V28_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V29_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V30_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V27_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V26_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V25_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V24_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V19_PARSER_PROFILE_ID,
    MISTRAL_PARSER_PROFILE_ID,
    MISTRAL_PREVIOUS_PARSER_PROFILE_IDS,
} from '../src/mistral/parser-profile.js';

const CONVERSION_KEY = 'a'.repeat(64);

test('creates MinerU task data IDs with a secure UUID', () => {
    const dataID = createTaskDataID({
        randomUUID: () => '12345678-1234-4321-8765-123456789abc',
    });

    assert.equal(dataID, 'mktero-12345678-1234-4321-8765-123456789abc');
});

test('creates MinerU task data IDs with secure random bytes as a fallback', () => {
    const dataID = createTaskDataID({
        getRandomValues(bytes) {
            bytes.set(Array.from({ length: 16 }, (_, index) => index));
            return bytes;
        },
    });

    assert.equal(dataID, 'mktero-000102030405060708090a0b0c0d0e0f');
});

test('rejects MinerU task creation without a secure random source', () => {
    assert.throws(
        () => createTaskDataID({}),
        /Secure random number generation is unavailable/
    );
});

test('marks progress while collecting a resumed MinerU task', async () => {
    const progress = [];
    const conversion = new MinerUConversion({
        client: {
            async submit() {
                throw new Error('the PDF must not be uploaded again');
            },
            async collect({ onProgress }) {
                onProgress(42);
                return { markdown: '# Resumed result' };
            },
        },
        pendingTasks: createMemoryPendingTasks({
            batchID: 'batch-resumed',
            dataID: 'mktero-task-resumed',
            uploadedAt: 1_700_000_000_000,
        }),
        now: () => 1_700_000_000_001,
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        onProgress: (value, state) => progress.push([value, state]),
    });

    assert.equal(result.origin, 'resumed');
    assert.deepEqual(progress, [
        [CONVERSION_PROGRESS.PARSING, { resumingTask: true }],
        [42, { resumingTask: true }],
        [100, { resumingTask: true }],
    ]);
});

test('resumes a pending cached figure restoration without re-uploading', async () => {
    const puts = [];
    const resolvedDocument = { markdown: '# Final', assets: [], sourceMap: [] };
    const conversion = new MinerUConversion({
        client: {
            async submit() { throw new Error('must not upload'); },
            async collect() { throw new Error('must not collect'); },
        },
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            async get() {
                return {
                    markdown: '# Provisional', assets: [], sourceMap: [],
                    figureRestoration: { status: 'pending' },
                    restorationInput: { marker: true },
                };
            },
            async put(key, result, options) { puts.push({ key, result, options }); },
        },
        restoreCachedInput: async (input, context) => {
            assert.equal(input.marker, true);
            assert.equal(context.fileData.byteLength, 1);
            return resolvedDocument;
        },
        recoverFigures: async result => result,
        now: () => 1_700_000_000_000,
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });

    assert.equal(result.origin, 'cache');
    assert.equal(result.result.markdown, '# Final');
    assert.equal(puts.length, 1);
    assert.equal(puts[0].result.markdown, '# Final');
    assert.equal('figureRestoration' in (puts[0].options || {}), false);
});

test('uses the progressive result preparer and streams its events', async () => {
    const events = [];
    const jobs = [];
    let progressiveContext = null;
    const conversion = new MinerUConversion({
        onJob: job => jobs.push(job),
        client: {
            async submit() {
                return { batchID: 'batch-progressive', dataID: 'mktero-progressive', fileName: 'paper.pdf' };
            },
            async collect() {
                return { markdown: '# Raw result' };
            },
        },
        pendingTasks: createMemoryPendingTasks(),
        prepareResult: async () => {
            throw new Error('the synchronous preparer must not run in progressive mode');
        },
        progressiveResult: async (raw, context) => {
            progressiveContext = context;
            context.onEvent?.({ type: 'document', document: { markdown: '# Provisional' } });
            return { markdown: '# Final' };
        },
        createDataID: () => 'mktero-progressive',
        now: () => 1_700_000_000_000,
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        onProgressiveFigures: event => events.push(event),
    });

    assert.equal(progressiveContext.fileData.byteLength, 1);
    assert.deepEqual(events, [{ type: 'document', document: { markdown: '# Provisional' }, cacheKey: CONVERSION_KEY }]);
    assert.equal(result.origin, 'fresh');
    assert.deepEqual(jobs, [{
        provider: 'mineru',
        id: 'batch-progressive',
        status: 'submitted',
    }]);
});

test('resumes an uploaded MinerU task across conversion instances', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-conversion-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const storeOptions = {
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join },
        now: () => 1_700_000_000_000,
    };
    let markCollectStarted;
    const collectStarted = new Promise(resolve => { markCollectStarted = resolve; });
    const firstController = new AbortController();
    const first = new MinerUConversion({
        client: {
            async submit(options) {
                assert.equal(options.dataID, 'mktero-task-1');
                return {
                    batchID: 'batch-1',
                    dataID: options.dataID,
                    fileName: options.fileName,
                };
            },
            async collect({ signal }) {
                markCollectStarted();
                return new Promise((resolve, reject) => {
                    signal.addEventListener('abort', () => reject(signal.reason), {
                        once: true,
                    });
                });
            },
        },
        pendingTasks: new MinerUPendingTaskStore(storeOptions),
        createDataID: () => 'mktero-task-1',
        now: () => 1_700_000_000_000,
    }).convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1, 2, 3]),
        signal: firstController.signal,
    });
    await collectStarted;
    firstController.abort();
    await assert.rejects(first, error => error.name === 'AbortError');

    let submitted = false;
    const second = new MinerUConversion({
        client: {
            async submit() {
                submitted = true;
                throw new Error('the PDF must not be uploaded again');
            },
            async collect({ task }) {
                assert.equal(task.batchID, 'batch-1');
                assert.equal(task.dataID, 'mktero-task-1');
                return { markdown: '# Recovered result' };
            },
        },
        pendingTasks: new MinerUPendingTaskStore(storeOptions),
        createDataID: () => 'mktero-task-2',
        now: () => 1_700_000_000_001,
    });

    const result = await second.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1, 2, 3]),
    });

    assert.equal(submitted, false);
    assert.equal(result.origin, 'resumed');
    assert.equal(result.result.markdown, '# Recovered result');
    assert.equal(
        await new MinerUPendingTaskStore(storeOptions).get(CONVERSION_KEY),
        null
    );
});

test('shares one uploaded task without sharing caller cancellation', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-conversion-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    let submissions = 0;
    let collections = 0;
    let markFirstCollectStarted;
    let markSecondCollectStarted;
    const firstCollectStarted = new Promise(resolve => {
        markFirstCollectStarted = resolve;
    });
    const secondCollectStarted = new Promise(resolve => {
        markSecondCollectStarted = resolve;
    });
    const conversion = new MinerUConversion({
        client: {
            async submit({ dataID }) {
                submissions++;
                return { batchID: 'batch-shared', dataID };
            },
            async collect({ signal }) {
                collections++;
                if (collections === 1) {
                    markFirstCollectStarted();
                    return new Promise((resolve, reject) => {
                        signal.addEventListener('abort', () => reject(signal.reason), {
                            once: true,
                        });
                    });
                }
                markSecondCollectStarted();
                return { markdown: '# Shared result' };
            },
        },
        pendingTasks: new MinerUPendingTaskStore({
            rootPath,
            ioUtils: createNodeIOUtils(),
            pathUtils: { join: path.join },
            now: () => 1_700_000_000_000,
        }),
        createDataID: () => 'mktero-task-shared',
        now: () => 1_700_000_000_000,
    });
    const firstController = new AbortController();
    const first = conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'first.pdf',
        fileData: new Uint8Array([1]),
        signal: firstController.signal,
    });
    await firstCollectStarted;
    const second = conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'second.pdf',
        fileData: new Uint8Array([1]),
        signal: new AbortController().signal,
    });
    await secondCollectStarted;
    firstController.abort();

    await assert.rejects(first, error => error.name === 'AbortError');
    assert.equal((await second).result.markdown, '# Shared result');
    assert.equal(submissions, 1);
});

test('shares the in-memory task when persistence writing fails', async () => {
    let submissions = 0;
    let collections = 0;
    let markFirstCollectStarted;
    let releaseFirstCollect;
    const firstCollectStarted = new Promise(resolve => {
        markFirstCollectStarted = resolve;
    });
    const reported = [];
    const conversion = new MinerUConversion({
        client: {
            async submit({ dataID }) {
                submissions++;
                return { batchID: 'batch-memory', dataID };
            },
            async collect() {
                collections++;
                if (collections === 1) {
                    markFirstCollectStarted();
                    return new Promise(resolve => { releaseFirstCollect = resolve; });
                }
                return { markdown: '# Shared in-memory result' };
            },
        },
        pendingTasks: {
            get: async () => null,
            put: async () => { throw new Error('storage unavailable'); },
            delete: async () => false,
        },
        createDataID: () => 'mktero-task-memory',
        onError: error => reported.push(error),
    });
    const first = conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'first.pdf',
        fileData: new Uint8Array([1]),
    });
    await firstCollectStarted;

    const second = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'second.pdf',
        fileData: new Uint8Array([1]),
    });
    releaseFirstCollect({ markdown: '# First result' });
    await first;

    assert.equal(second.result.markdown, '# Shared in-memory result');
    assert.equal(submissions, 1);
    assert.ok(reported.some(error => error.message === 'storage unavailable'));
});

test('does not let an older task overwrite a forced refresh result', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-conversion-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const ioUtils = createNodeIOUtils();
    const pathUtils = {
        join: path.join,
        filename: path.basename,
        parent: path.dirname,
    };
    let submissions = 0;
    let releaseOldResult;
    let markOldCollectStarted;
    const oldCollectStarted = new Promise(resolve => {
        markOldCollectStarted = resolve;
    });
    const conversion = new MinerUConversion({
        client: {
            async submit({ dataID }) {
                submissions++;
                return {
                    batchID: submissions === 1 ? 'batch-old' : 'batch-new',
                    dataID,
                };
            },
            async collect({ task }) {
                if (task.batchID === 'batch-old') {
                    markOldCollectStarted();
                    return new Promise(resolve => { releaseOldResult = resolve; });
                }
                return { markdown: '# New result' };
            },
        },
        pendingTasks: new MinerUPendingTaskStore({
            rootPath: path.join(rootPath, 'pending'),
            ioUtils,
            pathUtils,
            now: () => 1_700_000_000_000,
        }),
        cache: new MarkdownCache({
            rootPath: path.join(rootPath, 'cache'),
            ioUtils,
            pathUtils,
            now: () => 1_700_000_000_000,
        }),
        createDataID: () => `mktero-task-${submissions + 1}`,
        now: () => 1_700_000_000_000,
    });
    const oldConversion = conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });
    await oldCollectStarted;

    const refreshed = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
        forceRefresh: true,
    });
    releaseOldResult({ markdown: '# Old result' });
    await oldConversion;

    assert.equal(refreshed.origin, 'fresh');
    assert.equal(
        (await new MarkdownCache({
            rootPath: path.join(rootPath, 'cache'),
            ioUtils,
            pathUtils,
            now: () => 1_700_000_000_000,
        }).get(CONVERSION_KEY)).markdown,
        '# New result'
    );
});

test('cleans a superseded task when forced-refresh persistence fails', async () => {
    let persisted = {
        batchID: 'batch-old',
        dataID: 'mktero-task-old',
        uploadedAt: 1_600_000_000_000,
    };
    const pendingTasks = {
        get: async () => persisted,
        put: async () => { throw new Error('replacement failed'); },
        async delete(_key, batchID) {
            if (persisted?.batchID !== batchID) return false;
            persisted = null;
            return true;
        },
    };
    let cached = null;
    const conversion = new MinerUConversion({
        client: createSuccessfulClient('# Forced result'),
        pendingTasks,
        cache: {
            get: async () => null,
            put: async (_key, result) => { cached = result; },
        },
        createDataID: () => 'mktero-task-new',
        now: () => 1_700_000_000_000,
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
        forceRefresh: true,
    });

    assert.equal(result.result.markdown, '# Forced result');
    assert.equal(cached.markdown, '# Forced result');
    assert.equal(persisted, null);
});

test('removes a pending task after MinerU reports a terminal failure', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-conversion-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const store = new MinerUPendingTaskStore({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join },
        now: () => 1_700_000_000_000,
    });
    const conversion = new MinerUConversion({
        client: {
            async submit({ dataID }) {
                return { batchID: 'batch-failed', dataID };
            },
            async collect() {
                const error = new Error('MinerU parsing failed: page limit exceeded');
                error.code = 'MINERU_TASK_FAILED';
                throw error;
            },
        },
        pendingTasks: store,
        createDataID: () => 'mktero-task-failed',
        now: () => 1_700_000_000_000,
    });

    await assert.rejects(
        () => conversion.convert({
            key: CONVERSION_KEY,
            apiKey: 'secret-token',
            fileName: 'paper.pdf',
            fileData: new Uint8Array([1]),
        }),
        /page limit exceeded/
    );

    assert.equal(await store.get(CONVERSION_KEY), null);
});

test('returns a completed cache entry without a token or MinerU request', async () => {
    const cached = { markdown: '# Cached result' };
    const conversion = new MinerUConversion({
        client: createUnexpectedClient(),
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            async get(key) {
                assert.equal(key, CONVERSION_KEY);
                return cached;
            },
        },
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: '',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });

    assert.equal(result.origin, 'cache');
    assert.equal(result.result, cached);
});

test('resumes a pending refresh instead of returning an older cache entry', async () => {
    const pendingTasks = createMemoryPendingTasks({
        batchID: 'batch-refresh',
        dataID: 'mktero-task-refresh',
        uploadedAt: 1_700_000_000_000,
    });
    let cacheReads = 0;
    const conversion = new MinerUConversion({
        client: {
            submit: async () => { throw new Error('must resume'); },
            async collect({ task }) {
                assert.equal(task.batchID, 'batch-refresh');
                return { markdown: '# Refreshed result' };
            },
        },
        pendingTasks,
        cache: {
            async get() {
                cacheReads++;
                return { markdown: '# Older cached result' };
            },
            async put() {},
        },
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });

    assert.equal(result.origin, 'resumed');
    assert.equal(result.result.markdown, '# Refreshed result');
    assert.equal(cacheReads, 0);
});

test('ignores a normal cache entry when completed-result reuse is disabled', async () => {
    let cacheWrites = 0;
    const conversion = new MinerUConversion({
        client: createSuccessfulClient('# Fresh result'),
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            async get() {
                return { markdown: '# Cached result' };
            },
            async put() {
                cacheWrites++;
            },
        },
        createDataID: () => 'mktero-task-fresh',
        now: () => 1_700_000_000_000,
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: false,
    });

    assert.equal(result.origin, 'fresh');
    assert.equal(result.result.markdown, '# Fresh result');
    assert.equal(cacheWrites, 0);
});

test('reuses a user-edited cache entry even when reuse is disabled', async () => {
    const cached = { markdown: '# Edited result', userEdited: true };
    const conversion = new MinerUConversion({
        client: createUnexpectedClient(),
        pendingTasks: createMemoryPendingTasks(),
        cache: { get: async () => cached },
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: '',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: false,
    });

    assert.equal(result.origin, 'cache');
    assert.equal(result.result, cached);
});

test('reparses an incomplete-link cache entry rather than returning it', async () => {
    let submissions = 0;
    let cacheWrites = 0;
    const conversion = new MinerUConversion({
        client: {
            async submit() {
                submissions++;
                return { batchID: 'batch-retry-links', dataID: 'mktero-retry-links', fileName: 'paper.pdf' };
            },
            async collect() { return { markdown: '# Reparsed result' }; },
        },
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            async get() { return { markdown: '# Incomplete cached result', pdfLinksIncomplete: true }; },
            async put() { cacheWrites++; },
        },
        createDataID: () => 'mktero-retry-links',
        now: () => 1_700_000_000_000,
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });

    assert.equal(result.result.markdown, '# Reparsed result');
    assert.equal(submissions, 1);
    assert.equal(cacheWrites, 1);
});
test('returns a successful result with a warning when cache writing fails', async () => {
    const cacheError = new Error('disk full');
    const reported = [];
    const conversion = new MinerUConversion({
        client: createSuccessfulClient('# Fresh result'),
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            get: async () => null,
            put: async () => { throw cacheError; },
        },
        createDataID: () => 'mktero-task-fresh',
        now: () => 1_700_000_000_000,
        onError: error => reported.push(error),
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });

    assert.equal(result.result.markdown, '# Fresh result');
    assert.deepEqual(result.warnings, [
        'The Markdown result could not be saved to the local cache.',
    ]);
    assert.deepEqual(reported, [cacheError]);
});

test('stores normalized MinerU Markdown with its PDF source map', async () => {
    const rawResult = {
        markdown: 'The framework improves the ability to change perspective on\n\n'
            + 'an event), and context engagement.',
        contentList: [{
            type: 'text',
            text: 'The framework improves the ability to change perspective on',
            pageIndex: 0,
            bbox: [100, 100, 900, 200],
        }, {
            type: 'text',
            text: 'an event), and context engagement.',
            pageIndex: 1,
            bbox: [100, 80, 900, 160],
        }],
    };
    let cachedResult = null;
    const conversion = new MinerUConversion({
        client: createSuccessfulClient(rawResult),
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            get: async () => null,
            put: async (_key, result) => { cachedResult = result; },
        },
        createDataID: () => 'mktero-task-raw',
        now: () => 1_700_000_000_000,
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });

    const normalized = 'The framework improves the ability to change perspective on '
        + 'an event), and context engagement.';
    assert.equal(cachedResult.markdown, normalized);
    assert.equal(result.result.markdown, normalized);
    // Each page's part of the stitched paragraph keeps its own location.
    const split = 'The framework improves the ability to change perspective on '.length - 1;
    assert.deepEqual(cachedResult.sourceMap, [{
        type: 'text',
        markdownFrom: 0,
        markdownTo: normalized.length,
        locations: [
            { pageIndex: 0, bbox: [100, 100, 900, 200] },
            { pageIndex: 1, bbox: [100, 80, 900, 160] },
        ],
        locationRanges: [
            { markdownFrom: 0, markdownTo: split, location: { pageIndex: 0, bbox: [100, 100, 900, 200] } },
            { markdownFrom: split + 1, markdownTo: normalized.length, location: { pageIndex: 1, bbox: [100, 80, 900, 160] } },
        ],
    }]);
    assert.equal(cachedResult.documentStructure, 'mineru-ir-v1');
});

test('keeps an uploaded task after transient and caller-abort failures', async t => {
    for (const failure of [
        Object.assign(new Error('temporary network failure'), {
            code: 'MINERU_NETWORK_ERROR',
        }),
        Object.assign(new Error('caller closed the tab'), { name: 'AbortError' }),
    ]) {
        await t.test(failure.name, async () => {
            const task = {
                batchID: `batch-${failure.name}`,
                dataID: `task-${failure.name}`,
                uploadedAt: 1_700_000_000_000,
            };
            const pendingTasks = createMemoryPendingTasks(task);
            const conversion = new MinerUConversion({
                client: {
                    submit: async () => { throw new Error('must resume'); },
                    collect: async () => { throw failure; },
                },
                pendingTasks,
            });

            await assert.rejects(() => conversion.convert({
                key: CONVERSION_KEY,
                apiKey: 'secret-token',
                fileName: 'paper.pdf',
                fileData: new Uint8Array([1]),
            }), error => error === failure);

            assert.equal((await pendingTasks.get(CONVERSION_KEY)).batchID, task.batchID);
        });
    }
});

test('does not reuse an in-memory task after its recovery lifetime', async () => {
    let now = 1_000;
    let submissions = 0;
    let collections = 0;
    const conversion = new MinerUConversion({
        client: {
            async submit({ dataID }) {
                submissions++;
                return { batchID: `batch-${submissions}`, dataID };
            },
            async collect() {
                collections++;
                if (collections === 1) {
                    const error = new Error('temporary network failure');
                    error.code = 'MINERU_NETWORK_ERROR';
                    throw error;
                }
                return { markdown: '# New task result' };
            },
        },
        pendingTasks: {
            get: async () => null,
            put: async () => {},
            delete: async () => false,
        },
        createDataID: () => `mktero-task-${submissions + 1}`,
        now: () => now,
        maxTaskAgeMs: 1_000,
    });
    const options = {
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
    };
    await assert.rejects(() => conversion.convert(options), /network failure/);

    now = 2_001;
    const result = await conversion.convert(options);

    assert.equal(result.result.markdown, '# New task result');
    assert.equal(submissions, 2);
});

test('bounds in-memory recovery handles independently of persistence', async () => {
    let submissions = 0;
    const conversion = new MinerUConversion({
        client: {
            async submit({ dataID }) {
                submissions++;
                return { batchID: `batch-${submissions}`, dataID };
            },
            async collect() {
                const error = new Error('temporary network failure');
                error.code = 'MINERU_NETWORK_ERROR';
                throw error;
            },
        },
        pendingTasks: {
            get: async () => null,
            put: async () => {},
            delete: async () => false,
        },
        createDataID: () => `mktero-task-${submissions + 1}`,
        now: () => 1_000,
        maxInMemoryTasks: 2,
    });
    const convert = key => conversion.convert({
        key,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
    });

    await assert.rejects(() => convert('a'.repeat(64)), /network failure/);
    await assert.rejects(() => convert('b'.repeat(64)), /network failure/);
    await assert.rejects(() => convert('c'.repeat(64)), /network failure/);
    await assert.rejects(() => convert('a'.repeat(64)), /network failure/);

    assert.equal(submissions, 4);
});

test('converts without persistence when a content key is unavailable', async () => {
    let persistenceCalls = 0;
    const conversion = new MinerUConversion({
        client: createSuccessfulClient('# Untracked result'),
        pendingTasks: {
            async get() { persistenceCalls++; },
            async put() { persistenceCalls++; },
            async delete() { persistenceCalls++; },
        },
        createDataID: () => 'mktero-task-untracked',
    });

    const result = await conversion.convert({
        key: null,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
    });

    assert.equal(result.origin, 'fresh');
    assert.equal(result.result.markdown, '# Untracked result');
    assert.equal(persistenceCalls, 0);
});

test('does not upload when pending-task lookup is uncertain', async () => {
    const readError = new Error('pending-task read failed');
    const reported = [];
    const conversion = new MinerUConversion({
        client: createUnexpectedClient(),
        pendingTasks: {
            get: async () => { throw readError; },
            put: async () => {},
            delete: async () => false,
        },
        onError: error => reported.push(error),
    });

    await assert.rejects(() => conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
    }), error => error === readError);
    assert.deepEqual(reported, [readError]);
});

test('reuses a completed v14 cache without OCR or figure rendering', async () => {
    const calls = [];
    const conversion = new MinerUConversion({
        client: createUnexpectedClient(),
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            async get(key) {
                calls.push(['get', key]);
                if (key === 'previous-key') {
                    return {
                        markdown: '# Cached',
                        assets: [{
                            path: 'old.png',
                            data: new Uint8Array([1]),
                            mimeType: 'image/png',
                        }],
                    };
                }
                return null;
            },
            async put(key, result) {
                calls.push(['put', key, result.markdown]);
            },
        },
        createPreviousCacheKeys: async () => ['previous-key'],
        recoverFigures: async result => result,
    });
    const result = await conversion.convert({
        key: 'current-key',
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });
    assert.equal(result.origin, 'cache');
    assert.equal(result.result.markdown, '# Cached');
    assert.deepEqual(calls.map(call => call[0]), ['get', 'get', 'put']);
});

test('readCached returns null without submitting when the cache has no entry', async () => {
    const calls = { submit: 0, parse: 0, collect: 0 };
    const conversion = new MinerUConversion({
        client: {
            async submit() { calls.submit += 1; },
            async parse() { calls.parse += 1; },
            async collect() { calls.collect += 1; },
        },
        pendingTasks: createMemoryPendingTasks(),
        cache: { async get() { return null; } },
    });

    assert.equal(await conversion.readCached({
        key: CONVERSION_KEY,
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    }), null);
    assert.deepEqual(calls, { submit: 0, parse: 0, collect: 0 });
});

test('readCached returns a previous profile entry without submitting', async () => {
    const calls = { submit: 0, parse: 0, collect: 0 };
    const conversion = new MinerUConversion({
        client: {
            async submit() { calls.submit += 1; },
            async parse() { calls.parse += 1; },
            async collect() { calls.collect += 1; },
        },
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            async get(key) {
                return key === 'previous-key' ? { markdown: '# Previous profile' } : null;
            },
        },
        createPreviousCacheKeys: async () => ['previous-key'],
    });

    const result = await conversion.readCached({
        key: 'current-key',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });

    assert.equal(result.origin, 'cache');
    assert.equal(result.result.markdown, '# Previous profile');
    assert.deepEqual(calls, { submit: 0, parse: 0, collect: 0 });
});

test('readCached restores pending figures and falls back without submitting', async () => {
    const calls = { submit: 0, parse: 0, collect: 0 };
    const client = {
        async submit() { calls.submit += 1; },
        async parse() { calls.parse += 1; },
        async collect() { calls.collect += 1; },
    };
    const cached = {
        markdown: '# Provisional',
        figureRestoration: { status: 'pending' },
        restorationInput: { marker: true },
    };
    const restored = new MinerUConversion({
        client,
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            async get() { return cached; },
            async put() {},
        },
        restoreCachedInput: async input => {
            assert.equal(input.marker, true);
            return { markdown: '# Restored' };
        },
    });
    const failed = new MinerUConversion({
        client,
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            async get() { return cached; },
            async put() {},
        },
        restoreCachedInput: async () => {
            throw new Error('restore failed');
        },
    });

    const hit = await restored.readCached({
        key: CONVERSION_KEY,
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });
    const fallback = await failed.readCached({
        key: CONVERSION_KEY,
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });

    assert.equal(hit.origin, 'cache');
    assert.equal(hit.result.markdown, '# Restored');
    assert.equal(fallback.origin, 'cache');
    assert.equal(fallback.result.markdown, '# Provisional');
    assert.deepEqual(calls, { submit: 0, parse: 0, collect: 0 });
});

test('public readCached does not interleave cache.put with an in-flight convert write', async () => {
    const calls = { submit: 0, parse: 0, collect: 0 };
    const events = [];
    let releaseConvertPut = () => {};
    let convertPutStarted = () => {};
    const convertPutEntered = new Promise(resolve => {
        convertPutStarted = resolve;
    });
    let stored = null;
    let readStarted = false;
    const pending = {
        markdown: '# Pending',
        figureRestoration: { status: 'pending' },
        restorationInput: { marker: true },
    };
    const conversion = new MinerUConversion({
        client: {
            async submit({ dataID, fileName }) {
                calls.submit += 1;
                return { batchID: 'batch-lock', dataID, fileName };
            },
            async parse() {
                calls.parse += 1;
                throw new Error('parse must not run');
            },
            async collect() {
                calls.collect += 1;
                return { markdown: '# Converted' };
            },
        },
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            async get() {
                events.push(readStarted ? 'read-get' : 'convert-get');
                return readStarted ? pending : stored;
            },
            async put(_key, result) {
                events.push(`put-start:${result.markdown}`);
                if (result.markdown === '# Converted') {
                    convertPutStarted();
                    await new Promise(resolve => {
                        releaseConvertPut = resolve;
                    });
                }
                stored = result;
                events.push(`put-end:${result.markdown}`);
            },
        },
        restoreCachedInput: async input => {
            assert.equal(input.marker, true);
            return { markdown: '# Restored' };
        },
        createDataID: () => 'mktero-lock',
        now: () => 1_700_000_000_000,
    });

    const converting = conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });
    await convertPutEntered;
    readStarted = true;
    const reading = conversion.readCached({
        key: CONVERSION_KEY,
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(events.includes('read-get'), false);
    assert.equal(events.includes('put-start:# Restored'), false);
    releaseConvertPut();
    await converting;
    const restored = await reading;

    assert.equal(restored.result.markdown, '# Restored');
    assert.deepEqual(events.filter(event => event.startsWith('put-')), [
        'put-start:# Converted',
        'put-end:# Converted',
        'put-start:# Restored',
        'put-end:# Restored',
    ]);
    assert.deepEqual(calls, { submit: 1, parse: 0, collect: 1 });
});

test('a new profile entry takes the translations of the newest earlier entry', async () => {
    const calls = [];
    const conversion = new MinerUConversion({
        client: createSuccessfulClient({ markdown: '# Converted', contentList: [] }),
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            get: async () => null,
            put: async key => { calls.push(['put', key]); },
            copyTranslations: async (from, to) => {
                calls.push(['copy', from, to]);
                return from === 'v17-key' ? 2 : 0;
            },
        },
        createTranslationSourceKeys: async fileData => {
            calls.push(['keys', fileData.length]);
            return ['current-key', 'empty-key', 'v17-key', 'v16-key'];
        },
        createDataID: () => 'mktero-task-translations',
    });
    const result = await conversion.convert({
        key: 'current-key',
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1, 2]),
        cacheEnabled: true,
    });
    assert.equal(result.result.markdown, '# Converted');
    assert.deepEqual(calls, [
        ['put', 'current-key'],
        ['keys', 2],
        ['copy', 'empty-key', 'current-key'],
        ['copy', 'v17-key', 'current-key'],
    ]);
});

test('a translation copy failure does not fail the conversion', async () => {
    const errors = [];
    const conversion = new MinerUConversion({
        client: createSuccessfulClient({ markdown: '# Converted', contentList: [] }),
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            get: async () => null,
            put: async () => {},
            copyTranslations: async () => { throw new Error('disk full'); },
        },
        createTranslationSourceKeys: async () => ['old-key'],
        createDataID: () => 'mktero-task-copy-failure',
        onError: error => errors.push(error.message),
    });
    const result = await conversion.convert({
        key: 'current-key',
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });
    assert.equal(result.result.markdown, '# Converted');
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(errors, ['disk full']);
});

test('a retained MinerU archive reports local preparation before document and figure work', async () => {
    const events = [];
    const conversion = new MinerUConversion({
        client: createUnexpectedClient(),
        pendingTasks: createMemoryPendingTasks(),
        resultStore: { get: async () => ({ archive: Uint8Array.of(1) }), put: async () => {} },
        createResultKey: async () => 'raw-key',
        extractStoredResult: () => ({ markdown: '# Stored' }),
        progressiveResult: async (raw, { onProgress }) => {
            events.push('prepare');
            onProgress(CONVERSION_PROGRESS.RESTORING_FIGURES);
            return raw;
        },
    });
    const result = await conversion.convert({
        key: 'current-key', fileData: Uint8Array.of(1), cacheEnabled: true,
        onProgress: (value, state) => events.push([value, state?.operation]),
    });
    assert.equal(result.origin, 'cache');
    assert.deepEqual(events, [[96, 'rebuild-cache'], 'prepare', [97, undefined], [100, undefined]]);
});

test('re-reading a stored result under a new profile carries translations over', async () => {
    const copies = [];
    const conversion = new MinerUConversion({
        client: createUnexpectedClient(),
        pendingTasks: createMemoryPendingTasks(),
        cache: {
            get: async () => null,
            put: async () => {},
            copyTranslations: async (from, to) => { copies.push([from, to]); return 1; },
        },
        resultStore: { get: async () => ({ archive: new Uint8Array([1]) }), put: async () => {} },
        createResultKey: async () => 'result-key',
        extractStoredResult: () => ({ markdown: '# Stored', contentList: [] }),
        createTranslationSourceKeys: async () => ['old-key'],
    });
    const result = await conversion.readCached({ key: 'current-key', fileData: new Uint8Array([1]), cacheEnabled: true });
    assert.equal(result.result.markdown, '# Stored');
    assert.deepEqual(copies, [['old-key', 'current-key']]);
});

test('the MinerU v33 profile names its document pipeline and reuses no earlier Markdown', () => {
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[0], MINERU_DOCUMENT_IR_V32_FIGURE_V30_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V32_FIGURE_V30_PARSER_PROFILE_ID,
        '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v32","figureStructure":"figure-region-v30"}');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[1], MINERU_DOCUMENT_IR_V31_FIGURE_V30_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V31_FIGURE_V30_PARSER_PROFILE_ID,
        '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v31","figureStructure":"figure-region-v30"}');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[2], MINERU_DOCUMENT_IR_V30_FIGURE_V30_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V30_FIGURE_V30_PARSER_PROFILE_ID,
        '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v30","figureStructure":"figure-region-v30"}');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[3], MINERU_DOCUMENT_IR_V29_FIGURE_V29_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MINERU_DOCUMENT_IR_V29_FIGURE_V29_PARSER_PROFILE_ID).document, 'mineru-document-ir-v29');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[4], MINERU_DOCUMENT_IR_V28_FIGURE_V29_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V28_FIGURE_V29_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v28","figureStructure":"figure-region-v29"}');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[5], MINERU_DOCUMENT_IR_V27_FIGURE_V29_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V27_FIGURE_V29_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v27","figureStructure":"figure-region-v29"}');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[6], MINERU_DOCUMENT_IR_V26_FIGURE_V29_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V26_FIGURE_V29_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v26","figureStructure":"figure-region-v29"}');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[7], MINERU_DOCUMENT_IR_V25_FIGURE_V28_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V25_FIGURE_V28_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v25","figureStructure":"figure-region-v28"}');
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[0], MISTRAL_FIGURE_REGION_V30_PARSER_PROFILE_ID);
    assert.deepEqual(JSON.parse(MISTRAL_FIGURE_REGION_V30_PARSER_PROFILE_ID), {
        ...JSON.parse(MISTRAL_PARSER_PROFILE_ID), figureStructure: 'figure-region-v30',
    });
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[1], MISTRAL_FIGURE_REGION_V29_PARSER_PROFILE_ID);
    assert.deepEqual(JSON.parse(MISTRAL_FIGURE_REGION_V29_PARSER_PROFILE_ID), {
        ...JSON.parse(MISTRAL_PARSER_PROFILE_ID), figureStructure: 'figure-region-v29',
    });
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[2], MISTRAL_FIGURE_REGION_V28_PARSER_PROFILE_ID);
    assert.equal(MISTRAL_FIGURE_REGION_V28_PARSER_PROFILE_ID, '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v28","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[8], MINERU_DOCUMENT_IR_V24_FIGURE_V27_PARSER_PROFILE_ID);
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[3], MISTRAL_FIGURE_REGION_V27_PARSER_PROFILE_ID);
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[9], MINERU_DOCUMENT_IR_V23_FIGURE_V27_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V23_FIGURE_V27_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v23","figureStructure":"figure-region-v27"}');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[10], MINERU_DOCUMENT_IR_V22_FIGURE_V27_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V22_FIGURE_V27_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v22","figureStructure":"figure-region-v27"}');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[11], MINERU_DOCUMENT_IR_V21_FIGURE_V26_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V21_FIGURE_V26_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v21","figureStructure":"figure-region-v26"}');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[12], MINERU_DOCUMENT_IR_V20_FIGURE_V25_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V20_FIGURE_V25_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v20","figureStructure":"figure-region-v25"}');
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[4], MISTRAL_FIGURE_REGION_V26_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MISTRAL_FIGURE_REGION_V26_PARSER_PROFILE_ID).figureStructure, 'figure-region-v26');
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[5], MISTRAL_FIGURE_REGION_V25_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MISTRAL_FIGURE_REGION_V25_PARSER_PROFILE_ID).figureStructure, 'figure-region-v25');
    assert.deepEqual(JSON.parse(MINERU_PARSER_PROFILE_ID), {
        batch: { model_version: 'vlm', enable_formula: true, enable_table: true },
        file: { is_ocr: true },
        document: 'mineru-document-ir-v33',
        figureStructure: 'figure-region-v31',
    });
    assert.equal(JSON.parse(MISTRAL_PARSER_PROFILE_ID).figureStructure, 'figure-region-v31');
    assert.deepEqual(MINERU_COMPATIBLE_CACHE_PROFILE_IDS, []);
    // The raw-result identity names only what MinerU was asked to produce, so
    // a document-pipeline bump must leave it byte for byte.
    assert.deepEqual(JSON.parse(MINERU_REQUEST_PROFILE_ID), {
        batch: { model_version: 'vlm', enable_formula: true, enable_table: true },
        file: { is_ocr: true },
    });
    assert.equal(MINERU_REQUEST_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true}}');
    // The previous identity stays literal so existing corrections still open.
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[13], MINERU_DOCUMENT_IR_V19_FIGURE_V24_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MINERU_DOCUMENT_IR_V19_FIGURE_V24_PARSER_PROFILE_ID).document, 'mineru-document-ir-v19');
    assert.equal(JSON.parse(MINERU_DOCUMENT_IR_V19_FIGURE_V24_PARSER_PROFILE_ID).figureStructure, 'figure-region-v24');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[14], MINERU_DOCUMENT_IR_V18_FIGURE_V23_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MINERU_DOCUMENT_IR_V18_FIGURE_V23_PARSER_PROFILE_ID).document, 'mineru-document-ir-v18');
    assert.equal(JSON.parse(MINERU_DOCUMENT_IR_V18_FIGURE_V23_PARSER_PROFILE_ID).figureStructure, 'figure-region-v23');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[15], MINERU_DOCUMENT_IR_V17_FIGURE_V22_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MINERU_DOCUMENT_IR_V17_FIGURE_V22_PARSER_PROFILE_ID).document, 'mineru-document-ir-v17');
    assert.equal(JSON.parse(MINERU_DOCUMENT_IR_V17_FIGURE_V22_PARSER_PROFILE_ID).figureStructure, 'figure-region-v22');
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[6], MISTRAL_FIGURE_REGION_V24_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MISTRAL_FIGURE_REGION_V24_PARSER_PROFILE_ID).figureStructure, 'figure-region-v24');
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[7], MISTRAL_FIGURE_REGION_V23_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MISTRAL_FIGURE_REGION_V23_PARSER_PROFILE_ID).figureStructure, 'figure-region-v23');
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[8], MISTRAL_FIGURE_REGION_V22_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MISTRAL_FIGURE_REGION_V22_PARSER_PROFILE_ID).figureStructure, 'figure-region-v22');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[16], MINERU_DOCUMENT_IR_V16_FIGURE_V21_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V16_FIGURE_V21_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v16","figureStructure":"figure-region-v21"}');
    // The v15 profile carried figure-region-v20 and follows the new entry.
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[17], MINERU_DOCUMENT_IR_V15_FIGURE_V20_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V15_FIGURE_V20_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v15","figureStructure":"figure-region-v20"}');
    assert.deepEqual(JSON.parse(MINERU_DOCUMENT_IR_V15_FIGURE_V20_PARSER_PROFILE_ID), {
        batch: { model_version: 'vlm', enable_formula: true, enable_table: true },
        file: { is_ocr: true },
        document: 'mineru-document-ir-v15',
        figureStructure: 'figure-region-v20',
    });
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[18], MINERU_DOCUMENT_IR_V14_FIGURE_V20_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V14_FIGURE_V20_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v14","figureStructure":"figure-region-v20"}');
    assert.deepEqual(JSON.parse(MINERU_DOCUMENT_IR_V14_FIGURE_V20_PARSER_PROFILE_ID), {
        batch: { model_version: 'vlm', enable_formula: true, enable_table: true },
        file: { is_ocr: true },
        document: 'mineru-document-ir-v14',
        figureStructure: 'figure-region-v20',
    });
    // The v13 profiles keep their own literals and their order after the bump.
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[19], MINERU_DOCUMENT_IR_V13_FIGURE_V20_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V13_FIGURE_V20_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v13","figureStructure":"figure-region-v20"}');
    assert.deepEqual(JSON.parse(MINERU_DOCUMENT_IR_V13_FIGURE_V20_PARSER_PROFILE_ID), {
        batch: { model_version: 'vlm', enable_formula: true, enable_table: true },
        file: { is_ocr: true },
        document: 'mineru-document-ir-v13',
        figureStructure: 'figure-region-v20',
    });
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[20], MINERU_DOCUMENT_IR_V13_FIGURE_V19_PARSER_PROFILE_ID);
    assert.equal(MINERU_DOCUMENT_IR_V13_FIGURE_V19_PARSER_PROFILE_ID, '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v13","figureStructure":"figure-region-v19"}');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[21], MINERU_DOCUMENT_IR_V12_FIGURE_V19_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MINERU_DOCUMENT_IR_V12_FIGURE_V19_PARSER_PROFILE_ID).figureStructure, 'figure-region-v19');
    assert.equal(JSON.parse(MINERU_DOCUMENT_IR_V12_FIGURE_V19_PARSER_PROFILE_ID).document, 'mineru-document-ir-v12');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[22], '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v12","figureStructure":"figure-region-v18"}');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[23], MINERU_DOCUMENT_IR_V12_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MINERU_DOCUMENT_IR_V12_PARSER_PROFILE_ID).figureStructure, 'figure-region-v17');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[24], MINERU_DOCUMENT_IR_V11_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MINERU_DOCUMENT_IR_V11_PARSER_PROFILE_ID).document, 'mineru-document-ir-v11');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[25], MINERU_DOCUMENT_IR_V10_PARSER_PROFILE_ID);
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS[26], MINERU_DOCUMENT_IR_V9_PARSER_PROFILE_ID);
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS.includes(MINERU_FIGURE_REGION_V17_PARSER_PROFILE_ID), true);
    assert.equal(JSON.parse(MINERU_FIGURE_REGION_V17_PARSER_PROFILE_ID).sourceMap.figureStructure, 'figure-region-v17');
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS.includes(MINERU_DOCUMENT_IR_V8_PARSER_PROFILE_ID), true);
    assert.equal(MINERU_PREVIOUS_PARSER_PROFILE_IDS.includes(MINERU_PARSER_PROFILE_ID), false);
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[9], MISTRAL_FIGURE_REGION_V21_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MISTRAL_FIGURE_REGION_V21_PARSER_PROFILE_ID).figureStructure, 'figure-region-v21');
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[10], MISTRAL_FIGURE_REGION_V20_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MISTRAL_FIGURE_REGION_V20_PARSER_PROFILE_ID).figureStructure, 'figure-region-v20');
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[11], MISTRAL_FIGURE_REGION_V19_PARSER_PROFILE_ID);
    assert.equal(JSON.parse(MISTRAL_FIGURE_REGION_V19_PARSER_PROFILE_ID).figureStructure, 'figure-region-v19');
    assert.equal(JSON.parse(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[12]).figureStructure, 'figure-region-v18');
    assert.equal(JSON.parse(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[13]).figureStructure, 'figure-region-v17');
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[14].includes('figure-region-v16'), true);
    assert.equal(MISTRAL_PREVIOUS_PARSER_PROFILE_IDS[16].includes('figure-region-v14'), true);
    assert.equal(MINERU_COMPATIBLE_CACHE_PROFILE_IDS.includes(MINERU_PARSER_PROFILE_ID), false);
    assert.equal(MISTRAL_COMPATIBLE_CACHE_PROFILE_IDS.includes(MISTRAL_PARSER_PROFILE_ID), false);
    // A figure-pipeline bump must not make the previous Markdown reusable: the
    // older document carries the misfiled legend this repair corrects.
    assert.equal(MISTRAL_COMPATIBLE_CACHE_PROFILE_IDS.includes(MISTRAL_FIGURE_REGION_V21_PARSER_PROFILE_ID), false);
    assert.equal(MISTRAL_COMPATIBLE_CACHE_PROFILE_IDS.some(profile => (
        profile.includes('same-and-cross-page-column-continuation-v3')
    )), false);
});

function createPageLimitGuard(error = null) {
    const calls = [];
    const guard = async (fileData, options) => {
        calls.push({ fileData, options });
        if (error) throw error;
    };
    guard.calls = calls;
    return guard;
}

function pageLimitError() {
    const error = new Error('The PDF has 201 pages; the conversion service accepts at most 200');
    error.code = 'PDF_PAGE_LIMIT_EXCEEDED';
    return error;
}

test('checks the page limit before uploading a new MinerU task', async () => {
    const fileData = new Uint8Array([1]);
    const controller = new AbortController();
    const assertPageLimit = createPageLimitGuard();
    const conversion = new MinerUConversion({
        client: createSuccessfulClient('# Fresh result'),
        pendingTasks: createMemoryPendingTasks(),
        createDataID: () => 'mktero-task-checked',
        assertPageLimit,
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData,
        signal: controller.signal,
    });

    assert.equal(result.origin, 'fresh');
    assert.equal(assertPageLimit.calls.length, 1);
    assert.equal(assertPageLimit.calls[0].fileData, fileData);
    assert.equal(assertPageLimit.calls[0].options.signal, controller.signal);
});

test('a PDF over the page limit is neither uploaded nor recorded as pending', async () => {
    let pendingWrites = 0;
    const pendingTasks = createMemoryPendingTasks();
    const conversion = new MinerUConversion({
        client: createUnexpectedClient(),
        pendingTasks: {
            ...pendingTasks,
            async put(...args) {
                pendingWrites++;
                return pendingTasks.put(...args);
            },
        },
        assertPageLimit: createPageLimitGuard(pageLimitError()),
    });

    await assert.rejects(conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
    }), { code: 'PDF_PAGE_LIMIT_EXCEEDED' });
    assert.equal(pendingWrites, 0);
});

test('the page limit is checked before a missing token is reported', async () => {
    const conversion = new MinerUConversion({
        client: {
            async submit() {
                throw new Error('A MinerU API Token is required');
            },
            async collect() {
                throw new Error('MinerU collection was not expected');
            },
        },
        pendingTasks: createMemoryPendingTasks(),
        assertPageLimit: createPageLimitGuard(pageLimitError()),
    });

    await assert.rejects(conversion.convert({
        key: CONVERSION_KEY,
        apiKey: '',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
    }), { code: 'PDF_PAGE_LIMIT_EXCEEDED' });
});

test('a cached MinerU result is returned without a page check', async () => {
    const assertPageLimit = createPageLimitGuard(pageLimitError());
    const conversion = new MinerUConversion({
        client: createUnexpectedClient(),
        pendingTasks: createMemoryPendingTasks(),
        cache: { async get() { return { markdown: '# Cached result' }; } },
        assertPageLimit,
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: '',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
    });

    assert.equal(result.origin, 'cache');
    assert.equal(assertPageLimit.calls.length, 0);
});

test('a resumed MinerU task is collected without a page check', async () => {
    const assertPageLimit = createPageLimitGuard(pageLimitError());
    const conversion = new MinerUConversion({
        client: {
            async submit() {
                throw new Error('the PDF must not be uploaded again');
            },
            async collect() {
                return { markdown: '# Resumed result' };
            },
        },
        pendingTasks: createMemoryPendingTasks({
            batchID: 'batch-resumed',
            dataID: 'mktero-task-resumed',
            uploadedAt: 1_700_000_000_000,
        }),
        now: () => 1_700_000_000_001,
        assertPageLimit,
    });

    const result = await conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
    });

    assert.equal(result.origin, 'resumed');
    assert.equal(assertPageLimit.calls.length, 0);
});

test('a forced refresh checks the page limit even with a cached result', async () => {
    const assertPageLimit = createPageLimitGuard(pageLimitError());
    const conversion = new MinerUConversion({
        client: createUnexpectedClient(),
        pendingTasks: createMemoryPendingTasks(),
        cache: { async get() { return { markdown: '# Cached result' }; } },
        assertPageLimit,
    });

    await assert.rejects(conversion.convert({
        key: CONVERSION_KEY,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        cacheEnabled: true,
        forceRefresh: true,
    }), { code: 'PDF_PAGE_LIMIT_EXCEEDED' });
    assert.equal(assertPageLimit.calls.length, 1);
});

test('a conversion without a content key checks the page limit before uploading', async () => {
    const conversion = new MinerUConversion({
        client: createUnexpectedClient(),
        pendingTasks: createMemoryPendingTasks(),
        assertPageLimit: createPageLimitGuard(pageLimitError()),
    });

    await assert.rejects(conversion.convert({
        key: null,
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
    }), { code: 'PDF_PAGE_LIMIT_EXCEEDED' });
});

test('rejects a page limit check that is not a function', () => {
    assert.throws(() => new MinerUConversion({
        client: createUnexpectedClient(),
        pendingTasks: createMemoryPendingTasks(),
        assertPageLimit: 200,
    }), TypeError);
});

function createSuccessfulClient(result) {
    return {
        async submit({ dataID, fileName }) {
            return { batchID: 'batch-success', dataID, fileName };
        },
        async collect() {
            return typeof result === 'string' ? { markdown: result } : result;
        },
    };
}

function createUnexpectedClient() {
    return {
        async submit() {
            throw new Error('MinerU submission was not expected');
        },
        async collect() {
            throw new Error('MinerU collection was not expected');
        },
    };
}

function createMemoryPendingTasks(initialTask = null) {
    let current = initialTask;
    return {
        async get() {
            return current;
        },
        async put(_key, task) {
            current = task;
        },
        async delete(_key, batchID) {
            if (current?.batchID !== batchID) return false;
            current = null;
            return true;
        },
    };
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
        read: async filePath => new Uint8Array(await readFile(filePath)),
        makeDirectory: (filePath, options = {}) => mkdir(filePath, {
            recursive: options.ignoreExisting !== false,
        }),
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
