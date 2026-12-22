import test from 'node:test';
import assert from 'node:assert/strict';
import { PAPER_MARKDOWN, PAPER_TITLE } from '../preview/fixture/paper.js';
import { extractAlignedMarkdownOutline } from '../src/markdown/markdown-outline.js';
import { collectMarkdownTranslationBlocks } from '../src/markdown/markdown-translation-blocks.js';
import { indexTranslationSections, sectionRange, scopedBlockIDs } from '../src/markdown/translation-scope.js';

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
