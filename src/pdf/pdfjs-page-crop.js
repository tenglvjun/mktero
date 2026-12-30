import {
    adoptPDFJSWindowGlobals,
    createMkteroCanvasFactory,
    MkteroFilterFactory,
} from './pdfjs-bootstrap-environment.js';
import {
    getDocument,
    GlobalWorkerOptions,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
    isValidSourceLocation,
} from '../core/markdown-source-map.js';
import { MAX_SOURCE_PAGES } from '../core/source-peek.js';

const MAX_PDF_BYTES = 256 * 1024 * 1024;
const MAX_CANVAS_EDGE = 2048;
const MIN_RENDER_SCALE = 1;
const MAX_RENDER_SCALE = 2.5;
const PAGE_THUMBNAIL_MAX_WIDTH = 160;
const PAGE_THUMBNAIL_MAX_HEIGHT = 220;
const PAGE_THUMBNAIL_RENDER_SCALE = 2;
const JPEG_QUALITY = 0.82;

export function createPDFPageCropRenderer({
    loadFile,
    loadDocument = getDocument,
    workerSrc = '',
    cMapUrl = '',
    standardFontDataUrl = '',
    wasmUrl = '',
} = {}) {
    if (typeof loadFile !== 'function') {
        throw new TypeError('A PDF file loader is required');
    }
    if (workerSrc) GlobalWorkerOptions.workerSrc = workerSrc;

    const sessions = new Map();
    const destroyedTasks = new WeakSet();
    let active = true;

    const destroyLoadingTask = loadingTask => {
        if (!loadingTask || destroyedTasks.has(loadingTask)) {
            return Promise.resolve();
        }
        destroyedTasks.add(loadingTask);
        try {
            return Promise.resolve(loadingTask.destroy?.());
        }
        catch (error) {
            return Promise.reject(error);
        }
    };

    const destroySession = async session => {
        session.pages?.clear?.();
        await destroyLoadingTask(session.loadingTask).catch(() => {});
        try {
            await session.document?.destroy?.();
        }
        catch {
            // Keep shutdown non-fatal when PDF.js has already torn down.
        }
    };

    return {
        async render(itemID, location, {
            createCanvas,
            ownerDocument = null,
            signal,
            maxWidth = PAGE_THUMBNAIL_MAX_WIDTH,
            maxHeight = PAGE_THUMBNAIL_MAX_HEIGHT,
        } = {}) {
            if (!active) throw unavailableError();
            throwIfAborted(signal);
            if (!isValidSourceLocation(location)) {
                throw new Error('PDF source location is unavailable');
            }
            if (typeof createCanvas !== 'function') {
                throw new TypeError('A canvas factory is required');
            }

            adoptPDFJSWindowGlobals(
                ownerDocument?.defaultView
                    || globalThis.Zotero?.getMainWindow?.()
            );
            const session = await ensureSession(itemID, {
                createCanvas,
                ownerDocument,
            });
            if (!active) throw unavailableError();
            throwIfAborted(signal);
            const pageNumber = location.pageIndex + 1;
            if (pageNumber < 1 || pageNumber > session.document.numPages) {
                throw new Error('PDF page is unavailable');
            }

            const page = await session.document.getPage(pageNumber);
            throwIfAborted(signal);
            try {
                const outputBounds = normalizedOutputBounds(maxWidth, maxHeight);
                const viewport = page.getViewport({ scale: 1 });
                const scale = pageThumbnailScale(viewport, outputBounds);
                const pageCanvas = await renderPageCanvas(
                    session,
                    page,
                    location.pageIndex,
                    scale,
                    createCanvas,
                    signal
                );
                return {
                    dataURL: encodePageThumbnailDataURL(
                        pageCanvas,
                        createCanvas,
                        outputBounds
                    ),
                    pageIndex: location.pageIndex,
                    pageCount: session.document.numPages,
                    width: viewport.width,
                    height: viewport.height,
                };
            }
            finally {
                page.cleanup?.();
            }
        },
        async dispose(itemID) {
            const session = sessions.get(itemID);
            if (!session) return;
            sessions.delete(itemID);
            await releaseSession(session);
        },
        async disposeAll() {
            active = false;
            const pending = [...sessions.values()];
            sessions.clear();
            await Promise.allSettled(pending.map(releaseSession));
        },
    };

    async function ensureSession(itemID, { createCanvas, ownerDocument }) {
        const existing = sessions.get(itemID);
        if (existing?.ready) return existing.ready;
        if (existing?.loading) {
            const ready = await existing.loading;
            if (existing.disposed) throw unavailableError();
            return ready;
        }

        const session = {
            loading: null,
            loadingTask: null,
            ready: null,
            disposed: false,
        };
        const loading = loadSession(itemID, {
            createCanvas,
            ownerDocument,
            session,
        });
        session.loading = loading;
        sessions.set(itemID, session);
        try {
            const ready = await loading;
            if (session.disposed) throw unavailableError();
            if (sessions.get(itemID) === session) {
                session.ready = ready;
            }
            return ready;
        }
        catch (error) {
            if (sessions.get(itemID) === session) {
                sessions.delete(itemID);
            }
            throw error;
        }
    }

    async function releaseSession(session) {
        session.disposed = true;
        if (session.ready) {
            await destroySession(session.ready);
            return;
        }
        if (session.loadingTask) {
            await destroyLoadingTask(session.loadingTask).catch(() => {});
        }
        try {
            await destroySession(await session.loading);
        }
        catch {
            // Ignore a load that failed or was aborted.
        }
    }

    async function loadSession(itemID, { createCanvas, ownerDocument, session }) {
        const fileData = await loadFile(itemID);
        if (session.disposed) throw unavailableError();
        validatePDFData(fileData);
        const pdfData = Uint8Array.from(fileData);
        const loadingTask = loadDocument({
            data: pdfData,
            ownerDocument: ownerDocument || undefined,
            CanvasFactory: createMkteroCanvasFactory(createCanvas),
            FilterFactory: MkteroFilterFactory,
            cMapUrl: cMapUrl || undefined,
            cMapPacked: true,
            standardFontDataUrl: standardFontDataUrl || undefined,
            wasmUrl: wasmUrl || undefined,
            useWorkerFetch: false,
            isOffscreenCanvasSupported: false,
            isImageDecoderSupported: false,
            useWasm: Boolean(wasmUrl),
            verbosity: 0,
        });
        if (!loadingTask || typeof loadingTask !== 'object') {
            throw new Error('PDF.js loading task is unavailable');
        }
        session.loadingTask = loadingTask;
        if (session.disposed) {
            await destroyLoadingTask(loadingTask).catch(() => {});
            throw unavailableError();
        }
        try {
            const document = await loadingTask.promise;
            if (!Number.isSafeInteger(document.numPages)
                || document.numPages < 1
                || document.numPages > MAX_SOURCE_PAGES) {
                throw new Error('PDF page count exceeds the index limit');
            }
            return {
                loadingTask,
                document,
                pages: new Map(),
            };
        }
        catch (error) {
            await destroyLoadingTask(loadingTask).catch(() => {});
            throw error;
        }
    }
}

async function renderPageCanvas(
    session,
    page,
    pageIndex,
    scale,
    createCanvas,
    signal
) {
    const cached = session.pages.get(pageIndex);
    if (cached && Math.abs(cached.scale - scale) < 0.05) {
        return cached.canvas;
    }

    const viewport = page.getViewport({ scale });
    const width = Math.max(1, Math.ceil(viewport.width));
    const height = Math.max(1, Math.ceil(viewport.height));
    if (Math.max(width, height) > MAX_CANVAS_EDGE) {
        throw new Error('PDF page render exceeds the safety limit');
    }
    const canvas = createCanvas(width, height);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext?.('2d');
    if (!context) throw new Error('PDF canvas context is unavailable');
    const renderTask = page.render({
        canvas,
        canvasContext: context,
        viewport,
        intent: 'print',
        annotationMode: 0,
    });
    const cancelRender = () => renderTask.cancel?.();
    signal?.addEventListener?.('abort', cancelRender, { once: true });
    try {
        throwIfAborted(signal);
        await renderTask.promise;
        throwIfAborted(signal);
    }
    finally {
        signal?.removeEventListener?.('abort', cancelRender);
    }
    session.pages.set(pageIndex, { canvas, scale });
    if (session.pages.size > 3) {
        const oldest = session.pages.keys().next().value;
        if (oldest !== pageIndex) session.pages.delete(oldest);
    }
    return canvas;
}

function pageThumbnailScale(
    viewport,
    { maxWidth, maxHeight } = normalizedOutputBounds()
) {
    const pageWidth = Number(viewport?.width);
    const pageHeight = Number(viewport?.height);
    if (!Number.isFinite(pageWidth)
        || pageWidth <= 0
        || !Number.isFinite(pageHeight)
        || pageHeight <= 0) {
        throw new Error('PDF page geometry is unavailable');
    }
    let scale = Math.min(
        maxWidth * PAGE_THUMBNAIL_RENDER_SCALE / pageWidth,
        maxHeight * PAGE_THUMBNAIL_RENDER_SCALE / pageHeight,
        MAX_RENDER_SCALE
    );
    scale = Math.max(MIN_RENDER_SCALE, scale);
    const edge = Math.max(pageWidth, pageHeight) * scale;
    if (edge > MAX_CANVAS_EDGE) scale *= MAX_CANVAS_EDGE / edge;
    return scale;
}

export function encodePageThumbnailDataURL(
    pageCanvas,
    createCanvas,
    { maxWidth, maxHeight } = normalizedOutputBounds()
) {
    const sourceWidth = Number(pageCanvas?.width);
    const sourceHeight = Number(pageCanvas?.height);
    if (!Number.isFinite(sourceWidth)
        || sourceWidth <= 0
        || !Number.isFinite(sourceHeight)
        || sourceHeight <= 0) {
        throw new Error('PDF page thumbnail is unavailable');
    }
    const scale = Math.min(
        maxWidth / sourceWidth,
        maxHeight / sourceHeight,
        1
    );
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    const thumbnail = createCanvas(width, height);
    thumbnail.width = width;
    thumbnail.height = height;
    const context = thumbnail.getContext?.('2d');
    if (!context?.drawImage) {
        throw new Error('Canvas rendering is unavailable');
    }
    context.drawImage(
        pageCanvas,
        0,
        0,
        sourceWidth,
        sourceHeight,
        0,
        0,
        width,
        height
    );
    const dataURL = thumbnail.toDataURL?.('image/jpeg', JPEG_QUALITY)
        || thumbnail.toDataURL?.('image/png');
    if (typeof dataURL !== 'string' || !dataURL.startsWith('data:image/')) {
        throw new Error('PDF page thumbnail encoding is unavailable');
    }
    return dataURL;
}

function normalizedOutputBounds(
    maxWidth = PAGE_THUMBNAIL_MAX_WIDTH,
    maxHeight = PAGE_THUMBNAIL_MAX_HEIGHT
) {
    const width = Number(maxWidth);
    const height = Number(maxHeight);
    return {
        maxWidth: Number.isFinite(width)
            ? Math.max(1, Math.min(MAX_CANVAS_EDGE, Math.floor(width)))
            : PAGE_THUMBNAIL_MAX_WIDTH,
        maxHeight: Number.isFinite(height)
            ? Math.max(1, Math.min(MAX_CANVAS_EDGE, Math.floor(height)))
            : PAGE_THUMBNAIL_MAX_HEIGHT,
    };
}

function validatePDFData(fileData) {
    if (!ArrayBuffer.isView(fileData)
        || fileData.BYTES_PER_ELEMENT !== 1
        || fileData.length !== fileData.byteLength
        || !fileData.length
        || fileData.length > MAX_PDF_BYTES) {
        throw new TypeError('PDF data is unavailable or exceeds the safety limit');
    }
}

function throwIfAborted(signal) {
    if (!signal?.aborted) return;
    if (signal.reason) throw signal.reason;
    const error = new Error('The operation was aborted');
    error.name = 'AbortError';
    throw error;
}

function unavailableError() {
    const error = new Error('PDF source peek renderer is unavailable');
    error.code = 'MKTERO_SOURCE_PEEK_UNAVAILABLE';
    return error;
}
