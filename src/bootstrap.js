import { allDirectCacheProfiles, directMinerUProfile } from './mineru/direct-profile.js';
import { createDirectMinerUReadiness } from './cache/direct-mineru-readiness.js';
import { normalizeMinerULocalApiBase } from './mineru/local-endpoint.js';
import { unzipSync } from 'fflate';
import {
    CONVERSION_PROVIDER_MISTRAL,
    CONVERSION_PROVIDER_MKTERO,
    getMinerUDefaults,
    CONVERSION_PROVIDER_MINERU,
    observeConversionProfile,
    observeConversionProvider,
} from './config/conversion-preferences.js';
import {
    getMinerUCacheEnabled,
    getMinerUApiKey,
    getMinerUEndpoint,
    getMinerULocalApiBase,
    getMinerULocalApiKey,
    getConversionProvider,
    getMistralApiKey,
    MINERU_ENDPOINT_LOCAL,
    getZoteroLocale,
    openMinerUPreferences,
    registerMinerUPreferencesPane,
} from './config/mineru-preferences.js';
import {
    createMarkdownCacheKey,
    createMinerUCacheKey,
    createZoteroMarkdownCache,
} from './cache/markdown-cache.js';
import { createMarkdownReadinessController } from './cache/markdown-readiness-controller.js';
import { resolveMarkdownReadinessIdentity } from './cache/markdown-readiness-index.js';
import {
    createCitationCacheKey,
    createZoteroCitationGraphCache,
} from './cache/citation-graph-cache.js';
import { observeLocalCacheCleared, publishCacheCleanupStatus,
    registerCacheCleanupStatusProvider } from './cache/cache-events.js';
import { createZoteroCacheLifecycle } from './platform/zotero-cache-lifecycle.js';
import {
    createZoteroPDFTextIndexCache,
} from './cache/pdf-text-index-cache.js';
import {
    createMinerUResultKey,
    createZoteroMinerUResultStore,
} from './cache/mineru-result-store.js';
import {
    createZoteroMarkdownAnnotationStore,
} from './cache/markdown-annotation-store.js';
import {
    createZoteroMarkdownReadingPositionStore,
} from './cache/markdown-reading-position-store.js';
import {
    AI_TARGET_LANGUAGES,
    getAISettings,
    isSupportedAITargetLanguage,
    observeAIProviderSettings,
    observeAITargetLanguage,
} from './config/ai-preferences.js';
import {
    attachAIReasoningCatalogHost,
    createAIReasoningCatalogStore,
} from './config/ai-reasoning-catalog.js';
import { CitationGraph } from './citations/citation-graph.js';
import { OpenAlexClient } from './citations/openalex-client.js';
import { OpenCitationsClient } from './citations/open-citations-client.js';
import {
    SemanticScholarClient,
} from './citations/semantic-scholar-client.js';
import { createOpenAccessResolver } from './citations/open-access-resolver.js';
import { AISDKGateway } from './ai/ai-sdk-gateway.js';
import {
    MarkdownTranslationService,
    TRANSLATION_PROFILE_ID,
} from './ai/markdown-translation-service.js';
import { validateTranslationScope } from './markdown/translation-scope.js';
import {
    TranslationRequestTracker,
} from './ai/translation-request-tracker.js';
import { createZoteroTranslationAttachments } from './platform/zotero-translation-attachments.js';
import { MarkdownDocumentService } from './core/markdown-document-service.js';
import { createZoteroMinerUImportIndex } from './cache/mineru-import-index.js';
import { createImportedMinerUReadiness } from './cache/imported-mineru-readiness.js';
import { LLM_CACHE_LIMITS, LLMCacheError } from './mineru/llm-cache-bundle.js';
import { createZoteroLLMCacheSource } from './platform/zotero-llm-cache-source.js';
import { ImportedMinerUDocumentExtractor } from './extractors/imported-mineru-extractor.js';
import { MinerUCacheImportService } from './core/mineru-cache-import.js';
import { resolvePDFCandidates } from './ui/pdf-item-targets.js';
import { ConversionProviderRouter } from './core/conversion-provider.js';
import { createPDFPageLimitGuard } from './core/pdf-page-limit.js';
import { MkteroConversionClient } from './mktero/mktero-conversion-client.js';
import { SharedMkteroConversion } from './mktero/shared-conversion.js';
import { createHostedConversionScope } from './mktero/conversion-scope.js';
import { getMkteroConversionQuota } from './account/account-client.js';
import { notifyConversionQuotaChanged } from './account/conversion-quota.js';
import {
    MkteroDocumentExtractor,
    MkteroSignInRequiredError,
} from './extractors/mktero-extractor.js';
import {
    clearAccountSession,
    getAccountApiBase,
    getAccountSession,
    getAccountSessionEpoch,
    isAccountSignedIn,
    observeAccountSession,
} from './config/account-preferences.js';
import {
    ensureAccountAccessToken as ensureMkteroAccessToken,
    startAccountClientHeartbeat,
    startReadingActivityReporter,
} from './account/account-session.js';
import {
    createReadingActivityCounter,
    shouldReportReadingActivity,
} from './account/reading-activity.js';
import { createConversionActivity } from './core/conversion-activity.js';
import { createConversionBatch } from './core/conversion-batch.js';
import {
    createDocumentExportBatch,
    documentExportRowMessage,
    mergeDocumentExportOverwrite,
    selectDocumentExportConfirmations,
    selectDocumentExportGroups,
    summarizeDocumentExportBatch,
    supportsExportAction,
} from './core/document-export-batch.js';
import { createConversionRunRegistry } from './core/conversion-runs.js';
import {
    collectMatchedAnnotationRanges,
    createMarkdownRevisionSessionRegistry,
    isInvalidMarkdownRevisionError,
    snapshotStoredMarkdownRevision,
    openMarkdownRevisionSession,
} from './core/markdown-revision-session.js';
import { pdfSelectionPagesFromAnnotation } from './core/pdf-selection-source-resolver.js';
import { selectionRevealChanges } from './core/markdown-selection-reveal.js';
import {
    revealPdfSelectionAsMarkdown,
    resolveResearchExcerptRange,
} from './ui/pdf-selection-markdown.js';
import {
    createSavedMarkdownOpenResolver,
} from './core/saved-markdown-open-resolver.js';
import {
    mineruCloudPreviousParserProfilesFor,
    mineruCloudProfilesFor,
    MINERU_COMPATIBLE_CACHE_PROFILE_IDS,
    MINERU_LOCAL_PARSER_PROFILE_ID,
    MINERU_LOCAL_PREVIOUS_PARSER_PROFILE_IDS,
    MINERU_LOCAL_REQUEST_PROFILE_ID,
    MINERU_PARSER_PROFILE_ID,
    MINERU_REQUEST_PROFILE_ID,
} from './mineru/parser-profile.js';
import {
    hostedCacheProfileFor,
    MKTERO_MODEL_PIPELINE,
    MKTERO_MODEL_VLM,
} from './mktero/conversion-target.js';
import {
    MISTRAL_COMPATIBLE_CACHE_PROFILE_IDS,
    MISTRAL_PARSER_PROFILE_ID,
} from './mistral/parser-profile.js';
import {
    createZoteroBlobFactory,
    createZoteroSavedMarkdownStore,
} from './platform/zotero-saved-markdown-store.js';
import {
    getObsidianVaultPath,
    setObsidianVaultPath,
} from './config/obsidian-preferences.js';
import { DEFAULT_OBSIDIAN_SUBDIRECTORY } from './markdown/obsidian-note.js';
import {
    createZoteroMarkdownExporter,
} from './platform/zotero-markdown-exporter.js';
import {
    createZoteroObsidianExporter,
} from './platform/zotero-obsidian-exporter.js';
import {
    createZoteroEpubExporter,
} from './platform/zotero-epub-exporter.js';
import {
    createZoteroEpubRenderers,
} from './platform/zotero-epub-renderers.js';
import {
    createZoteroMarkdownPrinter,
} from './platform/zotero-markdown-printer.js';
import {
    createMarkdownPrintHTML,
} from './markdown/markdown-print-document.js';
import {
    createZoteroMarkdownRevisionStore,
} from './platform/zotero-markdown-revision-store.js';
import {
    resolveZoteroSavedMarkdownSourceItem,
} from './platform/zotero-saved-markdown-source.js';
import {
    createEmptyAnnotationOverlay,
    MarkdownAnnotationOverlay,
} from './core/markdown-annotation-overlay.js';
import {
    isLocalMarkdownAnnotationID,
    MarkdownLocalAnnotations,
} from './core/markdown-local-annotations.js';
import { PDFAnnotationGroups } from './core/pdf-annotation-groups.js';
import {
    createEvidenceSnippet,
    formatEvidenceMarkdown,
} from './markdown/markdown-evidence.js';
import { zoteroNoteMarkdownHTML } from './markdown/zotero-note-clipboard.js';
import {
    selectExportMarkdown,
    selectExportMarkdownLanguage,
} from './markdown/export-markdown-selector.js';
import {
    resolveMarkdownReadingPosition,
} from './markdown/markdown-outline.js';
import {
    CONVERSION_PROGRESS,
    normalizeConversionProgress,
} from './core/conversion-progress.js';
import {
    MinerUConfigurationError,
    MinerUDocumentExtractor,
} from './extractors/mineru-extractor.js';
import {
    MistralConfigurationError,
    MistralDocumentExtractor,
} from './extractors/mistral-extractor.js';
import { ZoteroAnnotationExtractor } from './extractors/zotero-annotation-extractor.js';
import { MinerUClient } from './mineru/mineru-client.js';
import { MinerUConversion } from './mineru/mineru-conversion.js';
import { MinerULocalClient } from './mineru/local-client.js';
import { MinerULocalConversion, prepareLocalMinerUResult } from './mineru/local-conversion.js';
import { createMinerUConversionFacade } from './mineru/conversion-facade.js';
import { LEGACY_FIGURE_PROFILES } from './figures/legacy-figure-profiles.js';
import { createMinerUFigureInput, prepareMinerUResult } from './mineru/document/prepare.js';
import { decodeMistralResult, prepareMistralResult } from './mistral/mistral-result.js';
import { FigureRestorationService } from './figures/figure-restoration-service.js';
import { FigureLabelRecoveryService } from './figures/figure-label-recovery.js';
import { FigureReadingOrderService } from './figures/figure-reading-order.js';
import { finalizeRestoredDocument } from './figures/figure-finalization.js';
import { createProgressiveFigureRunner } from './figures/figure-progressive-runner.js';
import { createPDFFigureRegionRenderer } from './pdf/pdfjs-figure-region.js';
import { createWorkerFigureRegionRenderer } from './figures/figure-render-worker-client.js';
import { createZoteroFigureCanvasEnvironment } from './platform/zotero-figure-canvas.js';
import { MistralClient } from './mistral/mistral-client.js';
import { MistralConversion } from './mistral/mistral-conversion.js';
import {
    createZoteroMinerUPendingTaskStore,
} from './mineru/pending-task-store.js';
import { createRuntimeAbortController } from './platform/abort-controller.js';
import {
    createWindowFetch,
    createWindowTimers,
    liveZoteroWindow,
} from './platform/zotero-window.js';
import {
    createZoteroConversionProgress,
    installZoteroConversionProgressButton,
    resolveAbandonedExportProgressStatus,
    signalProgressAlreadyRunning,
} from './platform/zotero-conversion-progress.js';
import {
    createZoteroAnnotationActions,
    createZoteroPDFTextLocator,
} from './platform/zotero-annotation-actions.js';
import { PDFAnnotationLocator } from './pdf/pdf-annotation-locator.js';
import { createZoteroNotes } from './platform/zotero-notes.js';
import {
    NOTE_ANNOTATION_NOT_IN_PDF,
    NOTE_SELECTION_NOT_LOCATED,
    noteBridgeError,
    selectionPartsToNoteAnnotations,
} from './core/zotero-note-bridge.js';
import { isSavedMarkdownNote } from './core/saved-markdown-note-format.js';
import {
    PDFIndexOperationTracker,
} from './pdf/pdf-index-operation-tracker.js';
import { createPDFJSTextEngine } from './pdf/pdfjs-text-engine.js';
import { createPDFPageCropRenderer } from './pdf/pdfjs-page-crop.js';
import { createZoteroSourcePeekRenderer } from './platform/zotero-source-peek.js';
import { sha256Hex } from './core/sha256.js';
import {
    createZoteroPDFFileLoader,
    createZoteroTextMeasurer,
} from './platform/zotero-pdf-index-adapters.js';
import {
    createZoteroActionsTagsBridge,
} from './platform/zotero-actions-tags.js';
import {
    createZoteroMarkdownReadinessStore,
} from './platform/zotero-markdown-readiness-store.js';
import {
    createZoteroSourceNavigation,
    normalizedBBoxToPDFRect,
    readerPageViewport,
} from './platform/zotero-source-navigation.js';
import {
    refreshMarkdownReadinessColumn,
    registerMarkdownReadinessColumn,
} from './ui/markdown-readiness-column.js';
import { createDiagnosticLog } from './diagnostics/diagnostic-log.js';
import { MKTERO_NEW_ISSUE_URL } from './config/runtime-config.js';
import {
    buildDiagnosticReport,
    DIAGNOSTIC_SOURCES,
    diagnosticReportFileName,
    serializeDiagnosticReport,
    summarizeDiagnosticReport,
} from './diagnostics/diagnostic-report.js';
import { createZoteroClipboard } from './platform/zotero-clipboard.js';
import { saveDiagnosticText } from './platform/zotero-diagnostic-export.js';
import {
    registerDiagnosticMenuItem,
    selectedDiagnosticItemID,
} from './platform/zotero-diagnostic-entry.js';
import { readDiagnosticEnvironment } from './platform/zotero-diagnostic-snapshot.js';
import {
    closeDiagnosticReportDialogs,
    openDiagnosticReportDialog,
} from './ui/diagnostic-report-dialog.js';
import {
    createZoteroEvidenceReference,
} from './platform/zotero-evidence-reference.js';
import {
    createZoteroCitationLibrary,
    findCitationPaperPDFAttachment,
} from './platform/zotero-citation-library.js';
import { createZoteroReferenceLibrary } from './platform/zotero-reference-library.js';
import {
    createReferenceImportService,
    createReferenceServiceActions,
} from './core/reference-import-service.js';
import {
    registerZoteroAnnotationObserver,
} from './platform/zotero-annotation-observer.js';
import {
    createLocalization,
    translateEnglish,
} from './i18n/localization.js';
import {
    MARKDOWN_REVISION_WARNINGS,
    localizeConversionError,
    localizeConversionResult,
} from './ui/provider-neutral-copy.js';
import {
    registerCollectionContextMenu,
    registerItemContextMenu,
} from './ui/item-context-menu.js';
import { registerReaderToolbar } from './ui/reader-toolbar.js';
import {
    MARKDOWN_TAB_CLOSE_REASONS,
    MarkdownTabPresenter,
} from './ui/markdown-tab-presenter.js';
import {
    CitationGraphModalPresenter,
} from './ui/citation-graph-modal-presenter.js';
import {
    createAnnotationOverlayRefresher,
} from './ui/annotation-overlay-refresher.js';
import { conversionStageDetail } from './ui/markdown-loading-state.js';
import { applyProgressiveFigureUpdate } from './ui/figure-restoration-progress.js';
import {
    createConversionFailureChanges,
    createConversionLoadingChanges,
    createConversionProgressChanges,
    createConversionReadyChanges,
    createEmptyTranslationState,
    createTranslationLoadingChanges,
    snapshotReadyResult,
} from './ui/markdown-tab-state.js';

// Conversions whose OCR is done and only local figure stitching remains must
// keep running after the reader tab is closed, so the next open is instant.
const backgroundFigureRestorations = new Set();
const conversionFailures = new Map();
const batchItemWatchers = new Map();
const backgroundContinuations = new Map();
const OBSIDIAN_EXPORT_QUEUE_ID = 'mktero-obsidian-export';
// Markdown, EPUB, and snapshot batches share one queue and one controller: they
// all write from the same cached Markdown, so running two at once would race on
// the same documents for no benefit.
const DOCUMENT_EXPORT_QUEUE_ID = 'mktero-document-export';
const OBSIDIAN_ITEM_KEY = /^[A-Z0-9]{8}$/;
// A document counts as deeply read once the furthest saved position reaches this
// share of the Markdown. Half is a reading-depth proxy, not a completion claim:
// the figure feeds the funnel's "did anyone actually read this" column, and a
// stricter threshold would leave it empty for papers that legitimately end before
// the last block (appendix, references).
const READING_ACTIVITY_DEEP_READ_RATIO = 0.5;
// Obsidian keeps its own wording so its progress window still says "note" and
// "Obsidian" instead of the generic document-export copy.
const OBSIDIAN_EXPORT_LABELS = Object.freeze({
    summary: Object.freeze({
        exported: 'obsidianBatch.exported',
        notExported: 'obsidianBatch.notExported',
    }),
    rows: Object.freeze({
        exported: 'obsidianBatch.rowExported',
        notReady: 'obsidianBatch.rowNotReady',
        preparing: 'obsidianBatch.rowPreparing',
        conflict: 'obsidianBatch.rowConflict',
        failed: 'obsidianBatch.rowFailed',
    }),
});
const DOCUMENT_EXPORT_LABELS = Object.freeze({
    summary: Object.freeze({
        exported: 'exportBatch.exported',
        notExported: 'exportBatch.notExported',
    }),
    rows: Object.freeze({
        exported: 'exportBatch.rowExported',
        notReady: 'exportBatch.rowNotReady',
        preparing: 'exportBatch.rowPreparing',
        conflict: 'exportBatch.rowConflict',
        failed: 'exportBatch.rowFailed',
    }),
});
// The success row says what was written, so a mixed-up menu choice is visible
// in the progress window.
const EXPORTED_ROW_LABEL_KEYS = Object.freeze({
    snapshot: 'exportBatch.snapshotRowExported',
    markdown: 'exportBatch.markdownRowExported',
    epub: 'exportBatch.epubRowExported',
});
// The export actions the item and collection menus offer, in menu order.
const EXPORT_ACTIONS = Object.freeze([
    'snapshot',
    'markdown',
    'obsidian',
    'epub',
]);
const progressButtonDisposers = new Map();
const obsidianExportButtonDisposers = new Map();
const documentExportButtonDisposers = new Map();
const cancelledPreparations = new Set();
let obsidianExportController = null;
let obsidianExportRowsOpened = false;
let obsidianExportStatus = '';
let obsidianExportStatusOverwritten = false;
let documentExportController = null;
let documentExportRowsOpened = false;
let documentExportStatus = '';
let documentExportStatusOverwritten = false;

const runtime = {
    id: null,
    service: null,
    sharedConversion: null,
    hostedConversionScope: null,
    presenter: null,
    citationPresenter: null,
    citationGraph: null,
    citationLibrary: null,
    citationCache: null,
    referenceLibrary: null,
    referenceImportService: null,
    cache: null,
    cacheLifecycle: null,
    readiness: null,
    readinessColumn: null,
    disposeConversionProfileObserver: null,
    translationService: null,
    translationAttachments: null,
    revisionStore: null,
    readingPositions: null,
    revisionSessions: null,
    pdfTextIndexCache: null,
    pdfAnnotationLocator: null,
    sourcePeekRenderer: null,
    figureRegionRenderer: null,
    savedMarkdownStore: null,
    savedMarkdownResolver: null,
    markdownExporter: null,
    obsidianExporter: null,
    epubExporter: null,
    markdownPrinter: null,
    extractor: null,
    importedExtractor: null,
    importService: null,
    importIndex: null,
    importReadiness: null,
    directReadiness: null,
    obsidianExportProgress: null,
    documentExportProgress: null,
    rootURI: null,
    preferencePaneID: null,
    localization: null,
    annotationActions: null,
    actionsTags: null,
    sourceNavigation: null,
    clipboard: null,
    diagnosticLog: null,
    diagnosticMenus: new Map(),
    evidenceReference: null,
    disposeAnnotationObserver: null,
    disposeReferenceObserver: null,
    disposeCacheObserver: null,
    disposeCacheCleanupStatus: null,
    disposeAITargetLanguageObserver: null,
    disposeAIProviderObserver: null,
    disposeClientHeartbeat: null,
    // The daily reading totals sent to the Mktero service. Both fields are null
    // unless an account is signed in AND the hosted converter is the selected
    // provider, and they are torn down again when either stops being true.
    readingActivity: null,
    readingActivityReporter: null,
    readingActivityEpoch: '',
    disposeReadingActivityProviderObserver: null,
    disposeReadingActivityAccountObserver: null,
    annotationOverlayRefresher: null,
    localAnnotations: null,
    annotationGroups: null,
    disposeToolbar: null,
    pendingSelectionReveals: new Map(),
    contextMenus: new Map(),
    translationRequests: null,
    pdfIndexOperations: new PDFIndexOperationTracker(),
    conversionActivity: null,
    conversionRuns: null,
    conversionBatch: null,
    conversionProgress: null,
};

globalThis.install = async function install() {};

globalThis.startup = async function startup({ id, rootURI }) {
    runtime.id = id;
    runtime.rootURI = rootURI;
    runtime.diagnosticLog = createDiagnosticLog();
    const localization = createLocalization({
        zoteroLocale: getZoteroLocale(
            Zotero,
            typeof Services === 'undefined' ? null : Services
        ),
    });
    runtime.localization = localization;
    runtime.actionsTags = createZoteroActionsTagsBridge({
        zotero: Zotero,
        onError: error => logMkteroError(error),
    });
    runtime.sourceNavigation = createZoteroSourceNavigation(Zotero);
    runtime.clipboard = createZoteroClipboard(
        typeof Components === 'undefined' ? null : Components,
        { onRichWriteError: error => logMkteroError(error) }
    );
    runtime.evidenceReference = createZoteroEvidenceReference(
        Zotero,
        runtimeTranslate
    );
    runtime.presenter = new MarkdownTabPresenter({
        zotero: Zotero,
        rootURI,
        localization,
    });
    runtime.markdownExporter = createZoteroMarkdownExporter({
        createFilePicker: createZoteroFilePicker,
        ioUtils: IOUtils,
        pathUtils: PathUtils,
        createID: createMarkdownExportID,
        translate: runtimeTranslate,
        isWindows: mkteroIsWindows(),
    });
    runtime.obsidianExporter = createZoteroObsidianExporter({
        createFilePicker: createZoteroFilePicker,
        ioUtils: IOUtils,
        pathUtils: PathUtils,
        createID: createMarkdownExportID,
        translate: runtimeTranslate,
        isWindows: mkteroIsWindows(),
        getVaultPath: () => getObsidianVaultPath(Zotero),
        setVaultPath: value => setObsidianVaultPath(Zotero, value),
        getSubdirectory: () => DEFAULT_OBSIDIAN_SUBDIRECTORY,
        getProfilePath: () => Zotero.Profile?.dir,
        confirmOverwrite: ({ ownerWindow, path }) => (
            confirmObsidianOverwrite(ownerWindow, path)
        ),
    });
    const presenter = runtime.presenter;
    await Zotero.uiReadyPromise;
    if (runtime.presenter !== presenter) return;

    const epubRenderers = createZoteroEpubRenderers(Zotero);
    runtime.epubExporter = createZoteroEpubExporter({
        createFilePicker: createZoteroFilePicker,
        ioUtils: IOUtils,
        pathUtils: PathUtils,
        createID: createMarkdownExportID,
        translate: runtimeTranslate,
        isWindows: mkteroIsWindows(),
        ...epubRenderers,
    });
    const cache = createZoteroMarkdownCache({
        zotero: Zotero,
        ioUtils: IOUtils,
        pathUtils: PathUtils,
    });
    runtime.cache = cache;
    const rememberPDF = (...args) => runtime.cacheLifecycle?.rememberPDF(...args);
    runtime.conversionActivity = createConversionActivity();
    const readinessReady = initializeMarkdownReadiness(cache, id, rootURI);
    initializeCitationGraph(localization);
    initializeReferenceImport();
    runtime.translationService = new MarkdownTranslationService({
        aiGateway: new AISDKGateway({
            createAbortController: createZoteroAbortController,
            runtimeWindow: () => liveZoteroWindow(),
            onDebug: message => debugMktero(message),
        }),
        cache,
        getSettings: () => getAISettings(Zotero),
        onCacheError: error => logMkteroError(error),
    });
    runtime.translationAttachments = createZoteroTranslationAttachments({
        zotero: Zotero,
        readFile: (path, maxBytes) => IOUtils.read(path, { maxBytes }),
        writeStoredFile: replaceZoteroTranslationFile,
        writeTemporaryFile: options => writeZoteroTemporaryFile({
            ...options,
            tempRoot: Zotero.getTempDirectory().path,
        }),
    });
    runtime.translationRequests = new TranslationRequestTracker({
        createAbortController: createZoteroAbortController,
    });
    runtime.revisionStore = createZoteroMarkdownRevisionStore({
        zotero: Zotero,
        ioUtils: IOUtils,
        pathUtils: PathUtils,
    });
    runtime.readingPositions = createZoteroMarkdownReadingPositionStore({
        zotero: Zotero,
        ioUtils: IOUtils,
        pathUtils: PathUtils,
    });
    runtime.revisionSessions = createMarkdownRevisionSessionRegistry();
    const pdfTextIndexCache = createZoteroPDFTextIndexCache({
        zotero: Zotero,
        ioUtils: IOUtils,
        pathUtils: PathUtils,
    });
    runtime.pdfTextIndexCache = pdfTextIndexCache;
    const mineruResultStore = createZoteroMinerUResultStore({
        zotero: Zotero,
        ioUtils: IOUtils,
        pathUtils: PathUtils,
    });
    const readerTextLocator = createZoteroPDFTextLocator(Zotero);
    const loadPDFFile = createZoteroPDFFileLoader(
        Zotero,
        path => IOUtils.read(path)
    );
    // A timer gives Zotero a turn even when a background tab has no animation frames.
    const yieldToUI = () => new Promise(resolve => setTimeout(resolve, 0));
    const pdfTextEngine = createPDFJSTextEngine({
        yieldToUI,
        workerSrc: `${rootURI}pdf.worker.mjs`,
        cMapUrl: `${rootURI}pdfjs/cmaps/`,
        standardFontDataUrl: `${rootURI}pdfjs/standard_fonts/`,
        wasmUrl: `${rootURI}pdfjs/wasm/`,
    });
    runtime.markdownPrinter = createZoteroMarkdownPrinter({
        writeTemporaryFile: options => writeZoteroTemporaryFile({
            ...options,
            tempRoot: Zotero.getTempDirectory().path,
        }),
        createFilePicker: createZoteroFilePicker,
        ioUtils: IOUtils,
        createPrintSettings: createZoteroPDFPrintSettings,
        inspectPDF: (bytes, options) => pdfTextEngine.outlinePages(
            bytes,
            options
        ),
        openPDFPreview: (bytes, options) => pdfTextEngine.openPrintPreview(
            bytes,
            options
        ),
        openFile: path => Zotero.launchFile(path),
        translate: runtimeTranslate,
        logError: logMkteroError,
    });
    const pdfAnnotationLocator = new PDFAnnotationLocator({
        engine: pdfTextEngine,
        cache: pdfTextIndexCache,
        createAbortController: createZoteroAbortController,
        createSourceHash: fileData => sha256Hex(fileData),
        loadFile: loadPDFFile,
        measureText: createZoteroTextMeasurer(Zotero),
        readerLocator: readerTextLocator,
        onError: error => logMkteroError(error),
    });
    runtime.pdfAnnotationLocator = pdfAnnotationLocator;
    runtime.sourcePeekRenderer = createZoteroSourcePeekRenderer({
        zotero: Zotero,
        cropRenderer: createPDFPageCropRenderer({
            loadFile: loadPDFFile,
            workerSrc: `${rootURI}pdf.worker.mjs`,
            cMapUrl: `${rootURI}pdfjs/cmaps/`,
            standardFontDataUrl: `${rootURI}pdfjs/standard_fonts/`,
            wasmUrl: `${rootURI}pdfjs/wasm/`,
        }),
    });
    if (Zotero.Attachments && Zotero.Item) {
        runtime.savedMarkdownStore = createZoteroSavedMarkdownStore({
            zotero: Zotero,
            readFile: path => IOUtils.read(path),
            writeTemporaryFile: writeZoteroTemporaryFile,
            createBlob: createZoteroBlobFactory({
                zotero: Zotero,
                services: typeof Services === 'undefined' ? null : Services,
            }),
            preparingNoteText: runtimeTranslate('viewer.snapshotPreparing'),
            translate: runtimeTranslate,
            now: () => new Date().toISOString(),
        });
        runtime.savedMarkdownResolver = createSavedMarkdownOpenResolver({
            store: runtime.savedMarkdownStore,
            cache,
            parserProfiles: [
                ...allDirectCacheProfiles(),
                MISTRAL_PARSER_PROFILE_ID,
            ],
            resolveSourceItem: manifest => (
                resolveZoteroSavedMarkdownSourceItem(Zotero, manifest)
            ),
            onCacheError: error => logMkteroError(error),
        });
    }
    const annotationOverlay = new MarkdownAnnotationOverlay({
        extractor: new ZoteroAnnotationExtractor(Zotero),
        locateTextQuote: (itemID, annotation, candidateQuotes) => (
            pdfAnnotationLocator.locateTextQuote(
                itemID,
                annotation.text,
                {
                    pdfPageIndexHint: annotation.pageIndex,
                    sortIndex: annotation.sortIndex,
                    candidateQuotes,
                }
            )
        ),
        onError: error => logMkteroError(error),
    });
    // The page parts of a cross-page highlight, kept beside (not inside) the
    // local annotation files so an older Mktero reading those is unaffected.
    const annotationGroupStore = createZoteroMarkdownAnnotationStore({
        zotero: Zotero, ioUtils: IOUtils, pathUtils: PathUtils, directory: 'groups-v1',
    });
    const annotationStore = createZoteroMarkdownAnnotationStore({
        zotero: Zotero, ioUtils: IOUtils, pathUtils: PathUtils,
    });
    const annotationGroups = new PDFAnnotationGroups({
        store: annotationGroupStore,
        onError: error => logMkteroError(error),
    });
    runtime.annotationGroups = annotationGroups;
    runtime.annotationActions = createZoteroAnnotationActions(Zotero, {
        annotationGroups,
        locateText: (itemID, text, options) => (
            pdfAnnotationLocator.locate(itemID, text, options)
        ),
    });
    const localAnnotations = new MarkdownLocalAnnotations({
        store: annotationStore,
        readCachedDocument: itemID => runtime.extractor?.readCached(itemID, { offline: true }),
        createPDFAnnotation: (itemID, draft, context) => (
            runtime.annotationActions.createFromText(itemID, draft, context)
        ),
        deletePDFAnnotation: (itemID, annotationID) => (
            runtime.annotationActions.deleteAnnotation(itemID, annotationID)
        ),
        updatePDFAnnotationComment: (itemID, annotationID, comment) => (
            runtime.annotationActions.updateComment(
                itemID,
                annotationID,
                comment
            )
        ),
        changePDFAnnotationColor: (itemID, annotationID, color) => (
            runtime.annotationActions.changeColor(itemID, annotationID, color)
        ),
        onPDFAnnotationGroup: (itemID, annotationIDs, options) => (
            annotationGroups.record(itemID, annotationIDs, options)
        ),
        onPDFAnnotationsDeleted: (itemID, annotationIDs) => (
            annotationGroups.forget(itemID, annotationIDs)
        ),
        onSynchronizationChange: itemID => (
            runtime.annotationOverlayRefresher?.refresh([itemID])
        ),
        onError: error => logMkteroError(error),
    });
    runtime.localAnnotations = localAnnotations;
    runtime.zoteroNotes = createZoteroNotes(Zotero, {
        beginResearchNoteUsage,
        openExcerptMarkdown: (row, options) => openExcerptMarkdown(row, {
            ...options,
            async getViewports(pageIndexes) {
                const bytes = await loadPDFFile(row.pdfID);
                return pdfTextEngine.pageViewports(bytes, pageIndexes);
            },
        }),
        // A snapshot note is Mktero's, not the reader's: it is not listed and
        // never receives "Add to Note".
        isSnapshotNote: item => (
            runtime.savedMarkdownStore?.isSavedMarkdownNote?.(item)
            ?? isSavedMarkdownNote(item?.getNote?.() || '')
        ),
        // The hosted note editor cannot see text/html Mktero just copied.
        readClipboardHTML: () => {
            try {
                return runtime.clipboard?.readHTML?.() || '';
            }
            catch (error) {
                logMkteroError(error);
                return '';
            }
        },
    });
    const pendingTasks = createZoteroMinerUPendingTaskStore({
        zotero: Zotero,
        ioUtils: IOUtils,
        pathUtils: PathUtils,
    });
    const figureCanvasEnvironment = createZoteroFigureCanvasEnvironment(Zotero);
    const figureFallbackRenderer = createPDFFigureRegionRenderer({
        createCanvas: figureCanvasEnvironment.createCanvas,
        encodePNG: figureCanvasEnvironment.encodePNG,
        decodeImage: figureCanvasEnvironment.decodeImage,
        createAbortController: createZoteroAbortController,
        workerSrc: `${rootURI}pdf.worker.mjs`,
        cMapUrl: `${rootURI}pdfjs/cmaps/`,
        standardFontDataUrl: `${rootURI}pdfjs/standard_fonts/`,
        wasmUrl: `${rootURI}pdfjs/wasm/`,
        readBinaryAsset: (kind, filename) => readFigureBinaryAsset(rootURI, kind, filename),
    });
    const figureRegionRenderer = createWorkerFigureRegionRenderer({
        loadWorkerSource: () => loadFigureWorkerSource(rootURI).catch(error => {
            debugMktero(`Mktero: figure worker unavailable, using main-thread rendering (${error.message})`);
            throw error;
        }),
        createWorker: url => new (mainWindowWorker())(url),
        createObjectURL: url => Zotero.getMainWindow().URL.createObjectURL(url),
        revokeObjectURL: url => Zotero.getMainWindow().URL.revokeObjectURL(url),
        loadPdfAssets: () => loadFigurePDFAssets(rootURI).then(assets => {
            debugMktero(`Mktero: figure PDF assets loaded (${assets.size})`);
            return assets;
        }).catch(error => {
            debugMktero(`Mktero: figure PDF assets unavailable (${error.message}); non-embedded fonts may render incorrectly`);
            throw error;
        }),
        rendererOptions: {
            cMapUrl: `${rootURI}pdfjs/cmaps/`,
            standardFontDataUrl: `${rootURI}pdfjs/standard_fonts/`,
            wasmUrl: `${rootURI}pdfjs/wasm/`,
        },
        fallback: {
            open: (fileData, options) => figureFallbackRenderer.open(fileData, {
                ...options, ...figureCanvasEnvironment,
            }),
        },
        createAbortController: createZoteroAbortController,
    });
    runtime.figureRegionRenderer = figureRegionRenderer;
    runtime.figureFallbackRenderer = figureFallbackRenderer;
    const figureRestoration = new FigureRestorationService({
        openPDF: (fileData, options) => figureRegionRenderer.open(fileData, options),
        hash: sha256Hex,
        createAbortController: createZoteroAbortController,
    });
    const figureLabelRecovery = new FigureLabelRecoveryService({
        openPDF: (fileData, options) => figureRegionRenderer.open(fileData, options),
        hash: sha256Hex,
        createAbortController: createZoteroAbortController,
    });
    const figureReadingOrder = new FigureReadingOrderService({
        openPDF: (fileData, options) => figureRegionRenderer.open(fileData, options),
        hash: sha256Hex,
        createAbortController: createZoteroAbortController,
    });
    const recoverFigures = async (result, context) => figureReadingOrder.recover(
        await figureLabelRecovery.recover(result, context), context
    );
    // The PDF's own text index gives the MinerU document its real lines and
    // fonts. It is the annotation locator's index, so it is built once per
    // PDF; when it cannot be built the document keeps block geometry.
    const readPDFText = async context => {
        if (!context?.fileData || !runtime.pdfAnnotationLocator?.indexFileData) {
            return { pages: [], linkAnnotationsComplete: false };
        }
        try {
            return await runtime.pdfAnnotationLocator.indexFileData(context.fileData, { signal: context.signal });
        }
        catch (error) {
            if (error?.name === 'AbortError' || context.signal?.aborted) throw error;
            debugMktero(`Mktero: PDF text geometry unavailable (${error?.name || 'Error'})`);
            return { pages: [], linkAnnotationsComplete: false };
        }
    };
    // Only the MinerU decoder reads the conversion context.
    const withPDFText = decode => {
        const decodeWithContext = async (raw, context) => decode(raw, { pdfText: await readPDFText(context) });
        decodeWithContext.readsContext = true;
        return decodeWithContext;
    };
    const decodeInput = (decode, raw, context) => (decode.readsContext ? decode(raw, context) : decode(raw));
    const prepareWithFigures = (decode, prepare) => async (raw, context) => {
        // A saved correction is already a prepared document. Re-running figure
        // restoration would discard the edit and requires a conversion context
        // that revision reopening does not have.
        if (raw?.userEdited) return raw;
        const input = await decodeInput(decode, raw, context);
        const draft = await figureRestoration.restore(input, context);
        return finalizeRestoredDocument(input, draft, {
            prepare, hash: sha256Hex, signal: context?.signal,
        });
    };
    const progressiveWithFigures = (decode, prepare) => async (raw, context) => {
        const input = await decodeInput(decode, raw, context);
        context.onProgress?.(CONVERSION_PROGRESS.RESTORING_FIGURES);
        const run = createProgressiveFigureRunner({
            restoration: figureRestoration,
            yieldToUI,
            prepare,
            finalize: finalizeRestoredDocument,
            hash: sha256Hex,
        });
        return run(input, {
            fileData: context.fileData,
            signal: context.signal,
            onEvent: context.onEvent,
        });
    };
    // MinerU cloud and the hosted Mktero service share MinerU's page limit.
    // The engine is the locator's, so the locator's dispose releases it.
    const assertHostedPageLimit = createPDFPageLimitGuard({
        countPages: (fileData, options) => pdfTextEngine.countPages(fileData, options),
        onError: error => debugMktero(
            `Mktero: PDF page count unavailable (${error?.name || 'Error'})`
        ),
    });
    const conversion = new MinerUConversion({
        onJob: recordDiagnosticJob,
        client: new MinerUClient({
            createAbortController: createZoteroAbortController,
        }),
        pendingTasks,
        cache,
        prepareResult: prepareWithFigures(withPDFText(createMinerUFigureInput), prepareMinerUResult),
        // An unfinished restoration is cached as a marker only; the conversion
        // restarts it from the raw result store.
        progressiveResult: progressiveWithFigures(withPDFText(createMinerUFigureInput), prepareMinerUResult),
        recoverFigures,
        createPreviousCacheKeys: (fileData, { modelVersion } = {}) => Promise.all(
            (modelVersion === 'pipeline' ? [] : MINERU_COMPATIBLE_CACHE_PROFILE_IDS).map(parserProfile => (
                createMarkdownCacheKey(fileData, { parserProfile })
            ))
        ),
        // A new profile entry takes the translations of the newest earlier
        // entry of the same PDF.
        createTranslationSourceKeys: (fileData, { modelVersion } = {}) => Promise.all(
            [
                ...mineruCloudPreviousParserProfilesFor(mineruCloudProfilesFor(modelVersion).cacheProfile),
                ...(modelVersion === 'pipeline' ? [] : [LEGACY_FIGURE_PROFILES.mineru]),
            ].map(parserProfile => createMarkdownCacheKey(fileData, { parserProfile }))
        ),
        resultStore: mineruResultStore,
        createResultKey: (fileData, { requestProfile } = {}) => createMinerUResultKey({
            fileData,
            provider: 'mineru',
            requestProfile: requestProfile || MINERU_REQUEST_PROFILE_ID,
        }),
        assertPageLimit: assertHostedPageLimit,
        onError: error => logMkteroError(error),
    });
    const localConversion = new MinerULocalConversion({
        client: new MinerULocalClient({
            createAbortController: createZoteroAbortController,
            onJob: recordDiagnosticJob,
        }),
        cache,
        // The PDF's text layer is only read for a result with structure.
        prepareResult: async (raw, context) => prepareLocalMinerUResult(raw, {
            pdfText: raw?.layout ? await readPDFText(context) : null,
        }),
        resultStore: mineruResultStore,
        createResultKey: (fileData, { requestProfile } = {}) => createMinerUResultKey({
            fileData,
            provider: 'mineru-local',
            requestProfile: requestProfile ?? MINERU_LOCAL_REQUEST_PROFILE_ID,
        }),
        createTranslationSourceKeys: fileData => Promise.all(
            MINERU_LOCAL_PREVIOUS_PARSER_PROFILE_IDS.map(parserProfile => createMarkdownCacheKey(fileData, { parserProfile }))
        ),
        onError: error => logMkteroError(error),
    });
    const mineruConversion = createMinerUConversionFacade({
        getEndpoint: () => getMinerUEndpoint(Zotero),
        cloud: conversion,
        local: localConversion,
        getLocalApiKey: () => getMinerULocalApiKey(Zotero),
        getLocalApiBase: () => getMinerULocalApiBase(Zotero),
    });
    const mineruExtractor = new MinerUDocumentExtractor({
        zotero: Zotero,
        onPDFRead: rememberPDF,
        conversion: mineruConversion,
        getApiKey: () => getMinerUEndpoint(Zotero) === MINERU_ENDPOINT_LOCAL
            ? getMinerULocalApiKey(Zotero)
            : getMinerUApiKey(Zotero),
        captureDirect: endpoint => runtime.importIndex.captureDirect(endpoint),
        getConversionOptions: () => {
            const endpoint = getMinerUEndpoint(Zotero);
            return {
                endpoint, parseOptions: getMinerUDefaults(Zotero, endpoint),
                ...(endpoint === MINERU_ENDPOINT_LOCAL ? { apiBase: getMinerULocalApiBase(Zotero) } : {}),
            };
        },
        getPreviousParserProfiles: previousMinerUProfiles,
        prepareResult: (result, { endpoint } = {}) => endpoint === MINERU_ENDPOINT_LOCAL
            && !result?.userEdited
            ? result
            : prepareMinerUResult(result),
        readFile: path => IOUtils.read(path),
        preparePDFIndex: (itemID, options) => preparePDFIndexForItem(
            itemID,
            options,
            pdfAnnotationLocator
        ),
        createCacheKey: (fileData, options) => createMinerUCacheKey(fileData, options),
        createSourceHash: fileData => sha256Hex(fileData),
        readRevision: options => readRevisionSnapshot(options),
        isCacheEnabled: () => getMinerUCacheEnabled(Zotero),
    });
    const mistralConversion = new MistralConversion({
        client: new MistralClient({
            createAbortController: createZoteroAbortController,
        }),
        cache,
        prepareResult: prepareWithFigures(decodeMistralResult, prepareMistralResult),
        recoverFigures,
        createPreviousCacheKeys: fileData => Promise.all(MISTRAL_COMPATIBLE_CACHE_PROFILE_IDS.map(parserProfile => (
            createMarkdownCacheKey(fileData, { parserProfile })
        ))),
        onError: error => logMkteroError(error),
    });
    const mistralExtractor = new MistralDocumentExtractor({
        zotero: Zotero,
        onPDFRead: rememberPDF,
        conversion: mistralConversion,
        getApiKey: () => getMistralApiKey(Zotero),
        readFile: path => IOUtils.read(path),
        preparePDFIndex: (itemID, options) => preparePDFIndexForItem(
            itemID,
            options,
            pdfAnnotationLocator
        ),
        createCacheKey: (fileData, options) => createMarkdownCacheKey(
            fileData,
            {
                parserProfile: MISTRAL_PARSER_PROFILE_ID,
                ...options,
            }
        ),
        createSourceHash: fileData => sha256Hex(fileData),
        readRevision: options => readRevisionSnapshot(options),
        isCacheEnabled: () => getMinerUCacheEnabled(Zotero),
    });
    const hostedScope = createHostedConversionScope({
        zotero: Zotero,
        onChange: () => runtime.sharedConversion?.invalidateScope(),
    });
    runtime.hostedConversionScope = hostedScope;
    const hostedClient = new MkteroConversionClient({
        createAbortController: createZoteroAbortController,
        onJob: recordDiagnosticJob,
    });
    const sharedHosted = new SharedMkteroConversion({
        conversion: hostedClient,
        getScope: hostedScope.current,
        createController: createZoteroAbortController,
        resultStore: mineruResultStore,
        assertPageLimit: assertHostedPageLimit,
        onCacheError: error => logMkteroError(error),
        onConversionSettled: () => notifyConversionQuotaChanged(
            typeof Services === 'undefined' ? null : Services
        ),
    });
    runtime.sharedConversion = sharedHosted;
    const mkteroExtractor = new MkteroDocumentExtractor({
        zotero: Zotero,
        onPDFRead: rememberPDF,
        conversion: hostedClient,
        sharedConversion: sharedHosted,
        getSharedScope: hostedScope.current,
        getApiBase: () => getAccountApiBase(Zotero),
        onConversionSettled: () => notifyConversionQuotaChanged(
            typeof Services === 'undefined' ? null : Services
        ),
        getAccessToken: options => ensureAccountAccessToken(options),
        readFile: path => IOUtils.read(path),
        preparePDFIndex: (itemID, options) => preparePDFIndexForItem(
            itemID,
            options,
            pdfAnnotationLocator
        ),
        createCacheKey: (fileData, options) => createMinerUCacheKey(fileData, options),
        createSourceHash: fileData => sha256Hex(fileData),
        readRevision: options => readRevisionSnapshot(options),
        cache,
        isCacheEnabled: () => getMinerUCacheEnabled(Zotero),
        prepareResult: prepareWithFigures(
            withPDFText(createMinerUFigureInput),
            prepareMinerUResult
        ),
        recoverFigures,
        resultStore: mineruResultStore,
        // The hosted service fixes its own MinerU request; its results are
        // kept apart from direct MinerU results and, since the service can
        // select a model, apart per model as well.
        createResultKey: (fileData, { sourceHash, requestProfile } = {}) => createMinerUResultKey({
            fileData,
            sourceHash,
            provider: 'mktero',
            requestProfile: requestProfile || MINERU_REQUEST_PROFILE_ID,
        }),
        resolveTarget: options => hostedClient.resolveTarget(options),
        assertPageLimit: assertHostedPageLimit,
    });
    const importIndex = createZoteroMinerUImportIndex({
        zotero: Zotero, ioUtils: IOUtils, pathUtils: PathUtils,
    });
    runtime.importIndex = importIndex;
    // A malformed selection index remains an error on read, never a network miss.
    await importIndex.load().catch(error => logMkteroError(error));
    const prepareImportedResult = prepareWithFigures(
        withPDFText(createMinerUFigureInput), prepareMinerUResult
    );
    const importedExtractor = new ImportedMinerUDocumentExtractor({
        zotero: Zotero, index: importIndex, cache, resultStore: mineruResultStore,
        onPDFRead: rememberPDF,
        readFile: readLocalImportPDF,
        isCacheEnabled: () => getMinerUCacheEnabled(Zotero),
        readRevision: options => readRevisionSnapshot({ ...options, throwOnReadError: true }),
        prepareResult: prepareImportedResult, recoverFigures,
        preparePDFIndex: (itemID, options) => preparePDFIndexForItem(itemID, options, pdfAnnotationLocator),
    });
    runtime.importedExtractor = importedExtractor;
    runtime.importReadiness = createImportedMinerUReadiness({
        index: importIndex, extractor: importedExtractor, readiness: runtime.readiness,
        getFileStamp: importedPDFStamp,
        onChange: () => refreshMarkdownReadinessColumn(Zotero),
        onError: logMkteroError,
    });
    runtime.directReadiness = createDirectMinerUReadiness({
        index: importIndex, readiness: runtime.readiness,
        getFileStamp: importedPDFStamp,
        readHash: readPDFHash,
        onChange: () => refreshMarkdownReadinessColumn(Zotero),
        onError: logMkteroError,
    });
    runtime.importService = new MinerUCacheImportService({
        zotero: Zotero,
        onPDFRead: rememberPDF,
        source: createZoteroLLMCacheSource({ zotero: Zotero, io: IOUtils, path: PathUtils }),
        index: importIndex, cache, resultStore: mineruResultStore,
        readFile: readLocalImportPDF,
        countPages: (fileData, options) => pdfTextEngine.countPages(fileData, options),
        isCacheEnabled: () => getMinerUCacheEnabled(Zotero),
        prepareResult: prepareImportedResult, recoverFigures,
        openPDF: (fileData, options) => figureRegionRenderer.open(fileData, options),
        decodeImage: figureCanvasEnvironment.decodeImage,
    });
    const cacheLifecycle = createZoteroCacheLifecycle({
        zotero: Zotero, ioUtils: IOUtils, pathUtils: PathUtils,
        pdfIndexProfile: pdfTextEngine.profile,
        stores: { markdown: cache, raw: mineruResultStore, revisions: runtime.revisionStore,
            pdfIndex: pdfTextIndexCache, readingPosition: runtime.readingPositions },
        annotations: annotationStore, groups: annotationGroupStore,
        importIndex, readiness: runtime.readiness,
        isBusy: record => Boolean(
            runtime.presenter?.list?.().some(presentation => (
                presentation.model?.sourceItemID === record.itemID
                || presentation.model?.sourceHash === record.sourceHash
                || record.artifacts.some(artifact => artifact.key === presentation.model?.cacheKey)
            )) || backgroundFigureRestorations.has(record.itemID)
            || backgroundContinuations.has(record.itemID)
            || runtime.conversionRuns?.isActive(record.itemID)
        ),
        timers: createWindowTimers(() => liveZoteroWindow()),
        onError: error => logMkteroError(error),
        onStatus: status => publishCacheCleanupStatus(typeof Services === 'undefined' ? null : Services, status),
        onSummary: summary => {
            const { reasons, blockers: _blockers, ...counts } = summary;
            if (Object.values(counts).some(Boolean)) {
                debugMktero(`Mktero: local cache cleanup ${JSON.stringify({ ...counts, reasons })}`);
            }
        },
    });
    runtime.cacheLifecycle = cacheLifecycle;
    runtime.disposeCacheCleanupStatus = registerCacheCleanupStatusProvider(typeof Services === 'undefined' ? null : Services, {
        getStatus: () => cacheLifecycle.getStatus(),
        retry: () => cacheLifecycle.requestCheck(),
    });
    for (const target of [mineruExtractor, mistralExtractor, mkteroExtractor,
        importedExtractor, runtime.importService]) {
        for (const method of ['extract', 'readCached', 'importLocal']) {
            if (typeof target[method] !== 'function') continue;
            const original = target[method].bind(target);
            target[method] = (...args) => cacheLifecycle.use(() => original(...args), { itemID: args[0] });
        }
    }
    cacheLifecycle.start();
    const extractor = new ConversionProviderRouter({
        getProvider: () => getConversionProvider(Zotero),
        imported: importedExtractor,
        providers: {
            mineru: mineruExtractor,
            mistral: mistralExtractor,
            mktero: mkteroExtractor,
        },
    });
    runtime.extractor = extractor;
    runtime.service = new MarkdownDocumentService({
        extractor,
        annotationOverlay,
        localAnnotations,
        annotationGroups,
        savedResolver: runtime.savedMarkdownResolver,
        translate: runtimeTranslate,
    });
    runtime.conversionRuns = createConversionRunRegistry({
        createController: createZoteroAbortController,
        execute: executeItemConversion,
        beforeReplace: (previous, next) => sharedHosted.reserveReplacement(previous, next),
        onSettled: signal => sharedHosted.releaseRun(signal),
    });
    runtime.conversionBatch = createConversionBatch({
        isReady: candidate => itemIsPreparedForCurrentConversion(candidate.itemID),
        isActive: candidate => runtime.conversionRuns.isActive(candidate.itemID),
        isBlockedError: conversionNeedsSettings,
        getScope: currentConversionScope,
        convert: convertBatchItem,
        onEvent: handleBatchEvent,
        createController: createZoteroAbortController,
    });
    runtime.annotationOverlayRefresher = createAnnotationOverlayRefresher({
        presenter,
        service: runtime.service,
    });
    runtime.disposeAnnotationObserver = registerZoteroAnnotationObserver(
        Zotero,
        {
            onChange: itemIDs => (
                runtime.annotationOverlayRefresher?.refresh(itemIDs)
            ),
            onError: error => logMkteroError(error),
        }
    );
    runtime.disposeCacheObserver = observeLocalCacheCleared(
        typeof Services === 'undefined' ? null : Services,
        handleLocalCacheCleared
    );
    runtime.disposeAIProviderObserver = observeAIProviderSettings(Zotero, () => {
        for (const presentation of runtime.presenter?.list?.() || []) {
            presentation.view.stopViewportTranslation?.();
        }
    });
    runtime.disposeAITargetLanguageObserver = observeAITargetLanguage(
        Zotero,
        targetLanguage => {
            try {
                updateOpenDocumentTranslationLanguage(targetLanguage);
            }
            catch (error) {
                logMkteroError(error);
            }
        }
    );
    const catalogWindow = () => liveZoteroWindow();
    runtime.reasoningCatalogStore = createAIReasoningCatalogStore({
        fetch: createWindowFetch(catalogWindow),
        createAbortController: createZoteroAbortController,
        ...createWindowTimers(catalogWindow),
    });
    runtime.disposeReasoningCatalogHost = attachAIReasoningCatalogHost(
        Zotero,
        runtime.reasoningCatalogStore
    );
    void runtime.reasoningCatalogStore.load();
    Promise.resolve(readinessReady)
        .catch(error => logMkteroError(error))
        .then(() => cache.prune())
        .then(() => cache.listReadableEntries())
        .then(entries => runtime.readiness?.retainLiveEntries(entries))
        .catch(error => logMkteroError(error));
    runtime.citationCache?.prune().catch(error => logMkteroError(error));
    pdfTextIndexCache.prune().catch(error => logMkteroError(error));
    mineruResultStore.prune().catch(error => logMkteroError(error));
    pendingTasks.prune().catch(error => logMkteroError(error));
    presenter.ensureSessionStateFilter();
    const preferencePaneID = await registerMinerUPreferencesPane({
        zotero: Zotero,
        pluginID: id,
        rootURI,
        translate: runtimeTranslate,
    });
    if (runtime.presenter !== presenter) {
        Zotero.PreferencePanes.unregister?.(preferencePaneID);
        return;
    }
    runtime.preferencePaneID = preferencePaneID;
    const accountWindow = () => liveZoteroWindow();
    const accountTimers = createWindowTimers(accountWindow);
    const accountFetch = createWindowFetch(accountWindow, {
        fallback: globalThis.fetch?.bind(globalThis),
    });
    if (isAccountSignedIn(getAccountSession(Zotero))) {
        runtime.disposeClientHeartbeat = startAccountClientHeartbeat(Zotero, {
            fetchImpl: accountFetch,
            setTimeoutImpl: (callback, delay) => accountTimers.setTimer(callback, delay),
            clearTimeoutImpl: handle => accountTimers.clearTimer(handle),
            onError: error => logMkteroError(error),
        }).dispose;
    }
    // Reading activity is reported only while the hosted converter is the
    // selected provider, and it follows the preference as it changes rather than
    // only at startup. A reader who switches to their own MinerU or Mistral
    // service has opted out of sending anything to Mktero, so the counters stop
    // and the reporter stops with them.
    const readingActivityOptions = {
        fetchImpl: accountFetch,
        setTimeoutImpl: (callback, delay) => accountTimers.setTimer(callback, delay),
        clearTimeoutImpl: handle => accountTimers.clearTimer(handle),
        onError: error => logMkteroError(error),
        onSchedule: event => debugMktero(
            `Mktero reading activity: schedule ${JSON.stringify(event)}`
        ),
    };
    syncReadingActivityReporter(readingActivityOptions);
    runtime.disposeReadingActivityProviderObserver = observeConversionProvider(
        Zotero,
        () => {
            syncReadingActivityReporter(readingActivityOptions);
            for (const tab of runtime.presenter?.list() || []) {
                if (tab.model.sourceItemID !== tab.documentID || tab.model.renderMode === 'html') continue;
                const callback = mineruOptionsCallback(tab.documentID);
                if (Boolean(callback) !== Boolean(tab.model.onParsingOptions)) {
                    runtime.presenter.update(tab, { onParsingOptions: callback });
                }
            }
        }
    );
    // Signing in or out also decides whether the reporter may run, and neither
    // changes the conversion profile. Without this observer a session that starts
    // signed out and signs in later never starts the reporter at all, because
    // startup was the only other caller.
    runtime.disposeReadingActivityAccountObserver = observeAccountSession(
        Zotero,
        () => syncReadingActivityReporter(readingActivityOptions)
    );
    registerReaderToolbarAction();
    for (const window of mainWindows()) {
        registerMainWindowContextMenu(window);
        registerDiagnosticMenu(window);
    }

    debugMktero('Mktero: started');
};

function mainWindows() {
    return Zotero.getMainWindows?.() || [Zotero.getMainWindow?.()].filter(Boolean);
}

function mainWindowWorker() {
    const win = Zotero.getMainWindow();
    const WorkerType = win?.Worker || globalThis.Worker;
    if (typeof WorkerType !== 'function') throw new Error('Web Workers are unavailable');
    return WorkerType;
}

function logFigureAssetSizes(label, document) {
    const generated = (document?.assets || []).filter(asset => (
        typeof asset?.path === 'string' && asset.path.startsWith('generated/figures/')
    ));
    if (!generated.length) return;
    debugMktero(`Mktero: ${label}: figure assets ` + generated.map(asset => (
        `${asset.path.split('/').pop()}=${asset.data?.byteLength ?? '?'}`
    )).join(', '));
}

// PDF.js needs cMap/standard-font/WASM bytes that live inside the XPI. Read
// them from the archive (or a plain directory) once and reuse the map.
let figurePdfAssetsPromise = null;
function loadFigurePDFAssets(rootURI) {
    if (!figurePdfAssetsPromise) {
        figurePdfAssetsPromise = readFigurePDFAssets(rootURI).catch(error => {
            figurePdfAssetsPromise = null;
            throw error;
        });
    }
    return figurePdfAssetsPromise;
}

async function readFigurePDFAssets(rootURI) {
    const directories = [
        ['cMapUrl', 'pdfjs/cmaps/'],
        ['standardFontDataUrl', 'pdfjs/standard_fonts/'],
        ['wasmUrl', 'pdfjs/wasm/'],
    ];
    const assets = new Map();
    if (rootURI.startsWith('jar:')) {
        const inner = rootURI.slice('jar:'.length);
        const separator = inner.indexOf('!/');
        if (separator < 0) throw new Error('Unsupported extension root URI');
        const archivePath = Services.io.newURI(inner.slice(0, separator))
            .QueryInterface(Components.interfaces.nsIFileURL).file.path;
        const base = decodeURIComponent(inner.slice(separator + 2)).replace(/^\/+/u, '');
        const entries = unzipSync(await IOUtils.read(archivePath));
        for (const [kind, directory] of directories) {
            const prefix = base ? `${base}${directory}` : directory;
            for (const [name, data] of Object.entries(entries)) {
                if (name.startsWith(prefix) && !name.endsWith('/')) {
                    assets.set(`${kind}:${name.slice(prefix.length)}`, data);
                }
            }
        }
        if (!assets.size) throw new Error('No PDF assets found in the extension archive');
        return assets;
    }
    if (!rootURI.startsWith('file:')) throw new Error('Unsupported extension asset root');
    const basePath = Services.io.newURI(rootURI)
        .QueryInterface(Components.interfaces.nsIFileURL).file.path;
    for (const [kind, directory] of directories) {
        const path = PathUtils.join(basePath, directory.replace(/\/$/u, ''));
        for (const child of await IOUtils.getChildren(path)) {
            assets.set(`${kind}:${PathUtils.filename(child)}`, await IOUtils.read(child));
        }
    }
    if (!assets.size) throw new Error('No PDF assets found in the extension directory');
    return assets;
}

async function readFigureBinaryAsset(rootURI, kind, filename) {
    const assets = await loadFigurePDFAssets(rootURI);
    return assets.get(`${kind}:${filename}`) || null;
}


async function loadFigureWorkerSource(rootURI) {
    const url = `${rootURI}figure.worker.js`;
    const errors = [];
    if (typeof Zotero.File?.getContentsFromURLAsync === 'function') {
        try {
            const contents = await Zotero.File.getContentsFromURLAsync(url);
            if (typeof contents === 'string' && contents.length) return contents;
            if (ArrayBuffer.isView(contents) && contents.byteLength) {
                return new TextDecoder().decode(contents);
            }
            errors.push('URL read returned no data');
        }
        catch (error) { errors.push(String(error?.message || error)); }
    }
    if (url.startsWith('jar:')) {
        try {
            const inner = url.slice('jar:'.length);
            const separator = inner.indexOf('!/');
            if (separator > 0) {
                const archivePath = Services.io.newURI(inner.slice(0, separator))
                    .QueryInterface(Components.interfaces.nsIFileURL).file.path;
                const entry = decodeURIComponent(inner.slice(separator + 2)).replace(/^\/+/u, '');
                const archive = await IOUtils.read(archivePath);
                const entries = unzipSync(archive);
                const data = entries[entry];
                if (data?.length) return new TextDecoder().decode(data);
                errors.push(`XPI entry ${entry} is missing`);
            }
        }
        catch (error) { errors.push(String(error?.message || error)); }
    }
    try {
        const uri = Services.io.newURI(url);
        if (uri.schemeIs?.('file')) {
            const file = uri.QueryInterface(Components.interfaces.nsIFileURL).file;
            const contents = await IOUtils.readUTF8(file.path);
            if (contents.length) return contents;
        }
    }
    catch (error) { errors.push(String(error?.message || error)); }
    try {
        const contents = await IOUtils.readUTF8(url);
        if (typeof contents === 'string' && contents.length) return contents;
    }
    catch (error) { errors.push(String(error?.message || error)); }
    throw new Error(`Figure worker source unavailable: ${errors.join('; ')}`);
}

globalThis.shutdown = function shutdown() {
    // Reading activity has no shutdown flush. It is reported by its timer only:
    // a request during teardown would race a window that is already gone, and the
    // two-minute interval already bounds how much an abrupt quit can lose.
    const cacheLifecycleDisposed = runtime.cacheLifecycle?.dispose();
    runtime.cacheLifecycle = null;
    closeDiagnosticReportDialogs();
    disposeDiagnosticMenus();
    conversionFailures.clear();
    runtime.pendingSelectionReveals?.clear();
    abortAllConversions();
    const sharedConversionStopped = runtime.sharedConversion?.dispose();
    runtime.hostedConversionScope?.dispose();
    abortObsidianExport();
    abortDocumentExport();
    abortAllTranslations();
    runtime.reasoningCatalogStore?.dispose();
    runtime.disposeReasoningCatalogHost?.();
    runtime.disposeClientHeartbeat?.();
    // Reading activity is timer-only, so stopping the timer is the whole teardown.
    // Without this the two-minute timer outlives shutdown and Zotero keeps an
    // extension timer alive after the plugin is gone.
    runtime.readingActivityReporter?.dispose?.();
    runtime.readingActivityReporter = null;
    runtime.disposeAnnotationObserver?.();
    runtime.disposeReferenceObserver?.();
    runtime.referenceImportService?.dispose?.();
    runtime.disposeCacheObserver?.();
    runtime.disposeCacheCleanupStatus?.();
    runtime.disposeAITargetLanguageObserver?.();
    runtime.disposeAIProviderObserver?.();
    runtime.disposeConversionProfileObserver?.();
    runtime.disposeReadingActivityProviderObserver?.();
    runtime.disposeReadingActivityAccountObserver?.();
    runtime.cache?.setStoreChangeListener?.(null);
    runtime.readinessColumn?.dispose();
    runtime.readiness?.dispose();
    runtime.localAnnotations?.dispose();
    runtime.zoteroNotes?.dispose();
    runtime.pdfAnnotationLocator?.dispose();
    void runtime.sourcePeekRenderer?.disposeAll();
    void runtime.figureRegionRenderer?.disposeAll();
    runtime.annotationOverlayRefresher?.dispose();
    runtime.disposeToolbar?.();
    disposeAllContextMenus();
    runtime.actionsTags?.dispose();
    runtime.citationPresenter?.dispose();
    // Closing the tabs saves any open correction into its revision session,
    // so the sessions are destroyed only after the presenter. A failure while
    // closing the tabs must not skip that.
    try {
        runtime.presenter?.dispose();
    }
    catch (error) {
        logMkteroError(error);
    }
    const revisionSessionsDestroyed = destroyAllRevisionSessions();
    if (runtime.preferencePaneID) {
        Zotero.PreferencePanes.unregister?.(runtime.preferencePaneID);
    }
    runtime.disposeToolbar = null;
    runtime.presenter = null;
    runtime.citationPresenter = null;
    runtime.citationGraph = null;
    runtime.citationLibrary = null;
    runtime.citationCache = null;
    runtime.referenceLibrary = null;
    runtime.referenceImportService = null;
    runtime.service = null;
    runtime.sharedConversion = null;
    runtime.hostedConversionScope = null;
    runtime.conversionRuns = null;
    runtime.directReadiness?.dispose();
    runtime.directReadiness = null;
    runtime.importReadiness?.dispose();
    runtime.importReadiness = null;
    runtime.importedExtractor = null;
    runtime.importService = null;
    runtime.importIndex = null;
    runtime.conversionBatch = null;
    runtime.conversionActivity = null;
    runtime.conversionProgress = null;
    runtime.obsidianExportProgress = null;
    runtime.documentExportProgress = null;
    runtime.extractor = null;
    runtime.cache = null;
    runtime.readiness = null;
    runtime.readinessColumn = null;
    runtime.disposeConversionProfileObserver = null;
    runtime.disposeReadingActivityProviderObserver = null;
    runtime.disposeReadingActivityAccountObserver = null;
    runtime.translationAttachments?.dispose();
    runtime.translationAttachments = null;
    runtime.translationService = null;
    runtime.translationRequests = null;
    runtime.revisionStore = null;
    runtime.readingPositions = null;
    runtime.revisionSessions = null;
    runtime.pdfTextIndexCache = null;
    runtime.pdfAnnotationLocator = null;
    runtime.sourcePeekRenderer = null;
    runtime.figureRegionRenderer = null;
    runtime.savedMarkdownStore = null;
    runtime.savedMarkdownResolver = null;
    runtime.markdownExporter = null;
    runtime.obsidianExporter = null;
    runtime.epubExporter = null;
    runtime.rootURI = null;
    runtime.localization = null;
    runtime.annotationActions = null;
    runtime.actionsTags = null;
    runtime.sourceNavigation = null;
    runtime.clipboard = null;
    runtime.diagnosticLog?.clear();
    runtime.diagnosticLog = null;
    runtime.diagnosticMenus = new Map();
    runtime.evidenceReference = null;
    runtime.disposeAnnotationObserver = null;
    runtime.disposeReferenceObserver = null;
    runtime.disposeCacheObserver = null;
    runtime.disposeCacheCleanupStatus = null;
    runtime.disposeAITargetLanguageObserver = null;
    runtime.disposeAIProviderObserver = null;
    runtime.annotationOverlayRefresher = null;
    runtime.localAnnotations = null;
    runtime.zoteroNotes = null;
    runtime.annotationGroups = null;
    runtime.preferencePaneID = null;
    runtime.reasoningCatalogStore = null;
    runtime.disposeReasoningCatalogHost = null;
    runtime.disposeClientHeartbeat = null;
    runtime.readingActivity = null;
    runtime.readingActivityReporter = null;
    runtime.readingActivityEpoch = '';
    runtime.id = null;
    // Zotero waits for a promise returned by shutdown before it closes the
    // database or replaces the extension, so the corrections saved by the
    // closing tabs reach the profile first.
    return Promise.all([
        revisionSessionsDestroyed,
        cacheLifecycleDisposed,
        sharedConversionStopped,
    ]);
};

globalThis.uninstall = async function uninstall() {};
globalThis.onMainWindowLoad = function onMainWindowLoad({ window }) {
    runtime.cacheLifecycle?.resume();
    registerMainWindowContextMenu(window);
    registerDiagnosticMenu(window);
    installProgressButton(window);
    installObsidianExportProgressButton(window);
    installDocumentExportProgressButton(window);
};
globalThis.onMainWindowUnload = function onMainWindowUnload({ window }) {
    runtime.presenter?.closeForWindow(window);
    if (window?.document) closeDiagnosticReportDialogs(window.document);
    disposeMainWindowContextMenu(window);
    disposeDiagnosticMenu(window);
    disposeProgressButton(window);
    disposeObsidianExportProgressButton(window);
    disposeDocumentExportProgressButton(window);
    runtime.citationPresenter?.closeForWindow(window);
};

function readerMainWindow(reader) {
    return reader._window?.Zotero_Tabs ? reader._window : undefined;
}

async function openReaderAsMarkdown(reader, { forceRefresh = false } = {}) {
    return openItemAsMarkdown(reader.itemID, {
        ownerWindow: readerMainWindow(reader),
        forceRefresh,
        entryPoint: 'reader-toolbar',
    });
}

async function openCitationGraph(itemID, { forceRefresh = false } = {}) {
    if (!runtime.citationLibrary || !runtime.citationPresenter) {
        throw new Error(runtimeTranslate('graph.loadFailed'));
    }
    const readerTab = runtime.presenter?.getForSourceItem(itemID);
    const origin = await runtime.citationLibrary.resolveGraphOrigin(itemID);
    if (readerTab?.closed || !runtime.citationPresenter) return;
    return runtime.citationPresenter.open({
        readerTab,
        libraryID: origin.libraryID,
        focusItemID: origin.itemID,
        sourceItemID: itemID,
        forceRefresh,
    });
}

async function openCitationPaperWithMktero(node) {
    const attachment = await findCitationPaperPDFAttachment(Zotero, node);
    if (!attachment) {
        const error = new Error(
            'A PDF attachment is required to open a citation with Mktero'
        );
        error.code = 'CITATION_PDF_REQUIRED';
        throw error;
    }
    runtime.citationPresenter?.close();
    return openItemAsMarkdown(attachment.id);
}

async function openItemAsMarkdown(itemID, {
    ownerWindow,
    forceRefresh = false,
    entryPoint = 'item-menu',
    operation = 'convert',
    localOnly = false,
    cachedSelection = null,
    confirmedReparse = null,
} = {}) {
    const importing = operation === 'import-llm-cache';
    if (importing && isItemPreparing(itemID)) {
        throw Object.assign(new Error('The PDF already has an active operation'), { code: 'LLM_CACHE_BUSY' });
    }
    const presenter = runtime.presenter;
    const presentation = presenter.open(itemID, {
        ownerWindow,
        sourceItemID: itemID,
        select: !cachedSelection,
        onClose: ({ reason = MARKDOWN_TAB_CLOSE_REASONS.USER } = {}) => {
            runtime.pendingSelectionReveals?.delete(itemID);
            releaseTabConversion(itemID, reason);
            void runtime.sourcePeekRenderer?.dispose(itemID);
            abortDocumentTranslations(itemID);
            runtime.citationPresenter?.closeForItem(itemID);
            void closeRevisionSession(itemID).finally(() => runtime.cacheLifecycle?.retry());
            void runtime.actionsTags?.closeMarkdownSession({
                sessionID: itemID,
                sourceItemID: itemID,
                reason,
            });
        },
        onReparse: check => requestItemReparse(itemID, entryPoint, check),
        onParsingOptions: mineruOptionsCallback(itemID),
        onOpenCitationGraph: sourceItemID => (
            openCitationGraph(sourceItemID || itemID)
        ),
        onOpenSettings: () => openMinerUPreferences(Zotero),
        onSaveSnapshot: () => saveSnapshotForItem(itemID),
        onPrint: options => printMarkdownForDocument(itemID, options),
        onSavePDF: options => saveMarkdownPDFForDocument(itemID, options),
        onExportMarkdown: options => exportMarkdownForDocument(itemID, options),
        onExportObsidian: options => exportObsidianForDocument(itemID, options),
        onExportEpub: options => exportEpubForDocument(itemID, options),
        onReportProblem: reportProblemForItem(itemID),
        onSetCorrectionMode: enabled => setCorrectionMode(itemID, enabled),
        onCommitCorrection: correction => commitCorrection(itemID, correction),
        onRestoreCorrection: blockID => restoreCorrection(itemID, blockID),
        onRestoreAllCorrections: () => restoreAllCorrections(itemID),
        onTranslateDocument: options => translateDocument(itemID, options),
        onFollowReading: recordTranslationStarted,
        onTranslateRange: options => translateDocument(itemID, {
            ...options, scope: options?.scope ?? null,
        }),
        onCancelDocumentTranslation: () => cancelDocumentTranslation(itemID),
        onTranslateSelection: ({ text, onTextDelta } = {}) => (
            translateSelection(itemID, { text, onTextDelta })
        ),
        onCancelSelectionTranslation: () => cancelSelectionTranslation(itemID),
        shouldAutoTranslateSelection: () => isAutoSelectionTranslationEnabled(),
        onCopySelectionTranslation: text => copyCode(text),
        onSetTranslationView: view => setTranslationView(itemID, view),
        onSelectTranslationLanguage: language => (
            selectTranslationLanguage(itemID, language)
        ),
        onChangeAnnotationColor: (annotationID, color) => (
            runAnnotationAction('changeColor', itemID, annotationID, color)
        ),
        onUpdateAnnotationComment: (annotationID, comment) => (
            runAnnotationAction('updateComment', itemID, annotationID, comment)
        ),
        onDeleteAnnotation: annotationID => (
            runAnnotationAction('deleteAnnotation', itemID, annotationID)
        ),
        onOpenAnnotationInPDF: annotationID => (
            runAnnotationAction('openInPDF', itemID, annotationID)
        ),
        onOpenSourceInPDF: location => openSourceInPDF(itemID, location),
        onRenderSourcePeek: (location, options) => (
            runtime.sourcePeekRenderer?.render(itemID, location, options)
        ),
        onDisposeSourcePeek: () => runtime.sourcePeekRenderer?.dispose(itemID),
        onCopySourcedMarkdown: target => copySourcedMarkdown(itemID, target),
        onCopyCode: (code, options) => copyCode(code, options),
        ...readerCopyDeliveryHooks(),
        onCreateMarkdownAnnotation: async draft => {
            const created = await runMarkdownAnnotationAction('create', itemID, draft);
            // Counted after the action resolves: a rejected annotation must not
            // look like a produced one.
            recordAnnotationCreated();
            return created;
        },
        onGetSynchronizedAnnotationIDs: annotationID => (
            runtime.localAnnotations?.synchronizedAnnotationIDs(itemID, annotationID)
                ?? null
        ),
        onUpdateMarkdownAnnotation: (annotationID, changes) => (
            runMarkdownAnnotationAction(
                'update',
                itemID,
                annotationID,
                changes
            )
        ),
        onDeleteMarkdownAnnotation: annotationID => (
            runMarkdownAnnotationAction('delete', itemID, annotationID)
        ),
        onRetryMarkdownAnnotationSynchronization: annotationID => (
            runMarkdownAnnotationAction(
                'retrySynchronization',
                itemID,
                annotationID
            )
        ),
        ...createReferenceServiceActions(
            runtime.referenceImportService,
            { getSourceItemID: () => itemID }
        ),
        onReadingPositionChange: (anchor, details) => saveReadingPosition(itemID, anchor, details),
        zoteroNotes: createTabNotesBridge(() => itemID),
    });
    if (cachedSelection) {
        let opened = false;
        try {
            const readyChanges = await prepareConversionReadyChanges(itemID, cachedSelection.result);
            const range = cachedSelection.resolveRange(readyChanges);
            if (!range || !await cachedSelection.isCurrent()
                || presenter.get(itemID)?.tabID !== presentation.tabID
                || isItemPreparing(itemID)) return false;
            if (!presenter.selectPresentation(presentation, ownerWindow)) return false;
            presenter.update(presentation, { ...readyChanges, ...excerptRevealChanges(range) });
            opened = true;
            void rememberMarkdownReadiness(itemID, cachedSelection.result);
            refreshPublishedAnnotations(itemID);
            void loadSyncedDocumentTranslations(presentation, itemID)
                .catch(error => logMkteroError(error));
            return true;
        }
        finally {
            if (!opened && presentation.created && !isItemPreparing(itemID)
                && presenter.get(itemID)?.tabID === presentation.tabID) {
                presenter.closeForSourceItem(itemID);
            }
            if (opened && presentation.created) recordReaderOpened(itemID);
        }
    }
    if (presentation.created) {
        // The tab was created, which is the only definition of "opened" this
        // module can be sure of: a same-session reopen reuses the tab and must not
        // inflate the count.
        recordReaderOpened(itemID);
        void runtime.actionsTags?.openMarkdownSession({
            sessionID: itemID,
            sourceItemID: itemID,
            entryPoint,
        });
    }
    if (!importing && !forceRefresh
        && !presentation.created
        && presentation.model.status === 'loading') return;
    if (!importing && !forceRefresh && isItemPreparing(itemID)) {
        await adoptPreparedConversion(presentation, itemID);
        return;
    }
    if (!importing && !presentation.created
        && presentation.model.status !== 'error'
        && !forceRefresh) return;

    if (importing && !presentation.created) {
        const saved = await presentation.view?.flushPendingCorrection?.();
        if (saved === false || presentation.closed) return;
    }
    const previousResult = forceRefresh || importing
        ? snapshotReadyResult(presentation.model)
        : null;
    if (forceRefresh || importing) markConversionActivity(itemID);
    const begun = runtime.conversionRuns.begin({
        itemID,
        owner: 'tab',
        forceRefresh,
        operation,
        localOnly: localOnly || importing,
        reparseTarget: confirmedReparse?.target,
    });
    runtime.presenter.update(
        presentation,
        {
            ...createConversionLoadingChanges(previousResult, runtimeTranslate), operation,
            ...(importing ? { title: runtimeTranslate('importLLM.working') } : {}),
        }
    );
    const unsubscribe = subscribeTabConversion(presentation, itemID, {
        batchOwned: false,
    });
    try {
        const result = await begun.run.promise;
        if (confirmedReparse) {
            const { id, options } = confirmedReparse.target;
            if (begun.run.signal.aborted || runtime.presenter?.get(itemID)?.tabID !== presentation.tabID) return;
            if (result.sourceHash !== id.sourceHash || !sameMinerURequest(result.parserProfile, options)) {
                throw selectionChanged();
            }
            await confirmedReparse.reset();
        }
        await publishConversionResult(
            presentation,
            itemID,
            result,
            begun.run.signal
        );
    }
    catch (error) {
        if (presentation.closed) return;
        if (importing && isCancellation(error)) {
            if (previousResult) {
                runtime.presenter.update(presentation, createConversionReadyChanges(previousResult));
            }
            else {
                runtime.presenter.closeForSourceItem(itemID);
            }
            return;
        }
        if (begun.run.signal.aborted) return;
        publishConversionFailure(presentation, itemID, error, previousResult, { importing });
    }
    finally {
        unsubscribe();
        clearConversionActivity(itemID);
    }
}

function releaseTabConversion(itemID, reason) {
    const operation = runtime.conversionRuns?.get(itemID)?.operation;
    if (operation === 'import-llm-cache' || operation === 'switch-mineru') {
        runtime.conversionRuns.release(itemID, 'tab');
        return;
    }
    if (reason !== MARKDOWN_TAB_CLOSE_REASONS.SHUTDOWN
        && runtime.conversionRuns?.isActive(itemID)) {
        continueConversionInBackground(itemID);
        return;
    }
    runtime.conversionRuns?.release(itemID, 'tab');
}

function continueConversionInBackground(itemID) {
    if (runtime.conversionBatch?.isPreparing(itemID)
        || backgroundContinuations.has(itemID)) {
        runtime.conversionRuns.release(itemID, 'tab', { abortIfLast: false });
        return;
    }
    const run = runtime.conversionRuns.get(itemID);
    if (!run) {
        runtime.conversionRuns.release(itemID, 'tab', { abortIfLast: false });
        return;
    }
    runtime.conversionRuns.attach(itemID, 'background');
    runtime.conversionRuns.release(itemID, 'tab', { abortIfLast: false });
    ensureConversionProgress();
    runtime.conversionProgress?.add(itemID, conversionItemTitle(itemID));
    updateProgressRow(
        runtime.conversionProgress,
        itemID,
        'processing',
        conversionStageDetail(0, {}, runtimeTranslate)
    );
    runtime.conversionProgress?.setStatus(runtimeTranslate('batch.statusHint'));
    runtime.conversionProgress?.open();
    markConversionActivity(itemID);
    const unsubscribe = runtime.conversionRuns.subscribe(itemID, event => {
        if (event.type !== 'progress') return;
        updateProgressRow(
            runtime.conversionProgress,
            itemID,
            'processing',
            conversionStageDetail(event.progress, event.state, runtimeTranslate)
        );
    });
    backgroundContinuations.set(itemID, unsubscribe);
    void run.promise.then(result => {
        void rememberMarkdownReadiness(itemID, result)
            .finally(() => clearConversionActivity(itemID));
        updateProgressRow(
            runtime.conversionProgress,
            itemID,
            'succeeded',
            runtimeTranslate('batch.ready')
        );
    }, error => {
        if (isCancellation(error)) {
            clearConversionActivity(itemID);
            runtime.conversionProgress?.remove(itemID);
            return;
        }
        clearConversionActivity(itemID);
        updateProgressRow(
            runtime.conversionProgress,
            itemID,
            'failed',
            userFacingError(error)
        );
        if (conversionNeedsSettings(error)) openMinerUPreferences(Zotero);
    }).finally(() => {
        unsubscribe();
        backgroundContinuations.delete(itemID);
        runtime.conversionRuns?.release(itemID, 'background', {
            abortIfLast: false,
            expectedSignal: run.signal,
        });
        runtime.cacheLifecycle?.retry();
    });
}

function cancelBackgroundContinuations() {
    cancelPreparation([...backgroundContinuations.keys()]);
}

function cancelPreparation(itemIDs) {
    for (const itemID of itemIDs) {
        cancelledPreparations.add(itemID);
        runtime.conversionRuns?.abort(itemID, 'cancelled');
        forceClearConversionActivity(itemID);
    }
}

function conversionItemTitle(itemID) {
    const item = Zotero.Items?.get?.(itemID);
    const parentID = item?.parentItemID || item?.parentID;
    const parent = item?.parentItem
        || (parentID ? Zotero.Items?.get?.(parentID) : null);
    const title = String(parent?.getDisplayTitle?.()
        || item?.getDisplayTitle?.()
        || '')
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!title) return 'PDF';
    return title.length > 300 ? `${title.slice(0, 299)}…` : title;
}

function isItemPreparing(itemID) {
    return runtime.conversionBatch?.isPreparing(itemID) === true
        || runtime.conversionRuns?.isActive(itemID) === true;
}

async function adoptPreparedConversion(presentation, itemID) {
    runtime.conversionRuns?.attach(itemID, 'tab');
    const showQueue = () => {
        const position = runtime.conversionBatch?.position(itemID);
        if (!position || position.status !== 'queued' || presentation.closed) {
            return false;
        }
        runtime.presenter?.update(presentation, {
            ...createConversionLoadingChanges(null, runtimeTranslate),
            batchOwned: true,
            queueAhead: position.ahead,
        });
        return true;
    };
    showQueue();
    const unsubscribeRun = subscribeTabConversion(presentation, itemID, {
        batchOwned: true,
    });
    const stopQueue = watchBatchItem(itemID, () => {
        if (presentation.closed) return;
        showQueue();
        runtime.conversionRuns?.attach(itemID, 'tab');
    });
    try {
        const result = runtime.conversionBatch?.isPreparing(itemID)
            ? await runtime.conversionBatch.wait(itemID)
            : await runtime.conversionRuns.get(itemID)?.promise;
        if (!result) return;
        await publishConversionResult(presentation, itemID, result);
    }
    catch (error) {
        if (isCancellation(error) || presentation.closed) return;
        publishConversionFailure(presentation, itemID, error, null);
    }
    finally {
        unsubscribeRun();
        stopQueue();
    }
}

function watchBatchItem(itemID, listener) {
    let watchers = batchItemWatchers.get(itemID);
    if (!watchers) {
        watchers = new Set();
        batchItemWatchers.set(itemID, watchers);
    }
    watchers.add(listener);
    return () => {
        watchers.delete(listener);
        if (!watchers.size) batchItemWatchers.delete(itemID);
    };
}

function notifyBatchItem(itemID) {
    for (const listener of batchItemWatchers.get(itemID) || []) {
        try {
            listener();
        }
        catch {
            // A closed reader must not stop the preparation queue.
        }
    }
}

function subscribeTabConversion(presentation, itemID, { batchOwned }) {
    let progressivePublished = false;
    return runtime.conversionRuns.subscribe(itemID, event => {
        if (presentation.closed) return;
        if (event.type === 'progress') {
            const progress = normalizeConversionProgress(event.progress);
            if (progress < CONVERSION_PROGRESS.COMPLETE) {
                markConversionActivity(itemID);
            }
            if (progressivePublished) return;
            runtime.presenter?.update(presentation, {
                ...createConversionProgressChanges(progress, event.state),
                batchOwned,
                queueAhead: null,
            });
            return;
        }
        if (event.type !== 'progressive') return;
        applyProgressiveFigureUpdate(presentation, event.event, {
            updateDocument(_presentation, documentEvent) {
                if (progressivePublished) return;
                progressivePublished = true;
                logFigureAssetSizes(
                    `item ${itemID}: progressive`,
                    documentEvent.document
                );
                runtime.presenter?.update(presentation, {
                    ...documentEvent.document,
                    status: 'ready',
                    progress: 100,
                    preserveContent: false,
                    batchOwned,
                    queueAhead: null,
                    figureRestoration: { status: 'pending' },
                    ...(documentEvent.pendingFigureAssets instanceof Map
                        ? {
                            pendingFigureAssets:
                                documentEvent.pendingFigureAssets,
                        }
                        : {}),
                });
            },
            showRestoredFigure(_presentation, figure) {
                presentation.view.showRestoredFigure(figure);
            },
        });
    });
}

async function executeItemConversion(itemID, {
    controller,
    signal,
    forceRefresh,
    operation = 'convert',
    localOnly = false,
    mineruChange,
    reparseTarget,
    onProgress,
    onProgressiveFigures,
}) {
    const scope = currentConversionScope();
    const hostedScope = isMkteroProvider() && operation === 'convert' && !localOnly
        ? runtime.hostedConversionScope : null;
    const sharedScope = hostedScope?.current();
    const assertScope = () => {
        mineruChange?.assertTarget();
        if (scope !== currentConversionScope()
            || (hostedScope && sharedScope !== hostedScope.current())) {
            throw Object.assign(new Error('The conversion account or provider changed'), {
                code: 'MKTERO_QUOTA_ACCOUNT_CHANGED',
            });
        }
    };
    runtime.pdfIndexOperations.start(itemID, controller);
    conversionFailures.delete(itemID);
    let lastLoggedProgress = null;
    debugMktero(
        `Mktero: conversion started for item ${itemID} `
        + `(force refresh: ${forceRefresh})`
    );
    try {
        const imported = operation === 'import-llm-cache'
            ? await runtime.importService.importLocal(itemID, { signal, onProgress })
            : null;
        const result = await runtime.service.convert(itemID, {
            signal,
            assertScope,
            sharedScope,
            retainSharedLease: true,
            beforeCreate() {
                assertScope();
                const blocked = runtime.conversionBatch?.pausedScope(scope);
                if (blocked) throw blocked;
            },
            forceRefresh,
            localOnly: localOnly || Boolean(imported),
            ...(mineruChange ? { mineruChange: { id: mineruChange.id, options: mineruChange.options } } : {}),
            ...(reparseTarget ? { reparseTarget } : {}),
            onProgress(progress, state) {
                const normalizedProgress = normalizeConversionProgress(progress);
                if (normalizedProgress !== lastLoggedProgress) {
                    lastLoggedProgress = normalizedProgress;
                    debugMktero(
                        `Mktero: item ${itemID}: `
                        + `${conversionProgressLog(
                            normalizedProgress,
                            Boolean(state?.resumingTask)
                        )} `
                        + `(${normalizedProgress}%)`
                    );
                }
                onProgress(normalizedProgress, state);
            },
            onProgressiveFigures: mineruChange || reparseTarget ? null : event => {
                if (!event || signal.aborted) return;
                if (event.type === 'figure') {
                    debugMktero(
                        `Mktero: item ${itemID}: figure ${event.figure?.id} `
                        + `${event.figure?.status}`
                    );
                    onProgressiveFigures(event);
                    return;
                }
                noteProgressiveDocument(itemID, event);
                onProgressiveFigures(event);
            },
        });
        if (mineruChange) await publishMinerUSwitch(itemID, result, mineruChange, signal);
        if (hostedScope && !result.cacheHit) assertScope();
        if (imported) result.warnings = uniqueWarnings([
            ...(result.warnings || []), ...(imported.warnings || []),
        ]);
        debugMktero(
            result.cacheHit
                ? `Mktero: item ${itemID}: completed from local cache`
                : result.resumedTask
                    ? `Mktero: item ${itemID}: completed from a resumed conversion task`
                    : `Mktero: item ${itemID}: completed through a new conversion request`
        );
        return result;
    }
    catch (error) {
        runtime.conversionBatch?.blockScope(error, scope, {
            itemID, title: conversionItemTitle(itemID),
        });
        rememberConversionFailure(itemID, error);
        throw error;
    }
    finally {
        backgroundFigureRestorations.delete(itemID);
        runtime.pdfIndexOperations.finish(itemID, controller);
        runtime.cacheLifecycle?.retry();
    }
}

function noteProgressiveDocument(itemID, event) {
    if (!event || event.type !== 'document') return;
    backgroundFigureRestorations.add(itemID);
    if (event.figureInput) {
        debugMktero(`Mktero: item ${itemID}: progressive figures started`);
    }
    if (!(event.figureInput && event.cacheKey && runtime.cache
        && getMinerUCacheEnabled(Zotero))) {
        return;
    }
    // The figure input holds the whole document IR; the raw MinerU result
    // store already keeps what is needed to start the restoration again.
    runtime.cache.put(event.cacheKey, event.document, {
        figureRestoration: {
            status: 'pending',
            source: 'mineru-result-store',
            completedFigureIds: [],
        },
    }).then(() => {
        if (event.parserProfile) return rememberMarkdownReadiness(itemID, {
            cacheKey: event.cacheKey,
            parserProfile: event.parserProfile,
        });
    }).catch(error => logMkteroError(error));
}

async function publishConversionResult(presentation, itemID, result, signal) {
    if (!result || presentation.closed || signal?.aborted) return;
    void rememberMarkdownReadiness(itemID, result);
    const readyChanges = await prepareConversionReadyChanges(itemID, result, signal);
    if (presentation.closed || signal?.aborted) return;
    runtime.presenter?.update(
        presentation,
        {
            ...readyChanges,
            ...consumeSelectionRevealChanges(itemID, readyChanges),
        }
    );
    refreshPublishedAnnotations(itemID);
    void loadSyncedDocumentTranslations(presentation, itemID, signal)
        .catch(error => logMkteroError(error));
}

async function prepareConversionReadyChanges(itemID, result, signal) {
    const revisionResult = await attachRevisionSession(itemID, result, signal);
    throwIfRevisionAborted(signal);
    const positionedResult = await attachReadingPosition(revisionResult);
    const readyResult = await attachCachedDocumentTranslation(positionedResult, signal);
    logFigureAssetSizes(`item ${itemID}: final`, readyResult);
    return createConversionReadyChanges(localizeConversionResult(readyResult, runtimeTranslate));
}

function refreshPublishedAnnotations(itemID) {
    // A local synchronization can finish while this tab is still loading.
    // Its notification cannot refresh that view, and the ready result may
    // still contain the earlier pending overlay. Reconcile after publication.
    void runtime.annotationOverlayRefresher?.refresh([itemID])
        .catch(error => logMkteroError(error));
}

function publishConversionFailure(presentation, itemID, error, previousResult, { importing = false } = {}) {
    const localImport = importing || String(error?.code || '').startsWith('LLM_CACHE_');
    if (error?.code === 'MKTERO_ACCOUNT_DISABLED') {
        clearAccountSession(Zotero);
    }
    runtime.pendingSelectionReveals?.delete(itemID);
    rememberConversionFailure(itemID, error);
    if (presentation.closed) return;
    debugMktero(
        `Mktero: conversion failed for item ${itemID}: ${userFacingError(error)}`
    );
    logMkteroError(error);
    if (conversionNeedsSettings(error)) openMinerUPreferences(Zotero);
    runtime.presenter?.update(
        presentation,
        createConversionFailureChanges(
            userFacingError(error),
            previousResult,
            runtimeTranslate,
            {
                errorAction: localImport
                    ? 'local-import'
                    : conversionNeedsSettings(error)
                        ? 'open-settings'
                        : null,
            }
        )
    );
}

function conversionNeedsSettings(error) {
    return error instanceof MinerUConfigurationError
        || error instanceof MistralConfigurationError
        || error instanceof MkteroSignInRequiredError
        || error?.code === 'MINERU_API_KEY_INVALID'
        || error?.code === 'MISTRAL_API_KEY_INVALID'
        || error?.code === 'MISTRAL_API_KEY_REQUIRED'
        || error?.code === 'MKTERO_SIGN_IN_REQUIRED'
        || error?.code === 'MKTERO_ACCOUNT_DISABLED';
}

function prepareSelectedMarkdown(targets) {
    if (!runtime.conversionBatch) return;
    for (const target of targets || []) cancelledPreparations.delete(target.itemID);
    ensureConversionProgress();
    const summary = runtime.conversionBatch.enqueue(targets);
    const paused = runtime.conversionBatch.pausedScope();
    runtime.conversionProgress?.setPaused(Boolean(paused));
    runtime.conversionProgress?.setStatus(paused ? userFacingError(paused) : batchStatusMessage(summary));
    if (summary.accepted.length
        || summary.skippedReady.length
        || summary.skippedActive.length
        || summary.skippedQueued.length) {
        runtime.conversionProgress?.open();
    }
    refreshMarkdownReadinessColumn(Zotero);
}

function cancelQuotaRemaining() {
    const cancelled = runtime.conversionBatch?.cancelRemaining() || [];
    cancelPreparation(cancelled);
    runtime.conversionProgress?.setPaused(false);
    runtime.conversionProgress?.setStatus(runtimeTranslate('batch.quotaCancelled'));
}

async function resumeQuotaBatch() {
    const scope = currentConversionScope();
    if (!scope.startsWith('mktero:') || !runtime.conversionBatch?.pausedScope(scope)) return;
    try {
        const accessToken = await ensureAccountAccessToken();
        if (scope !== currentConversionScope()) return;
        const quota = await getMkteroConversionQuota({
            apiBase: getAccountApiBase(Zotero),
            accessToken,
            fetchImpl: createWindowFetch(() => liveZoteroWindow(), {
                fallback: globalThis.fetch?.bind(globalThis),
            }),
        });
        if (scope !== currentConversionScope()) return;
        // A zero remaining balance only blocks new documents. An item this
        // account already converted is admitted without consuming quota, so
        // refusing to resume here would strand work the service still serves.
        // Resume anyway: the server re-pauses the scope when a new document is
        // actually refused.
        if (!quota) {
            runtime.conversionProgress?.setStatus(runtimeTranslate('error.mkteroQuotaUnavailable'));
            return;
        }
        const count = runtime.conversionBatch.resume(scope);
        runtime.conversionProgress?.setPaused(Boolean(runtime.conversionBatch.pausedScope(scope)));
        runtime.conversionProgress?.setStatus(quota.mode === 'enforce' && quota.remaining === 0
            ? runtimeTranslate('batch.quotaResumeWithoutCapacity', { count })
            : runtimeTranslate('batch.quotaResumed', { count }));
    }
    catch {
        runtime.conversionProgress?.setStatus(runtimeTranslate('error.mkteroQuotaUnavailable'));
    }
}

function ensureConversionProgress() {
    if (runtime.conversionProgress || !runtime.conversionBatch) return;
    runtime.conversionProgress = createZoteroConversionProgress({
        zotero: Zotero,
        services: typeof Services === 'undefined' ? null : Services,
        title: runtimeTranslate('batch.windowTitle'),
        resumeLabel: runtimeTranslate('batch.quotaResume'),
        cancelRemainingLabel: runtimeTranslate('batch.quotaCancelRemaining'),
        onResume: () => void resumeQuotaBatch(),
        onCancelRemaining: () => cancelQuotaRemaining(),
        onCancel: () => {
            cancelPreparation(runtime.conversionBatch?.cancel() || []);
            cancelBackgroundContinuations();
        },
    });
    installProgressButtons();
}

function installProgressButtons() {
    for (const window of mainWindows()) installProgressButton(window);
}

function installProgressButton(window) {
    if (!window || !runtime.conversionProgress) return;
    disposeProgressButton(window);
    const rootURI = runtime.rootURI || '';
    const dispose = installZoteroConversionProgressButton({
        zotero: Zotero,
        window,
        services: typeof Services === 'undefined' ? null : Services,
        title: runtimeTranslate('batch.windowTitle'),
        iconURL: `${rootURI}${rootURI.endsWith('/') ? '' : '/'}ui/icons/mktero.svg`,
    });
    if (dispose) progressButtonDisposers.set(window, dispose);
}

function disposeProgressButton(window) {
    progressButtonDisposers.get(window)?.();
    progressButtonDisposers.delete(window);
}

function disposeProgressButtons() {
    for (const window of [...progressButtonDisposers.keys()]) {
        disposeProgressButton(window);
    }
}

function ensureObsidianExportProgress() {
    if (runtime.obsidianExportProgress) return runtime.obsidianExportProgress;
    runtime.obsidianExportProgress = createZoteroConversionProgress({
        zotero: Zotero,
        services: typeof Services === 'undefined' ? null : Services,
        title: runtimeTranslate('obsidianBatch.windowTitle'),
        queueID: OBSIDIAN_EXPORT_QUEUE_ID,
        onCancel: () => {
            obsidianExportController?.abort();
        },
    });
    if (runtime.obsidianExportProgress) installObsidianExportProgressButtons();
    return runtime.obsidianExportProgress;
}

function installObsidianExportProgressButtons() {
    for (const window of mainWindows()) installObsidianExportProgressButton(window);
}

function installObsidianExportProgressButton(window) {
    if (!window || !runtime.obsidianExportProgress) return;
    disposeObsidianExportProgressButton(window);
    const rootURI = runtime.rootURI || '';
    const dispose = installZoteroConversionProgressButton({
        zotero: Zotero,
        window,
        services: typeof Services === 'undefined' ? null : Services,
        title: runtimeTranslate('obsidianBatch.windowTitle'),
        iconURL: `${rootURI}${rootURI.endsWith('/') ? '' : '/'}ui/icons/mktero.svg`,
        queueID: OBSIDIAN_EXPORT_QUEUE_ID,
    });
    if (dispose) obsidianExportButtonDisposers.set(window, dispose);
}

function disposeObsidianExportProgressButton(window) {
    obsidianExportButtonDisposers.get(window)?.();
    obsidianExportButtonDisposers.delete(window);
}

function disposeObsidianExportProgressButtons() {
    for (const window of [...obsidianExportButtonDisposers.keys()]) {
        disposeObsidianExportProgressButton(window);
    }
}

function abortObsidianExport() {
    obsidianExportController?.abort();
    runtime.obsidianExportProgress?.cancel();
    disposeObsidianExportProgressButtons();
}

function ensureDocumentExportProgress() {
    if (runtime.documentExportProgress) return runtime.documentExportProgress;
    runtime.documentExportProgress = createZoteroConversionProgress({
        zotero: Zotero,
        services: typeof Services === 'undefined' ? null : Services,
        title: runtimeTranslate('exportBatch.windowTitle'),
        queueID: DOCUMENT_EXPORT_QUEUE_ID,
        onCancel: () => {
            documentExportController?.abort();
        },
    });
    if (runtime.documentExportProgress) installDocumentExportProgressButtons();
    return runtime.documentExportProgress;
}

function installDocumentExportProgressButtons() {
    for (const window of mainWindows()) installDocumentExportProgressButton(window);
}

function installDocumentExportProgressButton(window) {
    if (!window || !runtime.documentExportProgress) return;
    disposeDocumentExportProgressButton(window);
    const rootURI = runtime.rootURI || '';
    const dispose = installZoteroConversionProgressButton({
        zotero: Zotero,
        window,
        services: typeof Services === 'undefined' ? null : Services,
        title: runtimeTranslate('exportBatch.windowTitle'),
        iconURL: `${rootURI}${rootURI.endsWith('/') ? '' : '/'}ui/icons/mktero.svg`,
        queueID: DOCUMENT_EXPORT_QUEUE_ID,
    });
    if (dispose) documentExportButtonDisposers.set(window, dispose);
}

function disposeDocumentExportProgressButton(window) {
    documentExportButtonDisposers.get(window)?.();
    documentExportButtonDisposers.delete(window);
}

function disposeDocumentExportProgressButtons() {
    for (const window of [...documentExportButtonDisposers.keys()]) {
        disposeDocumentExportProgressButton(window);
    }
}

function abortDocumentExport() {
    documentExportController?.abort();
    runtime.documentExportProgress?.cancel();
    disposeDocumentExportProgressButtons();
}

async function convertBatchItem(item, { signal, onProgress }) {
    if (item.scope !== currentConversionScope()) {
        const error = new Error('The conversion account or provider changed');
        error.code = 'MKTERO_QUOTA_ACCOUNT_CHANGED';
        throw error;
    }
    const begun = runtime.conversionRuns.begin({
        itemID: item.itemID,
        owner: 'batch',
    });
    const unsubscribe = runtime.conversionRuns.subscribe(item.itemID, event => {
        if (event.type === 'progress') onProgress(event.progress, event.state);
    });
    const releaseBatch = () => {
        runtime.conversionRuns?.release(item.itemID, 'batch', { expectedSignal: begun.run.signal });
    };
    signal.addEventListener('abort', releaseBatch, { once: true });
    try {
        return await begun.run.promise;
    }
    finally {
        signal.removeEventListener('abort', releaseBatch);
        unsubscribe();
        runtime.conversionRuns?.release(item.itemID, 'batch', {
            abortIfLast: false,
            expectedSignal: begun.run.signal,
        });
    }
}

function handleBatchEvent(event) {
    const item = event.item;
    if (event.type === 'quota-blocked' && event.scope !== currentConversionScope()) return;
    if (event.type === 'quota-blocked'
        || ((event.type === 'paused' || event.type === 'blocked') && item)) ensureConversionProgress();
    const progress = runtime.conversionProgress;
    if (event.type === 'queued') {
        markConversionActivity(item.itemID, { refresh: false });
        progress?.add(item.itemID, item.title);
        updateProgressRow(progress, item.itemID, 'queued', queueStatus(event.ahead));
    }
    else if (event.type === 'position' && item) {
        updateProgressRow(progress, item.itemID, 'queued', queueStatus(event.ahead));
    }
    else if (event.type === 'started') {
        updateProgressRow(
            progress,
            item.itemID,
            'processing',
            conversionStageDetail(0, {}, runtimeTranslate)
        );
    }
    else if (event.type === 'progress') {
        if (normalizeConversionProgress(event.progress) < CONVERSION_PROGRESS.COMPLETE) {
            markConversionActivity(item.itemID);
        }
        updateProgressRow(
            progress,
            item.itemID,
            'processing',
            conversionStageDetail(event.progress, event.state, runtimeTranslate)
        );
    }
    else if (event.type === 'succeeded') {
        if (cancelledPreparations.has(item.itemID)) return;
        void rememberMarkdownReadiness(item.itemID, event.result)
            .finally(() => clearConversionActivity(item.itemID));
        updateProgressRow(
            progress,
            item.itemID,
            'succeeded',
            runtimeTranslate('batch.ready')
        );
    }
    else if (event.type === 'failed') {
        clearConversionActivity(item.itemID);
        updateProgressRow(
            progress,
            item.itemID,
            'failed',
            userFacingError(event.error)
        );
        if (conversionNeedsSettings(event.error)) {
            openMinerUPreferences(Zotero);
        }
    }
    else if (event.type === 'quota-blocked') {
        progress?.setPaused(true);
        progress?.setStatus(userFacingError(event.error));
        progress?.open();
    }
    else if ((event.type === 'paused' || event.type === 'blocked') && item) {
        progress?.add(item.itemID, item.title);
        if (event.type === 'blocked'
            && (event.error?.code === 'MKTERO_DAILY_LIMIT_EXCEEDED'
                || event.error?.code === 'MKTERO_DAILY_SLOTS_RESERVED')) {
            progress?.setPaused(true);
            progress?.setStatus(userFacingError(event.error));
            progress?.open();
        }
        updateProgressRow(progress, item.itemID, 'queued', runtimeTranslate('batch.quotaPaused'));
        clearConversionActivity(item.itemID);
    }
    else if (event.type === 'blocked' && !item && conversionNeedsSettings(event.error)) {
        openMinerUPreferences(Zotero);
    }
    else if (event.type === 'cancelled' || event.type === 'released') {
        clearConversionActivity(item.itemID);
        progress?.remove(item.itemID);
    }
    if (item) notifyBatchItem(item.itemID);
}

function updateProgressRow(progress, itemID, status, message) {
    if (!progress?.statuses || !progress.update) return;
    progress.update(itemID, progress.statuses[status], message);
}

function queueStatus(ahead) {
    return ahead > 0
        ? runtimeTranslate('batch.queueAhead', { count: ahead })
        : runtimeTranslate('batch.queued');
}

function batchStatusMessage(summary) {
    const parts = [runtimeTranslate('batch.statusHint')];
    if (summary.skippedReady.length) {
        parts.push(runtimeTranslate('batch.skippedReady', {
            count: summary.skippedReady.length,
        }));
    }
    const preparing = summary.skippedActive.length + summary.skippedQueued.length;
    if (preparing) {
        parts.push(runtimeTranslate('batch.skippedActive', { count: preparing }));
    }
    return parts.join(' ');
}

// Batch admission asks a different question than the readiness column. The
// column is advisory: it says *some* retained entry exists, which is all it can
// know without a network lookup. Skipping real work needs the current host
// model, and for the hosted provider that is only knowable from a resolve. So a
// hosted item is always admitted and lets the extractor resolve it, which is a
// cache hit when the retained entry already matches and never uploads the PDF.
function itemIsPreparedForCurrentConversion(itemID) {
    if (isMkteroProvider()) return false;
    return itemHasReadableMarkdownItem(Zotero.Items?.get?.(itemID));
}

async function readPDFHash(item) {
    const path = await item.getFilePathAsync();
    if (!path) throw new Error('The local PDF file is unavailable');
    return sha256Hex(await IOUtils.read(path));
}

function importedPDFStamp(item) {
    const filePath = item?.getFilePath?.();
    if (typeof filePath !== 'string' || !filePath) return null;
    const file = Zotero.File?.pathToFile?.(filePath);
    if (!file?.exists?.() || !file.isFile()) return null;
    return `${filePath}:${file.fileSize}:${file.lastModifiedTime}`;
}

function itemHasReadableMarkdownItem(item, { verify = false, onVerified } = {}) {
    if (!getMinerUCacheEnabled(Zotero)) return false;
    const targets = item?.isRegularItem?.()
        ? resolvePDFCandidates(Zotero, [item]).map(target => target.item)
        : [item];
    const profiles = currentConversionParserProfiles();
    const direct = getConversionProvider(Zotero) === CONVERSION_PROVIDER_MINERU;
    const defaults = direct ? getMinerUDefaults(Zotero) : null;
    return targets.some(target => {
        const pinned = defaults && target ? runtime.directReadiness?.hasChoice(target, defaults.endpoint) : false;
        const options = { verify: verify || Boolean(pinned && onVerified), onVerified };
        const importedKey = runtime.importReadiness?.cacheKeyFor(target, {
            ...options, allowProviderFallback: Boolean(pinned),
        });
        if (importedKey !== undefined) return Boolean(importedKey);
        if (pinned === null) return false;
        if (pinned) return Boolean(runtime.directReadiness.cacheKeyFor(target, defaults, options));
        return runtime.readiness?.isReadyForAny(target, profiles) === true;
    });
}

function markConversionActivity(itemID, { refresh = true } = {}) {
    if (cancelledPreparations.has(itemID)) return false;
    const identity = conversionActivityIdentity(itemID);
    if (!identity) return false;
    const changed = runtime.conversionActivity?.mark(identity) === true;
    if (changed && refresh) refreshMarkdownReadinessColumn(Zotero);
    return changed;
}

function clearConversionActivity(itemID) {
    if (isItemPreparing(itemID)) return false;
    return forceClearConversionActivity(itemID);
}

function forceClearConversionActivity(itemID) {
    const identity = conversionActivityIdentity(itemID);
    if (!identity) return false;
    const changed = runtime.conversionActivity?.clear(identity) === true;
    if (changed) refreshMarkdownReadinessColumn(Zotero);
    return changed;
}

function conversionActivityIdentity(itemID) {
    const item = Zotero.Items?.get?.(itemID);
    return resolveMarkdownReadinessIdentity(readinessItem(item));
}

function isCancellation(error) {
    return error?.name === 'AbortError'
        || error?.code === 'ABORT_ERR'
        || error?.code === 'MKTERO_CONVERSION_REPLACED';
}

async function openSavedMarkdownNote(noteID, ownerWindow) {
    if (!runtime.savedMarkdownStore?.readManifest) {
        throw new Error('Saved Markdown notes are unavailable');
    }
    const header = await runtime.savedMarkdownStore.readManifest(noteID);
    if (!header?.manifest) {
        throw new Error('The selected note is not a Mktero saved Markdown note');
    }
    let sourceItem = null;
    try {
        sourceItem = await resolveZoteroSavedMarkdownSourceItem(
            Zotero,
            header.manifest
        );
    }
    catch (error) {
        logMkteroError(error);
    }
    const presentation = runtime.presenter.open(noteID, {
        ownerWindow,
        sourceItemID: sourceItem?.id ?? null,
        onClose: () => {
            abortDocumentTranslations(noteID);
            runtime.citationPresenter?.closeForItem(sourceItem?.id);
            runtime.cacheLifecycle?.retry();
        },
        onOpenSettings: () => openMinerUPreferences(Zotero),
        onReportProblem: reportProblemForItem(sourceItem?.id ?? null, noteID),
        ...createSavedMarkdownActions(noteID, sourceItem),
    });
    try {
        const result = localizeConversionResult(
            await runtime.service.openSaved(noteID),
            runtimeTranslate
        );
        runtime.presenter.update(presentation, {
            ...result,
            itemID: result.sourceItemID,
            documentID: noteID,
            status: 'ready',
            progress: 100,
            preserveContent: false,
            resumingTask: false,
            error: '',
        });
        void runtime.annotationOverlayRefresher?.refresh([noteID])
            .catch(error => logMkteroError(error));
    }
    catch (error) {
        if (presentation.created || presentation.model.status !== 'ready') {
            runtime.presenter.update(presentation, {
                status: 'error',
                error: localizeConversionError(error, runtimeTranslate),
                progress: 0,
                preserveContent: false,
                resumingTask: false,
            });
        }
        throw error;
    }
    return runtime.presenter.get(noteID);
}

function createSavedMarkdownActions(noteID, sourceItem) {
    const currentSourceItemID = () => runtime.presenter?.get(noteID)?.model
        ?.sourceItemID
        ?? sourceItem?.id
        ?? null;
    const withSource = callback => (...args) => {
        const sourceItemID = currentSourceItemID();
        if (!sourceItemID) throw new Error('The source PDF is unavailable');
        return callback(sourceItemID, ...args);
    };
    return {
        onOpenCitationGraph: sourceItem
            ? () => openCitationGraph(sourceItem.id)
            : null,
        onReparse: sourceItem
            ? () => requestItemReparse(sourceItem.id, 'saved-note')
            : null,
        onSaveSnapshot: sourceItem
            ? () => saveSnapshotForSavedNote(noteID, sourceItem.id)
            : null,
        onPrint: options => printMarkdownForDocument(noteID, options),
        onSavePDF: options => saveMarkdownPDFForDocument(noteID, options),
        onExportMarkdown: options => exportMarkdownForDocument(noteID, options),
        onExportObsidian: options => exportObsidianForDocument(noteID, options),
        onExportEpub: options => exportEpubForDocument(noteID, options),
        onOpenAnnotationInPDF: withSource((itemID, annotationID) => (
            runAnnotationAction('openInPDF', itemID, annotationID)
        )),
        onOpenSourceInPDF: withSource((itemID, location) => (
            openSourceInPDF(itemID, location)
        )),
        onRenderSourcePeek: withSource((itemID, location, options) => (
            runtime.sourcePeekRenderer?.render(itemID, location, options)
        )),
        onDisposeSourcePeek: () => {
            const sourceItemID = currentSourceItemID();
            if (!sourceItemID) return undefined;
            return runtime.sourcePeekRenderer?.dispose(sourceItemID);
        },
        onCopySourcedMarkdown: withSource((itemID, target) => (
            copySourcedMarkdown(itemID, target)
        )),
        onCopyCode: (code, options) => copyCode(code, options),
        ...readerCopyDeliveryHooks(),
        onTranslateSelection: ({ text, onTextDelta } = {}) => (
            translateSelection(noteID, { text, onTextDelta })
        ),
        onCancelSelectionTranslation: () => cancelSelectionTranslation(noteID),
        shouldAutoTranslateSelection: () => isAutoSelectionTranslationEnabled(),
        onCopySelectionTranslation: text => copyCode(text),
        onChangeAnnotationColor: withSource((itemID, annotationID, color) => (
            runAnnotationAction('changeColor', itemID, annotationID, color)
        )),
        onUpdateAnnotationComment: withSource((itemID, annotationID, comment) => (
            runAnnotationAction('updateComment', itemID, annotationID, comment)
        )),
        onDeleteAnnotation: withSource((itemID, annotationID) => (
            runAnnotationAction('deleteAnnotation', itemID, annotationID)
        )),
        onCreateMarkdownAnnotation: withSource((itemID, draft) => (
            runMarkdownAnnotationAction('create', itemID, draft)
        )),
        onGetSynchronizedAnnotationIDs: annotationID => {
            const sourceItemID = currentSourceItemID();
            if (!sourceItemID) return null;
            return runtime.localAnnotations
                ?.synchronizedAnnotationIDs(sourceItemID, annotationID) ?? null;
        },
        onUpdateMarkdownAnnotation: withSource((itemID, annotationID, changes) => (
            runMarkdownAnnotationAction(
                'update',
                itemID,
                annotationID,
                changes
            )
        )),
        onDeleteMarkdownAnnotation: withSource((itemID, annotationID) => (
            runMarkdownAnnotationAction('delete', itemID, annotationID)
        )),
        onRetryMarkdownAnnotationSynchronization: withSource(
            (itemID, annotationID) => (
                runMarkdownAnnotationAction(
                    'retrySynchronization',
                    itemID,
                    annotationID
                )
            )
        ),
        ...createReferenceServiceActions(
            runtime.referenceImportService,
            { getSourceItemID: currentSourceItemID }
        ),
        zoteroNotes: createTabNotesBridge(currentSourceItemID),
    };
}

// The notes column of one Mktero tab: the current paper's child notes and
// same-library standalone notes, through runtime.zoteroNotes. `getAttachmentID`
// is read on every call because a saved snapshot learns its source PDF after
// it opens.
function createTabNotesBridge(getAttachmentID) {
    const notes = runtime.zoteroNotes;
    if (!notes) return null;
    const attachmentID = () => {
        const id = getAttachmentID();
        if (!id) throw new Error('The source PDF is unavailable');
        return id;
    };
    const logged = action => async (...args) => {
        try {
            return await action(...args);
        }
        catch (error) {
            if (!isExpectedNoteRefusal(error)) logMkteroError(error);
            throw error;
        }
    };
    return {
        async list() {
            const id = getAttachmentID();
            if (!id) {
                return {
                    status: 'unavailable',
                    notes: [],
                    editable: false,
                    canCreateItemNote: false,
                    canCreateStandaloneNote: false,
                    annotationCount: 0,
                };
            }
            return notes.list(id);
        },
        getResearchNote: () => {
            const id = getAttachmentID();
            return id ? notes.getResearchNote(id) : { status: 'unavailable' };
        },
        listResearchNoteExcerpts: logged((noteID, options) => (
            notes.listResearchNoteExcerpts(attachmentID(), noteID, options)
        )),
        openResearchNoteExcerpt: logged((noteID, excerptID, options) => (
            notes.openResearchNoteExcerpt(attachmentID(), noteID, excerptID, options)
        )),
        createResearchNote: logged((options = {}) => notes.createResearchNote(attachmentID(), options)),
        pinResearchNote: logged(noteID => notes.pinResearchNote(attachmentID(), noteID)),
        clearResearchNote: logged(() => notes.clearResearchNote(attachmentID())),
        canHostEditor: context => notes.canHostEditor(context),
        mountEditor: logged((container, options = {}) => notes.mountEditor(container, {
            ...options,
            attachmentID: attachmentID(),
        })),
        openInWindow: logged((options = {}) => notes.openInWindow({
            ...options,
            attachmentID: attachmentID(),
        })),
        createFromAnnotations: logged((options = {}) => (
            notes.createFromAnnotations(attachmentID(), options)
        )),
        showInLibrary: logged(options => notes.showInLibrary(options)),
        moveToTrash: logged(options => notes.moveToTrash(options)),
        // The Zotero annotations behind one annotation of the reader: every
        // page part of a cross-page highlight, or the PDF annotation a local
        // highlight became once it synchronized.
        annotationsForNote: logged(async annotationIDs => {
            const itemID = attachmentID();
            const keys = [];
            for (const annotationID of annotationIDs || []) {
                const id = String(annotationID || '');
                if (isLocalMarkdownAnnotationID(id)) {
                    const parts = runtime.localAnnotations
                        ?.synchronizedAnnotationIDs(itemID, id);
                    if (!parts?.length) {
                        throw noteBridgeError(
                            NOTE_ANNOTATION_NOT_IN_PDF,
                            'The annotation has not reached the PDF yet'
                        );
                    }
                    keys.push(...parts);
                    continue;
                }
                const members = runtime.annotationGroups
                    ? await runtime.annotationGroups.membersOf(itemID, id)
                    : [id];
                keys.push(...(members?.length ? members : [id]));
            }
            return notes.annotationsForNote(itemID, keys);
        }),
        // A Markdown selection placed in the PDF, as the unsaved highlight the
        // Zotero reader sends to a note. Nothing is saved to the PDF.
        selectionForNote: logged(async draft => {
            const itemID = attachmentID();
            const located = await runtime.annotationActions.locateSelection(
                itemID,
                draft
            );
            if (!located?.parts?.length) {
                throw noteBridgeError(
                    NOTE_SELECTION_NOT_LOCATED,
                    'The selection could not be located in the PDF'
                );
            }
            return selectionPartsToNoteAnnotations(located.parts, itemID);
        }),
        observe: listener => notes.observe(listener),
    };
}

function isExpectedNoteRefusal(error) {
    return [
        'MKTERO_NOTE_EDITOR_UNAVAILABLE',
        'MKTERO_NOTE_ANNOTATION_NOT_IN_PDF',
        'MKTERO_NOTE_SELECTION_NOT_LOCATED',
        'MKTERO_NOTE_NO_PARENT_ITEM',
        'MKTERO_PDF_TEXT_NOT_FOUND',
        'MKTERO_PDF_TEXT_AMBIGUOUS',
    ].includes(error?.code);
}

async function saveSnapshotForItem(itemID) {
    const presentation = runtime.presenter?.get(itemID);
    return saveSnapshotForModel(itemID, presentation?.model);
}

async function exportMarkdownForDocument(documentID, options) {
    const presentation = runtime.presenter?.get(documentID);
    return exportMarkdownForModel(presentation?.model, options);
}

async function exportObsidianForDocument(documentID, options) {
    const presentation = runtime.presenter?.get(documentID);
    return exportObsidianForModel(
        presentation?.model,
        options,
        documentID
    );
}

async function exportEpubForDocument(documentID, options) {
    const presentation = runtime.presenter?.get(documentID);
    return exportEpubForModel(presentation?.model, options);
}

async function printMarkdownForDocument(documentID, options) {
    const presentation = runtime.presenter?.get(documentID);
    return printMarkdownForModel(presentation?.model, options);
}

async function saveMarkdownPDFForDocument(documentID, options) {
    const presentation = runtime.presenter?.get(documentID);
    return saveMarkdownPDFForModel(presentation?.model, options);
}

async function readRevisionSnapshot({ itemID, cacheKey, signal, throwOnReadError = false, staged = false }) {
    if (!runtime.revisionStore) return null;
    throwIfRevisionAborted(signal);
    try {
        const saved = await runtime.revisionStore.load(cacheKey);
        throwIfRevisionAborted(signal);
        if (!saved) return null;
        if (staged) return { ...snapshotStoredMarkdownRevision(saved, cacheKey), itemID };
        const entry = await replaceRevisionSession(itemID, saved.base, {
            signal,
        });
        throwIfRevisionAborted(signal);
        return { ...entry.session.snapshot(), itemID };
    }
    catch (error) {
        if (staged && !isInvalidMarkdownRevisionError(error)) throw error;
        if (signal?.aborted || error?.name === 'AbortError' || throwOnReadError) throw error;
        // Unreadable corrections must not block the OCR result. The revision
        // session reports them when the document attaches its corrections.
        if (!isInvalidMarkdownRevisionError(error)) logMkteroError(error);
        return null;
    }
}

async function attachReadingPosition(result) {
    if (!runtime.readingPositions
        || typeof result?.sourceHash !== 'string'
        || typeof result?.cacheKey !== 'string'
        || typeof result?.markdown !== 'string') {
        return result;
    }
    try {
        const record = await runtime.readingPositions.load(
            result.sourceHash,
            result.cacheKey
        );
        if (!record?.anchor) return result;
        return {
            ...result,
            restoreReadingMode: record.readingMode ?? null,
            restoreReadingOffset: resolveMarkdownReadingPosition(
                result.markdown,
                record.anchor
            ),
        };
    }
    catch (error) {
        logMkteroError(error);
        return result;
    }
}

// logReadingActivityState writes the counter's current contents to the diagnostic
// log so a manual test can see whether an action was counted and what the next
// flush would carry. Without it the counters live in a closure and a tester has
// no way to tell "not counted" from "counted but not sent", which is exactly the
// distinction that matters when a flush does not appear on the server.
function logReadingActivityState(action) {
    const counter = runtime.readingActivity;
    if (!counter) {
        debugMktero(`Mktero reading activity: ${action} ignored (no counter)`);
        return;
    }
    let snapshot;
    try {
        snapshot = counter.snapshot();
    }
    catch (error) {
        debugMktero(`Mktero reading activity: ${action} snapshot failed (${error?.message || error})`);
        return;
    }
    const running = runtime.readingActivityReporter ? 'running' : 'stopped';
    debugMktero(`Mktero reading activity: ${action} -> reporter ${running}, ${JSON.stringify(snapshot)}`);
}

// syncReadingActivityReporter starts or stops the daily reading reporter so that
// it runs only while the account is signed in and the hosted converter is the
// selected provider.
//
// Both conditions are re-read on every call, and the conversion-profile observer
// calls this whenever the provider preference changes. Stopping keeps the counter
// object and its unsent totals: a reader who switches to MinerU for one paper and
// back again should not lose the day's earlier counts, and the totals never leave
// the machine while the hosted converter is not selected.
function syncReadingActivityReporter(options) {
    const session = getAccountSession(Zotero);
    const wanted = shouldReportReadingActivity({
        signedIn: isAccountSignedIn(session),
        provider: getConversionProvider(Zotero),
    });
    // The account the held counters belong to. Switching accounts must not carry
    // one reader's totals to another, and the epoch is what the rest of the
    // extension already uses to tell sessions apart.
    const epoch = getAccountSessionEpoch(Zotero) || session.refreshToken || '';
    const accountChanged = runtime.readingActivityEpoch !== epoch;

    if (!wanted) {
        if (runtime.readingActivityReporter) {
            runtime.readingActivityReporter.dispose();
            runtime.readingActivityReporter = null;
        }
        // Switching to a converter that does not report keeps the counter, so a
        // reader who switches back for one paper keeps the day's earlier totals.
        // Signing out is different: the unsent totals now belong to nobody, so
        // they are dropped rather than handed to the next session.
        if (!isAccountSignedIn(session) && runtime.readingActivity) {
            runtime.readingActivity = null;
            runtime.readingActivityEpoch = '';
        }
        return;
    }
    if (accountChanged && runtime.readingActivity) {
        // A different account is signed in. The held totals belong to the
        // previous one and must not be sent under this session.
        runtime.readingActivityReporter?.dispose();
        runtime.readingActivityReporter = null;
        runtime.readingActivity = null;
    }
    runtime.readingActivityEpoch = epoch;
    if (runtime.readingActivityReporter) {
        debugMktero('Mktero reading activity: reporter already running');
        return;
    }
    runtime.readingActivity ||= createReadingActivityCounter();
    runtime.readingActivityReporter = startReadingActivityReporter(Zotero, {
        counter: runtime.readingActivity,
        ...options,
    });
    debugMktero('Mktero reading activity: reporter started');
}

// Reading-activity recording.
//
// These helpers never throw and never block the caller. Every one of them is a
// counter increment on an object that may be null (no signed-in account at
// startup, or after the preference pane has not registered yet), so a missing
// counter simply means the sample is skipped rather than the reader failing.
function recordReaderOpened(itemID) {
    try {
        runtime.readingActivity?.opened({ itemID });
        logReadingActivityState('opened');
    }
    catch (error) {
        logMkteroError(error);
    }
}

function recordReadingProgress(itemID, anchor, markdown) {
    try {
        const counter = runtime.readingActivity;
        if (!counter || !anchor || !(anchor.offset > 0)) return;
        // A non-zero offset is the whole signal for "opened and read at least a
        // little". It is reported before the ratio check so a very short document
        // with a small offset still counts as scrolled.
        counter.scrolled({ itemID });
        const length = typeof markdown === 'string' ? markdown.length : 0;
        if (length > 0 && anchor.offset / length >= READING_ACTIVITY_DEEP_READ_RATIO) {
            counter.deepRead({ itemID });
        }
    }
    catch (error) {
        logMkteroError(error);
    }
}

function recordAnnotationCreated() {
    try {
        runtime.readingActivity?.annotationCreated();
        logReadingActivityState('annotation');
    }
    catch (error) {
        logMkteroError(error);
    }
}

function beginResearchNoteUsage() {
    const reporter = runtime.readingActivityReporter;
    const counter = runtime.readingActivity;
    if (!reporter || !counter) return null;
    return () => {
        if (runtime.readingActivityReporter !== reporter) return;
        counter.researchNoteUsed();
    };
}

function recordExportCompleted() {
    try {
        runtime.readingActivity?.exported();
        logReadingActivityState('export');
    }
    catch (error) {
        logMkteroError(error);
    }
}

function recordTranslationStarted() {
    try {
        runtime.readingActivity?.translated();
    }
    catch (error) {
        logMkteroError(error);
    }
}

function saveReadingPosition(itemID, anchor, { readingMode, positionChanged = true } = {}) {
    const model = runtime.presenter?.get(itemID)?.model;
    // Reading activity is counted before the cache-key guard below: a document
    // whose position cannot be persisted is still being read, and dropping the
    // signal because of a storage detail would undercount the thing this exists
    // to measure.
    if (positionChanged) recordReadingProgress(itemID, anchor, model?.markdown);
    if (!runtime.readingPositions
        || typeof model?.sourceHash !== 'string'
        || typeof model?.cacheKey !== 'string') {
        return;
    }
    return runtime.readingPositions.save(model.sourceHash, {
        cacheKey: model.cacheKey,
        anchor,
        readingMode,
    });
}

function revisionBase(itemID, result) {
    return {
        itemID,
        cacheKey: result.cacheKey,
        markdown: result.markdown,
        sourceMap: result.sourceMap || [],
        figureMap: result.figureMap || null,
        assets: result.assets || [],
        assetBasePath: result.assetBasePath || '',
        extractedPages: result.extractedPages,
        totalPages: result.totalPages,
        ...(result.documentStructure ? { documentStructure: result.documentStructure } : {}),
    };
}

async function attachRevisionSession(itemID, result, signal) {
    if (!runtime.revisionStore || !result?.cacheKey) {
        await closeRevisionSession(itemID);
        return {
            ...result,
            editableBlocks: [],
            correctedBlockIDs: [],
            correctionCount: 0,
            hasCorrections: false,
            correctionMode: false,
        };
    }
    throwIfRevisionAborted(signal);
    let entry = runtime.revisionSessions?.get(itemID);
    if (!entry || entry.cacheKey !== result.cacheKey) {
        try {
            entry = await replaceRevisionSession(itemID, revisionBase(itemID, result), { signal });
        }
        catch (error) {
            if (signal?.aborted || error?.name === 'AbortError') throw error;
            // A read failure can be temporary, so the saved corrections stay
            // on disk and this tab opens without correction editing.
            logMkteroError(error);
            return {
                ...result,
                editableBlocks: [],
                correctedBlockIDs: [],
                correctionCount: 0,
                hasCorrections: false,
                correctionMode: false,
                warnings: uniqueWarnings([
                    ...(result.warnings || []),
                    MARKDOWN_REVISION_WARNINGS.unavailable,
                ]),
            };
        }
    }
    throwIfRevisionAborted(signal);
    entry.baseWarnings = [...(result.warnings || [])];
    return {
        ...result,
        ...entry.session.snapshot(),
        itemID,
        correctionMode: false,
        ...(entry.session.hasUnreadableStoredRevision?.() ? {
            warnings: uniqueWarnings([
                ...(result.warnings || []),
                MARKDOWN_REVISION_WARNINGS.discarded,
            ]),
        } : {}),
    };
}

async function replaceRevisionSession(itemID, baseDocument, { signal } = {}) {
    const registry = runtime.revisionSessions;
    const store = runtime.revisionStore;
    if (!registry || !store) {
        throw new Error('Markdown corrections are unavailable');
    }
    return registry.open(itemID, baseDocument, {
        signal,
        store,
        onError: error => logMkteroError(error),
    });
}

async function closeRevisionSession(itemID) {
    await runtime.revisionSessions?.close(itemID);
}

function destroyAllRevisionSessions() {
    const sessions = runtime.revisionSessions;
    return Promise.resolve(sessions?.destroyAll())
        .catch(error => logMkteroError(error));
}

function setCorrectionMode(itemID, enabled) {
    const presentation = runtime.presenter?.get(itemID);
    if (!presentation || presentation.model.status !== 'ready') return false;
    if (enabled) {
        presentation.view.stopViewportTranslation?.();
        abortDocumentTranslations(itemID);
    }
    runtime.presenter.update(presentation, {
        correctionMode: Boolean(enabled),
        ...(enabled ? { translationView: 'original', restoreReadingMode: null } : {}),
    });
    return true;
}

function setTranslationView(documentID, view) {
    const presentation = runtime.presenter?.get(documentID);
    const translationAvailable = ['ready', 'partial'].includes(
        presentation?.model.translationStatus
    ) || (
        presentation?.model.translationStatus === 'loading'
        && Array.isArray(presentation.model.translationBlocks)
        && presentation.model.translationBlocks.length > 0
    );
    if (!presentation
        || presentation.model.status !== 'ready'
        || presentation.model.renderMode === 'html'
        || !hasCurrentTranslationProfile(presentation.model)
        || !translationAvailable) {
        return false;
    }
    const normalized = ['original', 'translated', 'compare'].includes(view)
        ? view
        : 'original';
    if (normalized === 'original') presentation.view.stopViewportTranslation?.();
    if (presentation.model.translationStatus === 'loading' && presentation.translationLanguageSelection) {
        presentation.translationLanguageSelection.view = normalized;
    }
    runtime.presenter.update(presentation, {
        translationView: normalized,
        restoreReadingMode: null,
        ...(normalized !== 'original' ? { correctionMode: false } : {}),
    });
    return true;
}

async function translateDocument(documentID, {
    scope,
    priorityOffset: viewportOffset,
    isCurrent,
    onViewportStart,
    alignmentBlockID,
    retryBlockIDs = null,
    forceRetranslate = false,
    targetLanguage: selectedTargetLanguage,
    translationView: completedTranslationView,
} = {}) {
    // A stale block-upgrade request must never start a document translation.
    if (alignmentBlockID !== undefined) {
        const error = new Error('Per-block alignment upgrades are unavailable');
        error.code = 'AI_INVALID_REQUEST';
        throw error;
    }
    const presentation = runtime.presenter?.get(documentID);
    const service = runtime.translationService;
    if (!presentation
        || presentation.model.status !== 'ready'
        || presentation.model.renderMode === 'html'
        || typeof service?.translateDocument !== 'function') {
        const error = new Error('AI translation is unavailable');
        error.code = 'AI_CONFIGURATION_ERROR';
        throw error;
    }
    const requests = runtime.translationRequests;
    if (!requests) {
        const error = new Error('AI translation is unavailable');
        error.code = 'AI_CONFIGURATION_ERROR';
        throw error;
    }
    const viewport = scope?.type === 'viewport';
    const { cacheKey, markdown } = presentation.model;
    if (!viewport) {
        const stopping = presentation.view.stopViewportTranslation?.();
        if (stopping) await stopping;
        if (runtime.presenter?.get(documentID) !== presentation || presentation.closed
            || presentation.model.cacheKey !== cacheKey || presentation.model.markdown !== markdown) return false;
    }
    if (presentation.model.translationStatus === 'loading') return false;
    const previousTranslation = currentTranslationResult(
        presentation.model
    );
    const configuredTargetLanguage = getAISettings(Zotero).targetLanguage;
    const targetLanguage = selectedTargetLanguage === undefined
        ? previousTranslation?.targetLanguage || configuredTargetLanguage
        : String(selectedTargetLanguage || '').trim();
    if (!isSupportedAITargetLanguage(targetLanguage)) {
        const error = new Error('AI translation target language is unavailable');
        error.code = 'AI_CONFIGURATION_ERROR';
        throw error;
    }
    if (scope !== undefined) {
        validateTranslationScope(scope, cacheKey, markdown);
        const model = presentation.model;
        if (retryBlockIDs !== null || (model.translationOutdatedLanguages?.includes(targetLanguage)
            && previousTranslation?.targetLanguage !== targetLanguage
            && !model.translationCachedLanguages?.includes(targetLanguage)
            && !model.translationPartialLanguages?.includes(targetLanguage))) {
            throw Object.assign(new Error('Invalid translation scope'), { code: 'AI_INVALID_REQUEST' });
        }
    }
    const priorityOffset = viewport ? viewportOffset : presentation.view?.translationSourceOffset?.();
    const translationRequest = { view: completedTranslationView || (!previousTranslation ? 'compare' : undefined) };
    let lastSnapshot = null;
    presentation.translationLanguageSelection = translationRequest;
    const ownsDocument = () => runtime.presenter?.get(documentID) === presentation
        && !presentation.closed && presentation.translationLanguageSelection === translationRequest
        && presentation.model.cacheKey === cacheKey && presentation.model.markdown === markdown;
    const ownsRequest = () => ownsDocument()
        && presentation.model.translationRequestedTargetLanguage === targetLanguage;
    // The follow switch already recorded the reader's explicit action.
    if (!viewport) recordTranslationStarted();
    const loadingTranslation = createTranslationLoadingChanges({
        model: presentation.model,
        previousTranslation,
        targetLanguage,
        retryBlockIDs,
        forceRetranslate,
    });
    runtime.presenter.update(presentation, {
        correctionMode: false,
        restoreReadingMode: null,
        ...(previousTranslation ? {} : { translationView: 'original' }),
        translationStatus: 'loading',
        ...loadingTranslation,
        translationScopeCompleted: 0,
        translationScopeTotal: 0,
        translationStage: 'preparing',
        translationTargetLanguage: previousTranslation?.targetLanguage
            || '',
        translationConfiguredTargetLanguage: configuredTargetLanguage,
        translationRequestedTargetLanguage: targetLanguage,
        translationHintTargetLanguage: '',
        translationError: '',
    });
    try {
        const result = await requests.run(
            documentID,
            'document',
            signal => service.translateDocument({
                documentKey: String(cacheKey || ''),
                markdown,
                scope,
                chromeRanges: presentation.model.chromeRanges,
                figureMap: presentation.model.figureMap,
                signal,
                targetLanguage,
                retryBlockIDs,
                existingTranslation: previousTranslation,
                forceRetranslate,
                priorityOffset,
                isCurrent: viewport ? () => ownsRequest() && isCurrent?.() : undefined,
                onViewportStart,
                // A different main window can gain focus and close mid-request.
                timers: createWindowTimers(() => presentation.owner.document.defaultView),
                onSnapshot: snapshot => {
                    if (signal.aborted || !ownsRequest() || !hasCurrentTranslationProfile(snapshot)
                        || snapshot.documentKey !== String(cacheKey) || snapshot.sourceMarkdown !== markdown
                        || snapshot.targetLanguage !== targetLanguage) return;
                    const model = presentation.model;
                    lastSnapshot = snapshot;
                    runtime.presenter.update(presentation, {
                        ...documentTranslationChanges(snapshot, {
                            translationView: translationRequest.view || model.translationView,
                            configuredTargetLanguage: model.translationConfiguredTargetLanguage,
                        }),
                        translationStatus: 'loading',
                        translationStage: 'translating',
                        translationRequestedTargetLanguage: targetLanguage,
                        translationScopeCompleted: model.translationScopeCompleted,
                        translationScopeTotal: model.translationScopeTotal,
                        translationProgress: model.translationProgress,
                    });
                },
                onCheckpoint: state => {
                    if (signal.aborted || !ownsRequest() || !lastSnapshot) return;
                    lastSnapshot = { ...lastSnapshot, ...state };
                    const warning = translationResultWarning(lastSnapshot);
                    if (warning !== presentation.model.translationError) {
                        runtime.presenter.update(presentation, { translationError: warning });
                    }
                },
                onProgress: ({ completed, total, stage, scopeCompleted, scopeTotal }) => {
                    if (signal.aborted || !ownsRequest()) return;
                    runtime.presenter.update(presentation, {
                        ...(stage ? { translationStage: stage } : {}),
                        ...(total !== undefined ? {
                            translationScopeCompleted: scopeCompleted || 0,
                            translationScopeTotal: scopeTotal || 0,
                            translationProgress: scopeTotal
                                ? Math.round(scopeCompleted / scopeTotal * 100)
                                : total ? Math.round(completed / total * 100) : 100,
                            translationCompletedBlocks: completed,
                            translationTotalBlocks: total,
                        } : {}),
                    });
                },
            })
        );
        if (!hasCurrentTranslationProfile(result)) {
            throw new Error('The document translation profile is unavailable');
        }
        if (!ownsRequest()) return result;
        if (canPublishTranslation(result)) {
            publishCompletedTranslation(presentation, documentID, result, ownsDocument);
        }
        const preservePrevious = result.partial && (
            !scope && previousTranslation?.status === 'ready'
            || scope && !result.completedBlocks && previousTranslation?.completedBlocks > 0
        );
        const languageState = cachedLanguageStateAfterTranslation(
            presentation.model,
            result
        );
        if (preservePrevious) {
            runtime.presenter.update(presentation, {
                ...restoreTranslationResult({ ...previousTranslation, view: presentation.model.translationView }, {
                    error: targetLanguage === previousTranslation.targetLanguage
                        ? runtimeTranslate('ai.retryKeptPrevious', { count: result.failedBlocks.length })
                        : runtimeTranslate('ai.documentTranslationPartial', { failed: result.failedBlocks.length }),
                }),
                translationHintTargetLanguage: targetLanguage,
                ...languageState,
            });
            return result;
        }
        const { translationScopeCompleted, translationScopeTotal } = presentation.model;
        const sectionComplete = scope?.type === 'section' && translationScopeTotal > 0
            && translationScopeCompleted === translationScopeTotal;
        runtime.presenter.update(presentation, documentTranslationChanges(
            result,
            {
                translationView: viewport && !result.completedBlocks ? 'original'
                    : translationRequest.view || presentation.model.translationView || 'original',
                configuredTargetLanguage:
                    presentation.model.translationConfiguredTargetLanguage,
                ...languageState,
            }
        ));
        // Restoring a cached or cancelled translation can also produce a ready view.
        // Only a finished manual request should announce completion.
        if (!viewport && !result.cacheHit && !presentation.model.translationError
            && (!result.partial || sectionComplete)) {
            presentation.view.showTranslationCompletion?.();
        }
        return result;
    }
    catch (error) {
        if (ownsRequest() && lastSnapshot) {
            const model = presentation.model;
            const changes = documentTranslationChanges(lastSnapshot, {
                translationView: model.translationView,
                configuredTargetLanguage: model.translationConfiguredTargetLanguage,
                ...cachedLanguageStateAfterTranslation(model, lastSnapshot),
            });
            if (error?.name !== 'AbortError') changes.translationError = localizeTranslationError(error);
            runtime.presenter.update(presentation, changes);
        }
        else if (ownsRequest()) {
            const {
                translationConfiguredTargetLanguage,
                translationCachedLanguages,
                translationPartialLanguages,
                translationOutdatedLanguages,
            } = presentation.model;
            const cancelled = error?.name === 'AbortError';
            runtime.presenter.update(presentation, {
                ...(previousTranslation
                    ? restoreTranslationResult({ ...previousTranslation, view: presentation.model.translationView }, {
                        error: cancelled
                            ? previousTranslation.error
                            : localizeTranslationError(error),
                    })
                    : {
                        ...createEmptyTranslationState(),
                        translationConfiguredTargetLanguage,
                        translationCachedLanguages,
                        translationPartialLanguages,
                        translationOutdatedLanguages,
                        translationError: cancelled
                            ? ''
                            : localizeTranslationError(error),
                    }),
                translationHintTargetLanguage: targetLanguage,
            });
        }
        if (error?.name !== 'AbortError') logMkteroError(error);
        throw error;
    }
}

function canPublishTranslation(result) {
    return !result.partial && !result.attemptFailures?.length;
}

function publishCompletedTranslation(presentation, documentID, result, ownsDocument) {
    const { targetLanguage } = result;
    const publication = publishDocumentTranslation(
        presentation.model.sourceItemID ?? presentation.model.itemID ?? documentID,
        presentation.model, [result], { replace: !result.cacheHit, isCurrent: ownsDocument }
    );
    const publications = presentation.translationAttachmentPublications ||= new Map();
    publications.set(targetLanguage, publication);
    void publication.catch(() => {
        logMkteroError(new Error('Zotero translation attachment could not be updated'));
        if (!ownsDocument() || !runtime.translationAttachments?.syncEnabled()) return;
        runtime.presenter.update(presentation, {
            translationError: runtimeTranslate('ai.translationAttachmentUpdateFailed'),
        });
    }).finally(() => {
        if (publications.get(targetLanguage) === publication) publications.delete(targetLanguage);
    });
}

async function translateSelection(documentID, {
    text,
    targetLanguage: requestedTargetLanguage,
    onTextDelta,
} = {}) {
    const presentation = runtime.presenter?.get(documentID);
    const service = runtime.translationService;
    if (!presentation
        || presentation.model.status !== 'ready'
        || presentation.model.renderMode === 'html'
        || typeof service?.translateSelection !== 'function') {
        const error = new Error('AI selection translation is unavailable');
        error.code = 'AI_CONFIGURATION_ERROR';
        throw error;
    }
    const requests = runtime.translationRequests;
    if (!requests) {
        const error = new Error('AI selection translation is unavailable');
        error.code = 'AI_CONFIGURATION_ERROR';
        throw error;
    }
    const configuredTargetLanguage = getAISettings(Zotero).targetLanguage;
    const targetLanguage = requestedTargetLanguage === undefined
        ? configuredTargetLanguage
        : String(requestedTargetLanguage || '').trim();
    if (!isSupportedAITargetLanguage(targetLanguage)) {
        const error = new Error(
            'AI selection translation target language is unavailable'
        );
        error.code = 'AI_CONFIGURATION_ERROR';
        throw error;
    }
    return requests.run(
        documentID,
        'selection',
        signal => service.translateSelection({
            text,
            signal,
            targetLanguage,
            onTextDelta,
        })
    );
}

function cancelDocumentTranslation(documentID) {
    return runtime.translationRequests?.cancelBlock(documentID, 'document')
        || false;
}

function cancelSelectionTranslation(documentID) {
    return runtime.translationRequests?.cancelBlock(documentID, 'selection')
        || false;
}

function isAutoSelectionTranslationEnabled() {
    const settings = getAISettings(Zotero);
    return settings.enabled === true
        && settings.autoTranslateSelection === true;
}

function abortDocumentTranslations(documentID) {
    runtime.translationRequests?.cancelDocument(documentID);
}

function abortAllTranslations() {
    runtime.translationRequests?.abortAll();
}

function commitCorrection(itemID, correction) {
    return updateRevisionSession(
        itemID,
        (session, annotationRanges) => {
            const {
                annotationRanges: mappedAnnotationRanges = [],
                ...revisionCorrection
            } = correction || {};
            return session.commit({
                ...revisionCorrection,
                annotationRanges,
                mappedAnnotationRanges,
            });
        }
    ).then(({ snapshot, translation }) => {
        const canRetranslate = getAISettings(Zotero).enabled === true
            && String(correction?.replacementMarkdown || '').trim()
            && translation?.pendingBlockIDs?.length;
        return {
            ...snapshot,
            ...(canRetranslate ? {
                translationRefresh: {
                    blockIDs: [...translation.pendingBlockIDs],
                    targetLanguage: translation.targetLanguage,
                    translationView: translation.view,
                },
            } : {}),
        };
    });
}

function restoreCorrection(itemID, blockID) {
    return updateRevisionSession(
        itemID,
        (session, annotationRanges) => session.restore(
            blockID,
            { annotationRanges }
        )
    ).then(result => result.snapshot);
}

function restoreAllCorrections(itemID) {
    return updateRevisionSession(
        itemID,
        (session, annotationRanges) => session.restoreAll({ annotationRanges }),
        { recoverCachedTranslation: true },
    ).then(result => result.snapshot);
}

async function updateRevisionSession(itemID, mutate, {
    recoverCachedTranslation = false,
} = {}) {
    const entry = runtime.revisionSessions?.get(itemID);
    const presentation = runtime.presenter?.get(itemID);
    if (!entry || !presentation) {
        throw new Error('The Markdown correction session is unavailable');
    }
    const stopping = presentation.view.stopViewportTranslation?.();
    if (stopping) await stopping;
    const previousTranslation = currentTranslationResult(presentation.model);
    const annotationRanges = collectMatchedAnnotationRanges(
        presentation.model.annotationOverlay
    );
    const revisionResult = await mutate(entry.session, annotationRanges);
    const {
        annotationRangeMappings = [],
        ...snapshot
    } = revisionResult;
    if (annotationRangeMappings.length) {
        await runtime.localAnnotations?.remapRanges?.(
            itemID,
            annotationRangeMappings,
            snapshot.markdown,
            { sourceMap: snapshot.sourceMap }
        );
    }
    abortDocumentTranslations(itemID);
    const translationState = await resolveTranslationAfterRevision(snapshot, {
        previousTranslation,
        recoverCachedTranslation,
    });
    if (runtime.revisionSessions?.get(itemID) !== entry
        || runtime.presenter?.get(itemID) !== presentation) {
        return { snapshot, translation: null };
    }
    const recoveredTranslationChanges = translationState.recoveredSnapshot ? {
        ...translationState.recoveredSnapshot,
        translationView: translationState.view,
    } : null;
    entry.annotationSequence = (entry.annotationSequence || 0) + 1;
    const annotationSequence = entry.annotationSequence;
    const languageState = translationState.reconciled
        ? cachedLanguageStateAfterTranslation(
            presentation.model,
            translationState.reconciled
        ) : null;
    runtime.presenter.update(presentation, {
        ...snapshot,
        itemID,
        annotationOverlay: createEmptyAnnotationOverlay(),
        warnings: uniqueWarnings(entry.baseWarnings),
        ...(translationState.reconciled ? documentTranslationChanges(
            translationState.reconciled,
            {
                translationView: translationState.view,
                configuredTargetLanguage:
                    presentation.model.translationConfiguredTargetLanguage,
                ...languageState,
            }
        ) : {
            ...createEmptyTranslationState(),
            translationConfiguredTargetLanguage:
                presentation.model.translationConfiguredTargetLanguage,
            translationOutdatedLanguages: snapshot.cacheKey === presentation.model.cacheKey
                ? presentation.model.translationOutdatedLanguages
                : [],
            ...recoveredTranslationChanges,
        }),
    });
    let annotationResult;
    try {
        annotationResult = await runtime.service.resolveAnnotations(
            itemID,
            snapshot.markdown,
            {
                sourceMap: snapshot.sourceMap,
                figureMap: snapshot.figureMap,
                sourceHash: snapshot.sourceHash || presentation.model.sourceHash,
            }
        );
    }
    catch (error) {
        logMkteroError(error);
        return {
            snapshot,
            translation: translationState.result,
        };
    }
    if (entry.annotationSequence !== annotationSequence
        || runtime.revisionSessions?.get(itemID) !== entry
        || runtime.presenter?.get(itemID) !== presentation) {
        return { snapshot, translation: null };
    }
    runtime.presenter.update(presentation, {
        annotationOverlay: annotationResult.annotationOverlay
            || createEmptyAnnotationOverlay(),
        warnings: uniqueWarnings([
            ...entry.baseWarnings,
            ...(annotationResult.warnings || []),
        ]),
    });
    return {
        snapshot,
        translation: translationState.result,
    };
}

async function resolveTranslationAfterRevision(snapshot, {
    previousTranslation,
    recoverCachedTranslation,
}) {
    let reconciled = null;
    if (previousTranslation && snapshot.markdown.trim()) {
        try {
            reconciled = await runtime.translationService
                ?.reconcileDocumentTranslation?.({
                    documentKey: String(snapshot.cacheKey || ''),
                    markdown: snapshot.markdown,
                    chromeRanges: snapshot.chromeRanges,
                    figureMap: snapshot.figureMap,
                    existingTranslation: previousTranslation,
                    targetLanguage: previousTranslation.targetLanguage,
                }) || null;
        }
        catch (error) {
            logMkteroError(error);
        }
    }
    if (!hasCurrentTranslationProfile(reconciled)) reconciled = null;
    let recoveredSnapshot = null;
    if (!reconciled
        && recoverCachedTranslation
        && snapshot.markdown.trim()) {
        try {
            recoveredSnapshot = await attachCachedDocumentTranslation(snapshot);
        }
        catch (error) {
            logMkteroError(error);
        }
    }
    const recovered = currentTranslationResult(recoveredSnapshot);
    const active = reconciled || recovered;
    const view = previousTranslation?.view || recovered?.view || 'original';
    return {
        reconciled,
        recoveredSnapshot,
        result: active ? { ...active, view } : null,
        view,
    };
}

function handleLocalCacheCleared() {
    resetOpenDocumentTranslations();
    // Preferences clears a separate cache instance, so the column index
    // does not see that instance's store-change event.
    void runtime.readiness?.clear();
}

function resetOpenDocumentTranslations() {
    abortAllTranslations();
    for (const presentation of runtime.presenter?.list?.() || []) {
        if (presentation.model.status !== 'ready') continue;
        presentation.view.stopViewportTranslation?.();
        runtime.presenter.update(presentation, createEmptyTranslationState());
    }
}

function mineruOptionsCallback(itemID) {
    return getConversionProvider(Zotero) === CONVERSION_PROVIDER_MINERU
        ? () => loadMinerUOptions(itemID) : null;
}

function selectionChanged() {
    return Object.assign(new Error('The PDF or MinerU settings changed'), { code: 'MINERU_SELECTION_CHANGED' });
}

function sameMinerURequest(parserProfile, options) {
    const profile = directMinerUProfile(options);
    return parserProfile === profile.cacheProfile
        || (profile.historical && previousMinerUProfiles(profile.cacheProfile).includes(parserProfile));
}

function currentParseLabel(model, effective) {
    if (model.status !== 'ready') return runtimeTranslate('mineruOptions.unknown');
    if (model.provider === 'llm-for-zotero') return runtimeTranslate('mineruOptions.imported');
    if (model.provider === 'mistral') return runtimeTranslate('preferences.conversion.provider.mistral');
    if (!validParserProfile(model.parserProfile)) return runtimeTranslate('mineruOptions.unknown');
    let profile;
    try { profile = JSON.parse(model.parserProfile); }
    catch { return runtimeTranslate('mineruOptions.unknown'); }
    if (profile?.ocrMode) {
        return runtimeTranslate('mineruOptions.localSummary', {
            mode: runtimeTranslate('mineruOptions.mode.' + profile.ocrMode),
        });
    }
    if (!profile?.batch && !sameMinerURequest(model.parserProfile, effective)) {
        return runtimeTranslate('mineruOptions.unknown');
    }
    return runtimeTranslate('mineruOptions.cloudSummary', {
        model: runtimeTranslate('preferences.conversion.mineruCloudModel.' + (profile.batch?.model_version ?? 'vlm')),
        language: runtimeTranslate('mineruOptions.language.' + (profile.batch?.language ?? 'ch')),
        ocr: runtimeTranslate(profile.file?.is_ocr === false ? 'mineruOptions.disabled' : 'mineruOptions.enabled'),
    });
}

async function loadMinerUOptions(itemID) {
    const presentation = runtime.presenter?.get(itemID);
    if (!presentation || presentation.model.renderMode === 'html' || !mineruOptionsCallback(itemID)) return null;
    const { model } = presentation;
    const defaults = getMinerUDefaults(Zotero);
    const { endpoint } = defaults;
    const local = endpoint === MINERU_ENDPOINT_LOCAL;
    const serviceLabel = local ? normalizeMinerULocalApiBase(getMinerULocalApiBase(Zotero))
        : runtimeTranslate('preferences.conversion.mineruEndpoint.cloud');
    const item = await Zotero.Items.getAsync(itemID);
    if (!item?.isPDFAttachment?.()) throw selectionChanged();
    const fileStamp = importedPDFStamp(item);
    const sourceHash = await readPDFHash(item);
    if (fileStamp !== importedPDFStamp(item) || (model.sourceHash && model.sourceHash !== sourceHash)) {
        throw selectionChanged();
    }
    const id = Object.freeze({ libraryID: item.libraryID, attachmentKey: item.key, sourceHash });
    const expectedImport = await runtime.importIndex.get(id);
    const selected = runtime.importIndex.captureDirect(endpoint)(id);
    const effective = selected ?? defaults;
    const initialKey = model.cacheKey;
    const requiresSwitch = model.status === 'ready' && !expectedImport
        && !sameMinerURequest(model.parserProfile, effective);
    const assertTarget = () => {
        if (presentation.closed || runtime.presenter?.get(itemID) !== presentation
            || getConversionProvider(Zotero) !== CONVERSION_PROVIDER_MINERU || endpoint !== getMinerUEndpoint(Zotero)
            || (local && serviceLabel !== normalizeMinerULocalApiBase(getMinerULocalApiBase(Zotero)))
            || item.libraryID !== id.libraryID || item.key !== id.attachmentKey) throw selectionChanged();
    };
    const assertSettings = () => {
        assertTarget();
        if (isItemPreparing(itemID) || model.translationStatus === 'loading') {
            throw Object.assign(new Error('PDF is busy'), { code: 'MINERU_SWITCH_BUSY' });
        }
        if (initialKey !== model.cacheKey
            || JSON.stringify(defaults) !== JSON.stringify(getMinerUDefaults(Zotero))
            || JSON.stringify(selected) !== JSON.stringify(runtime.importIndex.captureDirect(endpoint)(id))) {
            throw selectionChanged();
        }
    };
    const verify = async () => {
        assertSettings();
        const stamp = await verifyMinerUPDF(item, id, fileStamp);
        const imported = await runtime.importIndex.get(id);
        if (JSON.stringify(imported) !== JSON.stringify(expectedImport)) throw selectionChanged();
        assertSettings();
        return stamp;
    };
    assertTarget();
    return {
        state: {
            endpoint, defaults, selected, serviceLabel, hasImport: Boolean(expectedImport), requiresSwitch,
            currentLabel: currentParseLabel(model, effective),
        },
        async confirmReparse() {
            await verify();
            return { id, options: effective, hasImport: Boolean(expectedImport) };
        },
        async apply(draft) {
            const options = directMinerUProfile(draft.followDefault ? defaults : draft.options).options;
            if (endpoint !== options.endpoint) throw selectionChanged();
            const stamp = await verify();
            if (expectedImport && !confirmLocalImportReparse()) return;
            if (await presentation.view?.flushPendingCorrection?.() === false) return;
            assertSettings();
            const change = Object.freeze({
                id, options, expected: selected, expectedImport, followDefault: draft.followDefault,
                presentation, assertTarget, item, stamp,
            });
            await applyMinerUOptions(itemID, change);
        },
    };
}

async function verifyMinerUPDF(item, id, previousStamp) {
    const stamp = importedPDFStamp(item);
    if (stamp !== null && stamp === previousStamp) return stamp;
    if (await readPDFHash(item) !== id.sourceHash || stamp !== importedPDFStamp(item)) throw selectionChanged();
    return stamp;
}

async function commitMinerUChoice(change, signal) {
    const { id, item, options, expected, expectedImport, assertTarget } = change;
    const stamp = await verifyMinerUPDF(item, id, change.stamp);
    try {
        await runtime.importIndex.commitDirect(id, {
            endpoint: options.endpoint,
            next: change.followDefault ? null : options,
            expected, expectedImport, signal,
            assertCurrent() {
                assertTarget();
                if (stamp !== importedPDFStamp(item)) throw selectionChanged();
            },
        });
    }
    catch (error) {
        if (isCancellation(error) || error.code === 'MINERU_SELECTION_CHANGED') throw error;
        throw Object.assign(new Error('Could not save the per-PDF choice'), { code: 'MINERU_SELECTION_SAVE_FAILED' });
    }
}

async function applyMinerUOptions(itemID, change) {
    const { presentation } = change;
    const previous = snapshotReadyResult(presentation.model);
    let unsubscribe;
    try {
        if (isItemPreparing(itemID)) throw Object.assign(new Error('PDF is busy'), { code: 'MINERU_SWITCH_BUSY' });
        if (previous && !change.expectedImport && sameMinerURequest(previous.parserProfile, change.options)) {
            await commitMinerUChoice(change);
            refreshMarkdownReadinessColumn(Zotero);
            return;
        }
        const { run } = runtime.conversionRuns.begin({
            itemID, owner: 'tab', operation: 'switch-mineru', mineruChange: change,
        });
        markConversionActivity(itemID);
        runtime.presenter.update(presentation, createConversionLoadingChanges(previous, runtimeTranslate));
        unsubscribe = subscribeTabConversion(presentation, itemID, { batchOwned: false });
        await run.promise;
    }
    catch (error) {
        if (presentation.closed || runtime.presenter?.get(itemID) !== presentation) return;
        if (!previous) {
            publishConversionFailure(presentation, itemID, error, null);
            return;
        }
        const restored = createConversionReadyChanges(previous);
        if (!isCancellation(error)) restored.warnings = [...(previous.warnings || []), userFacingError(error)];
        runtime.presenter.update(presentation, restored);
    }
    finally {
        unsubscribe?.();
        clearConversionActivity(itemID);
    }
}

async function prepareMinerUCandidate(itemID, result, signal) {
    const session = await openMarkdownRevisionSession({
        baseDocument: revisionBase(itemID, result), store: runtime.revisionStore, onError: logMkteroError,
    });
    try {
        throwIfRevisionAborted(signal);
        const warnings = [...(result.warnings || [])];
        if (session.hasUnreadableStoredRevision()) warnings.push(MARKDOWN_REVISION_WARNINGS.discarded);
        const entry = { cacheKey: result.cacheKey, session, baseWarnings: result.warnings || [] };
        const document = { ...result, ...session.snapshot(), itemID, correctionMode: false, warnings };
        const positioned = await attachReadingPosition(document);
        let publishTranslations;
        const ready = await attachCachedDocumentTranslation(positioned, signal, {
            deferPublish(publish) { publishTranslations = publish; },
        });
        throwIfRevisionAborted(signal);
        const changes = createConversionReadyChanges(localizeConversionResult(ready, runtimeTranslate));
        return { entry, changes, publishTranslations };
    }
    catch (error) {
        await session.destroy();
        throw error;
    }
}

async function publishMinerUSwitch(itemID, result, change, signal) {
    const { presentation } = change;
    throwIfRevisionAborted(signal);
    change.assertTarget();
    if (result.sourceHash !== change.id.sourceHash || !sameMinerURequest(result.parserProfile, change.options)) {
        throw selectionChanged();
    }
    const candidate = await prepareMinerUCandidate(itemID, result, signal);
    let adopted = false;
    try {
        await commitMinerUChoice(change, signal);
        if (presentation.closed || signal.aborted || runtime.presenter?.get(itemID) !== presentation) return;
        runtime.revisionSessions.adopt(itemID, candidate.entry);
        adopted = true;
        runtime.presenter.update(presentation, candidate.changes);
        refreshPublishedAnnotations(itemID);
        void rememberMarkdownReadiness(itemID, result);
        void candidate.publishTranslations?.();
        void loadSyncedDocumentTranslations(presentation, itemID, signal).catch(logMkteroError);
    }
    catch (error) {
        if (!adopted) throw error;
        // The choice is durable. Even if the view fails again, keep the new editor.
        logMkteroError(error);
        try {
            runtime.presenter?.update(presentation, candidate.changes);
        }
        catch (renderError) {
            logMkteroError(renderError);
        }
    }
    finally {
        if (!adopted) await candidate.entry.session.destroy();
    }
}

async function requestItemReparse(itemID, entryPoint, check) {
    const presentation = runtime.presenter?.get(itemID);
    const cacheKey = presentation?.model.cacheKey;
    const stopping = presentation?.view.stopViewportTranslation?.();
    if (stopping) {
        await stopping;
        if (presentation.closed || runtime.presenter?.get(itemID) !== presentation
            || presentation.model.cacheKey !== cacheKey) return false;
    }
    let target;
    if (check) {
        try { target = await check(); }
        catch (error) {
            handleOpenError(error);
            return false;
        }
    }
    const item = Zotero.Items?.get?.(itemID);
    const hasImport = target?.hasImport ?? (presentation?.model?.errorAction === 'local-import'
        || presentation?.model?.warningAction === 'local-import'
        || Boolean(runtime.importIndex?.peekForAttachment({
            libraryID: item?.libraryID, attachmentKey: item?.key,
        })));
    if (hasImport && !confirmLocalImportReparse()) return false;
    if (presentation?.model.status === 'error' && !hasImport) {
        await openItemAsMarkdown(itemID, { entryPoint });
        return true;
    }
    // An error page or saved note cannot identify corrections by today's defaults.
    const entry = runtime.revisionSessions?.get(itemID);
    const canReset = !hasImport && entryPoint !== 'saved-note' && presentation?.model.status === 'ready'
        && entry && presentation.model.cacheKey === entry.cacheKey;
    const reset = async () => {
        if (runtime.revisionSessions?.get(itemID) !== entry) throw selectionChanged();
        if (canReset && presentation.model.hasCorrections) {
            await restoreAllCorrections(itemID);
        }
        else if (canReset && entry.session.hasUnreadableStoredRevision?.()) {
            await runtime.revisionStore?.delete(entry.cacheKey);
        }
        if (runtime.revisionSessions?.get(itemID) === entry) await closeRevisionSession(itemID);
    };
    setCorrectionMode(itemID, false);
    abortDocumentTranslations(itemID);
    // Start a confirmed direct run immediately so it captures the verified settings.
    // Its old corrections remain available until a matching replacement succeeds.
    const confirmedReparse = target && !hasImport ? { target, reset } : null;
    if (!confirmedReparse) await reset();
    await openItemAsMarkdown(itemID, { forceRefresh: true, entryPoint, confirmedReparse });
    return true;
}

async function attachCachedDocumentTranslation(result, signal, { deferPublish } = {}) {
    if (!result?.cacheKey || !result.markdown) return result;
    if (signal?.aborted) throw signal.reason || new Error('Aborted');
    const outdatedLanguages = await listOutdatedTranslationLanguages(result.cacheKey);
    let targetLanguage;
    let variants;
    do {
        if (signal?.aborted) throw signal.reason || new Error('Aborted');
        targetLanguage = getAISettings(Zotero).targetLanguage;
        variants = await runtime.translationService
            ?.listCachedDocumentTranslationVariants?.({
                documentKey: result.cacheKey,
                markdown: result.markdown,
                chromeRanges: result.chromeRanges,
                figureMap: result.figureMap,
            });
        if (signal?.aborted) throw signal.reason || new Error('Aborted');
    } while (getAISettings(Zotero).targetLanguage !== targetLanguage);
    variants = (variants || []).filter(hasCurrentTranslationProfile);
    const publish = () => publishDocumentTranslation(result.itemID, result, variants, { signal })
        .catch(logMkteroError);
    if (deferPublish) deferPublish(publish);
    else void publish();
    const languageState = {
        ...cachedTranslationLanguageState(variants),
        translationOutdatedLanguages: outdatedLanguages,
    };
    const wanted = result.restoreReadingMode;
    const matching = wanted && variants.find(translation => (
        translation.targetLanguage === wanted.targetLanguage && translation.completedBlocks > 0
    ));
    const visibleTranslation = matching || variants.find(translation => !translation.partial)
        || variants.find(translation => translation.targetLanguage === targetLanguage)
        || variants[0];
    if (!visibleTranslation) {
        return {
            ...result,
            translationConfiguredTargetLanguage: targetLanguage,
            ...languageState,
        };
    }
    return {
        ...result,
        ...languageState,
        restoreReadingMode: matching ? null : wanted ?? null,
        ...documentTranslationChanges(visibleTranslation, {
            translationView: matching ? wanted.view : 'original',
            configuredTargetLanguage: targetLanguage,
        }),
    };
}

async function prepareDocumentTranslationAttachment(model) {
    return runtime.translationService?.prepareTranslationAttachment?.({
        documentKey: model.cacheKey,
        markdown: model.markdown,
        chromeRanges: model.chromeRanges,
        figureMap: model.figureMap,
    });
}

async function publishDocumentTranslation(itemID, model, variants, {
    replace = false, signal, isCurrent = () => true,
} = {}) {
    const attachments = runtime.translationAttachments;
    if (!itemID || !attachments?.syncEnabled() || signal?.aborted
        || !variants.some(canPublishTranslation)) return;
    const format = await prepareDocumentTranslationAttachment(model);
    if (!format || signal?.aborted) return;
    for (const variant of variants) {
        if (signal?.aborted || !isCurrent()) return;
        const record = format.encode(variant);
        if (record) await attachments.publish(itemID, format.identity, record, {
            replace, signal, decode: format.decode,
        });
    }
}

async function readSyncedDocumentTranslations(itemID, model, options) {
    const attachments = runtime.translationAttachments;
    if (!itemID || !attachments || options?.signal?.aborted) return [];
    const format = await prepareDocumentTranslationAttachment(model);
    return format ? attachments.read(itemID, format.identity, format.decode, options) : [];
}

async function loadSyncedDocumentTranslations(presentation, itemID, signal) {
    const { model } = presentation;
    const { cacheKey, markdown, restoreReadingMode } = model;
    const selection = presentation.translationLanguageSelection;
    const read = {};
    presentation.translationAttachmentRead = read;
    const variants = await readSyncedDocumentTranslations(itemID, model, { signal }).catch(error => {
        logMkteroError(error);
        return [];
    });
    const current = presentation.model;
    if (presentation.translationAttachmentRead !== read || current.status !== 'ready'
        || presentation.closed || signal?.aborted
        || current.cacheKey !== cacheKey || current.markdown !== markdown) return;
    if (!variants.length && !restoreReadingMode) return;
    // A manual view change can happen while Zotero is still reading the attachment.
    const canApply = presentation.translationLanguageSelection === selection
        && current.restoreReadingMode === restoreReadingMode
        && current.translationStatus !== 'loading' && !current.correctionMode;
    const complete = new Set(current.translationCachedLanguages || []);
    for (const variant of variants) complete.add(variant.targetLanguage);
    const preferred = restoreReadingMode && variants.find(entry => (
        entry.targetLanguage === restoreReadingMode.targetLanguage
    ));
    const visible = preferred || (current.translationTargetLanguage
        ? variants.find(entry => entry.targetLanguage === current.translationTargetLanguage)
        : variants.find(entry => entry.targetLanguage === current.translationConfiguredTargetLanguage) || variants[0]);
    runtime.presenter?.update(presentation, {
        restoreReadingMode: null,
        translationCachedLanguages: [...complete],
        translationPartialLanguages: (current.translationPartialLanguages || []).filter(language => !complete.has(language)),
        ...(visible && canApply
            ? documentTranslationChanges(visible, {
                translationView: preferred ? restoreReadingMode.view : current.translationView || 'original',
                configuredTargetLanguage: current.translationConfiguredTargetLanguage,
            }) : {}),
    });
}

async function listOutdatedTranslationLanguages(documentKey) {
    try {
        const languages = await runtime.cache?.listOutdatedTranslationLanguages?.(
            documentKey,
            TRANSLATION_PROFILE_ID
        );
        return Array.isArray(languages)
            ? AI_TARGET_LANGUAGES.filter(language => languages.includes(language))
            : [];
    }
    catch (error) {
        logMkteroError(error);
        return [];
    }
}

function updateOpenDocumentTranslationLanguage(targetLanguage) {
    for (const presentation of runtime.presenter?.list?.() || []) {
        presentation.view.stopViewportTranslation?.();
        runtime.presenter.update(presentation, {
            translationConfiguredTargetLanguage: targetLanguage,
            translationHintTargetLanguage: '',
        });
    }
}

async function selectTranslationLanguage(documentID, targetLanguage) {
    const presentation = runtime.presenter?.get(documentID);
    if (!presentation || !isSupportedAITargetLanguage(targetLanguage)) return false;
    const current = presentation.model;
    current.restoreReadingMode = null;
    if (hasCurrentTranslationProfile(current) && current.translationTargetLanguage === targetLanguage
        && (current.translationStatus === 'ready' || current.translationUntranslatedBlockIDs?.length)) {
        return setTranslationView(documentID, 'translated');
    }
    const stopping = presentation.view.stopViewportTranslation?.();
    if (stopping) await stopping;
    if (runtime.presenter?.get(documentID) !== presentation || presentation.closed
        || presentation.model.translationStatus === 'loading') return false;
    const selection = {};
    presentation.translationLanguageSelection = selection;
    const { cacheKey, markdown } = presentation.model;
    if (await activateCachedTranslationLanguage(presentation, targetLanguage, selection)) return true;
    if (runtime.presenter?.get(documentID) !== presentation
        || presentation.translationLanguageSelection !== selection
        || presentation.model.cacheKey !== cacheKey || presentation.model.markdown !== markdown
        || presentation.model.translationStatus === 'loading') return false;
    if (presentation.model.translationStatus === 'ready'
        && presentation.model.translationTargetLanguage === targetLanguage) {
        return setTranslationView(documentID, 'translated');
    }
    if (presentation.model.translationCachedLanguages?.includes(targetLanguage)) return false;
    return translateDocument(documentID, { targetLanguage, translationView: 'translated' });
}

async function activateCachedTranslationLanguage(presentation, targetLanguage, selection) {
    const documentID = presentation.model.documentID;
    const documentKey = String(presentation.model.cacheKey || '');
    const markdown = String(presentation.model.markdown || '');
    const itemID = presentation.model.sourceItemID ?? presentation.model.itemID ?? documentID;
    await presentation.translationAttachmentPublications?.get(targetLanguage)?.catch(() => {});
    if (presentation.translationLanguageSelection !== selection || presentation.closed
        || String(presentation.model.cacheKey || '') !== documentKey
        || String(presentation.model.markdown || '') !== markdown) return false;
    const [synced] = await readSyncedDocumentTranslations(itemID, presentation.model, {
        skipLanguages: AI_TARGET_LANGUAGES.filter(language => language !== targetLanguage),
    }).catch(() => []);
    const cached = synced || await runtime.translationService?.getCachedDocumentTranslation?.({
        documentKey,
        markdown,
        targetLanguage,
        chromeRanges: presentation.model.chromeRanges,
        figureMap: presentation.model.figureMap,
    });
    const current = runtime.presenter?.get(documentID);
    if (current !== presentation
        || presentation.model.status !== 'ready'
        || String(presentation.model.cacheKey || '') !== documentKey
        || String(presentation.model.markdown || '') !== markdown
        || presentation.translationLanguageSelection !== selection) return false;
    if (!hasCurrentTranslationProfile(cached) || cached.targetLanguage !== targetLanguage) {
        if (!presentation.model.translationPartialLanguages?.includes(targetLanguage)) return false;
        // A missing progress record must not turn a language switch into a paid full request.
        runtime.presenter.update(presentation, {
            translationError: runtimeTranslate('ai.translationReadFailed'),
        });
        return true;
    }
    if (cached.partial && !cached.untranslatedBlockIDs?.length) return false;
    runtime.presenter.update(presentation, documentTranslationChanges(
        cached,
        {
            translationView: 'translated',
            configuredTargetLanguage:
                presentation.model.translationConfiguredTargetLanguage
                || getAISettings(Zotero).targetLanguage,
            ...cachedLanguageStateAfterTranslation(presentation.model, cached),
        }
    ));
    return true;
}

function cachedTranslationLanguageState(translations) {
    const variants = Array.isArray(translations) ? translations : [];
    return {
        translationCachedLanguages: variants
            .filter(translation => !translation?.partial)
            .map(translation => translation?.targetLanguage)
            .filter(isSupportedAITargetLanguage),
        translationPartialLanguages: variants
            .filter(translation => translation?.partial)
            .map(translation => translation?.targetLanguage)
            .filter(isSupportedAITargetLanguage),
    };
}

function cachedLanguageStateAfterTranslation(model, result) {
    const complete = new Set(model.translationCachedLanguages || []);
    const partial = new Set(model.translationPartialLanguages || []);
    complete.delete(result.targetLanguage);
    partial.delete(result.targetLanguage);
    const cacheStatus = ['complete', 'partial', 'missing'].includes(
        result.cacheStatus
    ) ? result.cacheStatus : result.partial ? 'partial' : 'complete';
    if (cacheStatus === 'partial') {
        partial.add(result.targetLanguage);
    }
    else if (cacheStatus === 'complete') {
        complete.add(result.targetLanguage);
    }
    return {
        translationCachedLanguages: AI_TARGET_LANGUAGES.filter(
            language => complete.has(language)
        ),
        translationPartialLanguages: AI_TARGET_LANGUAGES.filter(
            language => partial.has(language)
        ),
    };
}

function documentTranslationChanges(cached, {
    translationView,
    configuredTargetLanguage,
    translationCachedLanguages,
    translationPartialLanguages,
}) {
    const partial = Boolean(cached.partial);
    return {
        translationStatus: partial ? 'partial' : 'ready',
        translationProgress: cached.totalBlocks
            ? Math.round(cached.completedBlocks / cached.totalBlocks * 100)
            : 100,
        translationView,
        translatedMarkdown: cached.translatedMarkdown,
        comparisonMarkdown: cached.comparisonMarkdown,
        comparisonSourceRanges: cached.comparisonSourceRanges,
        comparisonTranslationRanges: cached.comparisonTranslationRanges,
        translationCompletedBlocks: cached.completedBlocks,
        translationTotalBlocks: cached.totalBlocks,
        translationStage: 'complete',
        translationTargetLanguage: cached.targetLanguage,
        translationConfiguredTargetLanguage: configuredTargetLanguage,
        translationRequestedTargetLanguage: '',
        translationHintTargetLanguage: '',
        ...(Array.isArray(translationCachedLanguages) ? {
            translationCachedLanguages: [...translationCachedLanguages],
        } : {}),
        ...(Array.isArray(translationPartialLanguages) ? {
            translationPartialLanguages: [...translationPartialLanguages],
        } : {}),
        translationKey: cached.translationKey,
        translationProfile: cached.translationProfile,
        translationSettingsIdentity: cached.settingsIdentity || '',
        translationBlocks: cached.blocks,
        translationSourceBlocks: cached.sourceBlocks || [],
        translationFailedBlocks: cached.failedBlocks,
        translationUntranslatedBlockIDs: cached.untranslatedBlockIDs || [],
        translationScopeCompleted: 0,
        translationScopeTotal: 0,
        translationBlockRanges: cached.blockRanges,
        translationError: translationResultWarning(cached),
    };
}

function translationResultWarning(result) {
    if (result.cacheWriteFailed) return runtimeTranslate('ai.translationNotSaved');
    if (result.attemptFailures?.length) {
        return runtimeTranslate('ai.retryKeptPrevious', { count: result.attemptFailures.length });
    }
    return '';
}

function hasCurrentTranslationProfile(translation) {
    return translation?.translationProfile === TRANSLATION_PROFILE_ID;
}

function currentTranslationResult(model) {
    if (!hasCurrentTranslationProfile(model)
        || !['ready', 'partial'].includes(model.translationStatus)
        || !Array.isArray(model.translationBlocks)
        || !model.translationBlocks.length) {
        return null;
    }
    const failedBlocks = model.translationFailedBlocks || [];
    const totalBlocks = Math.max(
        failedBlocks.length,
        Number(model.translationTotalBlocks) || model.translationBlocks.length
    );
    return {
        status: model.translationStatus,
        view: model.translationView,
        progress: model.translationProgress,
        completedBlocks: model.translationCompletedBlocks,
        totalBlocks,
        targetLanguage: model.translationTargetLanguage,
        translationKey: model.translationKey,
        translationProfile: model.translationProfile,
        documentKey: String(model.cacheKey || ''),
        sourceMarkdown: String(model.markdown || ''),
        settingsIdentity: model.translationSettingsIdentity,
        blocks: model.translationBlocks,
        sourceBlocks: model.translationSourceBlocks,
        failedBlocks,
        untranslatedBlockIDs: model.translationUntranslatedBlockIDs || [],
        blockRanges: model.translationBlockRanges,
        translatedMarkdown: model.translatedMarkdown,
        comparisonMarkdown: model.comparisonMarkdown,
        comparisonSourceRanges: model.comparisonSourceRanges,
        comparisonTranslationRanges: model.comparisonTranslationRanges,
        error: model.translationError,
    };
}

function restoreTranslationResult(result, { error = result.error } = {}) {
    return {
        translationStatus: result.status,
        translationView: result.view,
        translationProgress: result.progress,
        translationCompletedBlocks: result.completedBlocks,
        translationTotalBlocks: result.totalBlocks,
        translationStage: 'complete',
        translationTargetLanguage: result.targetLanguage,
        translationRequestedTargetLanguage: '',
        translationKey: result.translationKey,
        translationProfile: result.translationProfile,
        translationSettingsIdentity: result.settingsIdentity || '',
        translationBlocks: result.blocks,
        translationSourceBlocks: result.sourceBlocks || [],
        translationFailedBlocks: result.failedBlocks,
        translationUntranslatedBlockIDs: result.untranslatedBlockIDs || [],
        translationScopeCompleted: 0,
        translationScopeTotal: 0,
        translationBlockRanges: result.blockRanges,
        translatedMarkdown: result.translatedMarkdown,
        comparisonMarkdown: result.comparisonMarkdown,
        comparisonSourceRanges: result.comparisonSourceRanges,
        comparisonTranslationRanges: result.comparisonTranslationRanges,
        translationError: error,
    };
}

function localizeTranslationError(error) {
    if (error?.code === 'AI_INVALID_REQUEST') return runtimeTranslate('ai.scopeUnavailable');
    if (error?.code === 'AI_INPUT_TOO_LARGE') return runtimeTranslate('ai.translationTooLarge');
    if (error?.code === 'AI_CONFIGURATION_ERROR') {
        return runtimeTranslate('ai.configurationRequired');
    }
    if (error?.code === 'AI_REQUEST_TIMEOUT') {
        return runtimeTranslate('ai.requestTimedOut');
    }
    if (error?.code === 'AI_OUTPUT_TRUNCATED') {
        return runtimeTranslate('ai.outputTruncated');
    }
    if (error?.code === 'AI_RESPONSE_TOO_LARGE') {
        return runtimeTranslate('ai.responseTooLarge');
    }
    return runtimeTranslate('ai.documentTranslationFailed');
}

function ensureAccountAccessToken(options = {}) {
    return ensureMkteroAccessToken(Zotero, options);
}

function currentMinerUParserProfile() {
    return directMinerUProfile(getMinerUDefaults(Zotero)).cacheProfile;
}

function previousMinerUProfiles(parserProfile) {
    if (parserProfile === MINERU_LOCAL_PARSER_PROFILE_ID) return MINERU_LOCAL_PREVIOUS_PARSER_PROFILE_IDS;
    return [
        ...mineruCloudPreviousParserProfilesFor(parserProfile),
        ...(parserProfile === MINERU_PARSER_PROFILE_ID ? [LEGACY_FIGURE_PROFILES.mineru] : []),
    ];
}

function currentConversionParserProfile() {
    return currentConversionParserProfiles()[0];
}

// A hosted paper can be retained under either MinerU model, and the one its
// route follows is only known after a network lookup. Readiness and export
// lookups therefore accept every identity this provider can legitimately own.
// A pipeline result is never reachable through a vlm key: each profile is a
// separate readiness record.
function currentConversionParserProfiles() {
    const provider = getConversionProvider(Zotero);
    if (provider === CONVERSION_PROVIDER_MISTRAL) return [MISTRAL_PARSER_PROFILE_ID];
    if (provider === CONVERSION_PROVIDER_MKTERO) {
        return [
            hostedCacheProfileFor(MKTERO_MODEL_VLM),
            hostedCacheProfileFor(MKTERO_MODEL_PIPELINE),
        ];
    }
    return [currentMinerUParserProfile()];
}

const conversionScopes = new Map();

function currentConversionScope() {
    const provider = getConversionProvider(Zotero);
    if (provider !== CONVERSION_PROVIDER_MKTERO) return `provider:${provider}`;
    const account = getAccountSession(Zotero);
    const identity = JSON.stringify([
        getAccountApiBase(Zotero), String(account.email || '').trim().toLowerCase(),
    ]);
    if (!conversionScopes.has(identity)) conversionScopes.set(identity, `mktero:${conversionScopes.size + 1}`);
    return conversionScopes.get(identity);
}

function isMkteroProvider() {
    return getConversionProvider(Zotero) === CONVERSION_PROVIDER_MKTERO;
}

function initializeMarkdownReadiness(cache, pluginID, rootURI) {
    try {
        const store = createZoteroMarkdownReadinessStore({
            zotero: Zotero,
            ioUtils: IOUtils,
            pathUtils: PathUtils,
        });
        runtime.readiness = createMarkdownReadinessController({
            store,
            onChange: () => refreshMarkdownReadinessColumn(Zotero),
            onError: error => logMkteroError(error),
        });
        cache.setStoreChangeListener?.(event => {
            void runtime.readiness?.handleCacheEvent(event);
        });
        runtime.readinessColumn = registerMarkdownReadinessColumn({
            zotero: Zotero,
            pluginID,
            rootURI,
            isReady: item => itemHasReadableMarkdownItem(item, { verify: true }),
            isPreparing: item => runtime.conversionActivity?.isActive(item) === true,
            translate: runtimeTranslate,
            onError: error => logMkteroError(error),
        });
        runtime.disposeConversionProfileObserver = observeConversionProfile(
            Zotero,
            () => refreshMarkdownReadinessColumn(Zotero)
        );
        return runtime.readiness.load();
    }
    catch (error) {
        logMkteroError(error);
        return Promise.resolve();
    }
}

async function rememberMarkdownReadiness(itemID, result) {
    if (cancelledPreparations.has(itemID)) return;
    const { readiness, cache } = runtime;
    if (!readiness || !cache || !result?.cacheKey) return;
    // A hosted result states the model it was parsed under; nothing else may
    // claim its cache key as ready.
    const parserProfile = result.parserProfile || currentConversionParserProfile();
    try {
        const readable = await cache.hasReadable(result.cacheKey);
        if (readiness !== runtime.readiness) return;
        if (!readable) {
            await readiness.forgetCacheKeys(result.cacheKey);
            return;
        }
        const item = Zotero.Items?.get?.(itemID)
            || await Zotero.Items?.getAsync?.(itemID);
        const identity = resolveMarkdownReadinessIdentity(readinessItem(item));
        if (!identity) return;
        await readiness.remember({
            ...identity,
            cacheKey: result.cacheKey,
            parserProfile,
            expiresAt: readable.expiresAt,
        });
    }
    catch (error) {
        if (readiness === runtime.readiness) logMkteroError(error);
    }
}

function readinessItem(item) {
    if (!item) return null;
    const parentID = item.parentItemID || item.parentID;
    const parent = item.parentItem
        || (parentID ? Zotero.Items?.get?.(parentID) : null);
    return {
        libraryID: item.libraryID,
        key: item.key,
        parentItem: parent ? {
            libraryID: parent.libraryID ?? item.libraryID,
            key: parent.key,
        } : null,
    };
}

function throwIfRevisionAborted(signal) {
    if (!signal?.aborted) return;
    if (signal.reason) throw signal.reason;
    const error = new Error('The operation was aborted');
    error.name = 'AbortError';
    throw error;
}

function uniqueWarnings(warnings) {
    return [...new Set((warnings || []).filter(Boolean))];
}

async function saveSnapshotForSavedNote(noteID, sourceItemID) {
    const presentation = runtime.presenter?.get(noteID);
    return saveSnapshotForModel(sourceItemID, presentation?.model);
}

async function exportMarkdownForModel(model, { ownerWindow } = {}) {
    if (model?.status !== 'ready' || model.renderMode === 'html') {
        throw new Error('The Markdown document is unavailable');
    }
    if (!runtime.markdownExporter?.export) {
        throw new Error('Markdown export is unavailable');
    }
    const result = await runtime.markdownExporter.export({
        ownerWindow: ownerWindow || Zotero.getMainWindow?.(),
        title: model.title,
        markdown: hasCurrentTranslationProfile(model)
            ? selectExportMarkdown(model)
            : model.markdown || '',
        assets: model.assets,
        assetBasePath: model.assetBasePath,
    });
    recordExportCompleted();
    return result;
}

async function prepareMarkdownPrint(model, {
    markdown,
    restoredFigures = null,
    language = '',
    signal,
} = {}) {
    if (model?.status !== 'ready' || model.renderMode === 'html') {
        throw new Error('The Markdown document is unavailable');
    }
    if (model.figureRestoration?.status === 'pending') {
        throw new Error('Figures are still being restored');
    }
    if (!runtime.markdownPrinter) {
        throw new Error('Printing is unavailable');
    }
    // Paint the loading state before rendering every image.
    await new Promise(resolve => setTimeout(resolve, 0));
    if (signal?.aborted) return null;
    const html = createMarkdownPrintHTML({
        title: model.title,
        markdown: typeof markdown === 'string'
            ? markdown
            : model.markdown || '',
        assets: model.assets,
        assetBasePath: model.assetBasePath,
        restoredFigures,
        language,
        translate: runtimeTranslate,
    });
    return {
        html,
        title: model.title,
    };
}

async function printMarkdownForModel(model, {
    outline = [],
    ownerWindow,
    signal,
    ...printOptions
} = {}) {
    const request = await prepareMarkdownPrint(model, { ...printOptions, signal });
    if (!request) return { status: 'cancelled' };
    return runtime.markdownPrinter.openPreview({
        ...request,
        outline,
        signal,
        ownerWindow: ownerWindow || Zotero.getMainWindow?.(),
    });
}

async function saveMarkdownPDFForModel(model, {
    outline = [],
    ownerWindow,
    ...printOptions
} = {}) {
    const request = await prepareMarkdownPrint(model, printOptions);
    return runtime.markdownPrinter.savePDF({
        html: request.html,
        title: request.title,
        outline,
        ownerWindow: ownerWindow || Zotero.getMainWindow?.(),
    });
}

async function exportEpubForModel(model, { ownerWindow } = {}) {
    if (model?.status !== 'ready' || model.renderMode === 'html') {
        throw new Error('The Markdown document is unavailable');
    }
    if (!runtime.epubExporter?.export) {
        throw new Error('EPUB export is unavailable');
    }
    const translated = hasCurrentTranslationProfile(model);
    const result = await runtime.epubExporter.export({
        ownerWindow: ownerWindow || Zotero.getMainWindow?.(),
        title: model.title,
        markdown: translated ? selectExportMarkdown(model) : model.markdown || '',
        assets: model.assets,
        assetBasePath: model.assetBasePath,
        language: translated ? selectExportMarkdownLanguage(model) : 'und',
    });
    recordExportCompleted();
    return result;
}

async function exportObsidianForModel(
    model,
    { ownerWindow } = {},
    documentID
) {
    if (model?.status !== 'ready' || model.renderMode === 'html') {
        throw new Error('The Markdown document is unavailable');
    }
    if (!runtime.obsidianExporter?.export) {
        throw new Error('Obsidian export is unavailable');
    }
    const sourceItemID = model.sourceItemID ?? model.itemID ?? documentID;
    const result = await runtime.obsidianExporter.export({
        ownerWindow: ownerWindow || Zotero.getMainWindow?.(),
        title: model.title,
        markdown: model.markdown || '',
        assets: model.assets,
        assetBasePath: model.assetBasePath,
        metadata: await obsidianMetadataForItem(sourceItemID, model),
        translations: await obsidianTranslationsForModel(model),
    });
    recordExportCompleted();
    return result;
}

async function obsidianTranslationsForModel(model) {
    const markdown = String(model?.markdown || '');
    const listed = await runtime.translationService
        ?.listCachedDocumentTranslationVariants?.({
            documentKey: model?.cacheKey,
            markdown,
            chromeRanges: model?.chromeRanges,
            figureMap: model?.figureMap,
        }) || [];
    const translations = [];
    const seen = new Set();
    for (const item of listed) {
        if (!hasCurrentTranslationProfile(item)
            || item.partial || typeof item.translatedMarkdown !== 'string'
            || !item.translatedMarkdown
            || !isSupportedAITargetLanguage(item.targetLanguage)
            || seen.has(item.targetLanguage)) {
            continue;
        }
        seen.add(item.targetLanguage);
        translations.push({
            language: item.targetLanguage,
            markdown: item.translatedMarkdown,
        });
    }
    if (hasCurrentTranslationProfile(model)
        && model.translationStatus === 'ready'
        && isSupportedAITargetLanguage(model.translationTargetLanguage)
        && typeof model.translatedMarkdown === 'string'
        && model.translatedMarkdown
        && !seen.has(model.translationTargetLanguage)) {
        translations.push({
            language: model.translationTargetLanguage,
            markdown: model.translatedMarkdown,
        });
    }
    return translations;
}

async function obsidianMetadataForItem(sourceItemID, model) {
    const pdfItem = await Zotero.Items.getAsync(sourceItemID);
    if (!pdfItem?.key) throw new Error('The PDF attachment is unavailable');
    const parent = pdfItem.isRegularItem?.()
        ? pdfItem
        : (pdfItem.parentItem || pdfItem);
    if (!parent?.key) throw new Error('The Zotero item is unavailable');
    const library = Zotero.Libraries?.get?.(parent.libraryID);
    return {
        libraryID: parent.libraryID,
        libraryType: library?.libraryType === 'group' ? 'group' : 'user',
        groupID: library?.groupID,
        itemKey: parent.key,
        attachmentKey: pdfItem.key,
        title: zoteroField(parent, 'title')
            || parent.getDisplayTitle?.()
            || model.title,
        creators: zoteroList(parent, 'getCreators'),
        date: zoteroField(parent, 'date'),
        doi: zoteroField(parent, 'DOI'),
        extra: zoteroField(parent, 'extra'),
        tags: zoteroList(parent, 'getTags'),
        provider: model.provider,
        view: 'original',
    };
}

function zoteroField(item, name) {
    try {
        return item.getField?.(name) || '';
    }
    catch {
        return '';
    }
}

function zoteroList(item, methodName) {
    try {
        const value = item[methodName]?.();
        return Array.isArray(value) ? value : [];
    }
    catch {
        return [];
    }
}

function confirmCollectionAction(ownerWindow, action, details) {
    const services = typeof Services === 'undefined' ? null : Services;
    if (!services?.prompt?.confirm) return false;
    const exportAction = action === 'export';
    return services.prompt.confirm(
        ownerWindow,
        runtimeTranslate(exportAction
            ? 'menu.exportCollectionConfirmTitle'
            : 'menu.prepareCollectionConfirmTitle'),
        runtimeTranslate(exportAction
            ? 'menu.exportCollectionConfirmMessage'
            : 'menu.prepareCollectionConfirmMessage', details)
    );
}

function confirmObsidianOverwrite(ownerWindow, path) {
    const services = typeof Services === 'undefined' ? null : Services;
    if (!services?.prompt?.confirm) return false;
    return services.prompt.confirm(
        ownerWindow,
        runtimeTranslate('viewer.obsidianOverwriteTitle'),
        runtimeTranslate('viewer.obsidianOverwriteMessage', { path })
    );
}

async function exportSelectedObsidian(targets, { ownerWindow = null } = {}) {
    if (!runtime.obsidianExporter?.export || !targets?.length) return;
    if (obsidianExportController) {
        const message = runtimeTranslate('obsidianBatch.alreadyRunning');
        signalProgressAlreadyRunning({
            running: true,
            progress: runtime.obsidianExportProgress,
            message,
            ensureProgress: ensureObsidianExportProgress,
        });
        obsidianExportStatus = message;
        obsidianExportStatusOverwritten = true;
        return;
    }
    const controller = createZoteroAbortController();
    const progressBeforeBatch = Boolean(runtime.obsidianExportProgress);
    const previousStatus = obsidianExportStatus;
    obsidianExportStatusOverwritten = false;
    obsidianExportController = controller;
    try {
        await runSelectedObsidianExport(targets, controller, ownerWindow);
    }
    finally {
        if (obsidianExportController === controller) {
            obsidianExportController = null;
        }
        const nextStatus = resolveAbandonedExportProgressStatus({
            rowsOpened: obsidianExportRowsOpened,
            progressExisted: progressBeforeBatch,
            alreadyRunningSignaled: obsidianExportStatusOverwritten,
            previousStatus,
        });
        if (nextStatus !== null) {
            runtime.obsidianExportProgress?.setStatus(nextStatus);
            obsidianExportStatus = nextStatus;
        }
        obsidianExportRowsOpened = false;
        obsidianExportStatusOverwritten = false;
    }
}

async function runSelectedObsidianExport(targets, controller, ownerWindow = null) {
    const identified = [];
    for (const target of targets) {
        const identity = await exportTargetIdentity(target, 'obsidian');
        if (identity) identified.push(identity);
    }
    const groups = selectDocumentExportGroups(identified);
    if (!groups.length || controller.signal.aborted) return;

    const exporter = runtime.obsidianExporter;
    if (!exporter?.resolveVault || !exporter.export) return;
    const resolvedWindow = ownerWindow || Zotero.getMainWindow?.() || null;
    const vaultPath = String(await exporter.resolveVault({
        ownerWindow: resolvedWindow,
    }) || '').trim();
    if (!vaultPath || controller.signal.aborted) return;

    obsidianExportRowsOpened = true;
    const progress = ensureObsidianExportProgress();
    for (const group of groups) {
        progress?.add(group.identity, obsidianExportGroupTitle(group.title));
    }
    obsidianExportStatus = runtimeTranslate('obsidianBatch.statusHint');
    progress?.setStatus(obsidianExportStatus);
    progress?.open();

    const batch = createDocumentExportBatch({
        load: (pdf, options) => loadCachedExportDocument(pdf.itemID, options),
        exportDocument: async (document, options) => {
            const result = await exporter.export({
                ownerWindow: resolvedWindow,
                title: document?.title,
                markdown: document?.markdown || '',
                assets: document?.assets,
                assetBasePath: document?.assetBasePath,
                metadata: document?.metadata,
                translations: document?.translations || [],
                vaultPath,
                conflictPolicy: options?.conflictPolicy,
            });
            recordExportCompleted();
            return result;
        },
        isPreparing: isItemPreparing,
        onEvent: handleObsidianExportEvent,
    });
    let result = await batch.run(groups, {
        signal: controller.signal,
        conflictPolicy: 'skip',
    });
    const confirmations = selectDocumentExportConfirmations(result);
    if (!controller.signal.aborted && confirmations.length > 0) {
        const overwrite = confirmObsidianBatchOverwrite(confirmations.length);
        if (overwrite && !controller.signal.aborted) {
            const identities = new Set(confirmations.map(item => item.identity));
            const conflictGroups = groups.filter(group => (
                identities.has(group.identity)
            ));
            const overwritten = await batch.run(conflictGroups, {
                signal: controller.signal,
                conflictPolicy: 'overwrite',
            });
            result = mergeDocumentExportOverwrite(result, overwritten);
        }
    }
    obsidianExportStatus = summarizeDocumentExportBatch(
        result,
        runtimeTranslate,
        OBSIDIAN_EXPORT_LABELS.summary
    );
    progress?.setStatus(obsidianExportStatus);
}

async function loadCachedExportDocument(itemID, { signal } = {}) {
    const live = runtime.presenter?.get(itemID)?.model;
    if (live?.status === 'ready' && live.renderMode !== 'html') {
        return exportDocumentInput(itemID, live);
    }
    if (typeof runtime.extractor?.readCached !== 'function') {
        throw new Error('Converted Markdown is unavailable');
    }
    const cached = await runtime.extractor.readCached(itemID, { signal });
    if (!cached) return null;
    return exportDocumentInput(itemID, cached);
}

// One shape for every export action. Obsidian reads `metadata` and
// `translations`, the snapshot reads `sourceMap`, `figureMap`, and the
// correction counts, and Markdown and EPUB read `markdown` and the assets.
async function exportDocumentInput(itemID, model) {
    return {
        itemID,
        title: model.title,
        markdown: model.markdown || '',
        assets: model.assets,
        assetBasePath: model.assetBasePath,
        sourceMap: model.sourceMap,
        figureMap: model.figureMap,
        cacheKey: model.cacheKey,
        parserProfile: model.parserProfile,
        hasCorrections: Boolean(model.hasCorrections),
        correctionCount: model.correctionCount || 0,
        // A batch always writes the original Markdown: there is no single
        // active reading view across a selection. The reader menu keeps
        // following the open tab's view.
        language: selectExportMarkdownLanguage(model),
        metadata: await obsidianMetadataForItem(itemID, model),
        translations: await obsidianTranslationsForModel(model),
        hasParent: await exportTargetHasParent(itemID),
    };
}

async function exportTargetHasParent(itemID) {
    try {
        const pdf = await zoteroItemRecord(itemID);
        return Boolean(pdf?.parentItemID || pdf?.parentID);
    }
    catch {
        return false;
    }
}

// One entry point for the item and collection export submenus. Obsidian keeps
// its own vault flow; the other three share a single folder prompt and the
// document-export progress queue.
async function exportSelectedDocuments(action, targets, { ownerWindow = null } = {}) {
    if (!EXPORT_ACTIONS.includes(action) || !targets?.length) return;
    if (action === 'obsidian') {
        await exportSelectedObsidian(targets, { ownerWindow });
        return;
    }
    await exportDocumentsBatch(action, targets, { ownerWindow });
}

async function exportDocumentsBatch(action, targets, { ownerWindow = null } = {}) {
    if (documentExportController) {
        const message = runtimeTranslate('exportBatch.alreadyRunning');
        signalProgressAlreadyRunning({
            running: true,
            progress: runtime.documentExportProgress,
            message,
            ensureProgress: ensureDocumentExportProgress,
        });
        documentExportStatus = message;
        documentExportStatusOverwritten = true;
        return;
    }
    const controller = createZoteroAbortController();
    const progressBeforeBatch = Boolean(runtime.documentExportProgress);
    const previousStatus = documentExportStatus;
    documentExportStatusOverwritten = false;
    documentExportController = controller;
    try {
        await runDocumentsBatch(action, targets, controller, ownerWindow);
    }
    finally {
        if (documentExportController === controller) {
            documentExportController = null;
        }
        const nextStatus = resolveAbandonedExportProgressStatus({
            rowsOpened: documentExportRowsOpened,
            progressExisted: progressBeforeBatch,
            alreadyRunningSignaled: documentExportStatusOverwritten,
            previousStatus,
        });
        if (nextStatus !== null) {
            runtime.documentExportProgress?.setStatus(nextStatus);
            documentExportStatus = nextStatus;
        }
        documentExportRowsOpened = false;
        documentExportStatusOverwritten = false;
    }
}

async function runDocumentsBatch(action, targets, controller, ownerWindow) {
    const identified = [];
    for (const target of targets) {
        const identity = await exportTargetIdentity(target, action);
        if (identity) identified.push(identity);
    }
    const groups = selectDocumentExportGroups(identified);
    if (!groups.length || controller.signal.aborted) return;

    const exporter = exportExporterFor(action);
    // A snapshot writes a Zotero note through the saved-Markdown store, which
    // exposes saveSnapshot rather than export. The other actions export a file.
    if (!supportsExportAction(action, exporter)) return;
    // A snapshot needs no destination: it writes a Zotero note. The other two
    // ask for the parent folder once, before any document is written.
    let directory = '';
    if (action !== 'snapshot') {
        if (typeof exporter.resolveDirectory !== 'function') return;
        const resolved = await exporter.resolveDirectory({
            ownerWindow: ownerWindow || Zotero.getMainWindow?.() || null,
        });
        if (!resolved || controller.signal.aborted) return;
        directory = resolved;
    }

    documentExportRowsOpened = true;
    const usedPaths = new Set();
    const progress = ensureDocumentExportProgress();
    for (const group of groups) {
        progress?.add(group.identity, obsidianExportGroupTitle(group.title));
    }
    documentExportStatus = runtimeTranslate('exportBatch.statusHint');
    progress?.setStatus(documentExportStatus);
    progress?.open();

    const batch = createDocumentExportBatch({
        load: (pdf, options) => loadCachedExportDocument(pdf.itemID, options),
        exportDocument: (document, options) => runSingleDocumentExport({
            action,
            exporter,
            document,
            directory,
            // Shared by every EPUB in this run, so two papers with the same
            // title claim different files.
            usedPaths,
            ownerWindow: ownerWindow || Zotero.getMainWindow?.() || null,
            options,
        }),
        isPreparing: isItemPreparing,
        onEvent: event => handleDocumentExportEvent(action, event),
    });
    const result = await batch.run(groups, { signal: controller.signal });
    documentExportStatus = summarizeDocumentExportBatch(
        result,
        runtimeTranslate,
        DOCUMENT_EXPORT_LABELS.summary
    );
    progress?.setStatus(documentExportStatus);
}

function exportExporterFor(action) {
    if (action === 'markdown') return runtime.markdownExporter;
    if (action === 'epub') return runtime.epubExporter;
    if (action === 'snapshot') return runtime.savedMarkdownStore;
    return null;
}

async function runSingleDocumentExport({
    action,
    exporter,
    document,
    directory,
    usedPaths,
    ownerWindow,
    options,
}) {
    if (action === 'snapshot') {
        // The store refuses a standalone PDF on its own; a batch should report
        // that row and keep going instead of aborting the whole run.
        if (!document?.hasParent) {
            throw new Error(runtimeTranslate('exportBatch.noParent'));
        }
        await saveSnapshotForExportDocument(document);
        return { status: 'saved' };
    }
    if (action === 'markdown') {
        const result = await exporter.export({
            ownerWindow,
            directory,
            title: document?.title,
            markdown: document?.markdown || '',
            assets: document?.assets,
            assetBasePath: document?.assetBasePath,
        });
        recordExportCompleted();
        return result;
    }
    const result = await exporter.export({
        ownerWindow,
        directory,
        usedPaths,
        title: document?.title,
        markdown: document?.markdown || '',
        assets: document?.assets,
        assetBasePath: document?.assetBasePath,
        language: document?.language || 'en',
        conflictPolicy: options?.conflictPolicy,
    });
    recordExportCompleted();
    return result;
}

function handleDocumentExportEvent(action, event) {
    const progress = runtime.documentExportProgress;
    const identity = event?.group?.identity;
    if (!progress || identity == null) return;
    const status = {
        exported: 'succeeded',
        notReady: 'failed',
        preparing: 'failed',
        conflict: 'failed',
        failed: 'failed',
    }[event.type];
    if (!status) return;
    const labels = {
        ...DOCUMENT_EXPORT_LABELS.rows,
        ...(event.type === 'exported'
            ? { exported: EXPORTED_ROW_LABEL_KEYS[action] }
            : {}),
    };
    const message = documentExportRowMessage(
        event.type,
        runtimeTranslate,
        event.type === 'failed' ? event.result?.message : '',
        labels
    );
    updateProgressRow(progress, identity, status, message);
}

// Parent identity comes from the item record. Do not read PDF bytes here.
// Obsidian and snapshots are one output per parent item, so several PDFs of the
// same item collapse into one group; Markdown and EPUB write one file per PDF,
// so they key on the PDF and never merge attachments.
async function exportTargetIdentity(target, action = 'obsidian') {
    const itemID = target?.itemID;
    if (!Number.isSafeInteger(itemID) || itemID <= 0) return null;
    let pdf = null;
    try {
        pdf = await zoteroItemRecord(itemID);
    }
    catch {
        return null;
    }
    if (!pdf) return null;
    const perParent = action !== 'markdown' && action !== 'epub';
    let anchor = pdf;
    if (perParent) {
        const parentID = pdf.parentItemID || pdf.parentID;
        anchor = pdf.parentItem || null;
        if (!anchor && parentID && parentID !== itemID) {
            try {
                anchor = await zoteroItemRecord(parentID);
            }
            catch {
                return null;
            }
        }
        // A standalone PDF has no parent; it is its own group.
        if (!anchor) anchor = pdf;
    }
    const libraryID = anchor.libraryID;
    const itemKey = anchor.key;
    if (!Number.isSafeInteger(libraryID) || libraryID < 0) return null;
    if (typeof itemKey !== 'string' || !OBSIDIAN_ITEM_KEY.test(itemKey)) {
        return null;
    }
    return {
        itemID,
        libraryID,
        itemKey,
        title: target.title,
    };
}

async function zoteroItemRecord(itemID) {
    const loaded = Zotero.Items?.get?.(itemID);
    if (loaded) return loaded;
    if (typeof Zotero.Items?.getAsync !== 'function') return null;
    return Zotero.Items.getAsync(itemID);
}

function handleObsidianExportEvent(event) {
    const progress = runtime.obsidianExportProgress;
    const identity = event?.group?.identity;
    if (!progress || identity == null) return;
    const status = {
        exported: 'succeeded',
        notReady: 'failed',
        preparing: 'failed',
        conflict: 'failed',
        failed: 'failed',
    }[event.type];
    if (!status) return;
    const message = documentExportRowMessage(
        event.type,
        runtimeTranslate,
        event.type === 'failed' ? event.result?.message : '',
        OBSIDIAN_EXPORT_LABELS.rows
    );
    updateProgressRow(progress, identity, status, message);
}

function confirmObsidianBatchOverwrite(count) {
    const services = typeof Services === 'undefined' ? null : Services;
    if (!services?.prompt?.confirm) return false;
    return services.prompt.confirm(
        Zotero.getMainWindow?.() || null,
        runtimeTranslate('obsidianBatch.overwriteTitle'),
        runtimeTranslate('obsidianBatch.overwriteMessage', { count })
    );
}

function obsidianExportGroupTitle(title) {
    const text = String(title || '')
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!text) return 'PDF';
    return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}

async function saveSnapshotForModel(pdfItemOrID, model) {
    if (model?.status !== 'ready' || model.renderMode === 'html') {
        throw new Error('The Markdown document is unavailable');
    }
    return writeSnapshot(pdfItemOrID, model);
}

// A batch reads documents from the cache, which carries no reader status and
// no render mode. The export input already dropped an HTML document, so the
// only requirement left is a usable source map.
async function saveSnapshotForExportDocument(document) {
    if (!Array.isArray(document?.sourceMap)) {
        throw new Error('The Markdown source map is unavailable');
    }
    return writeSnapshot(document.itemID, document);
}

async function writeSnapshot(pdfItemOrID, model) {
    if (!runtime.savedMarkdownStore?.saveSnapshot) {
        throw new Error('Saved Markdown notes are unavailable');
    }
    const pdfItem = pdfItemOrID && typeof pdfItemOrID === 'object'
        ? pdfItemOrID
        : await Zotero.Items.getAsync(pdfItemOrID);
    const parserProfile = validParserProfile(model.parserProfile)
        ? model.parserProfile
        : currentConversionParserProfile();
    let cacheKey = model.cacheKey;
    if (!cacheKey) {
        const filePath = await pdfItem?.getFilePathAsync?.();
        if (!filePath) throw new Error('The local PDF file is unavailable');
        cacheKey = await createMarkdownCacheKey(await IOUtils.read(filePath), {
            parserProfile,
        });
    }
    const result = await runtime.savedMarkdownStore.saveSnapshot({
        pdfItem,
        parentItem: pdfItem.parentItem || null,
        markdown: model.markdown,
        assets: model.assets,
        assetBasePath: model.assetBasePath,
        sourceMap: model.sourceMap,
        figureMap: model.figureMap,
        cacheKey,
        parserProfile,
        containsUserCorrections: Boolean(model.hasCorrections),
        correctionCount: model.correctionCount || 0,
    });
    debugMktero('Mktero: saved Markdown snapshot for item ' + pdfItem.id);
    // One counter for both the single-document and the batch snapshot path, which
    // is why this sits in writeSnapshot rather than in either caller.
    recordExportCompleted();
    return result;
}

function validParserProfile(value) {
    return typeof value === 'string'
        && value.length > 0
        && value.length <= 4_096
        && !/[\u0000-\u001F\u007F]/.test(value);
}

// A color change or a delete covers every page part of a cross-page
// highlight; a note stays on the part it was written on. Resolves with the
// annotation ids the action reached, so the reader can update all of them.
const GROUPED_ANNOTATION_ACTIONS = new Set(['changeColor', 'deleteAnnotation']);

async function runAnnotationAction(action, ...args) {
    try {
        const local = await runLocalIDAnnotationAction(action, ...args);
        if (local.handled) return local.reached;
        const handler = runtime.annotationActions?.[action];
        if (typeof handler !== 'function') {
            throw new Error('PDF annotation actions are unavailable');
        }
        const [itemID, annotationID, ...rest] = args;
        if (GROUPED_ANNOTATION_ACTIONS.has(action) && runtime.annotationGroups) {
            return await runtime.annotationGroups.applyToGroup(
                itemID,
                annotationID,
                memberID => handler(itemID, memberID, ...rest),
                { forgetAfter: action === 'deleteAnnotation' }
            );
        }
        await handler(...args);
        return undefined;
    }
    catch (error) {
        logMkteroError(error);
        throw error;
    }
}

// A popup or note editor opened on a local highlight keeps its `mktero-` id
// after the highlight is synchronized into the PDF and the overlay refreshes,
// so its edits arrive here instead of the Markdown branch. Route them through
// the local layer, which knows the PDF annotation the highlight became.
// Resolves `{ handled, reached }`. `reached` lists the PDF annotation ids a
// color change or delete reached, so the reader can update every page part
// instead of only the clicked one.
async function runLocalIDAnnotationAction(action, itemID, annotationID, value) {
    const local = runtime.localAnnotations;
    const unhandled = { handled: false, reached: undefined };
    if (!local || !isLocalMarkdownAnnotationID(annotationID)) return unhandled;
    const parts = () => local.synchronizedAnnotationIDs(itemID, annotationID);
    switch (action) {
        case 'changeColor':
            await local.update(itemID, annotationID, { color: value });
            return { handled: true, reached: parts() || undefined };
        case 'updateComment':
            await local.update(itemID, annotationID, { comment: value });
            return { handled: true, reached: undefined };
        case 'deleteAnnotation': {
            const deleted = await local.delete(itemID, annotationID);
            return {
                handled: true,
                reached: Array.isArray(deleted) ? [annotationID, ...deleted] : undefined,
            };
        }
        case 'openInPDF': {
            const [primary] = parts() || [];
            if (!primary) return unhandled;
            await runtime.annotationActions?.openInPDF?.(itemID, primary);
            return { handled: true, reached: undefined };
        }
        default:
            return unhandled;
    }
}

async function openSourceInPDF(itemID, location) {
    try {
        if (typeof runtime.sourceNavigation?.open !== 'function') {
            throw new Error('PDF source navigation is unavailable');
        }
        await runtime.sourceNavigation.open(itemID, location);
    }
    catch (error) {
        logMkteroError(error);
        const message = runtimeTranslate('source.navigationFailed');
        Zotero.getMainWindow?.()?.alert?.(`Mktero: ${message}`);
    }
}

async function copySourcedMarkdown(itemID, target) {
    try {
        const presentation = runtime.presenter?.get(itemID)
            || runtime.presenter?.getForSourceItem?.(itemID);
        const model = presentation?.model;
        if (model?.status !== 'ready') {
            throw new Error('The Markdown document is unavailable');
        }
        const snippet = createEvidenceSnippet({
            markdown: model.markdown,
            sourceMap: model.sourceMap,
            figureMap: model.figureMap,
            target,
        });
        if (typeof runtime.evidenceReference?.resolve !== 'function'
            || typeof runtime.clipboard?.writeText !== 'function') {
            throw new Error('Sourced Markdown copy is unavailable');
        }
        const reference = await runtime.evidenceReference.resolve(
            itemID,
            snippet.pageIndexes
        );
        const markdown = formatEvidenceMarkdown(
            snippet,
            reference,
            runtimeTranslate
        );
        // The quote as a Zotero note shows it: its formulas typeset, its
        // escaped punctuation as text, and its source as a link.
        const html = zoteroNoteMarkdownHTML(markdown);
        if (html && typeof runtime.clipboard.writeRich === 'function') {
            await runtime.clipboard.writeRich({ text: markdown, html });
            return;
        }
        await runtime.clipboard.writeText(markdown);
    }
    catch (error) {
        logMkteroError(error);
        throw error;
    }
}

// `html`, when given, goes on the clipboard beside the text, so a table or a
// formula pasted into a Zotero note keeps its structure. An application that
// reads HTML gets that markup too; one that reads only text gets the text.
async function copyCode(code, { html = '' } = {}) {
    try {
        if (typeof code !== 'string'
            || typeof runtime.clipboard?.writeText !== 'function') {
            throw new Error('Code copy is unavailable');
        }
        if (html && typeof runtime.clipboard.writeRich === 'function') {
            await runtime.clipboard.writeRich({ text: code, html });
            return;
        }
        await runtime.clipboard.writeText(code);
    }
    catch (error) {
        logMkteroError(error);
        throw error;
    }
}

// Windows lets one program open the clipboard at a time, and Firefox drops a
// copy made while another program holds it without reporting an error. The
// reader checks its copies there. Other platforms do not lose copies this
// way, so the reader copies as before and the clipboard is never read.
// Reads fail routinely while another program holds the clipboard; the
// reader retries them, so they are not logged.
function readerCopyDeliveryHooks() {
    if (!mkteroIsWindows()) return {};
    return {
        onReadClipboard: () => {
            if (typeof runtime.clipboard?.readText !== 'function') {
                throw new Error('Clipboard read is unavailable');
            }
            return runtime.clipboard.readText();
        },
        onWriteClipboard: (text, { html = '' } = {}) => {
            if (typeof runtime.clipboard?.writeText !== 'function') {
                throw new Error('Clipboard write is unavailable');
            }
            // A rewrite keeps the note HTML the copy had, so a paste into a
            // Zotero note still renders its formulas.
            if (html && typeof runtime.clipboard.writeRich === 'function') {
                return runtime.clipboard.writeRich({ text, html });
            }
            return runtime.clipboard.writeText(text);
        },
    };
}

async function runMarkdownAnnotationAction(action, ...args) {
    try {
        const handler = runtime.localAnnotations?.[action];
        if (typeof handler !== 'function') {
            throw new Error('Markdown annotation actions are unavailable');
        }
        return await handler.call(runtime.localAnnotations, ...args);
    }
    catch (error) {
        logMkteroError(error);
        throw error;
    }
}

function conversionProgressLog(progress, resumingTask = false) {
    if (progress >= CONVERSION_PROGRESS.COMPLETE) {
        return 'conversion result available';
    }
    if (progress >= CONVERSION_PROGRESS.RESTORING_FIGURES) {
        return 'restoring figures';
    }
    if (progress >= CONVERSION_PROGRESS.PREPARING_DOCUMENT) {
        return 'preparing Markdown from the conversion result';
    }
    if (progress >= CONVERSION_PROGRESS.DOWNLOADING) {
        return 'conversion parsing finished; downloading the result';
    }
    if (resumingTask) {
        return 'resuming an uploaded conversion task; PDF upload skipped';
    }
    if (progress >= CONVERSION_PROGRESS.PARSING) {
        return 'PDF upload completed; conversion service is parsing';
    }
    if (progress >= CONVERSION_PROGRESS.UPLOADING) {
        return 'uploading PDF to conversion service';
    }
    if (progress >= CONVERSION_PROGRESS.PREPARING) {
        return 'preparing conversion request';
    }
    return 'preparing the local PDF';
}

function abortConversion(itemID) {
    runtime.pdfIndexOperations.abort(itemID);
}

function abortAllConversions() {
    runtime.conversionBatch?.cancel();
    cancelBackgroundContinuations();
    runtime.conversionRuns?.abortAll('shutdown');
    runtime.pdfIndexOperations.abortAll();
    if (runtime.conversionActivity?.clearAll()) {
        refreshMarkdownReadinessColumn(Zotero);
    }
    runtime.conversionProgress?.cancel();
    runtime.conversionProgress?.dispose();
    disposeProgressButtons();
}

function trackPDFIndexTask(tracker, itemID, options, locator) {
    const task = locator.prepare(itemID, options);
    return tracker.track(itemID, options.signal, task);
}

function preparePDFIndexForItem(itemID, options, locator) {
    const prepare = () => trackPDFIndexTask(runtime.pdfIndexOperations, itemID, options, locator);
    const task = runtime.cacheLifecycle
        ? runtime.cacheLifecycle.use(prepare, { itemID })
        : prepare();
    void Promise.resolve(task).then(index => {
        applyPdfOutlineToOpenMarkdown(itemID, index?.outline);
    }).catch(() => {});
    return task;
}

function applyPdfOutlineToOpenMarkdown(itemID, outline) {
    const presentation = runtime.presenter?.get(itemID)
        || runtime.presenter?.getForSourceItem?.(itemID);
    if (!presentation || presentation.closed) return;
    runtime.presenter.update(presentation, {
        pdfOutline: Array.isArray(outline) ? outline : [],
    });
}

function registerMainWindowContextMenu(window) {
    if (!window || !runtime.id || runtime.contextMenus.has(window)) return;
    const disposeItemMenu = registerItemContextMenu({
        zotero: Zotero,
        window,
        rootURI: runtime.rootURI,
        onOpen: itemID => openItemAsMarkdown(itemID, { ownerWindow: window }),
        probeLLMCache: (attachment, options) => runtime.importService?.probe(attachment, options),
        onImportLLMCache: itemID => openItemAsMarkdown(itemID, {
            ownerWindow: window,
            operation: 'import-llm-cache', localOnly: true, entryPoint: 'llm-cache-import',
        }),
        onPrepare: prepareSelectedMarkdown,
        onExport: (action, targets) => exportSelectedDocuments(action, targets, {
            ownerWindow: window,
        }),
        onOpenSavedNote: noteID => openSavedMarkdownNote(noteID, window),
        isPreparing: isItemPreparing,
        hasMarkdown: itemHasReadableMarkdownItem,
        isSavedMarkdownNote: item => (
            runtime.savedMarkdownStore?.isSavedMarkdownNote(item) || false
        ),
        onError: handleOpenError,
        translate: runtimeTranslate,
    });
    const disposeCollectionMenu = registerCollectionContextMenu({
        zotero: Zotero,
        window,
        onPrepare: prepareSelectedMarkdown,
        onExport: (action, targets) => exportSelectedDocuments(action, targets, {
            ownerWindow: window,
        }),
        confirm: (action, details) => confirmCollectionAction(window, action, details),
        hasMarkdown: itemHasReadableMarkdownItem,
        onError: handleOpenError,
        translate: runtimeTranslate,
    });
    if (!disposeItemMenu && !disposeCollectionMenu) return;
    runtime.contextMenus.set(window, () => {
        disposeItemMenu?.();
        disposeCollectionMenu?.();
    });
}

function disposeMainWindowContextMenu(window) {
    const dispose = runtime.contextMenus.get(window);
    if (!dispose) return;
    runtime.contextMenus.delete(window);
    dispose();
}

function disposeAllContextMenus() {
    for (const dispose of runtime.contextMenus.values()) dispose();
    runtime.contextMenus.clear();
}

// Zotero.logError reads `this`. Call both as methods of Zotero: a detached
// call throws, and on a conversion failure that throw left the tab on its
// progress screen instead of showing the error.
function debugMktero(message) {
    runtime.diagnosticLog?.record('debug', message);
    Zotero.debug?.(message);
}

function logMkteroError(error) {
    runtime.diagnosticLog?.recordError(error);
    Zotero.logError?.(error);
}

function recordDiagnosticJob(job) {
    runtime.diagnosticLog?.recordJob(job);
}

// The last conversion failure of each PDF, so a report opened from the
// error card or the Help menu can name the error without the user copying it.
function rememberConversionFailure(itemID, error) {
    if (!itemID || !error || isCancellation(error)) return;
    conversionFailures.set(itemID, {
        code: typeof error.code === 'string' ? error.code : '',
        serviceCode: typeof error.errorCode === 'string' ? error.errorCode : '',
    });
}

function registerDiagnosticMenu(window) {
    if (!window || !runtime.id || runtime.diagnosticMenus.has(window)) return;
    const dispose = registerDiagnosticMenuItem({
        window,
        translate: runtimeTranslate,
        onCommand: () => {
            const tab = runtime.presenter?.getSelected(window);
            return openDiagnosticReport(window, {
                source: DIAGNOSTIC_SOURCES.HELP_MENU,
                readerView: tab?.view,
                itemID: selectedDiagnosticItemID({
                    zotero: Zotero,
                    window,
                    sourceItemForTab: () => tab?.model.sourceItemID,
                }),
            });
        },
        onError: logMkteroError,
    });
    if (dispose) runtime.diagnosticMenus.set(window, dispose);
}

function disposeDiagnosticMenu(window) {
    const dispose = runtime.diagnosticMenus.get(window);
    if (!dispose) return;
    runtime.diagnosticMenus.delete(window);
    dispose();
}

function disposeDiagnosticMenus() {
    for (const dispose of runtime.diagnosticMenus.values()) dispose();
    runtime.diagnosticMenus.clear();
}

function openDiagnosticReport(ownerWindow, {
    source = DIAGNOSTIC_SOURCES.HELP_MENU,
    itemID = null,
    returnFocus = null,
    readerView = null,
} = {}) {
    const document = ownerWindow?.document;
    const parent = document?.documentElement;
    if (!document || !parent) return null;
    const context = itemID ? { itemID } : null;
    const failure = itemID ? conversionFailures.get(itemID) || null : null;
    return openDiagnosticReportDialog({
        document,
        parent,
        translate: runtimeTranslate,
        returnFocus,
        readerView,
        buildReport: input => buildDiagnosticPackage(input, {
            source,
            context,
            failure,
        }),
        copyText: text => runtime.clipboard.writeText(text),
        saveText: (fileName, text) => saveDiagnosticText({
            createFilePicker: createZoteroFilePicker,
            ioUtils: IOUtils,
            ownerWindow,
            fileName,
            text,
            translate: runtimeTranslate,
        }),
        openIssue: () => Zotero.launchURL(MKTERO_NEW_ISSUE_URL),
    });
}

function reportProblemForItem(itemID, documentID = itemID) {
    return ({ source, returnFocus } = {}) => {
        const tab = runtime.presenter?.get(documentID);
        return openDiagnosticReport(tab?.owner ?? Zotero.getMainWindow?.(), {
            source, itemID, returnFocus, readerView: tab?.view,
        });
    };
}

async function buildDiagnosticPackage(input, { source, context, failure }) {
    const generatedAt = new Date().toISOString();
    const environment = await readDiagnosticEnvironment({
        zotero: Zotero,
        services: typeof Services === 'undefined' ? null : Services,
        context,
        activeParserProfile: runtime.presenter?.get(context?.itemID)?.model?.parserProfile,
    });
    const report = buildDiagnosticReport({
        environment,
        logEntries: runtime.diagnosticLog?.entries() || [],
        jobs: runtime.diagnosticLog?.jobs() || [],
        note: input?.note,
        source,
        failure,
        generatedAt,
    });
    return {
        text: serializeDiagnosticReport(report),
        fileName: diagnosticReportFileName(generatedAt),
        summary: summarizeDiagnosticReport(report, runtimeTranslate),
    };
}

async function readLocalImportPDF(filePath) {
    const info = await IOUtils.stat(filePath);
    if (info.type !== 'regular' || !Number.isSafeInteger(info.size)
        || info.size < 1 || info.size > LLM_CACHE_LIMITS.maxPDFBytes) {
        throw new LLMCacheError('LLM_CACHE_RESOURCE_LIMIT', 'The local PDF exceeds the import limit');
    }
    return IOUtils.read(filePath, { maxBytes: LLM_CACHE_LIMITS.maxPDFBytes + 1 });
}

function confirmLocalImportReparse() {
    const services = typeof Services === 'undefined' ? null : Services;
    return services?.prompt?.confirm?.(
        Zotero.getMainWindow(), runtimeTranslate('importLLM.reparse'),
        runtimeTranslate('importLLM.reparseConfirm')
    ) === true;
}

function handleOpenError(error) {
    if (isCancellation(error)) return;
    logMkteroError(error);
    const owner = Zotero.getMainWindow?.();
    owner?.alert?.(`Mktero: ${userFacingError(error)}`);
}

function createZoteroAbortController() {
    return createRuntimeAbortController({
        globalObject: globalThis,
        zotero: Zotero,
        services: typeof Services === 'undefined' ? null : Services,
    });
}

function mkteroIsWindows() {
    const services = typeof Services === 'undefined' ? null : Services;
    const os = services?.appinfo?.OS;
    if (os) return os === 'WINNT';
    return Zotero.isWin === true;
}

function createZoteroFilePicker() {
    if (typeof ChromeUtils === 'undefined') {
        throw new Error('The Zotero file picker is unavailable');
    }
    const { FilePicker } = ChromeUtils.importESModule(
        'chrome://zotero/content/modules/filePicker.mjs'
    );
    if (typeof FilePicker !== 'function') {
        throw new Error('The Zotero file picker is unavailable');
    }
    return new FilePicker();
}

function createZoteroPDFPrintSettings({ title = '' } = {}) {
    const PrintUtils = Zotero.getMainWindow?.()?.PrintUtils;
    if (typeof PrintUtils?.getPrintSettings !== 'function') {
        throw new Error('Zotero print settings are unavailable');
    }
    const settings = PrintUtils.getPrintSettings(
        PrintUtils.SAVE_TO_PDF_PRINTER || '',
        false,
        true
    );
    if (!settings) {
        throw new Error('Zotero print settings are unavailable');
    }
    settings.isInitializedFromPrinter = true;
    settings.isInitializedFromPrefs = true;
    settings.title = String(title || '');
    return settings;
}

function createMarkdownExportID() {
    return globalThis.crypto?.randomUUID?.()
        || String(Date.now()) + '-' + Math.random().toString(36).slice(2);
}

async function writeZoteroTemporaryFile({ name, data, tempRoot }) {
    tempRoot ||= PathUtils.tempDir
        || PathUtils.join(Zotero.Profile.dir, 'mktero-temp');
    const randomID = globalThis.crypto?.randomUUID?.()
        || String(Date.now()) + '-' + Math.random().toString(36).slice(2);
    const directory = PathUtils.join(tempRoot, 'mktero-note-' + randomID);
    const filePath = PathUtils.join(directory, String(name));
    await IOUtils.makeDirectory(tempRoot, { ignoreExisting: true });
    await IOUtils.makeDirectory(directory, { ignoreExisting: false });
    try {
        await IOUtils.write(filePath, data);
    }
    catch (error) {
        await IOUtils.remove(directory, {
            recursive: true,
            ignoreAbsent: true,
        }).catch(() => {});
        throw error;
    }
    return {
        path: filePath,
        file: zoteroFileFromPath(filePath),
        cleanup: () => IOUtils.remove(directory, {
            recursive: true,
            ignoreAbsent: true,
        }),
    };
}

async function replaceZoteroTranslationFile(path, data) {
    const suffix = globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2);
    const tmpPath = path + '.mktero-' + suffix + '.tmp';
    try {
        await IOUtils.write(path, data, { tmpPath });
    }
    catch (error) {
        await IOUtils.remove(tmpPath, { ignoreAbsent: true }).catch(() => {});
        throw error;
    }
}

function zoteroFileFromPath(path) {
    if (Zotero.File?.pathToFile) return Zotero.File.pathToFile(path);
    if (typeof Components !== 'undefined') {
        const file = Components.classes['@mozilla.org/file/local;1']
            .createInstance(Components.interfaces.nsIFile);
        file.initWithPath(path);
        return file;
    }
    return path;
}

function registerReaderToolbarAction() {
    if (!runtime.id) return;
    runtime.disposeToolbar = registerReaderToolbar({
        zotero: Zotero,
        pluginID: runtime.id,
        onOpen: openReaderAsMarkdown,
        onOpenSelection: openPdfSelectionAsMarkdown,
        isMarkdownReady: (reader, options) => itemHasReadableMarkdownItem(
            Zotero.Items?.get?.(reader?.itemID), options
        ),
        onSelectionUnresolved: message => showSelectionNotice(message),
        onPDFReaderAvailable: reader => (
            runtime.localAnnotations?.synchronizePending(
                reader.itemID,
                { reader }
            )
        ),
        onError: handleOpenError,
        translate: runtimeTranslate,
    });
}

async function openExcerptMarkdown(row, { isCurrent, getViewports, ownerWindow }) {
    const itemID = row.pdfID;
    const pages = pdfSelectionPagesFromAnnotation(row.source);
    if (!pages) return false;
    try {
        const canUseLive = presentation => presentation?.model.status === 'ready'
            && presentation.model.renderMode !== 'html';
        const presenter = runtime.presenter;
        if (!presenter || isItemPreparing(itemID)) return false;
        const initial = presenter.getForSourceItem(itemID);
        if (initial && !canUseLive(initial) && initial.model.status !== 'error') return false;
        const cached = !canUseLive(initial)
            ? await runtime.service.readCached(itemID, { offline: true })
            : null;
        const source = canUseLive(initial) ? initial.model : cached;
        if (!source) return false;

        let viewports;
        if (source.sourceMap?.length) {
            try {
                viewports = await getViewports(pages.map(page => page.pageIndex));
            }
            catch (error) {
                logMkteroError(error);
            }
        }
        const resolveRange = document => resolveResearchExcerptRange({
            source: document,
            pages,
            text: row.text,
            rectForBBox: viewports && ((pageIndex, bbox) => (
                normalizedBBoxToPDFRect(bbox, viewports.get(pageIndex))
            )),
        });
        if (!await isCurrent() || isItemPreparing(itemID)) return false;
        const current = presenter.getForSourceItem(itemID);
        if (canUseLive(current)) {
            const range = resolveRange(current.model);
            if (!range || !presenter.selectPresentation(current, ownerWindow)) return false;
            presenter.update(current, excerptRevealChanges(range));
            return true;
        }
        if (!cached || (current && current.model.status !== 'error') || !resolveRange(cached)) return false;
        return await openItemAsMarkdown(itemID, {
            ownerWindow,
            entryPoint: 'research-note-excerpt',
            cachedSelection: { result: cached, resolveRange, isCurrent },
        });
    }
    catch (error) {
        if (!isExpectedNoteRefusal(error)) logMkteroError(error);
        return false;
    }
}

function excerptRevealChanges(range) {
    return {
        restoreReadingMode: null,
        translationView: 'original',
        revealMarkdownOffset: range.markdownFrom,
        revealMarkdownTo: range.markdownTo,
    };
}

async function openPdfSelectionAsMarkdown(reader, annotation, report) {
    const result = await revealPdfSelectionAsMarkdown({
        reader,
        annotation,
        loadSource: loadSelectionSource,
        rectForBBox: (pageIndex, bbox) => normalizedBBoxToPDFRect(
            bbox,
            readerPageViewport(reader, pageIndex)
        ),
        queueReveal: queueSelectionReveal,
        openMarkdown: async itemID => {
            try {
                await openItemAsMarkdown(itemID, {
                    ownerWindow: readerMainWindow(reader),
                    entryPoint: 'reader-selection',
                });
                return finishSelectionReveal(itemID);
            }
            catch (error) {
                runtime.pendingSelectionReveals?.delete(itemID);
                throw error;
            }
        },
    });
    if (result.status !== 'opened') {
        report(runtimeTranslate('readerSelection.unresolved'));
    }
    return result;
}

function queueSelectionReveal(itemID, sourceRange) {
    runtime.pendingSelectionReveals?.set(itemID, sourceRange);
}

function consumeSelectionRevealChanges(itemID, model) {
    const sourceRange = runtime.pendingSelectionReveals?.get(itemID);
    if (!sourceRange) return {};
    runtime.pendingSelectionReveals.delete(itemID);
    const target = selectionRevealChanges(model, sourceRange);
    if (!target) return {};
    return {
        restoreReadingMode: null,
        translationView: target.view,
        revealMarkdownOffset: target.offset,
        ...(Number.isSafeInteger(target.to) && target.to > target.offset
            ? { revealMarkdownTo: target.to }
            : {}),
        ...(target.view !== 'original' ? { correctionMode: false } : {}),
    };
}

function applyPendingSelectionReveal(itemID) {
    const presentation = runtime.presenter?.get(itemID);
    if (!presentation || presentation.closed) {
        runtime.pendingSelectionReveals?.delete(itemID);
        return false;
    }
    if (presentation.model?.status !== 'ready'
        || presentation.model.renderMode === 'html') {
        return false;
    }
    const changes = consumeSelectionRevealChanges(itemID, presentation.model);
    if (!Object.keys(changes).length) return false;
    runtime.presenter.update(presentation, changes);
    return true;
}

function finishSelectionReveal(itemID) {
    if (applyPendingSelectionReveal(itemID)) return true;
    if (!runtime.pendingSelectionReveals?.has(itemID)) return true;
    const presentation = runtime.presenter?.get(itemID);
    if (presentation?.model?.status === 'ready') {
        runtime.pendingSelectionReveals.delete(itemID);
        return false;
    }
    return true;
}

// Use the key resolved for this attachment, including any per-PDF selection.
function cachedSelectionSource(cached) {
    if (typeof cached.markdown !== 'string' || !Array.isArray(cached.sourceMap)) {
        return null;
    }
    const baseSource = {
        markdown: cached.markdown,
        sourceMap: cached.sourceMap,
        documentLength: cached.markdown.length,
    };
    try {
        const stored = runtime.revisionStore?.load?.(cached.cacheKey);
        if (!stored || typeof stored.then !== 'function') return baseSource;
        return stored.then(revision => {
            if (!revision) return baseSource;
            try {
                const corrected = snapshotStoredMarkdownRevision(revision, cached.cacheKey);
                if (typeof corrected.markdown !== 'string'
                    || !Array.isArray(corrected.sourceMap)) {
                    return null;
                }
                return {
                    markdown: corrected.markdown,
                    sourceMap: corrected.sourceMap,
                    documentLength: corrected.markdown.length,
                };
            }
            catch (error) {
                logMkteroError(error);
                return isInvalidMarkdownRevisionError(error) ? baseSource : null;
            }
        }, error => {
            logMkteroError(error);
            return baseSource;
        });
    }
    catch (error) {
        logMkteroError(error);
        return baseSource;
    }
}

// A selection reveal may run before any tab is open, so this must resolve the
// current hosted entry itself instead of trusting presentation state. It never
// converts: a hosted lookup only asks which model the paper follows, and an
// offline lookup still reads a retained entry.
async function loadSelectionSource(itemID, { signal } = {}) {
    const presentation = runtime.presenter?.get(itemID);
    const model = presentation?.model;
    if (model?.status === 'ready'
        && model.renderMode !== 'html'
        && Array.isArray(model.sourceMap)
        && typeof model.markdown === 'string') {
        return {
            markdown: model.markdown,
            sourceMap: model.sourceMap,
            documentLength: model.markdown.length,
        };
    }
    const run = runtime.conversionRuns?.get?.(itemID);
    if (run?.promise) {
        try {
            await run.promise;
        }
        catch {
            return null;
        }
        return loadSelectionSource(itemID, { signal });
    }
    if (!getMinerUCacheEnabled(Zotero) || !runtime.cache || !runtime.revisionStore) return null;
    const item = Zotero.Items?.get?.(itemID) || await Zotero.Items?.getAsync?.(itemID);
    const imported = runtime.importReadiness
        ? await runtime.importReadiness.validate(item, {
            allowProviderFallback: getConversionProvider(Zotero) === CONVERSION_PROVIDER_MINERU,
        }) : { selected: false };
    if (!imported.selected && getConversionProvider(Zotero) !== CONVERSION_PROVIDER_MISTRAL) {
        const cached = await runtime.extractor.readCached(itemID, { signal });
        return cached?.cacheKey ? cachedSelectionSource(cached) : null;
    }
    const cacheKey = imported.selected ? imported.cacheKey : runtime.readiness?.cacheKeyForAny?.(
        readinessItem(item), currentConversionParserProfiles()
    );
    if (typeof cacheKey !== 'string') return null;
    const cached = await runtime.cache.get(cacheKey);
    if (!cached || typeof cached.markdown !== 'string' || !Array.isArray(cached.sourceMap)) {
        return null;
    }
    const baseSource = {
        markdown: cached.markdown,
        sourceMap: cached.sourceMap,
        documentLength: cached.markdown.length,
    };
    let stored;
    try {
        stored = await runtime.revisionStore.load(cacheKey);
    }
    catch (error) {
        // A document whose corrections cannot be read opens with the original
        // result, so the selection maps onto that text.
        logMkteroError(error);
        return baseSource;
    }
    if (!stored) return baseSource;
    try {
        const corrected = snapshotStoredMarkdownRevision(stored, cacheKey);
        if (typeof corrected.markdown !== 'string' || !Array.isArray(corrected.sourceMap)) {
            return null;
        }
        return {
            markdown: corrected.markdown,
            sourceMap: corrected.sourceMap,
            documentLength: corrected.markdown.length,
        };
    }
    catch (error) {
        logMkteroError(error);
        return isInvalidMarkdownRevisionError(error) ? baseSource : null;
    }
}

function showSelectionNotice(message) {
    const progressWindow = new Zotero.ProgressWindow();
    progressWindow.changeHeadline(runtimeTranslate('toolbar.openMarkdown'));
    progressWindow.addDescription(message);
    progressWindow.show();
    progressWindow.startCloseTimer(4000);
}

function runtimeTranslate(key, variables) {
    return runtime.localization?.t(key, variables)
        ?? translateEnglish(key, variables);
}

function userFacingError(error) {
    if (error?.code === 'CITATION_PARENT_REQUIRED') {
        return runtimeTranslate('error.citationParentRequired');
    }
    if (error instanceof MinerUConfigurationError) {
        return runtimeTranslate('error.apiTokenMissing');
    }
    if (error instanceof MistralConfigurationError) {
        return runtimeTranslate('error.apiTokenMissing');
    }
    return localizeConversionError(error, runtimeTranslate);
}

function initializeCitationGraph(localization) {
    if (typeof Zotero.Search !== 'function') return;
    try {
        const citationCache = createZoteroCitationGraphCache({
            zotero: Zotero,
            ioUtils: IOUtils,
            pathUtils: PathUtils,
        });
        const citationLibrary = createZoteroCitationLibrary(Zotero);
        const citationGraph = new CitationGraph({
            library: citationLibrary,
            providers: [{
                id: 'semantic-scholar',
                client: new SemanticScholarClient({
                    createAbortController: createZoteroAbortController,
                    requestTimeoutMs: 6_000,
                    maxRetryAttempts: 2,
                }),
                getAPIKey: () => '',
            }, {
                id: 'open-citations',
                client: new OpenCitationsClient({
                    createAbortController: createZoteroAbortController,
                    maxRetryAttempts: 2,
                }),
                getAPIKey: () => '',
            }, {
                id: 'openalex',
                client: new OpenAlexClient({
                    createAbortController: createZoteroAbortController,
                    maxRetryAttempts: 2,
                }),
                getAPIKey: () => '',
            }],
            cache: citationCache,
            createCacheKey: createCitationCacheKey,
            onCacheError: error => logMkteroError(error),
        });
        runtime.citationCache = citationCache;
        runtime.citationLibrary = citationLibrary;
        runtime.citationGraph = citationGraph;
        runtime.citationPresenter = new CitationGraphModalPresenter({
            zotero: Zotero,
            graph: citationGraph,
            library: citationLibrary,
            onOpenPaper: openCitationPaperWithMktero,
            getLibraryName: libraryID => (
                Zotero.Libraries?.get?.(libraryID)?.name
                || runtimeTranslate('graph.title')
            ),
            createAbortController: createZoteroAbortController,
            localization,
        });
    }
    catch (error) {
        logMkteroError(error);
        runtime.citationCache = null;
        runtime.citationLibrary = null;
        runtime.citationGraph = null;
        runtime.citationPresenter = null;
    }
}

function initializeReferenceImport() {
    try {
        const referenceLibrary = createZoteroReferenceLibrary(Zotero);
        const semanticScholarClient = new SemanticScholarClient({
            createAbortController: createZoteroAbortController,
            requestTimeoutMs: 6_000,
            maxRetryAttempts: 2,
        });
        const openAlexClient = new OpenAlexClient({
            createAbortController: createZoteroAbortController,
            requestTimeoutMs: 6_000,
            maxRetryAttempts: 2,
        });
        const openAccessResolver = createOpenAccessResolver({
            semanticScholarClient,
            openAlexClient,
        });
        const referenceImportService = createReferenceImportService({
            library: referenceLibrary,
            openAccessResolver,
            metadataClient: openAlexClient,
            createAbortController: createZoteroAbortController,
        });
        runtime.referenceLibrary = referenceLibrary;
        runtime.referenceImportService = referenceImportService;
        runtime.disposeReferenceObserver = registerReferenceIndexObserver(
            Zotero,
            () => referenceImportService.invalidate(),
            error => logMkteroError(error)
        );
    }
    catch (error) {
        logMkteroError(error);
        runtime.referenceLibrary = null;
        runtime.referenceImportService = null;
    }
}

function registerReferenceIndexObserver(zotero, onChange, onError) {
    if (typeof zotero?.Notifier?.registerObserver !== 'function') {
        return () => {};
    }
    let active = true;
    const observer = {
        notify(_event, type) {
            if (!active || type !== 'item') return;
            try {
                onChange?.();
            }
            catch (error) {
                onError?.(error);
            }
        },
    };
    const observerID = zotero.Notifier.registerObserver(
        observer,
        ['item'],
        'mktero-reference-index'
    );
    return () => {
        if (!active) return;
        active = false;
        zotero.Notifier.unregisterObserver?.(observerID);
    };
}
