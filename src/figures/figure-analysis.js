import { FIGURE_LIMITS, FIGURE_PIPELINE_PROFILE } from './figure-limits.js';
import { isValidSourceMapEntry, resolveSourceMapSelectionLocation } from '../core/markdown-source-map.js';
import {
    assertFigureJSONBudget, collectFigureImageNodes, normalizeFigureAssetPath,
} from './figure-model.js';
import {
    findAcademicFigures, parseAcademicFigureCaption, parseLooseAcademicFigureCaption,
    unescapeImageDescription,
    describesLeftRightFigurePanels, describesSharedABFigurePanels,
} from '../markdown/markdown-figures.js';

export function analyzeDocumentFigures(markdown, {
    figureMap = null, sourceMap = null, viewRanges = null, viewKind = 'original',
} = {}) {
    const source = String(markdown || '');
    const records = figureRecords(figureMap);
    const locate = sourceMapLocator(viewKind === 'original' ? sourceMap : null, source.length);
    const findSourceBlock = sourceBlockFinder(viewKind === 'original' ? null : viewRanges);
    const images = records.length ? collectFigureImageNodes(source) : [];
    const imagesByPath = new Map();
    for (const image of images) {
        const path = localPath(image.assetPath);
        if (!path) continue;
        if (!imagesByPath.has(path)) imagesByPath.set(path, []);
        imagesByPath.get(path).push(image);
    }
    const boundaries = [];
    for (const record of records) {
        const matches = imagesByPath.get(localPath(record.render.assetPath));
        if (matches?.length !== 1 || !matches[0].standalone) continue;
        const image = matches[0];
        const block = viewKind === 'original' ? null
            : findSourceBlock(record.render.range);
        const window = viewWindow(record, block, viewKind);
        if (!window || image.from < window.from || image.to > window.to) continue;
        if (viewKind === 'original'
            && (image.from !== window.from || image.to !== window.to)) continue;
        const text = unescapeImageDescription(image.caption);
        const caption = parseAcademicFigureCaption(text)
            || parseLooseAcademicFigureCaption(text)
            || { label: '', text };
        if (record.label && (!figureLabelKey(record.label)
            || figureLabelKey(record.label) !== figureLabelKey(caption.label))) continue;
        const translatedCaption = viewKind === 'comparison'
            ? comparisonCaption(source, record, block, image) : null;
        const to = translatedCaption?.to ?? image.to;
        // The provider can leave the sibling panel of a composed figure as an
        // adjacent uncaptioned image; keep it inside the same view so the
        // reader renders the panel pair under their shared caption.
        const from = viewKind === 'original'
            ? precedingPanelStart(source, images, image, caption)
            : image.from;
        const figure = {
            id: `${record.id}:${viewKind}`, sourceId: record.id, viewKind,
            from, to, label: caption.label, caption,
            source: source.slice(from, to),
            assetPath: image.assetPath,
            imageRange: { from: image.from, to: image.to },
            translatedCaption,
            images: [{ source: source.slice(image.from, image.to) }],
            panels: record.panels.map(panel => ({ ...panel, bbox: [...panel.bbox] })),
            location: { pageIndex: record.pageIndex, bbox: [...record.visualBBox] },
        };
        boundaries.push({ from, to, figure });
    }
    if (viewKind === 'comparison') {
        for (const [from, block] of comparisonFigureCaptions(viewRanges)) {
            if (!block || block.comparisonTranslationTo > source.length) continue;
            const sourceTo = block.comparisonSourceTo;
            if (source.slice(sourceTo, from) !== '\n\n') continue;
            boundaries.push({ from, to: block.comparisonTranslationTo, sourceTo });
        }
    }
    boundaries.sort((left, right) => left.from - right.from);
    const figures = [];
    let from = 0;
    for (const boundary of boundaries) {
        if (boundary.from < from) continue;
        figures.push(...legacyViews(source.slice(from, boundary.from), from, viewKind, locate));
        if (boundary.figure) {
            figures.push(boundary.figure);
            from = boundary.to;
        }
        else {
            // A translated caption below a figure must not claim the next
            // image. A genuine leading caption still belongs to the next run.
            from = figures.at(-1)?.to === boundary.sourceTo ? boundary.to : boundary.from;
        }
    }
    figures.push(...legacyViews(source.slice(from), from, viewKind, locate));
    return figures;
}

// A caption's selectable text may start after its protected label. Use the
// outer block for layout only when it contains that verified text range.
export function comparisonFigureCaptions(viewRanges) {
    const captions = new Map();
    if (!Array.isArray(viewRanges) || viewRanges.length > FIGURE_LIMITS.maxLayoutBlocks) return captions;
    for (const block of viewRanges) {
        const caption = block?.figureCaption;
        if (!caption) continue;
        const from = block.comparisonTranslationFrom;
        const to = block.comparisonTranslationTo;
        const text = { from: caption.comparisonTranslationFrom, to: caption.comparisonTranslationTo };
        if (!validRange({ from, to }) || !validRange(text) || text.from < from || text.to > to
            || block.comparisonSourceTo !== from - 2 || block.comparisonSourceTo < 0) continue;
        captions.set(from, captions.has(from) ? null : block);
    }
    return captions;
}

function precedingPanelStart(source, images, image, caption) {
    if (!describesSharedABFigurePanels(caption)
        && !describesLeftRightFigurePanels(caption)) {
        return image.from;
    }
    let start = image.from;
    for (let index = images.indexOf(image) - 1; index >= 0; index--) {
        const previous = images[index];
        if (!previous.standalone || previous.to > start) break;
        if (previous.caption.trim()) break;
        if (source.slice(previous.to, start).trim()) break;
        start = previous.from;
    }
    return start;
}

export function figureLabelKey(label) {
    return /^(?:fig(?:ure)?[.\uFF0E]?|\u56FE\u8868|\u56FE)\s*(s?\d{1,4}[a-z]?|[ivxlcdm]{1,12}[a-z]?)(?![a-z0-9])/iu
        .exec(String(label || '').trim())?.[1].toLowerCase() || '';
}

function figureRecords(map) {
    if (map?.version !== 1 || map.pipeline !== FIGURE_PIPELINE_PROFILE
        || !Array.isArray(map.figures) || map.figures.length > FIGURE_LIMITS.maxFigures) return [];
    try {
        assertFigureJSONBudget(map);
    }
    catch {
        return [];
    }
    const ids = new Map();
    const paths = new Map();
    for (const record of map.figures) {
        const path = localPath(record?.render?.assetPath);
        ids.set(record?.id, (ids.get(record?.id) || 0) + 1);
        paths.set(path, (paths.get(path) || 0) + 1);
    }
    return map.figures.filter(record => {
        const path = localPath(record?.render?.assetPath);
        return /^fig-p\d+-b[\w-]{1,100}$/u.test(record?.id || '')
            && ids.get(record.id) === 1 && path && paths.get(path) === 1
            && record.render.mode === 'pdf-region'
            && validRange(record.render.range) && validBBox(record.visualBBox)
            && Number.isSafeInteger(record.pageIndex) && record.pageIndex >= 0
            && record.pageIndex < FIGURE_LIMITS.maxPDFPages
            && (record.label === null || typeof record.label === 'string'
                && record.label.length <= FIGURE_LIMITS.maxCaptionLength)
            && Array.isArray(record.panels) && record.panels.length > 0
            && record.panels.length <= FIGURE_LIMITS.maxPanels
            && Array.isArray(record.memberBlockIds)
            && record.panels.every(panel => (
                validBBox(panel?.bbox) && typeof panel.blockId === 'string'
                && record.memberBlockIds.includes(panel.blockId)
                && (panel.label == null || typeof panel.label === 'string'
                    && panel.label.length <= FIGURE_LIMITS.maxCaptionLength)
                && panel.bbox[0] >= record.visualBBox[0]
                && panel.bbox[1] >= record.visualBBox[1]
                && panel.bbox[2] <= record.visualBBox[2]
                && panel.bbox[3] <= record.visualBBox[3]
            ));
    });
}

function sourceBlockFinder(viewRanges) {
    if (!Array.isArray(viewRanges) || viewRanges.length > FIGURE_LIMITS.maxLayoutBlocks) return () => null;
    const blocks = viewRanges.filter(block => validRange({ from: block?.sourceFrom, to: block?.sourceTo }))
        .sort((a, b) => a.sourceFrom - b.sourceFrom);
    const longest = [];
    const second = [];
    let first = null;
    let runnerUp = null;
    for (const block of blocks) {
        if (!first || block.sourceTo >= first.sourceTo) {
            runnerUp = first;
            first = block;
        }
        else if (!runnerUp || block.sourceTo > runnerUp.sourceTo) runnerUp = block;
        longest.push(first);
        second.push(runnerUp);
    }
    return range => {
        let from = 0;
        let to = blocks.length;
        while (from < to) {
            const mid = Math.floor((from + to) / 2);
            if (blocks[mid].sourceFrom <= range.from) from = mid + 1;
            else to = mid;
        }
        const block = longest[from - 1];
        return block?.sourceTo >= range.to && !(second[from - 1]?.sourceTo >= range.to) ? block : null;
    };
}

function viewWindow(record, block, kind) {
    if (kind === 'original') return record.render.range;
    if (!block) return null;
    const range = kind === 'translation'
        ? { from: block.translatedFrom, to: block.translatedTo }
        : kind === 'comparison'
            ? { from: block.comparisonSourceFrom, to: block.comparisonSourceTo } : null;
    return validRange(range) ? range : null;
}

function comparisonCaption(source, record, block, image) {
    if (block?.sourceFrom !== record.render.range.from || block.sourceTo !== record.render.range.to
        || block.comparisonSourceFrom !== image.from || block.comparisonSourceTo !== image.to) return null;
    const range = { from: block.comparisonTranslationFrom, to: block.comparisonTranslationTo };
    if (!validRange(range) || range.to > source.length || range.from < image.to
        || source.slice(image.to, range.from).trim()) return null;
    const text = source.slice(range.from, range.to);
    const caption = parseAcademicFigureCaption(unescapeImageDescription(text));
    if (!caption || !record.label || figureLabelKey(caption.label) !== figureLabelKey(record.label)) return null;
    return { ...range, text };
}

function legacyViews(source, offset, viewKind, locate) {
    return findAcademicFigures(source).map(figure => ({
        ...figure, from: offset + figure.from, to: offset + figure.to,
        id: `legacy-figure-${offset + figure.from}:${viewKind}`,
        sourceId: null, viewKind, label: figure.caption?.label || '',
        imageRange: null, translatedCaption: null, panels: [],
        location: locate({ from: offset + figure.from, to: offset + figure.to }),
    }));
}

// The figures are visited in document order. Use only the mapped entries
// within each figure, and require that they agree on its page.
function sourceMapLocator(sourceMap, documentLength) {
    if (!Array.isArray(sourceMap)) return () => null;
    const entries = sourceMap.filter(entry => isValidSourceMapEntry(entry, documentLength))
        .sort((left, right) => left.markdownFrom - right.markdownFrom);
    let cursor = 0;
    return range => {
        while (cursor < entries.length && entries[cursor].markdownTo <= range.from) cursor++;
        const group = [];
        for (let index = cursor; index < entries.length && entries[index].markdownFrom < range.to; index++) {
            const entry = entries[index];
            if (entry.markdownFrom < range.from || entry.markdownTo > range.to) return null;
            group.push(entry);
        }
        const pageIndex = group[0]?.locations[0]?.pageIndex;
        if (pageIndex === undefined || group.some(entry => entry.locations.some(location => location.pageIndex !== pageIndex))) {
            return null;
        }
        return resolveSourceMapSelectionLocation(group, range, documentLength);
    };
}

function localPath(value) {
    try {
        return normalizeFigureAssetPath(value);
    }
    catch {
        return null;
    }
}

function validRange(range) {
    return Number.isSafeInteger(range?.from) && Number.isSafeInteger(range?.to)
        && range.from >= 0 && range.to > range.from;
}

function validBBox(bbox) {
    return Array.isArray(bbox) && bbox.length === 4 && bbox.every(Number.isFinite)
        && bbox[0] >= 0 && bbox[1] >= 0 && bbox[2] <= 1000 && bbox[3] <= 1000
        && bbox[2] > bbox[0] && bbox[3] > bbox[1];
}
