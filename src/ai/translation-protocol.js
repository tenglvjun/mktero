import {
    PROTECTED_PLACEHOLDER_PATTERN,
    protectedContentChangedError,
} from '../markdown/translation-alignment.js';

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
