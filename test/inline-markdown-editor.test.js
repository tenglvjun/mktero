import test from 'node:test';
import assert from 'node:assert/strict';
import {
    forceParsing,
    syntaxTreeAvailable,
} from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { JSDOM } from 'jsdom';
import {
    MarkdownAnnotationOverlay,
} from '../src/core/markdown-annotation-overlay.js';
import { visibleDocumentChromeRanges } from '../src/markdown/chrome-ranges.js';
import { normalizeMarkdownFigureCaptions } from '../src/markdown/markdown-figures.js';
import { createInlineMarkdownEditor } from '../src/editor/inline-markdown-editor.js';
import { projectSourceAnnotationRanges } from '../src/editor/translation-presentation.js';
import {
    collectMarkdownTranslationBlocks,
    createDocumentTranslationViews,
    mapSourceRangeToComparison,
} from '../src/markdown/markdown-translation-blocks.js';
import {
    assembleAlignedBlock,
    createAlignmentPlan,
} from '../src/markdown/translation-alignment.js';
import { createVisibleTranslationPairs } from '../src/ui/markdown-window.js';
import { selectedMarkdownAnnotation, setTranslationSelection } from '../src/editor/inline-rendering.js';
import { createAnnotationPopup } from '../src/editor/annotation-popup.js';
import { createLocalization } from '../src/i18n/localization.js';
import { hoverReference } from './helpers/reference-hover.js';
import { makeRestoredFigureDocument } from './helpers/restored-figure-fixture.js';

function enterTableCellEditing(cell, ownerWindow) {
    cell.dispatchEvent(new ownerWindow.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
}

function textNodeContaining(element, text) {
    const walker = element.ownerDocument.createTreeWalker(
        element,
        element.ownerDocument.defaultView.NodeFilter.SHOW_TEXT
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.textContent.includes(text)) return node;
    }
    return null;
}

// jsdom keeps focus on a control that becomes disabled or hidden. Gecko and
// Blink move focus to the body and fire focusout without a relatedTarget.
function blurFocusedControlToBody(window, element) {
    const { disabled, hidden } = element;
    const document = element.ownerDocument;
    const suppress = event => event.stopImmediatePropagation();
    document.addEventListener('blur', suppress, true);
    document.addEventListener('focusout', suppress, true);
    element.disabled = false;
    element.hidden = false;
    element.blur();
    element.disabled = disabled;
    element.hidden = hidden;
    document.removeEventListener('blur', suppress, true);
    document.removeEventListener('focusout', suppress, true);
    element.dispatchEvent(new window.FocusEvent('focusout', {
        bubbles: true,
        relatedTarget: null,
    }));
}

function stubPopupTimers(window) {
    const scheduled = [];
    let nextTimerID = 1;
    window.setTimeout = (callback, delay) => {
        const timer = { callback, delay, id: nextTimerID++ };
        scheduled.push(timer);
        return timer.id;
    };
    window.clearTimeout = timerID => {
        const index = scheduled.findIndex(timer => timer.id === timerID);
        if (index >= 0) scheduled.splice(index, 1);
    };
    return scheduled;
}

function renderedLineTexts(document) {
    return [...document.querySelectorAll('.cm-line')].map(line => (
        line.textContent
    ));
}

function createAnnotationSelectionEditor(initialMarkdown, annotationID) {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    let created;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown,
        async createMarkdownAnnotation(annotation) {
            created = annotation;
            return { ...annotation, id: annotationID };
        },
    });
    return {
        dom,
        document,
        editor,
        createdAnnotation: () => created,
    };
}

function rectangle(top, right, bottom, left) {
    return {
        top,
        right,
        bottom,
        left,
        width: right - left,
        height: bottom - top,
    };
}

function hasRenderedWidget(view, display) {
    let found = false;
    for (const decorations of view.state.facet(EditorView.decorations)) {
        if (typeof decorations === 'function') continue;
        decorations.between(0, view.state.doc.length, (_from, _to, decoration) => {
            if (decoration.spec.widget?.display === display) found = true;
        });
    }
    return found;
}

function setSelectionGeometry(range, pointerLine, rectangles, lineRect) {
    range.getClientRects = () => rectangles;
    pointerLine.getBoundingClientRect = () => lineRect;
}

async function createHighlightFromSelection(document, pointerLine, pointer) {
    pointerLine.dispatchEvent(new document.defaultView.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        ...pointer,
    }));
    const highlightButton = document.querySelector('[data-action="annotation-type-highlight"]');
    assert.ok(highlightButton);
    highlightButton.click();
    await Promise.resolve();
    await Promise.resolve();
}

function assertSemanticReferenceOutranksAnnotation({
    markdown,
    referenceText,
    referenceSelector,
    popupSelector,
    resolveImageURL,
}) {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL,
    });
    const from = markdown.indexOf(referenceText);
    assert.notEqual(from, -1);
    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'OVERLAP0001',
                source: 'zotero',
                type: 'highlight',
                text: referenceText,
                comment: '',
                color: '#ffd400',
                ranges: [{ from, to: from + referenceText.length }],
            }],
            unmatched: [],
        },
    });

    const scheduled = new Map();
    const originalSetTimeout = dom.window.setTimeout;
    const originalClearTimeout = dom.window.clearTimeout;
    let nextTimerID = 1;
    dom.window.setTimeout = (callback, delay) => {
        const timerID = nextTimerID++;
        scheduled.set(timerID, { callback, delay });
        return timerID;
    };
    dom.window.clearTimeout = timerID => scheduled.delete(timerID);

    const reference = document.querySelector(referenceSelector);
    const annotation = reference?.closest('.cm-mktero-pdf-annotation');
    assert.ok(reference);
    assert.ok(annotation);

    annotation.dispatchEvent(new dom.window.MouseEvent('mouseover', {
        bubbles: true,
    }));
    assert.ok([...scheduled.values()].some(timer => timer.delay === 220));

    reference.dispatchEvent(new dom.window.MouseEvent('mouseover', {
        bubbles: true,
    }));
    reference.dispatchEvent(new dom.window.MouseEvent('mousemove', {
        bubbles: true,
        buttons: 0,
    }));
    for (const [timerID, timer] of [...scheduled]) {
        if (!scheduled.delete(timerID)) continue;
        timer.callback();
    }

    assert.ok(document.querySelector(popupSelector));
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);
    assert.equal(scheduled.size, 0);

    dom.window.setTimeout = originalSetTimeout;
    dom.window.clearTimeout = originalClearTimeout;
    editor.destroy();
    dom.window.close();
}

test('keeps Markdown as the source of truth in a read-only surface', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const initialMarkdown = '# Paper\n\n**Unchanged** source.';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown,
        resolveImageURL: () => null,
        openLink: () => {},
    });

    assert.ok(document.querySelector('.cm-editor'));
    assert.equal(editor.getMarkdown(), initialMarkdown);
    assert.equal(
        document.querySelector('.cm-content').getAttribute('contenteditable'),
        'false'
    );

    const updatedMarkdown = '# Updated\n\n$E = mc^2$';
    editor.setMarkdown(updatedMarkdown);
    assert.equal(editor.getMarkdown(), updatedMarkdown);
    assert.equal(
        document.querySelector('.cm-content').getAttribute('contenteditable'),
        'false'
    );

    editor.destroy();
    assert.doesNotThrow(() => editor.destroy());
    assert.equal(document.querySelector('.cm-editor'), null);
    dom.window.close();
});

test('marks translated lines and clears the marks with the next document', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    const markdown = 'Original paragraph.\n\n翻译段落。';
    const translationFrom = markdown.indexOf('翻译');

    editor.setDocument({
        markdown,
        translationRanges: [{
            from: translationFrom,
            to: markdown.length,
            language: 'zh-CN',
        }],
    });

    const translatedLine = document.querySelector(
        '.cm-mktero-translation-line'
    );
    assert.equal(translatedLine?.textContent, '翻译段落。');
    assert.equal(
        translatedLine?.getAttribute('data-translation-start'),
        'true'
    );
    assert.equal(translatedLine?.getAttribute('lang'), 'zh-CN');

    editor.setMarkdown('Original only.');
    assert.equal(
        document.querySelector('.cm-mktero-translation-line'),
        null
    );

    editor.destroy();
    dom.window.close();
});

test('swaps pending figure images for animated placeholders and restores them', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: source => source === 'images/panel.png'
            ? 'blob:panel'
            : null,
    });
    const markdown = 'Body text.\n\n![Figure 1](images/panel.png)';

    editor.setDocument({
        markdown,
        pendingFigures: new Map([['images/panel.png', 'fig-p0-b0']]),
    });
    const placeholder = document.querySelector('.mktero-figure-placeholder');
    assert.ok(placeholder, 'a figure placeholder is expected');
    assert.equal(placeholder.getAttribute('data-figure-id'), 'fig-p0-b0');
    assert.ok(placeholder.querySelector('svg.lucide-image'));
    assert.ok(placeholder.querySelector('svg.lucide-loader-circle'));
    assert.equal(
        document.querySelector('img[data-mktero-asset="images/panel.png"]'),
        null
    );

    editor.setDocument({ markdown });
    assert.equal(document.querySelector('.mktero-figure-placeholder'), null);
    assert.ok(document.querySelector('img[data-mktero-asset="images/panel.png"]'));

    editor.destroy();
    dom.window.close();
});

test('a new document does not inherit a selection from the previous one', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const original = 'First paragraph.\n\nSecond paragraph with a selected phrase.';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: original,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const from = original.indexOf('selected phrase');
    view.dispatch({ selection: { anchor: from, head: from + 'selected phrase'.length } });

    // Switching the reader to a translation swaps the whole text. Mapping
    // the old range through that change would select the entire new text.
    editor.setDocument({ markdown: '第一段。\n\n第二段里有一个选中的短语。' });
    assert.equal(view.state.selection.main.empty, true);
    assert.equal(view.state.selection.main.head, 0);

    editor.destroy();
    dom.window.close();
});

test('a selection in text the next document starts with is kept', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const streamed = '第一段已经译完。\n\n第二段';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: streamed,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    view.dispatch({ selection: { anchor: 1, head: 6 } });

    editor.setDocument({ markdown: `${streamed}正在翻译，后面还有文字。` });
    assert.deepEqual(
        { anchor: view.state.selection.main.anchor, head: view.state.selection.main.head },
        { anchor: 1, head: 6 }
    );

    editor.destroy();
    dom.window.close();
});

test('showRestoredFigure swaps one finished crop without resetting the document', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: source => source.startsWith('images/')
            ? `blob:${source}`
            : null,
        resolveRestoredFigureURL: figure => `blob:${figure.assetPath}`,
    });
    const markdown = [
        'Body text.',
        '',
        '![Figure A](images/a.png)',
        '',
        '![Figure B](images/b.png)',
    ].join('\n');
    editor.setDocument({
        markdown,
        pendingFigures: new Map([
            ['images/a.png', 'fig-a'],
            ['images/b.png', 'fig-b'],
        ]),
    });
    assert.equal(document.querySelectorAll('.mktero-figure-placeholder').length, 2);

    editor.showRestoredFigure({
        id: 'fig-a',
        assetPath: 'generated/figures/fig-a.png',
        data: Uint8Array.of(1, 2, 3),
        mimeType: 'image/png',
    });
    assert.equal(
        document.querySelector('img[data-figure-id="fig-a"]')?.getAttribute('src'),
        'blob:generated/figures/fig-a.png',
    );
    assert.equal(
        document.querySelector('img[data-figure-id="fig-a"]')?.getAttribute('data-mktero-asset'),
        'generated/figures/fig-a.png',
    );
    assert.equal(
        document.querySelector('[data-figure-id="fig-b"]')?.classList.contains('mktero-figure-placeholder'),
        true,
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.showRestoredFigure({
        id: 'fig-b',
        assetPath: 'generated/figures/fig-b.png',
        data: Uint8Array.of(4),
        mimeType: 'image/png',
    });
    assert.equal(
        document.querySelector('img[data-figure-id="fig-a"]')?.getAttribute('src'),
        'blob:generated/figures/fig-a.png',
    );
    assert.equal(
        document.querySelector('img[data-figure-id="fig-b"]')?.getAttribute('src'),
        'blob:generated/figures/fig-b.png',
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('setDocument keeps a stitched figure only while the pending map is unchanged', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: source => source.startsWith('images/')
            ? `blob:${source}`
            : null,
        resolveRestoredFigureURL: figure => `blob:${figure.assetPath}`,
    });
    const markdown = '![Figure A](images/a.png)';
    const replacedMarkdown = 'Replacement.\n\n![Figure A](images/a.png)';
    const pending = new Map([['images/a.png', 'fig-p0-b0']]);
    const stitched = 'blob:generated/figures/fig-p0-b0.png';
    const restored = {
        id: 'fig-p0-b0',
        assetPath: 'generated/figures/fig-p0-b0.png',
        data: Uint8Array.of(1, 2, 3),
        mimeType: 'image/png',
    };
    const stitchedSrc = () => document.querySelector(
        'img[data-figure-id="fig-p0-b0"]'
    )?.getAttribute('src') ?? null;

    editor.setDocument({ markdown, pendingFigures: pending });
    editor.showRestoredFigure(restored);
    assert.equal(stitchedSrc(), stitched);

    editor.setDocument({ markdown, pendingFigures: pending });
    assert.equal(stitchedSrc(), stitched);

    editor.setDocument({
        markdown,
        pendingFigures: new Map([['images/a.png', 'fig-p0-b0']]),
    });
    assert.equal(stitchedSrc(), null);
    assert.equal(
        document.querySelector('[data-figure-id="fig-p0-b0"]')
            ?.classList.contains('mktero-figure-placeholder'),
        true,
    );

    editor.setDocument({ markdown, pendingFigures: pending });
    editor.showRestoredFigure(restored);
    assert.equal(stitchedSrc(), stitched);
    editor.setDocument({ markdown: replacedMarkdown });
    assert.equal(
        document.querySelector(`img[src="${stitched}"]`),
        null,
    );
    editor.setDocument({
        markdown: replacedMarkdown,
        pendingFigures: pending,
    });
    assert.equal(stitchedSrc(), null);
    assert.equal(
        document.querySelector('[data-figure-id="fig-p0-b0"]')
            ?.classList.contains('mktero-figure-placeholder'),
        true,
    );

    editor.destroy();
    dom.window.close();
});

test('marks translated block widgets with their content language', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: source => source === 'images/figure.png'
            ? 'blob:translated-figure'
            : null,
    });
    const markdown = [
        'Original paragraph.',
        '',
        'Table 1 Results',
        '',
        '| Metric | Value |',
        '| --- | ---: |',
        '| Score | 42 |',
        '',
        '![图 1](images/figure.png)',
    ].join('\n');
    const translationFrom = markdown.indexOf('Table 1');

    editor.setDocument({
        markdown,
        translationRanges: [{
            from: translationFrom,
            to: markdown.length,
            language: 'zh-CN',
        }],
    });

    const table = document.querySelector('.cm-mktero-table');
    assert.equal(table?.getAttribute('lang'), 'zh-CN');
    assert.equal(
        table?.classList.contains('cm-mktero-translation-block'),
        true
    );
    assert.equal(table?.closest('.cm-mktero-translation-line'), null);
    assert.equal(
        document.querySelector('.cm-mktero-image')?.getAttribute('lang'),
        'zh-CN'
    );

    editor.setDocument({
        markdown,
        translationRanges: [{
            from: translationFrom,
            to: markdown.length,
            language: 'ja-JP',
        }],
    });
    assert.equal(
        document.querySelector('.cm-mktero-table')?.getAttribute('lang'),
        'ja-JP'
    );

    editor.setDocument({
        markdown,
        translationRanges: [{ from: translationFrom, to: markdown.length, language: 'ja-JP' }],
        translationFailures: [{ id: 'unrequested', from: translationFrom, to: markdown.length, silent: true }],
    });
    assert.equal(document.querySelector('.cm-mktero-table')?.getAttribute('lang'), '');
    assert.equal(document.querySelector('.cm-mktero-translation-failure'), null);
    assert.equal(document.querySelector('.cm-mktero-translation-failure-block'), null);

    editor.setDocument({
        markdown,
        translationFailures: [{
            id: 'translation-table-failure',
            from: translationFrom,
            to: markdown.length,
        }],
    });
    const failureTable = document.querySelector('.cm-mktero-table');
    assert.equal(failureTable?.hasAttribute('lang'), false);
    assert.equal(
        failureTable?.classList.contains(
            'cm-mktero-translation-failure-block'
        ),
        true
    );
    assert.equal(
        document.querySelector('.cm-mktero-image')?.classList.contains(
            'cm-mktero-translation-failure-block'
        ),
        true
    );

    editor.setDocument({
        markdown,
        translationRanges: [{
            from: markdown.indexOf('Metric'),
            to: markdown.length,
            language: 'zh-CN',
        }],
        translationFailures: [{
            id: 'partial-table-failure',
            from: markdown.indexOf('Score'),
            to: markdown.length,
        }],
    });
    const partialTable = document.querySelector('.cm-mktero-table');
    assert.equal(partialTable?.hasAttribute('lang'), false);
    assert.equal(
        partialTable?.classList.contains('cm-mktero-translation-block'),
        false
    );
    assert.equal(
        partialTable?.classList.contains(
            'cm-mktero-translation-failure-block'
        ),
        false
    );

    editor.setDocument({
        markdown,
        translationRanges: [{
            from: translationFrom,
            to: markdown.length,
            language: 'zh-CN" onclick="alert(1)',
        }],
    });
    const unsafeTable = document.querySelector('.cm-mktero-table');
    assert.equal(unsafeTable?.hasAttribute('lang'), false);
    assert.equal(unsafeTable?.hasAttribute('onclick'), false);
    assert.equal(
        unsafeTable?.classList.contains('cm-mktero-translation-block'),
        false
    );

    editor.destroy();
    dom.window.close();
});

test('pairs bilingual blocks without hover highlighting or per-block actions', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    const markdown = 'Original paragraph.\n\n\u8bd1\u6587\u6bb5\u843d\u3002';
    const translatedFrom = markdown.indexOf('\u8bd1\u6587');

    editor.setDocument({
        markdown,
        translationPairs: [{
            id: 'translation-0',
            sourceFrom: 0,
            sourceTo: 19,
            translatedFrom,
            translatedTo: markdown.length,
        }],
    });

    const source = document.querySelector(
        '.cm-mktero-translation-pair-source'
    );
    const translated = document.querySelector(
        '.cm-mktero-translation-pair-translated'
    );
    assert.equal(source?.getAttribute('data-translation-block-id'), 'translation-0');
    assert.equal(
        translated?.getAttribute('data-translation-block-id'),
        'translation-0'
    );
    assert.equal(document.querySelector(
        '.cm-mktero-translation-retry-button'
    ), null);

    translated.dispatchEvent(new dom.window.MouseEvent('mouseover', {
        bubbles: true,
    }));
    assert.equal(source.classList.contains('is-translation-pair-active'), false);
    assert.equal(translated.classList.contains('is-translation-pair-active'), false);

    // Only the original side carries the state. A lit translated row would make
    // the feedback read as belonging to the translation.
    editor.highlightTranslationBlock('translation-0');
    assert.equal(source.classList.contains('is-translation-pair-active'), true);
    assert.equal(translated.classList.contains('is-translation-pair-active'), false);

    editor.setMarkdown('Original only.');
    assert.equal(
        document.querySelector('.cm-mktero-translation-retry-button'),
        null
    );

    editor.destroy();
    dom.window.close();
});

test('marks failed translation fallbacks without a per-block action', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });

    editor.setDocument({
        markdown: 'Source fallback.',
        translationFailures: [{
            id: 'translation-0-0-16-paragraph',
            from: 0,
            to: 16,
        }],
    });

    assert.equal(
        document.querySelector('.cm-mktero-translation-failure-line')
            ?.textContent,
        'Source fallback.'
    );
    assert.equal(
        document.querySelector('.cm-mktero-translation-failure-line')
            ?.getAttribute('lang'),
        ''
    );
    assert.equal(
        document.querySelector('.cm-mktero-translation-failure-label')
            ?.textContent,
        'Not translated; showing original'
    );
    assert.equal(
        document.querySelector('.cm-mktero-translation-failure-retry'),
        null
    );

    editor.setMarkdown('Translated.');
    assert.equal(
        document.querySelector('.cm-mktero-translation-failure'),
        null
    );

    editor.destroy();
    dom.window.close();
});

test('rejects malformed translation failure and language decorations', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    const markdown = 'Source fallback.';

    editor.setDocument({
        markdown,
        translationRanges: [{
            from: 0,
            to: markdown.length,
            language: 'en-US" onclick="alert(1)',
        }],
        translationFailures: [{
            id: 'invalid-negative',
            from: -1,
            to: 4,
        }, {
            id: 'invalid-reversed',
            from: 5,
            to: 2,
        }, {
            id: 'invalid-overflow',
            from: 0,
            to: markdown.length + 1,
        }],
    });

    assert.equal(
        document.querySelector('.cm-mktero-translation-failure'),
        null
    );
    const translatedLine = document.querySelector(
        '.cm-mktero-translation-line'
    );
    assert.equal(translatedLine?.hasAttribute('lang'), false);
    assert.equal(translatedLine?.hasAttribute('onclick'), false);

    editor.destroy();
    dom.window.close();
});

test('rejects unsafe, duplicate, overlapping, and out-of-bounds pairs', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    const markdown = 'Source.\n\nTranslation.\n\nOther.';
    const translatedFrom = markdown.indexOf('Translation');

    editor.setDocument({
        markdown,
        translationPairs: [{
            id: 'translation-0',
            sourceFrom: 0,
            sourceTo: 7,
            translatedFrom,
            translatedTo: translatedFrom + 12,
        }, {
            id: 'translation-0',
            sourceFrom: markdown.indexOf('Other'),
            sourceTo: markdown.length,
        }, {
            id: 'translation-overlap',
            sourceFrom: 2,
            sourceTo: 7,
        }, {
            id: 'translation-cross-side-overlap',
            sourceFrom: translatedFrom + 2,
            sourceTo: translatedFrom + 8,
        }, {
            id: 'translation-self-overlap',
            sourceFrom: markdown.indexOf('Other'),
            sourceTo: markdown.length,
            translatedFrom: markdown.indexOf('Other') + 1,
            translatedTo: markdown.length,
        }, {
            id: 'translation-overflow',
            sourceFrom: markdown.length,
            sourceTo: markdown.length + 8,
        }, {
            id: 'translation-1" onmouseover="alert(1)',
            sourceFrom: markdown.indexOf('Other'),
            sourceTo: markdown.length,
        }],
    });

    assert.deepEqual(
        [...document.querySelectorAll('[data-translation-block-id]')]
            .map(element => element.getAttribute('data-translation-block-id')),
        ['translation-0', 'translation-0']
    );
    assert.equal(
        document.querySelectorAll('.cm-mktero-translation-retry-button').length,
        0
    );
    assert.equal(document.querySelector('[onmouseover]'), null);

    editor.destroy();
    dom.window.close();
});

test('renders only the first valid failure for a duplicate stable block ID', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    const markdown = 'First fallback.\n\nSecond fallback.';

    editor.setDocument({
        markdown,
        translationFailures: [{
            id: 'duplicate-block',
            from: 0,
            to: 15,
        }, {
            id: 'duplicate-block',
            from: 17,
            to: markdown.length,
        }],
    });

    assert.equal(
        document.querySelectorAll('.cm-mktero-translation-failure').length,
        1
    );
    assert.equal(
        document.querySelectorAll('.cm-mktero-translation-failure-line').length,
        1
    );
    assert.equal(
        document.querySelector('.cm-mktero-translation-failure-line')
            ?.textContent,
        'First fallback.'
    );
    editor.setDocument({
        markdown,
        translationFailures: [{ id: 'source', from: 0, to: 15, silent: true }],
    });
    assert.equal(document.querySelector('.cm-mktero-translation-failure'), null);
    assert.equal(document.querySelector('.cm-mktero-original-line')?.getAttribute('lang'), '');

    editor.destroy();
    dom.window.close();
});

test('hides the internal boundary between bilingual lists', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    const markdown = [
        '- First item',
        '<!-- mktero-bilingual-list-boundary -->',
        '',
        '- 第一项',
    ].join('\n');
    const translationFrom = markdown.lastIndexOf('- 第一项');
    editor.setDocument({
        markdown,
        translationRanges: [{
            from: translationFrom,
            to: markdown.length,
        }],
    });

    const boundary = document.querySelector('.cm-mktero-bilingual-boundary');
    assert.ok(boundary);
    assert.equal(boundary.textContent, '');
    assert.doesNotMatch(
        document.querySelector('.cm-content').textContent,
        /mktero-bilingual-list-boundary/
    );

    editor.setMarkdown('<!-- mktero-bilingual-list-boundary -->');
    assert.match(
        document.querySelector('.cm-content').textContent,
        /mktero-bilingual-list-boundary/
    );

    editor.destroy();
    dom.window.close();
});

test('opens a reliably mapped PDF source from the selection actions', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Mapped paragraph with source.\n\nUnmapped paragraph.';
    const locations = [{
        pageIndex: 2,
        bbox: [100, 200, 900, 300],
    }, {
        pageIndex: 3,
        bbox: [100, 100, 900, 180],
    }];
    const opened = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
        openSourceLocation: location => opened.push(location),
    });

    editor.setDocument({
        markdown,
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.indexOf('\n\n'),
            locations,
        }],
    });

    const mappedText = textNodeContaining(
        document.querySelector('.cm-content'),
        'Mapped paragraph'
    );
    const selection = dom.window.getSelection();
    const range = document.createRange();
    range.setStart(mappedText, 0);
    range.setEnd(mappedText, 6);
    selection.removeAllRanges();
    selection.addRange(range);
    mappedText.parentElement.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    assert.equal(document.querySelector('.cm-mktero-source-link'), null);
    const action = document.querySelector(
        '.mktero-markdown-selection-actions [data-action="view-in-pdf"]'
    );
    assert.ok(action);
    assert.equal(action.getAttribute('aria-label'), 'View in PDF');
    assert.equal(action.getAttribute('title'), 'View in PDF');
    assert.equal(
        action.querySelector('svg')?.getAttribute('data-lucide'),
        'external-link'
    );
    action.click();
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(opened, [locations[0]]);
    assert.equal(selection.toString(), 'Mapped');

    editor.destroy();
    dom.window.close();
});

test('opens a united PDF region for a selection spanning mapped blocks', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const first = 'First mapped paragraph.';
    const second = 'Second mapped paragraph.';
    const markdown = `${first}\n\n${second}`;
    const opened = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
        openSourceLocation: location => opened.push(location),
    });

    editor.setDocument({
        markdown,
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: first.length,
            locations: [{ pageIndex: 2, bbox: [100, 200, 900, 300] }],
        }, {
            type: 'text',
            markdownFrom: first.length + 2,
            markdownTo: markdown.length,
            locations: [{ pageIndex: 2, bbox: [100, 320, 900, 420] }],
        }],
    });

    const firstText = textNodeContaining(
        document.querySelector('.cm-content'),
        first
    );
    const secondText = textNodeContaining(
        document.querySelector('.cm-content'),
        second
    );
    const selection = dom.window.getSelection();
    const range = document.createRange();
    range.setStart(firstText, 0);
    range.setEnd(secondText, second.length);
    selection.removeAllRanges();
    selection.addRange(range);
    secondText.parentElement.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    const action = document.querySelector(
        '.mktero-markdown-selection-actions [data-action="view-in-pdf"]'
    );
    assert.ok(action);
    action.click();
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(opened, [{
        pageIndex: 2,
        bbox: [100, 200, 900, 420],
    }]);

    editor.destroy();
    dom.window.close();
});

test('opens the continuation page for a selected cross-page text range', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const anchor = 'The mapped paragraph ends with an unfinished expression +';
    const continuation = '(the continuation is on the next PDF page).';
    const markdown = `${anchor}\n\n${continuation}`;
    const locations = [{
        pageIndex: 2,
        bbox: [100, 400, 900, 500],
    }, {
        pageIndex: 3,
        bbox: [100, 100, 900, 180],
    }];
    const opened = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
        openSourceLocation: location => opened.push(location),
    });

    editor.setDocument({
        markdown,
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations,
            locationRanges: [{
                markdownFrom: 0,
                markdownTo: anchor.length,
                location: locations[0],
            }, {
                markdownFrom: anchor.length + 2,
                markdownTo: markdown.length,
                location: locations[1],
            }],
        }],
    });

    const continuationText = textNodeContaining(
        document.querySelector('.cm-content'),
        continuation
    );
    const range = document.createRange();
    range.setStart(continuationText, 0);
    range.setEnd(continuationText, continuation.length);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
    continuationText.parentElement.dispatchEvent(new dom.window.MouseEvent(
        'mouseup',
        { bubbles: true, button: 0 }
    ));

    document.querySelector('[data-action="view-in-pdf"]').click();
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(opened, [locations[1]]);

    editor.destroy();
    dom.window.close();
});

test('reports a PDF source navigation failure from the selection actions', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Mapped paragraph with source.';
    const failure = new Error('navigation failed');
    const reported = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        openSourceLocation: async () => {
            throw failure;
        },
        onSourceNavigationError: error => reported.push(error),
    });
    editor.setDocument({
        markdown,
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: [{ pageIndex: 1, bbox: [100, 200, 900, 300] }],
        }],
    });

    const mappedText = textNodeContaining(
        document.querySelector('.cm-content'),
        'Mapped paragraph'
    );
    const range = document.createRange();
    range.setStart(mappedText, 0);
    range.setEnd(mappedText, 6);
    document.getSelection().addRange(range);
    mappedText.parentElement.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    document.querySelector('[data-action="view-in-pdf"]').click();
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(reported, [failure]);
    const error = document.querySelector('.mktero-annotation-action-error');
    assert.equal(error.hidden, false);
    assert.equal(
        error.textContent,
        'The PDF source location could not be opened.'
    );

    editor.destroy();
    dom.window.close();
});

test('does not render PDF source buttons beside mapped Markdown blocks', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const blocks = [
        '![Figure](images/figure.png)',
        '$$\nE = mc^2\n$$',
        '| A | B |\n| --- | --- |\n| 1 | 2 |',
    ];
    const markdown = blocks.join('\n\n');
    const sourceMap = blocks.map((block, index) => {
        const markdownFrom = markdown.indexOf(block);
        return {
            type: ['image', 'equation', 'table'][index],
            markdownFrom,
            markdownTo: markdownFrom + block.length,
            locations: [{
                pageIndex: index,
                bbox: [100, 100, 900, 700],
            }],
        };
    });
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => 'blob:figure',
        openSourceLocation: () => {},
    });

    editor.setDocument({ markdown, sourceMap });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    assert.equal(forceParsing(view, view.state.doc.length, 1000), true);

    assert.equal(
        document.querySelectorAll('.cm-mktero-source-link').length,
        0
    );
    assert.ok(document.querySelector('.cm-mktero-image'));
    assert.ok(document.querySelector('.cm-mktero-math-display'));
    assert.ok(document.querySelector('.cm-mktero-table'));

    editor.destroy();
    dom.window.close();
});

test('refreshes rendered widgets after deferred Markdown parsing completes', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const prefix = Array.from(
        { length: 120 },
        (_, index) => (
            `Paragraph ${index + 1} contains enough text to extend the initial parse.`
        )
    ).join('\n\n');
    const markdown = `${prefix}\n\n$$\nE = mc^2\n$$`;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));

    assert.equal(syntaxTreeAvailable(view.state), false);
    assert.equal(hasRenderedWidget(view, 'math-display'), false);
    assert.equal(forceParsing(view, view.state.doc.length, 1000), true);
    assert.equal(syntaxTreeAvailable(view.state), true);
    assert.equal(hasRenderedWidget(view, 'math-display'), true);

    editor.destroy();
    dom.window.close();
});

test('does not offer PDF source navigation for an invalid mapping', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Mapped paragraph with invalid source coordinates.';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
        openSourceLocation: () => {},
    });

    editor.setDocument({
        markdown,
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: [{
                pageIndex: 0,
                bbox: [100, 100, 1001, 200],
            }],
        }],
    });

    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().addRange(range);
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    assert.equal(
        document.querySelector('[data-action="view-in-pdf"]'),
        null
    );

    editor.destroy();
    dom.window.close();
});

test('renders matched PDF annotations with their Zotero colors', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });

    editor.setDocument({
        markdown: 'Important result.',
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Important',
                comment: 'Review this',
                color: '#ffd400',
                pageLabel: '4',
                ranges: [{ from: 0, to: 9 }],
            }],
            unmatched: [],
        },
    });

    const annotation = document.querySelector('.cm-mktero-pdf-annotation');
    assert.equal(annotation.textContent, 'Important');
    assert.ok(annotation.classList.contains(
        'cm-mktero-pdf-annotation--highlight'
    ));
    assert.equal(annotation.getAttribute('data-annotation-id'), 'HIGH0001');
    assert.match(
        annotation.getAttribute('style'),
        /--mktero-annotation-color:\s*#ffd400/
    );
    assert.equal(editor.getMarkdown(), 'Important result.');

    editor.destroy();
    dom.window.close();
});

test('prefers a citation over an overlapping PDF annotation', () => {
    assertSemanticReferenceOutranksAnnotation({
        markdown: [
            'The result is supported by [1].',
            '',
            '## References',
            '',
            '[1] Alpha A. Study. 2024.',
        ].join('\n'),
        referenceText: '[1]',
        referenceSelector: '.cm-mktero-citation',
        popupSelector: '.mktero-citation-popup',
    });
});

test('prefers a table reference over an overlapping PDF annotation', () => {
    assertSemanticReferenceOutranksAnnotation({
        markdown: [
            'The result is reported in Table 5.',
            '',
            'Table 5. Model performance',
            '',
            '| Model | Accuracy |',
            '| --- | ---: |',
            '| LLaMA | 0.72 |',
        ].join('\n'),
        referenceText: 'Table 5',
        referenceSelector: '.cm-mktero-table-reference',
        popupSelector: '.mktero-table-preview-popup',
    });
});

test('prefers a figure reference over an overlapping PDF annotation', () => {
    assertSemanticReferenceOutranksAnnotation({
        markdown: [
            'The architecture is shown in Fig. 1.',
            '',
            '![Fig. 1. Pipeline architecture](images/pipeline.png)',
        ].join('\n'),
        referenceText: 'Fig. 1',
        referenceSelector: '.cm-mktero-figure-reference',
        popupSelector: '.mktero-figure-preview-popup',
        resolveImageURL: path => `blob:mktero-${path}`,
    });
});

test('shows one note marker for a commented multiline PDF annotation', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'First line\nsecond line';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'NOTE0001',
                type: 'highlight',
                text: markdown,
                comment: 'Remember this finding',
                color: '#ffd400',
                pageLabel: '4',
                ranges: [{ from: 0, to: markdown.length }],
            }],
            unmatched: [],
        },
    });

    const markers = document.querySelectorAll(
        '.cm-mktero-pdf-annotation-note'
    );
    assert.equal(markers.length, 1);
    assert.equal(markers[0].getAttribute('data-annotation-id'), 'NOTE0001');
    assert.equal(markers[0].getAttribute('role'), 'button');
    assert.equal(markers[0].getAttribute('tabindex'), '0');
    assert.equal(markers[0].textContent, '');
    assert.equal(
        markers[0].namespaceURI,
        'http://www.w3.org/1999/xhtml'
    );
    assert.ok(markers[0].querySelector(
        '.cm-mktero-pdf-annotation-note-icon'
    ));
    assert.match(
        markers[0].getAttribute('style') || '',
        /--mktero-annotation-color:\s*#ffd400/
    );
    assert.match(
        document.querySelector('.cm-mktero-pdf-annotation')
            ?.getAttribute('aria-label') || '',
        /Open annotation actions/
    );
    const firstHighlight = document.querySelector(
        '.cm-mktero-pdf-annotation'
    );
    assert.ok(markers[0].compareDocumentPosition(firstHighlight)
        & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);

    markers[0].dispatchEvent(new dom.window.MouseEvent('mouseover', {
        bubbles: true,
    }));
    assert.doesNotMatch(
        document.querySelector('.mktero-annotation-popup')?.textContent || '',
        /Remember this finding/
    );
    const click = new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    });
    markers[0].dispatchEvent(click);
    assert.equal(click.defaultPrevented, true);
    assert.match(
        document.querySelector('.mktero-annotation-popup')?.textContent || '',
        /Remember this finding/
    );

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'NOTE0001',
                type: 'highlight',
                text: markdown,
                comment: '',
                color: '#ffd400',
                pageLabel: '4',
                ranges: [{ from: 0, to: markdown.length }],
            }],
            unmatched: [],
        },
    });
    assert.equal(
        document.querySelector('.cm-mktero-pdf-annotation-note'),
        null
    );
    // The open editor survives the refresh: the reader's text is neither
    // replaced by the refreshed comment nor saved behind their back.
    assert.equal(
        document.querySelector('.mktero-annotation-note-input')?.value,
        'Remember this finding'
    );

    editor.destroy();
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);
    dom.window.close();
});

test('does not show a note marker for a whitespace-only comment', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });

    editor.setDocument({
        markdown: 'Important result.',
        annotationOverlay: {
            matched: [{
                id: 'NOTE0002',
                type: 'highlight',
                text: 'Important',
                comment: ' \n\t ',
                color: '#ffd400',
                pageLabel: '4',
                ranges: [{ from: 0, to: 9 }],
            }],
            unmatched: [],
        },
    });

    assert.equal(
        document.querySelector('.cm-mktero-pdf-annotation-note'),
        null
    );

    editor.destroy();
    dom.window.close();
});

test('renders a PDF trademark annotation over MinerU superscript markup', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'BOSE $^{®}$ headphones';
    const annotation = {
        id: 'MARK0005',
        type: 'highlight',
        text: '®',
        comment: 'Trademark note',
        color: '#ffd400',
        pageLabel: '4',
        pageIndex: 3,
        sortIndex: '00010',
    };
    const overlay = new MarkdownAnnotationOverlay({
        extractor: { extract: async () => [annotation] },
    });
    const annotationOverlay = await overlay.resolve(42, markdown);
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });

    editor.setDocument({ markdown, annotationOverlay });

    const rendered = document.querySelector('.cm-mktero-pdf-annotation');
    assert.ok(rendered);
    assert.match(rendered.textContent, /®/);
    assert.match(
        rendered.getAttribute('style'),
        /--mktero-annotation-color:\s*#ffd400/
    );
    const noteMarker = document.querySelectorAll(
        '.cm-mktero-pdf-annotation-note'
    );
    assert.equal(noteMarker.length, 1);
    noteMarker[0].dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.match(
        document.querySelector('.mktero-annotation-popup')?.textContent || '',
        /Trademark note/
    );

    editor.destroy();
    dom.window.close();
});

test('shows one note marker when an annotation covers formula content', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Result $x+y$ observed.';
    const from = markdown.indexOf('x+y');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'MATH0001',
                type: 'highlight',
                text: 'x+y',
                comment: 'Formula note',
                color: '#ff6666',
                pageLabel: '7',
                ranges: [{ from, to: from + 3 }],
            }],
            unmatched: [],
        },
    });

    const rendered = document.querySelector(
        '.cm-mktero-math .cm-mktero-pdf-annotation'
    );
    assert.ok(rendered);
    assert.match(rendered.textContent, /x\s*\+\s*y/);
    const noteMarkers = document.querySelectorAll(
        '.cm-mktero-pdf-annotation-note'
    );
    assert.equal(noteMarkers.length, 1);
    assert.ok(rendered.contains(noteMarkers[0]));
    assert.equal(rendered.firstElementChild, noteMarkers[0]);

    noteMarkers[0].dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.match(
        document.querySelector('.mktero-annotation-popup')?.textContent || '',
        /Formula note/
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('highlights a display math formula covered by an annotation', () => {
    const formula = 'A_t = (P, \\Sigma_t, O_t)';
    const markdown = [
        'Intro paragraph.',
        '',
        '$$',
        formula,
        '$$',
        '',
        'Body paragraph.',
    ].join('\n');
    const from = markdown.indexOf('$$');
    const to = markdown.lastIndexOf('$$') + 2;
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });
    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'MATHDISP1',
                type: 'highlight',
                text: formula,
                color: '#ffd400',
                ranges: [{ from, to }],
            }],
            unmatched: [],
        },
    });

    const highlight = document.querySelector(
        '.cm-mktero-math-display .cm-mktero-pdf-annotation--highlight'
    );
    assert.ok(highlight);
    assert.match(highlight.getAttribute('style') || '', /#ffd400/i);

    editor.destroy();
    dom.window.close();
});

test('keeps MathML intact when a formula and the passage containing it are both marked', t => {
    const markdown = 'Before $x+y$.\n\n$$\nx+y\n$$\n\nAfter.';
    const { editor, document, dom } = createAnnotationSelectionEditor(markdown, 'local');
    t.after(() => {
        editor.destroy();
        dom.window.close();
    });
    const formulas = () => [...document.querySelectorAll('.cm-content math')].map(math => math.outerHTML);
    const original = formulas();
    assert.equal(original.length, 2);
    const from = markdown.indexOf('$$');
    const matched = [
        { id: 'INLINE', type: 'underline', color: '#ff6666', text: 'x+y', ranges: [{ from: 7, to: 12 }] },
        { id: 'DISPLAY', type: 'underline', color: '#ff6666', text: 'x+y', comment: 'Check',
            ranges: [{ from, to: markdown.lastIndexOf('$$') + 2 }] },
        { id: 'PASSAGE', type: 'highlight', color: '#ffd400', text: markdown,
            ranges: [{ from: 0, to: markdown.length }] },
    ];
    editor.setDocument({ markdown, annotationOverlay: { matched, unmatched: [] } });
    assert.deepEqual(formulas(), original);
    for (const math of document.querySelectorAll('.cm-content math')) {
        assert.ok(math.closest('.cm-mktero-pdf-annotation--underline'));
        assert.ok(math.closest('.cm-mktero-pdf-annotation--highlight'));
    }
    assert.equal(document.querySelectorAll('.cm-mktero-math-display .cm-mktero-pdf-annotation-note').length, 1);
});

test('edits PDF annotation notes safely after clicking the note marker', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    let updatedNote;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
        updateAnnotationComment(annotationID, comment) {
            updatedNote = { annotationID, comment };
        },
    });
    editor.setDocument({
        markdown: 'Important result.',
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Important',
                comment: '<img src=x onerror=alert(1)> Review this',
                color: '#ffd400',
                pageLabel: '4',
                ranges: [{ from: 0, to: 9 }],
            }],
            unmatched: [],
        },
    });
    const annotation = document.querySelector('.cm-mktero-pdf-annotation');
    const noteMarker = document.querySelector(
        '.cm-mktero-pdf-annotation-note'
    );

    annotation.dispatchEvent(new dom.window.MouseEvent('mouseover', {
        bubbles: true,
    }));
    assert.doesNotMatch(
        document.querySelector('.mktero-annotation-popup')?.textContent || '',
        /Review this/
    );

    noteMarker.dispatchEvent(new dom.window.MouseEvent('mouseover', {
        bubbles: true,
    }));
    assert.doesNotMatch(
        document.querySelector('.mktero-annotation-popup')?.textContent || '',
        /Review this/
    );
    assert.equal(noteMarker.getAttribute('role'), 'button');
    assert.equal(noteMarker.getAttribute('tabindex'), '0');
    assert.equal(noteMarker.getAttribute('aria-label'), 'Edit comment');

    noteMarker.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));

    const popup = document.querySelector('.mktero-annotation-popup');
    assert.equal(annotation.getAttribute('role'), 'button');
    assert.equal(annotation.getAttribute('tabindex'), '0');
    assert.equal(popup.getAttribute('role'), 'dialog');
    assert.match(popup.textContent, /Page 4/);
    assert.match(popup.textContent, /<img src=x onerror=alert\(1\)> Review this/);
    assert.equal(popup.querySelector('img'), null);
    const input = popup.querySelector('.mktero-annotation-note-input');
    assert.equal(
        input.value,
        '<img src=x onerror=alert(1)> Review this'
    );
    input.value = 'Revised safely';
    popup.querySelector('.mktero-annotation-note-save').click();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(updatedNote, {
        annotationID: 'HIGH0001',
        comment: 'Revised safely',
    });
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);

    editor.destroy();
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);
    dom.window.close();
});

test('adds a comment from the actions of an uncommented PDF annotation', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    let updatedNote;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
        updateAnnotationComment(annotationID, comment) {
            updatedNote = { annotationID, comment };
        },
    });
    editor.setDocument({
        markdown: 'Important result.',
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Important',
                comment: '',
                color: '#ffd400',
                pageLabel: '4',
                ranges: [{ from: 0, to: 9 }],
            }],
            unmatched: [],
        },
    });
    const annotation = document.querySelector('.cm-mktero-pdf-annotation');

    annotation.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    const commentButton = document.querySelector('.mktero-annotation-actions [data-action="add-note"]');
    assert.equal(commentButton.getAttribute('aria-label'), 'Add comment');
    commentButton.click();
    const popup = document.querySelector('.mktero-annotation-popup');
    const input = popup.querySelector('.mktero-annotation-note-input');
    assert.equal(input.value, '');
    assert.equal(document.activeElement, input);

    input.value = 'New note';
    popup.querySelector('.mktero-annotation-note-save').click();
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(updatedNote, {
        annotationID: 'HIGH0001',
        comment: 'New note',
    });
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);

    editor.destroy();
    dom.window.close();
});

test('saves an open annotation note when clicking outside it', async () => {
    const dom = new JSDOM(
        '<!doctype html><button id="outside">Outside</button><div id="editor"></div>',
        { pretendToBeVisual: true }
    );
    const { document } = dom.window;
    let updatedNote;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
        updateAnnotationComment(annotationID, comment) {
            updatedNote = { annotationID, comment };
        },
    });
    editor.setDocument({
        markdown: 'Important result.',
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Important',
                comment: 'Review this',
                color: '#ffd400',
                pageLabel: '4',
                ranges: [{ from: 0, to: 9 }],
            }],
            unmatched: [],
        },
    });
    document.querySelector('.cm-mktero-pdf-annotation-note').dispatchEvent(
        new dom.window.MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );
    const popup = document.querySelector('.mktero-annotation-popup');
    popup.querySelector('.mktero-annotation-note-input').value = 'Saved outside';

    document.querySelector('#outside').dispatchEvent(
        new dom.window.MouseEvent('mousedown', {
            bubbles: true,
            button: 0,
        })
    );
    await Promise.resolve();

    assert.deepEqual(updatedNote, {
        annotationID: 'HIGH0001',
        comment: 'Saved outside',
    });
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);

    editor.destroy();
    dom.window.close();
});

function refreshedAnnotationOverlay(comment = 'Review this') {
    // Every annotation refresh publishes a new overlay object, even when the
    // annotations themselves did not change.
    return {
        matched: [{
            id: 'HIGH0001',
            type: 'highlight',
            text: 'Important',
            comment,
            color: '#ffd400',
            pageLabel: '4',
            ranges: [{ from: 0, to: 9 }],
        }],
        unmatched: [],
    };
}

function openSelectionNoteDraft(dom, document) {
    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().addRange(range);
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    document.querySelector('[data-action="add-note"]').click();
    return document.querySelector('.mktero-annotation-note-input');
}

function waitForAnnotationPopupToClose(dom, document) {
    return new Promise(resolve => {
        if (!document.querySelector('.mktero-annotation-popup')) {
            resolve();
            return;
        }
        const observer = new dom.window.MutationObserver(() => {
            if (document.querySelector('.mktero-annotation-popup')) return;
            observer.disconnect();
            resolve();
        });
        observer.observe(document.body, { childList: true, subtree: true });
    });
}

test('dismisses an ordinary drag if a banner moves the reader and accepts the next drag', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', { pretendToBeVisual: true });
    const { document, PointerEvent, MouseEvent } = dom.window;
    const editor = createInlineMarkdownEditor({
        document, parent: document.querySelector('#editor'), initialMarkdown: 'The original passage.',
    });
    try {
        const scroller = document.querySelector('.cm-scroller');
        const line = document.querySelector('.cm-line');
        let top = 0;
        scroller.getBoundingClientRect = () => new dom.window.DOMRect(0, top, 600, 400);
        const drag = () => {
            const pointer = { bubbles: true, button: 0, isPrimary: true, pointerType: 'mouse' };
            line.dispatchEvent(new PointerEvent('pointerdown', pointer));
            const range = document.createRange();
            range.selectNodeContents(line);
            document.getSelection().removeAllRanges();
            document.getSelection().addRange(range);
            top = 34;
            line.dispatchEvent(new PointerEvent('pointerup', pointer));
            line.dispatchEvent(new MouseEvent('mouseup', pointer));
        };
        drag();
        assert.equal(document.getSelection().isCollapsed, true);
        assert.equal(document.querySelector('.mktero-markdown-selection-actions'), null);
        drag();
        assert.ok(document.querySelector('.mktero-markdown-selection-actions'));
    }
    finally {
        editor.destroy();
        dom.window.close();
    }
});

test('forwards the popup destination through source-selection preparation', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', { pretendToBeVisual: true });
    const { document } = dom.window;
    const markdown = 'Evidence from the original paper.';
    const calls = [];
    let currentIdentity = 'note:8';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        addToNoteState: () => ({ status: 'enabled', targetTitle: 'Question A',
            targetIdentity: currentIdentity }),
        async addSelectionToNote(annotation, context, targetIdentity) {
            calls.push({ annotation, context, targetIdentity });
        },
    });
    try {
        const line = document.querySelector('.cm-line');
        const range = document.createRange();
        range.selectNodeContents(line);
        document.getSelection().addRange(range);
        line.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, button: 0 }));
        const button = document.querySelector('[data-action="add-to-note"]');
        assert.ok(button);
        assert.equal(button.title, 'Add to note: Question A');
        currentIdentity = 'note:9';
        button.click();
        await waitForAnnotationPopupToClose(dom, document);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].targetIdentity, 'note:8');
        assert.equal(calls[0].annotation.text, markdown);
        assert.deepEqual(calls[0].annotation.ranges, [{ from: 0, to: markdown.length }]);
    }
    finally {
        editor.destroy();
        dom.window.close();
    }
});

test('keeps a note draft open when only the annotations refresh', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Select this Markdown text.';
    const created = [];
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        async createMarkdownAnnotation(annotation) {
            created.push(annotation);
            return { ...annotation, id: 'mktero-local-1' };
        },
    });
    const input = openSelectionNoteDraft(dom, document);
    input.value = 'Half-typed note';
    assert.equal(editor.hasReadingSelection(), true);

    // A background sync republishes the same document with a new overlay.
    editor.setDocument({
        markdown,
        annotationOverlay: { matched: [], unmatched: [] },
    });

    const kept = document.querySelector('.mktero-annotation-note-input');
    assert.equal(kept, input);
    assert.equal(kept.value, 'Half-typed note');
    assert.equal(
        document.querySelector('.cm-mktero-selection-retained')?.textContent,
        markdown
    );
    assert.deepEqual(created, []);

    document.querySelector('.mktero-annotation-note-save').click();
    await waitForAnnotationPopupToClose(dom, document);
    assert.equal(created.length, 1);
    assert.equal(created[0].comment, 'Half-typed note');
    assert.deepEqual(created[0].ranges, [{ from: 0, to: 26 }]);

    editor.destroy();
    dom.window.close();
});

test('keeps an annotation note editor open when its annotations refresh', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    let updatedNote = null;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
        updateAnnotationComment(annotationID, comment) {
            updatedNote = { annotationID, comment };
        },
    });
    editor.setDocument({
        markdown: 'Important result.',
        annotationOverlay: refreshedAnnotationOverlay(),
    });
    document.querySelector('.cm-mktero-pdf-annotation-note').dispatchEvent(
        new dom.window.MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );
    const input = document.querySelector('.mktero-annotation-note-input');
    input.value = 'Still typing';

    editor.setDocument({
        markdown: 'Important result.',
        annotationOverlay: refreshedAnnotationOverlay(),
    });

    assert.equal(document.querySelector('.mktero-annotation-note-input'), input);
    assert.equal(input.value, 'Still typing');
    assert.equal(updatedNote, null);

    document.querySelector('.mktero-annotation-note-save').click();
    await waitForAnnotationPopupToClose(dom, document);
    assert.deepEqual(updatedNote, {
        annotationID: 'HIGH0001',
        comment: 'Still typing',
    });

    editor.destroy();
    dom.window.close();
});

test('saves an open annotation note before the document is replaced', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    let updatedNote = null;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
        updateAnnotationComment(annotationID, comment) {
            updatedNote = { annotationID, comment };
        },
    });
    editor.setDocument({
        markdown: 'Important result.',
        annotationOverlay: refreshedAnnotationOverlay(),
    });
    document.querySelector('.cm-mktero-pdf-annotation-note').dispatchEvent(
        new dom.window.MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );
    document.querySelector('.mktero-annotation-note-input').value = 'Keep me';

    editor.setDocument({
        markdown: 'Important result, with a restored figure.',
        annotationOverlay: refreshedAnnotationOverlay(),
    });
    await waitForAnnotationPopupToClose(dom, document);

    assert.deepEqual(updatedNote, {
        annotationID: 'HIGH0001',
        comment: 'Keep me',
    });

    editor.destroy();
    dom.window.close();
});

test('opens saved actions from a body mark and reanchors them after an annotation refresh', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });
    editor.setDocument({
        markdown: 'Important result.',
        annotationOverlay: refreshedAnnotationOverlay(),
    });
    const mark = () => document.querySelector('.cm-mktero-pdf-annotation');
    mark().dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, button: 0 }));
    const dialog = document.querySelector('.mktero-annotation-popup');
    assert.equal(dialog.getAttribute('aria-label'), 'Annotation actions');
    assert.equal(mark().getAttribute('aria-describedby'), dialog.id);

    const next = refreshedAnnotationOverlay();
    next.matched[0].color = '#2ea8e5';
    editor.setDocument({
        markdown: 'Important result.',
        annotationOverlay: next,
    });

    assert.equal(document.querySelector('.mktero-annotation-popup'), dialog);
    assert.equal(mark().getAttribute('aria-describedby'), dialog.id);
    assert.equal(dialog.querySelector('[aria-pressed="true"]').dataset.color, '#2ea8e5');

    const marker = document.querySelector('.cm-mktero-pdf-annotation-note');
    marker.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    assert.equal(document.querySelector('textarea').value, next.matched[0].comment);

    editor.destroy();
    dom.window.close();
});

test('keeps a note draft open when the reader scrolls underneath it', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Select this Markdown text.',
        async createMarkdownAnnotation(annotation) {
            return { ...annotation, id: 'mktero-local-1' };
        },
    });
    const input = openSelectionNoteDraft(dom, document);
    input.value = 'Half-typed note';
    const scroller = document.querySelector('.cm-scroller');

    // CodeMirror also scrolls by itself to keep its anchor after a refresh.
    scroller.dispatchEvent(new dom.window.Event('scroll'));
    scroller.dispatchEvent(new dom.window.WheelEvent('wheel', {
        bubbles: true,
    }));

    assert.equal(document.querySelector('.mktero-annotation-note-input'), input);
    assert.equal(input.value, 'Half-typed note');

    editor.destroy();
    dom.window.close();
});

test('does not swap an open note editor for actions on a hovered highlight', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    let updatedNote = null;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
        updateAnnotationComment(annotationID, comment) {
            updatedNote = { annotationID, comment };
        },
    });
    editor.setDocument({
        markdown: 'Important result. Second finding.',
        annotationOverlay: {
            matched: [
                refreshedAnnotationOverlay().matched[0],
                {
                    id: 'HIGH0002',
                    type: 'highlight',
                    text: 'Second',
                    comment: '',
                    color: '#ffd400',
                    ranges: [{ from: 18, to: 24 }],
                },
            ],
            unmatched: [],
        },
    });
    document.querySelector('.cm-mktero-pdf-annotation-note').dispatchEvent(
        new dom.window.MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );
    const input = document.querySelector('.mktero-annotation-note-input');
    input.value = 'On my way to Save';

    document.querySelector('[data-annotation-id="HIGH0002"]').dispatchEvent(
        new dom.window.MouseEvent('mouseover', { bubbles: true })
    );
    await new Promise(resolve => {
        setTimeout(resolve, 260);
    });

    assert.equal(document.querySelector('.mktero-annotation-note-input'), input);
    assert.equal(input.value, 'On my way to Save');
    assert.equal(updatedNote, null);

    editor.destroy();
    dom.window.close();
});

test('opens annotation actions only after an intentional hover', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        getAnnotationTool: () => 'highlight',
        createMarkdownAnnotation: async draft => draft,
    });
    editor.setDocument({
        markdown: 'Important result.',
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Important',
                comment: '',
                color: '#ffd400',
                ranges: [{ from: 0, to: 9 }],
            }],
            unmatched: [],
        },
    });
    const annotation = document.querySelector('.cm-mktero-pdf-annotation');
    const line = document.querySelector('.cm-line');
    const scheduled = new Map();
    const originalSetTimeout = dom.window.setTimeout;
    const originalClearTimeout = dom.window.clearTimeout;
    let nextTimerID = 1;
    dom.window.setTimeout = (callback, delay) => {
        const timerID = nextTimerID++;
        scheduled.set(timerID, { callback, delay });
        return timerID;
    };
    dom.window.clearTimeout = timerID => scheduled.delete(timerID);

    document.elementFromPoint = () => line;
    document.caretPositionFromPoint = () => ({ offsetNode: annotation.firstChild, offset: 0 });
    EditorView.findFromDOM(line).coordsForChar = () => ({
        left: 0, top: 0, right: 10, bottom: 20, width: 10, height: 20,
    });
    const press = new dom.window.PointerEvent('pointerdown', {
        pointerType: 'mouse', isPrimary: true, pointerId: 1, button: 0, bubbles: true, cancelable: true,
    });
    line.dispatchEvent(press);
    assert.equal(press.defaultPrevented, true);
    annotation.dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true }));
    assert.ok(![...scheduled.values()].some(timer => timer.delay === 220));
    editor.cancelAnnotationGesture();

    annotation.dispatchEvent(new dom.window.MouseEvent('mouseover', {
        bubbles: true,
    }));

    assert.equal(document.querySelector('.mktero-annotation-popup'), null);
    assert.equal([...scheduled.values()].at(-1)?.delay, 220);

    annotation.dispatchEvent(new dom.window.MouseEvent('mouseout', {
        bubbles: true,
        relatedTarget: line,
    }));
    assert.equal(scheduled.size, 0);

    annotation.dispatchEvent(new dom.window.MouseEvent('mouseover', {
        bubbles: true,
    }));
    const [hoverTimerID, hover] = [...scheduled.entries()].at(-1);
    scheduled.delete(hoverTimerID);
    hover.callback();

    assert.ok(document.querySelector('.mktero-annotation-popup'));

    line.dispatchEvent(new dom.window.MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
    }));
    annotation.dispatchEvent(new dom.window.MouseEvent('mouseover', {
        bubbles: true,
    }));
    assert.equal([...scheduled.values()].at(-1)?.delay, 220);

    editor.destroy();
    assert.equal(scheduled.size, 0);
    dom.window.setTimeout = originalSetTimeout;
    dom.window.clearTimeout = originalClearTimeout;
    dom.window.close();
});

test('shows note, PDF navigation, color, and delete actions when focusing a PDF annotation', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    let resolveColorChange;
    let resolveDelete;
    let updatedNote;
    let openedAnnotationID;
    const colorChanged = new Promise(resolve => {
        resolveColorChange = resolve;
    });
    const deleted = new Promise(resolve => {
        resolveDelete = resolve;
    });
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
        changeAnnotationColor(annotationID, color) {
            resolveColorChange({ annotationID, color });
        },
        deleteAnnotation(annotationID) {
            resolveDelete(annotationID);
        },
        updateAnnotationComment(annotationID, comment) {
            updatedNote = { annotationID, comment };
        },
        openAnnotationInPDF(annotationID) {
            openedAnnotationID = annotationID;
        },
    });
    editor.setDocument({
        markdown: 'Important result.',
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'Important',
                comment: 'Private note',
                color: '#ffd400',
                pageLabel: '4',
                ranges: [{ from: 0, to: 9 }],
            }],
            unmatched: [],
        },
    });
    const annotation = document.querySelector('.cm-mktero-pdf-annotation');

    annotation.dispatchEvent(new dom.window.FocusEvent('focusin', {
        bubbles: true,
    }));

    const popup = document.querySelector('.mktero-annotation-popup');
    const colorButtons = popup.querySelectorAll(
        '.mktero-annotation-color-button'
    );
    assert.equal(colorButtons.length, 8);
    assert.equal(
        popup.querySelector('[data-color="#ffd400"]')
            ?.getAttribute('aria-pressed'),
        'true'
    );
    const noteButton = popup.querySelector('.mktero-annotation-note-button');
    assert.ok(noteButton);
    assert.equal(
        noteButton.querySelector('svg')?.getAttribute('data-lucide'),
        'message-square-plus'
    );
    const sourceButton = popup.querySelector('.mktero-annotation-source-button');
    assert.ok(sourceButton);
    assert.equal(
        sourceButton.querySelector('svg')?.getAttribute('data-lucide'),
        'external-link'
    );
    assert.doesNotMatch(popup.textContent, /Private note/);

    sourceButton.click();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(openedAnnotationID, 'HIGH0001');
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);

    annotation.dispatchEvent(new dom.window.FocusEvent('focusin', {
        bubbles: true,
    }));
    document.querySelector('.mktero-annotation-note-button').click();
    const notePopup = document.querySelector('.mktero-annotation-popup');
    const noteInput = notePopup.querySelector('.mktero-annotation-note-input');
    noteInput.value = 'Revised note';
    notePopup.querySelector('.mktero-annotation-note-save').click();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(updatedNote, {
        annotationID: 'HIGH0001',
        comment: 'Revised note',
    });
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);

    annotation.dispatchEvent(new dom.window.FocusEvent('focusin', {
        bubbles: true,
    }));
    const colorPopup = document.querySelector('.mktero-annotation-popup');
    colorPopup.querySelector('[data-color="#ff6666"]').click();
    assert.deepEqual(await colorChanged, {
        annotationID: 'HIGH0001',
        color: '#ff6666',
    });
    await settle();
    assert.equal(document.querySelector('.mktero-annotation-popup'), colorPopup);
    assert.equal(colorPopup.querySelector('[aria-pressed="true"]')?.dataset.color, '#ff6666');
    colorPopup.querySelector('.mktero-annotation-delete-button').click();
    assert.equal(await deleted, 'HIGH0001');
    await settle();
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);

    editor.destroy();
    dom.window.close();
});

test('does not offer PDF navigation for a local Markdown annotation', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
        openAnnotationInPDF: () => assert.fail(
            'Local Markdown annotations must not open PDF annotations'
        ),
    });
    editor.setDocument({
        markdown: 'Local annotation.',
        annotationOverlay: {
            matched: [{
                id: 'mktero-local-1',
                source: 'markdown',
                type: 'highlight',
                text: 'Local annotation',
                comment: 'Local note',
                color: '#ffd400',
                ranges: [{ from: 0, to: 16 }],
            }],
            unmatched: [],
        },
    });
    const annotation = document.querySelector('.cm-mktero-pdf-annotation');
    annotation.dispatchEvent(new dom.window.MouseEvent('mouseover', {
        bubbles: true,
    }));

    assert.equal(
        document.querySelector('.mktero-annotation-source-button'),
        null
    );

    editor.destroy();
    dom.window.close();
});

test('renders PDF annotations inside a rendered Markdown table', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '| Claim |',
        '| --- |',
        '| Important result |',
    ].join('\n');
    const from = 20;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'TABLE001',
                type: 'underline',
                text: 'Important',
                comment: 'Table note',
                color: '#2ea8e5',
                pageLabel: '5',
                ranges: [{ from, to: from + 9 }],
            }],
            unmatched: [],
        },
    });

    const annotation = document.querySelector(
        '.cm-mktero-table td .cm-mktero-pdf-annotation'
    );
    assert.equal(annotation.textContent, 'Important');
    assert.ok(annotation.classList.contains(
        'cm-mktero-pdf-annotation--underline'
    ));
    assert.equal(annotation.getAttribute('data-annotation-id'), 'TABLE001');
    const noteMarker = annotation.querySelector(
        '.cm-mktero-pdf-annotation-note'
    );
    assert.ok(noteMarker);
    assert.equal(annotation.firstElementChild, noteMarker);
    noteMarker.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.match(
        document.querySelector('.mktero-annotation-popup').textContent,
        /Table note/
    );

    editor.destroy();
    dom.window.close();
});

test('uses the resolved source range for repeated text in rendered widgets', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '| Claim | Claim |',
        '| --- | --- |',
        '| repeated | repeated |',
    ].join('\n');
    const from = markdown.lastIndexOf('repeated');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'TABLE003',
                type: 'highlight',
                text: 'repeated',
                comment: '',
                color: '#ffd400',
                pageLabel: '5',
                ranges: [{ from, to: from + 'repeated'.length }],
            }],
            unmatched: [],
        },
    });

    const cells = [...document.querySelectorAll('.cm-mktero-table td')];
    assert.equal(cells[0].querySelector('.cm-mktero-pdf-annotation'), null);
    const annotation = cells[1].querySelector(
        '.cm-mktero-pdf-annotation'
    );
    assert.equal(annotation?.textContent, 'repeated');

    const range = document.createRange();
    range.selectNodeContents(annotation);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
    const mouseDown = new dom.window.MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        button: 0,
    });
    annotation.dispatchEvent(mouseDown);

    const click = new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    });
    annotation.dispatchEvent(click);

    assert.equal(mouseDown.defaultPrevented, false);
    assert.equal(click.defaultPrevented, false);
    assert.equal(document.getSelection().toString(), 'repeated');
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);

    editor.destroy();
    dom.window.close();
});

test('renders PDF annotations inside an academic figure caption', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '![Figure 1. Important result.](images/figure.png)';
    const from = markdown.indexOf('Important result');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => 'blob:mktero-figure',
    });

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'FIGURE01',
                type: 'highlight',
                text: 'Important result',
                comment: 'Figure note',
                color: '#a28ae5',
                pageLabel: '6',
                ranges: [{ from, to: from + 'Important result'.length }],
            }],
            unmatched: [],
        },
    });

    const annotation = document.querySelector(
        '.mktero-figure figcaption .cm-mktero-pdf-annotation'
    );
    assert.equal(annotation?.textContent, 'Important result');
    assert.match(
        annotation?.getAttribute('style') || '',
        /--mktero-annotation-color:\s*#a28ae5/
    );

    editor.destroy();
    dom.window.close();
});

test('places two caption highlights around escaped formulas by source range', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '![Figure 4: Heatmaps report $\\\\Delta$ in points, '
        + 'and bars report $\\\\alpha$ per unit.](images/figure.png)';
    const first = {
        from: markdown.indexOf('Heatmaps'),
        to: markdown.indexOf(' in points') + ' in points'.length,
    };
    const second = {
        from: markdown.indexOf('bars'),
        to: markdown.indexOf(' per unit') + ' per unit'.length,
    };
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => 'blob:mktero-figure',
    });

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'CAPTION1',
                type: 'highlight',
                text: 'Heatmaps report \\\\Delta in points',
                comment: 'Delta note',
                color: '#ffd400',
                pageLabel: '8',
                ranges: [first],
            }, {
                id: 'CAPTION2',
                type: 'highlight',
                text: 'bars report \\\\alpha per unit',
                comment: '',
                color: '#5fb236',
                pageLabel: '8',
                ranges: [second],
            }],
            unmatched: [],
        },
    });

    const visible = element => {
        const walker = document.createTreeWalker(
            element,
            dom.window.NodeFilter.SHOW_TEXT
        );
        let text = '';
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.parentElement.closest('annotation')) text += node.textContent;
        }
        return text;
    };
    const rendered = [...document.querySelectorAll(
        'figcaption .cm-mktero-pdf-annotation'
    )];
    assert.deepEqual(
        rendered.map(element => element.dataset.annotationId),
        ['CAPTION1', 'CAPTION2']
    );
    assert.equal(visible(rendered[0]), 'Heatmaps report Δ in points');
    assert.equal(visible(rendered[1]), 'bars report α per unit');
    assert.equal(
        document.querySelectorAll('.cm-mktero-pdf-annotation-note').length,
        1
    );
    assert.equal(
        rendered[0].querySelector('.cm-mktero-pdf-annotation-note') !== null,
        true
    );

    editor.destroy();
    dom.window.close();
});

test('shows the table part of a highlight that starts in the paragraph above', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Intro text.\n\n| A | B |\n| --- | --- |\n| ratio $\\frac{a}{b}$ | 3 |\n';
    const from = markdown.indexOf('text.');
    const to = markdown.indexOf(' | 3 |');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'CROSS001',
                type: 'highlight',
                text: 'text. A B ratio \\frac{a}{b}',
                comment: '',
                color: '#ffd400',
                pageLabel: '3',
                ranges: [{ from, to }],
            }],
            unmatched: [],
        },
    });

    const cells = [...document.querySelectorAll('.cm-mktero-table th, .cm-mktero-table td')];
    assert.deepEqual(
        cells.map(cell => cell.querySelectorAll('.cm-mktero-pdf-annotation').length),
        [1, 1, 1, 0]
    );
    assert.ok(cells[2].querySelector('.cm-mktero-pdf-annotation .math-inline'));

    editor.destroy();
    dom.window.close();
});

test('keeps a table caption highlight that reaches into the first cell', () => {
    for (const [label, markdown, captionText] of [
        ['plain', 'Table 1. Accuracy of the model\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n', 'Accuracy of the model'],
        ['formula', 'Table 1. Accuracy of $\\frac{a}{b}$ ratios\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n', 'Accuracy of ab ratios'],
    ]) {
        const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
            pretendToBeVisual: true,
        });
        const { document } = dom.window;
        const from = markdown.indexOf('Accuracy');
        const to = markdown.indexOf('| a') + '| a'.length;
        const editor = createInlineMarkdownEditor({
            parent: document.querySelector('#editor'),
            initialMarkdown: '',
            resolveImageURL: () => null,
        });

        editor.setDocument({
            markdown,
            annotationOverlay: {
                matched: [{
                    id: 'TCAP0001',
                    type: 'highlight',
                    text: markdown.slice(from, markdown.indexOf('\n')),
                    comment: 'Caption note',
                    color: '#ffd400',
                    pageLabel: '2',
                    ranges: [{ from, to }],
                }],
                unmatched: [],
            },
        });

        const caption = document.querySelector('.cm-mktero-table caption');
        assert.ok(caption, label);
        const marks = [...caption.querySelectorAll('.cm-mktero-pdf-annotation')];
        const visible = element => {
            const walker = document.createTreeWalker(
                element,
                dom.window.NodeFilter.SHOW_TEXT
            );
            let text = '';
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (!node.parentElement.closest('annotation')) text += node.textContent;
            }
            return text;
        };
        assert.equal(marks.map(visible).join(''), captionText, label);
        assert.ok(caption.querySelector('.cm-mktero-pdf-annotation-note'), label);

        editor.destroy();
        dom.window.close();
    }
});

test('shows a highlight in a table caption split over a label line', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Table 1.\n\nAccuracy of $\\frac{a}{b}$ ratios\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n';
    const from = markdown.indexOf('Accuracy');
    const to = markdown.indexOf('ratios') + 'ratios'.length;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'SPLIT001',
                type: 'highlight',
                text: 'Accuracy of \\frac{a}{b} ratios',
                comment: '',
                color: '#ffd400',
                pageLabel: '2',
                ranges: [{ from, to }],
            }],
            unmatched: [],
        },
    });

    const caption = document.querySelector('.cm-mktero-table caption');
    assert.ok(caption);
    const mark = caption.querySelector('.cm-mktero-pdf-annotation');
    assert.ok(mark?.querySelector('.math-inline'));
    assert.equal(mark.querySelector('.mktero-table-label'), null);

    editor.destroy();
    dom.window.close();
});

test('places cell highlights in a GFM table whose caption mentions a table tag', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Table 1. Compare the <table> element\n\n| a | b |\n| --- | --- |\n| ratio $\\frac{a}{b}$ | 2 |\n';
    const from = markdown.indexOf('ratio');
    const to = markdown.indexOf(' | 2 |');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'TTAG0001',
                type: 'highlight',
                text: 'ratio \\frac{a}{b}',
                comment: '',
                color: '#ffd400',
                pageLabel: '2',
                ranges: [{ from, to }],
            }],
            unmatched: [],
        },
    });

    const cells = [...document.querySelectorAll('.cm-mktero-table td')];
    assert.ok(cells[0].querySelector('.cm-mktero-pdf-annotation .math-inline'));

    editor.destroy();
    dom.window.close();
});

test('places cell highlights in the second HTML table of a block', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '<table><tr><td>first $\\frac{a}{b}$ one</td></tr></table>\n'
        + '<table><tr><td>second $\\hat{y}$ two</td></tr></table>\n';
    const ranges = ['first', 'second'].map(word => ({
        from: markdown.indexOf(word),
        to: markdown.indexOf(word === 'first' ? ' one' : ' two') + 4,
    }));
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: ranges.map((range, index) => ({
                id: `HTML000${index}`,
                type: 'highlight',
                text: markdown.slice(range.from, range.to),
                comment: '',
                color: '#ffd400',
                pageLabel: '2',
                ranges: [range],
            })),
            unmatched: [],
        },
    });

    const cells = [...document.querySelectorAll('td')];
    assert.equal(cells.length, 2);
    for (const cell of cells) {
        const mark = cell.querySelector('.cm-mktero-pdf-annotation');
        assert.ok(mark?.querySelector('.math-inline'), cell.textContent);
    }

    editor.destroy();
    dom.window.close();
});

test('keeps one highlight across a caption formula and its following prose', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '![Figure 2. Established, that is $Y=D(X)$ is the maximum of D.](images/figure.png)';
    const from = markdown.indexOf('Established');
    const to = markdown.indexOf('](images/figure.png)');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => 'blob:mktero-figure',
    });

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'MATH0003',
                type: 'highlight',
                text: 'Established, that is Y=D(X) is the maximum of D.',
                comment: '',
                color: '#ffd400',
                pageLabel: '4',
                ranges: [{ from, to }],
            }],
            unmatched: [],
        },
    });

    const rendered = document.querySelectorAll('.cm-mktero-pdf-annotation');
    assert.equal(rendered.length, 1);
    assert.match(rendered[0].textContent, /Y=D\(X\)/);
    assert.match(rendered[0].textContent, /maximum of D\.$/);

    editor.destroy();
    dom.window.close();
});

test('normalizes PDF annotation whitespace inside rendered widgets', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '| Claim |',
        '| --- |',
        '| Important result |',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        resolveImageURL: () => null,
    });

    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'TABLE002',
                type: 'highlight',
                text: 'Important\nresult',
                comment: '',
                color: '#ffd400',
                pageLabel: '5',
                matchKind: 'normalized',
                ranges: [{ from: 20, to: 36 }],
            }],
            unmatched: [],
        },
    });

    assert.equal(
        document.querySelector(
            '.cm-mktero-table td .cm-mktero-pdf-annotation'
        ).textContent,
        'Important result'
    );

    editor.destroy();
    dom.window.close();
});

test('renders inactive Markdown formatting and formulas without rewriting source', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '# Paper\n\n**Bold** and $E = mc^2$.';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openLink: () => {},
    });

    assert.equal(editor.getMarkdown(), markdown);
    assert.equal(document.querySelector('.cm-mktero-strong').textContent, 'Bold');
    assert.ok(document.querySelector('.cm-mktero-math math'));
    assert.doesNotMatch(document.querySelector('.cm-content').textContent, /\*\*Bold\*\*/);

    editor.destroy();
    dom.window.close();
});

test('renders inline math followed immediately by CJK prose', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '观察到的基线MADRS评分为$23.6 \\pm 8.3$分，',
        '干预后评分降至$10.2 \\pm 4.8$分。',
    ].join('');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const inlineMath = [...document.querySelectorAll('.cm-mktero-math')];

    assert.equal(inlineMath.length, 2);
    assert.ok(inlineMath.every(widget => widget.querySelector('math')));
    assert.deepEqual(
        inlineMath.map(widget => widget.querySelector('annotation').textContent),
        ['23.6 \\pm 8.3', '10.2 \\pm 4.8']
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('keeps later rendered widgets while typing in a correction block', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Editable paragraph before the formula.',
        '',
        'Area is $x^2$ after the edit.',
        '',
        '## References',
        '',
        '[1] Alpha A. First paper. 2020.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        async onCommitCorrection() {},
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: markdown.indexOf('\n'),
        }],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const content = document.querySelector('.cm-content');
    const formula = document.querySelector('.cm-mktero-math');
    assert.ok(formula);

    view.posAtCoords = () => 4;
    content.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 8,
        clientY: 8,
    }));
    view.dispatch({
        changes: { from: 4, insert: ' edited' },
    });

    assert.equal(document.querySelector('.cm-mktero-math'), formula);
    assert.match(editor.getMarkdown(), /Edit editedable paragraph/);
    editor.destroy();
    dom.window.close();
});

test('keeps Markdown escape slashes hidden in the read-only view', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '\\- fast, convenient online submission';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const content = document.querySelector('.cm-content');

    assert.equal(content.textContent, '- fast, convenient online submission');
    assert.equal(editor.getMarkdown(), markdown);

    view.posAtCoords = () => 0;
    content.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));

    assert.equal(content.getAttribute('contenteditable'), 'false');
    assert.equal(content.textContent, '- fast, convenient online submission');
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('keeps inline formulas in the prose flow without block paragraph wrappers', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Anxiety symptoms have a Cronbach $\\alpha$ of .92, while '
        + 'depression symptoms have a Cronbach $\\alpha$ of .89 and the modified '
        + 'measure has a Cronbach $\\alpha$ of .84.';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
    });
    const inlineMath = [...document.querySelectorAll('.cm-mktero-math')];

    assert.equal(inlineMath.length, 3);
    assert.ok(inlineMath.every(widget => widget.localName === 'span'));
    assert.ok(inlineMath.every(widget => widget.querySelector('p') === null));

    editor.destroy();
    dom.window.close();
});

test('keeps a correctable paragraph read-only on double-click by default', t => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Intro\n\n**Bold** text';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        onCommitCorrection: assert.fail,
    });
    t.after(() => { editor.destroy(); dom.window.close(); });
    editor.setCorrectionState({
        blocks: [{
            id: 'bold-paragraph',
            type: 'paragraph',
            from: markdown.indexOf('**Bold'),
            to: markdown.length,
        }],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const content = document.querySelector('.cm-content');
    const boldPosition = markdown.indexOf('Bold');
    assert.equal(content.getAttribute('contenteditable'), 'false');
    content.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
    }));
    assert.equal(editor.getMarkdown(), markdown);
    view.dispatch({ selection: { anchor: boldPosition } });
    view.posAtCoords = () => boldPosition;
    const bold = document.querySelector('.cm-mktero-strong');

    bold.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    bold.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.doesNotMatch(document.querySelector('.cm-content').textContent, /\*\*Bold\*\*/);

    bold.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.ok(document.querySelector('.cm-mktero-strong'));
    assert.doesNotMatch(document.querySelector('.cm-content').textContent, /\*\*Bold\*\*/);
    assert.equal(content.getAttribute('contenteditable'), 'false');
    assert.equal(editor.getMarkdown(), markdown);
});

test('commits one paragraph block directly from read-only mode', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '# Paper\n\nThe sample included 5O people.';
    const from = markdown.indexOf('The sample');
    const to = markdown.length;
    const blocks = [{
        id: 'paragraph-1',
        type: 'paragraph',
        from,
        to,
        markdown: markdown.slice(from, to),
    }];
    const commits = [];
    let bubbledSaveShortcuts = 0;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        isDoubleClickCorrectionEnabled: () => true,
        onCommitCorrection: async correction => commits.push(correction),
    });
    editor.setCorrectionState({
        enabled: false,
        blocks,
        correctedBlockIDs: [],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    view.posAtCoords = () => from + 8;
    const content = document.querySelector('.cm-content');
    document.addEventListener('keydown', event => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            bubbledSaveShortcuts++;
        }
    });

    content.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.equal(content.getAttribute('contenteditable'), 'true');
    editor.setCorrectionState({ enabled: false, blocks });
    assert.equal(content.getAttribute('contenteditable'), 'true');

    const typo = markdown.indexOf('5O') + 1;
    view.dispatch({ changes: { from: typo, to: typo + 1, insert: '0' } });
    content.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
    }));
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(commits, [{
        blockID: 'paragraph-1',
        replacementMarkdown: 'The sample included 50 people.',
    }]);
    assert.equal(bubbledSaveShortcuts, 0);
    assert.equal(content.getAttribute('contenteditable'), 'false');

    editor.destroy();
    dom.window.close();
});

test('edits prose while protecting formulas in a correction block', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'The value is $E = mc^2$ for 5O participants.';
    const formulaFrom = markdown.indexOf('$E = mc^2$');
    const formulaTo = formulaFrom + '$E = mc^2$'.length;
    const commits = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onCommitCorrection: async correction => commits.push(correction),
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'formula-paragraph',
            type: 'paragraph',
            from: 0,
            to: markdown.length,
            markdown,
            protectedRanges: [{ from: formulaFrom, to: formulaTo }],
        }],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const content = document.querySelector('.cm-content');
    const typo = markdown.indexOf('5O');
    view.posAtCoords = () => typo;
    const prose = textNodeContaining(content, 'The value');
    const range = document.createRange();
    range.setStart(prose, prose.textContent.indexOf('value'));
    range.setEnd(prose, prose.textContent.indexOf('value') + 'value'.length);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
    prose.parentElement.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));

    content.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));

    assert.equal(content.getAttribute('contenteditable'), 'true');
    assert.equal(
        document.querySelector('.mktero-markdown-selection-actions'),
        null
    );
    assert.equal(
        document.querySelector('.mktero-correction-editor-delete').hidden,
        true
    );

    view.dispatch({ changes: { from: 0, to: 3, insert: 'Measured' } });
    const offsetDelta = 'Measured'.length - 'The'.length;
    view.dispatch({
        changes: {
            from: typo + offsetDelta + 1,
            to: typo + offsetDelta + 2,
            insert: '0',
        },
    });
    const exponent = markdown.indexOf('2$') + offsetDelta;
    view.dispatch({ changes: { from: exponent, to: exponent + 1, insert: '3' } });

    assert.equal(
        editor.getMarkdown(),
        'Measured value is $E = mc^2$ for 50 participants.'
    );
    document.querySelector('.mktero-correction-editor-save').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(commits, [{
        blockID: 'formula-paragraph',
        replacementMarkdown: 'Measured value is $E = mc^2$ for 50 participants.',
    }]);

    editor.destroy();
    dom.window.close();
});

test('protects annotated text and submits its exact mapped range', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Before protected text after.';
    const protectedFrom = markdown.indexOf('protected text');
    const protectedTo = protectedFrom + 'protected text'.length;
    const commits = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onCommitCorrection: async correction => commits.push(correction),
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'annotated-paragraph',
            type: 'paragraph',
            from: 0,
            to: markdown.length,
            markdown,
            protectedRanges: [{
                from: protectedFrom,
                to: protectedTo,
                kind: 'annotation',
            }],
        }],
        annotationRanges: [{
            id: 'mktero-local-1',
            source: 'markdown',
            rangeIndex: 0,
            from: protectedFrom,
            to: protectedTo,
        }],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const content = document.querySelector('.cm-content');
    view.posAtCoords = () => 1;
    content.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));

    view.dispatch({ changes: { from: 0, insert: 'New ' } });
    const shiftedFrom = protectedFrom + 4;
    view.dispatch({
        changes: {
            from: shiftedFrom + 1,
            to: shiftedFrom + 2,
            insert: 'X',
        },
    });
    assert.equal(
        document.querySelector('.mktero-correction-editor-status').textContent,
        'This text has an annotation. Delete the annotation before editing it.'
    );
    const afterFrom = editor.getMarkdown().indexOf('after');
    view.dispatch({ changes: { from: afterFrom, insert: 'really ' } });

    assert.equal(
        editor.getMarkdown(),
        'New Before protected text really after.'
    );
    document.querySelector('.mktero-correction-editor-save').click();
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(commits, [{
        blockID: 'annotated-paragraph',
        replacementMarkdown: 'New Before protected text really after.',
        annotationRanges: [{
            id: 'mktero-local-1',
            source: 'markdown',
            rangeIndex: 0,
            from: shiftedFrom,
            to: protectedTo + 4,
        }],
    }]);
    assert.equal(
        document.querySelector('.mktero-correction-editor-delete').hidden,
        true
    );

    editor.destroy();
    dom.window.close();
});

test('does not start direct correction from an interactive link', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '[Source](https://example.com) text.';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        isDoubleClickCorrectionEnabled: () => true,
        onCommitCorrection: async () => {},
    });
    editor.setCorrectionState({
        enabled: false,
        blocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: markdown.length,
            markdown,
        }],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const content = document.querySelector('.cm-content');
    view.posAtCoords = () => 1;

    document.querySelector('.cm-mktero-link').dispatchEvent(
        new dom.window.MouseEvent('dblclick', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );

    assert.equal(content.getAttribute('contenteditable'), 'false');
    assert.equal(
        document.querySelector('.mktero-correction-editor-toolbar').hidden,
        true
    );

    view.dispatch({ selection: { anchor: 1 } });
    document.querySelector('.cm-mktero-link').dispatchEvent(
        new dom.window.KeyboardEvent('keydown', {
            key: 'Enter',
            bubbles: true,
            cancelable: true,
        })
    );
    assert.equal(content.getAttribute('contenteditable'), 'false');

    view.posAtCoords = () => markdown.indexOf('text');
    content.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.equal(content.getAttribute('contenteditable'), 'true');

    editor.destroy();
    dom.window.close();
});

test('uses the clicked rendered line when CodeMirror coordinates lag behind',
    async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Keywords: wearable devices; ovulation.',
        '',
        'Copyright 2024 Authors. This long paragraph contains a URL '
            + 'https://example.com/article and enough text to wrap across lines.',
    ].join('\n');
    const keywordsFrom = markdown.indexOf('Keywords');
    const copyrightFrom = markdown.indexOf('Copyright');
    const submissions = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        isDoubleClickCorrectionEnabled: () => true,
        onCommitCorrection: async correction => submissions.push(correction),
    });
    editor.setCorrectionState({
        enabled: false,
        blocks: [{
            id: 'keywords',
            type: 'paragraph',
            from: keywordsFrom,
            to: keywordsFrom + 'Keywords: wearable devices; ovulation.'.length,
        }, {
            id: 'copyright',
            type: 'paragraph',
            from: copyrightFrom,
            to: markdown.length,
        }],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    view.posAtCoords = () => copyrightFrom + 1;
    const keywordLine = [...document.querySelectorAll('.cm-line')].find(line => (
        line.textContent.startsWith('Keywords:')
    ));
    assert.ok(keywordLine);

    keywordLine.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    view.dispatch({
        changes: {
            from: keywordsFrom,
            to: keywordsFrom + 1,
            insert: 'k',
        },
    });
    document.querySelector('.mktero-correction-editor-save').click();
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(submissions, [{
        blockID: 'keywords',
        replacementMarkdown: 'keywords: wearable devices; ovulation.',
    }]);

    const copyrightLine = [...document.querySelectorAll('.cm-line')].find(line => (
        line.textContent.startsWith('Copyright')
    ));
    assert.ok(copyrightLine);
    copyrightLine.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.equal(
        document.querySelector('.cm-content').getAttribute('contenteditable'),
        'true'
    );

    editor.destroy();
    dom.window.close();
});

test('does not start correction from an open selection actions popup', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Select this Markdown text.';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        isDoubleClickCorrectionEnabled: () => true,
        onCommitCorrection: async () => {},
    });
    editor.setCorrectionState({
        enabled: false,
        blocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: markdown.length,
        }],
    });
    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    const popup = document.querySelector('.mktero-markdown-selection-actions');
    assert.ok(popup);

    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    view.posAtCoords = () => 0;
    popup.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));

    assert.equal(
        document.querySelector('.cm-content').getAttribute('contenteditable'),
        'false'
    );

    editor.destroy();
    dom.window.close();
});

test('deletes a whole correction block after removing its final character', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'O';
    const from = 0;
    const submissions = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onCommitCorrection: async correction => submissions.push(correction),
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from,
            to: markdown.length,
            markdown: markdown.slice(from),
        }],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    view.posAtCoords = () => from + 1;
    const content = document.querySelector('.cm-content');
    content.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));

    view.dispatch({
        changes: { from, to: markdown.length, insert: '' },
    });
    assert.equal(editor.getMarkdown(), '');

    content.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        metaKey: true,
        bubbles: true,
        cancelable: true,
    }));
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(submissions, [{
        blockID: 'paragraph-1',
        replacementMarkdown: '',
    }]);
    assert.equal(editor.getMarkdown(), '');

    editor.destroy();
    dom.window.close();
});

test('uses the current reading preference for double-clicks on text', async t => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { window } = dom;
    const parent = window.document.querySelector('#editor');
    const markdown = 'The sample included 5O people.';
    let doubleClickCorrection = false;
    const submissions = [];
    const editor = createInlineMarkdownEditor({
        parent,
        initialMarkdown: markdown,
        isDoubleClickCorrectionEnabled: () => doubleClickCorrection,
        onCommitCorrection: async correction => submissions.push(correction),
    });
    t.after(() => { editor.destroy(); window.close(); });
    const blocks = [{
        id: 'sample', type: 'paragraph', from: 0, to: markdown.length, markdown,
    }];
    editor.setCorrectionState({ enabled: false, blocks });
    const view = EditorView.findFromDOM(parent.querySelector('.cm-editor'));
    view.posAtCoords = () => 2;
    const content = view.contentDOM;
    const toolbar = parent.querySelector('.mktero-correction-editor-toolbar');
    let bubbled = 0;
    parent.addEventListener('dblclick', () => { bubbled++; });
    const doubleClick = () => content.dispatchEvent(new window.MouseEvent(
        'dblclick', { bubbles: true, cancelable: true, button: 0 }
    ));

    assert.equal(doubleClick(), true);
    assert.equal(bubbled, 1);
    assert.equal(content.getAttribute('contenteditable'), 'false');
    assert.equal(toolbar.hidden, true);

    editor.setCorrectionState({ enabled: true, blocks });
    assert.equal(doubleClick(), false);
    assert.equal(toolbar.hidden, false);
    toolbar.querySelector('.mktero-correction-editor-cancel').click();

    editor.setCorrectionState({ enabled: false, blocks });
    assert.equal(doubleClick(), true);
    assert.equal(bubbled, 2);
    assert.equal(toolbar.hidden, true);
    dispatchKey(content, window, 'F2');
    assert.equal(content.getAttribute('contenteditable'), 'true');
    toolbar.querySelector('.mktero-correction-editor-cancel').click();

    doubleClickCorrection = true;
    assert.equal(doubleClick(), false);
    const typo = markdown.indexOf('5O');
    view.dispatch({ changes: { from: typo, to: typo + 2, insert: '50' } });
    doubleClickCorrection = false;
    assert.equal(content.getAttribute('contenteditable'), 'true');
    toolbar.querySelector('.mktero-correction-editor-save').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(submissions, [{
        blockID: 'sample', replacementMarkdown: 'The sample included 50 people.',
    }]);
    assert.equal(doubleClick(), true);
});

test('opens block correction actions directly from read-only mode', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Remove this paragraph.';
    const submissions = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        isDoubleClickCorrectionEnabled: () => true,
        onCommitCorrection: async correction => submissions.push(correction),
    });
    editor.setCorrectionState({
        enabled: false,
        blocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: markdown.length,
            markdown,
        }],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    view.posAtCoords = () => 1;
    const content = document.querySelector('.cm-content');
    const begin = () => content.dispatchEvent(new dom.window.MouseEvent(
        'dblclick',
        {
            bubbles: true,
            cancelable: true,
            button: 0,
        }
    ));

    begin();
    const toolbar = document.querySelector(
        '.mktero-correction-editor-toolbar'
    );
    const saveButton = toolbar.querySelector(
        '.mktero-correction-editor-save'
    );
    const cancelButton = toolbar.querySelector(
        '.mktero-correction-editor-cancel'
    );
    const deleteButton = toolbar.querySelector(
        '.mktero-correction-editor-delete'
    );
    assert.equal(toolbar.hidden, false);
    assert.equal(saveButton.textContent, 'Save changes');
    assert.equal(cancelButton.textContent, 'Cancel');
    assert.equal(deleteButton.textContent, 'Delete paragraph');
    assert.equal(saveButton.disabled, true);
    assert.equal(
        toolbar.querySelector('.mktero-correction-editor-status').hidden,
        true
    );

    view.dispatch({ changes: { from: 0, to: 6, insert: 'Keep' } });
    assert.equal(saveButton.disabled, false);
    assert.equal(
        toolbar.querySelector('.mktero-correction-editor-status').textContent,
        'Unsaved changes'
    );
    cancelButton.click();
    assert.equal(editor.getMarkdown(), markdown);
    assert.equal(toolbar.hidden, true);
    assert.deepEqual(submissions, []);

    begin();
    view.dispatch({ selection: { anchor: 1 } });
    content.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'F2',
        bubbles: true,
        cancelable: true,
    }));
    assert.equal(content.getAttribute('contenteditable'), 'true');
    assert.equal(saveButton.disabled, true);
    cancelButton.click();

    begin();
    view.dispatch({
        changes: {
            from: markdown.length - 1,
            to: markdown.length,
            insert: '!',
        },
    });
    saveButton.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(submissions, [{
        blockID: 'paragraph-1',
        replacementMarkdown: 'Remove this paragraph!',
    }]);
    assert.equal(toolbar.hidden, true);

    begin();
    document.querySelector('.mktero-correction-editor-delete').click();
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(submissions, [{
        blockID: 'paragraph-1',
        replacementMarkdown: 'Remove this paragraph!',
    }, {
        blockID: 'paragraph-1',
        replacementMarkdown: '',
    }]);
    assert.equal(editor.getMarkdown(), '');
    assert.equal(content.getAttribute('contenteditable'), 'false');
    assert.equal(toolbar.hidden, true);

    editor.destroy();
    assert.equal(
        document.querySelector('.mktero-correction-editor-toolbar'),
        null
    );
    dom.window.close();
});

test('collapses the empty lines left by a deleted block in read-only mode', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '# Study\n\n\n\nConclusion.';
    const deletedBlock = {
        id: 'deleted-paragraph',
        type: 'paragraph',
        from: '# Study\n\n'.length,
        to: '# Study\n\n'.length,
        markdown: '',
    };
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    editor.setCorrectionState({
        enabled: false,
        blocks: [deletedBlock],
        correctedBlockIDs: [deletedBlock.id],
    });

    assert.deepEqual(renderedLineTexts(document), [
        'Study',
        '',
        'Conclusion.',
    ]);

    editor.setCorrectionState({
        enabled: true,
        blocks: [deletedBlock],
        correctedBlockIDs: [deletedBlock.id],
    });
    assert.deepEqual(renderedLineTexts(document), [
        'Study',
        '',
        '',
        '',
        'Conclusion.',
    ]);
    assert.ok(document.querySelector('.cm-mktero-deleted-correction'));

    editor.setCorrectionState({
        enabled: false,
        blocks: [deletedBlock],
        correctedBlockIDs: [deletedBlock.id],
    });
    assert.deepEqual(renderedLineTexts(document), [
        'Study',
        '',
        'Conclusion.',
    ]);

    editor.destroy();
    dom.window.close();
});

test('collapses deleted block gaps at document boundaries', () => {
    const cases = [{
        name: 'first block with blank-line whitespace',
        markdown: '\n \t\nAfter',
        positions: [0],
        expected: ['After'],
    }, {
        name: 'last block with blank-line whitespace',
        markdown: 'Before\n \t\n',
        positions: ['Before\n \t\n'.length],
        expected: ['Before'],
    }, {
        name: 'middle block with blank-line whitespace',
        markdown: 'Before\n\n\n \t\nAfter',
        positions: ['Before\n\n'.length],
        expected: ['Before', '', 'After'],
    }, {
        name: 'adjacent blocks',
        markdown: 'Before\n\n\n\n\n\nAfter',
        positions: [8, 10],
        expected: ['Before', '', 'After'],
    }];

    for (const scenario of cases) {
        const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
            pretendToBeVisual: true,
        });
        const { document } = dom.window;
        const blocks = scenario.positions.map((position, index) => ({
            id: `deleted-${index}`,
            type: 'paragraph',
            from: position,
            to: position,
            markdown: '',
        }));
        const editor = createInlineMarkdownEditor({
            parent: document.querySelector('#editor'),
            initialMarkdown: scenario.markdown,
        });

        editor.setCorrectionState({
            enabled: false,
            blocks,
            correctedBlockIDs: blocks.map(block => block.id),
        });

        assert.deepEqual(
            renderedLineTexts(document),
            scenario.expected,
            scenario.name
        );

        editor.destroy();
        dom.window.close();
    }
});

test('ignores malformed deleted block ranges in read-only mode', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Before\n\nAfter';
    const blocks = [
        null,
        { id: 'negative', type: 'paragraph', from: -1, to: -1 },
        {
            id: 'oversized',
            type: 'paragraph',
            from: Number.MAX_SAFE_INTEGER,
            to: Number.MAX_SAFE_INTEGER,
        },
        { id: 'string', type: 'paragraph', from: '8', to: '8' },
        { id: 'table', type: 'table', from: 8, to: 8 },
        { id: 'unknown', type: 'unknown', from: 8, to: 8 },
        { id: 'missing-type', from: 8, to: 8 },
        { type: 'paragraph', from: 8, to: 8 },
        { id: 'not-deleted', type: 'paragraph', from: 0, to: 6 },
    ];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    editor.setCorrectionState({
        enabled: false,
        blocks,
        correctedBlockIDs: [
            'negative',
            'oversized',
            'string',
            'table',
            'unknown',
            'missing-type',
            undefined,
            'not-deleted',
        ],
    });

    assert.deepEqual(renderedLineTexts(document), ['Before', '', 'After']);

    editor.setCorrectionState({
        enabled: true,
        blocks,
        correctedBlockIDs: [
            'negative',
            'oversized',
            'string',
            'table',
            'unknown',
            'missing-type',
            undefined,
            'not-deleted',
        ],
    });
    assert.equal(
        document.querySelectorAll('.cm-mktero-correction-marker').length,
        1
    );

    editor.destroy();
    dom.window.close();
});

test('shows a compact deleted-block restore only in correction mode', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const restores = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        onCommitCorrection: async () => {},
        onRestoreCorrection: async blockID => restores.push(blockID),
    });
    editor.setCorrectionState({
        enabled: false,
        blocks: [{
            id: 'deleted-paragraph',
            type: 'paragraph',
            from: 0,
            to: 0,
            markdown: '',
        }],
        correctedBlockIDs: ['deleted-paragraph'],
    });

    assert.equal(
        document.querySelector('.cm-mktero-correction-marker'),
        null
    );
    assert.equal(
        document.querySelector('.cm-mktero-deleted-correction'),
        null
    );

    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'deleted-paragraph',
            type: 'paragraph',
            from: 0,
            to: 0,
            markdown: '',
        }],
        correctedBlockIDs: ['deleted-paragraph'],
    });

    const placeholder = document.querySelector(
        '.cm-mktero-deleted-correction'
    );
    const restoreButton = document.querySelector(
        '.cm-mktero-correction-marker'
    );
    assert.ok(placeholder);
    assert.match(placeholder.textContent, /deleted content/i);
    assert.ok(restoreButton);
    assert.equal(restoreButton.textContent, 'Undo deletion');
    restoreButton.click();
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(restores, ['deleted-paragraph']);

    editor.destroy();
    dom.window.close();
});

test('restores a deleted correction block when saving fails', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'O';
    const errors = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onCommitCorrection: async () => {
            throw new Error('disk full');
        },
        onCorrectionError: error => errors.push(error.message),
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: markdown.length,
            markdown,
        }],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    view.posAtCoords = () => 0;
    const content = document.querySelector('.cm-content');
    content.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    view.dispatch({ changes: { from: 0, to: markdown.length, insert: '' } });
    content.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        metaKey: true,
        bubbles: true,
        cancelable: true,
    }));
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(errors, ['disk full']);
    assert.equal(editor.getMarkdown(), '');
    assert.equal(content.getAttribute('contenteditable'), 'true');
    assert.equal(
        document.querySelector('.mktero-correction-editor-status').textContent,
        'The correction could not be saved.'
    );
    document.querySelector('.mktero-correction-editor-cancel').click();
    assert.equal(editor.getMarkdown(), markdown);
    assert.equal(content.getAttribute('contenteditable'), 'false');

    editor.destroy();
    dom.window.close();
});

test('does not save a correction while an IME composition is active', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Recognition text.';
    const submissions = [];
    let bubbledSaveShortcuts = 0;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onCommitCorrection: async correction => submissions.push(correction),
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: markdown.length,
            markdown,
        }],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    view.posAtCoords = () => 1;
    const content = document.querySelector('.cm-content');
    document.addEventListener('keydown', event => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            bubbledSaveShortcuts++;
        }
    });
    content.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    content.dispatchEvent(new dom.window.CompositionEvent('compositionstart', {
        bubbles: true,
        cancelable: true,
        data: '校',
    }));
    content.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        metaKey: true,
        isComposing: true,
        bubbles: true,
        cancelable: true,
    }));
    content.dispatchEvent(new dom.window.CompositionEvent('compositionend', {
        bubbles: true,
        data: '校',
    }));
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(submissions, []);
    assert.equal(bubbledSaveShortcuts, 0);
    assert.equal(content.getAttribute('contenteditable'), 'true');

    editor.destroy();
    dom.window.close();
});

test('renders externally replaced Markdown in read-only mode', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Intro\n\n**Bold**';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
    });
    editor.setMarkdown('# New document');

    assert.equal(document.querySelector('.cm-content').getAttribute('contenteditable'), 'false');
    assert.equal(document.querySelector('.cm-content').textContent.trim(), 'New document');
    assert.equal(editor.getMarkdown(), '# New document');

    editor.destroy();
    dom.window.close();
});

test('does not apply source-code underlines to rendered headings', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Intro\n\n# Rendered heading',
        resolveImageURL: () => null,
    });
    const heading = document.querySelector('.cm-mktero-heading-1');
    const renderedText = heading.textContent;
    const hasSourceHighlight = Boolean(heading.querySelector('span[class]'));

    editor.destroy();
    dom.window.close();

    assert.equal(renderedText, 'Rendered heading');
    assert.equal(hasSourceHighlight, false);
});

test('renders formulas in headings and link labels', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Intro',
        '',
        '## Result $E = mc^2$',
        '',
        '[Equation $x^2$](https://example.com)',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openLink: () => {},
    });

    assert.equal(document.querySelectorAll('.cm-mktero-math math').length, 2);
    assert.ok(document.querySelector('.cm-mktero-link.cm-mktero-math'));
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders paper tables, cached images, page markers, and safe links inline', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const opened = [];
    const markdown = [
        'Intro',
        '',
        '| Source | Value |',
        '| --- | --- |',
        '| [MinerU](https://mineru.net) | 42 |',
        '',
        '![Figure](images/figure.png)',
        '',
        '<table><tr><td>Raw table</td></tr></table>',
        '',
        '<!-- zotero-page: 2 -->',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: source => source === 'images/figure.png'
            ? 'blob:mktero-figure'
            : null,
        openLink: url => opened.push(url),
    });

    assert.equal(document.querySelector('.cm-mktero-table table th').textContent, 'Source');
    assert.equal(
        document.querySelector('.cm-mktero-image img').getAttribute('src'),
        'blob:mktero-figure'
    );
    assert.equal(
        document.querySelector('.cm-mktero-html-table table td').textContent,
        'Raw table'
    );
    assert.match(document.querySelector('.page-marker').textContent, /Page 2/);

    document.querySelector('.cm-mktero-table a').dispatchEvent(
        new dom.window.MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );
    assert.deepEqual(opened, ['https://mineru.net']);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('keeps correctable GFM table cells read-only on double-click by default', t => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Before',
        '',
        '| Name | Value |',
        '| --- | ---: |',
        '| Score | 42 |',
        '',
        'After',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openLink: () => {},
        onCommitCorrection: assert.fail,
    });
    t.after(() => { editor.destroy(); dom.window.close(); });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    assert.equal(forceParsing(view, view.state.doc.length, 1000), true);
    const valueCell = document.querySelector('.cm-mktero-table tbody td:last-child');

    assert.ok(valueCell);
    assert.equal(valueCell.getAttribute('contenteditable'), 'false');
    enterTableCellEditing(valueCell, dom.window);
    assert.equal(valueCell.getAttribute('contenteditable'), 'false');
    valueCell.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'F2',
        bubbles: true,
        cancelable: true,
    }));
    assert.equal(valueCell.getAttribute('contenteditable'), 'false');
    assert.equal(valueCell.textContent, '42');
    assert.equal(editor.getMarkdown(), markdown);

    editor.setCorrectionState({
        blocks: [{
            id: 'scores',
            type: 'table',
            from: markdown.indexOf('| Name'),
            to: markdown.indexOf('\n\nAfter'),
        }],
    });
    const correctableCell = document.querySelector('.cm-mktero-table tbody td:last-child');
    enterTableCellEditing(correctableCell, dom.window);
    assert.equal(correctableCell.getAttribute('contenteditable'), 'false');
});

test('uses the current reading preference for double-clicks in a table', async t => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { window } = dom;
    const parent = window.document.querySelector('#editor');
    const markdown = '| Name | Value |\n| --- | --- |\n| Score | 42 |';
    let doubleClickCorrection = false;
    const submissions = [];
    const editor = createInlineMarkdownEditor({
        parent,
        initialMarkdown: markdown,
        isDoubleClickCorrectionEnabled: () => doubleClickCorrection,
        onCommitCorrection: async correction => submissions.push(correction),
    });
    t.after(() => { editor.destroy(); window.close(); });
    const blocks = [{
        id: 'scores', type: 'table', from: 0, to: markdown.length, markdown,
    }];
    const valueCell = () => parent.querySelector('.cm-mktero-table tbody td:last-child');
    const toolbar = parent.querySelector('.mktero-correction-editor-toolbar');
    let bubbled = 0;
    parent.addEventListener('dblclick', () => { bubbled++; });
    const doubleClick = () => valueCell().dispatchEvent(new window.MouseEvent(
        'dblclick', { bubbles: true, cancelable: true, button: 0 }
    ));

    editor.setCorrectionState({ enabled: false, blocks });
    assert.equal(doubleClick(), true);
    assert.equal(bubbled, 1);
    assert.equal(valueCell().getAttribute('contenteditable'), 'false');
    assert.equal(toolbar.hidden, true);

    editor.setCorrectionState({ enabled: true, blocks });
    assert.equal(doubleClick(), false);
    assert.equal(valueCell().getAttribute('contenteditable'), 'true');
    toolbar.querySelector('.mktero-correction-editor-cancel').click();

    editor.setCorrectionState({ enabled: false, blocks });
    assert.equal(doubleClick(), true);
    assert.equal(bubbled, 2);
    assert.equal(toolbar.hidden, true);
    dispatchKey(valueCell(), window, 'Enter');
    assert.equal(valueCell().getAttribute('contenteditable'), 'true');
    toolbar.querySelector('.mktero-correction-editor-cancel').click();

    const cell = valueCell();
    doubleClickCorrection = true;
    assert.equal(doubleClick(), false);
    assert.equal(valueCell(), cell);
    cell.textContent = '43';
    cell.dispatchEvent(new window.Event('input', { bubbles: true }));
    doubleClickCorrection = false;
    assert.equal(cell.getAttribute('contenteditable'), 'true');
    toolbar.querySelector('.mktero-correction-editor-save').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(submissions, [{
        blockID: 'scores', replacementMarkdown: '| Name | Value |\n| --- | --- |\n| Score | 43 |',
    }]);
    assert.equal(doubleClick(), true);
});

test('commits a rendered GFM table cell directly from read-only mode', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '| Name | Value |',
        '| --- | ---: |',
        '| Score | 42 |',
    ].join('\n');
    const commits = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        isDoubleClickCorrectionEnabled: () => true,
        onCommitCorrection: async correction => commits.push(correction),
    });
    editor.setCorrectionState({
        enabled: false,
        blocks: [{
            id: 'table-1',
            type: 'table',
            from: 0,
            to: markdown.length,
            markdown,
        }],
        correctedBlockIDs: [],
    });
    const valueCell = document.querySelector(
        '.cm-mktero-table tbody td:last-child'
    );

    enterTableCellEditing(valueCell, dom.window);
    assert.equal(valueCell.getAttribute('contenteditable'), 'true');
    valueCell.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'Enter',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
    }));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(commits, []);
    assert.equal(valueCell.getAttribute('contenteditable'), 'true');
    valueCell.textContent = '43';
    valueCell.dispatchEvent(new dom.window.Event('input', {
        bubbles: true,
    }));
    valueCell.dispatchEvent(new dom.window.FocusEvent('blur'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(commits.length, 0);
    assert.equal(valueCell.getAttribute('contenteditable'), 'true');
    document.querySelector('.mktero-correction-editor-save').click();
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(commits.length, 1);
    assert.equal(commits[0].blockID, 'table-1');
    assert.match(commits[0].replacementMarkdown, /\| Score \| 43 \|/);

    editor.destroy();
    dom.window.close();
});

test('keeps protected formula, citation, and annotation table cells read-only', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '| Kind | Value | Note |',
        '| --- | --- | --- |',
        '| Citation | $[2,10]$ | Editable citation note |',
        '| Formula | $x^2$ | Editable formula note |',
        '| Note | Annotated value | Editable annotation note |',
    ].join('\n');
    const citation = '$[2,10]$';
    const formula = '$x^2$';
    const annotated = 'Annotated value';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onCommitCorrection: async () => {},
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'protected-table',
            type: 'table',
            from: 0,
            to: markdown.length,
            markdown,
            protectedRanges: [{
                from: markdown.indexOf(citation),
                to: markdown.indexOf(citation) + citation.length,
            }, {
                from: markdown.indexOf(formula),
                to: markdown.indexOf(formula) + formula.length,
            }, {
                from: markdown.indexOf(annotated),
                to: markdown.indexOf(annotated) + annotated.length,
                kind: 'annotation',
            }],
        }],
    });
    const citationCell = document.querySelector(
        '.cm-mktero-table tbody tr:first-child td:nth-child(2)'
    );
    const citationNote = document.querySelector(
        '.cm-mktero-table tbody tr:first-child td:nth-child(3)'
    );
    const formulaCell = document.querySelector(
        '.cm-mktero-table tbody tr:nth-child(2) td:nth-child(2)'
    );
    const annotationCell = document.querySelector(
        '.cm-mktero-table tbody tr:last-child td:nth-child(2)'
    );
    const annotationNote = document.querySelector(
        '.cm-mktero-table tbody tr:last-child td:nth-child(3)'
    );

    enterTableCellEditing(citationCell, dom.window);
    enterTableCellEditing(formulaCell, dom.window);
    enterTableCellEditing(annotationCell, dom.window);
    assert.equal(citationCell.getAttribute('contenteditable'), 'false');
    assert.equal(formulaCell.getAttribute('contenteditable'), 'false');
    assert.equal(annotationCell.getAttribute('contenteditable'), 'false');
    assert.equal(
        annotationCell.getAttribute('title'),
        'This text has an annotation. Delete the annotation before editing it.'
    );
    assert.equal(
        document.querySelector('.mktero-correction-editor-toolbar').hidden,
        true
    );

    enterTableCellEditing(citationNote, dom.window);
    assert.equal(citationNote.getAttribute('contenteditable'), 'true');
    assert.equal(
        document.querySelector('.mktero-correction-editor-toolbar').hidden,
        false
    );
    enterTableCellEditing(annotationNote, dom.window);
    assert.equal(annotationNote.getAttribute('contenteditable'), 'true');

    editor.destroy();
    dom.window.close();
});

test('edits escaped pipes and pads ragged GFM table rows', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '| Name | Value | Note |',
        '| --- | ---: | --- |',
        '| A \\| B | 42 |',
    ].join('\n');
    const commits = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onCommitCorrection: async correction => commits.push(correction),
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'table-ragged',
            type: 'table',
            from: 0,
            to: markdown.length,
            markdown,
        }],
    });
    const cells = document.querySelectorAll('.cm-mktero-table tbody td');

    assert.equal(cells.length, 3);
    assert.equal(cells[0].textContent, 'A | B');
    enterTableCellEditing(cells[2], dom.window);
    cells[2].textContent = 'Added';
    cells[2].dispatchEvent(new dom.window.Event('input', {
        bubbles: true,
    }));
    document.querySelector('.mktero-correction-editor-save').click();
    await new Promise(resolve => setImmediate(resolve));

    assert.match(commits[0].replacementMarkdown, /\| A \\| B \| 42 \| Added \|/);
    editor.destroy();
    dom.window.close();
});

test('edits a captioned GFM table and restores its table block', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Table 3 Means and standard deviations',
        '',
        '| Measure | m | SD |',
        '| --- | ---: | ---: |',
        '| Valence | 414.55 | 87.37 |',
    ].join('\n');
    const tableFrom = markdown.indexOf('| Measure');
    const commits = [];
    const restores = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onCommitCorrection: async correction => commits.push(correction),
        onRestoreCorrection: async blockID => restores.push(blockID),
    });
    editor.setCorrectionState({
        enabled: false,
        blocks: [{
            id: 'captioned-table',
            type: 'table',
            from: tableFrom,
            to: markdown.length,
            markdown: markdown.slice(tableFrom),
        }],
        correctedBlockIDs: ['captioned-table'],
    });
    assert.equal(
        document.querySelector('.cm-mktero-correction-marker'),
        null
    );
    assert.equal(
        document.querySelector('.cm-mktero-corrected-block'),
        null
    );

    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'captioned-table',
            type: 'table',
            from: tableFrom,
            to: markdown.length,
            markdown: markdown.slice(tableFrom),
        }],
        correctedBlockIDs: ['captioned-table'],
    });
    const valueCell = document.querySelector(
        '.cm-mktero-table tbody td:last-child'
    );

    enterTableCellEditing(valueCell, dom.window);
    assert.equal(valueCell.getAttribute('contenteditable'), 'true');
    valueCell.textContent = '87.38';
    valueCell.dispatchEvent(new dom.window.Event('input', {
        bubbles: true,
    }));
    document.querySelector('.mktero-correction-editor-save').click();
    await new Promise(resolve => setImmediate(resolve));
    const restoreButton = document.querySelector(
        '.cm-mktero-correction-marker'
    );
    assert.equal(
        restoreButton.namespaceURI,
        'http://www.w3.org/1999/xhtml'
    );
    restoreButton.click();
    await new Promise(resolve => setImmediate(resolve));

    assert.match(commits[0].replacementMarkdown, /\| Valence \| 414\.55 \| 87\.38 \|/);
    assert.deepEqual(restores, ['captioned-table']);
    editor.destroy();
    dom.window.close();
});

test('keeps table cell input inert and restores the cell when saving fails', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '| Name | Value |',
        '| --- | --- |',
        '| Score | 42 |',
    ].join('\n');
    const errors = [];
    let attemptedCorrection;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onCommitCorrection: async correction => {
            attemptedCorrection = correction;
            throw new Error('disk full');
        },
        onCorrectionError: error => errors.push(error.message),
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'table-1',
            type: 'table',
            from: 0,
            to: markdown.length,
            markdown,
        }],
    });
    const valueCell = document.querySelector(
        '.cm-mktero-table tbody td:last-child'
    );

    enterTableCellEditing(valueCell, dom.window);
    valueCell.textContent = '<img src=x onerror=alert(1)>\n43';
    valueCell.dispatchEvent(new dom.window.Event('input', {
        bubbles: true,
    }));
    document.querySelector('.mktero-correction-editor-save').click();
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(valueCell.querySelector('img'), null);
    assert.equal(valueCell.textContent, '<img src=x onerror=alert(1)>\n43');
    assert.equal(valueCell.getAttribute('contenteditable'), 'true');
    assert.doesNotMatch(attemptedCorrection.replacementMarkdown, /<img/i);
    assert.doesNotMatch(attemptedCorrection.replacementMarkdown, /\n43/);
    assert.match(
        attemptedCorrection.replacementMarkdown,
        /&lt;img src=x onerror=alert\(1\)&gt; 43/
    );
    assert.deepEqual(errors, ['disk full']);
    document.querySelector('.mktero-correction-editor-cancel').click();
    assert.equal(valueCell.textContent, '42');
    editor.destroy();
    dom.window.close();
});

test('does not open annotation actions while a table cell is being edited', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '| Name | Value |',
        '| --- | --- |',
        '| Score | 42 |',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        createMarkdownAnnotation: async annotation => annotation,
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'table-1',
            type: 'table',
            from: 0,
            to: markdown.length,
            markdown,
        }],
    });
    const cell = document.querySelector('.cm-mktero-table tbody td:last-child');
    enterTableCellEditing(cell, dom.window);
    const range = document.createRange();
    range.selectNodeContents(cell);
    document.getSelection().addRange(range);

    cell.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    assert.equal(
        document.querySelector('.mktero-markdown-selection-actions'),
        null
    );
    editor.destroy();
    assert.equal(
        document.querySelector('.mktero-correction-editor-toolbar'),
        null
    );
    dom.window.close();
});

test('does not open a text correction while a table edit is active', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Intro text.',
        '',
        '| Name | Value |',
        '| --- | --- |',
        '| Score | 42 |',
    ].join('\n');
    const tableFrom = markdown.indexOf('| Name');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        isDoubleClickCorrectionEnabled: () => true,
        onCommitCorrection: async () => {},
    });
    editor.setCorrectionState({
        enabled: false,
        blocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: 'Intro text.'.length,
        }, {
            id: 'table-1',
            type: 'table',
            from: tableFrom,
            to: markdown.length,
        }],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const content = document.querySelector('.cm-content');
    const cell = document.querySelector('.cm-mktero-table tbody td:last-child');
    enterTableCellEditing(cell, dom.window);
    assert.equal(cell.getAttribute('contenteditable'), 'true');

    view.posAtCoords = () => 1;
    content.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.equal(content.getAttribute('contenteditable'), 'false');
    assert.equal(cell.getAttribute('contenteditable'), 'true');

    document.querySelector('.mktero-correction-editor-cancel').click();
    content.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.equal(content.getAttribute('contenteditable'), 'true');

    editor.destroy();
    dom.window.close();
});

test('cancels an active table edit when the document is reset', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '| Name | Value |',
        '| --- | --- |',
        '| Score | 42 |',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onCommitCorrection: async () => {},
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'table-1',
            type: 'table',
            from: 0,
            to: markdown.length,
            markdown,
        }],
    });
    const valueCell = document.querySelector(
        '.cm-mktero-table tbody td:last-child'
    );

    enterTableCellEditing(valueCell, dom.window);
    assert.equal(valueCell.getAttribute('contenteditable'), 'true');
    editor.setDocument({ markdown });

    assert.equal(valueCell.getAttribute('contenteditable'), 'false');
    assert.equal(
        document.querySelector('.mktero-correction-editor-toolbar').hidden,
        true
    );

    editor.destroy();
    dom.window.close();
});

test('renders an academic caption above a read-only GFM table', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Table 3 Means and standard deviations',
        '',
        '| Measure | m | SD |',
        '| --- | ---: | ---: |',
        '| Valence | 414.55 | 87.37 |',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openLink: () => {},
    });
    const caption = document.querySelector('.cm-mktero-table caption');

    assert.equal(caption?.textContent, 'Table 3 Means and standard deviations');
    assert.equal(
        caption?.querySelector('.mktero-table-label')?.textContent,
        'Table 3'
    );

    const valueCell = document.querySelector(
        '.cm-mktero-table tbody td:last-child'
    );
    enterTableCellEditing(valueCell, dom.window);
    assert.equal(valueCell.getAttribute('contenteditable'), 'false');
    assert.equal(valueCell.textContent, '87.37');
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders an academic caption above a one-column GFM table', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Table 1 Scores',
        '',
        '| Value |',
        '| --- |',
        '| 42 |',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openLink: () => {},
    });

    assert.equal(
        document.querySelector('.cm-mktero-table caption')?.textContent,
        'Table 1 Scores'
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

for (const [format, table, count] of [
    ['GFM', '| Name | Score |\n| --- | --- |\n| Good | Table 1. Results |', 2],
    ['HTML', '<table><tr><td>Good</td><td>Table 1. Results</td></tr></table>', 1],
]) {
    for (const position of ['before', 'after']) {
        test(`styles the paired table title ${position} the ${format} table in Bilingual`, t => {
            const original = 'Table 1. Results';
            const translated = 'Table 1. 实验结果';
            const before = position === 'before';
            const source = [
                'See Table 1.',
                ...(before ? [original, table] : [table, original]),
                'Following text.',
            ].join('\n\n');
            const entries = collectMarkdownTranslationBlocks(source)
                .filter(block => block.translatable)
                .map(block => block.requestMarkdown.replace('See', '参见')
                    .replace('Results', '实验结果').replace('Good', '优'));
            const { document, editor, views, documentOptions } = openTranslationSelectionEditor(
                t, source, entries, 'compare'
            );
            const outside = document.querySelectorAll('.cm-mktero-table-caption-line');
            assert.equal(outside.length, 1);
            assert.equal(outside[0].textContent, before ? original : translated);
            assert.equal(outside[0].classList.contains('cm-mktero-translation-line'), !before);
            const label = outside[0].querySelector('.mktero-table-label');
            assert.equal(label?.textContent, 'Table 1.');
            assert.equal(label.querySelector('[role="link"]')?.dataset.tableTargetId, 'table:1');
            assert.equal(document.querySelectorAll('.cm-content table').length, count);
            assert.equal(document.querySelectorAll('table caption').length, 1);
            assert.equal(document.querySelector('table caption').textContent, before ? translated : original);
            assert.equal(document.querySelector('td .mktero-table-label'), null);
            const reference = document.querySelector('.cm-line .cm-mktero-table-reference');
            assert.equal(reference.closest('.cm-line').textContent, 'See Table 1.');
            assert.equal(reference.closest('.mktero-table-label'), null);
            assert.equal(editor.getMarkdown(), views.comparisonMarkdown);

            editor.setDocument(documentOptions('compare', { translationPairs: [] }));
            assert.equal(document.querySelector('.cm-mktero-table-caption-line'), null);
            editor.setDocument(documentOptions('translated'));
            assert.equal(document.querySelector('.cm-mktero-table-caption-line'), null);
            assert.equal(document.querySelector('table caption').textContent, translated);
        });
    }
}

test('skips paired table titles when two tables have the same number', t => {
    const table = '<table><tr><td>Value</td></tr></table>';
    const source = ['Table 1. Results', table, 'More text.', 'Table 1. Scores', table].join('\n\n');
    const { document } = openTranslationSelectionEditor(
        t, source, ['Table 1. 结果', '更多内容。', 'Table 1. 得分'], 'compare'
    );
    assert.equal(document.querySelectorAll('table caption').length, 2);
    assert.equal(document.querySelector('.cm-mktero-table-caption-line'), null);
});

test('matches a paired table title with trailing whitespace and preserves its formula', t => {
    const source = '<table><tr><td>Value</td></tr></table>\n\nTable 1: Results for $n=10$.  ';
    const [block] = collectMarkdownTranslationBlocks(source).filter(block => block.translatable);
    const entries = [block.requestMarkdown.replace('Results for', '实验结果')];
    const { document, editor, views } = openTranslationSelectionEditor(t, source, entries, 'compare');
    const outside = document.querySelector('.cm-mktero-table-caption-line');
    assert.equal(outside?.querySelector('.mktero-table-label')?.textContent, 'Table 1:');
    assert.ok(outside.querySelector('.math-inline'));
    assert.ok(document.querySelector('table caption .math-inline'));
    assert.equal(editor.getMarkdown(), views.comparisonMarkdown);
});

test('table title pairing requires complete adjacent lines with the same table number', t => {
    const source = '<table><tr><td>Value</td></tr></table>\n\nTable 1 Results\n\nDetails.';
    const entries = collectMarkdownTranslationBlocks(source)
        .filter(block => block.translatable)
        .map(block => block.requestMarkdown.replace('Results', '结果').replace('Details.', '详情。'));
    const { document, editor, documentOptions } = openTranslationSelectionEditor(t, source, entries, 'compare');
    const options = documentOptions('compare');
    const [title] = options.translationPairs;
    const selector = '.cm-mktero-table-caption-line';
    assert.equal(document.querySelector(selector)?.textContent, 'Table 1 结果');
    for (const overrides of [
        { sourceViewTo: title.sourceViewTo - 1 },
        { translatedTo: title.translatedTo - 1 },
        { translatedTo: options.markdown.length },
    ]) {
        editor.setDocument({ ...options, translationPairs: [{ ...title, ...overrides }] });
        assert.equal(document.querySelector(selector), null);
    }
    editor.setDocument({ ...options, markdown: options.markdown.replace('Table 1 结果', 'Table 10结果') });
    assert.equal(document.querySelector(selector), null);
});

test('renders LaTeX in a MinerU HTML table caption', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Table 1: Baseline runtimes suffer $\\mathcal{O}(T^{2})$ accumulation.',
        '',
        '<table><tr><td>Runtime</td><td>Score</td></tr></table>',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openLink: () => {},
    });
    const caption = document.querySelector('.cm-mktero-html-table caption');

    assert.equal(
        caption?.querySelector('.mktero-table-label')?.textContent,
        'Table 1:'
    );
    assert.equal(caption?.querySelectorAll('.math-inline').length, 1);
    assert.match(
        caption?.innerHTML || '',
        /<annotation encoding="application\/x-tex">\\mathcal\{O\}\(T\^\{2\}\)<\/annotation>/
    );
    assert.doesNotMatch(caption?.textContent || '', /\$\\mathcal\{O\}/);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders LaTeX in a GFM table caption', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Table 6: Runtimes suffer $O(N^{2})$ collapse and keep an $O(1)$ footprint.',
        '',
        '| Horizon | Score |',
        '| --- | --- |',
        '| 10 | 1.00 |',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openLink: () => {},
    });
    const caption = document.querySelector('.cm-mktero-table caption');

    assert.equal(
        caption?.querySelector('.mktero-table-label')?.textContent,
        'Table 6:'
    );
    assert.equal(caption?.querySelectorAll('.math-inline').length, 2);
    assert.doesNotMatch(caption?.textContent || '', /\$O\(N\^\{2\}\)/);
    assert.doesNotMatch(caption?.textContent || '', /\$O\(1\)/);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders a MinerU HTML table and its preceding caption as one table', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Table 3 Means and standard deviations of desired emotions',
        '',
        '<table><tr><td>Measure</td><td>m</td><td>SD</td></tr></table>',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openLink: () => {},
    });
    const table = document.querySelector('.cm-mktero-html-table table');

    assert.equal(
        table?.querySelector('caption')?.textContent,
        'Table 3 Means and standard deviations of desired emotions'
    );
    assert.equal(
        table?.querySelector('.mktero-table-label')?.textContent,
        'Table 3'
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders citations inside rendered tables as interactive references', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        '| Model |',
        '| --- |',
        '| Zhang et al. [16] |',
        '',
        '<table><tr><td>Kong et al. [41]</td></tr></table>',
        '',
        '## References',
        '',
        '[16] H. Zhang. Pedal estimation. 2025.',
        '[41] Q. Kong. Piano transcription. 2021.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    const markdownCitation = document.querySelector(
        '.cm-mktero-table .cm-mktero-citation'
    );
    const htmlCitation = document.querySelector(
        '.cm-mktero-html-table .cm-mktero-citation'
    );
    assert.equal(markdownCitation?.textContent, '16');
    assert.equal(htmlCitation?.textContent, '41');
    hoverReference(dom.window, htmlCitation);
    assert.match(
        document.querySelector('.mktero-citation-popup')?.textContent || '',
        /Q\. Kong\. Piano transcription\. 2021\./
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders table citations in bilingual documents with numbered references', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# MUSIC-JEPA',
        '',
        '## 4. RESULTS',
        '',
        '<table><tr><td>Kong et al. [41]</td></tr></table>',
        '',
        '## 6. REFERENCES',
        '',
        '## 6. 参考文献',
        '',
        '[41] Q. Kong. Piano transcription. 2021.',
        '',
        '[41] Q. Kong。钢琴转录。2021。',
        '',
        '[42] Y. Yan. Automatic transcription. 2024.',
        '',
        '[42] Y. Yan。自动转录。2024。',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    const citation = document.querySelector(
        '.cm-mktero-html-table .cm-mktero-citation'
    );
    assert.equal(citation?.textContent, '41');
    hoverReference(dom.window, citation);
    assert.match(
        document.querySelector('.mktero-citation-popup')?.textContent || '',
        /Q\. Kong/
    );

    editor.destroy();
    dom.window.close();
});

test('attaches a trailing MinerU table caption as the table header', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const captionText = [
        'Table 1. Model selection criteria for stages I and II; number of',
        'parameters (N. Par.), root mean square error (RMSE), concordance',
        'correlation coefficient (CCC), Pearson correlation coefficient (r)',
        'between fitted and predicted test data, and Bayesian information',
        'criterion (BIC).',
    ].join(' ');
    const markdown = [
        '<table><tr><td>Model</td><td>BIC</td></tr></table>',
        '',
        captionText,
        '',
        'Following paragraph.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const table = document.querySelector('.cm-mktero-html-table table');

    assert.equal(table?.querySelector('caption')?.textContent, captionText);
    assert.equal(
        table?.querySelector('.mktero-table-label')?.textContent,
        'Table 1.'
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('recovers adjacent table and figure captions assigned to the same image', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const tableCaption = [
        'Table 2. Histogram of BMI and body mass index (BMI)',
        'classification.',
    ].join(' ');
    const figureCaption = [
        'Figure 1. Histogram of Body Mass Index (BMI)',
        'classification.',
    ].join(' ');
    const markdown = [
        '<table><tr><td>Category</td><td>BMI</td></tr></table>',
        '',
        `![${tableCaption}](images/histogram.jpg)`,
        figureCaption,
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => 'blob:mktero-histogram',
    });

    assert.equal(
        document.querySelector('.cm-mktero-html-table caption')?.textContent,
        tableCaption
    );
    assert.equal(
        document.querySelector('.mktero-figure figcaption')?.textContent,
        figureCaption
    );
    assert.equal(
        document.querySelector('.mktero-figure-label')?.textContent,
        'Figure 1.'
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('recognizes a referenced MinerU table with a split heading and description', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'The inclusion criteria are described in Table 2.',
        '',
        '## Table 2',
        '',
        'PICO criteria for inclusion and exclusion in systematic review.',
        '',
        '<table><tr><td>Parameters</td><td>Inclusion Criteria</td>',
        '<td>Exclusion Criteria</td></tr></table>',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const reference = document.querySelector('.cm-mktero-table-reference');
    const table = document.querySelector('.cm-mktero-html-table table');

    assert.equal(reference?.textContent, 'Table 2');
    assert.equal(
        table?.querySelector('caption')?.textContent,
        'Table 2 PICO criteria for inclusion and exclusion in systematic review.'
    );
    assert.deepEqual(
        [...table.querySelectorAll('td')].map(cell => cell.textContent),
        ['Parameters', 'Inclusion Criteria', 'Exclusion Criteria']
    );

    hoverReference(dom.window, reference);
    assert.equal(
        document.querySelector('.mktero-table-preview-caption')?.textContent,
        'Table 2 PICO criteria for inclusion and exclusion in systematic review.'
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('recognizes a referenced MinerU table with a plain-text Roman label', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'The downstream tasks are summarized in Table I.',
        '',
        'TABLE I  ',
        'OVERVIEW OF DOWNSTREAM BCI TASKS AND DATASETS.',
        '',
        '<table><tr><td>BCI Tasks</td><td>Datasets</td></tr></table>',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const reference = document.querySelector('.cm-mktero-table-reference');
    const table = document.querySelector('.cm-mktero-html-table table');

    assert.equal(reference?.textContent, 'Table I');
    assert.equal(
        table?.querySelector('caption')?.textContent,
        'TABLE I OVERVIEW OF DOWNSTREAM BCI TASKS AND DATASETS.'
    );
    assert.equal(
        table?.querySelector('.mktero-table-label')?.textContent,
        'TABLE I'
    );
    assert.deepEqual(
        [...table.querySelectorAll('td')].map(cell => cell.textContent),
        ['BCI Tasks', 'Datasets']
    );

    hoverReference(dom.window, reference);
    assert.equal(
        document.querySelector('.mktero-table-preview-caption')?.textContent,
        'TABLE I OVERVIEW OF DOWNSTREAM BCI TASKS AND DATASETS.'
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders a blank-line-separated table label with caption typography', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'TABLE V',
        '',
        'COMPARISON OF DIFFERENT ADAPTATION PARADIGMS.',
        '',
        '<table><tr><td>Paradigm</td><td>Performance</td></tr></table>',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const tableBlock = document.querySelector('.cm-mktero-html-block');
    const caption = tableBlock?.querySelector('caption');

    assert.equal(
        caption?.textContent,
        'TABLE V COMPARISON OF DIFFERENT ADAPTATION PARADIGMS.'
    );
    assert.equal(tableBlock?.querySelector('p'), null);
    assert.equal(
        caption?.matches(
            '.cm-mktero-html-block table caption'
        ),
        true
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('previews a uniquely captioned table from its prose reference', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Results',
        '',
        'Model performance is reported in Table 5.',
        '',
        'Table 5. Open-source model performance',
        '',
        '| Model | Accuracy |',
        '| --- | ---: |',
        '| LLaMA | 0.72 |',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
    });
    const reference = document.querySelector('.cm-mktero-table-reference');

    assert.equal(reference?.textContent, 'Table 5');
    assert.equal(reference?.getAttribute('role'), 'link');
    assert.equal(reference?.getAttribute('tabindex'), '0');

    hoverReference(dom.window, reference);

    const popup = document.querySelector('.mktero-table-preview-popup');
    assert.equal(popup?.getAttribute('aria-label'), 'Table preview');
    assert.equal(
        popup?.querySelector('.mktero-table-preview-caption')?.textContent,
        'Table 5. Open-source model performance'
    );
    assert.deepEqual(
        [...popup.querySelectorAll('th, td')].map(cell => cell.textContent),
        ['Model', 'Accuracy', 'LLaMA', '0.72']
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('jumps to and highlights a clicked table reference for three seconds', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Results',
        '',
        'Model performance is reported in Table 5.',
        '',
        'Table 5. Open-source model performance',
        '',
        '| Model | Accuracy |',
        '| --- | ---: |',
        '| LLaMA | 0.72 |',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const tableOffset = markdown.indexOf('Table 5. Open-source');
    const scheduled = [];
    const originalSetTimeout = dom.window.setTimeout;
    const originalClearTimeout = dom.window.clearTimeout;
    dom.window.setTimeout = (callback, delay) => {
        scheduled.push({ callback, delay });
        return scheduled.length;
    };
    dom.window.clearTimeout = () => {};
    view.lineBlockAt = position => {
        assert.equal(position, tableOffset);
        return { top: 720 };
    };
    view.requestMeasure = request => {
        if (!request?.read) return;
        request.write?.(request.read(view), view);
    };
    view.scrollDOM.scrollTop = 0;
    const reference = document.querySelector('.cm-mktero-table-reference');
    hoverReference(dom.window, reference);

    reference.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));

    assert.equal(view.scrollDOM.scrollTop, 720);
    assert.equal(document.querySelector('.mktero-table-preview-popup'), null);
    assert.match(
        document.querySelector('.cm-mktero-table-target-highlight')?.textContent
            || '',
        /Open-source model performance[\s\S]*LLaMA[\s\S]*0\.72/
    );
    assert.equal(scheduled.at(-1)?.delay, 3000);

    scheduled.at(-1).callback();
    assert.equal(
        document.querySelector('.cm-mktero-table-target-highlight'),
        null
    );
    assert.equal(editor.getMarkdown(), markdown);

    dom.window.setTimeout = originalSetTimeout;
    dom.window.clearTimeout = originalClearTimeout;
    editor.destroy();
    dom.window.close();
});

test('activates a table reference from the keyboard', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'See Table S2 for the supplemental result.',
        '',
        'Table S2. Supplemental result',
        '',
        '| Measure | Value |',
        '| --- | ---: |',
        '| Recall | 0.91 |',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const tableOffset = markdown.indexOf('Table S2. Supplemental');
    let navigatedOffset = null;
    view.lineBlockAt = position => {
        navigatedOffset = position;
        return { top: 440 };
    };
    view.requestMeasure = request => {
        if (request?.read) request.write?.(request.read(view), view);
    };
    const reference = document.querySelector('.cm-mktero-table-reference');

    reference.focus();
    reference.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Enter',
    }));

    assert.equal(navigatedOffset, tableOffset);
    assert.ok(document.querySelector('.cm-mktero-table-target-highlight'));
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('previews and highlights a referenced raw HTML table', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'The comparison appears in Table IV.',
        '',
        'Table IV. Cohort comparison',
        '',
        '<table><tr><th>Cohort</th><th>Score</th></tr>',
        '<tr><td>Control</td><td>82</td></tr></table>',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const reference = document.querySelector('.cm-mktero-table-reference');

    hoverReference(dom.window, reference);
    assert.deepEqual(
        [...document.querySelectorAll(
            '.mktero-table-preview-popup th, .mktero-table-preview-popup td'
        )].map(cell => cell.textContent),
        ['Cohort', 'Score', 'Control', '82']
    );

    reference.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.ok(document.querySelector(
        '.cm-mktero-html-table.cm-mktero-table-target-highlight'
    ));
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('hides paired MinerU algorithm wrapper tags while preserving its content', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '<div class="mineru-algorithm" style="white-space: pre-wrap; font-family:monospace;">',
        'Algorithm 1: Continual learning',
        '',
        'Input: task $T_{i}$',
        '',
        'Training Stage:',
        '    Optimize $C_{i}$;',
        '</div>',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const algorithm = document.querySelector(
        '.cm-mktero-algorithm .mktero-algorithm'
    );

    assert.match(algorithm?.textContent || '', /Algorithm 1: Continual learning/);
    assert.match(algorithm?.textContent || '', /Optimize/);
    assert.equal(algorithm?.querySelectorAll('.math-inline').length, 2);
    assert.doesNotMatch(
        document.querySelector('.cm-content')?.textContent || '',
        /<\/?div/
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders quotes, lists, read-only tasks, and dividers', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Intro',
        '',
        '> Quoted finding',
        '',
        '- [ ] Verify result',
        '- Supporting item',
        '',
        '---',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openLink: () => {},
    });

    assert.equal(document.querySelector('.cm-mktero-blockquote').textContent, 'Quoted finding');
    assert.equal(document.querySelector('.cm-mktero-list-bullet').textContent, '•');
    const checkbox = document.querySelector('.cm-mktero-task input');
    assert.equal(checkbox.checked, false);
    assert.equal(checkbox.disabled, true);
    assert.ok(document.querySelector('.cm-mktero-divider hr'));

    checkbox.click();
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('opens an inline Markdown link through the host on modifier-click', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const opened = [];
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Intro\n\n[Open paper](https://example.com/paper)',
        resolveImageURL: () => null,
        openLink: url => opened.push(url),
    });

    document.querySelector('.cm-mktero-link').dispatchEvent(
        new dom.window.MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            button: 0,
        })
    );
    assert.deepEqual(opened, ['https://example.com/paper']);

    editor.destroy();
    dom.window.close();
});

test('does not open an unsafe inline Markdown link', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const opened = [];
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Intro\n\n[Unsafe](javascript:alert(1))',
        resolveImageURL: () => null,
        openLink: url => opened.push(url),
    });

    document.querySelector('.cm-mktero-link').dispatchEvent(
        new dom.window.MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            button: 0,
        })
    );
    assert.deepEqual(opened, []);

    editor.destroy();
    dom.window.close();
});

test('normalizes Markdown escapes before opening a legacy URL', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const opened = [];
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'https://example.com/UIST\\_Demo/',
        resolveImageURL: () => null,
        openLink: url => opened.push(url),
    });

    document.querySelector('.cm-mktero-link').dispatchEvent(
        new dom.window.MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            button: 0,
        })
    );
    assert.deepEqual(opened, ['https://example.com/UIST_Demo/']);

    editor.destroy();
    dom.window.close();
});
test('opens all reference, autolink, and bare URL Markdown links', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const opened = [];
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: [
            'Intro',
            '',
            '[Reference][paper]',
            '',
            '[Collapsed][]',
            '',
            '[Shortcut]',
            '',
            '<https://example.com/autolink>',
            '',
            'https://example.com/bare',
            '',
            '[paper]: https://example.com/reference',
            '[collapsed]: https://example.com/collapsed',
            '[shortcut]: https://example.com/shortcut',
        ].join('\n'),
        resolveImageURL: () => null,
        openLink: url => opened.push(url),
    });

    for (const link of document.querySelectorAll('.cm-mktero-link')) {
        link.dispatchEvent(new dom.window.MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            button: 0,
        }));
    }
    assert.deepEqual(opened, [
        'https://example.com/reference',
        'https://example.com/collapsed',
        'https://example.com/shortcut',
        'https://example.com/autolink',
        'https://example.com/bare',
    ]);
    assert.doesNotMatch(document.querySelector('.cm-content').textContent, /\[paper\]:/);

    editor.destroy();
    dom.window.close();
});

test('leaves non-repository GitHub URLs as ordinary links', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Docs: https://github.com/owner/repo/wiki',
        resolveImageURL: () => null,
        openLink: () => {},
    });

    assert.equal(document.querySelector('.cm-mktero-github-link'), null);
    assert.equal(
        document.querySelector('.cm-mktero-link')?.textContent,
        'https://github.com/owner/repo/wiki'
    );

    editor.destroy();
    dom.window.close();
});

test('keeps statistical confidence intervals as plain text instead of links', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '95%CI[-0.56,-0.05] and [source](https://example.com).';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    assert.deepEqual(
        [...document.querySelectorAll('.cm-mktero-link')]
            .map(link => link.textContent),
        ['source']
    );
    assert.match(
        document.querySelector('.cm-content').textContent,
        /\[-0\.56,-0\.05\]/
    );

    editor.destroy();
    dom.window.close();
});

test('shows resolved reference text when a rendered citation is hovered', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        'Numeric evidence [1] and prior work (Münte et al., 2002).',
        '',
        '## References',
        '',
        '[1] Alpha A. Numeric evidence. Journal. 2024.',
        '[2] Münte, T. F., Altenmüller, E., & Jäncke, L. (2002). The musician’s brain.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const citations = [...document.querySelectorAll('.cm-mktero-citation')];

    assert.deepEqual(citations.map(citation => citation.textContent), [
        '1',
        '(Münte et al., 2002)',
    ]);
    assert.ok(citations.every(citation => citation.getAttribute('role') === 'link'));
    assert.ok(citations.every(citation => citation.getAttribute('tabindex') === '0'));

    hoverReference(dom.window, citations[0]);

    const popup = document.querySelector('.mktero-citation-popup');
    assert.equal(popup?.getAttribute('role'), 'dialog');
    assert.equal(popup?.getAttribute('aria-label'), 'Citation details');
    assert.match(popup?.textContent || '', /Alpha A\. Numeric evidence\. Journal\. 2024\./);
    assert.equal(
        citations[0].getAttribute('aria-describedby'),
        popup?.getAttribute('id')
    );
    assert.equal(editor.getMarkdown(), markdown);

    popup.querySelector('.mktero-citation-popup-content').dispatchEvent(
        new dom.window.WheelEvent('wheel', { bubbles: true })
    );
    assert.ok(document.querySelector('.mktero-citation-popup'));

    editor.setMarkdown('# Replaced document');
    assert.equal(document.querySelector('.mktero-citation-popup'), null);

    editor.destroy();
    assert.equal(document.querySelector('.mktero-citation-popup'), null);
    dom.window.close();
});

test('highlights bracketed author-year citations and previews all matched works', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const single = '[Clark and Chalmers, 1998]';
    const group = '[Lewis et al., 2020, Park et al., 2023, Packer et al., 2023, '
        + 'Chhikara et al., 2025, Xu et al., 2025b]';
    const narrative = 'Xu et al. [2025b]';
    const markdown = [
        `Consider ${single} and related work ${group}.`,
        `See also ${narrative} and [unknown wording].`,
        '',
        '## References',
        '',
        'Clark, A., & Chalmers, D. (1998). The extended mind.',
        '',
        'Lewis, P., & Perez, E. (2020). Retrieval.',
        '',
        'Park, J. S., & O’Brien, J. (2023). Simulation.',
        '',
        'Packer, C., & Fang, V. (2023). Context management.',
        '',
        'Chhikara, P., & Khant, D. (2025). Memory.',
        '',
        'Xu, W., & Zhao, Q. (2025b). Long-term memory.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    try {
        const citations = [...document.querySelectorAll('.cm-mktero-citation')];
        assert.deepEqual(citations.map(citation => citation.textContent), [
            single, group, narrative,
        ]);
        hoverReference(dom.window, citations[1]);

        const items = document.querySelectorAll('.mktero-citation-popup-item');
        assert.equal(items.length, 5);
        assert.match(items[0].textContent, /Lewis/);
        assert.match(items[4].textContent, /Xu.*2025b/);
        assert.equal(editor.getMarkdown(), markdown);
    }
    finally {
        editor.destroy();
        dom.window.close();
    }
});

test('keeps links and code with citation-shaped text separate from citations', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const label = '[Smith, 2020]';
    const markdown = [
        `Inline ${label}(https://example.org/inline) and named ${label}[source].`,
        `Shortcut ${label} and code \`${label}\`.`,
        `Plain [Clark, 1998] and unsafe [(Smith, 2020)](javascript:alert%281%29).`,
        'Year shortcut Smith [2020].',
        '',
        '[source]: https://example.org/named',
        `${label}: https://example.org/shortcut`,
        '[2020]: https://example.org/year',
        '',
        '## References',
        '',
        'Smith, A. (2020). First study.',
        '',
        'Clark, A. (1998). Second study.',
    ].join('\n');
    const opened = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        openLink: url => opened.push(url),
    });
    try {
        assert.deepEqual(
            [...document.querySelectorAll('.cm-mktero-citation')]
                .map(citation => citation.textContent),
            ['[Clark, 1998]']
        );
        for (const link of document.querySelectorAll('.cm-mktero-link')) {
            link.dispatchEvent(new dom.window.MouseEvent('mousedown', {
                bubbles: true, cancelable: true, ctrlKey: true,
            }));
        }
        assert.deepEqual(opened, [
            'https://example.org/inline',
            'https://example.org/named',
            'https://example.org/shortcut',
            'https://example.org/year',
        ]);
    }
    finally {
        editor.destroy();
        dom.window.close();
    }
});

test('renders bracketed numeric citations with full-width separators', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# 论文',
        '',
        '组合证据 [1，2]。',
        '',
        '## 参考文献',
        '',
        '[1] 张三。第一项研究。2023。',
        '[2] 李四。第二项研究。2024。',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    assert.deepEqual(
        [...document.querySelectorAll('.cm-mktero-citation')]
            .map(citation => citation.textContent),
        ['1', '2']
    );

    editor.destroy();
    dom.window.close();
});

test('renders dollar-wrapped numeric citations emitted by the PDF converter', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        'Toolformer taught models to call external APIs $[34]$,',
        'alongside related systems $[30, 33]$.',
        '',
        '## References',
        '',
        '[30] Shishir Patil et al. Gorilla. 2023.',
        '[33] Yujia Qin et al. ToolLLM. 2023.',
        '[34] Timo Schick et al. Toolformer. 2023.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    const citations = [...document.querySelectorAll('.cm-mktero-citation')];
    assert.deepEqual(citations.map(node => node.textContent), ['34', '30', '33']);
    const [citation] = citations;
    assert.equal(citation?.textContent, '34');
    assert.match(
        document.querySelector('.cm-content')?.textContent || '',
        /external APIs \[34\],alongside related systems \[30, 33\]\./
    );
    hoverReference(dom.window, citation);
    assert.match(
        document.querySelector('.mktero-citation-popup')?.textContent || '',
        /Timo Schick et al\. Toolformer\. 2023\./
    );

    editor.destroy();
    dom.window.close();
});

test('renders CJK prose beside dollar-wrapped numeric citations', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# 论文',
        '',
        '结果$[55, 56, 58]$和结论$[56, 60, 77]$，仍见$[130]$。',
        '',
        '## 参考文献',
        '',
        '[55] 第五十五项研究。',
        '[56] 第五十六项研究。',
        '[58] 第五十八项研究。',
        '[60] 第六十项研究。',
        '[77] 第七十七项研究。',
        '[130] 第一百三十项研究。',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    assert.ok(renderedLineTexts(document).includes(
        '结果[55, 56, 58]和结论[56, 60, 77]，仍见[130]。'
    ));
    const citations = [...document.querySelectorAll('.cm-mktero-citation')];
    assert.deepEqual(
        citations.map(citation => citation.textContent),
        ['55', '56', '58', '56', '60', '77', '130']
    );
    assert.equal(document.querySelector('.cm-mktero-math'), null);
    hoverReference(dom.window, citations[0]);
    assert.match(
        document.querySelector('.mktero-citation-popup')?.textContent || '',
        /第五十五项研究。/
    );

    editor.destroy();
    dom.window.close();
});

test('renders citations recovered after a misplaced references heading', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        '## I. INTRODUCTION',
        '',
        'Prior work $[1]$ and related systems $[2–3]$.',
        '',
        '## REFERENCES',
        '',
        'modulation continues here from the discussion paragraph.',
        '',
        '## B. Limitations',
        '',
        'Limitations text.',
        '',
        '## VII. CONCLUSION',
        '',
        'Conclusion text.',
        '',
        '[1] Alpha A. First paper. 2024.',
        '',
        '[2] Beta B. Second paper. 2024.',
        '',
        '[3] Gamma G. Third paper. 2025.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    const citations = [...document.querySelectorAll('.cm-mktero-citation')];
    assert.deepEqual(
        citations.map(citation => citation.textContent),
        ['1', '2–3']
    );
    assert.equal(document.querySelector('.cm-mktero-math'), null);
    assert.match(
        document.querySelector('.cm-content')?.textContent || '',
        /Prior work \[1\] and related systems \[2–3\]\./
    );

    hoverReference(dom.window, citations[1]);
    assert.equal(
        document.querySelectorAll('.mktero-citation-popup-item').length,
        2
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('does not make superscript footnotes interactive in bracket-style papers', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        'A practitioner note appears here $^{1}$ and another here $^{2}$.',
        '',
        'The system has (1) discovery, (2) verification, and (3) memory.',
        '',
        'ReAct $[50]$ formalized the agent cycle, supported by $[20]$.',
        '',
        '## References',
        '',
        '[1] Alpha A. First academic paper. 2020.',
        '[2] Beta B. Second academic paper. 2021.',
        '[20] Twenty T. Twentieth academic paper. 2024.',
        '[50] Yao, S. ReAct: Synergizing reasoning and acting. 2022.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    const citations = [...document.querySelectorAll('.cm-mktero-citation')];
    assert.deepEqual(citations.map(citation => citation.textContent), [
        '50',
        '20',
    ]);
    assert.equal(
        document.querySelector('[data-citation-ids="number:1"]'),
        null
    );
    assert.equal(
        document.querySelector('[data-citation-ids="number:2"]'),
        null
    );
    assert.equal(
        document.querySelector('[data-citation-ids="number:3"]'),
        null
    );

    hoverReference(dom.window, citations[0]);
    assert.match(
        document.querySelector('.mktero-citation-popup')?.textContent || '',
        /ReAct: Synergizing reasoning and acting/
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders HTML superscript citations as interactive reference links', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        'Relaxation methods reduce anxiety<sup>2–4</sup>.',
        '',
        '## References',
        '',
        '[2] Beta B. Second paper. 2020.',
        '[3] Gamma G. Third paper. 2021.',
        '[4] Delta D. Fourth paper. 2022.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    const citation = document.querySelector('.cm-mktero-citation');
    assert.equal(citation?.textContent, '2–4');
    assert.ok(citation?.classList.contains('cm-mktero-citation-superscript'));
    assert.doesNotMatch(
        document.querySelector('.cm-content')?.textContent || '',
        /<\/?sup>/
    );

    hoverReference(dom.window, citation);
    const popup = document.querySelector('.mktero-citation-popup');
    assert.equal(
        popup?.querySelectorAll('.mktero-citation-popup-item').length,
        3
    );
    assert.match(popup?.textContent || '', /Beta B\. Second paper\. 2020\./);
    assert.match(popup?.textContent || '', /Delta D\. Fourth paper\. 2022\./);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders bracketed LaTeX superscripts as citation superscripts', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        'Sudden cardiac death $^{[1-4]}$ . Studies $^{[5]}$ .',
        '',
        '## References',
        '',
        '[1] Lown B. First paper. 1978.',
        '[2] Corr PB. Second paper. 1986.',
        '[3] Schwartz PJ. Third paper. 1990.',
        '[4] Kleiger RE. Fourth paper. 1987.',
        '[5] Malik M. Fifth paper. 1993.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    const citations = [...document.querySelectorAll('.cm-mktero-citation')];
    assert.deepEqual(citations.map(citation => citation.textContent), ['1-4', '5']);
    assert.ok(citations.every(citation => (
        citation.classList.contains('cm-mktero-citation-superscript')
    )));
    assert.equal(document.querySelector('.cm-mktero-math'), null);
    assert.match(
        document.querySelector('.cm-content')?.textContent || '',
        /death \[1-4\] \. Studies \[5\] \./
    );
    hoverReference(dom.window, citations[0]);
    assert.equal(
        document.querySelectorAll('.mktero-citation-popup-item').length,
        4
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('keeps LaTeX superscript citations interactive instead of rendering math', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        'Relaxation methods reduce anxiety $^{2-4}$.',
        '',
        '## References',
        '',
        '[2] Beta B. Second paper. 2020.',
        '[3] Gamma G. Third paper. 2021.',
        '[4] Delta D. Fourth paper. 2022.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    const citation = document.querySelector('.cm-mktero-citation');
    assert.equal(citation?.textContent, '2-4');
    assert.ok(citation?.classList.contains('cm-mktero-citation-superscript'));
    assert.equal(document.querySelector('.cm-mktero-math'), null);
    assert.doesNotMatch(
        document.querySelector('.cm-content')?.textContent || '',
        /\$|\^|\{|\}/
    );

    hoverReference(dom.window, citation);
    assert.equal(
        document.querySelectorAll('.mktero-citation-popup-item').length,
        3
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('opens citation previews for entries on either side of Methods', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        'Early work $^{1-2}$ supports the result.',
        '## References',
        '1. Alpha A. First paper. 2020.',
        '## Methods',
        'The protocol builds on early work $^{1}$ and a later study $^{2}$.',
        '## References',
        '2. Beta B. Second paper. 2021.',
    ].join('\n\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    const citations = [...document.querySelectorAll('.cm-mktero-citation')];
    assert.deepEqual(
        citations.map(citation => citation.getAttribute('data-citation-ids')),
        ['number:1 number:2', 'number:1', 'number:2']
    );
    hoverReference(dom.window, citations[0]);
    const items = [...document.querySelectorAll('.mktero-citation-popup-item')];
    assert.equal(items.length, 2);
    assert.match(items[0].textContent, /First paper/);
    assert.match(items[1].textContent, /Second paper/);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('hovers LaTeX superscript citations with bare numbered references', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        '## INTRODUCTION',
        '',
        'WHO published guidance for 2018-2030 $^{1}$ and later evidence $^{2}$.',
        '',
        '## REFERENCES',
        '',
        '1 World Health Organization. Global action plan. 2018.',
        '',
        '2 World Health Organization. Global recommendations. 2020.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    const citation = document.querySelector('.cm-mktero-citation');
    assert.equal(citation?.textContent, '1');
    hoverReference(dom.window, citation);
    assert.match(
        document.querySelector('.mktero-citation-popup')?.textContent || '',
        /World Health Organization\. Global action plan\. 2018\./
    );

    editor.destroy();
    dom.window.close();
});

test('renders dominant superscript citations beside parenthetical sample sizes', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        '## Introduction',
        '',
        'Imaging supports diagnosis $^{1-2}$ and monitoring $^{3-4}$.',
        'Anxiety outcomes were also reported $^{5-6}$.',
        'Fentanyl dose was CG (29) versus EG (18).',
        '',
        '## References',
        '',
        '1. First reference.',
        '2. Second reference.',
        '3. Third reference.',
        '4. Fourth reference.',
        '5. Fifth reference.',
        '6. Sixth reference.',
        '18. Eighteenth reference.',
        '29. Twenty-ninth reference.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const citations = [...document.querySelectorAll('.cm-mktero-citation')];

    assert.deepEqual(
        citations.map(citation => citation.textContent),
        ['1-2', '3-4', '5-6']
    );
    assert.ok(citations.every(citation => (
        citation.classList.contains('cm-mktero-citation-superscript')
    )));
    assert.equal(document.querySelector('.cm-mktero-math'), null);

    editor.destroy();
    dom.window.close();
});

test('distinguishes continued figure steps from a subfigure reference', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        'Pipeline continued, (3) validate input, (4) repair errors, '
            + 'and (5) generate output.',
        '',
        'The first layer is shown in (Fig. 1a).',
        '',
        '![Fig. 1. Pipeline architecture](images/pipeline.png)',
        '',
        '## References',
        '',
        '[3] Alpha A. Validation paper. 2020.',
        '[4] Beta B. Repair paper. 2021.',
        '[5] Gamma G. Output paper. 2022.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: path => `blob:mktero-${path}`,
    });
    const continuationLine = [...document.querySelectorAll('.cm-line')]
        .find(line => line.textContent.includes('Pipeline continued'));
    const referenceLine = [...document.querySelectorAll('.cm-line')]
        .find(line => line.textContent.includes('first layer'));

    assert.equal(continuationLine.querySelector('.cm-mktero-citation'), null);
    assert.equal(
        referenceLine.querySelector('.cm-mktero-figure-reference')?.textContent,
        'Fig. 1a'
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('keeps Unicode superscript citation glyphs at their native position', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        'Relaxation methods reduce anxiety²⁻⁴.',
        '',
        '## References',
        '',
        '[2] Beta B. Second paper. 2020.',
        '[3] Gamma G. Third paper. 2021.',
        '[4] Delta D. Fourth paper. 2022.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    const citation = document.querySelector('.cm-mktero-citation');
    assert.equal(citation?.textContent, '²⁻⁴');
    assert.ok(!citation?.classList.contains('cm-mktero-citation-superscript'));

    hoverReference(dom.window, citation);
    assert.equal(
        document.querySelectorAll('.mktero-citation-popup-item').length,
        3
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('shows author affiliations instead of references for front-matter superscripts', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Acceptability of Artificial Intelligence Therapy',
        '',
        'Ashish Mehta $^{1}$, BA; Andrea Niles $^{2}$, PhD',
        '',
        '$^{1}$ Department of Psychology, Stanford University. '
            + '$^{2}$ Youper, Inc.',
        '',
        '## Abstract',
        '',
        'Prior work supports this result $^{1}$.',
        '',
        '## References',
        '',
        '[1] Smith, A. (2020). Actual cited paper.',
        '[2] Beta B. Another cited paper. 2021.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const affiliations = [...document.querySelectorAll('.cm-mktero-affiliation-marker')];
    const citations = [...document.querySelectorAll('.cm-mktero-citation')];

    assert.deepEqual(affiliations.map(marker => marker.textContent), ['1', '2']);
    assert.deepEqual(citations.map(citation => citation.textContent), ['1', '2', '1']);
    assert.equal(citations[0].getAttribute('aria-label'), 'View author affiliation 1');
    assert.doesNotMatch(
        document.querySelector('.cm-content')?.textContent || '',
        /<\/?sup>/
    );

    hoverReference(dom.window, citations[0]);
    let popup = document.querySelector('.mktero-citation-popup');
    assert.equal(popup?.getAttribute('aria-label'), 'Author affiliations');
    assert.match(
        popup?.textContent || '',
        /Department of Psychology, Stanford University\./
    );
    assert.doesNotMatch(popup?.textContent || '', /Actual cited paper/);

    const affiliationOffset = markdown.indexOf('Department of Psychology');
    let navigatedOffset = null;
    view.lineBlockAt = position => {
        navigatedOffset = position;
        return { top: 480 };
    };
    view.requestMeasure = request => {
        if (request?.read) request.write?.(request.read(view), view);
    };
    citations[0].dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.equal(navigatedOffset, affiliationOffset);
    assert.match(
        document.querySelector('.cm-mktero-reference-highlight')?.textContent || '',
        /Department of Psychology, Stanford University\./
    );

    hoverReference(dom.window, citations.at(-1));
    popup = document.querySelector('.mktero-citation-popup');
    assert.equal(popup?.getAttribute('aria-label'), 'Citation details');
    assert.match(popup?.textContent || '', /Actual cited paper/);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders the superscripts of both affiliation lines in a bilingual view', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Learning Reading Order',
        '',
        '# 学习阅读顺序',
        '',
        'Maren Lindqvist<sup>1</sup>, Daniel Okafor<sup>1,2</sup>',
        '',
        '<sup>1</sup> Department of Computer Science  <sup>2</sup> Institute for Document Intelligence',
        '',
        '<sup>1</sup> 计算机科学系  <sup>2</sup> 文档智能研究所',
        '',
        '## Abstract',
        '',
        'Body text.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });

    const markers = [...document.querySelectorAll('.cm-mktero-affiliation-marker')];
    assert.deepEqual(markers.map(marker => marker.textContent), ['1', '2', '1', '2']);
    assert.doesNotMatch(
        document.querySelector('.cm-content')?.textContent || '',
        /<\/?sup>/
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('does not offer reference import for author affiliation popups', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# SKILL.state: Scalable Long-Horizon Agent Skills',
        '',
        'Sanket Badhe $^{1}$, Priyanka Tiwari $^{2}$, Jonghyun Chung $^{1}$,',
        '',
        '$^{1}$ Google LLC, $^{2}$ Purdue University Correspondence: '
            + 'sanketbadhe@google.com',
        '',
        '## Abstract',
        '',
        'Large language models act as agents.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onListReferenceLibraries: async () => ({
            libraries: [{
                libraryID: 1,
                name: 'My Library',
                type: 'user',
                editable: true,
                filesEditable: true,
            }],
            defaultLibraryID: 1,
        }),
        onGetReferenceStatus: async () => ({
            state: 'absent',
            canImport: true,
        }),
        onImportReference: async () => ({ state: 'imported' }),
    });
    const citations = [...document.querySelectorAll('.cm-mktero-citation')];
    const affiliation = citations.find(citation => (
        citation.getAttribute('data-citation-kind') === 'affiliation'
        && citation.textContent === '2'
    ));
    assert.ok(affiliation);

    hoverReference(dom.window, affiliation);
    const popup = document.querySelector('.mktero-citation-popup');
    assert.equal(popup?.getAttribute('aria-label'), 'Author affiliations');
    assert.match(popup?.textContent || '', /Purdue University Correspondence/);
    assert.equal(document.querySelector('.mktero-citation-popup-header'), null);
    assert.doesNotMatch(popup?.textContent || '', /Import reference/);

    editor.destroy();
    dom.window.close();
});

test('links an author affiliation before a corresponding-author symbol', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# AI-based Cognitive-linguistic Features',
        '',
        'Lingfeng Xu $^{1,**}$',
        '',
        '$^{1}$ College of Health Solutions, Arizona State University, USA',
        '',
        '## Abstract',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const authorLine = [...document.querySelectorAll('.cm-line')]
        .find(line => line.textContent.includes('Lingfeng Xu'));
    const citations = [
        ...authorLine.querySelectorAll('.cm-mktero-citation'),
    ];

    assert.deepEqual(
        citations.map(citation => citation.textContent),
        ['1']
    );
    assert.deepEqual(
        [...authorLine.querySelectorAll('.cm-mktero-citation-superscript')]
            .map(element => element.textContent),
        ['1', ',**']
    );
    hoverReference(dom.window, citations[0]);
    assert.match(
        document.querySelector('.mktero-citation-popup')?.textContent || '',
        /College of Health Solutions, Arizona State University, USA/
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('links affiliations after leading equal-contribution and corresponding-author symbols', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Towards autonomous biology',
        '',
        'Renjian Song $^{*1}$, Yaokai Fu $^{*1}$, Ziyan Zhao $^{1}$, '
            + 'Jigang Yu $^{1}$, Qing Yuan $^{1}$, Chang-Ting Chen $^{**2}$',
        '',
        '\\*These authors contributed equally to this manuscript',
        '',
        '\\*\\*Corresponding author. Email: charlie.chen@bota.bio',
        '',
        '$^{1}$ Bota Biosciences, Hangzhou, China',
        '',
        '$^{2}$ Bota Biosciences, Lafayette, CA, USA',
        '',
        '## Abstract',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const authorLine = [...document.querySelectorAll('.cm-line')]
        .find(line => line.textContent.includes('Renjian Song'));
    const citations = [
        ...authorLine.querySelectorAll('.cm-mktero-citation'),
    ];

    assert.deepEqual(
        citations.map(citation => citation.textContent),
        ['1', '1', '1', '1', '1', '2']
    );
    assert.deepEqual(
        [...authorLine.querySelectorAll('.cm-mktero-citation-superscript')]
            .map(element => element.textContent)
            .filter(text => /\*/.test(text)),
        ['*', '*', '**']
    );
    assert.equal(citations[0].getAttribute('aria-label'), 'View author affiliation 1');
    assert.equal(citations.at(-1).getAttribute('aria-label'), 'View author affiliation 2');
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders latex daggers in author superscripts with KaTeX', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Repo-To-Skill',
        '',
        'Jianyu Chen $^{1,2\\dagger\\dagger}$, Hongjin Qian $^{1}$\\dagger',
        '',
        '$^{1}$ Beijing Academy of Artificial Intelligence',
        '',
        '$^{2}$ Renmin University of China',
        '',
        '## Abstract',
        '',
        'Body text.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const authorLine = [...document.querySelectorAll('.cm-line')]
        .find(line => line.textContent.includes('Jianyu Chen'));
    const math = [...authorLine.querySelectorAll('.cm-mktero-math')];
    const visibleMath = math.map(widget => {
        const clone = widget.cloneNode(true);
        for (const annotation of clone.querySelectorAll('annotation')) {
            annotation.remove();
        }
        return clone.textContent;
    });

    assert.ok(authorLine);
    assert.equal(math.length, 2);
    assert.ok(math.every(widget => widget.querySelector('math')));
    assert.ok(math.every(widget => (
        widget.classList.contains('cm-mktero-citation-superscript')
    )));
    assert.deepEqual(
        math.map(widget => widget.querySelector('annotation')?.textContent),
        ['\\dagger\\dagger', '\\dagger']
    );
    assert.ok(visibleMath.every(text => text.includes('†')));
    assert.ok(visibleMath.every(text => !text.includes('\\dagger')));
    assert.deepEqual(
        [...authorLine.querySelectorAll('.cm-mktero-citation')]
            .map(citation => citation.textContent),
        ['1', '2', '1']
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders alphabetic author affiliations as interactive superscripts', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        'Serge Steenen $^{a,b,*}$; Fabiënne Linke $^{b}$',
        '',
        '$^{a}$ Department of Surgery',
        '',
        '$^{b}$ Department of Public Health',
        '',
        '## Abstract',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const authorLine = [...document.querySelectorAll('.cm-line')]
        .find(line => line.textContent.includes('Serge Steenen'));
    const citations = [
        ...authorLine.querySelectorAll('.cm-mktero-citation'),
    ];

    assert.deepEqual(
        citations.map(citation => citation.textContent),
        ['a', 'b', 'b']
    );
    assert.match(authorLine.textContent, /a,b,\*/);
    assert.deepEqual(
        [...document.querySelectorAll('.cm-mktero-affiliation-marker')]
            .map(marker => marker.textContent),
        ['a', 'b']
    );
    assert.equal(document.querySelector('.cm-mktero-math'), null);

    hoverReference(dom.window, citations[0]);
    const popup = document.querySelector('.mktero-citation-popup');
    assert.equal(citations[0].getAttribute('aria-label'), 'View author affiliation a');
    assert.match(popup?.textContent || '', /\[a\]Department of Surgery/);

    editor.destroy();
    dom.window.close();
});

test('opens every reference in a grouped citation from its popup', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        'Combined evidence [1–2].',
        '',
        '## References',
        '',
        '[1] Alpha A. First target. 2023.',
        '',
        '[2] Beta B. Second target. 2024.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const secondOffset = markdown.indexOf('[2] Beta');
    let navigatedOffset = null;
    view.lineBlockAt = position => {
        navigatedOffset = position;
        return { top: 720 };
    };
    view.requestMeasure = request => {
        if (request?.read) request.write?.(request.read(view), view);
    };

    const citation = document.querySelector('.cm-mktero-citation');
    hoverReference(dom.window, citation);
    const rows = [...document.querySelectorAll('.mktero-citation-popup-item')];
    const targets = [...document.querySelectorAll('.mktero-citation-popup-primary')];
    assert.equal(rows.length, 2);
    assert.equal(targets.length, 2);

    citation.focus();
    citation.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'ArrowDown',
    }));
    assert.equal(document.activeElement, targets[0]);

    targets[0].dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Escape',
    }));
    assert.equal(document.querySelector('.mktero-citation-popup'), null);
    assert.equal(document.activeElement, citation);

    citation.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'ArrowDown',
    }));
    const reopenedTargets = [
        ...document.querySelectorAll('.mktero-citation-popup-primary'),
    ];
    assert.equal(document.activeElement, reopenedTargets[0]);
    reopenedTargets[1].focus();
    assert.ok(document.querySelector('.mktero-citation-popup'));

    reopenedTargets[1].click();

    assert.equal(navigatedOffset, secondOffset);
    assert.match(
        document.querySelector('.cm-mktero-reference-highlight')?.textContent || '',
        /Beta B\. Second target\. 2024\./
    );
    assert.equal(document.querySelector('.mktero-citation-popup'), null);

    editor.destroy();
    dom.window.close();
});

test('jumps to and highlights a clicked citation reference for three seconds', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        'Finding [1].',
        '',
        '## References',
        '',
        '[1] Alpha A. Target reference. 2024.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const referenceOffset = markdown.indexOf('[1] Alpha');
    const scheduled = [];
    const originalSetTimeout = dom.window.setTimeout;
    const originalClearTimeout = dom.window.clearTimeout;
    dom.window.setTimeout = (callback, delay) => {
        scheduled.push({ callback, delay });
        return scheduled.length;
    };
    dom.window.clearTimeout = () => {};
    view.lineBlockAt = position => {
        assert.equal(position, referenceOffset);
        return { top: 640 };
    };
    view.requestMeasure = request => {
        if (!request?.read) return;
        request.write?.(request.read(view), view);
    };
    view.scrollDOM.scrollTop = 0;

    document.querySelector('.cm-mktero-citation').dispatchEvent(
        new dom.window.MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );

    assert.equal(view.scrollDOM.scrollTop, 640);
    assert.match(
        document.querySelector('.cm-mktero-reference-highlight')?.textContent || '',
        /Alpha A\. Target reference\. 2024\./
    );
    assert.equal(scheduled.at(-1)?.delay, 3000);

    scheduled.at(-1).callback();
    assert.equal(document.querySelector('.cm-mktero-reference-highlight'), null);
    assert.equal(editor.getMarkdown(), markdown);

    dom.window.setTimeout = originalSetTimeout;
    dom.window.clearTimeout = originalClearTimeout;
    editor.destroy();
    dom.window.close();
});

const NAVIGATION_MARKDOWN = [
    '# Paper',
    '',
    'Finding [1].',
    '',
    '## References',
    '',
    '[1] Alpha A. Target reference. 2024.',
].join('\n');

function createNavigationEditor(options = {}) {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: NAVIGATION_MARKDOWN,
        ...options,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    view.lineBlockAt = () => ({ top: 640 });
    view.requestMeasure = request => {
        if (request?.read) request.write?.(request.read(view), view);
    };
    return { dom, document, editor, view };
}

function pressNavigationKey(dom, document, init) {
    const event = new dom.window.KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        ...init,
    });
    document.querySelector('.cm-content').dispatchEvent(event);
    return event;
}

test('goes back and forward across a citation jump', () => {
    const back = [];
    const forward = [];
    const { dom, document, editor, view } = createNavigationEditor({
        onNavigationBackChange: available => back.push(available),
        onNavigationForwardChange: available => forward.push(available),
    });
    view.scrollDOM.scrollTop = 128;

    document.querySelector('.cm-mktero-citation').dispatchEvent(
        new dom.window.MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );

    assert.deepEqual(back, [true]);
    assert.equal(view.scrollDOM.scrollTop, 640);
    assert.equal(editor.goNavigationBack(), true);
    // The browser delivers the scroll while the previous jump is still settling.
    view.scrollDOM.dispatchEvent(new dom.window.Event('scroll'));
    assert.equal(view.scrollDOM.scrollTop, 128);
    assert.deepEqual(back, [true, false]);
    assert.deepEqual(forward, [true]);
    assert.equal(editor.goNavigationBack(), false);

    assert.equal(editor.goNavigationForward(), true);
    view.scrollDOM.dispatchEvent(new dom.window.Event('scroll'));
    assert.equal(view.scrollDOM.scrollTop, 640);
    assert.deepEqual(back, [true, false, true]);
    assert.deepEqual(forward, [true, false]);
    assert.equal(editor.goNavigationForward(), false);

    editor.destroy();
    dom.window.close();
});

test('a new jump after going back discards the forward history', () => {
    const forward = [];
    const { dom, editor, view } = createNavigationEditor({
        onNavigationForwardChange: available => forward.push(available),
    });
    view.scrollDOM.scrollTop = 100;
    editor.recordNavigationPoint();
    view.scrollDOM.scrollTop = 500;
    assert.equal(editor.goNavigationBack(), true);
    assert.deepEqual(forward, [true]);

    view.scrollDOM.scrollTop = 900;
    editor.recordNavigationPoint();

    assert.deepEqual(forward, [true, false]);
    assert.equal(editor.goNavigationForward(), false);

    editor.destroy();
    dom.window.close();
});

test('does not record a second back step for the same position', () => {
    const { dom, editor, view } = createNavigationEditor();
    view.scrollDOM.scrollTop = 300;
    editor.recordNavigationPoint();
    view.scrollDOM.scrollTop = 310;
    editor.recordNavigationPoint();

    assert.equal(editor.goNavigationBack(), true);
    assert.equal(editor.goNavigationBack(), false);

    editor.destroy();
    dom.window.close();
});

test('keeps only the most recent navigation positions', () => {
    const { dom, editor, view } = createNavigationEditor();
    for (let index = 0; index < 60; index++) {
        view.scrollDOM.scrollTop = (index + 1) * 100;
        editor.recordNavigationPoint();
    }

    let steps = 0;
    while (editor.goNavigationBack()) steps++;

    assert.equal(steps, 50);
    // The oldest ten were dropped, so the walk ends at the 11th recorded point.
    assert.equal(view.scrollDOM.scrollTop, 1100);

    editor.destroy();
    dom.window.close();
});

test('clears navigation history when the Markdown document changes', () => {
    const back = [];
    const forward = [];
    const { dom, editor, view } = createNavigationEditor({
        onNavigationBackChange: available => back.push(available),
        onNavigationForwardChange: available => forward.push(available),
    });
    view.scrollDOM.scrollTop = 100;
    editor.recordNavigationPoint();
    view.scrollDOM.scrollTop = 400;
    editor.recordNavigationPoint();
    editor.goNavigationBack();
    assert.deepEqual([back.at(-1), forward.at(-1)], [true, true]);

    editor.setMarkdown('# Replaced');

    assert.deepEqual([back.at(-1), forward.at(-1)], [false, false]);
    assert.equal(editor.goNavigationBack(), false);
    assert.equal(editor.goNavigationForward(), false);

    editor.destroy();
    dom.window.close();
});

test('moves through navigation history with the reader shortcuts', () => {
    const { dom, document, editor, view } = createNavigationEditor();
    view.scrollDOM.scrollTop = 128;
    editor.recordNavigationPoint();
    view.scrollDOM.scrollTop = 640;

    const back = pressNavigationKey(dom, document, {
        key: 'ArrowLeft',
        altKey: true,
    });
    assert.equal(back.defaultPrevented, true);
    assert.equal(view.scrollDOM.scrollTop, 128);

    const forward = pressNavigationKey(dom, document, {
        key: 'ArrowRight',
        altKey: true,
    });
    assert.equal(forward.defaultPrevented, true);
    assert.equal(view.scrollDOM.scrollTop, 640);

    const metaBack = pressNavigationKey(dom, document, {
        key: '[',
        metaKey: true,
    });
    assert.equal(metaBack.defaultPrevented, true);
    assert.equal(view.scrollDOM.scrollTop, 128);

    const metaForward = pressNavigationKey(dom, document, {
        key: ']',
        metaKey: true,
    });
    assert.equal(metaForward.defaultPrevented, true);
    assert.equal(view.scrollDOM.scrollTop, 640);

    editor.destroy();
    dom.window.close();
});

test('lets the window handle the chord only when the editor did not', () => {
    const { dom, document, editor, view } = createNavigationEditor();
    let reachedWindow = 0;
    document.addEventListener('keydown', event => {
        if (!event.defaultPrevented) reachedWindow++;
    });
    view.scrollDOM.scrollTop = 128;
    editor.recordNavigationPoint();
    view.scrollDOM.scrollTop = 640;

    const handled = pressNavigationKey(dom, document, {
        key: 'ArrowLeft',
        altKey: true,
    });

    assert.equal(handled.defaultPrevented, true);
    assert.equal(reachedWindow, 0, 'a handled chord must not bubble on');
    assert.equal(view.scrollDOM.scrollTop, 128);

    editor.destroy();
    dom.window.close();
});

test('does not move the reader when there is no navigation history', () => {
    const { dom, document, editor, view } = createNavigationEditor();
    view.scrollDOM.scrollTop = 321;

    // CodeMirror's own keymap still owns Alt+Arrow as word movement here, so
    // the event may be consumed; the viewport must not jump.
    pressNavigationKey(dom, document, { key: 'ArrowLeft', altKey: true });
    pressNavigationKey(dom, document, { key: 'ArrowRight', altKey: true });
    pressNavigationKey(dom, document, { key: '[', metaKey: true });
    pressNavigationKey(dom, document, { key: ']', metaKey: true });

    assert.equal(view.scrollDOM.scrollTop, 321);
    assert.equal(editor.goNavigationBack(), false);
    assert.equal(editor.goNavigationForward(), false);

    editor.destroy();
    dom.window.close();
});

test('reports scroll progress and hides it when nothing scrolls', async () => {
    const progress = [];
    const { dom, document, editor, view } = createNavigationEditor({
        onScrollProgress: value => progress.push(value),
    });
    const frame = () => new Promise(resolve => {
        dom.window.requestAnimationFrame(() => resolve());
    });
    await frame();
    assert.equal(progress.at(-1), null);

    Object.defineProperty(view.scrollDOM, 'scrollHeight', { value: 1200 });
    Object.defineProperty(view.scrollDOM, 'clientHeight', { value: 200 });
    view.scrollDOM.scrollTop = 500;
    view.scrollDOM.dispatchEvent(new dom.window.Event('scroll'));
    await frame();
    await frame();
    assert.equal(progress.at(-1), 0.5);

    view.scrollDOM.scrollTop = 5000;
    view.scrollDOM.dispatchEvent(new dom.window.Event('scroll'));
    await frame();
    await frame();
    assert.equal(progress.at(-1), 1);

    const reported = progress.length;
    view.scrollDOM.dispatchEvent(new dom.window.Event('scroll'));
    await frame();
    await frame();
    assert.equal(progress.length, reported, 'an unchanged value is not repeated');

    editor.destroy();
    view.scrollDOM.dispatchEvent(new dom.window.Event('scroll'));
    await frame();
    assert.equal(progress.length, reported, 'no report after destroy');
    assert.ok(document);
    dom.window.close();
});

test('refreshes rendered assets without changing the Markdown document', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Intro\n\n![Figure](images/figure.png)';
    let imageURL = null;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => imageURL,
        openLink: () => {},
    });

    assert.equal(document.querySelector('.cm-mktero-image img'), null);
    imageURL = 'blob:mktero-refreshed-figure';
    editor.refreshRendering();

    assert.equal(editor.getMarkdown(), markdown);
    assert.equal(
        document.querySelector('.cm-mktero-image img').getAttribute('src'),
        imageURL
    );

    editor.destroy();
    dom.window.close();
});

test('renders a cached image inside paragraph text', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Intro\n\nSee ![Figure](images/figure.png) for details.';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => 'blob:mktero-inline-figure',
        openLink: () => {},
    });

    assert.equal(
        document.querySelector('.cm-mktero-image-inline img').getAttribute('src'),
        'blob:mktero-inline-figure'
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders an image on its own hard-break line at reading width', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Intro',
        '',
        '![](images/figure.jpg)  ',
        'Figure description.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => 'blob:mktero-figure',
        openLink: () => {},
    });

    assert.equal(
        document.querySelector('.cm-mktero-image img').getAttribute('src'),
        'blob:mktero-figure'
    );
    assert.equal(document.querySelector('.cm-mktero-image-inline'), null);
    assert.match(document.querySelector('.cm-content').textContent, /Figure description\./);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders an academic image description as a selectable read-only caption', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const captionText = 'Figure 1. PRISMA flowchart of included studies.';
    const markdown = `![${captionText}](images/figure.png)`;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => 'blob:mktero-captioned-figure',
        openLink: () => {},
    });
    const figure = document.querySelector('.cm-mktero-image .mktero-figure');
    const image = figure?.querySelector('img');
    const caption = figure?.querySelector('figcaption');

    assert.equal(caption?.textContent, captionText);
    assert.equal(image?.getAttribute('alt'), captionText);

    const range = document.createRange();
    range.selectNodeContents(caption);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
    assert.equal(document.getSelection().toString(), captionText);

    image.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.equal(
        document.querySelector('.mktero-image-preview-image')?.getAttribute('alt'),
        captionText
    );
    document.querySelector('[aria-label="Close image preview"]').click();

    caption.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.ok(document.querySelector('.cm-mktero-image .mktero-figure'));
    assert.equal(
        document.querySelector('.cm-mktero-image figcaption').textContent,
        captionText
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders EvoBrain model notation inside its figure caption', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '![Fig. 2. The backbone is progressively adapted from '
        + '$M_{0}$ to $M_{1},\\\\ldots,M_{N}$.](images/evobrain.jpg)';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => 'blob:mktero-evobrain',
    });
    const figure = document.querySelector('.cm-mktero-image .mktero-figure');
    const caption = figure?.querySelector('figcaption');

    assert.equal(caption?.querySelectorAll('.math-inline').length, 2);
    assert.equal(caption?.querySelectorAll('msub').length, 3);
    assert.match(caption?.innerHTML || '', /<mo>…<\/mo>/);
    assert.equal(
        figure?.querySelector('img')?.getAttribute('alt'),
        'Fig. 2. The backbone is progressively adapted from '
            + 'M_{0} to M_{1},\\ldots,M_{N}.'
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('pairs bilingual captions with their own restored, inline and multi-panel figures', async t => {
    const restored = await makeRestoredFigureDocument();
    const markdown = [
        restored.markdown.trimEnd(),
        '![Fig. 2. Results](images/a.png)',
        '![](images/b.png)\n![](images/c.png)',
        'Figure 3 | Measurements',
        'The next paragraph.',
    ].join('\n\n');
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const translations = blocks.filter(block => block.translatable).map(block => ({
        id: block.id,
        markdown: block.requestMarkdown
            .replace('Treatment response in four panels.', '四个面板中的治疗反应。')
            .replace('Results', '实验结果')
            .replace('Measurements', '测量值')
            .replace('The next paragraph.', '下一段正文。'),
    }));
    const views = createDocumentTranslationViews(markdown, blocks, translations, {
        figureMap: restored.figureMap,
    });
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', { pretendToBeVisual: true });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        resolveImageURL: () => 'blob:figure',
    });
    t.after(() => {
        editor.destroy();
        dom.window.close();
    });
    const options = {
        markdown: views.comparisonMarkdown,
        figureViews: views.comparisonFigureViews,
        translationView: 'compare',
        translationRanges: views.comparisonTranslationRanges,
    };
    const translationRanges = options.translationRanges.map(range => {
        const caption = views.blockRanges.find(block => block.figureCaption
            && block.comparisonTranslationFrom === range.from);
        return { ...range, language: 'zh-CN', captionSourceTo: caption?.comparisonSourceTo };
    });
    assert.ok(options.figureViews[0].translatedCaption);
    editor.setDocument({ ...options, translationRanges });
    const lines = [...document.querySelectorAll('.cm-mktero-translation-line.cm-mktero-caption-line')];
    assert.deepEqual(lines.map(line => line.textContent), [
        'Figure 1. 四个面板中的治疗反应。', 'Fig. 2. 实验结果', 'Figure 3 | 测量值',
    ]);
    assert.deepEqual(lines.map(line => line.querySelector('.mktero-figure-label')?.textContent),
        ['Figure 1.', 'Fig. 2.', 'Figure 3 |']);
    for (const line of lines) {
        assert.equal(line.lang, 'zh-CN');
        const gap = line.previousElementSibling;
        assert.ok(gap.classList.contains('cm-mktero-caption-gap'));
        assert.ok(gap.previousElementSibling.matches('.cm-mktero-image.cm-mktero-caption-pair'));
    }
    assert.equal(document.querySelectorAll('.cm-mktero-caption-pair figcaption').length, 3);
    assert.equal(document.querySelectorAll('.cm-content img').length, 4);
    assert.equal(document.querySelector('.cm-mktero-translation-line:not(.cm-mktero-caption-line)').textContent,
        '下一段正文。');
    assert.equal(editor.getMarkdown(), views.comparisonMarkdown);

    // A stale range can lose its label or end inside the last line.
    const [first, second, third, body] = translationRanges;
    editor.setDocument({ ...options, translationRanges: [
        { ...first, captionSourceTo: second.captionSourceTo },
        { ...second, to: second.to - 1 },
        third,
        body,
    ] });
    assert.equal(document.querySelectorAll('.cm-mktero-caption-line').length, 1);
    assert.equal(document.querySelector('.cm-mktero-caption-line').textContent, 'Figure 3 | 测量值');
    assert.equal(document.querySelectorAll('.cm-mktero-caption-gap').length, 1);

    // The text can be identical after a refresh that loses the verified association.
    editor.setDocument(options);
    assert.equal(document.querySelector('.cm-mktero-caption-line, .cm-mktero-caption-gap, .cm-mktero-caption-pair'), null);
});

test('renders translated figure caption math identically in both reading modes', t => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const caption = String.raw`Fig. 1 | [A] Azimuth $\varphi$, incidence \(\theta\), at $-90^{\circ}$.`;
    const markdown = normalizeMarkdownFigureCaptions(
        '![](images/angles.png)\n\n' + caption
    );
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const [block] = blocks;
    const views = createDocumentTranslationViews(markdown, blocks, [{
        id: block.id,
        markdown: block.requestMarkdown
            .replace('Azimuth', '方位角')
            .replace('incidence', '入射角')
            .replace('at ', '角度为 '),
    }], { targetLanguage: 'zh-CN' });
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        resolveImageURL: () => 'blob:mktero-angles',
    });
    t.after(() => {
        editor.destroy();
        dom.window.close();
    });
    const renderedFormulas = selector => [...document.querySelectorAll(
        selector + ' annotation[encoding="application/x-tex"]'
    )].map(node => node.textContent);
    const formulas = ['\\varphi', '\\theta', '-90^{\\circ}'];

    editor.setDocument({
        markdown: views.translatedMarkdown,
        figureViews: views.translatedFigureViews,
        translationView: 'translated',
    });
    assert.deepEqual(renderedFormulas('figcaption'), formulas);

    editor.setDocument({
        markdown: views.comparisonMarkdown,
        figureViews: views.comparisonFigureViews,
        translationRanges: [{
            ...views.comparisonTranslationRanges[0],
            captionSourceTo: views.blockRanges[0].comparisonSourceTo,
        }],
        translationView: 'compare',
    });
    assert.deepEqual(renderedFormulas('.cm-mktero-translation-line.cm-mktero-caption-line'), formulas);
    assert.equal(document.querySelectorAll('.cm-mktero-image img').length, 1);
    const [{ from, to }] = views.comparisonTranslationRanges;
    assert.equal(
        views.comparisonMarkdown.slice(from, to),
        String.raw`Fig. 1 | \[A\] 方位角 $\varphi$, 入射角 \(\theta\), 角度为 $-90^{\circ}$.`
    );
});

test('packs consecutive uncaptioned images and isolated panel letters into one figure', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '![](images/a.png)',
        '',
        '',
        '![](images/b.png)',
        '',
        'C',
        '',
        '![](images/c.png)',
        '',
        '![](images/d.png)',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: path => `blob:mktero-${path}`,
        openLink: () => {},
    });

    const figure = document.querySelector('.mktero-figure-group-horizontal');
    assert.equal(figure?.querySelectorAll('img').length, 4);
    assert.equal(
        figure?.querySelector('.mktero-figure-panel-label')?.textContent,
        'C'
    );
    assert.equal(document.querySelectorAll('.cm-mktero-image').length, 1);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders one shared caption for consecutive MinerU figure panels', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const captionText = 'Figure 2. Symptom reduction over time in the full sample. '
        + 'The gray shaded region indicates bootstrapped SEs. Model details '
        + 'are described in the Results for Aim 2.';
    const markdown = `${captionText}  \n`
        + '![](images/panel-a.jpg)\n\n'
        + '![](images/panel-b.jpg)';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: path => `blob:mktero-${path}`,
        openLink: () => {},
    });

    const figure = document.querySelector('.mktero-figure-group');
    assert.equal(figure?.querySelectorAll('img').length, 2);
    assert.equal(figure?.querySelector('figcaption')?.textContent, captionText);
    assert.equal(
        figure?.querySelector('.mktero-figure-label')?.textContent,
        'Figure 2.'
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('attaches a trailing caption to one composite figure with a panel label', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const caption = String.raw`Figure 3. (a) Trace plots of Markov chains and `
        + String.raw`(b) Markov chain Monte Carlo (MCMC) draws from the posterior `
        + String.raw`distribution of the parameters $\beta_{0}, \theta_{0}, \pi, `
        + String.raw`\sigma_{\eta}, \sigma_{w}$ , and $\sigma_{\epsilon}$ based on `
        + 'a sample of length 3000.';
    const markdown = [
        '![](images/posterior.jpg)  ',
        '(b) Draws from posterior distribution  ',
        caption,
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => 'blob:mktero-posterior',
    });

    assert.equal(
        document.querySelector('.mktero-figure-label')?.textContent,
        'Figure 3.'
    );
    assert.equal(
        document.querySelector('.mktero-figure-panel-label')?.textContent,
        '(b) Draws from posterior distribution'
    );
    assert.equal(
        document.querySelector('.mktero-figure figcaption')
            ?.textContent.startsWith('Figure 3.'),
        true
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('renders marked vertical MinerU panels as one figure group', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const captionText = 'Fig. 5 Ovulation prediction (a) sensitivities and '
        + '(b) positive predictive values (PPV).';
    const markdown = [
        '(A)   ',
        '![](images/panel-a.jpg)   ',
        '(B)',
        '',
        `![${captionText}](images/panel-b.jpg)`,
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: path => `blob:mktero-${path}`,
        openLink: () => {},
    });

    const figure = document.querySelector('.mktero-figure-group-vertical');
    assert.equal(document.querySelectorAll('.mktero-figure-group').length, 1);
    assert.equal(figure?.querySelectorAll('img').length, 2);
    assert.deepEqual(
        [...figure.querySelectorAll('.mktero-figure-panel-label-before')]
            .map(label => label.textContent),
        ['(A)', '(B)']
    );
    assert.equal(figure?.querySelector('figcaption')?.textContent, captionText);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('shows resolved references cited inside a shared figure caption', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        '![](images/panel-a.jpg)',
        '',
        '![](images/panel-b.jpg)  ',
        'FIG. 1: Results use the method from Ref. [1].',
        '',
        '[1] Alpha A. Figure method. Journal. 2024.',
        '',
        '[2] Beta B. Supporting analysis. Journal. 2023.',
        '',
        '[3] Gamma G. Validation study. Journal. 2022.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: path => `blob:mktero-${path}`,
        openLink: () => {},
    });
    const citation = document.querySelector(
        '.mktero-figure-group figcaption .cm-mktero-citation'
    );

    assert.equal(citation?.textContent, '1');
    hoverReference(dom.window, citation);
    assert.match(
        document.querySelector('.mktero-citation-popup')?.textContent || '',
        /Alpha A\. Figure method\. Journal\. 2024\./
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('shows bibliography previews for escaped citations inside image descriptions', t => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '# Paper',
        '',
        'Earlier work [1] established the method.',
        '',
        '![Fig. 1. F\\[2,3\\] = 6. Adopted from \\[2,3\\], with $x^2$ and \\[9\\].](images/figure.png)',
        '',
        '![Fig. 2. See \\\\\\[1, 2–3\\\\\\].](images/second.png)',
        '',
        '![Fig. 3. See [\\[2\\]](https://example.org), adapted from \\[2\\].](images/third.png)',
        '',
        '## References',
        '',
        '[1] Alpha A. Initial method. Journal. 2024.',
        '',
        '[2] Beta B. Figure source. Journal. 2023.',
        '',
        '[3] Gamma G. Supporting analysis. Journal. 2022.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: path => `blob:mktero-${path}`,
        openLink: () => {},
    });
    t.after(() => {
        editor.destroy();
        dom.window.close();
    });

    const bodyCitation = document.querySelector('.cm-line .cm-mktero-citation');
    assert.equal(bodyCitation?.getAttribute('data-citation-ids'), 'number:1');
    const [firstCaption, secondCaption, thirdCaption] = document.querySelectorAll('figcaption');
    const citation = firstCaption?.querySelector('.cm-mktero-citation');
    assert.equal(citation?.textContent, '2');
    assert.equal(citation.getAttribute('data-citation-ids'), 'number:2');
    assert.equal(Number(citation.getAttribute('data-citation-from')), markdown.lastIndexOf('[2,3\\]') + 1);
    assert.equal(citation.previousSibling?.textContent?.endsWith('Adopted from ['), true);
    hoverReference(dom.window, citation);
    assert.match(
        document.querySelector('.mktero-citation-popup')?.textContent || '',
        /Beta B\. Figure source\. Journal\. 2023\./
    );
    assert.deepEqual(
        [...firstCaption.querySelectorAll('.cm-mktero-citation')].map(marker => marker.textContent),
        ['2', '3']
    );
    assert.match(firstCaption.textContent, /\[9\]/);
    assert.ok(firstCaption.querySelector('.math-inline'));
    assert.deepEqual(
        [...secondCaption.querySelectorAll('.cm-mktero-citation')].map(marker => (
            [marker.textContent, marker.getAttribute('data-citation-ids')]
        )),
        [['1', 'number:1'], ['2–3', 'number:2 number:3']]
    );
    const link = thirdCaption.querySelector('a');
    assert.equal(link.getAttribute('href'), 'https://example.org');
    assert.equal(link.textContent, '[2]');
    assert.equal(link.querySelector('.cm-mktero-citation'), null);
    assert.equal(thirdCaption.querySelectorAll('.cm-mktero-citation').length, 1);
    assert.equal(thirdCaption.querySelector('.cm-mktero-citation').textContent, '2');
    assert.equal(editor.getMarkdown(), markdown);
});

test('previews a rendered image with zoom and drag controls', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Intro\n\n![Figure](images/figure.png)';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => 'blob:mktero-preview-figure',
    });
    const renderedImage = document.querySelector('.cm-mktero-image img');
    assert.equal(renderedImage.getAttribute('role'), 'button');
    assert.equal(renderedImage.getAttribute('tabindex'), '0');
    assert.equal(renderedImage.getAttribute('aria-haspopup'), 'dialog');

    renderedImage.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));

    const dialog = document.querySelector('.mktero-image-preview');
    const previewImage = dialog?.querySelector('.mktero-image-preview-image');
    const scale = dialog?.querySelector('.mktero-image-preview-scale');
    assert.equal(dialog?.getAttribute('role'), 'dialog');
    assert.equal(dialog?.getAttribute('aria-modal'), 'true');
    assert.equal(previewImage?.getAttribute('src'), 'blob:mktero-preview-figure');
    assert.equal(previewImage?.getAttribute('alt'), 'Figure');
    assert.equal(scale?.textContent, '100%');
    assert.ok(document.querySelector('.cm-mktero-image'));
    assert.equal(document.querySelector('.cm-editor').hasAttribute('inert'), true);
    assert.equal(document.querySelector('.cm-editor').getAttribute('aria-hidden'), 'true');

    const closeButton = dialog.querySelector('[aria-label="Close image preview"]');
    const zoomOutButton = dialog.querySelector('[aria-label="Zoom out"]');
    const zoomInButton = dialog.querySelector('[aria-label="Zoom in"]');
    assert.equal(
        zoomOutButton.querySelector('svg')?.getAttribute('data-lucide'),
        'zoom-out'
    );
    assert.equal(
        zoomInButton.querySelector('svg')?.getAttribute('data-lucide'),
        'zoom-in'
    );
    assert.equal(
        closeButton.querySelector('svg')?.getAttribute('data-lucide'),
        'x'
    );
    assert.equal(zoomOutButton.textContent, '');
    assert.equal(zoomInButton.textContent, '');
    assert.equal(closeButton.textContent, '');
    assert.equal(document.activeElement, closeButton);
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'Tab',
        cancelable: true,
    }));
    assert.equal(document.activeElement, zoomOutButton);
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        cancelable: true,
    }));
    assert.equal(document.activeElement, closeButton);

    zoomInButton.click();
    assert.equal(scale.textContent, '125%');
    assert.match(previewImage.style.transform, /scale\(1\.25\)/);

    dialog.querySelector('[aria-label="Zoom out"]').click();
    assert.equal(scale.textContent, '100%');
    previewImage.dispatchEvent(new dom.window.MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 20,
    }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mousemove', {
        clientX: 50,
        clientY: 80,
    }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('mouseup'));
    assert.match(previewImage.style.transform, /translate\(40px, 60px\)/);
    assert.equal(editor.getMarkdown(), markdown);

    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
    assert.equal(document.querySelector('.mktero-image-preview'), null);
    assert.equal(document.querySelector('.cm-editor').hasAttribute('inert'), false);
    assert.equal(document.querySelector('.cm-editor').getAttribute('aria-hidden'), null);

    renderedImage.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
    }));
    assert.ok(document.querySelector('.mktero-image-preview'));

    editor.destroy();
    assert.equal(document.querySelector('.mktero-image-preview'), null);
    dom.window.close();
});

test('does not start correction from the image preview stage', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Intro\n\n![Figure](images/figure.png)';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => 'blob:mktero-preview-figure',
        isDoubleClickCorrectionEnabled: () => true,
        onCommitCorrection: async () => {},
    });
    editor.setCorrectionState({
        enabled: false,
        blocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: 'Intro'.length,
        }],
    });
    const renderedImage = document.querySelector('.cm-mktero-image img');
    renderedImage.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    const stage = document.querySelector('.mktero-image-preview-stage');
    assert.ok(stage);

    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    view.posAtCoords = () => 0;
    stage.dispatchEvent(new dom.window.MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));

    assert.equal(
        document.querySelector('.cm-content').getAttribute('contenteditable'),
        'false'
    );

    editor.destroy();
    dom.window.close();
});

test('previews an image inside a rendered table without editing the cell', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        'Intro',
        '',
        '| Result | Image |',
        '| --- | --- |',
        '| A | ![Table figure](images/table-figure.png) |',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => 'blob:mktero-table-figure',
    });
    const tableImage = document.querySelector('.cm-mktero-table img');
    const mouseDown = new dom.window.MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        button: 0,
    });

    tableImage.dispatchEvent(mouseDown);
    tableImage.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));

    assert.equal(mouseDown.defaultPrevented, true);
    assert.equal(
        document.querySelector('.mktero-image-preview-image')?.getAttribute('alt'),
        'Table figure'
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('allows rendered block text to be selected without revealing its source', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Intro\n\n```text\nselect this text\n```';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openLink: () => {},
    });
    const code = document.querySelector('.cm-mktero-code-block pre');
    const range = document.createRange();
    range.selectNodeContents(code);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);

    const mouseDown = new dom.window.MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        button: 0,
    });
    code.dispatchEvent(mouseDown);
    code.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));

    assert.equal(mouseDown.defaultPrevented, false);
    assert.match(document.getSelection().toString(), /select this text/);
    assert.ok(document.querySelector('.cm-mktero-code-block'));
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('shows Markdown annotation actions after selecting ordinary text', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Select this Markdown text.',
    });
    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);

    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    const actions = document.querySelector(
        '.mktero-markdown-selection-actions'
    );
    assert.ok(actions);
    assert.ok(actions.querySelector('[data-action="add-note"]'));
    assert.match(document.getSelection().toString(), /Select this Markdown text/);

    editor.destroy();
    dom.window.close();
});

test('places translation last, expands results below, and translates again', async () => {
    const dom = new JSDOM('<!doctype html><div id="popup-parent"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const parent = document.querySelector('#popup-parent');
    const anchor = document.createElement('span');
    parent.appendChild(anchor);
    let resolveTranslation;
    let emitTranslationDelta;
    let translationCalls = 0;
    let copiedText;
    const popup = createAnnotationPopup(parent, {
        translateSelection: (text, selectionContext, { onTextDelta } = {}) => {
            translationCalls += 1;
            emitTranslationDelta = onTextDelta;
            assert.equal(text, 'Selected **text**');
            assert.deepEqual(selectionContext, { side: 'source' });
            if (translationCalls === 1) {
                onTextDelta('<b>Trans', '<b>Trans');
                onTextDelta('lated</b>', '<b>Translated</b>');
            }
            else {
                onTextDelta('Re', 'Re');
            }
            return new Promise(resolve => {
                resolveTranslation = resolve;
            });
        },
        copySelectionTranslation: text => {
            copiedText = text;
        },
        copySourcedMarkdown: async () => {},
        openSourceLocation: async () => {},
        createMarkdownAnnotation: async () => {},
    });

    popup.openSelection({
        anchor,
        selection: { text: 'Selected **text**' },
        selectionContext: { side: 'source' },
        copyTarget: { kind: 'selection' },
        sourceLocation: { pageIndex: 0 },
        canCopySource: true,
    });

    assert.equal(translationCalls, 0);
    const actions = parent.querySelector('.mktero-markdown-selection-actions');
    const toolbar = actions.querySelector(
        ':scope > .mktero-markdown-selection-toolbar'
    );
    assert.ok(toolbar);
    assert.deepEqual(
        [...toolbar.querySelectorAll(':scope > button')].map(button => button.dataset.action),
        [
            'annotation-type-highlight',
            'annotation-type-underline',
            'add-note',
            'view-in-pdf',
            'copy-with-source',
            'translate-selection',
        ]
    );
    const translationPanel = actions.querySelector(
        '.mktero-selection-translation'
    );
    assert.equal(toolbar.nextElementSibling, translationPanel);
    assert.equal(translationPanel.hidden, true);
    const translateButton = actions.querySelector(
        '[data-action="translate-selection"]'
    );
    assert.ok(translateButton);
    assert.equal(
        actions.querySelector('[data-action="cancel-selection-translation"]'),
        null
    );

    translateButton.click();
    assert.equal(translationCalls, 1);
    assert.equal(actions.dataset.translationStatus, 'loading');
    assert.equal(translateButton.hidden, true);
    assert.equal(translationPanel.hidden, false);
    assert.ok(actions.querySelector('[data-action="cancel-selection-translation"]'));
    const result = actions.querySelector('.mktero-selection-translation-result');
    assert.equal(result.hidden, false);
    assert.equal(result.textContent, '<b>Translated</b>');
    assert.equal(result.querySelector('b'), null);

    resolveTranslation({ text: '<b>Translated</b>' });
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(actions.dataset.translationStatus, 'success');
    assert.equal(translateButton.hidden, true);
    assert.equal(result.textContent, '<b>Translated</b>');
    assert.equal(result.querySelector('b'), null);
    emitTranslationDelta(' late', 'Late streamed text');
    assert.equal(result.textContent, '<b>Translated</b>');
    assert.deepEqual(
        [...translationPanel.querySelectorAll(
            '.mktero-selection-translation-actions button'
        )].map(element => element.dataset.action),
        [
            'retranslate-selection',
            'copy-selection-translation',
        ]
    );
    const retranslateButton = actions.querySelector(
        '[data-action="retranslate-selection"]'
    );
    const copyButton = actions.querySelector(
        '[data-action="copy-selection-translation"]'
    );
    assert.ok(retranslateButton);
    assert.equal(
        retranslateButton.getAttribute('aria-label'),
        'Translate selection again'
    );
    assert.ok(copyButton);
    copyButton.click();
    assert.equal(copiedText, '<b>Translated</b>');

    retranslateButton.click();
    assert.equal(translationCalls, 2);
    assert.equal(actions.dataset.translationStatus, 'loading');
    assert.equal(result.hidden, false);
    assert.equal(result.textContent, 'Re');
    assert.ok(actions.querySelector(
        '[data-action="cancel-selection-translation"]'
    ));

    resolveTranslation({ text: 'Retranslated' });
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(actions.dataset.translationStatus, 'success');
    assert.equal(result.textContent, 'Retranslated');
    actions.querySelector('[data-action="copy-selection-translation"]').click();
    assert.equal(copiedText, 'Retranslated');

    popup.destroy();
    dom.window.close();
});

test('automatically translates a stable Markdown selection once after 250ms', async () => {
    const dom = new JSDOM('<!doctype html><div id="popup-parent"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const parent = document.querySelector('#popup-parent');
    const anchor = document.createElement('span');
    parent.appendChild(anchor);
    const scheduled = [];
    const originalSetTimeout = dom.window.setTimeout;
    const originalClearTimeout = dom.window.clearTimeout;
    let nextTimerID = 1;
    dom.window.setTimeout = (callback, delay) => {
        const timer = { callback, delay, id: nextTimerID++ };
        scheduled.push(timer);
        return timer.id;
    };
    dom.window.clearTimeout = timerID => {
        const index = scheduled.findIndex(timer => timer.id === timerID);
        if (index >= 0) scheduled.splice(index, 1);
    };
    let translationCalls = 0;
    let resolveTranslation;
    let cancellations = 0;
    const popup = createAnnotationPopup(parent, {
        shouldAutoTranslateSelection: () => true,
        translateSelection: () => {
            translationCalls += 1;
            return new Promise(resolve => {
                resolveTranslation = resolve;
            });
        },
        cancelSelectionTranslation: () => {
            cancellations += 1;
        },
    });

    popup.openSelection({
        anchor,
        selection: { text: 'Stable selection' },
        selectionContext: { side: 'source' },
    });

    assert.equal(translationCalls, 0);
    assert.equal(scheduled.filter(timer => timer.delay === 250).length, 1);
    scheduled.find(timer => timer.delay === 250).callback();
    assert.equal(translationCalls, 1);
    assert.equal(scheduled.filter(timer => timer.delay === 250).length, 0);

    popup.close();
    assert.equal(cancellations, 1);
    resolveTranslation({ text: 'Translated' });
    await Promise.resolve();

    dom.window.setTimeout = originalSetTimeout;
    dom.window.clearTimeout = originalClearTimeout;
    dom.window.close();
});

test('shows a localized error when a selection exceeds the translation limit', async () => {
    const dom = new JSDOM('<!doctype html><div id="popup-parent"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const parent = document.querySelector('#popup-parent');
    const anchor = document.createElement('span');
    parent.appendChild(anchor);
    let emitTranslationDelta;
    const popup = createAnnotationPopup(parent, {
        translateSelection: async (_text, _context, { onTextDelta } = {}) => {
            emitTranslationDelta = onTextDelta;
            onTextDelta('Partial', 'Partial translation');
            const error = new Error('too large');
            error.code = 'AI_INPUT_TOO_LARGE';
            throw error;
        },
    });

    popup.openSelection({
        anchor,
        selection: { text: 'A long selection' },
        selectionContext: { side: 'source' },
    });
    parent.querySelector('[data-action="translate-selection"]').click();
    await Promise.resolve();
    await Promise.resolve();

    const actions = parent.querySelector('.mktero-markdown-selection-actions');
    assert.equal(actions.dataset.translationStatus, 'error');
    const result = actions.querySelector('.mktero-selection-translation-result');
    assert.equal(result.hidden, true);
    assert.equal(result.textContent, '');
    emitTranslationDelta(' late', 'Late partial translation');
    assert.equal(result.hidden, true);
    assert.equal(result.textContent, '');
    assert.equal(
        actions.querySelector('.mktero-selection-translation-error').textContent,
        'Select a shorter passage and try again.'
    );

    popup.destroy();
    dom.window.close();
});

test('keeps streamed selection text when the finished response is invalid', async () => {
    const dom = new JSDOM('<!doctype html><div id="popup-parent"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const parent = document.querySelector('#popup-parent');
    const anchor = document.createElement('span');
    parent.appendChild(anchor);
    const popup = createAnnotationPopup(parent, {
        translateSelection: async (_text, _context, { onTextDelta } = {}) => {
            onTextDelta('已译', '已译出的句子');
            const error = new Error('invalid');
            error.code = 'AI_INVALID_RESPONSE';
            throw error;
        },
    });

    popup.openSelection({
        anchor,
        selection: { text: 'Selected sentence' },
        selectionContext: { side: 'source' },
    });
    parent.querySelector('[data-action="translate-selection"]').click();
    await Promise.resolve();
    await Promise.resolve();

    const actions = parent.querySelector('.mktero-markdown-selection-actions');
    const result = actions.querySelector('.mktero-selection-translation-result');
    assert.equal(actions.dataset.translationStatus, 'success');
    assert.equal(result.hidden, false);
    assert.equal(result.textContent, '已译出的句子');

    popup.destroy();
    dom.window.close();
});

test('does not repeat the generic selection translation failure', async () => {
    const dom = new JSDOM('<!doctype html><div id="popup-parent"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const parent = document.querySelector('#popup-parent');
    const anchor = document.createElement('span');
    parent.appendChild(anchor);
    const popup = createAnnotationPopup(parent, {
        translateSelection: async () => {
            const error = new Error('empty');
            error.code = 'AI_INVALID_RESPONSE';
            throw error;
        },
    });

    popup.openSelection({
        anchor,
        selection: { text: 'Selected text' },
        selectionContext: { side: 'source' },
    });
    parent.querySelector('[data-action="translate-selection"]').click();
    await Promise.resolve();
    await Promise.resolve();

    const actions = parent.querySelector('.mktero-markdown-selection-actions');
    const status = actions.querySelector('.mktero-selection-translation-status');
    const error = actions.querySelector('.mktero-selection-translation-error');
    assert.equal(actions.dataset.translationStatus, 'error');
    assert.equal(status.textContent, 'The selection could not be translated.');
    assert.equal(error.hidden, true);

    popup.destroy();
    dom.window.close();
});

test('clears streamed selection text on cancellation and ignores late deltas', () => {
    const dom = new JSDOM('<!doctype html><div id="popup-parent"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const parent = document.querySelector('#popup-parent');
    const anchor = document.createElement('span');
    parent.appendChild(anchor);
    let onTextDelta;
    let cancellations = 0;
    const popup = createAnnotationPopup(parent, {
        translateSelection: (_text, _context, options) => {
            onTextDelta = options.onTextDelta;
            return new Promise(() => {});
        },
        cancelSelectionTranslation: () => {
            cancellations += 1;
        },
    });

    popup.openSelection({
        anchor,
        selection: { text: 'Selected text' },
    });
    const actions = parent.querySelector('.mktero-markdown-selection-actions');
    actions.querySelector('[data-action="translate-selection"]').click();
    onTextDelta('Partial', 'Partial translation');

    const result = actions.querySelector('.mktero-selection-translation-result');
    assert.equal(result.hidden, false);
    assert.equal(result.textContent, 'Partial translation');

    actions.querySelector('[data-action="cancel-selection-translation"]').click();
    assert.equal(cancellations, 1);
    assert.equal(actions.dataset.translationStatus, 'idle');
    assert.equal(result.textContent, '');
    onTextDelta(' late', 'Partial translation late');
    assert.equal(result.hidden, true);
    assert.equal(result.textContent, '');

    popup.destroy();
    dom.window.close();
});

test('keeps translating when the clicked translate button drops focus', async () => {
    const dom = new JSDOM('<!doctype html><div id="popup-parent"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const parent = document.querySelector('#popup-parent');
    const anchor = document.createElement('span');
    parent.appendChild(anchor);
    let resolveTranslation;
    let cancellations = 0;
    const popup = createAnnotationPopup(parent, {
        translateSelection: () => new Promise(resolve => {
            resolveTranslation = resolve;
        }),
        cancelSelectionTranslation: () => {
            cancellations += 1;
        },
    });

    popup.openSelection({
        anchor,
        selection: { text: 'Selected text' },
        selectionContext: { side: 'source' },
    });
    const scheduled = stubPopupTimers(dom.window);
    const actions = parent.querySelector('.mktero-markdown-selection-actions');
    const translateButton = actions.querySelector(
        '[data-action="translate-selection"]'
    );
    // Windows and Linux focus a button on click. Starting the request then
    // disables and hides that button, which blurs it.
    translateButton.focus();
    translateButton.click();
    blurFocusedControlToBody(dom.window, translateButton);

    assert.deepEqual(scheduled, []);
    assert.equal(popup.isSelectionOpen(), true);
    assert.equal(actions.dataset.translationStatus, 'loading');
    resolveTranslation({ text: '译文' });
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(actions.dataset.translationStatus, 'success');
    assert.equal(
        actions.querySelector('.mktero-selection-translation-result').textContent,
        '译文'
    );
    assert.equal(cancellations, 0);

    popup.destroy();
    dom.window.close();
});

test('keeps a source navigation error visible after its button drops focus', async () => {
    const dom = new JSDOM('<!doctype html><div id="popup-parent"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const parent = document.querySelector('#popup-parent');
    const anchor = document.createElement('span');
    parent.appendChild(anchor);
    let rejectNavigation;
    const reported = [];
    const popup = createAnnotationPopup(parent, {
        openSourceLocation: () => new Promise((_resolve, reject) => {
            rejectNavigation = reject;
        }),
        onSourceNavigationError: error => reported.push(error),
    });

    popup.openSelection({
        anchor,
        selection: { text: 'Selected text' },
        selectionContext: { side: 'source' },
        sourceLocation: { pageIndex: 0 },
    });
    const scheduled = stubPopupTimers(dom.window);
    const sourceButton = parent.querySelector('[data-action="view-in-pdf"]');
    sourceButton.focus();
    sourceButton.click();
    blurFocusedControlToBody(dom.window, sourceButton);
    assert.deepEqual(scheduled, []);

    const failure = new Error('not found');
    failure.code = 'MKTERO_PDF_TEXT_NOT_FOUND';
    rejectNavigation(failure);
    await new Promise(resolve => setImmediate(resolve));

    assert.deepEqual(reported, [failure]);
    assert.equal(popup.isSelectionOpen(), true);
    const error = parent.querySelector('.mktero-annotation-action-error');
    assert.equal(error.hidden, false);
    assert.equal(
        error.textContent,
        'The selected text could not be found in the PDF.'
    );

    popup.destroy();
    dom.window.close();
});

test('does not let a late selection translation replace a newer popup state', async () => {
    const dom = new JSDOM('<!doctype html><div id="popup-parent"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const parent = document.querySelector('#popup-parent');
    const firstAnchor = document.createElement('span');
    const secondAnchor = document.createElement('span');
    parent.append(firstAnchor, secondAnchor);
    const resolves = [];
    const deltas = [];
    let cancellations = 0;
    const popup = createAnnotationPopup(parent, {
        translateSelection: (_text, _context, { onTextDelta } = {}) => {
            deltas.push(onTextDelta);
            return new Promise(resolve => resolves.push(resolve));
        },
        cancelSelectionTranslation: () => {
            cancellations += 1;
        },
    });

    popup.openSelection({
        anchor: firstAnchor,
        selection: { text: 'First' },
    });
    parent.querySelector('[data-action="translate-selection"]').click();
    popup.openSelection({
        anchor: secondAnchor,
        selection: { text: 'Second' },
    });
    parent.querySelector('[data-action="translate-selection"]').click();
    assert.equal(cancellations, 1);
    assert.equal(resolves.length, 2);

    deltas[0]('Stale', 'Stale first stream');
    const currentResult = parent.querySelector(
        '.mktero-selection-translation-result'
    );
    assert.equal(currentResult.hidden, true);
    assert.equal(currentResult.textContent, '');
    deltas[1]('Current', 'Current second stream');
    assert.equal(currentResult.hidden, false);
    assert.equal(currentResult.textContent, 'Current second stream');

    resolves[0]({ text: 'Stale first result' });
    await Promise.resolve();
    assert.equal(
        currentResult.textContent,
        'Current second stream'
    );
    assert.equal(
        parent.querySelector('.mktero-markdown-selection-actions')
            .dataset.translationStatus,
        'loading'
    );

    resolves[1]({ text: 'Current second result' });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(
        parent.querySelector('.mktero-selection-translation-result').textContent,
        'Current second result'
    );

    popup.destroy();
    dom.window.close();
});

test('allows annotations only from original bilingual selections', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'AI original.\n\nAI translated.';
    const created = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        createMarkdownAnnotation: async (annotation, selectionContext) => {
            created.push({ annotation, selectionContext });
            return annotation;
        },
    });
    editor.setDocument({
        markdown,
        sourceActionRanges: [{ from: 0, to: 12 }, {
            from: -1,
            to: Number.MAX_SAFE_INTEGER,
        }],
        translationPairs: [{
            id: 'translation-0',
            sourceFrom: null,
            sourceTo: null,
            translatedFrom: 14,
            translatedTo: markdown.length,
        }],
    });
    const original = textNodeContaining(
        document.querySelector('.cm-content'),
        'AI original.'
    );
    const translated = textNodeContaining(
        document.querySelector('.cm-content'),
        'AI translated.'
    );
    const selection = document.getSelection();
    const select = (start, startOffset, end, endOffset) => {
        const range = document.createRange();
        range.setStart(start, startOffset);
        range.setEnd(end, endOffset);
        selection.removeAllRanges();
        selection.addRange(range);
        end.parentElement.dispatchEvent(new dom.window.MouseEvent('mouseup', {
            bubbles: true,
            button: 0,
        }));
    };

    select(translated, 0, translated, 2);
    assert.equal(
        document.querySelector('.mktero-markdown-selection-actions'),
        null
    );

    // A drag into the translation keeps only its original part.
    select(original, 0, translated, translated.textContent.length);
    const mixed = document.querySelector('.mktero-markdown-selection-actions');
    assert.ok(mixed);
    mixed.querySelector('[data-action="annotation-type-highlight"]').click();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(created.length, 1);
    assert.equal(created[0].annotation.text, 'AI original.');
    assert.deepEqual(created[0].annotation.ranges, [{ from: 0, to: 12 }]);

    select(original, 0, original, 2);
    const actions = document.querySelector('.mktero-markdown-selection-actions');
    assert.ok(actions);
    actions.querySelector('[data-action="annotation-type-highlight"]').click();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(created.length, 2);
    assert.equal(created[1].annotation.text, 'AI');
    assert.deepEqual(created[1].selectionContext, { side: 'source' });

    editor.destroy();
    dom.window.close();
});

test('passes selection translation callbacks without surrounding source', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const prefix = Array.from({ length: 10 }, () => 'P'.repeat(100))
        .join('\n');
    const selectedText = 'Selected text';
    const suffix = Array.from({ length: 10 }, () => 'S'.repeat(100))
        .join('\n');
    const markdown = `${prefix}${selectedText}${suffix}`;
    const calls = [];
    let cancellations = 0;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        translateSelection: async (
            text,
            selectionContext,
            { onTextDelta } = {},
        ) => {
            calls.push({ text, selectionContext });
            onTextDelta('Streamed ', 'Streamed ');
            onTextDelta('selection', 'Streamed selection');
            return { text: 'Translated selection' };
        },
        cancelSelectionTranslation: () => {
            cancellations += 1;
        },
        copySelectionTranslation: () => {},
    });
    editor.setDocument({ markdown });

    const text = textNodeContaining(
        document.querySelector('.cm-content'),
        selectedText
    );
    const range = document.createRange();
    const selectedOffset = text.textContent.indexOf(selectedText);
    range.setStart(text, selectedOffset);
    range.setEnd(text, selectedOffset + selectedText.length);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
    text.parentElement.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    const actions = document.querySelector(
        '.mktero-markdown-selection-actions'
    );
    assert.ok(actions);
    actions.querySelector('[data-action="translate-selection"]').click();
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(calls, [{
        text: selectedText,
        selectionContext: { side: 'source' },
    }]);
    assert.equal(
        actions.querySelector('.mktero-selection-translation-result').textContent,
        'Translated selection'
    );
    assert.equal(cancellations, 0);

    editor.destroy();
    dom.window.close();
});

test('offers selection translation only on source text in supported views', () => {
    const createEditor = ({ markdown, sourceActionRanges, translationPairs, calls }) => {
        const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
            pretendToBeVisual: true,
        });
        const { document } = dom.window;
        const editor = createInlineMarkdownEditor({
            parent: document.querySelector('#editor'),
            initialMarkdown: '',
            translateSelection: () => {
                calls.push(true);
                return Promise.resolve({ text: 'Translated' });
            },
        });
        editor.setDocument({
            markdown,
            sourceActionRanges,
            translationPairs,
        });
        return { dom, document, editor };
    };
    const select = (document, dom, text) => {
        const node = textNodeContaining(
            document.querySelector('.cm-content'),
            text
        );
        const range = document.createRange();
        range.selectNodeContents(node);
        document.getSelection().removeAllRanges();
        document.getSelection().addRange(range);
        node.parentElement.dispatchEvent(new dom.window.MouseEvent('mouseup', {
            bubbles: true,
            button: 0,
        }));
    };

    const originalCalls = [];
    const original = createEditor({
        markdown: 'Original text.',
        sourceActionRanges: null,
        translationPairs: [],
        calls: originalCalls,
    });
    select(original.document, original.dom, 'Original text.');
    assert.ok(original.document.querySelector(
        '[data-action="translate-selection"]'
    ));
    original.editor.destroy();
    original.dom.window.close();

    const source = 'Original text.';
    const translated = 'Translated text.';
    const bilingualCalls = [];
    const bilingual = createEditor({
        markdown: `${source}\n\n${translated}`,
        sourceActionRanges: [{ from: 0, to: source.length }],
        translationPairs: [{
            id: 'translation-0',
            sourceFrom: 0,
            sourceTo: source.length,
            translatedFrom: source.length + 2,
            translatedTo: source.length + 2 + translated.length,
        }],
        calls: bilingualCalls,
    });
    select(bilingual.document, bilingual.dom, translated);
    assert.equal(
        bilingual.document.querySelector('[data-action="translate-selection"]'),
        null
    );
    select(bilingual.document, bilingual.dom, source);
    assert.ok(bilingual.document.querySelector(
        '[data-action="translate-selection"]'
    ));
    bilingual.editor.destroy();
    bilingual.dom.window.close();

    const translationCalls = [];
    const translation = createEditor({
        markdown: translated,
        sourceActionRanges: [],
        translationPairs: [],
        calls: translationCalls,
    });
    select(translation.document, translation.dom, translated);
    assert.equal(
        translation.document.querySelector('.mktero-markdown-selection-actions'),
        null
    );
    assert.deepEqual(translationCalls, []);
    translation.editor.destroy();
    translation.dom.window.close();
});

test('does not create duplicate automatic selection translations for repeated mouseup', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const scheduled = [];
    const originalSetTimeout = dom.window.setTimeout;
    const originalClearTimeout = dom.window.clearTimeout;
    let nextTimerID = 1;
    dom.window.setTimeout = (callback, delay) => {
        const timer = { callback, delay, id: nextTimerID++ };
        scheduled.push(timer);
        return timer.id;
    };
    dom.window.clearTimeout = timerID => {
        const index = scheduled.findIndex(timer => timer.id === timerID);
        if (index >= 0) scheduled.splice(index, 1);
    };
    let calls = 0;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Repeat this selection.',
        shouldAutoTranslateSelection: () => true,
        translateSelection: () => {
            calls += 1;
            return new Promise(() => {});
        },
    });
    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);

    const dispatchMouseup = () => line.dispatchEvent(new dom.window.MouseEvent(
        'mouseup',
        { bubbles: true, button: 0 }
    ));
    dispatchMouseup();
    dispatchMouseup();

    assert.equal(
        scheduled.filter(timer => timer.delay === 250).length,
        1
    );
    scheduled.find(timer => timer.delay === 250).callback();
    assert.equal(calls, 1);

    editor.destroy();
    dom.window.setTimeout = originalSetTimeout;
    dom.window.clearTimeout = originalClearTimeout;
    dom.window.close();
});

test('closes selection actions when clicking outside the editor', () => {
    const dom = new JSDOM(
        '<!doctype html><button id="outside">Outside</button><div id="editor"></div>',
        { pretendToBeVisual: true }
    );
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Select this Markdown text.',
    });
    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().addRange(range);
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));

    document.querySelector('[data-action="annotation-type-highlight"]').dispatchEvent(
        new dom.window.MouseEvent('mousedown', {
            bubbles: true,
            button: 0,
        })
    );
    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));

    const retargetedPopupClick = new dom.window.MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
    });
    Object.defineProperty(retargetedPopupClick, 'composedPath', {
        value: () => [
            document.querySelector('[data-action="annotation-type-highlight"]'),
            document,
            dom.window,
        ],
    });
    document.querySelector('#outside').dispatchEvent(retargetedPopupClick);
    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));

    document.querySelector('#outside').dispatchEvent(
        new dom.window.MouseEvent('mousedown', {
            bubbles: true,
            button: 0,
        })
    );

    assert.equal(
        document.querySelector('.mktero-markdown-selection-actions'),
        null
    );

    editor.destroy();
    dom.window.close();
});

test('leaves original caption selections untouched by translated-side decoration updates', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '![](figure.png)\n\nFigure 1. A native caption selection.',
        resolveImageURL: () => 'blob:figure',
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const callbacks = [];
    dom.window.requestAnimationFrame = callback => {
        callbacks.push(callback);
        return callbacks.length;
    };
    const dispatch = view.dispatch.bind(view);
    let translationRedraws = 0;
    view.dispatch = transaction => {
        const effects = Array.isArray(transaction.effects) ? transaction.effects : [transaction.effects];
        if (effects.some(effect => effect?.is(setTranslationSelection))) translationRedraws++;
        dispatch(transaction);
    };
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('figcaption'));
    document.getSelection().addRange(range);
    document.dispatchEvent(new dom.window.Event('selectionchange'));
    try {
        for (const callback of callbacks.slice()) callback();
        assert.equal(translationRedraws, 0, 'An unrelated transaction can collapse a native widget selection');
        assert.match(document.getSelection().toString(), /native caption selection/);
    }
    finally {
        editor.destroy();
        dom.window.close();
    }
});

test('keeps shadow selection actions open on a retargeted popup press', () => {
    const dom = new JSDOM(
        '<!doctype html><button id="outside">Outside</button><div id="host"></div>',
        {
            pretendToBeVisual: true,
        }
    );
    const { document } = dom.window;
    const host = document.querySelector('#host');
    const shadow = host.attachShadow({ mode: 'open' });
    const parent = document.createElement('div');
    shadow.appendChild(parent);
    const editor = createInlineMarkdownEditor({
        document,
        parent,
        initialMarkdown: 'Select this Markdown text.',
    });
    const line = shadow.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    const originalGetSelection = document.getSelection;
    document.getSelection = () => ({
        anchorNode: range.startContainer,
        anchorOffset: range.startOffset,
        collapse() {},
        extend() {},
        focusNode: range.endContainer,
        focusOffset: range.endOffset,
        getRangeAt: () => range,
        isCollapsed: false,
        removeAllRanges() {},
        rangeCount: 1,
        toString: () => range.toString(),
    });
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        composed: true,
        button: 0,
    }));
    assert.ok(shadow.querySelector('.mktero-markdown-selection-actions'));

    const press = new dom.window.MouseEvent('mousedown', {
        bubbles: true,
        composed: true,
        button: 0,
    });
    Object.defineProperty(press, 'composedPath', {
        value: () => [host, document, dom.window],
    });
    shadow.querySelector('[data-action="annotation-type-highlight"]')
        .dispatchEvent(press);

    assert.ok(shadow.querySelector('.mktero-markdown-selection-actions'));

    document.querySelector('#outside').dispatchEvent(
        new dom.window.MouseEvent('mousedown', {
            bubbles: true,
            button: 0,
        })
    );
    assert.equal(
        shadow.querySelector('.mktero-markdown-selection-actions'),
        null
    );

    document.getSelection = originalGetSelection;
    editor.destroy();
    dom.window.close();
});

test('closes unfocused selection actions with Escape', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Select this Markdown text.',
    });
    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().addRange(range);
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));

    const escape = new dom.window.KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Escape',
    });
    document.dispatchEvent(escape);

    assert.equal(escape.defaultPrevented, true);
    assert.equal(
        document.querySelector('.mktero-markdown-selection-actions'),
        null
    );

    editor.destroy();
    dom.window.close();
});

test('keeps selection actions stable while crossing hoverable content', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const highlightedText = 'Existing highlighted sentence.';
    const selectedText = 'New selected sentence.';
    const markdown = [
        `${highlightedText} Evidence [1]. ${selectedText}`,
        '',
        '## References',
        '',
        '[1] Alpha A. Study. 2024.',
    ].join('\n');
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'PDF0001',
                source: 'zotero',
                type: 'highlight',
                text: highlightedText,
                comment: '',
                color: '#ffd400',
                ranges: [{ from: 0, to: highlightedText.length }],
            }],
            unmatched: [],
        },
    });
    const line = [...document.querySelectorAll('.cm-line')].find(
        candidate => candidate.textContent.includes(selectedText)
    );
    const selectedNode = textNodeContaining(line, selectedText);
    const range = document.createRange();
    range.selectNodeContents(selectedNode);
    document.getSelection().addRange(range);

    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));
    const scheduled = new Map();
    const originalSetTimeout = dom.window.setTimeout;
    const originalClearTimeout = dom.window.clearTimeout;
    let nextTimerID = 1;
    dom.window.setTimeout = (callback, delay) => {
        const timerID = nextTimerID++;
        scheduled.set(timerID, { callback, delay });
        return timerID;
    };
    dom.window.clearTimeout = timerID => scheduled.delete(timerID);

    const annotation = document.querySelector('.cm-mktero-pdf-annotation');
    annotation.dispatchEvent(new dom.window.MouseEvent('mouseover', {
        bubbles: true,
    }));
    for (const timer of [...scheduled.values()]) timer.callback();

    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));

    annotation.dispatchEvent(new dom.window.MouseEvent('mouseout', {
        bubbles: true,
        relatedTarget: line,
    }));

    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));
    assert.equal(scheduled.size, 0);

    const citation = document.querySelector('.cm-mktero-citation');
    citation.dispatchEvent(new dom.window.MouseEvent('mouseover', {
        bubbles: true,
    }));
    citation.dispatchEvent(new dom.window.MouseEvent('mouseout', {
        bubbles: true,
        relatedTarget: line,
    }));

    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));
    assert.equal(document.querySelector('.mktero-citation-popup'), null);
    assert.equal(scheduled.size, 0);

    const selectionPopup = document.querySelector('.mktero-annotation-popup');
    selectionPopup.dispatchEvent(new dom.window.MouseEvent('mouseenter'));
    selectionPopup.dispatchEvent(new dom.window.MouseEvent('mouseleave'));

    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));
    assert.equal(scheduled.size, 0);

    annotation.dispatchEvent(new dom.window.MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    assert.equal(
        document.querySelector('.mktero-markdown-selection-actions'),
        null
    );
    assert.ok(document.querySelector('.mktero-annotation-actions [data-action="add-note"]'));
    assert.equal(document.querySelector('.mktero-annotation-note-input'), null);

    dom.window.setTimeout = originalSetTimeout;
    dom.window.clearTimeout = originalClearTimeout;
    editor.destroy();
    dom.window.close();
});

test('anchors selection actions above the first selected line', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    Object.defineProperties(dom.window, {
        innerWidth: { configurable: true, value: 1000 },
        innerHeight: { configurable: true, value: 800 },
    });
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'First selected line.\nSecond selected line.',
    });
    const content = document.querySelector('.cm-content');
    const range = document.createRange();
    range.selectNodeContents(content);
    range.getClientRects = () => [{
        top: 300,
        right: 440,
        bottom: 320,
        left: 300,
        width: 140,
        height: 20,
    }, {
        top: 302,
        right: 700,
        bottom: 318,
        left: 450,
        width: 250,
        height: 16,
    }, {
        top: 500,
        right: 400,
        bottom: 520,
        left: 300,
        width: 100,
        height: 20,
    }];
    document.getSelection().addRange(range);
    const originalGetBoundingClientRect =
        dom.window.HTMLElement.prototype.getBoundingClientRect;
    dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.classList.contains('mktero-annotation-popup')) {
            return { height: 60, width: 300 };
        }
        return originalGetBoundingClientRect.call(this);
    };

    content.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    const popup = document.querySelector('.mktero-annotation-popup');
    assert.equal(popup?.dataset.placement, 'top');
    assert.equal(popup?.style.left, '350px');
    assert.equal(popup?.style.top, '230px');

    editor.destroy();
    dom.window.HTMLElement.prototype.getBoundingClientRect =
        originalGetBoundingClientRect;
    dom.window.close();
});

test('anchors selection actions near the pointer release line', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    Object.defineProperties(dom.window, {
        innerWidth: { configurable: true, value: 1000 },
        innerHeight: { configurable: true, value: 800 },
    });
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'First selected line.\nSecond selected line.',
    });
    const content = document.querySelector('.cm-content');
    const range = document.createRange();
    range.selectNodeContents(content);
    range.getClientRects = () => [{
        top: 300,
        right: 700,
        bottom: 320,
        left: 300,
        width: 400,
        height: 20,
    }, {
        top: 500,
        right: 400,
        bottom: 520,
        left: 300,
        width: 100,
        height: 20,
    }];
    document.getSelection().addRange(range);
    const originalGetBoundingClientRect =
        dom.window.HTMLElement.prototype.getBoundingClientRect;
    dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.classList.contains('mktero-annotation-popup')) {
            return { height: 60, width: 300 };
        }
        return originalGetBoundingClientRect.call(this);
    };

    content.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        clientX: 360,
        clientY: 510,
    }));

    const popup = document.querySelector('.mktero-annotation-popup');
    assert.equal(popup?.dataset.placement, 'top');
    assert.equal(popup?.style.left, '210px');
    assert.equal(popup?.style.top, '430px');

    editor.destroy();
    dom.window.HTMLElement.prototype.getBoundingClientRect =
        originalGetBoundingClientRect;
    dom.window.close();
});

test('copies a reliably mapped selection with its source', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const copied = [];
    const markdown = 'Select this mapped Markdown text.';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        copySourcedMarkdown: async target => copied.push(target),
    });
    editor.setDocument({
        markdown,
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: [{ pageIndex: 1, bbox: [100, 100, 900, 200] }],
        }],
    });
    const line = document.querySelector('.cm-line');
    const text = textNodeContaining(line, markdown);
    const range = document.createRange();
    range.selectNodeContents(text);
    document.getSelection().addRange(range);
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    const copy = document.querySelector(
        '.mktero-markdown-selection-actions '
        + '[data-action="copy-with-source"]'
    );
    assert.ok(copy);
    copy.click();
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(copied, [{
        kind: 'selection',
        text: markdown,
        ranges: [{ from: 0, to: markdown.length }],
    }]);

    editor.destroy();
    dom.window.close();
});

test('keeps PDF navigation when a mapped selection cannot be copied with source', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Selection with many mapped source regions.';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        copySourcedMarkdown: async () => assert.fail('must not copy'),
        openSourceLocation: async () => {},
    });
    editor.setDocument({
        markdown,
        sourceMap: [{
            type: 'text',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: Array.from({ length: 257 }, (_, index) => ({
                pageIndex: index,
                bbox: [100, 100, 900, 200],
            })),
        }],
    });
    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().addRange(range);
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    assert.ok(document.querySelector('[data-action="view-in-pdf"]'));
    assert.equal(
        document.querySelector('[data-action="copy-with-source"]'),
        null
    );

    editor.destroy();
    dom.window.close();
});

test('shows selection actions across inline math', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Before $n = 22$ after.';
    let created;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        async createMarkdownAnnotation(annotation) {
            created = annotation;
            return { ...annotation, id: 'mktero-local-1' };
        },
    });
    const line = document.querySelector('.cm-line');
    const start = textNodeContaining(line, 'Before');
    const end = textNodeContaining(line, 'after.');
    const range = document.createRange();
    range.setStart(start, 0);
    range.setEnd(end, end.textContent.length);
    document.getSelection().addRange(range);

    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    assert.ok(document.querySelector('.cm-mktero-math'));
    const actions = document.querySelector('.mktero-markdown-selection-actions');
    assert.ok(actions);
    actions.querySelector('[data-action="annotation-type-highlight"]').click();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(created.text, 'Before n = 22 after.');
    assert.deepEqual(created.ranges, [{ from: 0, to: markdown.length }]);

    editor.destroy();
    dom.window.close();
});

test('shows selection actions from inline math into following prose', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '$O_t$ is the latest environment observation.';
    let created;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        async createMarkdownAnnotation(annotation) {
            created = annotation;
            return { ...annotation, id: 'mktero-local-inline-math' };
        },
    });
    const math = document.querySelector('.cm-mktero-math');
    const line = document.querySelector('.cm-line');
    const end = textNodeContaining(line, 'observation.');
    assert.ok(math);
    assert.ok(end);
    const range = document.createRange();
    range.setStart(math, 0);
    range.setEnd(end, end.textContent.length);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
    math.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    const actions = document.querySelector('.mktero-markdown-selection-actions');
    assert.ok(actions);
    assert.ok(actions.querySelector('[data-action="add-note"]'));
    actions.querySelector('[data-action="annotation-type-highlight"]').click();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(created.text, 'O_t is the latest environment observation.');
    assert.deepEqual(created.ranges, [{ from: 0, to: markdown.length }]);

    editor.destroy();
    dom.window.close();
});

test('shows selection actions for a display math formula', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const formula = 'A_t = P, \\Sigma_t, O_t';
    const markdown = [
        'Intro paragraph.',
        '',
        '$$',
        formula,
        '$$',
        '',
        'where P denotes the specification.',
    ].join('\n');
    let created;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        async createMarkdownAnnotation(annotation) {
            created = annotation;
            return { ...annotation, id: 'mktero-local-math' };
        },
    });
    const math = document.querySelector('.cm-mktero-math-display');
    assert.ok(math);
    const range = document.createRange();
    range.selectNodeContents(math);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
    math.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    const actions = document.querySelector('.mktero-markdown-selection-actions');
    assert.ok(actions);
    assert.ok(actions.querySelector('[data-action="add-note"]'));
    actions.querySelector('[data-action="annotation-type-highlight"]').click();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(created.text, formula);
    assert.deepEqual(created.ranges, [{
        from: Number(math.dataset.markdownFrom),
        to: Number(math.dataset.markdownTo),
    }]);

    editor.destroy();
    dom.window.close();
});

test('does not offer sourced actions for an unmapped selection', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Unmapped selection.',
        copySourcedMarkdown: async () => assert.fail('must not copy'),
        openSourceLocation: async () => assert.fail('must not navigate'),
    });
    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().addRange(range);
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    assert.equal(
        document.querySelector('[data-action="copy-with-source"]'),
        null
    );
    assert.equal(
        document.querySelector('[data-action="view-in-pdf"]'),
        null
    );

    editor.destroy();
    dom.window.close();
});

test('creates a local highlight from uniquely located rendered block text', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    let created;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: '```text\nselect this text\n```',
        async createMarkdownAnnotation(annotation) {
            created = annotation;
            return { ...annotation, id: 'mktero-local-1' };
        },
    });
    const code = document.querySelector('.cm-mktero-code-block pre');
    const range = document.createRange();
    range.selectNodeContents(code);
    document.getSelection().addRange(range);

    code.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    document.querySelector('[data-action="annotation-type-highlight"]').click();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(created.text, 'select this text');
    assert.deepEqual(created.ranges, [{ from: 8, to: 24 }]);

    editor.destroy();
    dom.window.close();
});

test('creates a local highlight from the selected repeated rendered text', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    let created;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: '```text\nrepeat repeat\n```',
        async createMarkdownAnnotation(annotation) {
            created = annotation;
            return { ...annotation, id: 'mktero-local-1' };
        },
    });
    const code = document.querySelector('.cm-mktero-code-block pre');
    const textNode = textNodeContaining(code, 'repeat repeat');
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 'repeat'.length);
    document.getSelection().addRange(range);

    code.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    const highlightButton = document.querySelector('[data-action="annotation-type-highlight"]');
    assert.ok(highlightButton);
    highlightButton.click();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(created.text, 'repeat');
    assert.deepEqual(created.ranges, [{ from: 8, to: 14 }]);

    editor.destroy();
    dom.window.close();
});

test('maps repeated rendered table text from its selected cell', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '| Claim | Claim |',
        '| --- | --- |',
        '| repeat | repeat |',
    ].join('\n');
    let created;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        async createMarkdownAnnotation(annotation) {
            created = annotation;
            return { ...annotation, id: 'mktero-local-1' };
        },
    });
    const cells = document.querySelectorAll('.cm-mktero-table td');
    const textNode = textNodeContaining(cells[1], 'repeat');
    const range = document.createRange();
    range.selectNodeContents(textNode);
    document.getSelection().addRange(range);

    cells[1].dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    const highlightButton = document.querySelector('[data-action="annotation-type-highlight"]');
    assert.ok(highlightButton);
    highlightButton.click();
    await Promise.resolve();
    await Promise.resolve();

    const from = markdown.lastIndexOf('repeat');
    assert.equal(created.text, 'repeat');
    assert.deepEqual(created.ranges, [{ from, to: from + 6 }]);

    editor.destroy();
    dom.window.close();
});

test('does not offer a partial annotation across rendered boundaries', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: '```text\nfirst\n```\n\nsecond',
        async createMarkdownAnnotation() {
            assert.fail('A cross-boundary annotation must not be created');
        },
    });
    const code = document.querySelector('.cm-mktero-code-block pre');
    const secondLine = [...document.querySelectorAll('.cm-line')].find(
        line => line.textContent.includes('second')
    );
    const firstText = textNodeContaining(code, 'first');
    const secondText = textNodeContaining(secondLine, 'second');
    const range = document.createRange();
    range.setStart(firstText, 0);
    range.setEnd(secondText, secondText.textContent.length);
    document.getSelection().addRange(range);

    secondLine.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    assert.equal(
        document.querySelector('.mktero-markdown-selection-actions'),
        null
    );

    editor.destroy();
    dom.window.close();
});

test('creates a highlight immediately after an existing abstract highlight', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const existingText = 'Based on BBT and HR, we developed algorithms that '
        + 'predicted the fertile window with an accuracy of 87.46%, '
        + 'sensitivity of 69.30%, specificity of 92.00%, and AUC of 0.8993 '
        + 'and menses with an accuracy of 89.60%, sensitivity of 70.70%, and '
        + 'specificity of 94.30%, and AUC of 0.7849 among regular '
        + 'menstruators.';
    const selectedText = 'For irregular menstruators, the accuracy, '
        + 'sensitivity, specificity and AUC were 72.51%, 21.00%, 82.90%, '
        + 'and 0.5808 respectively, for fertile window prediction and '
        + '75.90%, 36.30%, 84.40%, and 0.6759 for menses prediction.';
    const markdown = `${existingText} ${selectedText}`;
    let created;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        async createMarkdownAnnotation(annotation) {
            created = annotation;
            return { ...annotation, id: 'mktero-local-irregular' };
        },
    });
    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'PDF0001',
                source: 'zotero',
                type: 'highlight',
                text: existingText,
                comment: '',
                color: '#ffd400',
                pageLabel: '1',
                ranges: [{ from: 0, to: existingText.length }],
            }],
            unmatched: [],
        },
    });
    const line = document.querySelector('.cm-line');
    const selectedNode = textNodeContaining(line, selectedText);
    const range = document.createRange();
    range.selectNodeContents(selectedNode);
    document.getSelection().addRange(range);

    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    const highlightButton = document.querySelector('[data-action="annotation-type-highlight"]');
    assert.ok(highlightButton);
    highlightButton.click();
    await Promise.resolve();
    await Promise.resolve();

    const from = markdown.indexOf(selectedText);
    assert.equal(created.text, selectedText);
    assert.deepEqual(created.ranges, [{
        from,
        to: from + selectedText.length,
    }]);

    editor.destroy();
    dom.window.close();
});

test('clamps a paragraph-end selection mapped into the next block', async () => {
    const existingText = 'Based on BBT and HR, the algorithms worked among '
        + 'regular menstruators.';
    const selectedText = 'For irregular menstruators, the accuracy, '
        + 'sensitivity, specificity and AUC were 72.51%, 21.00%, 82.90%, '
        + 'and 0.5808 respectively, for fertile window prediction and '
        + '75.90%, 36.30%, 84.40%, and 0.6759 for menses prediction.';
    const conclusion = 'Conclusions: By combining BBT and HR we obtained '
        + 'relatively ideal predictions.';
    const markdown = `${existingText} ${selectedText}\n\n${conclusion}`;
    const {
        dom,
        document,
        editor,
        createdAnnotation,
    } = createAnnotationSelectionEditor('', 'mktero-local-irregular');
    editor.setDocument({
        markdown,
        annotationOverlay: {
            matched: [{
                id: 'PDF0001',
                source: 'zotero',
                type: 'highlight',
                text: existingText,
                comment: '',
                color: '#ffd400',
                pageLabel: '1',
                ranges: [{ from: 0, to: existingText.length }],
            }],
            unmatched: [],
        },
    });
    const lines = [...document.querySelectorAll('.cm-line')];
    const targetLine = lines.find(line => line.textContent.includes(selectedText));
    const conclusionLine = lines.find(line => line.textContent.includes(conclusion));
    const selectedNode = textNodeContaining(targetLine, selectedText);
    const conclusionNode = textNodeContaining(conclusionLine, conclusion);
    const range = document.createRange();
    range.setStart(selectedNode, 0);
    range.setEnd(conclusionNode, conclusion.indexOf('relatively ideal'));
    setSelectionGeometry(range, targetLine, [
        rectangle(428, 1120, 456, 404),
        rectangle(468, 760, 496, 404),
    ], rectangle(400, 1120, 456, 300));
    document.getSelection().addRange(range);

    await createHighlightFromSelection(document, targetLine, {
        clientX: 1118,
        clientY: 452,
    });

    const created = createdAnnotation();
    const from = markdown.indexOf(selectedText);
    assert.equal(created.text, selectedText);
    assert.deepEqual(created.ranges, [{
        from,
        to: from + selectedText.length,
    }]);

    editor.destroy();
    dom.window.close();
});

test('preserves an intentional selection released in the next block', async () => {
    const markdown = 'First selected paragraph.\n\nSecond selected paragraph.';
    const {
        dom,
        document,
        editor,
        createdAnnotation,
    } = createAnnotationSelectionEditor(
        markdown,
        'mktero-local-cross-paragraph'
    );
    const lines = [...document.querySelectorAll('.cm-line')];
    const firstNode = textNodeContaining(lines[0], 'First selected');
    const secondNode = textNodeContaining(lines[2], 'Second selected');
    const secondEnd = 'Second selected'.length;
    const range = document.createRange();
    range.setStart(firstNode, 0);
    range.setEnd(secondNode, secondEnd);
    setSelectionGeometry(range, lines[2], [
        rectangle(400, 620, 428, 300),
        rectangle(468, 540, 496, 300),
    ], rectangle(468, 800, 496, 300));
    document.getSelection().addRange(range);

    await createHighlightFromSelection(document, lines[2], {
        clientX: 530,
        clientY: 482,
    });

    const created = createdAnnotation();
    assert.deepEqual(created.ranges, [{
        from: 0,
        to: markdown.indexOf('Second selected') + secondEnd,
    }]);

    editor.destroy();
    dom.window.close();
});

test('clamps a backward selection mapped into the previous block', async () => {
    const previous = 'Previous paragraph should not be selected.';
    const selectedText = 'For irregular menstruators, select this paragraph.';
    const markdown = `${previous}\n\n${selectedText}`;
    const {
        dom,
        document,
        editor,
        createdAnnotation,
    } = createAnnotationSelectionEditor(markdown, 'mktero-local-backward');
    const lines = [...document.querySelectorAll('.cm-line')];
    const previousNode = textNodeContaining(lines[0], previous);
    const selectedNode = textNodeContaining(lines[2], selectedText);
    const selection = document.getSelection();
    selection.setBaseAndExtent(
        selectedNode,
        selectedText.length,
        previousNode,
        previous.indexOf('should')
    );
    const range = selection.getRangeAt(0);
    setSelectionGeometry(range, lines[2], [
        rectangle(400, 650, 428, 380),
        rectangle(468, 760, 496, 300),
    ], rectangle(468, 800, 496, 300));

    await createHighlightFromSelection(document, lines[2], {
        clientX: 302,
        clientY: 482,
    });

    const created = createdAnnotation();
    const from = markdown.indexOf(selectedText);
    assert.equal(created.text, selectedText);
    assert.deepEqual(created.ranges, [{
        from,
        to: from + selectedText.length,
    }]);

    editor.destroy();
    dom.window.close();
});

test('skips chrome when selecting Markdown across page chrome', () => {
    const markdown = 'Hello\n\n12\n\nWorld';
    const chromeRanges = [{ from: 5, to: 11 }];
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    editor.setDocument({ markdown });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const lines = [...document.querySelectorAll('.cm-line')];
    const hello = textNodeContaining(lines[0], 'Hello');
    const world = textNodeContaining(lines[4], 'World');
    const range = document.createRange();
    range.setStart(hello, hello.textContent.indexOf('Hello'));
    range.setEnd(world, world.textContent.indexOf('World') + 'World'.length);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);

    const selected = selectedMarkdownAnnotation(view, chromeRanges);
    assert.deepEqual(selected.ranges, [
        { from: 0, to: 5 },
        { from: 11, to: 16 },
    ]);
    assert.equal(selected.text.includes('12'), false);
    assert.equal(selected.text.replace(/\s+/gu, ''), 'HelloWorld');

    const chromeNode = textNodeContaining(lines[2], '12');
    const chromeRange = document.createRange();
    chromeRange.selectNodeContents(chromeNode);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(chromeRange);
    assert.equal(selectedMarkdownAnnotation(view, chromeRanges), null);

    editor.destroy();
    dom.window.close();
});

test('hides chromeRanges in the Markdown reader without changing source', () => {
    const markdown = 'Hello\n\n12\n\nWorld';
    const chromeFrom = markdown.indexOf('\n\n12\n\n');
    const chromeTo = chromeFrom + '\n\n12\n\n'.length;
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    editor.setDocument({
        markdown,
        chromeRanges: [{ from: chromeFrom, to: chromeTo }],
    });
    assert.equal(editor.getMarkdown(), markdown);
    assert.equal(
        renderedLineTexts(document).some(text => text.trim() === '12'),
        false
    );
    assert.equal(
        renderedLineTexts(document).some(text => text.includes('Hello')),
        true
    );
    editor.destroy();
    dom.window.close();
});

test('keeps the paper title styled after hiding leading publisher chrome', () => {
    const markdown = [
        'Check for updates',
        '',
        'REVIEW ARTICLE OPEN',
        '',
        '# Systematic review and meta-analysis',
        '',
        'Han Li',
    ].join('\n');
    const titleFrom = markdown.indexOf('# Systematic');
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    editor.setDocument({
        markdown,
        chromeRanges: visibleDocumentChromeRanges(markdown, [
            { from: 0, to: titleFrom + 2 },
        ], 'Systematic review and meta-analysis'),
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    assert.equal(forceParsing(view, view.state.doc.length, 10_000), true);
    const titleLine = [...document.querySelectorAll('.cm-line')].find(line => (
        line.textContent.includes('Systematic review')
    ));
    assert.ok(
        (titleLine?.getAttribute('class') || '').includes('cm-mktero-heading-1'),
        titleLine
            ? titleLine.getAttribute('class')
            : renderedLineTexts(document).join(' | ')
    );
    assert.equal(
        renderedLineTexts(document).some(text => (
            text.includes('Check for updates')
        )),
        false
    );
    editor.destroy();
    dom.window.close();
});

test('keeps the paper title styled after hiding leading preamble chrome', () => {
    const markdown = [
        'MDPI',
        'sensors',
        '# Systematic review and meta-analysis',
        '',
        'Han Li',
    ].join('\n');
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    editor.setDocument({
        markdown,
        chromeRanges: visibleDocumentChromeRanges(
            markdown,
            [],
            'Systematic review and meta-analysis'
        ),
    });
    const titleLine = [...document.querySelectorAll('.cm-line')].find(line => (
        line.textContent.includes('Systematic review')
    ));
    assert.ok(titleLine?.className.includes('cm-mktero-heading-1'));
    assert.equal(
        renderedLineTexts(document).some(text => text.includes('MDPI')),
        false
    );
    editor.destroy();
    dom.window.close();
});

test('styles a bibliographic title split across consecutive headings as one title', () => {
    const itemTitle = 'Heart rate variability: Standards of measurement, physiological interpretation, and clinical use';
    const markdown = [
        '# Heart rate variability',
        '',
        '# Standards of measurement, physiological interpretation, and clinical use',
        '',
        '## Introduction',
    ].join('\n');
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    editor.setDocument({
        markdown,
        documentTitle: itemTitle,
    });
    const lines = [...document.querySelectorAll('.cm-line')];
    const first = lines.find(line => (
        line.textContent.includes('Heart rate variability')
        && !line.textContent.includes('Standards')
    ));
    const second = lines.find(line => (
        line.textContent.includes('Standards of measurement')
    ));
    const introduction = lines.find(line => line.textContent.includes('Introduction'));
    assert.ok(first?.className.includes('cm-mktero-document-title'));
    assert.equal(
        first?.className.includes('cm-mktero-document-title-continued'),
        false
    );
    assert.ok(second?.className.includes('cm-mktero-document-title'));
    assert.ok(second?.className.includes('cm-mktero-document-title-continued'));
    assert.equal(
        introduction?.className.includes('cm-mktero-document-title'),
        false
    );
    editor.destroy();
    dom.window.close();
});

test('does not paint annotation marks on hidden chrome', () => {
    const markdown = 'Hello\n\n12\n\nWorld';
    const chromeFrom = markdown.indexOf('\n\n12\n\n');
    const chromeTo = chromeFrom + '\n\n12\n\n'.length;
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    editor.setDocument({
        markdown,
        chromeRanges: [{ from: chromeFrom, to: chromeTo }],
        annotationOverlay: {
            matched: [{
                id: 'HIGH0001',
                type: 'highlight',
                text: 'HelloWorld',
                color: '#ffd400',
                ranges: [{ from: 0, to: markdown.length }],
            }],
            unmatched: [],
        },
    });
    const marks = [...document.querySelectorAll('.cm-mktero-pdf-annotation')];
    assert.equal(marks.some(mark => mark.textContent.includes('12')), false);
    assert.equal(marks.some(mark => mark.textContent.includes('Hello')), true);
    editor.destroy();
    dom.window.close();
});

test('creates a local highlight from the selected Markdown text', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    let created;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Select this Markdown text.',
        async createMarkdownAnnotation(annotation) {
            created = annotation;
            return {
                ...annotation,
                id: 'mktero-local-1',
                matchKind: 'local',
            };
        },
    });
    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().addRange(range);
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    const highlightButton = document.querySelector(
        '.mktero-markdown-selection-actions [data-action="annotation-type-highlight"]'
    );
    highlightButton.dispatchEvent(new dom.window.MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
    }));
    highlightButton.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    highlightButton.click();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(created.text, 'Select this Markdown text.');
    assert.equal(created.color, '#ffd400');
    assert.deepEqual(created.ranges, [{ from: 0, to: 26 }]);
    assert.equal(created.source, 'markdown');
    assert.equal(document.getSelection().rangeCount, 0);
    assert.equal(
        EditorView.findFromDOM(document.querySelector('.cm-editor'))
            .state.selection.main.empty,
        true
    );
    assert.ok(document.querySelector('.mktero-annotation-popup [data-color="#ffd400"][aria-pressed="true"]'));

    editor.destroy();
    dom.window.close();
});

test('drops the editor selection layer after a highlight so it does not cover the mark', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Select this Markdown text.',
        async createMarkdownAnnotation(annotation) {
            return {
                ...annotation,
                id: 'mktero-local-1',
                matchKind: 'local',
            };
        },
    });
    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().addRange(range);
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
    const editorView = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    editorView.dispatch({ selection: { anchor: 0, head: 10 } });

    document.querySelector('[data-action="annotation-type-highlight"]').click();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(editorView.state.selection.main.empty, true);
    assert.equal(document.getSelection().rangeCount, 0);
    assert.equal(document.querySelector('.cm-mktero-selection-retained'), null);

    editor.destroy();
    dom.window.close();
});

test('keeps the selected Markdown highlighted while its note editor is open', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Select this Markdown text.',
        async createMarkdownAnnotation(annotation) {
            return { ...annotation, id: 'mktero-local-1' };
        },
    });
    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().addRange(range);
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    document.querySelector('[data-action="add-note"]').click();
    document.getSelection().removeAllRanges();

    const highlighted = document.querySelector('.cm-mktero-selection-retained');
    assert.equal(highlighted?.textContent, 'Select this Markdown text.');
    assert.ok(document.querySelector('.mktero-annotation-note-input'));

    document.querySelector('.mktero-annotation-note-cancel').click();
    assert.equal(document.querySelector('.cm-mktero-selection-retained'), null);

    editor.destroy();
    dom.window.close();
});

test('creates a local highlight and note from the selection note action', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    let created;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: 'Select this Markdown text.',
        async createMarkdownAnnotation(annotation) {
            created = annotation;
            return { ...annotation, id: 'mktero-local-1' };
        },
    });
    const line = document.querySelector('.cm-line');
    const range = document.createRange();
    range.selectNodeContents(line);
    document.getSelection().addRange(range);
    line.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));

    const noteAction = document.querySelector('[data-action="add-note"]');
    assert.equal(
        noteAction.querySelector('svg')?.getAttribute('data-lucide'),
        'message-square-plus'
    );
    noteAction.click();
    const input = document.querySelector('.mktero-annotation-note-input');
    input.value = 'My Markdown note';
    document.querySelector('.mktero-annotation-note-save').click();
    await new Promise(resolve => {
        const observer = new dom.window.MutationObserver(() => {
            if (document.querySelector('.mktero-annotation-popup')) return;
            observer.disconnect();
            resolve();
        });
        observer.observe(document.body, {
            childList: true,
            subtree: true,
        });
    });

    assert.equal(created.text, 'Select this Markdown text.');
    assert.equal(created.comment, 'My Markdown note');
    assert.equal(created.color, '#ffd400');
    assert.deepEqual(created.ranges, [{ from: 0, to: 26 }]);
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);

    editor.destroy();
    dom.window.close();
});

test('keeps rendered block Markdown read-only on double-click', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Intro\n\n    const answer = 42;';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openLink: () => {},
    });

    assert.match(
        document.querySelector('.cm-mktero-code-block pre').textContent,
        /const answer = 42;/
    );
    assert.equal(editor.getMarkdown(), markdown);

    document.querySelector('.cm-mktero-code-block').dispatchEvent(
        new dom.window.MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );
    assert.ok(document.querySelector('.cm-mktero-code-block'));

    document.querySelector('.cm-mktero-code-block').dispatchEvent(
        new dom.window.MouseEvent('dblclick', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );
    assert.ok(document.querySelector('.cm-mktero-code-block'));
    assert.match(
        document.querySelector('.cm-mktero-code-block pre').textContent,
        /const answer = 42;/
    );
    assert.equal(
        document.querySelector('.cm-content').getAttribute('contenteditable'),
        'false'
    );

    editor.destroy();
    dom.window.close();
});

test('supports editors owned by two Zotero windows at the same time', () => {
    const firstDOM = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const secondDOM = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const firstEditor = createInlineMarkdownEditor({
        parent: firstDOM.window.document.querySelector('#editor'),
        initialMarkdown: '# First',
        resolveImageURL: () => null,
    });
    let secondEditor;

    assert.doesNotThrow(() => {
        secondEditor = createInlineMarkdownEditor({
            parent: secondDOM.window.document.querySelector('#editor'),
            initialMarkdown: '# Second',
            resolveImageURL: () => null,
        });
    });
    firstEditor.setMarkdown('# First updated');
    secondEditor.setMarkdown('# Second updated');
    assert.equal(firstEditor.getMarkdown(), '# First updated');
    assert.equal(secondEditor.getMarkdown(), '# Second updated');

    secondEditor.destroy();
    firstEditor.destroy();
    secondDOM.window.close();
    firstDOM.window.close();
});

test('activates the owning Zotero window before CodeMirror handles scrolling', () => {
    const originalRequestMeasure = EditorView.prototype.requestMeasure;
    const originalMeasure = EditorView.prototype.measure;
    const originalGetComputedStyle = globalThis.getComputedStyle;
    let measureRequests = 0;
    let synchronousMeasures = 0;
    let computedStyleWindow = null;
    EditorView.prototype.requestMeasure = function(...args) {
        measureRequests++;
        return originalRequestMeasure.apply(this, args);
    };
    EditorView.prototype.measure = function(...args) {
        synchronousMeasures++;
        return originalMeasure.apply(this, args);
    };
    const firstDOM = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const secondDOM = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const firstWindowGetComputedStyle = firstDOM.window.getComputedStyle;
    const secondWindowGetComputedStyle = secondDOM.window.getComputedStyle;
    firstDOM.window.getComputedStyle = function(element) {
        computedStyleWindow = this;
        return firstWindowGetComputedStyle.call(firstDOM.window, element);
    };
    secondDOM.window.getComputedStyle = function(element) {
        computedStyleWindow = this;
        return secondWindowGetComputedStyle.call(secondDOM.window, element);
    };
    const firstEditor = createInlineMarkdownEditor({
        parent: firstDOM.window.document.querySelector('#editor'),
        initialMarkdown: Array.from(
            { length: 200 },
            (_, index) => `Paragraph ${index + 1}`
        ).join('\n\n'),
    });
    const secondEditor = createInlineMarkdownEditor({
        parent: secondDOM.window.document.querySelector('#editor'),
        initialMarkdown: '# Second window',
    });

    const measureRequestsBeforeScroll = measureRequests;
    const synchronousMeasuresBeforeScroll = synchronousMeasures;
    firstDOM.window.document.querySelector('.cm-scroller').dispatchEvent(
        new firstDOM.window.Event('scroll')
    );
    const scrollActivatedFirstWindow = globalThis.window === firstDOM.window;
    const scrollRequestedMeasure = measureRequests > measureRequestsBeforeScroll;
    const scrollMeasuredSynchronously = (
        synchronousMeasures > synchronousMeasuresBeforeScroll
    );
    globalThis.getComputedStyle(firstDOM.window.document.body);
    const styleActivatedFirstWindow = computedStyleWindow === firstDOM.window;

    firstDOM.window.document.querySelector('.cm-content').dispatchEvent(
        new firstDOM.window.KeyboardEvent('keydown', {
            key: 'a',
            bubbles: true,
        })
    );
    const keyActivatedFirstWindow = globalThis.window === firstDOM.window;

    secondEditor.focus();
    globalThis.getComputedStyle(secondDOM.window.document.body);
    const styleActivatedSecondWindow = computedStyleWindow === secondDOM.window;

    try {
        assert.equal(scrollActivatedFirstWindow, true);
        assert.equal(scrollRequestedMeasure, true);
        assert.equal(scrollMeasuredSynchronously, true);
        assert.equal(styleActivatedFirstWindow, true);
        assert.equal(keyActivatedFirstWindow, true);
        assert.equal(styleActivatedSecondWindow, true);
    }
    finally {
        secondEditor.destroy();
        firstEditor.destroy();
        secondDOM.window.close();
        firstDOM.window.close();
        EditorView.prototype.requestMeasure = originalRequestMeasure;
        EditorView.prototype.measure = originalMeasure;
        if (originalGetComputedStyle) {
            globalThis.getComputedStyle = originalGetComputedStyle;
        }
        else {
            delete globalThis.getComputedStyle;
        }
    }
});

// In a web page the editor's window is the global object, whose `document`
// and `window` are getter-only. Rebinding them would throw in strict mode.
test('runs in a page whose global object is the owning window', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    // Getter-only, like a browser window's own properties.
    const readOnly = [
        'document',
        'window',
        'getComputedStyle',
        'IntersectionObserver',
        'MutationObserver',
        'ResizeObserver',
    ];
    // Window members CodeMirror reads through `view.win`; Node's global object
    // lacks them, so they forward to the jsdom window.
    const forwarded = [
        'addEventListener',
        'removeEventListener',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'getSelection',
        'matchMedia',
        'innerHeight',
        'innerWidth',
        'visualViewport',
        'devicePixelRatio',
        'scrollX',
        'scrollY',
    ].filter(name => !(name in globalThis));
    const names = [...readOnly, ...forwarded];
    const previous = new Map(names.map(name => [
        name,
        Object.getOwnPropertyDescriptor(globalThis, name),
    ]));
    for (const name of names) {
        Object.defineProperty(globalThis, name, {
            configurable: true,
            get: () => {
                const value = dom.window[name];
                return typeof value === 'function' && !/^[A-Z]/.test(name)
                    ? value.bind(dom.window)
                    : value;
            },
        });
    }
    Object.defineProperty(dom.window.document, 'defaultView', {
        configurable: true,
        get: () => globalThis,
    });
    let editor;
    try {
        editor = createInlineMarkdownEditor({
            parent: dom.window.document.querySelector('#editor'),
            initialMarkdown: '# Page window\n\nBody text.',
        });
        editor.focus();
        assert.equal(editor.getMarkdown(), '# Page window\n\nBody text.');
        assert.equal(globalThis.document, dom.window.document);
    }
    finally {
        editor?.destroy();
        for (const [name, descriptor] of previous) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        }
        dom.window.close();
    }
});

test('bridges the owning Zotero window style API for CodeMirror scrolling', () => {
    const previousGetComputedStyle = Object.getOwnPropertyDescriptor(
        globalThis,
        'getComputedStyle'
    );
    delete globalThis.getComputedStyle;
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    dom.window.Range.prototype.getClientRects = () => [];
    dom.window.scrollBy = () => {};
    const windowGetComputedStyle = dom.window.getComputedStyle;
    let styleCalls = 0;
    dom.window.getComputedStyle = function(element) {
        assert.equal(this, dom.window);
        styleCalls++;
        return windowGetComputedStyle.call(dom.window, element);
    };
    let editor;

    try {
        const parent = dom.window.document.querySelector('#editor');
        editor = createInlineMarkdownEditor({
            parent,
            initialMarkdown: Array.from(
                { length: 200 },
                (_, index) => `Paragraph ${index + 1}`
            ).join('\n\n'),
        });
        const view = EditorView.findFromDOM(parent.querySelector('.cm-editor'));
        view.docView.coordsAt = () => rectangle(2000, 10, 2020, 0);
        const styleCallsBeforeScroll = styleCalls;

        assert.doesNotThrow(() => {
            view.dispatch({
                effects: EditorView.scrollIntoView(
                    view.state.doc.length,
                    { y: 'center' }
                ),
            });
            view.docView.scrollIntoView(view.viewState.scrollTarget);
        });
        assert.ok(styleCalls > styleCallsBeforeScroll);
    }
    finally {
        editor?.destroy();
        dom.window.close();
        if (previousGetComputedStyle) {
            Object.defineProperty(
                globalThis,
                'getComputedStyle',
                previousGetComputedStyle
            );
        }
        else {
            delete globalThis.getComputedStyle;
        }
    }
});

function createStalledViewportFixture({
    paragraphCount,
    targetParagraph,
    scrollTop,
}) {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    dom.window.Range.prototype.getClientRects = () => [];
    const { document } = dom.window;
    const targetText = `Paragraph ${targetParagraph}`;
    const markdown = Array.from(
        { length: paragraphCount },
        (_, index) => `Paragraph ${index + 1}`
    ).join('\n\n');
    const blocks = Array.from({ length: paragraphCount }, (_, index) => {
        const text = `Paragraph ${index + 1}`;
        const from = markdown.indexOf(text);
        return {
            id: `paragraph-${index + 1}`,
            type: 'paragraph',
            from,
            to: from + text.length,
            markdown: text,
        };
    });
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const scroller = view.scrollDOM;
    const targetOffset = markdown.indexOf(targetText);
    const targetBlock = view.lineBlockAt(targetOffset);
    Object.defineProperty(view, 'inView', {
        configurable: true,
        get: () => false,
    });
    Object.defineProperty(scroller, 'clientHeight', {
        configurable: true,
        value: 800,
    });
    view.lineBlockAtHeight = () => targetBlock;
    scroller.scrollTop = scrollTop;

    return {
        blocks,
        document,
        dom,
        editor,
        markdown,
        scroller,
        targetOffset,
        targetText,
        view,
    };
}

test('renders the scrolled region when Zotero geometry marks the editor out of view', () => {
    const {
        document,
        dom,
        editor,
        scroller,
        targetOffset,
        targetText,
        view,
    } = createStalledViewportFixture({
        paragraphCount: 200,
        targetParagraph: 160,
        scrollTop: 2400,
    });

    scroller.dispatchEvent(new dom.window.Event('scroll', {
        bubbles: true,
    }));

    const renderedText = document.querySelector('.cm-content').textContent;
    const resultingScrollTop = scroller.scrollTop;
    const resultingViewport = view.viewport;

    editor.destroy();
    dom.window.close();

    assert.match(renderedText, /Paragraph 160/);
    assert.ok(resultingViewport.from <= targetOffset);
    assert.ok(resultingViewport.to >= targetOffset + targetText.length);
    assert.equal(resultingScrollTop, 2400);
});

test('keeps the scrolled region rendered when correction mode is enabled', () => {
    const {
        blocks,
        document,
        dom,
        editor,
        markdown,
        scroller,
        targetOffset,
        targetText,
        view,
    } = createStalledViewportFixture({
        paragraphCount: 40,
        targetParagraph: 32,
        scrollTop: 600,
    });

    editor.setDocument({ markdown, sourceMap: [] });
    editor.setCorrectionState({ enabled: true, blocks });

    const renderedText = document.querySelector('.cm-content').textContent;
    const resultingScrollTop = scroller.scrollTop;
    const resultingViewport = view.viewport;

    editor.destroy();
    dom.window.close();

    assert.match(renderedText, new RegExp(targetText));
    assert.ok(resultingViewport.from <= targetOffset);
    assert.ok(resultingViewport.to >= targetOffset + targetText.length);
    assert.equal(resultingScrollTop, 600);
});

test('keeps a scrolled correction rendered when height lookup stays stale',
    async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    dom.window.Range.prototype.getClientRects = () => [];
    const { document } = dom.window;
    const paragraphCount = 40;
    const targetParagraph = 25;
    const paragraphs = Array.from(
        { length: paragraphCount },
        (_, index) => `Paragraph ${index + 1} ${'content '.repeat(8)}`.trim()
    );
    const markdown = paragraphs.join('\n\n');
    const createBlocks = value => {
        let from = 0;
        return value.split('\n\n').map((text, index) => {
            const block = {
                id: `paragraph-${index + 1}`,
                type: 'paragraph',
                from,
                to: from + text.length,
                markdown: text,
            };
            from += text.length + 2;
            return block;
        });
    };
    const viewportOffsets = [];
    let editor;
    editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onViewportChange: offset => viewportOffsets.push(offset),
        async onCommitCorrection(correction) {
            const updatedMarkdown = editor.getMarkdown();
            editor.setDocument({ markdown: updatedMarkdown, sourceMap: [] });
            editor.setCorrectionState({
                enabled: true,
                blocks: createBlocks(updatedMarkdown),
                correctedBlockIDs: [correction.blockID],
            });
        },
    });
    const blocks = createBlocks(markdown);
    editor.setCorrectionState({ enabled: true, blocks });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const scroller = view.scrollDOM;
    const targetText = paragraphs[targetParagraph - 1];
    const targetOffset = markdown.indexOf(targetText);
    const targetBlock = view.lineBlockAt(targetOffset);
    Object.defineProperty(view, 'inView', {
        configurable: true,
        get: () => false,
    });
    Object.defineProperty(scroller, 'clientHeight', {
        configurable: true,
        value: 800,
    });
    Object.defineProperty(scroller, 'scrollHeight', {
        configurable: true,
        value: Math.max(view.contentHeight, targetBlock.bottom + 800),
    });
    scroller.scrollTop = Math.max(0, targetBlock.top - 400);
    scroller.dispatchEvent(new dom.window.Event('scroll', { bubbles: true }));
    assert.match(document.querySelector('.cm-content').textContent, /Paragraph 25/);

    view.posAtCoords = () => targetOffset + 10;
    document.querySelector('.cm-content').dispatchEvent(
        new dom.window.MouseEvent('dblclick', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );
    viewportOffsets.length = 0;
    view.dispatch({
        changes: {
            from: targetOffset,
            insert: 'Edited ',
        },
    });
    assert.deepEqual(viewportOffsets, []);
    document.querySelector('.mktero-correction-editor-save').click();
    await new Promise(resolve => setImmediate(resolve));

    const updatedTargetOffset = editor.getMarkdown().indexOf('Edited Paragraph 25');
    const renderedText = document.querySelector('.cm-content').textContent;
    const resultingViewport = view.viewport;

    const nextTargetText = paragraphs[31];
    const nextTargetOffset = editor.getMarkdown().indexOf(nextTargetText);
    const nextTargetBlock = view.lineBlockAt(nextTargetOffset);
    view.lineBlockAtHeight = () => view.lineBlockAt(0);
    scroller.scrollTop = Math.max(0, nextTargetBlock.top - 400);
    scroller.dispatchEvent(new dom.window.Event('scroll', { bubbles: true }));
    const renderedAfterScroll = document.querySelector('.cm-content').textContent;
    const viewportAfterScroll = view.viewport;

    editor.destroy();
    dom.window.close();

    assert.match(renderedText, /Edited Paragraph 25/);
    assert.ok(
        resultingViewport.from <= updatedTargetOffset,
        JSON.stringify({ resultingViewport, updatedTargetOffset })
    );
    assert.ok(
        resultingViewport.to >= updatedTargetOffset + targetText.length,
        JSON.stringify({ resultingViewport, updatedTargetOffset })
    );
    assert.match(renderedAfterScroll, /Paragraph 32/);
    assert.ok(viewportAfterScroll.from <= nextTargetOffset);
    assert.ok(viewportAfterScroll.to >= nextTargetOffset + nextTargetText.length);
});

test('restores scrolling after a deferred stalled viewport measurement', () => {
    const {
        blocks,
        dom,
        editor,
        scroller,
        view,
    } = createStalledViewportFixture({
        paragraphCount: 40,
        targetParagraph: 32,
        scrollTop: 600,
    });
    const scheduled = new Map();
    let nextFrame = 0;
    dom.window.requestAnimationFrame = callback => {
        nextFrame++;
        scheduled.set(nextFrame, callback);
        return nextFrame;
    };
    dom.window.cancelAnimationFrame = frame => scheduled.delete(frame);
    view.requestMeasure = () => {};
    let measurements = 0;
    view.measure = () => {
        measurements++;
        if (measurements === 1) throw new Error('geometry unavailable');
        scroller.scrollTop = 950;
    };

    editor.setCorrectionState({ enabled: true, blocks });
    assert.equal(scroller.scrollTop, 600);
    assert.equal(scheduled.size, 1);
    const [[frame, callback]] = scheduled;
    scheduled.delete(frame);
    callback();

    assert.equal(measurements, 2);
    assert.equal(scroller.scrollTop, 600);

    editor.destroy();
    dom.window.close();
});

test('cancels a deferred viewport measurement when the editor is destroyed', () => {
    const {
        blocks,
        dom,
        editor,
        view,
    } = createStalledViewportFixture({
        paragraphCount: 40,
        targetParagraph: 32,
        scrollTop: 600,
    });
    const scheduled = new Map();
    const canceled = [];
    let nextFrame = 0;
    dom.window.requestAnimationFrame = callback => {
        nextFrame++;
        scheduled.set(nextFrame, callback);
        return nextFrame;
    };
    dom.window.cancelAnimationFrame = frame => {
        canceled.push(frame);
        scheduled.delete(frame);
    };
    view.requestMeasure = () => {};
    let measurements = 0;
    view.measure = () => {
        measurements++;
        throw new Error('geometry unavailable');
    };

    editor.setCorrectionState({ enabled: true, blocks });
    const [[frame, callback]] = scheduled;
    editor.destroy();

    assert.ok(canceled.includes(frame));
    callback();
    assert.equal(measurements, 1);

    dom.window.close();
});

test('corrects outline navigation after the offscreen heading is rendered', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = Array.from(
        { length: 100 },
        (_, index) => `## Heading ${index}\n\nParagraph`
    ).join('\n\n');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const targetOffset = markdown.indexOf('## Heading 80');
    let measuredNavigations = 0;
    const measuredScrollPositions = [];
    Object.defineProperty(view, 'viewport', {
        configurable: true,
        get() {
            return measuredNavigations > 1
                ? { from: targetOffset, to: targetOffset + 13 }
                : { from: 0, to: 20 };
        },
    });
    view.lineBlockAt = position => {
        assert.equal(position, targetOffset);
        return {
            top: measuredNavigations > 1 ? 1320 : 1200,
            bottom: measuredNavigations > 1 ? 1350 : 1230,
            height: 30,
            from: targetOffset,
            to: targetOffset + 13,
            type: 0,
        };
    };
    view.requestMeasure = request => {
        if (!request?.read) return;
        measuredNavigations++;
        const measurement = request.read(view);
        measuredScrollPositions.push(measurement?.top);
        request.write?.(measurement, view);
    };
    view.scrollDOM.scrollTop = 0;

    editor.scrollToOffset(targetOffset);
    const resultingScrollTop = view.scrollDOM.scrollTop;
    const resultingMarkdown = editor.getMarkdown();

    editor.destroy();
    dom.window.close();

    assert.equal(measuredNavigations, 2);
    assert.deepEqual(measuredScrollPositions, [1200, 1320]);
    assert.equal(resultingScrollTop, 1320);
    assert.equal(resultingMarkdown, markdown);
});

test('synchronizes centered navigation before entering the measurement write phase', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Earlier annotation.\n\nThe later annotation is the navigation target.';
    const target = markdown.indexOf('later annotation');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const dispatch = view.dispatch.bind(view);
    let writing = false;
    let blockedUpdates = 0;
    let successfulScrolls = 0;
    view.dispatch = transaction => {
        if (writing) {
            blockedUpdates++;
            throw new Error('Calls to EditorView.update are not allowed while an update is in progress');
        }
        if (transaction.effects?.value?.range?.head === target) successfulScrolls++;
        dispatch(transaction);
    };
    Object.defineProperty(view.scrollDOM, 'clientHeight', { value: 600 });
    view.lineBlockAt = () => ({ top: 1200, bottom: 1230, from: 0, to: markdown.length });
    view.requestMeasure = request => {
        if (!request?.read) return;
        const measurement = request.read(view);
        writing = true;
        try {
            request.write?.(measurement, view);
        }
        finally {
            writing = false;
        }
    };
    try {
        editor.scrollToOffset(target, { align: 'center' });
        assert.equal(blockedUpdates, 0, 'CodeMirror rejects updates during a measure write');
        assert.equal(successfulScrolls, 1, 'the viewport receives the exact annotation target');
        assert.equal(view.scrollDOM.scrollTop, 915);
        assert.equal(editor.getMarkdown(), markdown);
    }
    finally {
        editor.destroy();
        dom.window.close();
    }
});

test('cancels a pending outline navigation when the document changes', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = `${'# Long document\n\n'.repeat(20)}## Target`;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    let pendingNavigation;
    view.requestMeasure = request => {
        if (request?.read) pendingNavigation = request;
    };
    view.scrollDOM.scrollTop = 0;

    editor.scrollToOffset(markdown.indexOf('## Target'));
    editor.setMarkdown('# Short');
    const measurement = pendingNavigation.read(view);
    pendingNavigation.write(measurement, view);
    const resultingScrollTop = view.scrollDOM.scrollTop;

    editor.destroy();
    dom.window.close();

    assert.equal(measurement, null);
    assert.equal(resultingScrollTop, 0);
});

test('observes editor resizes through the owning Zotero window', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const observedElements = [];
    dom.window.ResizeObserver = class {
        observe(element) {
            observedElements.push(element);
        }

        disconnect() {}
    };
    const editor = createInlineMarkdownEditor({
        parent: dom.window.document.querySelector('#editor'),
        initialMarkdown: '# Paper\n\n![Figure](figure.png)',
        resolveImageURL: () => 'blob:figure',
    });
    const observedEditorScroller = observedElements.some(element => (
        element.classList?.contains('cm-scroller')
    ));

    editor.destroy();
    dom.window.close();

    assert.equal(observedEditorScroller, true);
});

test('reports the first visible Markdown offset to the owning reader', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const offsets = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '# Paper\n\nOriginal text.',
        onViewportChange: offset => offsets.push(offset),
    });

    const updatedMarkdown = '# Updated\n\nUpdated text.';
    editor.setMarkdown(updatedMarkdown);
    const scroller = document.querySelector('.cm-scroller');
    scroller.scrollTop = 12;
    scroller.dispatchEvent(new dom.window.Event('scroll', {
        bubbles: true,
    }));

    editor.destroy();
    dom.window.close();

    assert.ok(offsets.length > 0);
    assert.ok(offsets.at(-1) > 0);
    assert.ok(offsets.at(-1) < updatedMarkdown.length);
});

test('keeps the exact navigation target through scroll and later layout notifications', t => {
    let now = 0;
    t.mock.method(globalThis.performance, 'now', () => now);
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const offsets = [];
    const markdown = 'Previous annotation.\n\nContext before First, talk to yourself. More context.';
    const target = markdown.indexOf('First, talk to yourself.');
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onViewportChange: offset => offsets.push(offset),
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    Object.defineProperty(view.scrollDOM, 'clientHeight', { value: 600 });
    Object.defineProperty(view.scrollDOM, 'scrollHeight', { value: 2400 });
    view.lineBlockAt = () => ({ top: 1200, bottom: 1230, from: 22, to: markdown.length });
    view.lineBlockAtHeight = () => ({ from: 0, to: 20 });
    view.requestMeasure = request => {
        if (request?.read) request.write?.(request.read(view), view);
    };
    view.measure = () => {};
    const notifyScroll = () => view.scrollDOM.dispatchEvent(new dom.window.Event('scroll'));

    try {
        editor.scrollToOffset(target, { align: 'center' });
        notifyScroll();
        assert.equal(view.scrollDOM.scrollTop, 915);
        assert.equal(offsets.at(-1), target, 'The viewport top must not replace the clicked annotation');

        now = 1000;
        notifyScroll();
        assert.equal(offsets.at(-1), target, 'The selection must outlast the temporary scroll repair');

        view.scrollDOM.scrollTop = 1000;
        notifyScroll();
        assert.equal(offsets.at(-1), 0, 'Moving the viewport must resume reading-position tracking');

        editor.scrollToOffset(target, { align: 'center' });
        view.scrollDOM.dispatchEvent(new dom.window.WheelEvent('wheel'));
        view.scrollDOM.scrollTop = 950;
        notifyScroll();
        assert.equal(view.scrollDOM.scrollTop, 950, 'A wheel must interrupt the programmatic reveal immediately');
        assert.equal(offsets.at(-1), 0);

        view.lineBlockAt = () => ({ top: 600, bottom: 1500, from: 22, to: markdown.length });
        Object.defineProperty(view, 'documentPadding', { value: { top: 48, bottom: 80 } });
        view.scrollDOM.scrollTop = 1248;
        const viewport = editor.readingViewportAnchor(target);
        view.lineBlockAt = () => ({ top: 600, bottom: 840, from: 22, to: markdown.length });
        editor.scrollToOffset(target, viewport);
        notifyScroll();
        assert.equal(view.scrollDOM.scrollTop, 808, 'Keep the same fraction of a shorter wrapped paragraph');
        assert.equal(offsets.at(-1), target);
        view.scrollDOM.scrollTop = 1050;
        notifyScroll();
        assert.equal(view.scrollDOM.scrollTop, 1050, 'A passive translation refresh must allow immediate scrolling');
        assert.equal(offsets.at(-1), 0);

        view.lineBlockAt = () => ({ top: 2400, bottom: 2430, from: 22, to: markdown.length });
        editor.scrollToOffset(target, { align: 'center' });
        now = 2000;
        view.scrollDOM.scrollTop = 1800; // The browser clamps at scrollHeight - clientHeight.
        notifyScroll();
        assert.equal(offsets.at(-1), target, 'A target near the document end must survive scroll clamping');

        editor.setMarkdown('Replacement document.');
        notifyScroll();
        assert.equal(offsets.at(-1), 0, 'A replacement document must not inherit the previous navigation target');
        assert.equal(view.scrollDOM.scrollTop, 1800, 'The old reveal must not repair a replacement document');

        editor.retainNavigationOffset(5);
        notifyScroll();
        assert.equal(view.scrollDOM.scrollTop, 1800, 'Retaining a saved highlight must not scroll the article');
        assert.equal(offsets.at(-1), 5, 'A passive refresh must report the retained highlight');
        view.scrollDOM.dispatchEvent(new dom.window.WheelEvent('wheel'));
        notifyScroll();
        assert.equal(offsets.at(-1), 0, 'A wheel must release a retained highlight immediately');
    }
    finally {
        editor.destroy();
        dom.window.close();
    }
});

test('aligns a point inside a wrapped paragraph and yields PDF following to the next user scroll', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', { pretendToBeVisual: true });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: 'a'.repeat(200),
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const paragraph = { from: 0, to: 200, top: 400, bottom: 1200 };
    Object.defineProperty(view.scrollDOM, 'clientHeight', { value: 400 });
    Object.defineProperty(view.scrollDOM, 'scrollHeight', { value: 2200 });
    Object.defineProperty(view, 'documentPadding', { value: { top: 20, bottom: 0 } });
    view.lineBlockAt = view.lineBlockAtHeight = () => paragraph;
    let pending;
    view.requestMeasure = request => {
        if (request?.read) pending = request;
    };
    view.measure = () => {};
    try {
        const controller = new AbortController();
        const options = { viewportFraction: 0.25, signal: controller.signal };
        editor.scrollToOffset(100, options);
        pending.write(pending.read(view), view);
        assert.equal(view.scrollDOM.scrollTop, 720);
        assert.equal(editor.sourceComparisonPosition(), null, 'Ignore the PDF scroll echo');
        view.scrollDOM.dispatchEvent(new dom.window.WheelEvent('wheel'));
        view.scrollDOM.scrollTop = 920;
        assert.deepEqual(editor.sourceComparisonPosition(), { offset: 150, fraction: 0.25 });
        editor.scrollToOffset(15, options);
        const measurement = pending.read(view);
        controller.abort();
        pending.write(measurement, view);
        assert.equal(view.scrollDOM.scrollTop, 920);
    }
    finally {
        editor.destroy();
        dom.window.close();
    }
});

test('observes editor visibility through the owning Zotero window', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const observedElements = [];
    dom.window.IntersectionObserver = class {
        observe(element) {
            observedElements.push(element);
        }

        disconnect() {}
    };
    const editor = createInlineMarkdownEditor({
        parent: dom.window.document.querySelector('#editor'),
        initialMarkdown: Array.from(
            { length: 200 },
            (_, index) => `Paragraph ${index + 1}`
        ).join('\n\n'),
    });
    const observedEditorContent = observedElements.some(element => (
        element.classList?.contains('cm-content')
    ));

    editor.destroy();
    dom.window.close();

    assert.equal(observedEditorContent, true);
});

test('renders inline math that contains link-like brackets instead of raw source', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'where $[L_{\\mathbf{v}|u}\\phi](\\mathbf{v}) = '
        + '\\int p(\\mathbf{v} \\mid \\mathbf{u})\\phi(\\mathbf{u}) \\, d\\mathbf{u}$ . '
        + 'Injectivity of L means that distinct latent states induce distinguishable futures.';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
    });
    const inlineMath = [...document.querySelectorAll('.cm-mktero-math')];

    assert.equal(inlineMath.length, 1);
    assert.ok(inlineMath[0].querySelector('math'));
    assert.doesNotMatch(document.querySelector('.cm-content').textContent, /\$\[/);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('opens the PDF page when a rendered page marker is clicked', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Para one.\n\n<!-- zotero-page: 4 -->\n\nPara two.';
    const opened = [];
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openSourceLocation: location => opened.push(location),
    });
    editor.setDocument({
        markdown,
        sourceMap: [{
            type: 'page',
            markdownFrom: markdown.indexOf('\n\nPara two.') + 2,
            markdownTo: markdown.length,
            locations: [{ pageIndex: 3, bbox: [0, 0, 1000, 1000] }],
        }],
    });

    const marker = document.querySelector('.page-marker');
    assert.ok(marker);
    assert.equal(marker.getAttribute('role'), 'button');
    assert.equal(marker.getAttribute('tabindex'), '0');
    marker.dispatchEvent(new dom.window.MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
    await Promise.resolve();

    assert.deepEqual(opened, [{ pageIndex: 3, bbox: [0, 0, 1000, 1000] }]);

    editor.destroy();
    dom.window.close();
});

test('opens the nearest mapped block after a page marker without one', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Intro.\n\n<!-- zotero-page: 2 -->\n\nMapped paragraph.';
    const opened = [];
    const location = { pageIndex: 1, bbox: [10, 20, 900, 200] };
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openSourceLocation: target => opened.push(target),
    });
    editor.setDocument({
        markdown,
        sourceMap: [{
            type: 'text',
            markdownFrom: markdown.indexOf('Mapped paragraph.'),
            markdownTo: markdown.length,
            locations: [location],
        }],
    });

    document.querySelector('.page-marker').dispatchEvent(
        new dom.window.MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );
    await Promise.resolve();

    assert.deepEqual(opened, [location]);

    editor.destroy();
    dom.window.close();
});

test('navigates a page marker to the labeled page without any source map', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Para one.\n\n<!-- zotero-page: 2 -->\n\nPara two.';
    const opened = [];
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openSourceLocation: location => opened.push(location),
    });
    editor.setDocument({ markdown, sourceMap: [] });

    document.querySelector('.page-marker').dispatchEvent(
        new dom.window.MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );
    await Promise.resolve();

    assert.deepEqual(opened, [{ pageIndex: 1, bbox: [0, 0, 1000, 1000] }]);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('opens the PDF page when a page marker is activated from the keyboard', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Para one.\n\n<!-- zotero-page: 3 -->\n\nPara two.';
    const opened = [];
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openSourceLocation: location => opened.push(location),
    });
    editor.setDocument({ markdown, sourceMap: [] });

    const marker = document.querySelector('.page-marker');
    assert.equal(marker.getAttribute('role'), 'button');
    assert.equal(marker.getAttribute('tabindex'), '0');
    for (const key of ['Enter', ' ']) {
        marker.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
            key,
        }));
        await Promise.resolve();
    }

    assert.deepEqual(opened, [
        { pageIndex: 2, bbox: [0, 0, 1000, 1000] },
        { pageIndex: 2, bbox: [0, 0, 1000, 1000] },
    ]);

    editor.destroy();
    dom.window.close();
});

test('reports a page marker navigation failure without surfacing an error UI', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '<!-- zotero-page: 2 -->\n\nPara.';
    const failure = new Error('navigation failed');
    const reported = [];
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => null,
        openSourceLocation: async () => {
            throw failure;
        },
        onSourceNavigationError: error => reported.push(error),
    });
    editor.setDocument({
        markdown,
        sourceMap: [{
            type: 'page',
            markdownFrom: markdown.indexOf('\n\n') + 2,
            markdownTo: markdown.length,
            locations: [{ pageIndex: 1, bbox: [0, 0, 1000, 1000] }],
        }],
    });

    document.querySelector('.page-marker').dispatchEvent(
        new dom.window.MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            button: 0,
        })
    );
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(reported, [failure]);
    assert.equal(document.querySelector('.mktero-annotation-action-error'), null);

    editor.destroy();
    dom.window.close();
});

test('reports an unsaved block correction for a closing tab to save', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'The study included 5O participants.';
    const submissions = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onCommitCorrection: async correction => submissions.push(correction),
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: markdown.length,
            markdown,
        }],
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    view.posAtCoords = () => 1;
    const content = document.querySelector('.cm-content');
    const begin = () => content.dispatchEvent(new dom.window.MouseEvent(
        'dblclick',
        { bubbles: true, cancelable: true, button: 0 }
    ));

    assert.equal(editor.getPendingCorrection(), null);
    begin();
    assert.equal(editor.getPendingCorrection(), null);
    const typoFrom = markdown.indexOf('5O');
    view.dispatch({
        changes: { from: typoFrom, to: typoFrom + 2, insert: '50' },
    });
    assert.deepEqual(editor.getPendingCorrection(), {
        blockID: 'paragraph-1',
        replacementMarkdown: 'The study included 50 participants.',
    });

    document.querySelector('.mktero-correction-editor-cancel').click();
    assert.equal(editor.getPendingCorrection(), null);

    begin();
    view.dispatch({
        changes: { from: typoFrom, to: typoFrom + 2, insert: 'fifty' },
    });
    document.querySelector('.mktero-correction-editor-save').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(submissions.length, 1);
    assert.equal(editor.getPendingCorrection(), null);

    editor.destroy();
    assert.equal(editor.getPendingCorrection(), null);
    dom.window.close();
});

test('reports an unsaved table cell correction for a closing tab to save', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = [
        '| Name | Value |',
        '| --- | ---: |',
        '| Score | 42 |',
    ].join('\n');
    const commits = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        onCommitCorrection: async correction => commits.push(correction),
    });
    editor.setCorrectionState({
        enabled: true,
        blocks: [{
            id: 'table-1',
            type: 'table',
            from: 0,
            to: markdown.length,
            markdown,
        }],
        correctedBlockIDs: [],
    });
    const valueCell = document.querySelector(
        '.cm-mktero-table tbody td:last-child'
    );

    enterTableCellEditing(valueCell, dom.window);
    assert.equal(valueCell.getAttribute('contenteditable'), 'true');
    assert.equal(editor.getPendingCorrection(), null);
    valueCell.textContent = '43';
    valueCell.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    const pending = editor.getPendingCorrection();
    assert.equal(pending.blockID, 'table-1');
    assert.match(pending.replacementMarkdown, /\| Score \| 43 \|/);

    valueCell.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
    }));
    assert.equal(editor.getPendingCorrection(), null);
    assert.deepEqual(commits, []);

    editor.destroy();
    dom.window.close();
});

function createDirectiveEditor(markdown) {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    forceParsing(view, view.state.doc.length, 1000);
    return { dom, document, editor, view, window: dom.window };
}

test('hides a note directive and marks every quote line', () => {
    const markdown = [
        'Intro',
        '',
        '<!-- mktero-note: footnote -->',
        '> Quoted finding',
        '> continued line',
        '',
        '> Ordinary quote',
    ].join('\n');
    const { dom, document, editor } = createDirectiveEditor(markdown);
    const noteLines = [...document.querySelectorAll('.cm-mktero-note')];

    assert.equal(document.body.textContent.includes('mktero-note'), false);
    assert.deepEqual(noteLines.map(line => line.textContent), [
        'Quoted finding',
        'continued line',
    ]);
    assert.ok(noteLines.every(line => line.classList.contains('cm-mktero-blockquote')));
    assert.equal(
        document.querySelector('.cm-mktero-blockquote:not(.cm-mktero-note)')?.textContent,
        'Ordinary quote'
    );

    editor.destroy();
    dom.window.close();
});

test('collapses a section by default and toggles it from the button', () => {
    const markdown = [
        '# Title',
        '',
        '<!-- mktero-section: article-info -->',
        '',
        'Hidden affiliation.',
        '',
        '## Inner heading',
        '',
        '<!-- /mktero-section -->',
        '',
        'Visible body.',
    ].join('\n');
    const { dom, document, editor, view, window } = createDirectiveEditor(markdown);
    const button = document.querySelector('.mktero-section-toggle');

    assert.ok(button);
    assert.equal(button.type, 'button');
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    // The visible label names the button; the title gives the action.
    assert.equal(button.hasAttribute('aria-label'), false);
    assert.equal(button.title, 'Expand');
    assert.equal(button.textContent, 'Article information');
    assert.equal(document.body.textContent.includes('Hidden affiliation'), false);
    assert.equal(document.body.textContent.includes('mktero-section'), false);
    assert.equal(document.body.textContent.includes('Visible body'), true);

    button.click();
    const expanded = document.querySelector('.mktero-section-toggle');
    // The same button stays, so keyboard focus stays on it.
    assert.equal(expanded, button);
    assert.equal(expanded.getAttribute('aria-expanded'), 'true');
    assert.equal(expanded.title, 'Collapse');
    assert.equal(document.body.textContent.includes('Hidden affiliation'), true);
    assert.equal(document.body.textContent.includes('Inner heading'), true);
    assert.equal(document.body.textContent.includes('mktero-section'), false);

    expanded.dispatchEvent(new window.KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true,
    }));
    const collapsed = document.querySelector('.mktero-section-toggle');
    assert.equal(collapsed.getAttribute('aria-expanded'), 'false');
    assert.equal(document.body.textContent.includes('Hidden affiliation'), false);

    collapsed.dispatchEvent(new window.KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
    }));
    assert.equal(
        document.querySelector('.mktero-section-toggle').getAttribute('aria-expanded'),
        'true'
    );

    const inside = view.state.doc.toString().indexOf('Hidden affiliation');
    view.dispatch({ selection: { anchor: inside } });
    assert.equal(
        document.querySelector('.mktero-section-toggle').getAttribute('aria-expanded'),
        'true'
    );
    document.querySelector('.mktero-section-toggle').click();
    assert.equal(
        document.querySelector('.mktero-section-toggle').getAttribute('aria-expanded'),
        'false'
    );
    view.dispatch({ selection: { anchor: inside } });
    assert.equal(
        document.querySelector('.mktero-section-toggle').getAttribute('aria-expanded'),
        'true'
    );
    assert.equal(document.body.textContent.includes('Hidden affiliation'), true);

    editor.destroy();
    dom.window.close();
});

test('collapses chart data under its label below the chart', () => {
    const markdown = [
        'Before.',
        '',
        '<!-- mktero-section: chart-data -->',
        '',
        '<table><tr><td>year</td><td>value</td></tr></table>',
        '',
        '<!-- /mktero-section -->',
        '',
        'After.',
    ].join('\n');
    const { dom, document, editor } = createDirectiveEditor(markdown);
    const button = document.querySelector('.mktero-section-toggle');

    assert.ok(button);
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.match(button.textContent, /Chart data/u);
    assert.equal(document.body.textContent.includes('year'), false);
    assert.ok(document.body.textContent.includes('After.'));

    editor.destroy();
    dom.window.close();
});

test('keeps keyboard focus on the section button and a collapsed section closed', () => {
    const markdown = [
        '<!-- mktero-section: article-info -->',
        '',
        'Hidden affiliation.',
        '',
        '<!-- /mktero-section -->',
        '',
        'Visible body.',
    ].join('\n');
    const { dom, document, editor, view, window } = createDirectiveEditor(markdown);
    const button = document.querySelector('.mktero-section-toggle');
    button.focus();
    button.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.equal(document.activeElement, button);
    button.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, button);

    // Collapsing with the cursor inside keeps the section closed through
    // transactions that do not move the selection.
    const inside = view.state.doc.toString().indexOf('Hidden affiliation');
    view.dispatch({ selection: { anchor: inside } });
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    button.click();
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    editor.refreshRendering?.();
    view.dispatch({});
    view.dispatch({ effects: [] });
    assert.equal(document.querySelector('.mktero-section-toggle').getAttribute('aria-expanded'), 'false');
    assert.equal(document.body.textContent.includes('Hidden affiliation'), false);

    editor.destroy();
    dom.window.close();
});

test('keeps a section expanded when a translation copies its directive', () => {
    const source = [
        '<!-- mktero-section: article-info -->',
        '',
        'Affiliation.',
        '',
        '<!-- /mktero-section -->',
    ].join('\n');
    const translated = [
        '<!-- mktero-section: article-info -->',
        '',
        '单位信息。',
        '',
        '<!-- /mktero-section -->',
    ].join('\n');
    const { dom, document, editor } = createDirectiveEditor(source);

    document.querySelector('.mktero-section-toggle').click();
    editor.setMarkdown(translated);
    assert.equal(
        document.querySelector('.mktero-section-toggle').getAttribute('aria-expanded'),
        'true'
    );
    assert.equal(document.body.textContent.includes('单位信息'), true);
    assert.equal(document.body.textContent.includes('mktero-section'), false);

    editor.destroy();
    dom.window.close();
});

test('expands a collapsed section when search navigation scrolls to a hit', async () => {
    const { searchMarkdownDocument } = await import(
        '../src/markdown/markdown-document-search.js'
    );
    const markdown = [
        '<!-- mktero-section: reporting-summary -->',
        '',
        'UniqueSectionPhrase appears here.',
        '',
        '<!-- /mktero-section -->',
    ].join('\n');
    const { dom, document, editor } = createDirectiveEditor(markdown);
    const result = searchMarkdownDocument(markdown, 'UniqueSectionPhrase');

    assert.equal(document.body.textContent.includes('UniqueSectionPhrase'), false);
    editor.setDocumentSearchHighlights({
        matches: result.matches,
        activeIndex: 0,
    });
    editor.scrollToOffset(result.matches[0].from);
    assert.equal(
        document.querySelector('.mktero-section-toggle').getAttribute('aria-expanded'),
        'true'
    );
    assert.equal(document.body.textContent.includes('UniqueSectionPhrase'), true);
    assert.equal(document.body.textContent.includes('mktero-section'), false);

    editor.destroy();
    dom.window.close();
});

function createFootnoteEditor(markdown, options = {}) {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        ...options,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    forceParsing(view, view.state.doc.length, 1000);
    return { dom, document, editor, view, window: dom.window };
}

function footnoteDocument(body, note = '$^{1}$ The source of the claim.') {
    return [
        body,
        '',
        '<!-- mktero-note: footnote -->',
        `> ${note}`,
    ].join('\n');
}

function dispatchMouse(element, window, type) {
    element.dispatchEvent(new window.MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
    }));
}

function dispatchKey(element, window, key) {
    element.dispatchEvent(new window.KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key,
    }));
}

function spyEditorScroll(view) {
    const positions = [];
    view.lineBlockAt = position => {
        positions.push(position);
        return { top: 720 };
    };
    view.requestMeasure = request => {
        if (request?.read) request.write?.(request.read(view), view);
    };
    return positions;
}

test('renders a footnote citation as a link and not as math or a reference', () => {
    const markdown = footnoteDocument(
        'A claim that needs a source $^{1}$ and more text.'
    );
    const { dom, document, editor } = createFootnoteEditor(markdown);
    const reference = document.querySelector('.cm-mktero-footnote-ref');
    const back = document.querySelector('.cm-mktero-footnote-back');

    assert.equal(reference?.textContent, '1');
    assert.equal(reference?.getAttribute('role'), 'link');
    assert.equal(reference?.getAttribute('tabindex'), '0');
    assert.equal(reference?.getAttribute('aria-label'), 'Go to footnote 1');
    assert.equal(reference?.classList.contains('cm-mktero-citation'), false);
    assert.equal(reference?.classList.contains('cm-mktero-citation-superscript'), true);
    assert.equal(back?.textContent, '1');
    assert.equal(back?.getAttribute('role'), 'link');
    assert.equal(back?.getAttribute('tabindex'), '0');
    assert.equal(back?.getAttribute('aria-label'), 'Back to the text of footnote 1');
    assert.equal(back?.classList.contains('cm-mktero-citation'), false);
    assert.equal(back?.classList.contains('cm-mktero-citation-superscript'), true);
    assert.equal(back?.closest('.cm-mktero-math'), null);
    assert.equal(document.querySelector('.cm-mktero-math'), null);
    assert.doesNotMatch(
        document.querySelector('.cm-content')?.textContent || '',
        /\$|\^|\{|\}/
    );
    assert.equal(document.body.textContent.includes('mktero-note'), false);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('jumps to a footnote from a click or the keyboard and can go back', () => {
    const markdown = footnoteDocument(
        'A claim that needs a source $^{1}$ and more text.'
    );
    const quoteOffset = markdown.indexOf('> $^{1}$');
    const backAvailable = [];
    const { dom, document, editor, view, window } = createFootnoteEditor(markdown, {
        onNavigationBackChange: available => backAvailable.push(available),
    });
    const positions = spyEditorScroll(view);
    view.scrollDOM.scrollTop = 96;
    const reference = document.querySelector('.cm-mktero-footnote-ref');

    dispatchMouse(reference, window, 'click');

    assert.ok(positions.includes(quoteOffset));
    assert.equal(view.scrollDOM.scrollTop, 720);
    assert.ok(document.querySelector('.cm-line.cm-mktero-note .cm-mktero-selection-flash'));
    assert.deepEqual(backAvailable, [true]);
    assert.equal(editor.goNavigationBack(), true);
    assert.equal(view.scrollDOM.scrollTop, 96);

    reference.focus();
    dispatchKey(reference, window, 'Enter');
    assert.equal(view.scrollDOM.scrollTop, 720);
    assert.equal(backAvailable.at(-1), true);
    assert.equal(editor.goNavigationBack(), true);
    assert.equal(view.scrollDOM.scrollTop, 96);

    reference.focus();
    dispatchKey(reference, window, ' ');
    assert.equal(view.scrollDOM.scrollTop, 720);
    assert.equal(editor.goNavigationBack(), true);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('a footnote back link returns to the citing mark', () => {
    const markdown = footnoteDocument(
        'A claim that needs a source $^{1}$ and more text.'
    );
    const citingOffset = markdown.indexOf('$^{1}$');
    const { dom, document, editor, view, window } = createFootnoteEditor(markdown);
    const positions = spyEditorScroll(view);
    view.scrollDOM.scrollTop = 400;
    const back = document.querySelector('.cm-mktero-footnote-back');

    dispatchMouse(back, window, 'click');

    assert.ok(positions.includes(citingOffset));
    assert.equal(view.scrollDOM.scrollTop, 720);
    assert.ok(document.querySelector('.cm-mktero-footnote-ref')
        ?.closest('.cm-line')
        ?.querySelector('.cm-mktero-selection-flash'));
    assert.equal(editor.goNavigationBack(), true);
    assert.equal(view.scrollDOM.scrollTop, 400);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('a footnote mark written as a TeX command links both ways as its symbol', () => {
    const markdown = footnoteDocument(
        'The Sharpe Ratio $^{†}$ measures return.',
        '$^{\\dagger}$ Calculated over the full period.'
    );
    const citingOffset = markdown.indexOf('$^{†}$');
    const { dom, document, editor, view, window } = createFootnoteEditor(markdown);
    const positions = spyEditorScroll(view);
    const back = document.querySelector('.cm-mktero-footnote-back');
    assert.equal(back?.textContent, '†');
    assert.equal(back.getAttribute('role'), 'link');
    assert.equal(back.closest('.cm-mktero-note')?.textContent, '† Calculated over the full period.');
    assert.equal(document.querySelector('.cm-mktero-footnote-ref')?.textContent, '†');
    dispatchMouse(back, window, 'click');
    assert.ok(positions.includes(citingOffset));
    assert.equal(editor.getMarkdown(), markdown);
    editor.destroy();
    dom.window.close();
});

test('expands a collapsed section when a footnote jump lands inside it', () => {
    const markdown = [
        '<!-- mktero-section: article-info -->',
        '',
        'Author $^{1}$ is listed here.',
        '',
        '<!-- mktero-note: footnote -->',
        '> $^{1}$ Corresponding author.',
        '',
        '<!-- /mktero-section -->',
    ].join('\n');
    const quoteOffset = markdown.indexOf('> $^{1}$');
    const { dom, document, editor, view, window } = createFootnoteEditor(markdown);
    const button = document.querySelector('.mktero-section-toggle');
    const positions = spyEditorScroll(view);
    view.scrollDOM.scrollTop = 48;

    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(document.body.textContent.includes('Corresponding author'), false);
    assert.equal(document.querySelector('.cm-mktero-footnote-ref'), null);

    button.click();
    const reference = document.querySelector('.cm-mktero-footnote-ref');
    assert.equal(reference?.textContent, '1');
    const standIn = reference.cloneNode(true);
    button.click();
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(document.body.textContent.includes('Corresponding author'), false);

    // Collapsing removes the in-content control. Replay the same activation
    // from a copy that still carries the note index.
    view.contentDOM.append(standIn);
    dispatchMouse(standIn, window, 'click');

    assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.equal(document.body.textContent.includes('Corresponding author'), true);
    assert.ok(positions.includes(quoteOffset));
    assert.equal(editor.goNavigationBack(), true);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('an unpaired footnote note is not a link', () => {
    const markdown = footnoteDocument(
        'No citing mark in this paragraph.',
        '$^{1}$ An unpaired note.'
    );
    const { dom, document, editor } = createFootnoteEditor(markdown);

    assert.equal(document.querySelector('.cm-mktero-footnote-ref'), null);
    assert.equal(document.querySelector('.cm-mktero-footnote-back'), null);
    assert.equal(document.body.textContent.includes('mktero-note'), false);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('a footnote mark is not also decorated as a reference citation', () => {
    const markdown = [
        '# Paper',
        '',
        'A claim $^{1}$ and a reference [2].',
        '',
        '<!-- mktero-note: footnote -->',
        '> $^{1}$ The source.',
        '',
        '## References',
        '',
        '[1] Alpha A. First paper. 2020.',
        '[2] Beta B. Second paper. 2021.',
    ].join('\n');
    const { dom, document, editor, window } = createFootnoteEditor(markdown);
    const reference = document.querySelector('.cm-mktero-footnote-ref');
    const back = document.querySelector('.cm-mktero-footnote-back');
    const citations = [...document.querySelectorAll('.cm-mktero-citation')];

    assert.equal(reference?.textContent, '1');
    assert.equal(reference?.classList.contains('cm-mktero-citation'), false);
    assert.equal(back?.textContent, '1');
    assert.equal(back?.classList.contains('cm-mktero-citation'), false);
    assert.equal(back?.closest('.cm-mktero-math'), null);
    assert.deepEqual(citations.map(citation => citation.textContent), ['2']);

    hoverReference(window, citations[0]);
    assert.match(
        document.querySelector('.mktero-citation-popup')?.textContent || '',
        /Beta B\. Second paper\. 2021\./
    );
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

test('editing a paragraph hides its footnote link and does not break the note', () => {
    const markdown = footnoteDocument(
        'A claim that needs a source $^{1}$ and more text.'
    );
    const paragraphEnd = markdown.indexOf('\n');
    const { dom, document, editor, view, window } = createFootnoteEditor(markdown, {
        isDoubleClickCorrectionEnabled: () => true,
        onCommitCorrection: async () => {},
    });
    editor.setCorrectionState({
        enabled: false,
        blocks: [{
            id: 'paragraph-1',
            type: 'paragraph',
            from: 0,
            to: paragraphEnd,
            markdown: markdown.slice(0, paragraphEnd),
        }],
        correctedBlockIDs: [],
    });
    const content = document.querySelector('.cm-content');
    const reference = document.querySelector('.cm-mktero-footnote-ref');

    dispatchMouse(reference, window, 'dblclick');
    assert.equal(content.getAttribute('contenteditable'), 'false');
    assert.equal(reference.isConnected, true);

    view.posAtCoords = () => 8;
    dispatchMouse(content, window, 'dblclick');
    assert.equal(content.getAttribute('contenteditable'), 'true');
    assert.equal(document.querySelector('.cm-mktero-footnote-ref'), null);
    assert.match(content.textContent, /\$\^\{1\}/);
    assert.equal(
        document.querySelector('.cm-mktero-footnote-back')?.textContent,
        '1'
    );
    assert.equal(editor.getMarkdown(), markdown);

    dispatchKey(content, window, 'Escape');
    assert.equal(content.getAttribute('contenteditable'), 'false');
    assert.equal(document.querySelector('.cm-mktero-footnote-ref')?.textContent, '1');
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

function createCaptionSelectionEditor(markdown) {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', { pretendToBeVisual: true });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        resolveImageURL: () => 'blob:mktero-caption-selection',
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    // A point in the rendered caption: the occurrence of `needle` (visible
    // text only), at its start or end.
    const point = (caption, needle, { end = false, occurrence = 0 } = {}) => {
        const walker = document.createTreeWalker(caption, dom.window.NodeFilter.SHOW_TEXT);
        let seen = 0;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (node.parentElement.closest('annotation')) continue;
            let index = node.textContent.indexOf(needle);
            while (index >= 0) {
                if (seen++ === occurrence) return [node, end ? index + needle.length : index];
                index = node.textContent.indexOf(needle, index + 1);
            }
        }
        throw new Error(`No ${needle} in the caption`);
    };
    const select = (caption, from, to) => {
        const range = document.createRange();
        if (!from) range.selectNodeContents(caption);
        else {
            range.setStart(...point(caption, from.text, from));
            range.setEnd(...point(caption, to.text, { ...to, end: true }));
        }
        document.getSelection().removeAllRanges();
        document.getSelection().addRange(range);
        return selectedMarkdownAnnotation(view, []);
    };
    const close = () => {
        editor.destroy();
        dom.window.close();
    };
    return { document, editor, view, select, close };
}

const B_EPSILON_CAPTION = 'Figure 1: A $B^{\\varepsilon}$ -tree. Each node is roughly of size B, and $\\varepsilon$ controls '
    + 'how much of an internal node\'s space is used for pivots ( $B^{\\varepsilon}$ ). As in a B-tree, items are '
    + 'stored in leaves, and the height of the tree is logarithmic (here $B^{\\varepsilon}$ ).';

test('maps a selection across formulas in a figure caption to its source', () => {
    const markdown = `Before.\n\n![${B_EPSILON_CAPTION}](images/figure.png)\n\nAfter.`;
    const { document, view, select, close } = createCaptionSelectionEditor(markdown);
    const caption = document.querySelector('.mktero-figure figcaption');
    const sourceOf = selection => selection.ranges.map(range => view.state.sliceDoc(range.from, range.to)).join('');

    const whole = select(caption);
    assert.equal(sourceOf(whole), B_EPSILON_CAPTION);

    // From the start of the description, across the first formula.
    const fromStart = select(caption, { text: 'A' }, { text: 'internal' });
    assert.equal(sourceOf(fromStart), 'A $B^{\\varepsilon}$ -tree. Each node is roughly of size B, and '
        + '$\\varepsilon$ controls how much of an internal');
    // From the label.
    const fromLabel = select(caption, { text: 'Figure' }, { text: 'Each' });
    assert.equal(sourceOf(fromLabel), 'Figure 1: A $B^{\\varepsilon}$ -tree. Each');
    // A short word the caption repeats maps to the occurrence selected.
    const second = select(caption, { text: 'B-tree', occurrence: 0 }, { text: 'B-tree', occurrence: 0 });
    assert.equal(sourceOf(second), 'B-tree');
    assert.equal(second.ranges[0].from, markdown.indexOf('B-tree'));
    const node = select(caption, { text: 'node', occurrence: 1 }, { text: 'node', occurrence: 1 });
    assert.equal(node.ranges[0].from, markdown.indexOf('node', markdown.indexOf('node') + 1));
    close();
});

test('maps a caption with escaped TeX and a caption line by position', () => {
    // EvoBrain: the image description escapes the backslash of \ldots.
    const evobrain = '![Fig. 2. The backbone is progressively adapted from $M_{0}$ to $M_{1},\\\\ldots,M_{N}$ , '
        + 'while task heads are attached.](images/evobrain.jpg)';
    let editor = createCaptionSelectionEditor(evobrain);
    let caption = editor.document.querySelector('.mktero-figure figcaption');
    const evo = editor.select(caption, { text: 'adapted' }, { text: 'while' });
    assert.equal(editor.view.state.sliceDoc(evo.ranges[0].from, evo.ranges.at(-1).to),
        'adapted from $M_{0}$ to $M_{1},\\\\ldots,M_{N}$ , while');
    editor.close();

    // A caption line below its image (BrainBench-style Figure 4 with math).
    const captionLine = 'Figure 4. Accuracy of every model when $k = 3$ and when $k = 5$ on each task.';
    const markdown = `![](images/figure-4.png)\n${captionLine}`;
    editor = createCaptionSelectionEditor(markdown);
    caption = editor.document.querySelector('figcaption');
    assert.ok(caption, 'the caption line is rendered as the figure caption');
    const line = editor.select(caption, { text: 'Accuracy' }, { text: 'task.' });
    assert.equal(editor.view.state.sliceDoc(line.ranges[0].from, line.ranges.at(-1).to),
        'Accuracy of every model when $k = 3$ and when $k = 5$ on each task.');
    editor.close();
});

test('maps a caption to the source it was rendered from when a block has several', () => {
    // The image description is a table caption; the figure caption shown is
    // the line below the image.
    const tableCaption = 'Table 2. Histogram of BMI with $n = 40$.';
    const figureCaption = 'Figure 1. Histogram of BMI with $n = 40$ classification.';
    const markdown = [
        '<table><tr><td>Category</td><td>BMI</td></tr></table>',
        '',
        `![${tableCaption}](images/histogram.jpg)`,
        figureCaption,
    ].join('\n');
    let editor = createCaptionSelectionEditor(markdown);
    let caption = editor.document.querySelector('.mktero-figure figcaption');
    assert.equal(caption.textContent.startsWith('Figure 1.'), true);
    const selected = editor.select(caption, { text: 'Histogram' }, { text: 'classification.' });
    assert.equal(selected.ranges[0].from, markdown.indexOf('Histogram', markdown.indexOf('Figure 1.')));
    assert.equal(editor.view.state.sliceDoc(selected.ranges[0].from, selected.ranges.at(-1).to),
        'Histogram of BMI with $n = 40$ classification.');
    editor.close();

    // Panels without descriptions share the caption line that follows them.
    const shared = '![](images/a.png)\n![](images/b.png)\n\nFigure 5. Two panels sharing one caption with $w$.';
    editor = createCaptionSelectionEditor(shared);
    caption = editor.document.querySelector('figcaption');
    const sharedSelection = editor.select(caption, { text: 'Two' }, { text: 'caption' });
    assert.equal(editor.view.state.sliceDoc(sharedSelection.ranges[0].from, sharedSelection.ranges.at(-1).to),
        'Two panels sharing one caption');
    editor.close();
});

test('opens the selection actions for a caption selection that crosses a formula', () => {
    const markdown = `![${B_EPSILON_CAPTION}](images/figure.png)`;
    const { document, select, close } = createCaptionSelectionEditor(markdown);
    const caption = document.querySelector('.mktero-figure figcaption');
    assert.ok(select(caption, { text: 'A' }, { text: 'internal' }));
    caption.dispatchEvent(new document.defaultView.MouseEvent('mouseup', { bubbles: true, button: 0 }));
    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));
    close();
});

function selectEditorText(dom, document, startText, endText = startText) {
    const content = document.querySelector('.cm-content');
    const start = textNodeContaining(content, startText);
    const end = textNodeContaining(content, endText);
    const range = document.createRange();
    range.setStart(start, start.textContent.indexOf(startText));
    range.setEnd(
        end,
        end.textContent.indexOf(endText) + endText.length
    );
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
    end.parentElement.dispatchEvent(new dom.window.MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
    }));
}

function settle() {
    return new Promise(resolve => setImmediate(resolve));
}

// The reading path reads a selection once per animation frame, so a mark
// driven by a selection is visible after one, not after a microtask.
function settleFrame(window) {
    return new Promise(resolve => window.requestAnimationFrame(() => resolve()));
}

const scoreVariable = String.raw`s_t^{\mathrm{min}}`;
const scoreEquation = String.raw`\mathrm{NS}_t^a = \frac{\phi_t(s_t^a)-\phi_t(s_t^{\mathrm{min}})}{\phi_t(s_t^{\mathrm{sota}})-\phi_t(s_t^{\mathrm{min}})},\tag{1}`;
const scorePassage = ['The score is defined by', '$$\n' + scoreEquation + '\n$$',
    'where $s _ {t} ^ {\\mathrm {min}}$ is the worst score.'].join('\n\n');
const scoreBlocks = collectMarkdownTranslationBlocks(scorePassage).filter(block => block.translatable);
const scoreTranslations = ['评分定义为', '其中 ' + scoreBlocks[1].protectedFragments[0].placeholder + ' 是最低分。'];

test('typesets a selected passage in the translation popup and copies the provider text', async t => {
    const dom = new JSDOM('<main></main>', { pretendToBeVisual: true });
    const { document } = dom.window;
    const requests = [];
    const copies = [];
    const response = '归一化分数\n\n$$\n' + scoreEquation + '\n$$\n\n其中 ' + scoreVariable + ' 是最低分。';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('main'),
        initialMarkdown: scorePassage,
        translateSelection: text => { requests.push(text); return response; },
        copySelectionTranslation: text => copies.push(text),
    });
    t.after(() => { editor.destroy(); dom.window.close(); });
    selectEditorText(dom, document, 'The score', 'worst score.');
    document.querySelector('[data-action="translate-selection"]').click();
    await settle();
    const result = document.querySelector('.mktero-selection-translation-result');
    assert.ok(result.querySelector('math mfrac'), 'the display equation is a fraction');
    assert.ok(result.querySelector('.math-inline msubsup'), 'a source formula returned without delimiters still typesets');
    assert.equal(result.querySelector('.math-display-equation-number').textContent, '(1)');
    assert.equal(requests[0], scorePassage);
    document.querySelector('[data-action="copy-selection-translation"]').click();
    assert.deepEqual(copies, [response]);
});

test('keeps the displayed formula in an HTML table cell when translating its text', async t => {
    const dom = new JSDOM('<main></main>', { pretendToBeVisual: true });
    const { document } = dom.window;
    const requests = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('main'),
        initialMarkdown: '<table><tr><td>First $s_t$ result</td><td>Private adjacent cell</td></tr></table>',
        translateSelection: text => { requests.push(text); return '结果 s_t'; },
    });
    t.after(() => { editor.destroy(); dom.window.close(); });
    selectEditorText(dom, document, 'First ', ' result');
    document.querySelector('[data-action="translate-selection"]').click();
    await settle();
    assert.deepEqual(requests, ['First $s_t$ result']);
    assert.ok(document.querySelector('.mktero-selection-translation-result msub'));
});

test('a selection inside a protected display equation shows that equation in Translation', async t => {
    const { dom, document } = openTranslationSelectionEditor(t, scorePassage, scoreTranslations, 'translated',
        { translateOriginalBlockText: undefined });
    const symbol = document.querySelector('.cm-mktero-math-display math mi').firstChild;
    const range = document.createRange();
    range.selectNodeContents(symbol);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
    document.dispatchEvent(new dom.window.Event('selectionchange'));
    await settleFrame(dom.window);
    const popup = translationResult(document);
    assert.ok(popup.querySelector('mfrac'));
    assert.equal(popup.querySelectorAll('math').length, 1);
});

for (const view of ['translated', 'compare']) {
    test('typesets inline and intervening display math in the ' + view + ' original popup', async t => {
        const { dom, document } = openTranslationSelectionEditor(t, scorePassage, scoreTranslations, view, {
            translateOriginalBlockText: undefined,
        });
        selectEditorText(dom, document, '评分定义', '最低分。');
        await settleFrame(dom.window);
        const result = translationResult(document);
        assert.ok(result.querySelector('.math-inline msubsup'), 'the original inline formula keeps both scripts');
        assert.ok(result.querySelector('.math-display mfrac'), 'the selected unchanged equation appears between the paragraphs');
        assert.equal(result.querySelector('.math-display-equation-number').textContent, '(1)');
        assert.equal(result.querySelectorAll('math').length, 2);
        assert.match(result.querySelector('.mktero-translation-source-scroll').textContent, /defined by[\s\S]+where /u);
    });
}

test('keeps an open selection popup when an annotation refresh keeps the Markdown', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'First passage here.\n\nSecond passage here.';
    let cancellations = 0;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        createMarkdownAnnotation: async annotation => annotation,
        translateSelection: () => new Promise(() => {}),
        cancelSelectionTranslation: () => {
            cancellations += 1;
        },
    });
    selectEditorText(dom, document, 'Second passage here.');
    const actions = document.querySelector('.mktero-markdown-selection-actions');
    assert.ok(actions);
    actions.querySelector('[data-action="translate-selection"]').click();

    // The previous highlight's sync republishes the same text.
    editor.setDocument({
        markdown,
        annotationOverlay: refreshedAnnotationOverlay(),
    });

    assert.equal(
        document.querySelector('.mktero-markdown-selection-actions'),
        actions
    );
    assert.equal(actions.isConnected, true);
    assert.equal(cancellations, 0);

    // A different document still closes it.
    editor.setDocument({ markdown: `${markdown}\n\nThird.` });
    assert.equal(actions.isConnected, false);
    assert.equal(cancellations, 1);

    editor.destroy();
    dom.window.close();
});

test('keeps saved actions anchored to the activated fragment when recoloring a multi-range annotation', async t => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', { pretendToBeVisual: true });
    const { document } = dom.window;
    const markdown = 'First part. Gap. Later part.';
    const annotation = {
        id: 'LINE0001', text: 'First part. Later part.', type: 'underline', color: '#ffd400',
        ranges: [{ from: 0, to: 11 }, { from: markdown.indexOf('Later'), to: markdown.length }],
    };
    const render = color => editor.setDocument({
        markdown, annotationOverlay: { matched: [{ ...annotation, color }], unmatched: [] },
    });
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        changeAnnotationColor: async (_id, color) => render(color),
    });
    t.after(() => { editor.destroy(); dom.window.close(); });
    const marks = () => [...document.querySelectorAll('.cm-mktero-pdf-annotation')];
    render('#ffd400');
    const [first, later] = marks();
    assert.equal(later.textContent, 'Later part.');
    later.click();
    const dialog = document.querySelector('.mktero-annotation-popup');
    assert.equal(later.getAttribute('aria-describedby'), dialog.id);
    dialog.querySelector('[data-color="#2ea8e5"]').click();
    await settle();

    const [recoloredFirst, recoloredLater] = marks();
    assert.equal(first.isConnected, false);
    assert.equal(later.isConnected, false);
    assert.equal(recoloredFirst.getAttribute('aria-describedby'), null);
    assert.equal(recoloredLater.getAttribute('aria-describedby'), dialog.id);
    assert.equal(document.querySelector('.mktero-annotation-popup'), dialog);
});

test('keeps newer annotation actions open when an earlier recolor refreshes the reader', async t => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div><button id="first"></button><button id="second"></button>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Important result.';
    const first = refreshedAnnotationOverlay().matched[0];
    const second = { ...first, id: 'LINE0002', type: 'underline' };
    let finishRecolor;
    const pending = new Promise(resolve => { finishRecolor = resolve; });
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        async changeAnnotationColor(annotationID, color) {
            assert.equal(annotationID, first.id);
            await pending;
            editor.setDocument({ markdown, annotationOverlay: {
                matched: [{ ...first, color }, { ...second }], unmatched: [],
            } });
        },
    });
    t.after(() => { editor.destroy(); dom.window.close(); });
    editor.setDocument({ markdown, annotationOverlay: { matched: [first, second], unmatched: [] } });
    editor.openAnnotationActions({ anchor: document.querySelector('#first'), annotation: first });
    document.querySelector('[data-color="#ff6666"]').click();
    editor.openAnnotationActions({ anchor: document.querySelector('#second'), annotation: second });
    const actions = document.querySelector('.mktero-annotation-popup');
    assert.ok(actions);

    finishRecolor();
    await settle();
    assert.equal(document.querySelector('.mktero-annotation-popup'), actions);
    assert.equal(actions.querySelector('[aria-pressed="true"]').dataset.color, second.color);

    editor.setDocument({ markdown, annotationOverlay: { matched: [first], unmatched: [] } });
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);
});

test('reports a highlight failure when its selection popup already closed', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Highlight this passage.';
    let rejectCreate;
    const reported = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        createMarkdownAnnotation: () => new Promise((_resolve, reject) => {
            rejectCreate = reject;
        }),
        onAnnotationActionError: (messageKey, error) => {
            reported.push({ messageKey, error });
        },
    });
    selectEditorText(dom, document, 'Highlight this passage.');
    document.querySelector('[data-action="annotation-type-highlight"]').click();
    editor.setDocument({ markdown: `${markdown} Replaced.` });
    assert.equal(document.querySelector('.mktero-annotation-popup'), null);

    const failure = new Error('Markdown annotations require original text');
    rejectCreate(failure);
    await settle();

    assert.deepEqual(reported, [{
        messageKey: 'annotation.createFailed',
        error: failure,
    }]);

    editor.destroy();
    dom.window.close();
});

test('does not clear a selection started while an earlier highlight was saving', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const frames = [];
    dom.window.requestAnimationFrame = callback => {
        frames.push(callback);
        return frames.length;
    };
    const markdown = 'First passage here.\n\nSecond passage here.';
    let resolveCreate;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        createMarkdownAnnotation: annotation => new Promise(resolve => {
            resolveCreate = () => resolve(annotation);
        }),
    });
    selectEditorText(dom, document, 'First passage here.');
    document.querySelector('[data-action="annotation-type-highlight"]').click();

    // The reader starts the next selection while the first one saves.
    document.querySelector('#editor').dispatchEvent(
        new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0 })
    );
    selectEditorText(dom, document, 'Second passage here.');
    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));

    resolveCreate();
    await settle();
    for (const frame of frames.splice(0)) frame();

    assert.equal(document.getSelection().toString(), 'Second passage here.');
    assert.ok(document.querySelector('.mktero-markdown-selection-actions'));

    editor.destroy();
    dom.window.close();
});

test('passes the selection text quote to a new highlight', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Before context. Target phrase. After context.';
    const created = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        createMarkdownAnnotation: async annotation => {
            created.push(annotation);
            return annotation;
        },
    });
    selectEditorText(dom, document, 'Target phrase.');
    document.querySelector('[data-action="annotation-type-highlight"]').click();
    await settle();

    assert.equal(created.length, 1);
    assert.equal(created[0].text, 'Target phrase.');
    assert.equal(created[0].textQuote.prefix, 'Before context. ');
    assert.equal(created[0].textQuote.suffix, ' After context.');

    editor.destroy();
    dom.window.close();
});

function createComparisonEditor(dom, options = {}) {
    const { document } = dom.window;
    const sourceA = 'Alpha source sentence.';
    const translatedA = 'Alpha translated sentence.';
    const sourceB = 'Beta source sentence.';
    const translatedB = 'Beta translated sentence.';
    const markdown = [sourceA, translatedA, sourceB, translatedB].join('\n\n');
    const sourceAFrom = 0;
    const translatedAFrom = markdown.indexOf(translatedA);
    const sourceBFrom = markdown.indexOf(sourceB);
    const translatedBFrom = markdown.indexOf(translatedB);
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        ...options,
    });
    editor.setDocument({
        markdown,
        sourceActionRanges: [
            { from: sourceAFrom, to: sourceAFrom + sourceA.length },
            { from: sourceBFrom, to: sourceBFrom + sourceB.length },
        ],
        translationPairs: [{
            id: 'translation-0',
            sourceFrom: sourceAFrom,
            sourceTo: sourceAFrom + sourceA.length,
            translatedFrom: translatedAFrom,
            translatedTo: translatedAFrom + translatedA.length,
        }, {
            id: 'translation-1',
            sourceFrom: sourceBFrom,
            sourceTo: sourceBFrom + sourceB.length,
            translatedFrom: translatedBFrom,
            translatedTo: translatedBFrom + translatedB.length,
        }],
    });
    return {
        editor,
        markdown,
        sourceA,
        sourceB,
        translatedA,
        sourceAFrom,
        sourceBFrom,
    };
}

test('annotates only the source text of a drag across a translated paragraph', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const created = [];
    const {
        editor,
        sourceA,
        sourceB,
        sourceAFrom,
        sourceBFrom,
    } = createComparisonEditor(dom, {
        createMarkdownAnnotation: async (annotation, selectionContext) => {
            created.push({ annotation, selectionContext });
            return annotation;
        },
    });

    selectEditorText(dom, document, 'source sentence', sourceB);
    const actions = document.querySelector('.mktero-markdown-selection-actions');
    assert.ok(actions, 'the popup opens on the remaining source text');
    actions.querySelector('[data-action="annotation-type-highlight"]').click();
    await settle();

    assert.equal(created.length, 1);
    const { annotation, selectionContext } = created[0];
    const startOffset = sourceA.indexOf('source sentence');
    assert.deepEqual(annotation.ranges, [
        { from: sourceAFrom + startOffset, to: sourceAFrom + sourceA.length },
        { from: sourceBFrom, to: sourceBFrom + sourceB.length },
    ]);
    // How separated segments are joined belongs to the visible-text index.
    assert.equal(
        annotation.text.replace(/\s+/gu, ''),
        `${sourceA.slice(startOffset)}${sourceB}`.replace(/\s+/gu, '')
    );
    assert.doesNotMatch(annotation.text, /translated/);
    assert.doesNotMatch(annotation.textQuote?.suffix || '', /translated/);
    assert.deepEqual(selectionContext, { side: 'source' });

    editor.destroy();
    dom.window.close();
});

test('explains that a translated-only comparison selection has no actions', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const { editor, translatedA } = createComparisonEditor(dom, {
        createMarkdownAnnotation: async () => assert.fail('must not create'),
    });

    selectEditorText(dom, document, translatedA);

    assert.equal(
        document.querySelector('.mktero-markdown-selection-actions'),
        null
    );
    assert.equal(
        document.querySelector('.mktero-annotation-selection-hint')?.textContent,
        'Annotations and translation need original text.'
    );

    editor.destroy();
    dom.window.close();
});

test('keeps the selection popup through the scroll restore after a same-text refresh', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'First passage here.\n\nSecond passage here.';
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        createMarkdownAnnotation: async annotation => annotation,
    });
    selectEditorText(dom, document, 'Second passage here.');
    const actions = document.querySelector('.mktero-markdown-selection-actions');
    assert.ok(actions);

    editor.setDocument({
        markdown,
        annotationOverlay: refreshedAnnotationOverlay(),
    });
    // CodeMirror restores its scroll anchor after the refresh.
    document.querySelector('.cm-scroller').dispatchEvent(
        new dom.window.Event('scroll', { bubbles: false })
    );
    assert.equal(actions.isConnected, true);

    // The reader turning the wheel still dismisses it.
    document.querySelector('.cm-scroller').dispatchEvent(
        new dom.window.WheelEvent('wheel', { bubbles: true })
    );
    assert.equal(actions.isConnected, false);

    editor.destroy();
    dom.window.close();
});

test('closes the translated-only comparison hint with Escape', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const { editor, translatedA } = createComparisonEditor(dom, {
        createMarkdownAnnotation: async () => assert.fail('must not create'),
    });
    selectEditorText(dom, document, translatedA);
    assert.ok(document.querySelector('.mktero-annotation-selection-hint'));

    const escape = new dom.window.KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Escape',
    });
    document.dispatchEvent(escape);

    assert.equal(escape.defaultPrevented, true);
    assert.equal(
        document.querySelector('.mktero-annotation-selection-hint'),
        null
    );

    editor.destroy();
    dom.window.close();
});

// Dream-RSI: the `_` of two formulas pair as emphasis in the Markdown parser.
test('does not italicise prose between formulas whose subscripts pair as emphasis', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = 'Batch $A(\\mathcal{T}_{t}^{k}; W)$ and each node $v \\in C_{t}^{k}$ is *assigned*.';
    const editor = createInlineMarkdownEditor({
        document,
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
    });
    const inlineMath = [...document.querySelectorAll('.cm-mktero-math')];
    const emphasis = [...document.querySelectorAll('.cm-mktero-emphasis')];

    assert.deepEqual(
        inlineMath.map(widget => widget.querySelector('annotation').textContent),
        ['A(\\mathcal{T}_{t}^{k}; W)', 'v \\in C_{t}^{k}']
    );
    assert.deepEqual(emphasis.map(element => element.textContent), ['assigned']);
    assert.equal(editor.getMarkdown(), markdown);

    editor.destroy();
    dom.window.close();
});

function projectedUnit(pair, id = 'single-unit', {
    sourceRanges = [{ from: pair.sourceFrom, to: pair.sourceTo }],
    translatedOffset = 0,
    translatedLength = pair.translatedTo - pair.translatedFrom,
} = {}) {
    const comparisonShift = pair.comparisonSourceFrom - pair.sourceFrom;
    return {
        id,
        sourceRanges,
        comparisonSourceRanges: sourceRanges.map(({ from, to }) => ({
            from: from + comparisonShift,
            to: to + comparisonShift,
        })),
        translatedFrom: pair.translatedFrom + translatedOffset,
        translatedTo: pair.translatedFrom + translatedOffset + translatedLength,
        comparisonTranslationFrom: pair.comparisonTranslationFrom + translatedOffset,
        comparisonTranslationTo: pair.comparisonTranslationFrom + translatedOffset + translatedLength,
    };
}

function alignedPairFixture({ source, translated, compare }) {
    const range = {
        sourceFrom: 0, sourceTo: source.length, comparisonSourceFrom: 0,
        translatedFrom: 0, translatedTo: translated.length,
        comparisonTranslationFrom: source.length + 2,
    };
    return {
        id: 'translation-0', sourceFrom: 0, sourceTo: source.length,
        translatedFrom: compare ? range.comparisonTranslationFrom : 0,
        translatedTo: (compare ? range.comparisonTranslationFrom : 0) + translated.length,
        alignmentUnits: [projectedUnit(range)],
    };
}

function withFixtureAlignment(ranges, project = range => [projectedUnit(range)]) {
    return ranges.map((range, index) => ({ ...range, alignmentUnits: project(range, index) }));
}

function lastFixtureSentence(range) {
    const sourceFrom = range.sourceTo - 'Original second sentence.'.length;
    const translatedLength = '第二句译文。'.length;
    return [projectedUnit(range, 'second', {
        sourceRanges: [{ from: sourceFrom, to: range.sourceTo }],
        translatedOffset: range.translatedTo - range.translatedFrom - translatedLength,
        translatedLength,
    })];
}

test('marks only the original block of a translated selection', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const source = 'Original paragraph.';
    const translated = '\u8bd1\u6587\u6bb5\u843d\u3002';
    const markdown = `${source}\n\n${translated}`;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    const documentOptions = {
        markdown,
        sourceMarkdown: source,
        translationView: 'compare',
        sourceActionRanges: [{ from: 0, to: source.length }],
        translationPairs: [alignedPairFixture({ source, translated, compare: true })],
    };
    editor.setDocument(documentOptions);

    selectEditorText(dom, document, '\u8bd1\u6587\u6bb5\u843d');
    await settleFrame(dom.window);
    await settle();

    const sourceLine = document.querySelector(
        '.cm-mktero-translation-pair-source'
    );
    const translatedLine = document.querySelector(
        '.cm-mktero-translation-pair-translated'
    );
    assert.equal(
        sourceLine.classList.contains('is-translation-pair-selected'),
        true
    );
    assert.equal(
        translatedLine.classList.contains('is-translation-pair-selected'),
        false
    );
    assert.ok(document.querySelector('.mktero-translation-source-popup'));
    assert.equal(document.querySelector('.mktero-translation-source-text').textContent, source);

    document.getSelection().removeAllRanges();
    document.dispatchEvent(new dom.window.Event('selectionchange'));
    await settle();

    await settleFrame(dom.window);
    assert.equal(
        document.querySelector(
            '.cm-mktero-translation-pair-source.is-translation-pair-selected'
        ),
        null,
        'clearing the selection clears the mark'
    );

    editor.destroy();
    dom.window.close();
});

test('shows the original block text when a translated selection has no original on screen', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const source = 'Original paragraph here.';
    const translated = '\u8fd9\u91cc\u662f\u8bd1\u6587\u3002';
    const markdown = translated;
    const asked = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        translateOriginalBlockText: blockID => {
            asked.push(blockID);
            return source;
        },
    });
    editor.setDocument({
        markdown,
        sourceMarkdown: source,
        translationView: 'translated',
        sourceActionRanges: [],
        translationPairs: [alignedPairFixture({ source, translated })],
    });

    selectEditorText(dom, document, '\u8fd9\u91cc');
    await settleFrame(dom.window);
    await settle();

    assert.deepEqual(asked, ['translation-0']);
    translationResult(document);
    const text = document.querySelector('.mktero-translation-source-text');
    assert.equal(text?.textContent, source);
    assert.equal(document.querySelectorAll('[data-action^="annotation-type-"]').length, 2);

    editor.destroy();
    dom.window.close();
});

test('shows no original block for a translated selection when none maps', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '\u8fd9\u91cc\u662f\u8bd1\u6587\u3002';
    let asked = 0;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        translateOriginalBlockText: () => {
            asked += 1;
            return 'Original paragraph.';
        },
    });
    editor.setDocument({
        markdown,
        translationView: 'translated',
        sourceActionRanges: [],
        // No pair covers the rendered text, for example after a correction
        // removed the block.
        translationPairs: [],
    });

    selectEditorText(dom, document, '\u8fd9\u91cc');
    await settleFrame(dom.window);
    await settle();

    assert.equal(asked, 0);
    assert.equal(document.querySelector('.mktero-translation-source-popup'), null);

    editor.destroy();
    dom.window.close();
});

test('does not mark a translated block while reading the original view', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const source = 'Original paragraph.';
    const translated = '\u8bd1\u6587\u3002';
    const markdown = `${source}\n\n${translated}`;
    const translatedFrom = markdown.indexOf(translated);
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    editor.setDocument({
        markdown,
        translationView: 'original',
        translationPairs: [{
            id: 'translation-0',
            sourceFrom: 0,
            sourceTo: source.length,
            translatedFrom,
            translatedTo: markdown.length,
        }],
    });

    selectEditorText(dom, document, 'Original paragraph');
    await settleFrame(dom.window);
    await settle();

    assert.equal(
        document.querySelector('.is-translation-pair-selected'),
        null
    );
    assert.equal(document.querySelector('.mktero-translation-source-popup'), null);

    editor.destroy();
    dom.window.close();
});

test('annotates the matching original sentence from a bilingual translated selection', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const source = 'Original paragraph here.';
    const translated = '\u8fd9\u91cc\u662f\u4e00\u6bb5\u8bd1\u6587\u3002';
    const markdown = `${source}\n\n${translated}`;
    const created = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        translateOriginalBlockText: () => source,
        createMarkdownAnnotation: async (annotation, selectionContext) => {
            created.push({ annotation, selectionContext });
            return annotation;
        },
    });
    editor.setDocument({
        markdown,
        sourceMarkdown: source,
        translationView: 'compare',
        sourceActionRanges: [{ from: 0, to: source.length }],
        translationPairs: [alignedPairFixture({ source, translated, compare: true })],
    });

    // A partial translated selection saves the complete original sentence.
    selectEditorText(dom, document, '\u8fd9\u91cc');
    await settleFrame(dom.window);
    await settle();

    const popup = translationResult(document);
    assert.equal(popup.querySelector('.mktero-translation-source-text').textContent, source);
    const button = popup.querySelector('[data-action="annotation-type-highlight"]');
    button.click();
    await settle();
    await settle();

    assert.equal(created.length, 1);
    const { annotation, selectionContext } = created[0];
    assert.deepEqual(annotation.ranges, [{ from: 0, to: source.length }]);
    assert.equal(annotation.text, source);
    assert.deepEqual(selectionContext, {
        side: 'source',
        rangesAreSource: true,
    });

    editor.destroy();
    dom.window.close();
});

function translationResult(root) {
    const popup = root.matches?.('.mktero-translation-source-popup')
        ? root : root.querySelector('.mktero-translation-source-popup');
    assert.ok(popup?.querySelector('.mktero-translation-source-scroll'));
    return popup;
}

// As in the reader window, a failed entry stays in the translation result as
// source text. Its failure metadata is separate from the rendered ranges.
function openTranslationSelectionEditor(t, source, entries, translationView, hosts = {}, project = null) {
    const blocks = collectMarkdownTranslationBlocks(source);
    const translatable = blocks.filter(block => block.translatable);
    assert.equal(entries.length, translatable.length);
    const failed = translatable.filter((_, index) => entries[index] === null);
    const translations = translatable.map((block, index) => (
        Array.isArray(entries[index])
            ? alignedTranslationFor(block, entries[index])
            : { id: block.id, markdown: entries[index] ?? block.requestMarkdown }
    ));
    const views = createDocumentTranslationViews(source, blocks, translations);
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        translateOriginalBlockText: (_id, { from, to }) => source.slice(from, to),
        createMarkdownAnnotation: () => assert.fail('unexpected annotation write'),
        copySelectionTranslation: async () => {},
        ...hosts,
    });
    t.after(() => {
        editor.destroy();
        dom.window.close();
    });
    const documentOptions = (view, documentHosts = {}) => {
        const compare = view === 'compare';
        const original = view === 'original';
        return {
            markdown: original ? source : compare ? views.comparisonMarkdown : views.translatedMarkdown,
            sourceMarkdown: source,
            translationView: view,
            sourceActionRanges: original ? null : compare ? views.blockRanges.map(range => ({
                from: range.comparisonSourceFrom,
                to: range.comparisonSourceTo,
            })) : [],
            translationRanges: compare ? views.comparisonTranslationRanges : [],
            translationFailures: original ? [] : failed.map(({ id }) => {
                const range = views.blockRanges.find(block => block.id === id);
                return {
                    id,
                    from: compare ? range.comparisonSourceFrom : range.translatedFrom,
                    to: compare ? range.comparisonSourceTo : range.translatedTo,
                };
            }),
            translationPairs: original ? [] : createVisibleTranslationPairs({
                markdown: source,
                translationBlocks: translations,
                translationFailedBlocks: failed,
                translationBlockRanges: project ? withFixtureAlignment(views.blockRanges, project) : views.blockRanges,
            }, !compare, compare),
            ...documentHosts,
        };
    };
    editor.setDocument(documentOptions(translationView));
    return { dom, document, editor, views, documentOptions };
}

test('marks and annotates every touched original block without bridging the gap', async t => {
    const paragraphs = ['Alpha source.', 'Beta source.', 'Untouched source.'];
    const source = paragraphs.join('\n\n');
    const created = [];
    const { dom, document } = openTranslationSelectionEditor(
        t, source, ['First translation.', 'Second translation.', 'Third translation.'],
        'compare', {
            createMarkdownAnnotation: async (annotation, context) => {
                created.push({ annotation, context });
                return annotation;
            },
        }, range => [projectedUnit(range)]
    );

    selectEditorText(dom, document, 'First translation', 'Second translation');
    await settleFrame(dom.window);
    await settle();

    assert.deepEqual([...document.querySelectorAll(
        '.cm-mktero-translation-pair-selected-text'
    )].map(mark => mark.textContent), paragraphs.slice(0, 2));
    const popup = translationResult(document);
    const button = popup.querySelector('[data-action="annotation-type-highlight"]');
    assert.equal(popup.querySelector('.mktero-translation-source-text').textContent,
        paragraphs.slice(0, 2).join('\n\n'));
    button.click();
    await settle();
    await settle();

    assert.equal(created.length, 1);
    const { annotation, context } = created[0];
    assert.deepEqual(annotation.ranges, paragraphs.slice(0, 2).map(text => ({
        from: source.indexOf(text), to: source.indexOf(text) + text.length,
    })));
    assert.equal(annotation.text, paragraphs.slice(0, 2).join(' '));
    assert.deepEqual(context, { side: 'source', rangesAreSource: true });
});

test('reports that the translated block has no verified original', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const markdown = '\u8fd9\u91cc\u662f\u8bd1\u6587\u3002';
    let asked = 0;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        translateOriginalBlockText: () => {
            asked += 1;
            return 'Original paragraph.';
        },
        createMarkdownAnnotation: async annotation => annotation,
    });
    editor.setDocument({
        markdown,
        translationView: 'translated',
        sourceActionRanges: [],
        // The correction removed the original block, so no source range is left.
        translationPairs: [{
            id: 'translation-0',
            translatedFrom: 0,
            translatedTo: markdown.length,
        }],
    });

    selectEditorText(dom, document, '\u8fd9\u91cc');
    await settleFrame(dom.window);
    await settle();

    assert.equal(asked, 0);
    assert.equal(document.querySelector('[data-action="annotate-source"]'), null);
    const preview = translationResult(document);
    assert.match(preview.querySelector('.mktero-translation-source-unavailable').textContent,
        /no verified original block/);
    assert.equal(preview.querySelector('[data-action="include-source-block"]'), null);

    editor.destroy();
    dom.window.close();
});

test('counts a missing original and a block-only match after saving the confirmed passage', async t => {
    const source = 'First source.\n\nSecond source.\n\nThird source.';
    const created = [];
    const { dom, document, editor, documentOptions } = openTranslationSelectionEditor(t, source,
        [['First translation.'], 'Second translation.', 'Third translation.'], 'translated', {
            createMarkdownAnnotation: (draft, context) => created.push({ draft, context }),
        });
    const options = documentOptions('translated');
    delete options.translationPairs[2].sourceFrom;
    delete options.translationPairs[2].sourceTo;
    editor.setDocument(options);
    selectEditorText(dom, document, 'First translation', 'Third translation');
    await settleFrame(dom.window);
    const popup = translationResult(document);
    assert.equal(popup.querySelector('.mktero-translation-source-unavailable'), null);
    assert.deepEqual([...popup.querySelectorAll('.mktero-translation-source-text')].map(node => node.textContent),
        ['First source.', 'Second source.']);
    popup.querySelector('[data-action="annotation-type-highlight"]').click();
    await settle();
    assert.equal(created.length, 1);
    assert.equal(created[0].draft.text, 'First source.');
    assert.equal(created[0].context.skippedBlockCount, 2);
});

test('refuses a translated selection that spans too many blocks to annotate', async t => {
    const paragraphs = Array.from({ length: 10 }, (_, index) => `Source ${index}.`);
    const translations = paragraphs.map((_, index) => [`译文 ${index}.`]);
    const { dom, document } = openTranslationSelectionEditor(
        t, paragraphs.join('\n\n'), translations, 'compare', {
            createMarkdownAnnotation: async () => assert.fail('an over-limit selection must not save'),
        }
    );
    selectEditorText(dom, document, '译文 0.', '译文 9.');
    await settleFrame(dom.window);
    assert.equal(document.querySelector('[data-action="annotation-type-highlight"]').disabled, true);
    assert.equal(document.querySelector('.mktero-translation-source-text').textContent,
        paragraphs.join('\n\n'));
    assert.ok(document.querySelector('[data-action="locate-source"]'));
    assert.equal(document.querySelector('[data-action="source-more"]'), null);
    assert.match(document.querySelector('.mktero-translation-source-unavailable').textContent,
        /more than 8 blocks/);
    assert.equal(document.querySelector('[data-action="annotate-source"]'), null);
});

test('keeps a bilingual source selection on its original path', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const created = [];
    const contexts = [];
    const {
        editor,
        sourceA,
    } = createComparisonEditor(dom, {
        translateOriginalBlockText: () => sourceA,
        createMarkdownAnnotation: async (annotation, selectionContext) => {
            created.push(annotation);
            contexts.push(selectionContext);
            return annotation;
        },
    });

    // A selection on the original side must keep using the source path: no
    // rangesAreSource flag, and no translated-side action panel.
    selectEditorText(dom, document, 'Alpha source');
    await settleFrame(dom.window);
    await settle();

    assert.equal(document.querySelector('[data-action="annotate-source"]'), null);
    const actions = document.querySelector('.mktero-markdown-selection-actions');
    assert.ok(actions, 'the ordinary source selection popup still opens');
    actions.querySelector('[data-action="annotation-type-highlight"]').click();
    await settle();

    assert.equal(created.length, 1);
    assert.equal(contexts[0].rangesAreSource, undefined);
    assert.equal(contexts[0].side, 'source');

    editor.destroy();
    dom.window.close();
});

for (const { view, locale } of ['compare', 'translated'].flatMap(view => (
    ['en-US', 'zh-CN'].map(locale => ({ view, locale }))
))) {
    test(`immediately opens one original result card for a translated selection in ${view} (${locale})`, async t => {
        const chinese = locale === 'zh-CN';
        const source = 'Original paragraph here.';
        const translated = '这里是一段译文。';
        const copied = [];
        const created = [];
        const { dom, document } = openTranslationSelectionEditor(
            t, source, [[translated]], view, {
                localization: createLocalization({ zoteroLocale: locale }),
                copySelectionTranslation: text => copied.push(text),
                createMarkdownAnnotation: annotation => created.push(annotation),
                revealTranslationSource: () => assert.fail('previewing must not locate'),
                setTranslationView: () => assert.fail('previewing must not switch views'),
            }
        );
        selectEditorText(dom, document, '这里');
        await settleFrame(dom.window);

        const popup = translationResult(document);
        assert.equal(document.querySelectorAll('[role="dialog"]').length, 1);
        assert.equal(popup.querySelectorAll('[data-action^="annotation-type-"]').length, 2);
        assert.equal(popup.querySelector('[data-action="translate-selection"]'), null);
        assert.equal(popup.querySelector('.mktero-translation-source-text').textContent, source);
        const copy = popup.querySelector('[data-action="copy-original"]');
        assert.equal(copy.title, chinese ? '复制原文' : 'Copy original text');
        copy.click();
        await settle();
        assert.deepEqual(copied, [source]);
        assert.equal(document.getSelection().toString(), '这里');
        assert.deepEqual(created, []);
        popup.querySelector('[data-action="annotation-type-highlight"]').click();
        await settle();
        assert.deepEqual(created.map(({ text, ranges }) => ({ text, ranges })), [
            { text: source, ranges: [{ from: 0, to: source.length }] },
        ]);
    });
}

test('updates translated highlight actions when annotation creation becomes available or read-only', async t => {
    const { editor, document, dom, documentOptions } = openTranslationSelectionEditor(
        t, 'Original sentence.', [['Translated sentence.']], 'translated'
    );
    const setWritable = value => editor.setDocument(documentOptions('translated', { canAnnotateTranslation: value }));
    const highlight = () => document.querySelector('[data-action="annotation-type-highlight"]');
    setWritable(false);
    selectEditorText(dom, document, 'Translated');
    await settleFrame(dom.window);
    assert.equal(highlight().disabled, true);
    assert.ok(document.querySelector('[data-action="copy-original"]'));
    setWritable(true);
    assert.equal(highlight().disabled, false);
    setWritable(false);
    assert.equal(highlight().disabled, true);
    assert.equal(document.querySelector('.mktero-translation-source-text').textContent, 'Original sentence.');
});

for (const view of ['compare', 'translated']) {
    test(`keeps the source preview through programmatic scroll but dismisses reader gestures in ${view}`, async t => {
        const dom = new JSDOM(
            '<!doctype html><button id="outside">Outside</button><div id="host"></div>',
            { pretendToBeVisual: true }
        );
        const { document } = dom.window;
        const shadow = document.querySelector('#host').attachShadow({ mode: 'open' });
        const parent = document.createElement('div');
        shadow.appendChild(parent);
        dom.window.Range.prototype.getClientRects = () => [];
        dom.window.scrollBy = () => {};
        const editor = createInlineMarkdownEditor({ parent, initialMarkdown: '' });
        const originalGetSelection = document.getSelection;
        t.after(() => {
            document.getSelection = originalGetSelection;
            editor.destroy();
            dom.window.close();
        });
        const source = 'Original paragraph here.';
        const translated = '这里是一段译文。';
        const compare = view === 'compare';
        editor.setDocument({
            markdown: compare ? `${source}\n\n${translated}` : translated,
            sourceMarkdown: source,
            translationView: view,
            sourceActionRanges: compare ? [{ from: 0, to: source.length }] : [],
            translationPairs: [alignedPairFixture({ source, translated, compare })],
        });
        const editorView = EditorView.findFromDOM(shadow.querySelector('.cm-editor'));
        const openPreview = async text => {
            const node = textNodeContaining(editorView.contentDOM, text);
            const range = document.createRange();
            range.setStart(node, node.textContent.indexOf(text));
            range.setEnd(node, node.textContent.indexOf(text) + text.length);
            // jsdom does not expose native selections inside a shadow root.
            document.getSelection = () => ({
                anchorNode: range.startContainer, anchorOffset: range.startOffset,
                focusNode: range.endContainer, focusOffset: range.endOffset,
                isCollapsed: false, rangeCount: 1,
                getRangeAt: () => range, toString: () => range.toString(),
                collapse() {}, extend() {}, removeAllRanges() {},
            });
            node.parentElement.dispatchEvent(new dom.window.MouseEvent('mouseup', {
                bubbles: true, composed: true, button: 0,
            }));
            await settleFrame(dom.window);
            const popup = shadow.querySelector('.mktero-translation-source-popup');
            assert.ok(popup);
            translationResult(popup);
            assert.equal(popup.querySelector('.mktero-translation-source-text').textContent, source);
            return popup;
        };

        const popup = await openPreview('这里');
        const panel = popup.querySelector('.mktero-selection-translation');
        editorView.scrollDOM.scrollTop = 160;
        editorView.scrollDOM.dispatchEvent(new dom.window.Event('scroll'));
        await settleFrame(dom.window);

        assert.equal(shadow.querySelector('.mktero-translation-source-popup'), popup);
        assert.equal(popup.querySelector('.mktero-selection-translation'), panel);
        assert.equal(panel.hidden, false);
        assert.equal(panel.querySelector('.mktero-translation-source-text').textContent, source);
        editorView.contentDOM.dispatchEvent(new dom.window.WheelEvent('wheel', {
            bubbles: true, deltaY: 100,
        }));
        assert.equal(shadow.querySelector('.mktero-translation-source-popup'), null);
        assert.equal(popup.isConnected, false);

        const bodyPopup = await openPreview('一段');
        editorView.contentDOM.dispatchEvent(new dom.window.MouseEvent('mousedown', {
            bubbles: true, composed: true, button: 0,
        }));
        assert.equal(shadow.querySelector('.mktero-translation-source-popup'), null);
        assert.equal(bodyPopup.isConnected, false);

        const outsidePopup = await openPreview('译文');
        document.querySelector('#outside').dispatchEvent(new dom.window.MouseEvent('mousedown', {
            bubbles: true, button: 0,
        }));
        assert.equal(shadow.querySelector('.mktero-translation-source-popup'), null);
        assert.equal(outsidePopup.isConnected, false);
    });
}

for (const { view, locale } of ['compare', 'translated'].flatMap(view => (
    ['en-US', 'zh-CN'].map(locale => ({ view, locale }))
))) {
    test(`preserves reading and explains the eight-block annotation limit in ${view} (${locale})`, async t => {
        const paragraphs = Array.from({ length: 9 }, (_, index) => `Source ${index}.`);
        const translations = paragraphs.map((_, index) => `Translation ${index}.`);
        const created = [];
        const source = paragraphs.join('\n\n');
        const { dom, document } = openTranslationSelectionEditor(t, source, translations, view, {
            localization: createLocalization({ zoteroLocale: locale }),
            createMarkdownAnnotation: annotation => created.push(annotation),
            revealTranslationSource: () => assert.fail('the limit must leave locating available without navigating'),
            setTranslationView: () => assert.fail('previewing must not switch views'),
        }, range => [projectedUnit(range)]);
        const save = () => document.querySelector('[data-action="annotation-type-highlight"]');

        selectEditorText(dom, document, translations[0], translations[8]);
        await settleFrame(dom.window);
        assert.equal(save().disabled, true);
        assert.equal(document.querySelector('.mktero-translation-source-text').textContent, source);
        assert.ok(document.querySelector('[data-action="locate-source"]'),
            'the annotation cap preserves source navigation');
        assert.equal(document.querySelector('[data-action="source-more"]'), null);
        const unavailable = document.querySelector(
            '.mktero-selection-translation .mktero-translation-source-unavailable');
        assert.equal(unavailable.hidden, false);
        assert.match(unavailable.textContent, locale === 'zh-CN' ? /超过 8 个内容块/ : /more than 8 blocks/);
        assert.equal(save().disabled, true);
        assert.deepEqual(created, []);

        selectEditorText(dom, document, translations[0], translations[7]);
        await settleFrame(dom.window);
        assert.equal(save().disabled, false);
        const preview = translationResult(document);
        assert.equal(preview.querySelector('.mktero-translation-source-text').textContent,
            paragraphs.slice(0, 8).join('\n\n'));
        save().click();
        await settle();
        assert.equal(created.length, 1);
        assert.equal(created[0].ranges.length, 8);
        assert.deepEqual(created[0].ranges, paragraphs.slice(0, 8).map(text => ({
            from: source.indexOf(text), to: source.indexOf(text) + text.length,
        })));
        assert.equal(created[0].text, paragraphs.slice(0, 8).join(' '));
    });
}

test('keeps source reading available when one block exceeds the stored segment limit', async t => {
    const source = 'Word '.repeat(513).trim();
    const ranges = Array.from({ length: 513 }, (_, i) => ({ from: i * 5, to: i * 5 + 4 }));
    const { dom, document } = openTranslationSelectionEditor(t, source, ['Many words.'], 'translated',
        {}, pair => [projectedUnit(pair, 'many-fragments', { sourceRanges: ranges })]);
    selectEditorText(dom, document, 'Many');
    await settleFrame(dom.window);
    assert.equal(document.querySelector('[data-action="annotation-type-highlight"]').disabled, true);
    assert.ok(document.querySelector('[data-action="copy-original"]'));
    const preview = translationResult(document);
    assert.equal(preview.querySelector('.mktero-translation-source-text').textContent, ranges.map(() => 'Word').join(' '));
    assert.match(preview.querySelector('.mktero-translation-source-unavailable').textContent, /shorter passage/);
    assert.equal(preview.querySelector('[data-action="annotate-source"]'), null);
});

test('marks only the aligned sentence within an original list item', async t => {
    const sourceLines = [
        '- Alpha bullet sentence.',
        '- Beta bullet sentence. Results improved.',
        '- Gamma bullet sentence.',
    ];
    const translatedLines = ['第一项。', '第二项。', '结果改善。', '第三项。'];
    const { dom, document } = openTranslationSelectionEditor(
        t, sourceLines.join('\n'), [translatedLines], 'compare'
    );

    selectEditorText(dom, document, '结果改善');
    await settleFrame(dom.window);

    const marked = selectedSourceMarks(document);
    assert.deepEqual(marked.map(mark => mark.textContent), ['Results improved.']);
    assert.match(marked[0].closest('.cm-line').textContent, /Beta bullet sentence/);
});

test('offers to annotate in the original when only a whole list can be located', async t => {
    const source = '- Alpha bullet.\n- Beta bullet.\n- Gamma bullet.';
    // Two bullets for three: the pairing is unknown.
    const translated = '- \u7b2c\u4e00\u9879\u3002\n- \u7b2c\u4e8c\u9879\u3002';
    const { dom, document } = openTranslationSelectionEditor(
        t, source, [translated], 'compare'
    );

    selectEditorText(dom, document, '\u7b2c\u4e00\u9879');
    await settleFrame(dom.window);
    await settle();

    const selectedLines = () => document.querySelectorAll(
        '.cm-mktero-translation-pair-source.is-translation-pair-selected'
    );
    assert.equal(document.querySelector('input[type="checkbox"], [data-action^="annotation-type-"]'), null);
    assert.equal(document.querySelector('[data-action="locate-source"]').textContent, 'Annotate in original');
    assert.equal(document.querySelector('.mktero-translation-source-text').textContent, source);
    assert.equal(selectedLines().length, 3);
});

for (const translationView of ['compare', 'translated']) {
    test(`previews and saves the selected original sentence from the ${translationView} preview`, async () => {
        const compare = translationView === 'compare';
        const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
            pretendToBeVisual: true,
        });
        const { document } = dom.window;
        const source = 'Original first sentence. Original second sentence.';
        const created = [];
        const blocks = collectMarkdownTranslationBlocks(source);
        const translations = blocks.filter(block => block.translatable).map(block => ({
            id: block.id,
            markdown: '\u7b2c\u4e00\u53e5\u8bd1\u6587\u3002\u7b2c\u4e8c\u53e5\u8bd1\u6587\u3002',
        }));
        const views = createDocumentTranslationViews(source, blocks, translations);
        const pairs = createVisibleTranslationPairs({
            translationBlocks: translations,
            translationFailedBlocks: [],
            translationBlockRanges: withFixtureAlignment(views.blockRanges, lastFixtureSentence),
        }, !compare, compare);
        assert.equal(pairs.length, 1);
        assert.deepEqual(
            [pairs[0].sourceFrom, pairs[0].sourceTo],
            [views.blockRanges[0].sourceFrom, views.blockRanges[0].sourceTo]
        );

        const editor = createInlineMarkdownEditor({
            parent: document.querySelector('#editor'),
            initialMarkdown: '',
            sourceMarkdown: source,
            translateOriginalBlockText: (_id, range) => (
                source.slice(range.from, range.to)
            ),
            createMarkdownAnnotation: async (annotation, selectionContext) => {
                created.push({ annotation, selectionContext });
                return { ...annotation, id: 'mktero-translated' };
            },
        });
        editor.setDocument({
            markdown: compare ? views.comparisonMarkdown : views.translatedMarkdown,
            sourceMarkdown: source,
            translationView,
            sourceActionRanges: compare ? views.comparisonSourceRanges : [],
            translationPairs: pairs,
        });

        selectEditorText(dom, document, '\u7b2c\u4e8c\u53e5\u8bd1\u6587');
        await settleFrame(dom.window);
        await settle();

        const preview = translationResult(document);
        assert.equal(
            preview.querySelector('.mktero-translation-source-text')?.textContent,
            'Original second sentence.'
        );
        assert.equal(created.length, 0);
        const type = compare ? 'highlight' : 'underline';
        const button = preview.querySelector(`[data-action="annotation-type-${type}"]`);
        assert.equal(button.disabled, false);
        button.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
        button.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, button: 0 }));
        button.click();
        await settleFrame(dom.window);
        assert.equal(created.length, 1, 'one press saves the displayed sentence');
        assert.deepEqual(created[0].annotation.ranges, [{
            from: source.indexOf('Original second'),
            to: source.length,
        }]);
        assert.equal(created[0].annotation.text, 'Original second sentence.');
        assert.equal(created[0].annotation.type, compare ? 'highlight' : 'underline');
        assert.deepEqual(created[0].selectionContext, {
            side: 'source',
            rangesAreSource: true,
        });
        assert.equal(document.getSelection().toString(), '');
        assert.equal(document.querySelector('[role="dialog"]'), preview);
        assert.equal(preview.querySelector('[aria-pressed="true"]').dataset.color, '#ffd400');

        editor.destroy();
        dom.window.close();
    });
}

test('a translated save finishing during a new selection preserves the new selection and its popup', async t => {
    const request = Promise.withResolvers();
    const called = [];
    const { dom, document } = openTranslationSelectionEditor(t,
        'First original sentence.\n\nSecond original sentence.',
        [['First translated sentence.'], ['Second translated sentence.']], 'translated', {
            createMarkdownAnnotation: annotation => {
                called.push(annotation.text);
                return request.promise.then(() => ({ ...annotation, id: 'mktero-first' }));
            },
        });
    selectEditorText(dom, document, 'First translated');
    await settleFrame(dom.window);
    translationResult(document).querySelector('[data-action="annotation-type-highlight"]').click();
    assert.deepEqual(called, ['First original sentence.']);

    // The old save settles before the reader's next frame observes the new selection.
    selectEditorText(dom, document, 'Second translated');
    request.resolve();
    await settleFrame(dom.window);
    assert.equal(document.getSelection().toString(), 'Second translated');
    translationResult(document);
    assert.equal(document.querySelector('.mktero-translation-source-text').textContent,
        'Second original sentence.');
    assert.equal(document.querySelector('[data-action="annotation-type-highlight"]').disabled, false);
});

test('opens the source bubble when the host callbacks arrive with the document', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const source = 'Original first sentence. Original second sentence.';
    const revealed = [];
    const blocks = collectMarkdownTranslationBlocks(source);
    const translations = blocks.filter(block => block.translatable).map(block => ({
        id: block.id,
        markdown: '\u7b2c\u4e00\u53e5\u8bd1\u6587\u3002\u7b2c\u4e8c\u53e5\u8bd1\u6587\u3002',
    }));
    const views = createDocumentTranslationViews(source, blocks, translations);
    const pairs = createVisibleTranslationPairs({
        translationBlocks: translations,
        translationFailedBlocks: [],
        translationBlockRanges: withFixtureAlignment(views.blockRanges, lastFixtureSentence),
    }, true, false);

    // The window constructs the editor without these hosts and supplies
    // them with every document, exactly like markdown-window.js does. A
    // constructor-only wiring would leave locating or returning unavailable.
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    editor.setDocument({
        markdown: views.translatedMarkdown,
        sourceMarkdown: source,
        translationView: 'translated',
        sourceActionRanges: [],
        translationPairs: pairs,
        translateOriginalBlockText: (_id, range) => (
            source.slice(range.from, range.to)
        ),
        revealTranslationSource: block => revealed.push(block),
        setTranslationView: () => {},
    });
    // Even when the selected translation has scrolled out of view, there
    // is no displayed original to assign a direction to.
    mockTranslationViewport(document, () => 660);

    selectEditorText(dom, document, '\u7b2c\u4e8c\u53e5\u8bd1\u6587');
    await settleFrame(dom.window);
    await settle();

    translationResult(document);
    assert.equal(
        document.querySelector('.mktero-translation-source-text')?.textContent,
        'Original second sentence.'
    );
    assert.equal(document.querySelector('.mktero-translation-source-direction'), null);
    document.querySelector('[data-action="locate-source"]').click();
    await settle();
    assert.equal(revealed.length, 1);
    assert.equal(revealed[0].sourceFrom, source.indexOf('Original second sentence.'));
    assert.equal(revealed[0].sourceTo, source.length);

    editor.destroy();
    dom.window.close();
});

for (const cancellation of ['pointercancel', 'blur']) {
    test(`discards a pending translated drag on ${cancellation} and accepts the next release outside the editor`, async t => {
        const { dom, document } = openTranslationSelectionEditor(t, 'Matching sentence.',
            [['Translated sentence.']], 'translated');
        const { window } = dom;
        const node = textNodeContaining(document.querySelector('.cm-content'), 'Translated sentence.');
        const popup = () => document.querySelector('.mktero-translation-source-popup');
        const pointer = (target, type, pointerId = 1) => target.dispatchEvent(new window.PointerEvent(type, {
            bubbles: true, pointerType: 'pen', pointerId, isPrimary: true, button: 0,
        }));
        const changeSelection = () => document.dispatchEvent(new window.Event('selectionchange'));

        document.getSelection().setBaseAndExtent(node, 0, node, 5);
        changeSelection(); // A frame for this selection is already queued when the drag begins.
        pointer(node.parentElement, 'pointerdown');
        pointer(document.body, 'pointerup', 2);
        await settleFrame(window);
        assert.equal(popup(), null);

        if (cancellation === 'blur') window.dispatchEvent(new window.Event('blur'));
        else pointer(document.body, 'pointercancel');
        changeSelection();
        await settleFrame(window);
        assert.equal(popup(), null);

        pointer(node.parentElement, 'pointerdown');
        changeSelection();
        pointer(document.body, 'pointerup');
        await settleFrame(window);
        assert.equal(popup()?.querySelector('.mktero-translation-source-text').textContent, 'Matching sentence.');
        pointer(node.parentElement, 'pointerdown');
        assert.equal(popup(), null, 'Starting another drag closes the previous result');
    });
}

test('opens the source bubble from a selectionchange without a pointer gesture', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const source = 'Original first sentence. Original second sentence.';
    const blocks = collectMarkdownTranslationBlocks(source);
    const translations = blocks.filter(block => block.translatable).map(block => ({
        id: block.id,
        markdown: '\u7b2c\u4e00\u53e5\u8bd1\u6587\u3002\u7b2c\u4e8c\u53e5\u8bd1\u6587\u3002',
    }));
    const views = createDocumentTranslationViews(source, blocks, translations);
    const pairs = createVisibleTranslationPairs({
        translationBlocks: translations,
        translationFailedBlocks: [],
        translationBlockRanges: withFixtureAlignment(views.blockRanges, lastFixtureSentence),
    }, true, false);
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
    });
    editor.setDocument({
        markdown: views.translatedMarkdown,
        sourceMarkdown: source,
        translationView: 'translated',
        sourceActionRanges: [],
        translationPairs: pairs,
        translateOriginalBlockText: (_id, range) => (
            source.slice(range.from, range.to)
        ),
    });

    const content = document.querySelector('.cm-content');
    const node = textNodeContaining(content, '\u7b2c\u4e8c\u53e5\u8bd1\u6587');
    const range = document.createRange();
    range.setStart(node, node.textContent.indexOf('\u7b2c\u4e8c\u53e5\u8bd1\u6587'));
    range.setEnd(
        node,
        node.textContent.indexOf('\u7b2c\u4e8c\u53e5\u8bd1\u6587')
            + '\u7b2c\u4e8c\u53e5\u8bd1\u6587'.length
    );
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
    // Keyboard and assistive selections arrive as selectionchange alone.
    document.dispatchEvent(new dom.window.Event('selectionchange'));
    await settleFrame(dom.window);
    await settle();

    translationResult(document);
    assert.equal(
        document.querySelector('.mktero-translation-source-text')?.textContent,
        'Original second sentence.'
    );

    document.getSelection().removeAllRanges();
    assert.equal(editor.hasReadingSelection(), true);
    editor.destroy();
    dom.window.close();
});

test('opens bilingual source actions when the host callbacks arrive with the document', async () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const source = 'Original first sentence. Original second sentence.';
    const created = [];
    const blocks = collectMarkdownTranslationBlocks(source);
    const translations = blocks.filter(block => block.translatable).map(block => ({
        id: block.id,
        markdown: '\u7b2c\u4e00\u53e5\u8bd1\u6587\u3002\u7b2c\u4e8c\u53e5\u8bd1\u6587\u3002',
    }));
    const views = createDocumentTranslationViews(source, blocks, translations);
    const pairs = createVisibleTranslationPairs({
        translationBlocks: translations,
        translationFailedBlocks: [],
        translationBlockRanges: withFixtureAlignment(views.blockRanges, lastFixtureSentence),
    }, false, true);
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '',
        createMarkdownAnnotation: async (annotation, selectionContext) => {
            created.push({ annotation, selectionContext });
            return annotation;
        },
    });
    editor.setDocument({
        markdown: views.comparisonMarkdown,
        sourceMarkdown: source,
        translationView: 'compare',
        sourceActionRanges: [],
        translationPairs: pairs,
        translateOriginalBlockText: (_id, range) => (
            source.slice(range.from, range.to)
        ),
        revealTranslationSource: () => {},
    });

    selectEditorText(dom, document, '\u7b2c\u4e8c\u53e5\u8bd1\u6587');
    await settleFrame(dom.window);
    await settle();

    const preview = translationResult(document);
    const create = preview.querySelector('[data-action="annotation-type-highlight"]');
    assert.ok(create);
    create.click();
    await settle();
    await settle();
    assert.deepEqual(created[0]?.annotation.ranges, [{
        from: source.indexOf('Original second'),
        to: source.length,
    }]);
    assert.deepEqual(created[0]?.selectionContext, {
        side: 'source',
        rangesAreSource: true,
    });

    editor.destroy();
    dom.window.close();
});

function alignedTranslationFor(block, translatedSentences) {
    const plan = createAlignmentPlan(block);
    assert.equal(plan?.units.length, translatedSentences.length);
    return assembleAlignedBlock(block, plan.units.map(({ id }, index) => ({
        id, translatedMarkdown: translatedSentences[index],
    })).reverse(), 'en-US');
}

function selectedSourceMarks(document) {
    return [...document.querySelectorAll('.cm-mktero-translation-pair-selected-text')];
}

for (const view of ['translated', 'compare']) {
    test(`maps a selection inside a translated figure caption to its source sentence in ${view}`, async t => {
        const original = 'Flowchart of study selection.';
        const translated = '研究选择流程图。';
        const source = '![Figure 1. ' + original + ' Participants were screened.](images/figure.png)';
        const created = [];
        const { dom, document, editor, views, documentOptions } = openTranslationSelectionEditor(
            t,
            source,
            [[translated, '筛查了参与者。']],
            view,
            {
                createMarkdownAnnotation: async (annotation, selectionContext) => {
                    created.push({ annotation, selectionContext });
                    return annotation;
                },
                resolveImageURL: () => 'blob:mktero-translated-caption',
            }
        );
        if (view === 'compare') {
            editor.setDocument(documentOptions(view, {
                translationRanges: [{
                    ...views.comparisonTranslationRanges[0],
                    captionSourceTo: views.blockRanges[0].comparisonSourceTo,
                }],
            }));
            assert.ok(document.querySelector('.cm-mktero-caption-line .mktero-figure-label'));
        }
        assert.equal(document.querySelectorAll('.cm-content img').length, 1);
        selectEditorText(dom, document, '选择');
        await settleFrame(dom.window);
        await settle();

        const popup = translationResult(document);
        assert.equal(
            popup.querySelector('.mktero-translation-source-text')?.textContent,
            original
        );
        const create = popup.querySelector('[data-action="annotation-type-highlight"]');
        assert.ok(create, view);
        create.click();
        await settle();
        await settle();
        assert.deepEqual(created[0]?.annotation.ranges, [{
            from: source.indexOf(original),
            to: source.indexOf(original) + original.length,
        }]);
        assert.deepEqual(created[0]?.selectionContext, {
            side: 'source',
            rangesAreSource: true,
        });
    });

    test(`highlights and annotates a cached figure caption in ${view}`, async t => {
        const original = 'Flowchart of study selection.';
        const translated = '研究选择流程图。';
        const source = '![Fig. 1. ' + original + '](images/figure.png)';
        const [block] = collectMarkdownTranslationBlocks(source);
        const created = [];
        const { dom, document, editor, views, documentOptions } = openTranslationSelectionEditor(
            t, source, [block.requestMarkdown.replace(original, translated)], view, {
                createMarkdownAnnotation: async draft => { created.push(draft); return draft; },
                resolveImageURL: () => 'blob:mktero-cached-caption',
            }
        );
        const compare = view === 'compare';
        const annotated = 'study selection';
        const from = source.indexOf(annotated);
        const range = { from, to: from + annotated.length };
        const ranges = compare ? [mapSourceRangeToComparison(range, views.blockRanges)]
            : projectSourceAnnotationRanges([range], { sourceMarkdown: source, ...views });
        editor.setDocument(documentOptions(view, {
            annotationOverlay: { matched: [{
                id: 'cached-figure-annotation', type: 'highlight', color: '#ffd400', ranges,
            }], unmatched: [] },
        }));
        const highlight = document.querySelector('figcaption .cm-mktero-pdf-annotation');
        assert.equal(highlight?.textContent, compare ? annotated : translated);

        selectEditorText(dom, document, '流程图');
        await settleFrame(dom.window);
        const popup = translationResult(document);
        assert.equal(popup.querySelector('.mktero-translation-source-text')?.textContent, original);
        assert.match(popup.querySelector('.mktero-translation-source-label')?.textContent, /full caption/u);
        popup.querySelector('[data-action="annotation-type-highlight"]').click();
        await settle();
        await settle();
        const originalFrom = source.indexOf(original);
        assert.deepEqual(created[0]?.ranges, [{ from: originalFrom, to: originalFrom + original.length }]);
    });
}

for (const view of ['compare', 'translated']) {
    test(`aligns a backward, partial selection with generated sentence IDs in ${view}`, async t => {
        const first = 'Accuracy improved.';
        const second = 'Latency fell.';
        const third = 'Uncertainty shrank.';
        const source = [first, second, third].join(' ');
        const repeated = 'Measured again.';
        const secondTranslation = 'Test repeated? Extra wording.';
        const created = [];
        const { dom, document, views } = openTranslationSelectionEditor(t, source,
            [[repeated, secondTranslation, repeated]], view, {
                createMarkdownAnnotation: async (annotation, context) => {
                    created.push({ annotation, context });
                    return annotation;
                },
            });
        assert.equal(views.blockRanges[0].alignmentUnits.length, 3);
        const node = textNodeContaining(document.querySelector('.cm-content'), secondTranslation);
        const full = node.textContent;
        const selection = document.getSelection();
        const select = async (from, to) => {
            selection.setBaseAndExtent(node, to, node, from);
            document.dispatchEvent(new dom.window.Event('selectionchange'));
            await settleFrame(dom.window);
        };
        const check = expected => {
            if (view === 'compare') {
                assert.deepEqual(selectedSourceMarks(document).map(mark => mark.textContent), expected);
            }
            else {
                if (expected.length) translationResult(document);
                const text = document.querySelector('.mktero-translation-source-text');
                assert.equal(text?.textContent, expected.length ? expected.join(' ') : undefined);
            }
        };
        const start = full.indexOf(secondTranslation);
        const boundary = start + secondTranslation.length;
        await select(start + 9, start + 15);
        check([second]);
        await select(boundary - 1, boundary + 1);
        check([second]);
        await select(boundary, boundary + 1);
        check([]);
        await select(full.lastIndexOf(repeated), full.lastIndexOf(repeated) + 5);
        check([third]);
        await select(full.indexOf(repeated), full.indexOf(repeated) + 5);
        check([first]);
        await select(start + 9, boundary + 3);
        check([second, third]);
        assert.equal(translationResult(document).querySelector('.mktero-translation-source-text').textContent,
            [second, third].join(' '));
        document.querySelector('[data-action="annotation-type-highlight"]').click();
        await settle();
        assert.equal(created.length, 1);
        assert.deepEqual(created[0].annotation.ranges, [second, third].map(text => ({
            from: source.indexOf(text),
            to: source.indexOf(text) + text.length,
        })));
    });

    test(`preserves a local sentence group and its label for a backward selection in ${view}`, async t => {
        const group = 'Chen et al. Smith repeated the trial.';
        const source = `Known result. ${group} Final observation.`;
        const translated = ['First translated result.', 'Grouped translated evidence.', 'Final translated observation.'];
        const { dom, document, views } = openTranslationSelectionEditor(t, source, [translated], view);
        assert.deepEqual(views.blockRanges[0].alignmentUnits.map(unit => unit.sourceKind),
            [undefined, 'sentence-group', undefined]);
        const node = textNodeContaining(document.querySelector('.cm-content'), translated[1]);
        const start = node.textContent.indexOf(translated[1]) + 8;
        document.getSelection().setBaseAndExtent(node, start + 8, node, start);
        document.dispatchEvent(new dom.window.Event('selectionchange'));
        await settleFrame(dom.window);
        translationResult(document);
        assert.equal(document.querySelector('.mktero-translation-source-label').textContent,
            'Original for this selection (includes a sentence group)');
        assert.equal(document.querySelector('.mktero-translation-source-text').textContent, group);
        if (view === 'compare') {
            assert.deepEqual(selectedSourceMarks(document).map(mark => mark.textContent), [group]);
        }
        selectEditorText(dom, document, translated[2]);
        await settleFrame(dom.window);
        translationResult(document);
        assert.equal(document.querySelector('.mktero-translation-source-label').textContent,
            'Original for this selection');
        assert.equal(document.querySelector('.mktero-translation-source-text').textContent, 'Final observation.');
    });

    test(`shows the legacy block for reading in ${view} and ignores its detached navigation button`, async t => {
        const source = 'Accuracy increased. Latency decreased.';
        const reads = [];
        const { dom, document, editor } = openTranslationSelectionEditor(
            t, source, ['Latency fell. Accuracy rose.'], view, {
                translateOriginalBlockText: (id, { from, to }) => {
                    reads.push({ id, from, to });
                    return source.slice(from, to);
                },
                revealTranslationSource: () => assert.fail('stale navigation'),
                setTranslationView: () => assert.fail('stale view switch'),
            }
        );
        selectEditorText(dom, document, 'Accuracy rose');
        await settleFrame(dom.window);

        assert.equal(reads.length, 1);
        assert.equal(document.querySelector('.mktero-translation-source-text').textContent, source);
        const locate = document.querySelector('[data-action="locate-source"]');
        assert.equal(locate.textContent, 'Annotate in original');
        assert.equal(document.querySelector('[data-action^="annotation-type-"], input[type="checkbox"]'), null);
        editor.setMarkdown('A different document.');
        locate.click();
        assert.equal(reads.length, 1);
        assert.equal(document.querySelector('.mktero-translation-source-popup'), null);
    });
}

test('saves disjoint verified passages and counts a nearby skipped paragraph once', async t => {
    const first = 'First evidence';
    const last = 'last evidence.';
    const source = `${first}, intervening text, ${last}\n\nLegacy original.`;
    const saved = [];
    const { dom, document } = openTranslationSelectionEditor(t, source,
        ['Aligned words.', 'Legacy words.'], 'compare', {
            createMarkdownAnnotation: (annotation, context) => saved.push({ ...annotation, context }),
        }, (range, index) => index ? [] : [
            projectedUnit(range, 'disjoint', { sourceRanges: [
                { from: 0, to: first.length },
                { from: source.indexOf(last), to: range.sourceTo },
            ] }),
        ]);
    selectEditorText(dom, document, 'Aligned words', 'Legacy words');
    await settleFrame(dom.window);
    const popup = translationResult(document);
    assert.deepEqual([...popup.querySelectorAll('.mktero-translation-source-text')].map(node => node.textContent),
        [first + '\n\n' + last, 'Legacy original.']);
    assert.equal(popup.querySelector('input[type="checkbox"]'), null);
    popup.querySelector('[data-action="annotation-type-highlight"]').click();
    await settle();
    assert.equal(saved[0].context.skippedBlockCount, 1);
    assert.deepEqual(saved.map(({ text, ranges }) => ({ text, ranges })), [{
        text: `${first} ${last}`,
        ranges: [{ from: 0, to: first.length }, { from: source.indexOf(last), to: source.indexOf(last) + last.length }],
    }]);
});

for (const translationView of ['translated', 'compare']) {
    test(`counts unaligned text inside a partly matched paragraph once in ${translationView}`, async t => {
        const source = 'First result. 123. More reports.';
        const created = [];
        const { dom, document } = openTranslationSelectionEditor(t, source, [['说明', '结果']], translationView, {
            createMarkdownAnnotation: (draft, context) => created.push({ draft, context }),
        });
        selectEditorText(dom, document, '说明 123.');
        await settleFrame(dom.window);
        const popup = translationResult(document);
        assert.deepEqual([...popup.querySelectorAll('.mktero-translation-source-text')].map(node => node.textContent), [source]);
        popup.querySelector('[data-action="annotation-type-highlight"]').click();
        await settle();
        assert.equal(created.length, 1);
        assert.equal(created[0].draft.text, 'First result.');
        assert.deepEqual(created[0].draft.ranges, [{ from: 0, to: 'First result.'.length }]);
        assert.equal(created[0].context.skippedBlockCount, 1);
    });

    test(`keeps exact and unaligned hits separate in a mixed ${translationView} selection`, async t => {
        const aligned = 'First observation. Second observation.';
        const unaligned = '- Alpha source item\n- Beta source item';
        const source = `${aligned}\n\n${unaligned}`;
        const created = [];
        const { dom, document } = openTranslationSelectionEditor(t, source, [
            ['First translated sentence.', 'Second translated sentence.'],
            '- Beta translated item\n- Alpha translated item',
        ], translationView, {
            createMarkdownAnnotation: async annotation => created.push(annotation),
        });
        selectEditorText(dom, document, 'Second translated sentence', 'Beta translated item');
        await settleFrame(dom.window);
        const popup = translationResult(document);
        assert.deepEqual([...popup.querySelectorAll('.mktero-translation-source-text')].map(node => node.textContent),
            ['Second observation.', unaligned]);
        assert.equal(popup.querySelector('input[type="checkbox"]'), null);
        popup.querySelector('[data-action="annotation-type-highlight"]').click();
        await settle();
        assert.deepEqual(created.map(({ text, ranges }) => ({ text, ranges })), [
            { text: 'Second observation.', ranges: [{ from: aligned.indexOf('Second'), to: aligned.length }] },
        ]);
    });

    for (const { kind, source, translated, selection } of [
        {
            kind: 'list',
            source: '- Alpha source item\n- Beta source item',
            translated: '- Beta translated item\n- Alpha translated item',
            selection: 'Beta translated item',
        },
        {
            kind: 'table',
            source: '| Group | Result |\n| --- | --- |\n| Alpha | First result |\n| Beta | Second result |',
            translated: '| Group name | Outcome |\n| --- | --- |\n| Beta | Translated second |\n| Alpha | Translated first |',
            selection: 'Translated second',
        },
    ]) {
        test(`only previews the whole original for a reordered ${kind} in ${translationView}`, async t => {
            const { dom, document, views } = openTranslationSelectionEditor(
                t, source, [translated], translationView, {
                    createMarkdownAnnotation: async annotation => annotation,
                }
            );
            assert.equal(views.blockRanges[0].alignmentUnits, undefined);
            selectEditorText(dom, document, selection);
            await settleFrame(dom.window);

            assert.equal(document.querySelector('[data-action^="annotation-type-"], input[type="checkbox"]'), null);
            if (translationView === 'compare') {
                const marked = selectedSourceMarks(document).map(mark => mark.textContent).join('\n');
                assert.match(marked, /Alpha/);
                assert.match(marked, /Beta/);
            }
            else {
                assert.equal(document.querySelector('.mktero-translation-source-text')?.textContent, source);
            }
        });
    }

    test(`uses verified IDs for punctuation-free list items in ${translationView}`, async t => {
        const source = 'A short preface.\n\n- Alpha source bullet\n- Beta source bullet\n- Gamma source bullet';
        const { dom, document, views } = openTranslationSelectionEditor(t, source,
            ['A translated preface of a different length.', ['第一项翻译', '第二项翻译', '第三项翻译']], translationView);
        const list = views.blockRanges[1];
        assert.equal(list.type, 'list');
        assert.equal(new Set(list.alignmentUnits.map(unit => unit.id)).size, 3);

        selectEditorText(dom, document, '第二项');
        await settleFrame(dom.window);
        translationResult(document);

        if (translationView === 'compare') {
            assert.deepEqual(selectedSourceMarks(document).map(mark => mark.textContent), ['Beta source bullet']);
        }
        else {
            assert.equal(document.querySelector('.mktero-translation-source-text')?.textContent, 'Beta source bullet');
        }
        assert.equal(document.querySelectorAll('[data-action="show-source-block"]').length, 0);
    });

    test(`uses verified IDs inside rendered table cells in the ${translationView} view`, async t => {
        const table = [
            '| Group | Result |',
            '| --- | --- |',
            '| Control | Baseline value |',
            '| Treatment | Improved value |',
        ].join('\n');
        const source = `A paragraph before the table.\n\n${table}`;
        const created = [];
        const { dom, document, views } = openTranslationSelectionEditor(
            t, source, ['表前说明。', ['组别', '结果', '对照', '实验结果', '治疗', '实验结果']], translationView, {
                createMarkdownAnnotation: async (annotation, context) => {
                    created.push({ annotation, context });
                    return annotation;
                },
            }
        );
        const tables = () => [...document.querySelectorAll(
            '.cm-content .cm-mktero-table table'
        )];
        assert.equal(new Set(views.blockRanges[1].alignmentUnits.map(unit => unit.id)).size, 6);
        assert.equal(tables().length, translationView === 'compare' ? 2 : 1);

        // The same substring occurs in both translated cells. Switch between
        // them without clearing the old mark through an editor API.
        for (const [row, original] of [[2, 'Improved value'], [1, 'Baseline value']]) {
            const cell = tables().at(-1).rows[row].cells[1];
            const text = textNodeContaining(cell, '实验结果');
            const range = document.createRange();
            range.setStart(text, 2);
            range.setEnd(text, 4);
            document.getSelection().removeAllRanges();
            document.getSelection().addRange(range);
            assert.equal(document.getSelection().toString(), '结果');
            cell.dispatchEvent(new dom.window.MouseEvent('mouseup', {
                bubbles: true, button: 0,
            }));
            await settleFrame(dom.window);
            await settle();
            assert.ok(document.querySelector('.mktero-translation-source-popup'));
            translationResult(document);

            if (translationView === 'translated') {
                assert.equal(
                    document.querySelector('.mktero-translation-source-text')?.textContent,
                    original
                );
            }
            else {
                const marked = [...document.querySelectorAll(
                    '.cm-content .cm-mktero-translation-pair-selected-text'
                )];
                assert.deepEqual(marked.map(element => element.textContent), [original]);
                assert.equal(marked[0].closest('td'), tables()[0].rows[row].cells[1]);
                assert.equal(document.querySelector('.mktero-translation-source-text').textContent, original);
            }
        }

        const details = translationResult(document);
        assert.equal(details.querySelector('.mktero-translation-source-text').textContent, 'Baseline value');
        details.querySelector('[data-action="annotation-type-highlight"]').click();
        await settle();
        assert.equal(created.length, 1);
        assert.deepEqual(created[0].annotation.ranges, [{
            from: source.indexOf('Baseline value'), to: source.indexOf('Baseline value') + 'Baseline value'.length,
        }]);
        assert.equal(created[0].annotation.text, 'Baseline value');
        assert.deepEqual(created[0].context, { side: 'source', rangesAreSource: true });
    });
}

test('marks only the aligned sentence inside a rendered table cell', async t => {
    const source = '| Group | Result |\n| --- | --- |\n| Control | Baseline stayed. The gap fell. |';
    const { dom, document, views } = openTranslationSelectionEditor(t, source,
        [['Group name', 'Measured result', 'Control group', 'Repeated phrase.', 'Repeated phrase.']], 'compare');
    assert.equal(views.blockRanges[0].alignmentUnits.length, 5);
    const tables = document.querySelectorAll('.cm-mktero-table table');
    const node = textNodeContaining(tables[1].rows[1].cells[1], 'Repeated phrase.');
    const start = node.textContent.lastIndexOf('Repeated');
    document.getSelection().setBaseAndExtent(node, start, node, start + 5);
    document.dispatchEvent(new dom.window.Event('selectionchange'));
    await settleFrame(dom.window);
    const marks = selectedSourceMarks(document);
    assert.deepEqual(marks.map(mark => mark.textContent), ['The gap fell.']);
    const originalCell = document.querySelector('.cm-mktero-table table').rows[1].cells[1];
    assert.equal(marks[0].closest('td'), originalCell);
    assert.equal(originalCell.textContent, 'Baseline stayed. The gap fell.');
    assert.equal(document.querySelector('.mktero-translation-source-text').textContent, 'The gap fell.');
});

test('clears translated marks without closing the next ordinary source selection popup', async t => {
    const source = 'Original evidence for this passage.';
    const { dom, document } = openTranslationSelectionEditor(t, source,
        [['Translated evidence for this passage.']], 'compare', {
            createMarkdownAnnotation: async annotation => annotation,
        });
    selectEditorText(dom, document, 'Translated evidence');
    await settleFrame(dom.window);
    assert.equal(selectedSourceMarks(document).length, 1);
    assert.ok(document.querySelector('.mktero-translation-source-popup'));

    selectEditorText(dom, document, 'Original evidence');
    const sourcePopup = document.querySelector('.mktero-markdown-selection-actions');
    assert.ok(sourcePopup, 'the ordinary popup opens before the pending translation cleanup');
    document.dispatchEvent(new dom.window.Event('selectionchange'));
    await settleFrame(dom.window);
    assert.equal(selectedSourceMarks(document).length, 0);
    assert.equal(document.querySelector('.mktero-translation-source-popup'), null);
    assert.equal(document.querySelector('.mktero-markdown-selection-actions'), sourcePopup);
    assert.ok(sourcePopup.querySelector('[data-action="annotation-type-highlight"]'));
});

test('a full translation shows the source bubble for a success, not for a failed fallback', async t => {
    const original = 'An original paragraph.';
    const fallback = 'An untranslated fallback.';
    const { dom, document } = openTranslationSelectionEditor(
        t, [original, fallback].join('\n\n'), ['译文。', null], 'translated', {},
        range => [projectedUnit(range)]
    );

    selectEditorText(dom, document, '译文');
    await settleFrame(dom.window);
    translationResult(document);
    assert.equal(document.querySelector('.mktero-translation-source-text')?.textContent, original);
    const failedLine = document.querySelector('.cm-mktero-translation-failure-line');
    assert.ok(failedLine?.textContent.includes(fallback));

    selectEditorText(dom, document, 'untranslated fallback');
    await settleFrame(dom.window);
    assert.equal(document.querySelector('.mktero-translation-source-popup'), null);
    assert.equal(document.querySelector('[data-action="annotate-source"]'), null);
});

for (const { label, hosts } of [
    { label: 'neither navigation host', hosts: {} },
    { label: 'only revealTranslationSource', hosts: { revealTranslationSource: () => assert.fail('cannot return') } },
    { label: 'only setTranslationView', hosts: { setTranslationView: () => assert.fail('cannot locate') } },
]) {
    test(`previews the translated source without offering locate with ${label}`, async t => {
        const source = 'Original sentence.';
        const { dom, document } = openTranslationSelectionEditor(
            t, source, [['Translated sentence.']], 'translated', hosts
        );
        selectEditorText(dom, document, 'Translated');
        await settleFrame(dom.window);
        translationResult(document);
        assert.equal(document.querySelector('.mktero-translation-source-text').textContent, source);
        assert.equal(document.querySelector('[data-action="locate-source"]'), null);
        assert.equal(document.querySelector('[data-action="return-to-translation"]'), null);
    });
}

for (const { initialView, kind, hostsAt, disjoint = false, progressive = false } of [
    { initialView: 'compare', kind: 'paragraph', hostsAt: 'constructor' },
    { initialView: 'compare', kind: 'paragraph', hostsAt: 'constructor', progressive: true },
    { initialView: 'translated', kind: 'paragraph', hostsAt: 'constructor', progressive: true },
    { initialView: 'translated', kind: 'paragraph', hostsAt: 'constructor' },
    { initialView: 'translated', kind: 'paragraph', hostsAt: 'document' },
    { initialView: 'compare', kind: 'table cell', hostsAt: 'constructor' },
    { initialView: 'translated', kind: 'table cell', hostsAt: 'document' },
    { initialView: 'translated', kind: 'paragraph', hostsAt: 'document', disjoint: true },
    { initialView: 'translated', kind: 'table cell', hostsAt: 'constructor', disjoint: true },
]) {
    test(`returns to the partial ${kind} translation and scroll position in ${initialView} with ${hostsAt} hosts${disjoint ? ' after disjoint source flashes' : ''}${progressive ? ' after an earlier batch arrives' : ''}`, async t => {
        const table = kind === 'table cell';
        const passage = ['Original first sentence.',
            ...(disjoint ? ['Intervening original stays clear.'] : []),
            'Original second sentence.'].join(' ');
        const source = `Intro source.\n\n${table
            ? `| Group | Result |\n| --- | --- |\n| Control | ${passage} |`
            : passage}`;
        const sentences = ['第一句译文。', ...(disjoint ? ['中间译文保持未选。'] : []), '第二句译文包含选中短语。'];
        const entries = [['Intro translated.'], table ? ['组别', '结果', '对照', ...sentences] : sentences];
        const expectedTexts = disjoint
            ? ['Original first sentence.', 'Original second sentence.'] : ['Original second sentence.'];
        const expectedRanges = expectedTexts.map(text => ({
            from: source.indexOf(text), to: source.indexOf(text) + text.length,
        }));
        const switches = [];
        const reveals = [];
        let currentView = initialView;
        const showView = next => {
            switches.push(next);
            currentView = next;
            editor.setDocument(documentOptions(next, hostsAt === 'document' ? hosts : {}));
        };
        const hosts = {
            revealTranslationSource: block => {
                reveals.push(block);
                showView('original');
                const ranges = (block.blocks?.length ? block.blocks : [block]).map(excerpt => ({
                    from: excerpt.sourceFrom, to: excerpt.sourceTo,
                }));
                editor.scrollToOffset(ranges[0].from);
                editor.flashRanges(ranges);
            },
            setTranslationView: showView,
        };
        const project = disjoint ? (range, index) => index === 1
            ? range.alignmentUnits.map((unit, unitIndex, units) => unitIndex === units.length - 1
                ? projectedUnit(range, unit.id, {
                    sourceRanges: expectedRanges,
                    translatedOffset: unit.translatedFrom - range.translatedFrom,
                    translatedLength: unit.translatedTo - unit.translatedFrom,
                }) : unit)
            : range.alignmentUnits : null;
        const { dom, document, editor, views, documentOptions } = openTranslationSelectionEditor(
            t, source, entries, initialView, hostsAt === 'constructor' ? hosts : {}, project
        );
        // CodeMirror's real measure needs Range geometry, which jsdom omits.
        dom.window.Range.prototype.getBoundingClientRect = function () {
            return rectangle(0, this.toString().length * 8, 20, 0);
        };
        dom.window.Range.prototype.getClientRects = function () {
            return [this.getBoundingClientRect()];
        };
        dom.window.scrollBy = () => {};
        if (hostsAt === 'document') editor.setDocument(documentOptions(initialView, hosts));
        const target = views.blockRanges[1];
        let translatedTop = 460;
        const view = mockTranslationViewport(document, position => {
            if (currentView === 'original') return 300;
            if (currentView === 'compare' && position >= target.comparisonSourceFrom
                && position < target.comparisonSourceTo) return 300;
            return translatedTop;
        });
        const requestMeasure = view.requestMeasure.bind(view);
        view.requestMeasure = request => {
            if (request?.read) request.write?.(request.read(view), view);
        };
        if (table) {
            const sourceCell = [...document.querySelectorAll('.cm-mktero-table table')][0].rows[1].cells[1];
            sourceCell.scrollIntoView = () => { view.scrollDOM.scrollTop = 175; };
        }
        selectEditorText(dom, document, '选中短语');
        await settleFrame(dom.window);
        const selection = document.getSelection();
        const originalRange = selection.getRangeAt(0);
        const saved = {
            scrollTop: view.scrollDOM.scrollTop,
            scrollLeft: view.scrollDOM.scrollLeft,
            startText: originalRange.startContainer.textContent,
            startOffset: originalRange.startOffset,
            endText: originalRange.endContainer.textContent,
            endOffset: originalRange.endOffset,
        };
        assert.equal(selection.toString(), '选中短语');
        assert.notEqual(selection.toString(), sentences.at(-1));
        translationResult(document);
        assert.equal(document.querySelector('.mktero-translation-source-text').textContent,
            expectedTexts.join('\n\n'));
        document.querySelector('[data-action="locate-source"]').click();
        const locatedView = initialView === 'translated' ? 'original' : 'compare';
        assert.equal(currentView, locatedView);
        assert.equal(editor.getMarkdown(), locatedView === 'original' ? source : views.comparisonMarkdown);
        assert.notEqual(view.scrollDOM.scrollTop, saved.scrollTop, 'locating really leaves the reading position');
        if (initialView === 'translated') {
            assert.deepEqual(switches, ['original']);
            assert.equal(reveals.length, 1);
            assert.equal(reveals[0].sourceFrom, expectedRanges[0].from);
            assert.equal(reveals[0].sourceTo, expectedRanges[0].to);
            assert.deepEqual(reveals[0].blocks.map(excerpt => ({
                from: excerpt.sourceFrom, to: excerpt.sourceTo,
            })), expectedRanges);
            const flashes = [...document.querySelectorAll('.cm-mktero-selection-flash')];
            assert.deepEqual(flashes.map(mark => mark.textContent), expectedTexts);
            if (table) {
                const tables = document.querySelectorAll('.cm-mktero-table table');
                assert.equal(tables.length, 1, 'the original document renders one source table');
                const originalCell = tables[0].rows[1].cells[1];
                assert.equal(originalCell.textContent, passage);
                assert.ok(flashes.every(mark => mark.closest('td') === originalCell),
                    'canonical source flashes must render inside the original GFM cell');
            }
            assert.equal(document.querySelector('.cm-mktero-translation-pair-translated'), null);
        }
        else assert.deepEqual(reveals, []);

        selection.removeAllRanges();
        document.dispatchEvent(new dom.window.Event('selectionchange'));
        await settleFrame(dom.window);
        if (progressive) {
            translatedTop += 80;
            const blocks = collectMarkdownTranslationBlocks(source);
            const translated = blocks.map((block, index) => alignedTranslationFor(block,
                index === 0 ? ['A much longer translation of the introduction.'] : sentences));
            Object.assign(views, createDocumentTranslationViews(source, blocks, translated));
            if (initialView === 'compare') editor.setDocument(documentOptions('compare'));
        }
        const back = document.querySelector('[data-action="return-to-translation"]');
        assert.ok(back);
        if (initialView === 'translated') {
            assert.ok(document.querySelector('.cm-mktero-selection-flash'),
                'return happens while the original source flash is still active');
        }
        // Use CodeMirror's real viewport measurement for the return.
        view.requestMeasure = requestMeasure;
        back.click();
        assert.equal(document.querySelector('.cm-mktero-selection-flash'), null,
            'switching back clears the source flash before it can map onto translated text');
        // Run the queued measure before the focus timer. Under load jsdom's
        // next animation frame can arrive after CodeMirror's 10 ms callback.
        view.measure();
        assert.equal(selection.toString(), '选中短语', 'the viewport measure restores the native range');
        // Let CodeMirror observe the native range before its 10 ms focus update.
        document.dispatchEvent(new dom.window.Event('selectionchange'));
        await new Promise(resolve => setTimeout(resolve, 10));
        await settleFrame(dom.window);

        assert.equal(document.querySelector('.cm-mktero-selection-flash'), null);
        assert.equal(currentView, initialView);
        assert.equal(editor.getMarkdown(), initialView === 'compare'
            ? views.comparisonMarkdown : views.translatedMarkdown);
        assert.deepEqual(switches, initialView === 'translated' ? ['original', 'translated'] : []);
        assert.equal(view.scrollDOM.scrollTop, saved.scrollTop + (progressive ? 80 : 0));
        assert.equal(view.scrollDOM.scrollLeft, saved.scrollLeft);
        assert.equal(document.activeElement, view.contentDOM);
        assert.equal(selection.rangeCount, 1);
        assert.equal(selection.toString(), '选中短语');
        const returned = selection.getRangeAt(0);
        assert.ok(view.contentDOM.contains(returned.startContainer));
        assert.ok(view.contentDOM.contains(returned.endContainer));
        assert.equal(returned.startContainer.textContent, saved.startText);
        assert.equal(returned.startOffset, saved.startOffset);
        assert.equal(returned.endContainer.textContent, saved.endText);
        assert.equal(returned.endOffset, saved.endOffset);
        if (table) assert.equal(returned.startContainer.parentElement.closest('td').cellIndex, 1);
        assert.equal(document.querySelector('[data-action="return-to-translation"]'), null);
    });
}

function mockTranslationViewport(document, lineTopAt) {
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    const viewport = rectangle(120, 400, 280, 0);
    view.scrollDOM.getBoundingClientRect = () => viewport;
    Object.defineProperty(view.scrollDOM, 'clientHeight', { value: viewport.height });
    view.scrollDOM.scrollTop = 420;
    Object.defineProperty(view, 'documentTop', {
        get: () => viewport.top - view.scrollDOM.scrollTop,
    });
    view.lineBlockAt = position => {
        const top = lineTopAt(position);
        return { top, bottom: top + 20 };
    };
    return view;
}

for (const [placement, firstLineTop, lastLineTop] of [
    ['above', 300, 320],
    ['below', 660, 680],
    ['partially visible', 390, 430],
]) {
    test(`locates a bilingual selection with its original ${placement}`, async t => {
        const hostReveals = [];
        const { dom, document, views } = openTranslationSelectionEditor(
            t, 'Intro.\n\nThe first source line\nand the last source line.',
            ['This long introduction shifts comparison offsets beyond the source.', '译文在这里。'],
            'compare', { revealTranslationSource: block => hostReveals.push(block) },
            range => [projectedUnit(range)]
        );
        const { comparisonSourceFrom: from, comparisonSourceTo: to } = views.blockRanges[1];
        const lineBreak = views.comparisonMarkdown.indexOf('\n', from);
        // Only the displayed original sits at these heights. The translation
        // and the positions corresponding to canonical offsets stay visible.
        const view = mockTranslationViewport(document, position => (
            position < from || position >= to ? 460
                : position <= lineBreak ? firstLineTop : lastLineTop
        ));
        selectEditorText(dom, document, '译文在这里');
        await settleFrame(dom.window);
        await settle();

        assert.equal(document.querySelector('.mktero-translation-source-text').textContent,
            'The first source line\nand the last source line.');
        assert.equal(document.querySelector('.mktero-translation-source-direction'), null);
        const locate = document.querySelector('[data-action="locate-source"]');
        assert.ok(locate, 'the preview can locate every original placement');
        view.requestMeasure = request => {
            if (request?.read) request.write?.(request.read(view), view);
        };
        locate.click();
        assert.equal(view.scrollDOM.scrollTop,
            firstLineTop - (view.scrollDOM.clientHeight - 20) / 2);
        assert.deepEqual(hostReveals, [], 'the action stays in the comparison view');
        assert.equal(document.querySelector('.mktero-translation-source-popup'), null);
        assert.ok(document.querySelector('[data-action="return-to-translation"]'));
    });
}

test('opens preview and saves a new selection after scrolling the comparison original into view', async t => {
    const source = 'The original passage.';
    const translated = '选中的译文。';
    const created = [];
    const { dom, document, views } = openTranslationSelectionEditor(
        t, source, [translated], 'compare', {
            createMarkdownAnnotation: async (annotation, context) => {
                created.push({ annotation, context });
                return annotation;
            },
        }, range => [projectedUnit(range)]
    );
    const { comparisonSourceFrom, comparisonSourceTo } = views.blockRanges[0];
    const view = mockTranslationViewport(document, position => (
        position >= comparisonSourceFrom && position < comparisonSourceTo ? 350 : 460
    ));
    selectEditorText(dom, document, '选中');
    await settleFrame(dom.window);
    assert.ok(document.querySelector('[data-action="locate-source"]'));
    assert.equal(document.querySelector('.mktero-translation-source-text').textContent, source);

    view.scrollDOM.scrollTop = 330;
    view.scrollDOM.dispatchEvent(new dom.window.Event('scroll'));
    await settleFrame(dom.window);

    assert.equal(document.getSelection().toString(), '选中');
    assert.ok(document.querySelector('.mktero-translation-source-popup'));
    view.contentDOM.dispatchEvent(new dom.window.WheelEvent('wheel', { bubbles: true }));
    assert.equal(document.querySelector('.mktero-translation-source-popup'), null);
    selectEditorText(dom, document, '译文');
    await settleFrame(dom.window);
    assert.ok(document.querySelector('[data-action="locate-source"]'));
    assert.equal(document.querySelector('.mktero-translation-source-text').textContent, source);
    const annotate = translationResult(document).querySelector('[data-action="annotation-type-highlight"]');
    assert.ok(annotate, 'scrolling keeps the source annotation action available in the preview');
    assert.equal(annotate.disabled, false);
    annotate.click();
    await settle();
    assert.equal(created.length, 1);
    assert.deepEqual(created[0].annotation.ranges, [{ from: 0, to: source.length }]);
    assert.deepEqual(created[0].context, { side: 'source', rangesAreSource: true });
});

test('reading selection protects a drag, native range and open actions until dismissal', t => {
    const dom = new JSDOM('<div id="editor"></div>', { pretendToBeVisual: true });
    const { document } = dom.window;
    let changes = 0;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'), initialMarkdown: 'Selection text.',
        createMarkdownAnnotation: assert.fail,
        onReadingSelectionChange: () => { changes++; },
    });
    t.after(() => {
        editor.destroy();
        dom.window.close();
    });
    const text = textNodeContaining(document.querySelector('.cm-content'), 'Selection text.');
    assert.equal(editor.hasReadingSelection(), false);
    const pointer = { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
    text.parentElement.dispatchEvent(new dom.window.PointerEvent('pointerdown', pointer));
    assert.equal(editor.hasReadingSelection(), true);
    dom.window.dispatchEvent(new dom.window.PointerEvent('pointerup', pointer));
    assert.equal(editor.hasReadingSelection(), false);
    assert.ok(changes > 0);
    const range = document.createRange();
    range.selectNodeContents(text);
    document.getSelection().addRange(range);
    assert.equal(editor.hasReadingSelection(), true);
    text.parentElement.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
    const actions = document.querySelector('.mktero-markdown-selection-actions');
    assert.ok(actions);
    document.getSelection().removeAllRanges();
    assert.equal(editor.hasReadingSelection(), true);
    const previous = changes;
    actions.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(editor.hasReadingSelection(), false);
    assert.ok(changes > previous);
});

test('measures viewport bands inside document padding, excluding the render buffer', t => {
    const dom = new JSDOM('<div id="editor"></div>', { pretendToBeVisual: true });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({ parent: document.querySelector('#editor'), initialMarkdown: 'Text.' });
    t.after(() => dom.window.close());
    t.after(() => editor.destroy());
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    assert.equal(editor.measureReadingWindow(), null);
    Object.defineProperty(view.scrollDOM, 'clientHeight', { value: 100 });
    Object.defineProperty(view, 'contentHeight', { value: 400 });
    Object.defineProperty(view, 'documentPadding', { value: { top: 48, bottom: 52 } });
    view.lineBlockAtHeight = height => ({ from: height, to: height + 1 });
    view.scrollDOM.scrollTop = 168;
    assert.deepEqual(editor.measureReadingWindow(), {
        visible: { from: 120, to: 220 }, above: { from: 70, to: 120 }, below: { from: 220, to: 300 },
    });
    document.querySelector('#editor').remove();
    assert.equal(editor.measureReadingWindow(), null);
});
