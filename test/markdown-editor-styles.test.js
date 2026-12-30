import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ZOTERO_ANNOTATION_COLORS } from '../src/core/pdf-annotation.js';
import { MARKDOWN_TOOLBAR_EXPORT_FOLD_WIDTH } from '../src/ui/markdown-window.js';

const MARKDOWN_STYLES = readFileSync(
    new URL('../ui/markdown.css', import.meta.url),
    'utf8'
);

function ruleBody(selector) {
    return ruleBodies(selector)[0];
}

function ruleBodies(selector) {
    const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = [...MARKDOWN_STYLES.matchAll(
        new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`, 'g')
    )];
    assert.ok(matches.length, `Missing CSS rule: ${selector}`);
    return matches.map(match => match[1]);
}

function lastRuleBody(selector) {
    return ruleBodies(selector).at(-1);
}

function pixelDeclaration(body, property) {
    const escapedProperty = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = body.match(new RegExp(`${escapedProperty}:\\s*(\\d+)px`));
    assert.ok(match, `Missing pixel declaration: ${property}`);
    return Number(match[1]);
}

function rgb(hex) {
    return hex.slice(1).match(/../g).map(channel => parseInt(channel, 16));
}

function luminance(channels) {
    const [r, g, b] = channels.map(byte => {
        const x = byte / 255;
        return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
    const x = luminance(a);
    const y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function mixColors(foreground, background, opacity) {
    return foreground.map((value, index) => Math.round(
        opacity * value + (1 - opacity) * background[index]
    ));
}

test('reserves touch drags only on the annotation surface', () => {
    assert.match(MARKDOWN_STYLES,
        /\.markdown-editor-host\[data-annotation-tool\][^{]*\.cm-line[^{]*\{[^}]*touch-action:\s*none/);
    for (const selector of ['.cm-scroller', '.cm-content']) {
        assert.doesNotMatch(ruleBody('.markdown-editor-host > .cm-editor ' + selector), /touch-action:\s*none/);
    }
});

test('keeps text legible over annotations and overlapping search matches', () => {
    const active = ruleBody('.markdown-editor-host > .cm-editor .cm-mktero-search-match.is-active');
    const opacity = Number(active.match(/var\(--warning\) (\d+)%/)[1]) / 100;
    for (const id of ['soft', 'white', 'snow', 'sepia', 'dark']) {
        const body = ruleBody("[data-paper='" + id + "']");
        function read(name) {
            const property = new RegExp('--paper-' + name + ':\\s*(#[a-f0-9]{6})', 'i');
            return rgb(body.match(property)[1]);
        }
        const paper = read('bg');
        const panel = read('panel');
        const colors = [read('fg'), read('muted'), read('link')];
        const scope = id === 'dark'
            ? ".mktero-tab-view[data-reader-scheme='dark']"
            : '.mktero-tab-view[data-paper]';
        const search = rgb(ruleBody(scope).match(/--warning: (#[a-f0-9]{6})/i)[1]);
        assert.ok(contrast(colors[0], paper) >= 7, id);
        if (id === 'white') {
            assert.deepEqual(paper, [255, 255, 255]);
            assert.deepEqual(colors[0], [0, 0, 0]);
        }
        for (const color of colors) {
            assert.ok(contrast(color, paper) >= 4.5, id);
            assert.ok(contrast(color, panel) >= 4.5, id + ' side panels');
        }
        for (const mark of ZOTERO_ANNOTATION_COLORS) {
            const marker = rgb(mark.value);
            const fill = mixColors(marker, paper, 0.24);
            for (const color of colors) {
                assert.ok(contrast(color, fill) >= 4.5, id + ' ' + mark.name);
            }
            const searchOverMark = mixColors(search, fill, opacity);
            const markOverSearch = mixColors(marker, mixColors(search, paper, opacity), 0.24);
            assert.ok(contrast(colors[0], searchOverMark) >= 4.5, id + ' ' + mark.name);
            assert.ok(contrast(colors[0], markOverSearch) >= 4.5, id + ' ' + mark.name);
        }
    }
    assert.match(active, /, transparent\)/);
});

test('uses balanced typography for long-form Markdown', () => {
    const host = ruleBody(':host');

    assert.match(host, /--reader-width:\s*80rem/);
    assert.match(host, /--reader-font-size:\s*18px/);
    assert.match(host, /--reader-line-height:\s*1\.78/);
    assert.match(host, /--reader-text-align:\s*start/);
    assert.match(host, /--reader-text:\s*#2c3238/);
    assert.match(
        host,
        /--reader-font:\s*"STIX Two Text",\s*"Noto Serif SC",\s*ui-serif,\s*"Iowan Old Style",\s*Charter,\s*"Bitstream Charter",\s*Georgia,\s*serif/
    );

    const editor = lastRuleBody('.markdown-editor-host > .cm-editor');
    assert.match(editor, /color:\s*var\(--reader-text\)/);

    const snapshot = ruleBody('.markdown-snapshot-host');
    assert.match(snapshot, /color:\s*var\(--reader-text\)/);

    const sharedTypography = ruleBody([
        '.markdown-snapshot-host,',
        '.markdown-editor-host > .cm-editor',
    ].join('\n'));
    assert.match(sharedTypography, /font-weight:\s*var\(--reader-font-weight,\s*400\)/);
    assert.match(sharedTypography, /font-kerning:\s*normal/);
    assert.match(sharedTypography, /font-optical-sizing:\s*auto/);
    assert.match(
        sharedTypography,
        /font-variant-numeric:\s*oldstyle-nums proportional-nums/
    );
    assert.match(sharedTypography, /text-wrap:\s*pretty/);
    assert.doesNotMatch(MARKDOWN_STYLES, /text-rendering:\s*optimizeLegibility/);
});

test('keeps text, figures, tables, and code on one column edge', () => {
    // Body text must not carry its own narrower max-width: a column that is
    // wider than the text leaves figures and tables sticking out past it.
    assert.doesNotMatch(MARKDOWN_STYLES, /reader-text-measure|reader-measure/);
    const editorLine = ruleBody('.markdown-editor-host > .cm-editor .cm-line');
    assert.doesNotMatch(editorLine, /max-width/);

    const content = ruleBody('.markdown-editor-host > .cm-editor .cm-content');
    assert.match(content, /width:\s*calc\(100% - 48px\)/);
    assert.match(content, /max-width:\s*var\(--reader-width\)/);
    const snapshot = ruleBody('.markdown-snapshot-host');
    assert.match(snapshot, /width:\s*calc\(100% - 48px\)/);
    assert.match(snapshot, /max-width:\s*var\(--reader-width\)/);
});

test('sets data numerals in tables with lining tabular figures', () => {
    const tableSelectors = [
        '.markdown-editor-host > .cm-editor .cm-mktero-table table,\n'
            + '.markdown-editor-host > .cm-editor .cm-mktero-html-block table',
        '.markdown-snapshot-host table',
        '.mktero-table-preview-viewport table',
        '.markdown-editor-host > .cm-editor .cm-mktero-image .mktero-figure-table-panel table',
        '.mktero-figure-preview-viewport .mktero-figure-table-panel table',
    ];
    for (const selector of tableSelectors) {
        assert.match(
            ruleBody(selector),
            /font-variant-numeric:\s*lining-nums tabular-nums/,
            selector
        );
    }
    assert.match(
        ruleBody('.page-marker'),
        /font-variant-numeric:\s*lining-nums/
    );
    // Running text keeps old-style figures.
    assert.match(
        ruleBody('.markdown-snapshot-host,\n.markdown-editor-host > .cm-editor'),
        /font-variant-numeric:\s*oldstyle-nums proportional-nums/
    );
});

test('draws reading progress as a non-interactive bar inside the reading pane', () => {
    const bar = ruleBody('.markdown-reading-progress');
    assert.match(bar, /position:\s*absolute/);
    assert.match(bar, /inset-block-end:\s*0/);
    assert.match(bar, /pointer-events:\s*none/);
    assert.equal(pixelDeclaration(bar, 'height'), 3);

    const fill = ruleBody('.markdown-reading-progress-bar');
    assert.match(fill, /width:\s*0/);
    assert.match(fill, /background:[^;]*var\(--accent\)/);
    // The bar is set directly from scroll position and has no transition to
    // suppress, so it needs no reduced-motion rule.
    assert.doesNotMatch(bar + fill, /transition|animation/);

    // The layout it sits in must be its positioning context.
    assert.match(ruleBody('.markdown-reading-layout'), /position:\s*relative/);
});

test('hides back, forward, and progress chrome in focus mode', () => {
    const focusRules = MARKDOWN_STYLES.match(
        /(?:\.mktero-tab-view\.is-focus-mode [^{,]+,\s*)+[^{]*\{[^}]*display:\s*none\s*!important/
    )?.[0] ?? '';
    for (const selector of [
        '.markdown-reader-navigation-back',
        '.markdown-reader-navigation-forward',
        '.markdown-reading-progress',
        '.markdown-citation-graph-toggle',
        '.markdown-export-actions',
        '.markdown-reader-action--primary',
    ]) {
        assert.ok(
            focusRules.includes(`.mktero-tab-view.is-focus-mode ${selector}`),
            `${selector} must be hidden in focus mode`
        );
    }
    // The thumbnail switch lives in the Typography panel, which stays
    // available in focus mode.
    assert.doesNotMatch(focusRules, /source-peek/);
    const focusResources = ruleBody(
        '.mktero-tab-view.is-focus-mode .markdown-reader-resources'
    );
    assert.match(focusResources, /margin-inline-start:\s*0/);
    assert.match(focusResources, /border-inline-end:\s*0/);
});

test('groups toolbar resources and document actions with dividers', () => {
    const resources = ruleBodies('.markdown-reader-resources')
        .find(body => /display:\s*flex/.test(body));
    assert.ok(resources, 'Missing the base resources rule');
    assert.match(resources, /margin-inline-start:\s*auto/);
    const divided = ruleBody('.markdown-reader-resources.has-document-actions');
    assert.match(divided, /border-inline-end:\s*1px solid var\(--border-subtle\)/);
    assert.match(
        MARKDOWN_STYLES,
        /\.markdown-reader-resources:not\(\[hidden\]\) ~ \.markdown-reader-action--primary[^{]*\{[^}]*margin-inline-start:\s*0/
    );
    const divider = ruleBody('.markdown-toolbar-divider');
    assert.match(divider, /width:\s*1px/);
    assert.match(divider, /background:\s*var\(--border-subtle\)/);

    // A rule only between visible groups, never above the first one.
    const separated = ruleBody(
        '.markdown-reader-action-group:not([hidden])\n'
            + '    ~ .markdown-reader-action-group:not([hidden])'
    );
    assert.match(separated, /border-top:\s*1px solid var\(--border-subtle\)/);
    assert.match(ruleBody('.markdown-reader-action-group'), /display:\s*grid/);

    // The GitHub popup opens toward the reading area from the toolbar end.
    const githubMenu = ruleBody('.markdown-github-repos-menu');
    assert.match(githubMenu, /right:\s*0/);
    assert.doesNotMatch(githubMenu, /left:\s*0/);
});

test('opens Save and export as its own toolbar popover', () => {
    const wrapper = ruleBodies('.markdown-export-actions')
        .find(body => /position:\s*relative/.test(body));
    assert.ok(wrapper, 'Missing the Save and export wrapper rule');
    assert.match(wrapper, /align-self:\s*stretch/);
    assert.match(wrapper, /margin-inline-start:\s*auto/);
    const menu = ruleBody('.markdown-export-actions .markdown-export-action-menu');
    assert.match(menu, /top:\s*calc\(100% \+ 12px\)/);
    assert.match(menu, /right:\s*0/);

    // Each toggle opens only its own menu; the export menu sits inside the
    // toolbar, so a descendant selector would open both.
    const open = MARKDOWN_STYLES.match(
        /\.markdown-reader-actions\.is-open > \.markdown-reader-action-menu,\s*\.markdown-export-actions\.is-open > \.markdown-reader-action-menu\s*\{([^}]*)\}/
    )?.[1] ?? '';
    assert.match(open, /visibility:\s*visible/);
    assert.doesNotMatch(
        MARKDOWN_STYLES,
        /\.markdown-reader-actions\.is-open \.markdown-reader-action-menu/
    );
    assert.match(
        MARKDOWN_STYLES,
        /\.markdown-export-actions:not\(\[hidden\]\) ~ \.markdown-reader-action--primary\s*\{[^}]*margin-inline-start:\s*0/
    );
    assert.match(
        ruleBody('.markdown-toolbar-export-busy-icon'),
        /animation:\s*mktero-spin/
    );
    assert.match(
        ruleBody('.markdown-toolbar-export-toggle.is-busy:disabled'),
        /opacity:\s*1/
    );
    // The button folds away before the toolbar reaches the compact width
    // that drops its dividers, so the two steps never fight over one width.
    const compact = Number(MARKDOWN_STYLES.match(
        /@container markdown-reader \(max-width: (\d+)px\)\s*\{\s*\.markdown-reader-toolbar/
    )?.[1]);
    assert.equal(compact, 620);
    assert.ok(MARKDOWN_TOOLBAR_EXPORT_FOLD_WIDTH > compact);
});

test('styles the PDF thumbnail preference as a switch and the banner exit', () => {
    const row = ruleBody('.markdown-typography-switch-row');
    assert.match(row, /grid-template-columns:\s*minmax\(0, 1fr\) auto/);
    const track = ruleBody('.markdown-source-peek-switch');
    assert.match(track, /border-radius:\s*999px/);
    const on = ruleBody(
        '.markdown-source-peek-switch[aria-pressed=\'true\']\n'
            + '    .markdown-source-peek-switch-thumb'
    );
    assert.match(on, /transform:\s*translateX\(14px\)/);
    assert.match(
        MARKDOWN_STYLES,
        /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.markdown-source-peek-switch,[\s\S]*transition:\s*none/
    );

    const banner = ruleBody('.markdown-correction-banner');
    assert.match(banner, /display:\s*flex/);
    assert.match(banner, /flex-wrap:\s*wrap/);
    const finish = ruleBody('.markdown-correction-finish');
    assert.match(finish, /flex:\s*0 0 auto/);
    assert.match(
        ruleBody('.markdown-correction-finish:disabled'),
        /opacity:\s*0\.55/
    );
});

test('gives the notes resize handle a grabbable target without covering the scrollbar', () => {
    // The handle's own box stays 3px wide and starts 4px inside the edge, so
    // the strip next to the editor scrollbar is never covered.
    const handle = ruleBody('.markdown-notes-resizer');
    assert.match(handle, /inset-inline-start:\s*4px/);
    assert.match(handle, /inset-inline-end:\s*0/);

    // The extra reach goes right, into the notes panel, from the handle's
    // trailing edge. It must not extend left toward the scrollbar.
    const reach = ruleBody('.markdown-notes-resizer::after');
    assert.match(reach, /position:\s*absolute/);
    assert.match(reach, /inset-inline:\s*100%\s+-6px/);

    // The 3px handle leaves no room for the shared 2px side insets.
    assert.match(
        ruleBody('.markdown-notes-resizer::before'),
        /inset-inline:\s*0/
    );
});

test('renders conversion notices as compact overlay toasts', () => {
    const view = ruleBody('.mktero-tab-view');
    assert.match(view, /position:\s*relative/);

    const message = ruleBody('.message');
    assert.match(message, /position:\s*absolute/);
    assert.match(message, /top:\s*12px/);
    assert.match(message, /left:\s*50%/);
    assert.match(message, /width:\s*fit-content/);
    assert.match(message, /max-width:\s*min\(680px, calc\(100% - 32px\)\)/);
    assert.match(message, /transform:\s*translateX\(-50%\)/);
    assert.match(message, /z-index:\s*20/);
});

test('styles confirmations as Mktero modal surfaces with explicit action tones',
    () => {
        const backdrop = ruleBody('.mktero-confirmation-backdrop');
        const dialog = ruleBody('.mktero-confirmation-dialog');
        const button = ruleBody('.mktero-confirmation-button');
        const danger = ruleBody(
            '.mktero-confirmation-button--confirm[data-tone="danger"]'
        );

        assert.match(backdrop, /position:\s*absolute/);
        assert.match(backdrop, /background:\s*rgb\(/);
        assert.match(dialog, /background:\s*var\(--surface-raised\)/);
        assert.match(dialog, /border:\s*1px solid var\(--border\)/);
        assert.match(dialog, /border-radius:\s*var\(--radius-lg\)/);
        assert.match(dialog, /box-shadow:\s*var\(--shadow-popover\)/);
        assert.match(button, /min-height:\s*34px/);
        assert.match(danger, /background:\s*var\(--error\)/);
        assert.match(MARKDOWN_STYLES,
            /\.mktero-confirmation-button:focus-visible[\s\S]*?outline:\s*2px solid/);
    });

test('article layout outranks the CodeMirror adopted base theme', () => {
    const scroller = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-scroller'
    );
    assert.match(scroller, /font-family:\s*inherit/);
    assert.match(scroller, /line-height:\s*inherit/);
    assert.match(scroller, /overflow-x:\s*hidden/);
    assert.match(scroller, /overflow-y:\s*auto/);

    const content = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-content'
    );
    assert.match(content, /width:\s*calc\(100% - 48px\)/);
    assert.match(content, /max-width:\s*var\(--reader-width\)/);
    assert.match(content, /flex:\s*0 0 auto/);
    assert.match(content, /padding:\s*48px 0 80px/);

    const line = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-line'
    );
    assert.match(line, /padding-inline:\s*0/);

    const heading = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-heading'
    );
    assert.match(heading, /font-weight:\s*700/);
    assert.match(heading, /line-height:\s*1\.25/);
});

test('keeps the reader toolbar above content without covering it', () => {
    const toolbar = ruleBody('.markdown-reader-toolbar');
    const translatingToolbar = ruleBody(
        '.markdown-reader-toolbar.is-translating'
    );
    const readerControls = ruleBody('.markdown-reader-controls');
    const translationControls = ruleBody('.markdown-translation-controls');
    const fontFamily = ruleBody('.markdown-reader-font-family');
    const editorHost = ruleBody('.markdown-editor-host');

    assert.match(toolbar, /--toolbar-control-gap:\s*10px/);
    assert.match(toolbar, /position:\s*relative/);
    assert.match(toolbar, /flex:\s*0 0 auto/);
    assert.match(toolbar, /flex-wrap:\s*nowrap/);
    assert.match(translatingToolbar, /flex-wrap:\s*nowrap/);
    assert.match(toolbar, /min-height:\s*44px/);
    assert.match(toolbar, /padding:\s*4px 12px/);
    assert.match(toolbar, /border-bottom:\s*1px solid var\(--border-subtle\)/);
    assert.doesNotMatch(toolbar, /position:\s*absolute/);
    assert.match(
        readerControls,
        /gap:\s*var\(--toolbar-control-gap\)/
    );
    assert.match(
        translationControls,
        /gap:\s*var\(--toolbar-control-gap\)/
    );
    assert.doesNotMatch(translationControls, /margin-inline-start:\s*auto/);
    assert.doesNotMatch(translationControls, /padding-inline-start/);
    assert.doesNotMatch(translationControls, /border-inline-start/);
    assert.doesNotMatch(fontFamily, /padding-inline-start/);
    assert.doesNotMatch(fontFamily, /border-inline-start/);
    assert.doesNotMatch(MARKDOWN_STYLES, /\.markdown-translation-separator/);
    assert.match(editorHost, /flex:\s*1 1 auto/);
    assert.match(editorHost, /overflow:\s*hidden/);
});

test('keeps block correction actions compact and above the editor', () => {
    const toolbar = ruleBody('.mktero-correction-editor-toolbar');
    const button = ruleBody('.mktero-correction-editor-button');
    const status = ruleBody('.mktero-correction-editor-status');
    const deleted = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-deleted-correction'
    );

    assert.match(toolbar, /position:\s*absolute/);
    assert.match(toolbar, /display:\s*flex/);
    assert.match(toolbar, /z-index:\s*4/);
    assert.match(toolbar, /flex-wrap:\s*wrap/);
    assert.match(button, /flex:\s*0 0 auto/);
    assert.match(button, /white-space:\s*nowrap/);
    assert.match(status, /overflow:\s*hidden/);
    assert.match(status, /text-overflow:\s*ellipsis/);
    assert.match(deleted, /display:\s*flex/);
    assert.match(deleted, /border:\s*1px dashed/);
    assert.match(deleted, /min-height:\s*36px/);
});

test('keeps block correction actions inside the reading pane', () => {
    const toolbar = ruleBody('.mktero-correction-editor-toolbar');
    assert.match(toolbar, /inset-inline-end:\s*16px/);
    assert.match(toolbar, /max-width:\s*calc\(100% - 32px\)/);
});

test('keeps the deleted-correction undo prompt usable with long copy', () => {
    const undo = ruleBody('.markdown-correction-undo');
    const message = ruleBody('.markdown-correction-undo-message');

    assert.match(undo, /max-width:\s*calc\(100% - 36px\)/);
    assert.match(undo, /flex-wrap:\s*wrap/);
    assert.match(message, /overflow-wrap:\s*anywhere/);
});

test('styles the reader font picker as part of the top toolbar', () => {
    const picker = ruleBody('.markdown-reader-font-picker');
    const trigger = ruleBody('.markdown-reader-font-select');
    const options = ruleBody('.markdown-reader-font-options');
    const option = ruleBody('.markdown-reader-font-option');

    assert.doesNotMatch(MARKDOWN_STYLES, /\.markdown-reader-font-label/);
    assert.match(picker, /position:\s*relative/);
    assert.match(picker, /width:\s*100%/);
    assert.match(trigger, /display:\s*flex/);
    assert.match(trigger, /height:\s*32px/);
    assert.match(trigger, /border:\s*1px\s+solid\s+var\(--border\)/);
    assert.match(trigger, /cursor:\s*pointer/);
    assert.match(options, /display:\s*grid/);
    assert.match(options, /position:\s*absolute/);
    assert.match(options, /box-shadow:\s*var\(--shadow-popover\)/);
    assert.match(options, /background:\s*color-mix/);
    assert.match(option, /grid-template-columns:\s*14px\s+minmax\(0,\s*1fr\)/);
    assert.match(option, /cursor:\s*pointer/);
});

test('wide Markdown tables scroll inside the aligned reading column', () => {
    const tableFrame = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-table,',
        '.markdown-editor-host > .cm-editor .cm-mktero-html-table',
    ].join('\n'));
    assert.match(tableFrame, /width:\s*100%/);
    assert.match(tableFrame, /max-width:\s*100%/);
    assert.match(tableFrame, /overflow-x:\s*auto/);
    assert.match(tableFrame, /overflow-y:\s*hidden/);
    assert.match(tableFrame, /overscroll-behavior-x:\s*contain/);
    assert.match(tableFrame, /scrollbar-width:\s*thin/);
    assert.match(tableFrame, /border-radius:\s*var\(--radius-md\)/);

    const tables = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-table table,',
        '.markdown-editor-host > .cm-editor .cm-mktero-html-block table',
    ].join('\n'));
    assert.match(tables, /width:\s*100%/);
    assert.match(tables, /min-width:\s*100%/);
    assert.match(tables, /max-width:\s*none/);
    assert.match(tables, /table-layout:\s*auto/);
    assert.match(tables, /font-size:\s*var\(--reader-table-font-size\)/);

    const cells = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-table th,',
        '.markdown-editor-host > .cm-editor .cm-mktero-table td,',
        '.markdown-editor-host > .cm-editor .cm-mktero-html-block th,',
        '.markdown-editor-host > .cm-editor .cm-mktero-html-block td',
    ].join('\n'));
    assert.match(cells, /min-width:\s*0/);
    assert.match(cells, /overflow-wrap:\s*anywhere/);
    assert.match(cells, /word-break:\s*break-word/);
    assert.match(cells, /white-space:\s*normal/);
});

test('keeps inline math inside the prose line box', () => {
    const inlineMath = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-math'
    );
    assert.match(inlineMath, /display:\s*inline-block/);
    assert.match(inlineMath, /line-height:\s*1\.2/);
    assert.match(inlineMath, /vertical-align:\s*-0\.1em/);

    const displayMath = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display'
    );
    assert.doesNotMatch(displayMath, /line-height/);
    assert.doesNotMatch(displayMath, /background\s*:/);
});

test('keeps rendered display math spacing inside the CodeMirror block widget', () => {
    const displayMath = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display'
    );
    assert.match(displayMath, /display:\s*flow-root/);
    assert.match(displayMath, /width:\s*100%/);
    assert.match(displayMath, /box-sizing:\s*border-box/);
    assert.doesNotMatch(displayMath, /margin:/);
    assert.match(displayMath, /-moz-user-select:\s*text/);
    assert.match(displayMath, /user-select:\s*text/);

    const inner = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display .math.math-display'
    );
    assert.match(inner, /margin:\s*24px 0/);

    const math = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display math'
    );
    assert.match(math, /display:\s*inline/);
    assert.match(math, /-moz-user-select:\s*text/);
    assert.match(math, /user-select:\s*text/);

    const taggedMath = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display .math.math-display-tagged'
    );
    assert.match(taggedMath, /position:\s*relative/);
    assert.match(taggedMath, /width:\s*100%/);

    const taggedMathML = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display .math.math-display-tagged math,',
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display .math.math-display-native-tagged math',
    ].join('\n'));
    assert.match(taggedMathML, /width:\s*100%/);

    const taggedTable = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display .math.math-display-tagged math > semantics > mtable,',
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display .math.math-display-native-tagged math > semantics > mtable',
    ].join('\n'));
    assert.match(taggedTable, /width:\s*100%/);

    const equationNumber = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display .math.math-display-tagged math > semantics > mtable > mtr > mtd:last-child'
    );
    assert.match(equationNumber, /display:\s*none/);

    const equationNumberMarkup = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display .math.math-display-tagged .math-display-equation-number'
    );
    assert.match(equationNumberMarkup, /position:\s*absolute/);
    assert.match(equationNumberMarkup, /inset-inline-end:\s*0/);
    assert.match(equationNumberMarkup, /top:\s*50%/);
    assert.match(equationNumberMarkup, /transform:\s*translateY\(-50%\)/);

    const annotation = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-math annotation,',
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display annotation',
    ].join('\n'));
    assert.match(annotation, /display:\s*none/);

    const mark = ruleBody('.markdown-editor-host > .cm-editor .cm-mktero-math-display .cm-mktero-pdf-annotation');
    assert.doesNotMatch(mark, /\b(?:padding|margin|line-height|font-size):/);
    assert.match(mark, /text-decoration-line:\s*none/);
    const underline = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display .cm-mktero-pdf-annotation--underline',
        '    :is(math > semantics, .math-display-equation-number, .math-fallback)',
    ].join('\n'));
    assert.match(underline, /box-shadow:\s*0 2px 0 var\(--mktero-math-underline-color\)/);
});

test('reveals the formula and table copy actions on hover or focus', () => {
    const displayMath = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-math-display'
    );
    assert.match(displayMath, /position:\s*relative/);

    const snapshotMath = ruleBody(
        '.markdown-snapshot-host .cm-mktero-math-block'
    );
    assert.match(snapshotMath, /position:\s*relative/);

    const snapshotTable = ruleBody(
        '.markdown-snapshot-host .cm-mktero-table-copy-block'
    );
    assert.match(snapshotTable, /position:\s*relative/);

    const toolbar = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-math-toolbar,',
        '.markdown-editor-host > .cm-editor .cm-mktero-table-toolbar,',
        '.markdown-snapshot-host .cm-mktero-math-toolbar,',
        '.markdown-snapshot-host .cm-mktero-table-toolbar',
    ].join('\n'));
    assert.match(toolbar, /position:\s*absolute/);
    assert.match(toolbar, /opacity:\s*0/);
    assert.match(toolbar, /pointer-events:\s*none/);

    // The hidden action stays reachable by keyboard, so focus must reveal it.
    const revealed = ruleBody(
        '.markdown-snapshot-host .cm-mktero-table-toolbar:focus-within'
    );
    assert.match(revealed, /opacity:\s*1/);
    assert.match(revealed, /pointer-events:\s*auto/);

    const copy = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-math-copy,',
        '.markdown-editor-host > .cm-editor .cm-mktero-table-copy,',
        '.markdown-snapshot-host .cm-mktero-math-copy,',
        '.markdown-snapshot-host .cm-mktero-table-copy',
    ].join('\n'));
    assert.match(copy, /cursor:\s*pointer/);
    assert.match(copy, /background:\s*var\(--surface-raised\)/);
});

test('keeps rendered figure spacing inside the CodeMirror block widget', () => {
    const image = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-image'
    );
    assert.match(image, /display:\s*flow-root/);

    const figure = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-image .mktero-figure'
    );
    assert.match(figure, /margin:\s*16px 0 18px/);
});

test('scales figure and table captions with reading settings independently of notes', () => {
    const host = ruleBody(':host');
    assert.ok(host.includes('--reader-academic-caption-font-size: max(14px, calc(var(--reader-font-size) * 0.9))'));
    assert.ok(host.includes('--reader-academic-caption-line-height: clamp(1.45, calc(var(--reader-line-height) - 0.18), 1.8)'));

    const caption = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-image .mktero-figure figcaption,',
        '.markdown-editor-host > .cm-editor .cm-mktero-table table caption,',
        '.markdown-editor-host > .cm-editor .cm-mktero-html-block table caption,',
        '.markdown-editor-host > .cm-editor .cm-line.cm-mktero-caption-line,',
        '.markdown-editor-host > .cm-editor .cm-line.cm-mktero-table-caption-line,',
        '.markdown-snapshot-host figcaption,',
        '.markdown-snapshot-host table caption',
    ].join('\n'));
    assert.match(caption, /font-size:\s*var\(--reader-academic-caption-font-size\)/);
    assert.match(caption, /line-height:\s*var\(--reader-academic-caption-line-height\)/);
    assert.match(caption, /color:\s*color-mix\(in srgb, var\(--reader-text\) 67%, var\(--muted\)\)/);
    assert.match(caption, /inline-size:\s*fit-content/);
    assert.match(caption, /max-inline-size:\s*100%/);
    assert.match(caption, /margin-inline:\s*auto/);
    assert.match(caption, /text-align:\s*var\(--reader-academic-caption-align, var\(--reader-text-align\)\)/);
    assert.match(caption, /text-align-last:\s*start/);
    assert.match(caption, /overflow-wrap:\s*anywhere/);
    assert.doesNotMatch(caption, /background\s*:/);
    assert.match(
        MARKDOWN_STYLES,
        /@container markdown-reader \(max-width: 720px\)\s*\{\s*\.markdown-paper\s*\{[^}]*--reader-academic-caption-align:\s*start/
    );

    const note = ruleBody('.markdown-editor-host > .cm-editor .cm-line.cm-mktero-note');
    assert.match(note, /font-size:\s*var\(--reader-caption-font-size\)/);
    assert.match(note, /line-height:\s*var\(--reader-caption-line-height\)/);
});

test('aligns bilingual captions on one edge and closes the gap below the source figure', () => {
    const figure = ruleBody('.markdown-editor-host > .cm-editor .cm-mktero-caption-pair .mktero-figure');
    assert.match(figure, /margin-bottom:\s*0/);
    const captions = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-caption-pair .mktero-figure figcaption,',
        '.markdown-editor-host > .cm-editor .cm-line.cm-mktero-caption-line',
    ].join('\n'));
    assert.match(captions, /inline-size:\s*auto/);
    assert.match(captions, /padding-inline:\s*13px 10px !important/);
    const gap = ruleBody('.markdown-editor-host > .cm-editor .cm-line.cm-mktero-caption-gap');
    assert.equal(pixelDeclaration(gap, 'height'), 7);
    assert.match(gap, /min-height:\s*0/);
    assert.match(gap, /line-height:\s*0/);
});

test('centers paired table titles and keeps linked caption numbers in the label style', () => {
    const title = ruleBody('.markdown-editor-host > .cm-editor .cm-line.cm-mktero-table-caption-line');
    assert.match(title, /padding-inline:\s*12px !important/);
    const labelLink = ruleBody([
        '.markdown-editor-host > .cm-editor .mktero-table-label .cm-mktero-table-reference,',
        '.markdown-editor-host > .cm-editor .mktero-figure-label .cm-mktero-figure-reference',
    ].join('\n'));
    assert.match(labelLink, /color:\s*inherit/);
    assert.match(labelLink, /font-weight:\s*inherit/);
});

test('styles academic figure captions as distinct labels', () => {
    const caption = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-image .mktero-figure figcaption'
    );
    assert.match(caption, /padding:\s*0 12px/);
    assert.doesNotMatch(caption, /border-left/);
    assert.doesNotMatch(caption, /border-radius/);
    assert.doesNotMatch(caption, /background\s*:/);
    assert.match(caption, /font-family:\s*inherit/);
    assert.match(caption, /user-select:\s*text/);
    assert.match(caption, /letter-spacing:\s*0/);

    const label = ruleBody(
        '.markdown-editor-host > .cm-editor .mktero-figure-label'
    );
    assert.match(label, /color:\s*var\(--text\)/);
    assert.match(label, /font-weight:\s*650/);
});

test('styles academic table captions above tables without a background', () => {
    const caption = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-table table caption,',
        '.markdown-editor-host > .cm-editor .cm-mktero-html-block table caption',
    ].join('\n'));
    assert.match(caption, /caption-side:\s*top/);
    assert.match(caption, /padding:\s*10px 12px/);
    assert.match(caption, /letter-spacing:\s*0/);
    assert.doesNotMatch(caption, /background\s*:/);

    const label = ruleBody(
        '.markdown-editor-host > .cm-editor .mktero-table-label'
    );
    assert.match(label, /color:\s*var\(--text\)/);
    assert.match(label, /font-weight:\s*650/);
});

test('preserves line breaks inside rendered MinerU algorithms', () => {
    const algorithm = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-algorithm .mktero-algorithm'
    );
    assert.match(algorithm, /white-space:\s*pre-wrap/);
});

test('separates panels inside a shared academic figure', () => {
    const panels = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-image .mktero-figure-group img + img'
    );
    assert.match(panels, /margin-top:\s*12px/);

    const labeledPanels = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-image .mktero-figure-panel + .mktero-figure-panel'
    );
    assert.match(labeledPanels, /margin-top:\s*12px/);

    const panelLabel = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-image .mktero-figure-panel-label'
    );
    assert.match(panelLabel, /text-align:\s*center/);
    assert.match(panelLabel, /font-size:\s*var\(--reader-panel-label-font-size\)/);
    assert.match(panelLabel, /line-height:\s*var\(--reader-caption-line-height\)/);

    const leadingPanelLabel = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-image .mktero-figure-panel-label-before'
    );
    assert.match(leadingPanelLabel, /margin:\s*0 auto 6px/);

    const horizontalPanels = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-image .mktero-figure-panels-horizontal'
    );
    assert.match(horizontalPanels, /display:\s*grid/);
    assert.match(
        horizontalPanels,
        /grid-template-columns:\s*repeat\(auto-fit, minmax\(min\(260px, 100%\), 1fr\)\)/
    );

    const gridPanels = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-image .mktero-figure-panels-grid'
    );
    assert.match(gridPanels, /display:\s*grid/);
    assert.match(
        gridPanels,
        /grid-template-columns:\s*repeat\(var\(--mktero-figure-grid-columns\), minmax\(0, 1fr\)\)/
    );
});

test('lays out a responsive scrollable outline beside the editor', () => {
    const workspace = ruleBody('.markdown-workspace');
    assert.match(workspace, /display:\s*flex/);
    assert.match(workspace, /min-width:\s*0/);

    const outline = ruleBody('.markdown-outline');
    assert.match(outline, /flex:\s*0 0 var\(--outline-width, 256px\)/);

    const edge = ruleBody('.markdown-side-panel-edge');
    assert.match(edge, /width:\s*7px/);
    assert.match(edge, /flex:\s*0 0 7px/);

    const resizer = ruleBody('.markdown-side-panel-resizer');
    assert.match(resizer, /inset:\s*0/);
    assert.match(resizer, /cursor:\s*col-resize/);

    const notesResizer = ruleBody('.markdown-notes-resizer');
    assert.match(notesResizer, /inset-inline-start:\s*4px/);
    assert.match(notesResizer, /inset-inline-end:\s*0/);

    const resizing = ruleBody('.markdown-workspace.is-resizing-outline');
    assert.match(resizing, /user-select:\s*none/);

    const outlineList = ruleBody('.markdown-outline-list');
    assert.match(outlineList, /overflow-y:\s*auto/);

    const outlineLink = ruleBody('.markdown-outline-link');
    assert.match(
        outlineLink,
        /padding-left:\s*calc\(10px \+ var\(--outline-indent, 0px\)\)/
    );

    assert.match(
        MARKDOWN_STYLES,
        /@container\s+mktero-view\s*\(max-width:\s*760px\)[\s\S]*\.markdown-outline\s*\{[^}]*flex-basis:\s*min\(var\(--outline-width, 256px\), 42cqi\)/
    );
});

test('styles a responsive PDF notes panel beside the editor', () => {
    const notes = ruleBody('.markdown-notes');
    assert.match(notes, /flex:\s*0 0 var\(--notes-width, 300px\)/);
    assert.match(notes, /overflow:\s*hidden/);

    const list = ruleBody('.markdown-notes-list');
    assert.match(list, /overflow-y:\s*auto/);
    assert.match(list, /scrollbar-width:\s*thin/);

    const link = ruleBody('.markdown-note-link');
    assert.match(link, /width:\s*100%/);
    assert.match(link, /text-align:\s*left/);
    assert.match(link, /cursor:\s*pointer/);

    const color = ruleBody('.markdown-note-color');
    assert.match(color, /background:\s*var\(--mktero-annotation-color\)/);

    const comment = ruleBody('.markdown-note-comment');
    assert.match(comment, /white-space:\s*pre-wrap/);
    assert.match(comment, /overflow-wrap:\s*anywhere/);
});

test('styles secondary document actions as a toolbar popover', () => {
    const editor = ruleBody('.markdown-editor');
    assert.match(editor, /position:\s*relative/);
    assert.match(editor, /container:\s*markdown-reader \/ inline-size/);

    const action = ruleBody('.markdown-reader-action');
    assert.match(action, /width:\s*34px/);
    assert.match(action, /height:\s*34px/);
    assert.match(action, /border-radius:\s*var\(--radius-sm\)/);
    assert.match(action, /align-items:\s*center/);

    const menu = ruleBody('.markdown-reader-action-menu');
    assert.match(menu, /top:\s*calc\(100% \+ 8px\)/);
    assert.match(menu, /right:\s*12px/);
    assert.match(menu, /width:\s*240px/);
    assert.match(menu, /max-width:\s*min\(240px, calc\(100% - 20px\)\)/);
    assert.match(menu, /padding:\s*8px/);
    assert.match(menu, /box-shadow:\s*var\(--shadow-popover\)/);
    const menuAction = ruleBody(
        '.markdown-reader-action-menu .markdown-reader-action'
    );
    assert.match(menuAction, /width:\s*100%/);
    assert.match(menuAction, /min-height:\s*38px/);
    assert.match(menuAction, /height:\s*auto/);
    assert.match(menuAction, /padding:\s*8px 12px/);
    assert.match(menuAction, /gap:\s*10px/);
    assert.match(menuAction, /justify-content:\s*flex-start/);
    assert.match(menuAction, /white-space:\s*normal/);

    const menuLabel = ruleBody(
        '.markdown-reader-action-menu .markdown-reader-action-label'
    );
    assert.match(menuLabel, /overflow-wrap:\s*anywhere/);
    assert.match(menuLabel, /text-align:\s*start/);

    const menuIcon = ruleBody(
        '.markdown-reader-action-menu .markdown-reader-action-icon'
    );
    assert.match(menuIcon, /flex:\s*0 0 18px/);

    const reparsing = ruleBody(
        '.markdown-reader-action.is-reparsing .markdown-reader-action-icon'
    );
    assert.match(reparsing, /animation:\s*mktero-spin 0\.85s linear infinite/);
});

test('keeps the PDF source peek below the reader toolbar dropdowns', () => {
    const peek = ruleBody('.markdown-source-peek');
    const toolbar = ruleBody('.markdown-reader-toolbar');
    const layout = ruleBody('.markdown-reading-layout');

    // The peek floats over the reading area, so the layout below the toolbar
    // is its positioning context. On the editor it would cover the toolbar
    // strip itself.
    assert.match(peek, /position:\s*absolute/);
    assert.match(peek, /inset-block-start:\s*12px/);
    assert.match(peek, /inset-inline-end:\s*12px/);
    assert.match(layout, /position:\s*relative/);

    // The toolbar is its own stacking context, and the document-actions menu
    // lives inside it. The peek must stay under that context or an open menu
    // hides behind the card.
    assert.match(toolbar, /z-index:\s*5/);
    const zIndex = body => {
        const match = body.match(/z-index:\s*(-?\d+)/);
        assert.ok(match, 'Missing z-index declaration');
        return Number(match[1]);
    };
    assert.ok(
        zIndex(peek) < zIndex(toolbar),
        'the source peek must paint below the reader toolbar dropdowns'
    );
});

test('keeps source comparison pages and mapped regions inside the reading layout', () => {
    const comparison = ruleBody('.markdown-source-comparison');
    const page = ruleBody('.markdown-source-comparison-page-shell');
    const region = ruleBody('.markdown-source-comparison-region');
    const hiddenPanel = ruleBody('.markdown-source-comparison[hidden]');
    const narrow = ruleBodies(
        '.markdown-reading-layout.has-source-comparison'
    ).at(-1);
    const comparisonLayout = ruleBody(
        '.markdown-reading-layout.has-source-comparison'
    );
    const markdownPane = ruleBody(
        '.markdown-reading-layout.has-source-comparison > .markdown-reading-pane'
    );

    assert.match(comparison, /grid-column:\s*2/);
    assert.match(comparison, /min-width:\s*0/);
    assert.match(comparison, /border-inline-start:\s*1px solid var\(--border\)/);
    assert.match(comparisonLayout, /grid-template-columns:\s*minmax\(0, 44fr\) minmax\(0, 56fr\)/);
    assert.match(markdownPane, /grid-column:\s*1/);
    const viewport = ruleBody('.markdown-source-comparison-viewport');
    assert.match(viewport, /overflow:\s*auto/);
    assert.match(viewport, /overflow-anchor:\s*none/);
    assert.match(page, /position:\s*relative/);
    assert.match(page, /aspect-ratio:\s*var\(--source-page-ratio/);
    assert.match(page, /width:\s*min\(100%, 900px\)/);
    assert.match(region, /position:\s*absolute/);
    assert.match(region, /border:\s*1px solid #2767e8/);
    assert.match(region, /pointer-events:\s*auto/);
    assert.match(region, /background:\s*transparent/);
    assert.match(
        ruleBody('.markdown-source-comparison-region.is-current'),
        /background:\s*rgb\(47 111 235 \/ 6%\)/
    );
    assert.match(hiddenPanel, /display:\s*none/);
    assert.match(narrow, /grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1fr\)/);

    const button = ruleBody('.markdown-source-comparison-toggle');
    const activeButton = ruleBodies(
        ".markdown-source-comparison-toggle[aria-pressed='true']"
    ).at(-1);
    assert.match(button, /border-color:\s*transparent/);
    assert.match(activeButton, /color:\s*var\(--accent-strong\)/);
});

test('keeps document translation status legible without crowding the toolbar', () => {
    const action = ruleBody('.markdown-translation-action');
    const controls = ruleBody('.markdown-translation-controls');
    const status = ruleBody('.markdown-translation-status');
    const failureNavigation = ruleBody(
        '.markdown-translation-failure-navigation'
    );
    const failureNavigationButton = ruleBody(
        '.markdown-translation-failure-navigation-button'
    );
    const translating = ruleBody(
        [
            '.markdown-translation-action.is-translating',
            '    .markdown-translation-loading-icon',
        ].join('\n')
    );
    const translatingAction = ruleBody(
        '.markdown-translation-action.is-translating'
    );
    assert.match(action, /width:\s*30px/);
    assert.match(action, /height:\s*30px/);
    assert.match(action, /padding:\s*0/);
    assert.match(action, /background:\s*transparent/);
    assert.match(translatingAction, /width:\s*auto/);
    assert.match(translatingAction, /height:\s*32px/);
    assert.match(translatingAction, /padding:\s*0 10px/);
    assert.match(translatingAction, /gap:\s*7px/);
    assert.match(controls, /flex:\s*0 1 auto/);
    assert.match(controls, /max-width:\s*100%/);
    assert.match(status, /font-variant-numeric:\s*tabular-nums/);
    assert.match(status, /text-overflow:\s*ellipsis/);
    assert.match(status, /white-space:\s*nowrap/);
    const progress = ruleBody('.markdown-reader-toolbar.is-translating .markdown-translation-context');
    assert.match(progress, /position:\s*absolute/);
    const toast = ruleBody('.markdown-translation-toast');
    assert.match(toast, /position:\s*absolute/);
    assert.match(toast, /inset-block-end:/);
    assert.match(toast, /pointer-events:\s*none/);
    assert.doesNotMatch(
        MARKDOWN_STYLES,
        /\.markdown-translation-language\s*\{/
    );
    assert.match(failureNavigation, /display:\s*inline-flex/);
    assert.match(failureNavigationButton, /width:\s*28px/);
    assert.match(failureNavigationButton, /height:\s*28px/);
    assert.match(translating, /animation:\s*mktero-spin 0\.85s linear infinite/);
});

test('keeps block-level comparison in one full-size reading surface', () => {
    const layout = ruleBody('.markdown-reading-layout');
    const pane = ruleBody('.markdown-reading-pane');
    const translation = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-translation-line'
    );
    const boundary = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-bilingual-boundary'
    );

    assert.match(layout, /display:\s*flex/);
    assert.match(layout, /overflow:\s*hidden/);
    assert.match(pane, /flex:\s*1 1 100%/);
    assert.doesNotMatch(MARKDOWN_STYLES, /markdown-comparison-pane-label/);
    assert.doesNotMatch(MARKDOWN_STYLES, /flex:\s*1 1 50%/);
    assert.match(translation, /padding-inline:\s*18px 4px !important/);
    assert.match(translation, /box-shadow:\s*inset 3px 0 0/);
    assert.match(translation, /color:\s*var\(--reader-text\)/);
    assert.match(translation, /background:\s*var\(--paper-translation-fill, color-mix/);
    assert.match(ruleBody("[data-paper='white']"), /--paper-translation-fill:\s*transparent/);
    assert.doesNotMatch(translation, /border-radius/);
    assert.match(boundary, /height:\s*0/);
    assert.match(boundary, /min-height:\s*0/);
    assert.match(boundary, /overflow:\s*hidden/);
});

test('uses language-aware academic serif fonts only for translated text', () => {
    const host = ruleBody(':host');
    const editor = lastRuleBody('.markdown-editor-host > .cm-editor');
    const translatedLine = ruleBody([
        '.markdown-editor-host > .cm-editor',
        '    .cm-mktero-translation-line[lang],',
        '.markdown-editor-host > .cm-editor',
        '    .cm-mktero-translation-block[lang]',
    ].join('\n'));
    const sourceFallback = ruleBody([
        '.markdown-reading-pane[lang]',
        '    .markdown-editor-host > .cm-editor',
        '    .cm-mktero-translation-failure-line,',
        '.markdown-editor-host > .cm-editor',
        '    .cm-mktero-translation-failure-block',
    ].join('\n'));
    const languageFonts = [
        ['zh-CN', 'zh-cn', 'Noto Serif SC'],
        ['zh-TW', 'zh-tw', 'Noto Serif TC'],
        ['ja-JP', 'ja', 'Noto Serif JP'],
        ['ko-KR', 'ko', 'Noto Serif KR'],
    ];

    for (const [language, variableSuffix, preferredFont] of languageFonts) {
        assert.match(
            host,
            new RegExp(
                `--reader-translation-font-${variableSuffix}:[^;]*${preferredFont}`
            )
        );
        const languageRule = ruleBody([
            `.markdown-reading-pane[lang='${language}'],`,
            '.markdown-editor-host > .cm-editor',
            `    .cm-mktero-translation-line[lang='${language}'],`,
            '.markdown-editor-host > .cm-editor',
            `    .cm-mktero-translation-block[lang='${language}']`,
        ].join('\n'));
        assert.match(
            languageRule,
            new RegExp(
                `--reader-content-font:\\s*var\\(--reader-selected-translation-font,\\s*var\\(--reader-translation-font-${variableSuffix}\\)\\)`
            )
        );
    }
    assert.match(
        editor,
        /font-family:\s*var\(--reader-content-font, var\(--reader-font\)\)/
    );
    assert.match(
        translatedLine,
        /font-family:\s*var\(--reader-content-font, var\(--reader-font\)\)/
    );
    assert.match(
        sourceFallback,
        /--reader-content-font:\s*var\(--reader-font\)/
    );
    assert.match(sourceFallback, /font-family:\s*var\(--reader-font\)/);
    assert.doesNotMatch(
        MARKDOWN_STYLES,
        /cm-mktero-translation-pair-source[^}]*font-family/
    );

    const figureCaption = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-image .mktero-figure figcaption'
    );
    const table = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-table table,',
        '.markdown-editor-host > .cm-editor .cm-mktero-html-block table',
    ].join('\n'));
    const tableCaption = ruleBody([
        '.markdown-editor-host > .cm-editor .cm-mktero-table table caption,',
        '.markdown-editor-host > .cm-editor .cm-mktero-html-block table caption',
    ].join('\n'));
    assert.match(figureCaption, /font-family:\s*inherit/);
    assert.match(table, /font-family:\s*inherit/);
    assert.match(tableCaption, /font-family:\s*inherit/);
});

test('distinguishes translated headings and source fallbacks', () => {
    const translatedHeading = ruleBody([
        '.markdown-editor-host > .cm-editor',
        '    .cm-mktero-translation-line.cm-mktero-heading',
    ].join('\n'));
    const failure = ruleBody([
        '.markdown-editor-host > .cm-editor',
        '    .cm-mktero-translation-failure',
    ].join('\n'));
    const failureLine = ruleBody([
        '.markdown-editor-host > .cm-editor',
        '    .cm-mktero-translation-failure-line',
    ].join('\n'));
    assert.match(translatedHeading, /font-weight:\s*600/);
    assert.match(translatedHeading, /color:\s*var\(--reader-text\)/);
    assert.match(translatedHeading, /border-bottom:\s*0/);
    assert.match(failure, /display:\s*flex/);
    assert.match(failure, /color:\s*var\(--warning\)/);
    assert.match(failureLine, /background:\s*color-mix/);
});

test('keeps paired bilingual blocks free of per-block action styles', () => {
    const pair = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-translation-pair'
    );
    const active = ruleBody([
        '.markdown-editor-host > .cm-editor',
        '    .cm-mktero-translation-pair.is-translation-pair-active',
    ].join('\n'));
    assert.match(pair, /position:\s*relative/);
    assert.match(active, /background:\s*color-mix/);
    assert.match(active, /box-shadow:/);
    assert.doesNotMatch(MARKDOWN_STYLES, /cm-mktero-translation-retry/);
});

test('keeps translation controls on one toolbar row at narrow widths', () => {
    const viewButton = ruleBody('.markdown-translation-view-button');

    assert.match(viewButton, /overflow:\s*hidden/);
    assert.match(viewButton, /text-overflow:\s*ellipsis/);
    assert.match(viewButton, /white-space:\s*nowrap/);
    assert.doesNotMatch(
        MARKDOWN_STYLES,
        /@container\s+markdown-reader\s*\(max-width:\s*620px\)[\s\S]*\.markdown-translation-controls\s*\{[^}]*flex:\s*1 0 100%/
    );
    assert.match(
        MARKDOWN_STYLES,
        /@container\s+markdown-reader\s*\(max-width:\s*390px\)[\s\S]*\.markdown-translation-view-button\s*\{[^}]*min-width:\s*0/
    );
});

test('anchors the cached translation language menu below the mode selector', () => {
    const view = ruleBody('.markdown-translation-view');
    const menu = ruleBody('.markdown-translation-language-options');
    const group = ruleBody('.markdown-translation-language-group');
    const option = ruleBody('.markdown-translation-language-option');
    const disabledOption = ruleBody(
        '.markdown-translation-language-option:disabled'
    );
    const cancel = ruleBody('.markdown-translation-language-cancel');
    const lastButton = ruleBody(
        '.markdown-translation-view-button:last-of-type'
    );

    assert.match(view, /position:\s*relative/);
    assert.match(menu, /position:\s*absolute/);
    assert.match(menu, /top:\s*calc\(100% \+ 6px\)/);
    assert.match(menu, /left:\s*50%/);
    assert.match(menu, /transform:\s*translateX\(-50%\)/);
    assert.match(group, /display:\s*grid/);
    assert.match(option, /grid-template-columns:\s*14px minmax\(0, 1fr\)/);
    assert.match(disabledOption, /opacity:\s*0\.55/);
    assert.match(cancel, /border-top:\s*1px solid var\(--border-subtle\)/);
    const action = ruleBody('.markdown-translation-language-action');
    assert.match(action, /border-top:\s*1px solid var\(--border-subtle\)/);
    assert.match(
        MARKDOWN_STYLES,
        /data-translation-status='translating'[\s\S]*animation:\s*mktero-spin/
    );
    assert.match(lastButton, /border-radius:/);
});

test('styles citation popups and temporary reference highlights', () => {
    const citation = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-citation'
    );
    assert.match(citation, /color:\s*var\(--accent-strong\)/);
    assert.match(citation, /cursor:\s*pointer/);

    const popup = ruleBody('.mktero-citation-popup');
    assert.match(popup, /position:\s*fixed/);
    assert.match(popup, /width:\s*min\(400px, calc\(100vw - 24px\)\)/);
    assert.match(popup, /z-index:\s*900/);
    assert.match(popup, /--citation-popup-surface:\s*var\(--surface-raised\)/);
    assert.match(popup, /--citation-popup-text:\s*var\(--text\)/);
    assert.match(popup, /--citation-popup-border:\s*var\(--border\)/);
    assert.match(
        popup,
        /--citation-popup-hover:\s*color-mix\(\s*in srgb,\s*var\(--accent\) 12%,\s*var\(--surface\)\s*\)/
    );
    assert.match(popup, /--citation-popup-accent:\s*var\(--accent\)/);
    assert.match(popup, /background:\s*var\(--citation-popup-surface\)/);

    const popupItem = ruleBody('.mktero-citation-popup-item');
    assert.match(popupItem, /padding:\s*8px 10px/);
    assert.match(popupItem, /border-radius:\s*6px/);

    const candidate = ruleBody('.mktero-citation-popup-candidate');
    assert.match(candidate, /display:\s*grid/);
    const candidateTitle = ruleBody(
        '.mktero-citation-popup-candidate-title'
    );
    assert.match(candidateTitle, /overflow-wrap:\s*anywhere/);

    const popupItemHover = ruleBody([
        '.mktero-citation-popup-item:hover,',
        '.mktero-citation-popup-item:focus-visible',
    ].join('\n'));
    assert.match(popupItemHover, /background:\s*var\(--citation-popup-hover\)/);
    assert.match(
        popupItemHover,
        /box-shadow:\s*inset 3px 0 0 var\(--citation-popup-accent\)/
    );

    assert.match(
        MARKDOWN_STYLES,
        /\n\n\.mktero-citation-popup-item:focus-visible\s*\{[^}]*outline:\s*2px solid color-mix\([\s\S]*?var\(--citation-popup-accent\) 35%[^}]*\}/
    );

    const superscriptCitation = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-citation-superscript'
    );
    assert.match(superscriptCitation, /font-size:\s*0\.75em/);
    assert.match(superscriptCitation, /line-height:\s*1/);
    assert.match(superscriptCitation, /vertical-align:\s*super/);

    const superscriptMath = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-math.cm-mktero-citation-superscript'
    );
    assert.match(superscriptMath, /vertical-align:\s*super/);

    const affiliationMarker = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-affiliation-marker'
    );
    assert.match(affiliationMarker, /color:\s*var\(--accent\)/);
    assert.match(affiliationMarker, /font-weight:\s*650/);
    assert.doesNotMatch(affiliationMarker, /cursor:\s*pointer/);

    const highlight = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-reference-highlight'
    );
    assert.match(highlight, /animation:\s*mktero-reference-highlight 3s ease-out/);

    const searchPanel = ruleBody('.markdown-document-search-panel');
    assert.match(searchPanel, /position:\s*absolute/);
    assert.match(searchPanel, /inset-block-start:\s*12px/);
    assert.match(searchPanel, /inset-inline-end:\s*16px/);
    assert.match(searchPanel, /background:\s*var\(--surface-raised\)/);
    assert.match(searchPanel, /border:\s*1px solid var\(--border\)/);
    assert.match(searchPanel, /border-radius:\s*var\(--radius-lg\)/);

    const searchMatch = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-search-match'
    );
    assert.match(searchMatch, /background:\s*color-mix\(in srgb, var\(--warning\)/);
    const activeSearchMatch = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-search-match.is-active'
    );
    assert.match(activeSearchMatch, /box-shadow:/);
});

test('styles the citation library picker like the reader font picker', () => {
    const picker = ruleBody('.mktero-citation-popup-library-picker');
    const trigger = ruleBody('.mktero-citation-popup-library-select');
    const options = ruleBody('.mktero-citation-popup-library-options');
    const option = ruleBody('.mktero-citation-popup-library-option');

    assert.match(picker, /position:\s*relative/);
    assert.match(trigger, /display:\s*flex/);
    assert.match(trigger, /height:\s*30px/);
    assert.match(
        trigger,
        /border:\s*1px\s+solid\s+var\(--citation-popup-border\)/
    );
    assert.match(trigger, /cursor:\s*pointer/);
    assert.match(options, /display:\s*grid/);
    assert.match(options, /position:\s*fixed/);
    assert.match(options, /box-shadow:\s*var\(--shadow-popover\)/);
    assert.match(options, /max-height:/);
    assert.match(
        option,
        /grid-template-columns:\s*14px\s+minmax\(0,\s*1fr\)/
    );
    assert.match(option, /cursor:\s*pointer/);
    assert.match(
        MARKDOWN_STYLES,
        /\.mktero-citation-popup-library-option\[aria-selected='true'\][\s\S]*?color:\s*var\(--citation-popup-accent\)/
    );
});

test('styles citation rows as compact single-item action surfaces', () => {
    const header = ruleBody('.mktero-citation-popup-header');
    const picker = ruleBody('.mktero-citation-popup-library-picker');
    const item = ruleBody('.mktero-citation-popup-item');
    const actions = ruleBody('.mktero-citation-popup-actions');

    assert.match(header, /display:\s*flex/);
    assert.match(picker, /width:\s*100%/);
    assert.match(item, /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    assert.match(actions, /display:\s*grid/);
    assert.match(actions, /grid-template-columns:\s*minmax\(0,\s*1fr\) auto/);
    assert.match(actions, /padding-left:\s*0/);
    assert.doesNotMatch(MARKDOWN_STYLES, /citation-popup-select-all/);
    assert.doesNotMatch(MARKDOWN_STYLES, /citation-popup-batch-import/);
    assert.doesNotMatch(MARKDOWN_STYLES, /citation-popup-reference-checkbox/);
});

test('styles Zotero-colored PDF annotations and their action popup', () => {
    const annotation = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-pdf-annotation'
    );
    assert.match(annotation, /border-radius:\s*3px/);
    assert.match(annotation, /box-decoration-break:\s*clone/);
    assert.match(annotation, /cursor:\s*pointer/);

    const highlight = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-pdf-annotation--highlight'
    );
    assert.match(
        highlight,
        /background:\s*color-mix\([\s\S]*?var\(--mktero-annotation-color\) 24%[\s\S]*?transparent/
    );

    const underline = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-pdf-annotation--underline'
    );
    assert.match(underline, /text-decoration-line:\s*underline/);
    assert.match(
        underline,
        /text-decoration-color:\s*var\(--mktero-annotation-color\)/
    );

    const formulaUnderline = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-math .cm-mktero-pdf-annotation--underline'
    );
    assert.match(formulaUnderline, /box-shadow:\s*0 2px 0 var\(--mktero-annotation-color\)/);

    const noteMarker = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-pdf-annotation-note'
    );
    assert.match(noteMarker, /position:\s*relative/);
    assert.match(noteMarker, /display:\s*inline/);
    assert.match(noteMarker, /width:\s*0/);
    assert.match(noteMarker, /height:\s*0/);

    const noteIcon = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-pdf-annotation-note-icon'
    );
    assert.match(noteIcon, /position:\s*absolute/);
    assert.match(noteIcon, /top:\s*-1\.05em/);
    assert.match(noteIcon, /left:\s*-6px/);
    assert.match(noteIcon, /width:\s*15px/);
    assert.match(noteIcon, /height:\s*15px/);
    assert.match(noteIcon, /filter:\s*drop-shadow/);

    const popup = ruleBody('.mktero-annotation-popup');
    assert.match(popup, /position:\s*fixed/);
    assert.match(popup, /z-index:\s*900/);
    assert.match(popup, /background:\s*var\(--surface-raised\)/);

    const actionsPopup = ruleBody('.mktero-annotation-popup--actions');
    assert.match(actionsPopup, /width:\s*max-content/);
    assert.match(actionsPopup, /max-width:\s*calc\(100vw - 24px\)/);
    assert.match(actionsPopup, /box-sizing:\s*border-box/);

    const notePopup = ruleBody('.mktero-annotation-popup--note-editor');
    assert.match(
        notePopup,
        /width:\s*min\(360px, calc\(100vw - 24px\)\)/
    );

    const popupArrow = ruleBody('.mktero-annotation-popup::after');
    assert.match(popupArrow, /background:\s*var\(--surface-raised\)/);

    const noteInput = ruleBody('.mktero-annotation-note-input');
    assert.match(noteInput, /width:\s*100%/);
    assert.match(noteInput, /min-height:\s*82px/);
    assert.match(noteInput, /resize:\s*vertical/);
    assert.match(noteInput, /border-radius:\s*6px/);

    const noteFooter = ruleBody('.mktero-annotation-note-footer');
    assert.match(noteFooter, /display:\s*flex/);
    assert.match(noteFooter, /justify-content:\s*flex-end/);
    assert.match(noteFooter, /gap:\s*6px/);

    const noteButtons = ruleBody([
        '.mktero-annotation-note-cancel,',
        '.mktero-annotation-note-save',
    ].join('\n'));
    assert.match(noteButtons, /height:\s*28px/);
    assert.match(noteButtons, /border-radius:\s*6px/);

    const swatch = ruleBody('.mktero-annotation-popup-swatch');
    assert.match(swatch, /background:\s*var\(--mktero-annotation-color\)/);

    const actions = ruleBody('.mktero-annotation-actions');
    assert.match(actions, /display:\s*flex/);
    assert.match(actions, /flex-wrap:\s*wrap/);
    assert.match(actions, /gap:\s*6px/);
    assert.match(actions, /padding:\s*8px 9px/);

    const colorButton = ruleBody([
        '.mktero-annotation-type-button,',
        '.mktero-annotation-color-button,',
        '.mktero-annotation-delete-button,',
        '.mktero-annotation-note-button,',
        '.mktero-annotation-add-to-note-button,',
        '.mktero-annotation-source-button,',
        '.mktero-annotation-copy-button',
    ].join('\n'));
    assert.match(colorButton, /width:\s*25px/);
    assert.match(colorButton, /height:\s*25px/);
    assert.match(colorButton, /box-sizing:\s*border-box/);
    assert.match(colorButton, /cursor:\s*pointer/);

    const colorSwatch = ruleBody(
        '.mktero-annotation-color-button::before'
    );
    assert.match(
        colorSwatch,
        /background:\s*var\(--mktero-annotation-color\)/
    );
    assert.match(colorSwatch, /width:\s*15px/);
    assert.match(colorSwatch, /height:\s*15px/);
    assert.match(colorSwatch, /border-radius:\s*50%/);

    const deleteButton = ruleBody('\n\n.mktero-annotation-delete-button');
    assert.match(deleteButton, /position:\s*relative/);
    assert.doesNotMatch(deleteButton, /border-left-color/);

    const deleteSeparator = ruleBody(
        '.mktero-annotation-delete-button::before'
    );
    assert.match(deleteSeparator, /width:\s*1px/);
    assert.match(deleteSeparator, /top:\s*3px/);
    assert.match(deleteSeparator, /bottom:\s*3px/);
    assert.match(deleteSeparator, /background:\s*color-mix/);

    const noteAction = ruleBody('.mktero-annotation-color-palette + .mktero-annotation-note-button');
    assert.match(noteAction, /position:\s*relative/);
    const noteSeparator = ruleBody(
        '.mktero-annotation-color-palette + .mktero-annotation-note-button::before'
    );
    assert.match(noteSeparator, /width:\s*1px/);
    assert.match(noteSeparator, /top:\s*3px/);
    assert.match(noteSeparator, /bottom:\s*3px/);
});

test('styles Markdown selection translation states as a compact popup section', () => {
    const selectionActions = ruleBody('.mktero-markdown-selection-actions');
    const toolbar = ruleBody('.mktero-markdown-selection-toolbar');
    const translation = ruleBody('.mktero-selection-translation');
    const result = lastRuleBody('.mktero-selection-translation-result');
    const error = lastRuleBody('.mktero-selection-translation-error');
    const actions = lastRuleBody('.mktero-selection-translation-actions');
    const button = lastRuleBody('.mktero-selection-translation-button');

    assert.match(selectionActions, /display:\s*grid/);
    assert.match(
        selectionActions,
        /grid-template-columns:\s*minmax\(0, max-content\)/
    );
    assert.match(toolbar, /display:\s*flex/);
    assert.match(toolbar, /flex-wrap:\s*wrap/);
    assert.match(translation, /width:\s*100%/);
    assert.match(translation, /min-width:\s*0/);
    assert.match(
        translation,
        /max-width:\s*min\(320px, calc\(100vw - 42px\)\)/
    );
    assert.match(
        translation,
        /border-top:\s*1px solid var\(--border-subtle\)/
    );
    assert.match(result, /max-width:\s*100%/);
    assert.match(result, /white-space:\s*pre-wrap/);
    assert.match(result, /overflow-wrap:\s*anywhere/);
    assert.match(error, /color:\s*var\(--error, #c62828\)/);
    assert.match(actions, /justify-content:\s*flex-end/);
    assert.match(button, /width:\s*25px/);
    assert.match(button, /height:\s*25px/);
    assert.match(button, /border-radius:\s*6px/);
});

test('keeps snapshot code blocks from inheriting inline code chrome', () => {
    const inlineCode = ruleBody('.markdown-snapshot-host code');
    assert.match(inlineCode, /border:\s*1px solid var\(--border-subtle\)/);
    assert.match(inlineCode, /font-size:\s*var\(--reader-code-font-size\)/);

    const blockCode = ruleBody('.markdown-snapshot-host pre code');
    assert.match(blockCode, /padding:\s*0/);
    assert.match(blockCode, /border:\s*0/);
    assert.match(blockCode, /background:\s*transparent/);
    assert.match(blockCode, /font:\s*inherit/);
});

test('styles paper-like paragraphs and interactive reader code blocks', () => {
    const paragraph = ruleBody('.markdown-snapshot-host p');
    assert.match(paragraph, /hyphens:\s*auto/);
    assert.match(paragraph, /text-align:\s*var\(--reader-text-align\)/);
    assert.match(paragraph, /text-justify:\s*inter-word/);

    const line = ruleBody('.markdown-editor-host > .cm-editor .cm-line');
    assert.match(line, /hyphens:\s*auto/);
    assert.match(line, /text-align:\s*var\(--reader-text-align\)/);

    const block = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-code-block'
    );
    assert.match(block, /overflow:\s*hidden/);
    assert.match(block, /border-radius:\s*var\(--radius-md\)/);

    const snapshotBlock = ruleBody(
        '.markdown-snapshot-host .cm-mktero-code-block'
    );
    assert.match(snapshotBlock, /overflow:\s*hidden/);

    const toolbar = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-code-toolbar'
    );
    assert.match(toolbar, /justify-content:\s*space-between/);
    assert.match(toolbar, /user-select:\s*none/);

    const copy = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-code-copy'
    );
    assert.match(copy, /cursor:\s*pointer/);
    assert.match(copy, /text-transform:\s*none/);

    const snapshotCopy = ruleBody(
        '.markdown-snapshot-host .cm-mktero-code-copy'
    );
    assert.match(snapshotCopy, /cursor:\s*pointer/);
});

test('styles table references, previews, and target highlights', () => {
    const reference = ruleBody(
        [
            '.markdown-editor-host > .cm-editor .cm-mktero-table-reference,',
            '.markdown-editor-host > .cm-editor .cm-mktero-figure-reference',
        ].join('\n')
    );
    assert.match(reference, /color:\s*var\(--accent-strong\)/);
    assert.match(reference, /cursor:\s*pointer/);

    const popupShell = ruleBody([
        '.mktero-table-preview-popup,',
        '.mktero-figure-preview-popup',
    ].join('\n'));
    assert.match(popupShell, /position:\s*fixed/);
    assert.match(popupShell, /max-width:\s*calc\(100vw - 48px\)/);
    assert.match(popupShell, /box-sizing:\s*border-box/);
    assert.match(popupShell, /z-index:\s*900/);
    assert.match(
        popupShell,
        /--reference-preview-surface:\s*var\(--surface-raised\)/
    );
    assert.match(popupShell, /--reference-preview-text:\s*var\(--text\)/);
    assert.match(popupShell, /--reference-preview-muted:\s*var\(--muted\)/);
    assert.match(popupShell, /--reference-preview-border:\s*var\(--border\)/);
    assert.match(
        popupShell,
        /--reference-preview-header:\s*color-mix\(\s*in srgb,\s*var\(--surface\) 82%,\s*var\(--background\)\s*\)/
    );

    const popup = ruleBody('.mktero-table-preview-popup');
    assert.match(popup, /width:\s*min\(700px, calc\(100vw - 48px\)\)/);

    const content = ruleBody('.mktero-table-preview-content');
    assert.match(content, /padding:\s*12px/);
    assert.match(content, /max-height:\s*calc\(100vh - 96px\)/);
    assert.match(content, /overflow:\s*auto/);

    const viewport = ruleBody('.mktero-table-preview-viewport');
    assert.match(viewport, /max-height:\s*min\(390px, calc\(100vh - 144px\)\)/);
    assert.match(viewport, /overflow:\s*auto/);

    const highlight = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-table-target-highlight'
    );
    assert.match(highlight, /animation:\s*mktero-table-target-highlight 3s ease-out/);
});

test('keeps captions in figure and table previews start-aligned at the reading size', () => {
    const caption = ruleBody([
        '.mktero-table-preview-caption,',
        '.mktero-figure-preview-viewport figcaption',
    ].join('\n'));
    assert.match(caption, /font-size:\s*var\(--reader-academic-caption-font-size\)/);
    assert.match(caption, /line-height:\s*var\(--reader-academic-caption-line-height\)/);
    assert.match(caption, /color:\s*var\(--reference-preview-muted\)/);
    assert.match(caption, /text-align:\s*start/);
    assert.match(caption, /overflow-wrap:\s*anywhere/);
});

test('styles figure references, previews, and target highlights', () => {
    const reference = ruleBody(
        [
            '.markdown-editor-host > .cm-editor .cm-mktero-table-reference,',
            '.markdown-editor-host > .cm-editor .cm-mktero-figure-reference',
        ].join('\n')
    );
    assert.match(reference, /color:\s*var\(--accent-strong\)/);
    assert.match(reference, /cursor:\s*pointer/);

    const popup = ruleBody('.mktero-figure-preview-popup');
    assert.match(popup, /width:\s*min\(620px, calc\(100vw - 48px\)\)/);

    const content = ruleBody('.mktero-figure-preview-content');
    assert.match(content, /padding:\s*12px/);

    const viewport = ruleBody('.mktero-figure-preview-viewport');
    assert.match(viewport, /max-height:\s*min\(440px, calc\(100vh - 144px\)\)/);
    assert.match(viewport, /overflow:\s*auto/);

    const image = ruleBody('.mktero-figure-preview-viewport img');
    assert.match(image, /max-width:\s*100%/);
    assert.match(image, /object-fit:\s*contain/);

    const panelLabel = ruleBody(
        '.mktero-figure-preview-viewport .mktero-figure-panel-label'
    );
    assert.match(panelLabel, /text-align:\s*center/);
    assert.match(panelLabel, /font-size:\s*var\(--reader-panel-label-font-size\)/);

    const highlight = ruleBody(
        '.markdown-editor-host > .cm-editor .cm-mktero-figure-target-highlight'
    );
    assert.match(highlight, /animation:\s*mktero-figure-target-highlight 3s ease-out/);
});

test('positions the translation source popup above the clipped reader host', () => {
    const popup = ruleBody('.mktero-annotation-popup');
    assert.match(popup, /position:\s*fixed/);
    assert.match(popup, /z-index:\s*900/);
    const translated = ruleBody('.mktero-translation-source-popup');
    assert.match(translated, /max-width:\s*var\(--anchored-popup-available-width/);
    assert.match(translated, /max-height:\s*min\(360px, var\(--anchored-popup-available-height/);

    // The host clips its overflow; only a fixed popup escapes that clip.
    const host = ruleBody('.markdown-editor-host');
    assert.match(host, /overflow:\s*hidden/);
});
