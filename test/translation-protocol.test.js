import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildTranslationBatch,
    createMarkerCodec,
    createUnitTranslationBatches,
} from '../src/ai/translation-protocol.js';
import {
    collectMarkdownTranslationBlocks,
    collectMarkdownTranslationSections,
    TRANSLATION_PROTECTED_CONTENT_CHANGED,
    validateTranslatedBlock,
} from '../src/markdown/markdown-translation-blocks.js';
import { createAlignmentPlan } from '../src/markdown/translation-alignment.js';

test('short markers leave digits between protected tags in the translated text', () => {
    const source = '<sup>1</sup> Department of Chemistry';
    const [block] = collectMarkdownTranslationBlocks(source);
    const codec = createMarkerCodec(source);
    const encoded = codec.encode(block.requestMarkdown);

    assert.equal(codec.prefix, 'MK');
    assert.equal(encoded, 'MK0Z1MK1Z Department of Chemistry');
    assert.equal(codec.restore(block.requestMarkdown, encoded), block.requestMarkdown);
    const translated = codec.restore(block.requestMarkdown, 'MK0Z1MK1Z 化学系');
    assert.equal(validateTranslatedBlock(block, translated), '<sup>1</sup> 化学系');
});

test('one prefix avoids literal markers anywhere in the document regardless of case', () => {
    const source = 'Compare $x$.\n\n编号MK28Z4 mkx0x7z and $y$.';
    const [first, second] = collectMarkdownTranslationBlocks(source);
    const codec = createMarkerCodec(source);

    assert.equal(codec.prefix, 'MKX1X');
    assert.equal(codec.encode(first.requestMarkdown), 'Compare MKX1X0Z.');
    const encoded = codec.encode(second.requestMarkdown);
    assert.equal(encoded, '编号MK28Z4 mkx0x7z and MKX1X1Z.');
    assert.equal(codec.restore(second.requestMarkdown, encoded), second.requestMarkdown);
    assert.equal(codec.restore(first.requestMarkdown, 'Compare MKX1X0Z.'), first.requestMarkdown);
});

test('literal internal placeholders survive the existing Markdown protection round trip', () => {
    const source = 'MKTEROPROTECTED0PLACEHOLDER and $x$.';
    const [block] = collectMarkdownTranslationBlocks(source);
    const codec = createMarkerCodec(source);
    const encoded = codec.encode(block.requestMarkdown);

    assert.equal(encoded, 'MK1Z and MK2Z.');
    assert.equal(validateTranslatedBlock(block, codec.restore(block.requestMarkdown, encoded)), source);
});

test('adjacent markers retain their exact nonconsecutive numbers', () => {
    const codec = createMarkerCodec('Compare two expressions.');
    const text = '比较MKTEROPROTECTED1PLACEHOLDERMKTEROPROTECTED10PLACEHOLDER2。';
    assert.equal(codec.encode(text), '比较MK1ZMK10Z2。');
    assert.equal(codec.restore(text, '比较MK1ZMK10Z2。'), text);
});

test('a marker from another sentence fails even when both sentences have one marker', () => {
    const source = 'Compare $x$. Measure $y$.';
    const [block] = collectMarkdownTranslationBlocks(source);
    const [first, second] = createAlignmentPlan(block).units;
    const codec = createMarkerCodec(source);
    assert.throws(() => codec.restore(first.sourceMarkdown, codec.encode(second.sourceMarkdown)), {
        code: TRANSLATION_PROTECTED_CONTENT_CHANGED,
    });
    assert.equal(codec.restore(first.sourceMarkdown, '比较 MK0Z。'), '比较 MKTEROPROTECTED0PLACEHOLDER。');
});

test('missing, duplicate, reordered, altered and injected markers fail protected content validation', () => {
    const [block] = collectMarkdownTranslationBlocks('Compare $x$ and $y$.');
    const codec = createMarkerCodec(block.markdown);
    for (const text of [
        '译 MK0Z',
        '译 MK0Z MK0Z',
        '译 MK1Z MK0Z',
        '译 MK0Z MK2Z',
        '译 mk0z MK1Z',
        '译 MK00Z MK1Z',
        '译 MK0Z MK1Z MK9Z',
        '译 MK0Z MK1Z MKTEROPROTECTED0PLACEHOLDER',
    ]) {
        assert.throws(() => codec.restore(block.requestMarkdown, text), {
            code: TRANSLATION_PROTECTED_CONTENT_CHANGED,
        }, text);
    }
});

test('plain text segments require nonempty strings and reject fabricated markers', () => {
    const codec = createMarkerCodec('Plain text.');
    assert.equal(codec.encode('Plain text.'), 'Plain text.');
    assert.equal(codec.restore('', ' 普通文本。 '), ' 普通文本。 ');
    assert.throws(() => codec.restore('', '普通文本 MK0Z。'), { code: TRANSLATION_PROTECTED_CONTENT_CHANGED });
    for (const text of [null, 42, '', '   ']) {
        assert.throws(() => codec.restore('', text), /Missing translation text/);
    }
});

test('a flat payload mixes sentences and whole blocks while keeping the local plan per block', () => {
    const source = 'Compare $x$. Tests improved.\n\n> Note: Preserve [8].';
    const blocks = collectMarkdownTranslationBlocks(source);
    const codec = createMarkerCodec(source);
    const [batch] = createUnitTranslationBatches({ blocks }, codec);
    const rows = JSON.parse(batch.requestPayload);

    assert.deepEqual(rows, [
        { id: 'b1.s1', text: 'Compare MK0Z.' },
        { id: 'b1.s2', text: 'Tests improved.' },
        { id: 'b2', text: '> Note: Preserve MK1Z.' },
    ]);
    assert.deepEqual(batch.rows, [rows.slice(0, 2), [rows[2]]]);
    assert.deepEqual(batch.translatableBlocks, blocks);
    assert.deepEqual(batch.plans, [createAlignmentPlan(blocks[0]), null]);
    assert.equal(batch.codec, codec);
    assert.equal(
        codec.restore(batch.plans[0].units[0].sourceMarkdown, rows[0].text),
        'Compare MKTEROPROTECTED0PLACEHOLDER.'
    );
});

test('an equation continuation links to its start in a batch and stands alone on retry', () => {
    const source = 'The result is given by\n\n$$x$$\n\nwhere the score improves.';
    const blocks = collectMarkdownTranslationBlocks(source);
    const codec = createMarkerCodec(source);
    const [batch] = createUnitTranslationBatches({ blocks }, codec);
    assert.deepEqual(JSON.parse(batch.requestPayload), [
        { id: 'b1', text: 'The result is given by' },
        { id: 'b2', text: 'where the score improves.', continuesFrom: 'b1' },
    ]);
    const retry = buildTranslationBatch([blocks[2]], [null], codec);
    assert.deepEqual(JSON.parse(retry.requestPayload), [{ id: 'b1', text: 'where the score improves.' }]);
});

test('an equation continuation can extend a full batch by one block', () => {
    const source = [
        ...Array(7).fill('Before.'),
        'The result is given by', '$$x$$', 'where the score improves.', 'After.',
    ].join('\n\n');
    const blocks = collectMarkdownTranslationBlocks(source);
    const batches = createUnitTranslationBatches({ blocks }, createMarkerCodec(source));
    assert.deepEqual(batches.map(batch => batch.translatableBlocks.length), [9, 1]);
    assert.deepEqual(JSON.parse(batches[0].requestPayload).at(-1), {
        id: 'b9', text: 'where the score improves.', continuesFrom: 'b8',
    });
});

test('scoped requests skip unrequested blocks and keep the document prefix on a single-block retry', () => {
    const source = 'MK28Z is elsewhere.\n\nEarlier paragraph.\n\nCompare $x$. Next step.';
    const blocks = collectMarkdownTranslationBlocks(source);
    const codec = createMarkerCodec(source);
    const skipped = { ...blocks[0], translatable: false };
    const [batch] = createUnitTranslationBatches({ blocks: [skipped, blocks[1], blocks[2]] }, codec);
    assert.deepEqual(JSON.parse(batch.requestPayload), [
        { id: 'b1.s1', text: 'Earlier paragraph.' },
        { id: 'b2.s1', text: 'Compare MKX0X0Z.' },
        { id: 'b2.s2', text: 'Next step.' },
    ]);
    const retry = buildTranslationBatch([blocks[2]], [batch.plans[1]], codec);
    assert.deepEqual(JSON.parse(retry.requestPayload), [
        { id: 'b1.s1', text: 'Compare MKX0X0Z.' },
        { id: 'b1.s2', text: 'Next step.' },
    ]);
    assert.deepEqual(createUnitTranslationBatches({ blocks: [skipped] }, codec), []);
});

test('the eight-block limit counts blocks across sentence groups and numbering restarts per batch', () => {
    const paragraph = 'Known result. Chen et al. Smith repeated the trial. Final observation.';
    const source = [...Array(9).fill(paragraph), '# Appendix', 'More details.'].join('\n\n');
    const blocks = collectMarkdownTranslationBlocks(source);
    const codec = createMarkerCodec(source);
    const sections = collectMarkdownTranslationSections(source, blocks);
    const batches = sections.flatMap(section => createUnitTranslationBatches(section, codec));

    assert.deepEqual(batches.map(batch => batch.translatableBlocks.length), [8, 1, 2]);
    const payloads = batches.map(batch => JSON.parse(batch.requestPayload));
    assert.deepEqual(payloads.map(rows => rows.length), [24, 3, 2]);
    assert.ok(payloads.every(rows => rows[0].id === 'b1.s1'));
    assert.deepEqual(payloads[0].at(-2), { id: 'b8.s2', text: 'Chen et al. Smith repeated the trial.' });
    assert.equal(batches[0].plans[7].units[1].sourceKind, 'sentence-group');
});

test('the source budget accounts for both short markers and the JSON cost of each row', () => {
    // Two encoded blocks fit. Long markers allow one, and counting only protected Markdown allows three.
    const paragraph = 'Read $x$ again. '.repeat(62).trim();
    const source = Array(6).fill(paragraph).join('\n\n');
    const blocks = collectMarkdownTranslationBlocks(source);
    const batches = createUnitTranslationBatches({ blocks }, createMarkerCodec(source));

    assert.deepEqual(batches.map(batch => batch.translatableBlocks.length), [2, 2, 2]);
    assert.deepEqual(batches.flatMap(batch => batch.translatableBlocks), blocks);
    assert.ok(batches.every(batch => JSON.parse(batch.requestPayload).length === 124));
});

test('an oversized block travels alone and its continuation starts a new batch without a dangling id', () => {
    const lead = 'word '.repeat(2500) + 'is given by';
    const source = ['Before.', lead, '$$x$$', 'where the score improves.'].join('\n\n');
    const blocks = collectMarkdownTranslationBlocks(source);
    const batches = createUnitTranslationBatches({ blocks }, createMarkerCodec(source));
    assert.deepEqual(batches.map(batch => JSON.parse(batch.requestPayload)), [
        [{ id: 'b1.s1', text: 'Before.' }],
        [{ id: 'b1', text: lead }],
        [{ id: 'b1', text: 'where the score improves.' }],
    ]);
});
