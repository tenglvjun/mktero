import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { commonmarkLanguage, markdown } from '@codemirror/lang-markdown';
import { Language } from '@codemirror/language';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { GFM } from '@lezer/markdown';
import {
    createEmptyAnnotationOverlay,
} from '../core/markdown-annotation-overlay.js';
import {
    createMarkdownAnnotationTextQuote,
    MAX_MARKDOWN_ANNOTATION_SEGMENTS,
} from '../core/markdown-local-annotations.js';
import {
    resolveSourceMapSelectionLocation,
} from '../core/markdown-source-map.js';
import {
    findMarkdownPageMarkers,
    resolvePageMarkerSourceLocation,
} from '../core/markdown-page-markers.js';
import { sourceReadingFraction } from '../core/source-peek.js';
import { createLocalization } from '../i18n/localization.js';
import { normalizeChromeRanges, subtractChromeRanges } from '../markdown/chrome-ranges.js';
import { createEvidenceSnippet } from '../markdown/markdown-evidence.js';
import { displayMathExtension } from '../markdown/markdown-math-blocks.js';
import {
    noteMathSegmentsText,
    noteSegmentTextKey,
    selectionMathSegmentsForRanges,
    visibleMarkdownTextForRanges,
} from '../markdown/markdown-visible-text.js';
import {
    computeDocumentFigures,
} from '../markdown/markdown-analysis-cache.js';
import {
    codeMirrorCopyPayload,
    readerPassageCopy,
    renderedSelectionCopy,
} from './reader-copy-html.js';
import {
    createInlineRenderingExtension,
    expandMarkdownSectionAt,
    markdownSectionExpandEffect,
    pointerTouchesRect,
    readerDocumentAnalyses,
    refreshInlineRendering,
    selectedMarkdownAnnotation,
    selectionAnchor,
    selectionMarkdownPosition,
    setAnnotationOverlay,
    setChromeRanges,
    setDocumentTitle,
    setCorrectionRenderingState,
    setFigureHighlight,
    setFigureViews,
    setInlineEditingRange,
    setPendingFigures,
    setRestoredFigures,
    setReferenceHighlight,
    setTableHighlight,
    setTranslationRanges,
    setTranslationPlaceholders,
    setTranslationFailures,
    setTranslationPairs,
    setTranslationPairHighlight,
    setTranslationSelection,
    selectionNodeInEditor,
} from './inline-rendering.js';
import { createImagePreview } from './image-preview.js';
import { createCitationPopup } from './citation-popup.js';
import { clearReaderTextSelection, rootSelectionFor } from './root-selection.js';
import { createCaptionSelectionController } from './caption-selection-controller.js';
import { annotationErrorKey, createAnnotationPopup, selectionAnnotationDraft } from './annotation-popup.js';
import { createAnnotationToolController } from './annotation-tool-controller.js';
import { createTranslationSourcePopup } from './translation-source-popup.js';
import { selectedTableCellRanges } from './rendered-source-alignment.js';
import {
    COPY_FAILED,
    createCopyDelivery,
} from './copy-delivery.js';
import {
    isCorrectionInteractionTarget,
    isEditableTextCorrectionBlock,
} from './correction-interactions.js';
import { createFigurePreviewPopup } from './figure-preview-popup.js';
import { createTablePreviewPopup } from './table-preview-popup.js';
import {
    createDocumentSearchHighlightExtension,
    setDocumentSearchHighlight,
} from './document-search-highlight.js';
import {
    createSelectionFlashExtension,
    setRetainedSelection,
    setSelectionFlash,
} from './selection-flash.js';
import { readerPointerSelectionExtension, selectionViewportMoved } from './reader-selection-style.js';

const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
// Configure display math before CodeMirror adds its mixed HTML parser.
const readerMarkdownLanguage = markdown({
    base: new Language(
        commonmarkLanguage.data,
        commonmarkLanguage.parser.configure(displayMathExtension),
        [],
        commonmarkLanguage.name
    ),
    extensions: [GFM],
});

// How long after a same-text refresh the editor's scroll is treated as
// CodeMirror restoring its anchor rather than the reader scrolling.
const SAME_TEXT_REFRESH_SCROLL_MS = 250;

function editorClock() {
    return globalThis.performance?.now?.() ?? Date.now();
}
const editorNavigationMeasureKey = {};
// A jump sets scrollTop, then Zotero's offscreen-viewport repair and
// CodeMirror's scroll anchor can put the old position back. Hold the
// target across that frame so the jump the reader asked for stays put.
const NAVIGATION_REVEAL_MS = 500;
const navigationReveals = new WeakMap();
// One stable identity for "no ranges", so the rendering field can skip a
// rebuild when a model update carries nothing new.
const NO_EDITOR_RANGES = Object.freeze([]);
const DOM_GLOBAL_NAMES = [
    'document',
    'window',
    'Window',
    'getComputedStyle',
    'IntersectionObserver',
    'MutationObserver',
    'ResizeObserver',
];
const DOM_ACTIVATION_EVENTS = [
    'beforeinput',
    'click',
    'compositionend',
    'compositionstart',
    'compositionupdate',
    'copy',
    'cut',
    'dragstart',
    'drop',
    'focusin',
    'input',
    'keydown',
    'keyup',
    'mousedown',
    'paste',
    'pointerdown',
    'scroll',
    'wheel',
];
let activeDOMWindow = null;
const domWindowReferences = new Map();
let previousDOMGlobals = null;

const NAVIGATION_HISTORY_LIMIT = 50;
// A jump that lands within this distance of the previous entry is the same
// place to the reader, so it must not add a second back step.
const NAVIGATION_SAME_POSITION_PX = 24;
// Ctrl/Cmd+C reaches the copy event in the same task on Windows and macOS.
// The wait only has to outlast that, not a slow machine's paint.
const COPY_SHORTCUT_GRACE_MS = 200;

function overlaps(left, right) {
    return left.from < right.to && left.to > right.from;
}

function validReaderRange(range, bounds) {
    return Number.isSafeInteger(range?.from) && Number.isSafeInteger(range?.to)
        && range.from >= bounds.from && range.to <= bounds.to && range.from < range.to;
}

function translatedSelectionRanges(view, range) {
    const startElement = range.startContainer.nodeType === 1
        ? range.startContainer
        : range.startContainer.parentElement;
    const endElement = range.endContainer.nodeType === 1
        ? range.endContainer
        : range.endContainer.parentElement;
    const startCaption = startElement?.closest?.('figcaption');
    const endCaption = endElement?.closest?.('figcaption');
    if (startCaption && startCaption === endCaption) {
        return selectedMarkdownAnnotation(view, [])?.ranges || [];
    }
    // A replacement widget has no character positions in CodeMirror. Map
    // selected cells independently, leaving unconfirmed cells out of the hit.
    const tables = [...view.contentDOM.querySelectorAll(
        '.cm-mktero-table[data-table-source-from], .cm-mktero-html-table[data-markdown-from]'
    )].filter(table => range.intersectsNode(table));
    const containingTable = node => tables.find(table => table.contains(node));
    const tableBounds = table => ({
        from: Number(table.dataset.markdownFrom), to: Number(table.dataset.markdownTo),
    });
    const start = containingTable(range.startContainer);
    const end = containingTable(range.endContainer);
    let from = start ? tableBounds(start).from
        : selectionMarkdownPosition(view, range.startContainer, range.startOffset, 'start');
    const to = end ? tableBounds(end).to
        : selectionMarkdownPosition(view, range.endContainer, range.endOffset, 'end');
    const selected = [];
    for (const table of tables) {
        const bounds = tableBounds(table);
        if (!validReaderRange(bounds, { from: 0, to: view.state.doc.length })) continue;
        if (from < bounds.from) selected.push({ from, to: bounds.from });
        from = Math.max(from, bounds.to);
        const cells = table.querySelectorAll('caption, td, th');
        if (!cells.length) continue;
        const clipped = range.cloneRange();
        if (table !== start) clipped.setStart(cells[0], 0);
        if (table !== end) clipped.setEnd(cells[cells.length - 1], cells[cells.length - 1].childNodes.length);
        const cellRanges = selectedTableCellRanges(table, clipped,
            view.state.sliceDoc(bounds.from, bounds.to));
        for (const cell of cellRanges || []) {
            selected.push({ from: bounds.from + cell.from, to: bounds.from + cell.to });
        }
    }
    if (from < to) selected.push({ from, to });
    return selected;
}

function translationSelectionPoint(view, node, offset) {
    const element = (node.nodeType === 1 ? node : node.parentElement)?.closest(
        '.cm-mktero-table[data-markdown-from], .cm-mktero-html-table[data-markdown-from], .cm-line'
    );
    if (!element || !view.contentDOM.contains(element)) return null;
    const table = element.hasAttribute('data-markdown-from');
    const from = table ? Number(element.dataset.markdownFrom) : view.posAtDOM(element, 0);
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(element);
    range.setEnd(node, offset);
    return { from, table, text: element.textContent, offset: range.toString().length };
}

// A batch before the selected passage can shift all its offsets. Only reuse
// the DOM selection when the same block still anchors the same selected text.
function remapTranslationReturn(point, pairs, markdown) {
    if (point.markdown === markdown) return point;
    const pair = pairs.find(candidate => candidate.id === point.block?.id && !candidate.sourceFallback);
    if (!pair) return null;
    const shift = pair.from - point.block.from;
    const from = point.ranges[0].from;
    const to = point.ranges.at(-1).to;
    if (from + shift >= pair.to || to + shift > markdown.length
        || markdown.slice(from + shift, to + shift) !== point.markdown.slice(from, to)) return null;
    return {
        ...point,
        ranges: point.ranges.map(range => ({ from: range.from + shift, to: range.to + shift })),
        domPoints: point.domPoints.map(saved => saved && { ...saved, from: saved.from + shift }),
    };
}

function restoredTranslationDOMPoint(view, point) {
    if (!point) return null;
    const selector = point.table
        ? '.cm-mktero-table[data-markdown-from], .cm-mktero-html-table[data-markdown-from]'
        : '.cm-line';
    const element = [...view.contentDOM.querySelectorAll(selector)].find(candidate => (
        (point.table ? Number(candidate.dataset.markdownFrom) : view.posAtDOM(candidate, 0)) === point.from
    ));
    // Character offsets are reusable across decoration wrappers only while the
    // rendered text is unchanged. Never relocate a selection by text search.
    if (!element || element.textContent !== point.text) return null;
    const walker = element.ownerDocument.createTreeWalker(element, 4);
    let offset = point.offset;
    while (walker.nextNode()) {
        if (offset <= walker.currentNode.length) return { node: walker.currentNode, offset };
        offset -= walker.currentNode.length;
    }
    return null;
}

function normalizeReaderAlignmentUnits(pair, translatedBounds, compare, sourceLength, viewLength) {
    if (!Array.isArray(pair.alignmentUnits)) return [];
    return pair.alignmentUnits.flatMap(unit => {
        const translated = compare
            ? { from: unit?.comparisonTranslationFrom, to: unit?.comparisonTranslationTo }
            : { from: unit?.translatedFrom, to: unit?.translatedTo };
        const source = unit?.sourceRanges;
        const comparison = unit?.comparisonSourceRanges;
        if (!unit?.id || !validReaderRange(translated, translatedBounds)
            || !Array.isArray(source) || !source.length
            || source.some(range => !validReaderRange(range, { from: 0, to: sourceLength }))
            || (compare && (!Array.isArray(comparison) || comparison.length !== source.length
                || comparison.some(range => !validReaderRange(range, { from: 0, to: viewLength }))))) {
            return [];
        }
        return [{ ...translated, id: unit.id, source, comparison,
            ...(['sentence-group', 'caption'].includes(unit.sourceKind) ? { sourceKind: unit.sourceKind } : {}),
        }];
    }).sort((left, right) => left.from - right.from);
}
// The fallback copy below asks CodeMirror for the text it would have copied.
// That dispatch is not a reader copy, so the verification ignores it.
let syntheticCopyDispatch = false;

function requestEditorScroll(
    view,
    position,
    requestedDocument,
    correctAfterRender = true,
    align = 'start',
    viewportAnchor
) {
    // Outline, search, notes, landmarks, and citation jumps all land here.
    // Expand before measuring so a collapsed section has a real height.
    expandMarkdownSectionAt(view, position);
    if (align === 'center' && correctAfterRender) {
        // CodeMirror rejects transactions from a measure's write callback.
        // Set its viewport target before measuring, or native scroll anchoring
        // can keep a previously selected paragraph on screen after a jump.
        view.dispatch({ effects: EditorView.scrollIntoView(position, { y: 'center' }) });
    }
    view.requestMeasure({
        key: editorNavigationMeasureKey,
        read(editorView) {
            if (editorView.state.doc !== requestedDocument || viewportAnchor?.signal?.aborted) return null;
            const block = editorView.lineBlockAt(position);
            return {
                position,
                from: block.from,
                to: block.to,
                top: block.top,
                bottom: block.bottom,
                align,
                viewportAnchor,
                targetIsRendered: position >= editorView.viewport.from
                    && position <= editorView.viewport.to,
            };
        },
        write(measurement, editorView) {
            if (!measurement || editorView.state.doc !== requestedDocument
                || viewportAnchor?.signal?.aborted) return;
            const nextTop = navigationScrollTop(editorView, measurement);
            if (viewportAnchor) {
                // A passive refresh must yield immediately to scrolling, including
                // keyboard, touch and scrollbar input between successive batches.
                navigationReveals.set(editorView, {
                    document: requestedDocument, position, scrollTop: nextTop, until: 0,
                    followingSource: Number.isFinite(viewportAnchor.viewportFraction),
                });
            }
            else holdNavigationReveal(editorView, nextTop, measurement);
            editorView.scrollDOM.scrollTop = nextTop;
            if (correctAfterRender && !measurement.targetIsRendered) {
                // Offscreen block-widget heights are estimates until this scroll renders them.
                requestEditorScroll(
                    editorView,
                    position,
                    requestedDocument,
                    false,
                    align,
                    viewportAnchor
                );
            }
        },
    });
}

function navigationScrollTop(editorView, measurement) {
    const top = Math.max(0, Number(measurement.top) || 0);
    if (measurement.viewportAnchor) {
        const { viewportOffset, blockHeight, viewportFraction } = measurement.viewportAnchor;
        if (Number.isFinite(viewportFraction)) {
            const { position, from, to, bottom } = measurement;
            if (position === 0 && viewportFraction === 0) return 0;
            const progress = to > from ? (position - from) / (to - from) : 0;
            const point = top + (bottom - top) * progress + editorView.documentPadding.top;
            return Math.max(0, point - editorView.scrollDOM.clientHeight * viewportFraction);
        }
        // A wrapped paragraph can shrink to a few lines when its translation
        // arrives. Preserve the fraction already read within that paragraph.
        const scale = viewportOffset < 0 && blockHeight > 0
            ? Math.max(0, measurement.bottom - top) / blockHeight : 1;
        return Math.max(0, top + editorView.documentPadding.top - viewportOffset * scale);
    }
    if (measurement.align !== 'center') return top;
    const clientHeight = Number(editorView.scrollDOM?.clientHeight);
    if (!Number.isFinite(clientHeight) || clientHeight <= 0) return top;
    const blockHeight = Math.max(
        0,
        Number(measurement.bottom) - Number(measurement.top)
    );
    // Leave the browser to clamp past the document end. Clamping to a
    // not-yet-updated scrollHeight would pin a jump at the top.
    return Math.max(0, top - Math.max(0, (clientHeight - blockHeight) / 2));
}

function holdNavigationReveal(editorView, scrollTop, measurement = null) {
    navigationReveals.set(editorView, {
        document: editorView.state.doc,
        position: measurement?.position,
        until: editorClock() + NAVIGATION_REVEAL_MS,
        scrollTop,
        measurement,
    });
    const win = editorView.dom?.ownerDocument?.defaultView;
    const reapply = () => {
        const reveal = activeNavigationReveal(editorView);
        if (!reveal) return;
        // The first measure can see a zero-height scroller in Zotero's tab.
        // Recompute once the scroller has a height, or the jump stays at the top.
        if (reveal.measurement?.align === 'center') {
            reveal.scrollTop = navigationScrollTop(
                editorView,
                reveal.measurement
            );
        }
        try {
            if (Math.abs(Number(editorView.scrollDOM?.scrollTop) - reveal.scrollTop) > 1) {
                editorView.scrollDOM.scrollTop = reveal.scrollTop;
            }
        }
        catch {
            // The editor can close before the follow-up frame.
        }
    };
    win?.requestAnimationFrame?.(reapply);
    win?.setTimeout?.(reapply, 50);
}

function activeNavigationReveal(editorView) {
    const reveal = navigationReveals.get(editorView);
    if (!reveal
        || reveal.document !== editorView.state.doc
        || editorClock() >= reveal.until) return null;
    return reveal;
}

export function createInlineMarkdownEditor({
    parent,
    initialMarkdown,
    resolveImageURL,
    resolveRestoredFigureURL,
    openLink,
    createMarkdownAnnotation,
    getAnnotationTool = () => null,
    getSynchronizedAnnotationIDs,
    changeAnnotationColor,
    updateAnnotationComment,
    deleteAnnotation,
    copySourcedMarkdown,
    copyCode,
    deliverCopy,
    isCopyDeliveryActive,
    onCopyDeliveryFailed,
    onCopyDeliveryError,
    openSourceLocation,
    openAnnotationInPDF,
    addToNoteState,
    addAnnotationToNote,
    addSelectionToNote,
    onSourceNavigationError,
    onAnnotationActionError,
    onViewportChange,
    onReadingNavigation,
    onNavigationBackChange,
    onNavigationForwardChange,
    onScrollProgress,
    onListReferenceLibraries,
    onGetReferenceStatus,
    onSearchReferenceMetadata,
    onImportReference,
    onOpenReferenceMatch,
    onSubscribeReferenceUpdates,
    sourceItemID,
    translateSelection,
    cancelSelectionTranslation,
    shouldAutoTranslateSelection,
    copySelectionTranslation,
    revealTranslationSource = null,
    setTranslationView = null,
    translateOriginalBlockText = null,
    isDoubleClickCorrectionEnabled = () => false,
    onCommitCorrection,
    onRestoreCorrection,
    onCorrectionError,
    onActiveCorrectionChange,
    onReadingSelectionChange,
    onTableCorrectionActivityChange,
    localization = createLocalization(),
    analysisCache = null,
}) {
    const t = localization.t.bind(localization);
    // The window can supply the hosts with each document.
    let hostTranslateOriginalBlockText = translateOriginalBlockText;
    let hostRevealTranslationSource = revealTranslationSource;
    let hostSetTranslationView = setTranslationView;
    if (!parent) throw new Error(t('error.editorParentRequired'));
    const ownerWindow = parent.ownerDocument?.defaultView;
    if (!ownerWindow) throw new Error(t('error.editorWindowRequired'));
    acquireDOMGlobals(ownerWindow);
    let view;
    const clearRetainedSelectionHighlight = () => {
        view?.dispatch({ effects: setRetainedSelection.of(null) });
    };
    const saveSelectionAnnotation = typeof createMarkdownAnnotation === 'function'
        ? async (annotation, selectionContext, toolRange) => {
            const epoch = annotationSelectionClearEpoch;
            const doc = view.state.doc;
            const translated = selectionContext?.rangesAreSource === true
                ? activeTranslationSelection : null;
            const saved = await createMarkdownAnnotation(
                withSelectionTextQuote(annotation, selectionSources.get(selectionContext)),
                withoutSelectionTranslationContext(selectionContext)
            );
            clearFinishedAnnotationSelection(epoch, () => {
                if (view.state.doc !== doc) return false;
                if (toolRange) return matchesToolSelection(toolRange);
                // Keyboard or native selection changes may arrive before the next frame.
                const selection = translated && rootSelectionFor(parent);
                return !selection || selection.isCollapsed || (
                    activeTranslationSelection === translated
                    && translationSelectionForDOM()?.key === translated.key
                );
            });
            return saved;
        }
        : undefined;
    const imagePreview = createImagePreview(parent, { localization });
    const citationPopup = createCitationPopup(parent, { localization });
    const annotationPopup = createAnnotationPopup(parent, {
        localization,
        createMarkdownAnnotation: saveSelectionAnnotation,
        getSynchronizedAnnotationIDs,
        changeAnnotationColor,
        updateAnnotationComment,
        deleteAnnotation,
        copySourcedMarkdown,
        translateSelection,
        cancelSelectionTranslation,
        shouldAutoTranslateSelection,
        copySelectionTranslation,
        openSourceLocation,
        openAnnotationInPDF,
        addToNoteState,
        addAnnotationToNote,
        addSelectionToNote: typeof addSelectionToNote === 'function'
            ? (annotation, selectionContext, targetIdentity) => addSelectionToNote(
                withSelectionTextQuote(
                    annotation,
                    selectionSources.get(selectionContext)
                ),
                withoutSelectionTranslationContext(selectionContext),
                targetIdentity
            )
            : undefined,
        onNoteEditorClose: clearRetainedSelectionHighlight,
        onPopupClose: onReadingSelectionChange,
        // The quote a note input copies while it holds no selection of its
        // own, as a keyboard copy of the same reader text would make it.
        copyQuote: annotation => readerAnnotationCopy(view, annotation, {
            chromeRanges: currentChromeRanges,
            analysisCache,
        }),
        onSourceNavigationError,
        onDetachedActionError: typeof onAnnotationActionError === 'function'
            ? (messageKey, error) => onAnnotationActionError(messageKey, error)
            : undefined,
    });
    const translationSourcePopup = createTranslationSourcePopup(parent, {
        localization,
        renderSelectionActions: annotationPopup.renderSelectionActions,
        onPopupClose: onReadingSelectionChange,
        copySource: copySelectionTranslation,
    });
    const tablePreviewPopup = createTablePreviewPopup(parent, {
        resolveImageURL,
        localization,
    });
    const figurePreviewPopup = createFigurePreviewPopup(parent, {
        resolveImageURL,
        localization,
        openSourceLocation,
        onSourceNavigationError,
    });
    let destroyed = false;
    const citationHighlight = createTimedTargetHighlight({
        ownerWindow,
        effect: setReferenceHighlight,
        isDestroyed: () => destroyed,
    });
    const tableHighlight = createTimedTargetHighlight({
        ownerWindow,
        effect: setTableHighlight,
        isDestroyed: () => destroyed,
    });
    const figureHighlight = createTimedTargetHighlight({
        ownerWindow,
        effect: setFigureHighlight,
        isDestroyed: () => destroyed,
    });
    const referenceFeatures = {
        citation: {
            popup: citationPopup,
            highlight: citationHighlight,
            effect: setReferenceHighlight,
        },
        table: {
            popup: tablePreviewPopup,
            highlight: tableHighlight,
            effect: setTableHighlight,
        },
        figure: {
            popup: figurePreviewPopup,
            highlight: figureHighlight,
            effect: setFigureHighlight,
        },
    };
    const referenceFeatureList = Object.values(referenceFeatures);
    const interactionPopups = [
        annotationPopup,
        imagePreview,
        translationSourcePopup,
        ...referenceFeatureList.map(feature => feature.popup),
    ];
    const editingMode = new Compartment();
    let correctionManagementEnabled = false;
    const canStartCorrectionOnDoubleClick = () => (
        !getAnnotationTool() && (correctionManagementEnabled || isDoubleClickCorrectionEnabled())
    );
    let correctionBlocks = [];
    let correctedBlockIDs = [];
    let correctionAnnotationRanges = [];
    let activeCorrection = null;
    let pendingCorrectionViewportCenterOffset = null;
    let correctionBusy = false;
    let tableCorrectionEditing = false;
    let activeTableCorrection = null;
    let correctionToolbar;
    let stalledViewportRepairFrame = null;
    let correctionViewportFallbackEnabled = false;
    let translationHighlightTimer = null;
    let translationSelectionScheduled = false;
    let selectionDrag = null;
    let cancelledTranslationKey = null;
    let currentTranslationView = 'original';
    let selectionFlashTimer = null;
    let captionSelection = null;
    let annotationTool = null;
    let annotationSelectionClearEpoch = 0;
    // When an annotation refresh republished the same text. CodeMirror then
    // restores its scroll anchor, and that scroll must not dismiss a selection
    // popup the refresh deliberately kept open.
    let sameTextRefreshAt = -Infinity;
    // The document a selection was read from, keyed by the context object
    // the popup hands back on create. A draft note can be saved after a
    // different document replaced it, so its quote must come from this one.
    const selectionSources = new WeakMap();
    let navigationBackStack = [];
    let navigationForwardStack = [];
    let navigationBackAvailable = false;
    let navigationForwardAvailable = false;
    const syncNavigationAvailability = () => {
        const back = navigationBackStack.length > 0;
        const forward = navigationForwardStack.length > 0;
        if (back !== navigationBackAvailable) {
            navigationBackAvailable = back;
            onNavigationBackChange?.(back);
        }
        if (forward !== navigationForwardAvailable) {
            navigationForwardAvailable = forward;
            onNavigationForwardChange?.(forward);
        }
    };
    const clearNavigationHistory = () => {
        navigationBackStack = [];
        navigationForwardStack = [];
        syncNavigationAvailability();
    };
    const currentNavigationPoint = editorView => {
        const scrollTop = Number(editorView.scrollDOM?.scrollTop);
        return Number.isFinite(scrollTop)
            ? { document: editorView.state.doc, scrollTop: Math.max(0, scrollTop) }
            : null;
    };
    const pushNavigationPoint = (stack, point) => {
        const last = stack.at(-1);
        if (last
            && last.document === point.document
            && Math.abs(last.scrollTop - point.scrollTop)
                < NAVIGATION_SAME_POSITION_PX) {
            return;
        }
        stack.push(point);
        if (stack.length > NAVIGATION_HISTORY_LIMIT) stack.shift();
    };
    // Call this before any jump that moves the reader away from where it is
    // reading, so the way back is the position the jump started from.
    const recordNavigationPoint = () => {
        if (!view) return false;
        const point = currentNavigationPoint(view);
        if (!point) return false;
        pushNavigationPoint(navigationBackStack, point);
        navigationForwardStack = [];
        syncNavigationAvailability();
        return true;
    };
    const stepNavigation = (source, target) => {
        const point = source.pop();
        if (!point) {
            syncNavigationAvailability();
            return false;
        }
        if (!view || point.document !== view.state.doc) {
            clearNavigationHistory();
            return false;
        }
        const here = currentNavigationPoint(view);
        if (here) pushNavigationPoint(target, here);
        syncNavigationAvailability();
        activateDOMGlobals(ownerWindow);
        view.focus();
        holdNavigationReveal(view, point.scrollTop);
        view.scrollDOM.scrollTop = point.scrollTop;
        onReadingNavigation?.();
        view.requestMeasure();
        return true;
    };
    const goNavigationBack = () => stepNavigation(
        navigationBackStack,
        navigationForwardStack
    );
    const goNavigationForward = () => stepNavigation(
        navigationForwardStack,
        navigationBackStack
    );
    const flashEditorRanges = ranges => {
        activateDOMGlobals(ownerWindow);
        if (!view) return;
        if (selectionFlashTimer !== null) {
            ownerWindow.clearTimeout?.(selectionFlashTimer);
            selectionFlashTimer = null;
        }
        const length = view.state.doc.length;
        const valid = ranges.flatMap(range => {
            const start = Math.max(0, Math.trunc(Number(range?.from) || 0));
            const end = Math.min(length, Math.trunc(Number(range?.to) || 0));
            return end > start ? [{ from: start, to: end }] : [];
        });
        if (!valid.length) return;
        const effects = [setSelectionFlash.of(valid)];
        for (const range of valid) {
            const expand = markdownSectionExpandEffect(view.state, range.from);
            if (expand) effects.push(expand);
        }
        view.dispatch({ effects });
        if (typeof ownerWindow.setTimeout !== 'function') return;
        selectionFlashTimer = ownerWindow.setTimeout(() => {
            selectionFlashTimer = null;
            if (destroyed) return;
            view.dispatch({ effects: setSelectionFlash.of(null) });
        }, 1200);
    };
    const flashEditorRange = (from, to) => flashEditorRanges([{ from, to }]);
    const activateCitation = (editorView, target) => {
        recordNavigationPoint();
        referenceFeatures.citation.highlight.activate(editorView, target);
        onReadingNavigation?.();
    };
    const activateTableReference = (editorView, target) => {
        recordNavigationPoint();
        referenceFeatures.table.highlight.activate(editorView, target);
        onReadingNavigation?.();
    };
    const activateFigureReference = (editorView, target) => {
        recordNavigationPoint();
        referenceFeatures.figure.highlight.activate(editorView, target);
        onReadingNavigation?.();
    };
    const activateFootnoteJump = (editorView, target) => {
        const from = Number(target?.from);
        const to = Number(target?.to);
        if (!Number.isSafeInteger(from)
            || !Number.isSafeInteger(to)
            || to <= from) {
            return;
        }
        recordNavigationPoint();
        flashEditorRange(from, to);
        requestEditorScroll(editorView, from, editorView.state.doc);
        onReadingNavigation?.();
    };
    let scrollProgressFrame = null;
    let lastScrollProgress;
    const reportScrollProgress = () => {
        scrollProgressFrame = null;
        if (destroyed || !view || typeof onScrollProgress !== 'function') return;
        const scroller = view.scrollDOM;
        const range = Number(scroller?.scrollHeight)
            - Number(scroller?.clientHeight);
        const progress = range > 1
            ? Math.min(1, Math.max(0, Number(scroller.scrollTop) / range))
            : null;
        if (progress === lastScrollProgress) return;
        lastScrollProgress = progress;
        onScrollProgress(progress);
    };
    const scheduleScrollProgress = () => {
        if (typeof onScrollProgress !== 'function'
            || scrollProgressFrame !== null) {
            return;
        }
        if (typeof ownerWindow.requestAnimationFrame !== 'function') {
            reportScrollProgress();
            return;
        }
        scrollProgressFrame = ownerWindow.requestAnimationFrame(
            reportScrollProgress
        );
    };
    const cancelStalledViewportRepair = () => {
        if (stalledViewportRepairFrame === null) return;
        ownerWindow.cancelAnimationFrame?.(stalledViewportRepairFrame);
        stalledViewportRepairFrame = null;
    };
    const deferStalledViewportRepair = (scrollTop, centerOffset) => {
        cancelStalledViewportRepair();
        if (typeof ownerWindow.requestAnimationFrame !== 'function') return;
        stalledViewportRepairFrame = ownerWindow.requestAnimationFrame(() => {
            stalledViewportRepairFrame = null;
            if (destroyed) return;
            activateDOMGlobals(ownerWindow);
            try {
                view.dispatch({
                    effects: EditorView.scrollIntoView(
                        Math.max(
                            0,
                            Math.min(centerOffset, view.state.doc.length)
                        ),
                        { y: 'center' }
                    ),
                });
                view.measure();
            }
            catch {
                // Keep the rendered viewport when host geometry is unavailable.
            }
            finally {
                if (!destroyed) view.scrollDOM.scrollTop = scrollTop;
            }
        });
    };
    const repairViewport = centerOffset => repairStalledViewport(
        view,
        deferStalledViewportRepair,
        centerOffset,
        correctionViewportFallbackEnabled
    );
    let activeTranslationSelection = null;
    let translationReturnPoint = null;
    let translationReturnElement = null;
    let translationReturnFrame = null;
    let translationNavigationInProgress = false;
    const removeDOMActivation = installDOMActivation(
        parent,
        ownerWindow,
        event => {
            if (!view) return;
            if (interactionPopups.some(popup => popup.contains(event.target))) {
                return;
            }
            if (event.type === 'wheel') navigationReveals.delete(view);
            if (event.type === 'scroll' || event.type === 'wheel') {
                // An open note editor holds typed text and stays fixed in the
                // window, so scrolling the reader underneath it, or
                // CodeMirror restoring its scroll anchor after a refresh,
                // must not dismiss it. The editor's own scroll right after a
                // same-text refresh is that restore, not the reader moving, so
                // a selection popup survives it too. A wheel is always the
                // reader.
                const restoringAfterRefresh = event.type === 'scroll'
                    && event.target === view.scrollDOM
                    && (annotationPopup.isSelectionOpen() || annotationPopup.isEditing())
                    && editorClock() - sameTextRefreshAt
                        < SAME_TEXT_REFRESH_SCROLL_MS;
                const keepAnnotation = annotationPopup.isNoteOpen()
                    || restoringAfterRefresh;
                // Resizing can make CodeMirror correct its scroll anchor a
                // frame later. Keep the same source preview through that
                // layout adjustment. A wheel in the body still dismisses it.
                const keepTranslation = event.type === 'scroll'
                    && event.target === view.scrollDOM
                    && activeTranslationSelection?.doc === view.state.doc
                    && translationSourcePopup.isOpen();
                for (const popup of interactionPopups) {
                    if (!(keepAnnotation && popup === annotationPopup)
                        && !(keepTranslation && popup === translationSourcePopup)) {
                        popup.close();
                    }
                }
                if (keepTranslation) translationSourcePopup.reposition();
            }
            const isEditorScroll = event.type === 'scroll'
                && event.target === view.scrollDOM;
            const navigationReveal = isEditorScroll
                ? activeNavigationReveal(view)
                : null;
            if (navigationReveal) {
                // The jump just set this offset. The repair below would
                // treat it as a stalled viewport and put the old place back.
                const target = navigationReveal.scrollTop;
                if (Math.abs(Number(view.scrollDOM.scrollTop) - target) > 1) {
                    view.scrollDOM.scrollTop = target;
                }
            }
            else {
                // An open correction already owns the caret. scrollIntoView plus
                // a synchronous measure here fights that caret on every scroll.
                const viewportRepaired = isEditorScroll
                    && !activeCorrection
                    && repairViewport();
                if (!activeCorrection) view.requestMeasure();
                if (isEditorScroll
                    && !activeCorrection
                    && !viewportRepaired
                    && typeof ownerWindow.IntersectionObserver !== 'function') {
                    view.measure();
                }
            }
            if (isEditorScroll) {
                onViewportChange?.(editorViewportOffset(view));
            }
        }
    );

    try {
        const state = EditorState.create({
            doc: initialMarkdown || '',
            extensions: [
                readerMarkdownLanguage,
                Prec.highest(EditorView.domEventHandlers({
                    blur(event) {
                        // WebKit blurs the read-only surface to the body when
                        // pressing a popup button, with no relatedTarget. The
                        // outside-press handler already dismisses real exits;
                        // keep this selection snapshot until its action runs.
                        return !event.relatedTarget && annotationPopup.isSelectionOpen();
                    },
                })),
                createInlineRenderingExtension({
                    resolveImageURL,
                    resolveRestoredFigureURL,
                    openLink,
                    openImagePreview: imagePreview.open,
                    copyCode,
                    citationPopup,
                    sourceItemID,
                    onListReferenceLibraries,
                    onGetReferenceStatus,
                    onSearchReferenceMetadata,
                    onImportReference,
                    onOpenReferenceMatch,
                    onSubscribeReferenceUpdates,
                    tablePreviewPopup,
                    figurePreviewPopup,
                    annotationPopup,
                    isHoverLocked: () => Boolean(activeCorrection
                        || annotationTool?.isActive()
                        || tableCorrectionEditing
                        || translationSourcePopup.isOpen()),
                    openPageMarker: offset => (
                        openPageMarkerSourceLocation(offset)
                    ),
                    activateCitation,
                    activateTableReference,
                    activateFigureReference,
                    activateFootnoteJump,
                    canStartCorrectionOnDoubleClick,
                    commitCorrection: correction => (
                        onCommitCorrection?.(correction)
                    ),
                    restoreCorrection: blockID => (
                        onRestoreCorrection?.(blockID)
                    ),
                    onCorrectionError,
                    onCorrectionEditingChange(editing) {
                        const state = typeof editing === 'object'
                            ? editing
                            : { editing: Boolean(editing) };
                        if (!state.editing) {
                            if (activeTableCorrection?.cancel
                                && state.cancel
                                && activeTableCorrection.cancel
                                    !== state.cancel) {
                                return;
                            }
                            activeTableCorrection = null;
                            tableCorrectionEditing = false;
                            onTableCorrectionActivityChange?.(false);
                            if (!activeCorrection) correctionToolbar?.hide();
                            return;
                        }
                        if (activeCorrection) {
                            state.cancel?.();
                            return;
                        }
                        if (activeTableCorrection
                            && activeTableCorrection.cancel !== state.cancel
                            && activeTableCorrection.cancel?.() === false) {
                            state.cancel?.();
                            return;
                        }
                        activeTableCorrection = state;
                        if (!tableCorrectionEditing) onTableCorrectionActivityChange?.(true);
                        tableCorrectionEditing = true;
                        annotationPopup.close();
                        if (typeof state.save !== 'function'
                            && typeof state.cancel !== 'function') {
                            return;
                        }
                        correctionToolbar?.show('table', {
                            onSave: state.save,
                            onCancel: state.cancel,
                            onDelete: null,
                        });
                        correctionToolbar?.setDirty(Boolean(state.dirty));
                        correctionToolbar?.setBusy(Boolean(state.busy));
                        correctionToolbar?.setError(
                            correctionErrorMessage(state.error, t)
                        );
                    },
                    translate: t,
                    analysisCache,
                }),
                editingMode.of([
                    EditorView.editable.of(false),
                    EditorState.readOnly.of(true),
                ]),
                // A read-only surface is not contenteditable. Without a tab
                // stop, Firefox neither focuses it on click nor honors
                // view.focus(), so the reader's own keys never arrive.
                EditorView.contentAttributes.of({ tabindex: '0' }),
                EditorState.transactionFilter.of(transaction => {
                    if (!transaction.docChanged || !activeCorrection) {
                        return transaction;
                    }
                    let allowed = true;
                    let annotationProtected = false;
                    transaction.changes.iterChangedRanges((from, to) => {
                        const protectedRange = activeCorrection.protectedRanges
                            .find(range => changeTouchesProtectedRange(
                                from,
                                to,
                                range
                            ));
                        if (from < activeCorrection.from
                            || to > activeCorrection.to
                            || protectedRange) {
                            allowed = false;
                            if (protectedRange?.kind === 'annotation') {
                                annotationProtected = true;
                            }
                        }
                    });
                    if (!allowed && annotationProtected) {
                        correctionToolbar?.setError(
                            t('revision.annotationProtected')
                        );
                    }
                    return allowed ? transaction : [];
                }),
                history(),
                Prec.highest(EditorView.domEventHandlers({
                    keydown(event) {
                        if (!activeCorrection
                            && !tableCorrectionEditing
                            && !event.isComposing) {
                            const moved = navigationBackAvailable
                                && isNavigationBackShortcut(event)
                                ? goNavigationBack()
                                : navigationForwardAvailable
                                    && isNavigationForwardShortcut(event)
                                    && goNavigationForward();
                            if (moved) {
                                event.preventDefault();
                                event.stopPropagation();
                                return true;
                            }
                        }
                        if (!activeCorrection
                            && !tableCorrectionEditing
                            && !event.isComposing
                            && !isCorrectionInteractionTarget(event.target)
                            && ['Enter', 'F2'].includes(event.key)) {
                            const position = view.state.selection.main.head;
                            const block = correctionBlocks.find(candidate => (
                                isEditableTextCorrectionBlock(candidate)
                                && position >= candidate.from
                                && position <= candidate.to
                            ));
                            if (!block || !beginActiveCorrection(block, position)) {
                                return false;
                            }
                            event.preventDefault();
                            event.stopPropagation();
                            return true;
                        }
                        if (!activeCorrection) return false;
                        if (event.isComposing || view.composing) {
                            if (event.key === 'Enter'
                                && (event.metaKey || event.ctrlKey)) {
                                event.stopPropagation();
                            }
                            return false;
                        }
                        if (event.key === 'Escape') {
                            event.preventDefault();
                            event.stopPropagation();
                            cancelActiveCorrection();
                            return true;
                        }
                        if (event.key === 'Enter'
                            && (event.metaKey || event.ctrlKey)) {
                            event.preventDefault();
                            event.stopPropagation();
                            void commitActiveCorrection();
                            return true;
                        }
                        return false;
                    },
                })),
                keymap.of([
                    ...defaultKeymap,
                    ...historyKeymap,
                ]),
                createDocumentSearchHighlightExtension(),
                createSelectionFlashExtension(),
                readerPointerSelectionExtension(),
                EditorView.lineWrapping,
                EditorView.updateListener.of(update => {
                    if (update.docChanged
                        || update.geometryChanged
                        || update.viewportChanged) {
                        scheduleScrollProgress();
                    }
                    const correctingDocument = update.docChanged
                        && activeCorrection;
                    if (!correctingDocument
                        && (update.viewportChanged
                            || update.geometryChanged
                            || update.docChanged)) {
                        onViewportChange?.(editorViewportOffset(update.view));
                    }
                    if (update.docChanged && activeCorrection) {
                        activeCorrection = {
                            ...activeCorrection,
                            viewportCenterOffset: update.changes.mapPos(
                                activeCorrection.viewportCenterOffset,
                                -1
                            ),
                            from: update.changes.mapPos(
                                activeCorrection.from,
                                -1
                            ),
                            to: update.changes.mapPos(activeCorrection.to, 1),
                            protectedRanges:
                                activeCorrection.protectedRanges.map(range => ({
                                    ...range,
                                    from: update.changes.mapPos(range.from, 1),
                                    to: update.changes.mapPos(range.to, -1),
                                })),
                            annotationRanges:
                                activeCorrection.annotationRanges.map(range => ({
                                    ...range,
                                    from: update.changes.mapPos(range.from, 1),
                                    to: update.changes.mapPos(range.to, -1),
                                })),
                        };
                        const dirty = update.view.state.sliceDoc(
                            activeCorrection.from,
                            activeCorrection.to
                        ) !== activeCorrection.originalMarkdown;
                        activeCorrection = { ...activeCorrection, dirty };
                        correctionToolbar?.setDirty(dirty);
                        correctionToolbar?.setError('');
                    }
                }),
            ],
        });
        const root = parent.getRootNode?.();
        view = new EditorView({
            state,
            parent,
            root: root?.nodeType === 9 || root?.nodeType === 11 ? root : undefined,
        });
        view.scrollDOM.addEventListener('scroll', scheduleScrollProgress, {
            passive: true,
        });
        scheduleScrollProgress();
    }
    catch (error) {
        for (const feature of referenceFeatureList) feature.popup.destroy();
        annotationPopup.destroy();
        imagePreview.destroy();
        removeDOMActivation();
        releaseDOMGlobals(ownerWindow);
        throw error;
    }
    const setEditingEnabled = enabled => {
        view.dispatch({
            effects: editingMode.reconfigure([
                EditorView.editable.of(enabled),
                EditorState.readOnly.of(!enabled),
            ]),
        });
    };
    const beginActiveCorrection = (block, position) => {
        if (correctionBusy
            || tableCorrectionEditing
            || !isEditableTextCorrectionBlock(block)
            || typeof onCommitCorrection !== 'function') {
            return false;
        }
        if (activeCorrection?.blockID === block.id) return true;
        if (activeCorrection) return false;
        const protectedRanges = normalizeProtectedCorrectionRanges(
            block.protectedRanges,
            block
        );
        activeCorrection = {
            blockID: block.id,
            viewportCenterOffset: block.from,
            from: block.from,
            to: block.to,
            originalMarkdown: view.state.sliceDoc(block.from, block.to),
            protectedRanges,
            annotationRanges: correctionAnnotationRanges.map(range => ({
                ...range,
            })),
            dirty: false,
        };
        annotationPopup.close();
        correctionToolbar?.show(block.type, protectedRanges.length
            ? { onDelete: null }
            : {});
        view.dispatch({
            selection: {
                anchor: Math.max(
                    block.from,
                    Math.min(position, block.to)
                ),
            },
            effects: [
                editingMode.reconfigure([
                    EditorView.editable.of(true),
                    EditorState.readOnly.of(false),
                ]),
                setInlineEditingRange.of({
                    from: block.from,
                    to: block.to,
                }),
            ],
        });
        onActiveCorrectionChange?.(true);
        view.focus();
        return true;
    };
    const endActiveCorrection = ({ revert = false } = {}) => {
        if (!activeCorrection) {
            setEditingEnabled(false);
            correctionToolbar?.hide();
            return;
        }
        const active = activeCorrection;
        activeCorrection = null;
        const changes = revert ? {
            from: active.from,
            to: active.to,
            insert: active.originalMarkdown,
        } : undefined;
        view.dispatch({
            ...(changes ? { changes } : {}),
            effects: [
                editingMode.reconfigure([
                    EditorView.editable.of(false),
                    EditorState.readOnly.of(true),
                ]),
                setInlineEditingRange.of(null),
            ],
        });
        correctionToolbar?.hide();
        onActiveCorrectionChange?.(false);
    };
    const cancelActiveCorrection = ({ force = false } = {}) => {
        if (correctionBusy && !force) return false;
        endActiveCorrection({ revert: true });
        return true;
    };
    const activeCorrectionPayload = active => ({
        blockID: active.blockID,
        replacementMarkdown: view.state.sliceDoc(active.from, active.to),
        ...(active.annotationRanges.length ? {
            annotationRanges: active.annotationRanges,
        } : {}),
    });
    const commitActiveCorrection = async () => {
        if (!activeCorrection || correctionBusy || !activeCorrection.dirty) {
            return false;
        }
        const active = activeCorrection;
        correctionBusy = true;
        correctionToolbar?.setBusy(true);
        try {
            await onCommitCorrection(activeCorrectionPayload(active));
            if (activeCorrection?.blockID === active.blockID) {
                endActiveCorrection();
            }
            return true;
        }
        catch (error) {
            if (activeCorrection?.blockID === active.blockID) {
                correctionToolbar?.setError(correctionErrorMessage(error, t));
            }
            onCorrectionError?.(error);
            return false;
        }
        finally {
            correctionBusy = false;
            correctionToolbar?.setBusy(false);
        }
    };
    const deleteActiveCorrection = () => {
        if (!activeCorrection || correctionBusy) return false;
        view.dispatch({
            changes: {
                from: activeCorrection.from,
                to: activeCorrection.to,
                insert: '',
            },
        });
        return commitActiveCorrection();
    };
    correctionToolbar = createBlockCorrectionToolbar({
        parent,
        translate: t,
        onSave: () => { void commitActiveCorrection(); },
        onCancel: cancelActiveCorrection,
        onDelete: () => { void deleteActiveCorrection(); },
    });
    const startCorrectionFromDoubleClick = event => {
        if (event.button !== 0
            || tableCorrectionEditing
            || event.target?.closest?.('.cm-mktero-table')
            || correctionToolbar?.contains?.(event.target)
            || interactionPopups.some(popup => popup.contains(event.target))
            || isCorrectionInteractionTarget(event.target)
            || !canStartCorrectionOnDoubleClick()) {
            return;
        }
        activateDOMGlobals(ownerWindow);
        const clickedLine = event.target?.closest?.('.cm-line');
        let linePosition = null;
        if (clickedLine) {
            try {
                linePosition = view.posAtDOM(clickedLine, 0);
            }
            catch {
                linePosition = null;
            }
        }
        let coordinatePosition = view.posAtCoords?.({
            x: event.clientX,
            y: event.clientY,
        });
        if (!Number.isSafeInteger(coordinatePosition)) {
            try {
                coordinatePosition = view.posAtDOM(event.target, 0);
            }
            catch {
                coordinatePosition = null;
            }
        }
        const blockAtPosition = position => correctionBlocks.find(candidate => (
            isEditableTextCorrectionBlock(candidate)
            && Number.isSafeInteger(position)
            && position >= candidate.from
            && position <= candidate.to
        ));
        const lineBlock = blockAtPosition(linePosition);
        const coordinateBlock = blockAtPosition(coordinatePosition);
        const block = lineBlock || coordinateBlock;
        if (lineBlock && coordinateBlock !== lineBlock) {
            coordinatePosition = linePosition;
        }
        const position = Number.isSafeInteger(coordinatePosition)
            ? coordinatePosition
            : linePosition;
        if (!block || !beginActiveCorrection(block, position)) return;
        event.preventDefault();
        event.stopPropagation();
    };
    parent.addEventListener(
        'dblclick',
        startCorrectionFromDoubleClick,
        true
    );
    // The generic action popup must not also explain that this selection is
    // translated. Only the bilingual source-action path owns its result.
    const translationSelectionForDOM = () => {
        if (destroyed || !view || currentTranslationView === 'original'
            || !currentTranslationPairs.length) return null;
        const selection = rootSelectionFor(parent);
        if (!selection || selection.isCollapsed || selection.rangeCount !== 1
            || !/\S/u.test(selection.toString())) return null;
        try {
            const range = selection.getRangeAt(0);
            if (!selectionNodeInEditor(view, range.startContainer)
                || !selectionNodeInEditor(view, range.endContainer)) return null;
            const ranges = translatedSelectionRanges(view, range).flatMap(part => (
                subtractChromeRanges(part, currentChromeRanges)
            ));
            const hits = [];
            const equations = [];
            const unaligned = [];
            const unmapped = new Set();
            const translatedRanges = [];
            for (const pair of currentTranslationPairs) {
                if (pair.sourceFallback) continue;
                const selected = ranges.flatMap(range => {
                    if (!overlaps(range, pair)) return [];
                    const from = Math.max(range.from, pair.from);
                    const to = Math.min(range.to, pair.to);
                    return /\S/u.test(currentTranslationMarkdown.slice(from, to))
                        ? [{ from, to }] : [];
                });
                if (!selected.length) continue;
                if (pair.displayEquation) {
                    equations.push(wholeSourceExcerpt(pair));
                    continue;
                }
                translatedRanges.push(...selected);
                if (pair.sourceFrom == null) {
                    unmapped.add(pair.id);
                    continue;
                }
                // Only the projected alignment units identify a precise source passage.
                if (!pair.units.length) {
                    unaligned.push(pair);
                    continue;
                }
                const seen = new Set();
                for (const unit of pair.units) {
                    if (seen.has(unit.id) || !selected.some(part => overlaps(unit, part)
                        && /\S/u.test(currentTranslationMarkdown.slice(
                            Math.max(unit.from, part.from), Math.min(unit.to, part.to)
                        )))) continue;
                    seen.add(unit.id);
                    const fragment = unit.source.length > 1 || pair.type === 'table' || pair.type === 'heading';
                    unit.source.forEach((source, index) => {
                        hits.push({
                            ...sourceExcerpt(pair, source, unit.comparison?.[index]),
                            sourceKind: unit.sourceKind || (fragment ? 'fragment' : 'sentence'),
                        });
                    });
                }
                // Numeric cells and unprocessed text can fall between confirmed
                // units in the same block. Ignore gaps that are just markup.
                const gaps = selected.flatMap(part => subtractChromeRanges(part, pair.units));
                if (gaps.length && visibleMarkdownTextForRanges(currentTranslationMarkdown, gaps).trim()) {
                    unaligned.push(pair);
                }
            }
            // In Bilingual an equation on its own is already a source selection.
            if (!translatedRanges.length && !(currentTranslationView === 'translated' && equations.length)) return null;
            return {
                key: ranges.map(range => `${range.from}:${range.to}`).join(','),
                ranges,
                domPoints: [
                    translationSelectionPoint(view, range.startContainer, range.startOffset),
                    translationSelectionPoint(view, range.endContainer, range.endOffset),
                ],
                hits, equations, unaligned, unmapped,
            };
        }
        catch {
            return null;
        }
    };

    const sourceExcerpt = (pair, source, comparison) => ({
        id: pair.id,
        sourceFrom: source.from,
        sourceTo: source.to,
        viewSourceFrom: comparison?.from,
        viewSourceTo: comparison?.to,
    });
    const wholeSourceExcerpt = pair => sourceExcerpt(pair,
        { from: pair.sourceFrom, to: pair.sourceTo },
        { from: pair.sourceViewFrom, to: pair.sourceViewTo });

    const markedSourceCell = block => Array.from(view.contentDOM.querySelectorAll(
        '.cm-mktero-table [data-translation-source-from]'
    )).find(element => element.dataset.translationBlockId === block.id
        && Number(element.dataset.translationSourceFrom) === block.viewSourceFrom
        && Number(element.dataset.translationSourceTo) === block.viewSourceTo);

    const clearTranslationReturn = () => {
        translationReturnPoint = null;
        translationReturnElement?.remove();
        translationReturnElement = null;
        if (translationReturnFrame !== null) {
            ownerWindow.cancelAnimationFrame?.(translationReturnFrame);
            translationReturnFrame = null;
        }
    };
    const returnToTranslation = () => {
        let point = translationReturnPoint;
        if (!point || destroyed || point.sourceMarkdown !== currentTranslationSourceMarkdown) {
            clearTranslationReturn();
            return;
        }
        translationNavigationInProgress = true;
        try {
            if (currentTranslationView !== point.view) hostSetTranslationView?.(point.view);
        }
        finally {
            translationNavigationInProgress = false;
        }
        clearTranslationReturn();
        if (currentTranslationView !== point.view) return;
        point = remapTranslationReturn(point, currentTranslationPairs, currentTranslationMarkdown);
        if (!point) return;
        invalidateTranslationSelection();
        activateDOMGlobals(ownerWindow);
        const from = point.ranges[0].from;
        const to = point.ranges.at(-1).to;
        // Let the transaction sync focus before restoring the native range.
        // A deferred focus update can move a table selection to the widget edge.
        view.focus();
        view.dispatch({ selection: { anchor: from, head: to } });
        const selectionEpoch = annotationSelectionClearEpoch;
        const restoredDocument = view.state.doc;
        const isCurrent = () => !destroyed && view.state.doc === restoredDocument
            && currentTranslationView === point.view
            && currentTranslationSourceMarkdown === point.sourceMarkdown
            && annotationSelectionClearEpoch === selectionEpoch;
        if (point.markdown !== currentTranslationMarkdown) {
            point.scrollTop = Math.max(0, view.lineBlockAt(from).top - point.viewportOffset);
        }
        holdNavigationReveal(view, point.scrollTop);
        view.scrollDOM.scrollTop = point.scrollTop;
        view.scrollDOM.scrollLeft = point.scrollLeft;
        const restore = attempt => {
            if (!isCurrent()) return;
            // Read only after CodeMirror has rendered the returned viewport.
            // The saved DOM descriptors also cover table replacement widgets,
            // whose characters domAtPos() cannot address.
            view.requestMeasure({
                read: () => isCurrent() ? point.domPoints.map(saved => (
                    restoredTranslationDOMPoint(view, saved)
                )) : null,
                write: points => {
                    if (!isCurrent() || !points) return;
                    if (points.every(Boolean)) {
                        const range = ownerWindow.document.createRange();
                        range.setStart(points[0].node, points[0].offset);
                        range.setEnd(points[1].node, points[1].offset);
                        const selection = rootSelectionFor(parent);
                        selection.removeAllRanges();
                        selection.addRange(range);
                        scheduleTranslationSelectionUpdate();
                    }
                    else if (attempt < 2 && typeof ownerWindow.requestAnimationFrame === 'function') {
                        translationReturnFrame = ownerWindow.requestAnimationFrame(() => {
                            translationReturnFrame = null;
                            restore(attempt + 1);
                        });
                    }
                    else flashEditorRange(from, to);
                    view.scrollDOM.scrollTop = point.scrollTop;
                    view.scrollDOM.scrollLeft = point.scrollLeft;
                },
            });
        };
        restore(0);
    };
    const locateTranslationSource = (active, source, annotateInOriginal) => {
        if (destroyed || activeTranslationSelection !== active || view.state.doc !== active.doc) return;
        if (active.view === 'translated' && (typeof hostRevealTranslationSource !== 'function'
            || typeof hostSetTranslationView !== 'function')) return;
        clearTranslationReturn();
        const from = active.ranges[0].from;
        translationReturnPoint = {
            view: active.view,
            block: currentTranslationPairs.find(pair => pair.from <= from && from < pair.to),
            viewportOffset: view.lineBlockAt(from).top - view.scrollDOM.scrollTop,
            markdown: view.state.doc.toString(),
            sourceMarkdown: currentTranslationSourceMarkdown,
            ranges: active.ranges,
            domPoints: active.domPoints,
            scrollTop: view.scrollDOM.scrollTop,
            scrollLeft: view.scrollDOM.scrollLeft,
        };
        recordNavigationPoint();
        if (active.view === 'compare') {
            const cell = markedSourceCell(source);
            if (cell?.scrollIntoView) cell.scrollIntoView({ block: 'center' });
            else requestEditorScroll(view, source.viewSourceFrom, active.doc, true, 'center');
        }
        else {
            translationNavigationInProgress = true;
            try {
                hostRevealTranslationSource(source);
            }
            finally {
                translationNavigationInProgress = false;
            }
        }
        if (!translationReturnPoint) return;
        if (annotateInOriginal) {
            const from = currentTranslationView === 'original' ? source.sourceFrom
                : currentTranslationView === 'compare' ? source.viewSourceFrom : null;
            if (Number.isSafeInteger(from) && from >= 0 && from < view.state.doc.length) {
                view.dispatch({ selection: { anchor: from } });
                view.focus();
            }
        }
        const button = ownerWindow.document.createElementNS(XHTML_NAMESPACE, 'button');
        button.type = 'button';
        button.className = 'mktero-translation-return';
        button.dataset.action = 'return-to-translation';
        button.textContent = t('ai.translationSourceReturn');
        button.addEventListener('mousedown', event => event.preventDefault());
        button.addEventListener('click', returnToTranslation);
        parent.appendChild(button);
        translationReturnElement = button;
    };

    const applyTranslationSelection = () => {
        translationSelectionScheduled = false;
        // Original selections have no translated-side marks to clear. Even an
        // empty transaction can restore the editor cursor over a widget range.
        if (destroyed || !view || currentTranslationView === 'original'
            || selectionDrag || annotationTool?.isActive()) return;
        const nativeSelection = rootSelectionFor(parent);
        if (translationSourcePopup.contains(nativeSelection?.anchorNode)
            || annotationPopup.isNoteOpen()) return;
        const resolved = translationSelectionForDOM();
        if (resolved && resolved.key === cancelledTranslationKey) return;
        cancelledTranslationKey = null;
        if (!resolved) {
            // WebKit may clear the native range when tabbing among buttons.
            // Keep the resolved original while the reader uses its popup.
            if (translationSourcePopup.isEditing()) {
                view.dispatch({ effects: setTranslationSelection.of(null) });
                return;
            }
            if (translationSourcePopup.contains(interactionRoot.activeElement)) return;
            invalidateTranslationSelection();
            view.dispatch({ effects: setTranslationSelection.of(null) });
            return;
        }
        if (activeTranslationSelection?.key === resolved.key) return;
        invalidateTranslationSelection();
        const active = {
            ...resolved,
            doc: view.state.doc,
            view: currentTranslationView,
            anchor: selectionAnchor(rootSelectionFor(parent), view.dom, null, {
                wholeSelection: true,
            }),
        };
        activeTranslationSelection = active;
        updateTranslationSelection(active);
    };

    const readableSourceExcerpts = excerpts => {
        const unique = new Map(excerpts.map(excerpt => [
            `${excerpt.sourceFrom}:${excerpt.sourceTo}`, excerpt,
        ]));
        return [...unique.values()].sort((left, right) => left.sourceFrom - right.sourceFrom)
            .flatMap(excerpt => {
                const range = { from: excerpt.sourceFrom, to: excerpt.sourceTo };
                const text = sourceExcerptText(excerpt.id, range.from, range.to);
                if (!text) return [];
                const mathSegments = mathSegmentsForQuote(currentTranslationSourceMarkdown, [range], text);
                return [{ ...excerpt, text, mathSegments }];
            });
    };

    const updateTranslationSelection = active => {
        active.confirmed = readableSourceExcerpts(active.hits);
        const context = readableSourceExcerpts(active.unaligned.map(pair => ({
            ...wholeSourceExcerpt(pair), wholeBlock: true,
        })));
        const contextIDs = new Set(context.map(excerpt => excerpt.id));
        // Show a partially matched paragraph once. Keep its confirmed ranges
        // separately for annotations, comments and sourced copies.
        active.excerpts = [...active.confirmed.filter(excerpt => !contextIDs.has(excerpt.id)),
            ...readableSourceExcerpts(active.equations), ...context]
            .sort((left, right) => left.sourceFrom - right.sourceFrom);
        for (let index = 1; index < active.excerpts.length; index++) {
            const previous = active.excerpts[index - 1];
            const next = active.excerpts[index];
            if (previous.id !== next.id || previous.wholeBlock || next.wholeBlock) continue;
            const separator = currentTranslationSourceMarkdown.slice(previous.sourceTo, next.sourceFrom);
            if (!/\S/u.test(separator)) {
                // Each visible excerpt is trimmed. Restore the boundary whitespace
                // even when the alignment included a space inside one of its ranges.
                const trailing = currentTranslationSourceMarkdown.slice(previous.sourceFrom, previous.sourceTo).match(/\s*$/u)[0];
                const leading = currentTranslationSourceMarkdown.slice(next.sourceFrom, next.sourceTo).match(/^\s*/u)[0];
                next.separator = trailing + separator + leading;
            }
        }
        if (active.view === 'compare') {
            view.dispatch({ effects: setTranslationSelection.of(active.excerpts.map(excerpt => ({
                id: excerpt.id, from: excerpt.viewSourceFrom, to: excerpt.viewSourceTo,
            }))) });
            // Marking the source can rebuild table replacement widgets on both
            // sides. Put a cell selection onto the fresh translated widget
            // before its queued selectionchange sees detached text nodes.
            if (active.domPoints.some(point => point?.table)) {
                const points = active.domPoints.map(point => restoredTranslationDOMPoint(view, point));
                if (points.every(Boolean)) {
                    const range = ownerWindow.document.createRange();
                    range.setStart(points[0].node, points[0].offset);
                    range.setEnd(points[1].node, points[1].offset);
                    const selection = rootSelectionFor(parent);
                    selection.removeAllRanges();
                    selection.addRange(range);
                }
            }
        }
        renderTranslationSelection(active);
    };

    const renderTranslationSelection = active => {
        const isCurrent = () => !destroyed && activeTranslationSelection === active && view.state.doc === active.doc;
        const excerpts = active.excerpts;
        const selected = active.confirmed;
        const blockOnly = !selected.length && excerpts.length > 0;
        const skippedBlockCount = new Set([...active.unmapped, ...active.unaligned.map(pair => pair.id)]).size;
        const { selection, unavailable } = resolveTranslationAnnotation(selected);
        let copyTarget = null;
        if (selection && selection.ranges.every((range, index, ranges) => index === 0
            || !/\S/u.test(currentTranslationSourceMarkdown.slice(ranges[index - 1].to, range.from)))) {
            // Sourced copy accepts one continuous passage. Annotation ranges stay disjoint.
            copyTarget = { kind: 'selection', text: selection.text, ranges: [
                { from: selection.ranges[0].from, to: selection.ranges.at(-1).to },
            ] };
        }
        const firstExcerpt = excerpts[0];
        const source = firstExcerpt && { ...firstExcerpt, blocks: excerpts };
        let sourceLocation = null;
        for (const excerpt of selected.length ? selected : excerpts) {
            sourceLocation = resolveSourceMapSelectionLocation(currentOriginalSourceMap,
                { from: excerpt.sourceFrom, to: excerpt.sourceTo }, currentTranslationSourceMarkdown.length);
            if (sourceLocation) break;
        }
        annotationPopup.close();
        translationSourcePopup.open({
            anchor: active.anchor,
            excerpts,
            hasSentenceGroup: excerpts.some(excerpt => excerpt.sourceKind === 'sentence-group'),
            hasWholeCaption: excerpts.some(excerpt => excerpt.sourceKind === 'caption'),
            unavailable: excerpts.length ? unavailable : t('ai.translationSourceUnmapped'),
            selection,
            selectionContext: {
                side: 'source', rangesAreSource: true,
                ...(skippedBlockCount > 0 ? { skippedBlockCount } : {}),
            },
            blockOnly,
            canAnnotate: canSaveTranslation,
            copyTarget,
            canCopySource: Boolean(copyTarget && createSourcedEvidence(
                currentTranslationSourceMarkdown, currentOriginalSourceMap, copyTarget
            )),
            sourceLocation,
            onOpenNote: () => retainSelectionHighlight({ ranges: active.ranges }),
            locateSource: source && (active.view === 'compare'
                || (typeof hostRevealTranslationSource === 'function'
                    && typeof hostSetTranslationView === 'function'))
                ? () => { if (isCurrent()) locateTranslationSource(active, source, blockOnly && canSaveTranslation); }
                : null,
        });
    };

    // Several confirmed passages in one original block count once toward the cap.
    const MAX_TRANSLATED_SELECTION_BLOCKS = 8;

    const invalidateTranslationSelection = () => {
        activeTranslationSelection = null;
        translationSourcePopup.close();
    };

    const sourceExcerptText = (id, from, to) => String(hostTranslateOriginalBlockText
        ? hostTranslateOriginalBlockText(id, { from, to }) || ''
        : visibleMarkdownTextForRanges(currentTranslationSourceMarkdown, [{ from, to }])).trim();
    const resolveTranslationAnnotation = excerpts => {
        const ranges = [];
        for (const { sourceFrom: from, sourceTo: to } of excerpts) {
            const last = ranges.at(-1);
            if (last && from <= last.to) last.to = Math.max(last.to, to);
            else ranges.push({ from, to });
        }
        if (new Set(excerpts.map(excerpt => excerpt.id)).size > MAX_TRANSLATED_SELECTION_BLOCKS) {
            return { unavailable: t('annotation.sourceBlockUnavailable', { count: MAX_TRANSLATED_SELECTION_BLOCKS }) };
        }
        if (ranges.length > MAX_MARKDOWN_ANNOTATION_SEGMENTS) {
            return { unavailable: t('annotation.tooManySegments') };
        }
        const text = visibleMarkdownTextForRanges(currentTranslationSourceMarkdown, ranges).trim();
        return { selection: text ? { text, ranges } : null };
    };

    const scheduleTranslationSelectionUpdate = () => {
        if (selectionDrag || translationSelectionScheduled || destroyed) return;
        translationSelectionScheduled = true;
        // Let the browser and CodeMirror finish updating the final range.
        if (typeof ownerWindow.requestAnimationFrame === 'function') {
            ownerWindow.requestAnimationFrame(applyTranslationSelection);
            return;
        }
        ownerWindow.setTimeout?.(applyTranslationSelection, 0);
    };
    // Mouse compatibility events and their pointer events describe the same drag.
    const dragPointer = event => event.pointerType === 'mouse' ? 'mouse' : event.pointerId ?? 'mouse';
    const startTranslationDrag = event => {
        if (annotationTool.consumes(event)) return;
        if (selectionDrag || event.button !== 0 || event.isPrimary === false) return;
        selectionDrag = { pointer: dragPointer(event), viewport: view.scrollDOM.getBoundingClientRect() };
        if (currentTranslationView === 'original') return;
        cancelledTranslationKey = null;
        invalidateTranslationSelection();
    };
    const finishTranslationDrag = event => {
        if (event.button !== 0 || selectionDrag?.pointer !== dragPointer(event)) return;
        const { viewport } = selectionDrag;
        selectionDrag = null;
        if (selectionViewportMoved(view, viewport)) {
            clearFinishedAnnotationSelection(annotationSelectionClearEpoch, () => true);
        }
        onReadingSelectionChange?.();
        scheduleTranslationSelectionUpdate();
    };
    const cancelTranslationDrag = event => {
        if (!selectionDrag
            || (event.type === 'pointercancel' && selectionDrag.pointer !== dragPointer(event))) return;
        selectionDrag = null;
        onReadingSelectionChange?.();
        if (currentTranslationView === 'original') return;
        // Gecko may still deliver selectionchange for the abandoned range.
        cancelledTranslationKey = translationSelectionForDOM()?.key ?? null;
        if (currentTranslationView === 'compare') {
            view.dispatch({ effects: setTranslationSelection.of(null) });
        }
    };
    const readSourceSelection = () => {
        const visible = selectedMarkdownAnnotation(view, currentChromeRanges, { analysisCache });
        if (!visible) return null;
        const hiddenRanges = selectionHiddenRanges(
            currentChromeRanges, currentSourceActionRanges, view.state.doc.length
        );
        const selection = currentSourceActionRanges === null
            ? visible
            : selectedMarkdownAnnotation(view, hiddenRanges, { analysisCache });
        if (!selection || !selectionSupportsSourceActions(selection, currentSourceActionRanges)) {
            return { selection: null };
        }
        return { selection, hiddenRanges };
    };
    const sourceSelectionContext = hiddenRanges => {
        const context = { side: 'source' };
        selectionSources.set(context, { doc: view.state.doc, hiddenRanges });
        return context;
    };
    function matchesToolSelection(expected) {
        if (!view.state.selection.main.eq(expected)) return false;
        const selection = rootSelectionFor(parent);
        if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return false;
        const range = selection.getRangeAt(0);
        return selectionNodeInEditor(view, range.startContainer)
            && selectionNodeInEditor(view, range.endContainer)
            && selectionMarkdownPosition(view, range.startContainer, range.startOffset, 'start') === expected.from
            && selectionMarkdownPosition(view, range.endContainer, range.endOffset, 'end') === expected.to;
    }

    async function commitToolSelection({ tool, doc, from, to }) {
        if (destroyed || view.state.doc !== doc || tool !== getAnnotationTool()) return;
        const range = view.state.selection.main;
        if (range.empty || range.from !== from || range.to !== to) return;
        const epoch = annotationSelectionClearEpoch;
        const stillSelected = () => view.state.doc === doc && matchesToolSelection(range);
        try {
            const result = stillSelected() && readSourceSelection();
            if (!result?.selection) {
                if (doc.sliceString(from, to).trim()) onAnnotationActionError?.('annotation.toolRetry');
                clearFinishedAnnotationSelection(epoch, stillSelected);
                return;
            }
            const context = sourceSelectionContext(result.hiddenRanges);
            await saveSelectionAnnotation(selectionAnnotationDraft(result.selection, tool), context, range);
        }
        catch (error) {
            if (destroyed || view.state.doc !== doc) return;
            onAnnotationActionError?.(annotationErrorKey(error, 'annotation.createFailed'), error);
            clearFinishedAnnotationSelection(epoch, stillSelected);
        }
    }

    const openSelectedMarkdownActions = event => {
        if (event.button !== 0 || annotationTool.consumes(event)) return;
        // Clamp before the annotation reads the selection. A drag that never
        // left the caption must not keep the paragraphs Firefox pulled in.
        captionSelection.prepare(event);
        if (activeCorrection || tableCorrectionEditing) return;
        if (interactionPopups.some(popup => popup.contains(event.target))) {
            return;
        }
        activateDOMGlobals(ownerWindow);
        const domSelection = rootSelectionFor(parent);
        clampSelectionFocusToPointerLine(view, domSelection, event);
        const result = readSourceSelection();
        if (!result) return;
        const { selection, hiddenRanges } = result;
        if (!selection) {
            openSelectionKey = null;
            // A translated-side selection has its own answer: the reading mark
            // in Bilingual and the bubble in Translation. Explaining that
            // annotations need the original would contradict the action that
            // same selection now offers.
            if (translationSelectionForDOM()) return;
            invalidateTranslationSelection();
            // A translation-only view has no source text anywhere; only a
            // comparison selection of translated text needs explaining.
            if (!currentSourceActionRanges?.length) {
                annotationPopup.close();
                return;
            }
            for (const popup of interactionPopups) {
                if (popup !== annotationPopup) popup.close();
            }
            annotationPopup.openSelectionHint({
                anchor: selectionAnchor(domSelection, event.target, event),
            });
            return;
        }
        const selectionKey = markdownSelectionKey(selection);
        if (annotationPopup.isSelectionOpen()
            && openSelectionKey === selectionKey) {
            return;
        }
        invalidateTranslationSelection();
        openSelectionKey = selectionKey;
        const copyTarget = { kind: 'selection', ...selection };
        const evidence = createSourcedEvidence(
            view.state.doc.toString(),
            currentSourceMap,
            copyTarget,
            currentFigureViews
        );
        for (const popup of interactionPopups) {
            if (popup !== annotationPopup) popup.close();
        }
        const selectionContext = sourceSelectionContext(hiddenRanges);
        const selectedDocument = view.state.doc;
        annotationPopup.openSelection({
            anchor: selectionAnchor(
                domSelection,
                event.target,
                event
            ),
            onOpenNote: () => retainSelectionHighlight(selection),
            selection,
            getTranslationMath: () => mathSegmentsForQuote(
                selectedDocument.toString(), selection.ranges, selection.text
            ),
            selectionContext,
            copyTarget,
            sourceLocation: selectionSourceLocation(
                currentSourceMap,
                copyTarget,
                view.state.doc.length
            ),
            canCopySource: Boolean(evidence),
        });
    };
    // CodeMirror copies a drag into its own selection and paints Highlight
    // over the text. Clearing only the window selection leaves that layer,
    // and in the shadow root it may not even be the selection CodeMirror reads.
    const clearFinishedAnnotationSelection = (epoch, canClear) => {
        if (destroyed) return;
        const clear = () => {
            if (destroyed || epoch !== annotationSelectionClearEpoch || !canClear()) return;
            captionSelection.clear();
            const selection = rootSelectionFor(parent);
            if (selection?.isCollapsed || (selectionNodeInEditor(view, selection?.anchorNode)
                && selectionNodeInEditor(view, selection?.focusNode))) {
                clearReaderTextSelection(parent, view?.root);
            }
            // The note input keeps a retained highlight of its own. Collapsing
            // the editor selection while that input is open can steal its focus.
            if (parent.querySelector('.mktero-annotation-note-input')) return;
            if (!view || view.state.selection.main.empty) return;
            view.dispatch({
                selection: { anchor: view.state.selection.main.to },
            });
        };
        clear();
        ownerWindow.requestAnimationFrame?.(clear);
    };
    const retainSelectionHighlight = selection => {
        const range = selection?.ranges?.[0];
        if (!range) return;
        view.dispatch({
            effects: setRetainedSelection.of({
                from: range.from,
                to: range.to,
            }),
        });
    };
    const closeSelectionActions = event => {
        if (event.button !== 0) return;
        const targetsPopup = popup => popup.contains(event.target)
            || event.composedPath?.().some(target => target?.nodeType && popup.contains(target));
        if (!targetsPopup(annotationPopup)) annotationPopup.close({ saveNote: true });
        if (!targetsPopup(translationSourcePopup)) translationSourcePopup.close();
    };
    const interactionRoot = parent.getRootNode?.() || ownerWindow.document;
    const closeSelectionActionsOutsideRoot = event => {
        if (event.button !== 0) return;
        const eventPath = event.composedPath?.() || [];
        if (eventPath.includes(interactionRoot)
            || event.target === interactionRoot.host) {
            return;
        }
        annotationPopup.close({ saveNote: true });
        translationSourcePopup.close();
    };
    interactionRoot.addEventListener(
        'mousedown',
        closeSelectionActions,
        true
    );
    if (interactionRoot !== ownerWindow.document) {
        ownerWindow.document.addEventListener(
            'mousedown',
            closeSelectionActionsOutsideRoot,
            true
        );
    }
    const closeSelectionActionsOnEscape = event => {
        if (event.key !== 'Escape'
            || !(annotationPopup.isSelectionOpen()
                || annotationPopup.isSelectionHintOpen()
                || (annotationPopup.isEditing() && !annotationPopup.contains(interactionRoot.activeElement))
                || translationSourcePopup.isOpen())) {
            return;
        }
        const active = interactionRoot.activeElement;
        const wasInPopup = annotationPopup.contains(active) || translationSourcePopup.contains(active);
        event.preventDefault();
        event.stopPropagation();
        annotationPopup.close();
        translationSourcePopup.close();
        if (wasInPopup) view.contentDOM.focus({ preventScroll: true });
    };
    ownerWindow.document.addEventListener(
        'keydown',
        closeSelectionActionsOnEscape,
        true
    );
    const focusSelectionActions = event => {
        if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing
            || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
        // The toolbar follows the editor in the DOM. Inline references would
        // take Tab first and dismiss it before the reader could use its actions.
        if (annotationPopup.focusSelection() || translationSourcePopup.focusFirstControl()) {
            event.preventDefault();
            event.stopPropagation();
        }
    };
    annotationTool = createAnnotationToolController({
        view,
        getTool: () => {
            if (destroyed || !saveSelectionAnnotation || activeCorrection || tableCorrectionEditing
                || correctionManagementEnabled || currentTranslationView === 'translated') return null;
            return getAnnotationTool();
        },
        getSourceRanges: () => currentSourceActionRanges,
        onStart() {
            activateDOMGlobals(ownerWindow);
            annotationSelectionClearEpoch++;
            captionSelection.clear();
            annotationPopup.cancelScheduledOpen();
            annotationPopup.close({ saveNote: true });
            invalidateTranslationSelection();
            openSelectionKey = null;
        },
        onStop: onReadingSelectionChange,
        onCommit: commitToolSelection,
        onInvalidRange: () => onAnnotationActionError?.('annotation.toolSourceRange'),
    });
    captionSelection = createCaptionSelectionController({
        parent,
        editorDOM: view.dom,
        ignorePress: event => annotationTool.consumes(event),
        onGestureStart: () => { annotationSelectionClearEpoch += 1; },
        onSelectionChange() {
            scheduleTranslationSelectionUpdate();
            onReadingSelectionChange?.();
        },
    });
    // Observe releases at the window, including when a drag leaves the reader.
    const selectionGestureListeners = [
        [view.dom, 'pointerdown', startTranslationDrag],
        [view.dom, 'mousedown', startTranslationDrag],
        [ownerWindow, 'pointerup', finishTranslationDrag],
        [ownerWindow, 'mouseup', finishTranslationDrag],
        [ownerWindow, 'pointercancel', cancelTranslationDrag],
        [ownerWindow, 'blur', cancelTranslationDrag, false],
        [parent, 'mouseup', openSelectedMarkdownActions],
        [parent, 'mouseup', scheduleTranslationSelectionUpdate],
        [parent, 'keyup', scheduleTranslationSelectionUpdate],
        [view.contentDOM, 'keydown', focusSelectionActions],
    ];
    for (const [target, type, listener, capture = true] of selectionGestureListeners) {
        target.addEventListener(type, listener, capture);
    }
    const copyDelivery = typeof deliverCopy === 'function'
        && typeof ownerWindow.setTimeout === 'function'
        ? createCopyDelivery({
            readText: () => deliverCopy({ action: 'read' }),
            writeText: (text, { html = '' } = {}) => deliverCopy(
                html ? { action: 'write', text, html } : { action: 'write', text }
            ),
            setTimeout: ownerWindow.setTimeout?.bind(ownerWindow),
            clearTimeout: ownerWindow.clearTimeout?.bind(ownerWindow),
            // A view without the hook (the browser preview) never stops a
            // delivery for focus; only an explicit false does.
            isActive: () => !destroyed
                && isCopyDeliveryActive?.() !== false,
        })
        : null;
    let copyShortcutWatch = null;
    const clearCopyShortcutWatch = () => {
        if (!copyShortcutWatch) return;
        const { timer } = copyShortcutWatch;
        copyShortcutWatch = null;
        try {
            ownerWindow.clearTimeout?.(timer);
        }
        catch {
            // An unloading window's timers can throw; the watch is already
            // dropped, so a late timer does nothing.
        }
    };
    const deliverReaderCopy = request => {
        if (!copyDelivery || !request) return;
        copyDelivery.deliver(request)
            .then(result => {
                if (result === COPY_FAILED && !destroyed) {
                    onCopyDeliveryFailed?.();
                }
            })
            .catch(error => onCopyDeliveryError?.(error));
    };
    // Bubble phase, so CodeMirror and the note editor have already put their
    // text on the event. Firefox writes the system clipboard once the event
    // returns; the delivery reads it back afterwards. Nothing here changes
    // what a copy puts on the clipboard.
    const verifyReaderCopy = event => {
        if (destroyed || syntheticCopyDispatch) return;
        if (copyShortcutWatch) copyShortcutWatch.observed = true;
        if (!copyDelivery) return;
        deliverReaderCopy(readerCopyRequest(event, view, parent));
    };
    // Adds the note HTML of the copied passage, so a paste into a Zotero
    // note keeps its formulas and tables. Registered before the delivery
    // check, which then hands both flavors to a rewrite.
    const enrichReaderCopy = event => {
        if (destroyed || activeCorrection || tableCorrectionEditing) return;
        enrichReaderCopyEvent(event, view, {
            chromeRanges: currentChromeRanges,
            analysisCache,
            popups: interactionPopups,
            onError: onCopyDeliveryError,
        });
    };
    parent.addEventListener('copy', enrichReaderCopy);
    parent.addEventListener('copy', verifyReaderCopy);
    // Ctrl/Cmd+C normally ends in a copy event above. When it does not, for
    // example because keyboard focus is in another frame while the reader's
    // selection is still visible, the reader's own selection is copied the
    // same way CodeMirror would copy it.
    const watchCopyShortcut = () => {
        if (destroyed || !copyDelivery) return;
        if (activeCorrection || tableCorrectionEditing) return;
        if (!readerSelectionText(rootSelectionFor(parent), view)) return;
        clearCopyShortcutWatch();
        const watch = { observed: false, timer: null };
        watch.timer = ownerWindow.setTimeout?.(() => {
            if (copyShortcutWatch !== watch) return;
            copyShortcutWatch = null;
            if (watch.observed || destroyed) return;
            const request = fallbackReaderCopyRequest(
                view,
                parent,
                () => renderedSelectionCopy(view, {
                    chromeRanges: currentChromeRanges,
                    analysisCache,
                })
            );
            if (request) deliverReaderCopy({ ...request, writeFirst: true });
        }, COPY_SHORTCUT_GRACE_MS);
        copyShortcutWatch = watch;
    };
    const openPageMarkerSourceLocation = offset => {
        if (typeof openSourceLocation !== 'function') return;
        const markdown = view?.state?.doc?.toString?.() || '';
        const location = pageMarkerLocationAt(
            currentSourceMap,
            markdown,
            offset,
            markdown.length
        );
        if (!location) return;
        Promise.resolve(openSourceLocation(location)).catch(error => {
            onSourceNavigationError?.(error);
        });
    };
    let currentSourceMap = [];
    let currentOriginalSourceMap = [];
    let currentFigureViews = [];
    let currentPendingFigures = null;
    let currentRestoredFigures = new Map();
    let currentChromeRanges = [];
    let currentChromeRangesSource = null;
    let currentChromeRangesLength = -1;
    let currentSourceActionRanges = null;
    let currentTranslationPairs = [];
    let currentTranslationMarkdown = '';
    let currentTranslationSourceMarkdown = '';
    let canSaveTranslation = Boolean(saveSelectionAnnotation);
    // Reused so that "no overlay" keeps one identity and the rendering field
    // can skip the rebuild it would otherwise trigger on every model update.
    let sharedEmptyAnnotationOverlay = null;
    const emptyAnnotationOverlay = () => {
        if (!sharedEmptyAnnotationOverlay) {
            sharedEmptyAnnotationOverlay = createEmptyAnnotationOverlay();
        }
        return sharedEmptyAnnotationOverlay;
    };
    let openSelectionKey = null;
    const placeholderEffect = ranges => setTranslationPlaceholders.of({
        ranges, translated: currentTranslationView === 'translated',
    });
    const setDocument = ({
        markdown,
        annotationOverlay,
        sourceMap,
        originalSourceMap,
        figureMap = null,
        figureViews = null,
        pendingFigures = null,
        chromeRanges,
        documentTitle = '',
        sourceActionRanges,
        translationRanges,
        translationPlaceholders = NO_EDITOR_RANGES,
        translationFailures,
        translationPairs,
        translationView = 'original',
        canAnnotateTranslation = Boolean(saveSelectionAnnotation),
        sourceMarkdown = '',
        translateOriginalBlockText: nextTranslateOriginalBlockText,
        revealTranslationSource: nextRevealTranslationSource,
        setTranslationView: nextSetTranslationView,
    }) => {
        activateDOMGlobals(ownerWindow);
        if (typeof nextTranslateOriginalBlockText === 'function') {
            hostTranslateOriginalBlockText = nextTranslateOriginalBlockText;
        }
        if (typeof nextRevealTranslationSource === 'function') {
            hostRevealTranslationSource = nextRevealTranslationSource;
        }
        if (typeof nextSetTranslationView === 'function') {
            hostSetTranslationView = nextSetTranslationView;
        }
        if (translationHighlightTimer !== null) {
            ownerWindow.clearTimeout?.(translationHighlightTimer);
            translationHighlightTimer = null;
        }
        const value = String(markdown || '');
        const documentChanged = value !== view.state.doc.toString();
        const viewportCenterOffset = Number.isSafeInteger(
            activeCorrection?.viewportCenterOffset
        )
            ? activeCorrection.viewportCenterOffset
            : editorViewportCenterOffset(view);
        pendingCorrectionViewportCenterOffset = viewportCenterOffset;
        if (activeCorrection) correctionViewportFallbackEnabled = true;
        if (documentChanged) {
            captionSelection.clear();
            clearNavigationHistory();
            if (selectionFlashTimer !== null) {
                ownerWindow.clearTimeout?.(selectionFlashTimer);
                selectionFlashTimer = null;
            }
        }
        activeTableCorrection?.cancel?.({
            focus: false,
            force: true,
        });
        activeCorrection = null;
        correctionBusy = false;
        correctionToolbar?.setBusy(false);
        correctionToolbar?.hide();
        if (tableCorrectionEditing) onTableCorrectionActivityChange?.(false);
        tableCorrectionEditing = false;
        activeTableCorrection = null;
        for (const feature of referenceFeatureList) {
            feature.popup.close();
            feature.highlight.cancel();
        }
        // Save comments before replacing the text. For a same-text refresh,
        // update the saved annotation while the existing toolbar stays mounted.
        if (documentChanged) annotationPopup.close({ saveNote: true });
        annotationPopup.refreshOverlay(annotationOverlay);
        if (!documentChanged) translationSourcePopup.refreshAnnotation();
        currentSourceMap = Array.isArray(sourceMap) ? sourceMap : [];
        const originalMapChanged = currentOriginalSourceMap !== originalSourceMap;
        currentOriginalSourceMap = originalSourceMap;
        currentFigureViews = figureViews
            || computeDocumentFigures(analysisCache, value, { figureMap });
        const chromeRangesSource = Array.isArray(chromeRanges)
            ? chromeRanges
            : null;
        if (chromeRangesSource !== currentChromeRangesSource
            || value.length !== currentChromeRangesLength) {
            currentChromeRangesSource = chromeRangesSource;
            currentChromeRangesLength = value.length;
            currentChromeRanges = normalizeChromeRanges(
                chromeRangesSource,
                value.length
            );
        }
        const nextSourceActionRanges = Array.isArray(sourceActionRanges)
            ? normalizeSourceActionRanges(sourceActionRanges, value.length)
            : null;
        const sourceValue = String(sourceMarkdown || '');
        const nextPairs = Array.isArray(translationPairs)
            ? translationPairs.flatMap(pair => {
                const translated = { from: pair?.translatedFrom, to: pair?.translatedTo };
                if (!validReaderRange(translated, { from: 0, to: value.length })) return [];
                const sourceKnown = Number.isSafeInteger(pair.sourceFrom)
                    && Number.isSafeInteger(pair.sourceTo)
                    && pair.sourceFrom >= 0 && pair.sourceTo > pair.sourceFrom
                    && (!sourceValue || pair.sourceTo <= sourceValue.length);
                const sourceViewKnown = validReaderRange({
                    from: pair.sourceViewFrom, to: pair.sourceViewTo,
                }, { from: 0, to: value.length });
                if (pair.displayEquation && (!sourceKnown || value.slice(translated.from, translated.to)
                    !== sourceValue.slice(pair.sourceFrom, pair.sourceTo))) return [];
                const comparisonSourceFallback = translationView === 'compare'
                    && sourceKnown && pair.sourceTo <= value.length;
                return [{
                    id: String(pair.id || ''),
                    type: pair.type,
                    displayEquation: Boolean(pair.displayEquation),
                    sourceFallback: Boolean(pair.sourceFallback),
                    ...translated,
                    units: normalizeReaderAlignmentUnits(pair, translated,
                        translationView === 'compare', sourceValue.length, value.length),
                    ...(sourceKnown
                        ? { sourceFrom: pair.sourceFrom, sourceTo: pair.sourceTo }
                        : {}),
                    ...(sourceViewKnown || comparisonSourceFallback
                        ? {
                            sourceViewFrom: sourceViewKnown
                                ? pair.sourceViewFrom
                                : pair.sourceFrom,
                            sourceViewTo: sourceViewKnown
                                ? pair.sourceViewTo
                                : pair.sourceTo,
                        }
                        : {}),
                }];
            }).sort((left, right) => left.from - right.from)
            : [];
        const nextTranslationView = ['compare', 'translated'].includes(translationView)
            ? translationView : 'original';
        const sourceChanged = documentChanged || currentTranslationView !== nextTranslationView
            || currentTranslationSourceMarkdown !== sourceValue;
        if (sourceChanged || (annotationTool.isActive()
            && JSON.stringify(currentSourceActionRanges) !== JSON.stringify(nextSourceActionRanges))) {
            annotationTool.cancel();
            annotationSelectionClearEpoch++;
        }
        currentSourceActionRanges = nextSourceActionRanges;
        if (sourceChanged) {
            cancelledTranslationKey = null;
            if (!translationNavigationInProgress && translationReturnPoint
                && (currentTranslationView !== nextTranslationView
                    || translationReturnPoint.sourceMarkdown !== sourceValue
                    || !remapTranslationReturn(translationReturnPoint, nextPairs, value))) {
                clearTranslationReturn();
            }
        }
        const capabilityChanged = canSaveTranslation !== canAnnotateTranslation;
        canSaveTranslation = canAnnotateTranslation;
        const keepTranslationSelection = activeTranslationSelection && !documentChanged
            && currentTranslationView === nextTranslationView
            && currentTranslationSourceMarkdown === sourceValue
            && JSON.stringify(currentTranslationPairs) === JSON.stringify(nextPairs);
        if (!keepTranslationSelection) invalidateTranslationSelection();
        currentTranslationPairs = nextPairs;
        currentTranslationMarkdown = value;
        currentTranslationSourceMarkdown = sourceValue;
        currentTranslationView = nextTranslationView;
        const nextPendingFigures = pendingFigures instanceof Map
            ? pendingFigures
            : null;
        // Figure ids are positional and the next conversion reuses them.
        // An annotation refresh passes the same pending Map and does not
        // replay finished crops, so drop those crops only when that Map is
        // replaced or cleared.
        const pendingFiguresReplaced = nextPendingFigures !== currentPendingFigures;
        if (pendingFiguresReplaced) {
            currentPendingFigures = nextPendingFigures;
            currentRestoredFigures = new Map();
        }
        const effects = [
            ...referenceFeatureList.map(feature => feature.effect.of(null)),
            ...(documentChanged ? [setSelectionFlash.of(null)] : []),
            setAnnotationOverlay.of(
                annotationOverlay || emptyAnnotationOverlay()
            ),
            setChromeRanges.of(currentChromeRanges),
            setDocumentTitle.of(documentTitle),
            setFigureViews.of(currentFigureViews),
            setPendingFigures.of(nextPendingFigures),
            ...(pendingFiguresReplaced
                ? [setRestoredFigures.of(currentRestoredFigures)]
                : []),
            setTranslationRanges.of(translationRanges || NO_EDITOR_RANGES),
            placeholderEffect(translationPlaceholders),
            setTranslationFailures.of(translationFailures || NO_EDITOR_RANGES),
            setTranslationPairs.of(currentTranslationPairs.filter(pair => !pair.displayEquation).map(pair => {
                const sourceFrom = translationView === 'compare'
                    ? pair.sourceViewFrom
                    : translationView === 'original'
                        ? pair.sourceFrom
                        : null;
                const sourceTo = translationView === 'compare'
                    ? pair.sourceViewTo
                    : translationView === 'original'
                        ? pair.sourceTo
                        : null;
                return {
                    id: pair.id,
                    type: pair.type,
                    ...(Number.isSafeInteger(sourceFrom)
                        ? { sourceFrom, sourceTo }
                        : {}),
                    translatedFrom: pair.from,
                    translatedTo: pair.to,
                };
            })),
            setTranslationPairHighlight.of(null),
            ...(!keepTranslationSelection ? [setTranslationSelection.of(null)] : []),
            setDocumentSearchHighlight.of({
                matches: [],
                activeIndex: -1,
            }),
            setInlineEditingRange.of(null),
            editingMode.reconfigure([
                EditorView.editable.of(false),
                EditorState.readOnly.of(true),
            ]),
        ];
        if (value === view.state.doc.toString()) {
            sameTextRefreshAt = editorClock();
            view.dispatch({ effects });
            annotationPopup.refreshAnchor();
            if ((capabilityChanged || originalMapChanged) && keepTranslationSelection && translationSourcePopup.isOpen()) {
                renderTranslationSelection(activeTranslationSelection);
            }
            return;
        }
        // Mapping a selection through a whole-document replacement would
        // select the entire new text, as when switching to a translation
        // mid-selection. A selection inside text both versions start with
        // (a streamed translation growing at the end) keeps its offsets;
        // any other collapses to the start.
        const current = view.state.doc.toString();
        const shared = sharedPrefixLength(current, value);
        const keep = view.state.selection.ranges.every(range => range.to <= shared);
        view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: value },
            selection: keep ? view.state.selection : { anchor: 0 },
            effects,
        });
    };
    return {
        getMarkdown() {
            return view.state.doc.toString();
        },
        // Called by the view when Ctrl/Cmd+C is pressed outside a text field.
        watchCopyShortcut,
        // Another copy replaced the clipboard; an older delivery must not
        // write over it. A pending Ctrl/Cmd+C watch stays: if the chord's
        // copy landed outside the reader, the reader's selection is still
        // what the reader asked to copy.
        cancelCopyDelivery() {
            copyDelivery?.cancel();
        },
        cancelAnnotationGesture() {
            annotationTool.cancel();
        },
        hasReadingSelection() {
            const selection = rootSelectionFor(parent);
            return Boolean(selectionDrag) || annotationTool.isActive() || annotationPopup.isEditing()
                || annotationPopup.isSelectionOpen() || annotationPopup.isNoteOpen()
                || translationSourcePopup.isOpen()
                || Boolean(selection && !selection.isCollapsed && view.contentDOM.contains(selection.anchorNode));
        },
        hasActiveCorrection() {
            return Boolean(activeCorrection);
        },
        // A closing tab cannot be vetoed, so its owner saves this draft
        // before destroy() cancels the open block or table cell.
        getPendingCorrection() {
            if (destroyed) return null;
            if (activeCorrection) {
                return activeCorrection.dirty
                    ? activeCorrectionPayload(activeCorrection)
                    : null;
            }
            return activeTableCorrection?.pendingCorrection?.() || null;
        },
        setDocument,
        openAnnotationActions({ anchor, annotation, findAnchor }) {
            if (destroyed) return;
            translationSourcePopup.close();
            annotationPopup.openActions({ anchor, annotation, focus: true, findAnchor });
        },
        refreshAnnotationAnchor() {
            annotationPopup.refreshAnchor();
        },
        refreshAnnotationNoteTarget() {
            annotationPopup.refreshNoteTarget();
            translationSourcePopup.refreshNoteTarget();
        },
        showRestoredFigure(figure) {
            if (destroyed || !figure || figure.id == null) return;
            activateDOMGlobals(ownerWindow);
            const next = new Map(currentRestoredFigures);
            next.set(figure.id, figure);
            currentRestoredFigures = next;
            view.dispatch({
                effects: setRestoredFigures.of(next),
            });
        },
        setMarkdown(markdown) {
            setDocument({
                markdown,
                annotationOverlay: createEmptyAnnotationOverlay(),
            });
        },
        setCorrectionState({
            enabled = false,
            blocks = [],
            correctedBlockIDs: corrected = [],
            annotationRanges = [],
        } = {}) {
            activateDOMGlobals(ownerWindow);
            const viewportCenterOffset = Number.isSafeInteger(
                pendingCorrectionViewportCenterOffset
            )
                ? pendingCorrectionViewportCenterOffset
                : editorViewportCenterOffset(view);
            pendingCorrectionViewportCenterOffset = null;
            const nextManagementEnabled = Boolean(enabled);
            if (!nextManagementEnabled) {
                correctionViewportFallbackEnabled = false;
            }
            const nextCorrectionBlocks = Array.isArray(blocks) ? blocks : [];
            const activeBlockAvailable = !activeCorrection
                || nextCorrectionBlocks.some(block => (
                    block?.id === activeCorrection.blockID
                ));
            if (activeCorrection
                && ((!nextManagementEnabled && correctionManagementEnabled)
                    || !activeBlockAvailable)) {
                cancelActiveCorrection();
            }
            correctionManagementEnabled = nextManagementEnabled;
            correctionBlocks = nextCorrectionBlocks;
            correctedBlockIDs = Array.isArray(corrected) ? corrected : [];
            correctionAnnotationRanges = normalizeCorrectionAnnotationRanges(
                annotationRanges,
                view.state.doc.length
            );
            view.dispatch({
                effects: setCorrectionRenderingState.of({
                    enabled: correctionManagementEnabled,
                    blocks: correctionBlocks,
                    correctedBlockIDs,
                }),
            });
            repairViewport(viewportCenterOffset);
        },
        focus() {
            activateDOMGlobals(ownerWindow);
            view.focus();
        },
        retainNavigationOffset(offset) {
            const position = Number(offset);
            if (!Number.isSafeInteger(position)
                || position < 0 || position > view.state.doc.length) return;
            navigationReveals.set(view, {
                document: view.state.doc,
                position,
                scrollTop: Number(view.scrollDOM.scrollTop),
                until: 0,
            });
        },
        measureReadingWindow() {
            if (destroyed || !view.scrollDOM.isConnected || view.scrollDOM.ownerDocument.hidden) return null;
            const { scrollTop, clientHeight: height } = view.scrollDOM;
            const padding = view.documentPadding;
            const top = scrollTop - padding.top;
            const limit = view.contentHeight - padding.top - padding.bottom;
            if (!(height > 0 && limit > 0) || !Number.isFinite(top)) return null;
            function range(start, end) {
                const lo = Math.max(0, start);
                const hi = Math.min(limit, end);
                if (hi <= lo) return null;
                return {
                    from: view.lineBlockAtHeight(lo).from,
                    to: view.lineBlockAtHeight(Math.max(lo, hi - 1)).to,
                };
            }
            const visible = range(top, top + height);
            if (!visible) return null;
            return { visible, below: range(top + height, top + 2 * height), above: range(top - height / 2, top) };
        },
        readingViewportAnchor(offset) {
            if (!view.scrollDOM.clientHeight || offset < 0 || offset > view.state.doc.length) return undefined;
            const block = view.lineBlockAt(offset);
            const top = view.scrollDOM.scrollTop - view.documentPadding.top;
            if (block.bottom < top || block.top > top + view.scrollDOM.clientHeight) return undefined;
            return { viewportOffset: block.top - top, blockHeight: block.bottom - block.top };
        },
        sourceComparisonPosition() {
            const reveal = navigationReveals.get(view);
            // A delayed measure may still report the previous PDF-driven scroll.
            if (reveal?.document === view.state.doc) {
                return reveal.followingSource ? null : undefined;
            }
            const { scrollTop, clientHeight, scrollHeight } = view.scrollDOM;
            if (!clientHeight) return undefined;
            if (scrollTop <= 0) return { offset: 0, fraction: 0 };
            if (scrollTop + clientHeight >= scrollHeight - 1) {
                return { offset: view.state.doc.length, fraction: 1 };
            }
            const fraction = sourceReadingFraction(view.scrollDOM);
            const point = Math.max(0, scrollTop + clientHeight * fraction - view.documentPadding.top);
            const block = view.lineBlockAtHeight(point);
            const height = block.bottom - block.top;
            if (height <= 0 || block.from === block.to) return { offset: block.from, fraction };
            const progress = Math.max(0, Math.min(1, (point - block.top) / height));
            const offset = Math.min(block.to - 1, block.from + Math.floor((block.to - block.from) * progress));
            return { offset, fraction };
        },
        scrollToOffset(offset, options = {}) {
            activateDOMGlobals(ownerWindow);
            const requested = Number(offset);
            const position = Number.isFinite(requested)
                ? Math.max(0, Math.min(Math.trunc(requested), view.state.doc.length))
                : 0;
            const requestedDocument = view.state.doc;
            requestEditorScroll(
                view,
                position,
                requestedDocument,
                true,
                options.align === 'center' ? 'center' : 'start',
                Number.isFinite(options.viewportOffset) || Number.isFinite(options.viewportFraction)
                    ? options : null
            );
        },
        setTranslationPlaceholders(ranges) {
            activateDOMGlobals(ownerWindow);
            view.dispatch({ effects: placeholderEffect(ranges) });
        },
        setDocumentSearchHighlights(value = {}) {
            activateDOMGlobals(ownerWindow);
            const matches = Array.isArray(value.matches) ? value.matches : [];
            const activeIndex = Number.isSafeInteger(value.activeIndex)
                ? value.activeIndex
                : -1;
            const effects = [setDocumentSearchHighlight.of({
                matches,
                activeIndex,
            })];
            const active = matches[activeIndex];
            const expand = active
                ? markdownSectionExpandEffect(view.state, active.from)
                : null;
            if (expand) effects.push(expand);
            view.dispatch({ effects });
        },
        recordNavigationPoint,
        goNavigationBack,
        goNavigationForward,
        flashRange(from, to) {
            flashEditorRange(from, to);
        },
        flashRanges(ranges) {
            if (Array.isArray(ranges)) flashEditorRanges(ranges);
        },
        highlightTranslationBlock(blockID) {
            activateDOMGlobals(ownerWindow);
            if (translationHighlightTimer !== null) {
                ownerWindow.clearTimeout?.(translationHighlightTimer);
                translationHighlightTimer = null;
            }
            view.dispatch({
                effects: setTranslationPairHighlight.of(String(blockID || '')),
            });
            if (typeof ownerWindow.setTimeout !== 'function') return;
            translationHighlightTimer = ownerWindow.setTimeout(() => {
                translationHighlightTimer = null;
                if (destroyed) return;
                view.dispatch({ effects: setTranslationPairHighlight.of(null) });
            }, 3000);
        },
        refreshRendering() {
            activateDOMGlobals(ownerWindow);
            view.dispatch({ effects: refreshInlineRendering.of(null) });
        },
        requestMeasure() {
            activateDOMGlobals(ownerWindow);
            view.requestMeasure();
        },
        destroy() {
            if (destroyed) return;
            destroyed = true;
            annotationTool.destroy();
            navigationReveals.delete(view);
            if (selectionFlashTimer !== null) {
                ownerWindow.clearTimeout?.(selectionFlashTimer);
                selectionFlashTimer = null;
            }
            activateDOMGlobals(ownerWindow);
            try {
                for (const feature of referenceFeatureList) {
                    feature.highlight.cancel();
                    feature.popup.destroy();
                }
                navigationBackStack = [];
                navigationForwardStack = [];
                navigationBackAvailable = false;
                navigationForwardAvailable = false;
                if (scrollProgressFrame !== null) {
                    ownerWindow.cancelAnimationFrame?.(scrollProgressFrame);
                    scrollProgressFrame = null;
                }
                view.scrollDOM.removeEventListener(
                    'scroll',
                    scheduleScrollProgress
                );
                clearTranslationReturn();
                translationSourcePopup.destroy();
                interactionRoot.removeEventListener(
                    'mousedown',
                    closeSelectionActions,
                    true
                );
                if (interactionRoot !== ownerWindow.document) {
                    ownerWindow.document.removeEventListener(
                        'mousedown',
                        closeSelectionActionsOutsideRoot,
                        true
                    );
                }
                ownerWindow.document.removeEventListener(
                    'keydown',
                    closeSelectionActionsOnEscape,
                    true
                );
                copyDelivery?.cancel();
                clearCopyShortcutWatch();
                parent.removeEventListener('copy', enrichReaderCopy);
                parent.removeEventListener('copy', verifyReaderCopy);
                captionSelection.destroy();
                for (const [target, type, listener, capture = true] of selectionGestureListeners) {
                    target.removeEventListener(type, listener, capture);
                }
                parent.removeEventListener(
                    'dblclick',
                    startCorrectionFromDoubleClick,
                    true
                );
                cancelStalledViewportRepair();
                if (translationHighlightTimer !== null) {
                    ownerWindow.clearTimeout?.(translationHighlightTimer);
                    translationHighlightTimer = null;
                }
                correctionToolbar?.destroy();
                annotationPopup.destroy();
                imagePreview.destroy();
                view.destroy();
            }
            finally {
                removeDOMActivation();
                releaseDOMGlobals(ownerWindow);
            }
        },
    };
}

function normalizeSourceActionRanges(ranges, documentLength) {
    return ranges.flatMap(range => (
        Number.isSafeInteger(range?.from)
        && Number.isSafeInteger(range?.to)
        && range.from >= 0
        && range.to > range.from
        && range.to <= documentLength
            ? [{ from: range.from, to: range.to }]
            : []
    ));
}

function selectionSupportsSourceActions(selection, sourceActionRanges) {
    if (sourceActionRanges === null) return true;
    if (!Array.isArray(selection?.ranges) || !selection.ranges.length) {
        return false;
    }
    return selection.ranges.every(range => (
        Number.isSafeInteger(range?.from)
        && Number.isSafeInteger(range?.to)
        && sourceActionRanges.some(sourceRange => (
            range.from >= sourceRange.from && range.to <= sourceRange.to
        ))
    ));
}

function markdownSelectionKey(selection) {
    const ranges = Array.isArray(selection?.ranges)
        ? selection.ranges
        : [];
    return [
        String(selection?.text || ''),
        ...ranges.map(range => `${range?.from}:${range?.to}`),
    ].join('|');
}

function withoutSelectionTranslationContext(selectionContext) {
    if (!selectionContext || typeof selectionContext !== 'object') {
        return selectionContext;
    }
    const { translationContext, ...annotationContext } = selectionContext;
    return annotationContext;
}

function mathSegmentsForQuote(markdown, ranges, text) {
    const segments = selectionMathSegmentsForRanges(markdown, ranges);
    if (!segments) return null;
    // A host or replacement widget may supply a narrower visible quotation.
    // Only restore math boundaries when the source ranges name that text.
    const quote = noteSegmentTextKey(text);
    return noteSegmentTextKey(noteMathSegmentsText(segments)) === quote
        || noteSegmentTextKey(visibleMarkdownTextForRanges(markdown, ranges)) === quote
        ? segments : null;
}

// In a comparison view everything outside the source action ranges is
// translated text. Hiding it like page chrome keeps a drag from one source
// paragraph to the next as a multi-range selection of the source parts.
function selectionHiddenRanges(chromeRanges, sourceActionRanges, length) {
    if (sourceActionRanges === null) return chromeRanges;
    const sorted = [...sourceActionRanges].sort((left, right) => (
        left.from - right.from || left.to - right.to
    ));
    const outside = [];
    let position = 0;
    for (const range of sorted) {
        if (range.from > position) {
            outside.push({ from: position, to: range.from });
        }
        position = Math.max(position, range.to);
    }
    if (position < length) outside.push({ from: position, to: length });
    return [...chromeRanges, ...outside];
}

function withSelectionTextQuote(annotation, source) {
    if (!source || annotation?.textQuote || !Array.isArray(annotation?.ranges)) {
        return annotation;
    }
    let textQuote = null;
    try {
        textQuote = createMarkdownAnnotationTextQuote(
            source.doc.toString(),
            annotation.ranges,
            source.hiddenRanges
        );
    }
    catch {
        // The quote only helps relocate the ranges; the highlight still saves.
    }
    return textQuote ? { ...annotation, textQuote } : annotation;
}

function normalizeProtectedCorrectionRanges(ranges, block) {
    if (!Array.isArray(ranges)) return [];
    const normalized = ranges.flatMap(range => (
        Number.isSafeInteger(range?.from)
        && Number.isSafeInteger(range?.to)
        && range.from >= block.from
        && range.to <= block.to
        && range.to > range.from
            ? [{
                from: range.from,
                to: range.to,
                ...(range.kind === 'annotation'
                    ? { kind: 'annotation' }
                    : {}),
            }]
            : []
    )).sort((left, right) => left.from - right.from || left.to - right.to);
    const result = [];
    for (const range of normalized) {
        const previous = result.at(-1);
        if (previous && range.from <= previous.to) {
            previous.to = Math.max(previous.to, range.to);
            if (range.kind === 'annotation') previous.kind = 'annotation';
        }
        else {
            result.push(range);
        }
    }
    return result;
}

function normalizeCorrectionAnnotationRanges(ranges, documentLength) {
    if (!Array.isArray(ranges)) return [];
    return ranges.flatMap(range => (
        String(range?.id || '')
        && Number.isSafeInteger(range?.rangeIndex)
        && range.rangeIndex >= 0
        && Number.isSafeInteger(range?.from)
        && Number.isSafeInteger(range?.to)
        && range.from >= 0
        && range.to > range.from
        && range.to <= documentLength
            ? [{
                id: String(range.id),
                source: String(range.source || ''),
                rangeIndex: range.rangeIndex,
                from: range.from,
                to: range.to,
            }]
            : []
    ));
}

function correctionErrorMessage(error, translate) {
    if (!error) return '';
    return error?.code === 'MARKDOWN_ANNOTATION_PROTECTED'
        ? translate('revision.annotationProtected')
        : translate('revision.saveFailed');
}

function changeTouchesProtectedRange(from, to, range) {
    if (from === to) return from > range.from && from < range.to;
    return from < range.to && to > range.from;
}

function createBlockCorrectionToolbar({
    parent,
    translate,
    onSave,
    onCancel,
    onDelete,
}) {
    const document = parent.ownerDocument;
    const toolbar = createHTMLNode(document, 'div');
    toolbar.className = 'mktero-correction-editor-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute(
        'aria-label',
        translate('revision.editorActions')
    );
    toolbar.hidden = true;

    const deleteButton = createCorrectionToolbarButton(
        document,
        'mktero-correction-editor-delete'
    );
    const cancelButton = createCorrectionToolbarButton(
        document,
        'mktero-correction-editor-cancel',
        translate('revision.cancel')
    );
    const saveButton = createCorrectionToolbarButton(
        document,
        'mktero-correction-editor-save',
        translate('revision.saveChanges')
    );
    const status = createHTMLNode(document, 'span');
    status.className = 'mktero-correction-editor-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.hidden = true;
    toolbar.append(status, deleteButton, cancelButton, saveButton);

    let activeActions = { onSave, onCancel, onDelete };
    let busy = false;
    let dirty = false;
    let errorMessage = '';
    parent.append(toolbar);

    const listeners = [
        [deleteButton, 'onDelete'],
        [cancelButton, 'onCancel'],
        [saveButton, 'onSave'],
    ].map(([button, actionName]) => {
        const listener = event => {
            event.preventDefault();
            event.stopPropagation();
            activeActions[actionName]?.();
        };
        button.addEventListener('click', listener);
        return { button, listener };
    });

    const syncButtonState = () => {
        deleteButton.disabled = busy;
        cancelButton.disabled = busy;
        saveButton.disabled = busy || !dirty;
    };

    const syncStatus = () => {
        const message = errorMessage || (
            dirty ? translate('revision.unsavedChanges') : ''
        );
        status.textContent = message;
        status.hidden = !message;
    };

    return {
        show(blockType, actions = {}) {
            activeActions = {
                onSave,
                onCancel,
                onDelete,
                ...actions,
            };
            const key = blockType === 'heading'
                ? 'revision.deleteHeading'
                : 'revision.deleteParagraph';
            const label = translate(key);
            deleteButton.textContent = label;
            deleteButton.setAttribute('aria-label', label);
            deleteButton.setAttribute('title', label);
            deleteButton.hidden = blockType === 'table'
                || typeof activeActions.onDelete !== 'function';
            busy = false;
            dirty = false;
            this.setError('');
            syncButtonState();
            toolbar.hidden = false;
        },
        hide() {
            toolbar.hidden = true;
            errorMessage = '';
            status.hidden = true;
        },
        setBusy(nextBusy) {
            busy = Boolean(nextBusy);
            toolbar.setAttribute('aria-busy', String(busy));
            syncButtonState();
        },
        setDirty(nextDirty) {
            dirty = Boolean(nextDirty);
            syncButtonState();
            syncStatus();
        },
        setError(message) {
            errorMessage = message || '';
            syncStatus();
        },
        contains(target) {
            return toolbar.contains(target);
        },
        destroy() {
            for (const { button, listener } of listeners) {
                button.removeEventListener('click', listener);
            }
            toolbar.remove();
        },
    };
}

function createCorrectionToolbarButton(document, className, label = '') {
    const button = createHTMLNode(document, 'button');
    button.type = 'button';
    button.className = [
        'mktero-correction-editor-button',
        className,
    ].join(' ');
    button.textContent = label;
    if (label) {
        button.setAttribute('aria-label', label);
        button.setAttribute('title', label);
    }
    return button;
}

function sharedPrefixLength(left, right) {
    const limit = Math.min(left.length, right.length);
    let index = 0;
    while (index < limit && left.charCodeAt(index) === right.charCodeAt(index)) index += 1;
    return index;
}

function createHTMLNode(document, tagName) {
    if (typeof document.createElementNS === 'function') {
        return document.createElementNS(XHTML_NAMESPACE, tagName);
    }
    return document.createElement(tagName);
}

function editorViewportOffset(editorView) {
    const scrollTop = Number(editorView.scrollDOM?.scrollTop);
    const reveal = navigationReveals.get(editorView);
    if (reveal?.document === editorView.state.doc
        && Number.isSafeInteger(reveal.position)) {
        const maxTop = Math.max(
            0,
            editorView.scrollDOM.scrollHeight - editorView.scrollDOM.clientHeight
        );
        const targetTop = Math.min(reveal.scrollTop, maxTop);
        // A centered jump leaves earlier text above the exact target, which
        // may itself be mid-paragraph. Keep that target through layout updates
        // until the reader moves away, even after the scroll repair expires.
        if (activeNavigationReveal(editorView)
            || Math.abs(scrollTop - targetTop) <= 1) {
            return reveal.position;
        }
        navigationReveals.delete(editorView);
    }
    if (!Number.isFinite(scrollTop)
        || typeof editorView.lineBlockAtHeight !== 'function') {
        return editorView.viewport.from;
    }
    try {
        return editorView.lineBlockAtHeight(Math.max(0, scrollTop + 8)).from;
    }
    catch {
        return editorView.viewport.from;
    }
}

function editorViewportCenterOffset(editorView, verifyHeight = false) {
    const scrollTop = Number(editorView.scrollDOM?.scrollTop);
    const clientHeight = Number(editorView.scrollDOM?.clientHeight);
    if (!Number.isFinite(scrollTop)
        || !Number.isFinite(clientHeight)
        || clientHeight <= 0) {
        return editorView.viewport.from;
    }
    const height = Math.max(0, scrollTop + clientHeight / 2);
    try {
        const block = editorView.lineBlockAtHeight(height);
        if (!verifyHeight || blockCoversHeight(block, height)) return block.from;
    }
    catch {
        if (!verifyHeight) return editorView.viewport.from;
    }
    return searchEditorOffsetAtHeight(editorView, height);
}

function searchEditorOffsetAtHeight(editorView, height) {
    let low = 0;
    let high = editorView.state.doc.length;
    let closest = editorView.viewport.from;
    for (let attempt = 0; attempt < 24 && low <= high; attempt++) {
        const position = Math.floor((low + high) / 2);
        let block;
        try {
            block = editorView.lineBlockAt(position);
        }
        catch {
            break;
        }
        if (!validHeightBlock(block)) break;
        closest = block.from;
        if (blockCoversHeight(block, height)) return block.from;
        if (block.bottom < height) {
            low = Math.max(position + 1, block.to + 1);
        }
        else {
            high = Math.min(position - 1, block.from - 1);
        }
    }
    return closest;
}

function blockCoversHeight(block, height) {
    return validHeightBlock(block)
        && block.top <= height
        && block.bottom >= height;
}

function validHeightBlock(block) {
    return Number.isSafeInteger(block?.from)
        && Number.isSafeInteger(block?.to)
        && Number.isFinite(block?.top)
        && Number.isFinite(block?.bottom)
        && block.from >= 0
        && block.to >= block.from
        && block.bottom >= block.top;
}

function repairStalledViewport(
    editorView,
    deferRepair = () => {},
    requestedCenterOffset,
    allowInViewRepair = false
) {
    if (editorView.inView && !allowInViewRepair) return false;
    const scrollTop = Number(editorView.scrollDOM?.scrollTop);
    const clientHeight = Number(editorView.scrollDOM?.clientHeight);
    if (!Number.isFinite(scrollTop)
        || !Number.isFinite(clientHeight)
        || clientHeight <= 0) {
        return false;
    }
    const centerOffset = Number.isSafeInteger(requestedCenterOffset)
        ? Math.max(
            0,
            Math.min(requestedCenterOffset, editorView.state.doc.length)
        )
        : editorViewportCenterOffset(editorView, allowInViewRepair);
    if (centerOffset >= editorView.viewport.from
        && centerOffset <= editorView.viewport.to) {
        return false;
    }

    // Zotero's XUL tab can expose window-relative coordinates that make a
    // visible shadow-root editor look offscreen to CodeMirror. Give its
    // virtual viewport a centered target, then retain the user's scroll offset.
    try {
        editorView.dispatch({
            effects: EditorView.scrollIntoView(centerOffset, { y: 'center' }),
        });
        try {
            editorView.measure();
        }
        catch {
            deferRepair(scrollTop, centerOffset);
        }
    }
    finally {
        editorView.scrollDOM.scrollTop = scrollTop;
    }
    return true;
}

function createSourcedEvidence(markdown, sourceMap, target, figureViews) {
    try {
        return createEvidenceSnippet({ markdown, sourceMap, target, figureViews });
    }
    catch {
        return null;
    }
}

function selectionSourceLocation(sourceMap, target, documentLength) {
    const range = target?.ranges?.length === 1 ? target.ranges[0] : null;
    return resolveSourceMapSelectionLocation(sourceMap, range, documentLength);
}

// The offset is a page-boundary comment rendered as a page marker; find that
// marker's index and map it to the nearest source location.
function pageMarkerLocationAt(sourceMap, markdown, offset, documentLength) {
    if (!Number.isSafeInteger(offset)) return null;
    const markers = findMarkdownPageMarkers(markdown);
    const index = markers.findIndex(marker => marker.from === offset);
    if (index < 0) return null;
    return resolvePageMarkerSourceLocation(
        sourceMap,
        markers,
        index,
        documentLength
    );
}

function clampSelectionFocusToPointerLine(view, selection, pointer) {
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) {
        return;
    }
    const pointerLine = editorLineContaining(view, pointer?.target);
    const focusLine = editorLineContaining(view, selection.focusNode);
    if (!pointerLine || !focusLine || pointerLine === focusLine) return;
    const range = selection.getRangeAt(0);
    if (!pointerTouchesRect(pointer, pointerLine.getBoundingClientRect?.())
        || !Array.from(range.getClientRects?.() || []).some(rect => (
            pointerTouchesRect(pointer, rect, 8)
        ))) {
        return;
    }
    try {
        const anchorPosition = view.posAtDOM(
            selection.anchorNode,
            selection.anchorOffset
        );
        const focusPosition = view.posAtDOM(
            selection.focusNode,
            selection.focusOffset
        );
        const lineFrom = view.posAtDOM(pointerLine, 0);
        const lineTo = view.posAtDOM(
            pointerLine,
            pointerLine.childNodes.length
        );
        const forward = anchorPosition < focusPosition;
        if ((forward && (focusPosition <= lineTo || anchorPosition > lineTo))
            || (!forward
                && (focusPosition >= lineFrom || anchorPosition < lineFrom))) {
            return;
        }
        setSelectionFocus(
            selection,
            pointerLine,
            forward ? pointerLine.childNodes.length : 0,
            forward
        );
    }
    catch {
        // Stale CodeMirror DOM is ignored; the regular selection path can retry.
    }
}

function editorLineContaining(view, node) {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    const line = element?.closest?.('.cm-line');
    return line && view.dom.contains(line) ? line : null;
}

function setSelectionFocus(selection, node, offset, forward) {
    const anchorNode = selection.anchorNode;
    const anchorOffset = selection.anchorOffset;
    if (typeof selection.setBaseAndExtent === 'function') {
        selection.setBaseAndExtent(anchorNode, anchorOffset, node, offset);
        return;
    }
    const range = node.ownerDocument.createRange();
    if (forward) {
        range.setStart(anchorNode, anchorOffset);
        range.setEnd(node, offset);
    }
    else {
        range.setStart(node, offset);
        range.setEnd(anchorNode, anchorOffset);
    }
    selection.removeAllRanges();
    selection.addRange(range);
}

function createTimedTargetHighlight({
    ownerWindow,
    effect,
    isDestroyed,
}) {
    let timer = null;
    const cancel = () => {
        if (timer === null) return;
        ownerWindow.clearTimeout(timer);
        timer = null;
    };
    const activate = (editorView, target) => {
        cancel();
        editorView.dispatch({ effects: effect.of(target.id) });
        requestEditorScroll(
            editorView,
            target.from,
            editorView.state.doc
        );
        timer = ownerWindow.setTimeout(() => {
            timer = null;
            if (isDestroyed()) return;
            editorView.dispatch({ effects: effect.of(null) });
        }, 3000);
    };
    return { activate, cancel };
}

// What a copy that reached the reader put on the clipboard. A handler that
// supplied the text itself (CodeMirror copies the Markdown source, a note
// editor copies its quote) is matched exactly. Otherwise Firefox copies the
// selection's rendered text, which the selection reports too. A copy from a
// text field inside the reader belongs to that field and is left alone.
// The note HTML the reader added rides along, so a rewrite keeps it.
function readerCopyRequest(event, view, parent) {
    const supplied = event.defaultPrevented ? clipboardEventText(event) : '';
    if (supplied.trim()) {
        const html = clipboardEventText(event, 'text/html');
        return html.trim()
            ? { text: supplied, html, exact: true }
            : { text: supplied, exact: true };
    }
    if (event.defaultPrevented) return null;
    const origin = event.composedPath?.()[0] || event.target;
    if (isTextInputElement(origin)) return null;
    const text = readerSelectionText(rootSelectionFor(parent), view);
    return text ? { text, exact: false } : null;
}

function clipboardEventText(event, type = 'text/plain') {
    try {
        return String(event.clipboardData?.getData?.(type) || '');
    }
    catch {
        return '';
    }
}

// The note HTML of a reader copy. CodeMirror copies the Markdown of its
// selection; that copy gets the note HTML of the same text. A selection
// inside a rendered formula or table, which CodeMirror leaves to the
// browser, gets both flavors here: its Markdown source and its note HTML.
// A popup's own copy, a text field, and a copy with no reader selection are
// left alone.
function enrichReaderCopyEvent(
    event,
    view,
    { chromeRanges, analysisCache, popups = [], onError = null }
) {
    const data = event.clipboardData;
    if (!data || typeof data.setData !== 'function') return;
    const origin = event.composedPath?.()[0] || event.target;
    if (isTextInputElement(origin)) return;
    const originElement = origin?.nodeType === 1 ? origin : origin?.parentElement;
    if (popups.some(popup => popup?.contains?.(originElement))) return;
    try {
        if (event.defaultPrevented) {
            if (!originElement || !view.contentDOM.contains(originElement)) return;
            if (clipboardEventText(event, 'text/html')) return;
            const text = clipboardEventText(event);
            if (!text.trim()) return;
            // CodeMirror put the selection's source on the event; it becomes
            // standard Markdown, and the note HTML of the same text joins it.
            const copy = codeMirrorCopyPayload(view.state, text, {
                chromeRanges,
                document: view.dom.ownerDocument,
                analyses: readerDocumentAnalyses(view, analysisCache),
            });
            if (!copy) return;
            if (copy.text !== text) data.setData('text/plain', copy.text);
            if (copy.html) data.setData('text/html', copy.html);
            return;
        }
        if (!originElement || !view.dom.contains(originElement)) return;
        const copy = renderedSelectionCopy(view, { chromeRanges, analysisCache });
        if (!copy?.text) return;
        data.clearData?.();
        data.setData('text/plain', copy.text);
        if (copy.html) data.setData('text/html', copy.html);
        event.preventDefault();
    }
    catch (error) {
        // A copy not yet cancelled keeps what the browser and CodeMirror put
        // on it; Firefox drops a change to an event it was not told to keep.
        try {
            onError?.(error);
        }
        catch {
            // Logging must not make the copy fail.
        }
    }
}

// Both flavors of the reader text a selection or a local annotation quotes,
// or null when its ranges no longer show that text.
function readerAnnotationCopy(view, annotation, { chromeRanges, analysisCache }) {
    if (!view || !annotation?.text) return null;
    const markdown = view.state.doc.toString();
    const ranges = (Array.isArray(annotation.ranges) ? annotation.ranges : [])
        .filter(range => Number.isSafeInteger(range?.from)
            && Number.isSafeInteger(range?.to)
            && range.from >= 0
            && range.to > range.from
            && range.to <= markdown.length);
    if (!ranges.length) return null;
    const analyses = readerDocumentAnalyses(view, analysisCache);
    if (noteSegmentTextKey(visibleMarkdownTextForRanges(markdown, ranges, { analyses }))
        !== noteSegmentTextKey(annotation.text)) {
        return null;
    }
    return readerPassageCopy(markdown, {
        from: Math.min(...ranges.map(range => range.from)),
        to: Math.max(...ranges.map(range => range.to)),
    }, {
        chromeRanges,
        document: view.dom.ownerDocument,
        analyses,
    });
}

// The rendered text of a selection that lies inside the reader, or ''.
function readerSelectionText(selection, view) {
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) {
        return '';
    }
    if (!view.dom.contains(selection.anchorNode)
        || !view.dom.contains(selection.focusNode)) {
        return '';
    }
    return String(selection.toString?.() || '').trim();
}

// The copy Ctrl/Cmd+C should have made when no copy event arrived. The
// selection is offered to CodeMirror as a copy, so a plain passage copies its
// Markdown source exactly as it does normally, with the note HTML the copy
// listener adds. A selection CodeMirror leaves to the browser, such as one
// inside a rendered formula or table, copies its source and note HTML when
// `renderedCopy` maps it, and its rendered text otherwise. The editor's
// state must already follow the DOM selection; a stale state would copy
// another passage, so that falls back as well.
function fallbackReaderCopyRequest(view, parent, renderedCopy = null) {
    const selection = rootSelectionFor(parent);
    const rendered = readerSelectionText(selection, view);
    if (!rendered) return null;
    const supplied = stateFollowsSelection(view, selection)
        ? codeMirrorCopyText(selection, view)
        : { text: '', html: '' };
    if (supplied.text.trim()) {
        return supplied.html
            ? { text: supplied.text, html: supplied.html, exact: true }
            : { text: supplied.text, exact: true };
    }
    let mapped = null;
    try {
        mapped = renderedCopy?.() || null;
    }
    catch {
        mapped = null;
    }
    if (mapped?.text?.trim()) {
        return mapped.html
            ? { text: mapped.text, html: mapped.html, exact: true }
            : { text: mapped.text, exact: true };
    }
    return { text: rendered, exact: false };
}

function stateFollowsSelection(view, selection) {
    const { main } = view.state.selection;
    if (main.empty) return false;
    try {
        const range = selection.getRangeAt(0);
        const start = view.posAtDOM(range.startContainer, range.startOffset);
        const end = view.posAtDOM(range.endContainer, range.endOffset);
        return Math.min(start, end) === main.from
            && Math.max(start, end) === main.to;
    }
    catch {
        return false;
    }
}

function codeMirrorCopyText(selection, view) {
    let target;
    try {
        target = selection.getRangeAt(0).startContainer;
    }
    catch {
        return { text: '', html: '' };
    }
    const element = target?.nodeType === 1 ? target : target?.parentElement;
    if (!element || !view.contentDOM.contains(element)) return { text: '', html: '' };
    const ownerWindow = element.ownerDocument?.defaultView;
    if (!ownerWindow?.Event) return { text: '', html: '' };
    const data = new Map();
    const event = new ownerWindow.Event('copy', {
        bubbles: true,
        cancelable: true,
    });
    Object.defineProperty(event, 'clipboardData', {
        value: {
            clearData: () => data.clear(),
            setData: (type, value) => data.set(type, String(value)),
            getData: type => data.get(type) || '',
        },
    });
    syntheticCopyDispatch = true;
    try {
        element.dispatchEvent(event);
    }
    catch {
        return { text: '', html: '' };
    }
    finally {
        syntheticCopyDispatch = false;
    }
    return event.defaultPrevented
        ? { text: data.get('text/plain') || '', html: data.get('text/html') || '' }
        : { text: '', html: '' };
}

const TEXT_INPUT_TAGS = new Set(['TEXTAREA', 'TEXTBOX', 'SELECT', 'INPUT']);

function isTextInputElement(element) {
    if (!element || element.nodeType !== 1) return false;
    return TEXT_INPUT_TAGS.has(String(element.tagName || '').toUpperCase());
}

function isNavigationBackShortcut(event) {
    return isPlainNavigationChord(event, 'ArrowLeft', '[');
}

function isNavigationForwardShortcut(event) {
    return isPlainNavigationChord(event, 'ArrowRight', ']');
}

// Alt+Arrow and Cmd+bracket, the same chords browsers use for history.
function isPlainNavigationChord(event, arrowKey, bracketKey) {
    const hasOnlyAlt = event.altKey
        && !event.ctrlKey
        && !event.metaKey
        && !event.shiftKey;
    const hasOnlyMeta = event.metaKey
        && !event.altKey
        && !event.ctrlKey
        && !event.shiftKey;
    return hasOnlyAlt && event.key === arrowKey
        || hasOnlyMeta && event.key === bracketKey;
}

function acquireDOMGlobals(ownerWindow) {
    // A page that runs the editor in its own window already has the right DOM
    // globals, and `document`/`window` are read-only there. Only Zotero's
    // bootstrap scope, which is not a window, needs them rebound.
    if (ownerWindow === globalThis) return;
    if (!domWindowReferences.size) {
        previousDOMGlobals = new Map();
        for (const name of DOM_GLOBAL_NAMES) {
            previousDOMGlobals.set(name, {
                exists: Object.hasOwn(globalThis, name),
                value: globalThis[name],
            });
        }
    }
    domWindowReferences.set(
        ownerWindow,
        (domWindowReferences.get(ownerWindow) || 0) + 1
    );
    activateDOMGlobals(ownerWindow);
}

function activateDOMGlobals(ownerWindow) {
    if (ownerWindow === globalThis || activeDOMWindow === ownerWindow) return;
    for (const name of DOM_GLOBAL_NAMES) {
        if (name === 'document') {
            globalThis[name] = ownerWindow.document;
        }
        else if (name === 'getComputedStyle') {
            globalThis[name] = ownerWindow.getComputedStyle?.bind(ownerWindow);
        }
        else {
            globalThis[name] = ownerWindow[name];
        }
    }
    activeDOMWindow = ownerWindow;
}

function installDOMActivation(parent, ownerWindow, refreshViewport) {
    const activate = event => {
        activateDOMGlobals(ownerWindow);
        if (event?.type === 'scroll' || event?.type === 'wheel') {
            refreshViewport?.(event);
        }
    };
    for (const type of DOM_ACTIVATION_EVENTS) {
        parent.addEventListener(type, activate, true);
    }
    const onSelectionChange = () => {
        const anchor = rootSelectionFor(parent)?.anchorNode;
        if (anchor && parent.contains(anchor)) activate();
    };
    ownerWindow.document.addEventListener('selectionchange', onSelectionChange);

    return () => {
        for (const type of DOM_ACTIVATION_EVENTS) {
            parent.removeEventListener(type, activate, true);
        }
        ownerWindow.document.removeEventListener('selectionchange', onSelectionChange);
    };
}

function releaseDOMGlobals(ownerWindow) {
    const references = domWindowReferences.get(ownerWindow) || 0;
    if (!references) return;
    if (references === 1) domWindowReferences.delete(ownerWindow);
    else domWindowReferences.set(ownerWindow, references - 1);

    if (domWindowReferences.size) {
        if (!domWindowReferences.has(activeDOMWindow)) {
            activateDOMGlobals(domWindowReferences.keys().next().value);
        }
        return;
    }

    for (const [name, previous] of previousDOMGlobals) {
        if (previous.exists) globalThis[name] = previous.value;
        else delete globalThis[name];
    }
    previousDOMGlobals = null;
    activeDOMWindow = null;
}
