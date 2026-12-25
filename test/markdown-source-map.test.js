import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createMarkdownSourceMap,
    resolveStitchedSourceRanges,
    resolvePDFPageIndexHint,
    resolveSourceMapRegion,
    resolveSourceMapSelectionLocation,
} from '../src/core/markdown-source-map.js';

test('clips a stitched paragraph without joining separate regions of one page', () => {
    const markdown = 'Introduction and results follow.';
    const locations = [
        { pageIndex: 3, bbox: [100, 640, 440, 720] },
        { pageIndex: 3, bbox: [100, 720, 640, 810] },
        { pageIndex: 4, bbox: [100, 100, 600, 160] },
    ];
    const entry = {
        type: 'text', markdownFrom: 0, markdownTo: markdown.length, locations,
        locationRanges: [
            { markdownFrom: 0, markdownTo: 12, location: locations[0] },
            { markdownFrom: 13, markdownTo: 16, location: locations[1] },
            { markdownFrom: 17, markdownTo: markdown.length, location: locations[2] },
        ],
    };
    const range = { from: 5, to: 24 };
    assert.deepEqual(resolveStitchedSourceRanges([entry], range, markdown), [
        { from: 5, to: 12, ...locations[0] },
        { from: 13, to: 16, ...locations[1] },
        { from: 17, to: 24, ...locations[2] },
    ]);
    const samePage = { from: 6, to: 14 };
    assert.deepEqual(resolveStitchedSourceRanges([entry], samePage, markdown), [
        { from: 6, to: 12, ...locations[0] },
        { from: 13, to: 14, ...locations[1] },
    ]);
    assert.deepEqual(resolveStitchedSourceRanges([entry], { from: 6, to: 12 }, markdown), [
        { from: 6, to: 12, ...locations[0] },
    ]);
    assert.equal(resolveStitchedSourceRanges([entry, entry], range, markdown), null);
    const [first, middle, last] = entry.locationRanges;
    const sameBox = { ...entry, locationRanges: [first, { ...middle, location: locations[0] }, last] };
    assert.equal(resolveStitchedSourceRanges([sameBox], samePage, markdown), null);
    for (const locationRanges of [
        undefined, [first, last], [first, middle, { ...last, markdownFrom: 15 }],
        [last, first, middle], [first, middle, { ...last, markdownTo: 22 }],
        [first, middle, { ...last, location: { ...locations[2], pageIndex: 7 } }],
    ]) {
        assert.equal(resolveStitchedSourceRanges([{ ...entry, locationRanges }], range, markdown), null);
    }
});

test('resolves a selection location across mapped blocks', () => {
    const sourceMap = [{
        type: 'text',
        markdownFrom: 0,
        markdownTo: 40,
        locations: [{ pageIndex: 3, bbox: [100, 120, 900, 220] }],
    }, {
        type: 'text',
        markdownFrom: 42,
        markdownTo: 90,
        locations: [{ pageIndex: 3, bbox: [80, 240, 900, 420] }],
    }, {
        type: 'text',
        markdownFrom: 92,
        markdownTo: 140,
        locations: [{ pageIndex: 4, bbox: [80, 100, 900, 200] }],
    }];

    // A selection inside one block keeps that block's region.
    assert.deepEqual(
        resolveSourceMapSelectionLocation(
            sourceMap,
            { from: 10, to: 20 },
            140
        ),
        { pageIndex: 3, bbox: [100, 120, 900, 220] }
    );
    // Spanning two blocks on one page unites their regions.
    assert.deepEqual(
        resolveSourceMapSelectionLocation(
            sourceMap,
            { from: 10, to: 60 },
            140
        ),
        { pageIndex: 3, bbox: [80, 120, 900, 420] }
    );
    // Spanning pages navigates to the selection's first page.
    assert.deepEqual(
        resolveSourceMapSelectionLocation(
            sourceMap,
            { from: 10, to: 120 },
            140
        ),
        { pageIndex: 3, bbox: [80, 120, 900, 420] }
    );
    // An unmapped gap between blocks has no region.
    assert.equal(
        resolveSourceMapSelectionLocation(
            sourceMap,
            { from: 40, to: 42 },
            140
        ),
        null
    );
    assert.equal(
        resolveSourceMapSelectionLocation(
            sourceMap,
            { from: 10, to: 20 },
            15
        ),
        null
    );
});

test('resolves an OCR region only when one mapped block is covered', () => {
    const sourceMap = [{
        type: 'interline_equation',
        markdownFrom: 10,
        markdownTo: 40,
        locations: [{ pageIndex: 3, bbox: [100, 120, 900, 220] }],
    }, {
        type: 'text',
        markdownFrom: 40,
        markdownTo: 200,
        locations: [{ pageIndex: 3, bbox: [80, 240, 900, 420] }],
    }];

    assert.deepEqual(
        resolveSourceMapRegion(sourceMap, { from: 10, to: 40 }, 200),
        { pageIndex: 3, bbox: [100, 120, 900, 220] }
    );
    // A selection inside a paragraph must not highlight the whole block.
    assert.equal(
        resolveSourceMapRegion(sourceMap, { from: 60, to: 120 }, 200),
        null
    );
    // Two covered blocks leave no unique region.
    assert.equal(
        resolveSourceMapRegion(sourceMap, { from: 10, to: 200 }, 200),
        null
    );
    // The equation plus part of the next paragraph is not the equation alone:
    // falling back to its region would highlight the equation for text that
    // also covers the paragraph.
    assert.equal(
        resolveSourceMapRegion(sourceMap, { from: 10, to: 120 }, 200),
        null
    );
    assert.equal(
        resolveSourceMapRegion(sourceMap, { from: 10, to: 40 }, 30),
        null
    );
});

test('resolves a PDF page hint for a range inside one single-page source entry', () => {
    const sourceMap = [{
        type: 'text',
        markdownFrom: 10,
        markdownTo: 80,
        locations: [
            { pageIndex: 3, bbox: [100, 120, 900, 220] },
            { pageIndex: 3, bbox: [100, 240, 900, 340] },
        ],
    }];

    assert.equal(resolvePDFPageIndexHint(
        sourceMap,
        { from: 24, to: 46 },
        100
    ), 3);
});

test('does not resolve a PDF page hint from ambiguous source evidence', () => {
    const location = pageIndex => ({
        pageIndex,
        bbox: [100, 120, 900, 220],
    });
    const entry = {
        type: 'text',
        markdownFrom: 10,
        markdownTo: 80,
        locations: [location(3)],
    };

    assert.equal(resolvePDFPageIndexHint([{
        ...entry,
        locations: [location(3), location(4)],
    }], { from: 24, to: 46 }, 100), null);
    assert.equal(resolvePDFPageIndexHint([
        entry,
        { ...entry, markdownFrom: 20, markdownTo: 60 },
    ], { from: 24, to: 46 }, 100), 3);
    assert.equal(resolvePDFPageIndexHint(
        [entry],
        { from: 70, to: 90 },
        100
    ), 3);
});

test('resolves a PDF page hint from overlapping or nearby source entries', () => {
    const sourceMap = [{
        type: 'text',
        markdownFrom: 0,
        markdownTo: 40,
        locations: [{ pageIndex: 2, bbox: [100, 400, 900, 500] }],
    }, {
        type: 'equation',
        markdownFrom: 42,
        markdownTo: 70,
        locations: [{ pageIndex: 2, bbox: [200, 250, 800, 320] }],
    }, {
        type: 'text',
        markdownFrom: 72,
        markdownTo: 110,
        locations: [{ pageIndex: 2, bbox: [100, 100, 900, 200] }],
    }];

    assert.equal(resolvePDFPageIndexHint(
        sourceMap,
        { from: 40, to: 72 },
        120
    ), 2);
    assert.equal(resolvePDFPageIndexHint(
        sourceMap,
        { from: 38, to: 74 },
        120
    ), 2);
});

test('maps unique MinerU content to Markdown blocks and keeps merged locations', () => {
    const markdown = [
        '# Results',
        '',
        'The first extracted segment contains enough words to identify it second segment continues the same paragraph.',
        '',
        '$$',
        'E = mc^2',
        '$$',
        '',
        '![Figure 1](images/figure.png)',
        '',
        '| A | B |',
        '| --- | --- |',
        '| 1 | 2 |',
        '',
        '<table><tr><td>Raw table value</td></tr></table>',
        '',
        'Repeated source sentence with enough detail.',
        '',
        'Repeated source sentence with enough detail.',
        '',
        'Intro',
    ].join('\n');
    const contentList = [
        {
            type: 'text',
            text: 'The first extracted segment contains enough words to identify it',
            pageIndex: 0,
            bbox: [100, 120, 900, 220],
        },
        {
            type: 'text',
            text: 'second segment continues the same paragraph.',
            pageIndex: 1,
            bbox: [100, 80, 900, 160],
        },
        {
            type: 'equation',
            text: '$$\nE = mc^2\n$$',
            pageIndex: 2,
            bbox: [250, 300, 750, 420],
        },
        {
            type: 'image',
            assetPath: 'images/figure.png',
            captions: ['Figure 1'],
            pageIndex: 3,
            bbox: [80, 100, 920, 700],
        },
        {
            type: 'table',
            text: '| A | B |\n| --- | --- |\n| 1 | 2 |',
            captions: [],
            pageIndex: 4,
            bbox: [120, 180, 880, 760],
        },
        {
            type: 'table',
            text: '<table><tr><td>Raw table value</td></tr></table>',
            captions: [],
            pageIndex: 5,
            bbox: [120, 180, 880, 760],
        },
        {
            type: 'text',
            text: 'Repeated source sentence with enough detail.',
            pageIndex: 6,
            bbox: [100, 100, 900, 180],
        },
        {
            type: 'text',
            text: 'Intro',
            pageIndex: 7,
            bbox: [100, 100, 300, 160],
        },
    ];

    const sourceMap = createMarkdownSourceMap(markdown, contentList);
    const mapped = sourceMap.map(entry => ({
        type: entry.type,
        markdown: markdown.slice(entry.markdownFrom, entry.markdownTo),
        locations: entry.locations,
    }));

    assert.deepEqual(mapped, [
        {
            type: 'text',
            markdown: 'The first extracted segment contains enough words to identify it second segment continues the same paragraph.',
            locations: [
                { pageIndex: 0, bbox: [100, 120, 900, 220] },
                { pageIndex: 1, bbox: [100, 80, 900, 160] },
            ],
        },
        {
            type: 'equation',
            markdown: '$$\nE = mc^2\n$$',
            locations: [{ pageIndex: 2, bbox: [250, 300, 750, 420] }],
        },
        {
            type: 'image',
            markdown: '![Figure 1](images/figure.png)',
            locations: [{ pageIndex: 3, bbox: [80, 100, 920, 700] }],
        },
        {
            type: 'table',
            markdown: '| A | B |\n| --- | --- |\n| 1 | 2 |',
            locations: [{ pageIndex: 4, bbox: [120, 180, 880, 760] }],
        },
        {
            type: 'table',
            markdown: '<table><tr><td>Raw table value</td></tr></table>',
            locations: [{ pageIndex: 5, bbox: [120, 180, 880, 760] }],
        },
    ]);
});

test('maps image destinations when the asset path is repeated in alt text', () => {
    const markdown = '![images/figure.png](images/figure.png)';
    assert.deepEqual(
        createMarkdownSourceMap(markdown, [{
            type: 'image',
            assetPath: 'images/figure.png',
            pageIndex: 3,
            bbox: [80, 100, 920, 700],
        }]),
        [{
            type: 'image',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: [{ pageIndex: 3, bbox: [80, 100, 920, 700] }],
        }]
    );
});

test('matches complete decoded image destinations instead of path substrings', () => {
    const markdown = [
        '![](ba.png)',
        '![](a.png)',
        '![](<figures/figure%20one.png>)',
    ].join('\n\n');
    const sourceMap = createMarkdownSourceMap(markdown, [{
        type: 'image',
        assetPath: 'a.png',
        pageIndex: 0,
        bbox: [80, 100, 420, 400],
    }, {
        type: 'image',
        assetPath: 'figures/figure one.png',
        pageIndex: 1,
        bbox: [100, 120, 900, 700],
    }]);

    assert.deepEqual(sourceMap.map(entry => ({
        markdown: markdown.slice(entry.markdownFrom, entry.markdownTo),
        pageIndex: entry.locations[0].pageIndex,
    })), [
        { markdown: '![](a.png)', pageIndex: 0 },
        {
            markdown: '![](<figures/figure%20one.png>)',
            pageIndex: 1,
        },
    ]);
});

test('keeps matched text ranges for page-specific source navigation', () => {
    const first = 'The first mapped segment has enough words to identify it';
    const second = 'the second segment continues this same paragraph safely.';
    const markdown = `${first} ${second}`;
    const sourceMap = createMarkdownSourceMap(markdown, [{
        type: 'text',
        text: first,
        pageIndex: 0,
        bbox: [100, 400, 900, 500],
    }, {
        type: 'text',
        text: second,
        pageIndex: 1,
        bbox: [100, 100, 900, 180],
    }], { includeMatchedTextRanges: true });

    assert.deepEqual(sourceMap[0].locationRanges, [{
        markdownFrom: 0,
        markdownTo: first.length,
        location: { pageIndex: 0, bbox: [100, 400, 900, 500] },
    }, {
        markdownFrom: first.length + 1,
        markdownTo: markdown.length,
        location: { pageIndex: 1, bbox: [100, 100, 900, 180] },
    }]);
    assert.equal(resolvePDFPageIndexHint(
        sourceMap,
        { from: first.length + 1, to: markdown.length },
        markdown.length
    ), 1);
});

test('maps unique prose across PDF and Markdown notation differences', () => {
    const markdown = 'The Kaiser-Meyer result used Bartlett\'s statistic '
        + '$\\chi^2(12) = 34.5$ , explaining $46.48\\%$ of the variance.';
    const contentText = 'The KaiserMeyer result used Bartlett\u2019s statistic '
        + '\u03c72(12) = 34.5, explaining 46.48% of the variance.';

    const sourceMap = createMarkdownSourceMap(markdown, [{
        type: 'text',
        text: contentText,
        pageIndex: 5,
        bbox: [100, 120, 900, 260],
    }]);

    assert.deepEqual(sourceMap, [{
        type: 'text',
        markdownFrom: 0,
        markdownTo: markdown.length,
        locations: [{ pageIndex: 5, bbox: [100, 120, 900, 260] }],
    }]);
});

test('does not guess when tolerant source text matches multiple blocks', () => {
    const paragraphs = [
        'The Kaiser-Meyer result used Bartlett\'s statistic $\\chi^2(12)$.',
        'The KaiserMeyer result used Bartlett\'s statistic $\\chi^2(12)$.',
    ];

    assert.deepEqual(createMarkdownSourceMap(paragraphs.join('\n\n'), [{
        type: 'text',
        text: 'The KaiserMeyer result used Bartlett\u2019s statistic \u03c72(12).',
        pageIndex: 0,
        bbox: [100, 100, 900, 200],
    }]), []);
});

test('prefers an exact source match over tolerant alternatives', () => {
    const first = 'A well-being measure contains enough source text.';
    const second = 'A wellbeing measure contains enough source text.';
    const markdown = `${first}\n\n${second}`;

    assert.deepEqual(createMarkdownSourceMap(markdown, [{
        type: 'text',
        text: second,
        pageIndex: 1,
        bbox: [100, 100, 900, 200],
    }]), [{
        type: 'text',
        markdownFrom: first.length + 2,
        markdownTo: markdown.length,
        locations: [{ pageIndex: 1, bbox: [100, 100, 900, 200] }],
    }]);
});

test('does not discard numeric minus signs during tolerant matching', () => {
    const markdown = 'The reported interval was 10\u221220 points in this sample.';

    assert.deepEqual(createMarkdownSourceMap(markdown, [{
        type: 'text',
        text: 'The reported interval was 1020 points in this sample.',
        pageIndex: 0,
        bbox: [100, 100, 900, 200],
    }]), []);
});

test('handles long punctuation whitespace within the tolerant work budget', () => {
    const whitespace = ' '.repeat(4 * 1024);
    const markdown = `A uniquely mapped result${whitespace}, with enough text.`;

    assert.equal(createMarkdownSourceMap(markdown, [{
        type: 'text',
        text: 'A uniquely mapped result, with enough text.',
        pageIndex: 0,
        bbox: [100, 100, 900, 200],
    }], {
        maxMatchWork: markdown.length * 2,
    }).length, 1);
});

test('handles dense LaTeX tolerance within the matching budget', () => {
    const terms = 16 * 1024;
    const markdown = `A unique sequence starts ${'\\chi '.repeat(terms)}and ends here.`;
    const contentText = `A unique sequence starts ${'\u03c7 '.repeat(terms)}and ends here.`;

    assert.equal(createMarkdownSourceMap(markdown, [{
        type: 'text',
        text: contentText,
        pageIndex: 0,
        bbox: [100, 100, 900, 200],
    }], {
        maxMatchWork: markdown.length * 2,
    }).length, 1);
});

test('skips source-map indexing when no block can spend matching work', () => {
    const markdown = '\\chi'.repeat(64 * 1024);
    const contentBlock = {
        type: 'text',
        text: 'A source block that cannot spend matching work.',
        pageIndex: 0,
        bbox: [100, 100, 900, 200],
    };

    assert.deepEqual(createMarkdownSourceMap(markdown, []), []);
    assert.deepEqual(createMarkdownSourceMap(markdown, [contentBlock], {
        maxContentBlocks: 0,
    }), []);
    assert.deepEqual(createMarkdownSourceMap(markdown, [contentBlock], {
        maxMatchWork: 0,
    }), []);
});

test('returns no mappings for malformed inputs', () => {
    assert.deepEqual(createMarkdownSourceMap(null, []), []);
    assert.deepEqual(createMarkdownSourceMap('# Paper', null), []);
    assert.deepEqual(createMarkdownSourceMap('Long enough mapped text.', [{
        type: 'text',
        text: 'Long enough mapped text.',
        pageIndex: 0,
        bbox: [100, 100, 1001, 200],
    }]), []);
});

test('maps unique MinerU code blocks onto fenced Markdown code', () => {
    const markdown = [
        'Prose mentions skill.instructions without being a code block.',
        '',
        '```python',
        'Instructions:',
        '{skill.instructions}',
        '',
        'Skill Execution State:',
        '{json.dumps(state)}',
        '```',
        '',
        '## Appendix A. Runtime Prompts',
    ].join('\n');
    const code = [
        'Instructions:',
        '{skill.instructions}',
        '',
        'Skill Execution State:',
        '{json.dumps(state)}',
    ].join('\n');

    const [entry] = createMarkdownSourceMap(markdown, [{
        type: 'code',
        text: code,
        pageIndex: 9,
        bbox: [114, 750, 884, 920],
    }]);

    assert.equal(entry?.type, 'code');
    assert.equal(
        markdown.slice(entry.markdownFrom, entry.markdownTo),
        ['```python', code, '```'].join('\n')
    );
    assert.deepEqual(entry.locations, [{
        pageIndex: 9,
        bbox: [114, 750, 884, 920],
    }]);
});

test('does not map typed MinerU blocks to incompatible Markdown syntax', () => {
    const markdown = [
        'The prose mentions E = mc^2 + 1 without displaying an equation.',
        '',
        'The prose also mentions images/figure.png as a file path.',
        '',
        'A | B | 1 | 2 appears as ordinary prose.',
        '',
        '```text',
        '$$',
        'x = fenced + math',
        '$$',
        '```',
        '',
        '<div>ordinary HTML block content</div>',
    ].join('\n');

    assert.deepEqual(createMarkdownSourceMap(markdown, [{
        type: 'equation',
        text: 'E = mc^2 + 1',
        pageIndex: 0,
        bbox: [100, 100, 900, 200],
    }, {
        type: 'image',
        assetPath: 'images/figure.png',
        pageIndex: 0,
        bbox: [100, 220, 900, 600],
    }, {
        type: 'table',
        text: 'A | B | 1 | 2',
        pageIndex: 0,
        bbox: [100, 620, 900, 800],
    }, {
        type: 'equation',
        text: '$$\nx = fenced + math\n$$',
        pageIndex: 1,
        bbox: [100, 100, 900, 200],
    }, {
        type: 'table',
        text: '<div>ordinary HTML block content</div>',
        pageIndex: 1,
        bbox: [100, 220, 900, 400],
    }]), []);
});

test('anchors list-like TeX to the display formula rather than its surrounding container', () => {
    const tex = String.raw`- j \omega \rho_0 v_n = \frac{\partial p}{\partial n}\tag{5}`;
    const markdown = ['> - Intro', '>   $$', '>   ' + tex, '>   $$', '> - Other item'].join('\n');
    const from = markdown.indexOf('$$');
    const to = markdown.lastIndexOf('$$') + 2;
    const location = { pageIndex: 1, bbox: [100, 220, 900, 300] };
    const sourceMap = createMarkdownSourceMap(markdown, [{ type: 'equation', text: tex, ...location }]);
    assert.deepEqual(sourceMap, [{
        type: 'equation',
        markdownFrom: from,
        markdownTo: to,
        locations: [location],
    }]);
    assert.deepEqual(resolveSourceMapSelectionLocation(sourceMap, { from, to }, markdown.length), location);
});

test('bounds source-map memory and matching work independently of extraction', () => {
    const first = 'First source paragraph contains enough unique mapped text.';
    const second = 'Second source paragraph contains enough unique mapped text.';
    const markdown = `${first}\n\n${second}`;
    const contentList = [first, second].map((text, index) => ({
        type: 'text',
        text,
        pageIndex: index,
        bbox: [100, 100, 900, 200],
    }));

    assert.deepEqual(createMarkdownSourceMap(markdown, contentList, {
        maxMarkdownLength: markdown.length - 1,
    }), []);
    assert.equal(createMarkdownSourceMap(markdown, contentList, {
        maxContentBlocks: 1,
    }).length, 1);
    assert.equal(createMarkdownSourceMap(markdown, contentList, {
        maxMatchWork: markdown.length,
    }).length, 1);

    const tolerantMarkdown = 'A Kaiser-Meyer result used $\\chi^2(12)$ '
        + 'and explained $46.48\\%$ of the variance.';
    const tolerantContent = [{
        type: 'text',
        text: 'A KaiserMeyer result used \u03c72(12) '
            + 'and explained 46.48% of the variance.',
        pageIndex: 0,
        bbox: [100, 100, 900, 200],
    }];
    assert.equal(createMarkdownSourceMap(tolerantMarkdown, tolerantContent, {
        maxMatchWork: tolerantMarkdown.length,
    }).length, 0);
    assert.equal(createMarkdownSourceMap(tolerantMarkdown, tolerantContent, {
        maxMatchWork: tolerantMarkdown.length * 2,
    }).length, 1);
});

test('maps a math-bearing paragraph that differs in spacing and font commands', () => {
    const markdown = 'A3 (Differentiability). A3 is satisfied by construction: the projector '
        + 'and embedding decoder are smooth $C^{1}$ neural networks, and the conditional '
        + 'density $p(\\mathbf{x}_t \\mid \\mathbf{z}_t)$ is differentiable.';

    const map = createMarkdownSourceMap(markdown, [{
        type: 'text',
        text: 'A3 (Differentiability). A3 is satisfied by construction: the projector '
            + 'and embedding decoder are smooth $C ^ { 1 }$ neural networks, and the '
            + 'conditional density $p ( \\mathbf { x } _ { t } \\mid \\mathbf { z } _ { t } )$ '
            + 'is differentiable.',
        pageIndex: 19,
        bbox: [170, 624, 825, 681],
    }]);

    assert.equal(map.length, 1);
    assert.equal(map[0].locations[0].pageIndex, 19);
});

test('maps a paragraph that differs only in Greek glyph encoding', () => {
    const markdown = 'The probe reports Spearman ρ = 0.910 over the validation pairs.';

    const map = createMarkdownSourceMap(markdown, [{
        type: 'text',
        text: 'The probe reports Spearman \\rho = 0.910 over the validation pairs.',
        pageIndex: 20,
        bbox: [170, 460, 825, 516],
    }]);

    assert.equal(map.length, 1);
    assert.equal(map[0].locations[0].pageIndex, 20);
});

test('maps formulas that differ in delimiter sizing and style commands', () => {
    const markdown = 'We factorise $\\mathbf{z}_t = [\\mathbf{z}_t^s, \\mathbf{z}_t^c]$ and align the state-relevant block.';

    const map = createMarkdownSourceMap(markdown, [{
        type: 'text',
        text: 'We factorise $\\mathbf { z } _ { t } ~ = ~ \\left[ \\mathbf { z } _ { t } ^ { s } , '
            + '\\mathbf { z } _ { t } ^ { c } \\right]$ and align the state-relevant block.',
        pageIndex: 3,
        bbox: [169, 250, 826, 334],
    }]);

    assert.equal(map.length, 1);
    assert.equal(map[0].locations[0].pageIndex, 3);
});

test('maps a paragraph whose layout adds a styled period after a symbol', () => {
    const markdown = 'A frozen encoder $f_{\\mathrm{emb}}^{o}$, such as DINOv2, maps the image.';

    const map = createMarkdownSourceMap(markdown, [{
        type: 'text',
        text: 'A frozen encoder $f _ { \\mathrm { e m b } } ^ { o } { \\mathrm { . } }$, '
            + 'such as DINOv2, maps the image.',
        pageIndex: 3,
        bbox: [169, 148, 825, 234],
    }]);

    assert.equal(map.length, 1);
    assert.equal(map[0].locations[0].pageIndex, 3);
});

test('maps a figure-captioned table rewritten into its extracted image', () => {
    const markdown = '![Fig. 4. Forest plot.](images/fig4.jpg)';

    assert.deepEqual(
        createMarkdownSourceMap(markdown, [{
            type: 'table',
            text: '<table><tr><td>Study</td></tr></table>',
            assetPath: 'images/fig4.jpg',
            pageIndex: 10,
            bbox: [129, 119, 862, 406],
        }]),
        [{
            type: 'table',
            markdownFrom: 0,
            markdownTo: markdown.length,
            locations: [{ pageIndex: 10, bbox: [129, 119, 862, 406] }],
        }]
    );
});

test('does not use an equation region when the selection reaches into the paragraph before it', () => {
    const sourceMap = [{
        type: 'text',
        markdownFrom: 0,
        markdownTo: 60,
        locations: [{ pageIndex: 2, bbox: [80, 100, 900, 200] }],
    }, {
        type: 'interline_equation',
        markdownFrom: 62,
        markdownTo: 90,
        locations: [{ pageIndex: 2, bbox: [100, 220, 900, 300] }],
    }];

    assert.equal(
        resolveSourceMapRegion(sourceMap, { from: 40, to: 90 }, 120),
        null
    );
    // Whitespace around the equation is not another block.
    assert.deepEqual(
        resolveSourceMapRegion(sourceMap, { from: 61, to: 92 }, 120),
        { pageIndex: 2, bbox: [100, 220, 900, 300] }
    );
});
