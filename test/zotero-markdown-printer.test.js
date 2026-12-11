import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createZoteroMarkdownPrinter,
    importZoteroHiddenBrowser,
} from '../src/platform/zotero-markdown-printer.js';

function createHarness({
    pickerResult = 'save',
    printError = null,
    browserPrintError = null,
    outlineError = null,
    printedBytes = new Uint8Array([1, 2, 3]),
} = {}) {
    const calls = [];
    const errors = [];
    const writes = [];
    const pageRefs = [{ num: 3, gen: 0 }, { num: 5, gen: 0 }];
    let cleanupCalls = 0;
    class FakeHiddenBrowser {
        constructor(options) {
            calls.push(['construct', options]);
            this.browsingContext = {
                print: async settings => {
                    calls.push(['print', settings]);
                    if (printError) throw printError;
                },
            };
        }

        async load(path) {
            calls.push(['load', path]);
            return true;
        }

        async waitForDocument() {
            calls.push(['waitForDocument']);
        }

        async print(options) {
            calls.push(['browserPrint', options]);
            if (browserPrintError) throw browserPrintError;
        }

        destroy() {
            calls.push(['destroy']);
        }
    }
    const printer = createZoteroMarkdownPrinter({
        writeTemporaryFile: async options => {
            calls.push(['writeTemporaryFile', options.name]);
            return {
                path: `/tmp/mktero/${options.name}`,
                cleanup: async () => {
                    cleanupCalls += 1;
                    calls.push(['cleanup', options.name]);
                },
            };
        },
        createFilePicker: () => ({
            modeSave: 1,
            returnCancel: 0,
            init: (...args) => calls.push(['picker.init', ...args]),
            show: async () => {
                calls.push(['picker.show']);
                return pickerResult === 'cancel' ? 0 : 1;
            },
            file: '/tmp/paper.pdf',
            appendFilter: (...args) => calls.push(['picker.filter', ...args]),
        }),
        ioUtils: {
            read: async (path, options) => {
                calls.push(['read', path, options]);
                return printedBytes;
            },
            write: async (path, data) => {
                calls.push(['write', path]);
                writes.push(data);
            },
        },
        createPrintSettings: ({ title }) => {
            calls.push(['settings', { title }]);
            return {
                printSilent: false,
                headerStrLeft: 'header: &title',
            };
        },
        inspectPDF: async bytes => {
            calls.push(['inspectPDF', bytes]);
            if (outlineError) throw outlineError;
            return pageRefs.map((ref, pageIndex) => ({
                pageIndex,
                ref,
                text: pageIndex ? 'Conclusion' : 'Introduction',
            }));
        },
        openPDFPreview: async bytes => {
            calls.push(['openPDFPreview', bytes]);
            return {
                pageCount: 2,
                renderPage() {},
                dispose: () => calls.push(['disposePreview']),
            };
        },
        locateOutline: (outline, pages) => {
            calls.push(['locateOutline', outline, pages.length]);
            return [
                { title: 'Introduction', level: 1, pageIndex: 0 },
                { title: 'Conclusion', level: 1, pageIndex: 1 },
            ];
        },
        addOutline: (bytes, options) => {
            calls.push(['addOutline', bytes, options]);
            return new Uint8Array([9, 9, 9]);
        },
        importHiddenBrowser: () => FakeHiddenBrowser,
        createID: () => 'print-123',
        translate: key => key,
        openFile: path => calls.push(['openFile', path]),
        logError: error => errors.push(error),
    });
    return {
        calls,
        cleanupCalls: () => cleanupCalls,
        errors,
        printer,
        writes,
    };
}

test('previews the bookmarked PDF before asking where to save those same bytes', async () => {
    const harness = createHarness();
    const preview = await harness.printer.openPreview({
        html: '<!doctype html><h1>Introduction</h1><h1>Conclusion</h1>',
        outline: [
            { text: 'Introduction', level: 1 },
            { text: 'Conclusion', level: 1 },
        ],
        ownerWindow: { id: 'main' },
    });
    assert.deepEqual(preview.outline, [
        { title: 'Introduction', level: 1, pageIndex: 0 },
        { title: 'Conclusion', level: 1, pageIndex: 1 },
    ]);
    assert.equal(preview.pageCount, 2);
    assert.equal(harness.cleanupCalls(), 1);
    assert.equal(harness.calls.some(([name]) => name.startsWith('picker.')), false);
    assert.equal(harness.calls.some(([name]) => name === 'browserPrint'), false);
    assert.deepEqual(harness.writes, []);

    const previewedBytes = harness.calls.find(([name]) => name === 'openPDFPreview')[1];
    assert.deepEqual(previewedBytes, new Uint8Array([9, 9, 9]));
    assert.deepEqual(await preview.savePDF(), {
        status: 'saved',
        path: '/tmp/paper.pdf',
        outlined: true,
        outlineCount: 2,
    });
    assert.deepEqual(harness.writes, [previewedBytes]);
    assert.equal(harness.calls.filter(([name]) => name === 'print').length, 1);

    assert.deepEqual(await preview.print(), { status: 'closed' });
    assert.equal(harness.calls.filter(([name]) => name === 'browserPrint').length, 1);
    assert.equal(harness.calls.filter(([name]) => name === 'picker.show').length, 1);
    await preview.dispose();
    assert.deepEqual(harness.calls.at(-1), ['disposePreview']);
});

test('opens the system print dialog without choosing a save path', async () => {
    const harness = createHarness();

    const result = await harness.printer.print({
        html: '<!doctype html><p>Paper</p>',
        title: 'A Printed Paper',
    });

    assert.deepEqual(result, { status: 'closed' });
    assert.equal(
        harness.calls.some(call => call[0].startsWith('picker.')),
        false
    );
    assert.deepEqual(harness.calls[0], [
        'writeTemporaryFile',
        'mktero-print-print-123.html',
    ]);
    assert.deepEqual(harness.calls[1], [
        'construct',
        { useHiddenFrame: false },
    ]);
    assert.deepEqual(harness.calls[2], [
        'load',
        '/tmp/mktero/mktero-print-print-123.html',
    ]);
    assert.deepEqual(harness.calls[3], ['waitForDocument']);
    assert.deepEqual(harness.calls[4], ['browserPrint', {
        overrideSettings: {
            docURL: '',
            headerStrLeft: '',
            headerStrCenter: '',
            headerStrRight: '',
            footerStrLeft: '',
            footerStrCenter: '',
            footerStrRight: '',
            printBGColors: true,
            printBGImages: true,
            title: 'A Printed Paper',
        },
    }]);
    assert.deepEqual(harness.calls[5], ['destroy']);
    assert.deepEqual(harness.calls[6], [
        'cleanup',
        'mktero-print-print-123.html',
    ]);
    assert.equal(harness.cleanupCalls(), 1);
    assert.equal(
        harness.calls.some(call => (
            call[0] === 'read'
            || call[0] === 'write'
            || call[0] === 'openFile'
        )),
        false
    );
    assert.deepEqual(harness.errors, []);
});

test('reads Gecko’s temporary PDF file and saves the bookmarked copy to the chosen destination', async () => {
    const harness = createHarness();

    const result = await harness.printer.savePDF({
        html: '<!doctype html><p>Paper</p>',
        title: 'A Printed Paper',
        outline: [
            { text: 'Introduction', level: 1 },
            { text: 'Conclusion', level: 1 },
        ],
        ownerWindow: { id: 'main' },
    });

    assert.deepEqual(result, {
        status: 'saved',
        path: '/tmp/paper.pdf',
        outlined: true,
        outlineCount: 2,
    });
    assert.deepEqual(harness.calls[0], [
        'picker.init',
        { id: 'main' },
        'viewer.savePDFDialogTitle',
        1,
    ]);
    assert.deepEqual(harness.calls[1], [
        'picker.filter',
        'viewer.savePDFFilter',
        '*.pdf',
    ]);
    assert.deepEqual(harness.calls[2], ['picker.show']);
    assert.deepEqual(harness.calls[3], [
        'writeTemporaryFile',
        'mktero-print-print-123.html',
    ]);
    assert.deepEqual(harness.calls[4], [
        'construct',
        { useHiddenFrame: false },
    ]);
    assert.deepEqual(harness.calls[5], [
        'load',
        '/tmp/mktero/mktero-print-print-123.html',
    ]);
    assert.deepEqual(harness.calls[6], ['waitForDocument']);
    assert.deepEqual(harness.calls[7], [
        'settings',
        {
            title: 'A Printed Paper',
        },
    ]);
    assert.deepEqual(harness.calls[8], ['print', {
        docURL: '',
        headerStrLeft: '',
        headerStrCenter: '',
        headerStrRight: '',
        footerStrLeft: '',
        footerStrCenter: '',
        footerStrRight: '',
        printBGColors: true,
        printBGImages: true,
        outputFormat: 2,
        outputDestination: 1,
        toFileName: '/tmp/mktero/mktero-print-print-123.html.pdf',
        printSilent: true,
        printSelectionOnly: false,
    }]);
    assert.deepEqual(harness.calls[9], [
        'read', '/tmp/mktero/mktero-print-print-123.html.pdf',
        { maxBytes: 256 * 1024 * 1024 + 1 },
    ]);
    assert.deepEqual(harness.calls[10], ['destroy']);
    assert.deepEqual(harness.calls[11], ['cleanup', 'mktero-print-print-123.html']);
    assert.equal(harness.calls[12][0], 'inspectPDF');
    assert.deepEqual(harness.calls[13], [
        'locateOutline',
        harness.calls[13][1],
        2,
    ]);
    assert.equal(harness.calls[14][0], 'addOutline');
    assert.deepEqual(harness.calls[14][2].pageRefs, [
        { num: 3, gen: 0 },
        { num: 5, gen: 0 },
    ]);
    assert.deepEqual(harness.calls.at(-2), ['write', '/tmp/paper.pdf']);
    assert.deepEqual(harness.writes, [new Uint8Array([9, 9, 9])]);
    assert.deepEqual(harness.calls.at(-1), ['openFile', '/tmp/paper.pdf']);
    assert.equal(harness.cleanupCalls(), 1);
    assert.deepEqual(harness.errors, []);
});

test('returns cancelled before creating a browser when the save dialog closes', async () => {
    const harness = createHarness({ pickerResult: 'cancel' });

    const result = await harness.printer.savePDF({
        html: '<!doctype html>',
        outline: [{ text: 'Introduction', level: 1 }],
    });

    assert.deepEqual(result, { status: 'cancelled' });
    assert.equal(
        harness.calls.some(call => call[0] === 'construct'),
        false
    );
    assert.equal(harness.cleanupCalls(), 0);
});

test('keeps a valid PDF and opens it when bookmark injection fails', async () => {
    const failure = new Error('Outline writer failed');
    const harness = createHarness({ outlineError: failure });

    const result = await harness.printer.savePDF({
        html: '<!doctype html>',
        title: 'Paper',
        outline: [{ text: 'Introduction', level: 1 }],
    });

    assert.deepEqual(result, {
        status: 'saved',
        path: '/tmp/paper.pdf',
        outlined: false,
        outlineCount: 0,
    });
    assert.deepEqual(harness.writes, [new Uint8Array([1, 2, 3])]);
    assert.equal(
        harness.calls.some(call => (
            call[0] === 'openFile' && call[1] === '/tmp/paper.pdf'
        )),
        true
    );
    assert.deepEqual(harness.errors, [failure]);
    assert.equal(harness.cleanupCalls(), 1);
});

test('does not write the destination when silent PDF printing fails', async () => {
    const failure = new Error('The print engine failed');
    const harness = createHarness({ printError: failure });

    await assert.rejects(
        harness.printer.savePDF({
            html: '<!doctype html>',
            title: 'Paper',
        }),
        failure
    );

    assert.equal(
        harness.calls.some(call => call[0] === 'write'),
        false
    );
    assert.equal(
        harness.calls.some(call => call[0] === 'openFile'),
        false
    );
    assert.equal(harness.cleanupCalls(), 1);
});

test('cleans up when the print engine produces an empty temporary PDF', async () => {
    const harness = createHarness({ printedBytes: new Uint8Array() });

    await assert.rejects(
        harness.printer.openPreview({ html: '<!doctype html>' }),
        /printed PDF is empty/u
    );

    assert.equal(harness.cleanupCalls(), 1);
    assert.equal(harness.calls.some(([name]) => name === 'openPDFPreview'), false);
    assert.deepEqual(harness.writes, []);
});

test('treats a silent print cancellation as neutral and cleans up', async () => {
    const cancellation = Object.assign(new Error('Printing was aborted'), {
        name: 'NS_ERROR_ABORT',
    });
    const harness = createHarness({ printError: cancellation });

    const result = await harness.printer.savePDF({
        html: '<!doctype html>',
    });

    assert.deepEqual(result, { status: 'cancelled' });
    assert.equal(harness.cleanupCalls(), 1);
});

test('treats a cancelled system print dialog as neutral', async () => {
    const cancellation = Object.assign(new Error('Printing was aborted'), {
        name: 'NS_ERROR_ABORT',
    });
    const harness = createHarness({ browserPrintError: cancellation });

    const result = await harness.printer.print({
        html: '<!doctype html>',
    });

    assert.deepEqual(result, { status: 'cancelled' });
    assert.equal(harness.cleanupCalls(), 1);
});

test('loads HiddenBrowser from the current ES module or the legacy JSM', () => {
    class CurrentHiddenBrowser {}
    class LegacyHiddenBrowser {}

    assert.equal(importZoteroHiddenBrowser({
        importESModule: () => ({ HiddenBrowser: CurrentHiddenBrowser }),
    }), CurrentHiddenBrowser);
    assert.equal(importZoteroHiddenBrowser({
        importESModule: () => {
            throw new Error('Missing module');
        },
        import: () => ({ HiddenBrowser: LegacyHiddenBrowser }),
    }), LegacyHiddenBrowser);
    assert.throws(
        () => importZoteroHiddenBrowser({}),
        /print support is unavailable/
    );
});
