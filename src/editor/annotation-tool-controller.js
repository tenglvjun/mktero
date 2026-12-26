import { isPDFTextAnnotationType } from '../core/pdf-annotation.js';
import { pointerTouchesRect } from './inline-rendering.js';
import {
    elementAtPointer,
    resolvePointerSelectionPoint,
    selectionFromPointer,
    selectionViewportMoved,
} from './reader-selection-style.js';

const TRANSLATED_LINE = '.cm-mktero-translation-line, .cm-mktero-translation-pair-translated, '
    + '.cm-mktero-translation-failure-line';
const INTERACTIVE = 'a, button, input, textarea, select, [contenteditable="true"], .cm-mktero-rendered';
const COMPATIBILITY_EVENT_MS = 500;

function acceptsPress(event) {
    return event.isPrimary && event.button === 0 && !event.defaultPrevented
        && ['mouse', 'touch', 'pen'].includes(event.pointerType)
        && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
}

// A comparison selection can hide translated text when resolving its source.
// An automatic annotation must be wholly inside one original passage instead.
function withinSource(ranges, anchor, head) {
    if (ranges === null) return true;
    const from = Math.min(anchor, head);
    const to = Math.max(anchor, head);
    return ranges.some(range => range.from <= from && to <= range.to);
}

export function createAnnotationToolController({
    view, getTool, getSourceRanges, onStart, onStop, onCommit, onInvalidRange,
}) {
    const content = view.contentDOM;
    const doc = content.ownerDocument;
    const win = doc.defaultView;
    let drag = null;
    let frame = null;
    let release = null;
    let secondPointer = null;
    let cancelledPointer = null;

    function textLineAt(event) {
        // Captured events target the capturing element even outside the reader.
        const hit = elementAtPointer(view, event);
        if (!hit || hit.closest(INTERACTIVE)) return null;
        return hit.closest('.cm-line');
    }

    // A caret lookup snaps the empty part of a short line to its last character.
    // Check both neighbors of the caret so either edge of a wrapped line works.
    function touchesText(event, pos) {
        const tolerance = event.pointerType === 'touch' ? 6 : 3;
        return [pos, pos - 1].some(index => index >= 0 && index < view.state.doc.length
            && pointerTouchesRect(event, view.coordsForChar(index), tolerance));
    }

    // A wide contact can target a neighboring line with touch-action: none
    // even when its center is in the margin. Normal scroller hits pan natively.
    function retargetedMargin(event) {
        if (event.pointerType !== 'touch') return false;
        const target = event.target.closest?.('.cm-line');
        if (!target || target.matches(TRANSLATED_LINE)) return false;
        const bounds = content.getBoundingClientRect();
        return (event.clientX < bounds.left || event.clientX >= bounds.right)
            && pointerTouchesRect(event, view.scrollDOM.getBoundingClientRect());
    }

    function begin(event) {
        if (event.pointerId === secondPointer || !acceptsPress(event)) return;
        const tool = getTool();
        if (!isPDFTextAnnotationType(tool)) return;
        const margin = retargetedMargin(event);
        let anchor = null;
        if (!margin) {
            const line = textLineAt(event);
            if (!line || line.matches(TRANSLATED_LINE)) return;
            const start = resolvePointerSelectionPoint(view, event);
            if (!start || !withinSource(getSourceRanges(), start.pos, start.pos)) return;
            anchor = start.pos;
        }
        event.preventDefault();
        if (!margin && !touchesText(event, anchor)) {
            // Don't let a compatibility mouse drag open the ordinary popup.
            cancelledPointer = event.pointerId;
            return;
        }
        drag = {
            pointerId: event.pointerId, pointerType: event.pointerType,
            viewport: view.scrollDOM.getBoundingClientRect(),
            x: event.clientX, y: event.clientY, threshold: event.pointerType === 'touch' ? 6 : 3,
            tool, doc: view.state.doc, anchor, preview: null, moved: false,
            marginScrollTop: margin ? view.scrollDOM.scrollTop : null,
        };
        if (!margin) onStart();
    }

    function stop() {
        const current = drag;
        drag = null;
        if (frame !== null) {
            try {
                win.cancelAnimationFrame(frame);
            }
            catch {
                // An unloading window can already deny frame access.
            }
            frame = null;
        }
        try {
            if (content.hasPointerCapture?.(current.pointerId)) {
                content.releasePointerCapture(current.pointerId);
            }
        }
        catch {
            // The tab or the pointer can already be gone during teardown.
        }
        onStop?.();
        return current;
    }

    function cancel() {
        if (!drag) return;
        const { preview, doc, pointerId } = stop();
        cancelledPointer = pointerId;
        if (preview && doc === view.state.doc && view.state.selection.eq(preview)) {
            view.dispatch({ selection: { anchor: preview.main.to } });
        }
    }

    function update(event) {
        if (drag.doc !== view.state.doc || drag.tool !== getTool()) {
            cancel();
            return false;
        }
        if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < drag.threshold) {
            return false;
        }
        if (drag.marginScrollTop !== null) {
            drag.moved = true;
            view.scrollDOM.scrollTop = drag.marginScrollTop + drag.y - event.clientY;
            return false;
        }
        if (selectionViewportMoved(view, drag.viewport)) {
            cancel();
            return false;
        }
        if (!drag.moved) {
            drag.moved = true;
            view.focus();
            if (!drag) return false;
            if (event.type === 'pointermove') {
                try {
                    content.setPointerCapture?.(drag.pointerId);
                }
                catch {
                    // The window still tracks this pointer if it has already lifted.
                }
            }
        }
        const line = textLineAt(event);
        if (!line) return false;
        const point = resolvePointerSelectionPoint(view, event);
        if (!point) return false;
        if (line.matches(TRANSLATED_LINE) || !withinSource(getSourceRanges(), drag.anchor, point.pos)) {
            cancel();
            onInvalidRange();
            return false;
        }
        if (event.type === 'pointerup' && !touchesText(event, point.pos)) return false;
        const selection = selectionFromPointer({
            startPos: drag.anchor, head: point.pos, assoc: point.assoc,
        });
        drag.preview = selection;
        if (!view.state.selection.eq(selection)) {
            view.dispatch({ selection, userEvent: 'select.pointer' });
        }
        return true;
    }

    function move(event) {
        if (drag?.pointerId !== event.pointerId) return;
        // A pointer can enter and leave a translation within one paint frame.
        if (drag.marginScrollTop === null && getSourceRanges()
            && elementAtPointer(view, event)?.closest(TRANSLATED_LINE)) {
            cancel();
            onInvalidRange();
            return;
        }
        drag.latest = event;
        if (frame !== null) return;
        frame = win.requestAnimationFrame(() => {
            frame = null;
            if (drag) update(drag.latest);
        });
    }

    function finish(event) {
        if (drag?.pointerId !== event.pointerId && cancelledPointer !== event.pointerId) return;
        // Resolve the release itself even when the last frame has not painted.
        const valid = drag && event.button === 0 && update(event);
        release = {
            x: event.clientX, y: event.clientY, time: event.timeStamp,
            moved: drag?.moved ?? true,
        };
        if (!valid || drag.preview.main.empty) {
            cancel();
            cancelledPointer = null;
            return;
        }
        const { tool, doc, preview } = stop();
        onCommit({ tool, doc, from: preview.main.from, to: preview.main.to });
    }

    function beforePress(event) {
        release = null;
        secondPointer = null;
        cancelledPointer = null;
        if (drag && drag.pointerId !== event.pointerId) {
            secondPointer = event.pointerId;
            cancel();
        }
    }

    function cancelPointer(event) {
        if (drag?.pointerId !== event.pointerId) return;
        // Implicit touch capture can move from a text span to the editor.
        if (event.type === 'lostpointercapture' && content.hasPointerCapture?.(event.pointerId)) return;
        cancel();
    }

    function consumes(event) {
        if (event.type === 'pointerdown') {
            return drag?.pointerId === event.pointerId || cancelledPointer === event.pointerId;
        }
        if (drag) return event.button === 0;
        return Boolean(release) && event.button === 0
            && event.timeStamp - release.time < COMPATIBILITY_EVENT_MS
            && Math.hypot(event.clientX - release.x, event.clientY - release.y) <= 8;
    }

    function suppressMouse(event) {
        if (event.type === 'click' && (!release?.moved || !event.detail)) return;
        if (!consumes(event)) return;
        event.preventDefault();
        event.stopPropagation();
    }

    function contextMenu(event) {
        if (drag?.pointerType === 'touch') event.preventDefault();
    }

    const listeners = [
        [win, 'pointerdown', beforePress],
        [view.dom, 'pointerdown', begin],
        [win, 'pointermove', move],
        [win, 'pointerup', finish],
        [win, 'pointercancel', cancelPointer],
        [content, 'lostpointercapture', cancelPointer],
        [view.dom, 'mousedown', suppressMouse],
        [view.dom, 'mouseup', suppressMouse],
        [view.dom, 'click', suppressMouse],
        [content, 'contextmenu', contextMenu],
        [win, 'blur', cancel, false],
        [win, 'wheel', cancel],
        [doc, 'visibilitychange', cancel],
    ];
    for (const [target, type, handler, capture = true] of listeners) {
        target.addEventListener(type, handler, capture);
    }
    return {
        isActive: () => Boolean(drag),
        consumes,
        cancel,
        destroy() {
            if (drag) stop();
            release = null;
            for (const [target, type, handler, capture = true] of listeners) {
                target.removeEventListener(type, handler, capture);
            }
        },
    };
}
