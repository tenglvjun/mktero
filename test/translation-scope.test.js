import test from 'node:test';
import assert from 'node:assert/strict';
import { PAPER_MARKDOWN, PAPER_TITLE } from '../preview/fixture/paper.js';
import { extractAlignedMarkdownOutline } from '../src/markdown/markdown-outline.js';
import { collectMarkdownTranslationBlocks } from '../src/markdown/markdown-translation-blocks.js';
import {
    blocksInView, indexTranslationSections, sectionRange, scopedBlockIDs, viewportCandidates,
} from '../src/markdown/translation-scope.js';

test('section coverage uses the reader outline and original block ids', () => {
    const markdown = PAPER_MARKDOWN;
    const key = 'a'.repeat(64);
    const blocks = collectMarkdownTranslationBlocks(markdown);
    const headings = extractAlignedMarkdownOutline(markdown, [], [], PAPER_TITLE);
    const select = text => {
        const index = headings.findIndex(heading => heading.text === text);
        const range = sectionRange(headings, index, markdown.length);
        assert.ok(range);
        return scopedBlockIDs(blocks, {
            type: 'section', documentKey: key, sourceMarkdown: markdown, ...range,
        }, key, markdown);
    };
    const child = select('2.1 Pairwise precedence');
    const parent = select('2. Method');
    assert.equal(child.size, 3);
    assert.equal(parent.size, 6);
    assert.equal([...parent].filter(id => !child.has(id)).length, 3);
    assert.equal(select('References').size, 0);
    assert.equal(sectionRange(headings, -1, markdown.length), null);
    assert.throws(() => scopedBlockIDs(blocks, {}, key, markdown),
        { code: 'AI_INVALID_REQUEST' });
});

test('a recovered heading inside a paragraph cannot widen a paid request', () => {
    const sourceMarkdown = 'Earlier text. Later text.';
    const documentKey = 'b'.repeat(64);
    const scope = { type: 'section', documentKey, sourceMarkdown, from: 14, to: sourceMarkdown.length };
    assert.throws(() => scopedBlockIDs(collectMarkdownTranslationBlocks(sourceMarkdown),
        scope, documentKey, sourceMarkdown), { code: 'AI_INVALID_REQUEST' });
    const headings = [{ offset: 0, level: 1 }, { offset: 5, level: 3 }, { offset: 9, level: 1 }];
    assert.deepEqual(sectionRange(headings, 0, 20), { from: 0, to: 9 });
    assert.deepEqual(sectionRange(headings, 2, 20), { from: 9, to: 20 });
});

test('a section never sends half a sentence continued across a display equation', () => {
    const sourceMarkdown = 'The result is given by\n\n$$\nx = 1\n$$\n\nwhere x is positive.';
    const documentKey = 'b'.repeat(64);
    const blocks = collectMarkdownTranslationBlocks(sourceMarkdown);
    const split = sourceMarkdown.indexOf('where');
    for (const [from, to] of [[0, split], [split, sourceMarkdown.length]]) {
        const scope = { type: 'section', documentKey, sourceMarkdown, from, to };
        assert.throws(() => scopedBlockIDs(blocks, scope, documentKey, sourceMarkdown),
            { code: 'AI_INVALID_REQUEST' });
    }
});

test('repeated titles retain their own ranges while chrome, code and references stay out', () => {
    const source = [
        '# Main', '## More', 'Page header', '    const x = 1;', 'First paragraph.',
        '### More', 'Second paragraph.', '## References', '1. Original source.',
        '## Acknowledgements', 'Thank you.',
    ].join('\n\n');
    const from = source.indexOf('Page header');
    const blocks = collectMarkdownTranslationBlocks(source, {
        chromeRanges: [{ from, to: from + 'Page header'.length }],
    });
    const headings = extractAlignedMarkdownOutline(source, [], [], '', { headingLevels: 'structural' });
    const byOffset = indexTranslationSections(headings, source.length,
        blocks.filter(block => block.translatable), new Set());
    const parent = byOffset.get(source.indexOf('## More'));
    const child = byOffset.get(source.indexOf('### More'));
    assert.equal(parent.total, 4);
    assert.equal(child.total, 2);
    assert.equal(child.to, source.indexOf('## References'));
    assert.equal(byOffset.has(child.to), false);
    assert.equal(byOffset.get(source.indexOf('## Acknowledgements')).total, 2);
});

test('a viewport spanning both sides of one pair produces one source id', () => {
    const ranges = [{ id: 'a', sourceFrom: 0, sourceTo: 5, translatedFrom: 0, translatedTo: 7,
        comparisonSourceFrom: 0, comparisonSourceTo: 5,
        comparisonTranslationFrom: 7, comparisonTranslationTo: 14 },
    { id: 'b', sourceFrom: 7, sourceTo: 12, translatedFrom: 9, translatedTo: 14,
        comparisonSourceFrom: 16, comparisonSourceTo: 21 }];
    assert.deepEqual(blocksInView(ranges, 'compare', { from: 3, to: 16 }), ['a']);
    assert.deepEqual(blocksInView(ranges, 'compare', { from: 8, to: 13 }), ['a']);
    assert.deepEqual(blocksInView(ranges, 'translated', { from: 9, to: 12 }), ['b']);
    assert.deepEqual(blocksInView(ranges, 'original', { from: 7, to: 9 }), ['b']);
});

test('nearby blocks stay bounded on a revisit and equation continuations travel together', () => {
    const blocks = Array.from({ length: 10 }, (_, i) => ({
        id: String(i), from: 10 * i, to: 10 * i + 8, translatable: true,
    }));
    blocks[4].continuesFrom = '3';
    blocks[5].continuesFrom = '4';
    const options = {
        blocks, view: 'original', completed: new Set(), failures: [{ id: '6' }],
        window: { visible: { from: 42, to: 48 }, above: { from: 0, to: 42 }, below: { from: 48, to: 100 } },
    };
    const result = viewportCandidates(options);
    assert.deepEqual(result.visibleIDs, ['4']);
    assert.deepEqual(result.blockIDs, ['3', '4', '5', '2']);
    assert.deepEqual(viewportCandidates({ ...options, completed: new Set(result.blockIDs) }).blockIDs, []);
    options.window.visible = { from: 50, to: 100 };
    assert.deepEqual(viewportCandidates({ ...options, remainingVisibleIDs: result.visibleIDs }).blockIDs, []);
    assert.deepEqual(viewportCandidates({ ...options, remainingVisibleIDs: ['0'] }).blockIDs, []);
});

test('a long equation chain cannot pull remote text into a paid viewport', () => {
    const source = ['Consider this formula', ...Array.from({ length: 30 }, (_, i) => 'where we use expression ' + i)]
        .join('\n\n$$\nx=2\n$$\n\n');
    const blocks = collectMarkdownTranslationBlocks(source).filter(block => block.translatable);
    assert.equal(blocks.length, 31);
    const window = { visible: blocks[0], below: blocks[1] };
    assert.deepEqual(viewportCandidates({ blocks, view: 'original', window, completed: new Set() }).blockIDs, []);
});

test('returning to a completed screen cannot send dropped prefetch or newly exposed content', () => {
    const blocks = collectMarkdownTranslationBlocks('# One\n\n# Two\n\n# Three');
    const window = { visible: blocks[0], below: { from: blocks[1].from, to: blocks[2].to } };
    const completed = new Set(blocks.slice(0, 2).map(block => block.id));
    const options = { blocks, window, view: 'original', completed };
    assert.deepEqual(viewportCandidates(options).blockIDs, []);
    window.visible = { from: 0, to: blocks[2].to };
    assert.deepEqual(viewportCandidates({ ...options, remainingVisibleIDs: [blocks[0].id] }).blockIDs, []);
});
