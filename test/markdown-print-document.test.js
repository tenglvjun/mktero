import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createMarkdownPrintHTML,
    resolveMarkdownImagePath,
} from '../src/markdown/markdown-print-document.js';

test('builds a local print document with the current view, title, figures, and tables', () => {
    const html = createMarkdownPrintHTML({
        title: 'A <Paper> & Notes',
        markdown: [
            '<!-- zotero-page: 8 -->',
            '',
            '# Results',
            '',
            '![Figure 1. A complete result](images/figure.png)',
            '',
            '| Name | Value |',
            '| --- | --- |',
            '| x | 1 |',
            '',
            '$$',
            'x^2 + y^2 = z^2',
            '$$',
        ].join('\n'),
        assets: [{
            path: 'archive/images/figure.png',
            mimeType: 'image/png',
            data: new Uint8Array([1, 2, 3]),
        }],
        assetBasePath: 'archive',
        language: 'zh-CN',
    });

    assert.match(html, /^<!doctype html>\n<html lang="zh-CN">/);
    assert.match(html, /<title>A &lt;Paper&gt; &amp; Notes<\/title>/);
    assert.match(
        html,
        /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">/
    );
    assert.match(html, /<h1>Results<\/h1>/);
    assert.match(
        html,
        /<img src="data:image\/png;base64,AQID" alt="Figure 1\. A complete result">/
    );
    assert.match(html, /<table>[\s\S]*<th>Name<\/th>[\s\S]*<td>1<\/td>/);
    assert.match(html, /<math[^>]+display="block"/);
    assert.match(html, /\.page-marker \{\s+display: none !important;/);
    assert.match(html, /@page \{\s+margin: 18mm 16mm 20mm;/);
    assert.match(html, /figure \{\s+break-inside: avoid;/);
});

test('prints the native MathML equation number only once', () => {
    const html = createMarkdownPrintHTML({
        markdown: [
            '$$',
            String.raw`- j \omega p(\mathbf{r}_0) = q(\mathbf{r}_0).\tag{5}`,
            '$$',
        ].join('\n'),
    });

    assert.match(html, /<math[^>]+display="block"/u);
    assert.match(html, /<mtext>\(5\)<\/mtext>/u);
    assert.doesNotMatch(html, /math-display-equation-number|math-fallback/u);
});

test('prints restored figure crops in place of original panel images', () => {
    const restored = new Map([['figure-1', {
        id: 'figure-1',
        assetPath: 'images/figure.png',
        crop: {
            mimeType: 'image/png',
            data: new Uint8Array([4, 5, 6]),
        },
    }]]);
    const html = createMarkdownPrintHTML({
        markdown: '![Figure 1. Restored](images/figure.png)',
        assets: [{
            path: 'archive/images/figure.png',
            mimeType: 'image/png',
            data: new Uint8Array([1, 2, 3]),
        }],
        assetBasePath: 'archive',
        restoredFigures: restored,
    });

    assert.match(html, /data:image\/png;base64,BAUG/);
    assert.doesNotMatch(html, /data:image\/png;base64,AQID/);
});

test('never embeds external, script, or traversing image paths', () => {
    const html = createMarkdownPrintHTML({
        markdown: [
            '![Remote](https://example.com/tracker.png)',
            '',
            '![Data](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)',
            '',
            '![Traversal](../../secret.png)',
        ].join('\n'),
        assets: [{
            path: 'secret.png',
            mimeType: 'image/png',
            data: new Uint8Array([9, 9, 9]),
        }],
    });

    assert.doesNotMatch(html, /data:image\/png/);
    assert.doesNotMatch(html, /example\.com/);
    assert.doesNotMatch(html, /<script/i);
    assert.match(html, /class="missing-image">Remote<\/span>/);
    assert.match(html, /class="missing-image">Data<\/span>/);
    assert.match(html, /class="missing-image">Traversal<\/span>/);
    assert.equal(
        resolveMarkdownImagePath('images/../secret.png', ''),
        null
    );
    assert.equal(
        resolveMarkdownImagePath('https://example.com/x.png', ''),
        null
    );
});
