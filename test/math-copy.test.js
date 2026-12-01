import test from 'node:test';
import assert from 'node:assert/strict';
import { forceParsing } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { JSDOM } from 'jsdom';
import {
    createInlineMarkdownEditor,
} from '../src/editor/inline-markdown-editor.js';
import { enhanceRenderedMathBlocks } from '../src/editor/inline-rendering.js';
import {
    renderZoteroNoteHTML,
} from '../src/markdown/zotero-note-html-renderer.js';

function createEditor(markdown, options = {}) {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const copies = [];
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: markdown,
        copyCode: async (...args) => {
            copies.push(args);
        },
        ...options,
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    if (view) forceParsing(view, view.state.doc.length, 1000);
    return { dom, document, editor, copies };
}

async function clickCopyButton(button) {
    button.click();
    // The handler awaits the clipboard write before it reports its state.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
}

test('copies the rendered LaTeX from a display formula', async () => {
    const { dom, document, editor, copies } = createEditor(
        'Intro\n\n$$\nE = mc^2\n$$\n\nEnd'
    );

    const container = document.querySelector('.cm-mktero-math-display');
    assert.ok(container);
    const button = container.querySelector('.cm-mktero-math-copy');
    assert.ok(button);
    assert.equal(button.dataset.action, 'copy-math');
    assert.equal(button.getAttribute('aria-label'), 'Copy LaTeX');
    assert.equal(button.textContent, 'Copy LaTeX');

    await clickCopyButton(button);

    // The text is the formula as standard Markdown, so it pastes into any
    // Markdown editor as a formula; the HTML is the Zotero note's math.
    assert.deepEqual(copies, [[
        '$$\nE = mc^2\n$$',
        { html: '<pre class="math">$$E = mc^2$$</pre>' },
    ]]);
    assert.equal(button.dataset.state, 'copied');
    assert.equal(button.textContent, 'LaTeX copied');
    assert.equal(button.disabled, false);

    editor.destroy();
    dom.window.close();
});

test('copies a leading minus and equation number from the original display formula range', async t => {
    const tex = String.raw`- j \omega \rho_0 v_n = \frac{\partial p}{\partial n}\tag{5}`;
    const formula = ['$$', tex, '$$'].join('\n');
    const markdown = ['Before', formula, '- A real item'].join('\n');
    const { dom, document, editor, copies } = createEditor(markdown);
    t.after(() => {
        editor.destroy();
        dom.window.close();
    });

    const block = document.querySelector('.cm-mktero-math-display');
    assert.equal(block?.querySelector('math annotation')?.textContent, tex);
    assert.equal(block.querySelector('math mo')?.textContent, '−');
    assert.equal(block.querySelector('.math-display-equation-number')?.textContent, '(5)');
    assert.equal(markdown.slice(Number(block.dataset.markdownFrom), Number(block.dataset.markdownTo)), formula);
    assert.equal(document.querySelectorAll('.cm-mktero-list-bullet').length, 1);

    await clickCopyButton(block.querySelector('.cm-mktero-math-copy'));
    assert.equal(copies[0]?.[0], formula);
});

test('copies quoted list math without structural prefixes and keeps real bullets', async t => {
    const markdown = ['> - $$', '>   + x = y', '>   $$', '> - Quoted item'].join('\n');
    const { dom, document, editor, copies } = createEditor(markdown);
    t.after(() => {
        editor.destroy();
        dom.window.close();
    });

    const block = document.querySelector('.cm-mktero-math-display');
    assert.equal(block?.querySelector('math annotation')?.textContent, '+ x = y');
    assert.equal(Number(block.dataset.markdownFrom), markdown.indexOf('$$'));
    assert.equal(Number(block.dataset.markdownTo), markdown.lastIndexOf('$$') + 2);
    assert.equal(document.querySelectorAll('.cm-mktero-list-bullet').length, 2);

    await clickCopyButton(block.querySelector('.cm-mktero-math-copy'));
    assert.equal(copies[0]?.[0], '$$\n+ x = y\n$$');
});

test('keeps code and unmatched display delimiters literal in the reader', t => {
    const markdown = [
        '    $$', '    x', '    $$', '',
        '`inline code', '$$', 'x', '$$', 'continues`', '',
        '> \\[', '> - Real item', '',
        '```text', '$$', '- fenced code', '$$', '```',
    ].join('\n');
    const { dom, document, editor } = createEditor(markdown);
    t.after(() => {
        editor.destroy();
        dom.window.close();
    });

    assert.equal(document.querySelector('.cm-mktero-math-display'), null);
    assert.equal(document.querySelectorAll('.cm-mktero-code-block').length, 2);
    assert.ok(document.querySelector('.cm-mktero-code')?.textContent.includes('inline code'));
    assert.equal(document.querySelectorAll('.cm-mktero-list-bullet').length, 1);
});

test('reparses the opening of a display block when a distant delimiter changes', t => {
    const markdown = '$$\n- x\n\n' + '% TeX comment\n\n'.repeat(50);
    const { dom, document, editor } = createEditor(markdown);
    t.after(() => {
        editor.destroy();
        dom.window.close();
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    assert.equal(document.querySelector('.cm-mktero-math-display'), null);
    assert.ok(document.querySelector('.cm-mktero-list-bullet'));

    view.dispatch({ changes: { from: markdown.length, insert: '$$' } });
    forceParsing(view, view.state.doc.length, 1000);
    const block = document.querySelector('.cm-mktero-math-display');
    assert.equal(Number(block?.dataset.markdownFrom), 0);
    assert.equal(Number(block.dataset.markdownTo), markdown.length + 2);
    assert.equal(document.querySelector('.cm-mktero-list-bullet'), null);

    view.dispatch({ changes: { from: markdown.length, to: view.state.doc.length } });
    forceParsing(view, view.state.doc.length, 1000);
    assert.equal(document.querySelector('.cm-mktero-math-display'), null);
    assert.ok(document.querySelector('.cm-mktero-list-bullet'));
});

test('does not offer formula copying for inline math', async () => {
    const { dom, document, editor } = createEditor('Value $a_i$ in prose');

    assert.ok(document.querySelector('.cm-mktero-math'));
    assert.equal(document.querySelector('.cm-mktero-math-copy'), null);
    assert.equal(document.querySelector('.cm-mktero-math-toolbar'), null);

    editor.destroy();
    dom.window.close();
});

test('omits the formula copy action without a clipboard handler', () => {
    const dom = new JSDOM('<!doctype html><div id="editor"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const editor = createInlineMarkdownEditor({
        parent: document.querySelector('#editor'),
        initialMarkdown: '$$\nE = mc^2\n$$',
    });
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'));
    forceParsing(view, view.state.doc.length, 1000);

    assert.ok(document.querySelector('.cm-mktero-math-display'));
    assert.equal(document.querySelector('.cm-mktero-math-copy'), null);

    editor.destroy();
    dom.window.close();
});

test('copies the source of a formula shown as plain TeX', async () => {
    const oversized = `$$\n${'a+'.repeat(6000)}a\n$$`;
    const { dom, document, editor, copies } = createEditor(oversized);

    const fallback = document.querySelector(
        '.cm-mktero-math-display .math-fallback'
    );
    assert.ok(fallback);
    const button = document.querySelector('.cm-mktero-math-copy');
    assert.ok(button);

    await clickCopyButton(button);

    assert.equal(copies.length, 1);
    assert.equal(copies[0].length, 1);
    assert.ok(copies[0][0].startsWith('a+a+'));
    assert.ok(copies[0][0].length > 100);
    assert.equal(copies[0][0].includes('$'), false);

    editor.destroy();
    dom.window.close();
});

test('copies rejected TeX that the reader shows as plain source', async () => {
    const { dom, document, editor, copies } = createEditor(
        'Before\n\n$$\n\\def\\x{boom}\n$$\n\nAfter'
    );

    assert.ok(document.querySelector('.cm-mktero-math-display .math-fallback'));
    await clickCopyButton(document.querySelector('.cm-mktero-math-copy'));

    assert.deepEqual(copies, [['\\def\\x{boom}']]);

    editor.destroy();
    dom.window.close();
});

test('reports a failed copy without leaving the button disabled', async () => {
    const { dom, document, editor } = createEditor('$$\nE = mc^2\n$$', {
        copyCode: async () => {
            throw new Error('clipboard unavailable');
        },
    });

    const button = document.querySelector('.cm-mktero-math-copy');
    await clickCopyButton(button);

    assert.equal(button.dataset.state, 'failed');
    assert.equal(button.textContent, 'Copy failed');
    assert.equal(button.disabled, false);

    editor.destroy();
    dom.window.close();
});

test('adds formula copying to a saved snapshot that keeps TeX', async () => {
    const dom = new JSDOM(
        `<!doctype html><div id="root">${renderZoteroNoteHTML(
            '$$\nE = mc^2\n$$\n\nInline $a_i$ and\n\n```js\nlet x = 1;\n```'
        )}</div>`,
        { pretendToBeVisual: true }
    );
    const { document } = dom.window;
    const root = document.querySelector('#root');
    const copies = [];
    const options = {
        copyCode: async (...args) => {
            copies.push(args);
        },
    };

    enhanceRenderedMathBlocks(root, document, options);
    enhanceRenderedMathBlocks(root, document, options);

    const wrapper = root.querySelector('.cm-mktero-math-block');
    assert.ok(wrapper);
    assert.equal(root.querySelectorAll('.cm-mktero-math-block').length, 1);
    assert.equal(root.querySelectorAll('.cm-mktero-math-copy').length, 1);
    assert.equal(wrapper.querySelector('pre.math').textContent, '$$E = mc^2$$');

    // Inline math and code blocks keep their existing rendering.
    assert.equal(root.querySelector('span.math .cm-mktero-math-copy'), null);
    assert.equal(
        root.querySelector('pre code').closest('.cm-mktero-math-block'),
        null
    );

    await clickCopyButton(wrapper.querySelector('.cm-mktero-math-copy'));

    assert.deepEqual(copies, [[
        '$$\nE = mc^2\n$$',
        { html: '<pre class="math">$$E = mc^2$$</pre>' },
    ]]);

    dom.window.close();
});

test('escapes hostile TeX in the formula HTML flavor', async () => {
    const latex = '<img src=x onerror=1>';
    const dom = new JSDOM('<!doctype html><div id="root"></div>', {
        pretendToBeVisual: true,
    });
    const { document } = dom.window;
    const root = document.querySelector('#root');
    const pre = document.createElement('pre');
    pre.className = 'math';
    pre.textContent = `$$${latex}$$`;
    root.append(pre);
    const copies = [];
    enhanceRenderedMathBlocks(root, document, {
        copyCode: async (...args) => {
            copies.push(args);
        },
    });

    await clickCopyButton(root.querySelector('.cm-mktero-math-copy'));

    assert.equal(copies[0][0], `$$\n${latex}\n$$`);
    assert.equal(
        copies[0][1].html,
        '<pre class="math">$$&lt;img src=x onerror=1&gt;$$</pre>'
    );
    const html = copies[0][1].html;
    assert.equal(html.includes('<img'), false);
    assert.equal(html.includes('<script'), false);
    assert.match(html, /class="math"/);
    const parsed = new JSDOM(html).window.document;
    assert.equal(parsed.querySelector('img, script'), null);
    assert.equal(parsed.querySelector('pre.math').textContent, `$$${latex}$$`);
    for (const element of parsed.querySelectorAll('*')) {
        for (const attribute of [...element.attributes]) {
            assert.equal(/^on/i.test(attribute.name), false);
        }
    }

    dom.window.close();
});

test('copies a display formula as Zotero note math HTML', async () => {
    const latex = 'a^2+b^2=c^2';
    const { dom, document, editor, copies } = createEditor(
        `$$\n${latex}\n$$`
    );

    await clickCopyButton(document.querySelector('.cm-mktero-math-copy'));

    assert.deepEqual(copies, [[
        `$$\n${latex}\n$$`,
        { html: `<pre class="math">$$${latex}$$</pre>` },
    ]]);

    editor.destroy();
    dom.window.close();
});
