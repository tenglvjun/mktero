import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createZoteroAnnotationActions,
} from '../src/platform/zotero-annotation-actions.js';
import {
    MAX_PDF_ANNOTATION_TEXT_QUOTE_CONTEXT_CODE_POINTS,
    MAX_PDF_ANNOTATION_TEXT_LENGTH,
    normalizePDFAnnotationTextQuote,
} from '../src/core/pdf-annotation.js';

const LONG_STRESS_RECOVERY_PASSAGE = 'Previous research support for the notion '
    + 'that music listening is beneficial for stress recovery is inconclusive, '
    + 'given the methodological diversity with which the effects of music on '
    + 'stress recovery have been investigated.';
const HYPHENATED_MARKDOWN_PASSAGE = 'Background Empirical support for the notion '
    + 'that music listening is beneficial for stress recovery is inconclusive, '
    + 'potentially due to the methodological diversity with which the effects '
    + 'of music on stress recovery have been investigated.';
const HYPHENATED_PDF_PASSAGE = HYPHENATED_MARKDOWN_PASSAGE.replace(
    'investigated',
    'inves- tigated'
);
const STATISTICAL_MARKDOWN_PASSAGE = 'temperature 0.30\\;^{\\circ}C '
    + '(p<0.001) and correlation (r=0.563, p<0.001); window \\pm2 to '
    + '\\pm4; ovulation from -3 to +2';
const STATISTICAL_PDF_PASSAGE = 'temperature 0.30 °C (p < 0.001) and '
    + 'correlation (r = 0.563, p < 0.001); window ± 2 to ± 4; ovulation '
    + 'from − 3 to + 2';
const MENSTRUAL_METHODS_PASSAGE = 'We used linear mixed models to assess '
    + 'changes in physiological parameters and developed probability function '
    + 'estimation models to predict the fertile window and menses with '
    + 'machine learning.';
const MENSTRUAL_RESULTS_PASSAGE = 'Based on BBT and HR, we developed '
    + 'algorithms that predicted the fertile window with an accuracy of '
    + '87.46%, sensitivity of 69.30%, specificity of 92.00%, and AUC of '
    + '0.8993 and menses with an accuracy of 89.60%, sensitivity of 70.70%, '
    + 'and specificity of 94.30%, and AUC of 0.7849 among regular '
    + 'menstruators.';
const MENSTRUAL_METHODS_PDF_PASSAGE = MENSTRUAL_METHODS_PASSAGE
    .replace('parameters', 'param\u2011\neters')
    .replace('machine learning', 'machine\nlearning');
const MENSTRUAL_RESULTS_PDF_PASSAGE = MENSTRUAL_RESULTS_PASSAGE.replace(
    'menstruators',
    'menstrua\u2011\ntors'
);
const WRIST_OVULATION_MARKDOWN_PASSAGE = 'A total of 61 study participants '
    + 'contributing 205 cycles and 6081 real-life cycles from 3268 bracelet '
    + 'users were included in the analysis. The mean error in identifying '
    + 'ovulation with the wrist-worn medical device retrospective algorithm '
    + 'in the clinical study was 0.31 days (95% CI −0.13 to 0.75). The '
    + 'retrospective algorithm identified 75.4% of fertile days, and the '
    + 'prospective algorithm identified 73.8% of fertile days correctly '
    + 'within the pre-specified equivalence limits ( ± 2 days). The quality '
    + 'of the retrospective algorithm in the clinical study could be '
    + 'confirmed by real-world data.';
const WRIST_OVULATION_PDF_PASSAGE = WRIST_OVULATION_MARKDOWN_PASSAGE.replace(
    '( ± 2 days)',
    '(±2 days)'
);

test('creates a Zotero PDF highlight from located Markdown text', async () => {
    const selectedText = 'The sound of stress recovery: an exploratory study '
        + 'of self-selected music listening after stress';
    const queue = {};
    const attachment = {
        id: 42,
        libraryID: 7,
        isPDFAttachment: () => true,
    };
    let savedJSON;
    let committedQueue;
    const textQuote = {
        prefix: 'SUMMARY ANSWER: ',
        suffix: ' for this study.',
    };
    const pdfCaptionEvidence = {
        sourceHash: 'a'.repeat(64),
        markdownHash: 'b'.repeat(64),
        captions: [],
    };
    const zotero = {
        Items: {
            get: id => id === 42 ? attachment : null,
        },
        DataObjectUtilities: {
            generateKey: () => 'SYNC0001',
        },
        Annotations: {
            async saveFromJSON(parent, json, options) {
                assert.equal(parent, attachment);
                assert.equal(options.notifierQueue, queue);
                savedJSON = json;
                return {
                    key: json.key,
                    annotationType: json.type,
                    annotationText: json.text,
                    annotationComment: json.comment,
                    annotationColor: json.color,
                    annotationPageLabel: json.pageLabel,
                    annotationSortIndex: json.sortIndex,
                    annotationPosition: JSON.stringify(json.position),
                };
            },
        },
        Notifier: {
            Queue: class Queue {
                constructor() {
                    return queue;
                }
            },
            async commit(value) {
                committedQueue = value;
            },
        },
    };
    const actions = createZoteroAnnotationActions(zotero, {
        async locateText(itemID, text, options) {
            assert.equal(itemID, 42);
            assert.equal(text, selectedText);
            assert.equal(options.pdfPageIndexHint, 0);
            assert.deepEqual(options.textQuote, textQuote);
            assert.equal(options.pdfCaptionEvidence, pdfCaptionEvidence);
            return {
                text,
                pageLabel: '1',
                sortIndex: '00000|000001|00000',
                position: {
                    pageIndex: 0,
                    rects: [[72, 700, 420, 720]],
                },
            };
        },
    });

    const created = await actions.createFromText(42, {
        text: selectedText,
        comment: 'Paper title',
        color: '#ffd400',
        ranges: [{ from: 0, to: selectedText.length }],
        pdfPageIndexHint: 0,
        textQuote,
    }, { pdfCaptionEvidence });

    assert.deepEqual(savedJSON, {
        key: 'SYNC0001',
        type: 'highlight',
        text: selectedText,
        comment: 'Paper title',
        color: '#ffd400',
        pageLabel: '1',
        sortIndex: '00000|000001|00000',
        position: {
            pageIndex: 0,
            rects: [[72, 700, 420, 720]],
        },
    });
    assert.equal(created.id, 'SYNC0001');
    assert.equal(created.source, 'zotero');
    assert.equal(created.pageIndex, 0);
    assert.equal(committedQueue, queue);
});

test('splits a cross-page location into one Zotero highlight per page', async () => {
    const attachment = {
        id: 42,
        libraryID: 7,
        isPDFAttachment: () => true,
    };
    const saved = [];
    let key = 0;
    const zotero = {
        Items: {
            get: id => id === 42 ? attachment : null,
            loadDataTypes: async () => {},
        },
        DataObjectUtilities: {
            generateKey: () => `PAGE${++key}`,
        },
        Annotations: {
            async saveFromJSON(_parent, json) {
                saved.push(json);
                return {
                    key: json.key,
                    annotationType: json.type,
                    annotationText: json.text,
                    annotationComment: json.comment,
                    annotationColor: json.color,
                    annotationPageLabel: json.pageLabel,
                    annotationSortIndex: json.sortIndex,
                    annotationPosition: JSON.stringify(json.position),
                };
            },
        },
        Notifier: {
            Queue: class Queue {},
            async commit() {},
        },
    };
    const actions = createZoteroAnnotationActions(zotero, {
        locateText: async () => ({
            text: 'complete cross-page passage',
            pageLabel: '4',
            sortIndex: '00003|000001|00000',
            position: {
                pageIndex: 3,
                rects: [[72, 700, 300, 720]],
            },
            segments: [
                {
                    text: 'complete cross-page',
                    pageLabel: '4',
                    sortIndex: '00003|000001|00000',
                    position: {
                        pageIndex: 3,
                        rects: [[72, 700, 300, 720]],
                    },
                },
                {
                    text: 'passage',
                    pageLabel: '5',
                    sortIndex: '00004|000001|00000',
                    position: {
                        pageIndex: 4,
                        rects: [[72, 700, 150, 720]],
                    },
                },
            ],
        }),
    });

    const result = await actions.createFromText(42, {
        text: 'complete cross-page passage',
        comment: 'Review this',
        color: '#ffd400',
    });

    assert.equal(saved.length, 2);
    assert.equal(saved[0].text, 'complete cross-page');
    assert.equal(saved[0].comment, 'Review this');
    assert.equal(saved[0].position.pageIndex, 3);
    assert.equal(saved[1].text, 'passage');
    assert.equal(saved[1].comment, '');
    assert.equal(saved[1].position.pageIndex, 4);
    assert.deepEqual(result.annotationIDs, ['PAGE1', 'PAGE2']);
});

test('only a retry of the owning draft can reuse the first page of a multipart highlight', async () => {
    let updates = 0;
    const firstPosition = {
        pageIndex: 3,
        rects: [[72, 700, 300, 720]],
    };
    const attachment = {
        id: 42,
        libraryID: 7,
        isPDFAttachment: () => true,
        getAnnotations: () => [{
            key: 'EXIST01',
            annotationType: 'highlight',
            annotationText: 'complete cross-page',
            annotationComment: 'Old comment',
            annotationColor: '#ffd400',
            annotationPosition: JSON.stringify(firstPosition),
            isEditable: () => true,
            async saveTx() { updates++; },
        }],
    };
    const saved = [];
    const zotero = {
        Items: {
            get: id => id === 42 ? attachment : null,
            loadDataTypes: async () => {},
        },
        DataObjectUtilities: {
            generateKey: () => 'NEW0' + (saved.length + 1),
        },
        Annotations: {
            async saveFromJSON(_parent, json) {
                saved.push(json);
                return { key: json.key };
            },
        },
        Notifier: {
            Queue: class Queue {},
            async commit() {},
        },
    };
    const actions = createZoteroAnnotationActions(zotero, {
        locateText: async () => ({
            text: 'complete cross-page passage',
            pageLabel: '4',
            sortIndex: '00003|000001|00000',
            position: { pageIndex: 3, rects: [[72, 700, 300, 720]] },
            segments: [
                {
                    text: 'complete cross-page',
                    pageLabel: '4',
                    sortIndex: '00003|000001|00000',
                    position: firstPosition,
                },
                {
                    text: 'passage',
                    pageLabel: '5',
                    sortIndex: '00004|000001|00000',
                    position: {
                        pageIndex: 4,
                        rects: [[72, 700, 150, 720]],
                    },
                },
            ],
        }),
    });

    const draft = {
        text: 'complete cross-page passage',
        comment: 'Review this',
        color: '#ffd400',
    };
    const fresh = await actions.createFromText(42, draft);
    assert.deepEqual(fresh.createdAnnotationIDs, ['NEW01', 'NEW02']);
    assert.deepEqual(saved.map(row => row.comment), ['Review this', '']);
    assert.equal(updates, 0);

    const result = await actions.createFromText(42, {
        ...draft,
        ownedAnnotationIDs: ['EXIST01'],
    });

    assert.equal(updates, 1);
    assert.equal(saved.length, 3);
    assert.deepEqual(result.annotationIDs, ['EXIST01', 'NEW03']);
    assert.deepEqual(result.createdAnnotationIDs, ['NEW03']);
    assert.equal(result.reused, false);
});

test('rejects an invalid PDF page hint before locating text', async () => {
    const attachment = {
        id: 42,
        isPDFAttachment: () => true,
    };
    let locateCalls = 0;
    const actions = createZoteroAnnotationActions({
        Items: { get: () => attachment },
    }, {
        async locateText() {
            locateCalls++;
        },
    });

    await assert.rejects(
        actions.createFromText(42, {
            text: 'Selected paper title',
            comment: '',
            color: '#ffd400',
            pdfPageIndexHint: -1,
        }),
        /Invalid PDF annotation page hint/
    );
    assert.equal(locateCalls, 0);
});

test('rejects oversized PDF text quote context before locating text', async () => {
    const attachment = {
        id: 42,
        isPDFAttachment: () => true,
    };
    let locateCalls = 0;
    const actions = createZoteroAnnotationActions({
        Items: { get: () => attachment },
    }, {
        async locateText() {
            locateCalls++;
        },
    });

    await assert.rejects(
        actions.createFromText(42, {
            text: 'Selected paper title',
            comment: '',
            color: '#ffd400',
            textQuote: {
                prefix: 'a'.repeat(
                    MAX_PDF_ANNOTATION_TEXT_QUOTE_CONTEXT_CODE_POINTS + 1
                ),
                suffix: '',
            },
        }),
        /Invalid PDF annotation text quote/
    );
    assert.equal(locateCalls, 0);
});

test('bounds PDF text quote context by Unicode code points', () => {
    const prefix = '😀'.repeat(
        MAX_PDF_ANNOTATION_TEXT_QUOTE_CONTEXT_CODE_POINTS
    );

    assert.deepEqual(normalizePDFAnnotationTextQuote({ prefix }), {
        prefix,
        suffix: '',
    });
    assert.throws(
        () => normalizePDFAnnotationTextQuote({ prefix: `${prefix}😀` }),
        /Invalid PDF annotation text quote/
    );
});

test('does not save a located annotation after synchronization is aborted', async () => {
    const controller = new AbortController();
    let saveCalls = 0;
    const attachment = {
        id: 42,
        isPDFAttachment: () => true,
    };
    const actions = createZoteroAnnotationActions({
        Items: { get: () => attachment },
        DataObjectUtilities: { generateKey: () => 'ABORT001' },
        Annotations: {
            async saveFromJSON() {
                saveCalls++;
            },
        },
        Notifier: {
            Queue: class Queue {},
            async commit() {},
        },
    }, {
        async locateText(_itemID, text, options) {
            assert.equal(options.signal, controller.signal);
            controller.abort();
            return locatedAnnotation(text);
        },
    });

    await assert.rejects(
        actions.createFromText(42, {
            text: 'Selected text',
            comment: '',
            color: '#ffd400',
        }, { signal: controller.signal }),
        error => error?.name === 'AbortError'
    );
    assert.equal(saveCalls, 0);
});

test('opens a Zotero PDF reader at the selected annotation', async () => {
    const attachment = {
        id: 42,
        isPDFAttachment: () => true,
    };
    const opened = [];
    const zotero = {
        Items: {
            get: id => id === 42 ? attachment : null,
        },
        Reader: {
            async open(...args) {
                opened.push(args);
            },
        },
    };
    const actions = createZoteroAnnotationActions(zotero);

    await actions.openInPDF(42, 'HIGH0001');

    assert.deepEqual(opened, [[42, { annotationID: 'HIGH0001' }]]);
});

test('loads the annotation page before selecting the annotation', async () => {
    const attachment = {
        id: 42,
        libraryID: 1,
        isPDFAttachment: () => true,
    };
    const calls = [];
    const reader = {
        itemID: 42,
        async navigate(location) {
            calls.push({ navigated: location });
        },
    };
    const zotero = {
        Items: {
            get: id => (id === 42 ? attachment : null),
            getByLibraryAndKey: (libraryID, key) => (
                libraryID === 1 && key === 'HIGH0009'
                    ? { annotationPosition: JSON.stringify({ pageIndex: 6 }) }
                    : null
            ),
        },
        Reader: {
            _readers: [reader],
            async open(...args) {
                calls.push({ opened: args });
                return reader;
            },
        },
    };
    const actions = createZoteroAnnotationActions(zotero);

    await actions.openInPDF(42, 'HIGH0009');

    assert.deepEqual(calls, [
        { opened: [42] },
        { navigated: { pageIndex: 6 } },
        { opened: [42, { annotationID: 'HIGH0009' }] },
    ]);
});

test('waits for a loading reader and jumps to the annotation rectangles', async () => {
    const attachment = {
        id: 42,
        libraryID: 1,
        isPDFAttachment: () => true,
    };
    const rects = [[10, 20, 110, 40]];
    const calls = [];
    let ready = false;
    const reader = {
        itemID: 42,
        _initPromise: new Promise(resolve => {
            setTimeout(() => {
                ready = true;
                resolve();
            }, 20);
        }),
        async navigate(location) {
            // Zotero throws when navigating before the internal reader exists.
            if (!ready) throw new TypeError('internal reader is not ready');
            calls.push(location);
        },
    };
    const zotero = {
        Items: {
            get: id => (id === 42 ? attachment : null),
            getByLibraryAndKey: () => ({
                annotationPosition: JSON.stringify({ pageIndex: 1, rects }),
            }),
        },
        Reader: {
            _readers: [],
            async open() {
                // Opening an unloaded tab returns nothing at first.
                setTimeout(() => zotero.Reader._readers.push(reader), 10);
                return undefined;
            },
        },
    };
    const actions = createZoteroAnnotationActions(zotero);

    await actions.openInPDF(42, 'HIGH0002');

    assert.equal(ready, true);
    assert.deepEqual(calls, [
        { pageIndex: 1 },
        { position: { pageIndex: 1, rects } },
    ]);
});

test('logs and falls back to the annotation ID when the reader never loads', async () => {
    const attachment = {
        id: 42,
        libraryID: 1,
        isPDFAttachment: () => true,
    };
    const logged = [];
    const opened = [];
    let clock = 0;
    const zotero = {
        logError: error => logged.push(error),
        Items: {
            get: id => (id === 42 ? attachment : null),
            getByLibraryAndKey: () => ({
                annotationPosition: JSON.stringify({
                    pageIndex: 1,
                    rects: [[10, 20, 110, 40]],
                }),
            }),
        },
        Reader: {
            _readers: [],
            async open(...args) {
                opened.push(args);
                return undefined;
            },
        },
    };
    const actions = createZoteroAnnotationActions(zotero, {
        delay: async milliseconds => {
            clock += Math.max(milliseconds, 1_000);
        },
        now: () => clock,
        readerTimeout: 1_000,
    });

    await actions.openInPDF(42, 'HIGH0003');

    assert.equal(logged.length, 1);
    assert.equal(logged[0].code, 'MKTERO_PDF_READER_UNAVAILABLE');
    assert.deepEqual(opened, [
        [42],
        [42, { annotationID: 'HIGH0003' }],
    ]);
});

test('opens annotations from different windows through the shared reader manager', async () => {
    const attachments = new Map([
        [42, { isPDFAttachment: () => true }],
        [84, { isPDFAttachment: () => true }],
    ]);
    const opened = [];
    const zotero = {
        Items: {
            get: id => attachments.get(id) || null,
        },
        Reader: {
            async open(itemID, location) {
                opened.push({ itemID, location });
            },
        },
    };
    const actions = createZoteroAnnotationActions(zotero);

    await actions.openInPDF(42, 'WINDOW01');
    await actions.openInPDF(84, 'WINDOW02');

    assert.deepEqual(opened, [{
        itemID: 42,
        location: { annotationID: 'WINDOW01' },
    }, {
        itemID: 84,
        location: { annotationID: 'WINDOW02' },
    }]);
});

test('locates Markdown text through an open Zotero PDF reader', async () => {
    const previousFindState = {
        active: false,
        query: '',
        result: null,
    };
    const restoredStates = [];
    let readerActiveDuringSearch = false;
    let zotero;
    const view = {
        _findState: previousFindState,
        initializedPromise: Promise.resolve(),
        setFindState(state) {
            if (!state.active) {
                restoredStates.push(state);
                this._findState = state;
                return;
            }
            readerActiveDuringSearch = zotero.Reader._readers[0]
                ._iframe.docShellIsActive;
            markSearchComplete(this, state.query);
            this._findState = {
                ...state,
                result: {
                    total: 1,
                    index: 0,
                    annotation: {
                        text: 'The sound of stress recovery',
                        pageLabel: '1',
                        sortIndex: '00000|000001|00000',
                        position: {
                            pageIndex: 0,
                            rects: [[72, 700, 280, 720]],
                        },
                    },
                },
            };
        },
    };
    let savedJSON;
    zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON(_attachment, json) {
            savedJSON = json;
            return { key: json.key };
        },
    });
    zotero.Reader._readers[0]._iframe = { docShellIsActive: false };
    const actions = createZoteroAnnotationActions(zotero);

    const created = await actions.createFromText(42, {
        text: 'The sound of stress recovery',
        comment: '',
        color: '#ffd400',
    }, null);

    assert.equal(created.id, 'SYNC0001');
    assert.deepEqual(savedJSON.position, {
        pageIndex: 0,
        rects: [[72, 700, 280, 720]],
    });
    assert.deepEqual(restoredStates, [previousFindState]);
    assert.equal(readerActiveDuringSearch, true);
    assert.equal(
        zotero.Reader._readers[0]._iframe.docShellIsActive,
        false
    );
});

test('reports a closed PDF reader instead of exposing a dead wrapper', async () => {
    const text = 'Selected paper title';
    const view = createSearchView({
        total: 1,
        annotation: locatedAnnotation(text),
    });
    const deadError = new Error("can't access dead object");
    Object.defineProperty(view, '_findState', {
        configurable: true,
        get() {
            throw deadError;
        },
    });
    const zotero = createZoteroForAnnotationCreation({ view });
    const actions = createZoteroAnnotationActions(zotero, {
        now: () => 0,
        delay: async () => {},
        searchTimeout: 1_000,
    });

    await assert.rejects(
        actions.createFromText(42, {
            text,
            comment: '',
            color: '#ffd400',
        }),
        error => error?.code === 'MKTERO_PDF_READER_UNAVAILABLE'
    );
});

test('activates an inactive PDF reader before waiting for initialization', async () => {
    const text = 'Selected paper title';
    const view = createSearchView({
        total: 1,
        annotation: locatedAnnotation(text),
    });
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON(_attachment, json) {
            return { key: json.key };
        },
    });
    const reader = zotero.Reader._readers[0];
    reader._iframe = { docShellIsActive: false };
    let resolveInitialization;
    reader._initPromise = new Promise(resolve => {
        resolveInitialization = resolve;
    });
    let clock = 0;
    let activatedBeforeInitialization = false;
    const actions = createZoteroAnnotationActions(zotero, {
        now: () => clock,
        async delay(milliseconds) {
            clock += milliseconds;
            if (reader._iframe.docShellIsActive) {
                activatedBeforeInitialization = true;
                resolveInitialization();
                await Promise.resolve();
            }
        },
        searchTimeout: 1_000,
    });

    const created = await actions.createFromText(42, {
        text,
        comment: '',
        color: '#ffd400',
    });

    assert.equal(created.id, 'SYNC0001');
    assert.equal(activatedBeforeInitialization, true);
    assert.equal(reader._iframe.docShellIsActive, false);
});

test('uses a ready PDF view when the internal reader promise remains pending', async () => {
    const text = 'Selected paper title';
    const view = createSearchView({
        total: 1,
        annotation: locatedAnnotation(text),
    });
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON(_attachment, json) {
            return { key: json.key };
        },
    });
    zotero.Reader._readers[0]._internalReader.initializedPromise = (
        new Promise(() => {})
    );
    let clock = 0;
    const actions = createZoteroAnnotationActions(zotero, {
        now: () => clock,
        delay: async milliseconds => {
            clock += milliseconds;
        },
        searchTimeout: 1_000,
    });

    const created = await actions.createFromText(42, {
        text,
        comment: '',
        color: '#ffd400',
    });

    assert.equal(created.id, 'SYNC0001');
});

test('defers PDF synchronization when no PDF reader is already open', async () => {
    const view = createSearchView({
        total: 1,
        annotation: locatedAnnotation('Selected paper title'),
    });
    const reader = createReader(view);
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON() {
            assert.fail('A deferred annotation must not be saved');
        },
    });
    zotero.Reader._readers = [];
    const openCalls = [];
    zotero.Reader.open = async (...args) => {
        openCalls.push(args);
        return reader;
    };
    const actions = createZoteroAnnotationActions(zotero);

    const result = await actions.createFromText(42, {
        text: 'Selected paper title',
        comment: '',
        color: '#ffd400',
    });

    assert.deepEqual(result, { deferred: true });
    assert.deepEqual(openCalls, []);
});

test('uses a newly opened PDF reader before Zotero registers it globally', async () => {
    const text = 'Selected paper title';
    const view = createSearchView({
        total: 1,
        annotation: locatedAnnotation(text),
    });
    const openedReader = createReader(view);
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON(_attachment, json) {
            return { key: json.key };
        },
    });
    zotero.Reader._readers = [];
    zotero.Reader.open = () => {
        assert.fail('Synchronization must not open another PDF reader');
    };
    const actions = createZoteroAnnotationActions(zotero);

    const created = await actions.createFromText(42, {
        text,
        comment: '',
        color: '#ffd400',
    }, { reader: openedReader });

    assert.equal(created.id, 'SYNC0001');
});

test('reports when Markdown text cannot be found uniquely in the PDF', async () => {
    for (const [total, code] of [
        [0, 'MKTERO_PDF_TEXT_NOT_FOUND'],
        [2, 'MKTERO_PDF_TEXT_AMBIGUOUS'],
    ]) {
        const view = createSearchView({ total });
        const zotero = createZoteroForAnnotationCreation({
            view,
            async saveFromJSON() {
                assert.fail('The annotation must not be saved');
            },
        });
        const actions = createZoteroAnnotationActions(zotero);

        await assert.rejects(
            actions.createFromText(42, {
                text: 'Selected paper title',
                comment: '',
                color: '#ffd400',
            }),
            error => error.code === code
        );
    }
});

test('disambiguates the repeated temperature terms on their source pages', async () => {
    const cases = [
        {
            text: 'basal body temperature',
            pageIndexHint: 0,
            resultPages: [0, 8, 8, 9],
        },
        {
            text: 'core body temperature',
            pageIndexHint: 1,
            resultPages: [1, 8],
        },
    ];
    for (const { text, pageIndexHint, resultPages } of cases) {
        const results = resultPages.map((pageIndex, index) => ({
            total: resultPages.length,
            index,
            pageIndex,
            annotation: locatedAnnotationAtPage(text, pageIndex),
        }));
        let findNextCalls = 0;
        const view = createSearchView(results[0]);
        view.findNext = function findNext() {
            findNextCalls++;
            const index = (this._findState.result.index + 1) % results.length;
            this._findState = { ...this._findState, result: results[index] };
        };
        let savedJSON;
        const zotero = createZoteroForAnnotationCreation({
            view,
            async saveFromJSON(_attachment, json) {
                savedJSON = json;
                return { key: json.key };
            },
        });
        const actions = createZoteroAnnotationActions(zotero);

        const created = await actions.createFromText(42, {
            text,
            comment: '',
            color: '#ffd400',
            pdfPageIndexHint: pageIndexHint,
        });

        assert.equal(created.id, 'SYNC0001');
        assert.equal(savedJSON.position.pageIndex, pageIndexHint);
        assert.deepEqual(savedJSON.position.rects, [[72, 700, 280, 720]]);
        assert.equal(findNextCalls, resultPages.length - 1);
        assert.equal(view._findState.active, false);
    }
});

test('rejects multiple native PDF matches on the hinted page', async () => {
    const text = 'core body temperature';
    const results = [
        {
            total: 3,
            index: 0,
            pageIndex: 1,
            annotation: locatedAnnotationAtPage(text, 1),
        },
        {
            total: 3,
            index: 1,
            pageIndex: 1,
            annotation: {
                ...locatedAnnotationAtPage(text, 1),
                sortIndex: '00001|000002|00000',
                position: {
                    pageIndex: 1,
                    rects: [[72, 600, 280, 620]],
                },
            },
        },
        {
            total: 3,
            index: 2,
            pageIndex: 8,
            annotation: locatedAnnotationAtPage(text, 8),
        },
    ];
    const view = createSearchView(results[0]);
    view.findNext = function findNext() {
        const index = (this._findState.result.index + 1) % results.length;
        this._findState = { ...this._findState, result: results[index] };
    };
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON() {
            assert.fail('An ambiguous annotation must not be saved');
        },
    });
    const actions = createZoteroAnnotationActions(zotero);

    await assert.rejects(
        actions.createFromText(42, {
            text,
            comment: '',
            color: '#ffd400',
            pdfPageIndexHint: 1,
        }),
        error => error.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
    );
});

test('reports when no native PDF match is on the hinted page', async () => {
    const text = 'core body temperature';
    const results = [
        {
            total: 2,
            index: 0,
            pageIndex: 4,
            annotation: locatedAnnotationAtPage(text, 4),
        },
        {
            total: 2,
            index: 1,
            pageIndex: 8,
            annotation: locatedAnnotationAtPage(text, 8),
        },
    ];
    const view = createSearchView(results[0]);
    view.findNext = function findNext() {
        const index = (this._findState.result.index + 1) % results.length;
        this._findState = { ...this._findState, result: results[index] };
    };
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON() {
            assert.fail('A missing annotation must not be saved');
        },
    });
    const actions = createZoteroAnnotationActions(zotero);

    await assert.rejects(
        actions.createFromText(42, {
            text,
            comment: '',
            color: '#ffd400',
            pdfPageIndexHint: 1,
        }),
        error => error.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
});

test('does not guess when native PDF result traversal is unavailable or oversized', async () => {
    for (const result of [{
        total: 2,
        index: 0,
        pageIndex: 0,
        annotation: locatedAnnotationAtPage('Selected paper title', 0),
    }, {
        total: 10_001,
        index: 0,
        pageIndex: 0,
        annotation: locatedAnnotationAtPage('Selected paper title', 0),
    }]) {
        const view = createSearchView(result);
        const zotero = createZoteroForAnnotationCreation({
            view,
            async saveFromJSON() {
                assert.fail('An unverified annotation must not be saved');
            },
        });
        const actions = createZoteroAnnotationActions(zotero);

        await assert.rejects(
            actions.createFromText(42, {
                text: 'Selected paper title',
                comment: '',
                color: '#ffd400',
                pdfPageIndexHint: 0,
            }),
            error => error.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
        );
    }
});

test('waits for every PDF page before accepting a unique text match', async () => {
    const text = 'Selected paper title';
    const firstResult = {
        total: 1,
        annotation: locatedAnnotation(text),
    };
    const view = createSearchView(firstResult);
    const originalSetFindState = view.setFindState;
    view.setFindState = function setFindState(state) {
        originalSetFindState.call(this, state);
        if (state.active) {
            this._findController._pendingFindMatches.add(1);
        }
    };
    let delayCalls = 0;
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON() {
            assert.fail('The annotation must not be saved');
        },
    });
    const actions = createZoteroAnnotationActions(zotero, {
        async delay() {
            delayCalls++;
            view._findState.result = { total: 2 };
            view._findController._pendingFindMatches.clear();
        },
    });

    await assert.rejects(
        actions.createFromText(42, {
            text,
            comment: '',
            color: '#ffd400',
        }),
        error => error.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
    );
    assert.equal(delayCalls, 1);
});

test('creates a highlight for a long match without waiting for every PDF page', async () => {
    const text = LONG_STRESS_RECOVERY_PASSAGE;
    const view = createSearchView({
        total: 1,
        annotation: locatedAnnotation(text),
    });
    const originalSetFindState = view.setFindState;
    view.setFindState = function setFindState(state) {
        originalSetFindState.call(this, state);
        if (state.active) {
            this._findController._pendingFindMatches.add(1);
        }
    };
    let clock = 0;
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON(_attachment, json) {
            return { key: json.key };
        },
    });
    const actions = createZoteroAnnotationActions(zotero, {
        now: () => clock,
        delay: async () => {
            clock += 250;
        },
        searchTimeout: 1_000,
    });

    const created = await actions.createFromText(42, {
        text,
        comment: '',
        color: '#ff6666',
    });

    assert.equal(created.id, 'SYNC0001');
});

test('rejects a later-page duplicate during the long-match settle window', async () => {
    const text = LONG_STRESS_RECOVERY_PASSAGE;
    const view = createSearchView({
        total: 1,
        annotation: locatedAnnotation(text),
    });
    const originalSetFindState = view.setFindState;
    view.setFindState = function setFindState(state) {
        originalSetFindState.call(this, state);
        if (state.active) {
            this._findController._pendingFindMatches.add(1);
        }
    };
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON() {
            assert.fail('The annotation must not be saved');
        },
    });
    const actions = createZoteroAnnotationActions(zotero, {
        async delay() {
            view._findState.result = { total: 2 };
            view._findController._pendingFindMatches.clear();
        },
    });

    await assert.rejects(
        actions.createFromText(42, {
            text,
            comment: '',
            color: '#ff6666',
        }),
        error => error.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
    );
});

test('locates Markdown text split by a PDF line-end hyphen', async () => {
    const result = await createAnnotationWithNormalizedPDFSearch(
        HYPHENATED_MARKDOWN_PASSAGE,
        HYPHENATED_PDF_PASSAGE
    );

    assert.equal(result.created.id, 'SYNC0001');
    assert.deepEqual(result.queries, [
        HYPHENATED_MARKDOWN_PASSAGE,
        HYPHENATED_PDF_PASSAGE,
    ]);
    assert.equal(result.savedJSON.text, HYPHENATED_MARKDOWN_PASSAGE);
    assert.deepEqual(result.savedJSON.position, {
        pageIndex: 0,
        rects: [[72, 700, 280, 720]],
    });
});

test('retries with the original PDF radical glyphs but saves the Chinese Markdown selection', async () => {
    const text = '参见下一页的图表';
    const pdf = '参⻅下⼀⻚的图表';
    const result = await createAnnotationWithNormalizedPDFSearch(text, pdf);
    assert.deepEqual(result.queries, [text, pdf]);
    assert.equal(result.savedJSON.text, text);
});

test('locates a lexical hyphen split across a PDF line', async () => {
    const markdownPassage = 'According to these authors 16, state-space '
        + 'models under a Bayesian approach.';
    const pdfPassage = markdownPassage.replace('state-space', 'state- space');
    const result = await createAnnotationWithNormalizedPDFSearch(
        markdownPassage,
        pdfPassage
    );

    assert.equal(result.created.id, 'SYNC0001');
    assert.deepEqual(result.queries, [markdownPassage, pdfPassage]);
    assert.equal(result.savedJSON.text, markdownPassage);
});

test('locates MinerU LaTeX and statistical text in the PDF', async () => {
    const result = await createAnnotationWithNormalizedPDFSearch(
        STATISTICAL_MARKDOWN_PASSAGE,
        STATISTICAL_PDF_PASSAGE
    );

    assert.equal(result.created.id, 'SYNC0001');
    assert.deepEqual(result.queries, [
        STATISTICAL_MARKDOWN_PASSAGE,
        STATISTICAL_PDF_PASSAGE,
    ]);
    assert.equal(result.savedJSON.text, STATISTICAL_MARKDOWN_PASSAGE);
});

test('locates Markdown Greek formulas in PDF.js math text', async () => {
    const markdownPassage = 'Raw Layer stores traces \\tau_{i} \\in '
        + 'T_{train,k} collected from training.';
    const pdfPassage = 'Raw Layer stores traces 𝜏𝑖 ∈ Ttrain,𝑘 '
        + 'collected from training.';
    const result = await createAnnotationWithNormalizedPDFSearch(
        markdownPassage,
        pdfPassage
    );

    assert.equal(result.created.id, 'SYNC0001');
    assert.deepEqual(result.queries, [markdownPassage, pdfPassage]);
    assert.equal(result.savedJSON.text, markdownPassage);
});

test('locates PDF.js text with spaces around a degree unit', async () => {
    const markdownPassage = 'basal body temperature increases by 0.3 °C';
    const pdfPassage = 'basal body temperature increases by 0.3   ° C';
    const result = await createAnnotationWithNormalizedPDFSearch(
        markdownPassage,
        pdfPassage
    );

    assert.equal(result.created.id, 'SYNC0001');
    assert.deepEqual(result.queries, [markdownPassage, pdfPassage]);
    assert.equal(result.savedJSON.text, markdownPassage);
});

test('locates the wrist ovulation result despite spacing inside parentheses', async () => {
    const result = await createAnnotationWithNormalizedPDFSearch(
        WRIST_OVULATION_MARKDOWN_PASSAGE,
        WRIST_OVULATION_PDF_PASSAGE
    );

    assert.equal(result.created.id, 'SYNC0001');
    assert.deepEqual(result.queries, [
        WRIST_OVULATION_MARKDOWN_PASSAGE,
        WRIST_OVULATION_PDF_PASSAGE,
    ]);
    assert.equal(result.savedJSON.text, WRIST_OVULATION_MARKDOWN_PASSAGE);
});

test('locates saved Markdown LaTeX temperature text in the PDF', async () => {
    const markdownPassage = 'Luteinizing hormones (LH) surge when a female '
        + 'individual is ovulating and basal body temperature increases by '
        + '0.3^{\\circ}\\mathrm{C}';
    const pdfPassage = 'Luteinizing hormones (LH) surge when a female '
        + 'individual is ovulating and basal body temperature increases by '
        + '0.3 °C';
    const result = await createAnnotationWithNormalizedPDFSearch(
        markdownPassage,
        pdfPassage
    );

    assert.equal(result.created.id, 'SYNC0001');
    assert.deepEqual(result.queries, [markdownPassage, pdfPassage]);
    assert.equal(result.savedJSON.text, markdownPassage);
});

test('locates the menstrual-cycle abstract across PDF.js nonbreaking hyphens', async () => {
    for (const {
        markdownPassage,
        pdfPassage,
        pdfPageIndexHint,
    } of [
        {
            markdownPassage: MENSTRUAL_METHODS_PASSAGE + '\n',
            pdfPassage: MENSTRUAL_METHODS_PDF_PASSAGE,
        },
        {
            markdownPassage: MENSTRUAL_RESULTS_PASSAGE,
            pdfPassage: MENSTRUAL_RESULTS_PDF_PASSAGE,
            pdfPageIndexHint: 0,
        },
    ]) {
        const result = await createAnnotationWithPDFJSNormalizedSearch(
            markdownPassage,
            pdfPassage,
            pdfPageIndexHint
        );

        assert.equal(result.created.id, 'SYNC0001');
        assert.deepEqual(result.queries, [
            markdownPassage,
            normalizePDFJSFindText(pdfPassage).replaceAll('\u2010', '\u2011'),
        ]);
        assert.equal(result.savedJSON.text, markdownPassage);
    }
});

test('clones find states into the Zotero reader realm', async () => {
    const queries = [];
    const readerRealm = {};
    const readerValues = new WeakSet();
    let savedJSON;
    const view = {
        _findState: { active: false, query: '', result: null },
        initializedPromise: Promise.resolve(),
        setFindState(state) {
            this._findState = state;
            if (!state.active || !readerValues.has(state)) return;
            queries.push(state.query);
            markSearchComplete(this, state.query);
            this._findController._pageContents = [HYPHENATED_PDF_PASSAGE];
            this._findState = {
                ...state,
                result: state.query === HYPHENATED_PDF_PASSAGE
                    ? {
                        total: 1,
                        annotation: locatedAnnotation(
                            HYPHENATED_PDF_PASSAGE
                        ),
                    }
                    : { total: 0 },
            };
        },
    };
    let clock = 0;
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON(_attachment, json) {
            savedJSON = json;
            return { key: json.key };
        },
    });
    zotero.Reader._readers[0]._iframeWindow = readerRealm;
    const actions = createZoteroAnnotationActions(zotero, {
        cloneIntoReader(value, target) {
            assert.equal(target, readerRealm);
            const cloned = { ...value };
            readerValues.add(cloned);
            return cloned;
        },
        now: () => clock,
        delay: async () => {
            clock += 250;
        },
        searchTimeout: 1_000,
    });

    const created = await actions.createFromText(42, {
        text: HYPHENATED_MARKDOWN_PASSAGE,
        comment: '',
        color: '#a28ae5',
    });

    assert.equal(created.id, 'SYNC0001');
    assert.equal(savedJSON.text, HYPHENATED_MARKDOWN_PASSAGE);
    assert.deepEqual(queries, [
        HYPHENATED_MARKDOWN_PASSAGE,
        HYPHENATED_PDF_PASSAGE,
    ]);
});

test('recovers a line-end hyphen when extracted pages remain pending', async () => {
    const queries = [];
    let savedJSON;
    const view = {
        _findState: { active: false, query: '', result: null },
        initializedPromise: Promise.resolve(),
        setFindState(state) {
            if (!state.active) {
                this._findState = state;
                return;
            }
            queries.push(state.query);
            markSearchComplete(this, state.query);
            this._findController._extractTextPromises = [Promise.resolve()];
            this._findController._pageContents = [HYPHENATED_PDF_PASSAGE];
            if (state.query === HYPHENATED_MARKDOWN_PASSAGE) {
                this._findController._pendingFindMatches.add(0);
            }
            this._findState = {
                ...state,
                result: state.query === HYPHENATED_PDF_PASSAGE
                    ? {
                        total: 1,
                        annotation: locatedAnnotation(
                            HYPHENATED_PDF_PASSAGE
                        ),
                    }
                    : { total: 0 },
            };
        },
    };
    let clock = 0;
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON(_attachment, json) {
            savedJSON = json;
            return { key: json.key };
        },
    });
    const actions = createZoteroAnnotationActions(zotero, {
        now: () => clock,
        delay: async () => {
            clock += 250;
        },
        searchTimeout: 1_000,
    });

    const created = await actions.createFromText(42, {
        text: HYPHENATED_MARKDOWN_PASSAGE,
        comment: '',
        color: '#a28ae5',
    });

    assert.equal(created.id, 'SYNC0001');
    assert.equal(savedJSON.text, HYPHENATED_MARKDOWN_PASSAGE);
    assert.deepEqual(queries, [
        HYPHENATED_MARKDOWN_PASSAGE,
        HYPHENATED_PDF_PASSAGE,
    ]);
});

test('recovers a line-end hyphen before every PDF page is extracted', async () => {
    const queries = [];
    let savedJSON;
    let pendingAnnotation = null;
    const view = {
        _findState: { active: false, query: '', result: null },
        initializedPromise: Promise.resolve(),
        setFindState(state) {
            if (!state.active) {
                this._findState = state;
                return;
            }
            queries.push(state.query);
            markSearchComplete(this, state.query);
            this._findController._extractTextPromises = Array.from(
                { length: 16 },
                () => new Promise(() => {})
            );
            this._findController._pageContents = [HYPHENATED_PDF_PASSAGE];
            this._findController._pendingFindMatches = new Set(
                Array.from({ length: 15 }, (_, index) => index + 1)
            );
            if (state.query === HYPHENATED_PDF_PASSAGE) {
                pendingAnnotation = {
                    total: 1,
                    index: 0,
                };
                this._findState = { ...state, result: pendingAnnotation };
            }
            else {
                this._findState = { ...state, result: null };
            }
        },
    };
    let clock = 0;
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON(_attachment, json) {
            savedJSON = json;
            return { key: json.key };
        },
    });
    const actions = createZoteroAnnotationActions(zotero, {
        now: () => clock,
        delay: async () => {
            clock += 250;
            if (pendingAnnotation && !pendingAnnotation.annotation) {
                pendingAnnotation.annotation = locatedAnnotation(
                    HYPHENATED_PDF_PASSAGE
                );
            }
        },
        searchTimeout: 1_000,
    });

    const created = await actions.createFromText(42, {
        text: HYPHENATED_MARKDOWN_PASSAGE,
        comment: '',
        color: '#ff6666',
    });

    assert.equal(created.id, 'SYNC0001');
    assert.equal(savedJSON.text, HYPHENATED_MARKDOWN_PASSAGE);
    assert.deepEqual(queries, [
        HYPHENATED_MARKDOWN_PASSAGE,
        HYPHENATED_PDF_PASSAGE,
    ]);
});

test('rejects a delayed normalized duplicate with different line wrapping', async () => {
    const queries = [];
    const pages = [HYPHENATED_PDF_PASSAGE];
    const view = {
        _findState: { active: false, query: '', result: null },
        initializedPromise: Promise.resolve(),
        setFindState(state) {
            if (!state.active) {
                this._findState = state;
                return;
            }
            queries.push(state.query);
            markSearchComplete(this, state.query);
            this._findController._pageContents = pages;
            this._findController._pendingFindMatches = new Set([1]);
            this._findState = {
                ...state,
                result: state.query === HYPHENATED_PDF_PASSAGE
                    ? {
                        total: 1,
                        annotation: locatedAnnotation(
                            HYPHENATED_PDF_PASSAGE
                        ),
                    }
                    : null,
            };
        },
    };
    let clock = 0;
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON() {
            assert.fail('An ambiguous annotation must not be saved');
        },
    });
    const actions = createZoteroAnnotationActions(zotero, {
        now: () => clock,
        delay: async () => {
            clock += 250;
            pages[1] = HYPHENATED_MARKDOWN_PASSAGE;
        },
        searchTimeout: 1_000,
    });

    await assert.rejects(
        actions.createFromText(42, {
            text: HYPHENATED_MARKDOWN_PASSAGE,
            comment: '',
            color: '#ff6666',
        }),
        error => error.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
    );
    assert.deepEqual(queries, [HYPHENATED_MARKDOWN_PASSAGE]);
});

test('does not wait forever for PDF reader initialization', async () => {
    let clock = 0;
    const view = createSearchView({ total: 0 });
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON() {
            assert.fail('The annotation must not be saved');
        },
    });
    zotero.Reader._readers[0]._initPromise = new Promise(() => {});
    const actions = createZoteroAnnotationActions(zotero, {
        now: () => clock,
        delay: async () => {
            clock += 250;
        },
        searchTimeout: 1_000,
    });

    const outcome = await Promise.race([
        actions.createFromText(42, {
            text: 'Selected paper title',
            comment: '',
            color: '#ffd400',
        }).then(
            () => 'created',
            error => error.code
        ),
        new Promise(resolve => setImmediate(() => resolve('stalled'))),
    ]);

    assert.equal(outcome, 'MKTERO_PDF_READER_UNAVAILABLE');
});

test('does not wait or open a PDF reader solely for synchronization', async () => {
    const view = createSearchView({ total: 0 });
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON() {
            assert.fail('The annotation must not be saved');
        },
    });
    zotero.Reader._readers = [];
    let openCalls = 0;
    zotero.Reader.open = () => {
        openCalls++;
        return new Promise(() => {});
    };
    let delayCalls = 0;
    const actions = createZoteroAnnotationActions(zotero, {
        delay: async () => {
            delayCalls++;
        },
        searchTimeout: 1_000,
    });

    const outcome = await Promise.race([
        actions.createFromText(42, {
            text: 'Selected paper title',
            comment: '',
            color: '#ffd400',
        }),
        new Promise(resolve => setImmediate(() => resolve('stalled'))),
    ]);

    assert.deepEqual(outcome, { deferred: true });
    assert.equal(openCalls, 0);
    assert.equal(delayCalls, 0);
});

test('prefers an exact PDF text match over line-end hyphen recovery', async () => {
    const queries = [];
    const view = createSearchView({
        total: 1,
        annotation: locatedAnnotation(HYPHENATED_MARKDOWN_PASSAGE),
    });
    const originalSetFindState = view.setFindState;
    view.setFindState = function setFindState(state) {
        if (state.active) queries.push(state.query);
        originalSetFindState.call(this, state);
        this._findController._pageContents = [HYPHENATED_PDF_PASSAGE];
    };
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON(_attachment, json) {
            return { key: json.key };
        },
    });
    const actions = createZoteroAnnotationActions(zotero);

    await actions.createFromText(42, {
        text: HYPHENATED_MARKDOWN_PASSAGE,
        comment: '',
        color: '#a28ae5',
    });

    assert.deepEqual(queries, [HYPHENATED_MARKDOWN_PASSAGE]);
});

test('rejects ambiguous line-end hyphen matches across PDF pages', async () => {
    const queries = [];
    const view = createSearchView({ total: 0 });
    const originalSetFindState = view.setFindState;
    view.setFindState = function setFindState(state) {
        if (state.active) queries.push(state.query);
        originalSetFindState.call(this, state);
        this._findController._pageContents = [
            HYPHENATED_PDF_PASSAGE,
            HYPHENATED_PDF_PASSAGE,
        ];
    };
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON() {
            assert.fail('The annotation must not be saved');
        },
    });
    const actions = createZoteroAnnotationActions(zotero);

    await assert.rejects(
        actions.createFromText(42, {
            text: HYPHENATED_MARKDOWN_PASSAGE,
            comment: '',
            color: '#a28ae5',
        }),
        error => error.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
    );
    assert.deepEqual(queries, [HYPHENATED_MARKDOWN_PASSAGE]);
});

test('fails safely for malformed or oversized PDF page text', async () => {
    for (const pageContents of [
        [42],
        ['x'.repeat(1_000_001)],
    ]) {
        const queries = [];
        const view = createSearchView({ total: 0 });
        const originalSetFindState = view.setFindState;
        view.setFindState = function setFindState(state) {
            if (state.active) queries.push(state.query);
            originalSetFindState.call(this, state);
            this._findController._pageContents = pageContents;
        };
        const zotero = createZoteroForAnnotationCreation({
            view,
            async saveFromJSON() {
                assert.fail('The annotation must not be saved');
            },
        });
        const actions = createZoteroAnnotationActions(zotero);

        await assert.rejects(
            actions.createFromText(42, {
                text: HYPHENATED_MARKDOWN_PASSAGE,
                comment: '',
                color: '#a28ae5',
            }),
            error => error.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
        );
        assert.deepEqual(queries, [HYPHENATED_MARKDOWN_PASSAGE]);
    }
});

test('times out when Zotero does not finish locating the PDF text', async () => {
    let clock = 0;
    const view = createSearchView(null);
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON() {
            assert.fail('The annotation must not be saved');
        },
    });
    const actions = createZoteroAnnotationActions(zotero, {
        now: () => clock,
        delay: async () => {
            clock += 250;
        },
        searchTimeout: 1_000,
    });

    await assert.rejects(
        actions.createFromText(42, {
            text: 'Selected paper title',
            comment: '',
            color: '#ffd400',
        }),
        error => error.code === 'MKTERO_PDF_TEXT_SEARCH_TIMEOUT'
    );
});

test('preserves a PDF search error when restoring find state also fails', async () => {
    const previousFindState = { active: false, query: '', result: null };
    const view = {
        _findState: previousFindState,
        initializedPromise: Promise.resolve(),
        setFindState(state) {
            if (!state.active) throw new Error('restore failed');
            markSearchComplete(this, state.query);
            this._findState = { ...state, result: { total: 0 } };
        },
    };
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON() {
            assert.fail('The annotation must not be saved');
        },
    });
    const actions = createZoteroAnnotationActions(zotero);

    await assert.rejects(
        actions.createFromText(42, {
            text: 'Selected paper title',
            comment: '',
            color: '#ffd400',
        }),
        error => error.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
    );
});

test('reuses an identical Zotero highlight after a synchronization retry', async () => {
    const position = {
        pageIndex: 0,
        rects: [[72, 700, 280, 720]],
    };
    const existing = {
        key: 'EXIST001',
        annotationType: 'highlight',
        annotationText: 'The sound of stress recovery',
        annotationComment: 'Paper title',
        annotationColor: '#ffd400',
        annotationPageLabel: '1',
        annotationSortIndex: '00000|000001|00000',
        annotationPosition: JSON.stringify(position),
    };
    let saveCalls = 0;
    const zotero = createZoteroForAnnotationCreation({
        view: {},
        async saveFromJSON() {
            saveCalls++;
        },
    });
    zotero.Items.get(42).getAnnotations = () => [existing];
    zotero.Items.loadDataTypes = async () => {};
    const actions = createZoteroAnnotationActions(zotero, {
        async locateText() {
            return {
                text: existing.annotationText,
                pageLabel: existing.annotationPageLabel,
                sortIndex: existing.annotationSortIndex,
                position,
            };
        },
    });

    const created = await actions.createFromText(42, {
        text: existing.annotationText,
        comment: existing.annotationComment,
        color: existing.annotationColor,
    });

    assert.equal(created.id, 'EXIST001');
    assert.equal(created.reused, true);
    assert.equal(saveCalls, 0);
});

test('a single-page highlight skips a matching group member and reuses its own copy', async () => {
    const part = locatedSelection();
    const earlier = {
        key: 'GROUP001', annotationType: 'highlight', annotationText: part.text,
        annotationColor: '#5fb236', annotationComment: 'Earlier comment',
        annotationPosition: JSON.stringify(part.position),
    };
    const annotations = [earlier];
    const zotero = createZoteroForAnnotationCreation({
        view: {},
        async saveFromJSON(_parent, json) {
            const annotation = { ...earlier, key: json.key,
                annotationColor: json.color, annotationComment: json.comment };
            annotations.push(annotation);
            return annotation;
        },
    });
    zotero.Items.get(42).getAnnotations = () => annotations;
    const actions = createZoteroAnnotationActions(zotero, {
        locateText: async () => part,
        annotationGroups: { membersOf: async (_itemID, key) => (
            key === earlier.key ? [key, 'GROUP002'] : [key]
        ) },
    });
    const draft = { text: part.text, color: '#ffd400', comment: 'New comment' };
    const created = await actions.createFromText(42, draft);
    const retried = await actions.createFromText(42, draft);
    assert.equal(annotations.length, 2);
    assert.notEqual(created.id, earlier.key);
    assert.equal(retried.id, created.id);
    assert.equal(earlier.annotationColor, '#5fb236');
    assert.equal(earlier.annotationComment, 'Earlier comment');
});

test('creates and then reuses a native underline without changing a highlight at the same position', async () => {
    const position = { pageIndex: 0, rects: [[72, 700, 280, 720]] };
    const highlight = {
        key: 'EXIST001',
        annotationType: 'highlight',
        annotationText: 'The result',
        annotationComment: 'Existing comment',
        annotationColor: '#ffd400',
        annotationPosition: JSON.stringify(position),
        async saveTx() {},
    };
    const saved = [highlight];
    const zotero = createZoteroForAnnotationCreation({
        async saveFromJSON(_parent, json) {
            const annotation = {
                key: json.key,
                annotationType: json.type,
                annotationText: json.text,
                annotationComment: json.comment,
                annotationColor: json.color,
                annotationPosition: JSON.stringify(json.position),
            };
            saved.push(annotation);
            return annotation;
        },
    });
    zotero.Items.get(42).getAnnotations = () => saved;
    const actions = createZoteroAnnotationActions(zotero, {
        locateText: async () => ({
            text: 'The result', pageLabel: '1', sortIndex: '00000|000001|00000', position,
        }),
    });
    const draft = { type: 'underline', text: 'The result', comment: 'New comment', color: '#2ea8e5' };

    const created = await actions.createFromText(42, draft);
    assert.equal(created.type, 'underline');
    assert.equal(created.reused, false);
    const retried = await actions.createFromText(42, draft);
    assert.equal(retried.id, created.id);
    assert.equal(retried.reused, true);
    assert.deepEqual(saved.map(item => [item.annotationType, item.annotationColor, item.annotationComment]), [
        ['highlight', '#ffd400', 'Existing comment'],
        ['underline', '#2ea8e5', 'New comment'],
    ]);
});

test('updates an existing highlight at the same PDF position', async () => {
    const position = {
        pageIndex: 0,
        rects: [[72, 700, 280, 720]],
    };
    let itemSaveCalls = 0;
    const existing = {
        key: 'EXIST001',
        annotationType: 'highlight',
        annotationText: 'The sound of stress recovery',
        annotationComment: 'Old note',
        annotationColor: '#ffd400',
        annotationPageLabel: '1',
        annotationSortIndex: '00000|000001|00000',
        annotationPosition: JSON.stringify(position),
        isEditable: () => true,
        async saveTx() {
            itemSaveCalls++;
        },
    };
    let createCalls = 0;
    const zotero = createZoteroForAnnotationCreation({
        view: {},
        async saveFromJSON() {
            createCalls++;
        },
    });
    zotero.Items.get(42).getAnnotations = () => [existing];
    zotero.Items.loadDataTypes = async () => {};
    const actions = createZoteroAnnotationActions(zotero, {
        async locateText() {
            return {
                text: existing.annotationText,
                pageLabel: existing.annotationPageLabel,
                sortIndex: existing.annotationSortIndex,
                position,
            };
        },
    });

    const synchronized = await actions.createFromText(42, {
        text: existing.annotationText,
        comment: 'Revised note',
        color: '#ff6666',
    });

    assert.equal(synchronized.id, 'EXIST001');
    assert.equal(synchronized.reused, true);
    assert.equal(existing.annotationComment, 'Revised note');
    assert.equal(existing.annotationColor, '#ff6666');
    assert.equal(itemSaveCalls, 1);
    assert.equal(createCalls, 0);
});

function reusableHighlightFixture(existingComment) {
    const position = {
        pageIndex: 0,
        rects: [[72, 700, 280, 720]],
    };
    const state = { itemSaveCalls: 0, createCalls: 0 };
    const existing = {
        key: 'EXIST001',
        annotationType: 'highlight',
        annotationText: 'The sound of stress recovery',
        annotationComment: existingComment,
        annotationColor: '#ffd400',
        annotationPageLabel: '1',
        annotationSortIndex: '00000|000001|00000',
        annotationPosition: JSON.stringify(position),
        isEditable: () => true,
        async saveTx() {
            state.itemSaveCalls++;
        },
    };
    const zotero = createZoteroForAnnotationCreation({
        view: {},
        async saveFromJSON() {
            state.createCalls++;
        },
    });
    zotero.Items.get(42).getAnnotations = () => [existing];
    zotero.Items.loadDataTypes = async () => {};
    const actions = createZoteroAnnotationActions(zotero, {
        async locateText() {
            return {
                text: existing.annotationText,
                pageLabel: existing.annotationPageLabel,
                sortIndex: existing.annotationSortIndex,
                position,
            };
        },
    });
    return { actions, existing, state };
}

test('keeps the note of a highlight the user made when it is highlighted again', async () => {
    const { actions, existing, state } = reusableHighlightFixture(
        'Written in the Zotero reader'
    );

    const synchronized = await actions.createFromText(42, {
        text: existing.annotationText,
        comment: '',
        color: '#ff6666',
    });

    assert.equal(synchronized.reused, true);
    assert.equal(synchronized.comment, 'Written in the Zotero reader');
    assert.equal(existing.annotationComment, 'Written in the Zotero reader');
    assert.equal(existing.annotationColor, '#ff6666');
    assert.equal(state.itemSaveCalls, 1);
    assert.equal(state.createCalls, 0);
});

test('does not save a user highlight again when only an empty note differs', async () => {
    const { actions, existing, state } = reusableHighlightFixture('Keep me');

    await actions.createFromText(42, {
        text: existing.annotationText,
        comment: '',
        color: '#ffd400',
    });

    assert.equal(existing.annotationComment, 'Keep me');
    assert.equal(state.itemSaveCalls, 0);
});

test('clears the note of a highlight this extension created', async () => {
    const { actions, existing, state } = reusableHighlightFixture('Old note');

    await actions.createFromText(42, {
        text: existing.annotationText,
        comment: '',
        color: '#ffd400',
        ownedAnnotationIDs: ['EXIST001'],
    });

    assert.equal(existing.annotationComment, '');
    assert.equal(state.itemSaveCalls, 1);
});

test('changes the color of an annotation owned by the current PDF', async () => {
    const queue = {};
    let saveOptions;
    let committedQueue;
    const annotation = {
        id: 73,
        parentID: 42,
        isAnnotation: () => true,
        isEditable: () => true,
        async saveTx(options) {
            saveOptions = options;
        },
    };
    const zotero = {
        Items: {
            get: id => id === 42 ? { id: 42, libraryID: 7 } : null,
            getByLibraryAndKey: (libraryID, key) => (
                libraryID === 7 && key === 'ANN00001' ? annotation : null
            ),
        },
        Notifier: {
            Queue: class Queue {
                constructor() {
                    return queue;
                }
            },
            async commit(value) {
                committedQueue = value;
            },
        },
    };
    const actions = createZoteroAnnotationActions(zotero);

    await actions.changeColor(42, 'ANN00001', '#ff6666');

    assert.equal(annotation.annotationColor, '#ff6666');
    assert.equal(saveOptions.skipDateModifiedUpdate, true);
    assert.equal(saveOptions.notifierQueue, queue);
    assert.equal(committedQueue, queue);
});

test('deletes an annotation owned by the current PDF', async () => {
    const queue = {};
    let eraseOptions;
    let committedQueue;
    const annotation = {
        id: 73,
        parentID: 42,
        isAnnotation: () => true,
        isEditable: () => true,
        async eraseTx(options) {
            eraseOptions = options;
        },
    };
    const zotero = {
        Items: {
            get: id => id === 42 ? { id: 42, libraryID: 7 } : null,
            getByLibraryAndKey: (libraryID, key) => (
                libraryID === 7 && key === 'ANN00001' ? annotation : null
            ),
        },
        Notifier: {
            Queue: class Queue {
                constructor() {
                    return queue;
                }
            },
            async commit(value) {
                committedQueue = value;
            },
        },
    };
    const actions = createZoteroAnnotationActions(zotero);

    await actions.deleteAnnotation(42, 'ANN00001');

    assert.equal(eraseOptions.notifierQueue, queue);
    assert.equal(committedQueue, queue);
});

test('updates the comment of an annotation owned by the current PDF', async () => {
    const queue = {};
    let saveOptions;
    let committedQueue;
    const annotation = {
        id: 73,
        parentID: 42,
        annotationComment: 'Old note',
        isAnnotation: () => true,
        isEditable: () => true,
        async saveTx(options) {
            saveOptions = options;
        },
    };
    const zotero = {
        Items: {
            get: id => id === 42 ? { id: 42, libraryID: 7 } : null,
            getByLibraryAndKey: (libraryID, key) => (
                libraryID === 7 && key === 'ANN00001' ? annotation : null
            ),
        },
        Notifier: {
            Queue: class Queue {
                constructor() {
                    return queue;
                }
            },
            async commit(value) {
                committedQueue = value;
            },
        },
    };
    const actions = createZoteroAnnotationActions(zotero);

    await actions.updateComment(42, 'ANN00001', 'Revised note');

    assert.equal(annotation.annotationComment, 'Revised note');
    assert.equal(saveOptions.skipDateModifiedUpdate, true);
    assert.equal(saveOptions.notifierQueue, queue);
    assert.equal(committedQueue, queue);
});

test('rejects an oversized annotation comment before saving it', async () => {
    let saveCalls = 0;
    const annotation = {
        parentID: 42,
        annotationComment: 'Old note',
        isAnnotation: () => true,
        isEditable: () => true,
        async saveTx() {
            saveCalls++;
        },
    };
    const zotero = {
        Items: {
            get: () => ({ id: 42, libraryID: 7 }),
            getByLibraryAndKey: () => annotation,
        },
        Notifier: {
            Queue: class Queue {},
            async commit() {},
        },
    };
    const actions = createZoteroAnnotationActions(zotero);

    await assert.rejects(
        actions.updateComment(
            42,
            'ANN00001',
            'x'.repeat(MAX_PDF_ANNOTATION_TEXT_LENGTH + 1)
        ),
        /safety limit/
    );
    assert.equal(annotation.annotationComment, 'Old note');
    assert.equal(saveCalls, 0);
});

test('rejects unsafe colors and annotations owned by another PDF', async () => {
    let saveCalls = 0;
    let eraseCalls = 0;
    const annotation = {
        parentID: 99,
        isAnnotation: () => true,
        isEditable: () => true,
        async saveTx() {
            saveCalls++;
        },
        async eraseTx() {
            eraseCalls++;
        },
    };
    const zotero = {
        Items: {
            get: () => ({ id: 42, libraryID: 7 }),
            getByLibraryAndKey: () => annotation,
        },
        Notifier: {
            Queue: class Queue {},
            async commit() {},
        },
    };
    const actions = createZoteroAnnotationActions(zotero);

    await assert.rejects(
        actions.changeColor(42, 'ANN00001', '#fff; color: red'),
        /Unsupported PDF annotation color/
    );
    await assert.rejects(
        actions.deleteAnnotation(42, 'ANN00001'),
        /unavailable or read-only/
    );
    await assert.rejects(
        actions.updateComment(42, 'ANN00001', 'Review this'),
        /unavailable or read-only/
    );
    assert.equal(saveCalls, 0);
    assert.equal(eraseCalls, 0);
});

test('restores the previous color when Zotero cannot save the annotation', async () => {
    let committed = false;
    const annotation = {
        parentID: 42,
        annotationColor: '#ffd400',
        isAnnotation: () => true,
        isEditable: () => true,
        async saveTx() {
            throw new Error('database unavailable');
        },
    };
    const zotero = {
        Items: {
            get: () => ({ id: 42, libraryID: 7 }),
            getByLibraryAndKey: () => annotation,
        },
        Notifier: {
            Queue: class Queue {},
            async commit() {
                committed = true;
            },
        },
    };
    const actions = createZoteroAnnotationActions(zotero);

    await assert.rejects(
        actions.changeColor(42, 'ANN00001', '#ff6666'),
        /database unavailable/
    );
    assert.equal(annotation.annotationColor, '#ffd400');
    assert.equal(committed, true);
});

test('restores the previous comment when Zotero cannot save the annotation', async () => {
    let committed = false;
    const annotation = {
        parentID: 42,
        annotationComment: 'Old note',
        isAnnotation: () => true,
        isEditable: () => true,
        async saveTx() {
            throw new Error('database unavailable');
        },
    };
    const zotero = {
        Items: {
            get: () => ({ id: 42, libraryID: 7 }),
            getByLibraryAndKey: () => annotation,
        },
        Notifier: {
            Queue: class Queue {},
            async commit() {
                committed = true;
            },
        },
    };
    const actions = createZoteroAnnotationActions(zotero);

    await assert.rejects(
        actions.updateComment(42, 'ANN00001', 'Revised note'),
        /database unavailable/
    );
    assert.equal(annotation.annotationComment, 'Old note');
    assert.equal(committed, true);
});

function createSelectionActions({
    locateText = async () => null,
    attachment = { id: 42, isPDFAttachment: () => true },
} = {}) {
    const saved = [];
    const zotero = {
        Items: {
            get: () => attachment,
        },
        Annotations: {
            async saveFromJSON(...args) {
                saved.push(args);
                throw new Error('locateSelection must not save an annotation');
            },
        },
        DataObjectUtilities: {
            generateKey() {
                saved.push(['key']);
                throw new Error('locateSelection must not allocate an annotation key');
            },
        },
    };
    return {
        saved,
        actions: createZoteroAnnotationActions(zotero, { locateText }),
    };
}

function locatedSelection(overrides = {}) {
    return {
        text: 'Selected passage',
        pageLabel: '3',
        sortIndex: '00002|000001|00000',
        position: {
            pageIndex: 2,
            rects: [[72, 700, 420, 720]],
        },
        ...overrides,
    };
}

test('locates a selection without saving it or requiring a color', async () => {
    const located = locatedSelection();
    let calls = 0;
    const reader = { itemID: 42 };
    const { actions, saved } = createSelectionActions({
        async locateText(itemID, text, options) {
            calls += 1;
            assert.equal(itemID, 42);
            assert.equal(text, 'Selected passage');
            assert.equal(options.pdfPageIndexHint, 2);
            assert.equal(options.reader, reader);
            return located;
        },
    });

    const withoutColor = await actions.locateSelection(42, {
        text: 'Selected passage',
        pdfPageIndexHint: 2,
    }, { reader });
    const withInvalidColor = await actions.locateSelection(42, {
        text: 'Selected passage',
        pdfPageIndexHint: 2,
        color: 'not-a-color',
    }, { reader });

    assert.equal(calls, 2);
    assert.deepEqual(saved, []);
    assert.deepEqual(withoutColor, {
        parts: [{
            text: 'Selected passage',
            pageLabel: '3',
            sortIndex: '00002|000001|00000',
            position: {
                pageIndex: 2,
                rects: [[72, 700, 420, 720]],
            },
        }],
    });
    assert.deepEqual(withInvalidColor, withoutColor);
    withoutColor.parts[0].position.rects[0][0] = 1;
    assert.equal(located.position.rects[0][0], 72);
});

test('returns one part per page for a multi-page selection', async () => {
    const pdfPageSelection = { sourceHash: 'a'.repeat(64), parts: [
        { pageIndex: 3, bbox: [10, 600, 800, 900], text: 'complete cross-page' },
        { pageIndex: 4, bbox: [10, 100, 800, 300], text: 'passage' },
    ] };
    const { actions, saved } = createSelectionActions({
        locateText: async (_id, _text, { pdfPageSelection: selection }) => ({
            text: 'complete cross-page passage',
            pageLabel: '4',
            sortIndex: '00003|000001|00000',
            position: {
                pageIndex: 3,
                rects: [[72, 700, 300, 720]],
            },
            segments: [
                {
                    text: selection.parts[0].text,
                    pageLabel: '4',
                    sortIndex: '00003|000001|00000',
                    position: {
                        pageIndex: 3,
                        rects: [[72, 700, 300, 720]],
                    },
                },
                {
                    text: selection.parts[1].text,
                    pageLabel: '5',
                    sortIndex: '00004|000001|00000',
                    position: {
                        pageIndex: 4,
                        rects: [[72, 700, 150, 720]],
                    },
                },
            ],
        }),
    });

    const result = await actions.locateSelection(42, {
        text: 'complete cross-page passage',
        pdfPageSelection,
    });

    assert.deepEqual(saved, []);
    assert.deepEqual(result.parts.map(part => part.text), [
        'complete cross-page',
        'passage',
    ]);
    assert.deepEqual(result.parts.map(part => part.position.pageIndex), [3, 4]);
    assert.equal(result.parts[1].pageLabel, '5');
    assert.equal(result.parts[1].sortIndex, '00004|000001|00000');
    assert.equal('deferred' in result, false);
});

test('defers a selection the PDF index cannot place and does not save it', async () => {
    let calls = 0;
    const { actions, saved } = createSelectionActions({
        async locateText() {
            calls += 1;
            return null;
        },
    });

    const result = await actions.locateSelection(42, {
        text: 'Selected passage',
    });

    assert.equal(calls, 1);
    assert.deepEqual(result, { deferred: true });
    assert.deepEqual(saved, []);
});

test('rejects an invalid selection before locating or saving it', async () => {
    let calls = 0;
    const { actions, saved } = createSelectionActions({
        attachment: { id: 42, isPDFAttachment: () => true },
        async locateText() {
            calls += 1;
            return null;
        },
    });

    await assert.rejects(
        actions.locateSelection(42, { text: '' }),
        /Invalid PDF annotation text/
    );
    await assert.rejects(
        actions.locateSelection(42, { text: '   ' }),
        /Invalid PDF annotation text/
    );
    await assert.rejects(
        actions.locateSelection(42, {
            text: 'x'.repeat(MAX_PDF_ANNOTATION_TEXT_LENGTH + 1),
        }),
        /Invalid PDF annotation text/
    );
    await assert.rejects(
        actions.locateSelection(42, {
            text: 'Selected passage',
            pdfPageIndexHint: -1,
        }),
        /Invalid PDF annotation page hint/
    );
    await assert.rejects(
        actions.locateSelection(42, {
            text: 'Selected passage',
            pdfPageIndexHint: 1.5,
        }),
        /Invalid PDF annotation page hint/
    );
    assert.equal(calls, 0);
    assert.deepEqual(saved, []);

    const missingPDF = createSelectionActions({
        attachment: { id: 42, isPDFAttachment: () => false },
        async locateText() {
            calls += 1;
            return null;
        },
    });
    await assert.rejects(
        missingPDF.actions.locateSelection(42, { text: 'Selected passage' }),
        /PDF attachment is unavailable/
    );
    assert.equal(calls, 0);
    assert.deepEqual(missingPDF.saved, []);
});

async function createAnnotationWithNormalizedPDFSearch(
    markdownPassage,
    pdfPassage
) {
    const queries = [];
    let savedJSON;
    const view = {
        _findState: { active: false, query: '', result: null },
        initializedPromise: Promise.resolve(),
        setFindState(state) {
            if (!state.active) {
                this._findState = state;
                return;
            }
            queries.push(state.query);
            markSearchComplete(this, state.query);
            this._findController._pageContents = [pdfPassage];
            this._findState = {
                ...state,
                result: state.query === pdfPassage
                    ? {
                        total: 1,
                        annotation: locatedAnnotation(pdfPassage),
                    }
                    : { total: 0 },
            };
        },
    };
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON(_attachment, json) {
            savedJSON = json;
            return { key: json.key };
        },
    });
    const actions = createZoteroAnnotationActions(zotero);
    const created = await actions.createFromText(42, {
        text: markdownPassage,
        comment: '',
        color: '#a28ae5',
    });
    return { created, queries, savedJSON };
}

async function createAnnotationWithPDFJSNormalizedSearch(
    markdownPassage,
    pdfPassage,
    pdfPageIndexHint
) {
    const queries = [];
    let savedJSON;
    const pageContent = normalizePDFJSFindText(pdfPassage);
    const view = {
        _findState: { active: false, query: '', result: null },
        initializedPromise: Promise.resolve(),
        setFindState(state) {
            if (!state.active) {
                this._findState = state;
                return;
            }
            queries.push(state.query);
            markSearchComplete(this, state.query);
            this._findController._pageContents = [pageContent];
            this._findState = {
                ...state,
                result: pageContent.includes(
                    normalizePDFJSFindText(state.query)
                )
                    ? {
                        total: 1,
                        annotation: locatedAnnotation(pdfPassage),
                    }
                    : { total: 0 },
            };
        },
    };
    let clock = 0;
    const zotero = createZoteroForAnnotationCreation({
        view,
        async saveFromJSON(_attachment, json) {
            savedJSON = json;
            return { key: json.key };
        },
    });
    const actions = createZoteroAnnotationActions(zotero, {
        now: () => clock,
        async delay(milliseconds) {
            clock += milliseconds;
        },
        searchTimeout: 1_000,
    });
    const created = await actions.createFromText(42, {
        text: markdownPassage,
        comment: '',
        color: '#a28ae5',
        ...(pdfPageIndexHint === undefined ? {} : { pdfPageIndexHint }),
    });
    return { created, queries, savedJSON };
}

function normalizePDFJSFindText(text) {
    // Zotero's PDF.js normalizer handles these alternatives in one pass.
    // In particular, a U+2011 replacement is not processed again as U+2010.
    return String(text).normalize('NFD').replace(
        /(\u2010)|(\u2011)|(\p{Ll}-\n(?=\p{Ll})|\p{Lu}-\n(?=\p{L}))|(\S-\n)|(\n)/gu,
        (match, hyphen, nonbreakingHyphen, brokenWord, dashEOL, newline) => {
            if (hyphen) return '-';
            if (nonbreakingHyphen) return '\u2010';
            if (brokenWord || dashEOL) return match.slice(0, -2);
            if (newline) return ' ';
            return match;
        }
    );
}

function createZoteroForAnnotationCreation({ view, saveFromJSON }) {
    const attachment = {
        id: 42,
        libraryID: 7,
        isPDFAttachment: () => true,
    };
    return {
        Items: {
            get: id => id === 42 ? attachment : null,
        },
        DataObjectUtilities: {
            generateKey: () => 'SYNC0001',
        },
        Annotations: { saveFromJSON },
        Notifier: {
            Queue: class Queue {},
            async commit() {},
        },
        Reader: {
            _readers: [{
                itemID: 42,
                _initPromise: Promise.resolve(),
                _internalReader: {
                    initializedPromise: Promise.resolve(),
                    _primaryView: view,
                },
            }],
        },
    };
}

function createReader(view) {
    return {
        itemID: 42,
        _initPromise: Promise.resolve(),
        _internalReader: {
            initializedPromise: Promise.resolve(),
            _primaryView: view,
        },
    };
}

function createSearchView(result) {
    return {
        _findState: { active: false, query: '', result: null },
        initializedPromise: Promise.resolve(),
        setFindState(state) {
            if (state.active) markSearchComplete(this, state.query);
            this._findState = state.active ? { ...state, result } : state;
        },
    };
}

function markSearchComplete(view, query) {
    view._findController = {
        state: { query },
        _dirtyMatch: false,
        _findTimeout: null,
        _pendingFindMatches: new Set(),
    };
}

function locatedAnnotation(text) {
    return {
        text,
        pageLabel: '1',
        sortIndex: '00000|000001|00000',
        position: {
            pageIndex: 0,
            rects: [[72, 700, 280, 720]],
        },
    };
}

function locatedAnnotationAtPage(text, pageIndex) {
    return {
        ...locatedAnnotation(text),
        pageLabel: String(pageIndex + 1),
        sortIndex: `${String(pageIndex).padStart(5, '0')}|000001|00000`,
        position: {
            pageIndex,
            rects: [[72, 700, 280, 720]],
        },
    };
}


test('locates every translated annotation fragment before writing any PDF highlights', async () => {
    const attachment = { libraryID: 7, isPDFAttachment: () => true };
    const writes = [];
    const searches = [];
    const actions = createZoteroAnnotationActions({
        Items: { get: () => attachment },
        Annotations: {
            saveFromJSON: async (...args) => writes.push(args),
        },
    }, {
        locateText: async (_itemID, text, { pdfPageIndexHint }) => {
            searches.push({ text, pdfPageIndexHint });
            if (text === 'Missing sentence.') return null;
            return { text, pageLabel: '1', sortIndex: '00000|000001|00000',
                position: { pageIndex: 0, rects: [[10, 10, 80, 20]] } };
        },
    });

    const first = { text: 'Present sentence.', pdfPageIndexHint: 0 };
    const missing = { text: 'Missing sentence.', pdfPageIndexHint: 2 };
    const result = await actions.createFromText(42, {
        text: first.text + ' ' + missing.text,
        color: '#ffd400',
        pdfTextParts: [first, missing],
    });
    assert.deepEqual(result, { deferred: true });
    assert.deepEqual(searches, [first, missing]);
    assert.deepEqual(writes, []);

    await assert.rejects(actions.createFromText(42, {
        text: first.text + ' ' + first.text,
        color: '#ffd400',
        pdfTextParts: [first, first],
    }), /same position/);
    assert.deepEqual(writes, []);
});
