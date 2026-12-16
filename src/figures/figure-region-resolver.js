import { FIGURE_LIMITS } from './figure-limits.js';
import { resolveDocumentFigures } from './figure-document.js';
import { isValidNormalizedSourceBBox } from '../core/markdown-source-map.js';
import {
    parseAcademicFigureCaption,
    parseLooseAcademicFigureCaption,
} from '../markdown/markdown-figures.js';

const FOREIGN_TYPES = new Set(['heading', 'title', 'table', 'equation', 'formula', 'code', 'reference']);

export function resolveFigureCandidates(input, { limits: overrides, budget: sharedBudget } = {}) {
    const limits = { ...FIGURE_LIMITS, ...overrides };
    const budget = sharedBudget || { remaining: limits.maxComparisons };
    const pageBlocks = new Map();
    const pageInfo = new Map(input.pages.map(page => [page.pageIndex, page]));
    for (const block of input.blocks) {
        if (!pageBlocks.has(block.pageIndex)) pageBlocks.set(block.pageIndex, []);
        pageBlocks.get(block.pageIndex).push(block);
    }
    const output = [];
    for (const [pageIndex, blocks] of [...pageBlocks].sort(([a], [b]) => a - b)) {
        blocks.sort((a, b) => a.sourceOrdinal - b.sourceOrdinal || a.id.localeCompare(b.id));
        const panels = blocks.filter(isPanel);
        if (!panels.length) continue;
        if (output.length >= limits.maxFigures) break;
        if (budget.remaining <= 0) {
            output.push(preservedCandidate(panels[0], pageIndex, 'resource-limit'));
            break;
        }
        const groups = groupPanels(blocks, panels, limits, budget);
        const nextPage = pageInfo.get(pageIndex + 1);
        const followingCaption = input.provider === 'mineru' && input.rangesExplicit === true
            && nextPage?.coordinateFrame === 'display-cropbox' && !nextPage.geometryReason
            ? inferFollowingPageCaption(groups, blocks, pageBlocks.get(pageIndex + 1) || [], limits, budget)
            : null;
        const pageCandidates = [];
        for (const group of groups) {
            if (pageCandidates.length >= limits.maxFiguresPerPage
                || output.length + pageCandidates.length >= limits.maxFigures - 1) {
                pageCandidates.push(preservedCandidate(group.panels[0], pageIndex, 'resource-limit'));
                break;
            }
            pageCandidates.push(resolveGroup(group, blocks, pageInfo.get(pageIndex), limits, budget,
                input.blocks, followingCaption));
        }
        output.push(...pageCandidates);
    }
    output.push(...resolveDocumentFigures(input, { limits, budget, existingCandidates: output }));
    const owners = new Map();
    for (const candidate of output) {
        for (const id of [...candidate.captionBlockIds, ...candidate.ownedTextBlockIds]) {
            const previous = owners.get(id);
            if (previous) {
                preserve(previous, 'ambiguous-membership');
                preserve(candidate, 'ambiguous-membership');
            }
            else owners.set(id, candidate);
        }
    }
    if (budget.remaining < 0) {
        for (const candidate of output) preserve(candidate, 'resource-limit');
    }
    return output;
}

function groupPanels(blocks, panels, limits, budget) {
    const byID = new Map(blocks.map(block => [block.id, block]));
    const explicit = new Map();
    const remaining = [];
    for (const panel of panels) {
        const parent = byID.get(panel.parentId);
        if (parent?.bboxKind === 'group' && ['image', 'chart'].includes(parent.type)) {
            if (!explicit.has(parent.id)) {
                explicit.set(parent.id, { panels: [], parents: [parent],
                    label: figureGroupLabel(blocks, parent.id) });
            }
            explicit.get(parent.id).panels.push(panel);
        }
        else remaining.push(panel);
    }
    const groups = mergeAdjacentExplicitGroups([...explicit.values()], blocks, limits, budget);
    if (!remaining.length) return absorbUnmeasuredPanels(groups, panels, budget);
    const captions = remaining.length > 1 ? printedFigureCaptions(blocks, budget) : [];
    const captionClaims = remaining.length > 1
        ? (captions ? panelCaptionClaims(remaining, captions, limits, budget) : null)
        : new Map();
    if (!captionClaims) {
        return [...groups, ...remaining.map(panel => ({ panels: [panel], exhausted: true }))];
    }
    const seen = new Set();
    for (const panel of remaining) {
        if (seen.has(panel.id)) continue;
        const members = [panel];
        seen.add(panel.id);
        for (let index = 0; index < members.length; index++) {
            for (const next of remaining) {
                if (seen.has(next.id)) continue;
                if (!consume(budget)) return [...groups, { panels: members, exhausted: true }];
                if (validBox(members[index].bbox) && validBox(next.bbox)
                    && adjacent(members[index].bbox, next.bbox, limits)
                    && !separateCaptionClaims(members[index], next, captionClaims)) {
                    seen.add(next.id);
                    members.push(next);
                }
            }
        }
        groups.push({ panels: members, parent: null });
    }
    return absorbUnmeasuredPanels(groups, panels, budget);
}

function panelCaptionClaims(panels, captions, limits, budget) {
    const claims = new Map();
    for (const panel of panels) {
        const labels = new Set();
        if (validBox(panel.bbox)) {
            for (const caption of captions) {
                if (!consume(budget)) return null;
                if (!captionNear(caption.bbox, panel.bbox, limits)) continue;
                const label = parseAcademicFigureCaption(caption.text)?.label
                    || parseLooseAcademicFigureCaption(caption.text)?.label;
                if (label) labels.add(label);
            }
        }
        claims.set(panel.id, labels);
    }
    return claims;
}

function separateCaptionClaims(first, second, claims) {
    return separateCaptionLabelSets(claims.get(first.id), claims.get(second.id));
}

function separateCaptionLabelSets(firstLabels, secondLabels) {
    if (!firstLabels?.size || !secondLabels?.size) return false;
    const firstSpecific = [...firstLabels].filter(label => ![...secondLabels]
        .some(other => sameFigureLabel(label, other)));
    const secondSpecific = [...secondLabels].filter(label => ![...firstLabels]
        .some(other => sameFigureLabel(label, other)));
    return firstSpecific.length > 0 && secondSpecific.length > 0;
}

function absorbUnmeasuredPanels(groups, panels, budget) {
    const unmeasured = panels.filter(panel => !validBox(panel.bbox));
    if (!unmeasured.length) return groups;
    for (const panel of unmeasured) {
        const own = groups.find(group => group.panels.includes(panel));
        if (!own || own.parents?.length) continue;
        if (!consume(budget)) return groups.map(group => ({ ...group, exhausted: true }));
        let best = null;
        for (const group of groups) {
            if (group === own) continue;
            if (!group.panels.some(member => validBox(member.bbox))) continue;
            const distance = Math.min(...group.panels.map(
                member => Math.abs(member.sourceOrdinal - panel.sourceOrdinal)
            ));
            if (!best || distance < best.distance) best = { group, distance };
        }
        if (!best) continue;
        own.panels = own.panels.filter(member => member !== panel);
        best.group.panels.push(panel);
    }
    return groups.filter(group => group.panels.length);
}

function mergeAdjacentExplicitGroups(groups, blocks, limits, budget) {
    if (groups.length < 2) return groups;
    // A printed legend closes the figure above it and opens the one below it.
    // MinerU leaves a row of panels unattached often enough that geometry
    // alone would absorb them into the figure whose caption they follow.
    const captions = printedFigureCaptions(blocks, budget);
    // An incomplete legend list cannot clear any band, so keep the groups
    // apart and let each one preserve instead of merging two figures.
    if (!captions) return groups.map(group => ({ ...group, exhausted: true }));
    const captionClaims = groupCaptionClaims(groups, captions, limits, budget);
    if (!captionClaims) return groups.map(group => ({ ...group, exhausted: true }));
    const merged = [];
    const used = new Set();
    for (const group of groups) {
        if (used.has(group)) continue;
        used.add(group);
        const members = [group];
        let label = group.label || null;
        let box = groupBox(group);
        let changed = true;
        while (changed && box) {
            changed = false;
            const candidates = explicitMergeCandidates(group, groups, used, box, captionClaims, limits);
            for (const other of candidates) {
                if (used.has(other)) continue;
                if (!consume(budget)) {
                    return [...merged, {
                        panels: members.flatMap(member => member.panels),
                        parents: members.flatMap(member => member.parents),
                        label,
                        exhausted: true,
                    }];
                }
                // Two groups that claim different "Fig. N" labels are separate
                // figures even when their panels are geometrically adjacent.
                if (label && other.label && !sameFigureLabel(label, other.label)) continue;
                const memberClaims = new Set(members.flatMap(member => [
                    ...(captionClaims.get(member) || []),
                ]));
                if (separateCaptionLabelSets(memberClaims, captionClaims.get(other))) continue;
                const otherBox = groupBox(other);
                if (!otherBox || !adjacent(box, otherBox, limits)) continue;
                // A repeated legend of the same figure (a split caption printed
                // on both halves) is part of that figure, not a boundary.
                const shared = Boolean(label && other.label && sameFigureLabel(label, other.label));
                if (!shared && captionSeparates(box, otherBox, captions, limits, budget)) continue;
                used.add(other);
                members.push(other);
                if (!label) label = other.label || null;
                box = groupBox({ panels: members.flatMap(member => member.panels) });
                changed = true;
            }
        }
        merged.push(members.length === 1 ? group : {
            panels: members.flatMap(member => member.panels),
            parents: members.flatMap(member => member.parents),
            label,
        });
    }
    return merged;
}

function groupCaptionClaims(groups, captions, limits, budget) {
    const claims = new Map();
    for (const group of groups) {
        const box = groupBox(group);
        const labels = new Set();
        if (box) {
            for (const caption of captions) {
                if (!consume(budget)) return null;
                if (!captionNear(caption.bbox, box, limits)) continue;
                const label = parseAcademicFigureCaption(caption.text)?.label
                    || parseLooseAcademicFigureCaption(caption.text)?.label;
                if (label) labels.add(label);
            }
        }
        claims.set(group, labels);
    }
    return claims;
}

function explicitMergeCandidates(group, groups, used, box, captionClaims, limits) {
    const candidates = groups.filter(other => other !== group && !used.has(other));
    const adjacentGroups = candidates.filter(other => {
        const otherBox = groupBox(other);
        return otherBox && adjacent(box, otherBox, limits);
    });
    const competingClaims = adjacentGroups.some((first, index) => adjacentGroups.slice(index + 1).some(second => (
        separateCaptionLabelSets(captionClaims.get(first), captionClaims.get(second))
    )));
    if (!competingClaims) return candidates;
    return candidates.sort((first, second) => horizontalProjectionShare(box, groupBox(second))
        - horizontalProjectionShare(box, groupBox(first)));
}

function horizontalProjectionShare(first, second) {
    return validBox(second) ? overlap(first[0], first[2], second[0], second[2]) : 0;
}

function figureGroupLabel(blocks, parentId) {
    for (const block of blocks) {
        if (block.parentId !== parentId || block.role !== 'caption') continue;
        const label = parseAcademicFigureCaption(block.text)?.label
            || parseLooseAcademicFigureCaption(block.text)?.label;
        if (label) return label;
    }
    return null;
}

// Every numbered figure legend printed on the page, whatever it is attached
// to. A legend that MinerU attached to one panel still separates the rows
// above and below it.
function printedFigureCaptions(blocks, budget) {
    const captions = [];
    for (const block of blocks) {
        if (!consume(budget)) return null;
        if (block.role !== 'caption' || !validBox(block.bbox)) continue;
        if (!parseAcademicFigureCaption(block.text) && !parseLooseAcademicFigureCaption(block.text)) continue;
        captions.push(block);
    }
    return captions;
}

// Whether a printed legend lies between two groups: one group ends above it
// and the other starts below it. Panels printed beside the legend, in its own
// band, are still the same figure.
function captionSeparates(upper, lower, captions, limits, budget) {
    const [top, bottom] = upper[1] <= lower[1] ? [upper, lower] : [lower, upper];
    if (top[3] > bottom[1]) return false;
    const band = [Math.min(top[0], bottom[0]), top[3],
        Math.max(top[2], bottom[2]), bottom[1]];
    for (const caption of captions) {
        // Every pair of groups scans the page legends, so each caption costs
        // one comparison. An unverified band never merges two figures.
        if (!consume(budget)) return true;
        if (caption.bbox[1] >= band[1] - limits.captionMinGap
            && caption.bbox[3] <= band[3] + limits.captionMinGap
            && overlap(caption.bbox[0], caption.bbox[2], band[0], band[2])
                >= limits.captionProjectionOverlap) return true;
    }
    return false;
}

function sameFigureLabel(left, right) {
    const normalize = value => String(value || '').toLowerCase().replace(/\s+/gu, ' ').trim();
    return normalize(left) === normalize(right);
}

function groupBox(group) {
    if (group.panels.some(panel => !validBox(panel.bbox))) return null;
    return union(group.panels.map(panel => panel.bbox));
}

function resolveGroup(group, blocks, page, limits, budget, allBlocks = blocks, followingCaption = null) {
    const { panels } = group;
    const parents = group.parents || (group.parent ? [group.parent] : []);
    const parent = parents[0] || null;
    const anchor = parent || panels[0];
    const candidate = {
        ...preservedCandidate(anchor, anchor.pageIndex, 'missing-geometry'),
        panelBlockIds: panels.map(block => block.id),
        evidence: [parents.length ? 'explicit-parent' : 'same-page-geometry'],
    };
    if (group.exhausted || panels.length > limits.maxPanels) return preserve(candidate, 'resource-limit');
    if (page?.geometryReason) return preserve(candidate, page.geometryReason);
    if (!page || page.coordinateFrame !== 'display-cropbox'
        || panels.some(panel => panel.bboxKind !== 'visual-body' || !validBox(panel.bbox))) {
        return candidate;
    }
    if (!Number.isSafeInteger(anchor.sourceOrdinal)
        || panels.some(panel => !Number.isSafeInteger(panel.sourceOrdinal))) {
        return preserve(candidate, 'ambiguous-membership');
    }
    const panelBox = union(panels.map(block => block.bbox));
    // Labels and internal text frequently sit a few units outside the tight
    // panel union; own them within a small padded band instead of treating
    // them as foreign content that forces the whole figure to preserve.
    const labelBox = padded(panelBox, limits.ownedTextPadding);
    // Figure-text children (for example a shared legend attached to one
    // panel) extend the figure band even when they sit above the panels.
    const bandBox = union([
        ...panels,
        ...blocks.filter(block => block.role === 'figure-text'
            && parents.some(parentBlock => block.parentId === parentBlock.id)
            && validBox(block.bbox)),
    ].map(block => block.bbox));
    for (const parentBlock of parents) {
        const parentPanels = panels.filter(panel => panel.parentId === parentBlock.id);
        if (!validBox(parentBlock.bbox)
            || !contains(parentBlock.bbox, union(parentPanels.map(panel => panel.bbox)))) {
            return preserve(candidate, 'ambiguous-membership');
        }
    }
    const explicitCaptions = [];
    const nearbyCaptions = [];
    for (const block of blocks) {
        if (!consume(budget)) return preserve(candidate, 'resource-limit');
        if (block.pdfFigure || block.role !== 'caption' && !isLooseFigureCaption(block.text)) continue;
        if (parents.some(parentBlock => block.parentId === parentBlock.id)) {
            explicitCaptions.push(block);
        }
        else if (validBox(block.bbox) && captionNear(block.bbox, panelBox, limits)) {
            nearbyCaptions.push(block);
        }
    }
    let captions;
    let mergedContinuation = false;
    if (explicitCaptions.length) {
        const labeled = explicitCaptions.filter(block => isFigureCaptionText(block.text));
        if (labeled.length === 1) {
            const parts = [
                ...explicitCaptions,
                ...captionContinuationText(blocks, parents, labeled[0], panelBox, limits),
            ].filter(block => block.id !== labeled[0].id
                && !looksLikeGapLabel(block.text, limits)
                && captionContinues(labeled[0], block, limits));
            const stacked = stackedCaptionContinuations(
                blocks, labeled[0], limits
            ).filter(block => !parts.includes(block));
            // Keep the labelled academic caption first: a side-column note can
            // start a few units higher and must not take over the label.
            captions = [labeled[0], ...orderCaptionParts([...parts, ...stacked])];
            mergedContinuation = parts.length + stacked.length > 0;
        }
        else if (labeled.length) {
            captions = labeled;
        }
        else {
            // MinerU sometimes records a panel label as the only explicit
            // caption while the real academic caption is a sibling block
            // further below the figure.
            const sibling = academicCaptionBelow(blocks, panels, panelBox, limits);
            captions = sibling ? [sibling] : explicitCaptions;
        }
    }
    else {
        const nearby = nearbyCaptions.filter(block => !hasForeignPanelClaim(block, panels, blocks, limits));
        const primary = nearby.find(block => isFigureCaptionText(block.text)) || nearby[0];
        const continuations = primary
            ? captionContinuationText(blocks, parents, primary, panelBox, limits)
            : [];
        const stacked = primary
            ? stackedCaptionContinuations(blocks, primary, limits)
                .filter(block => !continuations.includes(block))
            : [];
        if (continuations.length || stacked.length) {
            captions = [
                primary,
                ...orderCaptionParts(nearby.filter(block => block !== primary)),
                ...orderCaptionParts([...continuations, ...stacked]),
            ];
            mergedContinuation = true;
        }
        else {
            captions = nearby;
        }
    }
    if (followingCaption && !captions.some(block => isFigureCaptionText(block.text))) {
        captions = [followingCaption];
        mergedContinuation = false;
        candidate.evidence.push('following-page-caption');
    }
    if (captions.length > 1 && !mergedContinuation) {
        return preserve(candidate, 'ambiguous-caption');
    }
    if (!captions.length && !parents.length) {
        return preserve(candidate, 'ambiguous-caption');
    }
    if (captions.length === 1 && isNextPageCaptionPlaceholder(captions[0].text)) {
        // "See next page for caption." placeholders point at the real legend
        // printed on the following page; keep the placeholder as a consumed
        // member but never as the legend text or the caption box.
        const full = nextPageCaptionParts(allBlocks, captions[0], limits);
        if (full) captions = [...full, captions[0]];
    }
    const caption = captions[0];
    candidate.captionBlockIds = captions.map(part => part.id);
    const legendCaptions = captions.filter(part => !isNextPageCaptionPlaceholder(part.text));
    candidate.captionBBox = legendCaptions.length
        ? union(legendCaptions.map(part => part.bbox)) : null;
    candidate.label = parseAcademicFigureCaption(caption?.text)?.label
        || parseLooseAcademicFigureCaption(caption?.text)?.label || null;
    if (captions.some(part => !validBox(part.bbox))) return candidate;
    if (caption && caption.pageIndex === candidate.pageIndex
        && intersectionArea(panelBox, caption.bbox) > 0) {
        return preserve(candidate, 'caption-overlap');
    }
    const members = new Set(panels.map(block => block.id));
    for (const part of captions) members.add(part.id);
    for (const parentBlock of parents) members.add(parentBlock.id);
    const owned = [];
    // Legend rows and panel letters between the panels and a lower caption are
    // part of the figure area; owning them extends the PDF crop over content
    // MinerU failed to detect as an image (for example a second panel).
    const gapBlocks = figureGapBlocks(blocks, panels, caption, limits);
    const gapIDs = new Set(gapBlocks.map(block => block.id));
    for (const block of blocks) {
        if (!consume(budget)) return preserve(candidate, 'resource-limit');
        if (members.has(block.id) || block.bboxKind === 'group') continue;
        if (gapIDs.has(block.id)) {
            owned.push(block);
            members.add(block.id);
            continue;
        }
        const owner = parents.find(parentBlock => block.parentId === parentBlock.id);
        const explicitText = owner && block.role === 'figure-text';
        const explicitLabel = owner && block.role === 'caption' && block.id !== caption?.id
            && looksLikeGapLabel(block.text, limits);
        if ((explicitText || explicitLabel) && !validBox(block.bbox)) return candidate;
        if (!validBox(block.bbox)) {
            const ordinalMin = Math.min(...panels.map(panel => panel.sourceOrdinal), caption?.sourceOrdinal ?? Infinity);
            const ordinalMax = Math.max(...panels.map(panel => panel.sourceOrdinal), caption?.sourceOrdinal ?? -Infinity);
            if (block.text && block.sourceOrdinal >= ordinalMin && block.sourceOrdinal <= ordinalMax) return candidate;
            continue;
        }
        if (explicitText && !contains(panelBox, block.bbox)
            && intersectionArea(panelBox, block.bbox) === 0
            && !captionNear(block.bbox, panelBox, limits)) {
            return preserve(candidate, 'ambiguous-membership');
        }
        if (explicitLabel && !contains(labelBox, block.bbox)
            && !captionNear(block.bbox, owner.bbox, limits)) {
            continue;
        }
        if (block.role === 'body' || FOREIGN_TYPES.has(block.type) || isPanel(block)) {
            continue;
        }
        const inBandText = block.id !== caption?.id
            && !isFigureCaptionText(block.text)
            && isInBandAnnotationText(block, bandBox, captions, limits);
        if (block.role === 'caption' && !explicitLabel && !inBandText) {
            continue;
        }
        if (explicitText || explicitLabel || inBandText || containedPanelCaption(block, panelBox, limits)
            || (block.type === 'text' && (
            panels.some(panel => consume(budget)
                && intersectionArea(panel.bbox, block.bbox) / area(block.bbox) >= limits.interiorTextRatio)
            || (contains(labelBox, block.bbox) && looksLikeGapLabel(block.text, limits))
        ))) {
            owned.push(block);
            members.add(block.id);
        }
    }
    // MinerU can drop a panel image body while keeping its letter above the
    // detected panels. Own that letter and extend the crop over the otherwise
    // block-free band so the missing panel is still captured from the PDF.
    const missingPanel = missingPanelLabel(blocks, panels, parents, captions, panelBox, limits);
    if (missingPanel && !members.has(missingPanel.id)) {
        owned.push(missingPanel);
        members.add(missingPanel.id);
    }
    const visualBox = union([...panels, ...owned].map(block => block.bbox));
    let paddedBox = padded(visualBox, limits.padding);
    if (captions.some(part => part.pageIndex === candidate.pageIndex
        && intersectionArea(visualBox, part.bbox) > 0)) {
        return preserve(candidate, 'caption-overlap');
    }
    for (const block of blocks) {
        if (!consume(budget)) return preserve(candidate, 'resource-limit');
        if (members.has(block.id)) continue;
        if (block.bboxKind === 'group' || !validBox(block.bbox)) continue;
        if (intersectionArea(visualBox, block.bbox) > 0) {
            return preserve(candidate, block.role === 'caption' ? 'caption-overlap' : 'foreign-content-overlap');
        }
        if (intersectionArea(paddedBox, block.bbox) > 0) paddedBox = [...visualBox];
    }
    for (const block of [...panels, ...captions]) {
        if (!block.sourceRanges?.length || block.rangeEvidence === 'unresolved') {
            return preserve(candidate, 'ambiguous-source-range');
        }
    }
    const consumedOwned = owned.filter(block => block.sourceRanges?.length
        && block.rangeEvidence !== 'unresolved');
    // A caption can live inside a panel's image range when MinerU attached it
    // as the image description; nested ranges are unambiguous and the
    // transaction collapses them into one edit.
    const ranges = [...panels, ...consumedOwned, ...captions].flatMap(block => block.sourceRanges)
        .sort((left, right) => left.from - right.from || right.to - left.to);
    let outerRange = null;
    for (const range of ranges) {
        if (outerRange && range.from < outerRange.to) {
            if (range.from >= outerRange.from && range.to <= outerRange.to) continue;
            return preserve(candidate, 'ambiguous-source-range');
        }
        outerRange = range;
    }
    candidate.ownedTextBlockIds = consumedOwned.map(block => block.id);
    candidate.visualBBox = paddedBox;
    candidate.evidence.push('exact-source-ranges');
    if (caption) candidate.evidence.push('separate-caption');
    candidate.decision = 'compose';
    candidate.reason = null;
    return candidate;
}

function preservedCandidate(anchor, pageIndex, reason) {
    return {
        id: `fig-p${pageIndex}-b${anchor.sourceOrdinal ?? 0}`,
        pageIndex, label: null, captionBlockIds: [], panelBlockIds: [anchor.id],
        ownedTextBlockIds: [], visualBBox: null, captionBBox: null, evidence: [],
        decision: 'preserve', reason,
    };
}

function preserve(candidate, reason) {
    candidate.decision = 'preserve';
    candidate.reason = reason;
    return candidate;
}

function isPanel(block) {
    return !block.pdfFigure && block.bboxKind !== 'group' && (block.role === 'panel'
        || ['image', 'chart'].includes(block.type));
}

function validBox(box) {
    return isValidNormalizedSourceBBox(box) && box[2] > box[0] && box[3] > box[1];
}

function adjacent(a, b, limits) {
    const verticalGap = Math.max(0, Math.max(a[1], b[1]) - Math.min(a[3], b[3]));
    const horizontalGap = Math.max(0, Math.max(a[0], b[0]) - Math.min(a[2], b[2]));
    // A row of panels is separated horizontally. Budget that gap from the row
    // height, not from the narrower panel, or the last panel falls off.
    if (overlap(a[1], a[3], b[1], b[3]) >= limits.panelProjectionOverlap
        && horizontalGap <= panelGapBudget(Math.min(a[3] - a[1], b[3] - b[1]), limits)) {
        return true;
    }
    // A short legend under a panel shares the panel's width. Budget the
    // vertical gap from that width so the legend's own height cannot reject it.
    return overlap(a[0], a[2], b[0], b[2]) >= limits.panelProjectionOverlap
        && verticalGap <= panelGapBudget(Math.min(a[2] - a[0], b[2] - b[0]), limits);
}

function panelGapBudget(span, limits) {
    return Math.min(limits.panelMaxGap, Math.max(limits.panelMinGap,
        limits.panelGapFactor * span));
}

export function captionNear(caption, box, limits) {
    const gap = caption[1] >= box[3] ? caption[1] - box[3] : box[1] - caption[3];
    return gap >= 0 && gap <= Math.min(limits.captionMaxGap,
        Math.max(limits.captionMinGap, limits.captionGapFactor * (box[3] - box[1])))
        && overlap(caption[0], caption[2], box[0], box[2]) >= limits.captionProjectionOverlap;
}

const GAP_PROSE_END_PATTERN = /[.!?。！？](?:["'’”)\]]|\s|$)/u;
// A line that is nothing but a web address (with or without scheme), for
// example "www.example.com" or "github.com/org/repo".
const LINK_ROW_PATTERN = /^(?:(?:https?:\/\/|www\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?)$/iu;
const MAX_FIGURE_GAP_CODE_POINTS = 2_000;

function figureGapBlocks(blocks, panels, caption, limits) {
    if (!caption || caption.pageIndex !== panels[0].pageIndex || !validBox(caption.bbox)) return [];
    const panelBox = union(panels.map(panel => panel.bbox));
    const gap = [];
    let codePoints = 0;
    for (const block of blocks) {
        if (block.id === caption.id) continue;
        if (block.pageIndex !== panels[0].pageIndex || !validBox(block.bbox)) continue;
        if (block.bbox[3] > caption.bbox[1] || block.bbox[1] < panelBox[3]) continue;
        if (overlap(block.bbox[0], block.bbox[2], panelBox[0], panelBox[2])
            < limits.captionProjectionOverlap) continue;
        if (block.role !== undefined && block.role !== 'unknown') continue;
        if (block.type !== 'text' && block.type !== 'caption') continue;
        if (!block.sourceRanges?.length || block.rangeEvidence === 'unresolved') return [];
        const text = String(block.text || '');
        if (!text.trim() || GAP_PROSE_END_PATTERN.test(text)) return [];
        codePoints += [...text].length;
        if (codePoints > MAX_FIGURE_GAP_CODE_POINTS) return [];
        gap.push(block);
    }
    return gap;
}

// A sibling academic caption below the panel union can replace panel labels
// that MinerU attached as explicit captions. Only resolved blocks qualify so a
// missing Markdown range cannot turn a composed figure into a preserved one.
function academicCaptionBelow(blocks, panels, panelBox, limits) {
    const ordinalMin = Math.max(...panels.map(panel => panel.sourceOrdinal));
    const candidates = blocks.filter(block => (
        block.role === 'caption'
        && isFigureCaptionText(block.text)
        && block.sourceRanges?.length
        && validBox(block.bbox)
        && block.sourceOrdinal > ordinalMin
        && block.bbox[1] >= panelBox[3]
        && overlap(block.bbox[0], block.bbox[2], panelBox[0], panelBox[2])
            >= limits.captionProjectionOverlap
    ));
    return candidates.length === 1 ? candidates[0] : null;
}

function hasForeignPanelClaim(caption, panels, blocks, limits) {
    return blocks.some(block => isPanel(block) && !panels.includes(block)
        && block.pageIndex === caption.pageIndex && validBox(block.bbox)
        && captionNear(caption.bbox, block.bbox, limits));
}

export function isLooseFigureCaption(text) {
    return Boolean(parseLooseAcademicFigureCaption(text));
}

function isFigureCaptionText(text) {
    return Boolean(parseAcademicFigureCaption(text)) || isLooseFigureCaption(text);
}

function captionContinues(primary, block, limits) {
    if (primary.pageIndex !== block.pageIndex || !validBox(primary.bbox) || !validBox(block.bbox)) return false;
    if (overlap(primary.bbox[1], primary.bbox[3], block.bbox[1], block.bbox[3])
        < limits.captionProjectionOverlap) return false;
    const gap = Math.max(0, Math.max(primary.bbox[0], block.bbox[0])
        - Math.min(primary.bbox[2], block.bbox[2]));
    const span = Math.max(primary.bbox[2] - primary.bbox[0], block.bbox[2] - block.bbox[0]);
    return gap <= Math.max(limits.captionMinGap, limits.captionGapFactor * span);
}

function orderCaptionParts(parts) {
    return parts.slice().sort((left, right) => (
        left.bbox[1] - right.bbox[1]
        || left.bbox[0] - right.bbox[0]
        || left.sourceOrdinal - right.sourceOrdinal));
}

// A note in the band below the panels can continue the caption in a second
// column even when MinerU records it as figure text.
// The sentence under "Figure N. Title" is still the caption. It sits a
// couple of units below the title line; the article paragraph after it
// leaves a much larger gap.
const STACKED_CAPTION_MAX_GAP = 8;
const MAX_STACKED_CAPTION_PARTS = 4;
// A list item or a numbered subsection under a caption starts article text,
// and so does a new capitalized sentence after a caption that already ended.
const NEW_PARAGRAPH_START = /^(?:[-–•●▪◦‣*]\s|\(?\d{1,3}[.)]\s|[IVXLC]{1,6}\.\s)/u;
const SENTENCE_END = /[.!?。！？]["'”’)\]]*$/u;

function stackedCaptionContinuations(blocks, caption, limits) {
    if (!validBox(caption.bbox)) return [];
    const parts = [];
    const taken = new Set([caption.id]);
    let bottom = caption.bbox[3];
    let left = caption.bbox[0];
    let right = caption.bbox[2];
    while (parts.length < MAX_STACKED_CAPTION_PARTS) {
        let next = null;
        let nextGap = Infinity;
        const previous = parts.at(-1) || caption;
        for (const block of blocks) {
            if (!stackedCaptionBlock(block, caption, bottom, left, right, taken, limits, previous)) {
                continue;
            }
            const gap = block.bbox[1] - bottom;
            if (!next || gap < nextGap
                || (gap === nextGap && block.sourceOrdinal < next.sourceOrdinal)) {
                next = block;
                nextGap = gap;
            }
        }
        if (!next) break;
        parts.push(next);
        taken.add(next.id);
        bottom = Math.max(bottom, next.bbox[3]);
        left = Math.min(left, next.bbox[0]);
        right = Math.max(right, next.bbox[2]);
    }
    return parts;
}

function stackedCaptionBlock(block, caption, bottom, left, right, taken, limits, previous = caption) {
    if (taken.has(block.id) || block.pageIndex !== caption.pageIndex) return false;
    if (!validBox(block.bbox) || block.bboxKind === 'group' || isPanel(block)) return false;
    if (!block.sourceRanges?.length || block.rangeEvidence === 'unresolved') return false;
    if (['heading', 'table', 'equation', 'formula', 'code', 'reference'].includes(block.type)) {
        return false;
    }
    const text = String(block.text || '').trim();
    if (!text || isFigureCaptionText(text) || NEW_PARAGRAPH_START.test(text)) return false;
    if (SENTENCE_END.test(String(previous.text || '').trim()) && /^\p{Lu}/u.test(text)) return false;
    const gap = block.bbox[1] - bottom;
    if (gap < -1 || gap > STACKED_CAPTION_MAX_GAP) return false;
    return overlap(block.bbox[0], block.bbox[2], left, right)
        >= limits.captionProjectionOverlap;
}

function captionContinuationText(blocks, parents, caption, panelBox, limits) {
    return blocks.filter(block => (
        block.role === 'figure-text'
        && parents.some(parentBlock => block.parentId === parentBlock.id)
        && validBox(block.bbox)
        && block.bbox[1] >= panelBox[3]
        && !isFigureCaptionText(block.text)
        && captionContinues(caption, block, limits)
    ));
}

const SINGLE_PANEL_LETTER = /^\(?([a-z])\)?[.]?$/iu;
const CAPTION_PANEL_REFERENCES = /\(([a-z](?:\s*(?:,\s*(?:and\s+)?|and\s+|to\s+|[-–—]\s*)[a-z])*)\)/giu;
const CAPTION_PANEL_RANGE = /([a-z])\s*(?:to|[-–—])\s*([a-z])/giu;

// Without an explicit cross-page pointer, only a figure-only page and matching
// panel letters establish ownership. Ordinary article pages keep their floats.
function inferFollowingPageCaption(groups, blocks, nextBlocks, limits, budget) {
    if (groups.length !== 1 || !nextBlocks.length) return null;
    const group = groups[0];
    if (group.exhausted || group.panels.length < 3 || group.panels.length > limits.maxPanels) return null;
    const box = groupBox(group);
    if (!box || box[1] > 150 || box[3] < 850 || box[3] - box[1] < 700
        || box[2] - box[0] < 500) return null;
    const panelIDs = new Set(group.panels.map(panel => panel.id));
    const band = padded(box, limits.captionMinGap);
    const letters = new Set();
    for (const block of blocks) {
        if (!consume(budget)) return null;
        if (block.bboxKind === 'group' || panelIDs.has(block.id)) continue;
        if (block.role === 'body' || FOREIGN_TYPES.has(block.type) || isPanel(block)) return null;
        const text = String(block.text || '').trim();
        if (!text) continue;
        if (!validBox(block.bbox) || !contains(band, block.bbox) || isFigureCaptionText(text)) return null;
        const letter = SINGLE_PANEL_LETTER.exec(text)?.[1].toLowerCase();
        if (letter) {
            if (letters.has(letter)) return null;
            letters.add(letter);
        }
        else if (!['caption', 'figure-text'].includes(block.role)
            || [...text].length > limits.ownedCaptionTextCodePoints
            || text.split(/\r?\n/u).length > limits.maxGapTextLines
            || GAP_PROSE_END_PATTERN.test(text)) return null;
    }
    if (letters.size < 3 || !letters.has('a')) return null;
    const leads = [];
    for (const block of nextBlocks) {
        if (!consume(budget)) return null;
        // A distant image can own a top-of-page caption too. Without an
        // explicit pointer, proximity cannot settle which page owns it.
        if (isPanel(block) || (block.bboxKind === 'group'
            && ['image', 'chart'].includes(block.type))) return null;
        if (block.bboxKind === 'group') continue;
        if (block.text && !validBox(block.bbox)) return null;
        if (isFigureCaptionText(block.text) && block.bbox?.[1] <= 150) leads.push(block);
    }
    if (leads.length !== 1) return null;
    const lead = leads[0];
    if (lead.parentId || lead.role === 'body' || FOREIGN_TYPES.has(lead.type)
        || !lead.sourceRanges?.length || lead.rangeEvidence === 'unresolved'
        || lead.text.length > limits.maxCaptionLength) return null;
    const references = captionPanelLetters(lead.text);
    if ([...letters].some(letter => !references.has(letter))) return null;
    for (const block of nextBlocks) {
        if (!consume(budget)) return null;
        if (block === lead || block.bboxKind === 'group' || !validBox(block.bbox)) continue;
        if (block.bbox[1] < lead.bbox[1] || intersectionArea(block.bbox, lead.bbox) > 0) return null;
    }
    return lead;
}

function captionPanelLetters(text) {
    const letters = new Set();
    for (const match of String(text || '').matchAll(CAPTION_PANEL_REFERENCES)) {
        const value = match[1].toLowerCase();
        for (const letter of value.replace(/and|to/gu, '').match(/[a-z]/gu) || []) letters.add(letter);
        for (const range of value.matchAll(CAPTION_PANEL_RANGE)) {
            const first = range[1].charCodeAt(0);
            const last = range[2].charCodeAt(0);
            for (let code = first; code <= last; code++) letters.add(String.fromCharCode(code));
        }
    }
    return letters;
}

const NEXT_PAGE_CAPTION_PATTERN = /see (?:the )?next page/iu;

export function isNextPageCaptionPlaceholder(text) {
    return NEXT_PAGE_CAPTION_PATTERN.test(String(text || ''));
}

function nextPageCaptionParts(blocks, placeholder, limits) {
    const label = parseAcademicFigureCaption(placeholder?.text)?.label
        || parseLooseAcademicFigureCaption(placeholder?.text)?.label || null;
    if (!label || !validBox(placeholder.bbox)) return null;
    const pageIndex = placeholder.pageIndex + 1;
    const normalized = label.trim().toLowerCase();
    const lead = blocks.find(block => (
        block.pageIndex === pageIndex
        && validBox(block.bbox)
        && block.sourceRanges?.length
        && String(block.text || '').trim().toLowerCase().startsWith(normalized)
    ));
    if (!lead) return null;
    const continuations = blocks.filter(block => (
        block.pageIndex === pageIndex
        && block.id !== lead.id
        && validBox(block.bbox)
        && block.sourceRanges?.length
        && !isFigureCaptionText(block.text)
        && captionContinues(lead, block, limits)
    ));
    return [lead, ...orderCaptionParts(continuations)];
}

function missingPanelLabel(blocks, panels, parents, captions, panelBox, limits) {
    const span = padded(panelBox, limits.ownedTextPadding);
    const pageIndex = panels[0].pageIndex;
    const label = blocks.find(block => (
        block.pageIndex === pageIndex
        && block.role === 'caption'
        && block.id !== captions[0]?.id
        && looksLikeGapLabel(block.text, limits)
        && parents.some(parent => block.parentId === parent.id)
        && validBox(block.bbox)
        && block.bbox[3] <= panelBox[1]
        && overlap(block.bbox[0], block.bbox[2], span[0], span[2]) > 0
    ));
    if (!label) return null;
    const members = new Set([...panels, ...parents, ...captions].map(block => block.id));
    const blocked = blocks.some(block => (
        block.pageIndex === pageIndex
        && block.id !== label.id
        && !members.has(block.id)
        && block.bboxKind !== 'group'
        && !looksLikePanelMarker(block.text, limits)
        && validBox(block.bbox)
        && block.bbox[1] < panelBox[1] && block.bbox[3] > label.bbox[3]
        && overlap(block.bbox[0], block.bbox[2], span[0], span[2]) > 0
    ));
    return blocked ? null : label;
}

// Panel markers such as "A", "Bi" or "iii" are figure furniture and do not
// prove that content fills the band above the detected panels.
function looksLikePanelMarker(text, limits) {
    const value = String(text || '').trim();
    return looksLikeGapLabel(value, limits) || /^[A-Za-z]{1,4}\d?$/u.test(value);
}

function isInBandAnnotationText(block, panelBox, captions, limits) {
    const value = String(block.text || '').trim();
    // Panel sub-captions legitimately run longer than axis annotations and
    // still belong to the figure image.
    const codePointLimit = block.role === 'caption'
        ? Math.max(limits.ownedTextCodePoints, limits.ownedCaptionTextCodePoints)
        : limits.ownedTextCodePoints;
    if (!value || [...value].length > codePointLimit) return false;
    if (value.split(/\r?\n/u).length > limits.maxGapTextLines) return false;
    // A lone source-URL row MinerU attached to a chart above the panel band is
    // page text (a hyperlink line), not figure content.
    if (block.role === 'caption' && block.bbox[3] <= panelBox[1]
        && LINK_ROW_PATTERN.test(value)) return false;
    // Panel sub-captions such as "(c) Routing and failure isolation." sit a
    // few units below their panel, beyond the generic in-band tolerance.
    const padding = block.role === 'caption'
        ? Math.max(limits.ownedTextPadding, limits.captionMinGap)
        : limits.ownedTextPadding;
    if (!contains(padded(panelBox, padding), block.bbox)) return false;
    return captions.every(part => part.pageIndex !== block.pageIndex || !validBox(part.bbox)
        || intersectionArea(part.bbox, block.bbox) === 0);
}

function containedPanelCaption(block, panelBox, limits) {
    if (block.type !== 'text') return false;
    if (block.role !== 'unknown' && block.role !== undefined) return false;
    if (!validBox(block.bbox) || !contains(panelBox, block.bbox)) return false;
    const value = String(block.text || '').trim();
    if (!value || GAP_PROSE_END_PATTERN.test(value)) return false;
    if (value.split(/\r?\n/u).length > limits.maxGapTextLines) return false;
    return [...value].length <= limits.ownedCaptionTextCodePoints;
}

export function looksLikeGapLabel(text, limits) {
    const value = String(text || '').trim();
    if (!value || [...value].length > limits.maxGapTextCodePoints
        || value.split(/\r?\n/u).length > limits.maxGapTextLines) return false;
    return /^\(?[a-z]\)?[.]?$/iu.test(value)
        || /^[\d\s.,+%()eE\-]+$/u.test(value)
        || /^(?:control|treatment|baseline|train(?:ing)?|test|validation|accuracy|loss|time|days?|seconds?|epochs?|probability|precision|recall|mean|median|count|frequency|value|intensity)(?:\s*\([^)]{1,60}\))?$/iu.test(value);
}

function overlap(a0, a1, b0, b1) {
    return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0)) / Math.min(a1 - a0, b1 - b0);
}

function contains(a, b) {
    return a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
}

function area(box) { return (box[2] - box[0]) * (box[3] - box[1]); }

function intersectionArea(a, b) {
    return Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]))
        * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
}

function union(boxes) {
    return boxes.reduce((result, box) => [Math.min(result[0], box[0]),
        Math.min(result[1], box[1]), Math.max(result[2], box[2]), Math.max(result[3], box[3])],
    [1000, 1000, 0, 0]);
}

function padded(box, padding) {
    return [Math.max(0, box[0] - padding), Math.max(0, box[1] - padding),
        Math.min(1000, box[2] + padding), Math.min(1000, box[3] + padding)];
}

function consume(budget) { return --budget.remaining >= 0; }
