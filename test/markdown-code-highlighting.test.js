import test from 'node:test';
import assert from 'node:assert/strict';
import {
    highlightCodeBlock,
    highlightCodeBlockVariants,
    normalizeCodeBlockLanguage,
    shouldHighlightCodeBlock,
} from '../src/markdown/code-highlighting.js';

test('normalizes common fenced-code language aliases', () => {
    assert.equal(normalizeCodeBlockLanguage('js'), 'javascript');
    assert.equal(normalizeCodeBlockLanguage('shellscript'), 'shell');
    assert.equal(normalizeCodeBlockLanguage('C++'), 'cpp');
    assert.equal(normalizeCodeBlockLanguage('language-PY'), 'python');
    assert.equal(normalizeCodeBlockLanguage(''), 'text');
});

test('applies highlighting only within supported code budgets', () => {
    assert.equal(shouldHighlightCodeBlock('const x = 1;', 'javascript'), true);
    assert.equal(shouldHighlightCodeBlock('plain text', 'text'), false);
    assert.equal(shouldHighlightCodeBlock('unknown', 'not-a-language'), false);
    assert.equal(shouldHighlightCodeBlock('x'.repeat(50_001), 'javascript'), false);
    assert.equal(
        shouldHighlightCodeBlock(
            Array.from({ length: 5_001 }, () => 'x').join('\n'),
            'javascript'
        ),
        false
    );
});
test('provides both code palettes with one copy of the source', async () => {
    const code = 'const answer = 42;\n';
    const result = await highlightCodeBlockVariants({ code, language: 'js' });
    assert.equal(result.language, 'javascript');
    assert.equal(result.lines.map(line => line.map(t => t.content).join('')).join('\n'), code);
    const keyword = result.lines[0].find(t => t.content === 'const');
    assert.ok(keyword.variants.light.color);
    assert.ok(keyword.variants.dark.color);
    assert.notEqual(keyword.variants.light.color, keyword.variants.dark.color);
    assert.equal(await highlightCodeBlockVariants({ code, language: 'text' }), null);
});

test('returns Shiki tokens while preserving code text and line breaks', async () => {
    const code = [
        'const answer = 42;',
        'console.log(answer);',
        '',
    ].join('\n');
    const result = await highlightCodeBlock({
        code,
        language: 'js',
        theme: 'light',
    });

    assert.equal(result.language, 'javascript');
    assert.equal(result.theme, 'light');
    assert.equal(
        result.lines
            .map(line => line.map(token => token.content).join(''))
            .join('\n'),
        code
    );
    assert.ok(result.lines.flat().some(token => token.color));
    assert.equal(
        await highlightCodeBlock({
            code: 'plain text',
            language: 'text',
            theme: 'light',
        }),
        null
    );
});
