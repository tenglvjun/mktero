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
        || scope.type !== 'section') throw invalidScope();
    const { from, to } = scope;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)
        || from < 0 || from >= to || to > markdown.length) throw invalidScope();
}

export function scopedBlockIDs(blocks, scope, documentKey, markdown) {
    validateTranslationScope(scope, documentKey, markdown);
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
