import test from 'node:test';
import assert from 'node:assert/strict';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
    addPDFOutline,
    locatePrintOutline,
} from '../src/pdf/pdf-print-outline.js';
import { createPDFJSTextEngine } from '../src/pdf/pdfjs-text-engine.js';

const encoder = new TextEncoder();

test('locates original and translated headings in printed page text', () => {
    const pages = [
        {
            pageIndex: 0,
            text: 'A method for computing acoustic fields\n1 Introduction\nBody',
        },
        {
            pageIndex: 1,
            text: '2 Theory\n2.1 Wave superposition\nBody',
        },
        {
            pageIndex: 2,
            text: '3 Conclusion\nReferences',
        },
    ];
    assert.deepEqual(locatePrintOutline([
        { text: '1 Introduction', level: 1 },
        { text: '2 Theory', level: 1 },
        { text: '2.1 Wave superposition', level: 2 },
        { text: '3 Conclusion', level: 1 },
    ], pages), [
        { title: '1 Introduction', level: 1, pageIndex: 0 },
        { title: '2 Theory', level: 1, pageIndex: 1 },
        { title: '2.1 Wave superposition', level: 2, pageIndex: 1 },
        { title: '3 Conclusion', level: 1, pageIndex: 2 },
    ]);
    assert.deepEqual(locatePrintOutline([
        { text: '1 引言', level: 1 },
        { text: '2 理论', level: 1 },
        { text: '3 结论', level: 1 },
    ], [
        { pageIndex: 0, text: '1 引言' },
        { pageIndex: 1, text: '2 理论' },
        { pageIndex: 2, text: '3 结论' },
    ]), [
        { title: '1 引言', level: 1, pageIndex: 0 },
        { title: '2 理论', level: 1, pageIndex: 1 },
        { title: '3 结论', level: 1, pageIndex: 2 },
    ]);
});

test('uses a heading prefix and falls back to the previous printed page', () => {
    assert.deepEqual(locatePrintOutline([
        { text: 'Introduction', level: 1 },
        {
            text: 'A very long heading whose ending was split by the PDF',
            level: 2,
        },
        { text: 'Unmatched heading', level: 2 },
        { text: 'Conclusion', level: 1 },
    ], [
        { pageIndex: 0, text: 'Introduction' },
        {
            pageIndex: 1,
            text: 'A very long heading whose ending was split by the PDF',
        },
        { pageIndex: 2, text: 'Conclusion' },
    ]), [
        { title: 'Introduction', level: 1, pageIndex: 0 },
        {
            title: 'A very long heading whose ending was split by the PDF',
            level: 2,
            pageIndex: 1,
        },
        { title: 'Unmatched heading', level: 2, pageIndex: 1 },
        { title: 'Conclusion', level: 1, pageIndex: 2 },
    ]);
});

test('appends a nested PDF outline and preserves page content and title', async () => {
    const source = buildTestPDF();
    const pageRefs = [{ num: 3, gen: 0 }, { num: 5, gen: 0 }];
    const output = addPDFOutline(source, {
        title: 'A printed paper',
        outline: [
            { title: '1 Introduction', level: 1, pageIndex: 0 },
            { title: '1.1 Prior work', level: 2, pageIndex: 0 },
            { title: '2 结论', level: 1, pageIndex: 1 },
        ],
        pageRefs,
    });

    assert.ok(output.length > source.length);
    const document = await getDocument({ data: output }).promise;
    const outline = await document.getOutline();
    assert.deepEqual(outline.map(item => item.title), [
        '1 Introduction',
        '2 结论',
    ]);
    assert.deepEqual(outline[0].items.map(item => item.title), [
        '1.1 Prior work',
    ]);
    const pageIndex = await document.getPageIndex(outline[0].dest[0]);
    assert.equal(pageIndex, 0);
    const metadata = await document.getMetadata();
    assert.equal(metadata.info.Title, 'Test paper');
    const page = await document.getPage(1);
    const content = await page.getTextContent();
    assert.match(
        content.items.map(item => item.str).join(' '),
        /Introduction/
    );
});

test('does not modify a PDF when there are no outline entries', () => {
    const source = buildTestPDF();
    assert.equal(addPDFOutline(source, { outline: [] }), source);
});

test('reads printed page references and text from the PDF.js engine', async () => {
    const engine = createPDFJSTextEngine();
    try {
        const pages = await engine.outlinePages(buildTestPDF());
        assert.deepEqual(pages.map(page => page.ref), [
            { num: 3, gen: 0 },
            { num: 5, gen: 0 },
        ]);
        assert.match(pages[0].text, /Introduction/);
        assert.match(pages[1].text, /Conclusion/);
    }
    finally {
        await engine.dispose();
    }
});

function buildTestPDF() {
    const objects = [
        null,
        ascii('<< /Type /Catalog /Pages 2 0 R >>'),
        ascii('<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>'),
        ascii(
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]'
            + ' /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>'
        ),
        stream('BT /F1 24 Tf 72 720 Td (Introduction) Tj ET'),
        ascii(
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]'
            + ' /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>'
        ),
        stream('BT /F1 24 Tf 72 720 Td (Conclusion) Tj ET'),
        ascii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'),
        ascii('<< /Title (Test paper) /Producer (Mktero tests) >>'),
    ];
    const chunks = [ascii('%PDF-1.4\n')];
    let offset = chunks[0].length;
    const offsets = [0];
    for (let number = 1; number < objects.length; number++) {
        offsets[number] = offset;
        const body = objects[number];
        const chunk = concat([
            ascii(`${number} 0 obj\n`),
            body,
            ascii('\nendobj\n'),
        ]);
        chunks.push(chunk);
        offset += chunk.length;
    }
    const xrefOffset = offset;
    let xref = `xref\n0 ${objects.length}\n`;
    xref += '0000000000 65535 f \n';
    for (let number = 1; number < objects.length; number++) {
        xref += `${String(offsets[number]).padStart(10, '0')} 00000 n \n`;
    }
    xref += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info 8 0 R >>\n`;
    xref += `startxref\n${xrefOffset}\n%%EOF\n`;
    chunks.push(ascii(xref));
    return concat(chunks);
}

function stream(source) {
    const data = ascii(source);
    return concat([
        ascii(`<< /Length ${data.length} >>\nstream\n`),
        data,
        ascii('\nendstream'),
    ]);
}

function ascii(value) {
    return encoder.encode(value);
}

function concat(chunks) {
    const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
    const output = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
        output.set(chunk, offset);
        offset += chunk.length;
    }
    return output;
}
