import { createVisibleMarkdownTextIndex, typesetFormulasInRange } from '../markdown/markdown-visible-text.js';
import { DISPLAY_MATH_BLOCK, markdownWithDisplayMath } from '../markdown/markdown-math-blocks.js';
import {
    createNormalizedTextIndex,
    findTextOccurrences,
    normalizeCompactText,
    normalizeTolerantText,
    normalizeText,
} from '../markdown/text-normalization.js';
const MARKDOWN_IMAGE_DESTINATION_PATTERN = /^!\[[^\]\r\n]*\]\(\s*(<[^>\r\n]+>|[^)\s]+)(?:[^)]*)\)/u;
const MIN_TEXT_MATCH_LENGTH = 12;
const MATCH_BUDGET_EXHAUSTED = Symbol('match-budget-exhausted');
export const DEFAULT_MAX_SOURCE_MAP_MARKDOWN_LENGTH = 4 * 1024 * 1024;
export const DEFAULT_MAX_SOURCE_MAP_BLOCKS = 20_000;
export const DEFAULT_MAX_SOURCE_MAP_MATCH_WORK = 256 * 1024 * 1024;

export function createMarkdownSourceMap(markdown, contentList, {
    maxMarkdownLength = DEFAULT_MAX_SOURCE_MAP_MARKDOWN_LENGTH,
    maxContentBlocks = DEFAULT_MAX_SOURCE_MAP_BLOCKS,
    maxMatchWork = DEFAULT_MAX_SOURCE_MAP_MATCH_WORK,
    includeMatchedTextRanges = false,
} = {}) {
    if (typeof markdown !== 'string' || !Array.isArray(contentList)) return [];
    if (markdown.length > normalizedLimit(maxMarkdownLength)) return [];
    const blockLimit = normalizedLimit(maxContentBlocks);
    const matchWorkLimit = normalizedLimit(maxMatchWork);
    if (!contentList.length || !blockLimit || !matchWorkLimit) return [];

    const syntaxRanges = collectSyntaxRanges(markdown);
    const visible = createVisibleMarkdownTextIndex(markdown);
    const visibleIndex = createNormalizedTextIndex(
        visible.text,
        visible.sourceOffsetAt
    );
    let tolerantBlockTexts;
    const getTolerantBlockTexts = () => {
        if (!tolerantBlockTexts) {
            tolerantBlockTexts = syntaxRanges.blocks.map(range => (
                normalizeTolerantText(
                    visible.textForSourceRange(range.from, range.to)
                )
            ));
        }
        return tolerantBlockTexts;
    };
    let compactBlockTexts;
    const getCompactBlockTexts = () => {
        if (!compactBlockTexts) {
            compactBlockTexts = syntaxRanges.blocks.map(range => (
                normalizeCompactText(
                    visible.textForSourceRange(range.from, range.to)
                )
            ));
        }
        return compactBlockTexts;
    };
    const entries = new Map();
    const matchBudget = { remaining: matchWorkLimit };

    for (let index = 0; index < contentList.length && index < blockLimit; index++) {
        const contentBlock = contentList[index];
        if (!validContentLocation(contentBlock)) continue;
        const matchedRange = matchContentBlock(
            contentBlock,
            markdown,
            visibleIndex,
            getTolerantBlockTexts,
            getCompactBlockTexts,
            syntaxRanges,
            matchBudget
        );
        if (matchedRange === MATCH_BUDGET_EXHAUSTED) break;
        if (!matchedRange) continue;
        const markdownRange = contentBlock.type === 'equation'
            ? findContainingRange(syntaxRanges.equation, matchedRange)
            : findContainingRange(syntaxRanges.blocks, matchedRange);
        if (!markdownRange) continue;

        const key = `${markdownRange.from}:${markdownRange.to}`;
        let entry = entries.get(key);
        if (!entry) {
            entry = {
                type: contentBlock.type,
                markdownFrom: markdownRange.from,
                markdownTo: markdownRange.to,
                locations: [],
            };
            entries.set(key, entry);
        }
        const location = appendUniqueLocation(entry.locations, contentBlock);
        if (includeMatchedTextRanges && contentBlock.type === 'text') {
            appendMatchedTextRange(entry, matchedRange, location);
        }
    }

    return [...entries.values()]
        .filter(entry => entry.locations.length)
        .sort((left, right) => left.markdownFrom - right.markdownFrom);
}

function collectSyntaxRanges(markdown) {
    const tree = markdownWithDisplayMath.parse(markdown);
    const ranges = {
        blocks: [],
        code: [],
        equation: [],
        image: [],
        table: [],
    };
    for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
        if (node.to > node.from) ranges.blocks.push(nodeRange(node));
    }
    tree.iterate({
        enter(node) {
            if (node.name === 'Image') ranges.image.push(nodeRange(node));
            if (node.name === 'Table') ranges.table.push(nodeRange(node));
            if (node.name === DISPLAY_MATH_BLOCK) {
                if (ranges.equation.length < DEFAULT_MAX_SOURCE_MAP_BLOCKS) {
                    ranges.equation.push(nodeRange(node));
                }
                return false;
            }
            if (node.name === 'HTMLBlock') {
                const range = nodeRange(node);
                if (isRawHTMLTable(markdown.slice(range.from, range.to))) {
                    ranges.table.push(range);
                }
            }
            if (['FencedCode', 'CodeBlock'].includes(node.name)) {
                ranges.code.push(nodeRange(node));
            }
        },
    });
    return ranges;
}

function isRawHTMLTable(source) {
    return /^\s*<table(?:\s|>)[\s\S]*<\/table>\s*$/i.test(source);
}

function matchContentBlock(
    contentBlock,
    markdown,
    visibleIndex,
    getTolerantBlockTexts,
    getCompactBlockTexts,
    syntaxRanges,
    matchBudget
) {
    if ((contentBlock.type === 'image' || contentBlock.type === 'chart')
        && typeof contentBlock.assetPath === 'string'
        && contentBlock.assetPath) {
        if (!consumeMatchWork(matchBudget, markdown.length)) {
            return MATCH_BUDGET_EXHAUSTED;
        }
        const occurrences = findImageAssetOccurrences(
            markdown,
            contentBlock.assetPath,
            syntaxRanges.image
        );
        if (occurrences.ranges.length !== 1 || occurrences.truncated) return null;
        const matchedRange = occurrences.ranges[0];
        return compatibleSyntaxRange(contentBlock.type, matchedRange, syntaxRanges)
            ? matchedRange
            : null;
    }

    if (typeof contentBlock.text !== 'string') return null;
    const target = normalizeText(contentBlock.text);
    if ([...target].length < MIN_TEXT_MATCH_LENGTH) return null;
    if (!consumeMatchWork(matchBudget, visibleIndex.text.length)) {
        return MATCH_BUDGET_EXHAUSTED;
    }
    const occurrences = findTextOccurrences(visibleIndex.text, target, 2);
    let matchedRange;
    if (occurrences.offsets.length === 1 && !occurrences.truncated) {
        matchedRange = visibleIndex.sourceRange(
            occurrences.offsets[0],
            target.length
        );
    }
    else if (occurrences.offsets.length || occurrences.truncated) {
        return null;
    }
    else {
        if (!consumeMatchWork(matchBudget, visibleIndex.text.length)) {
            return MATCH_BUDGET_EXHAUSTED;
        }
        const tolerantTarget = normalizeTolerantText(contentBlock.text);
        matchedRange = [...tolerantTarget].length >= MIN_TEXT_MATCH_LENGTH
            ? findTolerantBlockMatch(
                syntaxRanges.blocks,
                getTolerantBlockTexts(),
                tolerantTarget
            )
            : null;
        if (!matchedRange) {
            // Math-bearing paragraphs differ between the layout JSON and the
            // rendered Markdown in spacing, Greek glyphs and font commands;
            // the compact key still matches them.
            if (!consumeMatchWork(matchBudget, visibleIndex.text.length)) {
                return MATCH_BUDGET_EXHAUSTED;
            }
            const compactTarget = normalizeCompactText(contentBlock.text);
            if ([...compactTarget].length < MIN_TEXT_MATCH_LENGTH) return null;
            matchedRange = findTolerantBlockMatch(
                syntaxRanges.blocks,
                getCompactBlockTexts(),
                compactTarget
            );
        }
        if (!matchedRange) {
            // A figure MinerU exported as a table was rewritten into its
            // extracted image; map the block to that image, not its text.
            const tableFigure = matchTableFigureImage(
                contentBlock,
                markdown,
                syntaxRanges,
                matchBudget
            );
            if (tableFigure === MATCH_BUDGET_EXHAUSTED) return MATCH_BUDGET_EXHAUSTED;
            if (tableFigure) return tableFigure;
        }
        if (!matchedRange) return null;
    }
    return compatibleSyntaxRange(contentBlock.type, matchedRange, syntaxRanges)
        ? matchedRange
        : null;
}

function matchTableFigureImage(contentBlock, markdown, syntaxRanges, matchBudget) {
    if (contentBlock.type !== 'table'
        || typeof contentBlock.assetPath !== 'string'
        || !contentBlock.assetPath) {
        return null;
    }
    if (!consumeMatchWork(matchBudget, markdown.length)) {
        return MATCH_BUDGET_EXHAUSTED;
    }
    const occurrences = findImageAssetOccurrences(
        markdown,
        contentBlock.assetPath,
        syntaxRanges.image
    );
    if (occurrences.ranges.length !== 1 || occurrences.truncated) return null;
    const matchedRange = occurrences.ranges[0];
    return findContainingRange(syntaxRanges.image, matchedRange)
        ? matchedRange
        : null;
}

function findImageAssetOccurrences(markdown, assetPath, imageRanges) {
    const ranges = [];
    for (const range of imageRanges) {
        const source = markdown.slice(range.from, range.to);
        const match = MARKDOWN_IMAGE_DESTINATION_PATTERN.exec(source);
        if (!match) continue;
        const destination = match[1].startsWith('<')
            ? match[1].slice(1, -1)
            : match[1];
        const destinationOpen = match[0].indexOf('](');
        const whitespace = match[0]
            .slice(destinationOpen + 2)
            .match(/^\s*/u)[0].length;
        const destinationStart = destinationOpen + 2 + whitespace
            + (match[1].startsWith('<') ? 1 : 0);
        if (destination !== assetPath
            && decodeImageDestination(destination) !== assetPath) {
            continue;
        }
        ranges.push({
            from: range.from + destinationStart,
            to: range.from + destinationStart + destination.length,
        });
        if (ranges.length >= 2) {
            return { ranges, truncated: true };
        }
    }
    return { ranges, truncated: false };
}

function decodeImageDestination(destination) {
    try {
        return decodeURIComponent(destination);
    }
    catch {
        return destination;
    }
}

function findTolerantBlockMatch(blocks, blockTexts, target) {
    let matchedRange = null;
    for (let index = 0; index < blocks.length; index++) {
        const occurrences = findTextOccurrences(blockTexts[index], target, 2);
        if (occurrences.truncated || occurrences.offsets.length > 1) return null;
        if (!occurrences.offsets.length) continue;
        if (matchedRange) return null;
        matchedRange = blocks[index];
    }
    return matchedRange;
}

function compatibleSyntaxRange(type, matchedRange, syntaxRanges) {
    const syntaxType = type === 'chart' ? 'image' : type;
    if (!['code', 'equation', 'image', 'table'].includes(syntaxType)) return true;
    return Boolean(findContainingRange(syntaxRanges[syntaxType], matchedRange));
}

function findContainingRange(ranges, target) {
    let low = 0;
    let high = ranges.length - 1;
    while (low <= high) {
        const middle = (low + high) >> 1;
        const range = ranges[middle];
        if (target.from < range.from) high = middle - 1;
        else if (target.from >= range.to) low = middle + 1;
        else return target.to <= range.to ? range : null;
    }
    return null;
}

function nodeRange(node) {
    return { from: node.from, to: node.to };
}

function consumeMatchWork(budget, amount) {
    if (amount > budget.remaining) return false;
    budget.remaining -= amount;
    return true;
}

function normalizedLimit(value) {
    if (!Number.isFinite(value)) return Number.MAX_SAFE_INTEGER;
    return Math.max(0, Math.min(Math.floor(value), Number.MAX_SAFE_INTEGER));
}

function validContentLocation(contentBlock) {
    return isValidSourceLocation(contentBlock);
}

export function isValidSourceLocation(value) {
    return Number.isSafeInteger(value?.pageIndex)
        && value.pageIndex >= 0
        && isValidNormalizedSourceBBox(value.bbox);
}

export function isValidSourceMapEntry(value, documentLength = Infinity) {
    return Number.isSafeInteger(value?.markdownFrom)
        && Number.isSafeInteger(value?.markdownTo)
        && value.markdownFrom >= 0
        && value.markdownTo > value.markdownFrom
        && value.markdownTo <= documentLength
        && Array.isArray(value.locations)
        && value.locations.length > 0
        && value.locations.every(isValidSourceLocation)
        && validMatchedTextRanges(value);
}

export function resolvePDFPageIndexHint(
    sourceMap,
    range,
    documentLength = Infinity
) {
    const match = findUniqueContainingSourceMapEntry(
        sourceMap,
        range,
        documentLength
    );
    if (match) {
        const rangeLocation = resolveSourceMapLocation(
            match,
            range,
            documentLength
        );
        if (rangeLocation) return rangeLocation.pageIndex;
        return uniqueSourceMapEntryPage(match);
    }
    const overlappingPages = uniqueSourceMapPages(
        overlappingSourceMapEntries(sourceMap, range, documentLength)
    );
    if (overlappingPages.length === 1) return overlappingPages[0];
    if (overlappingPages.length > 1) return null;
    const nearestPages = uniqueSourceMapPages(
        nearestSourceMapEntries(sourceMap, range, documentLength)
    );
    return nearestPages.length === 1 ? nearestPages[0] : null;
}

// A joined paragraph and a passage crossing a display equation both need
// separate PDF regions. Only whitespace may be missing between fragments.
export function resolveStitchedSourceRanges(sourceMap, range, markdown) {
    const entries = overlappingSourceMapEntries(sourceMap, range, markdown.length);
    const [entry] = entries;
    if (!entry) return null;
    const single = entries.length === 1;
    if (single) {
        if (entry.type !== 'text' || !entry.locationRanges
            || entry.markdownFrom > range.from || entry.markdownTo < range.to) return null;
    }
    else if (!entries.some(isEquationEntry)) return null;

    const displays = single ? null : new Map(typesetFormulasInRange(markdown, range)
        .filter(formula => formula.display)
        .map(formula => [formula.from, formula.to]));
    const fragments = [];
    let cursor = range.from;
    for (const block of entries) {
        const displayMath = isEquationEntry(block);
        if (block.corrected || (block.type !== 'text' && !displayMath)) return null;
        // An OCR box can only stand for a whole typeset display, never a
        // partial formula, an image description or an edited expression.
        if (displayMath && (displays.get(block.markdownFrom) !== block.markdownTo || block.locationRanges)) {
            return null;
        }
        if (!block.locationRanges && block.locations.length !== 1) return null;
        const pieces = block.locationRanges ?? [{ ...block, location: block.locations[0] }];
        for (const piece of pieces) {
            const from = Math.max(range.from, piece.markdownFrom);
            const to = Math.min(range.to, piece.markdownTo);
            if (from >= to) continue;
            if (from < cursor || markdown.slice(cursor, from).trim()) return null;
            const { pageIndex, bbox } = piece.location;
            if (!block.locations.some(location => sameLocation(location, piece.location))) return null;
            if (fragments.length && pageIndex < fragments.at(-1).pageIndex) return null;
            const fragment = { from, to, pageIndex, bbox: [...bbox] };
            if (displayMath) fragment.displayMath = true;
            fragments.push(fragment);
            cursor = to;
        }
    }
    if (!fragments.length || markdown.slice(cursor, range.to).trim()) return null;
    if (!single) return fragments;
    // A single word may also occur in another panel on the same page.
    const locations = fragments.length === 1 ? entry.locations : fragments;
    return locations.some(part => !sameLocation(part, fragments[0])) ? fragments : null;
}

function isEquationEntry(entry) {
    return entry.type === 'equation' || entry.type === 'interline_equation';
}

// A selection that fully contains exactly one mapped block identifies that
// block's OCR region. The PDF text layer often mangles display equations, so
// this region is the only reliable anchor for them.
export function resolveSourceMapRegion(
    sourceMap,
    range,
    documentLength = Infinity
) {
    if (!Array.isArray(sourceMap)
        || !Number.isSafeInteger(range?.from)
        || !Number.isSafeInteger(range?.to)
        || range.from < 0
        || range.to <= range.from
        || range.to > documentLength) {
        return null;
    }
    const contained = sourceMap.filter(entry => (
        isValidSourceMapEntry(entry, documentLength)
        && entry.markdownFrom >= range.from
        && entry.markdownTo <= range.to
    ));
    if (contained.length !== 1) return null;
    const entry = contained[0];
    // The region stands in for the whole selection when its text cannot be
    // found in the PDF. A selection that also reaches into a neighboring block
    // would then be highlighted as the block alone, so it gets no region.
    if (overlappingSourceMapEntries(sourceMap, range, documentLength)
        .some(candidate => candidate !== entry)) {
        return null;
    }
    const pageIndex = uniqueSourceMapEntryPage(entry);
    if (pageIndex === null) return null;
    const location = entry.locations.find(candidate => (
        candidate.pageIndex === pageIndex
    ));
    return location
        ? { pageIndex, bbox: [...location.bbox] }
        : null;
}

function overlappingSourceMapEntries(sourceMap, range, documentLength) {
    if (!Array.isArray(sourceMap) || !isValidDocumentRange(range, documentLength)) {
        return [];
    }
    return sourceMap.filter(entry => (
        isValidSourceMapEntry(entry, documentLength)
        && entry.markdownFrom < range.to
        && entry.markdownTo > range.from
    ));
}

function nearestSourceMapEntries(sourceMap, range, documentLength) {
    if (!Array.isArray(sourceMap) || !isValidDocumentRange(range, documentLength)) {
        return [];
    }
    let bestDistance = Infinity;
    const nearest = [];
    for (const entry of sourceMap) {
        if (!isValidSourceMapEntry(entry, documentLength)) continue;
        const distance = sourceMapRangeDistance(range, entry);
        if (distance < bestDistance) {
            bestDistance = distance;
            nearest.length = 0;
            nearest.push(entry);
        }
        else if (distance === bestDistance) {
            nearest.push(entry);
        }
    }
    return nearest;
}

function sourceMapRangeDistance(range, entry) {
    if (entry.markdownFrom < range.to && entry.markdownTo > range.from) {
        return 0;
    }
    if (range.from >= entry.markdownTo) return range.from - entry.markdownTo;
    return entry.markdownFrom - range.to;
}

function uniqueSourceMapPages(entries) {
    const pages = new Set();
    for (const entry of entries) {
        const pageIndex = uniqueSourceMapEntryPage(entry);
        if (pageIndex === null) return [];
        pages.add(pageIndex);
    }
    return [...pages];
}

function uniqueSourceMapEntryPage(entry) {
    const pageIndex = entry?.locations?.[0]?.pageIndex;
    if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) return null;
    return entry.locations.every(location => location.pageIndex === pageIndex)
        ? pageIndex
        : null;
}

function isValidDocumentRange(range, documentLength) {
    return Number.isSafeInteger(range?.from)
        && Number.isSafeInteger(range?.to)
        && range.from >= 0
        && range.to > range.from
        && range.to <= documentLength;
}

export function resolveSourceMapLocation(
    entry,
    range,
    documentLength = Infinity
) {
    if (!isValidSourceMapEntry(entry, documentLength)
        || !Number.isSafeInteger(range?.from)
        || !Number.isSafeInteger(range?.to)
        || range.from < entry.markdownFrom
        || range.to > entry.markdownTo
        || range.to <= range.from) {
        return null;
    }
    const matches = (entry.locationRanges || []).filter(locationRange => (
        locationRange.markdownFrom <= range.from
        && locationRange.markdownTo >= range.to
    ));
    if (matches.length !== 1) return null;
    return {
        pageIndex: matches[0].location.pageIndex,
        bbox: [...matches[0].location.bbox],
    };
}

// A selection may span several mapped blocks. Contained entries keep their
// precise locationRanges; otherwise the overlapping blocks on the selection's
// first page are united into one navigation region.
export function resolveSourceMapSelectionLocation(
    sourceMap,
    range,
    documentLength = Infinity
) {
    if (!isValidDocumentRange(range, documentLength)) return null;
    const containing = findUniqueContainingSourceMapEntry(
        sourceMap,
        range,
        documentLength
    );
    if (containing) {
        const located = resolveSourceMapLocation(
            containing,
            range,
            documentLength
        );
        if (located) return located;
        return sourceMapLocationAt(containing.locations, 0);
    }
    const overlapping = overlappingSourceMapEntries(
        sourceMap,
        range,
        documentLength
    );
    if (!overlapping.length) return null;
    const pages = uniqueSourceMapPages(overlapping);
    const pageIndex = pages.length
        ? pages[0]
        : overlapping[0].locations[0]?.pageIndex;
    if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) return null;
    let bbox = null;
    for (const entry of overlapping) {
        for (const location of entry.locations) {
            if (location.pageIndex !== pageIndex) continue;
            bbox = bbox
                ? unionNormalizedBBox(bbox, location.bbox)
                : [...location.bbox];
        }
    }
    if (!isValidNormalizedSourceBBox(bbox)) return null;
    return { pageIndex, bbox };
}

function sourceMapLocationAt(locations, index) {
    const location = locations?.[index];
    if (!isValidSourceLocation(location)) return null;
    return {
        pageIndex: location.pageIndex,
        bbox: [...location.bbox],
    };
}

function unionNormalizedBBox(left, right) {
    return [
        Math.min(left[0], right[0]),
        Math.min(left[1], right[1]),
        Math.max(left[2], right[2]),
        Math.max(left[3], right[3]),
    ];
}

export function findUniqueContainingSourceMapEntry(
    sourceMap,
    range,
    documentLength = Infinity
) {
    if (!Array.isArray(sourceMap)
        || !Number.isSafeInteger(range?.from)
        || !Number.isSafeInteger(range?.to)
        || range.from < 0
        || range.to <= range.from
        || range.to > documentLength) {
        return null;
    }
    let match = null;
    for (const entry of sourceMap) {
        if (!isValidSourceMapEntry(entry, documentLength)
            || entry.markdownFrom > range.from
            || entry.markdownTo < range.to) {
            continue;
        }
        if (match) return null;
        match = entry;
    }
    return match;
}

export function isValidNormalizedSourceBBox(value) {
    return Array.isArray(value)
        && value.length === 4
        && value.every(coordinate => Number.isFinite(coordinate)
            && coordinate >= 0
            && coordinate <= 1000)
        && value[0] < value[2]
        && value[1] < value[3];
}

function sameLocation(left, right) {
    return left.pageIndex === right.pageIndex
        && left.bbox.every((value, index) => value === right.bbox[index]);
}

function appendUniqueLocation(locations, contentBlock) {
    const location = {
        pageIndex: contentBlock.pageIndex,
        bbox: [...contentBlock.bbox],
    };
    const existing = locations.find(existing => sameLocation(existing, location));
    if (existing) return existing;
    locations.push(location);
    return location;
}

function appendMatchedTextRange(entry, matchedRange, location) {
    if (!Array.isArray(entry.locationRanges)) entry.locationRanges = [];
    if (entry.locationRanges.some(existing => (
        existing.markdownFrom === matchedRange.from
        && existing.markdownTo === matchedRange.to
        && sameLocation(existing.location, location)
    ))) return;
    entry.locationRanges.push({
        markdownFrom: matchedRange.from,
        markdownTo: matchedRange.to,
        location: {
            pageIndex: location.pageIndex,
            bbox: [...location.bbox],
        },
    });
}

function validMatchedTextRanges(entry) {
    if (entry.locationRanges === undefined) return true;
    return Array.isArray(entry.locationRanges)
        && entry.locationRanges.length > 0
        && entry.locationRanges.every(range => (
            Number.isSafeInteger(range?.markdownFrom)
            && Number.isSafeInteger(range?.markdownTo)
            && range.markdownFrom >= entry.markdownFrom
            && range.markdownTo > range.markdownFrom
            && range.markdownTo <= entry.markdownTo
            && isValidSourceLocation(range.location)
        ));
}
