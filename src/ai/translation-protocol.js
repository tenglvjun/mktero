import {
    createAlignmentPlan,
    PROTECTED_PLACEHOLDER_PATTERN,
    protectedContentChangedError,
} from '../markdown/translation-alignment.js';
import { createMarkdownTranslationBatches } from '../markdown/markdown-translation-blocks.js';

function selectMarkerPrefix(source) {
    const reserved = new Set();
    for (const [, prefix] of source.matchAll(/(MK(?:X\d+X)?)\d+Z/gi)) {
        reserved.add(prefix.toUpperCase());
    }
    let prefix = 'MK';
    for (let index = 0; reserved.has(prefix); index++) {
        prefix = `MKX${index}X`;
    }
    return prefix;
}

export function createMarkerCodec(source) {
    const prefix = selectMarkerPrefix(source);
    const markerPattern = new RegExp(`${prefix}[0-9]+Z`, 'gi');

    function shorten(placeholder) {
        const [number] = placeholder.match(/\d+/u);
        return `${prefix}${number}Z`;
    }

    return {
        prefix,
        encode(text) {
            return text.replace(PROTECTED_PLACEHOLDER_PATTERN, shorten);
        },
        restore(sourceText, text) {
            if (typeof text !== 'string' || !text.trim()) throw new Error('Missing translation text');
            if (text.search(PROTECTED_PLACEHOLDER_PATTERN) >= 0) throw protectedContentChangedError();

            // Only this sentence or block's placeholders may be reinserted, in source order.
            const expected = sourceText.match(PROTECTED_PLACEHOLDER_PATTERN) || [];
            let index = 0;
            const restored = text.replace(markerPattern, marker => {
                const placeholder = expected[index++];
                if (!placeholder || marker !== shorten(placeholder)) throw protectedContentChangedError();
                return placeholder;
            });
            if (index !== expected.length) throw protectedContentChangedError();
            return restored;
        },
    };
}

function blockRows(block, plan, codec, id, continuesFrom) {
    if (plan) {
        return plan.units.map((unit, index) => ({
            id: `${id}.s${index + 1}`,
            text: codec.encode(unit.sourceMarkdown),
        }));
    }
    const row = { id, text: codec.encode(block.requestMarkdown) };
    if (continuesFrom) row.continuesFrom = continuesFrom;
    return [row];
}

export function buildTranslationBatch(translatableBlocks, plans, codec) {
    const ids = new Map(translatableBlocks.map((block, index) => [block.id, `b${index + 1}`]));
    const rows = translatableBlocks.map((block, index) => blockRows(
        block, plans[index], codec, ids.get(block.id), ids.get(block.continuesFrom)
    ));
    return {
        translatableBlocks,
        plans,
        rows,
        codec,
        requestPayload: JSON.stringify(rows.flat()),
    };
}

export function createUnitTranslationBatches(section, codec) {
    // Size the encoded rows with a two-digit ID before the batch boundaries are known.
    const weighted = section.blocks.map(block => {
        if (!block.translatable) return { ...block, requestMarkdown: '' };
        const plan = createAlignmentPlan(block);
        const rows = blockRows(block, plan, codec, 'b99', block.continuesFrom && 'b99');
        return { ...block, block, plan, requestMarkdown: JSON.stringify(rows) };
    });
    return createMarkdownTranslationBatches({ blocks: weighted }).map(({ translatableBlocks }) => (
        buildTranslationBatch(
            translatableBlocks.map(item => item.block),
            translatableBlocks.map(item => item.plan),
            codec
        )
    ));
}
