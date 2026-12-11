const MAX_OUTLINE_ENTRIES = 500;
const MAX_OUTLINE_DEPTH = 6;
const MAX_OUTLINE_TITLE_LENGTH = 500;
const MAX_MATCH_PREFIX_LENGTH = 40;
const PDF_TEXT_ENCODER = new TextEncoder();
const PDF_TEXT_DECODER = new TextDecoder('latin1');

// A printed PDF cannot inherit the reader's sidebar directly. This module
// locates the same headings in the generated PDF text and appends a PDF outline
// in an incremental update, so the bookmark panel follows the view that was
// printed without rewriting the printed pages.
export function locatePrintOutline(headings, pages) {
    const normalizedPages = normalizePrintPages(pages);
    const located = [];
    let cursorPage = 0;
    let lastLocatedPage = 0;
    for (const heading of Array.isArray(headings) ? headings : []) {
        if (located.length >= MAX_OUTLINE_ENTRIES) break;
        const title = normalizeOutlineTitle(heading?.text ?? heading?.title);
        if (!title) continue;
        const key = printMatchKey(title);
        let pageIndex = null;
        if (key && normalizedPages.length) {
            pageIndex = findPageWithKey(normalizedPages, key, cursorPage);
            if (pageIndex === null) {
                const prefix = key.slice(0, MAX_MATCH_PREFIX_LENGTH);
                if (prefix.length >= 8 && prefix !== key) {
                    pageIndex = findPageWithKey(
                        normalizedPages,
                        prefix,
                        cursorPage
                    );
                }
            }
            if (pageIndex !== null) {
                cursorPage = pageIndex;
                lastLocatedPage = pageIndex;
            }
        }
        located.push({
            title,
            level: clampOutlineLevel(heading?.level),
            pageIndex: pageIndex ?? lastLocatedPage,
        });
    }
    return located;
}

export function addPDFOutline(
    pdfBytes,
    { title = '', outline = [], pageRefs = [] } = {}
) {
    const data = toUint8Array(pdfBytes);
    const entries = normalizeOutlineEntries(outline);
    const pages = normalizePageRefs(pageRefs);
    if (!entries.length) return data;
    if (!pages.length) {
        throw new Error('The printed PDF has no addressable pages');
    }
    const document = readPDFUpdateContext(data);
    const catalog = findCatalogDictionary(data, document.root);
    if (!catalog) {
        throw new Error('The printed PDF catalog is unavailable');
    }
    const catalogDict = PDF_TEXT_DECODER.decode(
        data.subarray(catalog.from, catalog.to)
    );
    const objectStart = document.size;
    const outlineRootNumber = objectStart;
    const tree = buildOutlineTree(entries, pages.length);
    if (!tree.length) return data;
    const nodeNumbers = countOutlineNodes(tree);
    const firstNodeNumber = outlineRootNumber + 1;
    const newSize = objectStart + 1 + nodeNumbers;

    const rootRef = pdfRef(outlineRootNumber);
    const rewrittenCatalog = insertOutlineIntoCatalog(
        catalogDict,
        rootRef
    );
    const chunks = [];
    let totalLength = data.length;
    const append = text => {
        const bytes = PDF_TEXT_ENCODER.encode(text);
        const offset = totalLength;
        chunks.push(bytes);
        totalLength += bytes.length;
        return offset;
    };
    append('\n');

    const catalogNumber = document.root.number;
    const catalogGen = document.root.generation;
    const catalogOffset = append(
        `${catalogNumber} ${catalogGen} obj\n${rewrittenCatalog}\nendobj\n`
    );

    assignOutlineReferences(
        tree,
        outlineRootNumber,
        firstNodeNumber,
        pages
    );
    const rootChunk = serializeOutlineRoot(tree, rootRef);
    const rootOffset = append(
        `${outlineRootNumber} 0 obj\n${rootChunk}\nendobj\n`
    );
    const nodeOffsets = [];
    const nodes = flattenOutlineNodes(tree);
    for (const node of nodes) {
        nodeOffsets.push(append(
            `${node.reference} 0 obj\n${serializeOutlineNode(node)}\nendobj\n`
        ));
    }

    const xrefOffset = totalLength;
    let xref = 'xref\n';
    xref += `${catalogNumber} 1\n`;
    xref += xrefEntry(catalogOffset, catalogGen);
    if (nodes.length) {
        xref += `${objectStart} ${nodes.length + 1}\n`;
        xref += xrefEntry(rootOffset, 0);
        for (const offset of nodeOffsets) {
            xref += xrefEntry(offset, 0);
        }
    }
    append(`${xref}`);
    const trailer = serializeTrailer({
        size: newSize,
        root: document.root,
        info: document.info,
        previous: document.previous,
    });
    append(`trailer\n${trailer}\nstartxref\n${xrefOffset}\n%%EOF\n`);

    const output = new Uint8Array(totalLength);
    output.set(data);
    let offset = data.length;
    for (const chunk of chunks) {
        output.set(chunk, offset);
        offset += chunk.length;
    }
    return output;
}

function normalizePrintPages(pages) {
    return (Array.isArray(pages) ? pages : []).flatMap((page, index) => {
        const pageIndex = Number.isSafeInteger(page?.pageIndex)
            ? page.pageIndex
            : index;
        const text = String(page?.text ?? page?.rawText ?? '');
        if (!text || pageIndex < 0) return [];
        return [{
            pageIndex,
            key: printMatchKey(text),
            sourceOrder: index,
        }];
    }).sort((left, right) => (
        left.pageIndex - right.pageIndex
        || left.sourceOrder - right.sourceOrder
    ));
}

function findPageWithKey(pages, key, cursorPage) {
    for (const page of pages) {
        if (page.pageIndex < cursorPage) continue;
        if (page.key.includes(key)) return page.pageIndex;
    }
    return null;
}

function printMatchKey(value) {
    return String(value || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/[\s\p{P}\p{S}]+/gu, '');
}

function normalizeOutlineTitle(value) {
    return String(value || '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_OUTLINE_TITLE_LENGTH);
}

function normalizeOutlineEntries(outline) {
    return (Array.isArray(outline) ? outline : []).flatMap(item => {
        const title = normalizeOutlineTitle(item?.title ?? item?.text);
        if (!title) return [];
        const pageIndex = Number.isSafeInteger(item?.pageIndex)
            ? item.pageIndex
            : 0;
        return [{
            title,
            level: clampOutlineLevel(item?.level),
            pageIndex,
        }];
    }).slice(0, MAX_OUTLINE_ENTRIES);
}

function clampOutlineLevel(value) {
    const level = Number(value);
    if (!Number.isSafeInteger(level) || level < 1) return 1;
    return Math.min(level, MAX_OUTLINE_DEPTH);
}

function normalizePageRefs(pageRefs) {
    return (Array.isArray(pageRefs) ? pageRefs : []).map(reference => {
        if (!Number.isSafeInteger(reference?.num)
            || reference.num < 1
            || !Number.isSafeInteger(reference?.gen)
            || reference.gen < 0) {
            return null;
        }
        return {
            number: reference.num,
            generation: reference.gen,
        };
    });
}

function buildOutlineTree(entries, pageCount) {
    const root = { level: 0, children: [] };
    const stack = [root];
    let count = 0;
    for (const entry of entries) {
        if (count >= MAX_OUTLINE_ENTRIES) break;
        let level = entry.level;
        while (stack.length > 1 && stack.at(-1).level >= level) {
            stack.pop();
        }
        if (stack.length > MAX_OUTLINE_DEPTH) {
            level = stack.at(-1).level + 1;
        }
        const node = {
            title: entry.title,
            level,
            pageIndex: Math.max(
                0,
                Math.min(entry.pageIndex, pageCount - 1)
            ),
            children: [],
            reference: 0,
            parentReference: 0,
            previousReference: 0,
            nextReference: 0,
            childCount: 0,
        };
        stack.at(-1).children.push(node);
        stack.push(node);
        count++;
    }
    return root.children;
}

function countOutlineNodes(nodes) {
    let count = 0;
    for (const node of nodes) {
        count += 1 + countOutlineNodes(node.children);
    }
    return count;
}

function assignOutlineReferences(tree, rootNumber, firstNodeNumber, pages) {
    let nextNumber = firstNodeNumber;
    const assignNumbers = nodes => {
        for (const node of nodes) {
            node.reference = nextNumber++;
            assignNumbers(node.children);
        }
    };
    assignNumbers(tree);
    const assignLinks = (nodes, parentReference) => {
        nodes.forEach((node, index) => {
            node.parentReference = parentReference;
            node.previousReference = index > 0
                ? nodes[index - 1].reference
                : 0;
            node.nextReference = index + 1 < nodes.length
                ? nodes[index + 1].reference
                : 0;
            node.childCount = countOutlineNodes(node.children);
            node.page = pages[node.pageIndex];
            assignLinks(node.children, node.reference);
        });
    };
    assignLinks(tree, rootNumber);
}

function flattenOutlineNodes(tree) {
    const nodes = [];
    const visit = items => {
        for (const item of items) {
            nodes.push(item);
            visit(item.children);
        }
    };
    visit(tree);
    return nodes;
}

function serializeOutlineRoot(tree, rootRef) {
    const count = countOutlineNodes(tree);
    const first = tree[0]?.reference || 0;
    const last = tree.at(-1)?.reference || 0;
    return `<< /Type /Outlines /First ${pdfRef(first)} /Last ${pdfRef(last)} /Count ${count} >>`;
}

function serializeOutlineNode(node) {
    const parts = [
        `/Title ${pdfTextString(node.title)}`,
        `/Parent ${pdfRef(node.parentReference)}`,
    ];
    if (node.previousReference) {
        parts.push(`/Prev ${pdfRef(node.previousReference)}`);
    }
    if (node.nextReference) {
        parts.push(`/Next ${pdfRef(node.nextReference)}`);
    }
    if (node.childCount) {
        parts.push(`/First ${pdfRef(node.children[0].reference)}`);
        parts.push(`/Last ${pdfRef(node.children.at(-1).reference)}`);
        parts.push(`/Count ${node.childCount}`);
    }
    if (!node.page) {
        throw new Error('A printed PDF bookmark has no page reference');
    }
    parts.push(
        `/Dest [${node.page.number} ${node.page.generation} R /Fit]`
    );
    return `<< ${parts.join(' ')} >>`;
}

function insertOutlineIntoCatalog(catalog, outlineRef) {
    return catalog
        .replace(/\/Outlines\s+\d+\s+\d+\s+R/g, '')
        .replace(/\/PageMode\s*(?:\/[A-Za-z0-9]+|\d+\s+\d+\s+R)/g, '')
        .replace(/\s*>>\s*$/, ` /Outlines ${outlineRef} /PageMode /UseOutlines >>`);
}

function xrefEntry(offset, generation) {
    return `${String(offset).padStart(10, '0')} ${String(generation).padStart(5, '0')} n \n`;
}

function serializeTrailer({ size, root, info, previous }) {
    const parts = [`/Size ${size}`, `/Root ${pdfRef(root.number, root.generation)}`];
    if (info) parts.push(`/Info ${pdfRef(info.number, info.generation)}`);
    parts.push(`/Prev ${previous}`);
    return `<< ${parts.join(' ')} >>`;
}

function pdfRef(number, generation = 0) {
    return `${number} ${generation} R`;
}

function pdfTextString(value) {
    let hex = 'FEFF';
    for (const character of normalizeOutlineTitle(value)) {
        const codepoint = character.codePointAt(0);
        if (codepoint <= 0xffff) {
            hex += codepoint.toString(16).padStart(4, '0');
            continue;
        }
        const offset = codepoint - 0x10000;
        const high = 0xd800 + (offset >> 10);
        const low = 0xdc00 + (offset & 0x3ff);
        hex += high.toString(16).padStart(4, '0');
        hex += low.toString(16).padStart(4, '0');
    }
    return `<${hex.toUpperCase()}>`;
}

function readPDFUpdateContext(data) {
    const header = findASCII(data, '%PDF-', 0);
    if (header < 0) throw new Error('The printed PDF header is invalid');
    const startXref = readLastStartXref(data);
    const tail = PDF_TEXT_DECODER.decode(
        data.subarray(
            Math.max(0, startXref.token - 16_384),
            startXref.token
        )
    );
    if (/\/Encrypt\b/.test(tail)) {
        throw new Error('An encrypted PDF cannot receive bookmarks');
    }
    const sizeMatch = /\/Size\s+(\d+)\b/.exec(tail);
    const rootMatch = /\/Root\s+(\d+)\s+(\d+)\s+R/.exec(tail);
    if (!rootMatch) throw new Error('The printed PDF root is unavailable');
    const infoMatch = /\/Info\s+(\d+)\s+(\d+)\s+R/.exec(tail);
    const root = {
        number: Number(rootMatch[1]),
        generation: Number(rootMatch[2]),
    };
    const size = sizeMatch ? Number(sizeMatch[1]) : NaN;
    if (!Number.isSafeInteger(size) || size <= root.number
        || size < 1) {
        throw new Error('The printed PDF object table is unavailable');
    }
    return {
        previous: startXref.offset,
        size,
        root,
        info: infoMatch ? {
            number: Number(infoMatch[1]),
            generation: Number(infoMatch[2]),
        } : null,
    };
}

function readLastStartXref(data) {
    const token = findLastASCII(data, 'startxref');
    if (token < 0) throw new Error('The printed PDF cross-reference is unavailable');
    const startXrefToken = token;
    let index = token + 'startxref'.length;
    index = skipPDFWhitespace(data, index);
    const start = index;
    while (index < data.length && isPDFDigit(data[index])) index++;
    if (index === start) {
        throw new Error('The printed PDF cross-reference is unavailable');
    }
    const offset = Number(PDF_TEXT_DECODER.decode(data.subarray(start, index)));
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= data.length) {
        throw new Error('The printed PDF cross-reference is invalid');
    }
    return { offset, token: startXrefToken };
}

function findCatalogDictionary(data, root) {
    const body = findIndirectObjectBody(data, root.number, root.generation);
    if (body === null) return null;
    let index = skipPDFWhitespace(data, body);
    if (data[index] !== 0x3c || data[index + 1] !== 0x3c) return null;
    const end = findPDFDictionaryEnd(data, index);
    if (end === null) return null;
    return { from: index, to: end };
}

function findIndirectObjectBody(data, number, generation) {
    let from = data.length;
    while (from > 0) {
        const objectToken = findLastASCII(data, 'obj', from);
        if (objectToken < 0) return null;
        from = objectToken;
        if (objectToken > 0
            && !isPDFWhitespace(data[objectToken - 1])) {
            continue;
        }
        let index = objectToken - 1;
        while (index >= 0 && isPDFWhitespace(data[index])) index--;
        const generationEnd = index + 1;
        while (index >= 0 && isPDFDigit(data[index])) index--;
        const generationStart = index + 1;
        if (generationEnd === generationStart) continue;
        const parsedGeneration = Number(PDF_TEXT_DECODER.decode(
            data.subarray(generationStart, generationEnd)
        ));
        while (index >= 0 && isPDFWhitespace(data[index])) index--;
        const numberEnd = index + 1;
        while (index >= 0 && isPDFDigit(data[index])) index--;
        const numberStart = index + 1;
        if (numberEnd === numberStart) continue;
        if (index >= 0 && !isPDFWhitespace(data[index])) continue;
        const parsedNumber = Number(PDF_TEXT_DECODER.decode(
            data.subarray(numberStart, numberEnd)
        ));
        if (parsedNumber === number && parsedGeneration === generation) {
            return objectToken + 3;
        }
    }
    return null;
}

function findPDFDictionaryEnd(data, start) {
    let depth = 0;
    let index = start;
    while (index < data.length) {
        const byte = data[index];
        if (byte === 0x25) {
            while (index < data.length
                && data[index] !== 0x0a && data[index] !== 0x0d) {
                index++;
            }
            continue;
        }
        if (byte === 0x28) {
            index = skipPDFLiteralString(data, index);
            continue;
        }
        if (byte === 0x3c) {
            if (data[index + 1] === 0x3c) {
                depth++;
                index += 2;
                continue;
            }
            index++;
            while (index < data.length && data[index] !== 0x3e) index++;
            index++;
            continue;
        }
        if (byte === 0x3e && data[index + 1] === 0x3e) {
            depth--;
            index += 2;
            if (depth === 0) return index;
            continue;
        }
        index++;
    }
    return null;
}

function skipPDFLiteralString(data, start) {
    let depth = 0;
    let index = start;
    while (index < data.length) {
        const byte = data[index];
        if (byte === 0x5c) {
            index += 2;
            continue;
        }
        if (byte === 0x28) {
            depth++;
        }
        else if (byte === 0x29) {
            depth--;
            if (depth === 0) return index + 1;
        }
        index++;
    }
    return data.length;
}

function skipPDFWhitespace(data, start) {
    let index = start;
    while (index < data.length && isPDFWhitespace(data[index])) index++;
    return index;
}

function isPDFWhitespace(byte) {
    return byte === 0x00 || byte === 0x09 || byte === 0x0a
        || byte === 0x0c || byte === 0x0d || byte === 0x20;
}

function isPDFDigit(byte) {
    return byte >= 0x30 && byte <= 0x39;
}

function findASCII(data, text, start) {
    const needle = PDF_TEXT_ENCODER.encode(text);
    if (!needle.length) return start;
    const end = data.length - needle.length;
    for (let index = Math.max(0, start); index <= end; index++) {
        let match = true;
        for (let offset = 0; offset < needle.length; offset++) {
            if (data[index + offset] !== needle[offset]) {
                match = false;
                break;
            }
        }
        if (match) return index;
    }
    return -1;
}

function findLastASCII(data, text, start = data.length) {
    const needle = PDF_TEXT_ENCODER.encode(text);
    if (!needle.length || start < needle.length) return -1;
    let index = Math.min(start, data.length) - needle.length;
    while (index >= 0) {
        let match = true;
        for (let offset = 0; offset < needle.length; offset++) {
            if (data[index + offset] !== needle[offset]) {
                match = false;
                break;
            }
        }
        if (match) return index;
        index--;
    }
    return -1;
}

function toUint8Array(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
        return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    throw new TypeError('PDF data must be binary');
}
