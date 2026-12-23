export const MAX_DOCUMENT_TRANSLATION_BLOCKS = 2_000;
export const MAX_SCOPED_SOURCE_BLOCKS = 5_000;

export function missingTranslationIDs(untranslatedBlockIDs = [], failures = []) {
    const missing = new Set(untranslatedBlockIDs);
    for (const failure of failures) missing.add(failure.id);
    return missing;
}

export function sectionRange(headings, index, length) {
    const heading = headings[index];
    if (!heading || !Number.isSafeInteger(index) || index < 0) return null;
    const from = heading.offset;
    let to = length;
    for (let i = index + 1; i < headings.length; i++) {
        if (headings[i].level > heading.level) continue;
        to = headings[i].offset;
        break;
    }
    return Number.isSafeInteger(from) && Number.isSafeInteger(to)
        && from >= 0 && from < to && to <= length ? { from, to } : null;
}

function invalidScope() {
    return Object.assign(new Error('Invalid translation scope'), { code: 'AI_INVALID_REQUEST' });
}

export function validateTranslationScope(scope, documentKey, markdown) {
    if (!documentKey || !markdown || !scope || scope.documentKey !== documentKey || scope.sourceMarkdown !== markdown
        || !['section', 'viewport'].includes(scope.type)) throw invalidScope();
    if (scope.type === 'viewport') {
        const ids = scope.blockIDs;
        if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) throw invalidScope();
        return;
    }
    const { from, to } = scope;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)
        || from < 0 || from >= to || to > markdown.length) throw invalidScope();
}

export function scopedBlockIDs(blocks, scope, documentKey, markdown) {
    validateTranslationScope(scope, documentKey, markdown);
    if (scope.type === 'viewport') {
        const allowed = new Set(blocks.filter(block => block.translatable).map(block => block.id));
        for (const id of scope.blockIDs) {
            if (!allowed.has(id)) throw invalidScope();
        }
        return new Set(scope.blockIDs);
    }
    const { from, to } = scope;
    const ids = new Set();
    for (const block of blocks) {
        if (!block.translatable || block.to <= from || block.from >= to) continue;
        if (block.from < from || block.to > to) throw invalidScope();
        ids.add(block.id);
    }
    for (const block of blocks) {
        if (block.continuesFrom && ids.has(block.id) !== ids.has(block.continuesFrom)) {
            throw invalidScope();
        }
    }
    return ids;
}

// An outline can contain recovered PDF headings. Only offer an action when
// both edges land between complete blocks, including equation continuations.
function boundaryIndex(blocks, offset) {
    let lower = 0;
    let upper = blocks.length;
    while (lower < upper) {
        const middle = Math.floor((lower + upper) / 2);
        if (blocks[middle].from < offset) lower = middle + 1;
        else upper = middle;
    }
    if (blocks[lower - 1]?.to > offset || blocks[lower]?.continuesFrom) return -1;
    return lower;
}

export function indexTranslationSections(headings, length, blocks, completedIDs) {
    const sections = new Map();
    if (!blocks.length || blocks.length > MAX_SCOPED_SOURCE_BLOCKS) return sections;
    const completed = [0];
    for (const block of blocks) {
        completed.push(completed.at(-1) + Number(completedIDs.has(block.id)));
    }
    for (const [index, heading] of headings.entries()) {
        const range = sectionRange(headings, index, length);
        if (!range) continue;
        const first = boundaryIndex(blocks, range.from);
        const end = boundaryIndex(blocks, range.to);
        const total = end - first;
        if (first < 0 || total <= 0 || total > MAX_DOCUMENT_TRANSLATION_BLOCKS) continue;
        sections.set(range.from, {
            ...range,
            title: heading.text,
            hasChildren: headings[index + 1]?.level > heading.level,
            fullDocument: total === blocks.length,
            completed: completed[end] - completed[first],
            total,
        });
    }
    return sections;
}

export function blocksInView(ranges, view, windowRange) {
    if (!Number.isSafeInteger(windowRange?.from) || !Number.isSafeInteger(windowRange.to)
        || windowRange.from < 0 || windowRange.from >= windowRange.to) return [];
    const overlaps = (from, to) => Number.isSafeInteger(from) && Number.isSafeInteger(to)
        && from >= 0 && from < to && from < windowRange.to && to > windowRange.from;
    const ids = new Set();
    for (const block of ranges) {
        if (view === 'original' && overlaps(block.sourceFrom, block.sourceTo)
            || view === 'translated' && overlaps(block.translatedFrom, block.translatedTo)
            || view === 'compare' && (overlaps(block.comparisonSourceFrom, block.comparisonSourceTo)
                || overlaps(block.comparisonTranslationFrom, block.comparisonTranslationTo))) {
            ids.add(block.id);
        }
    }
    return [...ids];
}

export function viewportCandidates({ blocks, ranges, view, window, completed, failures, remainingVisibleIDs }) {
    const positions = view === 'original'
        ? blocks.map(({ id, from, to }) => ({ id, sourceFrom: from, sourceTo: to }))
        : ranges || [];
    const groups = new Map();
    for (const block of blocks) {
        if (!block.translatable) continue;
        const group = groups.get(block.continuesFrom) || [];
        group.push(block.id);
        groups.set(block.id, group);
    }
    const visible = new Set(blocksInView(positions, view, window.visible));
    const candidates = new Set(visible);
    // Bound each band before grouping or checking the cache. Neither a chain of
    // equations nor revisiting the same passage can widen the reading window.
    if (!remainingVisibleIDs) {
        const nearby = ids => ids.filter(id => !visible.has(id) && groups.has(id)).slice(0, 2);
        for (const id of nearby(blocksInView(positions, view, window.below))) candidates.add(id);
        for (const id of nearby(blocksInView(positions, view, window.above).reverse())) candidates.add(id);
    }
    const failed = new Set((failures || []).map(block => block.id));
    const remaining = remainingVisibleIDs && new Set(remainingVisibleIDs);
    const selected = new Set();
    const visited = new Set();
    for (const id of candidates) {
        const group = groups.get(id);
        if (!group || visited.has(group)) continue;
        visited.add(group);
        const needed = group.filter(member => !completed.has(member));
        if (needed.some(member => !candidates.has(member) || failed.has(member)
            || remaining && !remaining.has(member))) continue;
        if (selected.size + needed.length > MAX_DOCUMENT_TRANSLATION_BLOCKS) break;
        for (const member of needed) selected.add(member);
    }
    const visibleIDs = [...selected].filter(id => visible.has(id));
    return { visibleIDs, blockIDs: visibleIDs.length ? [...selected] : [] };
}
