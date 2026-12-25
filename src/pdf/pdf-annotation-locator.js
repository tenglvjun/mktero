import {
    createAbbreviationFoldedPdfAnnotationTextIndex,
    createDehyphenatedPdfAnnotationTextIndex,
    createHyphenFoldedPdfAnnotationTextIndex,
    createHyphenPreservingPdfAnnotationTextIndex,
    createPdfAnnotationTextIndex,
    normalizePdfAnnotationText,
} from '../markdown/pdf-annotation-text.js';
import { createPDFCaptionExclusions } from './pdf-caption-evidence.js';
import { textItemSpacingMetrics } from './pdf-text-geometry.js';
import { createNormalizedTextIndex, findTextOccurrences } from '../markdown/text-normalization.js';
import { equationTags } from '../markdown/math-source.js';
import {
    createPDFPageBodyViews,
    createPDFPageReadingViews,
    originalPDFBodyRanges,
} from './pdf-page-chrome.js';
import {
    createMathCompactTextIndex,
    findMathCompactOccurrences,
    hasMathMarkup,
    mathCompactText,
} from '../markdown/math-compact-text.js';
import {
    isPageNumberLine,
    isPublisherWatermarkLine,
} from '../markdown/publisher-copyright.js';
import { isValidNormalizedSourceBBox } from '../core/markdown-source-map.js';
import { sha256Hex } from '../core/sha256.js';
import {
    foldPDFRadicals,
    leadingCodePoints,
    MAX_PDF_ANNOTATION_TEXT_QUOTE_CONTEXT_CODE_POINTS,
    normalizePDFAnnotationTextQuote,
    normalizePDFSearchText,
    trailingCodePoints,
} from '../core/pdf-annotation.js';

const MAX_MATCHES = 10_000;
const MIN_GLYPH_FALLBACK_TEXT_LENGTH = 32;
const MIN_TEXT_QUOTE_CONTEXT_MATCH_LENGTH = 12;
const MIN_PROSE_FRAGMENT_LENGTH = 12;
const MAX_MISENCODED_CITATION_GAP = 32;
const MIN_PAGE_BREAK_MATCH_LENGTH = 24;
const MIN_PAGE_BREAK_PART_LENGTH = 12;
const PAGE_BREAK_ANCHOR_LENGTH = 12;
// The journal watermark sits in the last stretch of the page, so a part that
// stopped there marks a page break rather than a mismatch. Watermarks the
// line recognizer identifies are exempt from this bound, so a long download
// stamp no longer hides the continuation on the next page.
const PAGE_BREAK_CHROME_WINDOW = 240;
const MAX_PAGE_BREAK_PAGE_DISTANCE = 3;
const MAX_PAGE_BREAK_STARTS = 16;
const MIN_DIFF_MATCH_LENGTH = 48;
const MAX_DIFF_MATCH_LENGTH = 2_000;
const DIFF_ANCHOR_LENGTH = 24;
const MAX_DIFF_EDIT_RATIO = 0.06;
const MAX_DIFF_EDITS = 16;
const MAX_DIFF_CANDIDATES = 200;
const MAX_DIFF_LONG_CANDIDATES = 8;
const DIFF_LONG_TEXT_LENGTH = 400;
const MISENCODED_PLUS_MINUS = /§(?=\d)/gu;
const PLUS_MINUS_NUMBER = /±(?=\d)/u;
const MISENCODED_MAPSTO = /\s*7\s*→/gu;
const MAPSTO_TEXT = /↦/u;
const HAN_PAIR = /\p{Script=Han} ?\p{Script=Han}/u;
const HAN_SPACING = /(?<=\p{Script=Han}) (?=\p{Script=Han})/gu;
const RELATION_AT_EDGE = /^[=<>≤≥≠]|[=<>≤≥≠]$/u;
const RELATION_SPACING = /(?<=[=<>≤≥≠]) | (?=[=<>≤≥≠])/gu;
const SMALL_CAPS_WORD = /\b(?=[A-Za-z]{5,}\b)[A-Za-z]*[A-Z]{2}/u;
const NONSPACE_CONTROL = /[\x00-\x08\x0e-\x1f]/u;

export class PDFAnnotationLocator {
    constructor({
        engine,
        cache = null,
        createAbortController = defaultCreateAbortController,
        createSourceHash,
        loadFile = null,
        measureText = defaultMeasureText,
        readerLocator = null,
        onError = () => {},
    }) {
        if (!engine?.extract) {
            throw new TypeError('A PDF text extraction engine is required');
        }
        if (typeof createSourceHash !== 'function') {
            throw new TypeError('A PDF source hash function is required');
        }
        if (typeof createAbortController !== 'function') {
            throw new TypeError('An AbortController provider is required');
        }
        this.engine = engine;
        this.cache = cache;
        this.createAbortController = createAbortController;
        this.createSourceHash = createSourceHash;
        this.loadFile = loadFile;
        this.measureText = measureText;
        this.readerLocator = readerLocator;
        this.onError = onError;
        this.items = new Map();
        this.inFlight = new Map();
        this.active = true;
    }

    async prepare(itemID, { fileData, signal } = {}) {
        this.#requireActive();
        throwIfAborted(signal);
        validateItemID(itemID);
        const sourceHash = await this.createSourceHash(fileData);
        this.#requireActive();
        throwIfAborted(signal);
        validateSourceHash(sourceHash);
        const cacheKey = await createPDFTextIndexCacheKey(
            sourceHash,
            this.engine.profile || 'pdf-text-index-v1'
        );
        this.#requireActive();
        throwIfAborted(signal);
        const current = this.items.get(itemID);
        if (current?.cacheKey === cacheKey && current.index) {
            return current.index;
        }
        this.items.set(itemID, { sourceHash, cacheKey, index: null });
        let task = this.inFlight.get(cacheKey);
        if (!task || task.controller.signal.aborted) {
            task = this.#createIndexTask(cacheKey, fileData);
            this.inFlight.set(cacheKey, task);
        }
        const index = await this.#consumeIndexTask(task, signal);
        if (!this.active) throw disposedError();
        if (this.items.get(itemID)?.cacheKey === cacheKey) {
            this.items.set(itemID, { sourceHash, cacheKey, index });
        }
        return index;
    }

    // The text index of a PDF by its bytes alone, for a reader that has no
    // item (the MinerU document pipeline). It shares the cache and the
    // in-flight work of prepare(), so a conversion and the annotation index
    // of the same PDF parse it once.
    async indexFileData(fileData, { signal } = {}) {
        this.#requireActive();
        throwIfAborted(signal);
        const sourceHash = await this.createSourceHash(fileData);
        this.#requireActive();
        throwIfAborted(signal);
        validateSourceHash(sourceHash);
        const cacheKey = await createPDFTextIndexCacheKey(
            sourceHash,
            this.engine.profile || 'pdf-text-index-v1'
        );
        this.#requireActive();
        throwIfAborted(signal);
        let task = this.inFlight.get(cacheKey);
        if (!task || task.controller.signal.aborted) {
            task = this.#createIndexTask(cacheKey, fileData);
            this.inFlight.set(cacheKey, task);
        }
        const index = await this.#consumeIndexTask(task, signal);
        if (!this.active) throw disposedError();
        return index;
    }

    async locate(itemID, text, options = {}) {
        this.#requireActive();
        throwIfAborted(options.signal);
        validateItemID(itemID);
        let offlineError = null;
        let entry = this.items.get(itemID);
        if (!entry?.index && typeof this.loadFile === 'function') {
            try {
                const fileData = await this.loadFile(itemID);
                throwIfAborted(options.signal);
                await this.prepare(itemID, {
                    fileData,
                    signal: options.signal,
                });
                entry = this.items.get(itemID);
            }
            catch (error) {
                offlineError = normalizeOfflineIndexError(error);
            }
        }
        // The Reader can only search one page for a whole query. A failed
        // mapped selection must not resolve to a different copy elsewhere.
        if (options.pdfPageSelection) {
            throwIfAborted(options.signal);
            if (offlineError) throw offlineError;
            if (!entry?.index) return null;
            const { sourceHash, parts } = options.pdfPageSelection;
            if (sourceHash && sourceHash !== entry.sourceHash) throw notFoundError();
            return locateMappedSelection(entry.index, text, parts, options.textQuote, this.measureText);
        }
        if (entry?.index) {
            throwIfAborted(options.signal);
            try {
                return locateInIndex(entry.index, text, {
                    pdfPageIndexHint: options.pdfPageIndexHint,
                    pdfRegion: options.pdfRegion,
                    textQuote: options.textQuote,
                    pdfCaptionEvidence: options.pdfCaptionEvidence?.sourceHash === entry.sourceHash
                        ? options.pdfCaptionEvidence : null,
                    sourceHash: entry.sourceHash,
                    measureText: this.measureText,
                });
            }
            catch (error) {
                if (error?.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
                    || typeof this.readerLocator !== 'function') {
                    throw error;
                }
                offlineError = normalizeOfflineIndexError(error);
            }
        }
        if (typeof this.readerLocator === 'function') {
            const located = await this.readerLocator(itemID, text, options);
            throwIfAborted(options.signal);
            if (located) return { ...located, text: String(text || '') };
        }
        if (offlineError) throw offlineError;
        return null;
    }

    async locateTextQuote(itemID, text, options = {}) {
        this.#requireActive();
        throwIfAborted(options.signal);
        validateItemID(itemID);
        const sourceOffset = parseSortIndexSourceOffset(
            options.sortIndex,
            options.pdfPageIndexHint
        );
        if (sourceOffset === null) return null;
        let entry = this.items.get(itemID);
        if (!entry?.index && typeof this.loadFile === 'function') {
            try {
                const fileData = await this.loadFile(itemID);
                throwIfAborted(options.signal);
                await this.prepare(itemID, {
                    fileData,
                    signal: options.signal,
                });
                entry = this.items.get(itemID);
            }
            catch (error) {
                this.#reportError(error);
                return null;
            }
        }
        if (!entry?.index) return null;
        throwIfAborted(options.signal);
        return locateTextQuoteInIndex(entry.index, text, {
            pdfPageIndexHint: options.pdfPageIndexHint,
            sourceOffset,
            candidateQuotes: options.candidateQuotes,
        });
    }

    dispose() {
        if (!this.active) return;
        this.active = false;
        this.items.clear();
        for (const task of this.inFlight.values()) {
            task.controller.abort(disposedError());
        }
        this.inFlight.clear();
        this.engine.dispose?.();
    }

    #requireActive() {
        if (!this.active) throw disposedError();
    }

    #createIndexTask(cacheKey, fileData) {
        const controller = this.createAbortController();
        if (!controller?.signal || typeof controller.abort !== 'function') {
            throw new Error('AbortController is unavailable for PDF indexing');
        }
        const task = {
            controller,
            consumers: new Set(),
            promise: null,
            settled: false,
        };
        task.promise = this.#readOrCreateIndex(
            cacheKey,
            fileData,
            controller.signal
        ).finally(() => {
            task.settled = true;
            if (this.inFlight.get(cacheKey) === task) {
                this.inFlight.delete(cacheKey);
            }
        });
        return task;
    }

    async #consumeIndexTask(task, signal) {
        throwIfAborted(signal);
        const consumer = Symbol('pdf-index-consumer');
        task.consumers.add(consumer);
        let abort = null;
        let abortPromise = null;
        if (typeof signal?.addEventListener === 'function') {
            abortPromise = new Promise((_resolve, reject) => {
                abort = () => reject(abortReason(signal));
                signal.addEventListener('abort', abort, { once: true });
                if (signal.aborted) abort();
            });
        }
        try {
            const index = await (abortPromise
                ? Promise.race([task.promise, abortPromise])
                : task.promise);
            throwIfAborted(signal);
            return index;
        }
        finally {
            signal?.removeEventListener?.('abort', abort);
            task.consumers.delete(consumer);
            if (!task.settled && !task.consumers.size) {
                task.controller.abort(abortReason(signal));
            }
        }
    }

    async #readOrCreateIndex(cacheKey, fileData, signal) {
        throwIfAborted(signal);
        if (this.cache?.get) {
            try {
                const cached = await this.cache.get(cacheKey);
                this.#requireActive();
                throwIfAborted(signal);
                if (cached?.profile === this.engine.profile) return cached;
            }
            catch (error) {
                if (!this.active) throw disposedError();
                this.#reportError(error);
            }
        }
        this.#requireActive();
        throwIfAborted(signal);
        const index = await this.engine.extract(fileData, { signal });
        this.#requireActive();
        throwIfAborted(signal);
        if (this.cache?.put) {
            try {
                await this.cache.put(cacheKey, index);
            }
            catch (error) {
                this.#reportError(error);
            }
        }
        return index;
    }

    #reportError(error) {
        try {
            this.onError(error);
        }
        catch {
            // Index diagnostics must not prevent PDF annotation creation.
        }
    }
}

export async function createPDFTextIndexCacheKey(sourceHash, profile) {
    validateSourceHash(sourceHash);
    const descriptor = new TextEncoder().encode([
        'pdf-index-schema:1',
        `profile:${String(profile)}`,
        `source-sha256:${sourceHash}`,
    ].join('\n'));
    return sha256Hex(descriptor);
}

function locateInIndex(index, text, {
    pdfPageIndexHint,
    pdfRegion,
    textQuote,
    pdfCaptionEvidence,
    sourceHash,
    measureText,
}) {
    const selectedText = String(text || '');
    const target = normalizePDFSearchText(selectedText);
    if (!target) throw notFoundError();
    if (pdfPageIndexHint !== undefined
        && (!Number.isSafeInteger(pdfPageIndexHint)
            || pdfPageIndexHint < 0)) {
        throw new Error('Invalid PDF annotation page hint');
    }
    const pages = pdfPageIndexHint === undefined
        ? index.pages
        : index.pages.filter(page => page.pageIndex === pdfPageIndexHint);
    const quote = normalizePDFAnnotationTextQuote(textQuote);
    const formula = hasFormulaMarkup(selectedText);
    // A paragraph can span pages, so the hint may name its first page while
    // the selected text sits on a later one. Retry without the hint when the
    // hinted page yields nothing.
    const attempts = pages === index.pages
        ? [{ pages, hint: pdfPageIndexHint }]
        : [{ pages, hint: pdfPageIndexHint }, { pages: index.pages, hint: undefined }];
    let located = null;
    for (const attempt of attempts) {
        // Verify the complete formula on the source page before an edit can
        // drop its leading script or a later page can supply a tighter spelling.
        located = findHanSpacingMatch(attempt.pages, target, quote)
            || findSmallCapsMatch(attempt.pages, target, quote)
            || findCompleteTextMatch(attempt.pages, target, quote)
            || (formula && findVerifiedMathMatch(attempt.pages, selectedText, quote))
            || findApproximateTextMatch(attempt.pages, target, quote);
        if (!located) {
            located = findCrossPageMatch(
                index.pages,
                target,
                quote,
                attempt.hint
            );
        }
        if (!located
            && target.length >= MIN_GLYPH_FALLBACK_TEXT_LENGTH
            && PLUS_MINUS_NUMBER.test(target)) {
            located = findMatchWithTextStrategies(
                attempt.pages,
                target,
                quote,
                normalizedText => normalizedText.replace(
                    MISENCODED_PLUS_MINUS,
                    '±'
                )
            );
            if (!located) {
                located = findCrossPageMatch(
                    index.pages,
                    target,
                    quote,
                    attempt.hint,
                    normalizedText => normalizedText.replace(
                        MISENCODED_PLUS_MINUS,
                        '±'
                    )
                );
            }
        }
        if (!located
            && target.length >= MIN_GLYPH_FALLBACK_TEXT_LENGTH
            && MAPSTO_TEXT.test(target)) {
            located = findMatchWithTextStrategies(
                attempt.pages,
                target,
                quote,
                normalizedText => normalizedText.replace(MISENCODED_MAPSTO, '↦')
            );
            if (!located) {
                located = findCrossPageMatch(
                    index.pages,
                    target,
                    quote,
                    attempt.hint,
                    normalizedText => normalizedText.replace(MISENCODED_MAPSTO, '↦')
                );
            }
        }
        if (!located
            && target.length >= MIN_GLYPH_FALLBACK_TEXT_LENGTH) {
            // Try NFC normalization with dotless i replacement to handle:
            // PDF: "na\u0131 \u0308ve" (dotless i + SPACE + combining diaeresis)
            // → "naïve" (composed ï)
            const nfcTransform = text => text
                .replace(/\u00A8[ \t]*[\u0131i]/gu, 'ï')
                .replace(/([a-zA-Z\u0131])\s+([\u0300-\u036F])/gu, '$1$2')
                .replace(/\u0131/gu, 'i')
                .normalize('NFC');
            located = findMatchWithTextStrategies(
                attempt.pages,
                target,
                quote,
                nfcTransform
            );
            if (!located) {
                located = findCrossPageMatch(
                    index.pages,
                    target,
                    quote,
                    attempt.hint,
                    nfcTransform
                );
            }
        }
        if (located) break;
    }
    if (!located) {
        // A paragraph can continue several pages later, so this fallback always
        // searches the whole document instead of the hinted page.
        located = findPageBreakMatch(index.pages, target, value => value);
    }
    if (!located && formula) {
        located = findMathCompactCrossPageMatch(index.pages, selectedText);
    }
    if (!located) {
        located = findReadingOrderMatch(index.pages, target, quote);
    }
    if (!located) {
        const regionLocated = locatePDFRegion(index, pdfRegion, selectedText, measureText);
        if (regionLocated) return regionLocated;
        const excludedItems = pdfCaptionEvidence && target.length >= MIN_PAGE_BREAK_MATCH_LENGTH && target.length <= MAX_DIFF_MATCH_LENGTH
            ? createPDFCaptionExclusions(index.pages, selectedText, pdfCaptionEvidence, sourceHash) : null;
        if (excludedItems) {
            const candidate = findReadingOrderMatch(index.pages, target, quote, { excludedItems });
            // The existing edit matcher may never consume selected caption
            // characters by deleting them. Require full normalized coverage.
            if (candidate?.segments
                && createMathCompactTextIndex(candidate.segments.map(segment => segment.text).join(''), { pdfTextLayer: true }).text
                    === mathCompactText(selectedText)) located = candidate;
        }
        if (!located) throw notFoundError();
    }
    if (located.segments) return crossPageLocation(selectedText, located.segments, measureText);
    const { match, sourceRange } = located;
    if (located.approximate
        && !formulaValuesAgree(selectedText, match.page.rawText.slice(sourceRange.from, sourceRange.to))) {
        throw notFoundError();
    }
    const rects = locateSourceRange(
        match.page,
        sourceRange,
        measureText
    );
    if (!rects.length) throw notFoundError();
    return {
        text: selectedText,
        pageLabel: match.page.pageLabel,
        sortIndex: createSortIndex(
            match.page,
            sourceRange.from,
            rects[0]
        ),
        position: {
            pageIndex: match.page.pageIndex,
            rects,
        },
    };
}

function crossPageLocation(text, matches, measureText) {
    const segments = locateCrossPageSegments(matches, measureText);
    if (!segments || segments.length < 2) throw notFoundError();
    const candidate = segments.map(part => part.text).join(' ');
    if (!formulaValuesAgree(text, candidate) || numericQuantities(text) !== numericQuantities(candidate)) {
        throw notFoundError();
    }
    if (segments.some(segment => /[\u2E80-\u2FDF]/u.test(segment.text))) {
        restoreSelectedText(text, segments);
    }
    return { ...segments[0], text, segments };
}

// Old caches have no per-page Markdown offsets. Project PDF breaks back
// onto the selection only when the complete quotes align, including Han
// characters encoded as radicals and spaces introduced at line breaks.
function restoreSelectedText(text, segments) {
    const compact = character => /\s/u.test(character) ? '' : foldPDFRadicals(character.normalize('NFKC'));
    const selected = createNormalizedTextIndex(text, undefined, compact);
    const keys = segments.map(segment => createNormalizedTextIndex(segment.text, undefined, compact).text);
    if (keys.join('') !== selected.text || keys.some(key => !key)) return;
    let offset = 0;
    for (const [index, segment] of segments.entries()) {
        const length = keys[index].length;
        const range = selected.sourceRange(offset, length);
        segment.text = text.slice(range.from, range.to);
        offset += length;
    }
}

function locateMappedSelection(index, text, parts, textQuote, measureText) {
    const quote = normalizePDFAnnotationTextQuote(textQuote);
    const hasDisplay = parts.some(part => part.displayMath);
    const segments = [];
    let pageParts = [];
    for (const [ordinal, part] of parts.entries()) {
        const page = index.pages[part.pageIndex];
        if (!page || page.pageIndex !== part.pageIndex) throw notFoundError();
        const box = normalizedBBoxToPageRect(page, part.bbox);
        if (!box) throw notFoundError();
        // Only the outer context belongs to this page. At the break the
        // next character in the PDF stream can belong to a footnote or chart.
        const context = quote && {
            prefix: ordinal === 0 ? quote.prefix : '',
            suffix: ordinal === parts.length - 1 ? quote.suffix : '',
        };
        const located = part.displayMath
            ? { rects: mappedRegionRects(page, box, part.text, measureText) }
            : locateMappedText(page, box, part.text, context, measureText, { ordinal, hasDisplay });
        const previous = segments.at(-1);
        if (previous?.position.pageIndex === page.pageIndex) {
            if (pageParts.some(other => overlappingParts(other, located))) throw ambiguousError();
            previous.position.rects.push(...located.rects);
            previous.text += part.text;
        }
        else {
            pageParts = [];
            segments.push({
                text: part.text,
                pageLabel: page.pageLabel,
                sortIndex: createSortIndex(page, located.range?.from ?? 0, located.rects[0]),
                position: { pageIndex: page.pageIndex, rects: [...located.rects] },
            });
        }
        pageParts.push(located);
    }
    if (!segments.length) throw notFoundError();
    for (const segment of segments) segment.text = segment.text.trim();
    if (segments.length === 1) return { ...segments[0], text };
    return { ...segments[0], text, segments };
}

// A PDF stream can put a subscript after the next equation. Only prose
// has a contiguous text range. For a display, compare the actual boxes
// and allow adjacent rows to touch along their edges.
function overlappingParts(first, second) {
    if (first.range && second.range) {
        return first.range.from < second.range.to && second.range.from < first.range.to;
    }
    return first.rects.some(left => second.rects.some(right => {
        const width = Math.min(left[2], right[2]) - Math.max(left[0], right[0]);
        const height = Math.min(left[3], right[3]) - Math.max(left[1], right[1]);
        return width > Math.min(left[2] - left[0], right[2] - right[0]) / 2
            && height > Math.min(left[3] - left[1], right[3] - right[1]) / 2;
    }));
}

// The printed number may be at the opposite margin, outside the OCR box.
function mappedRegionRects(page, box, text, measureText) {
    const rects = [box];
    if (!text.includes('\\tag')) return rects;
    const tags = equationTags(text);
    if (tags?.length !== 1 || !tags[0].closed || tags[0].starred) return rects;
    const label = '(' + tags[0].inner.trim() + ')';
    const labels = [];
    for (const [index, item] of page.items.entries()) {
        if (item.text.trim() !== label) continue;
        const rect = textItemRangeToPDFRect(page, index, { from: 0, to: item.text.length }, measureText);
        if (!rect) continue;
        const center = (rect[1] + rect[3]) / 2;
        if (center >= box[1] && center <= box[3]) labels.push(rect);
    }
    if (labels.length === 1 && !intersectsBox(labels[0], box)) rects.push(labels[0]);
    return rects;
}

function locateMappedText(page, box, text, context, measureText, { ordinal, hasDisplay }) {
    const region = mappedTextWindow(page, box, measureText);
    const target = normalizePDFSearchText(text);
    if (!region || !target) throw notFoundError();
    // Count both '= 5' and '=5' when a page edge separates the operands.
    const found = (RELATION_AT_EDGE.test(target)
        && findSpaceFoldedMatch([region], target, context, RELATION_SPACING))
        || findHanSpacingMatch([region], target, context)
        || findSmallCapsMatch([region], target, context)
        || findCompleteTextMatch([region], target, context)
        || (hasFormulaMarkup(text) && findVerifiedMathMatch([region], text, context))
        || (hasDisplay && findMappedMathProse(region, text, target, context));
    if (!found?.sourceRange) throw notFoundError();
    // A page break cannot be the user's choice to start midway through
    // a number. An exact substring may still have dropped its sign.
    if (ordinal > 0 && /^\d/u.test(target)
        && /(?:[+−±-]\s*|\d[.,]?)$/u.test(region.rawText.slice(0, found.sourceRange.from))) {
        throw notFoundError();
    }
    const range = {
        from: region.offset + found.sourceRange.from,
        to: region.offset + found.sourceRange.to,
    };
    const gaps = found.missingAfter && missingVariableRects(page, box, found.missingAfter, measureText);
    const rects = locateSourceRanges(page, [range], measureText, box, gaps);
    if (!rects.length) throw notFoundError();
    return { range, rects };
}

// A subset font can expose a variable as a control code. Only substitute
// an isolated glyph when there is a single possible symbol and encoding.
function encodedVariable(region, target) {
    if (!NONSPACE_CONTROL.test(region.rawText)) return null;
    const symbols = new Set(target.match(/\p{Script=Greek}/gu));
    if (symbols.size !== 1) return null;
    const codes = new Set();
    for (const item of region.items) {
        if (item.sourceFrom < region.offset || item.sourceTo > region.offset + region.rawText.length) continue;
        if (!NONSPACE_CONTROL.test(item.text)) continue;
        if (item.text.length !== 1 || !item.width) return null;
        codes.add(item.text);
    }
    return codes.size === 1 ? { code: [...codes][0], symbol: [...symbols][0] } : null;
}

// Require every surrounding word and value, even when the PDF splits a
// ligature or omits a standalone variable between two text runs.
function findMappedMathProse(region, text, target, context) {
    if (target.length < MIN_PROSE_FRAGMENT_LENGTH) return null;
    const variable = encodedVariable(region, target);
    const splitLigature = /(?<=[\uFB00-\uFB06]) (?=\p{L})/gu;
    const spaces = new Set(Array.from(region.rawText.matchAll(splitLigature), match => match.index));
    if (!spaces.size && !variable && !/\p{Script=Greek}/u.test(target)) return null;
    const joined = createNormalizedTextIndex(region.rawText, undefined, (character, index) => {
        if (spaces.has(index)) return '';
        return character === variable?.code ? variable.symbol : character;
    });
    if (spaces.size || variable) {
        const page = {
            rawText: joined.text,
            normalizedText: createDehyphenatedPdfAnnotationTextIndex(joined.text).text,
        };
        const hit = findCompleteTextMatch([page], target, context)
            || (variable && findVerifiedMathMatch([page], text.trim(), context));
        if (hit) {
            const { from, to } = hit.sourceRange;
            return { sourceRange: joined.sourceRange(from, to - from) };
        }
    }
    return findMissingVariableMatch(region, joined, target, context);
}

function findMissingVariableMatch(region, joined, target, context) {
    const missing = /(?<=\p{L}) \p{Script=Greek}(?= \p{L}|$)/gu;
    const prose = target.replace(missing, '');
    if (prose === target || prose.length < MIN_PROSE_FRAGMENT_LENGTH) return null;
    // When the drag ends on the missing glyph, verify the next word but
    // leave it outside the range that Zotero will mark.
    const endsOnSymbol = / \p{Script=Greek}$/u.test(target);
    const nextWord = endsOnSymbol && normalizePDFSearchText(context?.suffix).match(/^\p{L}+/u)?.[0];
    if (endsOnSymbol && !nextWord) return null;
    const key = nextWord ? prose + ' ' + nextWord : prose;
    for (const strategy of basicTextMatchStrategies()) {
        const normalized = strategy.createSourceIndex(joined.text);
        const match = findUniqueIndexMatch([region], key, () => normalized.text, context);
        if (!match) continue;
        const rawRange = (start, length) => {
            const { from, to } = normalized.sourceRange(match.normalizedFrom + start, length);
            return joined.sourceRange(from, to - from);
        };
        const missingAfter = new Set();
        let removed = 0;
        for (const symbol of target.matchAll(missing)) {
            const preceding = symbol.index - removed - 1;
            missingAfter.add(region.offset + rawRange(preceding, 1).to);
            removed += symbol[0].length;
        }
        return { sourceRange: rawRange(0, prose.length), missingAfter };
    }
    return null;
}

// A missing variable must occupy a real gap between PDF runs, either on
// the same baseline or just inside the left edge of the following line.
function missingVariableRects(page, box, missingAfter, measureText) {
    const gaps = new Map();
    let previous;
    for (const [index, item] of page.items.entries()) {
        if (!item.text.trim()) continue;
        if (previous && missingAfter.has(previous.sourceTo)) {
            const metrics = textItemSpacingMetrics(previous, item);
            const next = textItemRangeToPDFRect(page, index, { from: 0, to: item.text.length }, measureText);
            if (!metrics || item.direction !== 'ltr' || !next || !intersectsBox(next, box)) throw notFoundError();
            const height = metrics.fontHeight;
            const lineBreak = metrics.rise < -0.7 * height && metrics.rise > -2 * height;
            if (!lineBreak && metrics.across > 0.15 * height) throw notFoundError();
            const width = lineBreak ? next[0] - box[0] : metrics.gap;
            if (width < 0.55 * height || width > 1.8 * height) throw notFoundError();
            const left = next[0] - Math.min(width, 0.85 * height);
            gaps.set(index, [left, next[1], next[0] - 0.15 * height, next[3]]);
        }
        previous = item;
    }
    if (gaps.size !== missingAfter.size) throw notFoundError();
    return gaps;
}

// The compact formula key discards punctuation, including decimal points,
// division slashes and minus signs. It can propose a location but cannot
// establish agreement on a measured value.
function findVerifiedMathMatch(pages, text, context) {
    const match = findMathCompactMatch(pages, text, context);
    if (!match) return findScriptMathMatch(pages, text, context);
    const { from, to } = match.sourceRange;
    const candidate = match.match.page.rawText.slice(from, to);
    return mathTokens(text) === mathTokens(candidate) ? match : null;
}

function hasFormulaMarkup(text) {
    return hasMathMarkup(text) || /[_^][ \t]+\{/u.test(text);
}

// The compact index omits punctuation. Include the selected edges when the
// same characters touch the matched glyphs, before checking signs and values.
function mathSourceRange(index, offset, length, text, rawText) {
    const range = index.sourceRange(offset, length);
    if (!range) return null;
    const first = /^[\[(“‘"'−-]{1,8}/u.exec(text)?.[0];
    const last = /[)\]”’"'.,;:!?。，；：！？]{1,8}$/u.exec(text)?.[0];
    if (first && rawText.endsWith(first, range.from)) range.from -= first.length;
    if (last && rawText.startsWith(last, range.to)) range.to += last.length;
    return range;
}

// A prose edit can silently turn 10^6 into 10^8 or √s into s.
function formulaValuesAgree(text, candidate) {
    const needsCheck = /\d\s*\^\s*\{?\s*[+−-]?\d|\\sqrt(?![A-Za-z])|√/u.test(text)
        || candidate.includes('√');
    return !needsCheck || mathTokens(text) === mathTokens(candidate);
}

// Some subset fonts expose small raised/lowered glyphs as ASCII punctuation.
// Only a separate, tightly attached text item can stand in for an explicit
// TeX script. Keep one symbol per glyph so source offsets and rectangles stay
// those of the original PDF, including an otherwise invisible final script.
function pdfScriptView(page) {
    const { items = [], rawText, offset = 0 } = page;
    const scripts = new Map();
    const chunks = [];
    let cursor = 0;
    let hasUnreadable = false;
    for (let i = 1; i < items.length; i++) {
        const item = items[i];
        const from = item.sourceFrom - offset;
        const to = item.sourceTo - offset;
        if (from <= 0 || to > rawText.length || !item.width || item.direction !== 'ltr') continue;
        // A lone sign, decimal point or slash is never a missing digit.
        const readable = /^(?:[a-zA-Z0-9]{1,12}|[+−.,/-])$/u.test(item.text);
        if (!readable && !/^[!"#$%&'()*+]{1,12}$/u.test(item.text)) continue;
        const base = items[i - 1];
        if (base.direction !== 'ltr' || base.sourceTo !== item.sourceFrom) continue;
        // Gecko can miss an astral math letter (𝑅) at the end of a run.
        // Fold only the base glyph for classification, never the PDF offsets.
        const glyph = codePointBefore(base.text, base.text.length).normalize('NFKC');
        if (!/[\p{L}\p{N}\p{M}]$/u.test(glyph)) continue;
        const metrics = textItemSpacingMetrics(base, item);
        if (!metrics || metrics.currentFontHeight > metrics.previousFontHeight * 0.85
            || Math.abs(metrics.gap) > metrics.previousFontHeight * 0.25
            || Math.abs(metrics.rise) < metrics.currentFontHeight * 0.2
            || Math.abs(metrics.rise) > metrics.previousFontHeight) continue;
        const marker = metrics.rise > 0 ? '↑' : '↓';
        chunks.push(rawText.slice(cursor, from), marker.repeat(item.text.length));
        scripts.set(from, { text: item.text, font: item.fontName, readable });
        if (!readable) hasUnreadable = true;
        cursor = to;
    }
    if (!hasUnreadable) return null;
    chunks.push(rawText.slice(cursor));
    const masked = chunks.join('');
    return { masked, scripts, index: createMathCompactTextIndex(masked, { pdfTextLayer: true }) };
}

function maskMathScripts(text, scripts) {
    return text.replaceAll('～', '∼')
        // Older OCR can split digits within a power's base (1 0 ^ { 3 }).
        .replace(/(?<=\d)[ \t]+(?=\d[ \t]*\^)/gu, '')
        .replace(/([_^])[ \t]*(?:\{[ \t]*([a-zA-Z0-9]{1,12})[ \t]*\}|([a-zA-Z0-9]))/gu,
            (_match, kind, group, single) => {
                const value = group || single;
                scripts?.push(value);
                return (kind === '^' ? '↑' : '↓').repeat(value.length);
            });
}

function scriptsAgree(view, range, candidate, scripts) {
    const codes = new Map();
    let count = 0;
    for (const run of candidate.matchAll(/↑+|↓+/gu)) {
        const item = view.scripts.get(range.from + run.index);
        const value = scripts[count++];
        if (!item || !value || item.text.length !== value.length || run[0].length !== value.length) {
            return false;
        }
        if (item.readable) {
            if (item.text !== value) return false;
            continue;
        }
        // A glyph in the same font cannot represent two different digits.
        for (let i = 0; i < value.length; i++) {
            const code = item.font + ':' + item.text[i];
            if (codes.has(code) && codes.get(code) !== value[i]) return false;
            codes.set(code, value[i]);
        }
    }
    return count === scripts.length && codes.size > 0;
}

function findScriptMathMatch(pages, text, context) {
    const scripts = [];
    const masked = maskMathScripts(text, scripts);
    if (!scripts.length) return null;
    const key = mathCompactText(masked);
    const quote = mapTextQuote(context, value => mathCompactText(maskMathScripts(value)));
    // An isolated formula often repeats. Require surrounding prose when the
    // selection alone supplies too little legible text, then trim it back off.
    const short = key.replace(/[^\p{L}]/gu, '').length < MIN_PROSE_FRAGMENT_LENGTH;
    const prefix = short ? (quote?.prefix || '').slice(-MIN_PROSE_FRAGMENT_LENGTH) : '';
    const suffix = short ? (quote?.suffix || '').slice(0, MIN_PROSE_FRAGMENT_LENGTH) : '';
    const target = prefix + key + suffix;
    if (target.replace(/[^\p{L}]/gu, '').length < MIN_PROSE_FRAGMENT_LENGTH) return null;
    const tokens = mathTokens(masked);
    const matches = [];
    for (const page of pages) {
        const view = pdfScriptView(page);
        if (!view) continue;
        const offsets = findMathCompactOccurrences(view.index, target);
        if (!offsets) return null;
        for (const offset of offsets) {
            const normalizedFrom = offset + prefix.length;
            const sourceRange = mathSourceRange(view.index, normalizedFrom, key.length, text, page.rawText);
            if (!sourceRange) continue;
            const candidate = view.masked.slice(sourceRange.from, sourceRange.to);
            if (mathTokens(candidate) !== tokens) continue;
            // Resolve repeated passages before validating the chosen glyphs.
            // A readable conflict here cannot select a garbled copy elsewhere.
            matches.push({
                page, normalizedFrom, normalizedText: view.index.text, sourceRange,
                verified: scriptsAgree(view, sourceRange, candidate, scripts),
            });
            if (matches.length > MAX_MATCHES) throw ambiguousError();
        }
    }
    const match = selectUniqueIndexMatch(matches, key.length, quote);
    return match?.verified ? { match, sourceRange: match.sourceRange } : null;
}

function normalizeMathText(value) {
    // Keep a sentence's superscript footnote separate from its last number.
    const separated = value.replace(/(?<=[.!?])\s*\$\^\{(\d{1,4})\}\$/gu, ' $1');
    return normalizePDFSearchText(separated);
}

function mathTokens(value) {
    return normalizeMathText(value)
        .replace(/\\sqrt(?![A-Za-z])/gu, '√')
        // TeX normalization closes the spaces in η - φ. Keep this minus
        // when removing hyphens between the letters of a wrapped word.
        .replace(/(?<=\p{Script=Greek})-(?=\s*\p{Script=Greek})/gu, ' -')
        .replace(/(?<=\p{L})-\s*(?=\p{L})/gu, '')
        .match(/\p{N}+(?:[.,]\p{N}+)*|[+\-±×÷/=<>≤≥≠%√]/gu)?.join(' ');
}

// An older cache may only have the approximate prose matcher to bridge a
// page break. Its edit allowance must not change a signed or decimal value.
function numericQuantities(value) {
    const numbers = normalizeMathText(value).match(/[+\-]?\d+(?:[.,/]\d+)*/gu) || [];
    return numbers.filter(number => /\D/u.test(number)).join(' ');
}

// Retain the full span between the first and last intersecting items so a
// box cannot turn two unrelated pieces of PDF text into a continuous hit.
function mappedTextWindow(page, box, measureText) {
    let offset = page.rawText.length;
    let end = 0;
    for (const [itemIndex, item] of page.items.entries()) {
        if (!item.text.trim()) continue;
        const rect = textItemRangeToPDFRect(page, itemIndex, { from: 0, to: item.text.length }, measureText);
        if (!rect || !intersectsBox(rect, box)) continue;
        offset = Math.min(offset, item.sourceFrom);
        end = Math.max(end, item.sourceTo);
    }
    if (end <= offset) return null;
    const rawText = page.rawText.slice(offset, end);
    return {
        offset, rawText, items: page.items,
        normalizedText: createDehyphenatedPdfAnnotationTextIndex(rawText).text,
    };
}

function intersectsBox(rect, box) {
    return rect[0] < box[2] && rect[2] > box[0] && rect[1] < box[3] && rect[3] > box[1];
}

function foldHanSpacing(text) {
    return foldPDFRadicals(text).replace(HAN_SPACING, '');
}

function createSpaceFoldedSourceIndex(rawText, spacing) {
    const normalized = createDehyphenatedPdfAnnotationTextIndex(rawText);
    const omitted = new Set(Array.from(normalized.text.matchAll(spacing), match => match.index));
    if (!omitted.size) return normalized;
    const folded = createNormalizedTextIndex(
        normalized.text,
        undefined,
        (character, offset) => omitted.has(offset) ? '' : character
    );
    return {
        text: folded.text,
        sourceRange(from, length) {
            const range = folded.sourceRange(from, length);
            return normalized.sourceRange(range.from, range.to - range.from);
        },
    };
}

function findHanSpacingMatch(pages, target, textQuote) {
    if (!HAN_PAIR.test(target)) return null;
    return findSpaceFoldedMatch(pages, target, textQuote, HAN_SPACING);
}

function findSpaceFoldedMatch(pages, target, textQuote, spacing) {
    const foldedTarget = target.replace(spacing, '');
    // Search literal and wrapped occurrences together so an unwrapped copy
    // cannot hide a second match on the same page.
    const match = findUniqueIndexMatch(
        pages,
        foldedTarget,
        page => foldPDFRadicals(page.normalizedText).replace(spacing, ''),
        mapTextQuote(textQuote, value => (
            createDehyphenatedPdfAnnotationTextIndex(value).text.trim().replace(spacing, '')
        ))
    );
    if (!match) return null;
    const sourceIndex = createSpaceFoldedSourceIndex(match.page.rawText, spacing);
    return {
        match,
        sourceRange: sourceIndex.sourceRange(match.normalizedFrom, foldedTarget.length),
    };
}

// A selection whose formula is still TeX ("a_{t} \sim \pi_{\theta}") never
// equals the glyphs the PDF text layer keeps ("at ∼ πθ"). Both reduce to the
// same math-compact key, which only has to identify one passage.
const mathCompactPageIndexes = new WeakMap();

function pageMathIndex(page) {
    let index = mathCompactPageIndexes.get(page);
    if (!index) {
        index = createMathCompactTextIndex(page.rawText, { pdfTextLayer: true });
        mathCompactPageIndexes.set(page, index);
    }
    return index;
}

function findMathCompactMatch(pages, selectedText, textQuote) {
    const key = mathCompactText(selectedText);
    if (!key) return null;
    const match = searchMathPages(pages, selectedText, key, { textQuote });
    if (match || key.length >= MIN_PROSE_FRAGMENT_LENGTH || !selectedText.includes('(')) return match;
    // A footnote can be separated from both neighbors in the PDF. Count
    // the parentheses only if the PDF prints them in exactly the same places.
    const grouped = createMathCompactTextIndex(selectedText, { keepParentheses: true }).text;
    if (grouped.length < MIN_PROSE_FRAGMENT_LENGTH) return null;
    return searchMathPages(pages, selectedText, grouped, { keepParentheses: true });
}

function searchMathPages(pages, selectedText, key, { textQuote, keepParentheses = false }) {
    const quote = mapTextQuote(textQuote, mathCompactText);
    const short = key.length < MIN_PROSE_FRAGMENT_LENGTH;
    const leading = short && quote ? quote.prefix.slice(-MIN_PROSE_FRAGMENT_LENGTH) : '';
    const trailing = short && quote ? quote.suffix.slice(0, MIN_PROSE_FRAGMENT_LENGTH) : '';
    const target = leading + key + trailing;
    const matches = [];
    for (const page of pages) {
        const compact = keepParentheses
            ? createMathCompactTextIndex(page.rawText, { pdfTextLayer: true, keepParentheses })
            : pageMathIndex(page);
        const offsets = findMathCompactOccurrences(compact, target);
        if (!offsets) return null;
        for (const offset of offsets) {
            const from = offset + leading.length;
            const sourceRange = mathSourceRange(compact, from, key.length, selectedText, page.rawText);
            if (sourceRange) matches.push({ page, sourceRange, from });
            if (matches.length > MAX_MATCHES) throw ambiguousError();
        }
    }
    if (matches.length === 1) {
        return { match: { page: matches[0].page }, sourceRange: matches[0].sourceRange };
    }
    if (matches.length > 1 && quote) {
        const scored = matches.filter(({ page, from }) => (
            mathContextMatches(pageMathIndex(page).text, from, key.length, quote)
        ));
        if (scored.length === 1) {
            return { match: { page: scored[0].page }, sourceRange: scored[0].sourceRange };
        }
    }
    if (matches.length > 1) throw ambiguousError();
    return null;
}

function mathContextMatches(text, from, length, quote) {
    return quote && text.endsWith(quote.prefix.slice(-24), from)
        && text.startsWith(quote.suffix.slice(0, 24), from + length);
}

// A saved formula or small caps name may repeat on one page. Require the
// original PDF offset and a single matching Markdown context.
function savedCompactQuote(page, text, sourceOffset, candidateQuotes) {
    const key = mathCompactText(text);
    if (!key) return null;
    const index = pageMathIndex(page);
    const occurrences = findTextOccurrences(index.text, key, MAX_MATCHES);
    if (occurrences.truncated) return null;
    for (const from of occurrences.offsets) {
        const range = mathSourceRange(index, from, key.length, text, page.rawText);
        if (range?.from !== sourceOffset) continue;
        const candidateText = page.rawText.slice(range.from, range.to);
        if (mathTokens(text) !== mathTokens(candidateText)) return null;
        if (!hasFormulaMarkup(text)
            && foldCapitalization(normalizePDFSearchText(text)) !== foldCapitalization(normalizePDFSearchText(candidateText))) {
            return null;
        }
        const matches = candidateQuotes().filter(candidate => {
            const quote = mapTextQuote(candidate, mathCompactText);
            return mathContextMatches(index.text, from, key.length, quote)
                && Math.max(quote.prefix.length, quote.suffix.length) >= MIN_TEXT_QUOTE_CONTEXT_MATCH_LENGTH;
        });
        return matches.length === 1 ? matches[0] : null;
    }
    return null;
}

const MIN_MATH_COMPACT_CROSS_PAGE_PART_LENGTH = 3;

// A TeX selection that runs off the foot of one page and onto the next:
// the head must end the first page's body (before its page number and
// chrome) and the tail must open the next page's body (after a repeated
// running header). Only a unique split is accepted.
function findMathCompactCrossPageMatch(pages, selectedText) {
    const key = mathCompactText(selectedText);
    if ([...key].length < MIN_PAGE_BREAK_MATCH_LENGTH) return null;
    const views = createPDFPageBodyViews(pages);
    const bodyPages = views.map(view => view.page);
    const bodies = bodyPages.map((page, pageIndex) => {
        const range = crossPageContentRange(bodyPages, pageIndex, page.rawText);
        return {
            page,
            view: views[pageIndex],
            from: range.from,
            compact: createMathCompactTextIndex(
                page.rawText.slice(range.from, range.to),
                { pdfTextLayer: true }
            ),
        };
    });
    const minPart = MIN_MATH_COMPACT_CROSS_PAGE_PART_LENGTH;
    const matches = [];
    for (let index = 1; index < bodies.length; index++) {
        const head = bodies[index - 1];
        const tail = bodies[index];
        if (tail.page.pageIndex !== head.page.pageIndex + 1) continue;
        for (let split = minPart; split <= key.length - minPart; split++) {
            const rest = key.slice(split);
            if (!tail.compact.text.startsWith(rest)) continue;
            const lead = key.slice(0, split);
            if (!head.compact.text.endsWith(lead)) continue;
            const headRange = head.compact.sourceRange(
                head.compact.text.length - lead.length,
                lead.length
            );
            const tailRange = tail.compact.sourceRange(0, rest.length);
            if (!headRange || !tailRange) continue;
            matches.push([
                {
                    page: head.view.original,
                    sourceRanges: originalPDFBodyRanges(head.view, {
                        from: head.from + headRange.from,
                        to: head.from + headRange.to,
                    }),
                },
                {
                    page: tail.view.original,
                    sourceRanges: originalPDFBodyRanges(tail.view, {
                        from: tail.from + tailRange.from,
                        to: tail.from + tailRange.to,
                    }),
                },
            ]);
            if (matches.length > 1) return null;
        }
    }
    return matches.length === 1 ? { segments: matches[0] } : null;
}

// Display equations rarely survive the PDF text layer intact, so when every
// text strategy fails, fall back to the OCR region recorded for the block the
// selection covers.
function locatePDFRegion(index, region, text, measureText) {
    if (!region
        || !Number.isSafeInteger(region.pageIndex)
        || region.pageIndex < 0
        || !isValidNormalizedSourceBBox(region.bbox)) {
        return null;
    }
    const page = index.pages.find(candidate => (
        candidate.pageIndex === region.pageIndex
    ));
    if (!page) return null;
    const rect = normalizedBBoxToPageRect(page, region.bbox);
    if (!rect) return null;
    return {
        text,
        pageLabel: page.pageLabel,
        sortIndex: createSortIndex(page, 0, rect),
        position: {
            pageIndex: page.pageIndex,
            rects: mappedRegionRects(page, rect, text, measureText),
        },
    };
}

function normalizedBBoxToPageRect(page, bbox) {
    const viewport = page?.viewport;
    if (!isValidNormalizedSourceBBox(bbox)
        || !Array.isArray(viewport?.transform)
        || !Number.isFinite(viewport.width)
        || viewport.width <= 0
        || !Number.isFinite(viewport.height)
        || viewport.height <= 0) {
        return null;
    }
    const left = bbox[0] * viewport.width / 1000;
    const top = bbox[1] * viewport.height / 1000;
    const right = bbox[2] * viewport.width / 1000;
    const bottom = bbox[3] * viewport.height / 1000;
    const corners = [
        [left, top],
        [right, top],
        [right, bottom],
        [left, bottom],
    ].map(point => inverseTransformPoint(viewport.transform, point));
    if (!corners.every(point => point.every(Number.isFinite))) return null;
    const xs = corners.map(point => point[0]);
    const ys = corners.map(point => point[1]);
    const rect = [
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
    ];
    return rect[2] > rect[0] && rect[3] > rect[1] ? rect : null;
}

function foldCapitalization(value) {
    return value.replace(/\b[A-Za-z]{5,}\b/gu, word => word.toLowerCase());
}

// OCR reads small caps as SHERPA or GoSAM where the PDF stores Sherpa
// or GoSam. Use the rest of a word at a drag edge only to recognize it.
// No characters outside the selection enter the returned PDF range.
function findSmallCapsMatch(pages, target, textQuote) {
    if (target.length < 5 || !/[A-Z]/u.test(target)) return null;
    const prefix = /[A-Za-z]+$/u.exec(textQuote?.prefix || '')?.[0] || '';
    const suffix = /^[A-Za-z]+/u.exec(textQuote?.suffix || '')?.[0] || '';
    const words = prefix + target + suffix;
    if (!SMALL_CAPS_WORD.test(words)) return null;
    const folded = foldCapitalization(words).slice(prefix.length, prefix.length + target.length);
    return findCompleteTextMatch(pages, folded, textQuote, foldCapitalization);
}

// Retry the same bounded text strategies against a geometric reading view.
// The source mapping keeps columns and float exclusions out of persisted data.
function findReadingOrderMatch(pages, target, textQuote, viewOptions) {
    if (target.length < MIN_PAGE_BREAK_MATCH_LENGTH || target.length > MAX_DIFF_MATCH_LENGTH) return null;
    const views = createPDFPageReadingViews(pages, viewOptions);
    const output = [];
    const parts = [];
    let offset = 0;
    for (const view of views) {
        if (output.length) {
            output.push('\n');
            offset++;
        }
        const from = offset;
        output.push(view.page.rawText);
        offset += view.page.rawText.length;
        parts.push({ from, to: offset, view });
    }
    const rawText = output.join('');
    const virtual = { rawText, normalizedText: createDehyphenatedPdfAnnotationTextIndex(rawText).text };
    const found = findMatchWithTextStrategies([virtual], target, textQuote)
        || (/\b[A-Za-z]*[A-Z]{5,}[A-Za-z]*\b/u.test(target)
            ? findMatchWithTextStrategies([virtual], foldCapitalization(target), textQuote, foldCapitalization)
            : null);
    if (!found?.sourceRange) return null;
    const segments = [];
    for (const part of parts) {
        const from = Math.max(part.from, found.sourceRange.from);
        const to = Math.min(part.to, found.sourceRange.to);
        if (to <= from) continue;
        const ranges = originalPDFBodyRanges(part.view, { from: from - part.from, to: to - part.from })
            .sort((left, right) => left.from - right.from);
        const merged = [];
        for (const range of ranges) {
            const previous = merged.at(-1);
            if (previous && range.from <= previous.to) previous.to = Math.max(previous.to, range.to);
            else merged.push({ ...range });
        }
        if (merged.length) segments.push({
            page: part.view.original,
            sourceRanges: merged,
            text: part.view.page.rawText.slice(from - part.from, to - part.from).trim(),
        });
    }
    if (segments.length < 2 || segments.length > MAX_PAGE_BREAK_PAGE_DISTANCE + 1
        || !segmentsAreAdjacent(segments)
        || segments.some(segment => normalizePdfAnnotationText(segment.text).length < MIN_PAGE_BREAK_PART_LENGTH)) return null;
    return { segments };
}

function findMatchWithTextStrategies(
    pages,
    target,
    textQuote,
    transformText = value => value
) {
    return findCompleteTextMatch(pages, target, textQuote, transformText)
        || findApproximateTextMatch(pages, target, textQuote, transformText);
}

function findApproximateTextMatch(pages, target, textQuote, transformText = value => value) {
    const result = findMisencodedCitationMatch(pages, target, textQuote, transformText)
        || findBoundedDiffMatch(pages, target, textQuote, transformText);
    return result && { ...result, approximate: true };
}

// Some panel fonts extract spaces, commas and periods as control codes. A
// shared search key proposes offsets only. Require the same code at multiple
// word breaks and a consistent meaning for every code in the selected span.
function encodedSeparatorsAgree(candidate, target) {
    if (!/^\p{L}+(?:[.,]? \p{L}+){2,}[.,]?$/u.test(target)
        || target.replace(/[., ]/gu, '').length < MIN_PROSE_FRAGMENT_LENGTH) return false;
    const decoded = new Map();
    let spaceCode = null;
    let spaces = 0;
    for (let i = 0; i < target.length; i++) {
        const glyph = candidate[i];
        if (glyph === target[i]) continue;
        if (!NONSPACE_CONTROL.test(glyph) || !/[., ]/u.test(target[i])) return false;
        if (decoded.has(glyph) && decoded.get(glyph) !== target[i]) return false;
        decoded.set(glyph, target[i]);
        if (target[i] === ' ') {
            if (spaceCode && spaceCode !== glyph) return false;
            spaceCode = glyph;
            spaces++;
        }
    }
    return spaces >= 2;
}

function encodedSeparatorIndex(rawText) {
    // PDF.js appends a newline even when the line ends in an encoded space.
    // Keep the glyph itself so a selection can end at a comma.
    const index = createNormalizedTextIndex(rawText, undefined, (character, offset, source) => (
        character === '\n' && NONSPACE_CONTROL.test(source[offset - 1]) ? '' : character.normalize('NFKC')
    ));
    return { ...index, search: index.text.replace(/[.,\x00-\x08\x0e-\x1f]/gu, ' ') };
}

// A drag may stop after just the panel label. Use adjacent matching words
// as evidence for the encoding, but return only the selected offsets.
function encodedSeparatorContext(index, from, target, quote) {
    const { search, text } = index;
    const to = from + target.length;
    if (!quote || search.slice(from, to) !== target.replace(/[.,]/gu, ' ')) return null;
    const left = commonSuffixLength(search.slice(0, from), quote.prefix.replace(/[.,]/gu, ' '));
    const right = commonPrefixLength(search.slice(to), quote.suffix.replace(/[.,]/gu, ' '));
    const prefix = quote.prefix.slice(quote.prefix.length - left).trimStart();
    const suffix = quote.suffix.slice(0, right).trimEnd();
    const candidate = text.slice(from - prefix.length, to + suffix.length);
    return encodedSeparatorsAgree(candidate, prefix + target + suffix) ? { prefix, suffix } : null;
}

function uniqueEncodedContext(matches) {
    const verified = matches.filter(({ context }) => context
        && Math.max(context.prefix.length, context.suffix.length) >= MIN_TEXT_QUOTE_CONTEXT_MATCH_LENGTH);
    if (verified.length === 1) return verified[0];
    const both = verified.filter(({ context }) => (
        Math.min(context.prefix.length, context.suffix.length) >= MIN_TEXT_QUOTE_CONTEXT_MATCH_LENGTH
    ));
    return both.length === 1 ? both[0] : null;
}

function collectEncodedSeparatorMatches(pages, target, textQuote) {
    if (/[^\p{L}., ]/u.test(target) || (!/[., ]/u.test(target) && !textQuote)) return [];
    const key = target.replace(/[.,]/gu, ' ');
    const matches = [];
    for (const page of pages) {
        if (!NONSPACE_CONTROL.test(page.rawText)) continue;
        const index = encodedSeparatorIndex(page.rawText);
        const occurrences = findTextOccurrences(index.search, key, MAX_MATCHES);
        if (occurrences.truncated) throw ambiguousError();
        for (const normalizedFrom of occurrences.offsets) {
            const candidate = index.text.slice(normalizedFrom, normalizedFrom + key.length);
            const context = encodedSeparatorContext(index, normalizedFrom, target, textQuote);
            if (!context && !encodedSeparatorsAgree(candidate, target)) continue;
            matches.push({
                page, normalizedFrom, normalizedText: index.text,
                literal: candidate === target, context,
                sourceRange: index.sourceRange(normalizedFrom, key.length),
            });
            if (matches.length > MAX_MATCHES) throw ambiguousError();
        }
    }
    return matches;
}

// An edit at a fragment boundary can silently lose the first symbol on the
// next page, so mapped fragments use only the complete matching strategies.
function findCompleteTextMatch(
    pages,
    target,
    textQuote,
    transformText = value => value
) {
    // A literal compound and the same compound wrapped at its hyphen are
    // competing hits. Resolve their original spans in one candidate set.
    if (/\p{L}-\p{L}/u.test(target)) {
        const match = findLineEndHyphenVariantMatch(pages, target, textQuote, transformText);
        if (match) return match;
    }
    const encodedMatches = collectEncodedSeparatorMatches(pages, target, textQuote);
    for (const strategy of basicTextMatchStrategies()) {
        const normalizedTextQuote = mapTextQuote(textQuote, value => (
            transformText(strategy.createSourceIndex(value).text.trim())
        ));
        const match = findUniqueIndexMatch(
            pages,
            target,
            page => transformText(strategy.normalizedTextForPage(page)),
            normalizedTextQuote,
            encodedMatches
        );
        if (match?.sourceRange) return { match, sourceRange: match.sourceRange };
        if (match) {
            const sourceIndex = strategy.createSourceIndex(match.page.rawText);
            return {
                match,
                sourceRange: sourceIndex.sourceRange(
                    match.normalizedFrom,
                    target.length
                ),
            };
        }
    }
    return findAbbreviationSpacingMatch(
        pages,
        target,
        textQuote,
        transformText
    );
}

// A paragraph can continue on a later page: an intervening full-page figure and
// the journal watermark keep the two halves from ever appearing as one string.
// Splitting the selection at a word boundary and matching both halves keeps the
// passage locatable as a per-page highlight.
function findPageBreakMatch(pages, target) {
    if (target.length < MIN_PAGE_BREAK_MATCH_LENGTH) return null;
    const views = createPDFPageBodyViews(pages);
    const bodyPages = views.map(view => view.page);
    for (const strategy of basicTextMatchStrategies()) {
        const texts = bodyPages.map(page => strategy.normalizedTextForPage(page));
        const parts = pageBreakSegments(bodyPages, texts, target);
        if (!parts) continue;
        const first = views[parts[0].pageIndex];
        const last = views.find(view => view.page === parts[1].page);
        const sourceIndex = strategy.createSourceIndex(first.page.rawText);
        return {
            segments: [{
                page: first.original,
                sourceRanges: originalPDFBodyRanges(first, sourceIndex.sourceRange(
                    parts[0].at,
                    parts[0].length
                )),
            }, {
                page: last.original,
                sourceRanges: originalPDFBodyRanges(last, parts[1].sourceRange),
            }],
        };
    }
    return null;
}

function pageBreakSegments(pages, texts, target) {
    const starts = pageBreakStartCandidates(texts, target);
    if (!starts) return null;
    const walks = [];
    for (const start of starts) {
        const parts = walkPageBreakSegments(pages, texts, target, start);
        if (parts) walks.push(parts);
    }
    return walks.length === 1 ? walks[0] : null;
}

// The opening words are short enough to repeat across a paper, so every
// candidate start is walked and only a unique complete path is accepted.
function pageBreakStartCandidates(texts, target) {
    const anchor = target.slice(0, PAGE_BREAK_ANCHOR_LENGTH);
    const starts = [];
    for (let index = 0; index < texts.length; index += 1) {
        const at = texts[index].indexOf(anchor);
        if (at < 0) continue;
        if (texts[index].indexOf(anchor, at + 1) >= 0) continue;
        starts.push({ pageIndex: index, at });
        if (starts.length > MAX_PAGE_BREAK_STARTS) return null;
    }
    return starts.length ? starts : null;
}

// The opening part is aligned exactly; when it stops inside the page's last
// stretch (the watermark), the rest of the passage is looked up a page or two
// later with the same tolerant matching used elsewhere.
function walkPageBreakSegments(pages, texts, target, start) {
    const text = texts[start.pageIndex];
    const firstLength = commonPrefixLength(text.slice(start.at), target);
    if (firstLength < Math.min(MIN_PAGE_BREAK_PART_LENGTH, target.length)) {
        return null;
    }
    if (firstLength >= target.length) return null;
    const trailingLength = text.length - (start.at + firstLength);
    if (trailingLength > PAGE_BREAK_CHROME_WINDOW
        && !pageTailIsRecognizedChrome(pages[start.pageIndex], text, start.at + firstLength)) {
        return null;
    }
    const remainder = target.slice(firstLength).replace(/^\s+/u, '');
    const from = start.pageIndex + 1;
    const tail = pages.slice(from, from + MAX_PAGE_BREAK_PAGE_DISTANCE);
    if (!tail.length) return null;
    const second = findRemainderSegment(tail, remainder);
    if (!second) return null;
    return [
        { pageIndex: start.pageIndex, at: start.at, length: firstLength },
        second,
    ];
}

function findRemainderSegment(tail, remainder) {
    if (!remainder) return null;
    for (const strategy of basicTextMatchStrategies()) {
        const matches = [];
        for (const page of tail) {
            const occurrences = findTextOccurrences(
                strategy.normalizedTextForPage(page),
                remainder,
                MAX_MATCHES
            );
            if (occurrences.truncated || occurrences.offsets.length > 1) {
                return null;
            }
            if (!occurrences.offsets.length) continue;
            const sourceIndex = strategy.createSourceIndex(page.rawText);
            matches.push({
                page,
                sourceRange: sourceIndex.sourceRange(
                    occurrences.offsets[0],
                    remainder.length
                ),
            });
        }
        if (matches.length === 1) return matches[0];
        if (matches.length > 1) return null;
    }
    // A mangled citation or hyphen inside the rest still matches tolerantly.
    const tolerant = findBoundedDiffMatch(tail, remainder, null, value => value);
    return tolerant
        ? { page: tolerant.match.page, sourceRange: tolerant.sourceRange }
        : null;
}

// The PDF text layer mangles math glyphs (for example "q(t)=0" becomes
// "q(?)=0" and "t<=N" becomes "t <,N"). Anchoring on the surrounding prose and
// allowing a small edit budget keeps such a passage locatable without turning
// the lookup into an unconstrained fuzzy search.
function findBoundedDiffMatch(pages, target, textQuote, transformText) {
    if (target.length < MIN_DIFF_MATCH_LENGTH
        || target.length > MAX_DIFF_MATCH_LENGTH) {
        return null;
    }
    const maxEdits = Math.max(2, Math.min(
        MAX_DIFF_EDITS,
        Math.floor(target.length * MAX_DIFF_EDIT_RATIO)
    ));
    for (const strategy of basicTextMatchStrategies()) {
        const normalizedTextQuote = mapTextQuote(textQuote, value => (
            transformText(strategy.createSourceIndex(value).text.trim())
        ));
        const candidates = [];
        let overflowed = false;
        for (const page of pages) {
            const normalizedText = transformText(
                strategy.normalizedTextForPage(page)
            );
            const found = diffCandidates(
                normalizedText,
                target,
                maxEdits
            );
            if (found === null) {
                overflowed = true;
                break;
            }
            for (const candidate of found) {
                candidates.push({
                    page,
                    normalizedFrom: candidate.from,
                    normalizedText,
                    normalizedLength: candidate.to - candidate.from,
                    distance: candidate.distance,
                });
            }
        }
        if (overflowed || !candidates.length) continue;
        const best = Math.min(...candidates.map(item => item.distance));
        const winners = candidates.filter(item => item.distance === best);
        const match = winners.length === 1
            ? winners[0]
            : findUniqueContextualMatch(
                winners,
                target.length,
                normalizedTextQuote
            );
        if (!match) continue;
        const sourceIndex = strategy.createSourceIndex(match.page.rawText);
        const candidate = match.normalizedText.slice(
            match.normalizedFrom, match.normalizedFrom + match.normalizedLength
        );
        if (numericQuantities(target) !== numericQuantities(candidate)) continue;
        return {
            match,
            sourceRange: sourceIndex.sourceRange(
                match.normalizedFrom,
                match.normalizedLength
            ),
        };
    }
    return null;
}

// The mangled span can sit anywhere in the selection, so the anchor is the
// first slice of the target that the page actually contains.
function diffAnchorOffset(text, target) {
    const last = target.length - DIFF_ANCHOR_LENGTH;
    if (last < 0) return -1;
    const offsets = last === 0
        ? [0]
        : [
            0,
            Math.round(last / 4),
            Math.round(last / 2),
            Math.round((last * 3) / 4),
            last,
        ];
    for (const offset of offsets) {
        const anchor = target.slice(offset, offset + DIFF_ANCHOR_LENGTH);
        if (text.includes(anchor)) return offset;
    }
    return -1;
}

function diffCandidates(text, target, maxEdits) {
    const anchorOffset = diffAnchorOffset(text, target);
    if (anchorOffset < 0) return [];
    const candidateLimit = target.length > DIFF_LONG_TEXT_LENGTH
        ? MAX_DIFF_LONG_CANDIDATES
        : MAX_DIFF_CANDIDATES;
    const anchor = target.slice(
        anchorOffset,
        anchorOffset + DIFF_ANCHOR_LENGTH
    );
    const occurrences = findTextOccurrences(text, anchor, MAX_MATCHES);
    if (occurrences.truncated) return null;
    const candidates = [];
    for (const position of occurrences.offsets) {
        const windowFrom = Math.max(
            0,
            position - anchorOffset - maxEdits
        );
        // The window must cover the whole target from the anchor occurrence:
        // trimming it by the anchor offset again made mid-target anchors
        // (used whenever the selection head carries a glyph mismatch) end
        // short of the selection tail, so the alignment could never fit.
        const windowTo = Math.min(
            text.length,
            position - anchorOffset + target.length + maxEdits
        );
        const aligned = alignedDiffSpan(
            target,
            text.slice(windowFrom, windowTo),
            maxEdits
        );
        if (!aligned) continue;
        candidates.push({
            from: windowFrom + aligned.from,
            to: windowFrom + aligned.to,
            distance: aligned.distance,
        });
        if (candidates.length > candidateLimit) return null;
    }
    return candidates;
}

// Semi-global alignment: the search window is padded on both sides, so the
// window edges are skipped for free and the traceback reports exactly which
// page characters the selection covers.
function alignedDiffSpan(target, windowText, limit) {
    const targetLength = target.length;
    const windowLength = windowText.length;
    if (targetLength > windowLength) return null;
    const rows = [];
    for (let row = 0; row <= targetLength; row += 1) {
        rows.push(new Uint16Array(windowLength + 1));
    }
    for (let row = 1; row <= targetLength; row += 1) {
        rows[row][0] = Math.min(row, limit + 1);
        for (let column = 1; column <= windowLength; column += 1) {
            const cost = target[row - 1] === windowText[column - 1] ? 0 : 1;
            rows[row][column] = Math.min(
                rows[row - 1][column] + 1,
                rows[row][column - 1] + 1,
                rows[row - 1][column - 1] + cost,
                limit + 1
            );
        }
    }
    let best = limit + 1;
    let end = -1;
    for (let column = 1; column <= windowLength; column += 1) {
        const value = rows[targetLength][column];
        if (value < best) {
            best = value;
            end = column;
        }
    }
    if (end < 0) return null;
    let row = targetLength;
    let column = end;
    let start = 0;
    while (row > 0) {
        const cost = target[row - 1] === windowText[column - 1] ? 0 : 1;
        if (column > 0
            && rows[row][column] === rows[row - 1][column - 1] + cost) {
            row -= 1;
            column -= 1;
            start = column;
            continue;
        }
        if (rows[row][column] === rows[row - 1][column] + 1) {
            row -= 1;
            continue;
        }
        if (column > 0
            && rows[row][column] === rows[row][column - 1] + 1) {
            column -= 1;
            continue;
        }
        return null;
    }
    if (end <= start) return null;
    return { distance: best, from: start, to: end };
}

function findAbbreviationSpacingMatch(
    pages,
    target,
    textQuote,
    transformText
) {
    for (const strategy of basicTextMatchStrategies()) {
        const foldedTargetIndex = (
            createAbbreviationFoldedPdfAnnotationTextIndex(
                strategy.normalizedTextForPage({ rawText: target })
            )
        );
        const foldedTarget = foldedTargetIndex.trimmedText;
        if (!foldedTarget) continue;
        const normalizedTextQuote = mapTextQuote(textQuote, value => (
            transformText(
                createAbbreviationFoldedPdfAnnotationTextIndex(
                    strategy.createSourceIndex(value).text
                ).text.trim()
            )
        ));
        const matches = [];
        for (const page of pages) {
            const sourceIndex = createAbbreviationFoldedPdfAnnotationTextIndex(
                strategy.normalizedTextForPage(page)
            );
            const normalizedText = transformText(sourceIndex.text);
            const occurrences = findTextOccurrences(
                normalizedText,
                foldedTarget,
                MAX_MATCHES
            );
            if (occurrences.truncated) throw ambiguousError();
            for (const normalizedFrom of occurrences.offsets) {
                matches.push({
                    page,
                    normalizedFrom,
                    normalizedText,
                    sourceIndex,
                });
                if (matches.length > MAX_MATCHES) throw ambiguousError();
            }
        }
        const match = selectUniqueIndexMatch(
            matches,
            foldedTarget.length,
            normalizedTextQuote
        );
        if (!match) continue;
        const sourceRange = match.sourceIndex.sourceRange(
            match.normalizedFrom,
            foldedTarget.length
        );
        const trimmedRange = foldedTargetIndex.trimmedSourceRange();
        return {
            match,
            sourceRange: {
                from: sourceRange.from,
                to: sourceRange.from
                    + trimmedRange.to
                    - trimmedRange.from,
            },
        };
    }
    return null;
}

function findMisencodedCitationMatch(
    pages,
    target,
    textQuote,
    transformText
) {
    const fragments = proseFragmentsAroundCitations(target);
    if (!fragments) return null;
    for (const strategy of basicTextMatchStrategies()) {
        const normalizedTextQuote = mapTextQuote(textQuote, value => (
            transformText(strategy.createSourceIndex(value).text.trim())
        ));
        const matches = [];
        for (const page of pages) {
            const normalizedText = transformText(
                strategy.normalizedTextForPage(page)
            );
            for (const span of misencodedCitationSpans(
                normalizedText,
                fragments
            )) {
                matches.push({
                    page,
                    normalizedFrom: span.from,
                    normalizedText,
                    normalizedLength: span.to - span.from,
                });
                if (matches.length > MAX_MATCHES) throw ambiguousError();
            }
        }
        const match = selectUniqueIndexMatch(
            matches,
            fragments.join('').length,
            normalizedTextQuote
        );
        if (!match) continue;
        const sourceIndex = strategy.createSourceIndex(match.page.rawText);
        return {
            match,
            sourceRange: sourceIndex.sourceRange(
                match.normalizedFrom,
                match.normalizedLength
            ),
        };
    }
    return null;
}

function proseFragmentsAroundCitations(target) {
    const pattern = /(^|\s)(?:\d+(?:\s*[-,]\s*\d+)*|[\[\(]\d+(?:\s*[-,]\s*\d+)*[\]\)])(?=\s|[,.;:]|$)/gu;
    const fragments = [];
    let from = 0;
    for (const match of target.matchAll(pattern)) {
        const prose = target.slice(from, match.index).trim();
        if (prose) fragments.push(prose);
        from = match.index + match[0].length;
    }
    const tail = target.slice(from).trim();
    if (tail) fragments.push(tail);
    if (fragments.length < 2
        || fragments.join('').length === target.trim().length
        || fragments.some(fragment => (
            fragment.length < MIN_PROSE_FRAGMENT_LENGTH
        ))) {
        return null;
    }
    return fragments;
}

function misencodedCitationSpans(text, fragments) {
    const spans = [];
    const occurrences = findTextOccurrences(
        text,
        fragments[0],
        MAX_MATCHES
    );
    if (occurrences.truncated) throw ambiguousError();
    for (const start of occurrences.offsets) {
        let cursor = start + fragments[0].length;
        let valid = true;
        for (let index = 1; index < fragments.length; index += 1) {
            const fragment = fragments[index];
            const gap = text.slice(
                cursor,
                cursor + MAX_MISENCODED_CITATION_GAP + fragment.length
            );
            const found = gap.indexOf(fragment);
            if (found < 0
                || found > MAX_MISENCODED_CITATION_GAP
                || /\p{L}/u.test(gap.slice(0, found))) {
                valid = false;
                break;
            }
            cursor += found + fragment.length;
        }
        if (valid) spans.push({ from: start, to: cursor });
    }
    return spans;
}

function findCrossPageMatch(
    pages,
    target,
    textQuote,
    pdfPageIndexHint,
    transformText = value => value
) {
    for (const strategy of basicTextMatchStrategies()) {
        const sequence = createCrossPageSequence(
            pages,
            strategy,
            transformText
        );
        const occurrences = findTextOccurrences(
            sequence.text,
            target,
            MAX_MATCHES
        );
        if (occurrences.truncated) throw ambiguousError();
        const matches = [];
        for (const normalizedFrom of occurrences.offsets) {
            const startPart = findCrossPagePart(
                sequence.parts,
                normalizedFrom
            );
            if (!startPart
                || (pdfPageIndexHint !== undefined
                    && startPart.page.pageIndex !== pdfPageIndexHint)) {
                continue;
            }
            const segments = crossPageSourceSegments(
                sequence,
                normalizedFrom,
                target.length
            );
            if (segments.length < 2
                || !segmentsAreAdjacent(segments)) {
                continue;
            }
            matches.push({
                normalizedFrom,
                normalizedText: sequence.text,
                page: startPart.page,
                segments,
            });
            if (matches.length > MAX_MATCHES) throw ambiguousError();
        }
        const match = selectUniqueIndexMatch(
            matches,
            target.length,
            mapTextQuote(textQuote, value => transformText(
                strategy.createSourceIndex(value).text.trim()
            ))
        );
        if (match) return match;
    }
    return null;
}

function createCrossPageSequence(
    pages,
    strategy,
    transformText
) {
    const parts = [];
    const output = [];
    let offset = 0;
    const views = createPDFPageBodyViews(pages);
    const bodyPages = views.map(view => view.page);
    for (const [pageIndex, bodyView] of views.entries()) {
        const page = bodyView.page;
        const sourceIndex = strategy.createSourceIndex(page.rawText);
        const normalizedText = transformText(
            strategy.normalizedTextForPage(page)
        );
        const contentRange = crossPageContentRange(
            bodyPages,
            pageIndex,
            normalizedText
        );
        const text = normalizedText.slice(
            contentRange.from,
            contentRange.to
        );
        if (!text) continue;
        if (output.length) {
            output.push(' ');
            offset++;
        }
        const from = offset;
        output.push(text);
        offset += text.length;
        parts.push({
            from,
            page: bodyView.original,
            bodyView,
            normalizedFrom: contentRange.from,
            to: offset,
            sourceIndex,
        });
    }
    return { parts, text: output.join('') };
}

function crossPageContentRange(
    pages,
    pageIndex,
    normalizedText
) {
    let from = 0;
    let to = normalizedText.length;
    const doi = leadingDoiLineEnd(normalizedText, from);
    if (doi !== null) from = doi;
    const pageNumber = trailingPageNumberStart(
        pages[pageIndex],
        normalizedText
    );
    if (pageNumber !== null) to = Math.min(to, pageNumber);
    const chrome = trailingPageChromeStart(pages[pageIndex], normalizedText);
    if (chrome !== null) to = Math.min(to, chrome);
    while (from < to && /^\s$/u.test(normalizedText[from])) from++;
    while (to > from && /^\s$/u.test(normalizedText[to - 1])) to--;
    return { from, to };
}

function leadingDoiLineEnd(text, from) {
    let cursor = from;
    while (cursor < text.length && /^\s$/u.test(text[cursor])) cursor++;
    const lineEnd = text.indexOf('\n', cursor);
    const line = text.slice(cursor, lineEnd < 0 ? text.length : lineEnd).trim();
    if (!/^(?:https?:\/\/)?(?:dx\.)?doi\.org\/10\.\S+$/iu.test(line)) {
        return null;
    }
    return lineEnd < 0 ? text.length : lineEnd;
}

function trailingPageNumberStart(page, normalizedText) {
    const item = [...(page?.items || [])].reverse().find(value => (
        typeof value?.text === 'string' && value.text.trim()
    ));
    if (!item || item.text.trim() !== String(page.pageIndex + 1)) {
        return null;
    }
    const normalizedNumber = String(item.text).trim();
    const end = normalizedText.trimEnd().length;
    const start = end - normalizedNumber.length;
    return start >= 0 && normalizedText.slice(start, end) === normalizedNumber
        ? start
        : null;
}

// Publisher watermarks (copyright notices, download stamps) sit after the
// body text at the foot of the page. Trailing lines that are wholly a
// watermark or page number are page chrome and are dropped from the
// cross-page sequence so a passage split by the footer stays contiguous.
function trailingPageChromeStart(page, normalizedText) {
    const items = trailingChromeItems(page);
    if (!items.length) return null;
    const end = normalizedText.trimEnd().length;
    let cursor = end;
    for (const item of items) {
        const itemText = item.text.trim();
        const start = cursor - itemText.length;
        if (start < 0
            || normalizedText.slice(start, cursor) !== itemText) {
            return null;
        }
        cursor = start;
        while (cursor > 0 && /^\s$/u.test(normalizedText[cursor - 1])) {
            cursor -= 1;
        }
    }
    return cursor < end ? cursor : null;
}

function trailingChromeItems(page) {
    const chrome = [];
    for (const line of [...pageTextLines(page)].reverse()) {
        const text = line.map(item => item.text).join('').trim();
        if (!text) continue;
        if (!isPublisherWatermarkLine(text) && !isPageNumberLine(text)) break;
        chrome.push(...[...line].reverse().filter(item => item.text.trim()));
        if (chrome.length > 40) break;
    }
    return chrome;
}

// PDF.js splits a watermark line into several items (the copyright mark, the
// year, the publisher, the printed page number), so chrome is recognized per
// visual line rather than per item.
function pageTextLines(page) {
    const lines = [];
    for (const item of page?.items || []) {
        if (typeof item?.text !== 'string') continue;
        const baseline = item.transform?.[5];
        const previous = lines.at(-1);
        if (previous && Math.abs(previous.baseline - baseline) <= 1) {
            previous.items.push(item);
            continue;
        }
        lines.push({ baseline, items: [item] });
    }
    return lines.map(line => line.items);
}

// The page-break walk only trusts a head that stops inside the page's final
// stretch. A recognized watermark run (copyright line, download stamp, page
// number) is that stretch regardless of how long the stamp is.
function pageTailIsRecognizedChrome(page, normalizedText, contentEnd) {
    const chromeStart = trailingPageChromeStart(page, normalizedText);
    return chromeStart !== null && contentEnd >= chromeStart;
}

function segmentsAreAdjacent(segments) {
    return segments.every((segment, index) => index === 0
        || segment.page.pageIndex === segments[index - 1].page.pageIndex + 1);
}

function findCrossPagePart(parts, offset) {
    let low = 0;
    let high = parts.length - 1;
    while (low <= high) {
        const middle = low + Math.floor((high - low) / 2);
        const part = parts[middle];
        if (offset < part.from) high = middle - 1;
        else if (offset >= part.to) low = middle + 1;
        else return part;
    }
    return null;
}

function crossPageSourceSegments(
    sequence,
    normalizedFrom,
    targetLength
) {
    const normalizedTo = normalizedFrom + targetLength;
    const segments = [];
    for (const part of sequence.parts) {
        const from = Math.max(normalizedFrom, part.from);
        const to = Math.min(normalizedTo, part.to);
        if (to <= from) continue;
        const sourceRange = part.sourceIndex.sourceRange(
            part.normalizedFrom + from - part.from,
            to - from
        );
        segments.push({
            page: part.page,
            sourceRanges: originalPDFBodyRanges(part.bodyView, sourceRange),
        });
    }
    return segments;
}

function locateCrossPageSegments(segments, measureText) {
    const located = segments.map(({ page, sourceRange, sourceRanges = [sourceRange], text: readingText }) => {
        const rects = locateSourceRanges(page, sourceRanges, measureText);
        if (!rects.length) return null;
        const text = readingText ?? sourceRanges.map(range => page.rawText.slice(range.from, range.to)).join('').trim();
        if (!text) return null;
        return {
            text,
            pageLabel: page.pageLabel,
            sortIndex: createSortIndex(
                page,
                sourceRanges[0].from,
                rects[0]
            ),
            position: {
                pageIndex: page.pageIndex,
                rects,
            },
        };
    });
    return located.every(Boolean) ? located : null;
}

function locateTextQuoteInIndex(index, text, {
    pdfPageIndexHint,
    sourceOffset,
    candidateQuotes,
}) {
    const target = normalizePDFSearchText(String(text || ''));
    if (!target) return null;
    const page = index.pages.find(candidate => (
        candidate.pageIndex === pdfPageIndexHint
    ));
    if (!page) return null;
    // A saved sort index pins the first PDF glyph. Recover only the context
    // that also agrees with the Markdown at that exact position.
    if (candidateQuotes && NONSPACE_CONTROL.test(page.rawText) && sourceOffset < page.rawText.length) {
        const encoded = encodedSeparatorIndex(page.rawText);
        const { from } = encoded.normalizedRangeForSourceRange(sourceOffset, sourceOffset + 1);
        if (encoded.sourceRange(from, 1).from === sourceOffset) {
            const contexts = candidateQuotes().map(quote => ({
                context: encodedSeparatorContext(encoded, from, target, quote),
            }));
            const match = uniqueEncodedContext(contexts);
            if (match) return match.context;
        }
    }
    const strategies = basicTextMatchStrategies();
    if (HAN_PAIR.test(target)) {
        strategies.push({
            target: foldHanSpacing(target),
            createSourceIndex: text => createSpaceFoldedSourceIndex(text, HAN_SPACING),
            normalizedTextForPage: page => foldHanSpacing(page.normalizedText),
        });
    }
    for (const strategy of strategies) {
        const matchTarget = strategy.target ?? target;
        const normalizedText = strategy.normalizedTextForPage(page);
        const occurrences = findTextOccurrences(
            normalizedText,
            matchTarget,
            MAX_MATCHES
        );
        if (occurrences.truncated) return null;
        const sourceIndex = strategy.createSourceIndex(page.rawText);
        const matchingOffsets = occurrences.offsets.filter(normalizedFrom => (
            sourceIndex.sourceRange(normalizedFrom, matchTarget.length).from
                === sourceOffset
        ));
        if (matchingOffsets.length !== 1) continue;
        const normalizedFrom = matchingOffsets[0];
        return normalizePDFAnnotationTextQuote({
            prefix: trailingCodePoints(
                normalizedText,
                MAX_PDF_ANNOTATION_TEXT_QUOTE_CONTEXT_CODE_POINTS,
                normalizedFrom
            ),
            suffix: leadingCodePoints(
                normalizedText,
                MAX_PDF_ANNOTATION_TEXT_QUOTE_CONTEXT_CODE_POINTS,
                normalizedFrom + matchTarget.length
            ),
        });
    }
    if (candidateQuotes && (hasFormulaMarkup(text) || SMALL_CAPS_WORD.test(text))) {
        const quote = savedCompactQuote(page, text, sourceOffset, candidateQuotes);
        if (quote) return quote;
    }
    let variants;
    try {
        variants = collectLineEndHyphenVariantMatches(
            [page],
            target,
            value => value
        );
    }
    catch (error) {
        if (error?.code === 'MKTERO_PDF_TEXT_AMBIGUOUS') return null;
        throw error;
    }
    const matching = variants.matches.filter(match => (
        match.sourceRange.from === sourceOffset
    ));
    if (matching.length !== 1) return null;
    const match = matching[0];
    return normalizePDFAnnotationTextQuote({
        prefix: trailingCodePoints(
            match.normalizedText,
            MAX_PDF_ANNOTATION_TEXT_QUOTE_CONTEXT_CODE_POINTS,
            match.normalizedFrom
        ),
        suffix: leadingCodePoints(
            match.normalizedText,
            MAX_PDF_ANNOTATION_TEXT_QUOTE_CONTEXT_CODE_POINTS,
            match.normalizedFrom + variants.targetLength
        ),
    });
}

function basicTextMatchStrategies() {
    return [
        {
            createSourceIndex: createDehyphenatedPdfAnnotationTextIndex,
            normalizedTextForPage: page => foldPDFRadicals(page.normalizedText),
        },
        {
            createSourceIndex: createHyphenPreservingPdfAnnotationTextIndex,
            normalizedTextForPage: page => foldPDFRadicals(
                createHyphenPreservingPdfAnnotationTextIndex(
                    page.rawText
                ).text
            ),
        },
    ];
}

function findLineEndHyphenVariantMatch(
    pages,
    target,
    textQuote,
    transformText
) {
    const foldedTextQuote = mapTextQuote(textQuote, value => (
        transformText(
            createHyphenFoldedPdfAnnotationTextIndex(value).text.trim()
        )
    ));
    const variants = collectLineEndHyphenVariantMatches(
        pages,
        target,
        transformText
    );
    if (!variants.targetLength) return null;
    const match = selectUniqueIndexMatch(
        variants.matches,
        variants.targetLength,
        foldedTextQuote
    );
    return match ? { match, sourceRange: match.sourceRange } : null;
}

function collectLineEndHyphenVariantMatches(
    pages,
    target,
    transformText
) {
    // Folding finds candidates; exact alignment below keeps ordinary hyphens
    // significant and resolves each PDF line-end hyphen independently.
    const foldedTarget = createHyphenFoldedPdfAnnotationTextIndex(target).text;
    if (!foldedTarget) return { matches: [], targetLength: 0 };
    const matches = [];
    for (const page of pages) {
        const rawText = foldPDFRadicals(page.rawText);
        const sourceIndex = createHyphenFoldedPdfAnnotationTextIndex(rawText);
        const normalizedSourceIndex = createPdfAnnotationTextIndex(rawText);
        const normalizedText = transformText(sourceIndex.text);
        const occurrences = findTextOccurrences(
            normalizedText,
            foldedTarget,
            MAX_MATCHES
        );
        if (occurrences.truncated) throw ambiguousError();
        for (const normalizedFrom of occurrences.offsets) {
            const sourceRange = sourceIndex.sourceRange(
                normalizedFrom,
                foldedTarget.length
            );
            if (!matchesLineEndHyphenVariants(
                normalizedSourceIndex,
                sourceRange,
                target,
                transformText
            )) {
                continue;
            }
            matches.push({
                page,
                normalizedFrom,
                normalizedText,
                sourceRange,
            });
            if (matches.length > MAX_MATCHES) throw ambiguousError();
        }
    }
    return {
        matches,
        targetLength: foldedTarget.length,
    };
}

function matchesLineEndHyphenVariants(
    sourceIndex,
    sourceRange,
    target,
    transformText
) {
    const normalizedRange = sourceIndex.normalizedRangeForSourceRange(
        sourceRange.from,
        sourceRange.to
    );
    const source = transformText(sourceIndex.text.slice(
        normalizedRange.from,
        normalizedRange.to
    ));
    let sourceOffset = 0;
    let targetOffset = 0;
    while (sourceOffset < source.length && targetOffset < target.length) {
        if (isLineEndHyphenAt(source, sourceOffset)) {
            if (target[targetOffset] === '-') targetOffset++;
            sourceOffset += 2;
            continue;
        }
        if (source[sourceOffset] !== target[targetOffset]) return false;
        sourceOffset++;
        targetOffset++;
    }
    return sourceOffset === source.length && targetOffset === target.length;
}

function isLineEndHyphenAt(text, offset) {
    return text[offset] === '-'
        && text[offset + 1] === ' '
        && isLetterCodePoint(codePointBefore(text, offset))
        && isLetterCodePoint(codePointAt(text, offset + 2));
}

function codePointBefore(text, offset) {
    if (offset <= 0) return '';
    const low = text.charCodeAt(offset - 1);
    const from = offset > 1 && low >= 0xDC00 && low <= 0xDFFF
        ? offset - 2
        : offset - 1;
    return codePointAt(text, from);
}

function codePointAt(text, offset) {
    if (offset < 0 || offset >= text.length) return '';
    return String.fromCodePoint(text.codePointAt(offset));
}

function isLetterCodePoint(character) {
    return /^\p{L}$/u.test(character);
}

function findUniqueIndexMatch(
    pages,
    target,
    normalizedTextForPage,
    textQuote,
    additionalMatches = []
) {
    const matches = additionalMatches.filter(match => !match.literal);
    for (const page of pages) {
        const normalizedText = normalizedTextForPage(page);
        const occurrences = findTextOccurrences(
            normalizedText,
            target,
            MAX_MATCHES
        );
        if (occurrences.truncated) throw ambiguousError();
        for (const normalizedFrom of occurrences.offsets) {
            matches.push({
                page,
                normalizedFrom,
                normalizedText,
            });
            if (matches.length > MAX_MATCHES) throw ambiguousError();
        }
    }
    // A literal word can occur both alone and inside a longer word in
    // the same box. Its encoded neighbors can still identify the selection.
    return selectUniqueIndexMatch(matches, target.length, textQuote, additionalMatches);
}

function selectUniqueIndexMatch(matches, targetLength, textQuote, encodedMatches = []) {
    if (matches.length <= 1) return matches[0] || null;
    const contextualMatch = findUniqueContextualMatch(
        matches,
        targetLength,
        textQuote
    ) || uniqueEncodedContext(encodedMatches);
    if (!contextualMatch) throw ambiguousError();
    return contextualMatch;
}

function findUniqueContextualMatch(matches, targetLength, textQuote) {
    if (!textQuote) return null;
    const prefixThreshold = Math.min(
        textQuote.prefix.length,
        MIN_TEXT_QUOTE_CONTEXT_MATCH_LENGTH
    );
    const suffixThreshold = Math.min(
        textQuote.suffix.length,
        MIN_TEXT_QUOTE_CONTEXT_MATCH_LENGTH
    );
    const scored = [];
    for (const match of matches) {
        const before = match.normalizedText
            .slice(0, match.normalizedFrom)
            .trimEnd();
        const after = match.normalizedText
            .slice(match.normalizedFrom + targetLength)
            .trimStart();
        const prefixScore = textQuote.prefix
            ? commonSuffixLength(before, textQuote.prefix)
            : 0;
        const suffixScore = textQuote.suffix
            ? commonPrefixLength(after, textQuote.suffix)
            : 0;
        if (prefixScore < prefixThreshold || suffixScore < suffixThreshold) {
            continue;
        }
        scored.push({ match, score: prefixScore + suffixScore });
    }
    if (!scored.length) return null;
    scored.sort((left, right) => right.score - left.score);
    if (scored.length > 1 && scored[1].score === scored[0].score) return null;
    return scored[0].match;
}

function commonPrefixLength(left, right) {
    const limit = Math.min(left.length, right.length);
    let index = 0;
    while (index < limit && left[index] === right[index]) index++;
    return index;
}

function commonSuffixLength(left, right) {
    const limit = Math.min(left.length, right.length);
    let index = 0;
    while (index < limit
        && left[left.length - 1 - index] === right[right.length - 1 - index]) {
        index++;
    }
    return index;
}

function mapTextQuote(textQuote, transformText) {
    if (!textQuote) return null;
    const prefix = transformText(foldPDFRadicals(textQuote.prefix));
    const suffix = transformText(foldPDFRadicals(textQuote.suffix));
    return prefix || suffix ? { prefix, suffix } : null;
}

function parseSortIndexSourceOffset(value, pageIndex) {
    if (!Number.isInteger(pageIndex) || pageIndex < 0) return null;
    const match = /^(\d{5})\|(\d{6})\|\d{5}$/u.exec(String(value || ''));
    if (!match || Number(match[1]) !== pageIndex) return null;
    return Number(match[2]);
}

function locateSourceRange(page, sourceRange, measureText) {
    return locateSourceRanges(page, [sourceRange], measureText);
}

function locateSourceRanges(page, sourceRanges, measureText, box = null, gaps = null) {
    const rects = [];
    let firstRange = 0;
    for (const [itemIndex, item] of page.items.entries()) {
        const gap = gaps?.get(itemIndex);
        if (gap) rects.push(gap);
        while (firstRange < sourceRanges.length
            && sourceRanges[firstRange].to <= item.sourceFrom) {
            firstRange++;
        }
        for (let index = firstRange; index < sourceRanges.length; index++) {
            const range = sourceRanges[index];
            if (range.from >= item.sourceTo) break;
            const from = Math.max(range.from, item.sourceFrom);
            const to = Math.min(range.to, item.sourceTo);
            if (to <= from || !item.text) continue;
            const rect = textItemRangeToPDFRect(page, itemIndex, {
                from: from - item.sourceFrom,
                to: to - item.sourceFrom,
            }, measureText);
            if (!rect || (box && !intersectsBox(rect, box))) {
                const missing = item.text.slice(from - item.sourceFrom, to - item.sourceFrom);
                if (/[^\s\p{M}\p{Cf}]/u.test(missing)) return [];
                continue;
            }
            rects.push(rect);
        }
    }
    return mergeLineRects(rects);
}

// Some math fonts position a separate radical at its top bar. Applying
// normal font ascent there highlights the previous line. The attached
// argument's baseline tells us how far the radical extends downwards.
function raisedRadicalHeightInEm(items, index) {
    const root = items[index];
    if (!/^√[\uFE00-\uFE0F]?$/u.test(root.text) || root.direction !== 'ltr') return null;
    let next = index + 1;
    while (next < items.length && !items[next].text) next++;
    const argument = items[next];
    if (!argument?.text.trim() || argument.direction !== 'ltr') return null;
    const metrics = textItemSpacingMetrics(root, argument);
    if (!metrics || Math.abs(metrics.gap) > metrics.previousFontHeight * 0.25) return null;
    const drop = -metrics.rise / metrics.previousFontHeight;
    if (drop < 0.5 || drop > 1.5) return null;
    return Math.max(1, drop + 0.2);
}

function textItemRangeToPDFRect(page, itemIndex, range, measureText) {
    const item = page.items[itemIndex];
    const style = page.styles[item.fontName] || {};
    const tx = transform(page.viewport.transform, item.transform);
    let angle = Math.atan2(tx[1], tx[0]);
    if (style.vertical) angle += Math.PI / 2;
    const fontHeight = Math.hypot(tx[2], tx[3]);
    if (!Number.isFinite(fontHeight) || fontHeight <= 0) return null;
    const ascent = Number.isFinite(style.ascent)
        ? style.ascent
        : Number.isFinite(style.descent)
            ? 1 + style.descent
            : 0.8;
    const radicalHeight = !style.vertical && raisedRadicalHeightInEm(page.items, itemIndex);
    const fontAscent = radicalHeight ? 0 : fontHeight * ascent;
    const boxHeight = fontHeight * (radicalHeight || 1);
    const left = angle === 0
        ? tx[4]
        : tx[4] + fontAscent * Math.sin(angle);
    const top = angle === 0
        ? tx[5] - fontAscent
        : tx[5] - fontAscent * Math.cos(angle);
    const advance = style.vertical ? item.height : item.width;
    if (!Number.isFinite(advance) || advance <= 0) return null;
    let fromRatio = textOffsetRatio(item.text, range.from, style, measureText);
    let toRatio = textOffsetRatio(item.text, range.to, style, measureText);
    if (item.direction === 'rtl') {
        [fromRatio, toRatio] = [1 - toRatio, 1 - fromRatio];
    }
    const horizontal = [Math.cos(angle), Math.sin(angle)];
    const vertical = [-Math.sin(angle), Math.cos(angle)];
    const corners = [
        viewportPoint(left, top, horizontal, vertical, advance * fromRatio, 0),
        viewportPoint(left, top, horizontal, vertical, advance * toRatio, 0),
        viewportPoint(
            left,
            top,
            horizontal,
            vertical,
            advance * toRatio,
            boxHeight
        ),
        viewportPoint(
            left,
            top,
            horizontal,
            vertical,
            advance * fromRatio,
            boxHeight
        ),
    ].map(point => inverseTransformPoint(
        page.viewport.transform,
        point
    ));
    if (!corners.every(point => point.every(Number.isFinite))) return null;
    const xs = corners.map(point => point[0]);
    const ys = corners.map(point => point[1]);
    const rect = [
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
    ];
    return rect[2] > rect[0] && rect[3] > rect[1] ? rect : null;
}

function textOffsetRatio(text, offset, style, measureText) {
    if (offset <= 0) return 0;
    if (offset >= text.length) return 1;
    const total = measureText({
        text,
        fontFamily: style.fontFamily || 'sans-serif',
    });
    const prefix = measureText({
        text: text.slice(0, offset),
        fontFamily: style.fontFamily || 'sans-serif',
    });
    if (Number.isFinite(total) && total > 0 && Number.isFinite(prefix)) {
        return Math.max(0, Math.min(1, prefix / total));
    }
    return offset / text.length;
}

function transform(left, right) {
    return [
        left[0] * right[0] + left[2] * right[1],
        left[1] * right[0] + left[3] * right[1],
        left[0] * right[2] + left[2] * right[3],
        left[1] * right[2] + left[3] * right[3],
        left[0] * right[4] + left[2] * right[5] + left[4],
        left[1] * right[4] + left[3] * right[5] + left[5],
    ];
}

function viewportPoint(left, top, horizontal, vertical, along, down) {
    return [
        left + horizontal[0] * along + vertical[0] * down,
        top + horizontal[1] * along + vertical[1] * down,
    ];
}

function inverseTransformPoint(value, point) {
    const determinant = value[0] * value[3] - value[1] * value[2];
    if (!Number.isFinite(determinant) || determinant === 0) {
        return [NaN, NaN];
    }
    const x = point[0] - value[4];
    const y = point[1] - value[5];
    return [
        (value[3] * x - value[2] * y) / determinant,
        (-value[1] * x + value[0] * y) / determinant,
    ];
}

function mergeLineRects(rects) {
    const merged = [];
    for (const rect of rects) {
        const previous = merged.at(-1);
        const sameLine = previous
            && Math.abs(previous[1] - rect[1]) <= 1
            && Math.abs(previous[3] - rect[3]) <= 1
            && rect[0] - previous[2] <= 2;
        if (sameLine) {
            previous[0] = Math.min(previous[0], rect[0]);
            previous[1] = Math.min(previous[1], rect[1]);
            previous[2] = Math.max(previous[2], rect[2]);
            previous[3] = Math.max(previous[3], rect[3]);
        }
        else {
            merged.push([...rect]);
        }
    }
    return merged;
}

function createSortIndex(page, sourceOffset, rect) {
    const pageIndex = formatSortIndexPart(page.pageIndex, 5);
    const offset = formatSortIndexPart(sourceOffset, 6);
    const top = formatSortIndexPart(
        page.viewport.height - rect[3],
        5
    );
    return `${pageIndex}|${offset}|${top}`;
}

function formatSortIndexPart(value, width) {
    const maximum = (10 ** width) - 1;
    const integer = Math.min(
        maximum,
        Math.max(0, Math.floor(value))
    );
    return String(integer).padStart(width, '0');
}

function defaultMeasureText({ text }) {
    return [...String(text)].length;
}

function validateItemID(itemID) {
    if (!Number.isSafeInteger(itemID) || itemID <= 0) {
        throw new TypeError('A PDF item ID is required');
    }
}

function validateSourceHash(value) {
    if (!/^[a-f0-9]{64}$/.test(String(value))) {
        throw new TypeError('A PDF source SHA-256 hash is required');
    }
}

function notFoundError() {
    return annotationError(
        'MKTERO_PDF_TEXT_NOT_FOUND',
        'Selected Markdown text was not found in the PDF'
    );
}

function ambiguousError() {
    return annotationError(
        'MKTERO_PDF_TEXT_AMBIGUOUS',
        'Selected Markdown text occurs multiple times in the PDF'
    );
}

function normalizeOfflineIndexError(error) {
    if (error?.code === 'MKTERO_PDF_INDEX_UNAVAILABLE'
        || error?.code === 'MKTERO_PDF_TEXT_NOT_FOUND'
        || error?.code === 'MKTERO_PDF_TEXT_AMBIGUOUS'
        || error?.name === 'AbortError') {
        return error;
    }
    return annotationError(
        'MKTERO_PDF_INDEX_UNAVAILABLE',
        'The local PDF text index is unavailable'
    );
}

function annotationError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
}

function disposedError() {
    const error = new Error('PDF annotation locator is disposed');
    error.code = 'MKTERO_PDF_INDEX_UNAVAILABLE';
    return error;
}

function throwIfAborted(signal) {
    if (!signal?.aborted) return;
    throw abortReason(signal);
}

function abortReason(signal) {
    if (signal?.reason) return signal.reason;
    const error = new Error('The operation was aborted');
    error.name = 'AbortError';
    return error;
}

function defaultCreateAbortController() {
    if (typeof globalThis.AbortController !== 'function') {
        throw new Error('AbortController is unavailable for PDF indexing');
    }
    return new globalThis.AbortController();
}
