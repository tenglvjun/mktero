import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
    createMarkdownAnnotationTextQuote,
    invalidMarkdownAnnotationStoreError,
    MARKDOWN_ANNOTATIONS_SET_ASIDE_WARNING,
    MarkdownLocalAnnotations,
    MAX_MARKDOWN_ANNOTATION_SEGMENTS,
    markdownAnnotationRangeMatchesSource,
    mergeAnnotationOverlays,
} from '../src/core/markdown-local-annotations.js';
import {
    MAX_PDF_ANNOTATION_TEXT_LENGTH,
} from '../src/core/pdf-annotation.js';

function captionEvidenceDocument() {
    const caption = 'Figure 1 | Complete caption.';
    const image = `![${caption}](generated/figure.png)`;
    const markdown = `Selected text.\n\n${image}`;
    const from = markdown.indexOf(image);
    const panel = [100, 100, 900, 300];
    const bbox = [100, 350, 900, 450];
    return {
        markdown,
        sourceHash: 'a'.repeat(64),
        figureMap: {
            version: 1,
            markdownHash: createHash('sha256').update(markdown).digest('hex'),
            figures: [{
                pageIndex: 0, visualBBox: panel, captionBBox: bbox,
                memberBlockIds: ['panel', 'caption'],
                panels: [{ blockId: 'panel', bbox: panel, originalAssetPath: 'images/panel.png' }],
                provenance: {
                    coordinateFrame: 'display-cropbox', rotation: 0,
                    pdfGeometry: {
                        width: 600, height: 800, rotation: 0, userUnit: 1,
                        viewBox: [0, 0, 600, 800], viewportTransform: [1, 0, 0, -1, 0, 800],
                    },
                    fragments: [
                        { blockId: 'panel', role: 'panel', bbox: panel, markdown: '![Panel](images/panel.png)' },
                        { blockId: 'caption', role: 'caption', bbox, markdown: caption },
                    ],
                },
                render: {
                    mode: 'pdf-region', assetPath: 'generated/figure.png',
                    range: { from, to: from + image.length },
                    captionRanges: [{ from: from + 2, to: from + 2 + caption.length }],
                },
            }],
        },
    };
}

const captionEvidenceDraft = {
    text: 'Selected text', comment: '', color: '#ffd400', ranges: [{ from: 0, to: 13 }],
};

test('keeps verified caption evidence for successive new highlights without persisting it in drafts or stores', async () => {
    const document = captionEvidenceDocument();
    const store = createMemoryStore();
    const calls = [];
    let nextID = 0;
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => `caption-${++nextID}`,
        async createPDFAnnotation(itemID, draft, context) {
            calls.push({ itemID, draft, context });
            return { id: `PDF${calls.length}` };
        },
    });
    await annotations.resolve(42, document.markdown, document);
    await annotations.create(42, captionEvidenceDraft);
    await waitFor(async () => (await store.get(42)).length === 0);
    await annotations.create(42, captionEvidenceDraft);
    await waitFor(() => calls.length === 2);
    for (const call of calls) {
        assert.equal(call.context?.pdfCaptionEvidence?.sourceHash, document.sourceHash);
        assert.equal(call.context.pdfCaptionEvidence.captions[0].text, 'Figure 1 | Complete caption.');
        assert.equal(Object.hasOwn(call.draft, 'pdfCaptionEvidence'), false);
        assert.equal(Object.hasOwn(call.draft, 'figureMap'), false);
    }
    assert.equal(calls[0].context.pdfCaptionEvidence, calls[1].context.pdfCaptionEvidence);
    assert.equal(JSON.stringify(await store.get(42)).includes('pdfCaptionEvidence'), false);
    annotations.dispose();
});

test('passes verified caption evidence on automatic and explicit failed retries while retaining reader and signal', async () => {
    const document = captionEvidenceDocument();
    const stored = { ...captionEvidenceDraft, id: 'mktero-old', source: 'markdown', type: 'highlight' };
    const store = createMemoryStore([stored]);
    const calls = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation(itemID, draft, context) {
            calls.push({ itemID, draft, context });
            throw Object.assign(new Error('no match'), { code: 'MKTERO_PDF_TEXT_NOT_FOUND' });
        },
    });
    await annotations.resolve(42, document.markdown, document);
    await waitFor(() => annotations.synchronizationFailures.get(42)?.has('mktero-old'));
    const reader = { itemID: 42 };
    const signal = new AbortController().signal;
    await annotations.retrySynchronization(42, 'mktero-old', { reader, signal, pdfCaptionEvidence: { forged: true } });
    await waitFor(() => calls.length === 2 && annotations.synchronizationFailures.get(42)?.has('mktero-old'));
    await annotations.resolve(42, document.markdown, { ...document, retryFailed: true });
    await waitFor(() => calls.length === 3);
    assert.equal(calls[1].context.reader, reader);
    assert.equal(calls[1].context.signal, signal);
    for (const call of calls) assert.equal(call.context.pdfCaptionEvidence.sourceHash, document.sourceHash);
    const records = await store.get(42);
    assert.equal(records.length, 1);
    assert.deepEqual(Object.keys(records[0]).sort(), [
        'color', 'comment', 'id', 'ranges', 'source', 'text', 'textQuote', 'type',
    ]);
    annotations.dispose();
});

test('clears caption evidence on changed or missing document identity and rejects caller-supplied unverified evidence', async () => {
    for (const invalid of [
        document => ({ ...document, markdown: document.markdown + ' changed' }),
        document => ({ ...document, sourceHash: null }),
        document => ({ ...document, figureMap: null }),
        document => ({ markdown: document.markdown }),
    ]) {
        const document = captionEvidenceDocument();
        const store = createMemoryStore();
        const calls = [];
        const annotations = new MarkdownLocalAnnotations({
            store,
            createID: () => 'caption',
            async createPDFAnnotation(_itemID, _draft, context) {
                calls.push(context);
                return { deferred: true };
            },
        });
        await annotations.resolve(42, document.markdown, document);
        const changed = invalid(document);
        await annotations.resolve(42, changed.markdown, changed);
        const created = await annotations.create(42, captionEvidenceDraft);
        await waitFor(() => calls.length === 1);
        const reader = { itemID: 42 };
        await annotations.retrySynchronization(42, created.id, { reader, pdfCaptionEvidence: { forged: true } });
        await waitFor(() => calls.length === 2);
        assert.equal(calls[0]?.pdfCaptionEvidence, undefined);
        assert.equal(calls[1]?.pdfCaptionEvidence, undefined);
        assert.equal(calls[1].reader, reader);
        annotations.dispose();
    }
});

test('isolates caption evidence by item and clears it on disposal', async () => {
    const values = new Map();
    const calls = [];
    const annotations = new MarkdownLocalAnnotations({
        store: {
            async get(id) { return values.get(id) || []; },
            async put(id, value) { values.set(id, structuredClone(value)); },
        },
        createID: () => 'caption',
        async createPDFAnnotation(itemID, _draft, context) {
            calls.push({ itemID, context });
            return { deferred: true };
        },
    });
    const document = captionEvidenceDocument();
    await annotations.resolve(42, document.markdown, document);
    await annotations.resolve(43, document.markdown, { ...document, sourceHash: 'b'.repeat(64) });
    await annotations.create(42, captionEvidenceDraft);
    await annotations.create(43, captionEvidenceDraft);
    await annotations.create(44, captionEvidenceDraft);
    await waitFor(() => calls.length === 3);
    assert.equal(calls.find(call => call.itemID === 42).context?.pdfCaptionEvidence?.sourceHash, 'a'.repeat(64));
    assert.equal(calls.find(call => call.itemID === 43).context?.pdfCaptionEvidence?.sourceHash, 'b'.repeat(64));
    assert.equal(calls.find(call => call.itemID === 44).context?.pdfCaptionEvidence, undefined);
    annotations.dispose();
    assert.equal(annotations.annotationDocuments.size, 0);
});

test('does not restore evidence from an older pending resolve or after disposal', async () => {
    for (const dispose of [false, true]) {
        const document = captionEvidenceDocument();
        let releaseRead;
        let readStarted = false;
        const blockedRead = new Promise(resolve => { releaseRead = resolve; });
        let value = [];
        const calls = [];
        const annotations = new MarkdownLocalAnnotations({
            store: {
                async get() {
                    if (!readStarted) {
                        readStarted = true;
                        await blockedRead;
                    }
                    return structuredClone(value);
                },
                async put(_itemID, updated) { value = structuredClone(updated); },
            },
            createID: () => 'caption',
            async createPDFAnnotation(_itemID, _draft, context) {
                calls.push(context);
                return { deferred: true };
            },
        });
        const old = annotations.resolve(42, document.markdown, document);
        const current = dispose ? null : annotations.resolve(42, document.markdown, {
            ...document, sourceHash: 'b'.repeat(64),
        });
        await waitFor(() => readStarted);
        if (dispose) {
            annotations.dispose();
            releaseRead();
            await old;
            assert.equal(annotations.annotationDocuments.size, 0);
        }
        else {
            assert.equal(annotations.annotationDocuments.get(42).evidence, null);
            releaseRead();
            await Promise.all([old, current]);
            await annotations.create(42, captionEvidenceDraft);
            await waitFor(() => calls.length === 1);
            assert.equal(calls[0].pdfCaptionEvidence.sourceHash, 'b'.repeat(64));
            annotations.dispose();
        }
    }
});

test('creates, updates, and deletes a persistent Markdown annotation', async () => {
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
    });

    const created = await annotations.create(42, {
        text: 'Selected text',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 5, to: 18 }],
    });
    const updated = await annotations.update(42, created.id, {
        comment: 'Review this',
        color: '#ff6666',
    });

    assert.equal(updated.comment, 'Review this');
    assert.equal(updated.color, '#ff6666');
    assert.equal(updated.source, 'markdown');
    assert.deepEqual((await store.get(42))[0], {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'Selected text',
        comment: 'Review this',
        color: '#ff6666',
        ranges: [{ from: 5, to: 18 }],
    });

    await annotations.delete(42, created.id);
    assert.deepEqual(await store.get(42), []);
});

test('creates a Zotero PDF annotation for a Markdown highlight', async () => {
    const createdPDFAnnotations = [];
    const synchronizationChanges = [];
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        createPDFAnnotation: async (itemID, annotation) => {
            createdPDFAnnotations.push({ itemID, annotation });
            return {
                ...annotation,
                id: 'ZOTERO001',
                source: 'zotero',
                pageLabel: '1',
            };
        },
        onSynchronizationChange: itemID => {
            synchronizationChanges.push(itemID);
        },
    });
    const draft = {
        text: 'The sound of stress recovery',
        comment: 'Paper title',
        color: '#ffd400',
        ranges: [{ from: 0, to: 28 }],
    };

    const created = await annotations.create(42, draft);

    assert.equal(created.id, 'mktero-local-1');
    assert.deepEqual(created.synchronization, { status: 'pending' });
    assert.equal(created.source, 'markdown');
    await waitFor(() => createdPDFAnnotations.length === 1);
    assert.deepEqual(createdPDFAnnotations, [{
        itemID: 42,
        annotation: { ...draft, type: 'highlight' },
    }]);
    await waitFor(async () => (await store.get(42)).length === 0);
    assert.deepEqual(synchronizationChanges, [42]);
});

test('preserves a local underline through editing, reopening, and a PDF retry', async () => {
    const markdown = 'Selected text';
    const store = createMemoryStore();
    const firstReader = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-underline',
    });
    const created = await firstReader.create(42, {
        type: 'underline', text: markdown, color: '#ffd400',
        ranges: [{ from: 0, to: markdown.length }],
    });
    assert.equal(created.type, 'underline');
    const edited = await firstReader.update(42, created.id, {
        color: '#2ea8e5', comment: 'Check the source',
    });
    assert.equal(edited.type, 'underline');
    firstReader.dispose();

    const attempts = [];
    const errors = [];
    const reopened = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation(_itemID, draft) {
            attempts.push(draft);
            if (attempts.length === 1) {
                const error = new Error('Ambiguous PDF passage');
                error.code = 'MKTERO_PDF_TEXT_AMBIGUOUS';
                throw error;
            }
            return { id: 'UNDER001' };
        },
        onError: error => errors.push(error),
    });

    await reopened.resolve(42, markdown);
    await waitFor(() => errors.length === 1);
    const { matched: [local] } = await reopened.resolve(42, markdown);
    assert.equal(local.type, 'underline');
    assert.deepEqual(local.synchronization, { status: 'failed', reason: 'text-ambiguous' });

    await reopened.retrySynchronization(42, created.id);
    await waitFor(() => reopened.synchronizedAnnotationIDs(42, created.id)?.length === 1);
    assert.deepEqual(reopened.synchronizedAnnotationIDs(42, created.id), ['UNDER001']);
    assert.deepEqual(await store.get(42), []);
    assert.equal(attempts.length, 2);
    for (const draft of attempts) {
        assert.equal(draft.type, 'underline');
        assert.equal(draft.color, '#2ea8e5');
        assert.equal(draft.comment, 'Check the source');
    }
    reopened.dispose();
});

test('persists a supplied PDF page hint before first synchronization', async () => {
    const store = createMemoryStore();
    const synchronized = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation(_itemID, draft) {
            synchronized.push(draft);
            return { deferred: true };
        },
    });

    await annotations.create(42, {
        text: 'core body temperature',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 4, to: 25 }],
        pdfPageIndexHint: 1,
    });

    await waitFor(() => synchronized.length === 1);
    assert.equal(synchronized[0].pdfPageIndexHint, 1);
    assert.equal((await store.get(42))[0].pdfPageIndexHint, 1);
});

test('persists a mapped OCR region for formula lookup fallback', async () => {
    const store = createMemoryStore();
    const synchronized = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation(_itemID, draft) {
            synchronized.push(draft);
            return { deferred: true };
        },
    });
    const pdfRegion = { pageIndex: 3, bbox: [231.9, 444, 376.5, 465.2] };

    await annotations.create(42, {
        text: '\\int_ {0} ^ {+ \\infty} d t',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 4, to: 25 }],
        pdfRegion,
    });

    await waitFor(() => synchronized.length === 1);
    assert.deepEqual(synchronized[0].pdfRegion, pdfRegion);
    assert.deepEqual((await store.get(42))[0].pdfRegion, pdfRegion);
});

test('rejects a malformed mapped OCR region before writing it', async () => {
    let putCalls = 0;
    const annotations = new MarkdownLocalAnnotations({
        store: {
            async get() {
                return [];
            },
            async put() {
                putCalls++;
            },
        },
        createID: () => 'local-1',
    });
    const draft = {
        text: 'Selected text',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 13 }],
    };

    await assert.rejects(
        () => annotations.create(42, {
            ...draft,
            pdfRegion: { pageIndex: -1, bbox: [0, 0, 10, 10] },
        }),
        /Invalid Markdown annotation/
    );
    await assert.rejects(
        () => annotations.create(42, {
            ...draft,
            pdfRegion: { pageIndex: 0, bbox: [10, 10, 0, 0] },
        }),
        /Invalid Markdown annotation/
    );
    assert.equal(putCalls, 0);
});

test('persists surrounding text for PDF synchronization retries', async () => {
    const store = createMemoryStore();
    const synchronized = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation(_itemID, draft) {
            synchronized.push(draft);
            return { deferred: true };
        },
    });
    const textQuote = {
        prefix: 'SUMMARY ANSWER: ',
        suffix: ' for this study.',
    };

    await annotations.create(42, {
        text: 'Repeated result',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 16, to: 31 }],
        textQuote,
    });

    await waitFor(() => synchronized.length === 1);
    assert.deepEqual(synchronized[0].textQuote, textQuote);
    assert.deepEqual((await store.get(42))[0].textQuote, textQuote);
});

test('persists a Markdown highlight without waiting for PDF synchronization', async () => {
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        createPDFAnnotation: async () => new Promise(() => {}),
    });
    const draft = {
        text: 'The sound of stress recovery',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 28 }],
    };

    const outcome = await Promise.race([
        annotations.create(42, draft),
        new Promise(resolve => setImmediate(() => resolve('stalled'))),
    ]);

    assert.notEqual(outcome, 'stalled');
    assert.equal(outcome.id, 'mktero-local-1');
    assert.equal(outcome.source, 'markdown');
    assert.deepEqual(await store.get(42), [{
        ...draft,
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
    }]);
    annotations.dispose();
});

test('keeps a deferred Markdown highlight without reporting a failure', async () => {
    const store = createMemoryStore();
    const errors = [];
    const synchronizationChanges = [];
    let createCalls = 0;
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        createPDFAnnotation: async () => {
            createCalls++;
            return { deferred: true };
        },
        onError: error => errors.push(error.message),
        onSynchronizationChange: itemID => {
            synchronizationChanges.push(itemID);
        },
    });
    const draft = {
        text: 'The sound of stress recovery',
        comment: 'Paper title',
        color: '#ffd400',
        ranges: [{ from: 0, to: 28 }],
    };

    const created = await annotations.create(42, draft);
    await waitFor(() => createCalls === 1);
    const resolved = await annotations.resolve(
        42,
        'The sound of stress recovery continues.'
    );
    await waitFor(() => createCalls === 2);

    assert.equal(created.id, 'mktero-local-1');
    assert.deepEqual(await store.get(42), [{
        ...draft,
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        textQuote: {
            prefix: '',
            suffix: ' continues.',
        },
    }]);
    assert.equal(resolved.warning, undefined);
    assert.deepEqual(resolved.matched[0].synchronization, {
        status: 'pending',
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(synchronizationChanges, []);
});

test('synchronizes deferred Markdown highlights when the PDF is opened later', async () => {
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'The sound of stress recovery',
        comment: 'Paper title',
        color: '#ffd400',
        ranges: [{ from: 0, to: 28 }],
    };
    const store = createMemoryStore([local]);
    let readerOpen = false;
    let createCalls = 0;
    const contexts = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation(_itemID, _draft, context) {
            createCalls++;
            contexts.push(context);
            return readerOpen
                ? { id: 'ZOTERO001', source: 'zotero' }
                : { deferred: true };
        },
    });

    await annotations.synchronizePending(42);
    await waitFor(() => createCalls === 1);
    assert.deepEqual(await store.get(42), [local]);

    readerOpen = true;
    const context = { reader: { itemID: 42 } };
    await annotations.synchronizePending(42, context);

    await waitFor(() => createCalls === 2);
    await waitFor(async () => (await store.get(42)).length === 0);
    assert.deepEqual(contexts, [null, context]);
});

test('deletes a newly synchronized PDF highlight after its local draft was deleted', async () => {
    let finishSynchronization;
    let synchronizationStarted = false;
    const synchronization = new Promise(resolve => {
        finishSynchronization = resolve;
    });
    const deleted = [];
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation() {
            synchronizationStarted = true;
            return synchronization;
        },
        async deletePDFAnnotation(itemID, annotationID) {
            deleted.push({ itemID, annotationID });
        },
    });
    const created = await annotations.create(42, {
        text: 'Selected text',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 13 }],
    });
    await waitFor(() => synchronizationStarted);

    await annotations.delete(42, created.id);
    finishSynchronization({ id: 'ZOTERO001', reused: false });

    await waitFor(() => deleted.length === 1);
    assert.deepEqual(deleted, [{
        itemID: 42,
        annotationID: 'ZOTERO001',
    }]);
    assert.deepEqual(await store.get(42), []);
});

test('deletes every page highlight after a cross-page draft is deleted', async () => {
    let finishSynchronization;
    let synchronizationStarted = false;
    const synchronization = new Promise(resolve => {
        finishSynchronization = resolve;
    });
    const deleted = [];
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation() {
            synchronizationStarted = true;
            return synchronization;
        },
        async deletePDFAnnotation(itemID, annotationID) {
            deleted.push({ itemID, annotationID });
        },
    });
    const created = await annotations.create(42, {
        text: 'Cross-page text',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 15 }],
    });
    await waitFor(() => synchronizationStarted);

    await annotations.delete(42, created.id);
    finishSynchronization({
        id: 'ZOTERO001',
        annotationIDs: ['ZOTERO001', 'ZOTERO002'],
        reused: false,
    });

    await waitFor(() => deleted.length === 2);
    assert.deepEqual(deleted, [
        { itemID: 42, annotationID: 'ZOTERO001' },
        { itemID: 42, annotationID: 'ZOTERO002' },
    ]);
    assert.deepEqual(await store.get(42), []);
});

test('migrates an existing local Markdown highlight into Zotero PDF', async () => {
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'The sound of stress recovery',
        comment: 'Paper title',
        color: '#ffd400',
        ranges: [{ from: 4, to: 32 }],
    };
    const store = createMemoryStore([local]);
    const synchronized = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation(itemID, draft) {
            synchronized.push({ itemID, draft });
            return {
                id: 'ZOTERO001',
                source: 'zotero',
                type: 'highlight',
                text: draft.text,
                comment: draft.comment,
                color: draft.color,
                pageLabel: '1',
                pageIndex: 0,
                sortIndex: '00000|000001|00000',
            };
        },
    });

    const result = await annotations.resolve(
        42,
        'The The sound of stress recovery continues.'
    );

    assert.equal(result.matched[0].id, 'mktero-local-1');
    assert.equal(result.matched[0].source, 'markdown');
    await waitFor(() => synchronized.length === 1);
    await waitFor(async () => (await store.get(42)).length === 0);
    assert.deepEqual(synchronized, [{
        itemID: 42,
        draft: {
            type: 'highlight',
            text: local.text,
            comment: local.comment,
            color: local.color,
            ranges: local.ranges,
            textQuote: {
                prefix: 'The ',
                suffix: ' continues.',
            },
        },
    }]);
});

test('backfills a PDF page hint before synchronizing an existing highlight', async () => {
    const markdown = 'The basal body temperature remained elevated.';
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'basal body temperature',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 4, to: 26 }],
    };
    const store = createMemoryStore([local]);
    const synchronized = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation(_itemID, draft) {
            synchronized.push(draft);
            return { deferred: true };
        },
    });

    await annotations.resolve(42, markdown, {
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: [{ pageIndex: 0, bbox: [100, 100, 900, 220] }],
        }],
    });

    await waitFor(() => synchronized.length === 1);
    assert.equal(synchronized[0].pdfPageIndexHint, 0);
    assert.equal((await store.get(42))[0].pdfPageIndexHint, 0);
});

test('backfills surrounding text before synchronizing an existing highlight', async () => {
    const markdown = 'SUMMARY ANSWER: Repeated result for this study.';
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'Repeated result',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 16, to: 31 }],
    };
    const store = createMemoryStore([local]);
    const synchronized = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation(_itemID, draft) {
            synchronized.push(draft);
            return { deferred: true };
        },
    });

    await annotations.resolve(42, markdown);

    await waitFor(() => synchronized.length === 1);
    assert.deepEqual(synchronized[0].textQuote, {
        prefix: 'SUMMARY ANSWER: ',
        suffix: ' for this study.',
    });
    assert.deepEqual((await store.get(42))[0].textQuote, {
        prefix: 'SUMMARY ANSWER: ',
        suffix: ' for this study.',
    });
});

test('keeps resolved annotations when text quote backfill cannot be saved', async () => {
    const markdown = 'SUMMARY ANSWER: Repeated result for this study.';
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'Repeated result',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 16, to: 31 }],
    };
    const errors = [];
    let synchronizationCalls = 0;
    const annotations = new MarkdownLocalAnnotations({
        store: {
            async get() {
                return [local];
            },
            async put() {
                throw new Error('profile storage unavailable');
            },
        },
        async createPDFAnnotation() {
            synchronizationCalls++;
            return { deferred: true };
        },
        onError: error => errors.push(error.message),
    });

    const result = await annotations.resolve(42, markdown);
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(result.matched.map(annotation => annotation.id), [local.id]);
    assert.deepEqual(result.matched[0].textQuote, {
        prefix: 'SUMMARY ANSWER: ',
        suffix: ' for this study.',
    });
    assert.deepEqual(result.unmatched, []);
    assert.equal(result.warning, undefined);
    assert.equal(synchronizationCalls, 0);
    assert.deepEqual(errors, ['profile storage unavailable']);
});

test('cancels queued synchronization when anchor backfill cannot be saved', async () => {
    const first = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'First result',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 12 }],
    };
    const repeated = {
        id: 'mktero-local-2',
        source: 'markdown',
        type: 'highlight',
        text: 'Repeated result',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 29, to: 44 }],
    };
    let releaseFirst;
    const firstPending = new Promise(resolve => {
        releaseFirst = resolve;
    });
    const synchronized = [];
    const annotations = new MarkdownLocalAnnotations({
        store: {
            async get() {
                return [first, repeated];
            },
            async put() {
                throw new Error('profile storage unavailable');
            },
        },
        async createPDFAnnotation(_itemID, draft) {
            synchronized.push(draft.text);
            if (draft.text === first.text) await firstPending;
            return { deferred: true };
        },
    });

    await annotations.retrySynchronization(42, first.id);
    await waitFor(() => synchronized.length === 1);
    await annotations.retrySynchronization(42, repeated.id);
    await annotations.resolve(
        42,
        'First result. SUMMARY ANSWER: Repeated result for this study.'
    );
    releaseFirst();
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(synchronized, [first.text]);
});

test('refreshes a stale PDF page hint from the current source map', async () => {
    const markdown = 'The core body temperature remained elevated.';
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'core body temperature',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 4, to: 25 }],
        pdfPageIndexHint: 0,
    };
    const store = createMemoryStore([local]);
    const synchronized = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation(_itemID, draft) {
            synchronized.push(draft);
            return { deferred: true };
        },
    });

    await annotations.resolve(42, markdown, {
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: [{ pageIndex: 1, bbox: [100, 100, 900, 220] }],
        }],
    });

    await waitFor(() => synchronized.length === 1);
    assert.equal(synchronized[0].pdfPageIndexHint, 1);
    assert.equal((await store.get(42))[0].pdfPageIndexHint, 1);
});

test('removes a stale PDF page hint when current source evidence is ambiguous', async () => {
    const markdown = 'The core body temperature remained elevated.';
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'core body temperature',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 4, to: 25 }],
        pdfPageIndexHint: 0,
    };
    const store = createMemoryStore([local]);
    const synchronized = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation(_itemID, draft) {
            synchronized.push(draft);
            return { deferred: true };
        },
    });

    await annotations.resolve(42, markdown, {
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: [
                { pageIndex: 0, bbox: [100, 100, 900, 220] },
                { pageIndex: 1, bbox: [100, 100, 900, 220] },
            ],
        }],
    });

    await waitFor(() => synchronized.length === 1);
    assert.equal('pdfPageIndexHint' in synchronized[0], false);
    assert.equal('pdfPageIndexHint' in (await store.get(42))[0], false);
});

test('removes an unvalidated PDF page hint when source-map work is exhausted', async () => {
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'Selected text',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 13 }],
        pdfPageIndexHint: 4,
    };
    const sourceMap = [];
    sourceMap.length = 10_000_001;
    const store = createMemoryStore([local]);
    const synchronized = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation(_itemID, draft) {
            synchronized.push(draft);
            return { deferred: true };
        },
    });

    await annotations.resolve(42, 'Selected text', { sourceMap });

    await waitFor(() => synchronized.length === 1);
    assert.equal('pdfPageIndexHint' in synchronized[0], false);
    assert.equal('pdfPageIndexHint' in (await store.get(42))[0], false);
});

test('keeps a local highlight when PDF synchronization fails', async () => {
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'The sound of stress recovery',
        comment: 'Paper title',
        color: '#ffd400',
        ranges: [{ from: 4, to: 32 }],
    };
    const store = createMemoryStore([local]);
    const errors = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation() {
            const error = new Error('PDF text not found');
            error.code = 'MKTERO_PDF_TEXT_NOT_FOUND';
            throw error;
        },
        onError: error => errors.push(error.message),
    });

    const result = await annotations.resolve(
        42,
        'The The sound of stress recovery continues.'
    );

    await waitFor(() => errors.length === 1);
    const retried = await annotations.resolve(
        42,
        'The The sound of stress recovery continues.'
    );

    assert.deepEqual(await store.get(42), [{
        ...local,
        textQuote: {
            prefix: 'The ',
            suffix: ' continues.',
        },
    }]);
    assert.equal(result.matched[0].id, local.id);
    assert.deepEqual(result.matched[0].synchronization, {
        status: 'pending',
    });
    assert.deepEqual(retried.matched[0].synchronization, {
        status: 'failed',
        reason: 'text-not-found',
    });
    assert.equal(
        retried.warning,
        'Some local Markdown annotations could not be synchronized to the PDF.'
    );
    assert.deepEqual(errors, ['PDF text not found']);
});

test('reports an unavailable local PDF index without exposing details', async () => {
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'Selected text',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 13 }],
    };
    const store = createMemoryStore([local]);
    let createCalls = 0;
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation() {
            createCalls++;
            const error = new Error('private attachment path');
            error.code = 'MKTERO_PDF_INDEX_UNAVAILABLE';
            throw error;
        },
    });

    await annotations.resolve(42, 'Selected text');
    await waitFor(() => createCalls === 1);
    const result = await annotations.resolve(42, 'Selected text');

    assert.deepEqual(result.matched[0].synchronization, {
        status: 'failed',
        reason: 'pdf-index-unavailable',
    });
    assert.doesNotMatch(
        JSON.stringify(result.matched[0]),
        /private attachment path/
    );
});

test('retries a failed PDF synchronization when explicitly requested', async () => {
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'The sound of stress recovery',
        comment: 'Paper title',
        color: '#ffd400',
        ranges: [{ from: 4, to: 32 }],
    };
    const store = createMemoryStore([local]);
    let createCalls = 0;
    const errors = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation() {
            createCalls++;
            if (createCalls === 1) throw new Error('PDF reader unavailable');
            return { id: 'ZOTERO001', source: 'zotero' };
        },
        onError: error => errors.push(error.message),
    });
    const markdown = 'The The sound of stress recovery continues.';

    await annotations.resolve(42, markdown);
    await waitFor(() => errors.length === 1);
    await annotations.resolve(42, markdown, { retryFailed: true });

    await waitFor(() => createCalls === 2);
    await waitFor(async () => (await store.get(42)).length === 0);
});

test('retries one failed PDF synchronization through the public interface', async () => {
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'The sound of stress recovery',
        comment: 'Paper title',
        color: '#ffd400',
        ranges: [{ from: 4, to: 32 }],
    };
    const store = createMemoryStore([local]);
    let createCalls = 0;
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation() {
            createCalls++;
            if (createCalls === 1) {
                const error = new Error('PDF reader unavailable');
                error.code = 'MKTERO_PDF_READER_UNAVAILABLE';
                throw error;
            }
            return { id: 'ZOTERO001', source: 'zotero' };
        },
    });
    const markdown = 'The The sound of stress recovery continues.';

    await annotations.resolve(42, markdown);
    await waitFor(() => createCalls === 1);
    const failed = await annotations.resolve(42, markdown);
    const retrying = await annotations.retrySynchronization(
        42,
        local.id
    );

    assert.deepEqual(failed.matched[0].synchronization, {
        status: 'failed',
        reason: 'reader-unavailable',
    });
    assert.deepEqual(retrying, {
        id: local.id,
        synchronization: { status: 'pending' },
    });
    await waitFor(() => createCalls === 2);
    await waitFor(async () => (await store.get(42)).length === 0);
});

test('does not expose unexpected synchronization error details', async () => {
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'Selected text',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 13 }],
    };
    const store = createMemoryStore([local]);
    let createCalls = 0;
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation() {
            createCalls++;
            throw new Error('authenticated response must stay private');
        },
    });

    await annotations.resolve(42, 'Selected text');
    await waitFor(() => createCalls === 1);
    const result = await annotations.resolve(42, 'Selected text');

    assert.deepEqual(result.matched[0].synchronization, {
        status: 'failed',
        reason: 'unknown',
    });
    assert.doesNotMatch(
        JSON.stringify(result.matched[0]),
        /authenticated response/
    );
});

test('keeps synchronization failures visible when a local quote is unmatched', async () => {
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'Selected text',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 13 }],
    };
    const store = createMemoryStore([local]);
    let createCalls = 0;
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation() {
            createCalls++;
            const error = new Error('PDF text is ambiguous');
            error.code = 'MKTERO_PDF_TEXT_AMBIGUOUS';
            throw error;
        },
    });

    await annotations.resolve(42, 'Selected text');
    await waitFor(() => createCalls === 1);
    const result = await annotations.resolve(42, 'Replacement text');

    assert.equal(result.matched.length, 0);
    assert.equal(result.unmatched[0].id, local.id);
    assert.deepEqual(result.unmatched[0].synchronization, {
        status: 'failed',
        reason: 'text-ambiguous',
    });
});

test('serializes concurrent migration of the same local highlight', async () => {
    const local = {
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'The sound of stress recovery',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 4, to: 32 }],
    };
    const store = createMemoryStore([local]);
    let createCalls = 0;
    let releaseCreation;
    const creationAllowed = new Promise(resolve => {
        releaseCreation = resolve;
    });
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation() {
            createCalls++;
            await creationAllowed;
            return {
                ...local,
                id: 'ZOTERO001',
                source: 'zotero',
            };
        },
    });
    const markdown = 'The The sound of stress recovery continues.';

    const first = annotations.resolve(42, markdown);
    await Promise.resolve();
    await Promise.resolve();
    const second = annotations.resolve(42, markdown);
    const secondResult = await second;

    await waitFor(() => createCalls === 1);
    assert.equal(createCalls, 1);
    assert.equal(secondResult.matched[0].id, 'mktero-local-1');
    releaseCreation();
    const firstResult = await first;
    assert.equal(firstResult.matched[0].id, 'mktero-local-1');
    await waitFor(async () => (await store.get(42)).length === 0);
    assert.equal(createCalls, 1);
});

test('restores saved ranges and relocates a uniquely moved Markdown quote', async () => {
    const store = createMemoryStore([{
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'important result',
        comment: 'Keep this',
        color: '#ffd400',
        ranges: [{ from: 4, to: 20 }],
    }]);
    const annotations = new MarkdownLocalAnnotations({ store });

    const original = await annotations.resolve(42, 'The important result stands.');
    const moved = await annotations.resolve(
        42,
        'A preface. The important result stands.'
    );

    assert.deepEqual(original.matched[0].ranges, [{ from: 4, to: 20 }]);
    assert.deepEqual(moved.matched[0].ranges, [{ from: 15, to: 31 }]);
    assert.equal(moved.matched[0].matchKind, 'local');
    assert.deepEqual((await store.get(42))[0].ranges, [{ from: 15, to: 31 }]);
});

test('persists an exact correction mapping for repeated annotation text', async () => {
    const original = 'same quote first; same quote selected.';
    const selectedFrom = original.lastIndexOf('same quote');
    const store = createMemoryStore([{
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'same quote',
        comment: '',
        color: '#ffd400',
        ranges: [{
            from: selectedFrom,
            to: selectedFrom + 'same quote'.length,
        }],
    }]);
    const annotations = new MarkdownLocalAnnotations({ store });
    const corrected = `Preface. ${original}`;
    const mappedFrom = selectedFrom + 'Preface. '.length;

    await annotations.remapRanges(42, [{
        id: 'mktero-local-1',
        source: 'markdown',
        rangeIndex: 0,
        oldFrom: selectedFrom,
        oldTo: selectedFrom + 'same quote'.length,
        from: mappedFrom,
        to: mappedFrom + 'same quote'.length,
    }], corrected);

    const reopened = new MarkdownLocalAnnotations({ store });
    const result = await reopened.resolve(42, corrected);
    assert.deepEqual(result.matched[0].ranges, [{
        from: mappedFrom,
        to: mappedFrom + 'same quote'.length,
    }]);
    assert.deepEqual(result.unmatched, []);
});

test('restores a Markdown note selected across a superscript citation range', async () => {
    const markdown = [
        'According to several studies $^{11-14}$ , the menstrual cycle length',
        'can be classified into two groups ‘standard’ and ‘menstrual dysfunction’,',
        'where a cycle length greater than 35 days is classified as',
        '‘menstrual dysfunction’ and otherwise as standard.',
    ].join(' ');
    const selectedText = markdown.replace('$^{11-14}$', '11-14');
    const local = {
        id: 'mktero-local-citation-range',
        source: 'markdown',
        type: 'highlight',
        text: selectedText,
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: markdown.length }],
    };
    const annotations = new MarkdownLocalAnnotations({
        store: createMemoryStore([local]),
    });

    const result = await annotations.resolve(42, markdown);

    assert.deepEqual(result.matched.map(annotation => annotation.id), [
        local.id,
    ]);
    assert.deepEqual(result.unmatched, []);
    assert.deepEqual(result.matched[0].ranges, [{
        from: 0,
        to: markdown.length,
    }]);
});

test('relocates a local quote after Markdown whitespace is reflowed', async () => {
    const store = createMemoryStore([{
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'important result',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 40, to: 56 }],
    }]);
    const annotations = new MarkdownLocalAnnotations({ store });

    const result = await annotations.resolve(
        42,
        'A preface. The important\nresult stands.'
    );

    assert.deepEqual(result.matched[0].ranges, [{ from: 15, to: 31 }]);
});

test('does not guess when a moved Markdown quote becomes ambiguous', async () => {
    const store = createMemoryStore([{
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'same quote',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 50, to: 60 }],
    }]);
    const annotations = new MarkdownLocalAnnotations({ store });

    const result = await annotations.resolve(
        42,
        'same quote appears, and the same quote appears again.'
    );

    assert.deepEqual(result.matched, []);
    assert.equal(result.unmatched[0].reason, 'ambiguous');
});

test('rejects unsafe local annotation input before writing it', async () => {
    let putCalls = 0;
    const annotations = new MarkdownLocalAnnotations({
        store: {
            async get() {
                return [];
            },
            async put() {
                putCalls++;
            },
        },
        createID: () => 'local-1',
    });
    const draft = {
        text: 'Selected text',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 13 }],
    };

    await assert.rejects(
        () => annotations.create(42, {
            ...draft,
            color: '#fff; color: red',
        }),
        /Invalid Markdown annotation/
    );
    await assert.rejects(
        () => annotations.create(42, {
            ...draft,
            ranges: [{ from: 0, to: 8 * 1024 * 1024 + 1 }],
        }),
        /ranges exceed/
    );
    await assert.rejects(
        () => annotations.create(42, {
            ...draft,
            comment: 'x'.repeat(MAX_PDF_ANNOTATION_TEXT_LENGTH + 1),
        }),
        /Invalid Markdown annotation/
    );
    await assert.rejects(
        () => annotations.create(42, {
            ...draft,
            pdfPageIndexHint: -1,
        }),
        /Invalid Markdown annotation/
    );
    assert.equal(putCalls, 0);
});

test('reports an unreadable local annotation store without breaking conversion', async () => {
    const errors = [];
    const annotations = new MarkdownLocalAnnotations({
        store: {
            async get() {
                throw new Error('private filesystem detail');
            },
            async put() {},
        },
        onError: error => errors.push(error.message),
    });

    const result = await annotations.resolve(42, 'Readable Markdown');

    assert.deepEqual(result, {
        matched: [],
        unmatched: [],
        warning: 'Local Markdown annotations could not be loaded.',
    });
    assert.deepEqual(errors, ['private filesystem detail']);
});

test('matches a display math annotation to its formula text', () => {
    const formula = '(R_t, \\Delta\\Sigma_t, a_t)';
    const markdown = `Intro.\n\n$$\n${formula}\n$$\n\nBody.`;
    const from = markdown.indexOf('$$');
    const to = markdown.lastIndexOf('$$') + 2;
    assert.equal(
        markdownAnnotationRangeMatchesSource(
            markdown,
            [{ from, to }],
            formula
        ),
        true
    );
});

test('matches a split Markdown annotation that skipped chrome', () => {
    const markdown = 'Hello\n\n12\n\nWorld';
    assert.equal(
        markdownAnnotationRangeMatchesSource(
            markdown,
            [{ from: 0, to: 5 }, { from: 11, to: 16 }],
            'HelloWorld'
        ),
        true
    );
});

test('builds a text quote that skips chrome between split ranges', () => {
    const markdown = 'Alpha Hello\n\n12\n\nWorld Omega';
    const quote = createMarkdownAnnotationTextQuote(
        markdown,
        [{ from: 6, to: 11 }, { from: 17, to: 22 }],
        [{ from: 11, to: 17 }]
    );
    assert.equal(quote.prefix.includes('12'), false);
    assert.equal(quote.suffix.includes('12'), false);
});

test('merges PDF and local annotations without changing either overlay', () => {
    const pdf = { matched: [{ id: 'PDF1' }], unmatched: [] };
    const local = { matched: [{ id: 'mktero-local-1' }], unmatched: [] };

    assert.deepEqual(mergeAnnotationOverlays(pdf, local), {
        matched: [{ id: 'PDF1' }, { id: 'mktero-local-1' }],
        unmatched: [],
    });
});

function createMemoryStore(initial = []) {
    let value = structuredClone(initial);
    return {
        async get() {
            return structuredClone(value);
        },
        async put(_itemID, annotations) {
            value = structuredClone(annotations);
        },
    };
}

function synchronizedLocalAnnotations({
    saved = { id: 'ZOTERO001', reused: false },
    pdfCalls = [],
    store = createMemoryStore(),
} = {}) {
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation() {
            return structuredClone(saved);
        },
        async deletePDFAnnotation(itemID, annotationID) {
            pdfCalls.push(['delete', itemID, annotationID]);
        },
        async updatePDFAnnotationComment(itemID, annotationID, comment) {
            pdfCalls.push(['comment', itemID, annotationID, comment]);
        },
        async changePDFAnnotationColor(itemID, annotationID, color) {
            pdfCalls.push(['color', itemID, annotationID, color]);
        },
    });
    return { annotations, pdfCalls, store };
}

async function createSynchronizedHighlight(annotations, store) {
    const created = await annotations.create(42, {
        text: 'Selected text',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 13 }],
    });
    await waitFor(async () => (await store.get(42)).length === 0);
    return created;
}

test('saves a note opened before synchronization on the PDF annotation', async () => {
    const { annotations, pdfCalls, store } = synchronizedLocalAnnotations();
    const created = await createSynchronizedHighlight(annotations, store);

    assert.deepEqual(
        annotations.synchronizedAnnotationIDs(42, created.id),
        ['ZOTERO001']
    );
    const saved = await annotations.update(42, created.id, {
        comment: 'Written after the sync',
        text: 'Selected text',
        ranges: [{ from: 0, to: 13 }],
    });

    assert.equal(saved, null);
    assert.deepEqual(pdfCalls, [
        ['comment', 42, 'ZOTERO001', 'Written after the sync'],
    ]);
    assert.deepEqual(await store.get(42), []);
});

test('recolors every page part of a synchronized cross-page highlight', async () => {
    const { annotations, pdfCalls, store } = synchronizedLocalAnnotations({
        saved: {
            id: 'ZOTERO001',
            annotationIDs: ['ZOTERO001', 'ZOTERO002'],
            createdAnnotationIDs: ['ZOTERO001', 'ZOTERO002'],
            reused: false,
        },
    });
    const created = await createSynchronizedHighlight(annotations, store);

    await annotations.update(42, created.id, { color: '#ff6666' });
    await annotations.update(42, created.id, { comment: 'Only the first part' });

    assert.deepEqual(pdfCalls, [
        ['color', 42, 'ZOTERO001', '#ff6666'],
        ['color', 42, 'ZOTERO002', '#ff6666'],
        ['comment', 42, 'ZOTERO001', 'Only the first part'],
    ]);
});

test('deletes a synchronized highlight through its local id', async () => {
    const { annotations, pdfCalls, store } = synchronizedLocalAnnotations({
        saved: {
            id: 'ZOTERO001',
            annotationIDs: ['ZOTERO001', 'ZOTERO002'],
            createdAnnotationIDs: ['ZOTERO001', 'ZOTERO002'],
            reused: false,
        },
    });
    const created = await createSynchronizedHighlight(annotations, store);

    await annotations.delete(42, created.id);

    assert.deepEqual(pdfCalls, [
        ['delete', 42, 'ZOTERO001'],
        ['delete', 42, 'ZOTERO002'],
    ]);
    assert.equal(annotations.synchronizedAnnotationIDs(42, created.id), null);
    await assert.rejects(
        annotations.delete(42, created.id),
        /Markdown annotation is unavailable/
    );
});

test('still rejects an unknown local id that was never synchronized', async () => {
    const { annotations, pdfCalls } = synchronizedLocalAnnotations();

    await assert.rejects(
        annotations.update(42, 'mktero-missing', { comment: 'x' }),
        /Markdown annotation is unavailable/
    );
    assert.deepEqual(pdfCalls, []);
});

test('passes the PDF annotations it created to a follow-up synchronization', async () => {
    const drafts = [];
    let releaseFirst;
    const firstPass = new Promise(resolve => {
        releaseFirst = resolve;
    });
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation(_itemID, draft) {
            drafts.push(structuredClone(draft));
            if (drafts.length === 1) {
                await firstPass;
                return { id: 'ZOTERO001', reused: false };
            }
            return { id: 'ZOTERO001', reused: true };
        },
    });
    const created = await annotations.create(42, {
        text: 'Selected text',
        comment: 'First note',
        color: '#ffd400',
        ranges: [{ from: 0, to: 13 }],
    });
    await waitFor(() => drafts.length === 1);

    // The note is cleared while the first pass is still in flight.
    await annotations.update(42, created.id, { comment: '' });
    releaseFirst();
    await waitFor(async () => (await store.get(42)).length === 0);

    assert.equal(drafts.length, 2);
    assert.equal(drafts[0].ownedAnnotationIDs, undefined);
    assert.deepEqual(drafts[1].ownedAnnotationIDs, ['ZOTERO001']);
    assert.equal(drafts[1].comment, '');
    assert.deepEqual(
        annotations.synchronizedAnnotationIDs(42, created.id),
        ['ZOTERO001']
    );
});

test('removes a highlight an earlier pass created when the draft is deleted later', async () => {
    const deleted = [];
    let releaseSecond;
    const secondPass = new Promise(resolve => {
        releaseSecond = resolve;
    });
    let calls = 0;
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation() {
            calls++;
            if (calls === 1) return { id: 'ZOTERO001', reused: false };
            await secondPass;
            return { id: 'ZOTERO001', reused: true };
        },
        async deletePDFAnnotation(itemID, annotationID) {
            deleted.push({ itemID, annotationID });
        },
    });
    const created = await annotations.create(42, {
        text: 'Selected text',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 13 }],
    });
    // Change the record before the first pass commits, so a second pass runs
    // and reuses the annotation the first pass created.
    await annotations.update(42, created.id, { color: '#ff6666' });
    await waitFor(() => calls === 2);
    await annotations.delete(42, created.id);
    releaseSecond();

    await waitFor(() => deleted.length === 1);
    assert.deepEqual(deleted, [{ itemID: 42, annotationID: 'ZOTERO001' }]);
});

test('keeps a reused annotation the extension did not create', async () => {
    const deleted = [];
    let releaseSync;
    const sync = new Promise(resolve => {
        releaseSync = resolve;
    });
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation() {
            await sync;
            return { id: 'USER001', reused: true };
        },
        async deletePDFAnnotation(itemID, annotationID) {
            deleted.push({ itemID, annotationID });
        },
    });
    const created = await annotations.create(42, {
        text: 'Selected text',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 13 }],
    });
    await annotations.delete(42, created.id);
    releaseSync();

    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(deleted, []);
});

// Evidence creation hashes the document with the real WebCrypto digest, so
// the first call on a cold or contended CI worker can finish well after a
// fixed number of event-loop turns. Wait for wall time, not for a turn count;
// every assertion after the wait is unchanged.
async function waitFor(predicate) {
    const deadline = Date.now() + 10_000;
    do {
        if (await predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 5));
    } while (Date.now() < deadline);
    assert.fail('Condition was not reached');
}

test('uses the stored text quote to disambiguate repeated Markdown text', async () => {
    const phrase = 'while the harness controls procedure but does not supply domain content.';
    const markdown = [
        `The prior is broad but fixed, ${phrase} We call the missing layer operational knowledge.`,
        '',
        'Unrelated paragraph.',
        '',
        `The prior is broad but fixed, ${phrase} We call what is missing operational knowledge.`,
    ].join('\n');
    const secondFrom = markdown.lastIndexOf(phrase);
    const store = createMemoryStore([{
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: phrase,
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 5 }],
        textQuote: {
            prefix: 'The prior is broad but fixed, ',
            suffix: ' We call what is missing operational knowledge.',
        },
    }]);
    const annotations = new MarkdownLocalAnnotations({ store });

    const result = await annotations.resolve(42, markdown);

    assert.deepEqual(result.unmatched, []);
    assert.deepEqual(result.matched[0].ranges, [{
        from: secondFrom,
        to: secondFrom + phrase.length,
    }]);
});

test('keeps repeated Markdown text ambiguous without a matching quote', async () => {
    const phrase = 'while the harness controls procedure but does not supply domain content.';
    const markdown = `${phrase}\n\nUnrelated paragraph.\n\n${phrase}`;
    const store = createMemoryStore([{
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: phrase,
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 5 }],
        textQuote: {
            prefix: 'Completely different context, ',
            suffix: ' and a different ending.',
        },
    }]);
    const annotations = new MarkdownLocalAnnotations({ store });

    const result = await annotations.resolve(42, markdown);

    assert.equal(result.matched.length, 0);
    assert.equal(result.unmatched[0].reason, 'ambiguous');
});

function createSetAsideStore(stored) {
    const calls = [];
    let value = stored;
    return {
        calls,
        async get() {
            calls.push('get');
            if (value instanceof Error) throw value;
            return structuredClone(value);
        },
        async put(_itemID, annotations) {
            calls.push('put');
            value = structuredClone(annotations);
        },
        async setAside() {
            calls.push('setAside');
            value = [];
            return true;
        },
        read: () => value,
    };
}

const SET_ASIDE_DRAFT = {
    text: 'Selected text',
    comment: '',
    color: '#ffd400',
    ranges: [{ from: 0, to: 13 }],
};

test('sets aside a stored collection that no longer validates', async () => {
    const store = createSetAsideStore([{
        id: 'mktero-old-1',
        source: 'markdown',
        type: 'highlight',
        text: 'Selected text',
        color: 'not-a-color',
        ranges: [{ from: 0, to: 13 }],
    }]);
    const errors = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        onError: error => errors.push(error),
    });

    const opened = await annotations.resolve(42, 'Selected text');
    assert.deepEqual(opened.matched, []);
    assert.equal(opened.warning, MARKDOWN_ANNOTATIONS_SET_ASIDE_WARNING);
    assert.equal(errors[0]?.code, 'MARKDOWN_ANNOTATION_STORE_INVALID');
    assert.match(errors[0]?.message, /Invalid Markdown annotation/);
    assert.equal(
        (await annotations.resolve(42, 'Selected text')).warning,
        MARKDOWN_ANNOTATIONS_SET_ASIDE_WARNING
    );

    await annotations.create(42, SET_ASIDE_DRAFT);
    assert.deepEqual(store.calls, ['get', 'setAside', 'get', 'get', 'put']);
    assert.deepEqual(
        store.read().map(annotation => annotation.id),
        ['mktero-local-1']
    );
    assert.equal(
        (await annotations.resolve(42, 'Selected text')).warning,
        undefined
    );
});

test('does not write over local annotations that could not be read', async () => {
    const readError = Object.assign(new Error('The file is locked'), {
        name: 'NotReadableError',
    });
    const store = createSetAsideStore(readError);
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
    });

    await assert.rejects(
        () => annotations.create(42, SET_ASIDE_DRAFT),
        error => error === readError
    );
    assert.deepEqual(
        (await annotations.resolve(42, 'Selected text')).warning,
        'Local Markdown annotations could not be loaded.'
    );
    assert.deepEqual(store.calls, ['get', 'get']);
});

test('does not write over a damaged annotation file that could not be set aside', async () => {
    const damaged = invalidMarkdownAnnotationStoreError(
        'Invalid Markdown annotation store'
    );
    const moveError = new Error('The backup could not be written');
    const errors = [];
    const store = {
        calls: [],
        async get() {
            this.calls.push('get');
            throw damaged;
        },
        async put() {
            this.calls.push('put');
        },
        async setAside() {
            this.calls.push('setAside');
            throw moveError;
        },
    };
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        onError: error => errors.push(error),
    });

    await assert.rejects(
        () => annotations.create(42, SET_ASIDE_DRAFT),
        error => error === damaged
    );
    assert.deepEqual(store.calls, ['get', 'setAside']);
    assert.deepEqual(errors, [moveError]);

    // A store without setAside keeps the previous behavior.
    delete store.setAside;
    store.calls.length = 0;
    await assert.rejects(
        () => annotations.update(42, 'mktero-local-1', { comment: 'x' }),
        error => error === damaged
    );
    assert.deepEqual(store.calls, ['get']);
});

test('finds a dagger highlight again after text is inserted before it', async () => {
    const before = 'Alice Smith $^{\\dagger}$ wrote this.';
    const store = createMemoryStore([{
        id: 'mktero-dagger',
        source: 'markdown',
        type: 'highlight',
        // What the reader now saves for a selection of "Smith … wrote".
        text: 'Smith † wrote',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: before.indexOf('Smith'), to: before.indexOf(' this') }],
    }]);
    const annotations = new MarkdownLocalAnnotations({ store });

    const result = await annotations.resolve(42, `A new opening paragraph.\n\n${before}`);

    assert.equal(result.unmatched.length, 0);
    assert.equal(result.matched.length, 1);
    annotations.dispose();
});

test('reports the page parts of a synchronized cross-page highlight', async () => {
    const groups = [];
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation() {
            return {
                id: 'PAGE0001',
                annotationIDs: ['PAGE0001', 'PAGE0002'],
                createdAnnotationIDs: ['PAGE0001', 'PAGE0002'],
                reused: false,
            };
        },
        onPDFAnnotationGroup: (itemID, annotationIDs) => {
            groups.push({ itemID, annotationIDs });
        },
    });

    await createSynchronizedHighlight(annotations, store);

    assert.deepEqual(groups, [{ itemID: 42, annotationIDs: ['PAGE0001', 'PAGE0002'] }]);
});

test('rolls back both page writes and keeps the local draft if grouping or draft removal fails', async () => {
    for (const failure of ['group', 'throw', 'store']) {
        const store = createMemoryStore();
        const ids = ['PAGE0001', 'PAGE0002'];
        const deleted = [];
        const annotations = new MarkdownLocalAnnotations({
            store: {
                get: store.get,
                async put(itemID, rows) {
                    if (failure === 'store' && !rows.length) throw new Error('Write failed');
                    await store.put(itemID, rows);
                },
            },
            createID: () => 'local-1',
            createPDFAnnotation: async () => ({ id: ids[0], annotationIDs: ids, createdAnnotationIDs: ids }),
            deletePDFAnnotation: async (_itemID, id) => deleted.push(id),
            onPDFAnnotationGroup: async () => {
                if (failure === 'throw') throw new Error('Group unavailable');
                return failure !== 'group';
            },
        });
        const draft = await annotations.create(42, {
            text: 'Selected text', comment: 'Preserve this', ranges: [{ from: 0, to: 13 }],
        });
        await annotations.synchronizationTasks.get(42);
        assert.deepEqual(deleted, ids);
        assert.equal((await store.get(42))[0].comment, 'Preserve this');
        assert.equal(annotations.synchronizedAnnotationIDs(42, draft.id), null);
        annotations.dispose();
    }
});

test('does not report a group for a single-page highlight', async () => {
    const groups = [];
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation() {
            return { id: 'PAGE0001', reused: false };
        },
        onPDFAnnotationGroup: (itemID, annotationIDs) => {
            groups.push({ itemID, annotationIDs });
        },
    });

    await createSynchronizedHighlight(annotations, store);

    assert.deepEqual(groups, []);
});

test('reports the PDF annotations deleted through a local id', async () => {
    const deletedReports = [];
    const { annotations, store } = synchronizedLocalAnnotations({
        saved: {
            id: 'PAGE0001',
            annotationIDs: ['PAGE0001', 'PAGE0002'],
            createdAnnotationIDs: ['PAGE0001', 'PAGE0002'],
            reused: false,
        },
    });
    annotations.onPDFAnnotationsDeleted = (itemID, annotationIDs) => {
        deletedReports.push({ itemID, annotationIDs });
    };
    const created = await createSynchronizedHighlight(annotations, store);

    await annotations.delete(42, created.id);

    assert.deepEqual(deletedReports, [{ itemID: 42, annotationIDs: ['PAGE0001', 'PAGE0002'] }]);
});

test('never groups or deletes a reused highlight the user made', async () => {
    const pdfCalls = [];
    const groups = [];
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation() {
            // Page 1 is new; page 2 matched a highlight the user already had.
            return {
                id: 'PAGE0001',
                annotationIDs: ['PAGE0001', 'USER0002'],
                createdAnnotationIDs: ['PAGE0001'],
                reused: false,
            };
        },
        async deletePDFAnnotation(itemID, annotationID) {
            pdfCalls.push(['delete', annotationID]);
        },
        async changePDFAnnotationColor(itemID, annotationID, color) {
            pdfCalls.push(['color', annotationID, color]);
        },
        onPDFAnnotationGroup: (itemID, annotationIDs) => {
            groups.push(annotationIDs);
        },
    });
    const created = await createSynchronizedHighlight(annotations, store);

    // One created part is no group, so the user's highlight cannot be swept
    // into a grouped delete later.
    assert.deepEqual(groups, []);
    // A color reaches both parts, as highlighting the same text again does.
    await annotations.update(42, created.id, { color: '#ff6666' });
    // A delete reaches only the part this extension created.
    const deleted = await annotations.delete(42, created.id);

    assert.deepEqual(deleted, ['PAGE0001']);
    assert.deepEqual(pdfCalls, [
        ['color', 'PAGE0001', '#ff6666'],
        ['color', 'USER0002', '#ff6666'],
        ['delete', 'PAGE0001'],
    ]);
});

test('a delete through a local id skips a part already deleted in Zotero', async () => {
    const { PDF_ANNOTATION_UNAVAILABLE } = await import('../src/core/pdf-annotation.js');
    const reached = [];
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
        async createPDFAnnotation() {
            return {
                id: 'PAGE0001',
                annotationIDs: ['PAGE0001', 'PAGE0002'],
                createdAnnotationIDs: ['PAGE0001', 'PAGE0002'],
                reused: false,
            };
        },
        async deletePDFAnnotation(itemID, annotationID) {
            if (annotationID === 'PAGE0001') {
                const error = new Error('PDF annotation is unavailable or read-only');
                error.code = PDF_ANNOTATION_UNAVAILABLE;
                throw error;
            }
            reached.push(annotationID);
        },
    });
    const created = await createSynchronizedHighlight(annotations, store);

    const deleted = await annotations.delete(42, created.id);

    assert.deepEqual(deleted, ['PAGE0002']);
    assert.deepEqual(reached, ['PAGE0002']);
});

function segmentedRanges(count) {
    return Array.from({ length: count }, (_value, index) => ({
        from: index * 10,
        to: index * 10 + 4,
    }));
}

test('refuses to create a highlight with more segments than the store keeps', async () => {
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
    });

    await assert.rejects(
        annotations.create(42, {
            text: 'Many separate parts',
            color: '#ffd400',
            ranges: segmentedRanges(MAX_MARKDOWN_ANNOTATION_SEGMENTS + 1),
        }),
        error => error.code === 'MKTERO_ANNOTATION_TOO_MANY_SEGMENTS'
    );
    assert.deepEqual(await store.get(42), []);

    const created = await annotations.create(42, {
        text: 'Many separate parts',
        color: '#ffd400',
        ranges: segmentedRanges(MAX_MARKDOWN_ANNOTATION_SEGMENTS),
    });
    assert.equal(created.ranges.length, MAX_MARKDOWN_ANNOTATION_SEGMENTS);
});

test('refuses to update a highlight to more segments than the store keeps', async () => {
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-1',
    });
    const created = await annotations.create(42, {
        text: 'Selected text',
        color: '#ffd400',
        ranges: [{ from: 5, to: 18 }],
    });

    await assert.rejects(
        annotations.update(42, created.id, {
            text: 'Many separate parts',
            ranges: segmentedRanges(MAX_MARKDOWN_ANNOTATION_SEGMENTS + 1),
        }),
        error => error.code === 'MKTERO_ANNOTATION_TOO_MANY_SEGMENTS'
    );
    assert.deepEqual((await store.get(42))[0].ranges, [{ from: 5, to: 18 }]);
});

test('still reads and edits a stored highlight with more segments than the store keeps', async () => {
    const store = createMemoryStore([{
        id: 'mktero-legacy',
        source: 'markdown',
        type: 'highlight',
        text: 'Many separate parts',
        comment: '',
        color: '#ffd400',
        ranges: segmentedRanges(MAX_MARKDOWN_ANNOTATION_SEGMENTS + 6),
    }]);
    const annotations = new MarkdownLocalAnnotations({
        store,
        createID: () => 'local-2',
    });

    const updated = await annotations.update(42, 'mktero-legacy', {
        comment: 'Still editable',
    });
    assert.equal(updated.comment, 'Still editable');
});

test('accepts a large table selection with one range per cell', async () => {
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({ store, createID: () => 'local-1' });

    const created = await annotations.create(42, {
        text: 'Many table cells',
        comment: '',
        color: '#ffd400',
        ranges: segmentedRanges(200),
    });

    assert.equal(created.ranges.length, 200);
});

test('counts only valid ranges against the segment limit', async () => {
    const store = createMemoryStore();
    const annotations = new MarkdownLocalAnnotations({ store, createID: () => 'local-1' });
    const ranges = [
        ...segmentedRanges(MAX_MARKDOWN_ANNOTATION_SEGMENTS),
        ...Array.from({ length: 5 }, () => ({ from: 9, to: 3 })),
    ];

    const created = await annotations.create(42, {
        text: 'Mostly valid',
        comment: '',
        color: '#ffd400',
        ranges,
    });

    assert.equal(created.ranges.length, MAX_MARKDOWN_ANNOTATION_SEGMENTS);
});

// A caption highlight saved before the reader undid the image description's
// doubled backslash reads "\\Delta" and must still find its caption, whether
// its range still fits or the caption moved.
test('keeps matching a caption highlight saved with the doubled backslash', async () => {
    const caption = '![Figure 4: Heatmaps report $\\\\Delta$ in points.)](f.png)';
    const oldText = 'Heatmaps report \\\\Delta in points.)';
    const newText = 'Heatmaps report \\Delta in points.)';
    const range = {
        from: caption.indexOf('Heatmaps'),
        to: caption.indexOf('](f.png)'),
    };
    assert.equal(markdownAnnotationRangeMatchesSource(caption, range, oldText), true);
    assert.equal(markdownAnnotationRangeMatchesSource(caption, range, newText), true);

    for (const text of [oldText, newText]) {
        const store = createMemoryStore([{
            id: 'mktero-local-1',
            source: 'markdown',
            type: 'highlight',
            text,
            comment: '',
            color: '#ffd400',
            ranges: [range],
        }]);
        const annotations = new MarkdownLocalAnnotations({ store });
        const moved = `A preface.\n\n${caption}`;

        const result = await annotations.resolve(42, moved);

        assert.equal(result.unmatched.length, 0, text);
        assert.deepEqual(result.matched[0].ranges, [{
            from: range.from + 'A preface.\n\n'.length,
            to: range.to + 'A preface.\n\n'.length,
        }], text);
    }
});

test('does not move an old caption highlight onto the same text in code', async () => {
    const markdown = 'See code `\\\\Delta` here.\n\n![Figure 1: $\\\\Delta$](a.png)\n';
    const store = createMemoryStore([{
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: '\\\\Delta',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: 4 }],
    }]);
    const annotations = new MarkdownLocalAnnotations({ store });

    const result = await annotations.resolve(42, markdown);

    assert.deepEqual(result.matched, []);
    assert.equal(result.unmatched[0].reason, 'ambiguous');
    assert.deepEqual((await store.get(42))[0].ranges, [{ from: 0, to: 4 }]);
});

// Dream-RSI: a highlight saved while the `_` of two formulas was hidden as
// emphasis keeps "C{t}", which the PDF text layer cannot match.
test('repairs a highlight saved without the subscripts of paired formulas', async () => {
    const markdown = 'Let $\\mathcal{T}_{t}$ and $C_{t}$ end.';
    const store = createMemoryStore([{
        id: 'mktero-local-1',
        source: 'markdown',
        type: 'highlight',
        text: 'Let \\mathcal{T}{t} and C{t} end.',
        comment: '',
        color: '#ffd400',
        ranges: [{ from: 0, to: markdown.length }],
    }]);
    const synchronized = [];
    const annotations = new MarkdownLocalAnnotations({
        store,
        async createPDFAnnotation(_itemID, draft) {
            synchronized.push(draft);
            return { deferred: true };
        },
    });

    const result = await annotations.resolve(42, markdown);

    assert.equal(result.matched[0].text, 'Let \\mathcal{T}_{t} and C_{t} end.');
    await waitFor(() => synchronized.length === 1);
    assert.equal(synchronized[0].text, 'Let \\mathcal{T}_{t} and C_{t} end.');
    assert.equal((await store.get(42))[0].text, 'Let \\mathcal{T}_{t} and C_{t} end.');
});
