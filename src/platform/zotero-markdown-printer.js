import { translateEnglish } from '../i18n/localization.js';
import { createMarkdownExportDirectoryName } from '../markdown/markdown-export.js';
import {
    addPDFOutline,
    locatePrintOutline,
} from '../pdf/pdf-print-outline.js';

const PRINT_DOCUMENT_TIMEOUT = 30_000;
const MAX_PRINT_PDF_BYTES = 256 * 1024 * 1024;
const PRINT_OVERRIDE_SETTINGS = Object.freeze({
    docURL: '',
    headerStrLeft: '',
    headerStrCenter: '',
    headerStrRight: '',
    footerStrLeft: '',
    footerStrCenter: '',
    footerStrRight: '',
    printBGColors: true,
    printBGImages: true,
});

export function createZoteroMarkdownPrinter({
    writeTemporaryFile,
    createFilePicker,
    ioUtils,
    createPrintSettings,
    inspectPDF,
    openPDFPreview,
    addOutline = addPDFOutline,
    locateOutline = locatePrintOutline,
    importHiddenBrowser = importZoteroHiddenBrowser,
    printSettingsConstants = globalThis.Components?.interfaces.nsIPrintSettings,
    createID = createPrintID,
    translate = translateEnglish,
    openFile = () => {},
    logError = () => {},
} = {}) {
    if (typeof writeTemporaryFile !== 'function') {
        throw new TypeError('A temporary file writer is required');
    }
    if (typeof createFilePicker !== 'function') {
        throw new TypeError('A Zotero file picker factory is required');
    }
    if (typeof ioUtils?.read !== 'function' || typeof ioUtils?.write !== 'function') {
        throw new TypeError('Zotero binary file I/O is required');
    }
    if (typeof createPrintSettings !== 'function') {
        throw new TypeError('A Zotero PDF print settings factory is required');
    }
    if (typeof inspectPDF !== 'function') {
        throw new TypeError('A PDF text inspector is required');
    }
    if (typeof addOutline !== 'function') {
        throw new TypeError('A PDF outline writer is required');
    }
    if (typeof locateOutline !== 'function') {
        throw new TypeError('A PDF outline locator is required');
    }
    if (typeof importHiddenBrowser !== 'function') {
        throw new TypeError('A Zotero hidden browser loader is required');
    }
    if (typeof createID !== 'function') {
        throw new TypeError('A print ID factory is required');
    }
    const pickDestination = (title, ownerWindow) => pickSavePDFPath({
        createFilePicker, translate, ownerWindow, title,
    });

    async function withPrintDocument(html, signal, run) {
        validatePrintHTML(html);
        if (signal?.aborted) return null;
        const printID = normalizePrintID(createID());
        let temporaryHTML = null;
        let browser = null;
        try {
            temporaryHTML = await writeTemporaryFile({
                name: `mktero-print-${printID}.html`,
                data: new TextEncoder().encode(html),
            });
            if (!temporaryHTML?.path || typeof temporaryHTML.cleanup !== 'function') {
                throw new Error('The temporary print document is unavailable');
            }
            if (signal?.aborted) return null;
            const HiddenBrowser = importHiddenBrowser();
            if (typeof HiddenBrowser !== 'function') {
                throw new Error('Zotero print support is unavailable');
            }
            browser = new HiddenBrowser({ useHiddenFrame: false });
            if (!await browser.load(temporaryHTML.path)) {
                throw new Error('The print document could not be loaded');
            }
            if (signal?.aborted) return null;
            await waitForPrintDocument(browser, logError);
            if (signal?.aborted) return null;
            return await run(browser, temporaryHTML.path);
        }
        catch (error) {
            if (signal?.aborted) return null;
            throw error;
        }
        finally {
            try {
                browser?.destroy?.();
            }
            catch (error) {
                logError(error);
            }
            await cleanupTemporary(temporaryHTML, logError);
        }
    }

    async function print({ html, title = '', signal } = {}) {
        const result = await withPrintDocument(html, signal, async browser => {
            if (typeof browser.print !== 'function') {
                throw new Error('Zotero print support is unavailable');
            }
            try {
                await browser.print({
                    overrideSettings: {
                        ...PRINT_OVERRIDE_SETTINGS,
                        title: String(title || '').trim(),
                    },
                });
            }
            catch (error) {
                if (isPrintCancellation(error)) return null;
                throw error;
            }
            return { status: 'closed' };
        });
        return result || { status: 'cancelled' };
    }

    async function renderPDF({ html, title = '', outline = [], signal }) {
        const printTitle = String(title || '').trim();
        const printed = await withPrintDocument(html, signal, async (browser, htmlPath) => {
            const context = browser.browsingContext;
            if (typeof context?.print !== 'function') {
                throw new Error('Zotero PDF printing is unavailable');
            }
            const pdfPath = `${htmlPath}.pdf`;
            const settings = createPrintSettings({ title: printTitle });
            Object.assign(settings, PRINT_OVERRIDE_SETTINGS, {
                printSilent: true,
                printSelectionOnly: false,
                outputFormat: printSettingsConstants?.kOutputFormatPDF ?? 2,
                outputDestination: printSettingsConstants?.kOutputDestinationFile ?? 1,
                toFileName: pdfPath,
            });
            try {
                await context.print(settings);
            }
            catch (error) {
                if (isPrintCancellation(error)) return null;
                throw error;
            }
            if (signal?.aborted) return null;
            const bytes = await ioUtils.read(pdfPath, { maxBytes: MAX_PRINT_PDF_BYTES + 1 });
            if (!bytes.length) throw new Error('The printed PDF is empty');
            if (bytes.length > MAX_PRINT_PDF_BYTES) throw new Error('The printed PDF is too large');
            return bytes;
        });
        if (!printed || signal?.aborted) return null;
        let pdfBytes = printed;
        let bookmarks = [];
        if (Array.isArray(outline) && outline.length) {
            try {
                const pages = await inspectPDF(pdfBytes, { signal });
                if (signal?.aborted) return null;
                const located = locateOutline(outline, pages);
                if (located.length) {
                    pdfBytes = addOutline(pdfBytes, {
                        title: printTitle,
                        outline: located,
                        pageRefs: pages.map(page => page?.ref),
                    });
                    bookmarks = located;
                }
            }
            catch (error) {
                if (signal?.aborted) return null;
                logError(error);
            }
        }
        return { pdfBytes, bookmarks };
    }

    async function saveRenderedPDF(destination, { pdfBytes, bookmarks }) {
        await ioUtils.write(destination, pdfBytes);
        try {
            await openFile(destination);
        }
        catch (error) {
            logError(error);
        }
        return {
            status: 'saved',
            path: destination,
            outlined: bookmarks.length > 0,
            outlineCount: bookmarks.length,
        };
    }

    return {
        print,
        async openPreview(request = {}) {
            if (typeof openPDFPreview !== 'function') {
                throw new Error('The PDF preview is unavailable');
            }
            const { ownerWindow, title, signal, outline } = request;
            const output = await renderPDF(request);
            if (!output || signal?.aborted) return { status: 'cancelled' };
            const preview = await openPDFPreview(output.pdfBytes, {
                ownerDocument: ownerWindow?.document,
                signal,
            });
            if (signal?.aborted) {
                await preview.dispose();
                return { status: 'cancelled' };
            }
            let closed = false;
            return {
                pageCount: preview.pageCount,
                renderPage: preview.renderPage,
                outline: output.bookmarks,
                outlineFailed: Boolean(outline?.length && !output.bookmarks.length),
                async savePDF() {
                    if (closed || signal?.aborted) return { status: 'cancelled' };
                    const destination = await pickDestination(title, ownerWindow);
                    if (!destination || closed || signal?.aborted) {
                        return { status: 'cancelled' };
                    }
                    return saveRenderedPDF(destination, output);
                },
                print: () => closed ? { status: 'cancelled' } : print(request),
                async dispose() {
                    if (closed) return;
                    closed = true;
                    await preview.dispose();
                },
            };
        },
        async savePDF(request = {}) {
            validatePrintHTML(request.html);
            const { ownerWindow, title } = request;
            const destination = await pickDestination(title, ownerWindow);
            if (!destination) return { status: 'cancelled' };
            const output = await renderPDF(request);
            return output
                ? saveRenderedPDF(destination, output)
                : { status: 'cancelled' };
        },
    };
}

export function importZoteroHiddenBrowser(chromeUtils = globalThis.ChromeUtils) {
    if (typeof chromeUtils?.importESModule === 'function') {
        try {
            const module = chromeUtils.importESModule(
                'chrome://zotero/content/HiddenBrowser.mjs'
            );
            if (typeof module?.HiddenBrowser === 'function') {
                return module.HiddenBrowser;
            }
        }
        catch {
            // Zotero 7 builds may expose only the legacy JSM below.
        }
    }
    if (typeof chromeUtils?.import === 'function') {
        try {
            const module = chromeUtils.import(
                'chrome://zotero/content/HiddenBrowser.jsm'
            );
            if (typeof module?.HiddenBrowser === 'function') {
                return module.HiddenBrowser;
            }
        }
        catch {
            // The caller reports the unavailable print path.
        }
    }
    throw new Error('Zotero print support is unavailable');
}

async function pickSavePDFPath({
    createFilePicker,
    translate,
    ownerWindow,
    title,
}) {
    const picker = createFilePicker();
    if (!picker?.init || typeof picker.show !== 'function'
        || picker.modeSave == null) {
        throw new Error(translate('viewer.savePDFFailed'));
    }
    picker.init(
        ownerWindow,
        translate('viewer.savePDFDialogTitle'),
        picker.modeSave
    );
    const stem = createMarkdownExportDirectoryName(
        title,
        translate('viewer.savePDFDefaultFileName')
    );
    picker.defaultString = `${stem}.pdf`;
    picker.appendFilter?.(translate('viewer.savePDFFilter'), '*.pdf');
    const result = await picker.show();
    if (result === picker.returnCancel) return null;
    let filePath = String(picker.file || '');
    if (!filePath) throw new Error(translate('viewer.savePDFFailed'));
    if (!/\.pdf$/iu.test(filePath)) filePath += '.pdf';
    return filePath;
}

async function waitForPrintDocument(browser, logError) {
    if (typeof browser?.waitForDocument !== 'function') return;
    let timer = null;
    try {
        await Promise.race([
            browser.waitForDocument(),
            new Promise((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error('The print document never completed')),
                    PRINT_DOCUMENT_TIMEOUT
                );
            }),
        ]);
    }
    catch (error) {
        logError(error);
    }
    finally {
        if (timer !== null) clearTimeout(timer);
    }
}

function validatePrintHTML(html) {
    if (typeof html !== 'string' || !html) {
        throw new TypeError('A print document is required');
    }
}

async function cleanupTemporary(temporary, logError) {
    try {
        await temporary?.cleanup?.();
    }
    catch (error) {
        logError(error);
    }
}

function normalizePrintID(value) {
    const id = String(value || '')
        .replace(/[^A-Za-z0-9-]+/g, '')
        .slice(0, 80);
    return id || 'document';
}

function createPrintID() {
    return globalThis.crypto?.randomUUID?.()
        || String(Date.now()) + '-' + Math.random().toString(36).slice(2);
}

function isPrintCancellation(error) {
    const text = `${error?.name || ''} ${error?.message || error || ''}`;
    return /NS_ERROR_ABORT|NS_ERROR_NOT_AVAILABLE|aborted|cancelled|canceled/i
        .test(text);
}
