import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { translateMessage } from '../src/i18n/localization.js';
import {
    findInlineMathMatches,
    renderInlineMathTextHTML,
    renderMarkdownHTML,
    safeMarkdownLinkURL,
} from '../src/markdown/markdown-html.js';
import { parseFigureLayoutMarker } from '../src/markdown/markdown-figures.js';

test('renders the Markdown subset used by the PDF converter', () => {
    const markdown = [
        '<!-- zotero-page: 2 -->',
        '',
        '# Intro',
        '',
        'A **bold** and *useful* paragraph.',
        '',
        '- First',
        '- Second',
        '',
        '| Name | Value |',
        '| --- | --- |',
        '| x | 1 |',
        '',
        '$$',
        'x^2 + y^2 = z^2',
        '$$',
    ].join('\n');

    const html = renderMarkdownHTML(markdown);
    assert.match(html, /<span class="page-marker" data-page="2">Page 2<\/span>/);
    assert.match(html, /<h1>Intro<\/h1>/);
    assert.match(html, /<p>A <strong>bold<\/strong> and <em>useful<\/em> paragraph\.<\/p>/);
    assert.match(html, /<ul>[\s\S]*<li>First<\/li>[\s\S]*<li>Second<\/li>[\s\S]*<\/ul>/);
    assert.match(html, /<table>[\s\S]*<th>Name<\/th>[\s\S]*<td>1<\/td>[\s\S]*<\/table>/);
    assert.match(html, /class="math math-display"/);
    assert.match(html, /<math[^>]+display="block"/);
    assert.match(html, /<msup>/);
    assert.doesNotMatch(html, /<div class="math"><code>/);
});

test('localizes generated page markers and missing image labels', () => {
    const translate = (key, variables) => translateMessage(
        'zh-CN',
        key,
        variables
    );
    const html = renderMarkdownHTML([
        '<!-- zotero-page: 2 -->',
        '',
        '![](missing.png)',
    ].join('\n'), { translate });

    assert.match(html, /第 2 页/);
    assert.match(html, /class="missing-image">图片<\/span>/);
    assert.doesNotMatch(html, />Page 2</);
});

test('renders MinerU inline LaTeX footnote markers as MathML', () => {
    const html = renderMarkdownHTML(
        'Serge A. Steenen $^{a,b,*}$, Fabienne Linke $^{b}$'
    );

    assert.match(html, /class="math-inline"/);
    assert.match(html, /<math/);
    assert.match(html, /<msup>/);
    assert.doesNotMatch(html, /\$\^\{/);
});

test('renders display LaTeX fractions as block MathML', () => {
    const html = renderMarkdownHTML('$$\n\\frac{x^2}{y_1}\n$$');

    assert.match(html, /class="math math-display"/);
    assert.match(html, /<math[^>]+display="block"/);
    assert.match(html, /<mfrac>/);
    assert.match(html, /<annotation encoding="application\/x-tex">\\frac/);
});

test('keeps list-like TeX in display math between prose and a real list', () => {
    const tex = String.raw`- j \omega \rho_0 v_n = \frac{\partial p}{\partial n}\tag{5}`;
    const markdown = ['Before the equation', '$$', tex, '$$', '- A real item'].join('\n');
    const { document } = parseHTML(renderMarkdownHTML(markdown));

    assert.equal(document.querySelector('math annotation')?.textContent, tex);
    assert.equal(document.querySelector('math mo')?.textContent, '−');
    assert.equal(document.querySelector('.math-display-equation-number')?.textContent, '(5)');
    assert.deepEqual([...document.querySelectorAll('li')].map(item => item.textContent.trim()), ['A real item']);
});

test('keeps display math inside its list item and quote and preserves adjacent items', () => {
    const markdown = [
        '1. Before',
        '   > - \\[',
        '   >   + x = y',
        '   >   \\]',
        '   > - Quoted item',
        '2. After',
        '$$',
        '- z = w',
        '$$',
        '- Outside',
    ].join('\n');
    const { document } = parseHTML(renderMarkdownHTML(markdown));

    assert.equal(document.querySelector('ol > li > blockquote > ul > li math annotation')?.textContent, '+ x = y');
    assert.equal(document.querySelector('blockquote li:nth-child(2)')?.textContent.trim(), 'Quoted item');
    assert.equal(document.querySelector('ol > li:nth-child(2)')?.textContent.trim(), 'After');
    assert.equal(document.querySelectorAll('.math-display').length, 2);
    assert.equal(document.querySelector('ol + .math-display math annotation')?.textContent, '- z = w');
    assert.equal(document.querySelector('.math-display + ul li')?.textContent.trim(), 'Outside');
});

test('leaves code and unmatched display delimiters to Markdown', () => {
    const markdown = [
        '    $$',
        '    - indented code',
        '    $$',
        '',
        '`inline code',
        '$$',
        'x = y',
        '$$',
        'continues`',
        '',
        '> $$',
        '> - Quoted item',
        '',
        '$$',
        '- Before the fence',
        '```text',
        '$$',
        '+ fenced code',
        '$$',
        '```',
        '- After the fence',
    ].join('\n');
    const { document } = parseHTML(renderMarkdownHTML(markdown));

    assert.equal(document.querySelector('math, .math-fallback'), null);
    assert.deepEqual([...document.querySelectorAll('code')].map(code => code.textContent), [
        '$$\n- indented code\n$$\n',
        'inline code $$ x = y $$ continues',
        '$$\n+ fenced code\n$$\n',
    ]);
    assert.deepEqual([...document.querySelectorAll('li')].map(item => item.textContent.trim()), [
        'Quoted item', 'Before the fence', 'After the fence',
    ]);
});

test('keeps raw markup inside display math inert and retains a matching source heading', () => {
    const tex = String.raw`- \def\x{<img src=x onerror=alert(1)>}\x`;
    const markdown = ['# mktero-display-math-0', '$$', tex, '$$'].join('\n');
    const { document } = parseHTML(renderMarkdownHTML(markdown));

    assert.equal(document.querySelector('h1')?.textContent, 'mktero-display-math-0');
    assert.equal(document.querySelector('.math-fallback')?.textContent, tex);
    assert.equal(document.querySelector('img, [onerror]'), null);
});

test('typesets display math with repeated or conflicting numeric tags', () => {
    const body = String.raw`\begin{array}{l}x=1\\y=2\end{array}`;
    for (const target of ['mktero', 'epub', 'zotero-note']) {
        for (const [suffix, label] of [[String.raw`\tag{3}\tag {3}`, '(3)'], [String.raw`\tag {3}\tag{4}`, null]]) {
            const { document } = parseHTML(renderMarkdownHTML('$$\n' + body + suffix + '\n$$', { target }));
            assert.equal(document.querySelector('.math-fallback, .katex-error')?.textContent, undefined, target);
            if (target === 'zotero-note') {
                assert.equal(document.querySelector('pre.math')?.textContent, '$$' + body + (label ? '\\tag{3}' : '') + '$$');
            }
            else {
                assert.equal(document.querySelectorAll('math mi').length, 2, target);
                assert.equal(document.querySelector('.math-display-equation-number')?.textContent ?? null, label, target);
            }
        }
    }
});

test('keeps the separate equation numbers of a valid align environment', () => {
    const source = String.raw`\begin{align}x&=1\tag{3}\\y&=2\tag{4}\end{align}`;
    const { document } = parseHTML(renderMarkdownHTML('$$\n' + source + '\n$$'));
    assert.equal(document.querySelector('.math-fallback')?.textContent, undefined);
    assert.equal(document.querySelectorAll('math mtr').length, 2);
    assert.equal(document.querySelector('math annotation')?.textContent, source);
});

test('marks tagged display formulas so the equation number can align independently', () => {
    const tagged = renderMarkdownHTML([
        '$$',
        'x^2 + y^2 = z^2, \\tag{5}',
        '$$',
    ].join('\n'));
    assert.match(tagged, /class="math math-display math-display-tagged"/);
    assert.match(tagged, /<mtext>\(5\)<\/mtext>/);
    assert.match(tagged, /class="math-display-equation-number">\(5\)<\/span>/);

    const untagged = renderMarkdownHTML('$$\nx^2 + y^2 = z^2\n$$');
    assert.doesNotMatch(untagged, /math-display-tagged/);
});

test('aligns a complete unparenthesized tag independently', () => {
    const { document } = parseHTML(renderMarkdownHTML('$$x \\tag*{S.1}$$'));

    assert.equal(document.querySelector('.math-display-equation-number')?.textContent, 'S.1');
    assert.equal(document.querySelector('math > semantics > mtable > mtr > mtd:last-child')?.textContent, 'S.1');
    assert.equal(document.querySelector('.math-fallback'), null);
});

test('keeps all of a nested plain-text tag when aligning it independently', () => {
    const { document } = parseHTML(renderMarkdownHTML(
        '$$x \\tag{\\text{A {nested} label}}$$'
    ));

    assert.equal(
        document.querySelector('.math-display-equation-number')?.textContent.replace(/\s/gu, ' '),
        '(A nested label)'
    );
    assert.equal(document.querySelector('.math-fallback'), null);
});

for (const example of [
    {
        name: 'mathematics within a parenthesized tag',
        source: String.raw`x \tag{\(l(I(t))\),}`,
        text: '(l(I(t)),)',
        letters: ['l', 'I', 't'],
    },
    {
        name: 'mathematics within an unparenthesized tag after body text',
        source: String.raw`\text{body} x \tag*{\(a+b\)}`,
        text: 'a+b',
        letters: ['a', 'b'],
    },
    {
        name: 'a nested matrix within a tag',
        source: String.raw`x \tag{\(\begin{smallmatrix}a&b\\c&d\end{smallmatrix}\)}`,
        text: '(abcd)',
        letters: ['a', 'b', 'c', 'd'],
    },
    {
        name: 'styled text within a parenthesized tag',
        source: String.raw`x \tag{\textbf{A}}`,
        text: '(A)',
        styledText: 'A',
    },
    {
        name: 'nested styled text within an unparenthesized tag',
        source: String.raw`x \tag*{\text{outer {\textbf{inner}} label}}`,
        text: 'outer inner label',
        styledText: 'inner',
    },
]) {
    test(`keeps ${example.name} visible as complete MathML`, () => {
        for (const target of ['mktero', 'epub']) {
            const { document } = parseHTML(renderMarkdownHTML(`$$${example.source}$$`, { target }));
            const tag = document.querySelector('math > semantics > mtable > mtr > mtd:last-child');

            assert.ok(document.querySelector('.math-display-native-tagged'), target);
            assert.equal(tag?.textContent.replace(/\s/gu, ' '), example.text, target);
            assert.equal(document.querySelector('.math-display-equation-number'), null, target);
            assert.equal(document.querySelector('.math-fallback, .katex-error'), null, target);
            if (example.letters) {
                assert.deepEqual([...tag.querySelectorAll('mi')].map(node => node.textContent), example.letters, target);
            }
            if (example.styledText) {
                assert.equal(tag.querySelector('[mathvariant="bold"]')?.textContent, example.styledText, target);
            }
        }
        const { document } = parseHTML(renderMarkdownHTML(`$$${example.source}$$`, { target: 'zotero-note' }));
        assert.equal(document.querySelector('pre.math')?.textContent, `$$${example.source}$$`);
        assert.equal(document.querySelector('.math-fallback'), null);
    });
}

test('keeps markup inside plain-text and mathematical tags inert', () => {
    for (const example of [
        {
            source: String.raw`x \tag{\text{<img src=x onerror=alert(1)>}}`,
            text: '(<img src=x onerror=alert(1)>)',
        },
        {
            source: String.raw`x \tag{\(\text{<img src=x onerror=alert(1)>}+y\)}`,
            text: '(<img src=x onerror=alert(1)>+y)',
        },
    ]) {
        const { document } = parseHTML(renderMarkdownHTML(`$$${example.source}$$`));
        const tag = document.querySelector('math > semantics > mtable > mtr > mtd:last-child');
        const alignedTag = document.querySelector('.math-display-equation-number');

        assert.equal(tag?.textContent.replace(/\s/gu, ' '), example.text);
        if (alignedTag) {
            assert.equal(alignedTag.textContent.replace(/\s/gu, ' '), example.text);
        }
        assert.equal(document.querySelector('img, script, [onerror], .math-fallback, .katex-error'), null);
    }
});

test('splits display LaTeX from following Markdown without a blank line', () => {
    const html = renderMarkdownHTML([
        '$$',
        'x^2',
        '$$',
        'Next **paragraph**',
        '\\[',
        'y_1',
        '\\]',
        'Last paragraph',
    ].join('\n'));

    assert.equal((html.match(/class="math math-display"/g) || []).length, 2);
    assert.match(html, /<\/div>\n<p>Next <strong>paragraph<\/strong><\/p>/);
    assert.match(html, /<msup>/);
    assert.match(html, /<msub>/);
    assert.match(html, /<p>Last paragraph<\/p>/);
});

test('supports bracket delimiters and leaves code spans literal', () => {
    const html = renderMarkdownHTML([
        'Inline \\(x_1 + x_2\\) and code `$x$`.',
        '',
        '\\[',
        '\\sum_{i=1}^{n} i',
        '\\]',
    ].join('\n'));

    assert.match(html, /class="math-inline"/);
    assert.match(html, /<msub>/);
    assert.match(html, /class="math math-display"/);
    assert.match(html, /<munderover>/);
    assert.match(html, /<code>\$x\$<\/code>/);
});

test('preserves escaped currency dollars as literal text', () => {
    assert.equal(renderMarkdownHTML('Cost: \\$5'), '<p>Cost: $5</p>\n');
});

test('renders whitespace-padded and escaped inline TeX', () => {
    const html = renderMarkdownHTML(
        'Padded $ x + y $; percent $x+\\%$; dollar $\\$USD$; paren \\( y \\)'
    );

    assert.equal((html.match(/class="math-inline"/g) || []).length, 4);
    assert.doesNotMatch(html, /class="katex-error"/);
    assert.match(html, /<annotation encoding="application\/x-tex">\\\$USD<\/annotation>/);
});

test('preserves emphasis and links around inline LaTeX', () => {
    const html = renderMarkdownHTML(
        '**bold $x^2$**, *italic \\(y_1\\)*, and [linked $z$](https://example.com)'
    );

    assert.match(html, /<strong>bold <span class="math-inline">/);
    assert.match(html, /<em>italic <span class="math-inline">/);
    assert.match(html, /<a href="https:\/\/example\.com"[^>]*>linked <span class="math-inline">/);
    assert.equal((html.match(/class="math-inline"/g) || []).length, 3);
});

test('does not let Markdown emphasis split LaTeX expressions', () => {
    const html = renderMarkdownHTML([
        '$a*b*c$',
        '$\\text{a *word* here}$',
        '$[x](y)$',
        '\\(d*e*f\\)',
        '**outer $g*h*i$ text**',
    ].join(' '));

    assert.equal((html.match(/class="math-inline"/g) || []).length, 5);
    assert.doesNotMatch(html, /\$a<em>/);
    assert.doesNotMatch(html, /href="y"/);
    assert.match(html, /<strong>outer <span class="math-inline">/);
    assert.match(html, /application\/x-tex">\\text\{a \*word\* here\}<\/annotation>/);
});

test('renders display LaTeX inside tight list items', () => {
    const html = renderMarkdownHTML([
        '- $$ x^2 $$',
        '  First item text',
        '- \\[ y_1 \\]',
        '  Second item text',
    ].join('\n'));

    assert.equal((html.match(/class="math math-display"/g) || []).length, 2);
    assert.match(html, /<li><div class="math math-display">/);
    assert.match(html, /<msup>/);
    assert.match(html, /<msub>/);
    assert.match(html, /First item text/);
    assert.match(html, /Second item text/);
});

test('splits display LaTeX from following text inside a blockquote', () => {
    const html = renderMarkdownHTML([
        '> $$',
        '> z^2',
        '> $$',
        '> Quoted text',
    ].join('\n'));

    assert.match(html, /<blockquote>[\s\S]*class="math math-display"/);
    assert.match(html, /<blockquote>[\s\S]*<p>Quoted text<\/p>/);
});

test('falls back without invoking KaTeX for an oversized formula', () => {
    const source = 'x'.repeat(10_001);
    const html = renderMarkdownHTML(`$${source}$`);

    assert.match(html, /class="math-fallback"/);
    assert.doesNotMatch(html, /<math/);
});

test('keeps invalid LaTeX visible without failing Markdown rendering', () => {
    const html = renderMarkdownHTML('Bad $\\frac{$ formula');

    assert.match(html, /class="math-fallback"/);
    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /\\frac\{/);
});

test('keeps unrepairable tags as escaped source for every render target', () => {
    for (const source of [
        String.raw`x \tag{\(l(I(t))\}`,
        String.raw`x \tag{Appendix}\tag{4}`,
        String.raw`x \tag{3} + y \tag{4}`,
        String.raw`x \unsupported \tag{3}\tag{4}`,
        String.raw`\def\x{1}x\tag{3}\tag{4}`,
        String.raw`x \tag{\(<img src=x onerror=alert(1)>\}`,
    ]) {
        for (const target of ['mktero', 'epub', 'zotero-note']) {
            const { document } = parseHTML(renderMarkdownHTML(`Before.\n\n$$${source}$$\n\nAfter.`, { target }));

            assert.equal(document.querySelector('.math-fallback')?.textContent, source, target);
            assert.equal(document.querySelector('math, .katex-error, .math-display-equation-number, img, [onerror]'), null, target);
            assert.deepEqual([...document.querySelectorAll('p')].map(node => node.textContent), ['Before.', 'After.'], target);
        }
    }
});

test('does not let currency text consume a later formula delimiter', () => {
    const html = renderMarkdownHTML('Price $5 and formula $x$; then $y$2 and $z$');

    assert.match(html, /Price \$5 and formula/);
    assert.equal((html.match(/class="math-inline"/g) || []).length, 2);
    assert.match(html, /application\/x-tex">x<\/annotation>/);
    assert.match(html, /application\/x-tex">z<\/annotation>/);
});

test('recognizes inline math followed immediately by CJK prose', () => {
    const markdown = [
        '观察到的基线MADRS评分为$23.6 \\pm 8.3$分，',
        '干预后评分降至$10.2 \\pm 4.8$分。',
    ].join('');

    assert.deepEqual(
        findInlineMathMatches(markdown).map(match => match.raw),
        ['$23.6 \\pm 8.3$', '$10.2 \\pm 4.8$']
    );
});

test('keeps ambiguous dollar pairing before ASCII prose literal', () => {
    const markdown = 'Price $5 and tax$USD';

    assert.deepEqual(findInlineMathMatches(markdown), []);
    assert.doesNotMatch(renderMarkdownHTML(markdown), /class="math-inline"/);
});

test('keeps dollar-wrapped numeric citations paired beside CJK prose', () => {
    const markdown = [
        '结果$[55, 56, 58]$和结论$[56, 60, 77]$，',
        '仍见$[130]$。',
    ].join('');

    assert.deepEqual(
        findInlineMathMatches(markdown).map(match => match.raw),
        ['$[55, 56, 58]$', '$[56, 60, 77]$', '$[130]$']
    );
});

test('does not relax dollar pairing for malformed numeric citations', () => {
    const malformed = [
        '结果$ [55]$和结论',
        '结果$[55]$2',
        '结果$[55, 56<script>]$和结论',
    ];

    for (const markdown of malformed) {
        assert.deepEqual(findInlineMathMatches(markdown), [], markdown);
    }
});

test('handles many rejected dollar candidates in linear time', () => {
    const markdown = '$1'.repeat(32_000);
    const startedAt = performance.now();
    const html = renderMarkdownHTML(markdown);
    const elapsed = performance.now() - startedAt;

    assert.ok(elapsed < 1500, `rendering took ${elapsed.toFixed(0)}ms`);
    assert.doesNotMatch(html, /class="math-inline"/);
});

test('handles many unmatched parenthesis delimiters in linear time', () => {
    const markdown = '\\('.repeat(32_000);
    const startedAt = performance.now();
    const html = renderMarkdownHTML(markdown);
    const elapsed = performance.now() - startedAt;

    assert.ok(elapsed < 1500, `rendering took ${elapsed.toFixed(0)}ms`);
    assert.doesNotMatch(html, /class="math-inline"/);
});

test('handles many unmatched display delimiters in linear time', () => {
    const markdown = '\\[\n'.repeat(16_000);
    const startedAt = performance.now();
    const html = renderMarkdownHTML(markdown);
    const elapsed = performance.now() - startedAt;

    assert.ok(elapsed < 1500, `rendering took ${elapsed.toFixed(0)}ms`);
    assert.doesNotMatch(html, /class="math math-display"/);
});

test('does not rescan long ordinary Markdown at every inline boundary', () => {
    const markdown = [
        '**word** '.repeat(6_000),
        '[word](https://example.com) '.repeat(2_500),
    ].join('\n\n');
    const startedAt = performance.now();
    const html = renderMarkdownHTML(markdown);
    const elapsed = performance.now() - startedAt;

    assert.ok(elapsed < 1500, `rendering took ${elapsed.toFixed(0)}ms`);
    assert.match(html, /<strong>word<\/strong>/);
    assert.match(html, /<a href="https:\/\/example\.com"/);
});

test('handles many valid inline formulas in linear time', () => {
    const markdown = '$x$ '.repeat(16_000);
    const startedAt = performance.now();
    const html = renderMarkdownHTML(markdown);
    const elapsed = performance.now() - startedAt;

    assert.ok(elapsed < 1500, `rendering took ${elapsed.toFixed(0)}ms`);
    assert.match(html, /class="math-inline"/);
});

test('handles formulas split by Markdown tokens in linear time', () => {
    const markdown = '$a*b*c$ '.repeat(8_000);
    const startedAt = performance.now();
    const html = renderMarkdownHTML(markdown);
    const elapsed = performance.now() - startedAt;

    assert.ok(elapsed < 1500, `rendering took ${elapsed.toFixed(0)}ms`);
    assert.match(html, /class="math-inline"/);
    assert.doesNotMatch(html, /\$a<em>/);
});

test('handles large block and inline token arrays without argument overflow', () => {
    const inlineMarkdown = `${'**x** '.repeat(60_000)}$y$`;
    const displayMarkdown = '$$ x $$\ntext\n'.repeat(60_000);

    assert.doesNotThrow(() => renderMarkdownHTML(inlineMarkdown));
    assert.doesNotThrow(() => renderMarkdownHTML(displayMarkdown));
});

test('preserves Markdown after an unmatched parenthesis delimiter', () => {
    const html = renderMarkdownHTML(
        'Text \\( unmatched **bold**, [link](https://example.com), and `code`'
    );

    assert.match(html, /Text \( unmatched/);
    assert.match(html, /<strong>bold<\/strong>/);
    assert.match(html, /<a href="https:\/\/example\.com"/);
    assert.match(html, /<code>code<\/code>/);
});

test('does not cross asymmetrically padded formula delimiters', () => {
    const html = renderMarkdownHTML('Variable $ x is unknown and formula $y$');

    assert.match(html, /Variable \$ x is unknown and formula/);
    assert.equal((html.match(/class="math-inline"/g) || []).length, 1);
    assert.match(html, /application\/x-tex">y<\/annotation>/);
});

test('does not expand user-defined TeX macros', () => {
    const html = renderMarkdownHTML('$\\def\\a{xxxxxxxxxx}\\a\\a$');

    assert.match(html, /class="math-fallback"/);
    assert.doesNotMatch(html, /<math/);
});

test('falls back after the document-wide MathML output budget is exhausted', () => {
    const formula = Array.from({ length: 800 }, () => 'x').join('+');
    const markdown = Array.from({ length: 60 }, () => `$${formula}$`).join(' ');
    const html = renderMarkdownHTML(markdown);

    assert.match(html, /<math/);
    assert.match(html, /class="math-fallback"/);
});

test('escapes raw HTML and refuses unsafe links', () => {
    const html = renderMarkdownHTML([
        '<script>alert(1)</script>',
        '',
        '[bad](javascript:alert(1))',
        '',
        '[good](https://example.com)',
    ].join('\n'));

    assert.equal(html.includes('<script>'), false);
    assert.equal(html.includes('href="javascript:'), false);
    assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
    assert.equal(html.includes('href="https://example.com"'), true);
});

test('renders a paired MinerU algorithm wrapper without visible HTML tags', () => {
    const html = renderMarkdownHTML([
        '<div class="mineru-algorithm" style="white-space: pre-wrap; font-family:monospace;">',
        'Algorithm 1: Continual learning',
        '',
        'Input: task $T_{i}$',
        '',
        'Training Stage:',
        '    Optimize $C_{i}$;',
        '</div>',
    ].join('\n'));

    assert.match(html, /^<section class="mktero-algorithm">/);
    assert.match(html, /Algorithm 1: Continual learning/);
    assert.match(html, /class="math-inline"/);
    assert.match(html, /<msub>/);
    assert.doesNotMatch(html, /&lt;\/?div|<div/i);
});

test('keeps unmatched and unrelated div tags inert and visible', () => {
    const unmatched = renderMarkdownHTML('Result\n\n</div>');
    const unrelated = renderMarkdownHTML([
        '<div class="other">',
        'Unsafe wrapper',
        '</div>',
    ].join('\n'));

    assert.match(unmatched, /&lt;\/div&gt;/);
    assert.match(unrelated, /&lt;div class=&quot;other&quot;&gt;/);
    assert.match(unrelated, /&lt;\/div&gt;/);
    assert.doesNotMatch(unrelated, /<div class="other">/);
});

test('does not trust HTML nested inside a MinerU algorithm wrapper', () => {
    const html = renderMarkdownHTML([
        '<div class="mineru-algorithm" onclick="alert(1)">',
        '<script>alert(2)</script>',
        '',
        'Safe algorithm text.',
        '</div>',
    ].join('\n'));

    assert.match(html, /^<section class="mktero-algorithm">/);
    assert.match(html, /Safe algorithm text/);
    assert.doesNotMatch(html, /onclick|<script/i);
    assert.match(html, /&lt;script&gt;alert\(2\)&lt;\/script&gt;/);
});

test('renders algorithm math that HTML-escaped a greater-than sign', () => {
    const html = renderMarkdownHTML([
        '<div class="mineru-algorithm" style="white-space: pre-wrap; font-family:monospace;">',
        'subject to $\\rho(H) &gt; \\alpha$',
        '</div>',
    ].join('\n'));

    assert.match(html, /^<section class="mktero-algorithm">/);
    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /<mi>ρ<\/mi>/);
    assert.match(html, /<mo>&gt;<\/mo>/);
    assert.match(html, /<mi>α<\/mi>/);
});

test('does not turn HTML-escaped math into raw HTML tags', () => {
    const html = renderMarkdownHTML('$a &lt;script&gt; b$');

    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /katex-error/);
});

test('renders OCR-spaced cases math that nested math inside \\text', () => {
    const html = renderMarkdownHTML([
        '$$',
        'S _ {k} \\leftarrow \\left\\{ \\begin{array}{l l} S _ {k} ^ {\\prime} & \\text {if \\mathcal {R} (\\mathcal {T} _{text {val}, k}) > \\mathcal {R} _{text {best}}} \\\\ S _{k - 1} & \\text {otherwise} \\end{array} \\right.',
        '$$',
    ].join('\n'));

    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /<math/);
    assert.match(html, /<mi>𝒮<\/mi>|<mi>S<\/mi>/);
});

test('repairs an array end glued to OCR spacing commands', () => {
    const html = renderMarkdownHTML([
        '$$',
        '\\begin{array}{l} M ^ {*} = \\arg \\max _ {M} \\mathcal {S} (M \\mid M _ {t}, L, \\mathcal {C}, E), '
            + '\\\\ \\text { s.t. } M _ {i, j} ^ {*} = (M _ {t}) _ {i, j}, \\quad \\forall (i, j) '
            + '\\text { where } L _ {i, j} = 1, \\\\ \\qend{array}',
        '$$',
    ].join('\n'));

    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /<mtable/);
    assert.match(html, /\\end\{array\}/);
    assert.doesNotMatch(html, /\\qend/);
});

test('drops OCR rows that only contain spacing commands', () => {
    const spacing = '\\qquad '.repeat(40).trimEnd();
    const html = renderMarkdownHTML([
        '$$',
        `\\begin{array}{l} a = b, \\\\ ${spacing} \\\\ ${spacing} \\end{array}`,
        '$$',
    ].join('\n'));

    assert.doesNotMatch(html, /katex-error/);
    assert.equal((html.match(/<mtr>/g) || []).length, 1);
    assert.doesNotMatch(html, /(?:\\qquad){5}/);
});

test('keeps spacing commands inside rows that carry content', () => {
    const html = renderMarkdownHTML('$a \\quad b$');

    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /<mspace width="1em"|<mtext|a/);
});

test('keeps ordinary \\text labels without math unchanged', () => {
    const html = renderMarkdownHTML('$\\text{otherwise}$');

    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /otherwise/);
});

test('preserves escaped Markdown punctuation as literal text', () => {
    assert.equal(
        renderMarkdownHTML('\\# literal \\* text'),
        '<p># literal * text</p>\n'
    );
});

test('renders code blocks whose content contains a shorter fence', () => {
    assert.equal(
        renderMarkdownHTML('````\nbefore\n```\nafter\n````'),
        '<pre><code>before\n```\nafter\n</code></pre>\n'
    );
});

test('normalizes Markdown escapes in legacy URL destinations', () => {
    const legacy = 'https://reverie.herokuapp.com/UIST\\_Demo/';
    assert.equal(safeMarkdownLinkURL(legacy), 'https://reverie.herokuapp.com/UIST_Demo/');
    assert.match(
        renderMarkdownHTML(`[demo](${legacy})`),
        /href="https:\/\/reverie\.herokuapp\.com\/UIST_Demo\/"/u
    );
});
test('preserves query parameters in safe links', () => {
    assert.equal(
        renderMarkdownHTML('[search](https://example.com/?a=1&b=2)'),
        '<p><a href="https://example.com/?a=1&amp;b=2" rel="noreferrer">search</a></p>\n'
    );
});

test('does not create nested links when LaTeX appears in a URL label', () => {
    const bareURL = renderMarkdownHTML('https://example.com/$x$');
    const linkedURL = renderMarkdownHTML(
        '[visit https://example.com/$y$](https://outer.example)'
    );

    assert.equal((bareURL.match(/<a /g) || []).length, 1);
    assert.equal((linkedURL.match(/<a /g) || []).length, 1);
    assert.equal((bareURL.match(/class="math-inline"/g) || []).length, 1);
    assert.equal((linkedURL.match(/class="math-inline"/g) || []).length, 1);
    assert.match(linkedURL, /href="https:\/\/outer\.example"/);
});

test('preserves reference links when formulas split Markdown tokens', () => {
    const html = renderMarkdownHTML([
        '$x$ [Inline reference][paper]',
        '',
        '$$',
        'y^2',
        '$$',
        '[Block reference][paper]',
        '',
        '[paper]: https://example.com/paper',
    ].join('\n'));

    assert.equal((html.match(/href="https:\/\/example\.com\/paper"/g) || []).length, 2);
    assert.equal((html.match(/class="math-inline"/g) || []).length, 1);
    assert.equal((html.match(/class="math math-display"/g) || []).length, 1);
    assert.doesNotMatch(html, /\[Inline reference\]\[paper\]/);
    assert.doesNotMatch(html, /\[Block reference\]\[paper\]/);
});

test('renders language fences and resolved MinerU images', () => {
    const html = renderMarkdownHTML([
        '```js',
        'const answer = 42;',
        '```',
        '',
        '![Figure 1](images/figure.png)',
    ].join('\n'), {
        resolveImageURL: path => path === 'images/figure.png'
            ? 'blob:mktero-figure'
            : null,
    });

    assert.match(html, /<code class="language-js">const answer = 42;/);
    assert.match(html, /<img src="blob:mktero-figure" alt="Figure 1">/);
});

test('renders a standalone academic image description as a visible figure caption', () => {
    const caption = 'Figure 1. PRISMA flowchart of inclusion of studies.';
    const html = renderMarkdownHTML(
        `![${caption}](images/figure.png)`,
        { resolveImageURL: () => 'blob:mktero-figure' }
    );

    assert.equal(
        html,
        '<figure class="mktero-figure">'
            + `<img src="blob:mktero-figure" alt="${caption}">`
            + '<figcaption>'
            + '<span class="mktero-figure-label">Figure 1.</span>'
            + ' PRISMA flowchart of inclusion of studies.'
            + '</figcaption>'
            + '</figure>\n'
    );
});

test('renders an unpunctuated academic image caption as a visible figure caption', () => {
    const caption = 'Figure 1 The impact of reusable skills on autonomous research agents.';
    const html = renderMarkdownHTML(
        `![${caption}](images/figure.png)`,
        { resolveImageURL: () => 'blob:mktero-figure' }
    );

    assert.equal(
        html,
        '<figure class="mktero-figure">'
            + `<img src="blob:mktero-figure" alt="${caption}">`
            + '<figcaption>'
            + '<span class="mktero-figure-label">Figure 1</span>'
            + ' The impact of reusable skills on autonomous research agents.'
            + '</figcaption>'
            + '</figure>\n'
    );
});

test('renders inline LaTeX in an academic image caption', () => {
    const html = renderMarkdownHTML(
        '![Fig. 2. Progress from $M_{0}$ to '
            + '$M_{1},\\\\ldots,M_{N}$.](images/figure.png)',
        { resolveImageURL: () => 'blob:mktero-figure' }
    );

    assert.equal((html.match(/class="math-inline"/g) || []).length, 2);
    assert.match(
        html,
        /<figcaption><span class="mktero-figure-label">Fig\. 2\.<\/span>/
    );
    assert.match(html, /<msub><mi>M<\/mi><mn>0<\/mn><\/msub>/);
    assert.match(
        html,
        /application\/x-tex">M_\{1\},\\ldots,M_\{N\}<\/annotation>/
    );
    assert.match(
        html,
        /alt="Fig\. 2\. Progress from M_\{0\} to M_\{1\},\\ldots,M_\{N\}\."/
    );
});

test('keeps unsafe LaTeX and HTML inert in an academic image caption', () => {
    const html = renderMarkdownHTML(
        '![Fig. 2. Unsafe $\\\\def\\\\x{1}$ '
            + '<SCRIPT>alert(1)</SCRIPT>.](images/figure.png)',
        { resolveImageURL: () => 'blob:mktero-figure' }
    );

    assert.match(html, /<code class="math-fallback">\\def\\x\{1\}<\/code>/);
    assert.match(html, /&lt;SCRIPT&gt;alert\(1\)&lt;\/SCRIPT&gt;/);
    assert.doesNotMatch(html, /<script>/i);
});

test('keeps unsafe caption content inert in a marked vertical figure group', () => {
    const html = renderMarkdownHTML([
        '(A)   ',
        '![](images/panel-a.jpg)   ',
        '(B)',
        '',
        '![Fig. 5 Results for (a) safe and (b) <script>alert(1)</script>.]'
            + '(images/panel-b.jpg)',
    ].join('\n'), {
        resolveImageURL: path => `blob:mktero-${path}`,
    });

    assert.match(html, /mktero-figure-group-vertical/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>/i);
});

test('renders consecutive image panels with one shared academic caption', () => {
    const caption = 'Figure 2. Anxiety & depression outcomes.';
    const html = renderMarkdownHTML([
        `${caption}  `,
        '![](images/panel-a.jpg)',
        '',
        '![](images/panel-b.jpg)',
    ].join('\n'), {
        resolveImageURL: path => `blob:mktero-${path}`,
    });

    assert.equal(
        html,
        '<figure class="mktero-figure mktero-figure-group">'
            + '<img src="blob:mktero-images/panel-a.jpg" alt="">'
            + '<img src="blob:mktero-images/panel-b.jpg" alt="">'
            + '<figcaption>'
            + '<span class="mktero-figure-label">Figure 2.</span>'
            + ' Anxiety &amp; depression outcomes.'
            + '</figcaption>'
            + '</figure>\n'
    );
});

test('renders a provider-marked figure grid without exposing its marker', () => {
    const markdown = [
        '<!-- mktero-figure-layout: columns=3 rows=3,3,1 -->',
        '',
        '![](images/panel-a.jpg)',
        '',
        '![](images/panel-b.jpg)',
        '',
        '![](images/panel-c.jpg)',
        '',
        '![](images/panel-d.jpg)',
        '',
        '![](images/panel-e.jpg)',
        '',
        '![](images/panel-f.jpg)',
        '',
        '![](images/panel-g.jpg)',
        '',
        'Figure 4. Seven menstrual cycles.',
    ].join('\n');
    const html = renderMarkdownHTML(markdown, {
        resolveImageURL: path => `blob:mktero-${path}`,
    });

    assert.match(html, /mktero-figure-group-grid/u);
    assert.match(html, /mktero-figure-panels-grid/u);
    assert.match(html, /--mktero-figure-grid-columns:3/u);
    assert.doesNotMatch(html, /mktero-figure-layout/u);
    const legacyHTML = renderMarkdownHTML(
        markdown.replace('mktero-figure-layout', 'mktero-mistral-figure-grid'),
        { resolveImageURL: path => `blob:mktero-${path}` }
    );
    assert.match(legacyHTML, /mktero-figure-group-grid/u);
    assert.doesNotMatch(legacyHTML, /mktero-mistral-figure-grid/u);
});

test('rejects figure layout markers whose row spans exceed the grid width', () => {
    assert.equal(
        parseFigureLayoutMarker(
            '<!-- mktero-figure-layout: columns=2 rows=2,1 spans=2,2,2 -->'
        ),
        null
    );
    assert.deepEqual(
        parseFigureLayoutMarker(
            '<!-- mktero-figure-layout: columns=2 rows=2,1 spans=1,1,2 -->'
        ),
        { columns: 2, rows: [2, 1], spans: [1, 1, 2] }
    );
});

test('keeps repeated extracted axis labels with their shared-caption panels', () => {
    const html = renderMarkdownHTML([
        '![](images/ppg.jpg)  ',
        'Time (s)',
        '',
        '![](images/abp.jpg)  ',
        'Time (s)  ',
        'Fig. 1. SBP and DBP estimation from PPG (left) and ABP (right) signals.',
    ].join('\n'), {
        resolveImageURL: path => `blob:mktero-${path}`,
    });

    assert.equal(
        html,
        '<figure class="mktero-figure mktero-figure-group">'
            + '<div class="mktero-figure-panel">'
            + '<img src="blob:mktero-images/ppg.jpg" alt="">'
            + '<div class="mktero-figure-panel-label">Time (s)</div>'
            + '</div>'
            + '<div class="mktero-figure-panel">'
            + '<img src="blob:mktero-images/abp.jpg" alt="">'
            + '<div class="mktero-figure-panel-label">Time (s)</div>'
            + '</div>'
            + '<figcaption>'
            + '<span class="mktero-figure-label">Fig. 1.</span>'
            + ' SBP and DBP estimation from PPG (left) and ABP (right) signals.'
            + '</figcaption>'
            + '</figure>\n'
    );
});

test('renders one composite image with its trailing panel label and caption', () => {
    const html = renderMarkdownHTML([
        '![](images/posterior.jpg)  ',
        '(b) Draws from posterior distribution  ',
        'Figure 3. (a) Trace plots and (b) posterior draws.',
    ].join('\n'), {
        resolveImageURL: () => 'blob:mktero-posterior',
    });

    assert.equal(
        html,
        '<figure class="mktero-figure mktero-figure-group">'
            + '<div class="mktero-figure-panel">'
            + '<img src="blob:mktero-posterior" alt="">'
            + '<div class="mktero-figure-panel-label">'
            + '(b) Draws from posterior distribution</div>'
            + '</div>'
            + '<figcaption>'
            + '<span class="mktero-figure-label">Figure 3.</span>'
            + ' (a) Trace plots and (b) posterior draws.'
            + '</figcaption>'
            + '</figure>\n'
    );
});

test('does not group an ambiguous label after one image as a composite figure', () => {
    const cases = [
        [
            '![](images/posterior.jpg)  ',
            '(b) Posterior draws  ',
            'Figure 3. Posterior draws.',
        ],
        [
            '![](images/posterior.jpg)  ',
            'Frequency  ',
            'Figure 3. (a) Trace plots and (b) posterior draws.',
        ],
    ];

    for (const lines of cases) {
        const html = renderMarkdownHTML(lines.join('\n'), {
            resolveImageURL: () => 'blob:mktero-posterior',
        });

        assert.doesNotMatch(html, /mktero-figure-group/, lines.join('\n'));
    }
});

test('does not treat different prose lines between images as panel labels', () => {
    const html = renderMarkdownHTML([
        '![](images/first.jpg)  ',
        'First result needs discussion.',
        '',
        '![](images/second.jpg)  ',
        'Second result needs separate discussion.  ',
        'Fig. 3. Comparison of both results.',
    ].join('\n'), {
        resolveImageURL: path => `blob:mktero-${path}`,
    });

    assert.doesNotMatch(html, /mktero-figure-group/);
    assert.match(html, /First result needs discussion\./);
    assert.match(html, /Second result needs separate discussion\./);
});

test('keeps extracted panel labels inert when grouping figures', () => {
    const html = renderMarkdownHTML([
        '![](images/first.jpg)  ',
        'Time <script>alert(1)</script> (s)',
        '',
        '![](images/second.jpg)  ',
        'Time <script>alert(1)</script> (s)  ',
        'Fig. 4. Unsafe extracted axis labels.',
    ].join('\n'), {
        resolveImageURL: path => `blob:mktero-${path}`,
    });

    assert.match(html, /mktero-figure-group/);
    assert.match(html, /Time &lt;script&gt;alert\(1\)&lt;\/script&gt; \(s\)/);
    assert.doesNotMatch(html, /<script>/i);
});

test('keeps academic-looking descriptions on inline images inline', () => {
    const html = renderMarkdownHTML(
        'See ![Figure 1. Participant flow.](images/figure.png) for details.',
        { resolveImageURL: () => 'blob:mktero-figure' }
    );

    assert.doesNotMatch(html, /<figure/);
    assert.match(
        html,
        /<p>See <img src="blob:mktero-figure" alt="Figure 1\. Participant flow\."> for details\.<\/p>/
    );
});

test('escapes visible academic captions independently from image attributes', () => {
    const html = renderMarkdownHTML(
        '![Figure 2. A & B <script>.](images/figure.png)',
        { resolveImageURL: () => 'blob:mktero-figure' }
    );

    assert.match(html, /alt="Figure 2\. A &amp; B &lt;script&gt;\."/);
    assert.match(
        html,
        /<figcaption><span class="mktero-figure-label">Figure 2\.<\/span> A &amp; B &lt;script&gt;\.<\/figcaption>/
    );
    assert.doesNotMatch(html, /<script>/);
});

test('does not load unresolved or external Markdown images', () => {
    const html = renderMarkdownHTML('![Remote](https://example.com/tracker.png)');

    assert.equal(html.includes('<img'), false);
    assert.match(html, /class="missing-image">Remote<\/span>/);
});

test('accepts local base64 raster images and rejects other data image types', () => {
    const dataURL = 'data:image/png;base64,AQID';
    const html = renderMarkdownHTML('![Figure](figure.png)', {
        resolveImageURL: () => dataURL,
    });
    const svg = renderMarkdownHTML('![Vector](figure.svg)', {
        resolveImageURL: () => 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    });
    const script = renderMarkdownHTML('![Script](figure.png)', {
        resolveImageURL: () => 'data:text/html;base64,PHNjcmlwdD4=',
    });

    assert.match(html, /<img src="data:image\/png;base64,AQID" alt="Figure">/);
    assert.match(svg, /class="missing-image">Vector<\/span>/);
    assert.match(script, /class="missing-image">Script<\/span>/);
});

test('keeps LaTeX in image alt text plain and accessible', () => {
    const missing = renderMarkdownHTML('![$x$](missing.png)');
    const resolved = renderMarkdownHTML('![$x$](figure.png)', {
        resolveImageURL: () => 'blob:mktero-figure',
    });

    assert.match(missing, /class="missing-image">x<\/span>/);
    assert.doesNotMatch(missing, /&lt;span/);
    assert.match(resolved, /alt="x"/);
    assert.doesNotMatch(resolved, /alt="[^"]*&lt;/);
});

test('keeps the safe inline tags emitted by Zotero structured extraction', () => {
    const html = renderMarkdownHTML('H<sub>2</sub>O<br>next');

    assert.equal(html, '<p>H<sub>2</sub>O<br>next</p>\n');
});

test('renders compact raw HTML tables emitted by MinerU', () => {
    const html = renderMarkdownHTML(
        '<table><tr><td>Title {1}</td><td>Value</td></tr></table>'
    );

    assert.equal(
        html,
        '<table><tr><td>Title {1}</td><td>Value</td></tr></table>'
    );
    assert.doesNotMatch(html, /&lt;table&gt;/);
});

test('renders LaTeX in academic HTML table captions', () => {
    const html = renderMarkdownHTML([
        'Table 1: Baseline runtimes suffer $\\mathcal{O}(T^{2})$ accumulation '
            + 'and a bounded $\\mathcal{O}(1)$ footprint.',
        '',
        '<table><tr><td>Runtime</td><td>Score</td></tr></table>',
    ].join('\n'));

    assert.match(html, /<span class="mktero-table-label">Table 1:<\/span>/);
    assert.equal((html.match(/class="math-inline"/g) || []).length, 2);
    assert.match(
        html,
        /<annotation encoding="application\/x-tex">\\mathcal\{O\}\(T\^\{2\}\)<\/annotation>/
    );
    assert.match(
        html,
        /<annotation encoding="application\/x-tex">\\mathcal\{O\}\(1\)<\/annotation>/
    );
    assert.doesNotMatch(html, /\$\\mathcal\{O\}/);
});

test('renders LaTeX in academic GFM table captions', () => {
    const html = renderMarkdownHTML([
        'Table 6: Runtimes suffer $O(N^{2})$ collapse and keep an $O(1)$ footprint.',
        '',
        '| Horizon | Score |',
        '| --- | --- |',
        '| 10 | 1.00 |',
    ].join('\n'));

    assert.match(html, /<span class="mktero-table-label">Table 6:<\/span>/);
    assert.equal((html.match(/class="math-inline"/g) || []).length, 2);
    assert.doesNotMatch(html, /\$O\(N\^\{2\}\)/);
    assert.doesNotMatch(html, /\$O\(1\)/);
});

test('renders a MinerU table caption as the native table caption', () => {
    const html = renderMarkdownHTML([
        'Table 3 Means & standard deviations of desired emotions',
        '',
        '<table><tr><td>Measure</td><td>m</td><td>SD</td></tr></table>',
    ].join('\n'));

    assert.equal(
        html,
        '<table><caption>'
            + '<span class="mktero-table-label">Table 3</span>'
            + ' Means &amp; standard deviations of desired emotions'
            + '</caption><tr><td>Measure</td><td>m</td><td>SD</td></tr></table>'
    );
});

test('renders a trailing MinerU HTML table caption above the table', () => {
    const html = renderMarkdownHTML([
        '<table><tr><td>Model</td><td>BIC</td></tr></table>',
        '',
        'Table 1. Model selection criteria for stages I and II.',
    ].join('\n'));

    assert.equal(
        html,
        '<table><caption>'
            + '<span class="mktero-table-label">Table 1.</span>'
            + ' Model selection criteria for stages I and II.'
            + '</caption><tr><td>Model</td><td>BIC</td></tr></table>'
    );
});

test('renders a trailing GFM table caption above the table', () => {
    const html = renderMarkdownHTML([
        '| Model | BIC |',
        '| --- | ---: |',
        '| I | 42 |',
        '',
        'Table 1. Model selection criteria.',
    ].join('\n'));

    assert.match(
        html,
        /^<table><caption><span class="mktero-table-label">Table 1\.<\/span> Model selection criteria\.<\/caption>/
    );
    assert.doesNotMatch(html, /<p>Table 1/);
});

test('does not bind a table to a caption beyond intervening prose', () => {
    const html = renderMarkdownHTML([
        '<table><tr><td>Model</td></tr></table>',
        '',
        'This paragraph discusses the model.',
        '',
        'Table 1. Model selection criteria.',
    ].join('\n'));

    assert.doesNotMatch(html, /<caption>/);
    assert.match(html, /<p>This paragraph discusses the model\.<\/p>/);
    assert.match(html, /<p>Table 1\. Model selection criteria\.<\/p>/);
});

test('keeps a preceding table caption when another caption follows the table', () => {
    const html = renderMarkdownHTML([
        'Table 1. Preferred caption.',
        '',
        '<table><tr><td>Model</td></tr></table>',
        '',
        'Table 2. Separate text.',
    ].join('\n'));

    assert.equal(html.match(/<caption>/g)?.length, 1);
    assert.match(
        html,
        /<caption><span class="mktero-table-label">Table 1\.<\/span> Preferred caption\.<\/caption>/
    );
    assert.match(html, /<p>Table 2\. Separate text\.<\/p>/);
});

test('recovers table and figure captions assigned to one MinerU image', () => {
    const tableCaption = [
        'Table 2. Histogram of BMI and body mass index (BMI)',
        'classification.',
    ].join(' ');
    const figureCaption = [
        'Figure 1. Histogram of Body Mass Index (BMI)',
        'classification.',
    ].join(' ');
    const html = renderMarkdownHTML([
        '<table><tr><td>Category</td><td>BMI</td></tr></table>',
        '',
        `![${tableCaption}](images/histogram.jpg)`,
        figureCaption,
    ].join('\n'), {
        resolveImageURL: () => 'blob:mktero-histogram',
    });

    assert.match(
        html,
        /<table><caption><span class="mktero-table-label">Table 2\.<\/span> Histogram of BMI and body mass index \(BMI\) classification\.<\/caption>/
    );
    assert.match(
        html,
        /<img src="blob:mktero-histogram" alt="Figure 1\. Histogram of Body Mass Index \(BMI\) classification\.">/
    );
    assert.match(
        html,
        /<figcaption><span class="mktero-figure-label">Figure 1\.<\/span> Histogram of Body Mass Index \(BMI\) classification\.<\/figcaption>/
    );
    assert.doesNotMatch(html, /<p>Figure 1/);
});

test('keeps a captioned table image unchanged without a following figure caption', () => {
    const html = renderMarkdownHTML([
        '<table><tr><td>Category</td><td>BMI</td></tr></table>',
        '',
        '![Table 2. BMI classification.](images/table.jpg)',
    ].join('\n'), {
        resolveImageURL: () => 'blob:mktero-table-image',
    });

    assert.doesNotMatch(html, /<table><caption>/);
    assert.match(
        html,
        /<figcaption><span class="mktero-figure-label">Table 2\.<\/span> BMI classification\.<\/figcaption>/
    );
});

test('renders a MinerU split table heading and description as one captioned table', () => {
    const html = renderMarkdownHTML([
        '## Table 2',
        '',
        'PICO criteria for inclusion and exclusion in systematic review.',
        '',
        '<table><tr><td>Parameters</td><td>Inclusion Criteria</td></tr></table>',
    ].join('\n'));

    assert.equal(
        html,
        '<table><caption>'
            + '<span class="mktero-table-label">Table 2</span>'
            + ' PICO criteria for inclusion and exclusion in systematic review.'
            + '</caption><tr><td>Parameters</td>'
            + '<td>Inclusion Criteria</td></tr></table>'
    );
});

test('renders a split plain-text Roman table label as one captioned table', () => {
    const html = renderMarkdownHTML([
        'TABLE I  ',
        'OVERVIEW OF DOWNSTREAM BCI TASKS AND DATASETS.',
        '',
        '<table><tr><td>BCI Tasks</td><td>Datasets</td></tr></table>',
    ].join('\n'));

    assert.equal(
        html,
        '<table><caption>'
            + '<span class="mktero-table-label">TABLE I</span>'
            + ' OVERVIEW OF DOWNSTREAM BCI TASKS AND DATASETS.'
            + '</caption><tr><td>BCI Tasks</td>'
            + '<td>Datasets</td></tr></table>'
    );
});

test('renders a blank-line-separated plain-text table label and description as one caption', () => {
    const html = renderMarkdownHTML([
        'TABLE V',
        '',
        'COMPARISON OF DIFFERENT ADAPTATION PARADIGMS.',
        '',
        '<table><tr><td>Paradigm</td><td>Performance</td></tr></table>',
    ].join('\n'));

    assert.equal(
        html,
        '<table><caption>'
            + '<span class="mktero-table-label">TABLE V</span>'
            + ' COMPARISON OF DIFFERENT ADAPTATION PARADIGMS.'
            + '</caption><tr><td>Paradigm</td>'
            + '<td>Performance</td></tr></table>'
    );
});

test('does not group a blank-line-separated table label across extra prose', () => {
    const html = renderMarkdownHTML([
        'TABLE V',
        '',
        'Comparison of adaptation paradigms.',
        '',
        'This separate paragraph explains the evaluation.',
        '',
        '<table><tr><td>Paradigm</td></tr></table>',
    ].join('\n'));

    assert.doesNotMatch(html, /<caption>/);
    assert.match(html, /^<p>TABLE V<\/p>/);
    assert.match(html, /<p>This separate paragraph explains the evaluation\.<\/p>/);
});

test('escapes markup in a MinerU split table description', () => {
    const html = renderMarkdownHTML([
        '## Table 2',
        '',
        'Results <img src=x onerror="alert(1)">',
        '',
        '<table><tr><td>Safe</td></tr></table>',
    ].join('\n'));

    assert.match(
        html,
        /<caption><span class="mktero-table-label">Table 2<\/span> Results &lt;img/
    );
    assert.doesNotMatch(html, /<caption>[\s\S]*<img/i);
    assert.doesNotMatch(html, /onerror="alert\(1\)"/);
});

test('renders academic table captions throughout a Markdown document', () => {
    const html = renderMarkdownHTML([
        'Before',
        '',
        'Table 1 First results',
        '',
        '<table><tr><td>One</td></tr></table>',
        '',
        'Between',
        '',
        'Table 2 Second results',
        '',
        '<table><tr><td>Two</td></tr></table>',
        '',
        'After',
    ].join('\n'));

    assert.match(html, /^<p>Before<\/p>/);
    assert.match(html, /<p>Between<\/p>/);
    assert.match(html, /<p>After<\/p>\n$/);
    assert.equal(html.match(/<caption>/g)?.length, 2);
    assert.match(
        html,
        /<caption><span class="mktero-table-label">Table 1<\/span> First results<\/caption>/
    );
    assert.match(
        html,
        /<caption><span class="mktero-table-label">Table 2<\/span> Second results<\/caption>/
    );
    assert.doesNotMatch(html, /<p>Table [12]/);
});

test('preserves reference definitions across a captioned table', () => {
    const html = renderMarkdownHTML([
        'Read [the results][results].',
        '',
        'Table 1 Results',
        '',
        '<table><tr><td>Score</td><td>42</td></tr></table>',
        '',
        '[results]: https://example.com/results',
    ].join('\n'));

    assert.match(
        html,
        /<a href="https:\/\/example\.com\/results" rel="noreferrer">the results<\/a>/
    );
    assert.match(html, /<caption>/);
});

test('renders a caption above a multiline raw HTML table', () => {
    const html = renderMarkdownHTML([
        'Table 3 Multiline results',
        '',
        '<table>',
        '<tr><td>Measure</td><td>Value</td></tr>',
        '<tr><td>Score</td><td>42</td></tr>',
        '</table>',
    ].join('\n'));

    assert.match(
        html,
        /^<table><caption><span class="mktero-table-label">Table 3<\/span> Multiline results<\/caption>/
    );
    assert.match(html, /<tr><td>Score<\/td><td>42<\/td><\/tr>/);
    assert.doesNotMatch(html, /<p>Table 3/);
});

test('renders inline LaTeX inside raw HTML table cells', () => {
    const html = renderMarkdownHTML(
        '<table><tr><td>Key</td><td>C major is $C^{\\#}/D^b$</td></tr></table>'
    );

    assert.match(html, /<td>C major is <span class="math-inline">/);
    assert.match(html, /<math/);
    assert.match(html, /<msup>/);
    assert.doesNotMatch(html, /\$C\^\{/);
});

test('renders parenthesized LaTeX inside raw HTML table headers', () => {
    const html = renderMarkdownHTML(
        '<table><tr><th>\\(x^2\\)</th><td>$y$</td></tr></table>'
    );

    assert.equal((html.match(/class="math-inline"/g) || []).length, 2);
    assert.match(html, /<th><span class="math-inline">[\s\S]*<msup>/);
    assert.match(html, /application\/x-tex">x\^2<\/annotation>/);
});

test('keeps code literal while rendering adjacent raw table math', () => {
    const html = renderMarkdownHTML(
        '<table><tr><td><code>$x$</code></td><td>$y$</td></tr></table>'
    );

    assert.match(html, /<td><code>\$x\$<\/code><\/td>/);
    assert.equal((html.match(/class="math-inline"/g) || []).length, 1);
    assert.match(html, /application\/x-tex">y<\/annotation>/);
});

test('shares the document-wide math budget with raw table formulas', () => {
    const cells = Array.from(
        { length: 1_000 },
        () => '<td>$x$</td>'
    ).join('');
    const html = renderMarkdownHTML(
        `<table><tr>${cells}</tr></table>\n\n$z$`
    );

    assert.equal((html.match(/<math/g) || []).length, 1_000);
    assert.match(
        html,
        /<p><span class="math-inline"><code class="math-fallback">z<\/code><\/span><\/p>/
    );
});

test('sanitizes attributes and unsafe elements inside raw HTML tables', () => {
    const html = renderMarkdownHTML([
        '<table onclick="alert(1)"><tr><td colspan="2">Safe',
        '<img src="https://example.com/tracker.png" onerror="alert(2)">',
        '<script>alert(3)</script></td></tr></table>',
    ].join(''));

    assert.match(html, /^<table><tr><td colspan="2">Safe/);
    assert.doesNotMatch(html, /onclick|<script|<img/i);
    assert.match(html, /&lt;img [\s\S]*&lt;script&gt;alert\(3\)&lt;\/script&gt;/);
});

test('preserves safe table spans, formatting, and existing HTML entities', () => {
    const html = renderMarkdownHTML([
        '<table><tr><th rowspan="2" onclick="alert(1)">',
        '<strong>A &amp; B</strong><br>Line 2</th>',
        '<td colspan="2"><em>Value</em></td></tr></table>',
    ].join(''));

    assert.equal(html, [
        '<table><tr><th rowspan="2">',
        '<strong>A &amp; B</strong><br>Line 2</th>',
        '<td colspan="2"><em>Value</em></td></tr></table>',
    ].join(''));
    assert.doesNotMatch(html, /onclick|&amp;amp;/);
});

test('renders an OCR accent command that replaced a bold letter', () => {
    const html = renderMarkdownHTML('where $[L_{\\mathbf{v}|\\u}\\phi](\\mathbf{v}) = '
        + '\\int p(\\mathbf{v} \\mid \\mathbf{u})\\phi(\\mathbf{u}) \\, d\\mathbf{u}$');

    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /<mi>u<\/mi>/);
    assert.doesNotMatch(html, /\|\\u/);
});

test('keeps accent commands that still carry their argument', () => {
    const html = renderMarkdownHTML('$\\u{a} \\v{b}$');

    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /<math/);
});

test('renders a long OCR formula wrapped across a soft line break', () => {
    const html = renderMarkdownHTML([
        'where $L_{\\mathbf{v}|\\u}\\phi = \\int p(\\mathbf{v} \\mid \\mathbf{u})\\phi(\\mathbf{u}),',
        'd\\mathbf{u}$ . Injectivity of L means that distinct latent states induce distinguishable futures.',
    ].join('\n'));

    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /<math/);
    assert.doesNotMatch(html, /\$L_/);
});

test('keeps dollar amounts in prose that wrap across lines as text', () => {
    const html = renderMarkdownHTML('The budget grew from $5\nand later reached $10 today.');

    assert.doesNotMatch(html, /<math/);
    assert.match(html, /\$5/);
    assert.match(html, /\$10/);
});

test('renders escaped significance markers in a figure caption', () => {
    const caption = 'Figure 5. Ablation results. Significance markers from paired t-tests: '
        + '\\\\* $p \\\\leq 0.05$ , \\\\*\\\\* $p \\\\leq 0.01$ , '
        + '\\\\*\\\\*\\\\* $p < 0.001$ , and non-significant in absence.';
    const html = renderMarkdownHTML(`![${caption}](images/f5.png)`, {
        resolveImageURL: () => 'blob:f5',
    });
    const figcaption = html.slice(html.indexOf('<figcaption'), html.indexOf('</figcaption>'));
    // Strip repeatedly: one pass can leave a tag behind ("<scr<script>ipt>").
    let plain = figcaption;
    let previous;
    do {
        previous = plain;
        plain = plain
            .replace(/<span class="math-inline">[\s\S]*?<\/span><\/span>/g, 'MATH')
            .replace(/<[^>]+>/g, '');
    } while (plain !== previous);

    assert.match(plain, /t-tests: \* MATH , \*\* MATH , \*\*\* MATH ,/);
    assert.doesNotMatch(plain, /\\[\\*]/);
});

test('renders a figure legend whose note precedes the academic label', () => {
    const alt = 'Data were acquired from 12 odors presented at two concentrations. '
        + 'Extended Data Fig. 5 | Odor-odor correlation at different level processing. '
        + 'A. Glomerular odor-odor correlations.';
    const html = renderMarkdownHTML(`![${alt}](images/f5.png)`, {
        resolveImageURL: () => 'blob:f5',
    });
    const figcaption = html.slice(html.indexOf('<figcaption'), html.indexOf('</figcaption>'));

    assert.match(figcaption, /<span class="mktero-figure-label">Extended Data Fig\. 5 \|<\/span>/);
    assert.match(figcaption, /Data were acquired from 12 odors/);
    assert.match(figcaption, /Odor-odor correlation at different level processing/);
});

test('shows a block marked cannot parse as its escaped source', () => {
    // A few thousand stars overflow marked's stack.
    const broken = `<img src=x onerror=alert(1)>${'*'.repeat(5_000)}x${'*'.repeat(5_000)}`;
    const html = renderMarkdownHTML(`# Results\n\nBefore **bold**.\n\n${broken}\n\nAfter *italic*.`);

    assert.match(html, /<h1>Results<\/h1>/);
    assert.match(html, /<p>Before <strong>bold<\/strong>\.<\/p>/);
    assert.match(html, /<p>After <em>italic<\/em>\.<\/p>/);
    assert.match(html, /<p class="markdown-source-fallback">&lt;img src=x onerror=alert\(1\)&gt;\*{5000}x\*{5000}<\/p>/);
    assert.doesNotMatch(html, /<img/);
});

test('keeps rendering the other blocks when one block fails', () => {
    const html = renderMarkdownHTML([
        'Intro with **bold**.',
        '![Broken](images/broken.png)\nLine two',
        '![Figure](images/figure.png)',
    ].join('\n\n'), {
        resolveImageURL(path) {
            if (path === 'images/broken.png') throw new Error('Damaged asset');
            return 'blob:figure';
        },
    });

    assert.match(html, /<p>Intro with <strong>bold<\/strong>\.<\/p>/);
    assert.match(html, /<p class="markdown-source-fallback">!\[Broken\]\(images\/broken\.png\)<br>Line two<\/p>/);
    assert.match(html, /<img src="blob:figure" alt="Figure"/);
});

test('does not parse lists or quotes nested hundreds deep', () => {
    const list = Array.from({ length: 3_000 }, (_, depth) => `${'  '.repeat(depth)}- <b>x</b>`).join('\n');
    const quote = Array.from({ length: 1_000 }, (_, depth) => `${'>'.repeat(depth + 1)} x`).join('\n');
    // Moderately deep, but wide: each item is read again at every level.
    const wide = [
        ...Array.from({ length: 120 }, (_, depth) => `${'  '.repeat(depth)}- x`),
        ...Array.from({ length: 2_000 }, () => `${'  '.repeat(120)}- y`),
    ].join('\n');
    const startedAt = performance.now();
    const html = renderMarkdownHTML(`Intro **bold**.\n\n${list}\n\n${quote}\n\n${wide}`);
    const elapsed = performance.now() - startedAt;

    assert.ok(elapsed < 1500, `rendering took ${elapsed.toFixed(0)}ms`);
    assert.match(html, /<p>Intro <strong>bold<\/strong>\.<\/p>/);
    assert.equal(html.match(/class="markdown-source-fallback"/g)?.length, 3);
    assert.doesNotMatch(html, /<ul>|<blockquote>|<b>/);
    assert.match(html, /- &lt;b&gt;x&lt;\/b&gt;/);
});

test('renders deep but ordinary nesting, indented code, and large tables normally', () => {
    const list = Array.from({ length: 30 }, (_, depth) => `${'  '.repeat(depth)}- level ${depth}`).join('\n');
    const code = `\`\`\`\n${Array.from({ length: 5_000 }, () => `${' '.repeat(24)}call_with(x_value);`).join('\n')}\n\`\`\``;
    const table = ['| Row | Value |', '|---|---|', ...Array.from({ length: 3_000 }, (_, row) => `| ${row} | **v** ${row} |`)].join('\n');
    // Many lines with shallow indentation are long, not deeply nested.
    const quote = Array.from({ length: 50_001 }, (_, line) => `> Quoted line ${line}`).join('\n');
    const aligned = Array.from({ length: 2_001 }, (_, line) => `${' '.repeat(60)}${line} aligned`).join('\n');
    const startedAt = performance.now();
    const html = renderMarkdownHTML([list, code, table, quote, aligned].join('\n\n'));
    const elapsed = performance.now() - startedAt;

    assert.ok(elapsed < 1500, `rendering took ${elapsed.toFixed(0)}ms`);
    assert.doesNotMatch(html, /markdown-source-fallback/);
    assert.equal(html.match(/<ul>/g)?.length, 30);
    assert.equal(html.match(/<pre><code>/g)?.length, 2);
    assert.equal(html.match(/<tr>/g)?.length, 3_001);
    assert.match(html, /<blockquote>\n<p>Quoted line 0/);
});

test('keeps blank lines inside fenced code when another block falls back', () => {
    const broken = `${'*'.repeat(5_000)}x${'*'.repeat(5_000)}`;
    const html = renderMarkdownHTML(`\`\`\`\nfirst()\n\nsecond()\n\`\`\`\n\n${broken}`);

    assert.match(html, /<pre><code>first\(\)\n\nsecond\(\)\n<\/code><\/pre>/);
    assert.match(html, /markdown-source-fallback/);
});

test('keeps one math budget for a document rendered block by block', () => {
    const formulas = Array.from({ length: 1_200 }, () => '$x$').join('\n\n');
    // Deep nesting is rejected before marked runs, so the formulas are one
    // stretch and have to share the budget of a single render.
    const nested = Array.from({ length: 600 }, (_, depth) => `${'  '.repeat(depth)}- x`).join('\n');
    const costly = renderMarkdownHTML(`${formulas}\n\n${nested}`);
    assert.match(costly, /markdown-source-fallback/);
    assert.equal(costly.match(/class="katex"/g)?.length, 1_000);

    // A thrown render takes the other split. The throw comes from the caller,
    // not from marked: a paragraph of asterisks overflows only some stacks,
    // and CI renders it.
    const thrown = renderMarkdownHTML(`${formulas}\n\n![Broken](images/broken.png)`, {
        resolveImageURL() {
            throw new Error('Damaged asset');
        },
    });
    assert.match(thrown, /markdown-source-fallback/);
    assert.equal(thrown.match(/class="katex"/g)?.length, 1_000);
});

test('renders note quotes and paired section labels without directive text', () => {
    const html = renderMarkdownHTML([
        '<!-- mktero-section: article-info -->',
        '',
        'Affiliation one.',
        '',
        '## Inner heading',
        '',
        '<!-- /mktero-section -->',
        '',
        'Body text.',
        '',
        '<!-- mktero-note: footnote -->',
        '> Quoted in a practitioner newsletter.',
        '',
        '> Ordinary quote.',
    ].join('\n'), {
        translate: (key, variables) => translateMessage('zh-CN', key, variables),
    });

    assert.match(html, /<p class="mktero-section-label"><strong>文章信息<\/strong><\/p>/);
    assert.match(html, /<h2>Inner heading<\/h2>/);
    assert.match(html, /<p>Affiliation one\.<\/p>/);
    assert.match(html, /<p>Body text\.<\/p>/);
    assert.match(html, /<blockquote class="mktero-note">\n<p>Quoted in a practitioner newsletter\.<\/p>/);
    assert.match(html, /<blockquote>\n<p>Ordinary quote\.<\/p>/);
    assert.doesNotMatch(html, /<!--\s*mktero-/);
});

test('drops an unpaired section directive and leaves its content as ordinary blocks', () => {
    const html = renderMarkdownHTML([
        '<!-- mktero-section: article-info -->',
        '',
        '<!-- mktero-section: reporting-summary -->',
        '',
        'Nested.',
        '',
        '<!-- /mktero-section -->',
        '',
        '<!-- mktero-section: author-biographies -->',
        '',
        'Never closed.',
    ].join('\n'));

    assert.doesNotMatch(html, /<!--\s*mktero-/);
    assert.doesNotMatch(html, /mktero-section-label/);
    assert.match(html, /<p>Nested\.<\/p>/);
    assert.match(html, /<p>Never closed\.<\/p>/);
});

test('does not treat escaped, fenced, or inline directive text as a directive', () => {
    const html = renderMarkdownHTML([
        'Text \\<!-- mktero-note: footnote --> more',
        '',
        '```',
        '<!-- mktero-section: article-info -->',
        '```',
        '',
        'See <!-- mktero-note: footnote --> inline.',
    ].join('\n'));

    assert.match(html, /mktero-note: footnote/);
    assert.match(html, /mktero-section: article-info/);
    assert.doesNotMatch(html, /mktero-note"|mktero-section-label/);
    assert.doesNotMatch(html, /<blockquote class="mktero-note">/);
});

test('renders a tagged display formula inline for note quotes', () => {
    const html = renderInlineMathTextHTML([
        '$$',
        '\\mathcal {A} _ {\\mathrm{res}} = (M _ {\\theta}, H, \\mathcal {K}),\\tag{4}',
        '$$',
    ].join('\n'));

    assert.match(html, /<math/);
    assert.match(html, /\(4\)/);
    assert.doesNotMatch(html, /katex-error|\\tag/);
});
