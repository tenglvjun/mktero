import test from 'node:test';
import assert from 'node:assert/strict';
import {
    captureReaderPageCrop,
    createZoteroSourcePeekRenderer,
} from '../src/platform/zotero-source-peek.js';

function createCanvas(width, height) {
    const draws = [];
    return {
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
                    sh
                ) {
                    draws.push({ source, sx, sy, sw, sh });
                },
            };
        },
        toDataURL() {
            return `data:image/jpeg;base64,${this.width}x${this.height}`;
        },
    };
}

test('thumbnails an already rendered Zotero PDF page canvas', () => {
    const pageCanvas = createCanvas(400, 600);
    const zotero = {
        Reader: {
            _readers: [{
                itemID: 42,
                type: 'pdf',
                _internalReader: {
                    _primaryView: {
                        _iframeWindow: {
                            document: { createElement() { return createCanvas(); } },
                            PDFViewerApplication: {
                                pdfViewer: {
                                    getPageView(pageIndex) {
                                        assert.equal(pageIndex, 1);
                                        return { canvas: pageCanvas };
                                    },
                                },
                            },
                        },
                    },
                },
            }],
        },
    };

    const result = captureReaderPageCrop(
        zotero,
        42,
        { pageIndex: 1, bbox: [250, 250, 750, 750] },
        createCanvas
    );

    assert.equal(result.pageIndex, 1);
    assert.match(result.dataURL, /^data:image\/jpeg;base64,/);
});

test('falls back to the PDF.js crop renderer when no page canvas exists', async () => {
    const calls = [];
    const renderer = createZoteroSourcePeekRenderer({
        zotero: { Reader: { _readers: [] } },
        cropRenderer: {
            async render(itemID, location, options) {
                calls.push({ itemID, location, options });
                return { dataURL: 'data:image/jpeg;base64,ZmFsbGJhY2s=', pageIndex: 0 };
            },
        },
    });
    const location = { pageIndex: 0, bbox: [100, 100, 200, 200] };
    const result = await renderer.render(7, location, {
        createCanvas,
    });

    assert.equal(result.dataURL, 'data:image/jpeg;base64,ZmFsbGJhY2s=');
    assert.equal(calls[0].itemID, 7);
    assert.equal(calls[0].location, location);
});

test('uses PDF.js for a high-resolution source comparison page', async () => {
    const pageCanvas = createCanvas(1200, 1600);
    const calls = [];
    const zotero = {
        Reader: {
            _readers: [{
                itemID: 42,
                type: 'pdf',
                _internalReader: {
                    _primaryView: {
                        _iframeWindow: {
                            document: { createElement: () => createCanvas() },
                            PDFViewerApplication: {
                                pdfViewer: {
                                    getPageView: () => ({ canvas: pageCanvas }),
                                },
                            },
                        },
                    },
                },
            }],
        },
    };
    const renderer = createZoteroSourcePeekRenderer({
        zotero,
        cropRenderer: {
            async render(itemID, location, options) {
                calls.push({ itemID, location, options });
                return {
                    dataURL: 'data:image/jpeg;base64,aGlnaC1yZXM=',
                    pageIndex: location.pageIndex,
                };
            },
        },
    });
    const location = { pageIndex: 0, bbox: [100, 100, 400, 300] };

    await renderer.render(42, location, {
        createCanvas,
        maxWidth: 960,
        maxHeight: 1400,
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].itemID, 42);
    assert.equal(calls[0].location, location);
    assert.equal(calls[0].options.maxWidth, 960);
    assert.equal(calls[0].options.maxHeight, 1400);
});
