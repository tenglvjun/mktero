import test from 'node:test';
import assert from 'node:assert/strict';
import { createMarkerCodec } from '../src/ai/translation-protocol.js';
import {
    collectMarkdownTranslationBlocks,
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
