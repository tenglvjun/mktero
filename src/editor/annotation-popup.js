import { createAnchoredPopup } from './anchored-popup.js';
import { appendSelectionMath } from './rendered-markdown-dom.js';
import {
    bareSelectionFormulaPatterns,
    selectionTranslationInput,
    translationResultMathSegments,
} from './selection-translation-math.js';
import {
    MAX_PDF_ANNOTATION_TEXT_LENGTH,
    ZOTERO_ANNOTATION_COLORS,
} from '../core/pdf-annotation.js';
import {
    createLucideIcon,
    LUCIDE_ICONS,
} from '../icons/lucide-icon.js';
import { createLocalization } from '../i18n/localization.js';
import {
    annotationPageLabel,
    safeAnnotationColor,
} from './pdf-annotations.js';

const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const ANNOTATION_TYPES = [
    ['highlight', LUCIDE_ICONS.annotationHighlight],
    ['underline', LUCIDE_ICONS.annotationUnderline],
];
const ANNOTATION_HOVER_OPEN_DELAY_MS = 220;
const SELECTION_TRANSLATION_DELAY_MS = 250;
const ANNOTATION_ERROR_KEYS = new Map([
    ['MKTERO_PDF_TEXT_NOT_FOUND', 'annotation.pdfTextNotFound'],
    ['MKTERO_PDF_TEXT_AMBIGUOUS', 'annotation.pdfTextAmbiguous'],
    ['MKTERO_PDF_READER_UNAVAILABLE', 'annotation.pdfReaderUnavailable'],
    ['MKTERO_PDF_TEXT_SEARCH_TIMEOUT', 'annotation.pdfTextSearchTimeout'],
    ['MKTERO_ANNOTATION_TOO_MANY_SEGMENTS', 'annotation.tooManySegments'],
    ['MKTERO_NOTE_EDITOR_UNAVAILABLE', 'notes.addToNoteNeedsNote'],
    ['MKTERO_NOTE_TARGET_CHANGED', 'notes.addToNoteTargetChanged'],
    ['MKTERO_NOTE_ANNOTATION_NOT_IN_PDF', 'notes.addToNoteNotInPDF'],
    ['MKTERO_NOTE_SELECTION_NOT_LOCATED', 'notes.addToNoteNotLocated'],
]);
const SELECTION_TRANSLATION_ERROR_KEYS = new Map([
    ['AI_CONFIGURATION_ERROR', 'ai.configurationRequired'],
    ['AI_AUTH_ERROR', 'ai.authenticationFailed'],
    ['AI_RATE_LIMITED', 'ai.rateLimited'],
    ['AI_REQUEST_TIMEOUT', 'ai.requestTimedOut'],
    ['AI_INPUT_TOO_LARGE', 'ai.selectionTranslationTooLong'],
    ['AI_RESPONSE_TOO_LARGE', 'ai.responseTooLarge'],
]);

export function createAnnotationPopup(parent, {
    localization = createLocalization(),
    createMarkdownAnnotation,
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
    addSelectionToNote,
    onNoteEditorClose,
    copyQuote,
    onSourceNavigationError,
    onDetachedActionError,
} = {}) {
    const t = localization.t.bind(localization);
    const ownerWindow = parent.ownerDocument.defaultView;
    const anchoredPopup = createAnchoredPopup(parent, {
        className: 'mktero-annotation-popup',
        idPrefix: 'mktero-annotation-popup',
    });
    let selectionLocked = false;
    let popupGeneration = 0;
    let hoverOpenTimer = null;
    let hoverOpenAnchor = null;
    let activeSelectionTranslationCancel = null;
    let saveNoteBeforeDismiss = null;
    let selectionHintOpen = false;
    let annotationOverlay;
    let activeActions = null;
    // A live region inserted together with its text may never be announced.
    // This one exists for the popup's whole life, so a hint only changes the
    // text of a region the screen reader already tracks.
    const status = createVisuallyHiddenStatus(parent.ownerDocument);
    parent.appendChild(status);

    const cancelScheduledOpen = anchor => {
        if (hoverOpenTimer === null
            || (anchor && hoverOpenAnchor !== anchor)) {
            return false;
        }
        ownerWindow.clearTimeout(hoverOpenTimer);
        hoverOpenTimer = null;
        hoverOpenAnchor = null;
        return true;
    };
    const isSelectionOpen = () => (
        selectionLocked && anchoredPopup.isOpen()
    );
    const isNoteOpen = () => (
        saveNoteBeforeDismiss !== null && anchoredPopup.isOpen()
    );
    const isSelectionHintOpen = () => (
        selectionHintOpen && anchoredPopup.isOpen()
    );
    const isEditing = () => Boolean(activeActions && !activeActions.hover);

    const cancelActiveSelectionTranslation = () => {
        const cancel = activeSelectionTranslationCancel;
        activeSelectionTranslationCancel = null;
        cancel?.();
    };

    const close = ({ saveNote = false } = {}) => {
        const save = saveNote ? saveNoteBeforeDismiss : null;
        const noteWasOpen = saveNoteBeforeDismiss !== null;
        saveNoteBeforeDismiss = null;
        cancelScheduledOpen();
        cancelActiveSelectionTranslation();
        selectionLocked = false;
        anchoredPopup.close();
        if (noteWasOpen) onNoteEditorClose?.();
        save?.();
    };
    const openPopup = (options, { lockSelection = false } = {}) => {
        popupGeneration++;
        anchoredPopup.open(options);
        selectionLocked = lockSelection && anchoredPopup.isOpen();
    };
    // The anchored popup can also close a note editor by itself, on Escape or
    // when focus leaves it. Without this, the pending save survives the editor
    // and the next outside click writes a note the reader already dismissed.
    const dismissNoteEditor = reason => {
        const save = saveNoteBeforeDismiss;
        if (!save) return;
        saveNoteBeforeDismiss = null;
        onNoteEditorClose?.();
        if (reason !== 'escape') save();
    };

    const openNote = ({ anchor, annotation, comment, errorText }) => {
        if (!annotation) return;
        close();
        openPopup({
            anchor,
            label: t('annotation.noteEditor'),
            popupClassName: 'mktero-annotation-popup--note-editor',
            renderContent({ document, reposition }) {
                const generation = popupGeneration;
                const editor = createAnnotationNoteEditor(
                    document,
                    annotation,
                    t,
                    {
                        comment,
                        errorText,
                        saveComment: typeof updateAnnotationComment === 'function'
                            ? comment => updateAnnotationComment(
                                annotation.id,
                                comment
                            )
                            : undefined,
                        close,
                        copyQuote,
                        reopen: (failedComment, failedError) => openNote({
                            anchor,
                            annotation,
                            comment: failedComment,
                            errorText: failedError,
                        }),
                        canRestore: () => generation === popupGeneration && status.isConnected,
                        onDetachedActionError,
                        reposition,
                    }
                );
                saveNoteBeforeDismiss = editor.saveIfChanged;
                return editor.form;
            },
            focusContent: focusNoteInput,
            onClose: dismissNoteEditor,
        });
    };
    const openDraftNote = ({
        anchor,
        annotation,
        selectionContext,
        comment,
        errorText,
    }) => {
        if (!annotation) return;
        close();
        openPopup({
            anchor,
            label: t('annotation.noteEditor'),
            popupClassName: 'mktero-annotation-popup--note-editor',
            renderContent({ document, reposition }) {
                const generation = popupGeneration;
                const editor = createAnnotationNoteEditor(
                    document,
                    annotation,
                    t,
                    {
                        comment,
                        errorText,
                        saveComment: typeof createMarkdownAnnotation === 'function'
                            ? comment => createMarkdownAnnotation({
                                ...annotation,
                                comment,
                            }, selectionContext)
                            : undefined,
                        close,
                        copyQuote: selectionContext?.rangesAreSource ? undefined : copyQuote,
                        reopen: (failedComment, failedError) => openDraftNote({
                            anchor,
                            annotation,
                            selectionContext,
                            comment: failedComment,
                            errorText: failedError,
                        }),
                        canRestore: () => generation === popupGeneration && status.isConnected,
                        onDetachedActionError,
                        reposition,
                    }
                );
                saveNoteBeforeDismiss = editor.saveIfChanged;
                return editor.form;
            },
            focusContent: focusNoteInput,
            onClose: dismissNoteEditor,
        });
    };

    const savedActions = ({ document, close, reposition }, { anchor, annotation }) => {
        const initialID = annotation.id;
        // The local ID carries every synchronized page part and their ownership.
        const actionID = id => annotation.source === 'markdown' ? initialID : id;
        const findCurrent = () => {
            const aliases = getSynchronizedAnnotationIDs?.(initialID) || [];
            for (const id of [...aliases, initialID]) {
                const match = annotationOverlay?.matched?.find(entry => entry.id === id)
                    || annotationOverlay?.unmatched?.find(entry => entry.id === id);
                if (match) return match;
            }
            return null;
        };
        const controls = createAnnotationActions(document, findCurrent() || annotation, t, {
            changeAnnotationColor: typeof changeAnnotationColor === 'function'
                ? (id, color) => changeAnnotationColor(actionID(id), color)
                : undefined,
            deleteAnnotation: typeof deleteAnnotation === 'function'
                ? id => deleteAnnotation(actionID(id))
                : undefined,
            openNote(current) {
                close();
                openNote({ anchor: actions.anchor, annotation: { ...current, id: actionID(current.id) } });
            },
            addToNote: typeof addAnnotationToNote === 'function'
                ? current => ({
                    state: noteState(addToNoteState, current),
                    run: targetIdentity => addAnnotationToNote(current.id, targetIdentity),
                })
                : undefined,
            viewInPDF: typeof openAnnotationInPDF === 'function'
                ? async current => {
                    try {
                        await openAnnotationInPDF(current.id);
                    }
                    catch (error) {
                        onSourceNavigationError?.(error);
                        throw error;
                    }
                }
                : undefined,
            viewInPDFReportsErrors: typeof onSourceNavigationError === 'function',
            onDetachedActionError,
            close,
            reposition,
        });
        const actions = {
            ...controls,
            anchor,
            refresh() {
                const current = findCurrent();
                if (!current) {
                    // The local row can disappear before the PDF overlay publishes its key.
                    return controls.annotation().source === 'markdown'
                        && Boolean(getSynchronizedAnnotationIDs?.(initialID)?.length);
                }
                controls.update(current);
                return true;
            },
        };
        return actions;
    };

    // Both sides of the reader use this toolbar. A translated selection
    // supplies an already-resolved original and never starts an AI request.
    const renderSelectionActions = (context, {
        anchor, selection, selectionContext, copyTarget, sourceLocation,
        canCopySource, onOpenNote, originalResult, getTranslationMath, canAnnotate = true, registerPopupCancel,
        onEdit,
    }) => {
        const { document, close, reposition } = context;
        popupGeneration++;
        const annotation = selection && {
            ...selection, source: 'markdown', type: 'highlight', comment: '',
            color: ZOTERO_ANNOTATION_COLORS[0].value,
        };
        let cancelTranslation;
        const content = createMarkdownSelectionActions(document, annotation, t, {
            selectionContext,
            createMarkdownAnnotation: annotation && canAnnotate && typeof createMarkdownAnnotation === 'function'
                ? draft => createMarkdownAnnotation(draft, selectionContext) : undefined,
            translateSelection: originalResult ? undefined : translateSelection,
            getTranslationMath,
            cancelSelectionTranslation, shouldAutoTranslateSelection, copySelectionTranslation,
            registerPopupCancel(cancel) {
                cancelTranslation = cancel;
                registerPopupCancel?.(cancel);
            },
            copySourcedMarkdown: canCopySource && typeof copySourcedMarkdown === 'function'
                ? () => copySourcedMarkdown(copyTarget, selectionContext) : undefined,
            viewPDFSource: sourceLocation && typeof openSourceLocation === 'function'
                ? async () => {
                    try {
                        await openSourceLocation(sourceLocation);
                    }
                    catch (error) {
                        onSourceNavigationError?.(error);
                        throw error;
                    }
                } : undefined,
            viewPDFSourceReportsErrors: typeof onSourceNavigationError === 'function',
            addToNote: typeof addSelectionToNote === 'function'
                ? {
                    state: annotation ? noteState(addToNoteState, null) : { status: 'hidden' },
                    run: targetIdentity => addSelectionToNote(annotation, selectionContext, targetIdentity),
                } : undefined,
            openNote() {
                if (!annotation) return;
                onOpenNote?.();
                close();
                openDraftNote({ anchor, annotation, selectionContext });
            },
            onCreated(saved, focus) {
                if (!saved?.id) return close();
                cancelTranslation?.();
                const actions = savedActions(context, { anchor, annotation: saved });
                if (originalResult) {
                    // Keep the source preview and its scroll position mounted.
                    for (const child of [...content.children]) {
                        if (child !== originalResult.element) child.remove();
                    }
                    actions.element.className = 'mktero-markdown-selection-toolbar';
                    content.prepend(actions.element);
                }
                else {
                    content.parentElement.setAttribute('aria-label', t('annotation.actions'));
                    content.replaceWith(actions.element);
                }
                onEdit?.(actions);
                if (focus) actions.focusColor();
                reposition();
            },
            originalResult, close, reposition, onDetachedActionError,
        });
        return content;
    };

    const openSelection = options => {
        if (!options.selection) return;
        cancelScheduledOpen();
        let cancelSelectionPopup = null;
        openPopup({
            anchor: options.anchor,
            label: t('annotation.selectionActions'),
            popupClassName: 'mktero-annotation-popup--actions',
            dismissOnMouseLeave: false,
            onClose: () => {
                activeActions = null;
                cancelSelectionPopup?.();
                if (activeSelectionTranslationCancel === cancelSelectionPopup) {
                    activeSelectionTranslationCancel = null;
                }
            },
            renderContent: context => renderSelectionActions(context, {
                ...options,
                registerPopupCancel: cancel => { cancelSelectionPopup = cancel; },
                onEdit(actions) {
                    selectionLocked = false;
                    activeActions = actions;
                },
            }),
        }, { lockSelection: true });
        if (cancelSelectionPopup) activeSelectionTranslationCancel = cancelSelectionPopup;
    };
    const openSelectionHint = ({ anchor }) => {
        if (!anchor) return;
        cancelScheduledOpen();
        const message = t('annotation.originalTextOnly');
        openPopup({
            anchor,
            label: t('annotation.originalTextOnlyLabel'),
            popupClassName: 'mktero-annotation-popup--hint',
            dismissOnMouseLeave: false,
            onClose: () => {
                selectionHintOpen = false;
                status.textContent = '';
            },
            renderContent({ document }) {
                const hint = document.createElementNS(XHTML_NAMESPACE, 'div');
                hint.className = 'mktero-annotation-selection-hint';
                hint.textContent = message;
                return hint;
            },
        });
        selectionHintOpen = anchoredPopup.isOpen();
        if (selectionHintOpen) status.textContent = message;
    };
    const openActions = ({ anchor, annotation, focus = false, hover = false, findAnchor }) => {
        if (!annotation) return;
        cancelScheduledOpen();
        if (activeActions?.hover && !hover) close();
        openPopup({
            anchor,
            label: t('annotation.actions'),
            popupClassName: 'mktero-annotation-popup--actions',
            dismissOnMouseLeave: hover,
            onClose: () => { activeActions = null; },
            renderContent(context) {
                activeActions = Object.assign(savedActions(context, { anchor, annotation }), { hover, findAnchor });
                return activeActions.element;
            },
            focusContent: focus ? () => activeActions?.focusColor() : undefined,
        });
    };
    const scheduleOpenActions = ({ anchor, annotation, beforeOpen, findAnchor }) => {
        if (!anchor || !annotation || isSelectionOpen() || isNoteOpen() || isEditing()) return;
        if (hoverOpenTimer !== null && hoverOpenAnchor === anchor) return;
        cancelScheduledOpen();
        hoverOpenAnchor = anchor;
        hoverOpenTimer = ownerWindow.setTimeout(() => {
            hoverOpenTimer = null;
            hoverOpenAnchor = null;
            if (isSelectionOpen() || isNoteOpen() || isEditing() || !anchor.isConnected) return;
            beforeOpen?.();
            openActions({ anchor, annotation, hover: true, findAnchor });
        }, ANNOTATION_HOVER_OPEN_DELAY_MS);
    };

    return {
        open: openNote,
        openNote,
        openSelection,
        renderSelectionActions,
        openSelectionHint,
        openActions,
        scheduleOpenActions,
        cancelScheduledOpen,
        close,
        scheduleClose() {
            if (!isEditing()) anchoredPopup.scheduleClose();
        },
        cancelClose: anchoredPopup.cancelClose,
        isSelectionOpen,
        isSelectionHintOpen,
        isNoteOpen,
        isEditing,
        refreshOverlay(overlay) {
            annotationOverlay = overlay;
            if (activeActions && !activeActions.refresh()) close();
        },
        refreshNoteTarget() {
            activeActions?.refreshNoteTarget();
        },
        refreshAnchor() {
            if (!activeActions?.findAnchor || activeActions.anchor?.isConnected) return;
            const anchor = activeActions.findAnchor(activeActions.annotation().id);
            if (!anchor) return;
            activeActions.anchor = anchor;
            anchoredPopup.setAnchor(anchor);
        },
        focusSelection: () => (isSelectionOpen() || isEditing()) && anchoredPopup.focusFirstControl(),
        contains: anchoredPopup.contains,
        destroy() {
            close();
            status.remove();
        },
    };
}

function createVisuallyHiddenStatus(document) {
    const status = document.createElementNS(XHTML_NAMESPACE, 'div');
    status.className = 'mktero-annotation-popup-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    for (const [property, value] of [
        ['position', 'absolute'],
        ['width', '1px'],
        ['height', '1px'],
        ['margin', '-1px'],
        ['padding', '0'],
        ['border', '0'],
        ['overflow', 'hidden'],
        ['clip', 'rect(0 0 0 0)'],
        ['clip-path', 'inset(50%)'],
        ['white-space', 'nowrap'],
    ]) {
        status.style.setProperty(property, value);
    }
    return status;
}

function createAnnotationMetadata(document, annotation, translate) {
    const metadata = document.createElementNS(XHTML_NAMESPACE, 'div');
    metadata.className = 'mktero-annotation-popup-metadata';
    const swatch = document.createElementNS(XHTML_NAMESPACE, 'span');
    swatch.className = 'mktero-annotation-popup-swatch';
    swatch.style.setProperty(
        '--mktero-annotation-color',
        safeAnnotationColor(annotation.color)
    );
    swatch.setAttribute('aria-hidden', 'true');
    metadata.appendChild(swatch);
    const pageLabel = annotationPageLabel(annotation);
    if (pageLabel) {
        const page = document.createElementNS(XHTML_NAMESPACE, 'span');
        page.className = 'mktero-annotation-popup-page';
        page.textContent = translate('annotation.page', {
            page: pageLabel,
        });
        metadata.appendChild(page);
    }
    return metadata;
}

function createAnnotationNoteEditor(
    document,
    annotation,
    translate,
    {
        comment,
        errorText = '',
        saveComment,
        copyQuote,
        close,
        reopen,
        canRestore,
        onDetachedActionError,
        reposition,
    }
) {
    const form = document.createElementNS(XHTML_NAMESPACE, 'form');
    form.className = 'mktero-annotation-note-editor';
    form.appendChild(createAnnotationMetadata(document, annotation, translate));

    const quote = document.createElementNS(XHTML_NAMESPACE, 'div');
    quote.className = 'mktero-annotation-note-quote';
    quote.textContent = String(annotation.text || '');
    form.appendChild(quote);

    const input = document.createElementNS(XHTML_NAMESPACE, 'textarea');
    input.className = 'mktero-annotation-note-input';
    input.maxLength = MAX_PDF_ANNOTATION_TEXT_LENGTH;
    input.setAttribute('aria-label', translate('annotation.noteInput'));
    input.setAttribute('placeholder', translate('annotation.notePlaceholder'));
    input.textContent = String(
        comment === undefined ? annotation.comment || '' : comment
    );
    const canUpdate = typeof saveComment === 'function';
    input.readOnly = !canUpdate;
    input.addEventListener('copy', event => {
        copyQuoteFromEmptyNoteInput(event, input, annotation, copyQuote);
    });
    form.appendChild(input);

    const error = document.createElementNS(XHTML_NAMESPACE, 'div');
    error.className = 'mktero-annotation-note-error';
    error.setAttribute('role', 'status');
    error.setAttribute('aria-live', 'polite');
    error.textContent = errorText;
    error.hidden = !errorText;

    const footer = document.createElementNS(XHTML_NAMESPACE, 'div');
    footer.className = 'mktero-annotation-note-footer';
    const cancelButton = document.createElementNS(XHTML_NAMESPACE, 'button');
    cancelButton.className = 'mktero-annotation-note-cancel';
    cancelButton.type = 'button';
    cancelButton.textContent = translate('annotation.cancelNote');
    cancelButton.addEventListener('click', close);
    const saveButton = document.createElementNS(XHTML_NAMESPACE, 'button');
    saveButton.className = 'mktero-annotation-note-save';
    saveButton.type = 'submit';
    saveButton.textContent = translate('annotation.saveNote');
    saveButton.disabled = !canUpdate;
    footer.append(cancelButton, saveButton);
    form.append(error, footer);

    let saving = null;
    const save = event => {
        event?.preventDefault?.();
        if (!canUpdate || saving) return saving;
        input.focus();
        input.readOnly = true;
        cancelButton.disabled = true;
        saveButton.disabled = true;
        error.hidden = true;
        saving = Promise.resolve()
            .then(() => saveComment(input.value))
            .then(() => {
                // The shared popup may already show newer content.
                if (form.isConnected) close?.();
            })
            .catch(cause => {
                error.textContent = annotationErrorMessage(
                    cause,
                    translate,
                    'annotation.noteSaveFailed'
                );
                error.hidden = false;
                if (form.isConnected) {
                    input.focus();
                }
                else {
                    queueMicrotask(() => {
                        if (canRestore()) reopen?.(input.value, error.textContent);
                        else onDetachedActionError?.(annotationErrorKey(cause, 'annotation.noteSaveFailed'), cause);
                    });
                }
                reposition?.();
            })
            .finally(() => {
                saving = null;
                input.readOnly = false;
                cancelButton.disabled = false;
                saveButton.disabled = false;
            });
        return saving;
    };

    form.addEventListener('submit', save);
    saveButton.addEventListener('click', save);
    // Dismissing the editor without Save keeps what the reader typed, but an
    // untouched editor writes nothing. A new draft would otherwise create
    // an annotation when the reader clicks away.
    const storedComment = String(annotation.comment || '').trim();
    const saveIfChanged = () => {
        const draft = input.value.trim();
        if (draft === storedComment) return null;
        return save();
    };
    return { form, save, saveIfChanged };
}

function createMarkdownSelectionActions(
    document,
    annotation,
    translate,
    {
        createMarkdownAnnotation,
        selectionContext,
        translateSelection,
        getTranslationMath,
        cancelSelectionTranslation,
        shouldAutoTranslateSelection,
        copySelectionTranslation,
        registerPopupCancel,
        originalResult,
        copySourcedMarkdown,
        viewPDFSource,
        viewPDFSourceReportsErrors = false,
        addToNote,
        openNote,
        onCreated,
        close,
        reposition,
        onDetachedActionError,
    }
) {
    const content = document.createElementNS(XHTML_NAMESPACE, 'div');
    content.className = [
        'mktero-annotation-actions',
        'mktero-markdown-selection-actions',
    ].join(' ');
    const toolbar = document.createElementNS(XHTML_NAMESPACE, 'div');
    toolbar.className = 'mktero-markdown-selection-toolbar';
    content.appendChild(toolbar);
    const controls = [];
    const error = document.createElementNS(XHTML_NAMESPACE, 'div');
    error.className = 'mktero-annotation-action-error';
    error.setAttribute('role', 'status');
    error.setAttribute('aria-live', 'polite');
    error.hidden = true;
    const canCreate = typeof createMarkdownAnnotation === 'function';
    const canTranslate = typeof translateSelection === 'function';
    const translation = document.createElementNS(XHTML_NAMESPACE, 'div');
    translation.className = 'mktero-selection-translation';
    translation.dataset.translationStatus = 'idle';
    const translationStatus = document.createElementNS(
        XHTML_NAMESPACE,
        'div'
    );
    translationStatus.className = 'mktero-selection-translation-status';
    translationStatus.setAttribute('role', 'status');
    translationStatus.setAttribute('aria-live', 'polite');
    const translationResult = document.createElementNS(
        XHTML_NAMESPACE,
        'div'
    );
    translationResult.className = 'mktero-selection-translation-result';
    translationResult.hidden = true;
    const translationError = document.createElementNS(
        XHTML_NAMESPACE,
        'div'
    );
    translationError.className = 'mktero-selection-translation-error';
    translationError.setAttribute('role', 'alert');
    translationError.hidden = true;
    const translationButtons = document.createElementNS(
        XHTML_NAMESPACE,
        'div'
    );
    translationButtons.className = 'mktero-selection-translation-actions';
    let translationStatusValue = 'idle';
    let translationRequestID = 0;
    let autoTranslateTimer = null;
    let translatedText = '';
    let sourceFormulas = [];
    let renderTimer = null;

    const clearRenderTimer = () => {
        if (renderTimer !== null) document.defaultView.clearTimeout(renderTimer);
        renderTimer = null;
    };
    const renderTranslation = () => {
        clearRenderTimer();
        const segments = translationResultMathSegments(translatedText, sourceFormulas);
        if (segments) {
            translationResult.replaceChildren();
            appendSelectionMath(translationResult, segments);
        }
        else translationResult.textContent = translatedText;
        translationResult.hidden = !translatedText;
    };

    const clearAutoTranslateTimer = () => {
        if (autoTranslateTimer === null) return;
        document.defaultView?.clearTimeout(autoTranslateTimer);
        autoTranslateTimer = null;
    };

    const createTranslationButton = (action, key, icon) => (
        createSelectionResultButton(document, action, translate(key), icon)
    );

    const translateButton = canTranslate
        ? createTranslationButton(
            'translate-selection',
            'ai.translateSelection',
            LUCIDE_ICONS.languages
        )
        : null;
    const cancelTranslationButton = canTranslate
        ? createTranslationButton(
            'cancel-selection-translation',
            'ai.cancelSelectionTranslation',
            LUCIDE_ICONS.x
        )
        : null;
    const retryTranslationButton = canTranslate
        ? createTranslationButton(
            'retry-selection-translation',
            'ai.retrySelectionTranslation',
            LUCIDE_ICONS.rotateCcw
        )
        : null;
    const retranslateButton = canTranslate
        ? createTranslationButton(
            'retranslate-selection',
            'ai.retranslateSelection',
            LUCIDE_ICONS.rotateCcw
        )
        : null;
    const copyTranslationButton = typeof copySelectionTranslation === 'function'
        ? createTranslationButton(
            'copy-selection-translation',
            'ai.copySelectionTranslation',
            LUCIDE_ICONS.copy
        )
        : null;

    const setTranslationStatus = status => {
        translationStatusValue = status;
        content.dataset.status = status;
        content.dataset.translationStatus = status;
        translation.dataset.status = status;
        translation.dataset.translationStatus = status;
        translationButtons.replaceChildren();
        translationStatus.textContent = '';
        translationError.hidden = true;
        translation.hidden = status === 'idle';
        translationResult.hidden = status !== 'success';
        if (translateButton) {
            translateButton.hidden = status !== 'idle';
            translateButton.disabled = status === 'loading';
        }
        if (status === 'loading') {
            translationStatus.textContent = translate(
                'ai.selectionTranslationLoading'
            );
            translationButtons.appendChild(cancelTranslationButton);
        }
        else if (status === 'error') {
            translationStatus.textContent = translate(
                'ai.selectionTranslationFailed'
            );
            translationButtons.appendChild(retryTranslationButton);
            translationError.hidden = !translationError.textContent
                || translationError.textContent === translationStatus.textContent;
        }
        else if (status === 'success') {
            translationStatus.textContent = translate(
                'ai.selectionTranslationLabel'
            );
            translationButtons.appendChild(retranslateButton);
            if (copyTranslationButton) {
                translationButtons.appendChild(copyTranslationButton);
            }
        }
        reposition?.();
    };

    // A translation that finishes during a save must not re-enable its controls.
    let actionPending = false;
    let translationBusy = false;
    const syncControlsDisabled = () => {
        for (const control of controls) {
            control.button.disabled = actionPending
                || translationBusy
                || !control.enabled;
        }
    };
    const setExistingControlsBusy = busy => {
        translationBusy = busy;
        syncControlsDisabled();
    };

    const startTranslation = async () => {
        if (!canTranslate || translationStatusValue === 'loading') return;
        clearAutoTranslateTimer();
        const requestID = ++translationRequestID;
        translatedText = '';
        translationResult.textContent = '';
        setExistingControlsBusy(true);
        setTranslationStatus('loading');
        try {
            const segments = getTranslationMath?.();
            sourceFormulas = bareSelectionFormulaPatterns(segments);
            const result = await translateSelection(
                segments ? selectionTranslationInput(segments) : annotation.text,
                selectionContext,
                {
                    onTextDelta(_chunk, accumulated) {
                        if (requestID !== translationRequestID) return;
                        translatedText = String(accumulated ?? '');
                        // Coalesce streamed math so several tokens in one paint
                        // do not each typeset the entire passage.
                        if (!/[$\\_^]/u.test(translatedText)) {
                            renderTranslation();
                            reposition?.();
                        }
                        else if (renderTimer === null) {
                            renderTimer = document.defaultView.setTimeout(() => {
                                renderTranslation();
                                reposition?.();
                            }, 80);
                        }
                    },
                },
            );
            if (requestID !== translationRequestID) return;
            const text = String(
                (typeof result === 'string' ? result : result?.text) || ''
            ).trim() || String(translatedText || '').trim();
            if (!text) {
                const emptyError = new Error('Selection translation was empty');
                emptyError.code = 'MKTERO_AI_SELECTION_TRANSLATION_EMPTY';
                throw emptyError;
            }
            translatedText = text;
            renderTranslation();
            translationRequestID += 1;
            setExistingControlsBusy(false);
            setTranslationStatus('success');
        }
        catch (cause) {
            if (requestID !== translationRequestID) return;
            const streamed = String(translatedText || '').trim();
            if (streamed && !isFatalSelectionTranslationError(cause)) {
                translationRequestID += 1;
                translatedText = streamed;
                renderTranslation();
                setExistingControlsBusy(false);
                setTranslationStatus('success');
                return;
            }
            translationRequestID += 1;
            translatedText = '';
            clearRenderTimer();
            translationResult.textContent = '';
            setExistingControlsBusy(false);
            translationError.textContent = annotationErrorMessage(
                cause,
                translate,
                'ai.selectionTranslationFailed'
            );
            setTranslationStatus('error');
        }
    };

    const cancelTranslation = () => {
        if (translationStatusValue !== 'loading') return;
        clearAutoTranslateTimer();
        translationRequestID += 1;
        cancelSelectionTranslation?.();
        translatedText = '';
        clearRenderTimer();
        translationResult.textContent = '';
        setExistingControlsBusy(false);
        setTranslationStatus('idle');
    };

    registerPopupCancel?.(() => {
        clearAutoTranslateTimer();
        cancelTranslation();
    });

    translateButton?.addEventListener('click', startTranslation);
    cancelTranslationButton?.addEventListener('click', cancelTranslation);
    retryTranslationButton?.addEventListener('click', startTranslation);
    retranslateButton?.addEventListener('click', startTranslation);
    copyTranslationButton?.addEventListener('click', async () => {
        try {
            await copySelectionTranslation(translatedText);
        }
        catch (cause) {
            translationError.textContent = annotationErrorMessage(
                cause,
                translate,
                'ai.selectionTranslationCopyFailed'
            );
            translationError.hidden = false;
            reposition?.();
        }
    });

    translation.append(
        translationStatus,
        translationResult,
        translationError,
        translationButtons
    );

    const run = async (
        action,
        errorKey = 'annotation.actionFailed',
        { errorReported = false, createButton } = {}
    ) => {
        if (actionPending || !toolbar.isConnected) return;
        const hadFocus = createButton && focusedIn(content) === createButton;
        actionPending = true;
        originalResult?.setBusy(true);
        syncControlsDisabled();
        error.hidden = true;
        try {
            const saved = await action();
            // The shared popup may already show a newer selection.
            if (!toolbar.isConnected) return;
            if (createButton) onCreated(saved, hadFocus && canRestoreActionFocus(createButton));
            else close?.();
        }
        catch (cause) {
            reportActionError(content, error, cause, errorKey, {
                translate, reposition, onDetachedActionError, errorReported,
            });
        }
        finally {
            actionPending = false;
            syncControlsDisabled();
            if (!error.hidden && hadFocus && canRestoreActionFocus(createButton)) {
                createButton.focus({ preventScroll: true });
            }
            originalResult?.setBusy(false);
        }
    };

    if (!originalResult?.blockOnly) {
        const picker = document.createElementNS(XHTML_NAMESPACE, 'div');
        picker.className = 'mktero-annotation-type-picker';
        picker.setAttribute('role', 'group');
        picker.setAttribute('aria-label', translate('annotation.type'));
        for (const [type, icon] of ANNOTATION_TYPES) {
            const button = document.createElementNS(XHTML_NAMESPACE, 'button');
            button.type = 'button';
            button.disabled = !canCreate;
            button.dataset.action = `annotation-type-${type}`;
            const label = translate(type === 'underline' ? 'annotation.addUnderline' : 'annotation.addHighlight');
            button.setAttribute('aria-label', label);
            button.title = label;
            button.appendChild(createLucideIcon(document, icon, { size: 18 }));
            // Keep the native selection in the reader during pointer activation.
            button.addEventListener('mousedown', event => {
                if (event.button === 0) event.preventDefault();
            });
            button.addEventListener('click', () => run(() => (
                createMarkdownAnnotation({ ...annotation, type })
            ), 'annotation.createFailed', { createButton: button }));
            controls.push({ button, enabled: canCreate });
            picker.appendChild(button);
        }
        toolbar.appendChild(picker);

        const noteButton = document.createElementNS(XHTML_NAMESPACE, 'button');
        noteButton.className = 'mktero-annotation-note-button';
        noteButton.type = 'button';
        noteButton.dataset.action = 'add-note';
        noteButton.setAttribute('aria-label', translate('annotation.addNote'));
        noteButton.setAttribute('title', translate('annotation.addNote'));
        noteButton.disabled = !canCreate;
        noteButton.appendChild(createLucideIcon(
            document,
            LUCIDE_ICONS.messageSquarePlus,
            { className: 'mktero-annotation-note-action-icon', size: 16 }
        ));
        noteButton.addEventListener('click', () => {
            if (noteButton.isConnected && !noteButton.disabled) openNote();
        });
        controls.push({ button: noteButton, enabled: canCreate });
        toolbar.appendChild(noteButton);
    }

    if (addToNote?.state?.status !== 'hidden' && addToNote) {
        const noteTarget = createAddToNoteControl(document, translate, {
            run: action => run(action, 'notes.addToNoteFailed'),
            explain: key => {
                error.textContent = translate(key);
                error.hidden = false;
                reposition?.();
            },
        });
        noteTarget.update(addToNote);
        controls.push({ button: noteTarget.button, enabled: true });
        toolbar.appendChild(noteTarget.button);
    }

    if (typeof viewPDFSource === 'function') {
        const sourceButton = document.createElementNS(XHTML_NAMESPACE, 'button');
        sourceButton.className = 'mktero-annotation-source-button';
        sourceButton.type = 'button';
        sourceButton.dataset.action = 'view-in-pdf';
        sourceButton.setAttribute('aria-label', translate('source.viewInPDF'));
        sourceButton.setAttribute('title', translate('source.viewInPDF'));
        sourceButton.appendChild(createLucideIcon(
            document,
            LUCIDE_ICONS.externalLink,
            { className: 'mktero-source-action-icon', size: 16 }
        ));
        sourceButton.addEventListener('click', () => run(
            viewPDFSource,
            'source.navigationFailed',
            { errorReported: viewPDFSourceReportsErrors }
        ));
        controls.push({ button: sourceButton, enabled: true });
        toolbar.appendChild(sourceButton);
    }

    if (typeof copySourcedMarkdown === 'function') {
        const copyButton = document.createElementNS(XHTML_NAMESPACE, 'button');
        copyButton.className = 'mktero-annotation-copy-button';
        copyButton.type = 'button';
        copyButton.dataset.action = 'copy-with-source';
        copyButton.setAttribute('aria-label', translate('evidence.copyWithSource'));
        copyButton.setAttribute('title', translate('evidence.copyWithSource'));
        copyButton.appendChild(createLucideIcon(
            document,
            LUCIDE_ICONS.copy,
            { className: 'mktero-evidence-copy-icon', size: 16 }
        ));
        copyButton.addEventListener('click', () => run(
            copySourcedMarkdown,
            'evidence.copyFailed'
        ));
        controls.push({ button: copyButton, enabled: true });
        toolbar.appendChild(copyButton);
    }
    if (canTranslate) {
        controls.push({ button: translateButton, enabled: true });
        toolbar.appendChild(translateButton);
        content.appendChild(translation);
        setTranslationStatus('idle');
        if (shouldAutoTranslateSelection?.() === true) {
            autoTranslateTimer = document.defaultView?.setTimeout(
                startTranslation,
                SELECTION_TRANSLATION_DELAY_MS
            ) ?? null;
        }
    }
    if (!toolbar.childElementCount) toolbar.remove();
    if (originalResult) content.appendChild(originalResult.element);
    content.appendChild(error);
    return content;
}

export function createSelectionResultButton(document, action, label, icon) {
    const button = document.createElementNS(XHTML_NAMESPACE, 'button');
    button.className = 'mktero-selection-translation-button';
    button.type = 'button';
    button.dataset.action = action;
    button.setAttribute('aria-label', label);
    button.title = label;
    button.appendChild(createLucideIcon(document, icon, {
        className: 'mktero-selection-translation-icon', size: 16,
    }));
    return button;
}

// Opening a note moves focus into its input while the quoted Markdown stays
// highlighted. Copy then targets the empty input, so hand the clipboard the
// quote the reader still sees selected, in the flavors a keyboard copy of it
// would have: `copyQuote` returns them, and the quote's text is the fallback.
function copyQuoteFromEmptyNoteInput(event, input, annotation, copyQuote) {
    if (input.selectionStart !== input.selectionEnd) return;
    const quote = String(annotation?.text || '');
    if (!quote.trim() || !event.clipboardData) return;
    let copy = null;
    try {
        copy = typeof copyQuote === 'function' ? copyQuote(annotation) : null;
    }
    catch {
        copy = null;
    }
    const text = typeof copy?.text === 'string' && copy.text.trim()
        ? copy.text
        : quote;
    event.clipboardData.setData('text/plain', text);
    if (text === copy?.text && copy.html) {
        event.clipboardData.setData('text/html', copy.html);
    }
    event.preventDefault();
}

function focusNoteInput(popup) {
    const input = popup.querySelector('.mktero-annotation-note-input');
    if (!input) return;
    input.focus();
    input.setSelectionRange?.(input.value.length, input.value.length);
}

function focusedIn(element) {
    const focused = element.getRootNode().activeElement;
    return element.contains(focused) ? focused : null;
}

// Disabling a focused button can leave focus on the document itself.
function canRestoreActionFocus(button) {
    if (!button?.isConnected) return false;
    const document = button.ownerDocument;
    const active = button.getRootNode().activeElement || document.activeElement;
    return !active || active === button || active === document.body || active === document.documentElement;
}

function createAnnotationActions(
    document,
    annotation,
    translate,
    {
        changeAnnotationColor,
        deleteAnnotation,
        openNote,
        addToNote,
        viewInPDF,
        viewInPDFReportsErrors,
        onDetachedActionError,
        close,
        reposition,
    }
) {
    const content = document.createElementNS(XHTML_NAMESPACE, 'div');
    content.className = 'mktero-annotation-actions';
    const typeIndicator = document.createElementNS(XHTML_NAMESPACE, 'span');
    typeIndicator.className = 'mktero-annotation-type-indicator';
    typeIndicator.setAttribute('role', 'img');
    content.appendChild(typeIndicator);
    const palette = document.createElementNS(XHTML_NAMESPACE, 'div');
    palette.className = 'mktero-annotation-color-palette';
    palette.setAttribute('role', 'group');
    palette.setAttribute('aria-label', translate('annotation.changeColor'));
    const error = document.createElementNS(XHTML_NAMESPACE, 'div');
    error.className = 'mktero-annotation-action-error';
    error.setAttribute('role', 'status');
    error.setAttribute('aria-live', 'polite');
    error.hidden = true;

    let actionPending = false;
    const run = async (action, errorKey = 'annotation.actionFailed', { errorReported = false, keepOpen = false } = {}) => {
        if (actionPending || !content.isConnected) return;
        const focused = focusedIn(content);
        actionPending = true;
        syncDisabled();
        error.hidden = true;
        try {
            await action();
            if (content.isConnected && !keepOpen) close?.();
        }
        catch (cause) {
            reportActionError(content, error, cause, errorKey, {
                translate, reposition, onDetachedActionError, errorReported,
            });
        }
        finally {
            actionPending = false;
            syncDisabled();
            if (focused && !focused.disabled && canRestoreActionFocus(focused)) {
                focused.focus({ preventScroll: true });
            }
        }
    };

    const swatches = [];
    for (const option of ZOTERO_ANNOTATION_COLORS) {
        const button = document.createElementNS(XHTML_NAMESPACE, 'button');
        button.className = 'mktero-annotation-color-button';
        button.type = 'button';
        button.dataset.color = option.value;
        button.style.setProperty('--mktero-annotation-color', option.value);
        button.setAttribute(
            'aria-label',
            translate(`annotation.color.${option.name}`)
        );
        button.setAttribute('title', translate(`annotation.color.${option.name}`));
        button.addEventListener('click', () => {
            if (button.disabled || option.value === safeAnnotationColor(annotation.color)) return;
            void run(async () => {
                const before = annotation;
                await changeAnnotationColor(before.id, option.value);
                // A republished annotation already carries the persisted color.
                if (before === annotation && content.isConnected) {
                    update({ ...before, color: option.value });
                }
            }, 'annotation.actionFailed', { keepOpen: true });
        });
        swatches.push(button);
        palette.appendChild(button);
    }
    content.appendChild(palette);

    const noteButton = document.createElementNS(XHTML_NAMESPACE, 'button');
    noteButton.className = 'mktero-annotation-note-button';
    noteButton.type = 'button';
    noteButton.dataset.action = 'add-note';
    noteButton.appendChild(createLucideIcon(
        document,
        LUCIDE_ICONS.messageSquarePlus,
        { className: 'mktero-annotation-note-action-icon', size: 16 }
    ));
    noteButton.addEventListener('click', () => {
        if (noteButton.isConnected && !noteButton.disabled) openNote(annotation);
    });
    content.appendChild(noteButton);

    const noteTarget = addToNote && createAddToNoteControl(document, translate, {
        run: action => run(action, 'notes.addToNoteFailed'),
        explain: key => {
            error.textContent = translate(key);
            error.hidden = false;
            reposition?.();
        },
    });
    let sourceButton;
    if (typeof viewInPDF === 'function') {
        sourceButton = document.createElementNS(XHTML_NAMESPACE, 'button');
        sourceButton.className = 'mktero-annotation-source-button';
        sourceButton.type = 'button';
        sourceButton.dataset.action = 'view-in-pdf';
        sourceButton.setAttribute(
            'aria-label',
            translate('annotation.openInPDF')
        );
        sourceButton.setAttribute('title', translate('annotation.openInPDF'));
        sourceButton.appendChild(createLucideIcon(
            document,
            LUCIDE_ICONS.externalLink,
            { className: 'mktero-source-action-icon', size: 16 }
        ));
        sourceButton.addEventListener('click', () => run(
            () => viewInPDF(annotation),
            'source.navigationFailed',
            { errorReported: viewInPDFReportsErrors }
        ));
    }

    const deleteButton = document.createElementNS(XHTML_NAMESPACE, 'button');
    deleteButton.className = 'mktero-annotation-delete-button';
    deleteButton.type = 'button';
    deleteButton.setAttribute('aria-label', translate('annotation.delete'));
    deleteButton.setAttribute('title', translate('annotation.delete'));
    deleteButton.appendChild(createLucideIcon(
        document,
        LUCIDE_ICONS.trash2,
        { className: 'mktero-annotation-delete-icon', size: 16 }
    ));
    deleteButton.addEventListener('click', () => run(() => (
        deleteAnnotation(annotation.id)
    )));
    content.appendChild(deleteButton);
    content.appendChild(error);

    const syncDisabled = () => {
        for (const button of swatches) {
            button.disabled = actionPending || typeof changeAnnotationColor !== 'function';
        }
        noteButton.disabled = actionPending;
        if (noteTarget) noteTarget.button.disabled = actionPending;
        if (sourceButton) sourceButton.disabled = actionPending;
        deleteButton.disabled = actionPending || typeof deleteAnnotation !== 'function';
    };
    const refreshNoteTarget = () => {
        if (!noteTarget) return;
        const target = addToNote(annotation);
        const { button, update } = noteTarget;
        if (target.state.status === 'hidden') button.remove();
        else {
            update(target);
            if (!button.parentNode) noteButton.after(button);
        }
    };
    let displayedType;
    const update = current => {
        annotation = current;
        const type = current.type === 'underline' ? 'underline' : 'highlight';
        const color = safeAnnotationColor(current.color);
        if (displayedType !== type) {
            displayedType = type;
            palette.dataset.annotationType = type;
            const icon = ANNOTATION_TYPES.find(([name]) => name === type)[1];
            const label = translate(`annotation.type.${type}`);
            typeIndicator.replaceChildren(createLucideIcon(document, icon, { size: 18 }));
            typeIndicator.setAttribute('aria-label', label);
            typeIndicator.title = label;
        }
        for (const button of swatches) {
            button.setAttribute('aria-pressed', String(button.dataset.color === color));
        }
        const commentLabel = translate(current.comment?.trim() ? 'annotation.editNote' : 'annotation.addNote');
        noteButton.setAttribute('aria-label', commentLabel);
        noteButton.title = commentLabel;
        if (sourceButton) {
            if (current.source === 'markdown') sourceButton.remove();
            else if (!sourceButton.parentNode) deleteButton.before(sourceButton);
        }
        refreshNoteTarget();
        syncDisabled();
        if (content.isConnected) reposition?.();
    };
    update(annotation);
    return {
        element: content,
        annotation: () => annotation,
        update,
        refreshNoteTarget() {
            refreshNoteTarget();
            reposition?.();
        },
        focusColor() {
            const target = palette.querySelector('[aria-pressed="true"]:not([disabled])')
                || content.querySelector('button:not([disabled])');
            target?.focus({ preventScroll: true });
        },
    };
}

// "Add to Note" sends the annotation or selection to the Zotero note open in
// the notes column. Without an open note, or for a highlight that has not
// reached the PDF, the button stays focusable and explains why instead of
// acting: a disabled button would show no tooltip.
function createAddToNoteControl(document, translate, { run, explain }) {
    const button = document.createElementNS(XHTML_NAMESPACE, 'button');
    button.className = 'mktero-annotation-add-to-note-button';
    button.type = 'button';
    button.dataset.action = 'add-to-note';
    button.appendChild(createLucideIcon(
        document,
        LUCIDE_ICONS.notebookPen,
        { className: 'mktero-annotation-note-action-icon', size: 16 }
    ));
    let target;
    button.addEventListener('click', () => {
        if (!button.isConnected || button.disabled) return;
        const selected = target;
        if (selected.state?.status !== 'enabled') {
            explain(selected.state?.reasonKey || 'notes.addToNoteNeedsNote');
            return;
        }
        run(() => selected.run(selected.state.targetIdentity));
    });
    return {
        button,
        update(next) {
            target = next;
            const { status, targetTitle, reasonKey } = target.state || {};
            const enabled = status === 'enabled';
            const label = enabled && targetTitle
                ? translate('notes.addToNoteTarget', { title: targetTitle })
                : translate(enabled ? 'notes.addToNote' : reasonKey || 'notes.addToNote');
            button.setAttribute('aria-label', label);
            button.setAttribute('title', label);
            button.setAttribute('aria-disabled', String(!enabled));
        },
    };
}

function noteState(addToNoteState, annotation) {
    if (typeof addToNoteState !== 'function') return { status: 'enabled' };
    try {
        return addToNoteState(annotation) || { status: 'hidden' };
    }
    catch {
        return { status: 'hidden' };
    }
}

function isFatalSelectionTranslationError(error) {
    if (error?.name === 'AbortError') return true;
    return SELECTION_TRANSLATION_ERROR_KEYS.has(error?.code);
}

function annotationErrorKey(error, fallbackKey) {
    return SELECTION_TRANSLATION_ERROR_KEYS.get(error?.code)
        || ANNOTATION_ERROR_KEYS.get(error?.code)
        || fallbackKey;
}

function annotationErrorMessage(error, translate, fallbackKey) {
    return translate(annotationErrorKey(error, fallbackKey));
}

function reportActionError(content, status, error, fallbackKey, {
    translate, reposition, onDetachedActionError, errorReported,
}) {
    const key = annotationErrorKey(error, fallbackKey);
    if (!content.isConnected) {
        // The toolbar can show a detached popup's failure. Skip logging if
        // the action's own handler already logged it.
        onDetachedActionError?.(key, errorReported ? undefined : error);
        return;
    }
    status.textContent = translate(key);
    status.hidden = false;
    reposition?.();
}
