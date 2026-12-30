import {
    isValidNormalizedSourceBBox,
    isValidSourceMapEntry,
} from './markdown-source-map.js';

const DEFAULT_PADDING_RATIO = 0.08;
export const MAX_SOURCE_PAGES = 10_000;

export function selectSourcePeek(
    sourceMap,
    offset,
    documentLength = Infinity
) {
    const entry = selectSourceMapEntry(sourceMap, offset, documentLength);
    if (!entry) return null;

    const pageIndex = entry.locations[0].pageIndex;
    const bbox = unionBBoxes(
        entry.locations
            .filter(location => location.pageIndex === pageIndex)
            .map(location => location.bbox)
    );
    if (!isValidNormalizedSourceBBox(bbox)) return null;

    return {
        pageIndex,
        bbox,
        markdownFrom: entry.markdownFrom,
        markdownTo: entry.markdownTo,
    };
}

// The reading line moves from the top to the upper quarter of the viewport,
// then down to the bottom over the final screen. Both ends stay reachable.
export function sourceReadingFraction({ scrollTop, clientHeight, scrollHeight }) {
    const extent = scrollHeight - clientHeight;
    if (!(extent > 0 && clientHeight > 0)) return 0.25;
    const distance = Math.min(clientHeight, extent);
    const top = Math.max(0, Math.min(extent, scrollTop));
    return Math.min(0.25, top / distance) + Math.max(0, 0.75 - (extent - top) / distance);
}

// Build both directions once per reading view. In bilingual mode a box has
// two Markdown targets. The source comes first and owns the PDF button.
export function createSourceComparisonIndex(sourceMap, documentLength = Infinity) {
    const pages = new Map();
    const boxes = new Map();
    const ranges = [];
    let pageCount = 1;
    for (const entry of Array.isArray(sourceMap) ? sourceMap : []) {
        if (!isValidSourceMapEntry(entry, documentLength)) continue;
        for (const piece of comparisonPieces(entry)) {
            const { key, location, from, to, scrollRange } = piece;
            const { pageIndex, bbox } = location;
            if (!boxes.has(key)) {
                const region = { pageIndex, bbox: [...bbox], from, to };
                if (scrollRange) region.scrollRange = scrollRange;
                boxes.set(key, region);
                if (!pages.has(pageIndex)) pages.set(pageIndex, []);
                pages.get(pageIndex).push(region);
                pageCount = Math.max(pageCount, pageIndex + 1);
            }
            const range = scrollRange || piece;
            ranges.push({ from: range.from, to: range.to, region: boxes.get(key) });
        }
    }
    ranges.sort((a, b) => a.from - b.from || a.to - b.to);
    let furthestEnd = 0;
    for (const range of ranges) {
        furthestEnd = Math.max(furthestEnd, range.to);
        range.furthestEnd = furthestEnd;
    }

    function atOffset(offset) {
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > documentLength) return null;
        let low = 0;
        let high = ranges.length;
        while (low < high) {
            const middle = (low + high) >> 1;
            if (ranges[middle].from <= offset) low = middle + 1;
            else high = middle;
        }
        if (!low) return null;
        // A nested caption or equation wins over the enclosing block. In
        // whitespace keep the previous mapped passage at its lower edge.
        let target = ranges[low - 1];
        for (let i = low - 1; i >= 0 && ranges[i].furthestEnd > offset; i--) {
            const range = ranges[i];
            if (range.to > offset && (target.to <= offset
                || range.to - range.from <= target.to - target.from)) {
                target = range;
            }
        }
        const { region, from, to } = target;
        return { region, progress: Math.min(1, (offset - from) / (to - from)) };
    }

    function atPage(pageIndex, y, current) {
        const regions = pages.get(pageIndex);
        if (!regions?.length) return null;
        const column = current?.pageIndex === pageIndex ? current.bbox : null;
        let closest;
        let distance = Infinity;
        for (const region of regions) {
            const [left, top, right, bottom] = region.bbox;
            // Small gaps between paragraphs must not switch text columns.
            const otherColumn = column && (right <= column[0] || left >= column[2]);
            const gap = Math.max(0, top - y, y - bottom) + (otherColumn ? 50 : 0);
            if (gap < distance || (gap === distance && region === current)) {
                closest = region;
                distance = gap;
            }
        }
        const { bbox } = closest;
        const { from, to } = closest.scrollRange || closest;
        const progress = Math.max(0, Math.min(1, (y - bbox[1]) / (bbox[3] - bbox[1])));
        const offset = Math.min(to - 1, from + Math.floor(progress * (to - from)));
        return { region: closest, offset };
    }

    return { pages, pageCount, atOffset, atPage };
}

function comparisonPieces(entry) {
    const pieces = new Map();
    for (const location of entry.locations) {
        if (location.pageIndex >= MAX_SOURCE_PAGES) continue;
        const key = locationKey(location);
        pieces.set(key, { key, location, from: entry.markdownFrom, to: entry.markdownTo });
    }
    if (entry.locationRanges) {
        for (const { location, markdownFrom, markdownTo } of entry.locationRanges) {
            const piece = pieces.get(locationKey(location));
            if (!piece || piece.matched) continue;
            piece.from = markdownFrom;
            piece.to = markdownTo;
            piece.matched = true;
        }
    }
    else if (pieces.size > 1 && entry.markdownTo - entry.markdownFrom >= pieces.size) {
        // Translated paragraphs can span pages without fragment offsets.
        // Divide their progress between boxes, keeping clicks on the whole block.
        const length = entry.markdownTo - entry.markdownFrom;
        let from = entry.markdownFrom;
        let i = 0;
        for (const piece of pieces.values()) {
            i++;
            const to = entry.markdownFrom + Math.floor(length * i / pieces.size);
            piece.scrollRange = { from, to };
            from = to;
        }
    }
    return pieces.values();
}

function locationKey({ pageIndex, bbox }) {
    return [pageIndex, ...bbox].join(',');
}

function selectSourceMapEntry(sourceMap, offset, documentLength) {
    if (!Array.isArray(sourceMap)
        || !Number.isSafeInteger(offset)
        || offset < 0
        || offset > documentLength) {
        return undefined;
    }

    const covering = [];
    let previous = null;
    for (const entry of sourceMap) {
        if (!isValidSourceMapEntry(entry, documentLength)) continue;
        if (entry.markdownFrom <= offset && offset < entry.markdownTo) {
            covering.push(entry);
        }
        if (entry.markdownFrom <= offset
            && (!previous || entry.markdownFrom >= previous.markdownFrom)) {
            previous = entry;
        }
    }

    return tightestEntry(covering) || previous;
}

export function sourcePeekKey(peek) {
    if (!peek
        || !Number.isSafeInteger(peek.pageIndex)
        || peek.pageIndex < 0) {
        return '';
    }
    return String(peek.pageIndex);
}

export function paddedNormalizedBBox(
    bbox,
    paddingRatio = DEFAULT_PADDING_RATIO
) {
    if (!isValidNormalizedSourceBBox(bbox)) return null;
    const ratio = Number.isFinite(paddingRatio)
        ? Math.max(0, Math.min(0.4, paddingRatio))
        : DEFAULT_PADDING_RATIO;
    const padX = (bbox[2] - bbox[0]) * ratio;
    const padY = (bbox[3] - bbox[1]) * ratio;
    const padded = [
        Math.max(0, bbox[0] - padX),
        Math.max(0, bbox[1] - padY),
        Math.min(1000, bbox[2] + padX),
        Math.min(1000, bbox[3] + padY),
    ];
    return isValidNormalizedSourceBBox(padded) ? padded : [...bbox];
}

export function normalizedBBoxToCanvasRect(bbox, width, height) {
    if (!isValidNormalizedSourceBBox(bbox)
        || !Number.isFinite(width)
        || !Number.isFinite(height)
        || width <= 0
        || height <= 0) {
        return null;
    }
    const x = Math.max(0, Math.floor(bbox[0] / 1000 * width));
    const y = Math.max(0, Math.floor(bbox[1] / 1000 * height));
    const right = Math.min(width, Math.ceil(bbox[2] / 1000 * width));
    const bottom = Math.min(height, Math.ceil(bbox[3] / 1000 * height));
    const cropWidth = Math.max(1, right - x);
    const cropHeight = Math.max(1, bottom - y);
    return {
        x,
        y,
        width: Math.min(cropWidth, width - x),
        height: Math.min(cropHeight, height - y),
    };
}

function tightestEntry(entries) {
    if (!entries.length) return null;
    return [...entries].sort((left, right) => (
        (left.markdownTo - left.markdownFrom)
            - (right.markdownTo - right.markdownFrom)
        || left.markdownFrom - right.markdownFrom
    ))[0];
}

function unionBBoxes(bboxes) {
    if (!bboxes.length) return null;
    return [
        Math.min(...bboxes.map(bbox => bbox[0])),
        Math.min(...bboxes.map(bbox => bbox[1])),
        Math.max(...bboxes.map(bbox => bbox[2])),
        Math.max(...bboxes.map(bbox => bbox[3])),
    ];
}
