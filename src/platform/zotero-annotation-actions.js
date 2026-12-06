import { MAX_PDF_ANNOTATION_GROUP_MEMBERS } from '../core/pdf-annotation-groups.js';
import {
    isPDFTextAnnotationType,
    isZoteroAnnotationColor,
    MAX_PDF_ANNOTATION_TEXT_LENGTH,
    normalizePDFAnnotationTextQuote,
    PDF_ANNOTATION_UNAVAILABLE,
} from '../core/pdf-annotation.js';
import {
    createDehyphenatedPdfAnnotationTextIndex,
    createHyphenPreservingPdfAnnotationTextIndex,
    normalizePdfAnnotationText,
} from '../markdown/pdf-annotation-text.js';
import { findTextOccurrences } from '../markdown/text-normalization.js';

// Long passages can be accepted after a stable single match without making
// the user wait for every remaining PDF page to finish text extraction.
const FAST_UNIQUE_MATCH_LENGTH = 160;
const FAST_UNIQUE_SETTLE_TIME = 500;
const MAX_PDF_FALLBACK_PAGES = 10_000;
const MAX_PDF_FALLBACK_PAGE_TEXT_LENGTH = 1_000_000;
const MAX_PDF_FALLBACK_TOTAL_TEXT_LENGTH = 10_000_000;
const MAX_PDF_TEXT_MATCHES = 10_000;
const MAX_LOCATED_SEGMENTS = 10_000;

export function createZoteroAnnotationActions(zotero, {
    locateText = null,
    cloneIntoReader = defaultCloneIntoReader,
    delay = defaultDelay,
    now = () => Date.now(),
    searchTimeout = 15_000,
    readerTimeout = 15_000,
} = {}) {
    const textLocator = locateText || createZoteroPDFTextLocator(zotero, {
        cloneIntoReader,
        delay,
        now,
        searchTimeout,
    });
    return {
        async openInPDF(itemID, annotationID) {
            const attachment = zotero.Items.get(itemID);
            if (!attachment?.isPDFAttachment?.()) {
                throw new Error('PDF attachment is unavailable');
            }
            const key = String(annotationID || '');
            if (!key || key.length > 128) {
                throw new Error('PDF annotation is unavailable');
            }
            if (typeof zotero.Reader?.open !== 'function') {
                throw new Error('PDF reader is unavailable');
            }
            const target = annotationTarget(zotero, itemID, key);
            if (!Number.isInteger(target.pageIndex)) {
                return zotero.Reader.open(itemID, { annotationID: key });
            }
            // A reader that is still loading has no internal reader yet, so a
            // navigation sent too early throws inside Zotero and is lost. Wait
            // for the reader, jump to the page so it is laid out, then move to
            // the annotation rectangles. A position jump also flashes the
            // highlight, which an annotation-ID jump does not.
            try {
                const reader = await openReaderWhenReady(zotero, itemID, {
                    delay,
                    now,
                    timeout: readerTimeout,
                });
                await reader.navigate({ pageIndex: target.pageIndex });
                if (target.rects) {
                    await delay(0);
                    await reader.navigate({
                        position: {
                            pageIndex: target.pageIndex,
                            rects: target.rects,
                        },
                    });
                    return undefined;
                }
            }
            catch (error) {
                zotero.logError?.(error);
            }
            return zotero.Reader.open(itemID, { annotationID: key });
        },
        async createFromText(itemID, draft, context = null) {
            const reader = context?.reader || null;
            const signal = context?.signal;
            throwIfAborted(signal);
            const { type = 'highlight' } = draft || {};
            if (!isPDFTextAnnotationType(type)) {
                throw new Error('Unsupported PDF text annotation type');
            }
            const {
                text,
                comment,
                color,
                pdfPageIndexHint,
                pdfRegion,
                textQuote,
            } = normalizeTextDraft(draft, { requireColor: true });
            const ownedAnnotationIDs = new Set(
                Array.isArray(draft?.ownedAnnotationIDs)
                    ? draft.ownedAnnotationIDs.map(String).filter(Boolean)
                    : []
            );
            const attachment = zotero.Items.get(itemID);
            if (!attachment?.isPDFAttachment?.()) {
                throw new Error('PDF attachment is unavailable');
            }
            const queries = draft.pdfTextParts || [{ text, pdfPageIndexHint, pdfRegion, textQuote }];
            const parts = [];
            for (const query of queries) {
                const locatedText = await textLocator(itemID, query.text, {
                    reader,
                    pdfPageIndexHint: query.pdfPageIndexHint,
                    ...(query.pdfRegion ? { pdfRegion: query.pdfRegion } : {}),
                    textQuote: query.textQuote,
                    ...(context?.pdfCaptionEvidence
                        ? { pdfCaptionEvidence: context.pdfCaptionEvidence }
                        : {}),
                    signal,
                });
                throwIfAborted(signal);
                if (!locatedText) return { deferred: true };
                const located = validateLocatedText(locatedText);
                const segments = located.segments || [located];
                if (draft.pdfTextParts && segments.some(segment => parts.some(previous => (
                    sameAnnotationPosition(previous.position, segment.position)
                )))) {
                    throw new Error('PDF annotation fragments resolve to the same position');
                }
                parts.push(...segments);
                if (draft.pdfTextParts && parts.length > MAX_PDF_ANNOTATION_GROUP_MEMBERS) {
                    throw new Error('Too many PDF annotation fragments');
                }
            }
            const savedParts = [];
            const createdIDs = [];
            try {
                for (const [index, part] of parts.entries()) {
                    const json = {
                        type,
                        text: part.text,
                        comment: index === 0 ? comment : '',
                        color,
                        pageLabel: part.pageLabel,
                        sortIndex: part.sortIndex,
                        position: part.position,
                    };
                    // A multipart selection owns its parts. Existing user
                    // annotations at the same positions keep their identity.
                    const existing = await findMatchingAnnotation(
                        zotero,
                        attachment,
                        json,
                        draft.pdfTextParts && parts.length > 1 ? ownedAnnotationIDs : null
                    );
                    throwIfAborted(signal);
                    if (existing) {
                        await updateMatchingAnnotation(zotero, existing, json, {
                            owned: ownedAnnotationIDs.has(
                                String(existing.key || '')
                            ),
                        });
                        savedParts.push({
                            annotation: normalizeCreatedAnnotation(existing, {
                                ...json,
                                key: existing.key,
                            }, { reused: true }),
                            reused: true,
                        });
                        continue;
                    }
                    json.key = zotero.DataObjectUtilities.generateKey();
                    let saved;
                    await withNotifierQueue(zotero, async notifierQueue => {
                        throwIfAborted(signal);
                        saved = await zotero.Annotations.saveFromJSON(
                            attachment,
                            json,
                            { notifierQueue }
                        );
                    });
                    const normalized = normalizeCreatedAnnotation(
                        saved,
                        json,
                        { reused: false }
                    );
                    savedParts.push({ annotation: normalized, reused: false });
                    createdIDs.push(normalized.id);
                }
            }
            catch (error) {
                await Promise.allSettled(createdIDs.map(annotationID => (
                    eraseAnnotationByID(zotero, itemID, annotationID)
                )));
                throw error;
            }
            const primary = savedParts[0]?.annotation;
            if (!primary) throw new Error('Invalid located PDF annotation');
            if (savedParts.length === 1) return primary;
            return {
                ...primary,
                reused: savedParts.every(part => part.reused),
                annotationIDs: savedParts.map(part => part.annotation.id),
                createdAnnotationIDs: savedParts
                    .filter(part => !part.reused)
                    .map(part => part.annotation.id),
            };
        },
        // Finds where a Markdown selection sits in the PDF without saving
        // anything, for inserting the passage into a Zotero note. Resolves
        // { parts } with one entry per PDF page, or { deferred: true } when
        // the local PDF index cannot place it yet.
        async locateSelection(itemID, draft, context = null) {
            const signal = context?.signal;
            throwIfAborted(signal);
            const {
                text,
                pdfPageIndexHint,
                pdfRegion,
                textQuote,
            } = normalizeTextDraft(draft, { requireColor: false });
            const attachment = zotero.Items.get(itemID);
            if (!attachment?.isPDFAttachment?.()) {
                throw new Error('PDF attachment is unavailable');
            }
            const locatedText = await textLocator(itemID, text, {
                reader: context?.reader || null,
                pdfPageIndexHint,
                ...(pdfRegion ? { pdfRegion } : {}),
                textQuote,
                ...(context?.pdfCaptionEvidence
                    ? { pdfCaptionEvidence: context.pdfCaptionEvidence }
                    : {}),
                signal,
            });
            throwIfAborted(signal);
            if (!locatedText) return { deferred: true };
            const located = validateLocatedText(locatedText);
            return { parts: located.segments || [located] };
        },
        async changeColor(itemID, annotationID, color) {
            const normalizedColor = String(color || '').toLowerCase();
            if (!isZoteroAnnotationColor(normalizedColor)) {
                throw new Error('Unsupported PDF annotation color');
            }
            const annotation = editableAnnotation(
                zotero,
                itemID,
                annotationID
            );
            await saveAnnotationField(
                zotero,
                annotation,
                'annotationColor',
                normalizedColor
            );
        },
        async deleteAnnotation(itemID, annotationID) {
            const annotation = editableAnnotation(
                zotero,
                itemID,
                annotationID
            );
            await withNotifierQueue(zotero, async notifierQueue => {
                await annotation.eraseTx({ notifierQueue });
            });
        },
        async updateComment(itemID, annotationID, comment) {
            const normalizedComment = String(comment ?? '');
            if (normalizedComment.length > MAX_PDF_ANNOTATION_TEXT_LENGTH) {
                throw new Error(
                    'PDF annotation comment exceeds the safety limit'
                );
            }
            const annotation = editableAnnotation(
                zotero,
                itemID,
                annotationID
            );
            await saveAnnotationField(
                zotero,
                annotation,
                'annotationComment',
                normalizedComment
            );
        },
    };
}

// Note-insertion drafts share these fields, but only annotation creation
// requires a color.
function normalizeTextDraft(draft, { requireColor }) {
    const text = String(draft?.text || '');
    const comment = String(draft?.comment || '');
    const color = String(draft?.color || '').toLowerCase();
    const pdfPageIndexHint = draft?.pdfPageIndexHint;
    const pdfRegion = normalizePDFRegion(draft?.pdfRegion);
    const textQuote = normalizePDFAnnotationTextQuote(draft?.textQuote);
    if (!text.trim()
        || text.length > MAX_PDF_ANNOTATION_TEXT_LENGTH
        || comment.length > MAX_PDF_ANNOTATION_TEXT_LENGTH) {
        throw new Error('Invalid PDF annotation text');
    }
    if (pdfPageIndexHint !== undefined
        && (!Number.isSafeInteger(pdfPageIndexHint)
            || pdfPageIndexHint < 0)) {
        throw new Error('Invalid PDF annotation page hint');
    }
    if (draft?.pdfRegion !== undefined && !pdfRegion) {
        throw new Error('Invalid PDF annotation region');
    }
    if (requireColor && !isZoteroAnnotationColor(color)) {
        throw new Error('Unsupported PDF annotation color');
    }
    return {
        text,
        comment,
        color,
        pdfPageIndexHint,
        pdfRegion,
        textQuote,
    };
}

async function findMatchingAnnotation(zotero, attachment, draft, ownedIDs = null) {
    if (typeof attachment.getAnnotations !== 'function') return null;
    await zotero.Items.loadDataTypes?.([attachment], ['childItems']);
    const annotations = attachment.getAnnotations(false);
    if (!Array.isArray(annotations) || annotations.length > 5_000) return null;
    await zotero.Items.loadDataTypes?.(
        annotations,
        ['annotation', 'annotationDeferred']
    );
    return annotations.find(annotation => (
        annotation?.annotationType === draft.type
        && (!ownedIDs || ownedIDs.has(String(annotation.key || '')))
        && annotation.annotationText === draft.text
        && annotation.isEditable?.() !== false
        && sameAnnotationPosition(
            annotation.annotationPosition,
            draft.position
        )
    )) || null;
}

// A reused annotation the user made in Zotero keeps its note when the draft
// has none: highlighting the same text again must not erase it. Only a
// highlight this extension created takes an empty note, which is how a note
// cleared in the reader reaches the PDF.
async function updateMatchingAnnotation(
    zotero,
    annotation,
    draft,
    { owned = false } = {}
) {
    const comment = String(annotation.annotationComment || '');
    const color = String(annotation.annotationColor || '').toLowerCase();
    const nextComment = draft.comment || owned ? draft.comment : comment;
    if (comment === nextComment && color === draft.color) return;
    const previousComment = annotation.annotationComment;
    const previousColor = annotation.annotationColor;
    try {
        await withNotifierQueue(zotero, async notifierQueue => {
            annotation.annotationComment = nextComment;
            annotation.annotationColor = draft.color;
            await annotation.saveTx({
                skipDateModifiedUpdate: true,
                notifierQueue,
            });
        });
    }
    catch (error) {
        annotation.annotationComment = previousComment;
        annotation.annotationColor = previousColor;
        throw error;
    }
}

function sameAnnotationPosition(value, expected) {
    const position = parseAnnotationPosition(value, null);
    if (!position || position.pageIndex !== expected.pageIndex) return false;
    const rects = position.rects;
    return Array.isArray(rects)
        && rects.length === expected.rects.length
        && rects.every((rect, index) => (
            Array.isArray(rect)
            && rect.length === 4
            && rect.every((coordinate, coordinateIndex) => (
                coordinate === expected.rects[index][coordinateIndex]
            ))
        ));
}

function normalizePDFRegion(value) {
    if (value === undefined || value === null) return null;
    const pageIndex = value?.pageIndex;
    const bbox = value?.bbox;
    if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) return null;
    if (!Array.isArray(bbox) || bbox.length !== 4) return null;
    if (!bbox.every(coordinate => (
        Number.isFinite(coordinate)
        && coordinate >= 0
        && coordinate <= 1000
    ))) {
        return null;
    }
    if (bbox[0] >= bbox[2] || bbox[1] >= bbox[3]) return null;
    return { pageIndex, bbox: [...bbox] };
}

function validateLocatedText(value) {
    const located = validateLocatedSegment(value);
    if (value?.segments === undefined) return located;
    if (!Array.isArray(value.segments)
        || value.segments.length < 2
        || value.segments.length > MAX_LOCATED_SEGMENTS) {
        throw new Error('Invalid located PDF annotation');
    }
    return {
        ...located,
        segments: value.segments.map(validateLocatedSegment),
    };
}

function validateLocatedSegment(value) {
    const text = String(value?.text || '');
    const pageLabel = String(value?.pageLabel || '');
    const sortIndex = String(value?.sortIndex || '');
    const pageIndex = value?.position?.pageIndex;
    const rects = value?.position?.rects;
    if (!text.trim()
        || text.length > MAX_PDF_ANNOTATION_TEXT_LENGTH
        || pageLabel.length > 1_000
        || !sortIndex
        || sortIndex.length > 1_000
        || !Number.isInteger(pageIndex)
        || pageIndex < 0
        || !Array.isArray(rects)
        || !rects.length
        || rects.length > 10_000
        || !rects.every(validRect)) {
        throw new Error('Invalid located PDF annotation');
    }
    return {
        text,
        pageLabel,
        sortIndex,
        position: {
            pageIndex,
            rects: rects.map(rect => [...rect]),
        },
    };
}

async function eraseAnnotationByID(zotero, itemID, annotationID) {
    try {
        const annotation = editableAnnotation(zotero, itemID, annotationID);
        await withNotifierQueue(zotero, async notifierQueue => {
            await annotation.eraseTx({ notifierQueue });
        });
    }
    catch {
        // Best-effort rollback after a multi-page annotation save fails.
    }
}

function validRect(rect) {
    return Array.isArray(rect)
        && rect.length === 4
        && rect.every(value => (
            Number.isFinite(value) && Math.abs(value) <= 1_000_000
        ))
        && rect[2] > rect[0]
        && rect[3] > rect[1];
}

function normalizeCreatedAnnotation(annotation, fallback, { reused }) {
    const position = parseAnnotationPosition(
        annotation?.annotationPosition,
        fallback.position
    );
    return {
        id: String(annotation?.key || fallback.key),
        source: 'zotero',
        type: String(annotation?.annotationType || fallback.type),
        text: String(annotation?.annotationText || fallback.text),
        comment: String(annotation?.annotationComment ?? fallback.comment),
        color: String(annotation?.annotationColor || fallback.color).toLowerCase(),
        pageLabel: String(
            annotation?.annotationPageLabel ?? fallback.pageLabel
        ),
        pageIndex: position.pageIndex,
        sortIndex: String(
            annotation?.annotationSortIndex || fallback.sortIndex
        ),
        reused,
    };
}

function parseAnnotationPosition(value, fallback) {
    try {
        const position = typeof value === 'string' ? JSON.parse(value) : value;
        return position && Number.isInteger(position.pageIndex)
            ? position
            : fallback;
    }
    catch {
        return fallback;
    }
}

export function createZoteroPDFTextLocator(zotero, {
    cloneIntoReader = defaultCloneIntoReader,
    delay = defaultDelay,
    now = () => Date.now(),
    searchTimeout = 15_000,
} = {}) {
    return async (itemID, text, {
        reader: openedReader = null,
        pdfPageIndexHint = null,
    } = {}) => {
        const timeout = Number.isFinite(searchTimeout)
            ? Math.max(1_000, Math.min(searchTimeout, 60_000))
            : 15_000;
        const reader = readerForItem(zotero, itemID, openedReader);
        if (!reader) return null;
        return locateTextInReader(reader, text, {
            cloneIntoReader,
            delay,
            now,
            timeout,
            pdfPageIndexHint,
        });
    };
}

async function locateTextInReader(reader, text, options) {
    const readerFrame = reader?._iframe;
    const previousDocShellState = readerFrame?.docShellIsActive;
    if (readerFrame && typeof previousDocShellState === 'boolean') {
        readerFrame.docShellIsActive = true;
    }
    try {
        return await locateTextInActiveReader(reader, text, options);
    }
    finally {
        if (readerFrame && typeof previousDocShellState === 'boolean') {
            readerFrame.docShellIsActive = previousDocShellState;
        }
    }
}

async function locateTextInActiveReader(reader, text, {
    cloneIntoReader,
    delay,
    now,
    timeout,
    pdfPageIndexHint,
}) {
    const waitOptions = { delay, now, timeout };
    await waitForReaderPromise(reader._initPromise, waitOptions);
    const internalReader = reader._internalReader;
    const view = internalReader?._primaryView;
    await waitForReaderPromise(view?.initializedPromise, waitOptions);
    if (!view || typeof view.setFindState !== 'function') {
        throw annotationSyncError(
            'MKTERO_PDF_READER_UNAVAILABLE',
            'Zotero PDF text search is unavailable'
        );
    }
    throwIfReaderClosed(view);

    const previousFindState = view._findState || inactiveFindState();
    let searchError = null;
    try {
        return await locatePDFTextInView(view, reader, text, {
            cloneIntoReader,
            delay,
            now,
            timeout,
            pdfPageIndexHint,
        });
    }
    catch (error) {
        searchError = error;
        throw error;
    }
    finally {
        try {
            await setReaderFindState(
                view,
                reader,
                previousFindState,
                cloneIntoReader
            );
        }
        catch (error) {
            if (!searchError) throw error;
        }
    }
}

async function locatePDFTextInView(view, reader, text, options) {
    const search = await findPDFTextSearchResult(view, reader, text, options);
    if (!search.result.total) throw notFoundPDFTextError();
    const annotation = await selectPDFTextAnnotation(
        view,
        search.activeQuery,
        search.result,
        options.pdfPageIndexHint,
        options
    );
    return search.usedNormalizedQuery
        ? { ...annotation, text }
        : annotation;
}

async function findPDFTextSearchResult(view, reader, text, options) {
    let result = requirePDFTextSearchResult(await runPDFTextSearch(
        view,
        reader,
        text,
        { ...options, allowNormalizedFallback: true }
    ));
    let usedNormalizedQuery = false;
    let activeQuery = text;
    if (!result.total) {
        const fallback = result.normalizedFallback
            || findNormalizedPDFSearchQuery(view, text);
        if (fallback.ambiguous) throw ambiguousPDFTextError();
        if (fallback.query) {
            usedNormalizedQuery = true;
            activeQuery = normalizePDFSearchQueryForZotero(
                fallback.query
            );
            result = requirePDFTextSearchResult(await runPDFTextSearch(
                view,
                reader,
                activeQuery,
                options
            ));
        }
    }
    return { result, activeQuery, usedNormalizedQuery };
}

async function runPDFTextSearch(view, reader, query, {
    cloneIntoReader,
    delay,
    now,
    timeout,
    allowNormalizedFallback = false,
}) {
    await setReaderFindState(view, reader, {
        active: true,
        query,
        highlightAll: false,
        caseSensitive: false,
        entireWord: false,
        index: null,
        result: null,
    }, cloneIntoReader);
    return waitForPDFTextResult(
        view,
        query,
        { delay, now, timeout, allowNormalizedFallback }
    );
}

async function selectPDFTextAnnotation(
    view,
    activeQuery,
    result,
    pdfPageIndexHint,
    { delay, now, timeout }
) {
    if (result.total === 1) return result.annotation;
    if (pdfPageIndexHint === null) throw ambiguousPDFTextError();
    const completedResult = requirePDFTextSearchResult(
        await waitForCompletedPDFTextResult(
            view,
            activeQuery,
            { delay, now, timeout }
        )
    );
    if (!completedResult.total) throw notFoundPDFTextError();
    if (completedResult.total === 1) return completedResult.annotation;
    return findUniquePDFTextResultOnPage(
        view,
        activeQuery,
        completedResult,
        pdfPageIndexHint,
        { delay, now, timeout }
    );
}

function requirePDFTextSearchResult(result) {
    if (result) return result;
    throw annotationSyncError(
        'MKTERO_PDF_TEXT_SEARCH_TIMEOUT',
        'Timed out while locating text in the PDF'
    );
}

function notFoundPDFTextError() {
    return annotationSyncError(
        'MKTERO_PDF_TEXT_NOT_FOUND',
        'Selected Markdown text was not found in the PDF'
    );
}

async function setReaderFindState(view, reader, state, cloneIntoReader) {
    throwIfReaderClosed(view);
    const readerState = cloneIntoReader(state, reader?._iframeWindow);
    try {
        await view.setFindState(readerState);
    }
    catch (error) {
        throwIfReaderClosed(view);
        throw error;
    }
}

function defaultCloneIntoReader(value, target) {
    if (!target
        || typeof Components === 'undefined'
        || typeof Components.utils?.cloneInto !== 'function') {
        return value;
    }
    return Components.utils.cloneInto(value, target);
}

function findNormalizedPDFSearchQuery(view, text, tracker = null) {
    throwIfReaderClosed(view);
    const pages = view?._findController?._pageContents;
    if (tracker?.status === 'ambiguous') {
        return { query: null, ambiguous: true, unavailable: false };
    }
    if (tracker?.status === 'unavailable') {
        return { query: null, ambiguous: false, unavailable: true };
    }
    if (!Array.isArray(pages)) {
        return { query: null, ambiguous: false, unavailable: false };
    }
    if (pages.length > MAX_PDF_FALLBACK_PAGES) {
        if (tracker) tracker.status = 'unavailable';
        return { query: null, ambiguous: false, unavailable: true };
    }
    const target = tracker?.target ?? normalizePdfAnnotationText(text);
    if (!target) {
        return { query: null, ambiguous: false, unavailable: false };
    }
    let totalTextLength = tracker?.totalTextLength || 0;
    let query = tracker?.query || null;
    let matchCount = tracker?.matchCount || 0;
    const firstPageIndex = tracker?.nextPageIndex || 0;
    for (let pageIndex = firstPageIndex;
        pageIndex < pages.length;
        pageIndex++) {
        const page = pages[pageIndex];
        if (page == null) {
            if (tracker) break;
            continue;
        }
        if (typeof page !== 'string'
            || page.length > MAX_PDF_FALLBACK_PAGE_TEXT_LENGTH) {
            if (tracker) tracker.status = 'unavailable';
            return { query: null, ambiguous: false, unavailable: true };
        }
        totalTextLength += page.length;
        if (totalTextLength > MAX_PDF_FALLBACK_TOTAL_TEXT_LENGTH) {
            if (tracker) tracker.status = 'unavailable';
            return { query: null, ambiguous: false, unavailable: true };
        }
        const pageMatch = findNormalizedTextOnPDFPage(page, text, target);
        if (pageMatch.ambiguous) {
            if (tracker) tracker.status = 'ambiguous';
            return { query: null, ambiguous: true, unavailable: false };
        }
        if (pageMatch.matched) {
            matchCount++;
            if (matchCount > 1) {
                if (tracker) tracker.status = 'ambiguous';
                return { query: null, ambiguous: true, unavailable: false };
            }
            query = pageMatch.query || query;
        }
        if (tracker) {
            tracker.nextPageIndex = pageIndex + 1;
            tracker.totalTextLength = totalTextLength;
            tracker.query = query;
            tracker.matchCount = matchCount;
        }
    }
    return { query, ambiguous: false, unavailable: false };
}

function normalizePDFSearchQueryForZotero(query) {
    // PDF.js processes character replacements in one pass. A U+2011 in PDF
    // page text becomes U+2010 through NFKC, while a U+2010 in a new search
    // query takes an earlier branch and becomes an ASCII hyphen. Re-encode
    // the fallback as U+2011 so its next PDF.js pass produces the page's
    // existing U+2010 instead.
    return String(query).replaceAll('\u2010', '\u2011');
}

function findNormalizedTextOnPDFPage(page, text, target) {
    const createIndexes = [
        createDehyphenatedPdfAnnotationTextIndex,
        createHyphenPreservingPdfAnnotationTextIndex,
    ];
    for (const createIndex of createIndexes) {
        const result = findNormalizedTextInPDFPageIndex(
            page,
            text,
            target,
            createIndex(page)
        );
        if (result.matched || result.ambiguous) return result;
    }
    return { matched: false, query: null, ambiguous: false };
}

function findNormalizedTextInPDFPageIndex(page, text, target, index) {
    const occurrences = findTextOccurrences(index.text, target, 2);
    if (occurrences.truncated || occurrences.offsets.length > 1) {
        return { matched: false, query: null, ambiguous: true };
    }
    if (!occurrences.offsets.length) {
        return { matched: false, query: null, ambiguous: false };
    }
    const range = index.sourceRange(occurrences.offsets[0], target.length);
    const candidate = page.slice(range.from, range.to);
    return {
        matched: true,
        query: candidate && candidate !== text ? candidate : null,
        ambiguous: false,
    };
}

function createNormalizedPDFSearchTracker(text) {
    // Zotero fills _pageContents sequentially. Preserve progress so polling a
    // slow or oversized document does not normalize earlier pages repeatedly.
    return {
        target: normalizePdfAnnotationText(text),
        nextPageIndex: 0,
        totalTextLength: 0,
        query: null,
        matchCount: 0,
        status: 'active',
    };
}

function annotationTarget(zotero, itemID, key) {
    const empty = { pageIndex: null, rects: null };
    try {
        const attachment = zotero.Items?.get?.(itemID);
        const item = zotero.Items?.getByLibraryAndKey?.(
            attachment?.libraryID,
            key
        );
        const raw = item?.annotationPosition;
        if (!raw) return empty;
        const position = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const pageIndex = position?.pageIndex;
        if (!Number.isInteger(pageIndex) || pageIndex < 0) return empty;
        const rects = position.rects;
        return {
            pageIndex,
            rects: Array.isArray(rects)
                && rects.length > 0
                && rects.length <= 10_000
                && rects.every(validRect)
                ? rects.map(rect => [...rect])
                : null,
        };
    }
    catch {
        return empty;
    }
}

// Reader.open returns nothing when it only selects an existing but unloaded
// tab; the reader instance then appears a moment later.
async function openReaderWhenReady(zotero, itemID, waitOptions) {
    let reader = await zotero.Reader.open(itemID);
    reader ||= await waitForReaderValue(
        () => readerForItem(zotero, itemID, null),
        waitOptions
    );
    if (typeof reader.navigate !== 'function') {
        throw new Error('PDF reader navigation is unavailable');
    }
    await waitForReaderPromise(reader._initPromise, waitOptions);
    const view = reader._internalReader?._primaryView;
    if (view) await waitForReaderPromise(view.initializedPromise, waitOptions);
    return reader;
}

async function waitForReaderValue(read, { delay, now, timeout }) {
    const startedAt = now();
    while (now() - startedAt <= timeout) {
        const value = read();
        if (value) return value;
        await delay(25);
    }
    throw annotationSyncError(
        'MKTERO_PDF_READER_UNAVAILABLE',
        'Zotero PDF reader initialization timed out'
    );
}

function readerForItem(zotero, itemID, openedReader) {
    if (openedReader?.itemID === itemID) return openedReader;
    return zotero.Reader?._readers?.find(reader => (
        reader?.itemID === itemID
    )) || null;
}

async function waitForPDFTextResult(view, text, {
    delay,
    now,
    timeout,
    allowNormalizedFallback = false,
}) {
    const startedAt = now();
    let stableMatch = null;
    let stableSince = null;
    let stableNormalizedQuery = null;
    let stableNormalizedSince = null;
    const normalizedFallbackTracker = allowNormalizedFallback
        ? createNormalizedPDFSearchTracker(text)
        : null;
    while (now() - startedAt <= timeout) {
        const result = currentFindResult(view, text);
        if (result?.total > 1) return result;
        if (result && pdfSearchCompleted(view, text)) return result;
        if (normalizedFallbackTracker) {
            const normalizedFallback = findNormalizedPDFSearchQuery(
                view,
                text,
                normalizedFallbackTracker
            );
            if (normalizedFallback.ambiguous) {
                return {
                    ...(result || { total: 0 }),
                    normalizedFallback,
                };
            }
            if (normalizedFallback.unavailable) {
                stableNormalizedQuery = null;
                stableNormalizedSince = null;
            }
            else if (normalizedFallback.query) {
                if (normalizedFallback.query !== stableNormalizedQuery) {
                    stableNormalizedQuery = normalizedFallback.query;
                    stableNormalizedSince = now();
                }
                if (pdfPageTextExtractionCompleted(view)
                    || (isStrongUniqueMatch(text)
                        && now() - stableNormalizedSince
                            >= FAST_UNIQUE_SETTLE_TIME)) {
                    return {
                        ...(result || { total: 0 }),
                        normalizedFallback,
                    };
                }
            }
        }
        if (result?.total === 1
            && result.annotation
            && isStrongUniqueMatch(text)) {
            const match = annotationMatchKey(result.annotation);
            if (match !== stableMatch) {
                stableMatch = match;
                stableSince = now();
            }
            if (now() - stableSince >= FAST_UNIQUE_SETTLE_TIME) {
                return result;
            }
        }
        else {
            stableMatch = null;
            stableSince = null;
        }
        await delay(25);
    }
    return null;
}

async function waitForCompletedPDFTextResult(view, text, {
    delay,
    now,
    timeout,
}) {
    const startedAt = now();
    while (now() - startedAt <= timeout) {
        const result = currentFindResult(view, text);
        if (result && pdfSearchCompleted(view, text)) return result;
        await delay(25);
    }
    return null;
}

async function findUniquePDFTextResultOnPage(
    view,
    text,
    initialResult,
    pdfPageIndexHint,
    waitOptions
) {
    const total = initialResult.total;
    if (!Number.isSafeInteger(total)
        || total < 2
        || total > MAX_PDF_TEXT_MATCHES
        || !Number.isSafeInteger(initialResult.index)
        || initialResult.index < 0
        || initialResult.index >= total
        || typeof view.findNext !== 'function') {
        throw ambiguousPDFTextError();
    }
    let expectedIndex = initialResult.index;
    let matchedAnnotation = null;
    const traversalOptions = {
        ...waitOptions,
        deadline: waitOptions.now() + waitOptions.timeout,
    };
    for (let visited = 0; visited < total; visited++) {
        const details = await waitForPDFResultAtIndex(
            view,
            text,
            expectedIndex,
            total,
            pdfPageIndexHint,
            traversalOptions
        );
        if (!details) {
            throw annotationSyncError(
                'MKTERO_PDF_TEXT_SEARCH_TIMEOUT',
                'Timed out while locating text in the PDF'
            );
        }
        if (details.malformed) throw ambiguousPDFTextError();
        if (details.pageIndex === pdfPageIndexHint) {
            if (matchedAnnotation) throw ambiguousPDFTextError();
            matchedAnnotation = details.result.annotation;
        }
        if (visited === total - 1) break;
        try {
            await view.findNext();
        }
        catch {
            throw ambiguousPDFTextError();
        }
        expectedIndex = (expectedIndex + 1) % total;
    }
    if (!matchedAnnotation) {
        throw annotationSyncError(
            'MKTERO_PDF_TEXT_NOT_FOUND',
            'Selected Markdown text was not found on the expected PDF page'
        );
    }
    return matchedAnnotation;
}

async function waitForPDFResultAtIndex(
    view,
    text,
    expectedIndex,
    expectedTotal,
    pdfPageIndexHint,
    { delay, now, deadline }
) {
    while (now() <= deadline) {
        const result = currentFindResult(view, text);
        if (result?.total === expectedTotal
            && result.index === expectedIndex) {
            const resultPageIndex = validPDFPageIndex(result.pageIndex)
                ? result.pageIndex
                : null;
            const annotationPageIndex = validPDFPageIndex(
                result.annotation?.position?.pageIndex
            )
                ? result.annotation.position.pageIndex
                : null;
            if (result.annotation
                && resultPageIndex !== null
                && annotationPageIndex !== null
                && resultPageIndex !== annotationPageIndex) {
                return { malformed: true };
            }
            const pageIndex = resultPageIndex ?? annotationPageIndex;
            if (pageIndex !== null
                && (pageIndex !== pdfPageIndexHint || result.annotation)) {
                return { result, pageIndex, malformed: false };
            }
            if (result.annotation && pageIndex === null) {
                return { malformed: true };
            }
        }
        await delay(25);
    }
    return null;
}

function validPDFPageIndex(value) {
    return Number.isSafeInteger(value) && value >= 0;
}

function ambiguousPDFTextError() {
    return annotationSyncError(
        'MKTERO_PDF_TEXT_AMBIGUOUS',
        'Selected Markdown text occurs more than once in the PDF'
    );
}

function throwIfReaderClosed(view) {
    try {
        if (typeof Components !== 'undefined'
            && Components.utils?.isDeadWrapper?.(view)) {
            throw readerUnavailableError();
        }
        // Accessing either property throws when the reader window has been
        // destroyed and its wrapper is already dead.
        void view?._findState;
        void view?._findController;
    }
    catch (error) {
        if (error?.code === 'MKTERO_PDF_READER_UNAVAILABLE') throw error;
        throw readerUnavailableError();
    }
}

function readerUnavailableError() {
    return annotationSyncError(
        'MKTERO_PDF_READER_UNAVAILABLE',
        'Zotero PDF text search is unavailable'
    );
}

function pdfPageTextExtractionCompleted(view) {
    throwIfReaderClosed(view);
    const controller = view?._findController;
    const extraction = controller?._extractTextPromises;
    const pages = controller?._pageContents;
    if (!Array.isArray(extraction)
        || !extraction.length
        || !Array.isArray(pages)) {
        return false;
    }
    for (let index = 0; index < extraction.length; index++) {
        if (typeof pages[index] !== 'string') return false;
    }
    return true;
}

function currentFindResult(view, text) {
    throwIfReaderClosed(view);
    const state = view?._findState;
    if (!state?.active || state.query !== text || !state.result) return null;
    const result = state.result;
    if (!Number.isInteger(result.total) || result.total < 0) return null;
    if (result.total === 1 && !result.annotation) return null;
    return result;
}

function isStrongUniqueMatch(text) {
    return String(text || '').replace(/\s+/gu, ' ').trim().length
        >= FAST_UNIQUE_MATCH_LENGTH;
}

function annotationMatchKey(annotation) {
    return JSON.stringify({
        text: annotation?.text,
        pageLabel: annotation?.pageLabel,
        sortIndex: annotation?.sortIndex,
        position: annotation?.position,
    });
}

function pdfSearchCompleted(view, text) {
    throwIfReaderClosed(view);
    const controller = view?._findController;
    const pending = controller?._pendingFindMatches;
    return controller?.state?.query === text
        && controller._dirtyMatch === false
        && !controller._findTimeout
        && Number.isInteger(pending?.size)
        && pending.size === 0;
}

async function waitForReaderPromise(promise, { delay, now, timeout }) {
    let state = 'pending';
    let value;
    let failure;
    Promise.resolve(promise).then(
        result => {
            state = 'fulfilled';
            value = result;
        },
        error => {
            state = 'rejected';
            failure = error;
        }
    );
    await Promise.resolve();
    const startedAt = now();
    while (state === 'pending' && now() - startedAt <= timeout) {
        await delay(25);
    }
    if (state === 'pending') {
        throw annotationSyncError(
            'MKTERO_PDF_READER_UNAVAILABLE',
            'Zotero PDF reader initialization timed out'
        );
    }
    if (state === 'rejected') throw failure;
    return value;
}

function inactiveFindState() {
    return {
        active: false,
        query: '',
        highlightAll: true,
        caseSensitive: false,
        entireWord: false,
        index: null,
        result: null,
    };
}

function annotationSyncError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
}

function defaultDelay(milliseconds) {
    return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function throwIfAborted(signal) {
    if (!signal?.aborted) return;
    if (signal.reason) throw signal.reason;
    const error = new Error('The operation was aborted');
    error.name = 'AbortError';
    throw error;
}

async function saveAnnotationField(zotero, annotation, field, value) {
    const previousValue = annotation[field];
    try {
        await withNotifierQueue(zotero, async notifierQueue => {
            annotation[field] = value;
            await annotation.saveTx({
                skipDateModifiedUpdate: true,
                notifierQueue,
            });
        });
    }
    catch (error) {
        annotation[field] = previousValue;
        throw error;
    }
}

function editableAnnotation(zotero, itemID, annotationID) {
    const attachment = zotero.Items.get(itemID);
    const key = String(annotationID || '');
    const annotation = attachment && key
        ? zotero.Items.getByLibraryAndKey(attachment.libraryID, key)
        : null;
    if (!annotation?.isAnnotation?.()
        || annotation.parentID !== attachment.id
        || !annotation.isEditable?.()) {
        const error = new Error('PDF annotation is unavailable or read-only');
        error.code = PDF_ANNOTATION_UNAVAILABLE;
        throw error;
    }
    return annotation;
}

async function withNotifierQueue(zotero, action) {
    const notifierQueue = new zotero.Notifier.Queue();
    try {
        await action(notifierQueue);
    }
    finally {
        await zotero.Notifier.commit(notifierQueue);
    }
}
