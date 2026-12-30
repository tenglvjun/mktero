import {
    createReaderOption,
    createReaderPicker,
    createReaderSwitch,
    navigateReaderOptions,
} from './reader-controls.js';
import { createSourceComparisonPanel } from './source-comparison-panel.js';
import { createParsingOptionsDialog } from './mineru-options-dialog.js';
import { localizeConversionError } from './provider-neutral-copy.js';
import { createInlineMarkdownEditor } from '../editor/inline-markdown-editor.js';
import { projectSourceAnnotation } from '../editor/translation-presentation.js';
import { searchMarkdownDocument } from '../markdown/markdown-document-search.js';
import { navigationShortcutLabels } from './reader-shortcuts.js';
import {
    enhanceRenderedCodeBlocks,
    enhanceRenderedMathBlocks,
} from '../editor/inline-rendering.js';
import {
    enhanceRenderedTableBlocks,
} from '../editor/table-copy-actions.js';
import {
    annotationPageLabel,
    safeAnnotationColor,
} from '../editor/pdf-annotations.js';
import {
    createEmptyAnnotationOverlay,
} from '../core/markdown-annotation-overlay.js';
import {
    collectMatchedAnnotationRanges,
    protectEditableBlocksWithAnnotations,
} from '../core/markdown-revision-session.js';
import {
    assertMarkdownAnnotationSegmentLimit,
    createMarkdownAnnotationTextQuote,
    createPDFAnnotationTextParts,
    mappedPageSelection,
    markdownAnnotationRangeMatchesSource,
    MarkdownLocalAnnotations,
} from '../core/markdown-local-annotations.js';
import {
    resolvePDFPageIndexHint,
    resolveSourceMapRegion,
    isValidSourceLocation,
} from '../core/markdown-source-map.js';
import {
    AI_TARGET_LANGUAGES,
    isSupportedAITargetLanguage,
} from '../config/ai-preferences.js';
import {
    getMarkdownReaderAlignmentCss,
    getMarkdownReaderDoubleClickCorrection,
    getMarkdownReaderFontFamily,
    getMarkdownReaderLineHeightCss,
    getMarkdownReaderWidthCss,
    MARKDOWN_READER_ALIGNMENT_DEFAULT,
    MARKDOWN_READER_ALIGNMENT_OPTIONS,
    MARKDOWN_READER_FONT_DEFAULT,
    MARKDOWN_READER_FONT_OPTIONS,
    MARKDOWN_READER_FONT_SIZE_DEFAULT as DEFAULT_READER_FONT_SIZE,
    MARKDOWN_READER_FONT_SIZE_MAX as MAX_READER_FONT_SIZE,
    MARKDOWN_READER_FONT_SIZE_MIN as MIN_READER_FONT_SIZE,
    MARKDOWN_READER_FONT_WEIGHT_DEFAULT,
    MARKDOWN_READER_FONT_WEIGHT_OPTIONS,
    MARKDOWN_READER_THEME_DEFAULT,
    MARKDOWN_READER_THEME_OPTIONS,
    MARKDOWN_READER_LINE_HEIGHT_DEFAULT,
    MARKDOWN_READER_LINE_HEIGHT_OPTIONS,
    MARKDOWN_READER_NOTES_WIDTH_DEFAULT,
    MARKDOWN_READER_NOTES_WIDTH_MAX,
    MARKDOWN_READER_NOTES_WIDTH_MIN,
    MARKDOWN_READER_OUTLINE_WIDTH_DEFAULT,
    MARKDOWN_READER_OUTLINE_WIDTH_MAX,
    MARKDOWN_READER_OUTLINE_WIDTH_MIN,
    MARKDOWN_READER_SOURCE_PEEK_DEFAULT,
    MARKDOWN_READER_WIDTH_DEFAULT,
    MARKDOWN_READER_WIDTH_OPTIONS,
    normalizeMarkdownReaderAlignment,
    normalizeMarkdownReaderFont,
    normalizeMarkdownReaderFontSize,
    normalizeMarkdownReaderFontWeight,
    normalizeMarkdownReaderTheme,
    normalizeMarkdownReaderLineHeight,
    normalizeMarkdownReaderPanelLayout,
    normalizeMarkdownReaderSourcePeek,
    normalizeMarkdownReaderWidth,
    resolveMarkdownReaderTheme,
} from '../config/reader-preferences.js';
import {
    NOTE_ANNOTATION_NOT_IN_PDF,
    NOTE_EDITOR_UNAVAILABLE,
    NOTE_SELECTION_NOT_LOCATED,
    NOTE_TARGET_CHANGED,
    noteBridgeError,
} from '../core/zotero-note-bridge.js';
import { createZoteroNotesPanel } from './zotero-notes-panel.js';
import {
    accessibleAnnotationText,
    annotationSynchronizationLabelKey,
    comparePdfAnnotations,
} from '../core/pdf-annotation.js';
import {
    createEmptyNoteListFilter,
    filterNoteList,
    findActiveNoteOffset,
    reconcileNoteListFilter,
} from './note-list-filter.js';
import { createLocalization } from '../i18n/localization.js';
import { comparisonFigureCaptions } from '../figures/figure-analysis.js';
import { findGitHubRepositories } from '../markdown/github-repository-links.js';
import { safeMarkdownLinkURL } from '../markdown/markdown-html.js';
import {
    computeAlignedMarkdownOutline,
    headingLevelsForDocumentStructure,
    computeDocumentFigures,
    computeMarkdownAssetOutline,
    computeMarkdownCitations,
    computeMarkdownFootnotes,
    computeMarkdownFragmentIndex,
    computeVisibleChromeRanges,
    createMarkdownAnalysisCache,
} from '../markdown/markdown-analysis-cache.js';
import {
    createVisibleMarkdownTextIndex,
    expandMarkdownRangeToMathBoundaries,
    visibleMarkdownTextForRanges,
    imageDescriptionSource,
    legacyMathEmphasisVisibleTextForRanges,
    noteMathSegmentsForRanges,
} from '../markdown/markdown-visible-text.js';
import {
    createMarkdownFragmentID,
    createMarkdownReadingPositionAnchor,
    resolveMarkdownReadingPosition,
} from '../markdown/markdown-outline.js';
import {
    selectSourcePeek,
    sourcePeekKey,
} from '../core/source-peek.js';
import {
    appendInlineMathText,
    appendRenderedMarkdown,
    renderedPlainText,
} from '../editor/rendered-markdown-dom.js';
import {
    collectMarkdownTranslationBlocks,
    createTranslationReadingPositionAnchor,
    isStandaloneDisplayMath,
    mapComparisonRangeToSource,
    mapSourceRangeToComparison,
    mapSourceRangeToTranslation,
    resolveTranslationReadingPosition,
} from '../markdown/markdown-translation-blocks.js';
import {
    indexTranslationSections,
    missingTranslationIDs,
    MAX_DOCUMENT_TRANSLATION_BLOCKS,
    MAX_SCOPED_SOURCE_BLOCKS,
    viewportCandidates,
} from '../markdown/translation-scope.js';
import { createViewportTranslation } from './viewport-translation.js';
import {
    createLucideIcon,
    LUCIDE_ICONS,
} from '../icons/lucide-icon.js';
import { createConfirmationDialog } from './confirmation-dialog.js';
import { createLoadingPresentation } from './markdown-loading-state.js';
import { openMarkdownPrintPreview } from './markdown-print-preview.js';
import {
    mergeLandmarks,
    nextLandmark,
    previousLandmark,
} from './landmark-navigation.js';
import {
    isCopyShortcut,
    isNextAssetShortcut,
    isNextHeadingShortcut,
    isNextNoteShortcut,
    isPreviousAssetShortcut,
    isPreviousHeadingShortcut,
    isPreviousNoteShortcut,
    isShortcutsPanelShortcut,
} from './shortcut-matchers.js';
import { readerShortcutGroups } from './reader-shortcuts.js';

const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const BUNDLED_MARKDOWN_STYLES = typeof __MKTERO_MARKDOWN_STYLES__ === 'string'
    ? __MKTERO_MARKDOWN_STYLES__
    : null;
const DOCUMENT_ACTION_STATUS_TIMEOUT_MS = 5_000;
// One stable identity for "no ranges", so an unchanged reading mode keeps the
// same outline inputs and the outline list is not rebuilt for nothing.
const NO_OUTLINE_RANGES = Object.freeze([]);
const DOCUMENT_ACTION_FEEDBACK = Object.freeze({
    saveSnapshot: Object.freeze({
        progress: 'viewer.snapshotSaving',
        success: 'viewer.snapshotSaved',
        failure: 'viewer.snapshotSaveFailed',
    }),
    exportMarkdown: Object.freeze({
        progress: 'viewer.markdownExporting',
        success: 'viewer.markdownExported',
        failure: 'viewer.markdownExportFailed',
        neutralStatus: 'cancelled',
    }),
    exportObsidian: Object.freeze({
        progress: 'viewer.obsidianExporting',
        success: 'viewer.obsidianExported',
        failure: 'viewer.obsidianExportFailed',
        neutralStatus: 'cancelled',
    }),
    exportEpub: Object.freeze({
        progress: 'viewer.epubExporting',
        success: 'viewer.epubExported',
        failure: 'viewer.exportEpubFailed',
        neutralStatus: 'cancelled',
    }),
    savePDF: Object.freeze({
        progress: 'viewer.savePDFPreparing',
        success: 'viewer.savePDFSaved',
        failure: 'viewer.savePDFFailed',
        neutralStatuses: Object.freeze(['closed', 'cancelled']),
    }),
});
const WARNING_TOAST_TIMEOUT_MS = 5_000;
const TRANSLATION_TOAST_TIMEOUT_MS = 2_500;
const CORRECTION_UNDO_TIMEOUT_MS = 8_000;
const OUTLINE_SEGMENT_HEADINGS = 'headings';
const OUTLINE_SEGMENT_FIGURES = 'figures';
const OUTLINE_SEGMENT_ANNOTATIONS = 'annotations';
const OUTLINE_SEGMENTS = Object.freeze([
    OUTLINE_SEGMENT_HEADINGS,
    OUTLINE_SEGMENT_FIGURES,
    OUTLINE_SEGMENT_ANNOTATIONS,
]);
const OUTLINE_SEGMENT_LABEL_KEYS = Object.freeze({
    [OUTLINE_SEGMENT_HEADINGS]: 'viewer.outlineHeadings',
    [OUTLINE_SEGMENT_FIGURES]: 'viewer.outlineFigures',
    [OUTLINE_SEGMENT_ANNOTATIONS]: 'viewer.outlineAnnotations',
});
// Why a note cannot take an annotation, by the bridge's error code.
const ADD_TO_NOTE_ERROR_KEYS = new Map([
    [NOTE_EDITOR_UNAVAILABLE, 'notes.addToNoteNeedsNote'],
    [NOTE_TARGET_CHANGED, 'notes.addToNoteTargetChanged'],
    [NOTE_ANNOTATION_NOT_IN_PDF, 'notes.addToNoteNotInPDF'],
    [NOTE_SELECTION_NOT_LOCATED, 'notes.addToNoteNotLocated'],
]);
const SOURCE_PEEK_DELAY_MS = 80;
const DIALOG_THEME_PROPERTIES = [
    'surface', 'surface-raised', 'text', 'muted', 'border', 'border-subtle',
    'accent', 'accent-contrast', 'warning', 'shadow-float',
];
// Reading-pane width at or below which the Save and export button folds into
// the document actions menu. Measured in the reader preview: with the button,
// the English toolbar needs about 651px when the translated tab shows a long
// language name ("Portuguese (Brazil)"); without it, about 611px. 680px
// leaves room for the first case; the 620px container query that removes the
// dividers in ui/markdown.css is a separate, smaller step.
export const MARKDOWN_TOOLBAR_EXPORT_FOLD_WIDTH = 680;
const READING_POSITION_SAVE_DELAY_MS = 500;
const SIDE_PANEL_KEYBOARD_STEP = 16;
const SIDE_PANEL_RESIZE_ACTIVATION_DISTANCE = 4;
// Once a drag is under way, only a clearly vertical move (a scrollbar drag
// that slid sideways) cancels it. Ordinary hand drift must not.
const SIDE_PANEL_RESIZE_VERTICAL_CANCEL_DISTANCE = 48;
const SIDE_PANEL_RESIZE_VERTICAL_CANCEL_RATIO = 2;
const RESPONSIVE_SIDE_PANEL_BREAKPOINTS = Object.freeze({
    outline: 820,
    notes: 1120,
});
const LATIN_TRANSLATION_FONT_OPTIONS = createFontOptions([
    ['stix-two-text', 'viewer.fontSTIXTwoText',
        'var(--reader-translation-font-latin)'],
    ['georgia', 'viewer.fontGeorgia',
        'Georgia, Cambria, "Times New Roman", serif'],
    ['cambria', 'viewer.fontCambria',
        'Cambria, Georgia, "Times New Roman", serif'],
    ['times-new-roman', 'viewer.fontTimesNewRoman',
        '"Times New Roman", Georgia, Cambria, serif'],
]);
const TRANSLATION_FONT_OPTIONS = Object.freeze({
    'zh-CN': createFontOptions([
        ['noto-serif-sc', 'viewer.fontNotoSerifSC',
            'var(--reader-translation-font-zh-cn)'],
        ['source-han-serif-sc', 'viewer.fontSourceHanSerifSC',
            '"Source Han Serif SC", "Source Han Serif CN", "Noto Serif SC", "Songti SC", STSong, SimSun, serif'],
        ['songti-sc', 'viewer.fontSongtiSC',
            '"Songti SC", STSong, "Noto Serif SC", "Source Han Serif SC", SimSun, serif'],
        ['simsun', 'viewer.fontSimSun',
            'SimSun, "Noto Serif SC", "Source Han Serif SC", "Songti SC", STSong, serif'],
    ]),
    'zh-TW': createFontOptions([
        ['noto-serif-tc', 'viewer.fontNotoSerifTC',
            'var(--reader-translation-font-zh-tw)'],
        ['source-han-serif-tc', 'viewer.fontSourceHanSerifTC',
            '"Source Han Serif TC", "Source Han Serif TW", "Noto Serif TC", "Songti TC", PMingLiU, serif'],
        ['songti-tc', 'viewer.fontSongtiTC',
            '"Songti TC", "Noto Serif TC", "Source Han Serif TC", PMingLiU, serif'],
        ['pmingliu', 'viewer.fontPMingLiU',
            'PMingLiU, "Noto Serif TC", "Source Han Serif TC", "Songti TC", serif'],
    ]),
    'ja-JP': createFontOptions([
        ['noto-serif-jp', 'viewer.fontNotoSerifJP',
            'var(--reader-translation-font-ja)'],
        ['source-han-serif-jp', 'viewer.fontSourceHanSerifJP',
            '"Source Han Serif JP", "Noto Serif JP", "Yu Mincho", YuMincho, "Hiragino Mincho ProN", serif'],
        ['yu-mincho', 'viewer.fontYuMincho',
            '"Yu Mincho", YuMincho, "Noto Serif JP", "Source Han Serif JP", "Hiragino Mincho ProN", serif'],
        ['hiragino-mincho', 'viewer.fontHiraginoMincho',
            '"Hiragino Mincho ProN", "Hiragino Mincho Pro", "Noto Serif JP", "Source Han Serif JP", "Yu Mincho", serif'],
    ]),
    'ko-KR': createFontOptions([
        ['noto-serif-kr', 'viewer.fontNotoSerifKR',
            'var(--reader-translation-font-ko)'],
        ['source-han-serif-k', 'viewer.fontSourceHanSerifK',
            '"Source Han Serif K", "Noto Serif KR", AppleMyungjo, Batang, serif'],
        ['apple-myungjo', 'viewer.fontAppleMyungjo',
            'AppleMyungjo, "Noto Serif KR", "Source Han Serif K", Batang, serif'],
        ['batang', 'viewer.fontBatang',
            'Batang, "Noto Serif KR", "Source Han Serif K", AppleMyungjo, serif'],
    ]),
    'es-ES': LATIN_TRANSLATION_FONT_OPTIONS,
    'fr-FR': LATIN_TRANSLATION_FONT_OPTIONS,
    'pt-BR': LATIN_TRANSLATION_FONT_OPTIONS,
});
const SIDE_PANEL_CONFIG = Object.freeze({
    outline: Object.freeze({
        elementKey: 'outline',
        resizerKey: 'outlineResizer',
        toggleKey: 'outlineToggle',
        widthProperty: '--outline-width',
        defaultWidth: MARKDOWN_READER_OUTLINE_WIDTH_DEFAULT,
        minWidth: MARKDOWN_READER_OUTLINE_WIDTH_MIN,
        maxWidth: MARKDOWN_READER_OUTLINE_WIDTH_MAX,
        resizeDirection: 1,
        resizeClass: 'is-resizing-outline',
        collapsedClass: 'is-outline-collapsed',
        resizeLabelKey: 'viewer.outlineResize',
        collapseLabelKey: 'viewer.outlineCollapse',
        expandLabelKey: 'viewer.outlineExpand',
        collapseIcon: LUCIDE_ICONS.chevronLeft,
        expandIcon: LUCIDE_ICONS.chevronRight,
    }),
    notes: Object.freeze({
        elementKey: 'notes',
        resizerKey: 'notesResizer',
        toggleKey: 'notesToggle',
        widthProperty: '--notes-width',
        defaultWidth: MARKDOWN_READER_NOTES_WIDTH_DEFAULT,
        minWidth: MARKDOWN_READER_NOTES_WIDTH_MIN,
        maxWidth: MARKDOWN_READER_NOTES_WIDTH_MAX,
        resizeDirection: -1,
        resizeClass: 'is-resizing-notes',
        collapsedClass: 'is-notes-collapsed',
        resizeLabelKey: 'viewer.notesResize',
        collapseLabelKey: 'viewer.notesCollapse',
        expandLabelKey: 'viewer.notesExpand',
        collapseIcon: LUCIDE_ICONS.chevronRight,
        expandIcon: LUCIDE_ICONS.chevronLeft,
    }),
});
export function createMarkdownTabView({
    document,
    model,
    zotero,
    stylesheetText = BUNDLED_MARKDOWN_STYLES,
    editorFactory = createInlineMarkdownEditor,
    localization = createLocalization(),
    readerFont = MARKDOWN_READER_FONT_DEFAULT,
    readerFontSize = DEFAULT_READER_FONT_SIZE,
    onReaderFontChange = null,
    onReaderFontSizeChange = null,
    readerFontWeight = MARKDOWN_READER_FONT_WEIGHT_DEFAULT,
    readerTheme = MARKDOWN_READER_THEME_DEFAULT,
    onReaderFontWeightChange = null,
    onReaderThemeChange = null,
    readerLineHeight = MARKDOWN_READER_LINE_HEIGHT_DEFAULT,
    readerWidth = MARKDOWN_READER_WIDTH_DEFAULT,
    readerAlignment = MARKDOWN_READER_ALIGNMENT_DEFAULT,
    onReaderLineHeightChange = null,
    onReaderWidthChange = null,
    onReaderAlignmentChange = null,
    readerSourcePeek = MARKDOWN_READER_SOURCE_PEEK_DEFAULT,
    // The hint names this platform's history chord; the reader accepts both.
    navigationShortcuts = navigationShortcutLabels(),
    onReaderSourcePeekChange = null,
    sourcePeekDelay = SOURCE_PEEK_DELAY_MS,
    readingPositionDelay = READING_POSITION_SAVE_DELAY_MS,
    // The layout the reader left in the last tab, and where to report a
    // change the reader makes. Responsive collapsing is not reported.
    panelLayout = null,
    onPanelLayoutChange = null,
    onNativeSidebarChange = null,
}) {
    return new MarkdownTabView({
        document,
        model,
        zotero,
        stylesheetText,
        editorFactory,
        localization,
        readerFont,
        readerFontSize,
        onReaderFontChange,
        onReaderFontSizeChange,
        readerFontWeight,
        readerTheme,
        onReaderFontWeightChange,
        onReaderThemeChange,
        readerLineHeight,
        readerWidth,
        readerAlignment,
        onReaderLineHeightChange,
        onReaderWidthChange,
        onReaderAlignmentChange,
        readerSourcePeek,
        navigationShortcuts,
        onReaderSourcePeekChange,
        sourcePeekDelay,
        readingPositionDelay,
        panelLayout,
        onPanelLayoutChange,
        onNativeSidebarChange,
    });
}

class MarkdownTabView {
    constructor({
        document,
        model,
        zotero,
        stylesheetText,
        editorFactory,
        localization,
        readerFont,
        readerFontSize,
        onReaderFontChange,
        onReaderFontSizeChange,
        readerFontWeight,
        readerTheme,
        onReaderFontWeightChange,
        onReaderThemeChange,
        readerLineHeight,
        readerWidth,
        readerAlignment,
        onReaderLineHeightChange,
        onReaderWidthChange,
        onReaderAlignmentChange,
        readerSourcePeek,
        navigationShortcuts,
        onReaderSourcePeekChange,
        sourcePeekDelay,
        readingPositionDelay,
        panelLayout,
        onPanelLayoutChange,
        onNativeSidebarChange,
    }) {
        this.localization = localization;
        this.t = localization.t.bind(localization);
        if (!document?.createElementNS) {
            throw new Error(this.t('error.markdownViewUnavailable'));
        }
        if (!stylesheetText) {
            throw new Error(this.t('error.markdownStylesUnavailable'));
        }

        this.document = document;
        this.ownerWindow = document.defaultView || globalThis;
        this.zotero = zotero;
        this.model = model;
        this.readerFont = normalizeMarkdownReaderFont(readerFont);
        this.readerFontSize = normalizeMarkdownReaderFontSize(readerFontSize);
        this.onReaderFontChange = onReaderFontChange;
        this.onReaderFontSizeChange = onReaderFontSizeChange;
        this.readerFontWeight = normalizeMarkdownReaderFontWeight(readerFontWeight);
        this.readerTheme = normalizeMarkdownReaderTheme(readerTheme);
        this.dialogThemeListeners = new Set();
        this.onReaderFontWeightChange = onReaderFontWeightChange;
        this.onReaderThemeChange = onReaderThemeChange;
        this.readerLineHeight = normalizeMarkdownReaderLineHeight(
            readerLineHeight
        );
        this.readerWidth = normalizeMarkdownReaderWidth(readerWidth);
        this.readerAlignment = normalizeMarkdownReaderAlignment(
            readerAlignment
        );
        this.onReaderLineHeightChange = onReaderLineHeightChange;
        this.onReaderWidthChange = onReaderWidthChange;
        this.onReaderAlignmentChange = onReaderAlignmentChange;
        this.readerSourcePeek = normalizeMarkdownReaderSourcePeek(
            readerSourcePeek
        );
        this.navigationShortcuts = navigationShortcuts;
        this.onReaderSourcePeekChange = onReaderSourcePeekChange;
        this.sourcePeekDelay = Number.isFinite(sourcePeekDelay)
            ? Math.max(0, sourcePeekDelay)
            : SOURCE_PEEK_DELAY_MS;
        this.readingPositionDelay = Number.isFinite(readingPositionDelay)
            ? Math.max(0, readingPositionDelay)
            : READING_POSITION_SAVE_DELAY_MS;
        this.renderedAssets = undefined;
        this.assetURLs = new Map();
        this.restoredFigureURLs = new Map();
        this.restoredFigureCrops = new Map();
        this.cropPendingFigures = undefined;
        this.renderedPendingFigures = undefined;
        this.renderedMarkdown = undefined;
        this.renderedRenderMode = null;
        this.renderedTranslationView = 'original';
        this.renderedTranslationBlockRanges = [];
        this.fragmentIndex = new Map();
        // Whole-document analyses are the dominant cost of a render on a long
        // paper, and switching reading mode replaces the CodeMirror document,
        // which invalidates every cache keyed on `state.doc`. Keying them on
        // the Markdown string instead keeps the three views of one paper warm.
        this.analysisCache = createMarkdownAnalysisCache();
        this.renderedLocalizationLanguage = null;
        this.renderedActionLabelSignature = null;
        this.renderedDocumentLayerInputs = null;
        this.outlineListRendered = false;
        this.renderedSnapshotHTML = undefined;
        this.renderedSnapshotAssets = undefined;
        this.snapshotURLs = new Map();
        this.documentActionBusy = null;
        this.printPreview = null;
        this.destroyed = false;
        this.actionStatusTimer = null;
        this.translatedAnnotationFeedback = null;
        this.warningToastSignature = null;
        this.warningToastTimer = null;
        this.translationFeedback = null;
        this.correctionUndoTimer = null;
        this.correctionUndoBlockID = null;
        this.navigationBackAvailable = false;
        this.navigationForwardAvailable = false;
        this.searchNavigationRecorded = false;
        this.responsiveResizeObserver = null;
        this.toolbarResizeObserver = null;
        // A narrow reading pane folds the Save and export button into the
        // document actions menu; see syncExportPlacement.
        this.exportActionsCompact = false;
        this.exportActionsOpen = false;
        this.documentActionsOpen = false;
        this.githubReposOpen = false;
        this.githubRepositories = [];
        this.readerFontOptionsOpen = false;
        this.readerFontOptionsContext = '';
        this.typographyOpen = false;
        this.translationLanguagesOpen = false;
        this.translationLanguageSignature = '';
        this.translationReaderFonts = new Map();
        this.activeNavigationOffset = 0;
        this.activeAnnotationID = null;
        this.annotationSelectionGeneration = 0;
        this.annotationCreationGeneration = 0;
        this.annotationTool = null;
        this.annotationToolIdentity = null;
        this.tableCorrectionActive = false;
        this.renderedCacheKey = '';
        this.didRestorePersistedPosition = false;
        this.readingPositionTimer = null;
        this.readingFocusTimer = null;
        this.currentReadingMode = null;
        this.temporaryReadingView = null;
        this.lastSavedReading = null;
        this.renderedSourceMap = [];
        this.renderedSourceComparisonMap = [];
        this.sourcePeekTimer = null;
        this.sourcePeekMicrotask = false;
        this.sourcePeekGeneration = 0;
        this.sourcePeekKey = '';
        this.sourcePeekLocation = null;
        this.sourceComparisonOpen = false;
        this.focusMode = false;
        this.focusModeRestore = null;
        this.outlineSegment = OUTLINE_SEGMENT_HEADINGS;
        this.outlineMarkdown = '';
        this.outlineSourceRanges = null;
        this.outlineChromeRanges = [];
        this.renderedChromeRanges = [];
        this.deferredRenderModel = null;
        this.deferredTranslationView = null;
        this.documentSearchOpen = false;
        this.documentSearchQuery = '';
        this.documentSearchComposing = false;
        this.documentSearchResult = { matches: [], truncated: false };
        this.documentSearchActiveIndex = -1;
        this.noteListFilter = createEmptyNoteListFilter();
        this.noteListItemID = null;
        this.noteNavigationOffsets = [];
        this.noteSearchComposing = false;
        this.landmarkItems = null;
        this.shortcutsPanelOpen = false;
        this.shortcutsPanelRestoreFocus = null;
        this.displayedAnnotationOverlay = null;
        this.displayedMarkdownLength = 0;
        this.activeTranslationFailureID = null;
        this.listeners = [];
        const initialPanelLayout = normalizeMarkdownReaderPanelLayout(
            panelLayout || {}
        );
        this.onPanelLayoutChange = typeof onPanelLayoutChange === 'function'
            ? onPanelLayoutChange
            : null;
        this.onNativeSidebarChange = typeof onNativeSidebarChange === 'function'
            ? onNativeSidebarChange
            : null;
        this.nativeSidebarOpen = false;
        // Visibility can yield to the native pane, focus mode or window width.
        // Keep the user's intent so these temporary changes never become a
        // closed-note preference or replace the hosted editor.
        this.notesSidebarWanted = initialPanelLayout.notes.visible;
        this.outlineSegment = initialPanelLayout.outlineSegment;
        this.notesColumnAvailable = false;
        this.zoteroNotesAdapter = null;
        this.sidePanels = Object.fromEntries(
            Object.entries(SIDE_PANEL_CONFIG).map(([name, config]) => [
                name,
                {
                    ...config,
                    visible: initialPanelLayout[name].visible,
                    width: initialPanelLayout[name].width,
                    resize: null,
                },
            ])
        );
        this.responsivePanels = Object.fromEntries(
            Object.keys(SIDE_PANEL_CONFIG).map(name => [name, {
                autoCollapsed: false,
                userOverride: false,
            }])
        );

        this.host = this.createElement('div', {
            class: 'mktero-tab-host',
            role: 'region',
            'aria-label': this.t('viewer.label'),
        });
        Object.assign(this.host.style, {
            display: 'block',
            width: '100%',
            height: '100%',
            minWidth: '0',
            minHeight: '0',
            overflow: 'hidden',
        });
        if (!this.host.attachShadow) {
            throw new Error(this.t('error.shadowRootUnavailable'));
        }

        this.root = this.createLayoutRoot();
        this.mount = this.host.attachShadow({ mode: 'open' });
        this.mount.appendChild(this.createStylesheet(stylesheetText));
        this.elements = this.createContent();
        this.mount.appendChild(this.elements.view);
        this.zoteroNotesPanel = createZoteroNotesPanel({
            document: this.document,
            host: this.host,
            aside: this.elements.notes,
            translate: this.t,
            onStateChange: () => this.syncZoteroNotesState(),
            onEditorClose: () => this.scheduleReadingSurfaceFocus(),
            onError: error => this.reportNotesFailure(error),
        });
        this.syncOutlineSegmentButtons();
        for (const name of Object.keys(SIDE_PANEL_CONFIG)) {
            this.setSidePanelWidth(name, this.sidePanels[name].width);
            this.setSidePanelVisibility(name, this.sidePanels[name].visible, {
                source: 'restore',
            });
        }
        this.syncZoteroNotesAdapter(model);
        this.mineruOptionsDialog = createParsingOptionsDialog({
            document: this.document,
            parent: this.elements.view,
            t: (key, variables) => this.t(key, variables),
        });
        this.confirmationDialog = createConfirmationDialog({
            document: this.document,
            parent: this.elements.view,
        });
        this.setReaderFont(this.readerFont);
        this.setReaderFontSize(this.readerFontSize);
        try {
            this.readerDarkMedia = this.ownerWindow.matchMedia?.(
                '(prefers-color-scheme: dark)'
            );
        }
        catch {
            this.readerDarkMedia = null;
        }
        if (this.readerDarkMedia?.addEventListener) {
            this.listen(this.readerDarkMedia, 'change', () => this.syncReaderPaper());
        }
        this.setReaderTheme(this.readerTheme);
        this.setReaderFontWeight(this.readerFontWeight);
        this.setReaderLineHeight(this.readerLineHeight);
        this.setReaderWidth(this.readerWidth);
        this.setReaderAlignment(this.readerAlignment);
        this.syncSourcePeekToggle();
        this.readerWindowFocused = document.hasFocus?.() ?? true;
        this.followRequestIDs = null;
        this.followWork = { requested: null, waiting: new Set() };
        this.viewportTranslation = createViewportTranslation({
            setTimer: (fn, delay) => this.ownerWindow.setTimeout(fn, delay),
            clearTimer: id => this.ownerWindow.clearTimeout(id),
            read: remainingVisibleIDs => this.readTranslationViewport(remainingVisibleIDs),
            run: (request, isCurrent) => this.translateViewport(request, isCurrent),
            onReset: ({ keepRunning } = {}) => this.showFollowWork(keepRunning ? this.followRequestIDs : null),
            onWaiting: () => this.showQueuedTranslation(),
            onError: error => {
                this.closeSectionMenu();
                this.syncDocumentActions(this.model, createLoadingPresentation(this.model, this.t));
                this.reportTranslationError(error);
            },
        });
        this.editor = editorFactory({
            document: this.document,
            parent: this.elements.editorHost,
            initialMarkdown: '',
            analysisCache: this.analysisCache,
            resolveImageURL: source => this.resolveImageURL(source),
            resolveRestoredFigureURL: figure => (
                this.resolveRestoredFigureURL(figure)
            ),
            openLink: href => this.openLink(href),
            getAnnotationTool: () => this.annotationTool && this.isMarkdownTabForeground()
                ? this.annotationTool : null,
            createMarkdownAnnotation: (annotation, selectionContext) => (
                this.createMarkdownAnnotation(annotation, selectionContext)
            ),
            getSynchronizedAnnotationIDs: id => this.model.onGetSynchronizedAnnotationIDs?.(id),
            changeAnnotationColor: (annotationID, color) => (
                this.changeAnnotationColor(annotationID, color)
            ),
            updateAnnotationComment: (annotationID, comment) => (
                this.updateAnnotationComment(annotationID, comment)
            ),
            deleteAnnotation: annotationID => (
                this.deleteAnnotation(annotationID)
            ),
            copySourcedMarkdown: (target, context) => this.copySourcedMarkdown(target, context),
            // Only a platform that can lose a copy offers the clipboard read
            // (bootstrap: Windows). Elsewhere the reader copies as before.
            deliverCopy: this.canDeliverReaderCopy(model)
                ? request => this.deliverReaderCopy(request)
                : null,
            isCopyDeliveryActive: () => this.isCopyDeliveryActive(),
            onCopyDeliveryFailed: () => this.reportCopyDeliveryFailure(),
            onCopyDeliveryError: error => this.zotero?.logError?.(error),
            copyCode: typeof model?.onCopyCode === 'function'
                ? (code, options) => this.copyCode(code, options)
                : null,
            translateSelection: typeof model?.onTranslateSelection === 'function'
                ? (
                    text,
                    selectionContext,
                    { onTextDelta } = {},
                ) => this.model.onTranslateSelection({
                    text,
                    onTextDelta,
                })
                : null,
            cancelSelectionTranslation:
                typeof model?.onCancelSelectionTranslation === 'function'
                    ? () => this.model.onCancelSelectionTranslation()
                    : null,
            shouldAutoTranslateSelection:
                typeof model?.shouldAutoTranslateSelection === 'function'
                    ? () => this.model.shouldAutoTranslateSelection() === true
                    : null,
            copySelectionTranslation:
                typeof model?.onCopySelectionTranslation === 'function'
                    ? text => this.model.onCopySelectionTranslation(text)
                    : null,
            openSourceLocation: location => this.openSourceLocation(location),
            openAnnotationInPDF: annotationID => (
                this.openAnnotationInPDF(annotationID)
            ),
            addToNoteState: annotation => this.addToNoteState(annotation),
            addAnnotationToNote: (annotationID, targetIdentity) => (
                this.addAnnotationToNote(annotationID, targetIdentity)
            ),
            addSelectionToNote: (annotation, selectionContext, targetIdentity) => (
                this.addSelectionToNote(annotation, selectionContext, targetIdentity)
            ),
            onSourceNavigationError: error => this.zotero?.logError?.(error),
            onAnnotationActionError: (messageKey, error) => (
                this.reportAnnotationActionFailure(messageKey, error)
            ),
            onReadingNavigation: () => this.viewportTranslation.moved(),
            onViewportChange: offset => {
                const comparison = this.sourceComparisonOpen
                    ? this.editor?.sourceComparisonPosition?.() : undefined;
                this.syncActiveNavigation(offset, undefined, comparison);
                this.schedulePersistedReadingPosition();
            },
            onNavigationBackChange: available => {
                this.navigationBackAvailable = Boolean(available);
                this.syncNavigationBack();
            },
            onNavigationForwardChange: available => {
                this.navigationForwardAvailable = Boolean(available);
                this.syncNavigationBack();
            },
            onScrollProgress: progress => this.setReadingProgress(progress),
            sourceItemID: this.model.sourceItemID,
            onListReferenceLibraries: options => (
                this.model.onListReferenceLibraries?.({
                    ...options,
                    sourceItemID: this.model.sourceItemID,
                })
            ),
            onGetReferenceStatus: (target, options) => (
                this.model.onGetReferenceStatus?.(target, options)
            ),
            onSearchReferenceMetadata: (target, options) => (
                this.model.onSearchReferenceMetadata?.(target, options)
            ),
            onImportReference: (target, options) => (
                this.model.onImportReference?.(target, options)
            ),
            onOpenReferenceMatch: match => (
                this.model.onOpenReferenceMatch?.(match)
            ),
            onSubscribeReferenceUpdates: listener => (
                this.model.onSubscribeReferenceUpdates?.(listener)
            ),
            isDoubleClickCorrectionEnabled: () => (
                getMarkdownReaderDoubleClickCorrection(this.zotero)
            ),
            onCommitCorrection: correction => (
                this.commitCorrection(correction)
            ),
            onRestoreCorrection: blockID => (
                this.restoreCorrection(blockID)
            ),
            onCorrectionError: error => this.reportCorrectionError(error),
            onTableCorrectionActivityChange: active => {
                if (active) this.stopViewportTranslation();
                this.tableCorrectionActive = active;
                this.syncAnnotationTools(this.model);
            },
            onReadingSelectionChange: () => {
                if (!this.deferredTranslationView && !this.pausedReading) return;
                // A pointer release may immediately open the selection popup.
                Promise.resolve().then(() => {
                    if (this.destroyed || this.editor.hasReadingSelection()) return;
                    if (this.deferredTranslationView) this.render();
                    this.resumeReadingMeasurement();
                });
            },
            onActiveCorrectionChange: active => {
                if (active) this.stopViewportTranslation();
                this.syncAnnotationTools(this.model);
                if (active || !this.deferredRenderModel) return;
                const model = this.deferredRenderModel;
                this.deferredRenderModel = null;
                this.render(model);
            },
            localization: this.localization,
        });
        this.syncOutline('');
        this.syncNotes(createEmptyAnnotationOverlay(), 0);
        this.bindActions();
    }

    // A snapshot can change every offset in the editor. Keep selection actions
    // on the displayed text until the reader releases it or changes views.
    translationViewToDefer(model) {
        const previous = this.renderedTranslation;
        if (!previous || previous.source !== model.markdown || this.renderedCacheKey !== (model.cacheKey || '')
            || previous.blocks === model.translationBlocks || Number.isFinite(model.revealMarkdownOffset)) return null;
        if (previous.status !== 'loading' && model.translationStatus !== 'loading'
            && !this.deferredTranslationView) return null;
        const view = model.translationView || 'original';
        if (this.deferredTranslationView && this.deferredTranslationView !== view) return null;
        return this.editor.hasReadingSelection?.() ? view : null;
    }

    render(model = this.model) {
        this.model = model;
        if (this.viewportTranslation.enabled && (model.status !== 'ready' || model.correctionMode
            || this.readerSections?.source !== model.markdown || this.readerSections?.documentKey !== model.cacheKey
            || model.translationView === 'original' && this.renderedTranslationView !== 'original'
            || this.followLanguage !== (model.translationTargetLanguage || model.translationConfiguredTargetLanguage))) {
            this.stopViewportTranslation();
        }
        const elements = this.elements;
        this.syncLocalization();
        if (this.translationFeedback && (
            model.status !== 'ready' || model.translationStatus === 'loading'
            || model.translationError || model.correctionMode
            || model.translationBlocks !== this.translationFeedback.blocks
        )) {
            this.clearTranslationToast();
        }
        this.syncTranslatedAnnotationFeedback();
        this.syncZoteroNotesAdapter(model);
        if (model.status !== 'ready' || model.renderMode === 'html') {
            this.deferredTranslationView = null;
            this.renderedTranslation = null;
            this.clearCorrectionUndo();
        }
        const loadingView = createLoadingPresentation(model, this.t);
        const showContent = model.status === 'ready' || loadingView.preserveContent;

        elements.progress.hidden = !loadingView.visible;
        elements.progress.value = loadingView.progress || 0;
        elements.loading.hidden = !loadingView.visible;
        const modalLoading = loadingView.visible && loadingView.preserveContent;
        elements.loading.classList.toggle('loading-state--modal', modalLoading);
        elements.workspace.inert = modalLoading;
        elements.content.setAttribute('aria-busy', String(loadingView.visible));
        elements.error.hidden = model.status !== 'error';
        elements.errorMessage.textContent = model.error || '';
        this.syncWarningToast([
            ...(model.warnings || []),
            ...(model.translationError ? [model.translationError] : []),
        ], {
            persistent: Boolean(model.warningAction || model.translationError),
        });
        this.syncContentVisibility(showContent);
        const sections = computeReaderSections(this.analysisCache, model);
        if (sections !== this.readerSections) {
            this.closeSectionMenu();
            this.outlineListRendered = false;
            this.readerSections = sections;
        }
        if (this.viewportTranslation.enabled && followWorkFinished(model)) {
            // The final batch can still be resolving. End scheduling without aborting it.
            this.viewportTranslation.setEnabled(false);
            this.pausedReading = null;
            this.followLanguage = '';
            this.closeSectionMenu();
        }
        this.deferredTranslationView = this.translationViewToDefer(model);
        this.syncDocumentActions(model, loadingView);
        this.syncCorrectionBanner(model, loadingView);
        this.syncErrorActions(model);
        this.syncWarningActions(model);

        if (loadingView.visible) {
            elements.loadingTitle.textContent = loadingView.title;
            elements.loadingDetail.textContent = loadingView.detail;
            elements.loadingProgressLabel.textContent = loadingView.progressLabel;
            elements.loadingHint.textContent = loadingView.hint;
            elements.loadingProgress.value = loadingView.progress;
            if (!loadingView.preserveContent) {
                this.syncRetainedFigureCrops(null);
                this.revokeAssetURLs();
                this.renderedPendingFigures = null;
                this.editor.setDocument({
                    markdown: '',
                    annotationOverlay: createEmptyAnnotationOverlay(),
                    sourceMap: [],
                });
                this.renderedMarkdown = '';
                this.renderedChromeRanges = [];
                elements.readingLayout.classList.remove('is-comparing');
                this.renderedRenderMode = 'markdown';
                this.renderedTranslationBlockRanges = [];
                this.fragmentIndex = new Map();
                this.syncOutline('');
                this.syncNotes(createEmptyAnnotationOverlay(), 0);
                this.renderedSourceMap = [];
                this.renderedSourceComparisonMap = [];
                this.hideSourcePeek();
                this.closeDocumentSearch({ restoreFocus: false });
            }
            // Loading disables the editor even when the same document returns after cancellation.
            this.renderedDocumentLayerInputs = null;
            this.editor.setCorrectionState?.({
                enabled: false,
                blocks: model.editableBlocks || [],
                correctedBlockIDs: model.correctedBlockIDs || [],
            });
            return;
        }

        if (model.status === 'ready') {
            if (model.renderMode === 'html') {
                elements.readingLayout.hidden = true;
                elements.snapshotHost.hidden = false;
                this.renderedMarkdown = undefined;
                this.renderedChromeRanges = [];
                elements.readingLayout.classList.remove('is-comparing');
                this.renderedRenderMode = 'html';
                this.renderedTranslationBlockRanges = [];
                this.fragmentIndex = new Map();
                this.syncSnapshot();
                this.syncOutline('');
                this.syncNotes(createEmptyAnnotationOverlay(), 0);
                this.renderedSourceMap = [];
                this.renderedSourceComparisonMap = [];
                this.hideSourcePeek();
                this.closeDocumentSearch({ restoreFocus: false });
                this.editor.setCorrectionState?.({ enabled: false });
                return;
            }
            elements.readingLayout.hidden = false;
            elements.snapshotHost.hidden = true;
            const translatedView = hasAvailableTranslation(model)
                && model.translationView === 'translated';
            const comparisonView = hasAvailableTranslation(model)
                && model.translationView === 'compare';
            const nextView = translationViewName(translatedView, comparisonView);
            if (this.deferredTranslationView) return;
            const sameSource = this.renderedTranslation?.source === model.markdown
                && this.renderedCacheKey === (model.cacheKey || '');
            elements.primaryPane.setAttribute(
                'aria-label',
                this.t(comparisonView
                    ? 'ai.translationView.compare'
                    : translatedView
                        ? 'ai.translationView.translated'
                        : 'ai.translationView.original')
            );
            const translationLanguage = normalizedTranslationLanguage(
                model.translationTargetLanguage
            );
            if (translatedView && translationLanguage) {
                elements.primaryPane.setAttribute('lang', translationLanguage);
            }
            else {
                elements.primaryPane.removeAttribute('lang');
            }
            const markdown = translatedView
                ? model.translatedMarkdown || ''
                : comparisonView
                    ? model.comparisonMarkdown || ''
                    : model.markdown || '';
            // Figure restoration republishes the whole Markdown as each
            // figure finishes. Applying that while a block is open replaces
            // the caret and the unsaved text.
            if (this.editor.hasActiveCorrection?.()) {
                this.deferredRenderModel = model;
                return;
            }
            // A translation progress update republishes the same document
            // with only the progress fields moved, and switching reading mode
            // back to a view the reader just left republishes a document that
            // is already on screen. Everything below rebuilds the whole
            // reading surface, so it runs only when an input the document
            // layer depends on actually changed identity.
            const documentLayerInputs = collectDocumentLayerInputs(
                model,
                markdown,
                translatedView,
                comparisonView
            );
            const documentLayerUnchanged = sameIdentityList(
                this.renderedDocumentLayerInputs,
                documentLayerInputs
            );
            this.renderedDocumentLayerInputs = documentLayerInputs;
            this.renderedTranslation = {
                source: model.markdown,
                blocks: model.translationBlocks,
                status: model.translationStatus,
                view: model.translationView,
            };
            let documentChanged = false;
            let translationAnchor = null;
            let viewportAnchor;
            let restoreAnchor = null;
            if (!documentLayerUnchanged) {
                const figureViews = computeDocumentFigures(this.analysisCache, markdown, {
                    figureMap: model.figureMap,
                    sourceMap: model.sourceMap,
                    viewRanges: model.translationBlockRanges,
                    viewKind: translatedView ? 'translation' : comparisonView ? 'comparison' : 'original',
                });
                documentChanged = this.renderedRenderMode !== 'markdown'
                    || this.renderedMarkdown !== markdown;
                const previousTranslationView = this.renderedTranslationView;
                const previousTranslationBlockRanges = sameSource && previousTranslationView === 'original'
                    && !this.renderedTranslationBlockRanges?.length
                    ? model.translationBlockRanges : this.renderedTranslationBlockRanges;
                let readingOffset = this.activeNavigationOffset;
                if (documentChanged && sameSource) {
                    // A status row can occupy the blank line between blocks.
                    // Anchor its paragraph, which has an ID across snapshots.
                    if (this.viewportTranslation.enabled && readingOffset > 0) {
                        while (this.renderedMarkdown[readingOffset] === '\n') readingOffset++;
                    }
                    viewportAnchor = this.editor.readingViewportAnchor?.(readingOffset);
                }
                translationAnchor = documentChanged
                    && this.renderedMarkdown !== undefined
                    && (readingOffset > 0 || viewportAnchor?.viewportOffset < 0)
                    ? createTranslationReadingPositionAnchor(
                        readingOffset,
                        previousTranslationView,
                        previousTranslationBlockRanges
                    )
                    : null;
                restoreAnchor = !translationAnchor && documentChanged
                    && this.renderedMarkdown !== undefined
                    && this.activeNavigationOffset > 0
                    ? createMarkdownReadingPositionAnchor(
                        this.renderedMarkdown,
                        this.activeNavigationOffset
                    )
                    : null;
                const annotationOverlay = translatedView
                    ? translatedAnnotationOverlay(model, markdown)
                    : comparisonView
                        ? mapAnnotationOverlayToComparison(model.annotationOverlay, model.translationBlockRanges)
                        : model.annotationOverlay || createEmptyAnnotationOverlay();
                const sourceMap = translatedView
                    ? []
                    : comparisonView
                        ? mapSourceMapToComparison(
                            model.sourceMap,
                            model.translationBlockRanges
                        )
                        : Array.isArray(model.sourceMap) ? model.sourceMap : [];
                const nextPendingFigures = model.pendingFigureAssets instanceof Map
                    ? model.pendingFigureAssets
                    : null;
                const pendingFiguresReplaced = nextPendingFigures
                    !== this.renderedPendingFigures;
                this.syncRetainedFigureCrops(nextPendingFigures);
                const assetsChanged = this.syncAssetURLs();
                elements.readingLayout.classList.toggle(
                    'is-comparing',
                    comparisonView
                );
                const sourceChromeRanges = computeVisibleChromeRanges(
                    this.analysisCache,
                    model.markdown || markdown,
                    {
                        storedRanges: model.chromeRanges,
                        itemTitle: model.title,
                    }
                );
                const editorChromeRanges = translatedView
                    ? []
                    : comparisonView
                        ? mapChromeRangesToComparison(
                            sourceChromeRanges,
                            model.translationBlockRanges
                        )
                        : sourceChromeRanges;
                this.renderedChromeRanges = editorChromeRanges;
                this.editor.setDocument({
                    markdown,
                    canAnnotateTranslation: typeof model.onCreateMarkdownAnnotation === 'function',
                    annotationOverlay,
                    sourceMap,
                    originalSourceMap: model.sourceMap,
                    figureViews,
                    ...(model.pendingFigureAssets instanceof Map
                        ? { pendingFigures: model.pendingFigureAssets }
                        : {}),
                    chromeRanges: editorChromeRanges,
                    documentTitle: translatedView || comparisonView
                        ? ''
                        : model.title,
                    sourceActionRanges: translatedView
                        ? []
                        : comparisonView
                            ? (model.translationBlockRanges || []).flatMap(
                                range => Number.isSafeInteger(
                                    range?.comparisonSourceFrom
                                ) && Number.isSafeInteger(
                                    range?.comparisonSourceTo
                                ) && range.comparisonSourceTo
                                    > range.comparisonSourceFrom
                                    ? [{
                                        from: range.comparisonSourceFrom,
                                        to: range.comparisonSourceTo,
                                    }]
                                    : []
                            )
                            : null,
                    translationRanges: comparisonView
                        ? comparisonReadingRanges(model, translationLanguage)
                        : [],
                    translationPlaceholders: this.followPlaceholders(nextView),
                    translationFailures: createVisibleTranslationFailures(
                        model,
                        translatedView,
                        comparisonView
                    ),
                    translationPairs: createVisibleTranslationPairs(
                        model,
                        translatedView,
                        comparisonView
                    ),
                    translateOriginalBlockText: (blockID, range) => (
                        this.originalBlockTextFor(blockID, range)
                    ),
                    revealTranslationSource: block => (
                        this.revealTranslationSource(block)
                    ),
                    setTranslationView: next => this.model.onSetTranslationView?.(next),
                    translationView: translationViewName(
                        translatedView,
                        comparisonView
                    ),
                    // Sentence pairing needs the source document even when the
                    // view on screen is the translated one.
                    sourceMarkdown: String(model.markdown || ''),
                });
                if (pendingFiguresReplaced) this.replayRetainedFigures();
                this.renderedPendingFigures = nextPendingFigures;
                const correctionAnnotationRanges = collectMatchedAnnotationRanges(
                    model.annotationOverlay
                );
                this.editor.setCorrectionState?.({
                    enabled: Boolean(model.correctionMode)
                        && !translatedView
                        && !comparisonView,
                    blocks: protectEditableBlocksWithAnnotations(
                        model.editableBlocks,
                        correctionAnnotationRanges
                    ),
                    correctedBlockIDs: model.correctedBlockIDs || [],
                    annotationRanges: correctionAnnotationRanges,
                });
                this.renderedMarkdown = markdown;
                // The peek follows the reading position in view coordinates;
                // the editor keeps the untranslated (empty) map in the
                // translated view because its text-quoted ranges would not
                // match the translated text.
                this.renderedSourceMap = translatedView
                    ? mapSourceMapToTranslation(
                        model.sourceMap,
                        model.translationBlockRanges
                    )
                    : sourceMap;
                this.renderedSourceComparisonMap = comparisonView
                    ? mapSourceMapToComparisonReading(
                        model.sourceMap,
                        model.translationBlockRanges
                    )
                    : this.renderedSourceMap;
                this.renderedRenderMode = 'markdown';
                this.renderedTranslationView = nextView;
                this.renderedTranslationBlockRanges = Array.isArray(
                    model.translationBlockRanges
                ) ? model.translationBlockRanges.map(range => ({ ...range })) : [];
                this.fragmentIndex = computeMarkdownFragmentIndex(
                    this.analysisCache,
                    markdown
                );
                const sourceHeadings = this.readerSections?.headings
                    || sourceOutline(this.analysisCache, model, sourceChromeRanges);
                const headings = translatedView
                    ? projectTranslatedOutline(
                        sourceHeadings,
                        computeAlignedMarkdownOutline(this.analysisCache, markdown),
                        model.translationBlockRanges,
                        translationLanguage
                    )
                    : sourceHeadings;
                this.syncOutline(
                    comparisonView ? model.markdown || '' : markdown,
                    comparisonView ? model.comparisonSourceRanges : null,
                    translatedView ? NO_OUTLINE_RANGES : sourceChromeRanges,
                    comparisonView
                        ? computeDocumentFigures(
                            this.analysisCache,
                            model.markdown,
                            { figureMap: model.figureMap, sourceMap: model.sourceMap }
                        )
                        : figureViews,
                    headings
                );
                this.syncNotes(annotationOverlay, markdown.length);
                if (assetsChanged) this.editor.refreshRendering();
            }
            const previousCacheKey = this.renderedCacheKey || '';
            const nextCacheKey = typeof model.cacheKey === 'string'
                ? model.cacheKey
                : '';
            const conversionIdentityChanged = Boolean(
                previousCacheKey
                && nextCacheKey
                && previousCacheKey !== nextCacheKey
            );
            this.renderedCacheKey = nextCacheKey;
            // A republished result can carry a new cache key for the very same
            // document. There is nothing to restore in that case: the reader is
            // already looking at the content, and re-applying the saved position
            // (or scrolling to the top) would move the view for no reason.
            if (conversionIdentityChanged) {
                this.lastSavedReading = null;
                this.currentReadingMode = null;
                this.temporaryReadingView = null;
                if (!documentChanged) {
                    this.didRestorePersistedPosition = true;
                }
                else if (Number.isFinite(model.restoreReadingOffset)) {
                    this.restoreSourceReadingPosition(model.restoreReadingOffset);
                    this.didRestorePersistedPosition = true;
                }
                else {
                    this.didRestorePersistedPosition = false;
                    this.restoreReadingPosition(0);
                }
            }
            else if (translationAnchor) {
                const position = resolveTranslationReadingPosition(
                    translationAnchor,
                    this.renderedTranslationView,
                    model.translationBlockRanges
                );
                if (position !== null) this.restoreReadingPosition(position, viewportAnchor);
            }
            else if (restoreAnchor) {
                this.restoreReadingPosition(
                    resolveMarkdownReadingPosition(markdown, restoreAnchor)
                );
            }
            else if (!this.didRestorePersistedPosition
                && Number.isFinite(model.restoreReadingOffset)) {
                this.restoreSourceReadingPosition(model.restoreReadingOffset);
                this.didRestorePersistedPosition = true;
            }
            const previousReadingMode = this.currentReadingMode;
            this.rememberReadingMode(model);
            if (!sameSource && Number.isFinite(model.restoreReadingOffset)) {
                const anchor = createMarkdownReadingPositionAnchor(model.markdown, this.translationSourceOffset());
                this.lastSavedReading = {
                    signature: readingPositionSignature(anchor), readingMode: this.currentReadingMode,
                };
            }
            else if (previousReadingMode !== this.currentReadingMode && !model.restoreReadingMode) {
                // Two items can share one PDF. Queue mode choices in the order they
                // were made, even when another window closes before the scroll timer.
                this.flushPersistedReadingPosition();
            }
            this.revealRequestedMarkdown();
            if (this.documentSearchOpen) {
                this.runDocumentSearch({
                    keepIndex: true,
                    reveal: false,
                });
            }
            return;
        }

    }

    destroy() {
        if (this.destroyed) return;
        // The open correction is saved first. While the main window closes,
        // its timer functions can throw; saving the reading position may then
        // fail, but that must not keep the correction or the rest of the
        // teardown from running.
        this.flushPendingCorrection();
        try {
            this.flushPersistedReadingPosition();
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
        this.destroyed = true;
        this.viewportTranslation.dispose();
        this.deferredTranslationView = null;
        this.dialogThemeListeners.clear();
        this.printPreview?.close({ restoreFocus: false });
        this.onNativeSidebarChange = null;
        this.cancelReadingSurfaceFocus();
        this.landmarkItems = null;
        this.shortcutsPanelOpen = false;
        this.shortcutsPanelRestoreFocus = null;
        this.closeSectionMenu();
        this.readerSections = null;
        this.analysisCache.clear();
        this.renderedDocumentLayerInputs = null;
        this.clearDocumentActionStatus();
        this.clearWarningToast();
        this.clearTranslationToast();
        this.clearCorrectionUndo();
        this.hideSourcePeek();
        this.elements.sourceComparisonPanel?.destroy();
        try {
            this.model.onDisposeSourcePeek?.();
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
        for (const { element, type, listener, options } of this.listeners) {
            element.removeEventListener(type, listener, options);
        }
        this.listeners = [];
        this.responsiveResizeObserver?.disconnect?.();
        this.responsiveResizeObserver = null;
        this.toolbarResizeObserver?.disconnect?.();
        this.toolbarResizeObserver = null;
        this.zoteroNotesPanel?.destroy();
        this.mineruOptionsDialog.destroy();
        this.confirmationDialog.destroy();
        this.editor?.destroy();
        this.revokeAssetURLs();
        this.revokeSnapshotURLs();
        this.root.remove?.();
    }

    openSourceLocation(location) {
        if (typeof this.model.onOpenSourceInPDF !== 'function') {
            throw new Error('PDF source navigation is unavailable');
        }
        return this.model.onOpenSourceInPDF(location);
    }

    openAnnotationInPDF(annotationID) {
        if (typeof this.model.onOpenAnnotationInPDF !== 'function') {
            throw new Error('PDF annotation navigation is unavailable');
        }
        return this.model.onOpenAnnotationInPDF(annotationID);
    }

    copySourcedMarkdown(target, selectionContext) {
        if (typeof this.model.onCopySourcedMarkdown !== 'function') {
            throw new Error('Sourced Markdown copy is unavailable');
        }
        const sourceTarget = !selectionContext?.rangesAreSource && this.renderedTranslation?.view === 'compare'
            ? mapComparisonTargetToSource(
                target,
                this.renderedTranslationBlockRanges
            )
            : target;
        if (!sourceTarget) {
            throw new Error('A reliable PDF source is unavailable');
        }
        return this.model.onCopySourcedMarkdown(sourceTarget);
    }

    // `options.html` is an optional rich copy of the same content (a table
    // or a formula), so a paste into a Zotero note keeps its structure.
    copyCode(code, options) {
        if (typeof this.model.onCopyCode !== 'function') {
            throw new Error('Code copy is unavailable');
        }
        return options === undefined
            ? this.model.onCopyCode(code)
            : this.model.onCopyCode(code, options);
    }

    canDeliverReaderCopy(model = this.model) {
        return typeof model?.onReadClipboard === 'function'
            && typeof model?.onWriteClipboard === 'function';
    }

    // The editor reaches the system clipboard through the model so its own
    // module stays free of Zotero. A write may carry the copy's note HTML.
    deliverReaderCopy({ action, text, html } = {}) {
        if (!this.canDeliverReaderCopy()) {
            throw new Error('Clipboard delivery is unavailable');
        }
        if (action === 'read') return this.model.onReadClipboard();
        if (action === 'write') {
            return html
                ? this.model.onWriteClipboard(text, { html })
                : this.model.onWriteClipboard(text);
        }
        throw new Error('Clipboard request is unavailable');
    }

    // A delivery stops once the reader is no longer here: the window lost
    // focus, or a field or another frame took the keyboard. Writing then
    // could replace something the reader copied somewhere else.
    isCopyDeliveryActive() {
        if (this.destroyed) return false;
        if (this.document.hasFocus?.() === false) return false;
        const active = this.document.activeElement;
        if (!active || active === this.host) return true;
        return !isExternalTextFocus(active);
    }

    // The selection popup closed while its highlight was saving, so it can
    // no longer show the failure itself. Uses the toolbar status, which a
    // render does not clear, so the message stays for its timeout.
    reportAnnotationActionFailure(messageKey, error) {
        if (error) this.zotero?.logError?.(error);
        if (this.destroyed || !this.elements?.actionStatus) return;
        this.setDocumentActionStatus(messageKey || 'annotation.actionFailed', {
            dismissAfter: true,
            toolHint: Boolean(this.annotationTool),
        });
    }

    // Uses the toolbar status, which a render does not clear, so the message
    // stays for its timeout.
    reportCopyDeliveryFailure() {
        if (this.destroyed || !this.elements?.actionStatus) return;
        this.setDocumentActionStatus('viewer.copyFailed', {
            dismissAfter: true,
        });
    }

    // Window capture phase, like the history chord: the chord counts
    // wherever focus is in this window, except in a field or another frame,
    // where Ctrl/Cmd+C belongs to that control.
    handleCopyShortcut(event) {
        if (this.destroyed || this.printPreview
            || typeof this.editor?.watchCopyShortcut !== 'function') {
            return;
        }
        if (!isCopyShortcut(event, { isMac: this.zotero?.isMac === true })) return;
        if (!this.isMarkdownTabForeground()) return;
        if (this.shortcutBlockedByForeignFocus(event)) return;
        this.editor.watchCopyShortcut();
    }

    // A copy or cut that did not come from this reader replaced the
    // clipboard. A delivery still running here must not write over it.
    // A copy inside another frame (a note, the PDF) may never reach this
    // window listener; isCopyDeliveryActive() stops the delivery then,
    // because the frame holds the keyboard before any write.
    cancelForeignCopyDelivery(event) {
        if (this.destroyed) return;
        const path = event.composedPath?.() || [];
        if (path.includes(this.host)) return;
        this.editor?.cancelCopyDelivery?.();
    }

    async changeAnnotationColor(annotationID, color) {
        const { itemID, sourceItemID } = this.model;
        const annotation = findOverlayAnnotation(
            this.model.annotationOverlay,
            annotationID
        );
        let reached;
        if (isMarkdownAnnotation(annotation)) {
            if (typeof this.model.onUpdateMarkdownAnnotation !== 'function') {
                throw new Error('Markdown annotation changes are unavailable');
            }
            const saved = await this.model.onUpdateMarkdownAnnotation(
                annotationID,
                annotationUpdate(annotation, { color })
            );
            color = saved?.color || color;
            if (!this.destroyed && this.model.itemID === itemID && this.model.sourceItemID === sourceItemID) {
                // The local store can redirect the write to the PDF while the
                // reader still shows a local row (or vice versa).
                reached = [annotationID, ...(this.model.onGetSynchronizedAnnotationIDs?.(annotationID) || [])];
            }
        }
        else {
            if (typeof this.model.onChangeAnnotationColor !== 'function') {
                throw new Error('PDF annotation color changes are unavailable');
            }
            reached = await this.model.onChangeAnnotationColor(annotationID, color);
        }
        if (this.destroyed || this.model.itemID !== itemID || this.model.sourceItemID !== sourceItemID) return;
        // A cross-page annotation is recolored on every page part it reached.
        const ids = new Set(reachedAnnotationIDs(reached, annotationID));
        this.model.annotationOverlay = transformAnnotationOverlay(this.model.annotationOverlay, rows => (
            rows.map(row => ids.has(String(row.id)) ? { ...row, color } : row)
        ));
        this.render(this.model);
    }

    async deleteAnnotation(annotationID) {
        const { itemID, sourceItemID } = this.model;
        const annotation = findOverlayAnnotation(
            this.model.annotationOverlay,
            annotationID
        );
        let reached;
        if (isMarkdownAnnotation(annotation)) {
            if (typeof this.model.onDeleteMarkdownAnnotation !== 'function') {
                throw new Error('Markdown annotation deletion is unavailable');
            }
            const deleted = await this.model.onDeleteMarkdownAnnotation(annotationID);
            reached = [annotationID, ...(Array.isArray(deleted) ? deleted : [])];
        }
        else {
            if (typeof this.model.onDeleteAnnotation !== 'function') {
                throw new Error('PDF annotation deletion is unavailable');
            }
            reached = await this.model.onDeleteAnnotation(annotationID);
        }
        if (this.destroyed || this.model.itemID !== itemID || this.model.sourceItemID !== sourceItemID) return;
        const ids = new Set(reachedAnnotationIDs(reached, annotationID));
        if (ids.has(this.translatedAnnotationFeedback?.localID)) this.clearDocumentActionStatus();
        this.model.annotationOverlay = transformAnnotationOverlay(this.model.annotationOverlay, rows => (
            rows.filter(row => !ids.has(String(row.id)))
        ));
        this.render(this.model);
    }

    async createMarkdownAnnotation(annotation, selectionContext) {
        if (typeof this.model.onCreateMarkdownAnnotation !== 'function') {
            throw new Error('Markdown annotation creation is unavailable');
        }
        const { itemID, sourceItemID, documentID } = this.model;
        const sameSource = () => !this.destroyed && this.model.itemID === itemID
            && this.model.sourceItemID === sourceItemID && this.model.documentID === documentID;
        const creation = ++this.annotationCreationGeneration;
        const selection = this.annotationSelectionGeneration;
        const createAnnotation = this.model.onCreateMarkdownAnnotation;
        const feedback = selectionContext?.rangesAreSource === true
            ? { itemID, localID: null, key: null, skipped: selectionContext.skippedBlockCount || 0 } : null;
        if (feedback || this.translatedAnnotationFeedback || this.elements.actionStatus.hasAttribute('data-tool-hint')) {
            this.clearDocumentActionStatus();
        }
        this.translatedAnnotationFeedback = feedback;
        let saved;
        try {
            const draft = await this.prepareMarkdownAnnotationDraft(annotation, selectionContext);
            // A saved note can switch PDFs while the draft is being located.
            if (!sameSource()) {
                if (this.translatedAnnotationFeedback === feedback) this.translatedAnnotationFeedback = null;
                return;
            }
            saved = await createAnnotation(draft);
            if (feedback) feedback.matched = draft.ranges.length;
        }
        catch (error) {
            if (this.translatedAnnotationFeedback === feedback) this.translatedAnnotationFeedback = null;
            throw error;
        }
        if (!sameSource()) return saved;
        if (feedback) feedback.localID = saved.id;
        const selectSaved = creation === this.annotationCreationGeneration
            && selection === this.annotationSelectionGeneration;
        const synchronizedIDs = this.model.onGetSynchronizedAnnotationIDs?.(saved.id) || [];
        if (!findOverlayAnnotation(this.model.annotationOverlay, saved.id)
            && !synchronizedIDs.some(id => findOverlayAnnotation(this.model.annotationOverlay, id))) {
            this.model.annotationOverlay = appendMatchedAnnotation(
                this.model.annotationOverlay,
                saved
            );
        }
        this.render(this.model);
        if (selectSaved) this.selectCreatedAnnotation(saved.id);
        return saved;
    }

    syncTranslatedAnnotationFeedback() {
        const feedback = this.translatedAnnotationFeedback;
        if (!feedback) return;
        const { itemID, onGetSynchronizedAnnotationIDs, annotationOverlay } = this.model;
        if (itemID !== feedback.itemID || this.model.status !== 'ready' || this.model.renderMode === 'html') {
            this.clearDocumentActionStatus();
            return;
        }
        if (!feedback.localID || feedback.key === 'annotation.translatedSavedPDF') return;
        // A local row can disappear before its PDF layer refreshes. Only the
        // published local-to-PDF mapping confirms all parts were synchronized.
        let key = typeof onGetSynchronizedAnnotationIDs === 'function'
            ? 'annotation.translatedSavedPending' : 'annotation.translatedAddedToReader';
        if (onGetSynchronizedAnnotationIDs?.(feedback.localID)?.length) {
            key = 'annotation.translatedSavedPDF';
        }
        else {
            const local = findOverlayAnnotation(annotationOverlay, feedback.localID);
            if (local?.synchronization?.status === 'failed') key = 'annotation.translatedSavedLocal';
            else if (!local && feedback.key) return;
        }
        if (feedback.key === key) return;
        feedback.key = key;
        this.setDocumentActionStatus(key, {
            dismissAfter: key === 'annotation.translatedSavedPDF' || key === 'annotation.translatedAddedToReader',
            translatedAnnotation: feedback,
        });
    }

    resolveVisibleAnnotationID(annotationID, retainSynchronizing = false) {
        const synchronizedIDs = this.model.onGetSynchronizedAnnotationIDs?.(annotationID) || [];
        return [...synchronizedIDs, annotationID].map(id => String(id || ''))
            .find(id => findOverlayAnnotation(this.displayedAnnotationOverlay, id))
            // The PDF and local layers can briefly publish neither identity
            // while the synchronized annotation moves between them.
            || (retainSynchronizing && synchronizedIDs.length ? String(annotationID) : null);
    }

    selectCreatedAnnotation(annotationID) {
        const visibleID = this.resolveVisibleAnnotationID(annotationID);
        const annotation = findOverlayAnnotation(
            this.displayedAnnotationOverlay,
            visibleID
        );
        if (!annotation) return;
        const offset = firstAnnotationOffset(annotation, this.displayedMarkdownLength)
            ?? this.activeNavigationOffset;
        // Saving acknowledges the selected passage without moving the article.
        this.editor?.retainNavigationOffset?.(offset);
        this.syncActiveNavigation(offset, visibleID);
        const link = [...this.elements.notesList.querySelectorAll('.markdown-note-link')]
            .find(node => node.getAttribute('data-annotation-id') === visibleID);
        const card = link?.closest('.markdown-note-item')?.getBoundingClientRect?.();
        const list = this.elements.notesList;
        const port = list.getBoundingClientRect?.();
        if (!card || !port || port.height <= 0) return;
        if (card.top < port.top) list.scrollTop += card.top - port.top;
        else if (card.bottom > port.bottom) {
            list.scrollTop += Math.min(card.top - port.top, card.bottom - port.bottom);
        }
    }

    revealFailedAnnotation(id) {
        this.setSidePanelVisibility('outline', true);
        this.setOutlineSegment(OUTLINE_SEGMENT_ANNOTATIONS);
        const entry = orderedAnnotationEntries(this.displayedAnnotationOverlay)
            .find(item => String(item.annotation.id) === id);
        if (!entry) return;
        const filter = this.noteListFilter;
        const empty = createEmptyNoteListFilter();
        if (!filterNoteList([entry], filter).shownCount) {
            for (const key of Object.keys(empty)) {
                if (!filterNoteList([entry], { ...empty, [key]: filter[key] }).shownCount) {
                    this.noteListFilter = { ...this.noteListFilter, [key]: empty[key] };
                }
            }
            this.syncNotesFromModel();
        }
        this.selectCreatedAnnotation(id);
        const target = [...this.elements.notesList.querySelectorAll(
            '.markdown-note-link:not([disabled]), .markdown-note-sync-retry'
        )].find(node => node.getAttribute('data-annotation-id') === id);
        target?.focus({ preventScroll: true });
    }

    // A Markdown selection as a PDF locator draft: the original-text ranges,
    // the page hint, the OCR region, and the quote context. Highlights and
    // "Add to Note" locate a selection the same way.
    async prepareMarkdownAnnotationDraft(annotation, selectionContext) {
        // Translated selections already carry verified source coordinates.
        const alreadySource = selectionContext?.rangesAreSource === true;
        if (!alreadySource && this.renderedTranslation?.view === 'translated') {
            throw new Error('Markdown annotations require original text');
        }
        if (!alreadySource
            && this.renderedTranslation?.view === 'compare'
            && selectionContext?.side !== 'source') {
            throw new Error('Markdown annotations require original text');
        }
        // A range that is already the original must not be mapped again: the
        // comparison mapping would shift it or return null, which shows up as
        // a control that lights up and then fails to save.
        const mappedAnnotation = !alreadySource
            && this.renderedTranslation?.view === 'compare'
            ? mapComparisonAnnotationToSource(
                annotation,
                this.renderedTranslationBlockRanges
            )
            : annotation;
        const sourceAnnotation = mappedAnnotation
            && markdownAnnotationRangeMatchesSource(
                this.model.markdown,
                mappedAnnotation.ranges,
                mappedAnnotation.text
            )
            ? mappedAnnotation
            // New Markdown was published after the selection was read, for
            // example while a draft note was open. Find the text again.
            : alreadySource ? null : await relocateMarkdownAnnotation(
                this.model.markdown,
                mappedAnnotation || annotation
            );
        if (!sourceAnnotation
            || !String(sourceAnnotation.text || '').trim()
            || !markdownAnnotationRangeMatchesSource(
                this.model.markdown,
                sourceAnnotation.ranges,
                sourceAnnotation.text
            )) {
            throw new Error('Markdown annotations require original text');
        }
        // The store keeps a bounded number of ranges. Refuse here rather than
        // save a highlight whose ranges no longer cover its text.
        assertMarkdownAnnotationSegmentLimit(sourceAnnotation.ranges);
        const pdfPageIndexHint = resolvePDFPageIndexHint(
            this.model.sourceMap,
            sourceAnnotation?.ranges?.[0],
            String(this.model.markdown || '').length
        );
        const textQuote = createMarkdownAnnotationTextQuote(
            this.model.markdown,
            sourceAnnotation.ranges,
            this.model.chromeRanges
        );
        // A selection that contains a whole mapped block (for example a display
        // equation whose LaTeX does not survive the PDF text layer) records that
        // block's OCR region as a locator fallback.
        const pdfRegion = resolveSourceMapRegion(
            this.model.sourceMap,
            sourceAnnotation?.ranges?.[0],
            String(this.model.markdown || '').length
        );
        const draft = {
            ...sourceAnnotation,
            ...(alreadySource ? {
                pdfTextParts: createPDFAnnotationTextParts(this.model.markdown,
                    sourceAnnotation.ranges, this.model.sourceMap, this.model.chromeRanges),
            } : {}),
            ...(pdfPageIndexHint === null ? {} : { pdfPageIndexHint }),
            ...(pdfRegion ? { pdfRegion } : {}),
            ...(textQuote ? { textQuote } : {}),
        };
        return draft;
    }

    // The model's `zoteroNotes` is the tab's notes bridge. It is fixed for a
    // tab, but the PDF it resolves can arrive later (a saved snapshot learns
    // its source PDF after it opens), so a new source refreshes the list.
    syncZoteroNotesAdapter(model = this.model) {
        if (!this.zoteroNotesPanel) return;
        const adapter = typeof model?.zoteroNotes?.list === 'function'
            ? model.zoteroNotes
            : null;
        const sourceKey = String(model?.sourceItemID ?? '');
        if (adapter !== this.zoteroNotesAdapter) {
            this.zoteroNotesAdapter = adapter;
            this.zoteroNotesSourceKey = sourceKey;
            this.zoteroNotesPanel.setAdapter(adapter);
            this.setNotesColumnAvailable(Boolean(adapter));
            return;
        }
        if (adapter && sourceKey !== this.zoteroNotesSourceKey) {
            this.zoteroNotesSourceKey = sourceKey;
            void this.zoteroNotesPanel.refresh();
        }
    }

    // Without a notes bridge (the browser preview, a test, a PDF that is
    // gone) the right column and its edge are not shown at all.
    setNotesColumnAvailable(available) {
        const next = Boolean(available);
        if (next === this.notesColumnAvailable) return;
        this.notesColumnAvailable = next;
        this.renderSidePanelVisibility('notes');
    }

    syncZoteroNotesState() {
        const panel = this.zoteroNotesPanel;
        if (!panel || !this.elements?.annotationsNoteButton) return;
        this.elements.annotationsNoteButton.hidden = !panel.canCreateFromAnnotations;
        this.elements.annotationsToolbar.hidden = this.elements.notesCount.hidden
            && !panel.canCreateFromAnnotations;
        for (const button of this.elements.notesList.querySelectorAll(
            '.markdown-note-add-to-note'
        )) {
            this.syncAddToNoteButton(button);
        }
        this.editor?.refreshAnnotationNoteTarget?.();
    }

    syncAddToNoteButton(button, annotation = findOverlayAnnotation(
        this.displayedAnnotationOverlay || this.model.annotationOverlay,
        button.getAttribute('data-annotation-id')
    )) {
        const state = this.addToNoteState(annotation);
        button.hidden = state.status === 'hidden';
        button.setAttribute('aria-disabled', state.status === 'enabled' ? 'false' : 'true');
        const label = state.status === 'enabled' && state.targetTitle
            ? this.t('notes.addToNoteTarget', { title: state.targetTitle })
            : this.t(state.status === 'enabled'
                ? 'notes.addToNote'
                : state.reasonKey || 'notes.addToNote');
        button.setAttribute('aria-label', label);
        button.setAttribute('title', label);
    }

    // Whether "Add to Note" can take this annotation (or, without one, a
    // Markdown selection) right now: hidden when the tab has no notes column,
    // disabled with a reason, or enabled. A disabled control stays focusable
    // and explains itself when used, since a disabled button shows no tooltip.
    addToNoteState(annotation = null) {
        const panel = this.zoteroNotesPanel;
        if (!panel?.available) return { status: 'hidden' };
        if (annotation && isMarkdownAnnotation(annotation)) {
            return { status: 'disabled', reasonKey: 'notes.addToNoteNotInPDF' };
        }
        if (!panel.canPrepareInsert) {
            return { status: 'disabled', reasonKey: 'notes.addToNoteNeedsNote' };
        }
        return { status: 'enabled', targetTitle: panel.insertTargetTitle,
            targetIdentity: panel.insertTargetIdentity };
    }

    async addAnnotationToNote(annotationID, targetIdentity = undefined) {
        const annotation = findOverlayAnnotation(
            this.model.annotationOverlay,
            annotationID
        );
        if (annotation && isMarkdownAnnotation(annotation)) {
            throw noteBridgeError(
                NOTE_ANNOTATION_NOT_IN_PDF,
                'The annotation has not reached the PDF yet'
            );
        }
        const adapter = this.zoteroNotesAdapter;
        const panel = await this.requireInsertableNote(targetIdentity);
        const annotations = await adapter.annotationsForNote([annotationID]);
        await panel.insertAnnotations(annotations, {
            segmentsFor: json => this.noteSegmentsForAnnotationKey(json?.id),
        });
    }

    async addSelectionToNote(annotation, selectionContext, targetIdentity = undefined) {
        // Read the supplied selection snapshot before mounting an editor can
        // move focus. Bind the destination before starting PDF location too.
        const model = this.model;
        const draftPromise = this.prepareMarkdownAnnotationDraft(annotation, selectionContext);
        const [panel, draft] = await Promise.all([
            this.requireInsertableNote(targetIdentity),
            draftPromise,
        ]);
        const pdfPageSelection = mappedPageSelection(model, draft);
        const annotations = await this.zoteroNotesAdapter.selectionForNote(
            pdfPageSelection ? { ...draft, pdfPageSelection } : draft
        );
        // A passage split across pages is placed part by part from the PDF
        // text, which says nothing of where its formulas are.
        const segments = annotations.length === 1
            ? this.noteSegmentsForRanges(draft.ranges)
            : null;
        await panel.insertAnnotations(annotations, {
            segmentsFor: () => segments,
        });
    }

    // The text and formulas the reader shows for Markdown `ranges`, for a
    // note highlight, or null when the passage has no formula.
    noteSegmentsForRanges(ranges) {
        const markdown = String(this.model?.markdown || '');
        const cache = this.analysisCache;
        try {
            return noteMathSegmentsForRanges(markdown, ranges, {
                analyses: cache
                    ? {
                        citations: () => computeMarkdownCitations(cache, markdown),
                        footnotes: () => computeMarkdownFootnotes(cache, markdown),
                    }
                    : null,
            });
        }
        catch (error) {
            this.zotero?.logError?.(error);
            return null;
        }
    }

    // The note segments of the PDF annotation `key`, from where the reader
    // placed it in the Markdown. An annotation the reader could not place, or
    // a local highlight, has none.
    noteSegmentsForAnnotationKey(key) {
        const matched = this.model?.annotationOverlay?.matched;
        if (this.noteAnnotationIndex?.source !== matched) {
            this.noteAnnotationIndex = {
                source: matched,
                byID: new Map((Array.isArray(matched) ? matched : [])
                    .flatMap(item => (item.pdfAnnotationParts || [item]).map(part => (
                        [String(part.id || ''), part]
                    )))),
            };
        }
        const annotation = this.noteAnnotationIndex.byID.get(String(key || ''));
        if (!annotation || isMarkdownAnnotation(annotation)) return null;
        const segments = this.noteSegmentsForRanges(annotation.ranges);
        if (!segments) return null;
        // The PDF still stores the text from before formula subscripts were
        // kept. The note accepts that text as this same passage.
        const legacy = legacyMathEmphasisVisibleTextForRanges(
            String(this.model?.markdown || ''),
            annotation.ranges
        );
        if (legacy) segments.legacySavedText = legacy;
        return segments;
    }

    async requireInsertableNote(targetIdentity = undefined) {
        const panel = this.zoteroNotesPanel;
        if (!panel?.available) {
            throw new Error('Zotero notes are unavailable');
        }
        if (targetIdentity !== undefined && targetIdentity !== panel.insertTargetIdentity) {
            throw noteBridgeError(NOTE_TARGET_CHANGED, 'The displayed note destination changed');
        }
        if (!panel.canPrepareInsert) {
            throw noteBridgeError(NOTE_EDITOR_UNAVAILABLE, 'No note destination is available');
        }
        if (!this.sidePanels.notes.visible
            && !this.setSidePanelVisibility('notes', true, { source: 'user' })) {
            throw noteBridgeError(NOTE_EDITOR_UNAVAILABLE, 'The note editor cannot be shown');
        }
        return panel.prepareInsert();
    }

    async createNoteFromAnnotations() {
        const panel = this.zoteroNotesPanel;
        if (!panel?.canCreateFromAnnotations) return;
        if (!this.sidePanels.notes.visible
            && !this.setSidePanelVisibility('notes', true, { source: 'user' })) {
            throw noteBridgeError(NOTE_EDITOR_UNAVAILABLE, 'The note editor cannot be shown');
        }
        await panel.createFromAnnotations({
            segmentsFor: key => this.noteSegmentsForAnnotationKey(key),
        });
    }

    // An expected refusal (no open note, an annotation not in the PDF yet, a
    // passage the PDF index cannot place) is explained, not logged.
    reportNotesFailure(error, messageKey = 'notes.actionFailed') {
        const expectedKey = ADD_TO_NOTE_ERROR_KEYS.get(error?.code);
        if (error && !expectedKey) this.zotero?.logError?.(error);
        if (this.destroyed || !this.elements?.actionStatus) return;
        this.setDocumentActionStatus(expectedKey || messageKey, {
            dismissAfter: true,
        });
    }

    async updateAnnotationComment(annotationID, comment) {
        const { itemID, sourceItemID } = this.model;
        const annotation = findOverlayAnnotation(
            this.model.annotationOverlay,
            annotationID
        );
        if (isMarkdownAnnotation(annotation)) {
            if (typeof this.model.onUpdateMarkdownAnnotation !== 'function') {
                throw new Error('Markdown annotation changes are unavailable');
            }
            const saved = await this.model.onUpdateMarkdownAnnotation(
                annotationID,
                annotationUpdate(annotation, { comment })
            );
            comment = saved?.comment ?? comment;
        }
        else {
            if (typeof this.model.onUpdateAnnotationComment !== 'function') {
                throw new Error('PDF annotation comment changes are unavailable');
            }
            await this.model.onUpdateAnnotationComment(annotationID, comment);
        }
        if (this.destroyed || this.model.itemID !== itemID || this.model.sourceItemID !== sourceItemID) return;
        const [primaryID] = this.model.onGetSynchronizedAnnotationIDs?.(annotationID) || [];
        this.model.annotationOverlay = transformAnnotationOverlay(this.model.annotationOverlay, rows => (
            rows.map(row => row.id === annotationID || row.id === primaryID ? { ...row, comment } : row)
        ));
        this.render(this.model);
    }

    replaceVisibleAnnotation(annotationID, annotation) {
        this.model.annotationOverlay = mapAnnotationOverlay(
            this.model.annotationOverlay,
            annotationID,
            () => annotation
        );
        this.render(this.model);
    }

    createStylesheet(stylesheetText) {
        const style = this.createElement('style', {
            'data-mktero-styles': 'embedded',
        });
        style.textContent = stylesheetText;
        return style;
    }

    createLayoutRoot() {
        if (!this.document.createXULElement) return this.host;
        const root = this.document.createXULElement('vbox');
        root.setAttribute('flex', '1');
        Object.assign(root.style, {
            width: '100%',
            height: '100%',
            minWidth: '0',
            minHeight: '0',
            overflow: 'hidden',
        });
        root.appendChild(this.host);
        return root;
    }

    createContent() {
        const initialLoading = createLoadingPresentation({
            status: 'loading',
            progress: 0,
            preserveContent: false,
        }, this.t);
        const progress = this.createElement('progress', {
            id: 'mktero-progress',
            max: '100',
            value: '0',
        });
        progress.hidden = true;
        const warning = this.createElement('div', {
            id: 'mktero-warning',
            class: 'message warning',
            role: 'status',
            'aria-live': 'polite',
            'aria-atomic': 'true',
        });
        warning.hidden = true;
        const warningMessage = this.createElement('p', {
            class: 'message-body',
        });
        const warningActions = this.createElement('div', {
            class: 'message-actions',
        });
        const warningSettings = this.createElement('button', {
            id: 'mktero-warning-settings',
            class: 'message-action',
            type: 'button',
            'aria-label': this.t('viewer.openSettings'),
            title: this.t('viewer.openSettings'),
        }, this.t('viewer.openSettings'));
        warningSettings.hidden = true;
        appendChildren(warningActions, warningSettings);
        appendChildren(warning, warningMessage, warningActions);
        const error = this.createElement('div', {
            id: 'mktero-error',
            class: 'message error',
            role: 'alert',
            'aria-live': 'assertive',
        });
        error.hidden = true;
        const errorMessage = this.createElement('p', {
            class: 'message-body',
        });
        const errorActions = this.createElement('div', {
            class: 'message-actions',
        });
        const errorRetry = this.createElement('button', {
            id: 'mktero-error-retry',
            class: 'message-action message-action--primary',
            type: 'button',
            'aria-label': this.t('viewer.retryConversion'),
            title: this.t('viewer.retryConversion'),
        });
        errorRetry.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.refreshCw,
            {
                className: 'message-action-icon',
                size: 15,
            }
        ));
        errorRetry.appendChild(this.createElement(
            'span',
            { class: 'message-action-label' },
            this.t('viewer.retryConversion')
        ));
        const errorParsingOptions = this.createElement('button', {
            id: 'mktero-error-mineru-options', class: 'message-action', type: 'button',
        }, this.t('mineruOptions.open'));
        const errorSettings = this.createElement('button', {
            id: 'mktero-error-settings',
            class: 'message-action',
            type: 'button',
            'aria-label': this.t('viewer.openSettings'),
            title: this.t('viewer.openSettings'),
        }, this.t('viewer.openSettings'));
        const errorReport = this.createElement('button', {
            id: 'mktero-error-report',
            class: 'message-action',
            type: 'button',
            'aria-label': this.t('diagnostics.actionAria'),
            title: this.t('diagnostics.actionAria'),
        });
        errorReport.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.bug,
            {
                className: 'message-action-icon',
                size: 15,
            }
        ));
        errorReport.appendChild(this.createElement(
            'span',
            { class: 'message-action-label' },
            this.t('diagnostics.action')
        ));
        appendChildren(errorActions, errorRetry, errorParsingOptions, errorSettings, errorReport);
        appendChildren(error, errorMessage, errorActions);
        const spinner = createLucideIcon(
            this.document,
            LUCIDE_ICONS.loaderCircle,
            {
                className: 'loading-spinner',
                size: 38,
            }
        );
        const loadingTitle = this.createElement(
            'h2',
            { id: 'mktero-loading-title' },
            initialLoading.title
        );
        const loadingDetail = this.createElement(
            'p',
            { id: 'mktero-loading-detail' },
            initialLoading.detail
        );
        const progressHeadingLabel = this.createElement(
            'span',
            {},
            this.t('loading.progress')
        );
        const loadingProgressLabel = this.createElement(
            'strong',
            { id: 'mktero-loading-progress-label' },
            initialLoading.progressLabel
        );
        const loadingProgressHeading = this.createElement(
            'div',
            { class: 'loading-progress-heading' }
        );
        appendChildren(
            loadingProgressHeading,
            progressHeadingLabel,
            loadingProgressLabel
        );
        const loadingProgress = this.createElement('progress', {
            id: 'mktero-loading-progress',
            max: '100',
            value: '0',
        });
        const loadingHint = this.createElement(
            'p',
            { id: 'mktero-loading-hint', class: 'loading-hint' },
            initialLoading.hint
        );
        const loadingContent = this.createElement('div', { class: 'loading-content' });
        appendChildren(
            loadingContent,
            loadingTitle,
            loadingDetail,
            loadingProgressHeading,
            loadingProgress,
            loadingHint
        );
        const loading = this.createElement('section', {
            id: 'mktero-loading',
            class: 'loading-state',
            role: 'status',
            'aria-live': 'polite',
            'aria-atomic': 'true',
        });
        const loadingCard = this.createElement('div', { class: 'loading-card' });
        appendChildren(loadingCard, spinner, loadingContent);
        appendChildren(loading, loadingCard);

        const editorHost = this.createElement('div', {
            id: 'mktero-editor',
            class: 'markdown-editor-host',
        });
        const primaryPane = this.createElement('section', {
            class: 'markdown-reading-pane markdown-reading-pane--original markdown-paper',
            'data-comparison-pane': 'original',
            'aria-label': this.t('ai.translationView.original'),
        });
        primaryPane.appendChild(editorHost);
        const readingLayout = this.createElement('div', {
            class: 'markdown-reading-layout',
        });
        readingLayout.appendChild(primaryPane);
        const readingProgressBar = this.createElement('div', {
            class: 'markdown-reading-progress-bar',
        });
        const readingProgress = this.createElement('div', {
            class: 'markdown-reading-progress',
            role: 'progressbar',
            'aria-label': this.t('viewer.readingProgress'),
            'aria-valuemin': '0',
            'aria-valuemax': '100',
            'aria-valuenow': '0',
        });
        readingProgress.hidden = true;
        readingProgress.appendChild(readingProgressBar);
        readingLayout.appendChild(readingProgress);
        const translationToast = this.createElement('div', {
            class: 'markdown-translation-toast', role: 'status', 'aria-atomic': 'true',
        });
        translationToast.hidden = true;
        const translationToastLabel = this.createElement('span');
        appendChildren(
            translationToast,
            createLucideIcon(this.document, LUCIDE_ICONS.check, { size: 20 }),
            translationToastLabel
        );
        readingLayout.appendChild(translationToast);
        const sourcePeekImage = this.createElement('img', {
            class: 'markdown-source-peek-image',
            alt: '',
            draggable: 'false',
        });
        const sourcePeekCaption = this.createElement('span', {
            class: 'markdown-source-peek-caption',
        });
        const sourcePeek = this.createElement('button', {
            id: 'mktero-source-peek',
            class: 'markdown-source-peek',
            type: 'button',
            hidden: 'true',
            'aria-label': this.t('viewer.sourcePeekOpen'),
            title: this.t('viewer.sourcePeekOpen'),
        });
        appendChildren(sourcePeek, sourcePeekImage, sourcePeekCaption);
        const focusExit = this.createElement('button', {
            id: 'mktero-focus-exit',
            class: 'markdown-focus-exit',
            type: 'button',
            'aria-label': this.t('viewer.focusModeExit'),
            title: this.t('viewer.focusModeExit'),
        });
        focusExit.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.minimize2,
            {
                className: 'markdown-focus-exit-icon',
                size: 16,
            }
        ));
        const snapshotHost = this.createElement('div', {
            id: 'mktero-snapshot',
            class: 'markdown-snapshot-host markdown-paper',
            tabindex: '0',
        });
        snapshotHost.hidden = true;
        const documentActions = this.createDocumentActions();
        readingLayout.appendChild(documentActions.documentSearchPanel);
        const shortcutsPanel = this.createShortcutsPanel();
        // The peek floats over the reading area, below the toolbar. Anchoring
        // it to the editor would place it over the toolbar and its dropdowns,
        // which live in the toolbar's own stacking context.
        readingLayout.appendChild(sourcePeek);
        const sourceComparisonPanel = createSourceComparisonPanel({
            document: this.document,
            translate: (key, values) => this.t(key, values),
            renderPage: (location, options) => (
                this.model.onRenderSourcePeek?.(location, {
                    ...options,
                    createCanvas: (width, height) => (
                        this.createSourceComparisonCanvas(width, height)
                    ),
                    ownerDocument: this.document,
                })
            ),
            revealMarkdown: range => this.locateMarkdownOffset(range.from, range),
            followMarkdown: (offset, anchor) => this.restoreReadingPosition(offset, anchor),
        });
        readingLayout.appendChild(sourceComparisonPanel.element);
        // The banner is the visible exit from correction mode. Its message is
        // the live region; the button sits outside it so a change of the
        // saved-correction count does not re-announce the button label.
        const correctionBanner = this.createElement('div', {
            class: 'markdown-correction-banner',
        });
        correctionBanner.hidden = true;
        const correctionBannerMessage = this.createElement('span', {
            class: 'markdown-correction-banner-message',
            role: 'status',
            'aria-live': 'polite',
        });
        const correctionFinish = this.createElement('button', {
            id: 'mktero-correction-finish',
            class: 'markdown-correction-finish',
            type: 'button',
        }, this.t('revision.finish'));
        appendChildren(
            correctionBanner,
            correctionBannerMessage,
            correctionFinish
        );
        const correctionUndo = this.createElement('div', {
            class: 'markdown-correction-undo',
            role: 'status',
            'aria-live': 'polite',
            'aria-atomic': 'true',
        });
        const correctionUndoMessage = this.createElement(
            'span',
            { class: 'markdown-correction-undo-message' }
        );
        const correctionUndoButton = this.createElement('button', {
            class: 'markdown-correction-undo-button',
            type: 'button',
            'aria-label': this.t('revision.undoDeleteLabel'),
            title: this.t('revision.undoDeleteLabel'),
        }, this.t('revision.undoDelete'));
        appendChildren(correctionUndo, correctionUndoMessage, correctionUndoButton);
        correctionUndo.hidden = true;
        documentActions.toolbar.appendChild(focusExit);
        const editorSection = this.createElement('section', {
            class: 'markdown-editor',
            'aria-label': this.t('viewer.readOnly'),
        });
        appendChildren(
            editorSection,
            documentActions.toolbar,
            correctionBanner,
            documentActions.translationProgress,
            readingLayout,
            correctionUndo,
            snapshotHost
        );
        const outlineTitle = this.createElement('h2', {
            class: 'markdown-outline-title',
        });
        outlineTitle.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.fileText,
            { className: 'markdown-panel-title-icon', size: 16 }
        ));
        const outlineTitleLabel = this.createElement(
            'span',
            { class: 'markdown-panel-title-label' },
            this.t('viewer.outlineTitle')
        );
        outlineTitle.appendChild(outlineTitleLabel);
        const outlineSegmentButtons = OUTLINE_SEGMENTS.map(segment => (
            this.createOutlineSegmentButton(
                segment,
                OUTLINE_SEGMENT_LABEL_KEYS[segment]
            )
        ));
        const outlineSegments = this.createElement('div', {
            class: 'markdown-outline-segments',
            role: 'tablist',
            'aria-label': this.t('viewer.outlineSections'),
        });
        appendChildren(outlineSegments, ...outlineSegmentButtons);
        const outlineHeader = this.createElement('div', {
            class: 'markdown-outline-header',
        });
        appendChildren(outlineHeader, outlineTitle, outlineSegments);
        const outlineList = this.createElement('ol', {
            id: 'mktero-outline-list',
            class: 'markdown-outline-list',
            role: 'tabpanel',
            'aria-labelledby': 'mktero-outline-segment-headings',
        });

        // The paper's annotations, the third segment of the left column, as
        // in the Zotero PDF reader's sidebar.
        const notesCount = this.createElement('span', {
            class: 'markdown-notes-count',
        });
        notesCount.hidden = true;
        const notesSearchInput = this.createElement('input', {
            id: 'mktero-notes-search',
            class: 'markdown-notes-search-input',
            type: 'search',
            autocomplete: 'off',
            autocorrect: 'off',
            spellcheck: 'false',
            'aria-label': this.t('viewer.notesSearch'),
            placeholder: this.t('viewer.notesSearchPlaceholder'),
        });
        const notesSearch = this.createElement('div', {
            class: 'markdown-notes-search',
        });
        notesSearch.appendChild(notesSearchInput);
        notesSearch.hidden = true;
        const annotationsNoteButton = this.createElement('button', {
            class: 'markdown-annotations-note-button',
            type: 'button',
            'aria-label': this.t('notes.fromAnnotations'),
            title: this.t('notes.fromAnnotations'),
        });
        annotationsNoteButton.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.notebookPen,
            { className: 'markdown-annotations-note-icon', size: 15 }
        ));
        annotationsNoteButton.hidden = true;
        const annotationsToolbar = this.createElement('div', {
            class: 'markdown-annotations-toolbar',
        });
        appendChildren(
            annotationsToolbar,
            notesSearch,
            notesCount,
            annotationsNoteButton
        );
        const notesFilters = this.createElement('div', {
            class: 'markdown-notes-filters',
        });
        notesFilters.hidden = true;
        const notesHeader = this.createElement('div', {
            class: 'markdown-notes-header',
        });
        appendChildren(notesHeader, annotationsToolbar, notesFilters);
        const notesList = this.createElement('ol', {
            class: 'markdown-notes-list',
        });
        const annotationsPanel = this.createElement('div', {
            id: 'mktero-annotations',
            class: 'markdown-annotations',
            role: 'tabpanel',
            'aria-labelledby': 'mktero-outline-segment-annotations',
        });
        appendChildren(annotationsPanel, notesHeader, notesList);
        const outline = this.createElement('aside', {
            id: 'mktero-outline',
            class: 'markdown-outline',
            'aria-label': this.t('viewer.outline'),
        });
        appendChildren(outline, outlineHeader, outlineList, annotationsPanel);
        outline.style.setProperty(
            '--outline-width',
            `${this.sidePanels.outline.width}px`
        );
        const outlineControls = this.createSidePanelEdge('outline');

        // The paper's Zotero notes. The notes panel fills it.
        const notes = this.createElement('aside', {
            id: 'mktero-notes',
            class: 'markdown-notes',
            'aria-label': this.t('viewer.notes'),
        });
        notes.style.setProperty(
            '--notes-width',
            `${this.sidePanels.notes.width}px`
        );
        const notesControls = this.createSidePanelEdge('notes');

        const workspace = this.createElement('div', { class: 'markdown-workspace' });
        workspace.hidden = true;
        appendChildren(
            workspace,
            outline,
            outlineControls.edge,
            editorSection,
            notesControls.edge,
            notes
        );
        const content = this.createElement('main', {
            id: 'mktero-content',
            'aria-busy': 'true',
        });
        appendChildren(content, loading, workspace);

        const view = this.createElement('div', { class: 'mktero-tab-view' });
        appendChildren(view, progress, warning, error, content, shortcutsPanel.panel);
        return {
            view,
            progress,
            warning,
            warningMessage,
            warningSettings,
            error,
            errorMessage,
            errorRetry,
            errorParsingOptions,
            errorSettings,
            errorReport,
            content,
            loading,
            loadingTitle,
            loadingDetail,
            progressHeadingLabel,
            loadingProgress,
            loadingProgressLabel,
            loadingHint,
            workspace,
            outline,
            outlineTitle,
            outlineTitleLabel,
            outlineSegments,
            outlineSegmentButtons,
            outlineList,
            outlineResizer: outlineControls.resizer,
            outlineToggle: outlineControls.toggle,
            outlineEdge: outlineControls.edge,
            annotationsPanel,
            annotationsToolbar,
            annotationsNoteButton,
            notes,
            notesHeader,
            notesCount,
            notesSearch,
            notesSearchInput,
            notesFilters,
            notesList,
            notesResizer: notesControls.resizer,
            notesToggle: notesControls.toggle,
            notesEdge: notesControls.edge,
            readingLayout,
            primaryPane,
            editorHost,
            snapshotHost,
            correctionBanner,
            correctionBannerMessage,
            correctionFinish,
            correctionUndo,
            correctionUndoMessage,
            correctionUndoButton,
            editorActions: documentActions.toolbar,
            readerResources: documentActions.readerResources,
            citationGraphButton: documentActions.citationGraphButton,
            settingsButton: documentActions.settingsButton,
            githubRepos: documentActions.githubRepos,
            githubReposButton: documentActions.githubReposButton,
            githubReposMenu: documentActions.githubReposMenu,
            sourcePeek,
            sourcePeekImage,
            sourcePeekCaption,
            sourceComparisonPanel,
            sourceComparisonToggle: documentActions.sourceComparisonToggle,
            focusExit,
            navigationBack: documentActions.navigationBack,
            navigationForward: documentActions.navigationForward,
            readingProgress,
            readingProgressBar,
            translationToast,
            translationToastLabel,
            editorSection,
            actionToggle: documentActions.toggle,
            actionMenu: documentActions.menu,
            actionGroups: documentActions.menuGroups,
            outputActionGroup: documentActions.outputActionGroup,
            exportActions: documentActions.exportActions,
            exportToggle: documentActions.exportToggle,
            exportIdleIcon: documentActions.exportIdleIcon,
            exportBusyIcon: documentActions.exportBusyIcon,
            exportMenu: documentActions.exportMenu,
            mineruOptions: documentActions.mineruOptions,
            mineruOptionsLabel: documentActions.mineruOptionsLabel,
            reparse: documentActions.reparse,
            reparseLabel: documentActions.reparseLabel,
            correctionToggle: documentActions.correctionToggle,
            correctionToggleLabel: documentActions.correctionToggleLabel,
            translateDocument: documentActions.translateDocument,
            sectionToggle: documentActions.sectionToggle,
            sectionMenu: documentActions.sectionMenu,
            translateDocumentLabel: documentActions.translateDocumentLabel,
            translationIdleIcon: documentActions.translationIdleIcon,
            translationLoadingIcon: documentActions.translationLoadingIcon,
            translationControls: documentActions.translationControls,
            translationView: documentActions.translationView,
            translationViewButtons: documentActions.translationViewButtons,
            translationViewLabels: documentActions.translationViewLabels,
            translationViewLabel: documentActions.translationViewLabel,
            translatedViewLabel: documentActions.translatedViewLabel,
            translationLanguageChevron:
                documentActions.translationLanguageChevron,
            translationLanguageOptions:
                documentActions.translationLanguageOptions,
            translationStatus: documentActions.translationStatus,
            translationContext: documentActions.translationContext,
            translationFailureNavigation:
                documentActions.translationFailureNavigation,
            translationFailurePosition:
                documentActions.translationFailurePosition,
            previousTranslationFailure:
                documentActions.previousTranslationFailure,
            nextTranslationFailure: documentActions.nextTranslationFailure,
            restoreCorrections: documentActions.restoreCorrections,
            restoreCorrectionsLabel: documentActions.restoreCorrectionsLabel,
            saveSnapshot: documentActions.saveSnapshot,
            saveSnapshotLabel: documentActions.saveSnapshotLabel,
            savePDF: documentActions.savePDF,
            savePDFLabel: documentActions.savePDFLabel,
            print: documentActions.print,
            printLabel: documentActions.printLabel,
            printIdleIcon: documentActions.printIdleIcon,
            printBusyIcon: documentActions.printBusyIcon,
            exportMarkdown: documentActions.exportMarkdown,
            exportMarkdownLabel: documentActions.exportMarkdownLabel,
            exportObsidian: documentActions.exportObsidian,
            exportObsidianLabel: documentActions.exportObsidianLabel,
            exportEpub: documentActions.exportEpub,
            exportEpubLabel: documentActions.exportEpubLabel,
            reportProblem: documentActions.reportProblem,
            reportProblemLabel: documentActions.reportProblemLabel,
            readerControls: documentActions.readerControls,
            annotationTools: documentActions.annotationTools,
            annotationButtons: documentActions.annotationButtons,
            readerFontSize: documentActions.readerFontSize,
            readerFontSizeLabel: documentActions.readerFontSizeLabel,
            readerFontDecrease: documentActions.readerFontDecrease,
            readerFontIncrease: documentActions.readerFontIncrease,
            readerFontValue: documentActions.readerFontValue,
            readerFontFamily: documentActions.readerFontFamily,
            readerFontFamilyLabel: documentActions.readerFontFamilyLabel,
            readerFontPicker: documentActions.readerFontPicker,
            documentSearchToggle: documentActions.documentSearchToggle,
            sourcePeekToggle: documentActions.sourcePeekToggle,
            sourcePeekLabel: documentActions.sourcePeekLabel,
            focusToggle: documentActions.focusToggle,
            typography: documentActions.typography,
            typographyToggle: documentActions.typographyToggle,
            typographyPanel: documentActions.typographyPanel,
            readerFontWeightLabel: documentActions.readerFontWeightLabel,
            readerFontWeightHelp: documentActions.readerFontWeightHelp,
            readerFontWeightGroup: documentActions.readerFontWeightGroup,
            readerThemeLabel: documentActions.readerThemeLabel,
            readerThemeGroup: documentActions.readerThemeGroup,
            readerLineHeightLabel: documentActions.readerLineHeightLabel,
            readerLineHeightGroup: documentActions.readerLineHeightGroup,
            readerWidthLabel: documentActions.readerWidthLabel,
            readerWidthGroup: documentActions.readerWidthGroup,
            readerAlignmentLabel: documentActions.readerAlignmentLabel,
            readerAlignmentGroup: documentActions.readerAlignmentGroup,
            translationProgress: documentActions.translationProgress,
            translationProgressBar: documentActions.translationProgressBar,
            documentSearchPanel: documentActions.documentSearchPanel,
            shortcutsPanel: shortcutsPanel.panel,
            shortcutsClose: shortcutsPanel.close,
            documentSearchInput: documentActions.documentSearchInput,
            documentSearchCount: documentActions.documentSearchCount,
            documentSearchPrevious: documentActions.documentSearchPrevious,
            documentSearchNext: documentActions.documentSearchNext,
            documentSearchClose: documentActions.documentSearchClose,
            actionStatus: documentActions.status,
        };
    }

    createDocumentSearchControls() {
        const toggle = this.createElement('button', {
            id: 'mktero-document-search-toggle',
            class: 'markdown-document-search-toggle',
            type: 'button',
            'aria-expanded': 'false',
            'aria-controls': 'mktero-document-search-panel',
            'aria-label': this.t('viewer.find'),
            title: this.t('viewer.find'),
        });
        toggle.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.search,
            {
                className: 'markdown-document-search-icon',
                size: 16,
            }
        ));
        const input = this.createElement('input', {
            id: 'mktero-document-search-input',
            class: 'markdown-document-search-input',
            type: 'search',
            'aria-label': this.t('viewer.find'),
            placeholder: this.t('viewer.findPlaceholder'),
            autocomplete: 'off',
            autocorrect: 'off',
            spellcheck: 'false',
        });
        const count = this.createElement('span', {
            class: 'markdown-document-search-count',
            role: 'status',
            'aria-live': 'polite',
            'aria-atomic': 'true',
        });
        const previous = this.createElement('button', {
            class: 'markdown-document-search-button',
            type: 'button',
            'aria-label': this.t('viewer.findPrevious'),
            title: this.t('viewer.findPrevious'),
        });
        previous.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.chevronUp,
            { size: 16 }
        ));
        const next = this.createElement('button', {
            class: 'markdown-document-search-button',
            type: 'button',
            'aria-label': this.t('viewer.findNext'),
            title: this.t('viewer.findNext'),
        });
        next.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.chevronDown,
            { size: 16 }
        ));
        const close = this.createElement('button', {
            class: 'markdown-document-search-button',
            type: 'button',
            'aria-label': this.t('viewer.findClose'),
            title: this.t('viewer.findClose'),
        });
        close.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.x,
            { size: 16 }
        ));
        const divider = this.createElement('span', {
            class: 'markdown-document-search-divider',
            role: 'separator',
            'aria-orientation': 'vertical',
        });
        const panel = this.createElement('div', {
            id: 'mktero-document-search-panel',
            class: 'markdown-document-search-panel',
            role: 'search',
            'aria-label': this.t('viewer.find'),
        });
        panel.hidden = true;
        appendChildren(panel, input, count, divider, previous, next, close);
        return {
            documentSearchToggle: toggle,
            documentSearchPanel: panel,
            documentSearchInput: input,
            documentSearchCount: count,
            documentSearchPrevious: previous,
            documentSearchNext: next,
            documentSearchClose: close,
        };
    }

    navigationLabel(key, direction) {
        return this.t(key, { shortcut: this.navigationShortcuts[direction] });
    }

    syncNavigationLabels() {
        const labels = [
            [this.elements.navigationBack, 'viewer.navigationBack', 'back'],
            [
                this.elements.navigationForward,
                'viewer.navigationForward',
                'forward',
            ],
        ];
        for (const [element, key, direction] of labels) {
            const label = this.navigationLabel(key, direction);
            element.setAttribute('aria-label', label);
            element.setAttribute('title', label);
        }
    }

    createShortcutsPanel() {
        const close = this.createElement('button', {
            id: 'mktero-shortcuts-close',
            class: 'mktero-shortcuts-close',
            type: 'button',
            'aria-label': this.t('viewer.shortcutsClose'),
            title: this.t('viewer.shortcutsClose'),
        });
        close.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.x,
            { size: 16 }
        ));
        const title = this.createElement(
            'h2',
            {
                id: 'mktero-shortcuts-title',
                class: 'mktero-shortcuts-title',
            },
            this.t('viewer.shortcutsTitle')
        );
        const groups = this.createElement('div', {
            class: 'mktero-shortcuts-groups',
        });
        const dialog = this.createElement('div', {
            class: 'mktero-shortcuts-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'mktero-shortcuts-title',
        });
        const header = this.createElement('div', {
            class: 'mktero-shortcuts-header',
        });
        appendChildren(header, title, close);
        appendChildren(dialog, header, groups);
        const backdrop = this.createElement('div', {
            id: 'mktero-shortcuts-panel',
            class: 'mktero-shortcuts-backdrop',
        });
        backdrop.hidden = true;
        backdrop.appendChild(dialog);
        this.listen(close, 'click', () => this.closeShortcutsPanel());
        this.listen(backdrop, 'pointerdown', event => {
            if (event.target === backdrop) this.closeShortcutsPanel();
        });
        return { panel: backdrop, close };
    }

    createDocumentActions() {
        const backLabel = this.navigationLabel('viewer.navigationBack', 'back');
        const forwardLabel = this.navigationLabel(
            'viewer.navigationForward',
            'forward'
        );
        const navigationBack = this.createElement('button', {
            id: 'mktero-navigation-back',
            class: 'markdown-reader-action markdown-reader-navigation-back',
            type: 'button',
            'aria-label': backLabel,
            title: backLabel,
            disabled: 'true',
        });
        const navigationForward = this.createElement('button', {
            id: 'mktero-navigation-forward',
            class: 'markdown-reader-action markdown-reader-navigation-forward',
            type: 'button',
            'aria-label': forwardLabel,
            title: forwardLabel,
            disabled: 'true',
        });
        navigationForward.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.arrowRight,
            {
                className: 'markdown-reader-action-icon',
                size: 18,
            }
        ));
        navigationBack.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.arrowLeft,
            {
                className: 'markdown-reader-action-icon',
                size: 18,
            }
        ));
        const toggle = this.createElement('button', {
            id: 'mktero-document-actions',
            class: 'markdown-reader-action markdown-reader-action--primary',
            type: 'button',
            'aria-expanded': 'false',
            'aria-controls': 'mktero-document-action-menu',
            'aria-haspopup': 'dialog',
            'aria-label': this.t('viewer.documentActionsToggle'),
            title: this.t('viewer.documentActionsToggle'),
        });
        toggle.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.moreHorizontal,
            {
                className: 'markdown-reader-action-icon',
                size: 18,
            }
        ));
        const menu = this.createElement('div', {
            id: 'mktero-document-action-menu',
            class: 'markdown-reader-action-menu',
            role: 'dialog',
            'aria-label': this.t('viewer.documentActions'),
            'aria-hidden': 'true',
        });
        const readerFontDecrease = this.createElement('button', {
            id: 'mktero-reader-font-decrease',
            class: 'markdown-reader-font-button',
            type: 'button',
            'aria-label': this.t('viewer.textSizeDecrease'),
            title: this.t('viewer.textSizeDecrease'),
        }, 'A−');
        const readerFontValue = this.createElement('output', {
            id: 'mktero-reader-font-value',
            class: 'markdown-reader-font-value',
            'aria-live': 'polite',
            'aria-atomic': 'true',
        });
        const readerFontIncrease = this.createElement('button', {
            id: 'mktero-reader-font-increase',
            class: 'markdown-reader-font-button',
            type: 'button',
            'aria-label': this.t('viewer.textSizeIncrease'),
            title: this.t('viewer.textSizeIncrease'),
        }, 'A+');
        const readerFontControls = this.createElement('span', {
            class: 'markdown-reader-font-controls',
        });
        appendChildren(
            readerFontControls,
            readerFontDecrease,
            readerFontValue,
            readerFontIncrease
        );
        const readerFontSizeLabel = this.createElement('span', {
            id: 'mktero-reader-font-size-label',
            class: 'markdown-typography-label',
        }, this.t('viewer.textSize'));
        const readerFontSize = this.createElement('div', {
            class: 'markdown-reader-font-size',
            role: 'group',
            'aria-labelledby': 'mktero-reader-font-size-label',
        });
        readerFontSize.appendChild(readerFontControls);
        const readerFontSizeRow = this.createElement('div', {
            class: 'markdown-typography-row',
        });
        appendChildren(readerFontSizeRow, readerFontSizeLabel, readerFontSize);
        const readerFontPicker = createReaderPicker(this.document, {
            id: 'mktero-reader-font-family',
            optionsID: 'mktero-reader-font-options',
            label: this.t('viewer.textFont'),
        });
        const readerFontFamilyLabel = this.createElement('span', {
            id: 'mktero-reader-font-family-label',
            class: 'markdown-typography-label',
        }, this.t('viewer.textFont'));
        const readerFontFamily = this.createElement('div', {
            class: 'markdown-reader-font-family',
            role: 'group',
            'aria-labelledby': 'mktero-reader-font-family-label',
        });
        readerFontFamily.appendChild(readerFontPicker.element);
        const readerFontFamilyRow = this.createElement('div', {
            class: 'markdown-typography-row',
        });
        appendChildren(
            readerFontFamilyRow,
            readerFontFamilyLabel,
            readerFontFamily
        );
        const readerFontRow = this.createElement('div', {
            class: 'markdown-typography-font-row',
        });
        appendChildren(readerFontRow, readerFontSizeRow, readerFontFamilyRow);
        const readerFontWeight = this.createTypographySegmentGroup({
            id: 'mktero-reader-font-weight',
            labelKey: 'viewer.fontWeight',
            attribute: 'data-reader-font-weight',
            options: MARKDOWN_READER_FONT_WEIGHT_OPTIONS,
            selected: this.readerFontWeight,
        });
        const readerTheme = this.createTypographySegmentGroup({
            id: 'mktero-reader-theme',
            labelKey: 'viewer.readerTheme',
            attribute: 'data-reader-theme',
            options: MARKDOWN_READER_THEME_OPTIONS,
            selected: this.readerTheme,
        });
        const readerFontWeightHelp = this.createElement('span', {
            id: 'mktero-reader-font-weight-help',
            class: 'markdown-typography-help',
        }, this.t('preferences.reader.fontWeightHelp'));
        readerFontWeight.row.classList.add('markdown-reader-weight-row');
        readerFontWeight.row.appendChild(readerFontWeightHelp);
        readerFontWeight.group.setAttribute('aria-describedby', readerFontWeightHelp.id);
        for (const button of readerFontWeight.group.children) {
            button.textContent = button.dataset.readerFontWeight;
        }
        readerTheme.group.classList.add('markdown-theme-options');
        for (const button of readerTheme.group.children) {
            const swatch = this.createElement('span', {
                class: 'markdown-theme-swatch',
                'aria-hidden': 'true',
                'data-paper': resolveMarkdownReaderTheme(button.dataset.readerTheme, false),
            }, 'Aa');
            swatch.appendChild(createLucideIcon(this.document, LUCIDE_ICONS.check, {
                className: 'markdown-theme-check',
                size: 12,
            }));
            const label = this.createElement('span', {
                'data-i18n': button.getAttribute('data-i18n'),
            }, button.textContent);
            button.removeAttribute('data-i18n');
            button.replaceChildren(swatch, label);
        }
        const readerLineHeight = this.createTypographySegmentGroup({
            id: 'mktero-reader-line-height',
            labelKey: 'viewer.lineHeight',
            attribute: 'data-reader-line-height',
            options: MARKDOWN_READER_LINE_HEIGHT_OPTIONS,
            selected: this.readerLineHeight,
        });
        const readerWidth = this.createTypographySegmentGroup({
            id: 'mktero-reader-width',
            labelKey: 'viewer.width',
            attribute: 'data-reader-width',
            options: MARKDOWN_READER_WIDTH_OPTIONS,
            selected: this.readerWidth,
        });
        const readerAlignment = this.createTypographySegmentGroup({
            id: 'mktero-reader-alignment',
            labelKey: 'viewer.alignment',
            attribute: 'data-reader-alignment',
            options: MARKDOWN_READER_ALIGNMENT_OPTIONS,
            selected: this.readerAlignment,
        });
        // The PDF source thumbnail is a set-once reading preference, so it
        // lives with the other appearance settings instead of on the toolbar.
        const sourcePeekLabel = this.createElement('span', {
            id: 'mktero-source-peek-label',
            class: 'markdown-typography-label',
        }, this.t('viewer.sourcePeekToggle'));
        const sourcePeekToggle = createReaderSwitch(
            this.document, 'mktero-source-peek-toggle', sourcePeekLabel.id
        );
        const sourcePeekRow = this.createElement('div', {
            class: 'markdown-typography-row markdown-typography-switch-row',
        });
        appendChildren(sourcePeekRow, sourcePeekLabel, sourcePeekToggle);
        const typographyToggle = this.createElement('button', {
            id: 'mktero-typography-toggle',
            class: 'markdown-typography-toggle',
            type: 'button',
            'aria-haspopup': 'dialog',
            'aria-expanded': 'false',
            'aria-controls': 'mktero-typography-panel',
            'aria-label': this.t('viewer.typography'),
            title: this.t('viewer.typography'),
        });
        typographyToggle.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.type,
            {
                className: 'markdown-typography-toggle-icon',
                size: 16,
            }
        ));
        const typographyPanel = this.createElement('div', {
            id: 'mktero-typography-panel',
            class: 'markdown-typography-panel',
            role: 'dialog',
            'aria-label': this.t('viewer.typography'),
        });
        typographyPanel.hidden = true;
        appendChildren(
            typographyPanel,
            readerFontRow,
            readerFontWeight.row,
            readerTheme.row,
            readerLineHeight.row,
            readerWidth.row,
            readerAlignment.row,
            sourcePeekRow
        );
        const typography = this.createElement('div', {
            class: 'markdown-typography',
        });
        appendChildren(typography, typographyToggle, typographyPanel);
        const documentSearchControls = this.createDocumentSearchControls();
        const readerControls = this.createElement('div', {
            class: 'markdown-reader-controls',
        });
        const sourceComparisonToggle = this.createElement('button', {
            id: 'mktero-source-comparison-toggle',
            class: 'markdown-source-comparison-toggle',
            type: 'button',
            'aria-pressed': 'false',
            'aria-label': this.t('viewer.sourceComparisonToggle'),
            title: this.t('viewer.sourceComparisonToggle'),
        });
        sourceComparisonToggle.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.bookOpen,
            { className: 'markdown-source-comparison-toggle-icon', size: 16 }
        ));
        const focusToggle = this.createElement('button', {
            id: 'mktero-focus-toggle',
            class: 'markdown-focus-toggle',
            type: 'button',
            'aria-pressed': 'false',
            'aria-label': this.t('viewer.focusMode'),
            title: this.t('viewer.focusMode'),
        });
        focusToggle.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.maximize2,
            {
                className: 'markdown-focus-toggle-icon',
                size: 16,
            }
        ));
        const githubReposButton = this.createElement('button', {
            id: 'mktero-github-repos',
            class: 'markdown-github-repos-toggle',
            type: 'button',
            'aria-label': this.t('viewer.openGitHubRepositories'),
            title: this.t('viewer.openGitHubRepositories'),
            'aria-haspopup': 'false',
            'aria-expanded': 'false',
            'aria-controls': 'mktero-github-repos-menu',
        });
        githubReposButton.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.github,
            {
                className: 'markdown-github-repos-icon',
                size: 16,
            }
        ));
        githubReposButton.hidden = true;
        const githubReposMenu = this.createElement('div', {
            id: 'mktero-github-repos-menu',
            class: 'markdown-github-repos-menu',
            role: 'menu',
            'aria-label': this.t('viewer.githubRepositories'),
        });
        githubReposMenu.hidden = true;
        const githubRepos = this.createElement('div', {
            class: 'markdown-github-repos',
        });
        githubRepos.hidden = true;
        appendChildren(githubRepos, githubReposButton, githubReposMenu);
        // Paper-related resources sit together at the end of the toolbar,
        // next to the document actions.
        const citationGraphButton = this.createElement('button', {
            id: 'mktero-citation-graph',
            class: 'markdown-citation-graph-toggle',
            type: 'button',
            'aria-haspopup': 'dialog',
            'aria-label': this.t('viewer.openCitationGraph'),
            title: this.t('viewer.openCitationGraph'),
        });
        citationGraphButton.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.network,
            {
                className: 'markdown-citation-graph-icon',
                size: 16,
            }
        ));
        const settingsLabel = this.t('viewer.openSettings');
        const settingsButton = this.createElement('button', {
            id: 'mktero-reader-settings',
            class: 'markdown-reader-action markdown-reader-action--primary',
            type: 'button',
            'aria-label': settingsLabel,
            title: settingsLabel,
        });
        settingsButton.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.settings,
            { size: 18 }
        ));
        const readerResources = this.createElement('div', {
            class: 'markdown-reader-resources',
        });
        appendChildren(
            readerResources,
            githubRepos,
            citationGraphButton,
            settingsButton
        );
        const annotationTools = this.createElement('div', {
            class: 'markdown-annotation-tools', role: 'group',
        });
        const annotationButtons = [];
        for (const [type, key, icon] of [
            ['highlight', 'annotation.toolHighlight', LUCIDE_ICONS.annotationHighlight],
            ['underline', 'annotation.toolUnderline', LUCIDE_ICONS.annotationUnderline],
        ]) {
            const button = this.createElement('button', {
                type: 'button', class: 'markdown-annotation-tool',
                'data-annotation-tool-button': type, 'aria-pressed': 'false',
            });
            button.appendChild(createLucideIcon(this.document, icon, { size: 16 }));
            annotationTools.appendChild(button);
            annotationButtons.push({ button, key });
        }
        // A divider between the view settings and the reading tools.
        const readerControlsDivider = this.createElement('span', {
            class: 'markdown-toolbar-divider',
            'aria-hidden': 'true',
        });
        appendChildren(
            readerControls,
            typography,
            sourceComparisonToggle,
            focusToggle,
            readerControlsDivider,
            documentSearchControls.documentSearchToggle,
            annotationTools
        );
        const correctionToggle = this.createElement('button', {
            id: 'mktero-correction-toggle',
            class: 'markdown-reader-action markdown-reader-action--child',
            type: 'button',
            'aria-label': this.t('revision.start'),
            title: this.t('revision.start'),
        });
        correctionToggle.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.fileText,
            {
                className: 'markdown-reader-action-icon',
                size: 18,
            }
        ));
        const correctionToggleLabel = this.createElement(
            'span',
            { class: 'markdown-reader-action-label' },
            this.t('revision.start')
        );
        correctionToggle.appendChild(correctionToggleLabel);
        const restoreCorrections = this.createElement('button', {
            id: 'mktero-restore-corrections',
            class: 'markdown-reader-action markdown-reader-action--child',
            type: 'button',
            'aria-label': this.t('revision.restoreAll'),
            title: this.t('revision.restoreAll'),
        });
        restoreCorrections.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.refreshCw,
            {
                className: 'markdown-reader-action-icon',
                size: 18,
            }
        ));
        const restoreCorrectionsLabel = this.createElement(
            'span',
            { class: 'markdown-reader-action-label' },
            this.t('revision.restoreAll')
        );
        restoreCorrections.appendChild(restoreCorrectionsLabel);
        const translateDocument = this.createElement('button', {
            id: 'mktero-translate-document',
            class: 'markdown-translation-action',
            type: 'button',
            'aria-label': this.t('ai.translateDocument'),
            title: this.t('ai.translateDocument'),
        });
        const translationIdleIcon = createLucideIcon(
            this.document,
            LUCIDE_ICONS.languages,
            {
                className: 'markdown-reader-action-icon '
                    + 'markdown-translation-idle-icon',
                size: 16,
            }
        );
        const translationLoadingIcon = createLucideIcon(
            this.document,
            LUCIDE_ICONS.loaderCircle,
            {
                className: 'markdown-reader-action-icon '
                    + 'markdown-translation-loading-icon',
                size: 18,
            }
        );
        translationLoadingIcon.setAttribute('hidden', 'hidden');
        appendChildren(
            translateDocument,
            translationIdleIcon,
            translationLoadingIcon
        );
        const translateDocumentLabel = this.createElement(
            'span',
            { class: 'markdown-translation-action-label' },
            this.t('ai.translateDocument')
        );
        translateDocument.appendChild(translateDocumentLabel);
        const translationViewLabel = this.createElement(
            'span',
            {
                id: 'mktero-translation-view-label',
                class: 'markdown-translation-view-label',
            },
            this.t('ai.translationViewLabel')
        );
        const translationView = this.createElement('div', {
            id: 'mktero-translation-view',
            class: 'markdown-translation-view',
            role: 'radiogroup',
            'aria-labelledby': 'mktero-translation-view-label',
        });
        const translationViewButtons = [];
        const translationViewLabels = [];
        let translatedViewLabel = null;
        let translationLanguageChevron = null;
        for (const option of [
            ['original', 'ai.translationView.original'],
            ['translated', 'ai.translationView.translated'],
            ['compare', 'ai.translationView.compare'],
        ]) {
            const button = this.createElement('button', {
                class: 'markdown-translation-view-button',
                type: 'button',
                'data-translation-view': option[0],
                role: 'radio',
                'aria-checked': String(option[0] === 'original'),
                tabindex: option[0] === 'original' ? '0' : '-1',
            });
            const label = this.createElement('span', {
                class: 'markdown-translation-view-button-label',
                'data-i18n': option[1],
            }, this.t(option[1]));
            button.appendChild(label);
            translationViewLabels.push(label);
            if (option[0] === 'translated') {
                translatedViewLabel = label;
                translationLanguageChevron = createLucideIcon(
                    this.document,
                    LUCIDE_ICONS.chevronDown,
                    {
                        className: 'markdown-translation-language-chevron',
                        size: 13,
                    }
                );
                translationLanguageChevron.hidden = true;
                button.appendChild(translationLanguageChevron);
            }
            translationViewButtons.push(button);
            translationView.appendChild(button);
        }
        const translationLanguageOptions = this.createElement('div', {
            id: 'mktero-translation-language-options',
            class: 'markdown-translation-language-options',
            role: 'menu',
            'aria-label': this.t('ai.translationLanguages'),
            'aria-hidden': 'true',
        });
        translationLanguageOptions.hidden = true;
        translationView.appendChild(translationLanguageOptions);
        const translationControls = this.createElement('div', {
            class: 'markdown-translation-controls',
        });
        const translationStatus = this.createElement('span', {
            class: 'markdown-translation-status',
            role: 'status',
            'aria-live': 'polite',
            'aria-atomic': 'true',
        });
        translationStatus.hidden = true;
        const translationContext = this.createElement('span', {
            class: 'markdown-translation-context',
        });
        translationContext.appendChild(translationStatus);
        const translationFailureNavigation = this.createElement('div', {
            class: 'markdown-translation-failure-navigation',
        });
        translationFailureNavigation.hidden = true;
        const previousTranslationFailure = this.createElement('button', {
            class: 'markdown-translation-failure-navigation-button',
            type: 'button',
            'aria-label': this.t('ai.previousTranslationFailure'),
            title: this.t('ai.previousTranslationFailure'),
        });
        previousTranslationFailure.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.chevronUp,
            { size: 16 }
        ));
        const nextTranslationFailure = this.createElement('button', {
            class: 'markdown-translation-failure-navigation-button',
            type: 'button',
            'aria-label': this.t('ai.nextTranslationFailure'),
            title: this.t('ai.nextTranslationFailure'),
        });
        nextTranslationFailure.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.chevronDown,
            { size: 16 }
        ));
        const translationFailurePosition = this.createElement('span', {
            class: 'markdown-translation-failure-position',
            role: 'status',
            'aria-live': 'polite',
            'aria-atomic': 'true',
        });
        appendChildren(
            translationFailureNavigation,
            previousTranslationFailure,
            translationFailurePosition,
            nextTranslationFailure
        );
        appendChildren(
            translationControls,
            translationViewLabel,
            translationView,
            translationContext,
            translationFailureNavigation
        );
        const sectionToggle = this.createElement('button', {
            id: 'mktero-translation-scope',
            class: 'markdown-translation-action markdown-section-toggle',
            type: 'button',
            'aria-haspopup': 'menu',
            'aria-controls': 'mktero-section-menu',
            'aria-expanded': 'false',
        });
        appendChildren(
            sectionToggle,
            createLucideIcon(this.document, LUCIDE_ICONS.languages, { size: 16 }),
            createLucideIcon(this.document, LUCIDE_ICONS.chevronDown, {
                className: 'markdown-translation-language-chevron', size: 12,
            })
        );
        const sectionMenu = this.createElement('div', {
            id: 'mktero-section-menu', class: 'markdown-translation-language-options markdown-section-menu', role: 'menu',
        });
        sectionMenu.hidden = true;
        appendChildren(readerControls, translateDocument, sectionToggle, sectionMenu);
        const mineruOptions = this.createElement('button', {
            id: 'mktero-mineru-options',
            class: 'markdown-reader-action markdown-reader-action--child',
            type: 'button',
        });
        mineruOptions.appendChild(createLucideIcon(this.document, LUCIDE_ICONS.settings, {
            className: 'markdown-reader-action-icon', size: 18,
        }));
        const mineruOptionsLabel = this.createElement('span', {
            class: 'markdown-reader-action-label',
        }, this.t('mineruOptions.open'));
        mineruOptions.appendChild(mineruOptionsLabel);
        const reparse = this.createElement('button', {
            id: 'mktero-reparse',
            class: 'markdown-reader-action markdown-reader-action--child',
            type: 'button',
            'aria-label': this.t('viewer.reparse'),
            title: this.t('viewer.reparse'),
        });
        reparse.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.refreshCw,
            {
                className: 'markdown-reader-action-icon',
                size: 18,
            }
        ));
        const reparseLabel = this.createElement(
            'span',
            { class: 'markdown-reader-action-label' },
            this.t('viewer.reparseShort')
        );
        reparse.appendChild(reparseLabel);
        const saveSnapshot = this.createElement('button', {
            id: 'mktero-save-snapshot',
            class: 'markdown-reader-action markdown-reader-action--child',
            type: 'button',
            'aria-label': this.t('viewer.saveSnapshot'),
            title: this.t('viewer.saveSnapshot'),
        });
        saveSnapshot.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.save,
            {
                className: 'markdown-reader-action-icon',
                size: 18,
            }
        ));
        const saveSnapshotLabel = this.createElement(
            'span',
            { class: 'markdown-reader-action-label' },
            this.t('viewer.saveSnapshotShort')
        );
        saveSnapshot.appendChild(saveSnapshotLabel);
        const savePDF = this.createElement('button', {
            id: 'mktero-save-pdf',
            class: 'markdown-reader-action markdown-reader-action--child',
            type: 'button',
            'aria-label': this.t('viewer.savePDF'),
            title: this.t('viewer.savePDF'),
        });
        savePDF.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.printer,
            {
                className: 'markdown-reader-action-icon',
                size: 18,
            }
        ));
        const savePDFLabel = this.createElement(
            'span',
            { class: 'markdown-reader-action-label' },
            this.t('viewer.savePDFShort')
        );
        savePDF.appendChild(savePDFLabel);
        const exportMarkdown = this.createElement('button', {
            id: 'mktero-export-markdown',
            class: 'markdown-reader-action markdown-reader-action--child',
            type: 'button',
            'aria-label': this.t('viewer.exportMarkdown'),
            title: this.t('viewer.exportMarkdown'),
        });
        exportMarkdown.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.download,
            {
                className: 'markdown-reader-action-icon',
                size: 18,
            }
        ));
        const exportMarkdownLabel = this.createElement(
            'span',
            { class: 'markdown-reader-action-label' },
            this.t('viewer.exportMarkdownShort')
        );
        exportMarkdown.appendChild(exportMarkdownLabel);
        const exportObsidian = this.createElement('button', {
            id: 'mktero-export-obsidian',
            class: 'markdown-reader-action markdown-reader-action--child',
            type: 'button',
            'aria-label': this.t('viewer.exportObsidian'),
            title: this.t('viewer.exportObsidian'),
        });
        exportObsidian.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.bookOpen,
            {
                className: 'markdown-reader-action-icon',
                size: 18,
            }
        ));
        const exportObsidianLabel = this.createElement(
            'span',
            { class: 'markdown-reader-action-label' },
            this.t('viewer.exportObsidianShort')
        );
        exportObsidian.appendChild(exportObsidianLabel);
        const exportEpub = this.createElement('button', {
            id: 'mktero-export-epub',
            class: 'markdown-reader-action markdown-reader-action--child',
            type: 'button',
            'aria-label': this.t('viewer.exportEpub'),
            title: this.t('viewer.exportEpub'),
        });
        exportEpub.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.fileText,
            {
                className: 'markdown-reader-action-icon',
                size: 18,
            }
        ));
        const exportEpubLabel = this.createElement(
            'span',
            { class: 'markdown-reader-action-label' },
            this.t('viewer.exportEpubShort')
        );
        exportEpub.appendChild(exportEpubLabel);
        const reportProblem = this.createElement('button', {
            id: 'mktero-report-problem',
            class: 'markdown-reader-action markdown-reader-action--child',
            type: 'button',
            'aria-label': this.t('diagnostics.actionAria'),
            title: this.t('diagnostics.actionAria'),
        });
        reportProblem.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.bug,
            {
                className: 'markdown-reader-action-icon',
                size: 18,
            }
        ));
        const reportProblemLabel = this.createElement(
            'span',
            { class: 'markdown-reader-action-label' },
            this.t('diagnostics.action')
        );
        reportProblem.appendChild(reportProblemLabel);
        // Grouped by purpose. Reparse uploads the PDF again and can consume
        // conversion quota, so it sits apart, at the end with problem
        // reports. The output group stays empty while the toolbar has room
        // for the Save and export button; a narrow pane moves the four output
        // actions back here (syncExportPlacement).
        const menuGroups = [
            [],
            [correctionToggle, restoreCorrections],
            [mineruOptions, reparse, reportProblem],
        ].map(actions => {
            const group = this.createElement('div', {
                class: 'markdown-reader-action-group',
            });
            appendChildren(group, ...actions);
            return group;
        });
        const outputActionGroup = menuGroups[0];
        appendChildren(menu, ...menuGroups);
        const print = this.createElement('button', {
            id: 'mktero-print-markdown',
            class: 'markdown-reader-action markdown-reader-action--child '
                + 'markdown-toolbar-print-toggle',
            type: 'button',
            'aria-label': this.t('viewer.print'),
            title: this.t('viewer.print'),
        });
        const printIdleIcon = createLucideIcon(
            this.document,
            LUCIDE_ICONS.printer,
            {
                className: 'markdown-reader-action-icon '
                    + 'markdown-toolbar-print-idle-icon',
                size: 16,
            }
        );
        const printBusyIcon = createLucideIcon(
            this.document,
            LUCIDE_ICONS.loaderCircle,
            {
                className: 'markdown-reader-action-icon '
                    + 'markdown-toolbar-print-busy-icon',
                size: 16,
            }
        );
        printBusyIcon.setAttribute('hidden', 'hidden');
        const printLabel = this.createElement(
            'span',
            { class: 'markdown-reader-action-label' },
            this.t('viewer.printShort')
        );
        appendChildren(print, printIdleIcon, printBusyIcon, printLabel);
        const exportToggle = this.createElement('button', {
            id: 'mktero-export-actions',
            class: 'markdown-toolbar-export-toggle',
            type: 'button',
            'aria-expanded': 'false',
            'aria-controls': 'mktero-export-action-menu',
            'aria-haspopup': 'dialog',
            'aria-label': this.t('viewer.exportActionsToggle'),
            title: this.t('viewer.exportActionsToggle'),
        });
        const exportIdleIcon = createLucideIcon(
            this.document,
            LUCIDE_ICONS.share,
            {
                className: 'markdown-toolbar-export-icon',
                size: 16,
            }
        );
        const exportBusyIcon = createLucideIcon(
            this.document,
            LUCIDE_ICONS.loaderCircle,
            {
                className: 'markdown-toolbar-export-icon '
                    + 'markdown-toolbar-export-busy-icon',
                size: 16,
            }
        );
        exportBusyIcon.setAttribute('hidden', 'hidden');
        appendChildren(exportToggle, exportIdleIcon, exportBusyIcon);
        const exportMenu = this.createElement('div', {
            id: 'mktero-export-action-menu',
            class: 'markdown-reader-action-menu markdown-export-action-menu',
            role: 'dialog',
            'aria-label': this.t('viewer.exportActions'),
            'aria-hidden': 'true',
        });
        appendChildren(
            exportMenu,
            saveSnapshot,
            savePDF,
            exportMarkdown,
            exportObsidian,
            exportEpub
        );
        const exportActions = this.createElement('div', {
            class: 'markdown-export-actions',
        });
        appendChildren(exportActions, print, exportToggle, exportMenu);
        const status = this.createElement('span', {
            class: 'markdown-reader-action-status',
            'aria-live': 'polite',
            'aria-atomic': 'true',
        });
        status.hidden = true;
        const editorActions = this.createElement('div', {
            class: 'markdown-reader-actions markdown-reader-toolbar',
            role: 'toolbar',
            'aria-label': this.t('viewer.toolbar'),
        });
        const translationProgressBar = this.createElement('div', {
            class: 'markdown-translation-progress-bar',
        });
        const translationProgress = this.createElement('div', {
            class: 'markdown-translation-progress',
            role: 'progressbar',
            'aria-hidden': 'true',
        });
        translationProgress.hidden = true;
        translationProgress.appendChild(translationProgressBar);
        appendChildren(
            editorActions,
            navigationBack,
            navigationForward,
            readerControls,
            translationControls,
            status,
            readerResources,
            exportActions,
            toggle,
            menu
        );
        return {
            toolbar: editorActions,
            navigationBack,
            navigationForward,
            toggle,
            menu,
            menuGroups,
            outputActionGroup,
            exportActions,
            exportToggle,
            exportIdleIcon,
            exportBusyIcon,
            exportMenu,
            mineruOptions,
            mineruOptionsLabel,
            reparse,
            reparseLabel,
            correctionToggle,
            correctionToggleLabel,
            sectionToggle,
            sectionMenu,
            translateDocument,
            translationIdleIcon,
            translationLoadingIcon,
            translateDocumentLabel,
            translationControls,
            translationView,
            translationViewButtons,
            translationViewLabels,
            translationViewLabel,
            translatedViewLabel,
            translationLanguageChevron,
            translationLanguageOptions,
            translationStatus,
            translationContext,
            translationFailureNavigation,
            translationFailurePosition,
            previousTranslationFailure,
            nextTranslationFailure,
            restoreCorrections,
            restoreCorrectionsLabel,
            saveSnapshot,
            saveSnapshotLabel,
            savePDF,
            savePDFLabel,
            print,
            printLabel,
            printIdleIcon,
            printBusyIcon,
            exportMarkdown,
            exportMarkdownLabel,
            exportObsidian,
            exportObsidianLabel,
            exportEpub,
            exportEpubLabel,
            reportProblem,
            reportProblemLabel,
            citationGraphButton,
            settingsButton,
            readerResources,
            githubRepos,
            githubReposButton,
            githubReposMenu,
            readerControls,
            sourceComparisonToggle,
            annotationTools,
            annotationButtons,
            readerFontSize,
            readerFontSizeLabel,
            readerFontDecrease,
            readerFontIncrease,
            readerFontValue,
            readerFontFamily,
            readerFontFamilyLabel,
            readerFontPicker,
            typography,
            typographyToggle,
            typographyPanel,
            readerFontWeightLabel: readerFontWeight.label,
            readerFontWeightHelp,
            readerFontWeightGroup: readerFontWeight.group,
            readerThemeLabel: readerTheme.label,
            readerThemeGroup: readerTheme.group,
            readerLineHeightLabel: readerLineHeight.label,
            readerLineHeightGroup: readerLineHeight.group,
            readerWidthLabel: readerWidth.label,
            readerWidthGroup: readerWidth.group,
            readerAlignmentLabel: readerAlignment.label,
            readerAlignmentGroup: readerAlignment.group,
            ...documentSearchControls,
            sourcePeekToggle,
            sourcePeekLabel,
            focusToggle,
            translationProgress,
            translationProgressBar,
            status,
        };
    }

    createTypographySegmentGroup({
        id,
        labelKey,
        attribute,
        options,
        selected,
    }) {
        const label = this.createElement('span', {
            id: `${id}-label`,
            class: 'markdown-typography-label',
        }, this.t(labelKey));
        const group = this.createElement('div', {
            id,
            class: 'markdown-typography-segments',
            role: 'radiogroup',
            'aria-labelledby': `${id}-label`,
        });
        for (const option of options) {
            const button = this.createElement('button', {
                class: 'markdown-typography-segment',
                type: 'button',
                role: 'radio',
                'aria-checked': String(option.value === selected),
                tabindex: option.value === selected ? '0' : '-1',
            }, this.t(option.labelKey));
            button.setAttribute(attribute, option.value);
            button.setAttribute('data-i18n', option.labelKey);
            group.appendChild(button);
        }
        const row = this.createElement('div', {
            class: 'markdown-typography-row',
        });
        appendChildren(row, label, group);
        return { row, label, group };
    }

    createSidePanelEdge(name) {
        const panel = this.sidePanels[name];
        const id = `mktero-${name}`;
        const resizer = this.createElement('div', {
            id: `${id}-resizer`,
            class: `markdown-side-panel-resizer markdown-${name}-resizer`,
            role: 'separator',
            tabindex: '0',
            'aria-controls': id,
            'aria-orientation': 'vertical',
            'aria-valuemin': String(panel.minWidth),
            'aria-valuemax': String(panel.maxWidth),
            'aria-valuenow': String(panel.width),
            'aria-label': this.t(panel.resizeLabelKey),
            title: this.t(panel.resizeLabelKey),
        });
        const toggle = this.createElement('button', {
            id: `${id}-toggle`,
            class: `markdown-side-panel-toggle markdown-${name}-toggle`,
            type: 'button',
            'aria-controls': id,
            'aria-expanded': 'true',
            'aria-label': this.t(panel.collapseLabelKey),
            title: this.t(panel.collapseLabelKey),
        });
        toggle.appendChild(this.createSidePanelIcon(panel.collapseIcon));
        const edge = this.createElement('div', {
            class: `markdown-side-panel-edge markdown-${name}-edge`,
        });
        appendChildren(edge, resizer, toggle);
        return { edge, resizer, toggle };
    }

    createOutlineSegmentButton(segment, labelKey) {
        return this.createElement('button', {
            class: 'markdown-outline-segment',
            type: 'button',
            role: 'tab',
            id: `mktero-outline-segment-${segment}`,
            'data-outline-segment': segment,
            'aria-selected': segment === this.outlineSegment
                ? 'true'
                : 'false',
            'aria-controls': segment === OUTLINE_SEGMENT_ANNOTATIONS
                ? 'mktero-annotations'
                : 'mktero-outline-list',
        }, this.t(labelKey));
    }

    createElement(tagName, attributes = {}, text = '') {
        const element = this.document.createElementNS(XHTML_NAMESPACE, tagName);
        for (const [name, value] of Object.entries(attributes)) {
            element.setAttribute(name, value);
        }
        if (text) element.textContent = text;
        return element;
    }

    bindActions() {
        for (const { button } of this.elements.annotationButtons) {
            this.listen(button, 'click', () => {
                if (button.disabled || this.elements.annotationTools.hidden) return;
                const next = button.dataset.annotationToolButton;
                this.setAnnotationTool(this.annotationTool === next ? null : next);
            });
        }
        this.listen(this.elements.navigationBack, 'click', () => {
            this.editor.goNavigationBack?.();
        });
        this.listen(this.elements.navigationForward, 'click', () => {
            this.editor.goNavigationForward?.();
        });
        // Bubble phase: the editor consumes the chord first when it has focus,
        // so this only runs when focus is on the outline, notes, or toolbar.
        this.listen(this.host, 'keydown', event => {
            if (this.isHostedNoteEvent(event)) return;
            this.handleNavigationShortcut(event);
        });
        this.listen(this.elements.documentSearchToggle, 'click', () => {
            if (this.documentSearchOpen) this.closeDocumentSearch();
            else this.openDocumentSearch();
        });
        this.listen(this.elements.sourcePeekToggle, 'click', () => {
            this.changeReaderSourcePeek(!this.readerSourcePeek);
        });
        this.listen(this.elements.sourceComparisonToggle, 'click', () => {
            this.setSourceComparisonOpen(!this.sourceComparisonOpen);
        });
        for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
            this.listen(this.elements.primaryPane, type, this.elements.sourceComparisonPanel.cancelFollow, true);
        }
        this.listen(this.elements.focusToggle, 'click', () => {
            this.setFocusMode(!this.focusMode);
        });
        this.listen(this.elements.focusExit, 'click', () => {
            this.setFocusMode(false);
        });
        this.listen(this.elements.documentSearchClose, 'click', () => {
            this.closeDocumentSearch();
        });
        this.listen(this.elements.documentSearchPrevious, 'click', () => {
            this.stepDocumentSearch(-1);
        });
        this.listen(this.elements.documentSearchNext, 'click', () => {
            this.stepDocumentSearch(1);
        });
        this.listen(this.elements.documentSearchInput, 'input', () => {
            if (this.documentSearchComposing) return;
            this.onDocumentSearchQueryChange();
        });
        this.listen(this.elements.documentSearchInput, 'compositionstart', () => {
            this.documentSearchComposing = true;
        });
        this.listen(this.elements.documentSearchInput, 'compositionend', () => {
            this.documentSearchComposing = false;
            this.onDocumentSearchQueryChange();
        });
        this.listen(this.elements.documentSearchInput, 'keydown', event => {
            this.handleDocumentSearchInputKeydown(event);
        });
        this.listen(this.host, 'keydown', event => {
            if (this.isHostedNoteEvent(event)) return;
            this.handleDocumentSearchShortcut(event);
        }, true);
        this.listen(this.ownerWindow, 'keydown', event => {
            this.handleDocumentSearchShortcut(event, {
                requireForeground: true,
            });
        }, true);
        // Capture phase on the window: the pane's own host listener only sees
        // keys pressed while focus is inside the shadow root, and the chord
        // has to work from the PDF pane, the outline, or the chrome too.
        // A context-pane note is another frame in this window; those keys
        // stay with the note.
        this.listen(this.ownerWindow, 'keydown', event => {
            this.handleNavigationShortcut(event, { requireForeground: true });
        }, true);
        this.listen(this.ownerWindow, 'keydown', event => {
            this.handleCopyShortcut(event);
        }, true);
        for (const type of ['copy', 'cut']) {
            this.listen(this.ownerWindow, type, event => {
                this.cancelForeignCopyDelivery(event);
            }, true);
        }
        // N/P and "?" are ordinary typing keys. The listener stays inside
        // the Markdown shadow tree: Zotero's note editor is another frame in
        // this same window, and a window-level listener scrolls the reader
        // while that note is focused. Selecting the tab focuses this surface,
        // because opening it otherwise leaves the keyboard on the Zotero chrome.
        this.listen(this.mount, 'keydown', event => {
            if (this.isHostedNoteEvent(event)) return;
            this.handleReaderJumpShortcut(event);
        });
        // Alt/Option+N/P is not a typing key. It has to reach an annotation
        // even when focus is still on Zotero's chrome or a hidden frame.
        // Capture runs before the shadow listener, and a handled chord stops
        // there, so the two listeners cannot jump twice.
        this.listen(this.ownerWindow, 'keydown', event => {
            this.handleAnnotationShortcut(event);
        }, true);
        this.listen(this.elements.actionToggle, 'click', () => {
            if (this.elements.actionToggle.disabled) return;
            this.setReaderFontOptionsOpen(false);
            this.setTranslationLanguagesOpen(false);
            this.setTypographyOpen(false);
            this.setDocumentActionsOpen(!this.documentActionsOpen);
        });
        this.listen(this.elements.exportToggle, 'click', () => {
            this.setExportActionsOpen(!this.exportActionsOpen);
        });
        this.listen(this.elements.typographyToggle, 'click', () => {
            this.setDocumentActionsOpen(false);
            this.setTranslationLanguagesOpen(false);
            this.setGitHubReposOpen(false);
            this.setTypographyOpen(!this.typographyOpen);
        });
        this.listen(this.elements.readerFontWeightGroup, 'click', event => {
            const button = event.target?.closest?.('[data-reader-font-weight]');
            if (button) this.changeReaderFontWeight(button.dataset.readerFontWeight);
        });
        this.listen(this.elements.readerThemeGroup, 'click', event => {
            const button = event.target?.closest?.('[data-reader-theme]');
            if (button) this.changeReaderTheme(button.dataset.readerTheme);
        });
        for (const group of [this.elements.readerFontWeightGroup, this.elements.readerThemeGroup]) {
            this.listen(group, 'keydown', event => this.handleTypographySegmentKeydown(event));
        }
        this.listen(this.elements.readerLineHeightGroup, 'click', event => {
            const button = event.target?.closest?.('[data-reader-line-height]');
            if (!button || !this.elements.readerLineHeightGroup.contains(button)) {
                return;
            }
            this.changeReaderLineHeight(
                button.getAttribute('data-reader-line-height')
            );
        });
        this.listen(this.elements.readerWidthGroup, 'click', event => {
            const button = event.target?.closest?.('[data-reader-width]');
            if (!button || !this.elements.readerWidthGroup.contains(button)) {
                return;
            }
            this.changeReaderWidth(button.getAttribute('data-reader-width'));
        });
        this.listen(this.elements.readerAlignmentGroup, 'click', event => {
            const button = event.target?.closest?.('[data-reader-alignment]');
            if (!button || !this.elements.readerAlignmentGroup.contains(button)) {
                return;
            }
            this.changeReaderAlignment(
                button.getAttribute('data-reader-alignment')
            );
        });
        this.listen(this.elements.mineruOptions, 'click', () => {
            void this.adjustParsingOptions(this.elements.actionToggle);
        });
        this.listen(this.elements.errorParsingOptions, 'click', () => {
            void this.adjustParsingOptions(this.elements.errorParsingOptions);
        });
        this.listen(this.elements.reparse, 'click', event => {
            void this.reparseDocument(event.currentTarget);
        });
        this.listen(this.elements.correctionToggle, 'click', () => {
            this.toggleCorrectionMode();
        });
        this.listen(this.elements.correctionFinish, 'click', () => {
            this.finishCorrectionMode();
        });
        this.listen(this.elements.sectionToggle, 'click', () => {
            const active = isCurrentDocumentTranslated(this.model) ? null
                : this.outlineHeadingItems().findLast(item => item.offset <= this.activeNavigationOffset);
            this.openSectionMenu(this.elements.sectionToggle, active?.sourceOffset);
        });
        this.listen(this.elements.sectionMenu, 'click', event => {
            const action = event.target.closest?.('[data-section-action]')?.getAttribute('data-section-action');
            const anchor = this.sectionMenuAnchor;
            if (!action || !anchor) return;
            const section = this.menuSection;
            this.closeSectionMenu(true);
            if (action === 'follow') this.toggleViewportTranslation();
            else if (action === 'document') this.runDocumentTranslationAction();
            else if (action === 'finish') {
                this.runDocumentTranslationAction(this.model.translationView === 'translated' ? 'translated' : 'compare');
            }
            else if (action === 'document-again' || action === 'again') {
                if (action === 'again' && !section) return;
                void this.confirmRetranslation(action === 'again' ? section : null, anchor)
                    .catch(error => this.reportTranslationError(error));
            }
            else this.runSectionTranslation(section, action);
        });
        this.listen(this.elements.sectionMenu, 'keydown', event => {
            if (event.key === 'Tab') this.closeSectionMenu(true);
            else if (event.target.hasAttribute('data-section-action')) navigateReaderOptions(event, event.target);
        });
        this.listen(this.elements.translateDocument, 'click', () => {
            this.runDocumentTranslationAction();
        });
        for (const button of this.elements.translationViewButtons) {
            this.listen(button, 'click', () => {
                if (button.getAttribute('data-translation-view') === 'translated'
                    && this.hasTranslationLanguageOptions()) {
                    this.setDocumentActionsOpen(false);
                    this.setReaderFontOptionsOpen(false);
                    this.setTranslationLanguagesOpen(
                        !this.translationLanguagesOpen
                    );
                    if (this.translationLanguagesOpen) {
                        this.focusTranslationLanguageOption(
                            this.model.translationTargetLanguage
                        );
                    }
                    return;
                }
                this.setTranslationLanguagesOpen(false);
                this.setTranslationView(
                    button.getAttribute('data-translation-view')
                );
            });
            this.listen(button, 'keydown', event => {
                if (button.getAttribute('data-translation-view') === 'translated'
                    && this.handleTranslationLanguageTriggerKeydown(event)) {
                    return;
                }
                this.handleTranslationViewKeydown(event, button);
            });
        }
        this.listen(this.elements.translationLanguageOptions, 'click', event => {
            const option = event.target?.closest?.(
                '.markdown-translation-language-option'
            );
            if (!option
                || !this.elements.translationLanguageOptions.contains(option)) {
                return;
            }
            if (option.hasAttribute('data-translation-cancel')) {
                this.cancelTranslationFromLanguageMenu();
                return;
            }
            this.selectTranslationLanguage(
                option.getAttribute('data-translation-language')
            );
        });
        this.listen(
            this.elements.translationLanguageOptions,
            'keydown',
            event => this.handleTranslationLanguageOptionKeydown(event)
        );
        this.listen(this.elements.previousTranslationFailure, 'click', () => {
            this.navigateTranslationFailure(-1);
        });
        this.listen(this.elements.nextTranslationFailure, 'click', () => {
            this.navigateTranslationFailure(1);
        });
        this.listen(this.elements.restoreCorrections, 'click', () => {
            void this.restoreAllCorrections();
        });
        this.listen(this.elements.correctionUndoButton, 'click', () => {
            void this.undoDeletedCorrection();
        });
        this.listen(this.elements.errorRetry, 'click', () => {
            this.runDocumentAction('retry', 'onReparse');
        });
        this.listen(this.elements.errorSettings, 'click', () => {
            this.runDocumentAction('openSettings', 'onOpenSettings');
        });
        this.listen(this.elements.errorReport, 'click', () => {
            this.reportProblem('error-card', this.elements.errorReport);
        });
        this.listen(this.elements.reportProblem, 'click', () => {
            this.reportProblem('document-menu', this.elements.actionToggle);
        });
        this.listen(this.elements.warningSettings, 'click', () => {
            this.runDocumentAction('openWarningSettings', 'onOpenSettings');
        });
        this.listen(this.elements.saveSnapshot, 'click', () => {
            this.runDocumentAction('saveSnapshot', 'onSaveSnapshot');
        });
        this.listen(this.elements.print, 'click', () => {
            this.openPrintPreview();
        });
        this.listen(this.elements.savePDF, 'click', () => {
            this.runDocumentAction('savePDF', 'onSavePDF', this.markdownPrintOptions());
        });
        this.listen(this.elements.exportMarkdown, 'click', () => {
            this.runDocumentAction('exportMarkdown', 'onExportMarkdown', {
                ownerWindow: this.ownerWindow,
            });
        });
        this.listen(this.elements.exportObsidian, 'click', () => {
            this.runDocumentAction('exportObsidian', 'onExportObsidian', {
                ownerWindow: this.ownerWindow,
            });
        });
        this.listen(this.elements.exportEpub, 'click', () => {
            this.runDocumentAction('exportEpub', 'onExportEpub', {
                ownerWindow: this.ownerWindow,
            });
        });
        this.listen(this.elements.citationGraphButton, 'click', () => {
            this.openCitationGraph();
        });
        this.listen(this.elements.settingsButton, 'click', () => {
            void this.openReaderSettings();
        });
        this.listen(this.elements.sourcePeek, 'click', () => {
            if (!this.sourcePeekLocation) return;
            Promise.resolve(this.openSourceLocation(this.sourcePeekLocation))
                .catch(error => this.zotero?.logError?.(error));
        });
        this.listen(this.elements.githubReposButton, 'click', () => {
            this.openGitHubRepositories();
        });
        this.listen(this.elements.githubReposMenu, 'click', event => {
            const item = event.target?.closest?.('.markdown-github-repos-item');
            if (!item || !this.elements.githubReposMenu.contains(item)) return;
            const href = safeMarkdownLinkURL(
                item.getAttribute('data-github-href') || ''
            );
            this.setGitHubReposOpen(false);
            if (href) this.openLink(href);
        });
        this.listen(this.elements.readerFontDecrease, 'click', () => {
            this.changeReaderFontSize(-1);
        });
        this.listen(this.elements.readerFontIncrease, 'click', () => {
            this.changeReaderFontSize(1);
        });
        this.listen(this.elements.readerFontPicker.trigger, 'click', () => {
            this.setDocumentActionsOpen(false);
            this.setTranslationLanguagesOpen(false);
            this.setGitHubReposOpen(false);
            this.setReaderFontOptionsOpen(!this.readerFontOptionsOpen);
        });
        this.listen(this.elements.readerFontPicker.trigger, 'keydown', event => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            this.setDocumentActionsOpen(false);
            this.setTranslationLanguagesOpen(false);
            this.setReaderFontOptionsOpen(true);
            this.elements.readerFontPicker.focusSelected();
        });
        this.listen(this.elements.readerFontPicker.options, 'click', event => {
            const option = event.target?.closest?.(
                '.markdown-reader-font-option'
            );
            if (!option || !this.elements.readerFontPicker.options.contains(option)) {
                return;
            }
            this.changeReaderFont(option.getAttribute('data-reader-font'));
            this.setReaderFontOptionsOpen(false);
            this.elements.readerFontPicker.trigger.focus?.();
        });
        this.listen(this.elements.readerFontPicker.options, 'keydown', event => {
            this.handleReaderFontOptionKeydown(event);
        });
        const exitAnnotationTool = event => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing
                || !this.annotationTool || this.printPreview || this.hasOpenReaderMenu()
                || this.documentSearchOpen || !this.isMarkdownTabForeground()
                || this.shortcutBlockedByForeignFocus(event)
                || this.elements.editorHost.querySelector('[aria-modal="true"]')) return;
            event.preventDefault();
            event.stopPropagation();
            this.setAnnotationTool(null);
        };
        // The selection popup handles Escape at the document first. Capture
        // inside the editor before CodeMirror consumes it to collapse a range.
        this.listen(this.elements.editorHost, 'keydown', event => {
            if (event.target.closest?.('.cm-content')) exitAnnotationTool(event);
        }, true);
        this.listen(this.ownerWindow, 'keydown', event => {
            if (this.mineruOptionsDialog.visible) return;
            if (event.key === 'Escape' && this.sectionMenuAnchor) {
                event.preventDefault();
                this.closeSectionMenu(true);
                return;
            }
            if (event.key === 'Escape' && this.translationLanguagesOpen) {
                event.preventDefault();
                this.setTranslationLanguagesOpen(false);
                this.translatedViewButton()?.focus?.();
                return;
            }
            if (event.key === 'Escape' && this.readerFontOptionsOpen) {
                event.preventDefault();
                this.setReaderFontOptionsOpen(false);
                this.elements.readerFontPicker.trigger.focus?.();
                return;
            }
            if (event.key === 'Escape' && this.githubReposOpen) {
                event.preventDefault();
                this.setGitHubReposOpen(false);
                this.elements.githubReposButton.focus?.();
                return;
            }
            if (event.key === 'Escape' && this.typographyOpen) {
                event.preventDefault();
                this.setTypographyOpen(false);
                this.elements.typographyToggle.focus?.();
                return;
            }
            if (event.key === 'Escape' && this.exportActionsOpen) {
                event.preventDefault();
                this.setExportActionsOpen(false);
                this.elements.exportToggle.focus?.();
                return;
            }
            if (event.key === 'Escape' && this.documentActionsOpen) {
                event.preventDefault();
                this.setDocumentActionsOpen(false);
                this.elements.actionToggle.focus?.();
                return;
            }
            if (event.key === 'Escape' && this.shortcutsPanelOpen) {
                event.preventDefault();
                this.closeShortcutsPanel();
                return;
            }
            if (event.key === 'Escape' && this.documentSearchOpen) {
                event.preventDefault();
                this.closeDocumentSearch();
                return;
            }
            if (event.key === 'Escape' && this.annotationTool) {
                exitAnnotationTool(event);
                return;
            }
            if (event.key === 'Escape'
                && this.focusMode
                && !this.hasOpenReaderMenu()) {
                event.preventDefault();
                this.setFocusMode(false);
            }
        });
        const closeDocumentActionsOnOutsidePress = event => {
            if (!this.documentActionsOpen
                && !this.exportActionsOpen
                && !this.readerFontOptionsOpen
                && !this.translationLanguagesOpen
                && !this.sectionMenuAnchor
                && !this.githubReposOpen
                && !this.typographyOpen) return;
            const path = event.composedPath?.() || [];
            if (!path.includes(this.elements.sectionMenu) && !path.includes(this.sectionMenuAnchor)) {
                this.closeSectionMenu();
            }
            if (!path.includes(this.elements.exportActions)) {
                this.setExportActionsOpen(false);
            }
            if (!path.includes(this.elements.translationView)) {
                this.setTranslationLanguagesOpen(false);
            }
            if (!path.includes(this.elements.readerFontFamily)) {
                this.setReaderFontOptionsOpen(false);
            }
            if (!path.includes(this.elements.typography)) {
                this.setTypographyOpen(false);
            }
            if (!path.includes(this.elements.editorActions)) {
                this.setDocumentActionsOpen(false);
            }
            if (!path.includes(this.elements.githubRepos)) {
                this.setGitHubReposOpen(false);
            }
        };
        this.listen(
            this.ownerWindow,
            'pointerdown',
            closeDocumentActionsOnOutsidePress,
            { capture: true }
        );
        this.listen(
            this.ownerWindow,
            'mousedown',
            closeDocumentActionsOnOutsidePress,
            { capture: true }
        );
        this.listen(this.elements.snapshotHost, 'click', event => {
            const link = event.target?.closest?.('a');
            if (!link || !this.elements.snapshotHost.contains(link)) return;
            const href = link.getAttribute('href');
            if (!href) return;
            event.preventDefault();
            this.openLink(href);
        });
        this.listen(this.elements.outlineSegments, 'click', event => {
            const button = event.target?.closest?.('.markdown-outline-segment');
            if (!button || !this.elements.outlineSegments.contains(button)) {
                return;
            }
            this.setOutlineSegment(button.getAttribute('data-outline-segment'));
        });
        this.listen(this.elements.outlineList, 'click', event => {
            const action = event.target?.closest?.('[data-translate-section]');
            if (action && this.elements.outlineList.contains(action)) {
                const offset = Number(action.getAttribute('data-translate-section'));
                const section = this.readerSections?.sections.get(offset);
                if (!section || action.disabled) return;
                if (section.completed === section.total) this.openSectionMenu(action, offset);
                else this.runSectionTranslation(section, 'translate');
                return;
            }
            const button = event.target?.closest?.('.markdown-outline-link');
            if (!button || !this.elements.outlineList.contains(button)) return;
            const offset = Number(button.getAttribute('data-offset'));
            if (Number.isFinite(offset)) {
                this.recordNavigationPoint();
                this.syncActiveNavigation(offset);
                this.editor.scrollToOffset?.(offset);
                this.viewportTranslation.moved();
            }
        });
        // Focusing the card would scroll it into view through every ancestor
        // and pull the caret out of the article. The click still fires.
        this.listen(this.elements.notesList, 'mousedown', event => {
            const button = event.target?.closest?.('.markdown-note-link');
            if (!button || !this.elements.notesList.contains(button)) return;
            event.preventDefault();
        });
        this.listen(this.elements.notesList, 'click', event => {
            const actions = event.target?.closest?.('.markdown-note-actions');
            if (actions && this.elements.notesList.contains(actions)) {
                const annotation = findOverlayAnnotation(
                    this.displayedAnnotationOverlay,
                    actions.getAttribute('data-annotation-id')
                );
                if (annotation) {
                    this.editor.openAnnotationActions?.({
                        anchor: actions,
                        annotation,
                        findAnchor: id => [...this.elements.notesList.querySelectorAll('.markdown-note-actions')]
                            .find(button => button.dataset.annotationId === id),
                    });
                }
                return;
            }
            const addToNote = event.target?.closest?.(
                '.markdown-note-add-to-note'
            );
            if (addToNote && this.elements.notesList.contains(addToNote)) {
                const annotationID = addToNote.getAttribute('data-annotation-id');
                this.runNoteButtonAction(addToNote, async () => {
                    try {
                        await this.addAnnotationToNote(annotationID);
                    }
                    catch (error) {
                        this.reportNotesFailure(error, 'notes.addToNoteFailed');
                    }
                });
                return;
            }
            const openPDF = event.target?.closest?.(
                '.markdown-note-open-pdf'
            );
            if (openPDF && this.elements.notesList.contains(openPDF)) {
                const annotationID = openPDF.getAttribute('data-annotation-id');
                this.runNoteButtonAction(openPDF, () => (
                    this.model.onOpenAnnotationInPDF(annotationID)
                ));
                return;
            }
            const deleteNote = event.target?.closest?.(
                '.markdown-note-delete'
            );
            if (deleteNote && this.elements.notesList.contains(deleteNote)) {
                const annotationID = deleteNote.getAttribute(
                    'data-annotation-id'
                );
                this.runNoteButtonAction(deleteNote, () => (
                    this.deleteAnnotation(annotationID)
                ));
                return;
            }
            const retry = event.target?.closest?.(
                '.markdown-note-sync-retry'
            );
            if (retry && this.elements.notesList.contains(retry)) {
                const annotationID = retry.getAttribute('data-annotation-id');
                this.runNoteButtonAction(retry, () => (
                    this.retryMarkdownAnnotationSynchronization(annotationID)
                ));
                return;
            }
            const button = event.target?.closest?.('.markdown-note-link');
            if (!button
                || button.hasAttribute('disabled')
                || !this.elements.notesList.contains(button)) {
                return;
            }
            this.locateAnnotation(button.getAttribute('data-annotation-id'));
        });
        this.listen(this.elements.notesSearchInput, 'compositionstart', () => {
            this.noteSearchComposing = true;
        });
        this.listen(this.elements.notesSearchInput, 'compositionend', () => {
            this.noteSearchComposing = false;
            this.onNoteSearchInput();
        });
        this.listen(this.elements.notesSearchInput, 'input', () => {
            if (this.noteSearchComposing) return;
            this.onNoteSearchInput();
        });
        this.listen(this.elements.notesSearchInput, 'keydown', event => {
            if (event.key !== 'Escape' || !this.noteListFilter.query) return;
            event.preventDefault();
            event.stopPropagation();
            this.noteListFilter = { ...this.noteListFilter, query: '' };
            this.syncNotesFromModel();
        });
        this.listen(this.elements.notesFilters, 'click', event => {
            const color = event.target?.closest?.('.markdown-notes-color-filter');
            if (!color || !this.elements.notesFilters.contains(color)) return;
            if (color.disabled) return;
            this.toggleNoteColor(color.getAttribute('data-note-color'));
        });
        this.listen(this.elements.annotationsNoteButton, 'click', () => {
            const button = this.elements.annotationsNoteButton;
            this.runNoteButtonAction(button, async () => {
                try {
                    await this.createNoteFromAnnotations();
                }
                catch (error) {
                    this.reportNotesFailure(error);
                }
            });
        });
        this.bindSidePanelActions('outline');
        this.bindSidePanelActions('notes');
        this.listen(this.ownerWindow, 'resize', () => {
            this.syncResponsiveSidePanels();
        });
        const ResizeObserverType = this.ownerWindow.ResizeObserver
            || globalThis.ResizeObserver;
        if (typeof ResizeObserverType === 'function') {
            this.responsiveResizeObserver = new ResizeObserverType(entries => {
                const entry = entries.find(item => item.target === this.host)
                    || entries[0];
                this.syncResponsiveSidePanels(entry?.contentRect?.width);
            });
            this.responsiveResizeObserver.observe(this.host);
            // The toolbar's own width decides where the Save and export
            // actions live. It is the reading pane, not the whole tab.
            this.toolbarResizeObserver = new ResizeObserverType(entries => {
                const entry = entries.find(item => (
                    item.target === this.elements.editorSection
                )) || entries[0];
                this.syncExportPlacement(entry?.contentRect?.width);
                if (this.typographyOpen) this.fitTypographyPanel();
            });
            this.toolbarResizeObserver.observe(this.elements.editorSection);
        }
        this.listen(this.ownerWindow, 'mousemove', event => {
            this.resizeSidePanel('outline', event);
            this.resizeSidePanel('notes', event);
        });
        this.listen(this.ownerWindow, 'mouseup', () => {
            this.finishSidePanelResize('outline');
            this.finishSidePanelResize('notes');
        });
        // Changing a panel's width reflows the editor, and CodeMirror answers a
        // reflow with scroll events of its own. Those come from the drag itself,
        // so once a drag is active only a wheel (a real scroll) cancels it. A
        // press that has not started dragging yet is still cancelled by either.
        const cancelSidePanelResizes = event => {
            const keepActive = event?.type === 'scroll';
            this.cancelSidePanelResize('outline', { keepActive });
            this.cancelSidePanelResize('notes', { keepActive });
        };
        const editorScroller = this.elements.editorHost.querySelector(
            '.cm-scroller'
        );
        if (editorScroller) {
            this.listen(editorScroller, 'scroll', cancelSidePanelResizes);
            this.bindReadingScroll(editorScroller);
        }
        this.listen(
            this.elements.editorHost,
            'scroll',
            cancelSidePanelResizes,
            { capture: true }
        );
        this.listen(
            this.elements.editorHost,
            'wheel',
            cancelSidePanelResizes,
            { capture: true }
        );
        this.listen(
            this.elements.workspace,
            'scroll',
            cancelSidePanelResizes,
            { capture: true }
        );
        this.listen(
            this.elements.workspace,
            'wheel',
            cancelSidePanelResizes,
            { capture: true }
        );
        this.listen(
            this.document,
            'scroll',
            cancelSidePanelResizes,
            { capture: true }
        );
        this.listen(
            this.document,
            'wheel',
            cancelSidePanelResizes,
            { capture: true }
        );
        this.syncResponsiveSidePanels();
    }

    markdownPrintOptions() {
        return {
            markdown: this.renderedMarkdown || '',
            restoredFigures: this.restoredFigureCrops,
            language: this.renderedTranslationView === 'translated'
                ? normalizedTranslationLanguage(this.model.translationTargetLanguage)
                : '',
            outline: this.outlineHeadings,
            ownerWindow: this.ownerWindow,
        };
    }

    openPrintPreview() {
        const { elements, model } = this;
        if (elements.print.disabled || this.documentActionBusy
            || typeof model.onPrint !== 'function') return;

        const options = this.markdownPrintOptions();
        const focus = this.exportActionsCompact ? elements.actionToggle : elements.print;
        const syncActions = () => this.syncDocumentActions(
            this.model, createLoadingPresentation(this.model, this.t)
        );
        this.documentActionBusy = 'print';
        this.clearDocumentActionStatus();
        this.setDocumentActionsOpen(false);
        syncActions();
        const close = ({ restoreFocus }) => {
            this.printPreview = null;
            this.documentActionBusy = null;
            if (this.destroyed) return;
            syncActions();
            if (restoreFocus) focus.focus?.();
        };
        try {
            this.printPreview = openMarkdownPrintPreview({
                parent: elements.view,
                title: model.title,
                translate: this.t,
                prepare: signal => model.onPrint({ ...options, signal }),
                onClose: close,
                onError: error => this.zotero?.logError?.(error),
            });
        }
        catch (error) {
            this.zotero?.logError?.(error);
            close({ restoreFocus: true });
            this.setDocumentActionStatus('viewer.printFailed', { dismissAfter: true });
        }
    }

    runDocumentAction(kind, callbackName, ...args) {
        const button = {
            reparse: this.elements.reparse,
            retry: this.elements.errorRetry,
            openSettings: this.elements.errorSettings,
            openWarningSettings: this.elements.warningSettings,
            saveSnapshot: this.elements.saveSnapshot,
            savePDF: this.elements.savePDF,
            exportMarkdown: this.elements.exportMarkdown,
            exportObsidian: this.elements.exportObsidian,
            exportEpub: this.elements.exportEpub,
        }[kind];
        if (!button || button.disabled
            || this.documentActionBusy
            || typeof this.model[callbackName] !== 'function') {
            return;
        }
        const feedback = DOCUMENT_ACTION_FEEDBACK[kind];
        this.documentActionBusy = kind;
        if (feedback?.progress) this.setDocumentActionStatus(feedback.progress);
        this.setDocumentActionsOpen(false);
        this.syncDocumentActions(
            this.model,
            createLoadingPresentation(this.model, this.t)
        );
        let operation;
        try {
            operation = this.model[callbackName](...args);
        }
        catch (error) {
            this.zotero?.logError?.(error);
            if (feedback?.failure) {
                this.setDocumentActionStatus(feedback.failure, {
                    dismissAfter: true,
                });
            }
            this.documentActionBusy = null;
            this.syncDocumentActions(
                this.model,
                createLoadingPresentation(this.model, this.t)
            );
            return;
        }
        Promise.resolve(operation)
            .then(result => {
                if (this.destroyed) return;
                if (kind === 'savePDF' && result?.status === 'saved') {
                    this.setDocumentActionStatus(
                        result.outlined === false
                            ? this.t('viewer.savePDFNoOutline')
                            : this.t(feedback.success, {
                                count: Math.max(1, Number(result.outlineCount) || 1),
                            }),
                        { dismissAfter: true }
                    );
                }
                else if (feedback?.neutralStatuses?.includes(result?.status)
                    || feedback?.neutralStatus
                    && feedback.neutralStatus === result?.status) {
                    this.clearDocumentActionStatus();
                }
                else if (feedback?.success) {
                    this.setDocumentActionStatus(feedback.success, {
                        dismissAfter: true,
                    });
                }
            })
            .catch(error => {
                this.zotero?.logError?.(error);
                if (!this.destroyed && feedback?.failure) {
                    this.setDocumentActionStatus(feedback.failure, {
                        dismissAfter: true,
                    });
                }
            })
            .finally(() => {
                this.documentActionBusy = null;
                if (this.destroyed) return;
                this.syncDocumentActions(
                    this.model,
                    createLoadingPresentation(this.model, this.t)
                );
            });
    }

    // A problem report only opens a local dialog, so it does not take the
    // document-action busy state that conversions and exports use.
    reportProblem(source, returnFocus) {
        if (typeof this.model.onReportProblem !== 'function') return;
        this.setDocumentActionsOpen(false);
        try {
            const result = this.model.onReportProblem({ source, returnFocus });
            Promise.resolve(result).catch(error => this.zotero?.logError?.(error));
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
    }

    async openReaderSettings() {
        if (this.elements.settingsButton.disabled
            || typeof this.model.onOpenSettings !== 'function') return;
        this.setDocumentActionsOpen(false);
        this.setReaderFontOptionsOpen(false);
        this.setTranslationLanguagesOpen(false);
        this.setGitHubReposOpen(false);
        this.setTypographyOpen(false);
        try {
            await this.model.onOpenSettings();
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
    }

    openCitationGraph() {
        const button = this.elements.citationGraphButton;
        if (button.disabled || typeof this.model.onOpenCitationGraph !== 'function') {
            return;
        }
        // The toolbar button opens a modal, so no toolbar popup stays open
        // behind it.
        this.setDocumentActionsOpen(false);
        this.setGitHubReposOpen(false);
        this.setTranslationLanguagesOpen(false);
        this.setTypographyOpen(false);
        button.disabled = true;
        let operation;
        try {
            operation = this.model.onOpenCitationGraph(
                this.model.sourceItemID ?? this.model.itemID
            );
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
        Promise.resolve(operation)
            .catch(error => this.zotero?.logError?.(error))
            .finally(() => {
                if (button.parentNode) {
                    button.disabled = false;
                    this.syncDocumentActions(
                        this.model,
                        createLoadingPresentation(this.model, this.t)
                    );
                }
            });
    }

    toggleCorrectionMode() {
        if (this.elements.correctionToggle.disabled
            || this.documentActionBusy
            || typeof this.model.onSetCorrectionMode !== 'function') {
            return;
        }
        this.setDocumentActionsOpen(false);
        try {
            this.model.onSetCorrectionMode(!this.model.correctionMode);
        }
        catch (error) {
            this.reportCorrectionError(error);
        }
    }

    // The banner button is the visible way out of correction mode. The
    // banner disappears with the mode, so a keyboard user on the button
    // returns to the text instead of to the document body.
    finishCorrectionMode() {
        const button = this.elements.correctionFinish;
        if (button.disabled
            || this.documentActionBusy
            || this.model.correctionMode !== true
            || typeof this.model.onSetCorrectionMode !== 'function') {
            return;
        }
        const hadFocus = this.mount.activeElement === button;
        try {
            this.model.onSetCorrectionMode(false);
        }
        catch (error) {
            this.reportCorrectionError(error);
            return;
        }
        if (hadFocus) this.editor?.focus?.();
    }

    closeSectionMenu(restoreFocus = false) {
        if (!this.sectionMenuAnchor) return;
        this.elements.sectionMenu.hidden = true;
        this.sectionMenuAnchor.setAttribute('aria-expanded', 'false');
        if (restoreFocus) this.sectionMenuAnchor.focus?.();
        this.sectionMenuAnchor = null;
        this.menuSection = null;
    }

    openSectionMenu(anchor, offset) {
        const { sectionMenu, sectionToggle, translateDocument } = this.elements;
        if (sectionToggle.disabled || this.sectionMenuAnchor === anchor) {
            this.closeSectionMenu();
            return;
        }
        this.closeSectionMenu();
        this.setTranslationLanguagesOpen(false);
        this.setDocumentActionsOpen(false);
        this.setReaderFontOptionsOpen(false);
        const toolbarMenu = anchor === sectionToggle;
        const section = this.readerSections?.sections.get(offset);
        const actions = this.createElement('div', { class: 'markdown-section-actions', role: 'group' });
        const add = (action, label, title) => {
            actions.appendChild(this.createElement('button', {
                class: 'markdown-translation-language-option', type: 'button',
                role: 'menuitem', tabindex: '-1', 'data-section-action': action,
                ...(title ? { title, 'aria-description': title } : {}),
            }, label));
        };
        sectionMenu.replaceChildren();
        sectionMenu.removeAttribute('aria-describedby');
        if (!toolbarMenu) {
            if (!section || section.completed !== section.total) return;
            this.addSectionSummary(section.title);
            add('show', this.t('ai.showCurrentSection'), section.title);
            if (!section.fullDocument && !this.model.correctionMode && this.model.translationStatus !== 'loading') {
                add('again', this.t('ai.retranslateSection'), section.title);
            }
        }
        else if (isCurrentDocumentTranslated(this.model)) {
            const language = this.t(translationLanguageMessageKey(this.model.translationTargetLanguage));
            this.addSectionSummary(this.t('ai.documentTranslatedLanguage', { language }), true);
            if (this.canRetranslateDocument()) add('document-again', this.t('ai.retranslateDocument'));
        }
        else {
            if (this.model.translationStatus === 'partial' && this.model.translationTotalBlocks) {
                this.addSectionSummary(this.t('ai.documentCoverage', {
                    completed: this.model.translationCompletedBlocks,
                    total: this.model.translationTotalBlocks,
                }));
            }
            if (section && !section.fullDocument && section.completed < section.total) {
                add('translate', sectionActionLabel(section, this.t, true), section.title);
            }
            if (this.canFollowReading()) actions.appendChild(this.createFollowReadingOption());
            if (this.viewportTranslation.enabled && this.model.translationStatus === 'loading') {
                if (this.readerSections.total <= MAX_DOCUMENT_TRANSLATION_BLOCKS) {
                    add('finish', this.t('ai.finishDocument', {
                        count: this.readerSections.total - this.readerSections.completed.size,
                    }));
                }
            }
            else if (!translateDocument.disabled) add('document', translateDocument.getAttribute('title'));
        }
        const first = actions.firstElementChild;
        if (first) sectionMenu.appendChild(actions);
        if (!sectionMenu.firstElementChild) return;
        this.menuSection = section;
        this.sectionMenuAnchor = anchor;
        anchor.setAttribute('aria-expanded', 'true');
        sectionMenu.hidden = false;
        const box = anchor.getBoundingClientRect?.();
        if (box) {
            const toolbar = this.elements.editorActions.getBoundingClientRect();
            const maxLeft = toolbar.width - sectionMenu.offsetWidth - 8;
            const top = Math.min(box.bottom + 5, this.ownerWindow.innerHeight - sectionMenu.offsetHeight - 8);
            sectionMenu.style.left = Math.max(8, Math.min(box.left - toolbar.left, maxLeft)) + 'px';
            sectionMenu.style.top = Math.max(0, top - toolbar.top) + 'px';
        }
        if (first) first.setAttribute('tabindex', '0');
        else sectionMenu.setAttribute('tabindex', '-1');
        (first || sectionMenu).focus?.();
    }

    addSectionSummary(text, complete = false) {
        const summary = this.createElement('div', {
            id: 'mktero-section-summary', class: 'markdown-section-summary',
        }, text);
        if (complete) summary.prepend(createLucideIcon(this.document, LUCIDE_ICONS.check, { size: 14 }));
        this.elements.sectionMenu.appendChild(summary);
        this.elements.sectionMenu.setAttribute('aria-describedby', summary.id);
    }

    createFollowReadingOption() {
        const hint = this.t('ai.followReadingHint');
        const follow = this.createElement('button', {
            class: 'markdown-translation-language-option', type: 'button',
            role: 'menuitemcheckbox', tabindex: '-1', 'data-section-action': 'follow',
            'aria-checked': String(this.viewportTranslation.enabled),
            'aria-description': hint, title: hint,
        });
        appendChildren(
            follow,
            this.createElement('span', {}, this.t('ai.followReading')),
            createLucideIcon(this.document, LUCIDE_ICONS.check, {
                size: 14, className: 'markdown-section-follow-check',
            })
        );
        return follow;
    }

    canRetranslateDocument() {
        return isCurrentDocumentTranslated(this.model)
            && !this.elements.sectionToggle.disabled && !this.documentActionBusy
            && !this.model.correctionMode && typeof this.model.onTranslateDocument === 'function'
            && (this.readerSections?.total ?? this.model.translationTotalBlocks ?? 0) <= MAX_DOCUMENT_TRANSLATION_BLOCKS;
    }

    canFollowReading() {
        const index = this.readerSections;
        return Boolean(index && !index.outdated && index.total && index.total <= MAX_SCOPED_SOURCE_BLOCKS
            && !this.model.correctionMode && !followWorkFinished(this.model)
            && typeof this.editor.measureReadingWindow === 'function');
    }

    toggleViewportTranslation() {
        if (this.viewportTranslation.enabled) {
            this.stopViewportTranslation();
            return;
        }
        if (!this.canFollowReading() || this.model.translationStatus === 'loading') return;
        this.followLanguage = this.model.translationTargetLanguage || this.model.translationConfiguredTargetLanguage;
        this.model.restoreReadingMode = null;
        this.model.onFollowReading?.();
        this.viewportTranslation.setEnabled(true);
        if (hasAvailableTranslation(this.model) && this.model.translationView === 'original') {
            this.setTranslationView('compare');
        }
        this.syncDocumentActions(this.model, createLoadingPresentation(this.model, this.t));
    }

    stopViewportTranslation() {
        const queue = this.viewportTranslation;
        if (queue.enabled) {
            queue.setEnabled(false);
            this.closeSectionMenu();
            this.pausedReading = null;
            if (queue.running) this.model.onCancelDocumentTranslation?.();
            this.syncDocumentActions(this.model, createLoadingPresentation(this.model, this.t));
        }
        // Manual translation must wait for the cancelled request to restore its
        // last validated snapshot and release the document request slot.
        return queue.running?.catch(() => {});
    }

    setViewportTranslationActive(selected) {
        this.readerTabSelected = selected;
        this.viewportTranslation.setActive(selected && this.readerWindowFocused && !this.document.hidden);
    }

    bindReadingScroll(scroller) {
        const activate = () => this.setViewportTranslationActive(this.readerTabSelected);
        this.listen(this.ownerWindow, 'focus', () => {
            this.readerWindowFocused = true;
            activate();
        });
        this.listen(this.ownerWindow, 'blur', () => {
            this.readerWindowFocused = false;
            activate();
        });
        this.listen(this.document, 'visibilitychange', activate);
        this.listen(this.document, 'selectionchange', () => this.resumeReadingMeasurement());

        // CodeMirror scrolls for anchor repair, zoom, images and snapshots too.
        // Require a recent input in the reading surface and actual vertical motion.
        let inputUntil = 0;
        let lastTop;
        let dragging = false;
        const arm = () => {
            lastTop = scroller.scrollTop;
            inputUntil = Date.now() + 200;
        };
        this.listen(scroller, 'wheel', event => {
            if (!event.ctrlKey && event.deltaY !== 0) arm();
        }, { passive: true });
        this.listen(scroller, 'touchmove', arm, { passive: true });
        this.listen(scroller, 'pointerdown', event => {
            dragging = event.target === scroller && event.button === 0;
            if (dragging) arm();
        });
        const release = () => { dragging = false; };
        this.listen(this.ownerWindow, 'pointerup', release);
        this.listen(this.ownerWindow, 'pointercancel', release);
        this.listen(this.ownerWindow, 'blur', release);
        this.listen(scroller, 'keydown', event => {
            if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey
                || event.target.closest?.('input,textarea,button,[contenteditable=true]')) return;
            if (['ArrowDown', 'ArrowUp', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) arm();
        });
        this.listen(scroller, 'scroll', () => {
            if ((!dragging && Date.now() > inputUntil) || lastTop === scroller.scrollTop) return;
            arm();
            this.viewportTranslation.moved();
        });
    }

    resumeReadingMeasurement() {
        if (!this.pausedReading || this.destroyed || this.editor.hasReadingSelection?.()) return;
        this.viewportTranslation.moved(this.pausedReading.remainingVisibleIDs);
        this.pausedReading = null;
    }

    readingOverlayOpen() {
        return this.printPreview || this.hasOpenReaderMenu() || this.documentActionBusy
            || this.elements.editorHost.querySelector('[role="dialog"]')
            || [...this.elements.view.querySelectorAll('[aria-modal="true"]')].some(dialog => !dialog.closest('[hidden]'));
    }

    readTranslationViewport(remainingVisibleIDs) {
        this.pausedReading = null;
        if (!this.canFollowReading() || this.model.translationStatus === 'loading') return null;
        if (this.editor.hasReadingSelection?.() || this.deferredTranslationView) {
            this.pausedReading = { remainingVisibleIDs };
            return null;
        }
        if (this.readingOverlayOpen()) {
            // Dialogs can close without a scroll or selection event. Keep only
            // this intent and wait for an unobstructed reading surface.
            this.viewportTranslation.moved(remainingVisibleIDs);
            return null;
        }
        const candidates = this.readingCandidates(remainingVisibleIDs);
        if (!candidates) return null;
        const { visibleIDs, blockIDs } = candidates;
        const { blocks, source, documentKey } = this.readerSections;
        return {
            visibleIDs,
            scope: { type: 'viewport', documentKey, sourceMarkdown: source, blockIDs },
            priorityOffset: blocks.find(block => block.id === blockIDs[0]).from,
            targetLanguage: this.followLanguage,
            translationView: this.renderedTranslationView === 'translated' ? 'translated' : 'compare',
        };
    }

    readingCandidates(remainingVisibleIDs) {
        const window = this.editor.measureReadingWindow();
        if (!window?.visible) return null;
        const { blocks, completed } = this.readerSections;
        const candidates = viewportCandidates({
            blocks, completed, failures: this.model.translationFailedBlocks,
            ranges: this.renderedTranslationBlockRanges, view: this.renderedTranslationView, window, remainingVisibleIDs,
        });
        return candidates.blockIDs.length ? candidates : null;
    }

    showQueuedTranslation() {
        if (!this.canFollowReading() || this.editor.hasReadingSelection?.()
            || this.deferredTranslationView || this.readingOverlayOpen()) return;
        this.showFollowWork(this.followRequestIDs, this.readingCandidates()?.visibleIDs);
    }

    showFollowWork(requested = null, visibleIDs = []) {
        if (this.destroyed) return;
        const waiting = visibleIDs.filter(id => !requested?.has(id));
        if (this.followWork.requested === requested && !waiting.length && !this.followWork.waiting.size) return;
        this.followWork = { requested, waiting: new Set(waiting) };
        this.editor.setTranslationPlaceholders?.(this.followPlaceholders(this.renderedTranslationView));
    }

    followPlaceholders(view) {
        const work = this.followWork;
        const index = this.readerSections;
        if (!index || (!work.requested && !work.waiting.size)) return [];
        const failed = new Set(this.model.translationFailedBlocks?.map(block => block.id));
        const ranges = view === 'original' ? index.blocks : this.model.translationBlockRanges || [];
        const placeholders = [];
        for (const block of ranges) {
            const { id } = block;
            const waiting = work.waiting.has(id);
            if (!waiting && !work.requested?.has(id)) continue;
            if (index.completed.has(id) || failed.has(id)) continue;
            placeholders.push({ id, ...displayedSourceRange(block, view), waiting });
        }
        return placeholders;
    }

    async translateViewport({ visibleIDs, ...request }, isCurrent) {
        let result;
        try {
            result = await this.model.onTranslateRange({
                ...request,
                isCurrent: () => isCurrent() && !this.editor.hasReadingSelection?.() && !this.readingOverlayOpen(),
                onViewportStart: ids => {
                    if (!isCurrent()) return;
                    this.followRequestIDs = new Set(ids);
                    this.showFollowWork(this.followRequestIDs, visibleIDs);
                },
            });
        }
        finally {
            this.followRequestIDs = null;
            if (this.followWork.requested) this.showFollowWork(null, [...this.followWork.waiting]);
        }
        const requested = new Set(request.scope.blockIDs);
        if (result?.failedBlocks?.some(block => requested.has(block.id))) {
            this.stopViewportTranslation();
            return;
        }
        if (!result?.untranslatedBlockIDs?.length) return;
        const waiting = new Set(result.untranslatedBlockIDs);
        const remaining = visibleIDs.filter(id => waiting.has(id));
        // Continue only the initial visible set, and only after making progress.
        if (remaining.length < visibleIDs.length) return remaining;
    }

    translationSourceOffset() {
        return sourceOffsetForDisplayedReadingPosition(
            this.activeNavigationOffset,
            this.renderedTranslationView,
            this.renderedTranslationBlockRanges
        );
    }

    async runSectionTranslation(section, action) {
        const model = this.model;
        const index = this.readerSections;
        if (!section || index?.sections.get(section.from) !== section
            || index.source !== model.markdown || index.documentKey !== model.cacheKey
            || this.elements.sectionToggle.disabled
            || typeof model.onTranslateRange !== 'function') return;
        const item = this.outlineHeadingItems().find(item => item.sourceOffset === section.from);
        if (!item) return;
        // A passage inside this section takes priority over its heading.
        const offset = this.translationSourceOffset();
        if (offset < section.from || offset >= section.to) {
            this.recordNavigationPoint();
            this.syncActiveNavigation(item.offset);
            this.editor.scrollToOffset?.(item.offset);
        }
        const translationView = model.translationView === 'translated' ? 'translated' : 'compare';
        if (action === 'show') {
            this.setTranslationView(translationView);
            this.viewportTranslation.moved();
            return;
        }
        if (section.fullDocument) {
            this.runDocumentTranslationAction(translationView);
            return;
        }
        try {
            await model.onTranslateRange({
                scope: {
                    type: 'section', from: section.from, to: section.to,
                    sourceMarkdown: model.markdown, documentKey: model.cacheKey,
                },
                forceRetranslate: action === 'again',
                targetLanguage: model.translationTargetLanguage || model.translationConfiguredTargetLanguage || undefined,
                translationView,
            });
        }
        catch (error) {
            this.reportTranslationError(error);
        }
    }

    runDocumentTranslationAction(translationView) {
        if (this.elements.translateDocument.disabled
            || this.documentActionBusy) {
            return;
        }
        let operation;
        try {
            const targetLanguage = outdatedTranslationLanguage(this.model);
            const retryOutdated = targetLanguage
                && targetLanguage === this.model.translationHintTargetLanguage
                && targetLanguage !== this.model.translationConfiguredTargetLanguage
                && !hasAvailableTranslation(this.model);
            if (!translationView && this.model.translationStatus === 'loading' && this.viewportTranslation.enabled) {
                this.stopViewportTranslation();
                return;
            }
            operation = this.model.translationStatus === 'loading' && !translationView
                ? this.model.onCancelDocumentTranslation?.()
                : this.model.onTranslateDocument?.(
                    translationView ? { translationView } : retryOutdated ? { targetLanguage } : undefined
                );
        }
        catch (error) {
            this.reportTranslationError(error);
            return;
        }
        Promise.resolve(operation).catch(error => {
            this.reportTranslationError(error);
        });
    }

    async confirmRetranslation(section, returnFocus) {
        const { cacheKey, markdown, translationTargetLanguage: targetLanguage } = this.model;
        const index = this.readerSections;
        const languageKey = translationLanguageMessageKey(targetLanguage);
        if (!languageKey || this.documentActionBusy || this.elements.sectionToggle.disabled) return;
        const messageKey = section
            ? (section.hasChildren ? 'ai.confirmSectionTree' : 'ai.confirmSection')
            : 'ai.confirmDocument';
        const accepted = await this.confirmationDialog.confirm({
            title: this.t(section ? 'ai.confirmSectionTitle' : 'ai.confirmDocumentTitle'),
            message: this.t(messageKey, {
                section: section?.title || '', language: this.t(languageKey),
            }),
            confirmLabel: this.t('ai.retranslateChangedDialogConfirm'),
            cancelLabel: this.t('dialog.cancel'),
            icon: LUCIDE_ICONS.languages, confirmIcon: LUCIDE_ICONS.languages, returnFocus,
        });
        const current = this.model;
        if (!accepted || this.destroyed || this.documentActionBusy || this.elements.sectionToggle.disabled
            || current.cacheKey !== cacheKey || current.markdown !== markdown
            || current.translationTargetLanguage !== targetLanguage
            || current.translationStatus === 'loading' || current.correctionMode
            || index !== this.readerSections) return;
        if (section) {
            if (section.fullDocument) return;
            return this.runSectionTranslation(section, 'again');
        }
        if (this.canRetranslateDocument()) {
            return current.onTranslateDocument({ forceRetranslate: true, targetLanguage });
        }
    }

    setTranslationView(view) {
        if (this.elements.translationViewButtons.every(button => button.disabled)
            || typeof this.model.onSetTranslationView !== 'function') return;
        this.setTranslationLanguagesOpen(false);
        this.temporaryReadingView = null;
        if (view === 'original') this.stopViewportTranslation();
        this.model.onSetTranslationView(view);
    }

    translatedViewButton() {
        return this.elements.translationViewButtons.find(button => (
            button.getAttribute('data-translation-view') === 'translated'
        ));
    }

    hasTranslationLanguageOptions() {
        return typeof this.model.onSelectTranslationLanguage === 'function'
            && this.translatedViewButton()?.getAttribute('aria-haspopup')
                === 'menu'
            && this.translationLanguageOptionButtons().length > 0;
    }

    handleTranslationLanguageTriggerKeydown(event) {
        if (!this.hasTranslationLanguageOptions()) return false;
        if (event.key === 'Escape' && this.translationLanguagesOpen) {
            event.preventDefault();
            event.stopPropagation();
            this.setTranslationLanguagesOpen(false);
            return true;
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return false;
        event.preventDefault();
        event.stopPropagation();
        this.setDocumentActionsOpen(false);
        this.setReaderFontOptionsOpen(false);
        this.setTranslationLanguagesOpen(true);
        this.focusTranslationLanguageOption(
            this.model.translationTargetLanguage,
            { lastFallback: event.key === 'ArrowUp' }
        );
        return true;
    }

    selectTranslationLanguage(language) {
        if (!this.hasTranslationLanguageOptions()
            || this.translatedViewButton()?.disabled
            || typeof this.model.onSelectTranslationLanguage !== 'function') {
            return;
        }
        this.setTranslationLanguagesOpen(false);
        this.translatedViewButton()?.focus?.();
        try {
            Promise.resolve(
                this.model.onSelectTranslationLanguage(language)
            ).catch(error => this.reportTranslationError(error));
        }
        catch (error) {
            this.reportTranslationError(error);
        }
    }

    cancelTranslationFromLanguageMenu() {
        if (this.model.translationStatus !== 'loading'
            || typeof this.model.onCancelDocumentTranslation !== 'function') {
            return;
        }
        this.setTranslationLanguagesOpen(false);
        this.translatedViewButton()?.focus?.();
        try {
            if (this.viewportTranslation.enabled) this.stopViewportTranslation();
            else this.model.onCancelDocumentTranslation();
        }
        catch (error) {
            this.reportTranslationError(error);
        }
    }

    setTranslationLanguagesOpen(open) {
        const button = this.translatedViewButton();
        if (!button) return;
        const visible = Boolean(open)
            && !button.disabled
            && this.hasTranslationLanguageOptions();
        this.translationLanguagesOpen = visible;
        button.setAttribute('aria-expanded', String(visible));
        this.elements.translationLanguageOptions.hidden = !visible;
        this.elements.translationLanguageOptions.setAttribute(
            'aria-hidden',
            String(!visible)
        );
        this.elements.translationView.classList.toggle(
            'is-language-menu-open',
            visible
        );
        for (const option of this.translationLanguageMenuButtons()) {
            const selected = option.getAttribute('aria-checked') === 'true';
            option.setAttribute('tabindex', visible && selected ? '0' : '-1');
        }
    }

    translationLanguageOptionButtons() {
        return [...this.elements.translationLanguageOptions.querySelectorAll(
            '[data-translation-language]'
        )];
    }

    translationLanguageMenuButtons() {
        return [...this.elements.translationLanguageOptions.querySelectorAll(
            '.markdown-translation-language-option:not([disabled])'
        )].filter(option => !option.hidden);
    }

    focusTranslationLanguageOption(language, { lastFallback = false } = {}) {
        const options = this.translationLanguageMenuButtons();
        const target = options.find(option => (
            option.getAttribute('data-translation-language') === language
        )) || options[lastFallback ? options.length - 1 : 0];
        this.focusTranslationLanguageMenuButton(target);
    }

    // Include the cancel action in keyboard navigation during translation.
    focusTranslationLanguageMenuButton(target) {
        if (!target) return;
        for (const option of this.translationLanguageMenuButtons()) {
            option.setAttribute('tabindex', option === target ? '0' : '-1');
        }
        target.focus?.();
    }

    handleTranslationLanguageOptionKeydown(event) {
        const option = event.target?.closest?.(
            '.markdown-translation-language-option'
        );
        if (!option
            || !this.elements.translationLanguageOptions.contains(option)) {
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            this.setTranslationLanguagesOpen(false);
            this.translatedViewButton()?.focus?.();
            return;
        }
        if (event.key === 'Tab') {
            this.setTranslationLanguagesOpen(false);
            return;
        }
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            option.click();
            return;
        }
        const options = this.translationLanguageMenuButtons();
        const index = options.indexOf(option);
        let nextIndex;
        if (event.key === 'ArrowDown') {
            nextIndex = (index + 1) % options.length;
        }
        else if (event.key === 'ArrowUp') {
            nextIndex = (index - 1 + options.length) % options.length;
        }
        else if (event.key === 'Home') {
            nextIndex = 0;
        }
        else if (event.key === 'End') {
            nextIndex = options.length - 1;
        }
        else {
            return;
        }
        event.preventDefault();
        this.focusTranslationLanguageMenuButton(options[nextIndex]);
    }

    handleTranslationViewKeydown(event, currentButton) {
        const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
        if (!keys.includes(event.key)) return;
        const enabled = this.elements.translationViewButtons.filter(
            button => !button.disabled
        );
        const index = enabled.indexOf(currentButton);
        if (index < 0) return;
        event.preventDefault();
        const direction = ['ArrowRight', 'ArrowDown'].includes(event.key)
            ? 1
            : -1;
        const next = enabled[(index + direction + enabled.length)
            % enabled.length];
        next.focus?.();
        this.setTranslationView(next.getAttribute('data-translation-view'));
    }

    navigateTranslationFailure(direction) {
        const failures = visibleTranslationFailureRanges(this.model);
        if (!failures.length) return;
        const current = this.activeNavigationOffset;
        const activeIndex = Math.max(
            0,
            failures.findIndex(failure => failure.id
                === this.activeTranslationFailureID)
        );
        const next = this.activeTranslationFailureID
            ? failures[(activeIndex + direction + failures.length)
                % failures.length]
            : direction > 0
                ? failures.find(failure => failure.from > current)
                    || failures[0]
                : [...failures].reverse().find(failure => failure.from < current)
                    || failures.at(-1);
        this.activeTranslationFailureID = next.id;
        this.restoreReadingPosition(next.from);
        this.viewportTranslation.moved();
        this.editor.highlightTranslationBlock?.(next.id);
    }

    reportTranslationError(error) {
        this.zotero?.logError?.(error);
    }

    commitCorrection(correction) {
        return this.runCorrectionOperation(
            () => this.model.onCommitCorrection(correction),
            {
                progressKey: 'revision.saving',
                successKey: 'revision.saved',
                failureKey: 'revision.saveFailed',
            }
        ).then(result => {
            const replacement = String(
                correction.replacementMarkdown ?? ''
            );
            if (!replacement.trim()) {
                this.showCorrectionUndo(correction.blockID);
            }
            else {
                this.clearCorrectionUndo();
                void this.offerChangedBlockTranslation(result);
            }
            return result;
        });
    }

    async offerChangedBlockTranslation(result) {
        const refresh = result?.translationRefresh;
        const blockIDs = Array.isArray(refresh?.blockIDs)
            ? [...new Set(refresh.blockIDs.map(String).filter(Boolean))]
            : [];
        if (!blockIDs.length
            || typeof this.model.onTranslateDocument !== 'function') {
            return false;
        }
        const singular = blockIDs.length === 1;
        const confirmed = await this.confirmationDialog.confirm({
            title: this.t(singular
                ? 'ai.retranslateChangedBlockDialogTitle'
                : 'ai.retranslateChangedBlocksDialogTitle', {
                count: blockIDs.length,
            }),
            message: this.t(singular
                ? 'ai.retranslateChangedBlockConfirm'
                : 'ai.retranslateChangedBlocksConfirm', {
                count: blockIDs.length,
            }),
            confirmLabel: this.t('ai.retranslateChangedDialogConfirm'),
            cancelLabel: this.t('dialog.cancel'),
            icon: LUCIDE_ICONS.languages,
            confirmIcon: LUCIDE_ICONS.languages,
            returnFocus: this.elements.correctionToggle,
        });
        if (!confirmed) return false;
        Promise.resolve(this.model.onTranslateDocument({
            retryBlockIDs: blockIDs,
            targetLanguage: refresh.targetLanguage,
            translationView: refresh.translationView,
        })).catch(error => this.reportTranslationError(error));
        return true;
    }

    async adjustParsingOptions(returnFocus, { reparse = false } = {}) {
        if (this.documentActionBusy || typeof this.model.onParsingOptions !== 'function') return;
        let restoreFocus = false;
        this.documentActionBusy = 'mineru-options';
        this.setDocumentActionsOpen(false);
        this.syncDocumentActions(this.model, createLoadingPresentation(this.model, this.t));
        this.syncErrorActions(this.model);
        try {
            const session = await this.model.onParsingOptions();
            if (!session || this.destroyed) return;
            if (reparse && !session.state.requiresSwitch) return session.confirmReparse;
            const draft = await this.mineruOptionsDialog.open(session.state);
            restoreFocus = !draft;
            if (draft && !this.destroyed) await session.apply(draft);
        }
        catch (error) {
            if (this.destroyed || error?.name === 'AbortError') return;
            this.setDocumentActionStatus(localizeConversionError(error, key => key), { dismissAfter: true });
        }
        finally {
            this.documentActionBusy = null;
            if (!this.destroyed) {
                this.syncDocumentActions(this.model, createLoadingPresentation(this.model, this.t));
                this.syncErrorActions(this.model);
                if (restoreFocus && returnFocus?.isConnected) returnFocus.focus?.();
            }
        }
    }

    async reparseDocument(returnFocus = this.elements.reparse) {
        if (this.elements.reparse.disabled
            || this.documentActionBusy
            || typeof this.model.onReparse !== 'function') {
            return false;
        }
        let confirmReparse;
        if (typeof this.model.onParsingOptions === 'function') {
            confirmReparse = await this.adjustParsingOptions(this.elements.actionToggle, { reparse: true });
            if (!confirmReparse || this.destroyed) return false;
        }
        const correctionCount = this.model.hasCorrections
            ? this.model.correctionCount || 0
            : 0;
        if (correctionCount && !hasLocalImportReparseConfirmation(this.model)) {
            const confirmed = await this.confirmationDialog.confirm({
                title: this.t('revision.reparseDialogTitle'),
                message: this.t('revision.reparseConfirm', {
                    count: correctionCount,
                }),
                confirmLabel: this.t('revision.reparseDialogConfirm'),
                cancelLabel: this.t('dialog.cancel'),
                tone: 'danger',
                icon: LUCIDE_ICONS.triangleAlert,
                confirmIcon: LUCIDE_ICONS.refreshCw,
                returnFocus,
            });
            if (!confirmed || this.destroyed) return false;
        }
        this.runDocumentAction('reparse', 'onReparse', ...(confirmReparse ? [confirmReparse] : []));
        return true;
    }

    restoreCorrection(blockID) {
        if (this.correctionUndoBlockID === blockID) {
            this.clearCorrectionUndo();
        }
        return this.runCorrectionOperation(
            () => this.model.onRestoreCorrection(blockID),
            {
                progressKey: 'revision.restoring',
                successKey: 'revision.restored',
                failureKey: 'revision.restoreFailed',
            }
        );
    }

    async restoreAllCorrections() {
        if (this.elements.restoreCorrections.disabled
            || typeof this.model.onRestoreAllCorrections !== 'function') {
            return false;
        }
        const confirmed = await this.confirmationDialog.confirm({
            title: this.t('revision.restoreAllDialogTitle'),
            message: this.t('revision.restoreAllConfirm', {
                count: this.model.correctionCount || 0,
            }),
            confirmLabel: this.t('revision.restoreAllDialogConfirm'),
            cancelLabel: this.t('dialog.cancel'),
            tone: 'danger',
            icon: LUCIDE_ICONS.triangleAlert,
            confirmIcon: LUCIDE_ICONS.rotateCcw,
            returnFocus: this.elements.restoreCorrections,
        });
        if (!confirmed) return false;
        this.clearCorrectionUndo();
        this.setDocumentActionsOpen(false);
        await this.runCorrectionOperation(
            () => this.model.onRestoreAllCorrections(),
            {
                progressKey: 'revision.restoring',
                successKey: 'revision.restored',
                failureKey: 'revision.restoreFailed',
            }
        );
        return true;
    }

    async undoDeletedCorrection() {
        const blockID = this.correctionUndoBlockID;
        if (!blockID) return false;
        this.clearCorrectionUndo();
        try {
            await this.restoreCorrection(blockID);
            return true;
        }
        catch {
            this.showCorrectionUndo(blockID);
            return false;
        }
    }

    async runCorrectionOperation(operation, {
        progressKey,
        successKey,
        failureKey,
    }) {
        if (this.documentActionBusy) {
            throw new Error('Another Markdown document action is in progress');
        }
        this.documentActionBusy = 'correction';
        this.setDocumentActionStatus(progressKey);
        this.syncDocumentActions(
            this.model,
            createLoadingPresentation(this.model, this.t)
        );
        try {
            const result = await operation();
            this.setDocumentActionStatus(successKey, { dismissAfter: true });
            return result;
        }
        catch (error) {
            this.zotero?.logError?.(error);
            this.setDocumentActionStatus(
                error?.code === 'MARKDOWN_ANNOTATION_PROTECTED'
                    ? 'revision.annotationProtected'
                    : failureKey,
                { dismissAfter: true }
            );
            throw error;
        }
        finally {
            this.documentActionBusy = null;
            this.syncDocumentActions(
                this.model,
                createLoadingPresentation(this.model, this.t)
            );
        }
    }

    reportCorrectionError(error) {
        this.zotero?.logError?.(error);
    }

    // Zotero cannot veto a tab close, so an open correction is saved instead
    // of discarded. The commit must start synchronously: the tab's onClose
    // closes the revision session right after destroy(), and that close waits
    // only for operations already queued on the session.
    flushPendingCorrection() {
        let correction = null;
        try {
            correction = this.editor?.getPendingCorrection?.() || null;
        }
        catch (error) {
            this.zotero?.logError?.(error);
            return false;
        }
        if (!correction) return true;
        try {
            if (typeof this.model.onCommitCorrection !== 'function') {
                throw new Error('Markdown correction saving is unavailable');
            }
            return Promise.resolve(this.model.onCommitCorrection(correction))
                .then(() => true, error => {
                    this.zotero?.logError?.(error);
                    return false;
                });
        }
        catch (error) {
            this.zotero?.logError?.(error);
            return false;
        }
    }

    showTranslationCompletion() {
        if (this.destroyed || typeof this.ownerWindow.setTimeout !== 'function') return;
        this.clearTranslationToast();
        const { translationToast, translationToastLabel } = this.elements;
        translationToast.hidden = false;
        translationToastLabel.textContent = this.t(this.model.translationStatus === 'ready'
            ? 'ai.documentTranslated' : 'ai.sectionTranslated');
        this.translationFeedback = {
            blocks: this.model.translationBlocks,
            timer: this.ownerWindow.setTimeout(() => this.clearTranslationToast(), TRANSLATION_TOAST_TIMEOUT_MS),
        };
    }

    clearTranslationToast() {
        if (!this.translationFeedback) return;
        this.ownerWindow.clearTimeout?.(this.translationFeedback.timer);
        this.translationFeedback = null;
        this.elements.translationToast.hidden = true;
        this.elements.translationToastLabel.textContent = '';
    }

    showCorrectionUndo(blockID) {
        this.clearTranslationToast();
        this.clearCorrectionUndo();
        this.correctionUndoBlockID = blockID;
        this.elements.correctionUndoMessage.textContent = this.t(
            'revision.deletedUndo'
        );
        this.elements.correctionUndoButton.disabled = false;
        this.elements.correctionUndo.hidden = false;
        if (typeof this.ownerWindow.setTimeout !== 'function') return;
        this.correctionUndoTimer = this.ownerWindow.setTimeout(() => {
            this.correctionUndoTimer = null;
            this.correctionUndoBlockID = null;
            this.elements.correctionUndo.hidden = true;
        }, CORRECTION_UNDO_TIMEOUT_MS);
    }

    clearCorrectionUndo() {
        if (this.correctionUndoTimer !== null) {
            this.ownerWindow.clearTimeout?.(this.correctionUndoTimer);
            this.correctionUndoTimer = null;
        }
        this.correctionUndoBlockID = null;
        if (this.elements?.correctionUndo) {
            this.elements.correctionUndo.hidden = true;
            this.elements.correctionUndoButton.disabled = false;
        }
    }

    setDocumentActionStatus(key, { dismissAfter = false, translatedAnnotation = null, toolHint = false } = {}) {
        this.clearDocumentActionStatus();
        this.translatedAnnotationFeedback = translatedAnnotation;
        if (translatedAnnotation || toolHint) this.elements.actionStatus.setAttribute('data-annotation-feedback', 'true');
        if (toolHint) this.elements.actionStatus.setAttribute('data-tool-hint', key);
        const status = this.t(key);
        this.elements.actionStatus.textContent = translatedAnnotation?.skipped
            ? this.t('annotation.translatedPartialSave', {
                matched: translatedAnnotation.matched, skipped: translatedAnnotation.skipped, status,
            })
            : status;
        if (key === 'annotation.translatedSavedLocal' && translatedAnnotation) {
            const button = this.createElement('button', {
                type: 'button', class: 'markdown-feedback-annotation',
            }, this.t('annotation.viewSavedHighlight'));
            button.addEventListener('click', () => {
                if (this.translatedAnnotationFeedback !== translatedAnnotation
                    || this.model.itemID !== translatedAnnotation.itemID) return;
                this.revealFailedAnnotation(translatedAnnotation.localID);
                this.clearDocumentActionStatus({ retainAnnotation: true });
            });
            this.elements.actionStatus.appendChild(button);
        }
        this.elements.actionStatus.hidden = false;
        if (!dismissAfter || typeof this.ownerWindow.setTimeout !== 'function') {
            return;
        }
        this.actionStatusTimer = this.ownerWindow.setTimeout(() => {
            this.actionStatusTimer = null;
            this.clearDocumentActionStatus();
        }, DOCUMENT_ACTION_STATUS_TIMEOUT_MS);
    }

    changeReaderFontSize(delta) {
        const nextSize = normalizeMarkdownReaderFontSize(
            this.readerFontSize + delta
        );
        if (nextSize === this.readerFontSize) return;
        this.setReaderFontSize(nextSize);
        try {
            this.onReaderFontSizeChange?.(nextSize);
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
    }

    setReaderFont(font) {
        const nextFont = normalizeMarkdownReaderFont(font);
        const changed = nextFont !== this.readerFont;
        this.readerFont = nextFont;
        this.host.style.setProperty(
            '--reader-font',
            getMarkdownReaderFontFamily(this.readerFont)
        );
        if (changed) this.editor?.requestMeasure?.();
        if (!this.elements) return;
        this.syncReaderFontPicker();
    }

    syncReaderFontPicker() {
        const translation = this.translationReaderFontContext();
        if (translation) {
            this.host.style.setProperty(
                '--reader-selected-translation-font',
                translation.selected.family
            );
        }
        else {
            this.host.style.removeProperty('--reader-selected-translation-font');
        }
        const translatedMode = translation
            && this.model?.translationView === 'translated';
        const options = translatedMode
            ? translation.options
            : MARKDOWN_READER_FONT_OPTIONS;
        const context = translatedMode
            ? `translation:${translation.language}`
            : 'source';
        if (this.readerFontOptionsContext !== context) {
            const focusedOption = this.mount.activeElement;
            const optionHadFocus = Boolean(focusedOption)
                && this.elements.readerFontPicker.options.contains(focusedOption);
            this.setReaderFontOptionsOpen(false);
            if (optionHadFocus) this.elements.readerFontPicker.trigger.focus?.();
            this.elements.readerFontPicker.options.replaceChildren(...options.map(
                option => this.createReaderFontOption(option)
            ));
            this.readerFontOptionsContext = context;
        }
        const selectedValue = translatedMode
            ? translation.selected.value
            : this.readerFont;
        const selectedConfig = options.find(option => (
            option.value === selectedValue
        )) || options[0];
        this.elements.readerFontPicker.select(selectedConfig.value);
    }

    translationReaderFontContext() {
        if (!hasAvailableTranslation(this.model)) return null;
        const language = normalizedTranslationLanguage(
            this.model.translationTargetLanguage
        );
        const options = TRANSLATION_FONT_OPTIONS[language];
        if (!options?.length) return null;
        const selectedValue = this.translationReaderFonts.get(language);
        const selected = options.find(option => option.value === selectedValue)
            || options[0];
        return { language, options, selected };
    }

    createReaderFontOption(option) {
        const button = createReaderOption(this.document, option, this.t);
        button.id = `mktero-reader-font-option-${option.value}`;
        button.setAttribute('data-reader-font', option.value);
        return button;
    }

    handleTypographySegmentKeydown(event) {
        if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
        const button = event.target?.closest?.('.markdown-typography-segment');
        if (!button) return;
        const buttons = [...button.parentElement.children];
        const index = buttons.indexOf(button);
        const targets = {
            ArrowRight: (index + 1) % buttons.length,
            ArrowDown: (index + 1) % buttons.length,
            ArrowLeft: (index + buttons.length - 1) % buttons.length,
            ArrowUp: (index + buttons.length - 1) % buttons.length,
            Home: 0,
            End: buttons.length - 1,
        };
        if (!Object.hasOwn(targets, event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const target = buttons[targets[event.key]];
        target.click();
        target.focus?.();
    }

    fitTypographyPanel() {
        const { typography, typographyPanel } = this.elements;
        const host = this.host.getBoundingClientRect();
        const anchor = typography.getBoundingClientRect();
        if (!host.width || !host.height) return;
        // Client rects include the host's zoom. Inline sizes use layout pixels.
        const layoutWidth = this.host.offsetWidth || host.width;
        const scale = host.width / layoutWidth;
        const maxHeight = Math.max(0, (host.bottom - anchor.bottom) / scale - 16);
        const width = Math.min(300, Math.max(0, layoutWidth - 16));
        const anchorLeft = (anchor.left - host.left) / scale;
        const left = Math.max(8, Math.min(anchorLeft, layoutWidth - width - 8));
        typographyPanel.style.setProperty('--typography-max-height', maxHeight + 'px');
        typographyPanel.style.width = width + 'px';
        typographyPanel.style.left = (left - anchorLeft) + 'px';
    }

    setTypographyOpen(open) {
        const visible = Boolean(open)
            && !this.elements.readerFontSize.hidden;
        this.typographyOpen = visible;
        this.elements.typographyToggle.setAttribute(
            'aria-expanded',
            String(visible)
        );
        this.elements.typographyPanel.hidden = !visible;
        this.elements.typography.classList.toggle('is-open', visible);
        if (visible) {
            this.fitTypographyPanel();
        }
        else {
            this.elements.typographyPanel.scrollTop = 0;
            this.setReaderFontOptionsOpen(false);
        }
    }

    setReaderFontOptionsOpen(open) {
        if (open && !this.elements.readerFontFamily.hidden) {
            this.setTypographyOpen(true);
        }
        const visible = Boolean(open)
            && this.typographyOpen
            && !this.elements.readerFontFamily.hidden;
        this.readerFontOptionsOpen = visible;
        this.elements.readerFontPicker.setOpen(visible);
        this.elements.readerFontFamily.classList.toggle('is-open', visible);
        if (visible) this.elements.readerFontPicker.revealActive();
    }

    handleReaderFontOptionKeydown(event) {
        const option = event.target?.closest?.(
            '.markdown-reader-font-option'
        );
        if (!option || !this.elements.readerFontPicker.options.contains(option)) {
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            this.setReaderFontOptionsOpen(false);
            this.elements.readerFontPicker.trigger.focus?.();
            return;
        }
        if (event.key === 'Tab') {
            this.setReaderFontOptionsOpen(false);
            return;
        }
        navigateReaderOptions(event, option);
    }

    setReaderFontSize(size) {
        const nextSize = normalizeMarkdownReaderFontSize(size);
        const changed = nextSize !== this.readerFontSize;
        this.readerFontSize = nextSize;
        this.host.style.setProperty(
            '--reader-font-size',
            `${this.readerFontSize}px`
        );
        if (changed) this.editor?.requestMeasure?.();
        if (!this.elements) return;
        this.elements.readerFontValue.textContent = this.t(
            'viewer.textSizeValue',
            { size: this.readerFontSize }
        );
        this.elements.readerFontDecrease.disabled
            = this.readerFontSize <= MIN_READER_FONT_SIZE;
        this.elements.readerFontIncrease.disabled
            = this.readerFontSize >= MAX_READER_FONT_SIZE;
    }

    // Window-level dialogs sit outside this tab's shadow root. Copy only the
    // resolved palette to each dialog so Zotero and other tabs keep their own.
    bindDialogTheme(target, onChange) {
        const { view } = this.elements;
        const sync = () => {
            const style = this.ownerWindow.getComputedStyle(view);
            target.dataset.readerScheme = view.dataset.readerScheme;
            target.style.colorScheme = view.dataset.readerScheme;
            for (const name of DIALOG_THEME_PROPERTIES) {
                target.style.setProperty(
                    '--mktero-reader-' + name,
                    style.getPropertyValue('--' + name)
                );
            }
        };
        sync();
        const update = () => {
            sync();
            onChange?.();
        };
        this.dialogThemeListeners.add(update);
        return () => this.dialogThemeListeners.delete(update);
    }

    syncReaderPaper() {
        const dark = Boolean(this.readerDarkMedia?.matches);
        const id = resolveMarkdownReaderTheme(this.readerTheme, dark);
        const { view } = this.elements;
        if (view.dataset.paper !== id) {
            view.dataset.paper = id;
            view.dataset.readerScheme = id === 'dark' ? 'dark' : 'light';
            for (const sync of this.dialogThemeListeners) sync();
        }
        const auto = this.elements.readerThemeGroup?.querySelector(
            '[data-reader-theme="auto"] .markdown-theme-swatch'
        );
        if (auto) auto.dataset.paper = resolveMarkdownReaderTheme('auto', dark);
    }

    setReaderTheme(value) {
        this.readerTheme = normalizeMarkdownReaderTheme(value);
        this.syncReaderPaper();
        this.syncTypographySegment(
            this.elements.readerThemeGroup,
            'data-reader-theme',
            this.readerTheme
        );
    }

    setReaderFontWeight(value) {
        const next = normalizeMarkdownReaderFontWeight(value);
        const changed = next !== this.readerFontWeight;
        this.readerFontWeight = next;
        this.host.style.setProperty('--reader-font-weight', next);
        this.syncTypographySegment(
            this.elements.readerFontWeightGroup,
            'data-reader-font-weight',
            next
        );
        if (changed) this.editor?.requestMeasure?.();
    }

    setReaderLineHeight(value) {
        const next = normalizeMarkdownReaderLineHeight(value);
        const changed = next !== this.readerLineHeight;
        this.readerLineHeight = next;
        this.host.style.setProperty(
            '--reader-line-height',
            getMarkdownReaderLineHeightCss(this.readerLineHeight)
        );
        this.syncTypographySegment(
            this.elements?.readerLineHeightGroup,
            'data-reader-line-height',
            this.readerLineHeight
        );
        if (changed) this.editor?.requestMeasure?.();
    }

    setReaderWidth(value) {
        const next = normalizeMarkdownReaderWidth(value);
        const changed = next !== this.readerWidth;
        this.readerWidth = next;
        this.host.style.setProperty(
            '--reader-width',
            getMarkdownReaderWidthCss(this.readerWidth)
        );
        this.syncTypographySegment(
            this.elements?.readerWidthGroup,
            'data-reader-width',
            this.readerWidth
        );
        if (changed) this.editor?.requestMeasure?.();
    }

    setReaderAlignment(value) {
        const next = normalizeMarkdownReaderAlignment(value);
        const changed = next !== this.readerAlignment;
        this.readerAlignment = next;
        this.host.style.setProperty(
            '--reader-text-align',
            getMarkdownReaderAlignmentCss(this.readerAlignment)
        );
        this.syncTypographySegment(
            this.elements?.readerAlignmentGroup,
            'data-reader-alignment',
            this.readerAlignment
        );
        if (changed) this.editor?.requestMeasure?.();
    }

    syncTypographySegment(group, attribute, selected) {
        if (!group) return;
        for (const button of group.querySelectorAll(`[${attribute}]`)) {
            const on = button.getAttribute(attribute) === selected;
            button.setAttribute('aria-checked', String(on));
            button.setAttribute('tabindex', on ? '0' : '-1');
        }
    }

    syncTypographySegmentLabels(group, options) {
        if (!group) return;
        for (const option of options) {
            const button = group.querySelector(`[data-i18n="${option.labelKey}"]`);
            if (button) button.textContent = this.t(option.labelKey);
        }
    }

    changeReaderFontWeight(value) {
        const next = normalizeMarkdownReaderFontWeight(value);
        if (next === this.readerFontWeight) return;
        this.setReaderFontWeight(next);
        try {
            this.onReaderFontWeightChange?.(next);
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
    }

    changeReaderTheme(value) {
        const next = normalizeMarkdownReaderTheme(value);
        if (next === this.readerTheme) return;
        this.setReaderTheme(next);
        try {
            this.onReaderThemeChange?.(next);
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
    }

    changeReaderLineHeight(value) {
        const normalized = normalizeMarkdownReaderLineHeight(value);
        if (normalized === this.readerLineHeight) return;
        this.setReaderLineHeight(normalized);
        try {
            this.onReaderLineHeightChange?.(normalized);
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
    }

    changeReaderWidth(value) {
        const normalized = normalizeMarkdownReaderWidth(value);
        if (normalized === this.readerWidth) return;
        this.setReaderWidth(normalized);
        try {
            this.onReaderWidthChange?.(normalized);
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
    }

    changeReaderAlignment(value) {
        const normalized = normalizeMarkdownReaderAlignment(value);
        if (normalized === this.readerAlignment) return;
        this.setReaderAlignment(normalized);
        try {
            this.onReaderAlignmentChange?.(normalized);
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
    }

    setReaderSourcePeek(enabled) {
        const next = normalizeMarkdownReaderSourcePeek(enabled);
        const changed = next !== this.readerSourcePeek;
        this.readerSourcePeek = next;
        this.syncSourcePeekToggle();
        if (!changed) return;
        if (next) this.scheduleSourcePeek();
        else this.hideSourcePeek();
    }

    setSourceComparisonOpen(open) {
        if (this.destroyed) return;
        const next = Boolean(open);
        if (next === this.sourceComparisonOpen) return;
        this.sourceComparisonOpen = next;
        this.elements.sourceComparisonToggle.setAttribute(
            'aria-pressed',
            String(next)
        );
        this.elements.readingLayout.classList.toggle(
            'has-source-comparison',
            next
        );
        if (next) {
            this.hideSourcePeek();
            this.syncSourceComparison(this.activeNavigationOffset);
            void this.elements.sourceComparisonPanel.setOpen(true);
            return;
        }
        void this.elements.sourceComparisonPanel.setOpen(false);
        if (this.readerSourcePeek) this.scheduleSourcePeek();
    }

    syncSourceComparison(offset, fraction) {
        void this.elements.sourceComparisonPanel.update(
            this.renderedSourceComparisonMap,
            offset,
            (this.renderedMarkdown || '').length,
            `${this.model.sourceItemID}:${this.model.cacheKey}`,
            fraction
        );
    }

    syncSourcePeekToggle() {
        if (!this.elements?.sourcePeekToggle) return;
        this.elements.sourcePeekToggle.setAttribute(
            'aria-pressed',
            String(this.readerSourcePeek)
        );
    }

    changeReaderSourcePeek(enabled) {
        const normalized = normalizeMarkdownReaderSourcePeek(enabled);
        if (normalized === this.readerSourcePeek) return;
        this.setReaderSourcePeek(normalized);
        try {
            this.onReaderSourcePeekChange?.(normalized);
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
    }

    setNativeSidebarOpen(open) {
        if (this.destroyed) return;
        const next = Boolean(open);
        if (next === this.nativeSidebarOpen && !(next && this.focusMode)) return;
        this.nativeSidebarOpen = next;
        if (next) {
            this.cancelReadingSurfaceFocus();
            // This is an explicit native expansion. Merely suspending the
            // pane for focus mode is filtered by the window's native bridge.
            if (this.focusMode) this.setFocusMode(false);
        }
        this.setSidePanelVisibility('notes', this.notesSidebarWanted, {
            source: 'native',
        });
        this.syncResponsiveSidePanels();
    }

    requestNativeSidebarChange(change) {
        try {
            return this.onNativeSidebarChange?.(change) !== false;
        }
        catch (error) {
            this.zotero?.logError?.(error);
            return false;
        }
    }

    setFocusMode(enabled) {
        if (this.destroyed) return false;
        const next = Boolean(enabled);
        if (next === this.focusMode) return true;
        this.focusMode = next;
        if (!this.requestNativeSidebarChange({ focusMode: next }) && next) {
            this.focusMode = false;
            return false;
        }
        this.elements.view.classList.toggle('is-focus-mode', next);
        if (next) {
            this.setDocumentActionsOpen(false);
            this.setReaderFontOptionsOpen(false);
            this.setTranslationLanguagesOpen(false);
            this.setGitHubReposOpen(false);
            this.setTypographyOpen(false);
            this.focusModeRestore = {
                outline: this.sidePanels.outline.visible,
            };
            this.setSidePanelVisibility('outline', false, { source: 'focus' });
            this.setSidePanelVisibility('notes', false, { source: 'focus' });
            this.scheduleSourcePeek();
        }
        else {
            const restore = this.focusModeRestore || {};
            this.focusModeRestore = null;
            this.setSidePanelVisibility('outline', restore.outline !== false, {
                source: 'focus',
            });
            this.setSidePanelVisibility('notes', this.notesSidebarWanted, {
                source: 'focus',
            });
            this.syncResponsiveSidePanels();
            this.scheduleSourcePeek();
        }
        this.syncFocusModeControls();
        return true;
    }

    syncFocusModeControls() {
        if (!this.elements?.focusToggle || !this.elements?.focusExit) return;
        this.elements.focusToggle.setAttribute(
            'aria-pressed',
            String(this.focusMode)
        );
        const enterLabel = this.t('viewer.focusMode');
        const exitLabel = this.t('viewer.focusModeExit');
        this.elements.focusToggle.setAttribute('aria-label', enterLabel);
        this.elements.focusToggle.setAttribute('title', enterLabel);
        this.elements.focusExit.setAttribute('aria-label', exitLabel);
        this.elements.focusExit.setAttribute('title', exitLabel);
    }

    clearDocumentActionStatus({ retainAnnotation = false } = {}) {
        if (!retainAnnotation) this.translatedAnnotationFeedback = null;
        if (this.actionStatusTimer !== null) {
            this.ownerWindow.clearTimeout?.(this.actionStatusTimer);
            this.actionStatusTimer = null;
        }
        if (!this.elements?.actionStatus) return;
        this.elements.actionStatus.removeAttribute('data-annotation-feedback');
        this.elements.actionStatus.removeAttribute('data-tool-hint');
        this.elements.actionStatus.textContent = '';
        this.elements.actionStatus.hidden = true;
    }

    clearWarningToast() {
        if (this.warningToastTimer !== null) {
            this.ownerWindow.clearTimeout?.(this.warningToastTimer);
            this.warningToastTimer = null;
        }
        this.warningToastSignature = null;
        if (!this.elements?.warning) return;
        this.elements.warning.hidden = true;
        this.elements.warningMessage.textContent = '';
    }

    changeReaderFont(font) {
        const translation = this.translationReaderFontContext();
        if (translation && this.model?.translationView === 'translated') {
            const selected = translation.options.find(option => (
                option.value === font
            ));
            if (!selected || selected.value === translation.selected.value) return;
            this.translationReaderFonts.set(translation.language, selected.value);
            this.syncReaderFontPicker();
            this.editor?.requestMeasure?.();
            return;
        }
        const normalized = normalizeMarkdownReaderFont(font);
        if (normalized === this.readerFont) return;
        this.setReaderFont(normalized);
        try {
            this.onReaderFontChange?.(normalized);
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
    }

    runNoteButtonAction(button, action) {
        button.disabled = true;
        Promise.resolve()
            .then(action)
            .catch(error => this.zotero?.logError?.(error))
            .finally(() => {
                if (button.parentNode) button.disabled = false;
            });
    }

    bindSidePanelActions(name) {
        const panel = this.sidePanels[name];
        const { resizer, toggle } = this.sidePanelElements(name);
        this.listen(toggle, 'click', () => {
            this.setSidePanelVisibility(name, !panel.visible, {
                source: 'user',
            });
        });
        this.listen(resizer, 'dblclick', event => {
            event.preventDefault();
            this.setSidePanelVisibility(name, !panel.visible, {
                source: 'user',
            });
        });
        this.listen(resizer, 'mousedown', event => {
            this.startSidePanelResize(name, event);
        });
        this.listen(resizer, 'keydown', event => {
            this.handleSidePanelResizeKey(name, event);
        });
    }

    listen(element, type, listener, options) {
        element.addEventListener(type, listener, options);
        this.listeners.push({ element, type, listener, options });
    }

    handleDocumentSearchShortcut(event, { requireForeground = false } = {}) {
        if (this.destroyed || this.printPreview || event.isComposing) return;
        if (requireForeground && !this.isMarkdownTabForeground()) return;
        if (requireForeground && this.shortcutBlockedByForeignFocus(event)) {
            return;
        }
        if (isDocumentSearchOpenShortcut(event)) {
            consumeDocumentSearchShortcut(event);
            this.openDocumentSearch();
            return;
        }
        if (!this.documentSearchOpen) return;
        if (isDocumentSearchNextShortcut(event)) {
            consumeDocumentSearchShortcut(event);
            this.stepDocumentSearch(1);
            return;
        }
        if (isDocumentSearchPreviousShortcut(event)) {
            consumeDocumentSearchShortcut(event);
            this.stepDocumentSearch(-1);
            return;
        }
        if (event.key === 'Escape' && !this.hasOpenReaderMenu()) {
            if (event.target === this.elements.notesSearchInput
                && this.noteListFilter.query) {
                return;
            }
            consumeDocumentSearchShortcut(event);
            this.closeDocumentSearch();
        }
    }

    // Zotero selects the tab before this view exists, and again when the
    // user comes back to it. Opening a tab does not focus the reader, so
    // claim the reading surface unless a note or another field has the caret.
    handleTabSelection(selected) {
        if (this.destroyed) return;
        this.setViewportTranslationActive(selected);
        if (!selected) {
            this.cancelAnnotationGesture();
            this.printPreview?.close({ restoreFocus: false });
            this.cancelReadingSurfaceFocus();
            return;
        }
        this.scheduleReadingSurfaceFocus();
    }

    scheduleReadingSurfaceFocus() {
        const win = this.ownerWindow;
        this.cancelReadingSurfaceFocus();
        const run = () => {
            this.readingFocusTimer = null;
            this.focusReadingSurface();
        };
        if (typeof win?.setTimeout !== 'function') {
            run();
            return;
        }
        // After Zotero's own focus timeout, so a context-pane note that just
        // took the caret is already the active element.
        this.readingFocusTimer = win.setTimeout(run, 0);
    }

    cancelReadingSurfaceFocus() {
        if (this.readingFocusTimer == null) return;
        this.ownerWindow?.clearTimeout?.(this.readingFocusTimer);
        this.readingFocusTimer = null;
    }

    focusReadingSurface() {
        if (this.destroyed || !this.host?.isConnected) return;
        if (this.shouldLeaveFocusAlone()) return;
        this.editor?.focus?.();
    }

    // Visible note and native-pane controls keep their keyboard focus. A
    // suspended or collapsed frame must release it back to the reader.
    shouldLeaveFocusAlone() {
        const inner = this.mount?.activeElement || null;
        if (inner && !(this.elements.notes.hidden && this.elements.notes.contains(inner))) {
            return true;
        }
        const active = this.document.activeElement;
        if (!active || active === this.host || active.isConnected === false) {
            return false;
        }
        if (this.nativeSidebarContains(active)) return true;
        const container = this.zoteroNotesPanel?.editorContainer;
        if (container?.isConnected
            && (active === container || container.contains(active))) {
            return !this.elements.notes.hidden;
        }
        const tab = this.host.parentElement;
        if (tab && typeof tab.contains === 'function' && !tab.contains(active)) {
            return false;
        }
        if (typeof active.closest === 'function'
            && active.closest('#zotero-context-pane')) {
            return false;
        }
        return isExternalTextFocus(active);
    }

    nativeSidebarContains(node) {
        if (!node || !this.nativeSidebarOpen || this.focusMode) return false;
        const pane = this.document.getElementById?.('zotero-context-pane');
        if (!isVisibleChromeElement(pane)) return false;
        if (node === pane || (node.nodeType && pane.contains(node))) {
            return isVisibleChromeElement(node);
        }
        try {
            let owner = node.nodeType === 9 ? node : node.ownerDocument || node.document;
            // A plugin may put its editor in a nested frame. Follow chrome's
            // frame owners before falling back to XUL browser documents.
            for (let depth = 0; owner && owner !== this.document && depth < 16; depth += 1) {
                const frame = owner.defaultView?.frameElement;
                if (!frame) break;
                if (pane.contains(frame)) return isVisibleChromeElement(frame);
                owner = frame.ownerDocument;
            }
            const document = node.nodeType === 9 ? node : node.ownerDocument || node.document;
            return [...pane.querySelectorAll('iframe, browser, frame')].some(frame => {
                if (!isVisibleChromeElement(frame)) return false;
                try {
                    return frame.contentDocument === document
                        || frame.contentWindow === node;
                }
                catch {
                    return false;
                }
            });
        }
        catch {
            // A closing or cross-origin plugin frame can deny access.
            return false;
        }
    }

    isNativeSidebarEvent(event) {
        const candidates = [
            event.originalTarget,
            event.explicitOriginalTarget,
            event.target,
            this.document.activeElement,
        ];
        try {
            candidates.push(...(event.composedPath?.() || []));
        }
        catch {
            // A plugin can expose a target without exposing its event path.
        }
        return candidates.some(node => this.nativeSidebarContains(node));
    }

    // Zotero's note editor sits in the host's light DOM, slotted into the
    // notes column. Only its visible editor owns a key retargeted here;
    // hidden frames still release the keyboard to the reading surface.
    isHostedNoteEvent(event) {
        if (this.elements.notes.hidden) return false;
        const container = this.zoteroNotesPanel?.editorContainer;
        if (!container?.isConnected) return false;
        const frame = container.querySelector?.('iframe, browser, frame');
        const frameDocument = frame?.contentDocument || null;
        const candidates = [
            event.originalTarget,
            event.explicitOriginalTarget,
            event.target,
        ];
        if (typeof event.composedPath === 'function') {
            try {
                candidates.push(...event.composedPath());
            }
            catch {
                // A cross-origin frame can refuse to expose its path.
            }
        }
        return candidates.some(node => {
            if (!node || typeof node !== 'object') return false;
            if (node === container || container.contains?.(node)) return true;
            if (!frameDocument) return false;
            return node === frameDocument
                || node.ownerDocument === frameDocument
                || node === frameDocument.defaultView;
        });
    }

    // The note editor is an iframe in this same window. Its Cmd+F and
    // history chord are delivered here with the frame, or with the caret's
    // own document, as the target. Either one belongs to the note.
    shortcutBlockedByForeignFocus(event) {
        if (this.isNativeSidebarEvent(event)) return true;
        const seen = new Set();
        const candidates = [
            event.originalTarget,
            event.explicitOriginalTarget,
        ];
        if (typeof event.composedPath === 'function') {
            candidates.push(...event.composedPath());
        }
        candidates.push(event.target);
        for (const node of candidates) {
            if (!node || seen.has(node)) continue;
            seen.add(node);
            if (isTextEditingOrigin(node) || isExternalTextFocus(node)) {
                return true;
            }
            const ownerDocument = node.ownerDocument;
            if (ownerDocument && ownerDocument !== this.document
                && node.nodeType === 1) {
                return true;
            }
        }
        const active = this.document.activeElement;
        return Boolean(
            active
            && active !== this.host
            && isExternalTextFocus(active)
        );
    }

    isMarkdownTabForeground() {
        if (!this.host?.isConnected || this.host.hidden || this.root?.hidden) {
            return false;
        }
        try {
            const rects = this.host.getClientRects?.() || [];
            return [...rects].some(rect => (
                Number(rect.width) > 0 && Number(rect.height) > 0
            ));
        }
        catch {
            return true;
        }
    }

    handleDocumentSearchInputKeydown(event) {
        if (event.key === 'Enter') {
            event.preventDefault();
            this.stepDocumentSearch(event.shiftKey ? -1 : 1);
        }
    }

    hasOpenReaderMenu() {
        return this.translationLanguagesOpen
            || Boolean(this.sectionMenuAnchor)
            || this.readerFontOptionsOpen
            || this.githubReposOpen
            || this.typographyOpen
            || this.documentActionsOpen
            || this.exportActionsOpen
            || this.shortcutsPanelOpen;
    }

    openDocumentSearch() {
        if (this.destroyed
            || this.model.status !== 'ready'
            || this.renderedRenderMode === 'html') {
            return;
        }
        this.setDocumentActionsOpen(false);
        this.setReaderFontOptionsOpen(false);
        this.setTranslationLanguagesOpen(false);
        this.setGitHubReposOpen(false);
        this.documentSearchOpen = true;
        this.syncDocumentSearch();
        this.runDocumentSearch({
            keepIndex: true,
            reveal: false,
        });
        this.elements.documentSearchInput.focus?.();
        this.elements.documentSearchInput.select?.();
    }

    closeDocumentSearch({ restoreFocus = true } = {}) {
        const wasOpen = this.documentSearchOpen;
        this.documentSearchOpen = false;
        this.documentSearchComposing = false;
        this.searchNavigationRecorded = false;
        this.editor?.setDocumentSearchHighlights?.({
            matches: [],
            activeIndex: -1,
        });
        this.syncDocumentSearch();
        if (wasOpen && restoreFocus) {
            this.elements.documentSearchToggle.focus?.();
        }
    }

    onDocumentSearchQueryChange() {
        this.documentSearchQuery = String(
            this.elements.documentSearchInput.value || ''
        );
        this.runDocumentSearch({
            keepIndex: false,
            reveal: true,
        });
    }

    runDocumentSearch({ keepIndex = false, reveal = true } = {}) {
        const result = searchMarkdownDocument(
            this.renderedMarkdown || '',
            this.documentSearchQuery,
            { chromeRanges: this.renderedChromeRanges }
        );
        this.documentSearchResult = result;
        if (!result.matches.length) {
            this.documentSearchActiveIndex = -1;
        }
        else if (keepIndex && this.documentSearchActiveIndex >= 0) {
            this.documentSearchActiveIndex = Math.min(
                this.documentSearchActiveIndex,
                result.matches.length - 1
            );
        }
        else {
            this.documentSearchActiveIndex = 0;
        }
        this.syncDocumentSearch();
        this.editor?.setDocumentSearchHighlights?.({
            matches: result.matches,
            activeIndex: this.documentSearchActiveIndex,
        });
        const active = result.matches[this.documentSearchActiveIndex];
        if (reveal && active) {
            this.recordSearchNavigationPoint();
            this.editor?.scrollToOffset?.(active.from);
            this.viewportTranslation.moved();
        }
    }

    stepDocumentSearch(direction) {
        const matches = this.documentSearchResult.matches;
        if (!this.documentSearchOpen || !matches.length) return;
        const count = matches.length;
        const current = this.documentSearchActiveIndex < 0
            ? (direction > 0 ? -1 : 0)
            : this.documentSearchActiveIndex;
        this.documentSearchActiveIndex = (current + direction + count) % count;
        this.syncDocumentSearch();
        this.editor?.setDocumentSearchHighlights?.({
            matches,
            activeIndex: this.documentSearchActiveIndex,
        });
        this.recordSearchNavigationPoint();
        this.editor?.scrollToOffset?.(
            matches[this.documentSearchActiveIndex].from
        );
        this.viewportTranslation.moved();
    }

    // Stepping through matches is one trip: record where the search started
    // once, so a single "back" returns there instead of replaying every match.
    recordSearchNavigationPoint() {
        if (this.searchNavigationRecorded) return;
        this.searchNavigationRecorded = true;
        this.recordNavigationPoint();
    }

    syncDocumentSearch() {
        const open = this.documentSearchOpen;
        this.elements.documentSearchPanel.hidden = !open;
        this.elements.documentSearchToggle.setAttribute(
            'aria-expanded',
            String(open)
        );
        this.elements.documentSearchPrevious.disabled = !this.documentSearchResult
            .matches.length;
        this.elements.documentSearchNext.disabled = !this.documentSearchResult
            .matches.length;
        if (!open) return;
        if (this.elements.documentSearchInput.value !== this.documentSearchQuery) {
            this.elements.documentSearchInput.value = this.documentSearchQuery;
        }
        const total = this.documentSearchResult.matches.length;
        const current = this.documentSearchActiveIndex >= 0
            ? this.documentSearchActiveIndex + 1
            : 0;
        if (!this.documentSearchQuery) {
            this.elements.documentSearchCount.textContent = '';
            return;
        }
        if (!total) {
            this.elements.documentSearchCount.textContent = this.t(
                'viewer.findNone'
            );
            return;
        }
        this.elements.documentSearchCount.textContent = this.t(
            this.documentSearchResult.truncated
                ? 'viewer.findCountTruncated'
                : 'viewer.findCount',
            { current, total }
        );
    }

    syncContentVisibility(visible) {
        this.elements.workspace.hidden = !visible;
    }

    syncNavigationBack() {
        this.elements.navigationBack.disabled = !this.navigationBackAvailable;
        this.elements.navigationForward.disabled
            = !this.navigationForwardAvailable;
    }

    handleNavigationShortcut(event, { requireForeground = false } = {}) {
        if (this.destroyed || this.printPreview || event.isComposing) return;
        const direction = navigationChord(event);
        if (!direction) return;
        if (requireForeground && !this.isMarkdownTabForeground()) return;
        if (requireForeground && this.shortcutBlockedByForeignFocus(event)) {
            return;
        }
        const origin = event.composedPath?.()[0] || event.target;
        if (isTextEditingOrigin(origin)) return;
        const back = direction === 'back';
        const available = back
            ? this.navigationBackAvailable
            : this.navigationForwardAvailable;
        if (!available) return;
        event.preventDefault();
        event.stopPropagation();
        if (back) this.editor.goNavigationBack?.();
        else this.editor.goNavigationForward?.();
    }

    // Landmark jumps and the shortcut cheat sheet share one entry point, so
    // the guard chain runs once and in one order. The listener is on the
    // Markdown shadow root, so a key only arrives here when that view has
    // focus. Text fields inside the view (find, note search, a comment)
    // still keep the key.
    handleReaderJumpShortcut(event) {
        if (this.destroyed || this.printPreview || event.isComposing
            || this.isNativeSidebarEvent(event)) return;
        if (isShortcutsPanelShortcut(event)) {
            if (this.shortcutsPanelOpen) return;
            const origin = event.composedPath?.()[0] || event.target;
            if (isTextEditingOrigin(origin)) return;
            consumeDocumentSearchShortcut(event);
            this.openShortcutsPanel();
            return;
        }
        if (this.shortcutsPanelOpen
            || this.hasOpenReaderMenu()
            || this.documentSearchOpen
            || this.model?.correctionMode === true) {
            return;
        }
        const origin = event.composedPath?.()[0] || event.target;
        if (isTextEditingOrigin(origin)) return;
        if (this.model?.status !== 'ready' || this.renderedRenderMode === 'html') {
            return;
        }
        if (isNextHeadingShortcut(event)) {
            consumeDocumentSearchShortcut(event);
            this.jumpToLandmark('next');
            return;
        }
        if (isPreviousHeadingShortcut(event)) {
            consumeDocumentSearchShortcut(event);
            this.jumpToLandmark('previous');
            return;
        }
        if (isNextAssetShortcut(event)) {
            consumeDocumentSearchShortcut(event);
            this.jumpToLandmark('next', LANDMARK_FILTER_FIGURE);
            return;
        }
        if (isPreviousAssetShortcut(event)) {
            consumeDocumentSearchShortcut(event);
            this.jumpToLandmark('previous', LANDMARK_FILTER_FIGURE);
            return;
        }
        if (isNextNoteShortcut(event)) {
            consumeDocumentSearchShortcut(event);
            this.jumpToAnnotationLandmark('next');
            return;
        }
        if (isPreviousNoteShortcut(event)) {
            consumeDocumentSearchShortcut(event);
            this.jumpToAnnotationLandmark('previous');
        }
    }

    // Annotation chords are delivered on the window so they work before the
    // reading surface has the caret. A note editor and a text field in this
    // view still keep the key.
    handleAnnotationShortcut(event) {
        if (this.destroyed || event.isComposing) return;
        if (!isNextNoteShortcut(event) && !isPreviousNoteShortcut(event)) {
            return;
        }
        if (!this.isMarkdownTabForeground()) return;
        if (this.isHostedNoteEvent(event)) return;
        const origin = event.composedPath?.()[0] || event.target;
        if (isTextEditingOrigin(origin)
            && (this.mount?.contains?.(origin)
                || this.host?.contains?.(origin))) {
            return;
        }
        this.handleReaderJumpShortcut(event);
    }

    locateAnnotation(annotationID) {
        const entry = orderedAnnotationEntries(this.displayedAnnotationOverlay)
            .find(({ annotation, matched }) => (
                matched
                && String(annotation?.id || '') === String(annotationID || '')
            ));
        if (!entry) return;
        const offset = firstAnnotationOffset(
            entry.annotation,
            this.displayedMarkdownLength
        );
        if (offset === null) return;
        const range = (entry.annotation.ranges || []).find(item => (
            item?.from === offset
        )) || null;
        this.locateMarkdownOffset(offset, range, annotationID);
    }

    jumpToAnnotationLandmark(direction) {
        const notes = this.ensureLandmarkItems()
            .filter(item => item.type === LANDMARK_FILTER_NOTE);
        const target = direction === 'previous'
            ? previousLandmark(notes, this.activeNavigationOffset)
            : nextLandmark(notes, this.activeNavigationOffset);
        if (!target) return;
        this.locateMarkdownOffset(
            target.offset,
            this.annotationRangeAt(target.offset)
        );
    }

    // Center the annotation and flash its range. Line-top scrolling is enough
    // for a heading, but an annotation in the middle of a paragraph has to
    // land in the reading area or the reader cannot tell that it moved.
    locateMarkdownOffset(offset, range = null, annotationID = undefined) {
        const position = Number(offset);
        if (!Number.isFinite(position)) return;
        this.recordNavigationPoint();
        this.syncActiveNavigation(position, annotationID);
        this.editor?.scrollToOffset?.(position, { align: 'center' });
        const end = Number(range?.to);
        if (Number.isFinite(end) && end > position) {
            this.editor?.flashRange?.(position, end);
        }
    }

    annotationRangeAt(offset) {
        const target = Math.trunc(Number(offset));
        if (!Number.isFinite(target)) return null;
        for (const { annotation, matched } of orderedAnnotationEntries(
            this.displayedAnnotationOverlay
        )) {
            if (!matched) continue;
            const start = firstAnnotationOffset(
                annotation,
                this.displayedMarkdownLength
            );
            if (start !== target) continue;
            return (annotation.ranges || []).find(item => item?.from === start)
                || null;
        }
        return null;
    }

    // Jumps that take the reader away from where they are call this first, so
    // "back" returns to the place the jump started from.
    recordNavigationPoint() {
        this.editor?.recordNavigationPoint?.();
    }

    // Merge the outline, figure and note offsets once per document change,
    // not once per keypress. syncOutline/syncNotes reset the cache.
    ensureLandmarkItems() {
        if (!Array.isArray(this.landmarkItems)) {
            this.landmarkItems = mergeLandmarks({
                headings: this.outlineHeadingItems(),
                assets: this.outlineAssetItems(),
                noteOffsets: this.noteNavigationOffsets,
            });
        }
        return this.landmarkItems;
    }

    jumpToLandmark(direction, filterType = null) {
        const items = this.ensureLandmarkItems();
        const filtered = filterType
            ? items.filter(item => item.type === filterType)
            : items;
        const target = direction === 'previous'
            ? previousLandmark(filtered, this.activeNavigationOffset)
            : nextLandmark(filtered, this.activeNavigationOffset);
        if (!target) return;
        this.recordNavigationPoint();
        this.syncActiveNavigation(target.offset);
        this.editor?.scrollToOffset?.(target.offset);
        this.viewportTranslation.moved();
    }

    // The cheat sheet is a passive reference panel: it blocks the landmark
    // keys while open, and every close path hands focus back.
    openShortcutsPanel() {
        if (this.shortcutsPanelOpen) return;
        this.shortcutsPanelOpen = true;
        this.setDocumentActionsOpen(false);
        this.setReaderFontOptionsOpen(false);
        this.setTranslationLanguagesOpen(false);
        this.setGitHubReposOpen(false);
        this.setTypographyOpen(false);
        const panel = this.elements.shortcutsPanel;
        panel.hidden = false;
        this.shortcutsPanelRestoreFocus
            = this.document.activeElement instanceof this.ownerWindow.HTMLElement
                ? this.document.activeElement
                : null;
        this.elements.shortcutsClose?.focus?.();
    }

    closeShortcutsPanel({ restoreFocus = true } = {}) {
        if (!this.shortcutsPanelOpen) return;
        this.shortcutsPanelOpen = false;
        this.elements.shortcutsPanel.hidden = true;
        const restore = this.shortcutsPanelRestoreFocus;
        this.shortcutsPanelRestoreFocus = null;
        if (restoreFocus && restore?.isConnected) restore.focus?.();
    }

    toggleShortcutsPanel(open) {
        if (open) this.openShortcutsPanel();
        else this.closeShortcutsPanel();
    }

    renderShortcutsPanelContent() {
        const panel = this.elements.shortcutsPanel;
        if (!panel) return;
        const groups = readerShortcutGroups({
            isMac: this.ownerWindow?.navigator?.platform
                ?.toLowerCase?.()
                ?.includes?.('mac') === true,
        });
        const body = panel.querySelector('.mktero-shortcuts-groups');
        if (!body) return;
        body.replaceChildren();
        for (const group of groups) {
            const heading = this.createElement(
                'h3',
                { class: 'mktero-shortcuts-group-title' },
                this.t(group.groupKey)
            );
            const list = this.createElement('dl', {
                class: 'mktero-shortcuts-list',
            });
            for (const item of group.items) {
                const term = this.createElement('dt', {});
                term.appendChild(this.createElement(
                    'kbd',
                    { class: 'mktero-shortcut-key' },
                    item.keys
                ));
                const description = this.createElement(
                    'dd',
                    { class: 'mktero-shortcut-label' },
                    this.t(item.labelKey)
                );
                list.appendChild(term);
                list.appendChild(description);
            }
            body.appendChild(heading);
            body.appendChild(list);
        }
    }

    setReadingProgress(progress) {
        const { readingProgress, readingProgressBar } = this.elements || {};
        if (!readingProgress || !readingProgressBar) return;
        if (!Number.isFinite(progress)) {
            readingProgress.hidden = true;
            return;
        }
        const percent = Math.round(Math.min(1, Math.max(0, progress)) * 100);
        readingProgress.hidden = false;
        readingProgressBar.style.width = `${percent}%`;
        readingProgress.setAttribute('aria-valuenow', String(percent));
        readingProgress.setAttribute(
            'aria-valuetext',
            this.t('viewer.readingProgressValue', { percent })
        );
    }

    // Split in two because `render` runs on every model update, including every
    // translation progress delta. The static part is ~105 attribute writes that
    // only a locale change can invalidate; the action labels are the only ones
    // that follow the model.
    syncLocalization() {
        const language = typeof this.localization?.language === 'string'
            ? this.localization.language
            : null;
        if (language === null || language !== this.renderedLocalizationLanguage) {
            this.renderedLocalizationLanguage = language;
            // Action labels are localized too, so a new language has to rewrite
            // them even when the model did not move.
            this.renderedActionLabelSignature = null;
            this.syncStaticLocalization();
            // The cheat sheet rebuilds from the localization, so a language
            // switch re-renders it; an open panel picks the new language live.
            this.renderShortcutsPanelContent();
        }
        this.syncActionLabels();
        // The reader font picker follows the active translation view, not the
        // locale, so it has to be re-synced on every render.
        this.setReaderFont(this.readerFont);
    }

    syncActionLabels() {
        const correctionLabel = this.t(this.model.correctionMode
            ? 'revision.finish'
            : 'revision.start');
        const translationLabelKey = translationActionLabelKey(this.model);
        const translationLabel = this.model.translationStatus === 'loading'
            ? this.t(translationLabelKey, {
                stage: this.t(
                    `ai.translationStage.${this.model.translationStage || 'preparing'}`
                ),
            })
            : this.t(translationLabelKey, {
                count: this.model.translationTotalBlocks - this.model.translationCompletedBlocks,
            });
        const translateButtonLabel = this.model.translationStatus === 'loading'
            ? this.t('ai.cancelDocumentTranslationCompact')
            : translationLabel;
        const signature = [
            correctionLabel,
            translationLabel,
            translateButtonLabel,
        ].join('\u0000');
        if (signature === this.renderedActionLabelSignature) return;
        this.renderedActionLabelSignature = signature;
        this.elements.correctionToggle.setAttribute(
            'aria-label',
            correctionLabel
        );
        this.elements.correctionToggle.setAttribute('title', correctionLabel);
        this.elements.correctionToggleLabel.textContent = correctionLabel;
        this.elements.translateDocument.setAttribute(
            'aria-label',
            translationLabel
        );
        this.elements.translateDocument.setAttribute('title', translationLabel);
        this.elements.translateDocumentLabel.textContent = translateButtonLabel;
    }

    syncStaticLocalization() {
        this.elements.annotationTools.setAttribute('aria-label', this.t('annotation.toolGroup'));
        for (const { button, key } of this.elements.annotationButtons) {
            button.setAttribute('aria-label', this.t(key));
            button.setAttribute('title', this.t(key));
            button.setAttribute('aria-description', this.t('annotation.toolHint'));
        }
        const hint = this.elements.actionStatus.getAttribute('data-tool-hint');
        if (hint) this.elements.actionStatus.textContent = this.t(hint);
        this.host.setAttribute('aria-label', this.t('viewer.label'));
        this.elements.progressHeadingLabel.textContent = this.t('loading.progress');
        this.elements.editorSection.setAttribute(
            'aria-label',
            this.t('viewer.readOnly')
        );
        this.elements.editorActions.setAttribute(
            'aria-label',
            this.t('viewer.toolbar')
        );
        this.elements.documentSearchToggle.setAttribute(
            'aria-label',
            this.t('viewer.find')
        );
        this.elements.documentSearchToggle.setAttribute(
            'title',
            this.t('viewer.find')
        );
        this.elements.sourcePeekLabel.textContent = this.t(
            'viewer.sourcePeekToggle'
        );
        this.elements.typographyToggle.setAttribute(
            'aria-label',
            this.t('viewer.typography')
        );
        this.elements.typographyToggle.setAttribute(
            'title',
            this.t('viewer.typography')
        );
        this.elements.typographyPanel.setAttribute(
            'aria-label',
            this.t('viewer.typography')
        );
        this.elements.readerFontWeightLabel.textContent = this.t('viewer.fontWeight');
        this.elements.readerFontWeightHelp.textContent = this.t('preferences.reader.fontWeightHelp');
        for (const button of this.elements.readerFontWeightGroup.children) {
            const label = this.t(button.getAttribute('data-i18n'));
            button.setAttribute('aria-label', label);
            button.setAttribute('title', label);
        }
        this.elements.readerThemeLabel.textContent = this.t('viewer.readerTheme');
        this.syncTypographySegmentLabels(
            this.elements.readerThemeGroup,
            MARKDOWN_READER_THEME_OPTIONS
        );
        const white = this.elements.readerThemeGroup.querySelector('[data-reader-theme="white"]');
        const description = this.t('viewer.themeWhiteDescription');
        white.setAttribute('aria-label', description);
        white.setAttribute('title', description);
        this.elements.readerLineHeightLabel.textContent = this.t(
            'viewer.lineHeight'
        );
        this.elements.readerWidthLabel.textContent = this.t('viewer.width');
        this.elements.readerAlignmentLabel.textContent = this.t(
            'viewer.alignment'
        );
        this.syncTypographySegmentLabels(
            this.elements.readerLineHeightGroup,
            MARKDOWN_READER_LINE_HEIGHT_OPTIONS
        );
        this.syncTypographySegmentLabels(
            this.elements.readerWidthGroup,
            MARKDOWN_READER_WIDTH_OPTIONS
        );
        this.syncTypographySegmentLabels(
            this.elements.readerAlignmentGroup,
            MARKDOWN_READER_ALIGNMENT_OPTIONS
        );
        this.syncFocusModeControls();
        this.elements.documentSearchPanel.setAttribute(
            'aria-label',
            this.t('viewer.find')
        );
        this.elements.documentSearchInput.setAttribute(
            'aria-label',
            this.t('viewer.find')
        );
        this.elements.documentSearchInput.setAttribute(
            'placeholder',
            this.t('viewer.findPlaceholder')
        );
        this.elements.documentSearchPrevious.setAttribute(
            'aria-label',
            this.t('viewer.findPrevious')
        );
        this.elements.documentSearchPrevious.setAttribute(
            'title',
            this.t('viewer.findPrevious')
        );
        this.elements.documentSearchNext.setAttribute(
            'aria-label',
            this.t('viewer.findNext')
        );
        this.elements.documentSearchNext.setAttribute(
            'title',
            this.t('viewer.findNext')
        );
        this.elements.documentSearchClose.setAttribute(
            'aria-label',
            this.t('viewer.findClose')
        );
        this.elements.documentSearchClose.setAttribute(
            'title',
            this.t('viewer.findClose')
        );
        this.syncNavigationLabels();
        this.elements.readingProgress.setAttribute(
            'aria-label',
            this.t('viewer.readingProgress')
        );
        this.elements.translationProgress.setAttribute('aria-label', this.t('ai.translationProgressLabel'));
        this.elements.actionMenu.setAttribute(
            'aria-label',
            this.t('viewer.documentActions')
        );
        this.elements.exportMenu.setAttribute(
            'aria-label',
            this.t('viewer.exportActions')
        );
        this.elements.actionToggle.setAttribute(
            'aria-label',
            this.t('viewer.documentActionsToggle')
        );
        this.elements.actionToggle.setAttribute(
            'title',
            this.t('viewer.documentActionsToggle')
        );
        this.elements.citationGraphButton.setAttribute(
            'aria-label',
            this.t('viewer.openCitationGraph')
        );
        this.elements.citationGraphButton.setAttribute(
            'title',
            this.t('viewer.openCitationGraph')
        );
        const settingsLabel = this.t('viewer.openSettings');
        this.elements.settingsButton.setAttribute('aria-label', settingsLabel);
        this.elements.settingsButton.setAttribute('title', settingsLabel);
        this.elements.githubReposButton.setAttribute(
            'aria-label',
            this.t('viewer.openGitHubRepositories')
        );
        this.elements.githubReposButton.setAttribute(
            'title',
            this.t('viewer.openGitHubRepositories')
        );
        this.elements.sourcePeek.setAttribute(
            'aria-label',
            this.t('viewer.sourcePeekOpen')
        );
        this.elements.sourcePeek.setAttribute(
            'title',
            this.t('viewer.sourcePeekOpen')
        );
        this.elements.sourceComparisonToggle.setAttribute(
            'aria-label',
            this.t('viewer.sourceComparisonToggle')
        );
        this.elements.sourceComparisonToggle.setAttribute(
            'title',
            this.t('viewer.sourceComparisonToggle')
        );
        this.elements.githubReposMenu.setAttribute(
            'aria-label',
            this.t('viewer.githubRepositories')
        );
        this.elements.mineruOptionsLabel.textContent = this.t('mineruOptions.open');
        this.elements.errorParsingOptions.textContent = this.t('mineruOptions.open');
        this.elements.reparse.setAttribute('aria-label', this.t('viewer.reparse'));
        this.elements.reparse.setAttribute('title', this.t('viewer.reparse'));
        this.elements.saveSnapshot.setAttribute(
            'aria-label',
            this.t('viewer.saveSnapshot')
        );
        this.elements.saveSnapshot.setAttribute(
            'title',
            this.t('viewer.saveSnapshot')
        );
        this.elements.savePDF.setAttribute('aria-label', this.t('viewer.savePDF'));
        this.elements.savePDF.setAttribute('title', this.t('viewer.savePDF'));
        this.elements.savePDFLabel.textContent = this.t('viewer.savePDFShort');
        this.elements.print.setAttribute(
            'aria-label',
            this.t('viewer.print')
        );
        this.elements.print.setAttribute('title', this.t('viewer.print'));
        this.elements.printLabel.textContent = this.t('viewer.printShort');
        this.elements.exportMarkdown.setAttribute(
            'aria-label',
            this.t('viewer.exportMarkdown')
        );
        this.elements.exportMarkdown.setAttribute(
            'title',
            this.t('viewer.exportMarkdown')
        );
        this.elements.reparseLabel.textContent = this.t(
            'viewer.reparseShort'
        );
        this.elements.saveSnapshotLabel.textContent = this.t(
            'viewer.saveSnapshotShort'
        );
        this.elements.exportMarkdownLabel.textContent = this.t(
            'viewer.exportMarkdownShort'
        );
        this.elements.exportObsidian.setAttribute(
            'aria-label',
            this.t('viewer.exportObsidian')
        );
        this.elements.exportObsidian.setAttribute(
            'title',
            this.t('viewer.exportObsidian')
        );
        this.elements.exportObsidianLabel.textContent = this.t(
            'viewer.exportObsidianShort'
        );
        this.elements.exportEpub.setAttribute(
            'aria-label',
            this.t('viewer.exportEpub')
        );
        this.elements.exportEpub.setAttribute(
            'title',
            this.t('viewer.exportEpub')
        );
        this.elements.exportEpubLabel.textContent = this.t(
            'viewer.exportEpubShort'
        );
        for (const button of [
            this.elements.reportProblem,
            this.elements.errorReport,
        ]) {
            button.setAttribute('aria-label', this.t('diagnostics.actionAria'));
            button.setAttribute('title', this.t('diagnostics.actionAria'));
        }
        this.elements.reportProblemLabel.textContent = this.t(
            'diagnostics.action'
        );
        this.elements.errorReport.querySelector('.message-action-label')
            .replaceChildren(this.t('diagnostics.action'));
        this.elements.correctionFinish.textContent = this.t('revision.finish');
        this.elements.translationViewLabel.textContent = this.t(
            'ai.translationViewLabel'
        );
        for (const label of this.elements.translationViewLabels) {
            label.textContent = this.t(label.getAttribute('data-i18n'));
        }
        this.elements.translationLanguageOptions.setAttribute(
            'aria-label',
            this.t('ai.translationLanguages')
        );
        this.elements.previousTranslationFailure.setAttribute(
            'aria-label',
            this.t('ai.previousTranslationFailure')
        );
        this.elements.previousTranslationFailure.setAttribute(
            'title',
            this.t('ai.previousTranslationFailure')
        );
        this.elements.nextTranslationFailure.setAttribute(
            'aria-label',
            this.t('ai.nextTranslationFailure')
        );
        this.elements.nextTranslationFailure.setAttribute(
            'title',
            this.t('ai.nextTranslationFailure')
        );
        this.elements.correctionUndoMessage.textContent = this.t(
            'revision.deletedUndo'
        );
        this.elements.correctionUndoButton.textContent = this.t(
            'revision.undoDelete'
        );
        this.elements.correctionUndoButton.setAttribute(
            'aria-label',
            this.t('revision.undoDeleteLabel')
        );
        this.elements.correctionUndoButton.setAttribute(
            'title',
            this.t('revision.undoDeleteLabel')
        );
        this.elements.restoreCorrections.setAttribute(
            'aria-label',
            this.t('revision.restoreAll')
        );
        this.elements.restoreCorrections.setAttribute(
            'title',
            this.t('revision.restoreAll')
        );
        this.elements.restoreCorrectionsLabel.textContent = this.t(
            'revision.restoreAll'
        );
        this.elements.errorSettings.textContent = this.t('viewer.openSettings');
        this.elements.errorSettings.setAttribute(
            'aria-label',
            this.t('viewer.openSettings')
        );
        this.elements.errorSettings.setAttribute(
            'title',
            this.t('viewer.openSettings')
        );
        this.elements.warningSettings.textContent = this.t('viewer.openSettings');
        this.elements.warningSettings.setAttribute(
            'aria-label',
            this.t('viewer.openSettings')
        );
        this.elements.warningSettings.setAttribute(
            'title',
            this.t('viewer.openSettings')
        );
        this.elements.readerFontSizeLabel.textContent = this.t(
            'viewer.textSize'
        );
        this.elements.readerFontDecrease.setAttribute(
            'aria-label',
            this.t('viewer.textSizeDecrease')
        );
        this.elements.readerFontDecrease.setAttribute(
            'title',
            this.t('viewer.textSizeDecrease')
        );
        this.elements.readerFontIncrease.setAttribute(
            'aria-label',
            this.t('viewer.textSizeIncrease')
        );
        this.elements.readerFontIncrease.setAttribute(
            'title',
            this.t('viewer.textSizeIncrease')
        );
        this.elements.readerFontFamilyLabel.textContent = this.t(
            'viewer.textFont'
        );
        this.elements.readerFontPicker.options.setAttribute(
            'aria-label',
            this.t('viewer.textFont')
        );
        for (const label of this.elements.readerFontPicker.options.querySelectorAll(
            '[data-i18n]'
        )) {
            const key = label.getAttribute('data-i18n');
            if (key) label.textContent = this.t(key);
        }
        this.setReaderFontSize(this.readerFontSize);
        this.setReaderLineHeight(this.readerLineHeight);
        this.setReaderWidth(this.readerWidth);
        this.setReaderAlignment(this.readerAlignment);
        this.syncSourcePeekToggle();
        this.elements.outline.setAttribute('aria-label', this.t('viewer.outline'));
        this.elements.outlineTitleLabel.textContent = this.t(
            'viewer.outlineTitle'
        );
        this.elements.outlineSegments.setAttribute(
            'aria-label',
            this.t('viewer.outlineSections')
        );
        for (const button of this.elements.outlineSegmentButtons) {
            const segment = button.getAttribute('data-outline-segment');
            button.textContent = this.t(
                OUTLINE_SEGMENT_LABEL_KEYS[segment] || 'viewer.outlineHeadings'
            );
        }
        this.renderOutlineList();
        this.syncNoteListLabels();
        this.zoteroNotesPanel?.syncLocalization();
        this.syncSidePanelControlLabels('outline');
        this.syncSidePanelControlLabels('notes');
    }

    cancelAnnotationGesture() {
        this.editor?.cancelAnnotationGesture?.();
    }

    setAnnotationTool(next) {
        if (next === this.annotationTool) return;
        this.cancelAnnotationGesture();
        this.annotationTool = next;
        const { editorHost, annotationButtons, actionStatus } = this.elements;
        if (next) editorHost.dataset.annotationTool = next;
        else editorHost.removeAttribute('data-annotation-tool');
        for (const { button } of annotationButtons) {
            button.setAttribute('aria-pressed', String(button.dataset.annotationToolButton === next));
        }
        if (next && actionStatus.hidden && !this.translatedAnnotationFeedback) {
            this.setDocumentActionStatus('annotation.toolHint', { dismissAfter: true, toolHint: true });
        }
        else if (!next && actionStatus.hasAttribute('data-tool-hint')) {
            this.clearDocumentActionStatus();
        }
    }

    syncAnnotationTools(model) {
        if (this.deferredTranslationView) return;
        const mode = hasAvailableTranslation(model) ? model.translationView || 'original' : 'original';
        const identity = [model.documentID, model.itemID, model.sourceItemID, model.cacheKey, mode];
        const changed = this.annotationToolIdentity
            && !sameIdentityList(this.annotationToolIdentity, identity);
        this.annotationToolIdentity = identity;
        const available = model.status === 'ready' && model.renderMode !== 'html'
            && model.translationView !== 'translated' && !model.correctionMode
            && typeof model.onCreateMarkdownAnnotation === 'function';
        const editing = this.tableCorrectionActive || this.editor?.hasActiveCorrection?.();
        if (!available || changed || editing) this.setAnnotationTool(null);
        this.elements.annotationTools.hidden = !available;
        this.elements.editorActions.classList.toggle('has-annotation-tools', available);
        for (const { button } of this.elements.annotationButtons) {
            button.disabled = !available || Boolean(editing);
        }
    }

    syncDocumentActions(model, loadingView) {
        this.syncAnnotationTools(model);
        const mineruAvailable = typeof model.onParsingOptions === 'function' && model.renderMode !== 'html';
        const reparseAvailable = typeof model.onReparse === 'function';
        const figureRestorationPending = model.figureRestoration?.status === 'pending';
        // Output actions stay visible while figures are being restored, and
        // only become enabled afterwards, so the toolbar does not shift when
        // restoration finishes.
        const saveSupported = typeof model.onSaveSnapshot === 'function'
            && model.renderMode !== 'html';
        const savePDFSupported = typeof model.onSavePDF === 'function'
            && model.renderMode !== 'html';
        const exportSupported = model.status === 'ready'
            && model.renderMode !== 'html'
            && typeof model.onExportMarkdown === 'function';
        const obsidianSupported = model.status === 'ready'
            && model.renderMode !== 'html'
            && typeof model.onExportObsidian === 'function';
        const epubSupported = model.status === 'ready'
            && model.renderMode !== 'html'
            && typeof model.onExportEpub === 'function';
        const printSupported = model.status === 'ready'
            && model.renderMode !== 'html'
            && typeof model.onPrint === 'function';
        const saveAvailable = saveSupported && !figureRestorationPending;
        const savePDFAvailable = savePDFSupported && !figureRestorationPending;
        const exportAvailable = exportSupported && !figureRestorationPending;
        const obsidianAvailable = obsidianSupported
            && !figureRestorationPending;
        const epubAvailable = epubSupported && !figureRestorationPending;
        const printAvailable = printSupported && !figureRestorationPending;
        const exportMenuSupported = saveSupported
            || savePDFSupported
            || exportSupported
            || obsidianSupported
            || epubSupported;
        const outputSupported = exportMenuSupported || printSupported;
        const correctionAvailable = model.status === 'ready'
            && model.renderMode !== 'html'
            && Array.isArray(model.editableBlocks)
            && model.editableBlocks.length > 0
            && typeof model.onSetCorrectionMode === 'function'
            && typeof model.onCommitCorrection === 'function';
        const restoreAvailable = model.status === 'ready'
            && model.renderMode !== 'html'
            && model.hasCorrections
            && typeof model.onRestoreAllCorrections === 'function';
        const translationAvailable = model.status === 'ready'
            && model.renderMode !== 'html'
            && typeof model.onTranslateDocument === 'function';
        const citationGraphAvailable = model.status === 'ready'
            && typeof model.onOpenCitationGraph === 'function';
        const reportAvailable = model.status === 'ready'
            && typeof model.onReportProblem === 'function';
        // The overflow menu holds only what is in it. Translation and the
        // citation graph live on the toolbar itself, and the output actions
        // have their own Save and export button unless the pane is narrow.
        const exportActionsAvailable = outputSupported
            && !this.exportActionsCompact;
        const exportMenuAvailable = exportMenuSupported
            && !this.exportActionsCompact;
        const documentActionsAvailable = reparseAvailable || mineruAvailable
            || (outputSupported && this.exportActionsCompact)
            || correctionAvailable
            || restoreAvailable
            || reportAvailable;
        const readerControlsAvailable = model.status === 'ready'
            || loadingView.preserveContent;
        const sourceComparisonAvailable = readerControlsAvailable
            && typeof model.onRenderSourcePeek === 'function';
        const settingsAvailable = readerControlsAvailable
            && typeof model.onOpenSettings === 'function';
        const toolbarAvailable = documentActionsAvailable
            || exportActionsAvailable
            || readerControlsAvailable
            || translationAvailable
            || citationGraphAvailable;
        const reparsing = loadingView.visible && loadingView.preserveContent;
        const activeElement = this.mount.activeElement;
        const readerControlHadFocus = Boolean(activeElement)
            && this.elements.readerControls.contains(activeElement);
        if (!readerControlsAvailable) {
            this.setReaderFontOptionsOpen(false);
            this.setTypographyOpen(false);
            if (readerControlHadFocus) {
                if (toolbarAvailable && !this.documentActionBusy) {
                    this.elements.actionToggle.focus?.();
                }
                else {
                    activeElement.blur?.();
                }
            }
        }
        this.elements.editorActions.hidden = !toolbarAvailable;
        this.elements.sourceComparisonToggle.hidden = !sourceComparisonAvailable;
        if (!sourceComparisonAvailable && this.sourceComparisonOpen) {
            this.setSourceComparisonOpen(false);
        }
        this.elements.mineruOptions.hidden = !mineruAvailable;
        this.elements.mineruOptions.disabled = !mineruAvailable || model.status !== 'ready'
            || loadingView.visible || figureRestorationPending || model.translationStatus === 'loading'
            || Boolean(this.documentActionBusy);
        this.elements.reparse.hidden = !reparseAvailable;
        this.elements.saveSnapshot.hidden = !saveSupported;
        this.elements.savePDF.hidden = !savePDFSupported;
        this.elements.print.hidden = !printSupported;
        this.elements.exportMarkdown.hidden = !exportSupported;
        this.elements.exportObsidian.hidden = !obsidianSupported;
        this.elements.exportEpub.hidden = !epubSupported;
        this.elements.reportProblem.hidden = !reportAvailable;
        this.elements.reportProblem.disabled = !reportAvailable;
        this.elements.correctionToggle.hidden = !correctionAvailable;
        if (!translationAvailable) {
            this.elements.translationProgress.hidden = true;
        }
        this.elements.restoreCorrections.hidden = !restoreAvailable;
        this.elements.actionToggle.hidden = !documentActionsAvailable;
        this.elements.exportActions.hidden = !exportActionsAvailable;
        this.elements.exportToggle.hidden = !exportMenuAvailable;
        this.elements.citationGraphButton.hidden = !citationGraphAvailable;
        this.elements.citationGraphButton.disabled = !citationGraphAvailable
            || Boolean(this.documentActionBusy);
        this.elements.settingsButton.hidden = !settingsAvailable;
        this.elements.settingsButton.disabled = !settingsAvailable
            || loadingView.visible;
        this.syncGitHubRepositories(model, citationGraphAvailable);
        this.elements.readerResources.hidden = this.elements.githubRepos.hidden
            && this.elements.citationGraphButton.hidden
            && this.elements.settingsButton.hidden;
        this.elements.readerResources.classList.toggle(
            'has-document-actions',
            documentActionsAvailable || exportActionsAvailable
        );
        for (const group of this.elements.actionGroups) {
            group.hidden = [...group.children].every(action => action.hidden);
        }
        this.elements.readerFontSize.hidden = !readerControlsAvailable;
        this.elements.readerFontFamily.hidden = !readerControlsAvailable;
        this.elements.typography.hidden = !readerControlsAvailable;
        this.elements.typographyToggle.hidden = !readerControlsAvailable;
        this.syncNavigationBack();
        this.elements.reparse.disabled = !reparseAvailable
            || loadingView.visible
            || Boolean(this.documentActionBusy);
        this.elements.saveSnapshot.disabled = !saveAvailable
            || loadingView.visible
            || Boolean(this.documentActionBusy);
        this.elements.savePDF.disabled = !savePDFAvailable
            || loadingView.visible
            || Boolean(this.documentActionBusy);
        this.elements.print.disabled = !printAvailable
            || loadingView.visible
            || Boolean(this.documentActionBusy);
        this.elements.exportMarkdown.disabled = !exportAvailable
            || loadingView.visible
            || Boolean(this.documentActionBusy);
        this.elements.exportObsidian.disabled = !obsidianAvailable
            || loadingView.visible
            || Boolean(this.documentActionBusy);
        this.elements.exportEpub.disabled = !epubAvailable
            || loadingView.visible
            || Boolean(this.documentActionBusy);
        const pendingLabel = this.t('viewer.figureRestorationPending');
        for (const [action, labelKey] of [
            [this.elements.saveSnapshot, 'viewer.saveSnapshot'],
            [this.elements.savePDF, 'viewer.savePDF'],
            [this.elements.print, 'viewer.print'],
            [this.elements.exportMarkdown, 'viewer.exportMarkdown'],
            [this.elements.exportObsidian, 'viewer.exportObsidian'],
            [this.elements.exportEpub, 'viewer.exportEpub'],
        ]) {
            action.setAttribute(
                'title',
                figureRestorationPending ? pendingLabel : this.t(labelKey)
            );
        }
        const outputBusy = [
            'saveSnapshot',
            'savePDF',
            'exportMarkdown',
            'exportObsidian',
            'exportEpub',
        ].includes(this.documentActionBusy);
        const outputEnabled = (saveAvailable || savePDFAvailable
            || exportAvailable
            || obsidianAvailable || epubAvailable)
            && !loadingView.visible;
        this.elements.exportToggle.disabled = !outputEnabled
            || Boolean(this.documentActionBusy);
        const exportToggleLabel = figureRestorationPending
            ? pendingLabel
            : this.t('viewer.exportActionsToggle');
        this.elements.exportToggle.setAttribute('title', exportToggleLabel);
        this.elements.exportToggle.setAttribute('aria-label', exportToggleLabel);
        this.elements.exportToggle.setAttribute('aria-busy', String(outputBusy));
        this.elements.exportToggle.classList.toggle('is-busy', outputBusy);
        if (outputBusy) {
            this.elements.exportIdleIcon.setAttribute('hidden', 'hidden');
            this.elements.exportBusyIcon.removeAttribute('hidden');
        }
        else {
            this.elements.exportIdleIcon.removeAttribute('hidden');
            this.elements.exportBusyIcon.setAttribute('hidden', 'hidden');
        }
        this.elements.correctionToggle.disabled = !correctionAvailable
            || loadingView.visible
            || Boolean(this.documentActionBusy);
        this.elements.correctionFinish.disabled = loadingView.visible
            || Boolean(this.documentActionBusy);
        const translationReady = hasAvailableTranslation(model);
        const completeTranslationReady = hasCompleteTranslation(model);
        const following = this.viewportTranslation.enabled;
        const sectionMode = isCurrentDocumentTranslated(model) || this.canFollowReading()
            || Boolean(this.readerSections?.sections.size)
            || (model.translationStatus === 'partial' && Boolean(this.readerSections));
        const fullTooLarge = this.readerSections?.total > MAX_DOCUMENT_TRANSLATION_BLOCKS;
        const hasWaiting = Boolean(model.translationUntranslatedBlockIDs?.length);
        const translating = model.translationStatus === 'loading';
        const partial = model.translationStatus === 'partial'
            || translating && (model.translationFailedBlocks || []).length > 0;
        const outdatedLanguage = outdatedTranslationLanguage(model);
        this.syncTranslatedViewLabel(model, translationReady);
        this.syncTranslationLanguageOptions(model, translationReady, outdatedLanguage);
        this.elements.editorActions.classList.toggle('has-translation-view', translationReady);
        this.elements.translationViewLabel.hidden = !translationReady;
        this.elements.translationView.hidden = !translationReady;
        this.elements.translationFailureNavigation.hidden = !model.translationFailedBlocks?.length;
        const documentActionHidden = fullTooLarge && !translating
            || completeTranslationReady && !partial && !hasWaiting && !model.translationScopeTotal
            || translationReady && !partial && !translating;
        const sectionToggle = this.elements.sectionToggle;
        sectionToggle.hidden = !sectionMode || translating && !following;
        this.elements.translateDocument.hidden = !sectionToggle.hidden || documentActionHidden;
        sectionToggle.classList.toggle('is-following', following);
        sectionToggle.disabled = sectionToggle.hidden || !translationAvailable
            || loadingView.visible || Boolean(this.documentActionBusy);
        const label = this.t(following ? 'ai.followReadingOn' : fullTooLarge ? 'ai.localSections' : 'ai.translationOptions');
        sectionToggle.setAttribute('aria-label', label);
        this.elements.sectionMenu.setAttribute('aria-label', label);
        if (sectionToggle.disabled) this.closeSectionMenu();
        if (this.sectionsDisabled !== sectionToggle.disabled) {
            this.sectionsDisabled = sectionToggle.disabled;
            for (const action of this.elements.outlineList.querySelectorAll('[data-translate-section]')) {
                action.disabled = sectionToggle.disabled;
            }
        }
        this.elements.translateDocument.disabled = !translationAvailable || documentActionHidden
            || loadingView.visible
            || (Boolean(this.documentActionBusy)
                && model.translationStatus !== 'loading');
        const translationViewDisabled = !translationAvailable
            || !translationReady
            || loadingView.visible
            || Boolean(this.documentActionBusy);
        for (const button of this.elements.translationViewButtons) {
            button.disabled = translationViewDisabled;
        }
        if (translationViewDisabled) this.setTranslationLanguagesOpen(false);
        const translationView = translationReady
            ? model.translationView || 'original'
            : 'original';
        for (const button of this.elements.translationViewButtons) {
            const selected = button.getAttribute('data-translation-view')
                === translationView;
            button.setAttribute('aria-checked', String(selected));
            button.setAttribute('tabindex', selected ? '0' : '-1');
        }
        this.elements.translateDocument.setAttribute(
            'aria-busy',
            String(model.translationStatus === 'loading')
        );
        this.elements.translateDocument.classList.toggle(
            'is-translating',
            translating
        );
        this.elements.editorActions.classList.toggle(
            'is-translating',
            translating
        );
        if (translating) {
            this.elements.translationIdleIcon.setAttribute('hidden', 'hidden');
            this.elements.translationLoadingIcon.removeAttribute('hidden');
        }
        else {
            this.elements.translationIdleIcon.removeAttribute('hidden');
            this.elements.translationLoadingIcon.setAttribute('hidden', 'hidden');
        }
        this.syncTranslationStatus(model, {
            translating,
            partial,
            translationReady,
            outdatedLanguage,
        });
        this.elements.translationContext.hidden = this.elements.translationStatus.hidden
            || following && translating;
        this.elements.translationControls.hidden = !translationAvailable
            || (
                this.elements.translationView.hidden
                && this.elements.translationFailureNavigation.hidden
                && (translating || this.elements.translationStatus.hidden)
            );
        this.elements.restoreCorrections.disabled = !restoreAvailable
            || loadingView.visible
            || Boolean(this.documentActionBusy);
        this.elements.actionToggle.disabled = !documentActionsAvailable
            || Boolean(this.documentActionBusy);
        const readerTabIndex = readerControlsAvailable ? '0' : '-1';
        this.elements.readerFontDecrease.setAttribute(
            'tabindex',
            readerTabIndex
        );
        this.elements.readerFontIncrease.setAttribute(
            'tabindex',
            readerTabIndex
        );
        this.elements.readerFontPicker.trigger.setAttribute(
            'tabindex',
            readerTabIndex
        );
        this.elements.reparse.setAttribute('aria-busy', String(reparsing));
        this.elements.reparse.classList.toggle('is-reparsing', reparsing);
        const saving = this.documentActionBusy === 'saveSnapshot';
        this.elements.saveSnapshot.setAttribute('aria-busy', String(saving));
        this.elements.saveSnapshot.classList.toggle('is-saving', saving);
        const savingPDF = this.documentActionBusy === 'savePDF';
        this.elements.savePDF.setAttribute('aria-busy', String(savingPDF));
        this.elements.savePDF.classList.toggle('is-saving', savingPDF);
        const exporting = this.documentActionBusy === 'exportMarkdown';
        this.elements.exportMarkdown.setAttribute(
            'aria-busy',
            String(exporting)
        );
        this.elements.exportMarkdown.classList.toggle(
            'is-exporting',
            exporting
        );
        const exportingObsidian = this.documentActionBusy === 'exportObsidian';
        this.elements.exportObsidian.setAttribute(
            'aria-busy',
            String(exportingObsidian)
        );
        this.elements.exportObsidian.classList.toggle(
            'is-exporting',
            exportingObsidian
        );
        const exportingEpub = this.documentActionBusy === 'exportEpub';
        this.elements.exportEpub.setAttribute(
            'aria-busy',
            String(exportingEpub)
        );
        this.elements.exportEpub.classList.toggle(
            'is-exporting',
            exportingEpub
        );
        const printing = this.documentActionBusy === 'print';
        this.elements.print.setAttribute('aria-busy', String(printing));
        this.elements.print.classList.toggle('is-printing', printing);
        if (printing) {
            this.elements.printIdleIcon.setAttribute('hidden', 'hidden');
            this.elements.printBusyIcon.removeAttribute('hidden');
        }
        else {
            this.elements.printIdleIcon.removeAttribute('hidden');
            this.elements.printBusyIcon.setAttribute('hidden', 'hidden');
        }
        if (!documentActionsAvailable) {
            this.documentActionsOpen = false;
        }
        this.syncDocumentActionMenuState();
        this.syncErrorActions(model);
        this.syncWarningActions(model);
    }

    syncTranslatedViewLabel(model, translationReady) {
        const button = this.translatedViewButton();
        const labelElement = this.elements.translatedViewLabel;
        if (!button || !labelElement) return;
        const languageKey = translationReady
            ? translationLanguageMessageKey(model.translationTargetLanguage)
            : '';
        const language = languageKey ? this.t(languageKey) : '';
        const label = language || this.t('ai.translationView.translated');
        const description = language
            ? this.t('ai.translationView.translatedLanguage', { language })
            : label;
        labelElement.textContent = label;
        button.setAttribute('aria-label', description);
        button.setAttribute('title', description);
    }

    syncTranslationLanguageOptions(model, translationReady, outdatedLanguage) {
        const button = this.translatedViewButton();
        if (!button) return;
        const completeLanguages = new Set(normalizedCachedTranslationLanguages(
            model.translationCachedLanguages
        ));
        if (hasVisibleCompleteTranslation(model)
            && isSupportedAITargetLanguage(model.translationTargetLanguage)) {
            completeLanguages.add(model.translationTargetLanguage);
        }
        const partialLanguages = new Set(normalizedCachedTranslationLanguages(
            model.translationPartialLanguages
        ));
        if (model.translationUntranslatedBlockIDs?.length) partialLanguages.add(model.translationTargetLanguage);
        const translating = model.translationStatus === 'loading' && !this.viewportTranslation.enabled;
        const options = AI_TARGET_LANGUAGES.map(language => ({
            language,
            label: this.t(translationLanguageMessageKey(language)),
            status: translating
                && model.translationRequestedTargetLanguage === language
                ? 'translating'
                : completeLanguages.has(language)
                ? 'complete'
                : partialLanguages.has(language) ? 'partial' : 'missing',
            disabled: translating || this.readerSections?.total > MAX_DOCUMENT_TRANSLATION_BLOCKS
                && !partialLanguages.has(language) && !completeLanguages.has(language),
        }));
        const completeOptions = options.filter(option => (
            completeLanguages.has(option.language)
        ));
        const availableOptions = options.filter(option => (
            !completeLanguages.has(option.language)
        ));
        const groups = [{
            label: this.t('ai.translationLanguages.complete'),
            options: completeOptions,
        }, {
            label: this.t('ai.translationLanguages.available'),
            options: availableOptions,
        }].filter(group => group.options.length);
        const signature = JSON.stringify({ groups, translating, sections: Boolean(this.readerSections) });
        if (signature !== this.translationLanguageSignature) {
            const focused = this.mount.activeElement;
            const optionHadFocus = Boolean(focused)
                && this.elements.translationLanguageOptions.contains(focused);
            this.setTranslationLanguagesOpen(false);
            this.elements.translationLanguageOptions.replaceChildren(
                ...groups.map(group => this.createTranslationLanguageGroup(group)),
                ...(translating ? [this.createTranslationCancelOption()] : [])
            );
            this.translationLanguageSignature = signature;
            if (optionHadFocus) button.focus?.();
        }
        const available = translationReady
            && !(translating && model.translationUntranslatedBlockIDs?.length)
            && (completeOptions.length > 0 || Boolean(outdatedLanguage)
                || Boolean(model.translationUntranslatedBlockIDs?.length))
            && typeof model.onSelectTranslationLanguage === 'function';
        if (available) {
            button.setAttribute('aria-haspopup', 'menu');
            button.setAttribute(
                'aria-controls',
                'mktero-translation-language-options'
            );
            button.setAttribute(
                'aria-expanded',
                String(this.translationLanguagesOpen)
            );
        }
        else {
            this.setTranslationLanguagesOpen(false);
            button.removeAttribute('aria-haspopup');
            button.removeAttribute('aria-controls');
            button.removeAttribute('aria-expanded');
        }
        this.elements.translationLanguageChevron.hidden = !available;
        for (const option of this.translationLanguageOptionButtons()) {
            const selected = option.getAttribute('data-translation-language')
                === model.translationTargetLanguage;
            option.setAttribute('aria-checked', String(selected));
            option.classList.toggle('is-selected', selected);
            option.setAttribute(
                'tabindex',
                this.translationLanguagesOpen && selected ? '0' : '-1'
            );
        }
    }

    createTranslationLanguageGroup({ label, options }) {
        const group = this.createElement('div', {
            class: 'markdown-translation-language-group',
            role: 'group',
            'aria-label': label,
        });
        group.appendChild(this.createElement('span', {
            class: 'markdown-translation-language-group-label',
            'aria-hidden': 'true',
        }, label));
        appendChildren(
            group,
            ...options.map(option => this.createTranslationLanguageOption(option))
        );
        return group;
    }

    createTranslationLanguageOption({
        language,
        label,
        status,
        disabled,
    }) {
        const button = this.createElement('button', {
            class: 'markdown-translation-language-option',
            type: 'button',
            role: 'menuitemradio',
            'aria-checked': 'false',
            'data-translation-language': language,
            'data-translation-status': status,
            tabindex: '-1',
        });
        if (status === 'missing' && this.readerSections) {
            label = this.t('ai.translateDocumentInto', { language: label });
            button.title = label;
            button.classList.add('is-document-request');
        }
        const icon = status === 'complete'
            ? LUCIDE_ICONS.check
            : status === 'translating'
                ? LUCIDE_ICONS.loaderCircle
            : status === 'partial'
                ? LUCIDE_ICONS.refreshCw
                : LUCIDE_ICONS.languages;
        button.disabled = Boolean(disabled);
        appendChildren(
            button,
            createLucideIcon(
                this.document,
                icon,
                {
                    className: 'markdown-translation-language-option-check',
                    size: 14,
                }
            ),
            this.createElement('span', {
                class: 'markdown-translation-language-option-label',
            }, label)
        );
        return button;
    }

    createTranslationCancelOption() {
        const button = this.createElement('button', {
            id: 'mktero-cancel-translation-language',
            class: 'markdown-translation-language-option '
                + 'markdown-translation-language-action '
                + 'markdown-translation-language-cancel',
            type: 'button',
            role: 'menuitem',
            'data-translation-cancel': '',
            tabindex: '-1',
        });
        appendChildren(
            button,
            createLucideIcon(this.document, LUCIDE_ICONS.x, {
                className: 'markdown-translation-language-option-check',
                size: 14,
            }),
            this.createElement('span', {
                class: 'markdown-translation-language-option-label',
            }, this.t('ai.cancelDocumentTranslationCompact'))
        );
        return button;
    }

    syncTranslationStatus(model, {
        translating,
        partial,
        translationReady,
        outdatedLanguage,
    }) {
        const completed = Math.max(
            0,
            Number(model.translationCompletedBlocks) || 0
        );
        const total = Math.max(
            completed,
            Number(model.translationTotalBlocks) || 0
        );
        const failed = (model.translationFailedBlocks || []).length;
        const progress = Math.max(0, Math.min(100, Number(model.translationProgress) || 0));
        let status = '';
        if (translating && model.translationScopeTotal > 0) {
            status = this.t('ai.sectionProgress', {
                completed: model.translationScopeCompleted, total: model.translationScopeTotal,
            });
        }
        else if (translating) {
            const requestedLanguageKey = translationLanguageMessageKey(
                model.translationRequestedTargetLanguage
            );
            const requestedLanguage = requestedLanguageKey
                ? this.t(requestedLanguageKey)
                : '';
            status = requestedLanguage
                ? this.t(translationReady
                    ? 'ai.translationGeneratingLanguage'
                    : 'ai.translationProgressLanguage', {
                    completed,
                    total,
                    progress,
                    language: requestedLanguage,
                })
                : total
                    ? this.t('ai.translationProgress', { completed, total, progress })
                : this.t(
                    `ai.translationStage.${model.translationStage
                        || 'preparing'}`
                );
        }
        else if (partial && failed) {
            status = this.t('ai.translationPartialCompact', { failed });
        }
        else if (!translationReady && this.readerSections?.total > MAX_DOCUMENT_TRANSLATION_BLOCKS) {
            status = this.t(this.canFollowReading() || this.readerSections.sections.size
                ? 'ai.localSections' : 'ai.translationTooLarge');
        }
        if (!translating && outdatedLanguage) {
            const hint = this.t('ai.translationOutdated', {
                language: this.t(translationLanguageMessageKey(outdatedLanguage)),
            });
            status = status ? `${hint} · ${status}` : hint;
            this.elements.translationStatus.setAttribute('title', status);
        }
        else {
            this.elements.translationStatus.removeAttribute('title');
        }
        this.elements.translationStatus.textContent = status;
        this.elements.translationStatus.hidden = !status;
        const { sectionToggle, translateDocument, translationProgress } = this.elements;
        const coverage = translationReady && total ? this.t('ai.documentCoverage', { completed, total }) : '';
        const detail = translating ? status : coverage;
        const label = sectionToggle.getAttribute('aria-label');
        sectionToggle.title = detail ? label + ' · ' + detail : label;
        if (detail) sectionToggle.setAttribute('aria-description', detail);
        else sectionToggle.removeAttribute('aria-description');
        translationProgress.hidden = !translating || this.viewportTranslation.enabled;
        this.elements.translationProgressBar.style.width = !translationProgress.hidden
            ? `${progress}%`
            : '0%';
        if (!translationProgress.hidden) {
            translateDocument.title = translateDocument.getAttribute('aria-label') + ' · ' + status;
            translationProgress.setAttribute('aria-valuetext', status);
            translationProgress.setAttribute('aria-valuenow', String(progress));
            translationProgress.setAttribute('aria-valuemin', '0');
            translationProgress.setAttribute('aria-valuemax', '100');
            translationProgress.removeAttribute('aria-hidden');
        }
        else {
            translationProgress.setAttribute('aria-hidden', 'true');
            translationProgress.removeAttribute('aria-valuenow');
            translationProgress.removeAttribute('aria-valuetext');
        }
        this.elements.previousTranslationFailure.disabled = !partial
            || !translationReady;
        this.elements.nextTranslationFailure.disabled = !partial
            || !translationReady;
        this.syncTranslationFailurePosition();
    }

    syncTranslationFailurePosition() {
        const failures = visibleTranslationFailureRanges(this.model);
        if (!failures.length) {
            this.activeTranslationFailureID = null;
            this.elements.translationFailurePosition.textContent = '';
            this.elements.translationFailurePosition.removeAttribute('aria-label');
            return;
        }
        let index = failures.findIndex(failure => failure.id
            === this.activeTranslationFailureID);
        if (index < 0) {
            index = failures.findLastIndex(failure => (
                failure.from <= this.activeNavigationOffset
            ));
            if (index < 0) index = 0;
            this.activeTranslationFailureID = failures[index].id;
        }
        const current = index + 1;
        const total = failures.length;
        this.elements.translationFailurePosition.textContent = `${current}/${total}`;
        this.elements.translationFailurePosition.setAttribute(
            'aria-label',
            this.t('ai.translationFailurePosition', { current, total })
        );
    }

    syncErrorActions(model) {
        const retryLabel = this.t(model.errorAction === 'local-import'
            ? 'importLLM.reparse'
            : 'viewer.retryConversion');
        this.elements.errorRetry.setAttribute('aria-label', retryLabel);
        this.elements.errorRetry.setAttribute('title', retryLabel);
        this.elements.errorRetry.querySelector('.message-action-label')
            .textContent = retryLabel;
        const errorVisible = model.status === 'error';
        const retryAvailable = errorVisible
            && typeof model.onReparse === 'function';
        const settingsAvailable = errorVisible
            && model.errorAction === 'open-settings'
            && typeof model.onOpenSettings === 'function';
        const reportAvailable = errorVisible
            && typeof model.onReportProblem === 'function';
        this.elements.errorParsingOptions.hidden = !errorVisible || typeof model.onParsingOptions !== 'function';
        this.elements.errorParsingOptions.disabled = Boolean(this.documentActionBusy);
        this.elements.errorRetry.hidden = !retryAvailable;
        this.elements.errorSettings.hidden = !settingsAvailable;
        this.elements.errorReport.hidden = !reportAvailable;
        this.elements.errorReport.disabled = !reportAvailable;
        this.elements.errorRetry.disabled = !retryAvailable
            || Boolean(this.documentActionBusy);
        this.elements.errorSettings.disabled = !settingsAvailable
            || Boolean(this.documentActionBusy);
    }

    syncWarningActions(model) {
        const settingsAvailable = model.status === 'ready'
            && model.warningAction === 'open-settings'
            && typeof model.onOpenSettings === 'function';
        this.elements.warningSettings.hidden = !settingsAvailable;
        this.elements.warningSettings.disabled = !settingsAvailable
            || Boolean(this.documentActionBusy);
    }

    syncWarningToast(warnings, { persistent = false } = {}) {
        const message = Array.isArray(warnings)
            ? warnings.filter(Boolean).join(' ')
            : '';
        if (!message) {
            this.clearWarningToast();
            return;
        }
        const signature = `${persistent ? 'persistent' : 'transient'}:${message}`;
        if (signature === this.warningToastSignature) return;

        this.clearWarningToast();
        this.warningToastSignature = signature;
        this.elements.warningMessage.textContent = message;
        this.elements.warning.hidden = false;
        if (persistent) return;
        if (typeof this.ownerWindow.setTimeout !== 'function') return;
        this.warningToastTimer = this.ownerWindow.setTimeout(() => {
            if (this.warningToastSignature !== signature) return;
            this.warningToastTimer = null;
            this.elements.warning.hidden = true;
        }, WARNING_TOAST_TIMEOUT_MS);
    }

    syncReparseAction(model, loadingView) {
        this.syncDocumentActions(model, loadingView);
    }

    syncCorrectionBanner(model, loadingView) {
        const visible = !loadingView.visible
            && model.status === 'ready'
            && model.renderMode !== 'html'
            && model.correctionMode;
        this.elements.correctionBanner.hidden = !visible;
        this.elements.editorSection.setAttribute(
            'aria-label',
            this.t(model.correctionMode ? 'revision.start' : 'viewer.readOnly')
        );
        if (!visible) {
            this.elements.correctionBannerMessage.textContent = '';
            return;
        }
        this.elements.correctionBannerMessage.textContent = this.t(
            'revision.bannerActive',
            { count: model.correctionCount || 0 }
        );
    }

    // The overflow menu and the Save and export menu are one popover slot:
    // opening or closing either one closes the other, so every existing
    // caller that closes the document actions also closes the export menu.
    setDocumentActionsOpen(open) {
        this.documentActionsOpen = Boolean(open);
        this.exportActionsOpen = false;
        this.syncDocumentActionMenuState();
        if (this.documentActionsOpen) {
            this.setTypographyOpen(false);
            this.setGitHubReposOpen(false);
        }
    }

    setExportActionsOpen(open) {
        const toggle = this.elements.exportToggle;
        this.exportActionsOpen = Boolean(open)
            && !toggle.hidden
            && !toggle.disabled;
        if (this.exportActionsOpen) {
            this.documentActionsOpen = false;
            this.setReaderFontOptionsOpen(false);
            this.setTranslationLanguagesOpen(false);
            this.setTypographyOpen(false);
            this.setGitHubReposOpen(false);
        }
        this.syncDocumentActionMenuState();
    }

    // At or below this reading-pane width the Save and export button folds
    // into the document actions menu (see MARKDOWN_TOOLBAR_EXPORT_FOLD_WIDTH).
    syncExportPlacement(width) {
        if (this.destroyed || !Number.isFinite(width) || width <= 0) return;
        const compact = width <= MARKDOWN_TOOLBAR_EXPORT_FOLD_WIDTH;
        if (compact === this.exportActionsCompact) return;
        this.exportActionsCompact = compact;
        const focused = this.mount.activeElement;
        const menuActions = [
            this.elements.saveSnapshot,
            this.elements.savePDF,
            this.elements.exportMarkdown,
            this.elements.exportObsidian,
            this.elements.exportEpub,
        ];
        const outputActions = [this.elements.print, ...menuActions];
        if (compact) {
            appendChildren(
                this.elements.outputActionGroup,
                ...outputActions
            );
        }
        else {
            appendChildren(this.elements.exportMenu, ...menuActions);
            this.elements.exportActions.insertBefore(
                this.elements.print,
                this.elements.exportToggle
            );
        }
        // The open menu no longer holds what it showed; close both.
        this.documentActionsOpen = false;
        this.exportActionsOpen = false;
        if (this.model) {
            this.syncDocumentActions(
                this.model,
                createLoadingPresentation(this.model, this.t)
            );
        }
        if (outputActions.includes(focused)) {
            const nextFocus = compact
                ? this.elements.actionToggle
                : focused === this.elements.print
                    ? this.elements.print
                    : this.elements.exportToggle;
            nextFocus.focus?.();
        }
    }

    syncGitHubRepositories(model, citationGraphAvailable) {
        const repositories = model.status === 'ready'
            ? findGitHubRepositories(model.markdown)
            : [];
        this.githubRepositories = repositories;
        const available = repositories.length > 0;
        const multiple = repositories.length > 1;
        this.elements.githubRepos.hidden = !available;
        this.elements.githubReposButton.hidden = !available;
        this.elements.githubReposButton.setAttribute(
            'aria-haspopup',
            multiple ? 'true' : 'false'
        );
        if (!available || !multiple) this.setGitHubReposOpen(false);
        if (this.githubReposOpen) this.renderGitHubReposMenu();
    }

    openGitHubRepositories() {
        if (this.githubRepositories.length === 1) {
            this.setGitHubReposOpen(false);
            const href = safeMarkdownLinkURL(this.githubRepositories[0].href);
            if (href) this.openLink(href);
            return;
        }
        this.setDocumentActionsOpen(false);
        this.setGitHubReposOpen(!this.githubReposOpen);
    }

    setGitHubReposOpen(open) {
        const available = !this.elements.githubReposButton.hidden
            && this.githubRepositories.length > 1;
        this.githubReposOpen = Boolean(open) && available;
        this.elements.githubReposButton.setAttribute(
            'aria-expanded',
            String(this.githubReposOpen)
        );
        this.elements.githubReposMenu.hidden = !this.githubReposOpen;
        if (this.githubReposOpen) {
            this.setReaderFontOptionsOpen(false);
            this.setTranslationLanguagesOpen(false);
            this.setTypographyOpen(false);
            this.renderGitHubReposMenu();
        }
    }

    renderGitHubReposMenu() {
        const menu = this.elements.githubReposMenu;
        while (menu.firstChild) menu.removeChild(menu.firstChild);
        for (const repository of this.githubRepositories) {
            const item = this.createElement('button', {
                class: 'markdown-github-repos-item',
                type: 'button',
                role: 'menuitem',
                'data-github-href': repository.href,
                'aria-label': this.t('link.githubRepository', {
                    label: repository.label,
                }),
            }, repository.label);
            menu.appendChild(item);
        }
    }

    syncDocumentActionMenuState() {
        if (this.elements.actionToggle.hidden) this.documentActionsOpen = false;
        if (this.elements.exportToggle.hidden
            || this.elements.exportToggle.disabled) {
            this.exportActionsOpen = false;
        }
        const documentVisible = this.documentActionsOpen;
        const exportVisible = this.exportActionsOpen;
        this.elements.actionToggle.setAttribute(
            'aria-expanded',
            String(documentVisible)
        );
        this.elements.actionMenu.setAttribute(
            'aria-hidden',
            String(!documentVisible)
        );
        this.elements.exportToggle.setAttribute(
            'aria-expanded',
            String(exportVisible)
        );
        this.elements.exportMenu.setAttribute(
            'aria-hidden',
            String(!exportVisible)
        );
        // An action is reachable by Tab only while the menu holding it is
        // open; the output actions can sit in either menu.
        for (const action of [
            this.elements.mineruOptions,
            this.elements.reparse,
            this.elements.saveSnapshot,
            this.elements.print,
            this.elements.exportMarkdown,
            this.elements.exportObsidian,
            this.elements.exportEpub,
            this.elements.reportProblem,
            this.elements.correctionToggle,
            this.elements.restoreCorrections,
        ]) {
            const open = this.elements.exportMenu.contains(action)
                ? exportVisible
                : this.elements.actionMenu.contains(action)
                    ? documentVisible
                    : true;
            action.setAttribute('tabindex', open ? '0' : '-1');
        }
        this.elements.editorActions.classList.toggle('is-open', documentVisible);
        this.elements.exportActions.classList.toggle('is-open', exportVisible);
    }

    syncSidePanelControlLabels(name) {
        const panel = this.sidePanels[name];
        const { resizer, toggle } = this.sidePanelElements(name);
        const resizeLabel = this.t(panel.visible
            ? panel.resizeLabelKey
            : panel.expandLabelKey);
        resizer.setAttribute('aria-label', resizeLabel);
        resizer.setAttribute('title', resizeLabel);
        const toggleLabel = this.t(panel.visible
            ? panel.collapseLabelKey
            : panel.expandLabelKey);
        toggle.setAttribute('aria-label', toggleLabel);
        toggle.setAttribute('title', toggleLabel);
    }

    startSidePanelResize(name, event) {
        const panel = this.sidePanels[name];
        if (event.button !== 0
            || !panel.visible
            || this.elements.workspace.hidden) {
            return;
        }
        panel.resize = {
            pointerStartX: event.clientX,
            pointerStartY: Number.isFinite(event.clientY)
                ? event.clientY
                : null,
            widthAtStart: panel.width,
            active: false,
        };
    }

    resizeSidePanel(name, event) {
        const panel = this.sidePanels[name];
        if (!panel.resize || !Number.isFinite(event.clientX)) return;
        if (Number.isFinite(event.buttons) && event.buttons !== 1) {
            this.cancelSidePanelResize(name);
            return;
        }
        if (panel.resize.pointerStartY !== null
            && !Number.isFinite(event.clientY)) {
            this.cancelSidePanelResize(name);
            return;
        }
        const deltaX = event.clientX - panel.resize.pointerStartX;
        const deltaY = panel.resize.pointerStartY === null
            || !Number.isFinite(event.clientY)
            ? 0
            : event.clientY - panel.resize.pointerStartY;
        const horizontalDistance = Math.abs(deltaX);
        const verticalDistance = Math.abs(deltaY);
        if (!panel.resize.active) {
            // The first move after a press is a pixel or two of jitter in any
            // direction. Wait for a deliberate move before judging it.
            if (Math.max(horizontalDistance, verticalDistance)
                < SIDE_PANEL_RESIZE_ACTIVATION_DISTANCE) {
                return;
            }
            if (panel.resize.pointerStartY !== null
                && horizontalDistance <= verticalDistance) {
                this.finishSidePanelResize(name);
                return;
            }
            panel.resize.active = true;
            event.preventDefault();
            this.elements.workspace.classList.add(panel.resizeClass);
        }
        else if (panel.resize.pointerStartY !== null
            && verticalDistance > SIDE_PANEL_RESIZE_VERTICAL_CANCEL_DISTANCE
            && verticalDistance
                > horizontalDistance * SIDE_PANEL_RESIZE_VERTICAL_CANCEL_RATIO) {
            this.setSidePanelWidth(name, panel.resize.widthAtStart);
            this.finishSidePanelResize(name);
            return;
        }
        this.setSidePanelWidth(
            name,
            panel.resize.widthAtStart
                + panel.resizeDirection
                * (event.clientX - panel.resize.pointerStartX)
        );
    }

    finishSidePanelResize(name) {
        const panel = this.sidePanels[name];
        if (!panel.resize) return;
        const resized = panel.resize.active
            && panel.width !== panel.resize.widthAtStart;
        panel.resize = null;
        this.elements.workspace.classList.remove(panel.resizeClass);
        if (resized) this.reportPanelLayout({ [name]: { width: panel.width } });
    }

    cancelSidePanelResize(name, { keepActive = false } = {}) {
        const panel = this.sidePanels[name];
        if (keepActive && panel.resize?.active) return;
        if (panel.resize?.active) {
            this.setSidePanelWidth(name, panel.resize.widthAtStart);
        }
        this.finishSidePanelResize(name);
    }

    setSidePanelWidth(name, width) {
        const panel = this.sidePanels[name];
        const { element, resizer } = this.sidePanelElements(name);
        const nextWidth = Math.min(
            panel.maxWidth,
            Math.max(panel.minWidth, Math.round(width))
        );
        panel.width = nextWidth;
        element.style.setProperty(
            panel.widthProperty,
            `${nextWidth}px`
        );
        resizer.setAttribute('aria-valuenow', String(nextWidth));
    }

    // `source` distinguishes explicit choices from temporary layout changes.
    // Only a reader action is remembered for the next tab.
    setSidePanelVisibility(name, visible, { source = 'user' } = {}) {
        if (this.destroyed) return false;
        const panel = this.sidePanels[name];
        const next = Boolean(visible);
        if (name === 'notes' && source === 'user' && next && this.nativeSidebarOpen) {
            if (!this.requestNativeSidebarChange({ open: false })) return false;
            this.nativeSidebarOpen = false;
        }
        this.finishSidePanelResize(name);
        if (source === 'user') {
            const responsive = this.responsivePanels[name];
            responsive.autoCollapsed = false;
            const breakpoint = RESPONSIVE_SIDE_PANEL_BREAKPOINTS[name];
            const containerWidth = this.responsiveSidePanelWidth();
            responsive.userOverride = Number.isFinite(breakpoint)
                && containerWidth <= breakpoint;
        }
        if (name === 'notes' && ['user', 'restore'].includes(source)) {
            this.notesSidebarWanted = next;
        }
        if (source === 'user' && next && this.focusMode) {
            this.setFocusMode(false);
        }
        panel.visible = name === 'notes'
            ? this.notesSidebarWanted && !this.nativeSidebarOpen && !this.focusMode
                && !this.responsivePanels.notes.autoCollapsed
            : next;
        this.renderSidePanelVisibility(name);
        if (source === 'user') {
            this.reportPanelLayout({ [name]: { visible: next } });
        }
        return true;
    }

    renderSidePanelVisibility(name) {
        const panel = this.sidePanels[name];
        const { element, resizer, toggle } = this.sidePanelElements(name);
        const visible = panel.visible;
        const available = name !== 'notes' || this.notesColumnAvailable;
        element.hidden = !visible || !available;
        const edge = this.elements[`${name}Edge`];
        if (edge) edge.hidden = !available;
        resizer.classList.toggle(
            panel.collapsedClass,
            !visible
        );
        toggle.replaceChildren(this.createSidePanelIcon(
            visible ? panel.collapseIcon : panel.expandIcon
        ));
        toggle.setAttribute('aria-expanded', String(visible));
        this.syncSidePanelControlLabels(name);
    }

    reportPanelLayout(changes) {
        if (!this.onPanelLayoutChange || this.destroyed) return;
        try {
            this.onPanelLayoutChange(changes);
        }
        catch (error) {
            this.zotero?.logError?.(error);
        }
    }

    syncResponsiveSidePanels(measuredWidth = null) {
        if (this.destroyed || this.focusMode) return;
        const containerWidth = this.responsiveSidePanelWidth(measuredWidth);
        if (!Number.isFinite(containerWidth)) return;

        for (const name of Object.keys(RESPONSIVE_SIDE_PANEL_BREAKPOINTS)) {
            const panel = this.sidePanels[name];
            const responsive = this.responsivePanels[name];
            const shouldCollapse = containerWidth
                <= RESPONSIVE_SIDE_PANEL_BREAKPOINTS[name];
            if (!shouldCollapse) {
                const restorePanel = responsive.autoCollapsed
                    && !panel.visible;
                responsive.autoCollapsed = false;
                responsive.userOverride = false;
                if (restorePanel) {
                    this.setSidePanelVisibility(name, true, {
                        source: 'responsive',
                    });
                }
                continue;
            }
            if (responsive.userOverride || responsive.autoCollapsed) continue;
            const wanted = name === 'notes' ? this.notesSidebarWanted : panel.visible;
            if (!wanted) continue;
            responsive.autoCollapsed = true;
            this.setSidePanelVisibility(name, false, {
                source: 'responsive',
            });
        }
    }

    responsiveSidePanelWidth(measuredWidth = null) {
        const candidates = [
            measuredWidth,
            this.host.getBoundingClientRect?.()?.width,
            this.host.clientWidth,
            this.elements.workspace.getBoundingClientRect?.()?.width,
            this.elements.workspace.clientWidth,
            this.ownerWindow.innerWidth,
        ];
        return candidates
            .map(value => Number(value))
            .find(value => Number.isFinite(value) && value > 0);
    }

    handleSidePanelResizeKey(name, event) {
        const panel = this.sidePanels[name];
        if (['Enter', ' '].includes(event.key)) {
            event.preventDefault();
            this.setSidePanelVisibility(name, !panel.visible, {
                source: 'user',
            });
            return;
        }
        if (!panel.visible) return;
        const widths = {
            ArrowLeft: panel.width
                - panel.resizeDirection * SIDE_PANEL_KEYBOARD_STEP,
            ArrowRight: panel.width
                + panel.resizeDirection * SIDE_PANEL_KEYBOARD_STEP,
            Home: panel.minWidth,
            End: panel.maxWidth,
        };
        if (!(event.key in widths)) return;
        event.preventDefault();
        this.setSidePanelWidth(name, widths[event.key]);
        this.reportPanelLayout({ [name]: { width: panel.width } });
    }

    sidePanelElements(name) {
        const panel = this.sidePanels[name];
        return {
            element: this.elements[panel.elementKey],
            resizer: this.elements[panel.resizerKey],
            toggle: this.elements[panel.toggleKey],
        };
    }

    createSidePanelIcon(icon) {
        return createLucideIcon(this.document, icon, {
            className: 'markdown-side-panel-toggle-icon',
            size: 18,
        });
    }

    syncOutline(
        markdown,
        sourceRanges = null,
        chromeRanges = NO_OUTLINE_RANGES,
        figureViews = null,
        headings = NO_OUTLINE_RANGES
    ) {
        const nextMarkdown = String(markdown || '');
        const nextChromeRanges = Array.isArray(chromeRanges)
            ? chromeRanges
            : NO_OUTLINE_RANGES;
        // The outline is derived purely from these inputs. A republished
        // document that moves none of them must not rebuild the list, which
        // costs a full heading extraction plus one list item per heading.
        const unchanged = this.outlineListRendered
            && this.outlineMarkdown === nextMarkdown
            && this.outlineSourceRanges === sourceRanges
            && this.outlineChromeRanges === nextChromeRanges
            && this.outlineFigureViews === figureViews
            && this.outlineHeadings === headings;
        this.outlineMarkdown = nextMarkdown;
        this.outlineSourceRanges = sourceRanges;
        this.outlineChromeRanges = nextChromeRanges;
        this.outlineFigureViews = figureViews;
        this.outlineHeadings = headings;
        if (!unchanged) this.landmarkItems = null;
        if (unchanged) return;
        this.renderOutlineList();
    }

    setOutlineSegment(segment) {
        if (!OUTLINE_SEGMENTS.includes(segment)) return;
        if (this.outlineSegment === segment) return;
        this.outlineSegment = segment;
        this.syncOutlineSegmentButtons();
        if (segment !== OUTLINE_SEGMENT_ANNOTATIONS) this.renderOutlineList();
        this.reportPanelLayout({ outlineSegment: segment });
    }

    syncOutlineSegmentButtons() {
        const selectedID = `mktero-outline-segment-${this.outlineSegment}`;
        for (const button of this.elements.outlineSegmentButtons) {
            const selected = button.getAttribute('data-outline-segment')
                === this.outlineSegment;
            button.setAttribute('aria-selected', selected ? 'true' : 'false');
        }
        const annotations = this.outlineSegment === OUTLINE_SEGMENT_ANNOTATIONS;
        this.elements.outlineList.hidden = annotations;
        this.elements.annotationsPanel.hidden = !annotations;
        if (!annotations) {
            this.elements.outlineList.setAttribute('aria-labelledby', selectedID);
        }
    }

    renderOutlineList() {
        this.outlineListRendered = true;
        const list = this.elements.outlineList;
        list.replaceChildren();
        const items = this.outlineSegment === OUTLINE_SEGMENT_FIGURES
            ? this.outlineAssetItems()
            : this.outlineHeadingItems();
        if (!items.length) {
            list.appendChild(this.createElement(
                'li',
                { class: 'markdown-outline-empty' },
                this.outlineEmptyMessage()
            ));
            this.syncActiveNavigation(this.activeNavigationOffset);
            return;
        }
        for (const item of items) {
            const button = this.createOutlineItemButton(item);
            const listItem = this.createElement('li', {
                class: 'markdown-outline-item',
            });
            listItem.appendChild(button);
            const section = this.readerSections?.sections.get(item.sourceOffset);
            if (section) {
                const done = section.completed === section.total;
                const label = sectionActionLabel(section, this.t);
                const action = this.createElement('button', {
                    type: 'button', class: 'markdown-section-translate',
                    'data-translate-section': String(section.from),
                    'data-state': done ? 'complete' : section.completed ? 'partial' : 'idle',
                    'aria-label': label, title: label,
                    ...(done ? { 'aria-haspopup': 'menu', 'aria-expanded': 'false',
                        'aria-controls': 'mktero-section-menu' } : {}),
                });
                action.textContent = done ? this.t('ai.sectionDone')
                    : section.completed ? this.t('ai.sectionContinue')
                    : this.t(section.fullDocument ? 'ai.translateDocument' : 'ai.sectionAction');
                action.disabled = this.elements.sectionToggle.disabled;
                listItem.classList.add('has-section-action');
                listItem.appendChild(action);
            }
            list.appendChild(listItem);
        }
        this.syncActiveNavigation(this.activeNavigationOffset);
    }

    outlineEmptyMessage() {
        return this.outlineSegment === OUTLINE_SEGMENT_FIGURES
            ? this.t('viewer.outlineFiguresEmpty')
            : this.t('viewer.outlineEmpty');
    }

    outlineHeadingItems() {
        return this.outlineHeadings.map(heading => ({
            text: heading.text,
            sourceOffset: heading.sourceOffset ?? heading.offset,
            offset: mapSourceOffsetToComparison(
                heading.offset,
                this.outlineSourceRanges
            ),
            level: heading.level,
        }));
    }

    outlineAssetItems() {
        return computeMarkdownAssetOutline(
            this.analysisCache,
            this.outlineMarkdown,
            {
                chromeRanges: this.outlineChromeRanges,
                figureViews: this.outlineFigureViews,
            }
        ).map(asset => ({
            text: asset.text,
            offset: mapSourceOffsetToComparison(
                asset.offset,
                this.outlineSourceRanges
            ),
            type: asset.type,
            sourceId: asset.sourceId,
            imageSource: asset.imageSource || '',
            tablePreviewSource: asset.tablePreviewSource || '',
        }));
    }

    createOutlineItemButton(item) {
        const button = this.createElement(
            'button',
            this.outlineItemAttributes(item)
        );
        if (!item.type) {
            appendInlineMathText(button, item.text);
            button.setAttribute('title', renderedPlainText(button));
            return button;
        }
        const tableThumb = this.createOutlineTableThumb(item);
        if (tableThumb) button.appendChild(tableThumb);
        const thumbURL = this.outlineThumbURL(item);
        if (thumbURL) {
            button.appendChild(this.createElement('img', {
                class: 'markdown-outline-thumb',
                src: thumbURL,
                alt: '',
                draggable: 'false',
            }));
        }
        const caption = this.createElement('span', { class: 'markdown-outline-caption' });
        appendInlineMathText(caption, item.text);
        button.appendChild(caption);
        button.setAttribute('title', renderedPlainText(caption));
        return button;
    }

    createOutlineTableThumb(item) {
        if (item.type !== 'table' || !item.tablePreviewSource) return null;
        const thumb = this.createElement('div', {
            class: 'markdown-outline-thumb markdown-outline-table-thumb',
        });
        appendRenderedMarkdown(
            thumb,
            item.tablePreviewSource,
            source => this.resolveImageURL(source),
            false,
            this.t
        );
        return thumb;
    }

    outlineThumbURL(item) {
        if (item.type !== 'figure' || !item.imageSource) return null;
        return this.resolveImageURL(item.imageSource);
    }

    outlineItemAttributes(item) {
        const attributes = {
            class: 'markdown-outline-link',
            type: 'button',
            'data-offset': String(item.offset),
            title: item.text,
        };
        if (item.level) {
            attributes['data-level'] = String(item.level);
            attributes.style = `--outline-indent: ${(item.level - 1) * 12}px;`;
        }
        if (item.type) {
            attributes['data-asset-type'] = item.type;
        }
        return attributes;
    }

    onNoteSearchInput() {
        const query = this.elements.notesSearchInput.value;
        if (query === this.noteListFilter.query) return;
        this.noteListFilter = { ...this.noteListFilter, query };
        this.syncNotesFromModel();
    }

    toggleNoteColor(color) {
        const value = String(color || '').toLowerCase();
        const selected = new Set(this.noteListFilter.colors);
        if (selected.has(value)) selected.delete(value);
        else selected.add(value);
        this.noteListFilter = {
            ...this.noteListFilter,
            colors: [...selected],
        };
        this.syncNotesFromModel();
    }

    syncNotesFromModel() {
        this.syncNotes(
            this.displayedAnnotationOverlay,
            this.displayedMarkdownLength
        );
    }

    syncNoteListLabels() {
        this.elements.annotationsPanel.setAttribute(
            'aria-label',
            this.t('viewer.annotations')
        );
        const fromAnnotations = this.t('notes.fromAnnotations');
        this.elements.annotationsNoteButton.setAttribute(
            'aria-label',
            fromAnnotations
        );
        this.elements.annotationsNoteButton.setAttribute('title', fromAnnotations);
        this.elements.notesSearchInput.setAttribute(
            'aria-label',
            this.t('viewer.notesSearch')
        );
        this.elements.notesSearchInput.placeholder = this.t(
            'viewer.notesSearchPlaceholder'
        );
        const empty = this.elements.notesList.querySelector(
            '.markdown-notes-empty'
        );
        if (empty) {
            empty.textContent = this.t(
                empty.getAttribute('data-notes-empty') === 'filtered'
                    ? 'viewer.notesNoMatches'
                    : 'viewer.notesEmpty'
            );
        }
    }

    syncNotes(annotationOverlay, markdownLength) {
        this.displayedAnnotationOverlay = annotationOverlay;
        this.displayedMarkdownLength = markdownLength;
        const itemID = this.model?.itemID;
        if (itemID !== this.noteListItemID) {
            this.noteListItemID = itemID;
            this.activeAnnotationID = null;
            this.noteListFilter = createEmptyNoteListFilter();
            this.noteSearchComposing = false;
        }
        const ordered = orderedAnnotationEntries(annotationOverlay);
        this.noteNavigationOffsets = ordered.flatMap(({ annotation, matched }) => {
            if (!matched) return [];
            const offset = firstAnnotationOffset(annotation, markdownLength);
            return offset === null ? [] : [offset];
        });
        this.landmarkItems = null;
        const filtered = filterNoteList(ordered, this.noteListFilter);
        this.noteListFilter = reconcileNoteListFilter(
            this.noteListFilter,
            filtered
        );
        const view = filterNoteList(ordered, this.noteListFilter);
        this.renderNoteListChrome(view);
        const list = this.elements.notesList;
        list.replaceChildren();
        // The overlay's ranges are in the displayed document's coordinates:
        // the bilingual view maps them into the comparison Markdown.
        const markdown = this.renderedMarkdown || '';
        if (!view.totalCount) {
            list.appendChild(this.createNotesEmpty('none'));
        }
        else if (!view.entries.length) {
            list.appendChild(this.createNotesEmpty('filtered'));
        }
        else {
            for (const { annotation, matched } of view.entries) {
                list.appendChild(this.createNoteItem(
                    annotation,
                    matched,
                    markdownLength,
                    markdown
                ));
            }
        }
        this.syncActiveNavigation(this.activeNavigationOffset);
        this.editor?.refreshAnnotationAnchor?.();
    }

    createNotesEmpty(reason) {
        return this.createElement(
            'li',
            {
                class: 'markdown-notes-empty',
                'data-notes-empty': reason,
            },
            this.t(reason === 'filtered'
                ? 'viewer.notesNoMatches'
                : 'viewer.notesEmpty')
        );
    }

    renderNoteListChrome(view) {
        const showSearch = view.showSearch;
        this.elements.notesCount.hidden = view.totalCount === 0;
        this.elements.notesCount.textContent = view.totalCount === 0
            ? ''
            : this.t(
                view.filterActive
                    ? 'viewer.notesCountFiltered'
                    : 'viewer.notesCount',
                {
                    count: view.totalCount,
                    shown: view.shownCount,
                    total: view.totalCount,
                }
            );
        this.elements.notesSearch.hidden = !showSearch;
        this.elements.annotationsToolbar.hidden = view.totalCount === 0
            && !this.zoteroNotesPanel?.canCreateFromAnnotations;
        const input = this.elements.notesSearchInput;
        const query = this.noteListFilter.query;
        if (!this.noteSearchComposing
            && input.value !== query
            && (query === '' || this.document.activeElement !== input)) {
            input.value = query;
        }
        this.elements.notesFilters.hidden = !view.showColorFilter;
        this.elements.notesFilters.replaceChildren();
        if (!view.showColorFilter) return;
        this.elements.notesFilters.appendChild(
            this.createNoteColorFilters(view.colors)
        );
    }

    createNoteColorFilters(colors) {
        const group = this.createElement('div', {
            class: 'markdown-notes-color-filters',
            role: 'group',
            'aria-label': this.t('viewer.notesFilterColors'),
        });
        for (const color of colors) {
            const label = this.t('viewer.notesColorFilter', {
                color: color.name
                    ? this.t(`annotation.color.${color.name}`)
                    : color.value,
                count: color.count,
            });
            const button = this.createElement('button', {
                class: 'markdown-notes-color-filter',
                type: 'button',
                'data-note-color': color.value,
                'aria-pressed': color.selected ? 'true' : 'false',
                'aria-label': label,
                title: label,
                style: `--mktero-annotation-color: ${color.value};`,
            });
            if (color.count === 0 && !color.selected) button.disabled = true;
            group.appendChild(button);
        }
        return group;
    }

    syncActiveNavigation(offset = 0, annotationID = undefined, comparison) {
        const requestedOffset = Number(offset);
        const nextOffset = Number.isFinite(requestedOffset)
            ? Math.max(0, Math.trunc(requestedOffset))
            : 0;
        if (nextOffset !== this.activeNavigationOffset || annotationID !== undefined) {
            this.annotationSelectionGeneration++;
            this.activeAnnotationID = annotationID === undefined
                ? null
                : String(annotationID || '') || null;
        }
        this.activeNavigationOffset = nextOffset;
        if (this.activeAnnotationID) {
            this.activeAnnotationID = this.resolveVisibleAnnotationID(this.activeAnnotationID, true);
        }
        if (this.elements?.translationFailurePosition) {
            this.activeTranslationFailureID = null;
            this.syncTranslationFailurePosition();
        }
        const activeOutline = findActiveNavigationItem(
            [...this.elements.outlineList.querySelectorAll(
                '.markdown-outline-link[data-offset]'
            )],
            this.activeNavigationOffset
        );
        for (const link of this.elements.outlineList.querySelectorAll(
            '.markdown-outline-link'
        )) {
            const active = link === activeOutline;
            link.classList.toggle('is-active', active);
            if (active) link.setAttribute('aria-current', 'location');
            else link.removeAttribute('aria-current');
        }

        const activeOffset = findActiveNoteOffset(
            this.noteNavigationOffsets,
            this.activeNavigationOffset
        );
        let activeNote = null;
        const noteLinks = [...this.elements.notesList.querySelectorAll(
            '.markdown-note-link'
        )];
        for (const link of noteLinks) {
            const itemOffset = Number(link.getAttribute('data-offset'));
            if (this.activeAnnotationID
                ? link.getAttribute('data-annotation-id') === this.activeAnnotationID
                : activeOffset !== null && itemOffset === activeOffset) {
                activeNote = link;
            }
        }
        for (const link of noteLinks) {
            const active = link === activeNote;
            link.classList.toggle('is-active', active);
            if (active) link.setAttribute('aria-current', 'location');
            else link.removeAttribute('aria-current');
        }
        this.scheduleSourcePeek();
        if (this.sourceComparisonOpen && comparison !== null) {
            this.syncSourceComparison(comparison?.offset ?? nextOffset, comparison?.fraction);
        }
    }

    scheduleSourcePeek() {
        if (this.destroyed) return;
        if (this.sourceComparisonOpen) {
            this.hideSourcePeek();
            return;
        }
        if (!this.readerSourcePeek
            || typeof this.model.onRenderSourcePeek !== 'function') {
            this.hideSourcePeek();
            return;
        }
        if (this.sourcePeekDelay <= 0) {
            if (this.sourcePeekMicrotask) return;
            this.sourcePeekMicrotask = true;
            Promise.resolve().then(() => {
                this.sourcePeekMicrotask = false;
                if (!this.destroyed) void this.syncSourcePeek();
            });
            return;
        }
        if (this.sourcePeekTimer != null) {
            this.ownerWindow.clearTimeout?.(this.sourcePeekTimer);
        }
        this.sourcePeekTimer = this.ownerWindow.setTimeout(() => {
            this.sourcePeekTimer = null;
            if (!this.destroyed) void this.syncSourcePeek();
        }, this.sourcePeekDelay);
    }

    async syncSourcePeek() {
        if (this.destroyed || !this.readerSourcePeek) return;
        const peek = this.model.status === 'ready'
            && this.model.renderMode !== 'html'
            && typeof this.model.onRenderSourcePeek === 'function'
            ? selectSourcePeek(
                this.renderedSourceMap,
                this.activeNavigationOffset,
                (this.renderedMarkdown || '').length
            )
            : null;
        if (!peek) {
            this.hideSourcePeek();
            return;
        }
        this.sourcePeekLocation = {
            pageIndex: peek.pageIndex,
            bbox: [...peek.bbox],
        };
        const key = sourcePeekKey(peek);
        if (key && key === this.sourcePeekKey
            && this.elements.sourcePeekImage.getAttribute('src')) {
            return;
        }
        const generation = ++this.sourcePeekGeneration;
        let result;
        try {
            result = await this.model.onRenderSourcePeek(peek, {
                createCanvas: (width, height) => (
                    this.createSourcePeekCanvas(width, height)
                ),
                ownerDocument: this.document,
            });
        }
        catch (error) {
            // The source peek is an optional preview; a failed render (for
            // example a host without a 2D canvas) must not surface as an error.
            this.zotero?.debug?.(
                `Mktero: source peek render failed (${error?.message || error})`
            );
            if (generation === this.sourcePeekGeneration
                && !this.elements.sourcePeekImage.getAttribute('src')) {
                this.hideSourcePeek();
            }
            return;
        }
        if (this.destroyed || generation !== this.sourcePeekGeneration) return;
        if (typeof result?.dataURL !== 'string'
            || !result.dataURL.startsWith('data:image/')) {
            if (!this.elements.sourcePeekImage.getAttribute('src')) {
                this.hideSourcePeek();
            }
            return;
        }
        this.sourcePeekKey = key;
        this.elements.sourcePeekImage.setAttribute('src', result.dataURL);
        this.elements.sourcePeekCaption.textContent = this.t(
            'viewer.sourcePeekPage',
            { page: peek.pageIndex + 1 }
        );
        this.elements.sourcePeek.hidden = false;
        this.syncSourcePeekLayout();
    }

    hideSourcePeek() {
        if (this.sourcePeekTimer != null) {
            this.ownerWindow.clearTimeout?.(this.sourcePeekTimer);
            this.sourcePeekTimer = null;
        }
        this.sourcePeekGeneration += 1;
        this.sourcePeekKey = '';
        this.sourcePeekLocation = null;
        if (!this.elements?.sourcePeek) return;
        this.elements.sourcePeek.hidden = true;
        this.elements.sourcePeekImage.removeAttribute('src');
        this.elements.sourcePeekCaption.textContent = '';
        this.syncSourcePeekLayout();
    }

    syncSourcePeekLayout() {
        this.elements.readingLayout?.classList.toggle(
            'has-source-peek',
            Boolean(this.elements.sourcePeek)
                && !this.elements.sourcePeek.hidden
        );
    }

    createSourcePeekCanvas(width, height) {
        const canvas = this.document.createElementNS(XHTML_NAMESPACE, 'canvas');
        canvas.width = Math.max(1, Math.ceil(Number(width) || 1));
        canvas.height = Math.max(1, Math.ceil(Number(height) || 1));
        canvas.hidden = true;
        this.ensureSourcePeekCanvasHost().appendChild(canvas);
        return canvas;
    }

    createSourceComparisonCanvas(width, height) {
        const canvas = this.document.createElementNS(XHTML_NAMESPACE, 'canvas');
        canvas.width = Math.max(1, Math.ceil(Number(width) || 1));
        canvas.height = Math.max(1, Math.ceil(Number(height) || 1));
        canvas.hidden = true;
        return canvas;
    }

    ensureSourcePeekCanvasHost() {
        if (this.elements.sourcePeekCanvasHost?.isConnected) {
            return this.elements.sourcePeekCanvasHost;
        }
        const host = this.createElement('div', {
            class: 'markdown-source-peek-canvas-host',
            hidden: 'true',
        });
        this.mount.appendChild(host);
        this.elements.sourcePeekCanvasHost = host;
        return host;
    }

    // The original text behind the selected translated sentence. The canonical
    // source range is used even in the Translation view, where the source is
    // not rendered; a missing range refuses the bubble rather than guessing a
    // neighboring block.
    originalBlockTextFor(blockID, requested = null) {
        const id = String(blockID || '');
        if (!id) return '';
        const block = (this.model?.translationBlockRanges || []).find(
            candidate => candidate?.id === id
        );
        const markdown = String(this.model?.markdown || '');
        const blockLength = markdown.length;
        const inBlock = range => Number.isSafeInteger(range?.from)
            && Number.isSafeInteger(range?.to)
            && range.to > range.from
            && range.from >= 0
            && range.to <= blockLength;
        // A sentence inside the block wins over the whole block: the reader
        // asked about one sentence and should see that sentence.
        const range = requested ?? { from: block?.sourceFrom, to: block?.sourceTo };
        if (!block || !inBlock(range) || range.from < block.sourceFrom || range.to > block.sourceTo) return '';
        const text = visibleMarkdownTextForRanges(markdown, [range]);
        return String(text || '').trim();
    }

    // Same route the PDF selection reveal uses: switch the view and the
    // reading position in one model update, so the reader does not see an
    // intermediate state.
    revealTranslationSource(block) {
        // The translated popup carries canonical source ranges. Keep disjoint
        // sentence hits separate when revealing the original document.
        const length = String(this.model?.markdown || '').length;
        const excerpts = Array.isArray(block?.blocks) && block.blocks.length
            ? block.blocks : [block];
        const ranges = excerpts.map(excerpt => ({
            from: excerpt?.sourceFrom, to: excerpt?.sourceTo,
        }));
        if (!ranges.length || ranges.some(range => !Number.isSafeInteger(range.from)
            || !Number.isSafeInteger(range.to) || range.from < 0
            || range.to <= range.from || range.to > length)) return;
        if (typeof this.model.onSetTranslationView !== 'function') return;
        // The presenter consumes these targets synchronously while switching.
        this.model.revealMarkdownOffset = ranges[0].from;
        this.model.revealMarkdownTo = ranges[0].to;
        this.model.revealMarkdownRanges = ranges;
        this.model.onSetTranslationView('original');
    }

    revealRequestedMarkdown() {
        const requestedOffset = Number(this.model?.revealMarkdownOffset);
        const requestedEnd = Number(this.model?.revealMarkdownTo);
        const requestedRanges = this.model?.revealMarkdownRanges;
        if (!Number.isFinite(requestedOffset)) return;
        delete this.model.revealMarkdownOffset;
        delete this.model.revealMarkdownTo;
        delete this.model.revealMarkdownRanges;
        this.restoreReadingPosition(requestedOffset);
        if (Array.isArray(requestedRanges) && requestedRanges.length
            && typeof this.editor?.flashRanges === 'function') {
            this.editor.flashRanges(requestedRanges);
        }
        else if (Number.isFinite(requestedEnd) && requestedEnd > requestedOffset) {
            this.editor?.flashRange?.(requestedOffset, requestedEnd);
        }
    }

    restoreSourceReadingPosition(offset) {
        const view = this.renderedTranslationView;
        if (view === 'original' || offset === 0) return this.restoreReadingPosition(offset);
        const ranges = this.renderedTranslationBlockRanges;
        let anchor = createTranslationReadingPositionAnchor(offset, 'original', ranges);
        if (!anchor) {
            // A saved position can land in the whitespace between two blocks.
            const adjacent = ranges.find(block => block.sourceFrom >= offset) || ranges.at(-1);
            anchor = createTranslationReadingPositionAnchor(adjacent?.sourceFrom, 'original', ranges);
        }
        this.restoreReadingPosition(resolveTranslationReadingPosition(anchor, view, ranges) ?? 0);
    }

    restoreReadingPosition(offset, viewportAnchor) {
        const requestedOffset = Number(offset);
        if (!Number.isFinite(requestedOffset)) return;
        const normalizedOffset = Math.max(0, Math.trunc(requestedOffset));
        this.syncActiveNavigation(normalizedOffset);
        if (viewportAnchor) this.editor.scrollToOffset?.(normalizedOffset, viewportAnchor);
        else this.editor.scrollToOffset?.(normalizedOffset);
    }

    rememberReadingMode(model) {
        if (model.restoreReadingMode) {
            this.currentReadingMode = model.restoreReadingMode;
            return;
        }
        const view = this.renderedTranslationView;
        // A source reveal is consumed on the first render. Later annotation or
        // figure updates must not turn that temporary view into a preference.
        if (model.correctionMode || Number.isFinite(model.revealMarkdownOffset)) {
            this.temporaryReadingView = view;
            return;
        }
        const targetLanguage = normalizedTranslationLanguage(model.translationTargetLanguage);
        if (!targetLanguage || !hasAvailableTranslation(model)) return;
        if (this.temporaryReadingView === view && this.currentReadingMode?.targetLanguage === targetLanguage) return;
        this.temporaryReadingView = null;
        if (this.currentReadingMode?.view === view && this.currentReadingMode.targetLanguage === targetLanguage) return;
        this.currentReadingMode = { view, targetLanguage };
    }

    schedulePersistedReadingPosition() {
        if (this.destroyed
            || this.model.status !== 'ready'
            || this.model.renderMode === 'html'
            || typeof this.model.onReadingPositionChange !== 'function') {
            return;
        }
        if (this.readingPositionDelay <= 0) {
            this.flushPersistedReadingPosition();
            return;
        }
        if (this.readingPositionTimer != null) {
            this.ownerWindow.clearTimeout?.(this.readingPositionTimer);
        }
        this.readingPositionTimer = this.ownerWindow.setTimeout(() => {
            this.readingPositionTimer = null;
            this.flushPersistedReadingPosition();
        }, this.readingPositionDelay);
    }

    flushPersistedReadingPosition() {
        if (this.readingPositionTimer != null) {
            this.ownerWindow.clearTimeout?.(this.readingPositionTimer);
            this.readingPositionTimer = null;
        }
        if (this.model.status !== 'ready'
            || this.model.renderMode === 'html'
            || typeof this.model.onReadingPositionChange !== 'function') {
            return;
        }
        const sourceOffset = this.translationSourceOffset();
        const anchor = createMarkdownReadingPositionAnchor(
            this.model.markdown || '',
            sourceOffset
        );
        const readingMode = this.currentReadingMode;
        const previous = this.lastSavedReading;
        if (!anchor.offset && !readingMode && !previous && !this.model.restoreReadingOffset) return;
        const signature = readingPositionSignature(anchor);
        if (previous?.signature === signature && previous.readingMode === readingMode) return;
        const positionChanged = previous ? signature !== previous.signature
            : anchor.offset !== this.model.restoreReadingOffset;
        const saved = { signature, readingMode };
        this.lastSavedReading = saved;
        // This anchor describes the live viewport. Restoring it on the next
        // annotation refresh would snap the current line to the top.
        this.model.restoreReadingOffset = anchor.offset;
        this.didRestorePersistedPosition = true;
        const failed = error => {
            if (this.lastSavedReading === saved) this.lastSavedReading = null;
            this.zotero?.logError?.(error);
        };
        try {
            const result = this.model.onReadingPositionChange(anchor, { readingMode, positionChanged });
            result?.catch?.(failed);
        }
        catch (error) {
            failed(error);
        }
    }

    createNoteItem(annotation, matched, markdownLength, markdown = '') {
        const offset = matched
            ? firstAnnotationOffset(annotation, markdownLength)
            : null;
        const button = this.createElement(
            'button',
            this.noteButtonAttributes(annotation, offset)
        );
        button.appendChild(this.createNoteMetadata(annotation, offset !== null));
        const quote = this.createElement('span', { class: 'markdown-note-quote' });
        const quoteText = this.annotationQuoteText(annotation, markdownLength, markdown);
        appendInlineMathText(quote, quoteText);
        button.appendChild(quote);
        if (!annotation.comment && button.hasAttribute('aria-label') && quote.querySelector('math')) {
            button.setAttribute('aria-label', this.t('viewer.noteJump', {
                text: accessibleAnnotationText(renderedPlainText(quote)),
            }));
        }
        if (annotation.comment) {
            button.appendChild(this.createElement(
                'span',
                { class: 'markdown-note-comment' },
                String(annotation.comment)
            ));
        }
        const item = this.createElement('li', {
            class: 'markdown-note-item',
        });
        item.appendChild(button);
        const type = annotation.type === 'underline' ? 'underline' : 'highlight';
        const actionsLabel = this.t('annotation.actionsForType', {
            type: this.t(`annotation.type.${type}`),
        });
        const actions = this.createElement('button', {
            class: 'markdown-note-actions',
            type: 'button',
            'data-annotation-id': String(annotation.id || ''),
            'aria-label': actionsLabel,
            title: actionsLabel,
        });
        actions.appendChild(createLucideIcon(this.document, LUCIDE_ICONS.moreHorizontal, { size: 15 }));
        item.appendChild(actions);
        if (this.zoteroNotesPanel?.available) {
            const addToNote = this.createElement('button', {
                class: 'markdown-note-add-to-note',
                type: 'button',
                'data-annotation-id': String(annotation.id || ''),
            });
            addToNote.appendChild(createLucideIcon(
                this.document,
                LUCIDE_ICONS.notebookPen,
                { className: 'markdown-note-add-to-note-icon', size: 15 }
            ));
            item.appendChild(addToNote);
            this.syncAddToNoteButton(addToNote, annotation);
        }
        if (!isMarkdownAnnotation(annotation)
            && typeof this.model.onOpenAnnotationInPDF === 'function') {
            const openPDF = this.createElement('button', {
                class: 'markdown-note-open-pdf',
                type: 'button',
                'data-annotation-id': String(annotation.id || ''),
                'aria-label': this.t('annotation.openInPDF'),
                title: this.t('annotation.openInPDF'),
            });
            openPDF.appendChild(createLucideIcon(
                this.document,
                LUCIDE_ICONS.externalLink,
                { className: 'markdown-note-open-pdf-icon', size: 15 }
            ));
            item.appendChild(openPDF);
        }
        else if (annotation.synchronization?.status === 'failed') {
            const retry = this.createElement('button', {
                class: 'markdown-note-sync-retry',
                type: 'button',
                'data-annotation-id': String(annotation.id || ''),
                'aria-label': this.t('annotation.retrySync'),
                title: this.t('annotation.retrySync'),
            });
            retry.appendChild(createLucideIcon(
                this.document,
                LUCIDE_ICONS.refreshCw,
                { className: 'markdown-note-sync-retry-icon', size: 15 }
            ));
            item.appendChild(retry);
        }
        const deleteNote = this.createElement('button', {
            class: 'markdown-note-delete',
            type: 'button',
            'data-annotation-id': String(annotation.id || ''),
            'aria-label': this.t('annotation.delete'),
            title: this.t('annotation.delete'),
        });
        deleteNote.appendChild(createLucideIcon(
            this.document,
            LUCIDE_ICONS.trash2,
            { className: 'markdown-note-delete-icon', size: 15 }
        ));
        item.appendChild(deleteNote);
        return item;
    }

    annotationQuoteText(annotation, markdownLength, markdown = '') {
        if (this.renderedTranslationView === 'translated') {
            // Display offsets locate the translation, but the sidebar quotes
            // the same original annotation whichever view is open.
            return String(annotation?.text || '');
        }
        if (typeof markdown !== 'string' || !Number.isInteger(markdownLength)) {
            return String(annotation?.text || '');
        }
        const range = annotation?.ranges?.[0];
        if (!range
            || !Number.isInteger(range.from)
            || !Number.isInteger(range.to)
            || range.from < 0
            || range.to <= range.from
            || range.to > markdownLength) {
            return String(annotation?.text || '');
        }
        const completeRange = expandMarkdownRangeToMathBoundaries(
            markdown,
            range
        );
        // A figure caption lives in an image description, which doubles
        // backslashes. The quote has to hand KaTeX the same TeX the caption
        // shows, or `\\hat` is drawn as the word "hat".
        return imageDescriptionSource(markdown, completeRange);
    }

    noteButtonAttributes(annotation, offset) {
        const canJump = offset !== null;
        const attributes = {
            class: canJump
                ? 'markdown-note-link'
                : 'markdown-note-link is-note-unavailable',
            type: 'button',
            'data-annotation-id': String(annotation.id || ''),
            style: `--mktero-annotation-color: ${safeAnnotationColor(
                annotation.color
            )};`,
        };
        if (!canJump) {
            attributes.disabled = 'disabled';
            return attributes;
        }
        attributes['data-offset'] = String(offset);
        attributes['aria-label'] = this.t('viewer.noteJump', {
            text: accessibleAnnotationText(
                annotation.comment || annotation.text
            ),
        });
        return attributes;
    }

    createNoteMetadata(annotation, canJump) {
        const metadata = this.createElement('span', {
            class: 'markdown-note-metadata',
        });
        metadata.appendChild(this.createElement('span', {
            class: 'markdown-note-color',
            'data-annotation-type': annotation.type === 'underline' ? 'underline' : 'highlight',
            style: `--mktero-annotation-color: ${safeAnnotationColor(
                annotation.color
            )};`,
            'aria-hidden': 'true',
        }));
        const pageLabel = annotationPageLabel(annotation);
        if (pageLabel) {
            metadata.appendChild(this.createElement(
                'span',
                { class: 'markdown-note-page' },
                this.t('annotation.page', { page: pageLabel })
            ));
        }
        if (canJump && annotation.translationProjection) {
            metadata.appendChild(this.createElement(
                'span',
                { class: 'markdown-note-projection' },
                this.t(annotation.translationProjection === 'caption'
                    ? 'viewer.noteCaptionMapped' : 'viewer.noteSentenceMapped')
            ));
        }
        if (!canJump) {
            metadata.appendChild(this.createElement(
                'span',
                { class: 'markdown-note-unavailable' },
                this.t(annotationUnavailableLabelKey(annotation))
            ));
        }
        const synchronization = this.createNoteSynchronization(annotation);
        if (synchronization) metadata.appendChild(synchronization);
        return metadata;
    }

    createNoteSynchronization(annotation) {
        const status = annotation.synchronization?.status;
        if (status !== 'pending' && status !== 'failed') return null;
        const failed = status === 'failed';
        const label = failed
            ? this.t(annotationSynchronizationLabelKey(
                annotation.synchronization
            ))
            : this.t('annotation.syncPending');
        const element = this.createElement('span', {
            class: `markdown-note-sync markdown-note-sync--${status}`,
            title: label,
        });
        element.appendChild(createLucideIcon(
            this.document,
            failed ? LUCIDE_ICONS.triangleAlert : LUCIDE_ICONS.clock,
            { className: 'markdown-note-sync-icon', size: 13 }
        ));
        element.appendChild(this.createElement(
            'span',
            { class: 'markdown-note-sync-label' },
            label
        ));
        return element;
    }

    async retryMarkdownAnnotationSynchronization(annotationID) {
        if (typeof this.model.onRetryMarkdownAnnotationSynchronization
            !== 'function') {
            throw new Error('Markdown annotation synchronization is unavailable');
        }
        const retried = await this.model
            .onRetryMarkdownAnnotationSynchronization(annotationID);
        const current = findOverlayAnnotation(
            this.model.annotationOverlay,
            annotationID
        );
        if (!isMarkdownAnnotation(current)) return retried;
        this.replaceVisibleAnnotation(annotationID, {
            ...current,
            synchronization: { status: 'pending' },
        });
        return retried;
    }

    openLink(href) {
        if (href.startsWith('#')) {
            this.scrollToFragment(href.slice(1));
            return;
        }
        if (this.zotero?.launchURL) {
            this.zotero.launchURL(href);
        }
    }

    scrollToFragment(fragment) {
        if (!fragment) return;
        let id;
        try {
            id = decodeURIComponent(fragment);
        }
        catch {
            id = fragment;
        }
        const element = this.mount.getElementById?.(id);
        if (element) {
            if (this.renderedRenderMode !== 'html') this.recordNavigationPoint();
            element.scrollIntoView?.();
            return;
        }
        const normalizedID = id.toLowerCase();
        const snapshotElement = [...(
            this.elements.snapshotHost.querySelectorAll?.('[id]') || []
        )].find(element => (
            element.getAttribute('id')?.toLowerCase() === normalizedID
        ));
        if (snapshotElement) {
            snapshotElement.scrollIntoView?.();
            return;
        }
        const offset = this.fragmentIndex.has(id)
            ? this.fragmentIndex.get(id)
            : this.fragmentIndex.get(normalizedID);
        if (!Number.isFinite(offset)) return;
        this.recordNavigationPoint();
        this.restoreReadingPosition(offset);
    }

    showRestoredFigure(figure) {
        if (this.destroyed || figure?.id == null) return;
        if (figure.crop) {
            const pending = this.model?.pendingFigureAssets instanceof Map
                ? this.model.pendingFigureAssets
                : null;
            if (pending !== this.cropPendingFigures) {
                this.restoredFigureCrops.clear();
                this.revokeRestoredFigureURLs(false);
                this.cropPendingFigures = pending;
            }
        }
        this.editor.showRestoredFigure(figure);
        if (figure.crop) this.restoredFigureCrops.set(figure.id, figure);
    }

    resolveRestoredFigureURL(figure) {
        const assetPath = typeof figure?.assetPath === 'string'
            ? figure.assetPath
            : '';
        const data = figure?.crop?.data;
        const mimeType = figure?.crop?.mimeType;
        if (!assetPath || !data || typeof mimeType !== 'string' || !mimeType) {
            return null;
        }
        const key = figure.id == null ? assetPath : String(figure.id);
        const existing = this.restoredFigureURLs.get(key);
        if (existing) return existing;
        const URLAPI = this.ownerWindow.URL || globalThis.URL;
        const BlobType = this.ownerWindow.Blob || globalThis.Blob;
        const url = URLAPI.createObjectURL(new BlobType(
            [data],
            { type: mimeType }
        ));
        this.restoredFigureURLs.set(key, url);
        return url;
    }

    syncRetainedFigureCrops(pendingFigures) {
        const next = pendingFigures instanceof Map ? pendingFigures : null;
        if (next === this.cropPendingFigures) return;
        this.cropPendingFigures = next;
        this.restoredFigureCrops.clear();
        this.revokeRestoredFigureURLs(false);
    }

    replayRetainedFigures() {
        if (this.destroyed) return;
        for (const figure of this.restoredFigureCrops.values()) {
            this.editor.showRestoredFigure(figure);
        }
    }

    syncAssetURLs() {
        if (this.renderedAssets === this.model.assets) return false;
        this.revokeAssetURLs();
        this.renderedAssets = this.model.assets;
        const URLAPI = this.ownerWindow.URL || globalThis.URL;
        const BlobType = this.ownerWindow.Blob || globalThis.Blob;
        for (const asset of this.model.assets || []) {
            if (!asset?.path || !asset?.mimeType || !asset?.data) continue;
            const path = normalizeZipPath(asset.path);
            const url = URLAPI.createObjectURL(new BlobType(
                [asset.data],
                { type: asset.mimeType }
            ));
            this.assetURLs.set(path, url);
        }
        return true;
    }

    revokeAssetURLs() {
        const URLAPI = this.ownerWindow.URL || globalThis.URL;
        for (const url of this.assetURLs.values()) URLAPI.revokeObjectURL(url);
        this.assetURLs = new Map();
        this.renderedAssets = undefined;
        this.revokeRestoredFigureURLs(true);
    }

    // A revoked crop URL stays on the painted widget until the restored-figure
    // map changes. Re-show the stored crop so the next render mints a live URL.
    revokeRestoredFigureURLs(refresh) {
        const URLAPI = this.ownerWindow.URL || globalThis.URL;
        for (const url of this.restoredFigureURLs.values()) {
            URLAPI.revokeObjectURL(url);
        }
        this.restoredFigureURLs = new Map();
        if (!refresh || this.destroyed) return;
        if (typeof this.editor?.showRestoredFigure !== 'function') return;
        for (const figure of this.restoredFigureCrops.values()) {
            this.editor.showRestoredFigure(figure);
        }
    }

    syncSnapshot() {
        const elements = this.elements;
        if (this.renderedSnapshotHTML === this.model.snapshotHTML
            && this.renderedSnapshotAssets === this.model.snapshotAssets) {
            return;
        }
        this.revokeSnapshotURLs();
        this.renderedSnapshotHTML = this.model.snapshotHTML || '';
        this.renderedSnapshotAssets = this.model.snapshotAssets;
        const URLAPI = this.ownerWindow.URL || globalThis.URL;
        const BlobType = this.ownerWindow.Blob || globalThis.Blob;
        for (const asset of this.model.snapshotAssets || []) {
            if (!asset?.attachmentKey || !asset?.mimeType || !asset?.data) continue;
            const url = URLAPI.createObjectURL(new BlobType(
                [asset.data],
                { type: asset.mimeType }
            ));
            this.snapshotURLs.set(String(asset.attachmentKey), url);
        }
        const template = this.createElement('template');
        template.innerHTML = this.model.snapshotHTML || '';
        sanitizeSnapshotFragment(template.content, this.snapshotURLs);
        elements.snapshotHost.replaceChildren(...template.content.childNodes);
        enhanceRenderedCodeBlocks(elements.snapshotHost, this.document, {
            copyCode: typeof this.model?.onCopyCode === 'function'
                ? (code, options) => this.copyCode(code, options)
                : null,
            translate: this.t,
        });
        enhanceRenderedMathBlocks(elements.snapshotHost, this.document, {
            copyCode: typeof this.model?.onCopyCode === 'function'
                ? (code, options) => this.copyCode(code, options)
                : null,
            translate: this.t,
        });
        enhanceRenderedTableBlocks(elements.snapshotHost, this.document, {
            copyCode: typeof this.model?.onCopyCode === 'function'
                ? (code, options) => this.copyCode(code, options)
                : null,
            translate: this.t,
        });
        this.syncSnapshotFragmentTargets();
    }

    syncSnapshotFragmentTargets() {
        const headings = [...this.elements.snapshotHost.querySelectorAll(
            'h1, h2, h3, h4, h5, h6'
        )];
        const usedIDs = new Set(
            [...this.elements.snapshotHost.querySelectorAll('[id]')]
                .map(element => element.getAttribute('id'))
                .filter(Boolean)
        );
        let fragmentIndex = 0;
        for (const heading of headings) {
            if (!heading.textContent?.trim()) continue;
            if (heading.getAttribute('id')) {
                fragmentIndex++;
                continue;
            }
            heading.setAttribute(
                'id',
                createMarkdownFragmentID(
                    heading.textContent,
                    fragmentIndex,
                    usedIDs
                )
            );
            fragmentIndex++;
        }
    }

    revokeSnapshotURLs() {
        const URLAPI = this.ownerWindow.URL || globalThis.URL;
        for (const url of this.snapshotURLs.values()) URLAPI.revokeObjectURL(url);
        this.snapshotURLs = new Map();
        this.renderedSnapshotHTML = undefined;
        this.renderedSnapshotAssets = undefined;
    }

    resolveImageURL(source) {
        const path = String(source || '').split(/[?#]/, 1)[0];
        if (!path || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('/')) {
            return null;
        }
        let decodedPath;
        try {
            decodedPath = decodeURIComponent(path);
        }
        catch {
            return null;
        }
        return this.assetURLs.get(
            resolveZipPath(this.model.assetBasePath || '', decodedPath)
        ) || null;
    }
}

function hasLocalImportReparseConfirmation(model) {
    if (model.errorAction === 'local-import'
        || model.warningAction === 'local-import') {
        return true;
    }
    try {
        return JSON.parse(model.parserProfile)?.source === 'llm-for-zotero';
    }
    catch {
        return false;
    }
}

function readingPositionSignature(anchor) {
    return [
        Math.max(0, Math.trunc(Number(anchor?.offset) || 0)),
        String(anchor?.headingKey || ''),
        Math.max(0, Math.trunc(Number(anchor?.headingOccurrence) || 0)),
        Math.max(0, Math.trunc(Number(anchor?.relativeOffset) || 0)),
    ].join(':');
}

function sourceOffsetForDisplayedReadingPosition(offset, view, blockRanges) {
    const requested = Number(offset);
    if (!Number.isFinite(requested)) return 0;
    const normalized = Math.max(0, Math.trunc(requested));
    if (view !== 'translated' && view !== 'compare') return normalized;
    const translationAnchor = createTranslationReadingPositionAnchor(
        normalized,
        view,
        blockRanges
    );
    const sourceOffset = resolveTranslationReadingPosition(
        translationAnchor,
        'original',
        blockRanges
    );
    return sourceOffset === null ? normalized : sourceOffset;
}

function findActiveNavigationItem(elements, offset) {
    let active = null;
    let activeOffset = -1;
    for (const element of elements) {
        const itemOffset = Number(element.getAttribute('data-offset'));
        if (!Number.isFinite(itemOffset)
            || itemOffset > offset
            || itemOffset < activeOffset) {
            continue;
        }
        active = element;
        activeOffset = itemOffset;
    }
    return active;
}

function sourceOutline(cache, model, chromeRanges) {
    return computeAlignedMarkdownOutline(cache, model.markdown || '', {
        chromeRanges, pdfOutline: model.pdfOutline, sourceMap: model.sourceMap,
        itemTitle: model.title, headingLevels: outlineHeadingLevels(model.documentStructure),
    });
}

function completedTranslationIDs(model) {
    const completed = new Set((model.translationBlocks || []).map(block => block.id));
    const missing = missingTranslationIDs(model.translationUntranslatedBlockIDs, model.translationFailedBlocks);
    for (const id of missing) completed.delete(id);
    return completed;
}

function computeReaderSections(cache, model) {
    if (model.status !== 'ready' || model.renderMode === 'html' || !model.cacheKey
        || !model.markdown || typeof model.onTranslateRange !== 'function') return null;
    const source = model.markdown;
    const chrome = computeVisibleChromeRanges(cache, source, {
        storedRanges: model.chromeRanges, itemTitle: model.title,
    });
    const headings = sourceOutline(cache, model, chrome);
    const outdated = !model.translationTargetLanguage && Boolean(outdatedTranslationLanguage(model));
    const blocks = cache.compute('sectionBlocks', source, [model.chromeRanges], () =>
        collectMarkdownTranslationBlocks(source, { chromeRanges: model.chromeRanges })
            .filter(block => block.translatable));
    return cache.compute('readerSections', source, [
        model.cacheKey, blocks, headings, model.translationBlocks, model.translationFailedBlocks,
        model.translationUntranslatedBlockIDs, outdated,
    ], () => {
        const completed = completedTranslationIDs(model);
        const sections = outdated ? new Map()
            : indexTranslationSections(headings, source.length, blocks, completed);
        return {
            source, documentKey: model.cacheKey, headings, sections, total: blocks.length,
            blocks, completed, outdated,
        };
    });
}

function sectionActionLabel(section, t, current = false) {
    const params = { section: section.title, count: section.total - section.completed };
    if (section.completed === section.total) return t('ai.showSection', params);
    if (section.fullDocument) return t(section.completed ? 'ai.finishDocument' : 'ai.translateDocument', params);
    const action = current
        ? (section.completed ? 'ai.continueCurrentSection' : 'ai.currentSection')
        : (section.completed ? 'ai.continueSection' : 'ai.translateSection');
    return t(action, params) + (section.hasChildren ? t('ai.sectionTree') : '') + t('ai.sectionRemaining', params);
}

function projectTranslatedOutline(sourceHeadings, translatedHeadings, blocks, language) {
    if (!Array.isArray(blocks) || !blocks.length) return translatedHeadings;
    return sourceHeadings.flatMap(heading => {
        const range = mapSourceRangeToTranslation({
            from: heading.offset, to: heading.offset + 1,
        }, blocks);
        if (!range) return [];
        const matches = translatedHeadings.filter(candidate => (
            candidate.offset >= range.from && candidate.offset < range.to
        ));
        const translated = matches.length === 1 ? matches[0] : null;
        return [{
            level: heading.level,
            sourceOffset: heading.offset,
            offset: translated?.offset ?? range.from,
            text: translated?.text ?? translatedOutlineLabel(heading, language),
        }];
    });
}

function translatedOutlineLabel(heading, language) {
    if (!heading.recovered || language !== 'zh-CN') return heading.text;
    // A recovered section may have no translated title in a pre-existing cache.
    const match = /^((?:\d+(?:\.\d+)*\.?\s+)?)Introduction$/iu.exec(heading.text);
    if (!match) return heading.text;
    const { t } = createLocalization({ zoteroLocale: language });
    return match[1] + t('viewer.outlineIntroduction');
}

function mapSourceOffsetToComparison(offset, sourceRanges) {
    if (!Array.isArray(sourceRanges)) return offset;
    const range = sourceRanges.find(candidate => (
        Number.isSafeInteger(candidate?.sourceFrom)
        && Number.isSafeInteger(candidate?.sourceTo)
        && Number.isSafeInteger(candidate?.comparisonFrom)
        && offset >= candidate.sourceFrom
        && offset <= candidate.sourceTo
    ));
    return range
        ? range.comparisonFrom + offset - range.sourceFrom
        : offset;
}

// Every value the document layer of `render` derives its output from, in a
// fixed order. Translation progress, stage, and block counters are deliberately
// absent: they move on every streaming delta and must not rebuild the reading
// surface.
function collectDocumentLayerInputs(
    model,
    markdown,
    translatedView,
    comparisonView
) {
    return [
        model.renderMode,
        markdown,
        model.markdown,
        translatedView,
        comparisonView,
        model.figureMap,
        model.translationBlockRanges,
        model.comparisonSourceRanges,
        model.comparisonTranslationRanges,
        model.translationBlocks,
        model.translationFailedBlocks,
        model.translationUntranslatedBlockIDs,
        model.onTranslateRange,
        model.translationTargetLanguage,
        model.translationStatus,
        typeof model.onCreateMarkdownAnnotation === 'function',
        model.annotationOverlay,
        model.sourceMap,
        model.chromeRanges,
        model.documentStructure,
        model.title,
        model.pdfOutline,
        model.pendingFigureAssets,
        model.assets,
        model.correctionMode,
        model.editableBlocks,
        model.correctedBlockIDs,
        model.cacheKey,
    ];
}

function sameIdentityList(previous, next) {
    if (!Array.isArray(previous) || previous.length !== next.length) return false;
    for (let index = 0; index < next.length; index++) {
        if (!Object.is(previous[index], next[index])) return false;
    }
    return true;
}

function translationViewName(translatedView, comparisonView) {
    if (comparisonView) return 'compare';
    return translatedView ? 'translated' : 'original';
}

function createVisibleTranslationFailures(
    model,
    translatedView,
    comparisonView
) {
    if (!translatedView && !comparisonView) return [];
    const view = translatedView ? 'translated' : 'compare';
    return translationFailureRangesForView(model, view, translatedView);
}

function comparisonReadingRanges(model, language) {
    const captions = comparisonFigureCaptions(model.translationBlockRanges);
    const completed = completedTranslationIDs(model);
    return (model.comparisonTranslationRanges || []).map(range => {
        const block = captions.get(range.from);
        const result = { ...range };
        if (language) result.language = language;
        if (block && completed.has(block.id) && block.comparisonTranslationTo === range.to) {
            result.captionSourceTo = block.comparisonSourceTo;
        }
        return result;
    });
}

export function createVisibleTranslationPairs(model, translatedView, comparisonView) {
    const translatableIDs = new Set(
        (model.translationBlocks || []).map(translation => translation.id)
    );
    const sourceIDs = missingTranslationIDs(model.translationUntranslatedBlockIDs, model.translationFailedBlocks);
    return (model.translationBlockRanges || []).flatMap(range => {
        const sourceFallback = sourceIDs.has(range?.id);
        if (!translatedView && !comparisonView && !sourceFallback) return [];
        // Keep canonical source coordinates in every translated view. The
        // Translation view does not render them, but its bubble and annotation
        // action still need to resolve back into the source Markdown.
        const caption = !sourceFallback ? range?.figureCaption : null;
        const sourceFrom = caption?.sourceRanges[0].from ?? range?.sourceFrom;
        const sourceTo = caption?.sourceRanges[0].to ?? range?.sourceTo;
        const validSource = Number.isSafeInteger(sourceFrom)
            && Number.isSafeInteger(sourceTo)
            && sourceTo > sourceFrom;
        // These coordinates are only for decorations in the current document.
        // In Bilingual the source side is comparisonMarkdown; in Translation
        // there is no source side to decorate.
        const sourceViewFrom = comparisonView
            ? caption?.comparisonSourceRanges[0].from ?? range?.comparisonSourceFrom
            : null;
        const sourceViewTo = comparisonView
            ? caption?.comparisonSourceRanges[0].to ?? range?.comparisonSourceTo
            : null;
        // A protected display equation appears once in both reading views.
        // Keep its exact position for the original shown in a cross-block drag.
        if (!translatableIDs.has(range?.id)) {
            if (!validSource || sourceFrom < 0 || sourceTo > (model.markdown || '').length
                || range?.type !== 'paragraph'
                || !isStandaloneDisplayMath((model.markdown || '').slice(sourceFrom, sourceTo))) return [];
            return [{
                id: range.id, type: range.type, displayEquation: true, sourceFrom, sourceTo,
                sourceViewFrom, sourceViewTo,
                translatedFrom: comparisonView ? sourceViewFrom : range.translatedFrom,
                translatedTo: comparisonView ? sourceViewTo : range.translatedTo,
            }];
        }
        // Source fallbacks need coordinates for source selection and navigation.
        const passage = caption || range;
        const translatedFrom = translatedView
            ? passage?.translatedFrom
            : comparisonView
                ? passage?.comparisonTranslationFrom
                : null;
        const translatedTo = translatedView
            ? passage?.translatedTo
            : comparisonView
                ? passage?.comparisonTranslationTo
                : null;
        const validSourceView = Number.isSafeInteger(sourceViewFrom)
            && Number.isSafeInteger(sourceViewTo)
            && sourceViewTo > sourceViewFrom;
        const validTranslation = Number.isSafeInteger(translatedFrom)
            && Number.isSafeInteger(translatedTo)
            && translatedTo > translatedFrom;
        if (!range?.id
            || !validSource && !validTranslation) {
            return [];
        }
        return [{
            id: range.id,
            type: range.type,
            ...(validSource ? { sourceFrom, sourceTo } : {}),
            ...(validSourceView ? { sourceViewFrom, sourceViewTo } : {}),
            ...(validTranslation ? { translatedFrom, translatedTo } : {}),
            ...(!sourceFallback && Array.isArray(range.alignmentUnits)
                ? { alignmentUnits: range.alignmentUnits } : {}),
            ...(sourceFallback ? { sourceFallback } : {}),
        }];
    });
}

function translatedAnnotationOverlay(model, translatedMarkdown) {
    const source = model.annotationOverlay || createEmptyAnnotationOverlay();
    const matched = [];
    const unmatched = (source.unmatched || []).map(annotation => ({ ...annotation, ranges: [] }));
    const projection = {
        sourceMarkdown: model.markdown,
        translatedMarkdown,
        blockRanges: model.translationBlockRanges,
    };
    let sourceTextIndex;
    for (const annotation of source.matched || []) {
        const { ranges, fallback } = projectSourceAnnotation(annotation.ranges, {
            ...projection,
            groupedPDFSelection: annotation.pdfAnnotationParts?.length > 1,
            getSourceTextIndex: () => (sourceTextIndex ||= createVisibleMarkdownTextIndex(
                model.markdown, model.chromeRanges || [], { imageMath: true }
            )),
        });
        if (ranges.length) {
            matched.push({
                ...annotation,
                ranges,
                ...(fallback ? { translationProjection: fallback } : {}),
            });
        }
        else unmatched.push({ ...annotation, ranges: [], reason: 'translation-unmapped' });
    }
    return { matched, unmatched };
}

function mapAnnotationOverlayToComparison(overlay, blockRanges) {
    const source = overlay || createEmptyAnnotationOverlay();
    return {
        matched: (source.matched || []).flatMap(annotation => {
            const ranges = (annotation.ranges || []).map(range => (
                mapSourceRangeToComparison(range, blockRanges)
            ));
            return ranges.length && ranges.every(Boolean)
                ? [{ ...annotation, ranges }]
                : [];
        }),
        unmatched: [...(source.unmatched || [])],
    };
}

// A document whose producer leveled its headings from the paper's numbering
// keeps those levels in the outline.
function outlineHeadingLevels(documentStructure) {
    return headingLevelsForDocumentStructure(documentStructure);
}

function mapChromeRangesToComparison(chromeRanges, blockRanges) {
    if (!Array.isArray(chromeRanges)) return [];
    return chromeRanges.flatMap(range => {
        const mapped = mapSourceRangeToComparison(range, blockRanges);
        return mapped ? [mapped] : [];
    });
}

function mapSourceMapToComparison(sourceMap, blockRanges) {
    if (!Array.isArray(sourceMap)) return [];
    return sourceMap.flatMap(entry => {
        const range = mapSourceRangeToComparison({
            from: entry.markdownFrom,
            to: entry.markdownTo,
        }, blockRanges);
        if (!range) return [];
        const locationRanges = Array.isArray(entry.locationRanges)
            ? entry.locationRanges.flatMap(locationRange => {
                const mapped = mapSourceRangeToComparison({
                    from: locationRange.markdownFrom,
                    to: locationRange.markdownTo,
                }, blockRanges);
                return mapped ? [{
                    ...locationRange,
                    markdownFrom: mapped.from,
                    markdownTo: mapped.to,
                }] : [];
            })
            : undefined;
        return [{
            ...entry,
            markdownFrom: range.from,
            markdownTo: range.to,
            ...(locationRanges === undefined ? {} : { locationRanges }),
        }];
    });
}

function mapSourceMapToComparisonReading(sourceMap, blockRanges) {
    const sourceSide = mapSourceMapToComparison(sourceMap, blockRanges);
    if (!Array.isArray(sourceMap) || !Array.isArray(blockRanges)) {
        return sourceSide;
    }

    const translationSide = blockRanges.flatMap(block => {
        const from = block?.comparisonTranslationFrom;
        const to = block?.comparisonTranslationTo;
        if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to <= from) {
            return [];
        }

        const locations = [];
        const seen = new Set();
        for (const entry of sourceMap) {
            if (!mapSourceRangeToComparison({
                from: entry?.markdownFrom,
                to: entry?.markdownTo,
            }, [block])) {
                continue;
            }
            for (const location of entry.locations || []) {
                if (!isValidSourceLocation(location)) continue;
                const key = `${location.pageIndex}:${location.bbox?.join(',')}`;
                if (seen.has(key)) continue;
                seen.add(key);
                locations.push({
                    pageIndex: location.pageIndex,
                    bbox: [...location.bbox],
                });
            }
        }
        return locations.length
            ? [{ type: 'text', markdownFrom: from, markdownTo: to, locations }]
            : [];
    });
    return [...sourceSide, ...translationSide];
}

// The source peek reads this map in translated-view coordinates. The PDF
// locations are view-independent; matched text ranges quote the original
// text and would point at different words after translation, so they do
// not survive the remap.
function mapSourceMapToTranslation(sourceMap, blockRanges) {
    if (!Array.isArray(sourceMap)) return [];
    return sourceMap.flatMap(entry => {
        const range = mapSourceRangeToTranslation({
            from: entry.markdownFrom,
            to: entry.markdownTo,
        }, blockRanges);
        if (!range) return [];
        const mapped = {
            ...entry,
            markdownFrom: range.from,
            markdownTo: range.to,
        };
        delete mapped.locationRanges;
        return [mapped];
    });
}

function mapComparisonTargetToSource(target, blockRanges) {
    if (target?.kind === 'selection') {
        const ranges = Array.isArray(target.ranges)
            ? target.ranges.map(range => (
                mapComparisonRangeToSource(range, blockRanges)
            ))
            : [];
        return ranges.length && ranges.every(Boolean)
            ? { ...target, ranges }
            : null;
    }
    if (target?.kind === 'block') {
        const range = mapComparisonRangeToSource(target, blockRanges);
        return range ? { ...target, ...range } : null;
    }
    return null;
}

// Re-locates a selection read from an older document with the same text and
// quote matching the local annotation store applies to saved highlights. The
// store here is in memory and only ever holds this one draft.
async function relocateMarkdownAnnotation(markdown, annotation) {
    const text = String(annotation?.text || '');
    if (typeof markdown !== 'string' || !text.trim()) return null;
    const ranges = Array.isArray(annotation?.ranges) ? annotation.ranges : [];
    const draft = {
        id: 'mktero-relocation',
        source: 'markdown',
        type: 'highlight',
        text,
        comment: '',
        color: '#ffd400',
        ranges: ranges.length ? ranges : [{ from: 0, to: 1 }],
        ...(annotation?.textQuote ? { textQuote: annotation.textQuote } : {}),
    };
    let stored = [draft];
    const matcher = new MarkdownLocalAnnotations({
        store: {
            get: async () => stored,
            put: async (_itemID, annotations) => {
                stored = annotations;
            },
        },
    });
    try {
        const result = await matcher.resolve('relocation', markdown);
        const [match] = result.matched;
        if (!match?.ranges?.length) return null;
        // Unique text alone can be the wrong passage: the selected words may
        // have been deleted and the same words exist elsewhere. When both
        // sides of the saved quote disagree with the new place, refuse.
        if (annotation?.textQuote && !quoteContextAgrees(
            annotation.textQuote,
            createMarkdownAnnotationTextQuote(markdown, match.ranges)
        )) {
            return null;
        }
        const { textQuote: _staleQuote, ...withoutQuote } = annotation;
        return {
            ...withoutQuote,
            ranges: match.ranges.map(range => ({
                from: range.from,
                to: range.to,
            })),
        };
    }
    catch {
        return null;
    }
    finally {
        matcher.dispose();
    }
}

// The saved quote is the text around the selection when it was made. One side
// still agreeing is enough, since an edit next to the selection changes only
// that side. A side that was empty (document start or end) agrees.
const QUOTE_CONTEXT_CHARS = 16;

function quoteContextAgrees(saved, current) {
    if (!current) return false;
    const normalize = value => String(value || '').replace(/\s+/gu, ' ').trim();
    const prefix = normalize(saved.prefix).slice(-QUOTE_CONTEXT_CHARS);
    const suffix = normalize(saved.suffix).slice(0, QUOTE_CONTEXT_CHARS);
    const prefixAgrees = !prefix
        || normalize(current.prefix).endsWith(prefix);
    const suffixAgrees = !suffix
        || normalize(current.suffix).startsWith(suffix);
    return prefixAgrees || suffixAgrees;
}

function mapComparisonAnnotationToSource(annotation, blockRanges) {
    const ranges = Array.isArray(annotation?.ranges)
        ? annotation.ranges.map(range => (
            mapComparisonRangeToSource(range, blockRanges)
        ))
        : [];
    return ranges.length && ranges.every(Boolean)
        ? { ...annotation, ranges }
        : null;
}

function orderedAnnotationEntries(annotationOverlay) {
    const matched = Array.isArray(annotationOverlay?.matched)
        ? annotationOverlay.matched
            .filter(isAnnotationEntry)
            .map(annotation => ({ annotation, matched: true }))
        : [];
    const unmatched = Array.isArray(annotationOverlay?.unmatched)
        ? annotationOverlay.unmatched
            .filter(isAnnotationEntry)
            .map(annotation => ({ annotation, matched: false }))
        : [];
    return [...matched, ...unmatched].sort((left, right) => (
        comparePdfAnnotations(left.annotation, right.annotation)
    ));
}

function firstAnnotationOffset(annotation, markdownLength) {
    if (!Number.isInteger(markdownLength) || markdownLength < 0) return null;
    for (const range of annotation?.ranges || []) {
        if (Number.isInteger(range?.from)
            && Number.isInteger(range?.to)
            && range.from >= 0
            && range.to > range.from
            && range.to <= markdownLength) {
            return range.from;
        }
    }
    return null;
}

function isAnnotationEntry(annotation) {
    return Boolean(annotation && typeof annotation === 'object');
}

function mapAnnotationOverlay(annotationOverlay, annotationID, transform) {
    const targetID = String(annotationID || '');
    return transformAnnotationOverlay(annotationOverlay, annotations => (
        annotations.map(annotation => (
            String(annotation?.id || '') === targetID
                ? transform(annotation)
                : annotation
        ))
    ));
}

function appendMatchedAnnotation(annotationOverlay, annotation) {
    const overlay = annotationOverlay || createEmptyAnnotationOverlay();
    return {
        ...overlay,
        matched: [
            ...(overlay.matched || []).filter(item => item.id !== annotation.id),
            annotation,
        ],
        unmatched: (overlay.unmatched || []).filter(item => item.id !== annotation.id),
    };
}

// The ids a grouped action reports reaching, or just the one it was asked
// about when the action reports nothing.
function reachedAnnotationIDs(reached, annotationID) {
    const ids = Array.isArray(reached)
        ? reached.map(id => String(id || '')).filter(Boolean)
        : [];
    return ids.length ? ids : [String(annotationID || '')];
}

function findOverlayAnnotation(annotationOverlay, annotationID) {
    const targetID = String(annotationID || '');
    return [
        ...(annotationOverlay?.matched || []),
        ...(annotationOverlay?.unmatched || []),
    ].find(annotation => String(annotation?.id || '') === targetID) || null;
}

function isMarkdownAnnotation(annotation) {
    return annotation?.source === 'markdown';
}

function annotationUnavailableLabelKey(annotation) {
    if (annotation?.reason === 'translation-unmapped') return 'viewer.noteUnmappedTranslation';
    return annotation?.reason === 'ambiguous'
        ? 'viewer.noteAmbiguous'
        : 'viewer.noteUnavailable';
}

function annotationUpdate(annotation, changes) {
    return {
        ...changes,
        text: annotation.text,
        ranges: annotation.ranges,
    };
}

function transformAnnotationOverlay(annotationOverlay, transform) {
    const overlay = annotationOverlay || createEmptyAnnotationOverlay();
    return {
        ...overlay,
        matched: transform(overlay.matched || []),
        unmatched: transform(overlay.unmatched || []),
    };
}

function appendChildren(parent, ...children) {
    for (const child of children) parent.appendChild(child);
}

function isAvailableTranslationStatus(status) {
    return status === 'ready' || status === 'partial';
}

function hasAvailableTranslation(model) {
    return isAvailableTranslationStatus(model?.translationStatus)
        || model?.translationStatus === 'loading'
            && Array.isArray(model.translationBlocks)
            && model.translationBlocks.length > 0
            && typeof model.translatedMarkdown === 'string'
            && typeof model.comparisonMarkdown === 'string';
}

function isCurrentDocumentTranslated(model) {
    return model.translationStatus === 'ready'
        && isSupportedAITargetLanguage(model.translationTargetLanguage)
        && !model.translationUntranslatedBlockIDs?.length
        && !model.translationFailedBlocks?.length
        && (!model.translationTotalBlocks || model.translationCompletedBlocks === model.translationTotalBlocks);
}

function followWorkFinished(model) {
    return isCurrentDocumentTranslated(model)
        || (model.translationStatus === 'partial' && !model.translationUntranslatedBlockIDs?.length
            && Boolean(model.translationFailedBlocks?.length));
}

function hasCompleteTranslation(model) {
    return hasVisibleCompleteTranslation(model)
        || normalizedCachedTranslationLanguages(
            model?.translationCachedLanguages
        ).length > 0;
}

function hasVisibleCompleteTranslation(model) {
    return (model?.translationStatus === 'ready'
            || model?.translationStatus === 'loading'
                && !model.translationUntranslatedBlockIDs?.length
                && (model.translationFailedBlocks || []).length === 0)
        && hasAvailableTranslation(model);
}

function outdatedTranslationLanguage(model) {
    const outdated = normalizedCachedTranslationLanguages(
        model.translationOutdatedLanguages
    );
    const requested = model.translationRequestedTargetLanguage
        || model.translationHintTargetLanguage;
    const visible = hasAvailableTranslation(model)
        ? model.translationTargetLanguage
        : '';
    return [requested, model.translationConfiguredTargetLanguage].find(language => (
        outdated.includes(language)
        && language !== visible
        && !model.translationCachedLanguages?.includes(language)
        && !model.translationPartialLanguages?.includes(language)
    )) || '';
}

function hasTranslationLanguageMismatch(model) {
    const configured = String(
        model?.translationConfiguredTargetLanguage || ''
    );
    const visible = String(model?.translationTargetLanguage || '');
    return Boolean(configured && visible && configured !== visible);
}

function translationActionLabelKey(model) {
    if (model?.translationStatus === 'loading') {
        return 'ai.cancelDocumentTranslation';
    }
    if (model?.translationUntranslatedBlockIDs?.length) return 'ai.finishDocument';
    if (model?.translationStatus === 'partial') return 'ai.retryDocumentTranslation';
    if (hasTranslationLanguageMismatch(model)) return 'ai.translateDocument';
    return isAvailableTranslationStatus(model?.translationStatus)
        ? 'ai.translatedDocument'
        : 'ai.translateDocument';
}

function translationLanguageMessageKey(language) {
    return {
        'zh-CN': 'preferences.ai.language.zhCN',
        'zh-TW': 'preferences.ai.language.zhTW',
        'ja-JP': 'preferences.ai.language.jaJP',
        'ko-KR': 'preferences.ai.language.koKR',
        'es-ES': 'preferences.ai.language.esES',
        'fr-FR': 'preferences.ai.language.frFR',
        'pt-BR': 'preferences.ai.language.ptBR',
    }[String(language || '')] || '';
}

function normalizedCachedTranslationLanguages(values) {
    if (!Array.isArray(values)) return [];
    return [...new Set(values.map(value => String(value || '').trim()))]
        .filter(isSupportedAITargetLanguage);
}

function normalizedTranslationLanguage(language) {
    const normalized = String(language || '').trim();
    return isSupportedAITargetLanguage(normalized) ? normalized : '';
}

function createFontOptions(definitions) {
    return Object.freeze(definitions.map(([value, labelKey, family]) => (
        Object.freeze({ value, labelKey, family })
    )));
}

function visibleTranslationFailureRanges(model) {
    const view = model.translationView || 'original';
    return translationFailureRangesForView(model, view)
        .map(failure => ({ id: failure.id, from: failure.from }))
        .sort((left, right) => left.from - right.from);
}

function displayedSourceRange(block, view) {
    if (view === 'translated') return { from: block.translatedFrom, to: block.translatedTo };
    if (view === 'compare') return { from: block.comparisonSourceFrom, to: block.comparisonSourceTo };
    return { from: block.sourceFrom ?? block.from, to: block.sourceTo ?? block.to };
}

function translationFailureRangesForView(model, view, includeUntranslated = false) {
    const rangesByID = new Map(
        (model.translationBlockRanges || []).map(range => [range.id, range])
    );
    const failures = [...(model.translationFailedBlocks || [])];
    if (includeUntranslated) {
        for (const id of model.translationUntranslatedBlockIDs || []) failures.push({ id, silent: true });
    }
    return failures.flatMap(failure => {
        const block = rangesByID.get(failure.id);
        if (!block) return [];
        const { from, to } = displayedSourceRange(block, view);
        return Number.isSafeInteger(from)
            && Number.isSafeInteger(to)
            && to > from
            ? [{ id: failure.id, from, to, ...(failure.silent ? { silent: true } : {}) }]
            : [];
    });
}

function resolveZipPath(basePath, relativePath) {
    const segments = `${basePath}/${relativePath}`.split('/');
    const resolved = [];
    for (const segment of segments) {
        if (!segment || segment === '.') continue;
        if (segment === '..') {
            resolved.pop();
            continue;
        }
        resolved.push(segment);
    }
    return resolved.join('/');
}

function normalizeZipPath(path) {
    return resolveZipPath('', String(path).replace(/\\/g, '/'));
}

function sanitizeSnapshotFragment(fragment, snapshotURLs) {
    for (const element of fragment.querySelectorAll?.(
        'script,iframe,object,embed,form,style,svg,base,meta,link,video,audio,source,track'
    ) || []) {
        element.remove();
    }
    for (const element of fragment.querySelectorAll?.('*') || []) {
        for (const attribute of [...element.attributes || []]) {
            const name = attribute.name.toLowerCase();
            const value = attribute.value;
            if (name.startsWith('on')) {
                element.removeAttribute(attribute.name);
                continue;
            }
            if (name === 'style'
                || name === 'srcset'
                || name === 'formaction'
                || name === 'poster'
                || name === 'xlink:href') {
                element.removeAttribute(attribute.name);
                continue;
            }
            if (name === 'href' && !isSafeSnapshotLinkURL(value)) {
                element.removeAttribute(attribute.name);
                continue;
            }
            if (name === 'src') {
                element.removeAttribute(attribute.name);
            }
        }
        if (element.localName?.toLowerCase() === 'img') {
            const attachmentKey = element.getAttribute('data-attachment-key');
            const imageURL = snapshotURLs.get(String(attachmentKey || ''));
            if (imageURL) {
                element.setAttribute('src', imageURL);
            }
            else if (attachmentKey) {
                element.removeAttribute('src');
            }
        }
    }
}

function isSafeSnapshotLinkURL(value) {
    const source = String(value || '').trim();
    return /^https?:\/\//i.test(source)
        || /^zotero:\/\//i.test(source)
        || source.startsWith('#');
}

// 'back' for Alt+Left / Cmd+[, 'forward' for Alt+Right / Cmd+], else false.
// The window-level listener sees keys pressed anywhere in the window, so a
// caret that belongs to a field keeps the chord: Alt+Arrow and Cmd+bracket are
// text editing chords there.
const TEXT_INPUT_TYPES = new Set([
    'text',
    'search',
    'email',
    'url',
    'tel',
    'password',
    'number',
    'date',
    'datetime-local',
    'month',
    'time',
    'week',
]);

function isVisibleChromeElement(element) {
    if (!element || element.isConnected === false) return false;
    const origin = element.nodeType === 1 ? element : element.parentElement;
    if (!origin) return false;
    for (let current = origin; current?.nodeType === 1; current = current.parentElement) {
        const hidden = current.getAttribute?.('hidden');
        if (current.hidden === true || hidden === '' || hidden === 'true'
            || current.getAttribute?.('collapsed') === 'true'
            || current.getAttribute?.('aria-hidden') === 'true') {
            return false;
        }
        try {
            const style = current.ownerDocument?.defaultView?.getComputedStyle?.(current)
                || current.style;
            if (style?.display === 'none'
                || style?.visibility === 'hidden'
                || style?.visibility === 'collapse') {
                return false;
            }
        }
        catch {
            return false;
        }
    }
    return true;
}

function isTextEditingOrigin(element) {
    if (!element) return false;
    if (element.isContentEditable) return true;
    const tagName = String(element.tagName || '').toUpperCase();
    if (['TEXTAREA', 'TEXTBOX', 'SELECT'].includes(tagName)) return true;
    if (tagName !== 'INPUT') return false;
    return TEXT_INPUT_TYPES.has(String(element.type || 'text').toLowerCase());
}

// The parent window's active element is the frame, not the caret inside it.
function isExternalTextFocus(element) {
    if (!element || element.nodeType !== 1) return false;
    if (isTextEditingOrigin(element)) return true;
    const tagName = String(element.localName || '').toLowerCase();
    if (tagName === 'iframe' || tagName === 'browser' || tagName === 'frame') {
        return true;
    }
    return typeof element.closest === 'function'
        && Boolean(element.closest('note-editor'));
}

// Alt+Arrow is the history chord on Windows and Linux, Cmd+bracket on macOS.
// The bracket is matched by position as well as by character: a layout or an
// input method can report a different `key` for the same physical press.
function navigationChord(event) {
    const altOnly = event.altKey
        && !event.ctrlKey
        && !event.metaKey
        && !event.shiftKey;
    const metaOnly = event.metaKey
        && !event.altKey
        && !event.ctrlKey
        && !event.shiftKey;
    const key = String(event.key || '');
    const code = String(event.code || '');
    if (altOnly && key === 'ArrowLeft'
        || metaOnly && (key === '[' || code === 'BracketLeft')) {
        return 'back';
    }
    if (altOnly && key === 'ArrowRight'
        || metaOnly && (key === ']' || code === 'BracketRight')) {
        return 'forward';
    }
    return false;
}

const LANDMARK_FILTER_FIGURE = 'figure';
const LANDMARK_FILTER_NOTE = 'note';

function consumeDocumentSearchShortcut(event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
}

function isDocumentSearchOpenShortcut(event) {
    return isModifiedKey(event, 'f') && !event.shiftKey;
}

function isDocumentSearchNextShortcut(event) {
    return (event.key === 'F3' && !event.shiftKey)
        || isModifiedKey(event, 'g') && !event.shiftKey;
}

function isDocumentSearchPreviousShortcut(event) {
    return (event.key === 'F3' && event.shiftKey)
        || isModifiedKey(event, 'g') && event.shiftKey;
}

function isModifiedKey(event, key) {
    const eventKey = String(event.key || '').toLowerCase();
    const code = String(event.code || '').toLowerCase();
    return (eventKey === key || code === `key${key}`)
        && (event.metaKey || event.ctrlKey)
        && !event.altKey;
}
