import test from 'node:test';
import assert from 'node:assert/strict';
import {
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
import { runInNewContext } from 'node:vm';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
    PDFAnnotationLocator,
    createPDFTextIndexCacheKey,
} from '../src/pdf/pdf-annotation-locator.js';
import {
    createPDFJSTextEngine,
} from '../src/pdf/pdfjs-text-engine.js';
import { sha256Hex } from '../src/core/sha256.js';
import {
    createMarkdownAnnotationTextQuote,
    MarkdownLocalAnnotations,
    mappedPageSelection,
} from '../src/core/markdown-local-annotations.js';
import { MarkdownAnnotationOverlay } from '../src/core/markdown-annotation-overlay.js';
import { visibleMarkdownTextForRanges } from '../src/markdown/markdown-visible-text.js';
import {
    PDFTextIndexCache,
} from '../src/cache/pdf-text-index-cache.js';
import {
    createZoteroAnnotationActions,
} from '../src/platform/zotero-annotation-actions.js';

test('extracts PDF text without loading a packaged fake-worker URL', async () => {
    const fileData = new Uint8Array(await readFile(
        new URL('./fixtures/offline-annotation.pdf', import.meta.url)
    ));
    const engine = createTestPDFEngine({
        workerSrc: 'jar:file:///tmp/mktero.xpi!/pdf.worker.mjs',
    });

    try {
        const index = await engine.extract(fileData);

        assert.equal(index.pages[0].rawText, 'Ovulation limits (±2 days)');
        assert.deepEqual(index.outline, []);
    }
    finally {
        await engine.dispose();
    }
});

test('long PDF indexing yields between pages without changing the text or order', async () => {
    const events = [];
    let time = 0;
    const task = createSyntheticPDFDocument(['one', 'two', 'three'].map(text => [createTextItem(text)]));
    const pdf = await task.promise;
    const getPage = pdf.getPage;
    pdf.getPage = async number => {
        events.push(number);
        if (number === 1) time += 100;
        return getPage(number);
    };
    const engine = createTestPDFEngine({
        loadDocument: () => task,
        now: () => time,
        yieldToUI: async () => { events.push('yield'); },
    });
    const index = await engine.extract(Uint8Array.of(1));
    assert.deepEqual(events, [1, 'yield', 2, 3]);
    assert.deepEqual(index.pages.map(page => page.rawText), ['one', 'two', 'three']);
});

test('cancelling during an indexing yield releases the PDF before reading another page', async () => {
    const controller = new AbortController();
    const task = createSyntheticPDFDocument([[], []]);
    const pdf = await task.promise;
    const getPage = pdf.getPage;
    const pages = [];
    let destroyed = 0;
    let time = 0;
    pdf.getPage = number => {
        pages.push(number);
        time += 100;
        return getPage(number);
    };
    task.destroy = async () => { destroyed++; };
    const engine = createTestPDFEngine({
        loadDocument: () => task,
        now: () => time,
        yieldToUI: async () => controller.abort(),
    });
    await assert.rejects(engine.extract(Uint8Array.of(1), { signal: controller.signal }), { name: 'AbortError' });
    assert.deepEqual(pages, [1]);
    assert.equal(destroyed, 1);
});

test('counts the pages of a real PDF', async () => {
    const fileData = new Uint8Array(await readFile(
        new URL('./fixtures/offline-annotation.pdf', import.meta.url)
    ));
    const original = Uint8Array.from(fileData);
    const engine = createTestPDFEngine();

    try {
        assert.equal(await engine.countPages(fileData), 1);
        assert.deepEqual(fileData, original);
    }
    finally {
        await engine.dispose();
    }
});

test('counts pages without reading page content and releases the document', async () => {
    const fileData = new Uint8Array([1, 2, 3]);
    let destroyed = 0;
    let received = null;
    const engine = createTestPDFEngine({
        loadDocument({ data }) {
            received = data;
            return {
                promise: Promise.resolve({
                    numPages: 317,
                    async getPage() { throw new Error('countPages must not read a page'); },
                }),
                async destroy() { destroyed++; },
            };
        },
    });

    try {
        assert.equal(await engine.countPages(fileData), 317);
        assert.notEqual(received, fileData);
        assert.deepEqual(received, fileData);
        assert.equal(destroyed, 1);
    }
    finally {
        await engine.dispose();
    }
});

test('a page count failure is reported and still releases the document', async () => {
    let destroyed = 0;
    const failure = new Error('No password given');
    failure.name = 'PasswordException';
    const engine = createTestPDFEngine({
        loadDocument() {
            return {
                promise: Promise.reject(failure),
                async destroy() { destroyed++; },
            };
        },
    });

    try {
        await assert.rejects(engine.countPages(new Uint8Array([1])), failure);
        assert.equal(destroyed, 1);
    }
    finally {
        await engine.dispose();
    }
});

test('a cancelled page count rejects with the cancellation', async () => {
    const controller = new AbortController();
    let rejectLoad;
    const engine = createTestPDFEngine({
        loadDocument() {
            return {
                promise: new Promise((_resolve, reject) => { rejectLoad = reject; }),
                async destroy() { rejectLoad(new Error('Worker was destroyed')); },
            };
        },
    });

    try {
        const counting = engine.countPages(new Uint8Array([1]), { signal: controller.signal });
        controller.abort();
        await assert.rejects(counting, { name: 'AbortError' });
    }
    finally {
        await engine.dispose();
    }
});

test('a disposed engine does not count pages', async () => {
    const engine = createTestPDFEngine({
        loadDocument() { assert.fail('A disposed engine must not load a PDF'); },
    });
    await engine.dispose();

    await assert.rejects(engine.countPages(new Uint8Array([1])), {
        code: 'MKTERO_PDF_INDEX_UNAVAILABLE',
    });
});

test('keeps PDF bookmarks when getOutline succeeds and ignores outline failures', async () => {
    const fileData = new Uint8Array([1]);
    const engine = createTestPDFEngine({
        loadDocument() {
            const loadingTask = createSyntheticPDFDocument([[
                createTextItem('Selected text'),
            ]]);
            loadingTask.promise = loadingTask.promise.then(document => ({
                ...document,
                async getOutline() {
                    return [{
                        title: 'Introduction',
                        dest: ['page', 1],
                        items: [],
                    }];
                },
            }));
            return loadingTask;
        },
    });
    const failingEngine = createTestPDFEngine({
        loadDocument() {
            const loadingTask = createSyntheticPDFDocument([[
                createTextItem('Selected text'),
            ]]);
            loadingTask.promise = loadingTask.promise.then(document => ({
                ...document,
                async getOutline() {
                    throw new Error('outline unavailable');
                },
            }));
            return loadingTask;
        },
    });

    try {
        const indexed = await engine.extract(fileData);
        const failed = await failingEngine.extract(fileData);
        assert.deepEqual(indexed.outline, [{
            title: 'Introduction',
            items: [],
        }]);
        assert.equal(indexed.pages[0].rawText, 'Selected text');
        assert.deepEqual(failed.outline, []);
        assert.equal(failed.pages[0].rawText, 'Selected text');
    }
    finally {
        await engine.dispose();
        await failingEngine.dispose();
    }
});

test('locates PDF text without an open Zotero reader', async () => {
    const fileData = new Uint8Array(await readFile(
        new URL('./fixtures/offline-annotation.pdf', import.meta.url)
    ));
    const locator = new PDFAnnotationLocator({
        engine: createTestPDFEngine(),
        createSourceHash: data => sha256Hex(data),
        measureText: ({ text }) => [...text].length,
        readerLocator: async () => {
            assert.fail('The open-reader fallback must not be used');
        },
    });
    const selectedText = 'Ovulation limits ( ± 2 days)';

    await locator.prepare(42, { fileData });
    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, selectedText);
    assert.equal(located.pageLabel, '1');
    assert.equal(located.sortIndex, '00000|000000|00081');
    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    assertRectCloseTo(
        located.position.rects[0],
        [72, 698.86328125, 207.036, 710.86328125]
    );
    locator.dispose();
});

test('locates a Markdown passage that continues onto the next PDF page', async () => {
    const locator = await createSyntheticLocator([
        [createTextItem(
            'Wiki Layer (wiki/) This layer compiles raw traces into structured, '
                + 'compounding knowledge and is maintained throughout skill '
                + 'evolution. It contains a pattern directory (patterns/) populated',
            { width: 900, hasEOL: true }
        )],
        [createTextItem(
            'with individual markdown files that document specific failure modes '
                + 'and their fixes.',
            { width: 900, hasEOL: true }
        )],
    ]);

    const located = await locator.locate(
        42,
        'Wiki Layer (wiki/) This layer compiles raw traces into structured, '
            + 'compounding knowledge and is maintained throughout skill evolution. '
            + 'It contains a pattern directory (patterns/) populated with individual '
            + 'markdown files that document specific failure modes and their fixes.',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.segments.length, 2);
    assert.equal(located.segments[0].position.pageIndex, 0);
    assert.equal(located.segments[1].position.pageIndex, 1);
    assert.match(located.segments[0].text, /populated$/u);
    assert.match(located.segments[1].text, /^with individual/u);
    locator.dispose();
});

// #437: the PDF emits the chart at the top of the page after the body and
// footnote. The continuation begins with a spaced equals sign on the next page.
async function mappedParagraph(t, { secondPage, type = 'highlight' } = {}) {
    const first = '3,000/200,000 × 365';
    const second = '= 5.45 extra days of statistical life';
    const prefix = 'The projected gain is ';
    const markdown = prefix + first + ' ' + second + ' each year.';
    const split = prefix.length + first.length;
    const locations = [
        { pageIndex: 0, bbox: [100, 820, 900, 880] },
        { pageIndex: 1, bbox: [100, 80, 900, 160] },
    ];
    const document = {
        sourceHash: 'b'.repeat(64),
        sourceMap: [{
            type: 'text', markdownFrom: 0, markdownTo: markdown.length, locations,
            locationRanges: [
                { markdownFrom: 0, markdownTo: split, location: locations[0] },
                { markdownFrom: split + 1, markdownTo: markdown.length, location: locations[1] },
            ],
        }],
    };
    const draft = {
        type, text: first + ' ' + second, comment: 'Check calculation', color: '#ffd400',
        ranges: [{ from: prefix.length, to: split + 1 + second.length }],
    };
    let readerCalls = 0;
    const locator = await createSyntheticLocator([
        [createTextItem(prefix + first, { y: 116, hasEOL: true }),
            createTextItem('41. See the original study.', { y: 75, hasEOL: true }),
            createTextItem('Chart labels and plotted values. '.repeat(12), { y: 510, width: 410 })],
        secondPage || [createTextItem('Running footer', { y: 32, hasEOL: true }),
            createTextItem(second + ' each year.', { y: 700, hasEOL: true }),
            createTextItem(second, { y: 400 })],
        [createTextItem(second, { y: 700 })],
    ], {
        readerLocator: async () => {
            readerCalls++;
            throw Object.assign(new Error('Reader timeout'), { code: 'MKTERO_PDF_TEXT_SEARCH_TIMEOUT' });
        },
    });
    const writes = [];
    const groups = [];
    const actions = createZoteroAnnotationActions({
        Items: { get: () => ({ isPDFAttachment: () => true }) },
        DataObjectUtilities: { generateKey: () => 'PAGE000' + writes.length },
        Annotations: {
            async saveFromJSON(_item, json) {
                writes.push(json);
                return { key: json.key };
            },
        },
        Notifier: { Queue: class {}, async commit() {} },
    }, { locateText: (...args) => locator.locate(...args) });
    let stored = [];
    const store = {
        get: async () => structuredClone(stored),
        put: async (_id, rows) => { stored = structuredClone(rows); },
    };
    const annotations = new MarkdownLocalAnnotations({
        store, createID: () => 'mapped', createPDFAnnotation: actions.createFromText,
        onPDFAnnotationGroup: (_id, ids) => groups.push(ids),
    });
    t.after(() => {
        annotations.dispose();
        locator.dispose();
    });
    return {
        annotations, actions, store, document, markdown, draft, first, second, writes, groups,
        readerCalls: () => readerCalls,
    };
}

test('synchronizes a mapped cross-page underline without selecting the footnote, chart or repeated text', async t => {
    const fixture = await mappedParagraph(t, { type: 'underline' });
    const { annotations, markdown, document, draft, first, second, writes, groups, store } = fixture;
    await annotations.resolve(42, markdown, document);
    await annotations.create(42, draft);
    await annotations.synchronizationTasks.get(42);

    assert.equal(fixture.readerCalls(), 0);
    assert.deepEqual(writes.map(row => row.text), [first, second]);
    assert.deepEqual(writes.map(row => row.type), ['underline', 'underline']);
    assert.deepEqual(writes.map(row => row.comment), [draft.comment, '']);
    assert.deepEqual(writes.map(row => row.position.pageIndex), [0, 1]);
    assert.deepEqual(writes.map(row => row.position.rects.length), [1, 1]);
    assertRectCloseTo(writes[1].position.rects[0], [72, 697.6, 72 + second.length * 10, 709.6]);
    assert.deepEqual(groups, [['PAGE0000', 'PAGE0001']]);
    assert.deepEqual(await store.get(42), []);
});

test('retries an existing local highlight with the current paragraph map after an unmapped lookup timed out', async t => {
    const fixture = await mappedParagraph(t);
    const { annotations, markdown, document, draft, store, writes } = fixture;
    await annotations.resolve(42, markdown);
    const local = await annotations.create(42, draft);
    await annotations.synchronizationTasks.get(42);
    assert.equal(fixture.readerCalls(), 1);
    assert.equal((await store.get(42)).length, 1);

    const result = await annotations.resolve(42, markdown, document);
    assert.equal(result.matched[0].synchronization.reason, 'search-timeout');
    await annotations.retrySynchronization(42, local.id);
    await annotations.synchronizationTasks.get(42);
    assert.equal(fixture.readerCalls(), 1);
    assert.deepEqual(writes.map(row => row.type), ['highlight', 'highlight']);
    assert.deepEqual(annotations.synchronizedAnnotationIDs(42, local.id), ['PAGE0000', 'PAGE0001']);
    assert.deepEqual(await store.get(42), []);
});

test('keeps the entire selection local if a mapped continuation is missing, misplaced or ambiguous', async t => {
    const continuation = '= 5.45 extra days of statistical life';
    for (const secondPage of [
        [],
        [createTextItem(continuation, { y: 320 })],
        [createTextItem(continuation, { y: 705, hasEOL: true }), createTextItem(continuation, { y: 681 })],
    ]) {
        const fixture = await mappedParagraph(t, { secondPage });
        const { annotations, markdown, document, draft, writes, store } = fixture;
        await annotations.resolve(42, markdown, document);
        const local = await annotations.create(42, draft);
        await annotations.synchronizationTasks.get(42);
        assert.deepEqual(writes, []);
        assert.equal(fixture.readerCalls(), 0);
        const reason = annotations.synchronizationFailures.get(42).get(local.id);
        assert.equal(reason, secondPage.length === 2 ? 'text-ambiguous' : 'text-not-found');
        const [retained] = await store.get(42);
        assert.equal(retained.text, draft.text);
        assert.deepEqual(retained.ranges, draft.ranges);
        assert.equal(retained.pdfPageSelection, undefined);
        assert.equal(retained.pdfTextParts, undefined);
    }
});

test('rechecks the PDF identity on retry and keeps the leading operator when its spacing differs', async t => {
    const fixture = await mappedParagraph(t, {
        secondPage: [createTextItem('=5.45 extra days of statistical life each year.', { y: 700 })],
    });
    const { annotations, markdown, document, draft, writes, store } = fixture;
    await annotations.resolve(42, markdown, { ...document, sourceHash: 'c'.repeat(64) });
    await annotations.create(42, draft);
    await annotations.synchronizationTasks.get(42);
    assert.deepEqual(writes, []);
    assert.equal((await store.get(42)).length, 1);

    await annotations.resolve(42, markdown, { ...document, retryFailed: true });
    await annotations.synchronizationTasks.get(42);
    assert.equal(fixture.readerCalls(), 0);
    assert.deepEqual(writes.map(row => row.text), [fixture.first, fixture.second]);
    assertRectCloseTo(writes[1].position.rects[0], [72, 697.6, 72 + (fixture.second.length - 1) * 10, 709.6]);
});

test('opening the PDF first retries against the offline map and never searches globally on a cache miss', async t => {
    const fixture = await mappedParagraph(t);
    const { actions, store, markdown, document, draft, writes } = fixture;
    const reader = { itemID: 42 };
    let cached;
    let reads = 0;
    const errors = [];
    const restarted = new MarkdownLocalAnnotations({
        store, createPDFAnnotation: actions.createFromText,
        readCachedDocument: async () => {
            reads++;
            if (cached instanceof Error) throw cached;
            return cached;
        },
        onError: error => errors.push(error),
    });
    t.after(() => restarted.dispose());
    const retry = async () => {
        await restarted.synchronizePending(42, { reader });
        await restarted.synchronizationTasks.get(42);
    };
    await retry();
    assert.equal(reads, 0);
    await store.put(42, [{ ...draft, id: 'mktero-old', source: 'markdown' }]);
    const good = { ...document, markdown };
    for (cached of [null, new Error('Cache unavailable'), { ...good, sourceHash: null },
        { ...good, sourceMap: [{ ...document.sourceMap[0], locationRanges: undefined }] },
        { ...good, markdown: 'Changed ' + markdown }, { ...good, sourceHash: 'c'.repeat(64) }]) {
        await retry();
        assert.deepEqual(writes, []);
        assert.equal((await store.get(42)).length, 1);
        assert.equal(fixture.readerCalls(), 0);
    }
    assert.equal(errors[0].message, 'Cache unavailable');
    cached = good;
    await retry();
    assert.deepEqual(writes.map(row => row.position.pageIndex), [0, 1]);
    assert.deepEqual(await store.get(42), []);
    assert.equal(restarted.annotationDocuments.size, 0);
    await store.put(42, [{ ...draft, id: 'mktero-one', source: 'markdown', text: fixture.first,
        ranges: [{ from: draft.ranges[0].from, to: draft.ranges[0].from + fixture.first.length }] }]);
    await retry();
    assert.deepEqual(writes.map(row => row.position.pageIndex), [0, 1, 0]);
    assert.deepEqual(await store.get(42), []);
});

test('opening the PDF first cannot bypass an ambiguous continuation after a restart', async t => {
    const repeated = '= 5.45 extra days of statistical life';
    const fixture = await mappedParagraph(t, { secondPage: [
        createTextItem(repeated, { y: 705, hasEOL: true }), createTextItem(repeated, { y: 681 }),
    ] });
    const { actions, store, markdown, document, draft, writes } = fixture;
    const restarted = new MarkdownLocalAnnotations({
        store, createPDFAnnotation: actions.createFromText,
        readCachedDocument: async () => ({ markdown, ...document }),
    });
    t.after(() => restarted.dispose());
    await store.put(42, [{ ...draft, id: 'mktero-old', source: 'markdown' }]);
    await restarted.synchronizePending(42, { reader: { itemID: 42 } });
    await restarted.synchronizationTasks.get(42);
    assert.equal(restarted.synchronizationFailures.get(42).get('mktero-old'), 'text-ambiguous');
    assert.equal(fixture.readerCalls(), 0);
    assert.deepEqual(writes, []);
    assert.equal((await store.get(42)).length, 1);
});

test('locates each original box separately before combining the two lines on the first page', async t => {
    const parts = [
        { text: 'Start of the', pageIndex: 0, bbox: [90, 80, 950, 140] },
        { text: ' research finding', pageIndex: 0, bbox: [90, 340, 950, 405] },
        { text: ' on the following page', pageIndex: 1, bbox: [90, 80, 950, 140] },
    ];
    const text = parts.map(part => part.text).join('');
    const pdfPageSelection = { sourceHash: 'b'.repeat(64), parts };
    for (const middle of ['Start of the research finding', 'An unrelated chart']) {
        const locator = await createSyntheticLocator([[
            createTextItem('Start of the', { y: 700, hasEOL: true }),
            createTextItem(middle, { y: 600, hasEOL: true }),
            createTextItem('research finding', { y: 500 }),
        ], [createTextItem('on the following page')]]);
        t.after(() => locator.dispose());
        const result = await locator.locate(42, text, { pdfPageSelection });
        assert.deepEqual(result.segments.map(row => row.text), ['Start of the research finding', 'on the following page']);
        const rects = result.segments[0].position.rects;
        assert.equal(rects.length, 2);
        assertRectCloseTo(rects[0], [72, 697.6, 192, 709.6]);
        assertRectCloseTo(rects[1], [72, 497.6, 232, 509.6]);
    }
});

test('keeps the last selected comma and separate body lines when a panel font misencodes separators', async t => {
    const first = 'Across the experiments';
    const title = 'A. Annual changes in output, income, and population';
    const body = 'we found stable growth.';
    const locator = await createSyntheticLocator([[createTextItem(first)], [
        createTextItem('A\x16\x19Annual\x19changes\x19', { y: 700, hasEOL: true }),
        createTextItem('in\x19output\x04\x19', { y: 680, hasEOL: true }),
        createTextItem('income\x04\x19and\x19population', { y: 660, hasEOL: true }),
        createTextItem('Intervening chart', { y: 510, hasEOL: true }),
        createTextItem(body, { y: 350 }),
    ]]);
    t.after(() => locator.dispose());
    const selection = title + ' ' + body;
    const markdown = first + ' ' + selection;
    const from = first.length + 1;
    const split = from + title.length;
    const locations = [
        { pageIndex: 0, bbox: [80, 80, 950, 150] },
        { pageIndex: 1, bbox: [80, 80, 600, 190] },
        { pageIndex: 1, bbox: [80, 520, 950, 600] },
    ];
    const sourceMap = [{
        type: 'text', markdownFrom: 0, markdownTo: markdown.length, locations,
        locationRanges: [
            { markdownFrom: 0, markdownTo: first.length, location: locations[0] },
            { markdownFrom: from, markdownTo: split, location: locations[1] },
            { markdownFrom: split + 1, markdownTo: markdown.length, location: locations[2] },
        ],
    }];
    function locateRange(start, end) {
        const text = markdown.slice(start, end);
        const draft = { text, ranges: [{ from: start, to: end }] };
        return locator.locate(42, text, { pdfPageSelection: mappedPageSelection({ sourceMap, markdown }, draft) });
    }
    const short = title.slice(0, title.lastIndexOf(',') + 1);
    for (const heading of [short, title]) {
        const end = heading === short ? from + short.length : markdown.length;
        const result = await locateRange(0, end);
        assert.deepEqual(result.segments.map(row => row.text), [first, markdown.slice(from, end)]);
        const rects = result.segments[1].position.rects;
        assert.equal(rects.length, heading === short ? 3 : 4);
        const lastLine = heading === short ? 'income,' : 'income, and population';
        assertRectCloseTo(rects[2], [72, 657.6, 72 + lastLine.length * 10, 669.6]);
        const single = await locator.locate(42, heading, { pdfPageIndexHint: 1 });
        assert.deepEqual(single.position.rects, rects.slice(0, 3));
    }

    // Starting on the second page still crosses the chart between its two boxes.
    const result = await locateRange(from, markdown.length);
    assert.equal(result.text, selection);
    assert.equal(result.segments, undefined);
    assert.equal(result.position.pageIndex, 1);
    assert.equal(result.position.rects.length, 4);
    assertRectCloseTo(result.position.rects[3], [72, 347.6, 72 + body.length * 10, 359.6]);
});

test('uses adjacent words to verify an encoded separator without including them in a short underline', async t => {
    const locator = await createSyntheticLocator([[
        createTextItem('A\x16\x19Annual\x19changes\x19in\x19production'),
    ]]);
    t.after(() => locator.dispose());
    for (const [text, prefix, suffix] of [
        ['A.', '', ' Annual changes in production'],
        ['A. Annual', '', ' changes in production'],
        ['in production', 'A. Annual changes ', ''],
    ]) {
        const result = await locator.locate(42, text, { textQuote: { prefix, suffix } });
        const start = 72 + prefix.length * 10;
        assertRectCloseTo(result.position.rects[0], [start, 697.6, start + text.length * 10, 709.6]);
        await assert.rejects(locator.locate(42, text), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
    await assert.rejects(locator.locate(42, 'A.', { textQuote: { suffix: ' Perennial changes in production' } }),
        { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
});

test('a repeated word in an encoded title stays in its mapped panel when saving and reopening', async t => {
    const first = 'Previous page.';
    const title = 'A. Changes in manufacturing and services';
    const other = 'B. Changes in manufacturing and sales';
    const markdown = first + ' ' + title + '\n\n' + other;
    const start = first.length + 1;
    const end = start + title.length;
    const locations = [
        { pageIndex: 0, bbox: [80, 80, 950, 150] },
        { pageIndex: 1, bbox: [80, 80, 950, 150] },
    ];
    const sourceMap = [{
        type: 'text', markdownFrom: 0, markdownTo: end, locations,
        locationRanges: [
            { markdownFrom: 0, markdownTo: start - 1, location: locations[0] },
            { markdownFrom: start, markdownTo: end, location: locations[1] },
        ],
    }, {
        type: 'text', markdownFrom: end + 2, markdownTo: markdown.length,
        locations: [{ pageIndex: 1, bbox: [80, 450, 950, 530] }],
    }];
    const locator = await createSyntheticLocator([[createTextItem(first)], [
        createTextItem('A\x16\x19Changes\x19in\x19', { y: 700, hasEOL: true }),
        createTextItem('manufacturing\x19and\x19services', { y: 684, hasEOL: true }),
        createTextItem(other, { y: 400 }),
    ]]);
    t.after(() => locator.dispose());
    for (const text of ['in', 'Changes', 'Changes in manufacturing']) {
        const from = markdown.indexOf(text, start);
        const ranges = [{ from, to: from + text.length }];
        const result = await locator.locate(42, text, {
            pdfPageIndexHint: 1, textQuote: createMarkdownAnnotationTextQuote(markdown, ranges),
            pdfPageSelection: mappedPageSelection({ sourceMap, markdown }, { text, ranges }),
        });
        assert.equal(result.position.rects[0][0], 72 + (from - start) * 10);
        assert.ok(result.position.rects.every(rect => rect[1] > 670));
        const annotation = { id: 'PANEL', pageIndex: 1, text, sortIndex: result.sortIndex, type: 'underline' };
        const overlay = new MarkdownAnnotationOverlay({
            extractor: { extract: async () => [annotation] },
            locateTextQuote: (id, item, candidateQuotes) => locator.locateTextQuote(id, item.text, {
                pdfPageIndexHint: item.pageIndex, sortIndex: item.sortIndex, candidateQuotes,
            }),
        });
        const restored = await overlay.resolve(42, markdown, { sourceMap });
        assert.deepEqual(restored.matched[0]?.ranges, ranges);
    }
});

test('requires consistent encoded separators, all letters and an unambiguous location inside the box', async t => {
    const text = 'B. Mean volume, annual change';
    const encoded = 'B\x12\x18Mean\x18volume\x05\x18annual\x18change';
    const bbox = [80, 80, 950, 180];
    const selection = (value, box = bbox) => ({ pdfPageSelection: { parts: [{ text: value, pageIndex: 0, bbox: box }] } });
    for (const [actual, selected] of [
        [encoded.replace('\x05', '\x12'), text],
        [encoded.replace('\x05', ';'), text],
        [encoded.replace('volume', 'volumes'), text],
        [encoded.replace('volume', '5\x055'), text.replace('volume', '5.5')],
        [encoded.replace('volume', '5\x055'), text.replace('volume', '5,5')],
        [encoded.replaceAll('\x18', ' '), text],
    ]) {
        const locator = await createSyntheticLocator([[createTextItem(actual)]]);
        t.after(() => locator.dispose());
        await assert.rejects(locator.locate(42, selected, selection(selected)), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
    for (const second of [text, encoded]) {
        const locator = await createSyntheticLocator([[
            createTextItem(encoded, { y: 700, hasEOL: true }), createTextItem(second, { y: 670 }),
        ]]);
        t.after(() => locator.dispose());
        await assert.rejects(locator.locate(42, text, selection(text)), { code: 'MKTERO_PDF_TEXT_AMBIGUOUS' });
        const onlyFirst = await locator.locate(42, text, selection(text, [80, 80, 950, 130]));
        assertRectCloseTo(onlyFirst.position.rects[0], [72, 697.6, 72 + text.length * 10, 709.6]);
    }
});

test('rejects lost signs and decimal points even if the formula key or a substring matches', async t => {
    const first = 'The result was';
    for (const [text, pdf] of [
        ['−5.45 million dollars annually', '5.45 million dollars annually'],
        ['5.45 million dollars annually', '−5.45 million dollars annually'],
        ['= 5.45 × the previous amount', '= 545 × the previous amount'],
        ['= 4/5 × the previous amount', '= 45 × the previous amount'],
    ]) {
        const locator = await createSyntheticLocator([[createTextItem(first)], [createTextItem(pdf)]]);
        t.after(() => locator.dispose());
        const bbox = [50, 50, 950, 180];
        await assert.rejects(locator.locate(42, first + ' ' + text, {
            pdfPageSelection: { sourceHash: 'b'.repeat(64), parts: [
                { text: first, pageIndex: 0, bbox }, { text, pageIndex: 1, bbox },
            ] },
        }), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
});

test('unmapped formula and approximate prose matches also preserve signed and decimal values', async t => {
    for (const [selected, actual] of [
        ['−5.45 million dollars annually', '5.45 million dollars annually'],
        ['= 5.45 × the previous amount', '= 545 × the previous amount'],
        ['The result for the budget is −5.45 million dollars annually',
            'The result for the budget is 5.45 million dollars annually'],
    ]) {
        const head = 'Results for the previous period are expected to be';
        const locator = await createSyntheticLocator([[createTextItem(head)], [createTextItem(actual)]]);
        t.after(() => locator.dispose());
        await assert.rejects(locator.locate(42, selected), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
        await assert.rejects(locator.locate(42, head + ' ' + selected), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
});

function formulaItems({ exponent = '"', rise = 4, size = 8, gap = 0, y = 700 } = {}) {
    const script = (text, x, offset) => ({
        ...createTextItem(text, { width: 5, height: size, transform: [size, 0, 0, size, x, y + offset] }),
        fontName: 'F2',
    });
    return [
        createTextItem('The scale ranges from ∼', { x: 72, y, width: 128 }),
        createTextItem('10', { x: 200, y, width: 14 }),
        script(exponent, 214 + gap, rise),
        createTextItem(' − 10', { x: 219, y, width: 26 }),
        script('#', 245, 4),
        createTextItem(' 𝑅', { x: 250, y, width: 12 }),
        script('$', 262, -2.4),
        createTextItem('for nearby sources.', { x: 267, y, width: 100, hasEOL: true }),
    ];
}

test('uses script geometry when an embedded math font extracts exponents and subscripts as punctuation', async t => {
    const locator = await createSyntheticLocator([[
        createTextItem('Unrelated header', { y: 765, hasEOL: true }),
        ...formulaItems(),
    ]]);
    t.after(() => locator.dispose());
    for (const formula of ['\\sim10^{3}-10^{4}R_{g}', '～ 1 0 ^ { 3 } - 1 0 ^ { 4 } R _ { g }']) {
        const text = 'The scale ranges from ' + formula + ' for nearby sources';
        const located = await locator.locate(42, text);
        assert.equal(located.text, text);
        assert.equal(located.position.pageIndex, 0);
        assert.equal(located.position.rects[0][0], 72);
        assert.ok(located.position.rects.at(-1)[2] > 350);
        assert.ok(located.position.rects.every(rect => rect[3] < 720));
        const mapped = await locator.locate(42, text, { pdfPageSelection: {
            parts: [{ text, pageIndex: 0, bbox: [60, 80, 920, 150] }],
        } });
        assert.deepEqual(mapped, located);
    }
});

test('keeps a short formula in its original paragraph when another page has a tighter spelling', async t => {
    const locator = await createSyntheticLocator([
        [createTextItem('Measured radius (∼ 0.1 − 0.3 pc) at the center')],
        [createTextItem('A later result ∼0.1-0.3 for another object')],
    ]);
    t.after(() => locator.dispose());
    const textQuote = { prefix: 'Measured radius (', suffix: ' pc) at the center' };
    const located = await locator.locate(42, '\\sim0.1-0.3', { pdfPageIndexHint: 0, textQuote });
    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    assert.equal(located.position.rects[0][0], 242);
    assert.equal(located.position.rects[0][2], 352);
});

test('keeps a selected hyphen and final punctuation around formula prose', async t => {
    const locator = await createSyntheticLocator([[
        createTextItem('sub-parsec radius (∼ 0.1 − 0.3 pc). Next'),
    ]]);
    t.after(() => locator.dispose());
    const { position } = await locator.locate(42, '-parsec radius (\\sim0.1-0.3 pc).');
    assert.equal(position.rects[0][0], 102);
    assert.equal(position.rects[0][2], 72 + 'sub-parsec radius (∼ 0.1 − 0.3 pc).'.length * 10);
});

test('verifies multiple unreadable subscript glyphs against the TeX script length and the base', async t => {
    const locator = await createSyntheticLocator([[
        createTextItem('Below the threshold 𝑚̇', { x: 72, width: 120 }),
        createTextItem('()*+', { width: 14, height: 8, transform: [8, 0, 0, 8, 192, 697.6] }),
        createTextItem(' ∼ 0.01', { x: 206, width: 44 }),
    ]]);
    t.after(() => locator.dispose());
    const text = 'Below the threshold \\dot{m}_{crit}\\sim0.01';
    const located = await locator.locate(42, text);
    assert.equal(located.position.rects.at(-1)[2], 250);
    for (const invalid of [text.replace('crit', 'max'), text.replace('0.01', '001'), text.replace('{m}', '{n}')]) {
        await assert.rejects(locator.locate(42, invalid), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
});

test('includes the leading subscript in a long selection even when the prose can match by itself', async t => {
    const rest = 'when the gas cools and the inner flow rapidly changes over the following years in the model';
    const locator = await createSyntheticLocator([[
        createTextItem('𝑚̇', { x: 72, width: 10 }),
        createTextItem('()*+', { width: 14, height: 8, transform: [8, 0, 0, 8, 82, 697.6] }),
        createTextItem(' ∼ 0.01, ' + rest, { x: 96, width: 420 }),
    ]]);
    t.after(() => locator.dispose());
    const text = '\\dot{m}_{crit}\\sim0.01, ' + rest;
    const located = await locator.locate(42, text, { pdfPageIndexHint: 0 });
    assert.equal(located.position.rects[0][0], 72);
    assert.equal(located.position.rects[1][0], 82);
});

test('a long prose match cannot override a conflicting exponent or a baseline mark', async t => {
    const tail = ' during the observations of these sources over several years in the original survey.';
    const text = 'Measured at 10^{6}' + tail;
    for (const [glyph, rise] of [['8', 4], ['!', 0], ['−', 4], ['!', 4]]) {
        const locator = await createSyntheticLocator([[
            createTextItem('Measured at 10', { width: 100 }),
            createTextItem(glyph, { width: 5, height: 8, transform: [8, 0, 0, 8, 172, 700 + rise] }),
            createTextItem(tail, { x: 177, width: 360 }),
        ]]);
        t.after(() => locator.dispose());
        if (glyph === '!' && rise === 4) {
            assert.equal((await locator.locate(42, text)).position.rects.length, 3);
        }
        else {
            await assert.rejects(locator.locate(42, text), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
        }
    }
});

test('highlights a selection across a square root and stacked scripts, including a drag ending inside a word', async t => {
    const locator = await createSyntheticLocator([[
        createTextItem('Measurements at √𝒔 = 8 TeV with jets', { y: 760, hasEOL: true }),
        createTextItem('and events at 20.3 fb−1 recorded at ', { y: 700, hasEOL: true }),
        createTextItem('√', { x: 72, y: 688 }),
        createTextItem('𝑠 = 8 TeV collected in the detector', { x: 82, y: 680, hasEOL: true }),
        createTextItem('with 𝑝j', { y: 660, hasEOL: true }),
        createTextItem('T > 25 GeV. Events are classified', { y: 643 }),
    ]]);
    t.after(() => locator.dispose());
    const formula = '\\sqrt{s} = 8 \\, TeV';
    const text = 'nd events at 20.3 \\, fb^{-1} recorded at ' + formula
        + ' collected in the detector with p_{T}^{j} > 25 \\, GeV. Events are cla';
    const located = await locator.locate(42, text, { pdfPageIndexHint: 0 });
    assert.equal(located.text, text);
    assert.equal(located.position.rects[0][0], 82);
    assert.equal(located.position.rects.at(-1)[2], 72 + 'T > 25 GeV. Events are cla'.length * 10);
    const short = await locator.locate(42, formula, { textQuote: {
        prefix: 'recorded at ', suffix: ' collected in the detector',
    } });
    // The root is drawn down from its bar, above the baseline of s.
    assertRectCloseTo(short.position.rects[0], [72, 676, 82, 688]);
    assert.equal(short.position.rects.at(-1)[2], 82 + 's = 8 TeV'.length * 10);
    for (const conflict of [text.replace('20.3', '203'), text.replace('= 8', '= 9'), text.replace('> 25', '< 25')]) {
        await assert.rejects(locator.locate(42, conflict), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
});

test('keeps the ordinary font box for a square root on the same baseline as its argument', async t => {
    const locator = await createSyntheticLocator([[
        createTextItem('√', { x: 72 }),
        createTextItem('𝑠 = 8 TeV recorded', { x: 82 }),
    ]]);
    t.after(() => locator.dispose());
    const located = await locator.locate(42, '\\sqrt{s} = 8 TeV recorded');
    assertRectCloseTo(located.position.rects[0], [72, 697.6, 82 + 's = 8 TeV recorded'.length * 10, 709.6]);
});

test('an approximate paragraph match cannot add or remove a square root', async t => {
    const prefix = 'The total energy available for this measurement is represented by the parameter ';
    const suffix = ' GeV leading to a larger cross section in the experiment.';
    for (const [selected, actual] of [['s=8', '√s=8'], ['√s=8', 's=8'], ['√s=8', '√s=9']]) {
        const locator = await createSyntheticLocator([[createTextItem(prefix + actual + suffix)]]);
        t.after(() => locator.dispose());
        await assert.rejects(locator.locate(42, prefix + selected + suffix), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
});

test('matches a Greek minus next to a radical and rejects a deleted or changed operator', async t => {
    const locator = await createSyntheticLocator([[
        createTextItem('Distance in the (𝜂 − 𝜙) plane is Δ𝑅 = √(Δ𝜙) 2 + (Δ𝜂) 2.'),
    ]]);
    t.after(() => locator.dispose());
    const text = 'Distance in the (\\eta - \\phi) plane is \\Delta R = \\sqrt{(\\Delta\\phi)^2 + (\\Delta\\eta)^2}.';
    const result = await locator.locate(42, text);
    assert.equal(result.position.rects.length, 1);
    for (const changed of [text.replace('-', ''), text.replace('-', '+'), text.replace('\\sqrt', '')]) {
        await assert.rejects(locator.locate(42, changed), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
});

test('locates an isolated parenthesized formula at a footnote boundary only if unique', async t => {
    const glyphs = 'Δ𝑅 = √\uFE01(Δ𝜙) 2 + (Δ𝜂) 2';
    const formula = '\\Delta R = \\sqrt{(\\Delta\\phi)^2 + (\\Delta\\eta)^2}';
    const locator = await createSyntheticLocator([[createTextItem(glyphs)]]);
    t.after(() => locator.dispose());
    const result = await locator.locate(42, formula, {
        pdfPageIndexHint: 0, textQuote: { prefix: 'Text on the previous page', suffix: 'Following section' },
    });
    assert.equal(result.position.rects[0][2], 72 + [...glyphs].length * 10);
    const repeated = await createSyntheticLocator([[
        createTextItem(glyphs, { y: 700, hasEOL: true }), createTextItem(glyphs, { y: 660 }),
    ]]);
    t.after(() => repeated.dispose());
    await assert.rejects(repeated.locate(42, formula), { code: 'MKTERO_PDF_TEXT_AMBIGUOUS' });
    await assert.rejects(locator.locate(42, '\\Delta R'), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
});

test('restores a repeated square root at the saved PDF offset after reopening Markdown', async t => {
    const formula = '\\sqrt{s} = 8';
    const markdown = 'Measurements recorded at $' + formula + '$ with photon jets.\n\n'
        + 'Independent events at $' + formula + '$ with electron jets.';
    const locator = await createSyntheticLocator([[
        createTextItem('Measurements recorded at √𝒔 = 8 with photon jets.', { y: 750, hasEOL: true }),
        createTextItem('Independent events at √𝑠 = 8 with electron jets.'),
    ]]);
    t.after(() => locator.dispose());
    for (const from of [markdown.indexOf('$'), markdown.lastIndexOf('$' + formula)]) {
        const ranges = [{ from, to: from + formula.length + 2 }];
        const result = await locator.locate(42, formula, {
            pdfPageIndexHint: 0, textQuote: createMarkdownAnnotationTextQuote(markdown, ranges),
        });
        const annotation = { id: 'ROOT', pageIndex: 0, text: formula, sortIndex: result.sortIndex, type: 'highlight' };
        const overlay = new MarkdownAnnotationOverlay({
            extractor: { extract: async () => [annotation] },
            locateTextQuote: (id, item, candidateQuotes) => locator.locateTextQuote(id, item.text, {
                pdfPageIndexHint: 0, sortIndex: item.sortIndex, candidateQuotes,
            }),
        });
        assert.deepEqual((await overlay.resolve(42, markdown)).matched[0]?.ranges, ranges);
        annotation.sortIndex = '00000|000001|00010';
        assert.equal((await overlay.resolve(42, markdown)).unmatched[0]?.reason, 'ambiguous');
    }
});

test('checks prose around a short formula and returns only its original PDF glyphs', async t => {
    const locator = await createSyntheticLocator([formulaItems()]);
    t.after(() => locator.dispose());
    const text = '\\sim10^{3}-10^{4}R_{g}';
    const textQuote = { prefix: 'The scale ranges from ', suffix: ' for nearby sources.' };
    const located = await locator.locate(42, text, { textQuote });
    assert.equal(located.position.rects.at(-1)[2], 267);
    assert.ok(located.position.rects[0][0] > 180);
    await assert.rejects(locator.locate(42, text), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
});

test('script recovery rejects ordinary punctuation, wrong positions, readable conflicts and repeated passages', async t => {
    const text = 'The scale ranges from \\sim10^{3}-10^{4}R_{g}';
    for (const options of [
        { rise: 0 }, { rise: -3 }, { size: 12 }, { gap: 10 },
        { exponent: '7' }, { exponent: '−' }, { exponent: '+' }, { exponent: '#' },
    ]) {
        const locator = await createSyntheticLocator([formulaItems(options)]);
        t.after(() => locator.dispose());
        await assert.rejects(locator.locate(42, text), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
    const repeated = await createSyntheticLocator([[...formulaItems(), ...formulaItems({ y: 620 })]]);
    t.after(() => repeated.dispose());
    await assert.rejects(repeated.locate(42, text), { code: 'MKTERO_PDF_TEXT_AMBIGUOUS' });
    const conflict = await createSyntheticLocator([[
        ...formulaItems({ exponent: '−' }), ...formulaItems({ y: 620 }),
    ]]);
    t.after(() => conflict.dispose());
    await assert.rejects(conflict.locate(42, text), { code: 'MKTERO_PDF_TEXT_AMBIGUOUS' });
    for (const wrong of ['10^{3}+10^{4}', '1.0^{3}-10^{4}', '10^{3}10^{4}', '10^{32}-10^{4}']) {
        const selected = text.replace('10^{3}-10^{4}', wrong);
        await assert.rejects(repeated.locate(42, selected), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
});

test('keeps a literal compound and a wrapped copy ambiguous in the same mapped region', async t => {
    const locator = await createSyntheticLocator([[
        createTextItem('well-being and health', { y: 705, hasEOL: true }),
        createTextItem('well-', { y: 680, hasEOL: true }),
        createTextItem('being and health', { y: 660 }),
    ], [createTextItem('contribute to success')]]);
    t.after(() => locator.dispose());
    const bbox = [50, 50, 950, 200];
    await assert.rejects(locator.locate(42, 'well-being and health contribute to success', {
        pdfPageSelection: { sourceHash: 'b'.repeat(64), parts: [
            { text: 'well-being and health', pageIndex: 0, bbox },
            { text: 'contribute to success', pageIndex: 1, bbox },
        ] },
    }), { code: 'MKTERO_PDF_TEXT_AMBIGUOUS' });
});

test('keeps the original Chinese selection on each page when an older cache has no precise page map', async t => {
    const locator = await createSyntheticLocator([
        [createTextItem('为了检验跨⻚段落能否完整同步，')],
        [createTextItem('我们在下⼀⻚继续阅读同⼀句话。')],
    ]);
    t.after(() => locator.dispose());
    const parts = ['为了检验跨页段落能否完整同步，', '我们在下一页继续阅读同一句话。'];
    const located = await locator.locate(42, parts.join(''));
    assert.deepEqual(located.segments.map(segment => segment.text), parts);
});

test('refuses a highlight that would omit a visible zero-width text item', async t => {
    const locator = await createSyntheticLocator([[
        createTextItem('ABC'), createTextItem('DEF', { x: 102, width: 0 }),
        createTextItem('GHI', { x: 132 }),
    ]]);
    t.after(() => locator.dispose());
    await assert.rejects(locator.locate(42, 'ABCDEFGHI'), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
});

test('locates cross-page text across repeated headers and page numbers', async () => {
    const runningHeader = 'WikiSkill: Compiling Agent Experience into Persistent Knowledge for Skill Evolution';
    const locator = await createSyntheticLocator([
        [
            createTextItem(runningHeader, { y: 780, hasEOL: true }),
            createTextItem(
                'Wiki Layer (wiki/) This layer compiles raw traces into structured, '
                    + 'compounding knowledge and is maintained throughout skill evolution. '
                    + 'It contains a pattern directory (patterns/) populated',
                { y: 100, width: 900, hasEOL: true }
            ),
            createTextItem('1', { y: 55, hasEOL: true }),
        ],
        [
            createTextItem(runningHeader, { y: 780, hasEOL: true }),
            createTextItem(
                'with individual markdown files that document specific failure modes '
                    + 'and successful strategies, along with actionable workarounds.',
                { y: 740, width: 900, hasEOL: true }
            ),
            createTextItem('2', { y: 55, hasEOL: true }),
        ],
    ]);

    const located = await locator.locate(
        42,
        'Wiki Layer (wiki/) This layer compiles raw traces into structured, '
            + 'compounding knowledge and is maintained throughout skill evolution. '
            + 'It contains a pattern directory (patterns/) populated with individual '
            + 'markdown files that document specific failure modes and successful '
            + 'strategies, along with actionable workarounds.',
        { pdfPageIndexHint: 0 }
    );

    assert.deepEqual(
        located.segments.map(segment => segment.position.pageIndex),
        [0, 1]
    );
    assert.match(located.segments[0].text, /populated$/u);
    assert.match(located.segments[1].text, /^with individual/u);
    locator.dispose();
});

test('locates cross-page text split by a publisher watermark longer than the chrome window', async () => {
    // Portland Press stamps every page with a copyright line, the printed page
    // number and a download line naming the user and date. Together they run
    // past the fixed chrome window, so the page-break walk must recognize them
    // as chrome instead of treating the split as a mismatch.
    const copyrightLine = '\u00a9 2023 The Author(s). Published by Portland Press Limited '
        + 'on behalf of the Biochemical Society';
    const downloadLine = 'Downloaded from http://portlandpress.com/clinsci/article-pdf/'
        + '137/11/881/947163/cs-2022-0713c.pdf by Shanghai Jiaotong University user '
        + 'on 15 June 2023';
    const locator = await createSyntheticLocator([
        [
            createTextItem(
                'Notably, mechanical ventilation was independently associated with 30-day '
                    + 'mortality. Delirium has also been shown to be associated with a',
                { y: 120, width: 900, hasEOL: true }
            ),
            createTextItem(copyrightLine, { y: 70, width: 700, hasEOL: true }),
            createTextItem('883', { y: 60, hasEOL: true }),
            createTextItem(downloadLine, { y: 48, width: 900, hasEOL: true }),
        ],
        [
            createTextItem(
                'significant increase in mortality in critically ill patients with cancer.',
                { y: 740, width: 900, hasEOL: true }
            ),
            createTextItem(copyrightLine, { y: 70, width: 700, hasEOL: true }),
            createTextItem('884', { y: 60, hasEOL: true }),
            createTextItem(downloadLine, { y: 48, width: 900, hasEOL: true }),
        ],
    ]);

    const located = await locator.locate(
        42,
        'Notably, mechanical ventilation was independently associated with 30-day '
            + 'mortality. Delirium has also been shown to be associated with a '
            + 'significant increase in mortality in critically ill patients with cancer.',
        { pdfPageIndexHint: 0 }
    );

    assert.deepEqual(
        located.segments.map(segment => segment.position.pageIndex),
        [0, 1]
    );
    assert.match(located.segments[0].text, /associated with a$/u);
    assert.match(located.segments[1].text, /^significant increase/u);
    locator.dispose();
});

test('locates cross-page text when the watermark line is split across items', async () => {
    // PDF.js emits the copyright mark, the year and the publisher as separate
    // text items, so chrome must be recognized per visual line, not per item.
    const locator = await createSyntheticLocator([
        [
            createTextItem(
                'The cohort showed a marked increase in mortality and was associated with a',
                { y: 120, width: 900, hasEOL: true }
            ),
            createTextItem('\u00a9', { x: 72, y: 40, width: 8 }),
            createTextItem(' ', { x: 80, y: 40, width: 4 }),
            createTextItem(
                '2023 The Author(s). Published by Portland Press Limited on behalf of the Biochemical Society',
                { x: 84, y: 40, width: 400 }
            ),
            createTextItem('884', { x: 500, y: 40, width: 20, hasEOL: true }),
            createTextItem(
                'Downloaded from http://portlandpress.com/clinsci/article-pdf/137/11/881/947163/cs-2022-0713c.pdf '
                    + 'by Example University user on 15 June 2023',
                { y: 28, width: 700, hasEOL: true }
            ),
        ],
        [
            createTextItem(
                'significant rise in late complications among the survivors.',
                { y: 740, width: 900, hasEOL: true }
            ),
        ],
    ]);

    const located = await locator.locate(
        42,
        'The cohort showed a marked increase in mortality and was associated with a '
            + 'significant rise in late complications among the survivors.',
        { pdfPageIndexHint: 0 }
    );

    assert.deepEqual(
        located.segments.map(segment => segment.position.pageIndex),
        [0, 1]
    );
    locator.dispose();
});

for (const layout of [
    { name: 'a long top declaration emitted after the body', side: 'top', order: 'after' },
    { name: 'a reversed-fragment footer emitted before the body', side: 'bottom', order: 'before' },
    { name: 'a top running notice interleaved with the body', side: 'top', order: 'middle' },
]) {
    test(`locates a three-page passage across ${layout.name}`, async () => {
        const body = [
            'The optical sensor measured a reproducible response and the comparison ',
            'continued across the calibration series before the final estimate ',
            'confirmed agreement with the independent validation measurements.',
        ];
        const notice = [
            'Archive edition: Measurements and Methods. Manuscript status: accepted for public circulation.',
            'The contributors retain distribution rights under the repository access agreement and its current terms.',
            'Record identifier: 10.9999/methods.2031.042. Release date: 17 September 2031. Supplementary material accompanies this record.',
        ];
        const pageItems = body.map((text, pageIndex) => {
            const stamp = repeatedMarginNotice(notice, layout.side, pageIndex);
            const split = text.indexOf(' ', 28);
            const first = createTextItem(text.slice(0, split), { y: 500, hasEOL: true });
            const rest = createTextItem(text.slice(split + 1).trimEnd(), { y: 480, hasEOL: true });
            return layout.order === 'before' ? [...stamp, first, rest]
                : layout.order === 'middle' ? [first, ...stamp, rest]
                    : [first, rest, ...stamp];
        });
        const locator = await createSyntheticLocator(pageItems);
        try {
            const located = await locator.locate(42, body.join(''), { pdfPageIndexHint: 0 });
            assert.deepEqual(located.segments.map(segment => segment.position.pageIndex), [0, 1, 2]);
            located.segments.forEach((segment, pageIndex) => {
                assert.equal(segment.text.replace(/\s+/gu, ' ').trim(), body[pageIndex].trim());
                assert.equal(segment.position.rects.length, 2);
                assert.ok(segment.position.rects.every(rect => rect[1] > 470 && rect[3] < 520));
            });
        }
        finally {
            locator.dispose();
        }
    });
}

test('locates a cross-page passage across alternating running titles and changing page numbers', async () => {
    const bodies = [
        'An experiment in computational chemistry starts with a verified structure',
        'and evaluates the candidate configurations before comparing their energies',
        'against an independently measured reference for the same molecular system.',
    ];
    const pages = bodies.map((body, pageIndex) => [
        createTextItem(pageIndex % 2 ? 'Computational Methods / Analysis' : 'Molecular Systems / Research', {
            y: 775, width: 320, hasEOL: true,
        }),
        createTextItem(body, { y: 400, width: 550, hasEOL: true }),
        createTextItem('Research archive / volume twelve', { x: 72, y: 28, width: 300 }),
        createTextItem(String(pageIndex + 1), { x: 510, y: 28, width: 12, hasEOL: true }),
    ]);
    // The fourth page repeats the odd-page running title without contributing
    // any part of the selected passage.
    pages.push([
        createTextItem('Computational Methods / Analysis', { y: 775, width: 320, hasEOL: true }),
        createTextItem('A separate appendix follows here.', { y: 400, hasEOL: true }),
        createTextItem('Research archive / volume twelve', { x: 72, y: 28, width: 300 }),
        createTextItem('4', { x: 510, y: 28, width: 12, hasEOL: true }),
    ]);
    const locator = await createSyntheticLocator(pages);
    try {
        const located = await locator.locate(42, bodies.join(' '));
        assert.deepEqual(located.segments.map(segment => segment.position.pageIndex), [0, 1, 2]);
        located.segments.forEach((segment, index) => assert.equal(segment.text, bodies[index]));
    }
    finally {
        locator.dispose();
    }
});

test('keeps repeated body paragraphs and body DOI or license text between cross-page fragments', async () => {
    const omitted = 'This ordinary body paragraph discusses licensing and the DOI '
        + 'https://doi.org/10.9999/research.2032.17 as scientific evidence, rather than as a page notice. '
        + 'The full analysis remains part of the experimental argument and must not be skipped. '
        + 'Its repeated wording does not turn the paragraph into page chrome.';
    const locator = await createSyntheticLocator([
        [
            createTextItem('Measurements at the first site revealed a persistent signal', { y: 650, hasEOL: true }),
            createTextItem(omitted, { y: 500, width: 500, hasEOL: true }),
        ],
        [
            createTextItem('that was also detected at the independent second site.', { y: 650, hasEOL: true }),
            createTextItem(omitted, { y: 500, width: 500, hasEOL: true }),
        ],
    ]);
    try {
        await assert.rejects(locator.locate(42,
            'Measurements at the first site revealed a persistent signal '
                + 'that was also detected at the independent second site.'),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND');
    }
    finally {
        locator.dispose();
    }
});

test('does not classify a unique edge paragraph as a repeated page notice', async () => {
    const extra = 'Additional experimental evidence at the page edge establishes an essential constraint. '
        + 'It is unique to this section, contains the DOI 10.9999/observations and discusses a license. '
        + 'The next page does not repeat these observations and their actual scientific role must be preserved. '
        + 'Removing this paragraph would join two unrelated conclusions.';
    const locator = await createSyntheticLocator([
        [
            createTextItem('A result from the first measurement requires careful interpretation', { y: 500, hasEOL: true }),
            createTextItem(extra, { y: 25, width: 500, hasEOL: true }),
        ],
        [createTextItem('because the independent sample differs in its preparation.', { y: 500, hasEOL: true })],
    ]);
    try {
        await assert.rejects(locator.locate(42,
            'A result from the first measurement requires careful interpretation '
                + 'because the independent sample differs in its preparation.'),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND');
    }
    finally {
        locator.dispose();
    }
});

test('keeps repeated cross-page passages ambiguous after excluding repeated margin notices', async () => {
    const first = 'The shared experimental observation begins at the selected passage';
    const second = 'and ends with the same validation outcome in both sections.';
    const notice = ['Journal of Independent Replication / public archive edition'];
    const locator = await createSyntheticLocator([first, second, first, second].map((body, index) => [
        createTextItem(body, { y: 400, hasEOL: true }),
        ...repeatedMarginNotice(notice, 'top', index),
    ]));
    try {
        await assert.rejects(locator.locate(42, `${first} ${second}`),
            error => error?.code === 'MKTERO_PDF_TEXT_AMBIGUOUS');
        const located = await locator.locate(42, `${first} ${second}`, { pdfPageIndexHint: 2 });
        assert.deepEqual(located.segments.map(segment => segment.position.pageIndex), [2, 3]);
    }
    finally {
        locator.dispose();
    }
});

test('keeps a recurring first body line when it continues directly into the next line', async () => {
    const repeated = 'A recurring experimental description remains part of the scientific argument';
    const head = 'The selected conclusion on this page continues with the following evidence';
    const tail = 'and its continuation provides the necessary independent confirmation.';
    const locator = await createSyntheticLocator([
        [
            createTextItem(repeated, { y: 755, hasEOL: true }),
            createTextItem('followed directly by ordinary reading text.', { y: 741, hasEOL: true }),
            createTextItem(head, { y: 400, hasEOL: true }),
        ],
        [
            createTextItem(repeated, { y: 755, hasEOL: true }),
            createTextItem(tail, { y: 741, hasEOL: true }),
        ],
    ]);
    try {
        const located = await locator.locate(42, `${head} ${repeated} ${tail}`);
        assert.deepEqual(located.segments.map(segment => segment.position.pageIndex), [0, 1]);
        assert.equal(located.segments[1].text, `${repeated}\n${tail}`);
    }
    finally {
        locator.dispose();
    }
});

test('keeps original sort offsets after an interleaved notice is excluded', async () => {
    const notice = ['Circulating research edition / independently archived measurements'];
    const first = 'The first paragraph is unrelated to the selected measurements.';
    const head = 'The calibrated optical response remained stable across the repeated runs';
    const tail = 'and matched the reference signal acquired by a separate instrument.';
    const locator = await createSyntheticLocator([
        [
            createTextItem(first, { y: 550, hasEOL: true }),
            ...repeatedMarginNotice(notice, 'top', 0),
            createTextItem(head, { y: 450, hasEOL: true }),
        ],
        [
            ...repeatedMarginNotice(notice, 'top', 1),
            createTextItem(tail, { y: 500, hasEOL: true }),
        ],
    ]);
    try {
        const single = await locator.locate(42, head, { pdfPageIndexHint: 0 });
        const across = await locator.locate(42, `${head} ${tail}`, { pdfPageIndexHint: 0 });
        assert.equal(across.segments[0].sortIndex, single.sortIndex);
        assert.deepEqual(across.segments[0].position.rects, single.position.rects);
        assert.equal(across.segments[0].text, head);
    }
    finally {
        locator.dispose();
    }
});

test('locates a continued paragraph past a full-page figure and repeated edge declarations', async () => {
    const notice = ['Research circulation status: deposited in an independent archive for long-term access'];
    const head = 'The first measurement provides evidence of a stable response in the experimental system';
    const tail = 'and the second measurement confirms the same response in a separate sample.';
    const locator = await createSyntheticLocator([
        [createTextItem(head, { y: 400, hasEOL: true }), ...repeatedMarginNotice(notice, 'top', 0)],
        [createTextItem('Figure plate with unrelated experimental diagrams.', { y: 400, hasEOL: true })],
        [...repeatedMarginNotice(notice, 'top', 2), createTextItem(tail, { y: 400, hasEOL: true })],
    ]);
    try {
        const located = await locator.locate(42, `${head} ${tail}`);
        assert.deepEqual(located.segments.map(segment => segment.position.pageIndex), [0, 2]);
        assert.equal(located.segments[0].text, head);
        assert.equal(located.segments[1].text, tail);
    }
    finally {
        locator.dispose();
    }
});

test('keeps math-compact cross-page matching across generic edge notices', async () => {
    const notice = ['Open research working paper / archival access and distribution record'];
    const head = 'The measured relationship holds for a broad range of inputs and becomes';
    const tail = 'at ∼ πθ (a | τ, ht, H, K).';
    const locator = await createSyntheticLocator([
        [createTextItem(head, { y: 400, hasEOL: true }), ...repeatedMarginNotice(notice, 'top', 0)],
        [...repeatedMarginNotice(notice, 'top', 1), createTextItem(tail, { y: 400, hasEOL: true })],
    ]);
    try {
        const located = await locator.locate(42,
            `${head} a_{t} \\sim \\pi_{\\theta}(a \\mid \\tau, h_{t}, H, \\mathcal{K})`);
        assert.deepEqual(located.segments.map(segment => segment.position.pageIndex), [0, 1]);
        assert.equal(located.segments[0].text, head);
    }
    finally {
        locator.dispose();
    }
});

function repeatedMarginNotice(lines, side, pageIndex) {
    return lines.flatMap((line, lineIndex) => {
        const split = Math.floor(line.length / 2);
        const y = side === 'top' ? 782 - lineIndex * 9 : 12 + lineIndex * 9;
        const fragments = [
            createTextItem(line.slice(0, split), { x: 45, y, width: 230, height: 8, transform: [8, 0, 0, 8, 45, y] }),
            createTextItem(line.slice(split), { x: 285, y, width: 250, height: 8, transform: [8, 0, 0, 8, 285, y] }),
        ];
        // Alternate content-stream order without changing the visual line.
        if ((pageIndex + lineIndex) % 2) fragments.reverse();
        fragments.at(-1).hasEOL = true;
        return fragments;
    });
}

test('does not bridge a page break across body text longer than the chrome window', async () => {
    // A long tail that is ordinary prose must not be stripped as chrome: the
    // page-break walk stays bounded and the passage stays unlocatable rather
    // than being stitched across unrelated text.
    const bodyTail = 'Unrelated discussion of methodology and cohort selection '
        + 'continues here for long enough to exceed the chrome window without '
        + 'ever becoming a copyright notice or a download stamp of any kind. '
        + 'Further paragraphs elaborate on sample sizes, exclusion criteria and '
        + 'the statistical procedures applied to the collected observations.';
    const locator = await createSyntheticLocator([
        [createTextItem(
            'The study measured mortality in the training cohort ' + bodyTail,
            { y: 120, width: 900, hasEOL: true }
        )],
        [createTextItem(
            'and again in the validation cohort.',
            { y: 740, width: 900, hasEOL: true }
        )],
    ]);

    await assert.rejects(
        locator.locate(42, 'The study measured mortality in the training cohort '
            + 'and again in the validation cohort.', { pdfPageIndexHint: 0 }),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
    locator.dispose();
});

test('keeps repeated cross-page passages ambiguous without a page hint', async () => {
    const locator = await createSyntheticLocator([
        [createTextItem('Shared passage begins', { width: 900, hasEOL: true })],
        [createTextItem('and continues', { width: 900, hasEOL: true })],
        [createTextItem('Shared passage begins', { width: 900, hasEOL: true })],
        [createTextItem('and continues', { width: 900, hasEOL: true })],
    ]);
    const selectedText = 'Shared passage begins and continues';

    await assert.rejects(
        locator.locate(42, selectedText),
        error => error?.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
    );
    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 2,
    });
    assert.deepEqual(
        located.segments.map(segment => segment.position.pageIndex),
        [2, 3]
    );
    locator.dispose();
});

test('rejects malformed PDF bytes through the real PDF.js engine', async () => {
    const engine = createTestPDFEngine();

    await assert.rejects(
        engine.extract(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])),
        error => error instanceof Error
    );
    await engine.dispose();
});

test('extracts PDF bytes returned from another JavaScript realm', async () => {
    const localData = new Uint8Array(await readFile(
        new URL('./fixtures/offline-annotation.pdf', import.meta.url)
    ));
    const originalData = Uint8Array.from(localData);
    const fileData = runInNewContext(
        'new Uint8Array(source.buffer, source.byteOffset, source.byteLength)',
        { source: localData }
    );
    let forwardedData = null;
    const engine = createTestPDFEngine({
        loadDocument: options => {
            forwardedData = options.data;
            return getDocument(options);
        },
    });

    try {
        const index = await engine.extract(fileData);

        assert.equal(fileData instanceof Uint8Array, false);
        assert.equal(ArrayBuffer.isView(fileData), true);
        assert.equal(forwardedData instanceof Uint8Array, true);
        assert.notEqual(forwardedData.buffer, fileData.buffer);
        assert.deepEqual(Array.from(fileData), Array.from(originalData));
        assert.equal(index.pages[0].rawText, 'Ovulation limits (±2 days)');
    }
    finally {
        await engine.dispose();
    }
});

test('saves a Zotero highlight without opening the PDF reader', async () => {
    const fileData = new Uint8Array(await readFile(
        new URL('./fixtures/offline-annotation.pdf', import.meta.url)
    ));
    const locator = new PDFAnnotationLocator({
        engine: createTestPDFEngine(),
        createSourceHash: data => sha256Hex(data),
        loadFile: async itemID => {
            assert.equal(itemID, 42);
            return fileData;
        },
        readerLocator: async () => {
            assert.fail('The PDF reader must not be used');
        },
    });
    const attachment = {
        id: 42,
        isPDFAttachment: () => true,
    };
    let savedJSON;
    const zotero = {
        Items: {
            get: itemID => itemID === 42 ? attachment : null,
        },
        DataObjectUtilities: {
            generateKey: () => 'OFFLINE1',
        },
        Annotations: {
            async saveFromJSON(parent, json) {
                assert.equal(parent, attachment);
                savedJSON = json;
                return { key: json.key };
            },
        },
        Notifier: {
            Queue: class Queue {},
            async commit() {},
        },
    };
    const actions = createZoteroAnnotationActions(zotero, {
        locateText: (itemID, text, options) => (
            locator.locate(itemID, text, options)
        ),
    });

    const created = await actions.createFromText(42, {
        text: 'Ovulation limits ( ± 2 days)',
        comment: 'Offline sync',
        color: '#ffd400',
        pdfPageIndexHint: 0,
    });

    assert.equal(created.id, 'OFFLINE1');
    assert.equal(created.source, 'zotero');
    assert.equal(savedJSON.position.pageIndex, 0);
    assert.equal(savedJSON.position.rects.length, 1);
    assert.equal('Reader' in zotero, false);
    locator.dispose();
});

test('invalidates cached indexes when PDF content or parser profile changes', async () => {
    const first = await createPDFTextIndexCacheKey(
        'a'.repeat(64),
        'pdfjs-test|text-v1'
    );
    const contentChanged = await createPDFTextIndexCacheKey(
        'b'.repeat(64),
        'pdfjs-test|text-v1'
    );
    const profileChanged = await createPDFTextIndexCacheKey(
        'a'.repeat(64),
        'pdfjs-test|text-v2'
    );

    assert.match(first, /^[a-f0-9]{64}$/);
    assert.notEqual(first, contentChanged);
    assert.notEqual(first, profileChanged);
});

test('reuses a persisted PDF text index after restart', async t => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), 'mktero-pdf-index-'));
    t.after(() => rm(rootPath, { recursive: true, force: true }));
    const fileData = new Uint8Array(await readFile(
        new URL('./fixtures/offline-annotation.pdf', import.meta.url)
    ));
    const cache = new PDFTextIndexCache({
        rootPath,
        ioUtils: createNodeIOUtils(),
        pathUtils: { join: path.join, filename: path.basename },
        now: () => 1_700_000_000_000,
    });
    const first = new PDFAnnotationLocator({
        engine: createTestPDFEngine(),
        cache,
        createSourceHash: data => sha256Hex(data),
    });
    await first.prepare(42, { fileData });
    first.dispose();
    const restored = new PDFAnnotationLocator({
        engine: createTestPDFEngine({
            loadDocument() {
                assert.fail('A cached PDF must not be parsed again');
            },
        }),
        cache,
        loadFile: async itemID => {
            assert.equal(itemID, 42);
            return fileData;
        },
        createSourceHash: data => sha256Hex(data),
    });

    const located = await restored.locate(42, 'Ovulation limits', {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.pageLabel, '1');
    restored.dispose();
});

test('destroys in-flight PDF.js work when the engine is disposed', async () => {
    let rejectLoading;
    let destroyCalls = 0;
    const engine = createTestPDFEngine({
        loadDocument() {
            return {
                promise: new Promise((_resolve, reject) => {
                    rejectLoading = reject;
                }),
                destroy() {
                    destroyCalls++;
                    rejectLoading(new Error('PDF loading destroyed'));
                    return Promise.resolve();
                },
            };
        },
    });
    const extraction = engine.extract(new Uint8Array([1]));

    await Promise.resolve();
    await engine.dispose();

    await assert.rejects(extraction, /PDF loading destroyed/);
    assert.equal(destroyCalls, 1);
    await assert.rejects(
        engine.extract(new Uint8Array([1])),
        error => error?.code === 'MKTERO_PDF_INDEX_UNAVAILABLE'
    );
});

test('cancels lazy PDF.js work on locator disposal without a caller signal', async () => {
    let rejectLoading;
    let notifyLoadingStarted;
    let destroyCalls = 0;
    const loadingStarted = new Promise(resolve => {
        notifyLoadingStarted = resolve;
    });
    const locator = new PDFAnnotationLocator({
        engine: createTestPDFEngine({
            loadDocument() {
                notifyLoadingStarted();
                return {
                    promise: new Promise((_resolve, reject) => {
                        rejectLoading = reject;
                    }),
                    destroy() {
                        destroyCalls++;
                        rejectLoading(new Error('PDF loading destroyed'));
                    },
                };
            },
        }),
        createSourceHash: async () => 'f'.repeat(64),
        loadFile: async () => new Uint8Array([1]),
    });
    const location = locator.locate(42, 'Selected text');
    await loadingStarted;

    locator.dispose();

    await assert.rejects(
        location,
        error => error?.code === 'MKTERO_PDF_INDEX_UNAVAILABLE'
    );
    assert.equal(destroyCalls, 1);
});

test('indexes PDF bytes once for a conversion and the annotation index', async () => {
    let extractCalls = 0;
    const stored = new Map();
    const locator = new PDFAnnotationLocator({
        engine: {
            profile: 'test-profile',
            async extract() {
                extractCalls++;
                return { profile: 'test-profile', pages: [{ pageIndex: 0, rawText: 'Body', items: [] }] };
            },
            dispose() {},
        },
        cache: {
            async get(key) { return stored.get(key) || null; },
            async put(key, value) { stored.set(key, value); },
        },
        createSourceHash: () => 'b'.repeat(64),
    });
    const fileData = new Uint8Array([1]);
    // Concurrent readers share one task; a later reader gets the stored index.
    const [index, prepared] = await Promise.all([
        locator.indexFileData(fileData),
        locator.prepare(42, { fileData }),
    ]);
    assert.equal(index.pages[0].rawText, 'Body');
    assert.equal(prepared, index);
    assert.equal((await locator.indexFileData(fileData)).pages[0].rawText, 'Body');
    assert.equal(extractCalls, 1);

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(locator.indexFileData(fileData, { signal: controller.signal }), error => error?.name === 'AbortError');
    locator.dispose();
    await assert.rejects(locator.indexFileData(fileData), error => error?.code === 'MKTERO_PDF_INDEX_UNAVAILABLE');
});

test('does not start PDF.js after disposal during source hashing', async () => {
    let resolveHash;
    let extractCalls = 0;
    const locator = new PDFAnnotationLocator({
        engine: {
            profile: 'test-profile',
            async extract() {
                extractCalls++;
                return { profile: 'test-profile', pages: [] };
            },
            dispose() {},
        },
        createSourceHash: () => new Promise(resolve => {
            resolveHash = resolve;
        }),
    });
    const preparation = locator.prepare(42, {
        fileData: new Uint8Array([1]),
    });
    locator.dispose();
    resolveHash('a'.repeat(64));

    await assert.rejects(
        preparation,
        error => error?.code === 'MKTERO_PDF_INDEX_UNAVAILABLE'
    );
    assert.equal(extractCalls, 0);
});

test('does not start PDF.js after disposal during a cache lookup', async () => {
    let resolveCache;
    let notifyCacheStarted;
    let extractCalls = 0;
    const cacheStarted = new Promise(resolve => {
        notifyCacheStarted = resolve;
    });
    const locator = new PDFAnnotationLocator({
        engine: {
            profile: 'test-profile',
            async extract() {
                extractCalls++;
                return { profile: 'test-profile', pages: [] };
            },
            dispose() {},
        },
        cache: {
            get() {
                notifyCacheStarted();
                return new Promise(resolve => {
                    resolveCache = resolve;
                });
            },
        },
        createSourceHash: async () => 'a'.repeat(64),
    });
    const preparation = locator.prepare(42, {
        fileData: new Uint8Array([1]),
    });
    await cacheStarted;
    locator.dispose();
    resolveCache(null);

    await assert.rejects(
        preparation,
        error => error?.code === 'MKTERO_PDF_INDEX_UNAVAILABLE'
    );
    assert.equal(extractCalls, 0);
});

test('isolates cancellation between items sharing one PDF index task', async () => {
    let engineSignal;
    const resolveIndexes = [];
    let extractCalls = 0;
    let notifyExtractionStarted;
    const extractionStarted = new Promise(resolve => {
        notifyExtractionStarted = resolve;
    });
    let notifySecondConsumerStarted;
    const secondConsumerStarted = new Promise(resolve => {
        notifySecondConsumerStarted = resolve;
    });
    const secondSignal = {
        aborted: false,
        addEventListener(type) {
            if (type === 'abort') notifySecondConsumerStarted();
        },
        removeEventListener() {},
    };
    const index = { profile: 'test-profile', pages: [] };
    const locator = new PDFAnnotationLocator({
        engine: {
            profile: 'test-profile',
            extract(_fileData, { signal }) {
                extractCalls++;
                engineSignal = signal;
                notifyExtractionStarted();
                return new Promise(resolve => {
                    resolveIndexes.push(resolve);
                });
            },
            dispose() {},
        },
        createSourceHash: async () => 'a'.repeat(64),
    });
    const firstController = new AbortController();
    const fileData = new Uint8Array([1]);
    const first = locator.prepare(42, {
        fileData,
        signal: firstController.signal,
    });
    await extractionStarted;
    const second = locator.prepare(84, {
        fileData,
        signal: secondSignal,
    });
    await secondConsumerStarted;
    assert.equal(extractCalls, 1);

    firstController.abort();
    const firstOutcome = await Promise.race([
        first.then(
            () => 'fulfilled',
            error => error?.name
        ),
        new Promise(resolve => setImmediate(() => resolve('pending'))),
    ]);
    for (const resolveIndex of resolveIndexes) resolveIndex(index);
    const secondIndex = await Promise.race([
        second,
        new Promise(resolve => setImmediate(() => resolve('pending'))),
    ]);

    assert.equal(firstOutcome, 'AbortError');
    assert.equal(engineSignal.aborted, false);
    assert.equal(secondIndex, index);
    locator.dispose();
});

test('aborts shared PDF.js work after its final consumer cancels', async () => {
    let engineSignal;
    let notifyExtractionStarted;
    const extractionStarted = new Promise(resolve => {
        notifyExtractionStarted = resolve;
    });
    const locator = new PDFAnnotationLocator({
        engine: {
            profile: 'test-profile',
            extract(_fileData, { signal }) {
                engineSignal = signal;
                notifyExtractionStarted();
                return new Promise((_resolve, reject) => {
                    signal.addEventListener('abort', () => {
                        reject(signal.reason);
                    }, { once: true });
                });
            },
            dispose() {},
        },
        createSourceHash: async () => 'a'.repeat(64),
    });
    const controller = new AbortController();
    const preparation = locator.prepare(42, {
        fileData: new Uint8Array([1]),
        signal: controller.signal,
    });
    await extractionStarted;

    controller.abort();

    await assert.rejects(
        preparation,
        error => error?.name === 'AbortError'
    );
    assert.equal(engineSignal.aborted, true);
    locator.dispose();
});

test('destroys PDF.js work when the conversion signal is aborted', async () => {
    let rejectLoading;
    let destroyCalls = 0;
    const controller = new AbortController();
    const engine = createTestPDFEngine({
        loadDocument() {
            return {
                promise: new Promise((_resolve, reject) => {
                    rejectLoading = reject;
                }),
                destroy() {
                    destroyCalls++;
                    rejectLoading(new Error('PDF loading aborted'));
                },
            };
        },
    });
    const extraction = engine.extract(new Uint8Array([1]), {
        signal: controller.signal,
    });

    controller.abort();

    await assert.rejects(extraction, /PDF loading aborted/);
    assert.equal(destroyCalls, 1);
    await engine.dispose();
});

test('does not search a ready PDF index after its signal is aborted', async () => {
    let readerCalls = 0;
    const locator = await createSyntheticLocator([[
        createTextItem('Selected text'),
    ]], {
        readerLocator: async () => {
            readerCalls++;
            return null;
        },
    });
    const controller = new AbortController();
    controller.abort();

    await assert.rejects(
        locator.locate(42, 'Selected text', {
            signal: controller.signal,
        }),
        error => error?.name === 'AbortError'
    );
    assert.equal(readerCalls, 0);
    locator.dispose();
});

test('classifies an offline PDF parsing failure as an unavailable index', async () => {
    const locator = new PDFAnnotationLocator({
        engine: {
            profile: 'test-profile',
            async extract() {
                throw new Error('private attachment path');
            },
        },
        createSourceHash: async () => 'a'.repeat(64),
        loadFile: async () => new Uint8Array([1]),
        readerLocator: async () => null,
    });

    await assert.rejects(
        locator.locate(42, 'Selected text'),
        error => error?.code === 'MKTERO_PDF_INDEX_UNAVAILABLE'
            && error.message === 'The local PDF text index is unavailable'
    );
    locator.dispose();
});

test('uses a PDF page hint to disambiguate repeated text', async () => {
    const locator = await createSyntheticLocator([
        [createTextItem('Repeated result', { y: 700 })],
        [createTextItem('Repeated result', { y: 640 })],
    ]);

    const located = await locator.locate(42, 'Repeated result', {
        pdfPageIndexHint: 1,
    });

    assert.equal(located.position.pageIndex, 1);
    assert.equal(located.pageLabel, '2');
    await assert.rejects(
        locator.locate(42, 'Repeated result'),
        error => error?.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
    );
    locator.dispose();
});

test('does not guess between repeated text on the hinted page', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('Repeated result', { y: 700, hasEOL: true }),
        createTextItem('Repeated result', { y: 680 }),
    ]]);

    await assert.rejects(
        locator.locate(42, 'Repeated result', { pdfPageIndexHint: 0 }),
        error => error?.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
    );
    locator.dispose();
});

test('extracts context for the PDF occurrence encoded by its sort index', async () => {
    const target = 'repeated result';
    const prefix = 'Opening context before the chosen ';
    const pageText = prefix + target
        + ' and unique first suffix. Later context before the other '
        + target + ' and other suffix.';
    const locator = await createSyntheticLocator([[
        createTextItem(pageText),
    ]]);
    const sourceOffset = pageText.indexOf(target);

    const textQuote = await locator.locateTextQuote(42, target, {
        pdfPageIndexHint: 0,
        sortIndex: `00000|${String(sourceOffset).padStart(6, '0')}|00000`,
    });

    assert.equal(textQuote.prefix, prefix);
    assert.match(textQuote.suffix, /^ and unique first suffix\./u);
    assert.ok([...textQuote.suffix].length <= 80);
    locator.dispose();
});

test('extracts folded context for a mixed-hyphen PDF occurrence', async () => {
    const target = 'pre-exercise and preexercise';
    const prefix = 'self-\nesteem context before ';
    const pdfTarget = 'pre-\nexercise and pre-\nexercise';
    const pageText = `${prefix}${pdfTarget} and unique suffix.`;
    const locator = await createSyntheticLocator([[
        createTextItem(pageText),
    ]]);
    const sourceOffset = pageText.indexOf(pdfTarget);

    const textQuote = await locator.locateTextQuote(42, target, {
        pdfPageIndexHint: 0,
        sortIndex: `00000|${String(sourceOffset).padStart(6, '0')}|00000`,
    });

    assert.equal(textQuote.prefix, 'selfesteem context before ');
    assert.match(textQuote.suffix, /^ and unique suffix\./u);
    locator.dispose();
});

test('bounds extracted PDF context by Unicode code points', async () => {
    const target = 'repeated result';
    const expectedPrefix = '😀'.repeat(80);
    const pageText = `Discarded prefix ${expectedPrefix}${target}`;
    const locator = await createSyntheticLocator([[
        createTextItem(pageText),
    ]]);
    const sourceOffset = pageText.indexOf(target);

    const textQuote = await locator.locateTextQuote(42, target, {
        pdfPageIndexHint: 0,
        sortIndex: `00000|${String(sourceOffset).padStart(6, '0')}|00000`,
    });

    assert.equal(textQuote.prefix, expectedPrefix);
    assert.equal([...textQuote.prefix].length, 80);
    locator.dispose();
});

test('rejects malformed or mismatched sort indexes for PDF context', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('Opening context repeated result closing context.'),
    ]]);
    const invalidOptions = [
        { pdfPageIndexHint: 0, sortIndex: '' },
        { pdfPageIndexHint: 0, sortIndex: '00000|000016' },
        { pdfPageIndexHint: 0, sortIndex: '00000|000016|0000' },
        { pdfPageIndexHint: 0, sortIndex: '00000|000016|000000' },
        { pdfPageIndexHint: 1, sortIndex: '00000|000016|00000' },
        { pdfPageIndexHint: 0, sortIndex: '00000|000017|00000' },
    ];

    for (const options of invalidOptions) {
        assert.equal(
            await locator.locateTextQuote(42, 'repeated result', options),
            null
        );
    }
    locator.dispose();
});

test('returns no PDF context when the local text index is unavailable', async () => {
    const locator = new PDFAnnotationLocator({
        engine: {
            profile: 'test-profile',
            extract: async () => assert.fail('PDF extraction must not start'),
        },
        createSourceHash: async () => 'a'.repeat(64),
    });

    const textQuote = await locator.locateTextQuote(42, 'repeated result', {
        pdfPageIndexHint: 0,
        sortIndex: '00000|000000|00000',
    });

    assert.equal(textQuote, null);
    locator.dispose();
});

test('uses surrounding text to disambiguate repeated text on one page', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('BACKGROUND: Repeated result in prior work.', {
            y: 700,
            hasEOL: true,
        }),
        createTextItem('SUMMARY ANSWER: Repeated result for this study.', {
            y: 680,
        }),
    ]]);

    const located = await locator.locate(42, 'Repeated result', {
        pdfPageIndexHint: 0,
        textQuote: {
            prefix: 'SUMMARY ANSWER: ',
            suffix: ' for this study.',
        },
    });

    assert.equal(located.position.pageIndex, 0);
    assertRectCloseTo(
        located.position.rects[0],
        [232, 677.6, 382, 689.6]
    );
    locator.dispose();
});

test('does not guess when repeated text has the same surroundings', async () => {
    const repeated = 'SUMMARY ANSWER: Repeated result for this study.';
    const locator = await createSyntheticLocator([[
        createTextItem(repeated, { y: 700, hasEOL: true }),
        createTextItem(repeated, { y: 680 }),
    ]]);

    await assert.rejects(
        locator.locate(42, 'Repeated result', {
            pdfPageIndexHint: 0,
            textQuote: {
                prefix: 'SUMMARY ANSWER: ',
                suffix: ' for this study.',
            },
        }),
        error => error?.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
    );
    locator.dispose();
});

test('does not guess from a partially matching surrounding quote', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('SUMMARY ANSWER: Repeated result for another study.', {
            y: 700,
            hasEOL: true,
        }),
        createTextItem('BACKGROUND: Repeated result in prior work.', { y: 680 }),
    ]]);

    await assert.rejects(
        locator.locate(42, 'Repeated result', {
            pdfPageIndexHint: 0,
            textQuote: {
                prefix: 'SUMMARY ANSWER: ',
                suffix: ' for this study.',
            },
        }),
        error => error?.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
    );
    locator.dispose();
});

test('creates exact rectangles for partial and multi-line TextItems', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('prefix Selected suffix', {
            width: 220,
            y: 700,
            hasEOL: true,
        }),
        createTextItem('text continues', {
            width: 140,
            y: 680,
        }),
    ]]);

    const partial = await locator.locate(42, 'Selected', {
        pdfPageIndexHint: 0,
    });
    const multiLine = await locator.locate(42, 'suffix text', {
        pdfPageIndexHint: 0,
    });

    assertRectCloseTo(partial.position.rects[0], [142, 697.6, 222, 709.6]);
    assert.equal(multiLine.position.rects.length, 2);
    assert.ok(multiLine.position.rects.every(rect => (
        rect.every(Number.isFinite) && rect[2] > rect[0] && rect[3] > rect[1]
    )));
    locator.dispose();
});

test('recovers a visual word space between adjacent PDF.js TextItems', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('hello', { x: 72, width: 50 }),
        createTextItem('world', { x: 128, width: 50 }),
    ]]);

    const located = await locator.locate(42, 'hello world', {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, 'hello world');
    assert.equal(located.position.rects.length, 2);
    locator.dispose();
});

test('reorders misplaced ligatures within a visual PDF line', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('Result speci', { x: 72, width: 110 }),
        createTextItem(' ', { x: 182, width: 30, height: 0 }),
        createTextItem('city improved.', { x: 192, width: 140 }),
        createTextItem('ﬁ', { x: 182, width: 10 }),
        createTextItem('', { x: 72, y: 680, width: 0, hasEOL: true }),
    ]]);

    const located = await locator.locate(42, 'Result specificity improved.', {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.position.pageIndex, 0);
    assert.ok(located.position.rects.length > 0);
    locator.dispose();
});

test('does not reorder text across a wide multi-column gap', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('Right column', { x: 350, width: 100 }),
        createTextItem('Left column', {
            x: 72,
            width: 100,
            hasEOL: true,
        }),
    ]]);

    const located = await locator.locate(42, 'Right columnLeft column', {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.position.pageIndex, 0);
    locator.dispose();
});

test('does not reorder text across a narrow multi-column gap', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('Right column', { x: 350, width: 100 }),
        createTextItem('Left column', {
            x: 72,
            width: 260,
            hasEOL: true,
        }),
    ]]);

    const located = await locator.locate(42, 'Right columnLeft column', {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.position.pageIndex, 0);
    locator.dispose();
});

test('does not move a trailing ligature across a narrow column gap', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('speci', { x: 72, width: 40 }),
        createTextItem(' ', { x: 112, width: 30, height: 0 }),
        createTextItem('city', { x: 122, width: 30 }),
        createTextItem('Right column', { x: 170, width: 100 }),
        createTextItem('ﬁ', { x: 112, width: 10 }),
        createTextItem('', { x: 72, y: 680, width: 0, hasEOL: true }),
    ]]);

    const located = await locator.locate(
        42,
        'speci city Right columnﬁ',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    locator.dispose();
});

test('reorders a misplaced comparison operator before its number', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('Excluded for', { x: 72, width: 100 }),
        createTextItem(' ', { x: 172, width: 50, height: 0 }),
        createTextItem('80% of the required duration', {
            x: 182,
            width: 250,
        }),
        createTextItem('<', { x: 176, width: 6 }),
        createTextItem('', { x: 72, y: 680, width: 0, hasEOL: true }),
    ]]);

    const located = await locator.locate(
        42,
        'Excluded for <80% of the required duration',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    locator.dispose();
});

test('does not invent spaces inside contiguous or CJK TextItems', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('hello', { x: 72, width: 50 }),
        createTextItem('world', { x: 122, width: 50, hasEOL: true }),
        createTextItem('中', { x: 72, y: 680, width: 12 }),
        createTextItem('文', { x: 90, y: 680, width: 12 }),
    ]]);

    const contiguous = await locator.locate(42, 'helloworld', {
        pdfPageIndexHint: 0,
    });
    const cjk = await locator.locate(42, '中文', {
        pdfPageIndexHint: 0,
    });

    assert.equal(contiguous.position.pageIndex, 0);
    assert.equal(cjk.position.pageIndex, 0);
    locator.dispose();
});

test('locates a Chinese selection across a PDF line break and preserves glyph bounds', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('前 文 𠮷中', { x: 72, y: 700, hasEOL: true }),
        createTextItem('文 测试 后文', { x: 72, y: 680 }),
    ]]);

    try {
        const result = await locator.locate(42, '𠮷中文测试', { pdfPageIndexHint: 0 });
        assert.equal(result.text, '𠮷中文测试');
        assert.equal(result.position.rects.length, 2);
        assertRectCloseTo(result.position.rects[0], [112, 697.6, 132, 709.6]);
        assertRectCloseTo(result.position.rects[1], [72, 677.6, 112, 689.6]);
    }
    finally {
        locator.dispose();
    }
});

test('matches a Chinese page break when the PDF encodes 页 as a radical and keeps the selected text', async t => {
    const locator = await createSyntheticLocator([
        [createTextItem('前文检验跨⻚段落，', { y: 116, hasEOL: true }), createTextItem('⻚脚', { y: 48 })],
        [createTextItem('请看下⼀⻚。后文', { y: 700 })],
    ]);
    t.after(() => locator.dispose());
    const parts = [
        { text: '检验跨页段落，', pageIndex: 0, bbox: [100, 820, 900, 880] },
        { text: '请看下一页。', pageIndex: 1, bbox: [100, 80, 900, 160] },
    ];
    const text = parts.map(part => part.text).join('');
    const result = await locator.locate(42, text, { pdfPageSelection: { parts } });
    assert.equal(result.text, text);
    assert.deepEqual(result.segments.map(segment => segment.text), parts.map(part => part.text));
    assertRectCloseTo(result.segments[0].position.rects[0], [92, 113.6, 162, 125.6]);
    assertRectCloseTo(result.segments[1].position.rects[0], [72, 697.6, 132, 709.6]);
});

test('counts both radical and literal forms when resolving a Chinese quote and its original offset', async t => {
    const locator = await createSyntheticLocator([[
        createTextItem('第⼀章参⻅下⼀ ⻚说明', { y: 700, hasEOL: true }),
        createTextItem('第二章参见下一页说明', { y: 680 }),
    ]]);
    t.after(() => locator.dispose());
    const text = '参见下一页';
    await assert.rejects(locator.locate(42, text), { code: 'MKTERO_PDF_TEXT_AMBIGUOUS' });
    const located = await locator.locate(42, text, { textQuote: { prefix: '第一章', suffix: '说明' } });
    assertRectCloseTo(located.position.rects[0], [102, 697.6, 162, 709.6]);
    const quote = await locator.locateTextQuote(42, text, {
        pdfPageIndexHint: 0,
        sortIndex: located.sortIndex,
    });
    assert.equal(quote.prefix, '第一章');
    assert.ok(quote.suffix.startsWith('说明'));
    await assert.rejects(locator.locate(42, '参见下一頁'), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
});

test('uses the page and context for Chinese selections with and without PDF line breaks', async () => {
    const locator = await createSyntheticLocator([
        [createTextItem('这是对照段落中文标注测试结束')],
        [
            createTextItem('这是示例段落中文标', { y: 700, hasEOL: true }),
            createTextItem('注测试结束', { y: 680, hasEOL: true }),
            createTextItem('这是对照段落中文标注测试结束', { y: 660 }),
        ],
    ]);
    const text = '中文标注测试';

    try {
        await assert.rejects(
            locator.locate(42, text, { pdfPageIndexHint: 1 }),
            { code: 'MKTERO_PDF_TEXT_AMBIGUOUS' }
        );
        const result = await locator.locate(42, text, {
            pdfPageIndexHint: 1,
            textQuote: { prefix: '这是示例段落', suffix: '结束' },
        });
        assert.equal(result.position.pageIndex, 1);
        assert.equal(result.position.rects.length, 2);
        assertRectCloseTo(result.position.rects[0], [132, 697.6, 162, 709.6]);
        const quote = await locator.locateTextQuote(42, text, {
            pdfPageIndexHint: 1,
            sortIndex: result.sortIndex,
        });
        assert.equal(quote?.prefix, '这是示例段落');
        assert.ok(quote.suffix.startsWith('结束'));
    }
    finally {
        locator.dispose();
    }
});

test('preserves punctuation and Latin word boundaries when matching Chinese PDF text', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('中文标', { y: 700, hasEOL: true }),
        createTextItem('注测试A B。', { y: 680 }),
    ]]);

    try {
        const result = await locator.locate(42, '中文标注测试A B。');
        assert.equal(result.position.rects.length, 2);
        for (const text of ['中文标注测试AB。', '中文标注测试A B？']) {
            await assert.rejects(locator.locate(42, text), {
                code: 'MKTERO_PDF_TEXT_NOT_FOUND',
            });
        }
    }
    finally {
        locator.dispose();
    }
});

test('rejects untrusted non-finite PDF.js TextItem geometry', async () => {
    await assert.rejects(
        createSyntheticLocator([[
            createTextItem('Selected text', {
                transform: [12, 0, 0, 12, Infinity, 700],
            }),
        ]]),
        /PDF text item geometry is invalid/
    );
    await assert.rejects(
        createSyntheticLocator([[
            createTextItem('Selected', { x: 72, width: 80 }),
            createTextItem(' ', { x: 152, width: Infinity, height: 0 }),
            createTextItem('text', { x: 160, width: 40, hasEOL: true }),
        ]]),
        /PDF text item geometry is invalid/
    );
});

test('indexes a maximum-size PDF.js line without argument expansion', async () => {
    const item = createTextItem('', { width: 0, height: 0 });
    const engine = createTestPDFEngine({
        loadDocument() {
            return createSyntheticPDFDocument([
                Array(250_000).fill(item),
            ]);
        },
    });

    const index = await engine.extract(new Uint8Array([1]));

    assert.equal(index.pages[0].items.length, 250_000);
    await engine.dispose();
});

test('reorders a maximum-size PDF.js line in linear time', async () => {
    const placeholder = createTextItem(' ', {
        x: 112,
        width: 30,
        height: 0,
    });
    const pageItems = [
        createTextItem('speci', { x: 72, width: 40 }),
        ...Array(249_996).fill(placeholder),
        createTextItem('city', { x: 122, width: 30 }),
        createTextItem('ﬁ', { x: 112, width: 10 }),
        createTextItem('', { x: 72, y: 680, width: 0, hasEOL: true }),
    ];
    const engine = createTestPDFEngine({
        loadDocument: () => createSyntheticPDFDocument([pageItems]),
    });

    const index = await engine.extract(new Uint8Array([1]));

    assert.equal(pageItems.length, 250_000);
    assert.equal(index.pages[0].rawText, 'speciﬁcity\n');
    await engine.dispose();
});

test('rejects aggregate source TextItems beyond the index limit', async () => {
    const ignoredItem = { str: null };
    const engine = createTestPDFEngine({
        loadDocument: () => createSyntheticPDFDocument([
            Array(250_000).fill(ignoredItem),
            [createTextItem('overflow')],
        ]),
    });

    await assert.rejects(
        engine.extract(new Uint8Array([1])),
        /PDF text index exceeds the safety limit/
    );
    await engine.dispose();
});

test('matches PDF whitespace, signed numbers, dehyphenation, and CJK text', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('A\u00a0total (±2 days) 中文 ovu-', {
            y: 700,
            hasEOL: true,
        }),
        createTextItem('lation result', { y: 680 }),
    ]]);

    const located = await locator.locate(
        42,
        'A total ( ± 2 days) 中文 ovulation result',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 2);
    locator.dispose();
});

test('locates Delta-Sigma formula prose from LaTeX Markdown', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('ΔΣ_t is a structured state update', { hasEOL: true }),
    ]]);

    const located = await locator.locate(
        42,
        '\\Delta\\Sigma_{t} is a structured state update',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    locator.dispose();
});

test('uses an equation tag to choose one of several same-page formula matches', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('(Rt, ΔΣt, at) using the LLM', { y: 700, hasEOL: true }),
        createTextItem('(Rt, ΔΣt, at), (3)', { y: 640, hasEOL: true }),
    ]]);

    const located = await locator.locate(
        42,
        '(R _ {t}, \\Delta \\Sigma_ {t}, a _ {t}), \\tag{3}',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    locator.dispose();
});

test('uses a page hint to choose one of several formula matches', async () => {
    const locator = await createSyntheticLocator([
        [createTextItem('(Rt, ΔΣt, at) using the LLM', { y: 700, hasEOL: true })],
        [createTextItem('(Rt, ΔΣt, at), (3)', { y: 640, hasEOL: true })],
    ]);

    const located = await locator.locate(
        42,
        '(R _ {t}, \\Delta \\Sigma_ {t}, a _ {t}), \\tag{3}',
        { pdfPageIndexHint: 1 }
    );

    assert.equal(located.position.pageIndex, 1);
    locator.dispose();
});

test('locates a tagged display formula with spaced Delta Sigma', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('(Rt, ΔΣt, at), (3)', { hasEOL: true }),
    ]]);

    const located = await locator.locate(
        42,
        '(R _ {t}, \\Delta \\Sigma_ {t}, a _ {t}), \\tag{3}',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    locator.dispose();
});

test('locates a tagged display formula from spaced LaTeX Markdown', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('At = (P, Σt, Ot), (2)', { hasEOL: true }),
    ]]);

    const located = await locator.locate(
        42,
        'A _ {t} = (P, \\Sigma_t, O _ {t}),\\tag{2}',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    locator.dispose();
});

test('matches Markdown LaTeX formulas against PDF math text', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            'Raw Layer stores traces 𝜏𝑖 ∈ Ttrain,𝑘 collected from training.',
            { hasEOL: true }
        ),
    ]]);

    const selectedText = 'Raw Layer stores traces \\tau_{i} \\in '
        + 'T_{train,k} collected from training.';
    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, selectedText);
    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    locator.dispose();
});

test('matches a spaced Markdown citation against attached PDF superscript text', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('studies', {
            width: 25,
            height: 9,
            transform: [9, 0, 0, 9, 72, 700],
        }),
        createTextItem('11–14', {
            width: 14,
            height: 5.85,
            transform: [5.85, 0, 0, 5.85, 97, 703.15],
        }),
        createTextItem(', result.', {
            width: 32,
            height: 9,
            transform: [9, 0, 0, 9, 111, 700],
        }),
    ]]);
    const selectedText = 'studies 11-14 , result.';

    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, selectedText);
    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 3);
    locator.dispose();
});

test('keeps prose spacing before ordinary PDF numbers significant', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('lasted', {
            width: 30,
            height: 9,
            transform: [9, 0, 0, 9, 72, 700],
        }),
        createTextItem('35', {
            width: 10,
            height: 9,
            transform: [9, 0, 0, 9, 102, 700],
        }),
        createTextItem(' days.', {
            width: 28,
            height: 9,
            transform: [9, 0, 0, 9, 112, 700],
        }),
    ]]);

    await assert.rejects(
        locator.locate(42, 'lasted 35 days.', {
            pdfPageIndexHint: 0,
        }),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
    locator.dispose();
});

test('does not infer citation spacing before ordinary PDF exponents', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('x', {
            width: 5,
            height: 9,
            transform: [9, 0, 0, 9, 72, 700],
        }),
        createTextItem('2 ', {
            width: 5,
            height: 5.85,
            transform: [5.85, 0, 0, 5.85, 77, 703.15],
        }),
        createTextItem(' result', {
            width: 32,
            height: 9,
            transform: [9, 0, 0, 9, 81, 700],
        }),
    ]]);

    await assert.rejects(
        locator.locate(42, 'x 2 result', { pdfPageIndexHint: 0 }),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
    locator.dispose();
});

test('does not infer citation spacing for numeric PDF subscripts', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('studies', {
            width: 25,
            height: 9,
            transform: [9, 0, 0, 9, 72, 700],
        }),
        createTextItem('11–14', {
            width: 14,
            height: 5.85,
            transform: [5.85, 0, 0, 5.85, 97, 696.85],
        }),
    ]]);

    await assert.rejects(
        locator.locate(42, 'studies 11-14', { pdfPageIndexHint: 0 }),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
    locator.dispose();
});

test('locates an uppercase abbreviation split by one PDF space', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            'measures of HR V assessed from 857 nominal 24-h Holter tapes',
            {
                width: 330,
                height: 9,
                transform: [9, 0, 0, 9, 72, 700],
            }
        ),
    ]]);

    const located = await locator.locate(
        42,
        'measures of HRV assessed from 857 nominal 24-h Holter tapes',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    locator.dispose();
});

test('does not fold a space inside an ordinary lowercase word', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('available today remains useful', {
            width: 180,
            height: 10,
            transform: [10, 0, 0, 10, 72, 700],
        }),
    ]]);

    await assert.rejects(
        locator.locate(42, 'available to day remains useful', {
            pdfPageIndexHint: 0,
        }),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
    locator.dispose();
});

test('locates prose around a misencoded PDF superscript citation', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('sudden cardiac death\'', {
            width: 120,
            height: 10,
            transform: [10, 0, 0, 10, 72, 700],
        }),
        createTextItem('1', {
            width: 4,
            height: 6.5,
            transform: [6.5, 0, 0, 6.5, 192, 703],
        }),
        createTextItem('^*', {
            width: 9,
            height: 10,
            transform: [10, 0, 0, 10, 196, 700],
        }),
        createTextItem('1', {
            width: 4,
            height: 6.5,
            transform: [6.5, 0, 0, 6.5, 205, 703],
        }),
        createTextItem('. Experimental evidence', {
            width: 130,
            height: 10,
            transform: [10, 0, 0, 10, 209, 700],
        }),
    ]]);

    const located = await locator.locate(
        42,
        'sudden cardiac death $^{[1-4]}$ . Experimental evidence',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 5);
    locator.dispose();
});

test('does not skip real prose while ignoring a citation marker', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            'sudden cardiac death remains fatal. Experimental evidence',
            {
                width: 320,
                height: 10,
                transform: [10, 0, 0, 10, 72, 700],
            }
        ),
    ]]);

    await assert.rejects(
        locator.locate(
            42,
            'sudden cardiac death $^{[1-4]}$ . Experimental evidence',
            { pdfPageIndexHint: 0 }
        ),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
    locator.dispose();
});

test('recovers spaces after attached PDF superscript citations', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('authors', {
            width: 30,
            height: 9,
            transform: [9, 0, 0, 9, 72, 700],
        }),
        createTextItem('16', {
            width: 8,
            height: 5.85,
            transform: [5.85, 0, 0, 5.85, 102, 703.15],
        }),
        createTextItem('state-space models', {
            width: 80,
            height: 9,
            transform: [9, 0, 0, 9, 110, 700],
        }),
    ]]);

    const located = await locator.locate(
        42,
        'authors 16 state-space models',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.rects.length, 3);
    locator.dispose();
});

test('locates spaced PDF citations and a statistical exponent', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('Bortot at al. (2010)', {
            width: 90,
            height: 9,
            transform: [9, 0, 0, 9, 72, 700],
        }),
        createTextItem('16 ', {
            width: 9,
            height: 5.85,
            transform: [5.85, 0, 0, 5.85, 162, 703.15],
        }),
        createTextItem('while contradicting the results of', {
            width: 120,
            height: 9,
            transform: [9, 0, 0, 9, 171, 700],
        }),
        createTextItem('2 ', {
            width: 6,
            height: 5.85,
            transform: [5.85, 0, 0, 5.85, 291, 703.15],
        }),
        createTextItem('who report an R', {
            width: 60,
            height: 9,
            transform: [9, 0, 0, 9, 297, 700],
        }),
        createTextItem('2', {
            width: 4,
            height: 5.85,
            transform: [5.85, 0, 0, 5.85, 357, 703.15],
        }),
        createTextItem(' = 0.99.', {
            width: 36,
            height: 9,
            transform: [9, 0, 0, 9, 361, 700],
        }),
    ]]);
    const selectedText = 'Bortot at al. (2010) $^{16}$ while '
        + 'contradicting the results of $^{2}$ who report an '
        + 'R^{2}=0.99.';

    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, selectedText);
    assert.equal(located.position.pageIndex, 0);
    locator.dispose();
});

test('locates a lexical hyphen split across a PDF line after a citation', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('According to these authors', {
            width: 96,
            height: 9,
            transform: [9, 0, 0, 9, 72, 700],
        }),
        createTextItem('16', {
            width: 8,
            height: 5.85,
            transform: [5.85, 0, 0, 5.85, 168, 703.15],
        }),
        createTextItem(', state-', {
            width: 32,
            height: 9,
            transform: [9, 0, 0, 9, 176, 700],
            hasEOL: true,
        }),
        createTextItem('space models under a Bayesian approach.', {
            width: 168,
            height: 9,
            transform: [9, 0, 0, 9, 72, 680],
        }),
    ]]);
    const selectedText = 'According to these authors 16 , state-space '
        + 'models under a Bayesian approach.';

    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, selectedText);
    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 4);
    locator.dispose();
});

test('rejects ambiguous lexical hyphens split across PDF lines', async () => {
    const splitLine = () => [
        createTextItem('state-', { hasEOL: true }),
        createTextItem('space model', { y: 680 }),
    ];
    const locator = await createSyntheticLocator([
        splitLine(),
        splitLine(),
    ]);

    await assert.rejects(
        locator.locate(42, 'state-space model'),
        error => error?.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
    );
    locator.dispose();
});

test('matches a LaTeX signed number against a compact PDF symbol', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('equivalence limits (±2 days).'),
    ]]);

    const located = await locator.locate(
        42,
        'equivalence limits ( \\pm 2 days).',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    locator.dispose();
});

test('locates a parenthesized LaTeX relation in the NExT passage', async () => {
    const pdfText = 'PA encompasses any body movement that results in energy '
        + 'expenditure (≥\u20091.5 MET).';
    const locator = await createSyntheticLocator([[
        createTextItem(pdfText),
    ]]);
    const selectedText = 'PA encompasses any body movement that results in '
        + 'energy expenditure ( \\geq 1.5 MET).';

    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, selectedText);
    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    locator.dispose();
});

test('locates the NExT Lafer passage with Markdown percentages', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            'The pilot trial conducted by Lafer et al. [84], examined the '
            + 'impact of 12 weeks, three times per week of exercise '
            + '(aerobics and strength exercises) interven-',
            { hasEOL: true }
        ),
        createTextItem(
            'tion on individuals with BD. The study involved 15 subjects '
            + 'with BD, utilized the Montgomery Åsberg Depression Rating '
            + 'Scale (MADRS), and demonstrated that 82% of participants '
            + 'exhibited an antidepressant response, characterized by a '
            + 'reduction exceeding 50% in depressive symptoms. Additionally, '
            + '45% of these patients met the criteria for complete remission. '
            + 'The baseline MADRS score observed was 23.6 ± 8.3 points, and '
            + 'post intervention, the score decreased to 10.2 ± 4.8 points.',
            { y: 680 }
        ),
    ]]);
    const selectedText = 'The pilot trial conducted by Lafer et al. [84], '
        + 'examined the impact of 12 weeks, three times per week of exercise '
        + '(aerobics and strength exercises) intervention on individuals '
        + 'with BD. The study involved 15 subjects with BD, utilized the '
        + 'Montgomery Åsberg Depression Rating Scale (MADRS), and demonstrated '
        + 'that 82\\% of participants exhibited an antidepressant response, '
        + 'characterized by a reduction exceeding 50\\% in depressive symptoms. '
        + 'Additionally, 45\\% of these patients met the criteria for complete '
        + 'remission. The baseline MADRS score observed was 23.6 \\pm 8.3 '
        + 'points, and post intervention, the score decreased to 10.2 \\pm '
        + '4.8 points.';

    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, selectedText);
    assert.equal(located.position.rects.length, 2);
    locator.dispose();
});

test('locates the NExT psychosocial passage with mixed line-end hyphens', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            'Evidence from other mental disorders indicates that PA can '
            + 'improve self-',
            { hasEOL: true }
        ),
        createTextItem(
            'esteem, reduce internalized stigma, and enhance self-efficacy, '
            + "defined as one's belief in one's own abilities to execute a "
            + 'task and achieve predetermined objec-',
            { y: 680, hasEOL: true }
        ),
        createTextItem(
            'tives [62, 116, 145] , such psychosocial outcomes may be '
            + 'particularly important for individuals with BD, who often '
            + 'face challenges of social isolation and diminished self-',
            { y: 660, hasEOL: true }
        ),
        createTextItem(
            'efficacy, both of which are negatively associated with lower '
            + 'PA participation',
            { y: 640 }
        ),
    ]]);
    const selectedText = 'Evidence from other mental disorders indicates '
        + 'that PA can improve self-esteem, reduce internalized stigma, and '
        + "enhance self-efficacy, defined as one's belief in one's own "
        + 'abilities to execute a task and achieve predetermined objectives '
        + '[62, 116, 145] , such psychosocial outcomes may be particularly '
        + 'important for individuals with BD, who often face challenges of '
        + 'social isolation and diminished self-efficacy, both of which are '
        + 'negatively associated with lower PA participation';

    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, selectedText);
    assert.equal(located.position.rects.length, 4);
    locator.dispose();
});

test('locates the NExT neuroimaging passage with mixed line-end hyphens', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            'In this study, neuroimaging findings revealed that before '
            + 'exercise, those with BD showed atypical patterns of activation '
            + 'and deactivation, particularly in the ventral prefrontal '
            + 'cortex, amygdala, hippocampus, and anterior cin-',
            { hasEOL: true }
        ),
        createTextItem(
            'gulate cortex, which correlated with depressive and manic '
            + 'symptoms. After exercise, these pre-',
            { y: 680, hasEOL: true }
        ),
        createTextItem(
            'exercise symptom–brain activation relationships were no longer '
            + 'evident, and task performance matched that of control subjects.',
            { y: 660 }
        ),
    ]]);
    const selectedText = 'In this study, neuroimaging findings revealed that '
        + 'before exercise, those with BD showed atypical patterns of '
        + 'activation and deactivation, particularly in the ventral '
        + 'prefrontal cortex, amygdala, hippocampus, and anterior cingulate '
        + 'cortex, which correlated with depressive and manic symptoms. '
        + 'After exercise, these pre-exercise symptom–brain activation '
        + 'relationships were no longer evident, and task performance '
        + 'matched that of control subjects.';

    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, selectedText);
    assert.equal(located.position.rects.length, 3);
    locator.dispose();
});

test('resolves repeated line-end hyphen decisions per occurrence', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('pre-', { hasEOL: true }),
        createTextItem('exercise and pre-', { y: 680, hasEOL: true }),
        createTextItem('exercise', { y: 660 }),
    ]]);

    const located = await locator.locate(
        42,
        'pre-exercise and preexercise',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.rects.length, 3);
    locator.dispose();
});

test('uses folded hyphen context to disambiguate mixed line endings', async () => {
    const target = 'pre-exercise and objectives';
    const firstPrefix = 'self-\nesteem context for first. ';
    const first = 'pre-\nexercise and objec-\ntives';
    const pageText = firstPrefix + first
        + '. Other context for second. '
        + first;
    const locator = await createSyntheticLocator([[
        createTextItem(pageText),
    ]]);
    const sourceOffset = pageText.indexOf(first, firstPrefix.length);

    const located = await locator.locate(42, target, {
        pdfPageIndexHint: 0,
        textQuote: {
            prefix: 'self-esteem context for first. ',
            suffix: '',
        },
    });

    assert.equal(
        located.sortIndex.split('|')[1],
        String(sourceOffset).padStart(6, '0')
    );
    locator.dispose();
});

test('keeps identical folded hyphen contexts ambiguous', async () => {
    const repeated = 'self-\nesteem context. '
        + 'pre-\nexercise and objec-\ntives.';
    const locator = await createSyntheticLocator([[
        createTextItem(`${repeated} ${repeated}`),
    ]]);

    await assert.rejects(
        locator.locate(42, 'pre-exercise and objectives', {
            pdfPageIndexHint: 0,
            textQuote: {
                prefix: 'self-esteem context. ',
                suffix: '.',
            },
        }),
        error => error?.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
    );
    locator.dispose();
});

test('matches a LaTeX temperature threshold against a misencoded PDF degree', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            'cycles with>=0.2\uFFFDC wrist temperature signal.'
        ),
    ]]);
    const selectedText = 'cycles with \\geq0.2^{\\circ}\\mathrm{C} wrist '
        + 'temperature signal.';

    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, selectedText);
    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    locator.dispose();
});

test('matches a long signed-number passage against a misencoded PDF glyph', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('If the labelled day falls within', {
            x: 72,
            width: 300,
        }),
        createTextItem(' ', { x: 372, width: 40, height: 0 }),
        createTextItem('2 days of the actual start, it is deemed accurate.', {
            x: 382,
            width: 400,
        }),
        createTextItem('§', { x: 374, width: 8, hasEOL: true }),
    ]]);
    const selectedText = 'If the labelled day falls within ±2 days of the '
        + 'actual start, it is deemed accurate.';

    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, selectedText);
    assert.equal(located.position.pageIndex, 0);
    locator.dispose();
});

test('does not treat a short section reference as a plus-minus value', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('See §2 for details.'),
    ]]);

    await assert.rejects(
        locator.locate(42, '±2', { pdfPageIndexHint: 0 }),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
    locator.dispose();
});

test('locates prose whose inline formula glyphs are mangled', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            'the values N and M are established on the time axis and a '
            + 'multilinear function q constructed such that q(?)=0 for '
            + 't <,N and t^M and q(X)= Y, and',
            { width: 460, height: 9, transform: [9, 0, 0, 9, 72, 700] }
        ),
    ]]);

    const located = await locator.locate(
        42,
        'the values N and M are established on the time axis and a '
        + 'multilinear function q constructed such that q(t)=0 for t<=N',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    const [left, bottom, right, top] = located.position.rects[0];
    assert.ok(right > left && top > bottom);
    locator.dispose();
});

test('locates a long caption across mangled punctuation and superscript', async () => {
    const pdfText = 'Interval tachogram of 256 consecutive RR values in a '
        + 'normal subject at supine rest (a) and after head-up tilt (b). The '
        + 'HRV spectra are shown, calculated by parametric autoregressive '
        + 'modelling (c and d), and by a FFT based non-parametric algorithm '
        + '(e and f)- Mean values (m), variances (s2) and the number (n) of '
        + 'samples are indicated. For (c) and (d), VLF, LF and HF central '
        + 'frequency, power in absolute value and power in normalized units.';
    const selected = pdfText
        .replace('(e and f)- ', '(e and f). ')
        .replace('variances (s2)', 'variances (s²)');
    const locator = await createSyntheticLocator([[
        createTextItem(pdfText, {
            width: 900,
            height: 9,
            transform: [9, 0, 0, 9, 72, 700],
        }),
    ]]);

    const located = await locator.locate(42, selected, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.position.pageIndex, 0);
    assert.ok(located.position.rects.length >= 1);
    locator.dispose();
});

test('does not fuzzy match a passage that is absent from the page', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            'the values N and M are established on the time axis and a '
            + 'multilinear function q constructed such that q(?)=0 for '
            + 't <,N and t^M and q(X)= Y, and',
            { width: 460, height: 9, transform: [9, 0, 0, 9, 72, 700] }
        ),
    ]]);

    await assert.rejects(
        locator.locate(
            42,
            'a completely different passage that the page does not contain '
            + 'anywhere at all in this document',
            { pdfPageIndexHint: 0 }
        ),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
    locator.dispose();
});

test('locates a passage split across non-adjacent pages', async () => {
    const locator = await createSyntheticLocator([
        [createTextItem(
            'order to test the reliability of the model. The prediction',
            { width: 300, height: 9, transform: [9, 0, 0, 9, 72, 700] }
        )],
        [createTextItem(
            'a full page figure keeps the paragraph apart',
            { width: 300, height: 9, transform: [9, 0, 0, 9, 72, 700] }
        )],
        [createTextItem(
            'error whiteness test (PEWT) provides information.',
            { width: 300, height: 9, transform: [9, 0, 0, 9, 72, 700] }
        )],
    ]);

    const located = await locator.locate(
        42,
        'The prediction error whiteness test (PEWT)',
        {}
    );

    assert.equal(located.segments.length, 2);
    assert.equal(located.segments[0].position.pageIndex, 0);
    assert.equal(located.segments[1].position.pageIndex, 2);
    locator.dispose();
});

test('does not split-match halves that appear on the same page', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            'The prediction error whiteness test (PEWT) provides information.',
            { width: 400, height: 9, transform: [9, 0, 0, 9, 72, 700] }
        ),
    ]]);

    const located = await locator.locate(
        42,
        'The prediction error whiteness test (PEWT)',
        {}
    );

    // The whole passage is on one page, so it stays a single highlight.
    assert.equal(located.segments, undefined);
    assert.equal(located.position.pageIndex, 0);
    locator.dispose();
});

test('locates a partial paragraph, a numbered display and prose with missing inline glyphs as one mark', async t => {
    const before = 'The second factor enters the following model';
    const display = '$$\nQ_t = R_t^{1 - \\beta},\\tag{7}\n$$';
    const after = 'where the parameter $\\beta$ reflects the long-run share. We treat $\\beta$ as a constant.';
    const markdown = [before, display, after].join('\n\n');
    const equationFrom = markdown.indexOf('$$');
    const equationTo = equationFrom + display.length;
    const sourceMap = [
        { type: 'text', markdownFrom: 0, markdownTo: before.length,
            locations: [{ pageIndex: 0, bbox: [100, 94, 920, 134] }] },
        { type: 'equation', markdownFrom: equationFrom, markdownTo: equationTo,
            locations: [{ pageIndex: 0, bbox: [400, 166, 600, 200] }] },
        { type: 'text', markdownFrom: equationTo + 2, markdownTo: markdown.length,
            locations: [{ pageIndex: 0, bbox: [100, 231, 920, 315] }] },
    ];
    const document = { markdown, sourceMap, sourceHash: 'b'.repeat(64) };
    const locator = await createSyntheticLocator([[
        createTextItem(before, { y: 700, hasEOL: true }),
        createTextItem('(7)', { y: 646 }),
        createTextItem('Qt = Rt', { x: 250, y: 646, hasEOL: true }),
        createTextItem('1 ,', { x: 325, y: 652, hasEOL: true }),
        createTextItem('where the parameter', { y: 600, width: 115 }),
        createTextItem('reﬂ ects the long- run share. We treat', { x: 199, y: 600, width: 230, hasEOL: true }),
        createTextItem('as a constant.', { x: 82, y: 580 }),
    ]]);
    t.after(() => locator.dispose());
    const actions = createZoteroAnnotationActions({
        Items: { get: () => ({ isPDFAttachment: () => true }) },
    }, { locateText: (...args) => locator.locate(...args) });
    const from = before.indexOf('ond');
    const firstSymbolEnd = markdown.indexOf('$ reflects') + 1;
    const secondSymbolEnd = markdown.indexOf('$ as a') + 1;
    for (const range of [
        { from, to: markdown.length }, { from, to: equationTo },
        { from: equationFrom, to: markdown.length }, { from, to: markdown.indexOf('parameter') + 4 },
        { from, to: firstSymbolEnd }, { from, to: secondSymbolEnd },
    ]) {
        const text = visibleMarkdownTextForRanges(markdown, [range]);
        const draft = { type: 'underline', text, ranges: [range],
            textQuote: createMarkdownAnnotationTextQuote(markdown, range) };
        const pdfPageSelection = mappedPageSelection(document, draft);
        const { parts } = await actions.locateSelection(42, { ...draft, pdfPageSelection });
        assert.equal(parts.length, 1);
        assert.equal(parts[0].text, text);
        const { pageIndex, rects } = parts[0].position;
        assert.equal(pageIndex, 0);
        const first = range.from < equationFrom ? 1 : 0;
        if (first) assertRectCloseTo(rects[0], [72 + from * 10, 697.6, 72 + before.length * 10, 709.6]);
        assertRectCloseTo(rects[first], [244.8, 633.6, 367.2, 660.528]);
        assertRectCloseTo(rects[first + 1], [72, 643.6, 102, 655.6]);
        if (range.to === equationTo) assert.equal(rects.length, first + 2);
        else assert.ok(rects.at(-1)[3] < 611);
        if (range.to === firstSymbolEnd) {
            assert.ok(rects.at(-1)[2] > 193 && rects.at(-1)[2] <= 199);
        }
        if (range.to === secondSymbolEnd) {
            assert.ok(rects.at(-1)[0] <= 73 && rects.at(-1)[2] <= 82);
            assert.ok(rects.at(-1)[1] < 580);
        }
        if (range.to === markdown.length) {
            assert.equal(rects.length, first + 4);
            assert.ok(rects.at(-1)[0] <= 73);
            assert.equal(rects.at(-1)[2], 222);
        }
        const overlay = new MarkdownAnnotationOverlay({ extractor: {
            extract: async () => [{ id: 'PAPER', pageIndex, type: 'underline', text: parts[0].text }],
        } });
        const result = await overlay.resolve(42, markdown, document);
        assert.equal(result.matched.length, 1);
        const expectedTo = range.to === equationTo ? equationTo + 1 : range.to;
        assert.deepEqual(result.matched[0].ranges[0], { from: range.from, to: expectedTo });
    }
    const standalone = await locator.locate(42, display.slice(3, -3), { pdfRegion: sourceMap[1].locations[0] });
    assert.equal(standalone.position.rects.length, 2);
    assertRectCloseTo(standalone.position.rects[1], [72, 643.6, 102, 655.6]);
});

test('keeps adjacent displays separate across PDF stream reordering and a page break', async t => {
    const first = '$$\na_t = b_t\n$$';
    const second = '$$\nb_t = c_t\n$$';
    const prose = 'The fixed value of $\\gamma$ is unchanged.';
    const markdown = [first, second, prose].join('\n\n');
    const sourceMap = [first, second, prose].map((block, index) => ({
        type: index === 2 ? 'text' : 'equation',
        markdownFrom: markdown.indexOf(block),
        markdownTo: markdown.indexOf(block) + block.length,
        locations: [{ pageIndex: index === 2 ? 1 : 0, bbox: [100, 90 + index * 30, 800, 119 + index * 30] }],
    }));
    const ranges = [{ from: 0, to: markdown.length }];
    const text = visibleMarkdownTextForRanges(markdown, ranges);
    const locator = await createSyntheticLocator([[
        createTextItem('a = b', { y: 707, hasEOL: true }),
        createTextItem('b = c', { y: 685, hasEOL: true }),
        createTextItem('t', { x: 120, y: 700 }),
    ], [
        createTextItem('The ﬁ xed value of', { y: 663, width: 120 }),
        createTextItem('\x04', { x: 195, y: 663, width: 6 }),
        createTextItem('is unchanged.', { x: 205, y: 663 }),
    ]]);
    t.after(() => locator.dispose());
    const locate = () => locator.locate(42, text, {
        pdfPageSelection: mappedPageSelection({ markdown, sourceMap }, { text, ranges }),
    });
    const { segments } = await locate();
    assert.deepEqual(segments.map(part => part.text), [first + '\n\n' + second, prose.replaceAll('$', '')]);
    assert.deepEqual(segments.map(part => part.position.rects.length), [2, 3]);
    assertRectCloseTo(segments[1].position.rects[1], [195, 660.6, 201, 672.6]);
    sourceMap[1].locations = sourceMap[0].locations;
    await assert.rejects(locate(), { code: 'MKTERO_PDF_TEXT_AMBIGUOUS' });
});

test('only a fully mapped display can stand in for its glyphs, and every adjacent word must match', async t => {
    const display = '$$\nQ_t = R_t^{1 - \\beta}\n$$';
    const after = 'This value of $\\beta$ reflects the entire difference between 3.5 and 5.';
    const markdown = display + '\n\n' + after;
    const equation = { type: 'equation', markdownFrom: 0, markdownTo: display.length,
        locations: [{ pageIndex: 0, bbox: [240, 70, 600, 140] }] };
    const paragraph = { type: 'text', markdownFrom: display.length + 2, markdownTo: markdown.length,
        locations: [{ pageIndex: 0, bbox: [80, 210, 950, 315] }] };
    const ranges = [{ from: 0, to: markdown.length }];
    const text = visibleMarkdownTextForRanges(markdown, ranges);
    const mapped = (sourceMap, selected = { text, ranges }) => mappedPageSelection({
        markdown, sourceMap, sourceHash: 'b'.repeat(64),
    }, selected);
    const pdfPageSelection = mapped([equation, paragraph]);
    assert.ok(pdfPageSelection);
    assert.equal(mapped([{ ...equation, corrected: true }, paragraph]), null);
    assert.equal(mapped([{ ...equation, locations: [...equation.locations, ...paragraph.locations] }, paragraph]), null);
    assert.equal(mapped([equation, { ...paragraph, markdownFrom: paragraph.markdownFrom + 2 }]), null);
    assert.equal(mapped([equation, paragraph], { text: text.replace('3.5', '35'), ranges }), null);
    const partial = [{ from: 3, to: markdown.length }];
    assert.equal(mapped([equation, paragraph], {
        text: visibleMarkdownTextForRanges(markdown, partial), ranges: partial,
    }), null);
    const actual = 'This value of reflects the entire difference between 3.5 and 5.';
    for (const tail of [actual, actual.replace('3.5', '35'), actual.replace('entire', 'other'),
        actual.replace('of reflects', 'of α reflects'), actual.slice(0, -5), '']) {
        const locator = await createSyntheticLocator([[
            createTextItem('Qt = Rt', { x: 180, y: 700, hasEOL: true }),
            createTextItem(tail, { width: 405, y: 580 }),
        ]]);
        t.after(() => locator.dispose());
        await assert.rejects(locator.locate(42, text, { pdfPageSelection }), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
});

test('only adds a separate equation number if it uniquely identifies the same row', async t => {
    const locator = await createSyntheticLocator([[
        createTextItem('(8)', { y: 705 }),
        createTextItem('(8)', { x: 520, y: 705 }),
        createTextItem('(9)', { y: 652 }),
    ]]);
    t.after(() => locator.dispose());
    const pdfRegion = { pageIndex: 0, bbox: [250, 85, 750, 130] };
    for (const tag of ['\\tag{8}', '\\tag{9}', '\\tag*{8}']) {
        const { position } = await locator.locate(42, 'Q_t = R_t^{1 - \\beta}' + tag, { pdfRegion });
        assert.equal(position.rects.length, 1);
        assertRectCloseTo(position.rects[0], [153, 689.04, 459, 724.68]);
    }
});

test('uses the mapped OCR region when a display formula is missing', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('such that the integral', {
            width: 90,
            height: 9,
            transform: [9, 0, 0, 9, 72, 700],
        }),
    ]]);
    const text = '\\int_ {0} ^ {+ \\infty} (\\mathbf {D} (t) - '
        + '\\mathbf {q} (t)) ^ {2} d t';

    const located = await locator.locate(42, text, {
        pdfPageIndexHint: 0,
        pdfRegion: { pageIndex: 0, bbox: [231.93, 444.03, 376.47, 465.17] },
    });

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    const [left, bottom, right, top] = located.position.rects[0];
    assert.ok(right > left && top > bottom);
    assert.equal(located.text, text);
    locator.dispose();
});

test('keeps reporting missing text when no mapped region is available', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('such that the integral', {
            width: 90,
            height: 9,
            transform: [9, 0, 0, 9, 72, 700],
        }),
    ]]);

    await assert.rejects(
        locator.locate(42, '\\int_ {0} ^ {+ \\infty} d t', {
            pdfPageIndexHint: 0,
        }),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
    locator.dispose();
});

test('locates a selection whose head glyphs differ from the PDF text', async () => {
    // The selection head carries an accent the PDF text layer lacks, so the
    // diff anchor falls back to a mid-target slice; the alignment window must
    // still cover the selection tail (and the mangled citation marker).
    const locator = await createSyntheticLocator([[
        createTextItem(
            'representation, Poincare sections, low-dimension attrac-',
            { hasEOL: true, y: 700 }
        ),
        createTextItem(
            'tor plots, singular value decomposition, and attractor',
            { hasEOL: true, y: 680 }
        ),
        createTextItem(
            'trajectories have been used. For other quantitative',
            { hasEOL: true, y: 660 }
        ),
        createTextItem(
            'descriptions, the D2 correlation dimension, Lyapunov',
            { hasEOL: true, y: 640 }
        ),
        createTextItem(
            'exponents, and Kolmogorov entropy have been',
            { hasEOL: true, y: 620 }
        ),
        createTextItem("employed'491.", { hasEOL: true, y: 600 }),
    ]]);

    const located = await locator.locate(42, [
        'Poincaré sections, low-dimension attractor plots, singular value',
        'decomposition, and attractor trajectories have been used. For other',
        'quantitative descriptions, the D_{2} correlation dimension, Lyapunov',
        'exponents, and Kolmogorov entropy have been employed $^{[49]}$ .',
    ].join(' '), { pdfPageIndexHint: 0 });

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 6);
    locator.dispose();
});

test('reports text-less PDFs as not found', async () => {
    const locator = await createSyntheticLocator([[]]);

    await assert.rejects(
        locator.locate(42, 'OCR-only text', { pdfPageIndexHint: 0 }),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
    locator.dispose();
});

test('creates finite rectangles for rotated and right-to-left text', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('Rotated text', {
            width: 120,
            hasEOL: true,
            transform: [0, 12, -12, 0, 160, 620],
        }),
        createTextItem('אבשלוםגד', {
            dir: 'rtl',
            width: 80,
            y: 580,
        }),
    ]]);

    const rotated = await locator.locate(42, 'Rotated', {
        pdfPageIndexHint: 0,
    });
    const rtl = await locator.locate(42, 'שלום', {
        pdfPageIndexHint: 0,
    });

    for (const rect of [rotated.position.rects[0], rtl.position.rects[0]]) {
        assert.ok(rect.every(Number.isFinite));
        assert.ok(rect[2] > rect[0]);
        assert.ok(rect[3] > rect[1]);
    }
    assert.ok(rotated.position.rects[0][3] - rotated.position.rects[0][1] > 60);
    assertRectCloseTo(rtl.position.rects[0], [92, 577.6, 132, 589.6]);
    locator.dispose();
});

test('keeps offline annotation location usable when cache writes fail', async () => {
    const failure = new Error('cache unavailable');
    const diagnostics = [];
    const locator = await createSyntheticLocator([[
        createTextItem('Selected text'),
    ]], {
        cache: {
            get: async () => null,
            put: async () => { throw failure; },
        },
        onError: error => diagnostics.push(error),
    });

    const located = await locator.locate(42, 'Selected text', {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.position.pageIndex, 0);
    assert.deepEqual(diagnostics, [failure]);
    locator.dispose();
});

test('preserves selected Markdown text when using the Reader fallback', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('Different PDF text'),
    ]], {
        readerLocator: async () => ({
            text: 'Different Reader text',
            pageLabel: '1',
            sortIndex: '00000|0000001|0000001',
            position: {
                pageIndex: 0,
                rects: [[72, 700, 180, 712]],
            },
        }),
    });

    const located = await locator.locate(42, 'Selected Markdown text', {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.text, 'Selected Markdown text');
    locator.dispose();
});

test('searches all pages when a stale page hint misses a later page', async () => {
    const locator = await createSyntheticLocator([
        [createTextItem('Unrelated first page text.')],
        [createTextItem('The selected sentence lives on the second page.')],
    ]);

    const located = await locator.locate(
        42,
        'The selected sentence lives on the second page.',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 1);
    assert.equal(located.position.rects.length, 1);
    locator.dispose();
});

test('uses tolerant quote context to disambiguate repeated PDF text', async () => {
    const phrase = 'while the harness controls procedure but does not supply domain content.';
    const locator = await createSyntheticLocator([
        [createTextItem(`The prior is broad but fixed, ${phrase} We call the missing layer operational knowledge.`)],
        [createTextItem(`The prior is broad but fixed, ${phrase} We call what is missing operational knowledge, and write a research agent as Ar.`)],
    ]);

    const located = await locator.locate(42, phrase, {
        textQuote: {
            prefix: 'The prior is broad but fixed, ',
            suffix: ' We call what is missing operational knowledge, and write a research agent $',
        },
    });

    assert.equal(located.position.pageIndex, 1);
    locator.dispose();
});


test('locates a formula paragraph whose PDF glyphs are not the LaTeX source', async () => {
    const selectedText = "Formally, the anchor initializes a Bayesian belief state over an individual's physiological set point \\hat{G} = \\mu +\\sum_{i}\\beta_{i}g_{i} , where \\beta_{i} are GWAS-derived effect sizes and g_{i}\\in \\{0,1,2\\} are risk-allele counts. Each incoming physiological measurement P then produces a non-constitutional deviation \\delta = P - \\hat{G} whose distribution \\delta \\sim \\mathcal{N}(P - \\mu_G,\\sigma_G^2 +\\sigma_\\varepsilon^2) separates the signal attributable to environment and state from the constitutionally fixed baseline. As behavioral data accrue, the prior decays according to \\hat{G}t = w(t)\\hat{G}{\\mathrm{genomic}} + [1 - w(t)]\\bar{P}_t , transitioning from genome-dominated to empirical-baseline-dominated inference. The central AI contributi";
    const locator = await createSyntheticLocator([[
        createTextItem("Formally, the anchor initializes a Bayesian belief state over an individual\u2019s physiological\nset point \u02c6G = \u00b5 + P\ni \u03b2igi, where \u03b2i are GWAS-derived effect sizes and gi \u2208 {0, 1, 2} are risk-\nallele counts. Each incoming physiological measurement P then produces a non-constitutional\ndeviation \u03b4 = P \u2212 \u02c6G whose distribution \u03b4 \u223c N (P \u2212 \u00b5G, \u03c32\nG + \u03c32\n\u03b5 ) separates the signal at-\ntributable to environment and state from the constitutionally fixed baseline. As behavioral\ndata accrue, the prior decays according to \u02c6Gt = w(t) \u02c6Ggenomic + [1 \u2212 w(t)] \u00afPt, transitioning\nfrom genome-dominated to empirical-baseline-dominated inference. The central AI contribu-\ntion is a causal decompositi", {
            width: 460,
            height: 9,
            transform: [9, 0, 0, 9, 72, 700],
        }),
    ]]);

    const located = await locator.locate(42, selectedText, {
        pdfPageIndexHint: 0,
    });

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.text, selectedText);
    assert.ok(located.position.rects.length >= 1);
    locator.dispose();
});

test('locates mixed lexical line-end hyphens across a page boundary', async () => {
    const locator = await createSyntheticLocator([
        [createTextItem('The independent work-', { y: 120, hasEOL: true }),
            createTextItem('flow supports single-', { y: 100, hasEOL: true }),
            createTextItem('click revision of the scientific argument', { y: 80, hasEOL: true })],
        [createTextItem('and preserves the complete experimental record.', { y: 700, hasEOL: true })],
    ]);
    const found = await locator.locate(42, 'The independent workflow supports single-click revision of the scientific argument and preserves the complete experimental record.');
    assert.deepEqual(found.segments.map(segment => segment.position.pageIndex), [0, 1]);
    assert.deepEqual(found.segments.map(segment => segment.position.rects.length), [3, 1]);
    locator.dispose();
});

test('matches formula prose across pages within the existing glyph edit budget', async () => {
    const locator = await createSyntheticLocator([
        [createTextItem('The mixture is stored at 4°C until the analytical assay,', { y: 100, hasEOL: true }),
            createTextItem('and α-cell responsiveness is measured', { y: 80, hasEOL: true })],
        [createTextItem('using an independent instrument under controlled conditions.', { y: 700, hasEOL: true })],
    ]);
    const found = await locator.locate(42, 'The mixture is stored at 4^{\\circ} C until the analytical assay, and \\alpha -cell responsiveness is measured using an independent instrument under controlled conditions.');
    assert.deepEqual(found.segments.map(segment => segment.position.pageIndex), [0, 1]);
    locator.dispose();
});

test('locates a continued paragraph in geometric column order without dropping other columns', async () => {
    const opening = 'A carefully controlled experimental observation identifies a reproducible effect';
    const continuation = 'which remains present under independent validation.';
    const locator = await createSyntheticLocator([
        [createTextItem(opening, { x: 320, y: 80, width: 220, hasEOL: true }),
            ...[500, 480, 460, 440].map(y => createTextItem('Earlier left-column observations remain available.', { x: 60, y, width: 230, hasEOL: true })),
            ...[500, 480, 460, 440].map(y => createTextItem('Earlier right-column observations remain available.', { x: 320, y, width: 220, hasEOL: true }))],
        [createTextItem(continuation, { x: 60, y: 700, width: 230, hasEOL: true })],
    ]);
    const found = await locator.locate(42, `${opening} ${continuation}`);
    assert.deepEqual(found.segments.map(segment => segment.position.pageIndex), [0, 1]);
    assert.equal(found.segments[0].sortIndex.split('|')[1], '000000');
    locator.dispose();
});

test('keeps annotation text in reading order when a middle page emits its right column first', async () => {
    const opening = 'The complete experimental record starts with an independently validated observation';
    const left = [
        'and then describes the first controlled experiment,',
        'including the independently calibrated instrument,',
        'the separately collected measurements and controls,',
        'and the final results of that first experiment,',
    ];
    const right = [
        'followed by the second independently controlled experiment,',
        'which uses a separate instrument and calibration,',
        'and verifies the complete set of experimental measurements,',
        'before the scientific discussion continues',
    ];
    const ending = 'with a final validation of the complete experimental argument.';
    const locator = await createSyntheticLocator([
        [createTextItem(opening, { y: 80, width: 450, hasEOL: true })],
        [...right.map((text, index) => createTextItem(text, { x: 320, y: 700 - index * 20, width: 220, hasEOL: true })),
            ...left.map((text, index) => createTextItem(text, { x: 60, y: 700 - index * 20, width: 230, hasEOL: true }))],
        [createTextItem(ending, { y: 700, width: 450, hasEOL: true })],
    ]);
    const found = await locator.locate(42, [opening, ...left, ...right, ending].join(' '));
    assert.deepEqual(found.segments.map(segment => segment.position.pageIndex), [0, 1, 2]);
    assert.equal(found.segments[1].text.replace(/\s+/gu, ' ').trim(), [...left, ...right].join(' '));
    assert.equal(found.segments[1].position.rects.length, 8);
    assert.equal(found.segments[1].sortIndex.split('|')[1], '000000');
    locator.dispose();
});

test('locates a paragraph across isolated captions and a repeated running heading', async () => {
    const heading = 'An independently reviewed scientific report';
    const opening = 'The central experimental observation is supported by several independent replications';
    const ending = 'and by a final validation using previously unseen measurements.';
    const pages = [0, 1, 2].map(index => [
        createTextItem(heading, { y: 735, height: 8, transform: [8, 0, 0, 8, 72, 735], width: 300, hasEOL: true }),
        createTextItem('Figure 2. Results of the independent experiment.', { y: 500, width: 450, height: 8, transform: [8, 0, 0, 8, 72, 500], hasEOL: true }),
        createTextItem('The error bars describe repeated measurements.', { y: 489, width: 450, height: 8, transform: [8, 0, 0, 8, 72, 489], hasEOL: true }),
        createTextItem(index === 0 ? opening : index === 1 ? ending : 'An unrelated experimental conclusion remains in the body.', { y: index === 0 ? 100 : 450, width: 450, hasEOL: true }),
        createTextItem(String(index + 1), { y: 42, width: 8, hasEOL: true }),
    ]);
    const locator = await createSyntheticLocator(pages);
    const found = await locator.locate(42, `${opening} ${ending}`);
    assert.deepEqual(found.segments.map(segment => segment.position.pageIndex), [0, 1]);
    assert.deepEqual(found.segments.map(segment => segment.position.rects.length), [1, 1]);
    locator.dispose();
});

test('matches small caps in prose before an approximate match can trim a partial word', async t => {
    const markdown = 'Independent measurements compared to SHERPA and fixed-order GoSAM and BLACKHAT predictions.';
    const first = 'Independent measurements compared to Sherpa and fixed-';
    const second = 'order GoSam and BlackHat predictions.';
    const locator = await createSyntheticLocator([[
        createTextItem(first, { y: 730, hasEOL: true }), createTextItem(second),
    ]]);
    t.after(() => locator.dispose());
    const sherpa = markdown.indexOf('SHERPA');
    const gosam = markdown.indexOf('GoSAM');
    for (const [from, to] of [
        [0, markdown.length], [0, sherpa + 3], [0, sherpa + 6],
        [sherpa + 5, markdown.length], [gosam, gosam + 5], [gosam + 4, markdown.length],
    ]) {
        const text = markdown.slice(from, to);
        const result = await locator.locate(42, text, {
            textQuote: createMarkdownAnnotationTextQuote(markdown, [{ from, to }]),
        });
        const rects = result.position.rects;
        assert.equal(result.text, text);
        assert.equal(rects[0][0], 72 + (from >= first.length ? from - first.length : from) * 10);
        assert.equal(rects.at(-1)[2], 72 + (to > first.length ? to - first.length : to) * 10);
    }
});

test('requires unique small caps matches and preserves short variables and version numbers', async t => {
    const a = 'Method Sherpa 1.4.1 for x';
    const locator = await createSyntheticLocator([[
        createTextItem(a, { y: 710, hasEOL: true }), createTextItem(a.replace('Sherpa', 'sherpa')),
    ]]);
    t.after(() => locator.dispose());
    const selected = 'Method SHERPA 1.4.1 for x';
    await assert.rejects(locator.locate(42, selected), { code: 'MKTERO_PDF_TEXT_AMBIGUOUS' });
    for (const conflict of [selected.replace('for x', 'for X'), selected.replace('1.4.1', '1.4.2')]) {
        await assert.rejects(locator.locate(42, conflict), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
});

test('restores the selected occurrence of a repeated small caps name in Markdown', async t => {
    const text = 'SHERPA';
    const markdown = 'First prediction from SHERPA compared with data. Another result from SHERPA uses different data.';
    const locator = await createSyntheticLocator([[createTextItem(markdown.replaceAll(text, 'Sherpa'))]]);
    t.after(() => locator.dispose());
    const from = markdown.lastIndexOf(text);
    const ranges = [{ from, to: from + text.length }];
    const result = await locator.locate(42, text, { textQuote: createMarkdownAnnotationTextQuote(markdown, ranges) });
    assert.equal(result.position.rects[0][0], 72 + from * 10);
    const annotation = { id: 'CAPS', text, type: 'underline', pageIndex: 0, sortIndex: result.sortIndex };
    const overlay = new MarkdownAnnotationOverlay({
        extractor: { extract: async () => [annotation] },
        locateTextQuote: (id, item, candidateQuotes) => locator.locateTextQuote(id, item.text, {
            pdfPageIndexHint: item.pageIndex, sortIndex: item.sortIndex, candidateQuotes,
        }),
    });
    assert.deepEqual((await overlay.resolve(42, markdown)).matched[0]?.ranges, ranges);
});

test('folds OCR capitalization of long words across a verified page boundary', async () => {
    const locator = await createSyntheticLocator([
        [createTextItem('The Longname framework preserves the complete experimental argument', { y: 80, width: 450, hasEOL: true })],
        [createTextItem('and Longname supports independent validation of every measurement.', { y: 700, width: 450, hasEOL: true })],
    ]);
    const found = await locator.locate(42, 'The LONGNAME framework preserves the complete experimental argument and LONGNAME supports independent validation of every measurement.');
    assert.deepEqual(found.segments.map(segment => segment.position.pageIndex), [0, 1]);
    locator.dispose();
});

test('does not bridge omitted body paragraphs through a layout fallback', async () => {
    const opening = 'The central experimental observation is supported by independent measurements';
    const ending = 'and the final validation uses a separate experimental instrument.';
    const locator = await createSyntheticLocator([
        [createTextItem(opening, { y: 160, width: 450, hasEOL: true }),
            ...[140, 120, 100].map(y => createTextItem('A substantial intervening body argument must remain part of the selected passage.', { y, width: 450, hasEOL: true }))],
        [createTextItem(ending, { y: 700, width: 450, hasEOL: true })],
    ]);
    await assert.rejects(locator.locate(42, `${opening} ${ending}`), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    locator.dispose();
});

test('does not skip a figure-labelled body discussion at a page boundary', async () => {
    const opening = 'A complete scientific argument requires every independently observed experimental measurement';
    const ending = 'and a final validation using an independent experimental instrument.';
    const locator = await createSyntheticLocator([
        [createTextItem(opening, { y: 180, width: 450, hasEOL: true }),
            createTextItem('Figure 2: the complete discussion contains substantive evidence that cannot be omitted from this passage.', { y: 140, width: 450, hasEOL: true }),
            createTextItem('The scientific interpretation requires these independent observations and the detailed experimental controls.', { y: 126, width: 450, hasEOL: true }),
            createTextItem('Every part of this body discussion must remain in the selected passage before the argument continues.', { y: 112, width: 450, hasEOL: true })],
        [createTextItem(ending, { y: 700, width: 450, hasEOL: true })],
    ]);
    await assert.rejects(locator.locate(42, `${opening} ${ending}`), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    locator.dispose();
});

test('keeps short case-sensitive variables significant in the layout fallback', async () => {
    const variables = 'A B C D E F G H I J K L M N O P Q R S T';
    const opening = `The LONGNAME framework measures ${variables} with independent controls`;
    const ending = 'while preserving every original measurement and the complete experimental argument.';
    const locator = await createSyntheticLocator([
        [createTextItem(opening, { y: 80, width: 450, hasEOL: true })],
        [createTextItem(ending, { y: 700, width: 450, hasEOL: true })],
    ]);
    await assert.rejects(locator.locate(42, `${opening.replace(variables, variables.toLowerCase())} ${ending}`), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    locator.dispose();
});

test('keeps distinct capitalized cross-page occurrences ambiguous', async () => {
    const opening = 'The Longname framework preserves every independently verified measurement';
    const ending = 'and the Longname process retains the complete experimental record.';
    const locator = await createSyntheticLocator([0, 1, 2, 3].map(index => [
        createTextItem(index % 2 ? ending : opening, { y: index % 2 ? 700 : 80, width: 450, hasEOL: true }),
    ]));
    await assert.rejects(locator.locate(42, `${opening} ${ending}`.replaceAll('Longname', 'LONGNAME')), { code: 'MKTERO_PDF_TEXT_AMBIGUOUS' });
    locator.dispose();
});

test('uses explicit caption evidence to locate body text across a caption in the body font', async () => {
    const { locator, text, evidence } = await captionEvidenceFixture();
    try {
        await assert.rejects(locator.locate(42, text), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
        const before = JSON.stringify(locator.items.get(42).index);
        const located = await locator.locate(42, text, { pdfCaptionEvidence: evidence });
        assert.deepEqual(located.segments.map(segment => segment.position.pageIndex), [0, 1]);
        assert.deepEqual(located.segments.map(segment => segment.position.rects.length), [1, 1]);
        assert.equal(located.segments.map(segment => segment.text).join(' ').toLowerCase(), text.toLowerCase());
        assert.equal(JSON.stringify(locator.items.get(42).index), before);
        await assert.rejects(locator.locate(42, text), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
    finally { locator.dispose(); }
});

test('ignores invalid caption evidence without skipping any body text', async () => {
    const { locator, text, evidence } = await captionEvidenceFixture();
    try {
        for (const corrupt of [
            value => { value.sourceHash = 'a'.repeat(64); },
            value => { delete value.markdownHash; },
            value => { value.captions[0].text = value.captions[0].text.replace('measurements', 'fabrications'); },
            value => { value.captions[0].text = value.captions[0].text.slice(0, 50); },
            value => { value.captions[0].captionBBox[0] = 500; },
            value => { value.captions[0].captionBBox[3] = 600; },
            value => { value.captions[0].visualBBox = [...value.captions[0].captionBBox]; },
            value => { value.captions[0].coordinateFrame = 'pdf-user-space'; },
            value => { value.captions[0].rotation = 90; },
            value => { value.captions[0].pdfGeometry.width++; },
            value => { value.captions[0].pdfGeometry.viewportTransform[4]++; },
            value => { value.captions[0].pdfGeometry.viewBox[0]++; },
            value => { value.captions[0].pdfGeometry.userUnit = 2; },
            value => { value.captions[0].pageIndex = 0; },
            value => { value.captions = Array(65).fill(value.captions[0]); },
        ]) {
            const invalid = structuredClone(evidence);
            corrupt(invalid);
            await assert.rejects(locator.locate(42, text, { pdfCaptionEvidence: invalid }), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
        }
    }
    finally { locator.dispose(); }
});

test('keeps the original exact result when the selected text is the caption itself', async () => {
    const { locator, evidence } = await captionEvidenceFixture();
    try {
        const text = evidence.captions[0].text;
        const original = await locator.locate(42, text);
        assert.deepEqual(await locator.locate(42, text, { pdfCaptionEvidence: evidence }), original);
        assert.equal(original.position.pageIndex, 1);
        assert.equal(original.position.rects.length, 4);
    }
    finally { locator.dispose(); }
});

test('does not exclude caption characters selected at either end or inside a cross-page passage', async () => {
    const { locator, text, evidence } = await captionEvidenceFixture();
    try {
        const [opening, ending] = text.split(' and the final');
        for (const selected of [
            `${opening} error bars and the final${ending}`,
            `${opening} controls and the final${ending}`,
            `The error bars ${text}`,
            `${text} The error bars`,
        ]) {
            await assert.rejects(locator.locate(42, selected, { pdfCaptionEvidence: evidence }), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
        }
    }
    finally { locator.dispose(); }
});

test('rejects caption evidence whose full text occurs at two real PDF locations', async () => {
    const { locator, text, evidence } = await captionEvidenceFixture({ duplicate: true });
    try {
        await assert.rejects(locator.locate(42, text, { pdfCaptionEvidence: evidence }), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
    }
    finally { locator.dispose(); }
});

test('keeps multiple body locations ambiguous after validating distinct caption exclusions', async () => {
    const { locator, text, evidence } = await captionEvidenceFixture();
    try {
        const pages = locator.items.get(42).index.pages;
        const repeated = structuredClone(pages);
        repeated.forEach((page, index) => { page.pageIndex = index + 2; page.pageLabel = String(index + 3); });
        repeated[1].rawText = repeated[1].rawText.replace('Figure 2:', 'Figure 3:');
        repeated[1].items[0].text = repeated[1].items[0].text.replace('Figure 2:', 'Figure 3:');
        pages.push(...repeated);
        const secondCaption = structuredClone(evidence.captions[0]);
        secondCaption.pageIndex = 3;
        secondCaption.text = secondCaption.text.replace('Figure 2:', 'Figure 3:');
        evidence.captions.push(secondCaption);
        await assert.rejects(locator.locate(42, text, { pdfCaptionEvidence: evidence }), { code: 'MKTERO_PDF_TEXT_AMBIGUOUS' });
    }
    finally { locator.dispose(); }
});

async function captionEvidenceFixture({ duplicate = false } = {}) {
    const opening = 'The Longname framework confirms that the central experimental observation is supported by independent measurements';
    const ending = 'and the final validation preserves the complete experimental record.';
    const caption = [
        'Figure 2: Independent measurements from a separately calibrated instrument across multiple controlled experimental conditions.',
        'The error bars describe repeated observations and independent experimental controls collected over the complete observation period.',
        'Each plotted series uses its own calibration, with all trials and individual sample sizes reported in the accompanying legend.',
        'The shaded regions indicate variation across replications and describe the separate analytical procedure used for the displayed results.',
    ];
    const locator = await createSyntheticLocator([
        [createTextItem(opening, { y: 80, width: 450, hasEOL: true })],
        [...caption.map((text, index) => createTextItem(text, { y: 500 - index * 14, width: 450, hasEOL: true })),
            createTextItem(ending, { y: 400, width: 450, hasEOL: true })],
        ...(duplicate ? [[...caption.map((text, index) => createTextItem(text, { y: 500 - index * 14, width: 450, hasEOL: true }))]] : []),
    ]);
    return {
        locator,
        text: `${opening.replace('Longname', 'LONGNAME')} ${ending}`,
        evidence: {
            sourceHash: 'b'.repeat(64),
            markdownHash: 'c'.repeat(64),
            captions: [{
                text: caption.join(' '),
                pageIndex: 1,
                captionBBox: [110, 350, 860, 440],
                visualBBox: [110, 100, 860, 330],
                coordinateFrame: 'display-cropbox',
                rotation: 0,
                pdfGeometry: {
                    width: 612,
                    height: 792,
                    rotation: 0,
                    userUnit: 1,
                    viewBox: [0, 0, 612, 792],
                    mediaBox: null,
                    viewportTransform: [1, 0, 0, -1, 0, 792],
                },
            }],
        },
    };
}

async function createSyntheticLocator(pageItems, {
    cache = null,
    onError = () => {},
    readerLocator = null,
} = {}) {
    const engine = createTestPDFEngine({
        loadDocument() {
            return createSyntheticPDFDocument(pageItems);
        },
    });
    const locator = new PDFAnnotationLocator({
        engine,
        cache,
        createSourceHash: async () => 'b'.repeat(64),
        measureText: ({ text }) => [...text].length,
        onError,
        readerLocator,
    });
    await locator.prepare(42, { fileData: new Uint8Array([1]) });
    return locator;
}

function createSyntheticPDFDocument(pageItems) {
    return {
        promise: Promise.resolve({
            numPages: pageItems.length,
            async getPageLabels() {
                return pageItems.map((_items, index) => String(index + 1));
            },
            async getPage(pageNumber) {
                return {
                    getViewport() {
                        return {
                            transform: [1, 0, 0, -1, 0, 792],
                            width: 612,
                            height: 792,
                        };
                    },
                    async getTextContent() {
                        return {
                            items: pageItems[pageNumber - 1],
                            styles: {
                                F1: {
                                    fontFamily: 'sans-serif',
                                    ascent: 0.8,
                                    descent: -0.2,
                                    vertical: false,
                                },
                            },
                        };
                    },
                    cleanup() {},
                };
            },
        }),
        destroy: async () => {},
    };
}

function createTextItem(text, {
    x = 72,
    y = 700,
    width = [...text].length * 10,
    height = 12,
    hasEOL = false,
    dir = 'ltr',
    transform = [12, 0, 0, 12, x, y],
} = {}) {
    return {
        str: text,
        dir,
        width,
        height,
        transform,
        fontName: 'F1',
        hasEOL,
    };
}

function createTestPDFEngine(options = {}) {
    return createPDFJSTextEngine({
        standardFontDataUrl: fileURLToPath(new URL(
            '../node_modules/pdfjs-dist/standard_fonts/',
            import.meta.url
        )),
        ...options,
    });
}

function assertRectCloseTo(actual, expected) {
    assert.equal(actual.length, expected.length);
    for (let index = 0; index < expected.length; index++) {
        assert.ok(
            Math.abs(actual[index] - expected[index]) < 0.01,
            `Expected ${actual[index]} to be close to ${expected[index]}`
        );
    }
}

function createNodeIOUtils() {
    return {
        async exists(filePath) {
            try {
                await stat(filePath);
                return true;
            }
            catch {
                return false;
            }
        },
        async makeDirectory(filePath, { ignoreExisting } = {}) {
            await mkdir(filePath, { recursive: Boolean(ignoreExisting) });
        },
        async readUTF8(filePath) {
            return readFile(filePath, 'utf8');
        },
        async writeUTF8(filePath, data, { tmpPath } = {}) {
            if (!tmpPath) return writeFile(filePath, data, 'utf8');
            await writeFile(tmpPath, data, 'utf8');
            await rename(tmpPath, filePath);
        },
        stat,
        async getChildren(filePath) {
            return (await readdir(filePath)).map(child => (
                path.join(filePath, child)
            ));
        },
        async remove(filePath, { recursive, ignoreAbsent } = {}) {
            await rm(filePath, {
                recursive: Boolean(recursive),
                force: Boolean(ignoreAbsent),
            });
        },
    };
}

test('locates a TeX selection against the glyphs of the PDF text layer', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            'where K is the operational knowledge made available to the agent as '
                + 'explicit operating context, so that Eq. (3)',
            { y: 700, width: 900, hasEOL: true }
        ),
        createTextItem('becomes at ∼ πθ (a | τ, ht, H, K).', {
            y: 686,
            width: 400,
            hasEOL: true,
        }),
    ]]);

    const located = await locator.locate(
        42,
        'so that Eq. (3) becomes a_{t} \\sim \\pi_{\\theta}(a \\mid \\tau, h_{t}, H, \\mathcal{K})',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 2);
    locator.dispose();
});

test('locates a TeX accent selection against a PDF spacing accent glyph', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('Algorithm 2 RRSI, selection side.', {
            y: 700,
            width: 400,
            hasEOL: true,
        }),
        createTextItem(
            'Require: screened H\u{1D461} , (\u{1D43B}\u{1D461} , \u02C6\u{1D446}\u{1D461} , \u02C6\u{1D436}\u{1D461} ), \u{1D446}\u2605, \u{1D6FF}, \u{1D458}',
            { y: 686, width: 600, hasEOL: true }
        ),
    ]]);

    const located = await locator.locate(
        42,
        'Require: screened \\mathcal{H}_t, (H_t, \\hat{S}_t, \\hat{C}_t), S^*, \\delta, k',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    locator.dispose();
});

test('locates TeX selections with primes, stars and \\max against PDF glyphs', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            '12: if \u02C6\u{1D446}\u2032 \u2265 \u{1D446}\u2605 \u2212 \u{1D6FF} and \u{1D450} and \u{1D454} then',
            { y: 700, width: 500, hasEOL: true }
        ),
        createTextItem(
            'The running best score is then updated as \u{1D446}\u2605 \u2190 max(\u{1D446}\u2605, \u02C6\u{1D446}(\u{1D43B}\u{1D461}+1)).',
            { y: 686, width: 800, hasEOL: true }
        ),
    ]]);

    for (const selectedText of [
        "12: if \\hat{S}' ≥ S^* - \\delta and c and g then",
        'The running best score is then updated as S^{\\star} \\leftarrow \\max(S^{\\star}, \\hat{S}(H_{t+1}))',
    ]) {
        const located = await locator.locate(42, selectedText, {
            pdfPageIndexHint: 0,
        });
        assert.equal(located.position.pageIndex, 0, selectedText);
        assert.equal(located.position.rects.length, 1, selectedText);
    }
    locator.dispose();
});

// BRS paper, Appendix C: the selection saves H' with no TeX command left.
test('locates a selection whose only math is a bare prime', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem(
            'Ridge/\u{1D43F}2-Style Complexity-Aware Acceptance. For a candidate \u{1D43B}\u2032 relative to the current harness',
            { y: 700, width: 900, hasEOL: true }
        ),
    ]]);

    const located = await locator.locate(
        42,
        "For a candidate H' relative to the",
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 1);
    locator.dispose();
});

test('keeps an unmatched TeX selection as not found', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('An unrelated paragraph about agents and benchmarks.', {
            width: 600,
            hasEOL: true,
        }),
    ]]);

    await assert.rejects(
        locator.locate(42, 'becomes a_{t} \\sim \\pi_{\\theta}(a \\mid \\tau)', {
            pdfPageIndexHint: 0,
        }),
        error => error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
    locator.dispose();
});

// Dream-RSI, page 5: the PDF prints T_{t}^{k} as "T 𝑘" over "𝑡".
test('locates a TeX selection whose scripts the PDF prints superscript first', async () => {
    const locator = await createSyntheticLocator([[
        createTextItem('Let T \u{1D458}', { y: 700, width: 60, hasEOL: true }),
        createTextItem(
            '\u{1D461} denote the new discovery tree after \u{1D458} completed decision rounds, with T 0',
            { y: 690, width: 700, hasEOL: true }
        ),
        createTextItem(
            '\u{1D461} = {\u{1D45F}}. A node batch \u{1D436}\u{1D458}',
            { y: 680, width: 300, hasEOL: true }
        ),
        createTextItem(
            '\u{1D461} \u2208 \u{1D434}(T \u{1D458}',
            { y: 670, width: 120, hasEOL: true }
        ),
        createTextItem(
            '\u{1D461} ; \u{1D44A}) and each node is assigned to a worker.',
            { y: 660, width: 500, hasEOL: true }
        ),
    ]]);

    const located = await locator.locate(
        42,
        'Let T_{t}^{k} denote the new discovery tree after k completed decision rounds, with T_{t}^{0} = \\{r\\}. A node batch C_{t}^{k} \\in A(\\mathcal{T}_{t}^{k}; W) and each node is assigned',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.position.pageIndex, 0);
    assert.equal(located.position.rects.length, 5);
    locator.dispose();
});

// Dream-RSI, pages 5-6: a TeX selection runs off the foot of one page, and
// the next page opens with \bigcup misencoded as a lone "Ð".
test('locates a TeX selection that crosses a page break into a misencoded operator', async () => {
    const header = 'Dream-RSI: Recursive Self-Improvement through Evolving Worlds';
    const locator = await createSyntheticLocator([[
        createTextItem(header, { y: 760, width: 400, hasEOL: true }),
        createTextItem(
            'After the exploration policy takes a nonempty batch, the next observed tree is T \u{1D458}+1',
            { y: 700, width: 700, hasEOL: true }
        ),
        createTextItem('\u{1D456} = T \u{1D458}', { y: 690, width: 80, hasEOL: true }),
        createTextItem('\u{1D456} \u222A', { y: 680, width: 30, hasEOL: true }),
        createTextItem('1', { y: 40, width: 10, hasEOL: true }),
    ], [
        createTextItem(header, { y: 760, width: 400, hasEOL: true }),
        createTextItem('\u00D0', { y: 700, width: 10, hasEOL: true }),
        createTextItem('\u{1D463}\u2208\u{1D436}\u{1D458}', { y: 690, width: 40, hasEOL: true }),
        createTextItem('\u{1D456}', { y: 680, width: 10, hasEOL: true }),
        createTextItem(
            'Child(\u{1D463}) denotes the node set containing unobserved children.',
            { y: 670, width: 600, hasEOL: true }
        ),
    ]]);

    const located = await locator.locate(
        42,
        'policy takes a nonempty batch, the next observed tree is T_{i}^{k+1} = T_{i}^{k} \\cup \\bigcup_{\\nu \\in C_{i}^{k}} \\text{Child}(\\nu) denotes the node set',
        { pdfPageIndexHint: 0 }
    );

    assert.equal(located.segments.length, 2);
    assert.deepEqual(located.segments.map(segment => segment.position.pageIndex), [0, 1]);
    assert.match(located.segments[0].text, /^policy takes/u);
    assert.match(located.segments[0].text, /\u222A$/u);
    assert.match(located.segments[1].text, /^\u00D0/u);
    assert.match(located.segments[1].text, /node set$/u);
    locator.dispose();
});
