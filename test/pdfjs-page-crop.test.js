import test from 'node:test';
import assert from 'node:assert/strict';
import { createPDFPageCropRenderer } from '../src/pdf/pdfjs-page-crop.js';

function createCanvasRecorder() {
    const canvases = [];
    return {
        canvases,
        createCanvas(width, height) {
            const draws = [];
            const canvas = {
                width: width || 0,
                height: height || 0,
                draws,
                getContext() {
                    return {
                        drawImage(
                            source,
                            sx,
                            sy,
                            sw,
                            sh,
                            dx,
                            dy,
                            dw,
                            dh
                        ) {
                            draws.push({
                                source,
                                sx,
                                sy,
                                sw,
                                sh,
                                dx,
                                dy,
                                dw,
                                dh,
                            });
                        },
                    };
                },
                toDataURL() {
                    return `data:image/jpeg;base64,${this.width}x${this.height}`;
                },
            };
            canvases.push(canvas);
            return canvas;
        },
    };
}

function createFakeDocument({
    numPages = 2,
    pageWidth = 400,
    pageHeight = 600,
} = {}) {
    const rendered = [];
    return {
        numPages,
        rendered,
        async getPage(pageNumber) {
            return {
                getViewport({ scale }) {
                    return {
                        width: pageWidth * scale,
                        height: pageHeight * scale,
                    };
                },
                render({ canvas, viewport }) {
                    canvas.width = Math.ceil(viewport.width);
                    canvas.height = Math.ceil(viewport.height);
                    rendered.push(pageNumber);
                    return { promise: Promise.resolve() };
                },
                cleanup() {},
            };
        },
        async destroy() {
            this.destroyed = true;
        },
    };
}

test('renders a full-page thumbnail and reuses a rendered page', async () => {
    const pdf = createFakeDocument();
    const canvases = createCanvasRecorder();
    const loads = [];
    const renderer = createPDFPageCropRenderer({
        loadFile: async itemID => {
            loads.push(itemID);
            return Uint8Array.from([1, 2, 3, 4]);
        },
        loadDocument: options => {
            assert.equal(typeof options.CanvasFactory, 'function');
            assert.equal(typeof options.FilterFactory, 'function');
            const loadingTask = {
                promise: Promise.resolve(pdf),
                async destroy() {
                    loadingTask.destroyed = true;
                },
            };
            return loadingTask;
        },
    });

    const location = {
        pageIndex: 1,
        bbox: [250, 250, 750, 750],
    };
    const first = await renderer.render(42, location, {
        createCanvas: canvases.createCanvas,
    });
    const second = await renderer.render(42, location, {
        createCanvas: canvases.createCanvas,
    });

    assert.deepEqual(loads, [42]);
    assert.deepEqual(pdf.rendered, [2]);
    assert.equal(first.pageIndex, 1);
    assert.match(first.dataURL, /^data:image\/jpeg;base64,/);
    assert.equal(second.dataURL, first.dataURL);
    const thumbnail = canvases.canvases.find(canvas => canvas.draws.length);
    assert.ok(thumbnail);
    assert.equal(thumbnail.draws[0].sx, 0);
    assert.equal(thumbnail.draws[0].sy, 0);
    assert.equal(thumbnail.draws[0].sw, thumbnail.draws[0].source.width);
    assert.equal(thumbnail.draws[0].sh, thumbnail.draws[0].source.height);

    await renderer.dispose(42);
    assert.equal(pdf.destroyed, true);
});

test('renders a higher-resolution page when a larger output size is requested', async () => {
    const pdf = createFakeDocument();
    const canvases = createCanvasRecorder();
    const renderer = createPDFPageCropRenderer({
        loadFile: async () => Uint8Array.from([1, 2, 3, 4]),
        loadDocument: () => ({
            promise: Promise.resolve(pdf),
            async destroy() {},
        }),
    });

    const result = await renderer.render(42, {
        pageIndex: 0,
        bbox: [100, 100, 900, 900],
    }, {
        createCanvas: canvases.createCanvas,
        maxWidth: 600,
        maxHeight: 900,
    });

    const outputCanvas = canvases.canvases.at(-1);
    assert.equal(result.pageCount, 2);
    assert.equal(result.width, 400);
    assert.equal(result.height, 600);
    assert.equal(outputCanvas.width, 600);
    assert.equal(outputCanvas.height, 900);
    assert.match(result.dataURL, /600x900$/u);
    assert.deepEqual(pdf.rendered, [1]);
    await renderer.dispose(42);
});

test('caps requested output dimensions at the canvas edge limit', async () => {
    const pdf = createFakeDocument({ pageWidth: 1000, pageHeight: 1000 });
    const canvases = createCanvasRecorder();
    const renderer = createPDFPageCropRenderer({
        loadFile: async () => Uint8Array.from([1, 2, 3, 4]),
        loadDocument: () => ({
            promise: Promise.resolve(pdf),
            async destroy() {},
        }),
    });

    await renderer.render(42, {
        pageIndex: 0,
        bbox: [100, 100, 900, 900],
    }, {
        createCanvas: canvases.createCanvas,
        maxWidth: 4000,
        maxHeight: 4000,
    });

    const outputCanvas = canvases.canvases.at(-1);
    assert.ok(outputCanvas.width <= 2048);
    assert.ok(outputCanvas.height <= 2048);
    await renderer.dispose(42);
});

test('cancels an in-progress PDF page render when its signal aborts', async () => {
    let cancelCount = 0;
    let renderStarted;
    const started = new Promise(resolve => {
        renderStarted = resolve;
    });
    const pdf = {
        numPages: 1,
        async getPage() {
            return {
                getViewport() {
                    return { width: 400, height: 600 };
                },
                render() {
                    let rejectRender;
                    return {
                        promise: new Promise((resolve, reject) => {
                            void resolve;
                            rejectRender = reject;
                            renderStarted();
                        }),
                        cancel() {
                            cancelCount += 1;
                            const error = new Error('Render cancelled');
                            error.name = 'AbortError';
                            rejectRender(error);
                        },
                    };
                },
                cleanup() {},
            };
        },
        async destroy() {},
    };
    const renderer = createPDFPageCropRenderer({
        loadFile: async () => Uint8Array.from([1, 2, 3, 4]),
        loadDocument: () => ({
            promise: Promise.resolve(pdf),
            async destroy() {},
        }),
    });
    const controller = new AbortController();
    const rendering = renderer.render(42, {
        pageIndex: 0,
        bbox: [100, 100, 500, 400],
    }, {
        createCanvas: createCanvasRecorder().createCanvas,
        signal: controller.signal,
    });

    await started;
    controller.abort();
    await assert.rejects(rendering, error => error.name === 'AbortError');
    assert.equal(cancelCount, 1);
    await renderer.dispose(42);
});

test('keeps a shared PDF load available when one waiting render is cancelled', async () => {
    const pdf = createFakeDocument();
    let resolveDocument;
    let destroyCount = 0;
    const loadingTask = {
        promise: new Promise(resolve => {
            resolveDocument = resolve;
        }),
        async destroy() {
            destroyCount += 1;
        },
    };
    const renderer = createPDFPageCropRenderer({
        loadFile: async () => Uint8Array.from([1, 2, 3, 4]),
        loadDocument: () => loadingTask,
    });
    const controller = new AbortController();
    const location = { pageIndex: 0, bbox: [100, 100, 500, 400] };
    const cancelled = renderer.render(42, location, {
        createCanvas: createCanvasRecorder().createCanvas,
        signal: controller.signal,
    });
    const current = renderer.render(42, location, {
        createCanvas: createCanvasRecorder().createCanvas,
    });

    await Promise.resolve();
    controller.abort();
    resolveDocument(pdf);

    await assert.rejects(cancelled, error => error.name === 'AbortError');
    const result = await current;
    assert.match(result.dataURL, /^data:image\/jpeg;base64,/);
    assert.deepEqual(pdf.rendered, [1]);
    assert.equal(destroyCount, 0);
    await renderer.dispose(42);
    assert.equal(destroyCount, 1);
});

test('disposing a PDF session cancels its active document load', async () => {
    let rejectDocument;
    let destroyCount = 0;
    const renderer = createPDFPageCropRenderer({
        loadFile: async () => Uint8Array.from([1, 2, 3, 4]),
        loadDocument: () => ({
            promise: new Promise((resolve, reject) => {
                void resolve;
                rejectDocument = reject;
            }),
            async destroy() {
                destroyCount += 1;
                const error = new Error('Loading task destroyed');
                error.name = 'AbortError';
                rejectDocument(error);
            },
        }),
    });
    const rendering = renderer.render(42, {
        pageIndex: 0,
        bbox: [100, 100, 500, 400],
    }, { createCanvas: createCanvasRecorder().createCanvas });
    await Promise.resolve();
    await Promise.resolve();
    await renderer.dispose(42);

    await assert.rejects(rendering, error => error.name === 'AbortError');
    assert.equal(destroyCount, 1);
});

test('rejects invalid locations and missing canvas rendering', async () => {
    const renderer = createPDFPageCropRenderer({
        loadFile: async () => Uint8Array.from([1, 2, 3, 4]),
        loadDocument: () => ({
            promise: Promise.resolve(createFakeDocument()),
            async destroy() {},
        }),
    });

    await assert.rejects(
        () => renderer.render(1, { pageIndex: 0, bbox: [0, 0, 0, 0] }, {
            createCanvas() { return {}; },
        }),
        /source location is unavailable/
    );
    await assert.rejects(
        () => renderer.render(1, {
            pageIndex: 0,
            bbox: [100, 100, 200, 200],
        }),
        /canvas factory is required/
    );
    await renderer.disposeAll();
});
