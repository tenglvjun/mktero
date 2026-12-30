import test from 'node:test';
import assert from 'node:assert/strict';
import {
    normalizedBBoxToCanvasRect,
    paddedNormalizedBBox,
    createSourceComparisonIndex,
    selectSourcePeek,
    sourceReadingFraction,
    sourcePeekKey,
} from '../src/core/source-peek.js';

function entry(from, to, locations) {
    return {
        type: 'text',
        markdownFrom: from,
        markdownTo: to,
        locations,
    };
}

function location(pageIndex, bbox = [100, 200, 800, 360]) {
    return { pageIndex, bbox };
}

test('selects the covering source-map entry for the reading offset', () => {
    const peek = selectSourcePeek([
        entry(0, 20, [location(0, [10, 10, 900, 80])]),
        entry(20, 80, [location(1, [120, 200, 780, 340])]),
        entry(80, 120, [location(2)]),
    ], 44, 120);

    assert.deepEqual(peek, {
        pageIndex: 1,
        bbox: [120, 200, 780, 340],
        markdownFrom: 20,
        markdownTo: 80,
    });
});

test('uses the tightest covering entry when ranges nest', () => {
    const peek = selectSourcePeek([
        entry(0, 100, [location(0, [10, 10, 900, 900])]),
        entry(20, 50, [location(0, [100, 200, 700, 300])]),
    ], 30, 100);

    assert.deepEqual(peek.bbox, [100, 200, 700, 300]);
    assert.equal(peek.markdownFrom, 20);
});

test('falls back to the nearest previous mapped block', () => {
    const peek = selectSourcePeek([
        entry(0, 20, [location(0)]),
        entry(40, 80, [location(3, [50, 60, 400, 120])]),
    ], 30, 80);

    assert.equal(peek.pageIndex, 0);
    assert.deepEqual(peek.bbox, [100, 200, 800, 360]);
});

test('unions same-page boxes and ignores later pages in the same entry', () => {
    const peek = selectSourcePeek([
        entry(0, 40, [
            location(2, [100, 200, 400, 300]),
            location(2, [120, 280, 500, 420]),
            location(3, [10, 10, 900, 900]),
        ]),
    ], 12, 40);

    assert.deepEqual(peek, {
        pageIndex: 2,
        bbox: [100, 200, 500, 420],
        markdownFrom: 0,
        markdownTo: 40,
    });
});

test('returns null without a usable mapping', () => {
    assert.equal(selectSourcePeek([], 0, 10), null);
    assert.equal(selectSourcePeek(null, 0, 10), null);
    assert.equal(selectSourcePeek([
        entry(10, 20, [location(0)]),
    ], 0, 20), null);
    assert.equal(selectSourcePeek([
        entry(0, 10, [{ pageIndex: 0, bbox: [0, 0, 0, 0] }]),
    ], 4, 10), null);
});

test('looks up the tightest matching fragment or the preceding mapped passage', () => {
    const index = createSourceComparisonIndex([
        entry(10, 60, [location(0)]),
        entry(20, 40, [location(1)]),
        entry(70, 90, [location(2)]),
        entry(91, 94, [location(Number.MAX_SAFE_INTEGER)]),
    ], 100);
    assert.equal(index.pageCount, 3);
    assert.equal(index.atOffset(8), null);
    assert.equal(index.atOffset(30).region.pageIndex, 1);
    assert.equal(index.atOffset(30).progress, 0.5);
    assert.equal(index.atOffset(55).region.pageIndex, 0);
    assert.equal(index.atOffset(65).progress, 1);
    assert.equal(index.atOffset(101), null);
    assert.equal(index.atPage(3, 100), null);
});

test('keeps the selected column through gaps and maps back to the original bilingual passage', () => {
    const left = location(0, [100, 100, 400, 500]);
    const right = location(0, [500, 100, 900, 290]);
    const below = location(0, [500, 310, 900, 510]);
    const index = createSourceComparisonIndex([
        entry(0, 40, [left]),
        entry(40, 60, [right]),
        entry(60, 80, [below]),
        entry(90, 110, [right]),
    ]);
    assert.equal(index.pages.get(0).length, 3);
    const current = index.atOffset(100).region;
    assert.equal(current.from, 40);
    assert.equal(index.atPage(0, 300, current).region, current);
    assert.equal(index.atPage(0, 410, current).offset, 70);
    assert.equal(index.atPage(0, 75).offset, 0);
});

test('spreads translated scrolling across pages while keeping the full block as the click target', () => {
    const index = createSourceComparisonIndex([
        entry(10, 110, [location(1), location(2), location(2)]),
    ]);
    const second = index.atOffset(85);
    assert.equal(second.region.pageIndex, 2);
    assert.equal(second.progress, 0.5);
    assert.equal(index.atPage(2, 280).offset, 85);
    assert.equal(second.region.from, 10);
    assert.equal(second.region.to, 110);
});

test('the shared reading line reaches both ends even in a short scroller', () => {
    const line = (scrollTop, scrollHeight = 3000) => sourceReadingFraction({
        scrollTop, scrollHeight, clientHeight: 600,
    });
    assert.equal(line(0), 0);
    assert.equal(line(1000), 0.25);
    assert.equal(line(2400), 1);
    assert.equal(line(100, 800), 0.5);
    assert.equal(line(200, 800), 1);
});

test('maps each distinct box on a page to its fragment or block in reading order', () => {
    const heading = location(0, [200, 40, 800, 90]);
    const first = location(0, [100, 100, 450, 800]);
    const second = location(0, [550, 100, 900, 800]);
    const following = location(1, first.bbox);
    const sourceMap = [
        entry(0, 7, [heading]),
        {
            ...entry(9, 80, [first, second, following]),
            locationRanges: [
                { markdownFrom: 9, markdownTo: 31, location: first },
                { markdownFrom: 32, markdownTo: 55, location: second },
                { markdownFrom: 56, markdownTo: 80, location: following },
            ],
        },
        entry(82, 95, [first, second]),
        entry(96, 110, [location(0)]),
        entry(96, 99, [location(0, [0, 0, 0, 1])]),
    ];
    const index = createSourceComparisonIndex(sourceMap, 100);
    assert.deepEqual(index.pages.get(0), [
        { ...heading, from: 0, to: 7 },
        { ...first, from: 9, to: 31 },
        { ...second, from: 32, to: 55 },
    ]);
    assert.deepEqual(index.pages.get(1), [
        { ...following, from: 56, to: 80 },
    ]);
    assert.equal(index.atOffset(68).region.pageIndex, 1);
    assert.equal(index.atPage(1, 450).offset, 68);
});

test('builds a stable peek key and padded canvas crop', () => {
    const peek = {
        pageIndex: 4,
        bbox: [100, 200, 300, 400],
    };
    assert.equal(sourcePeekKey(peek), '4');
    assert.equal(sourcePeekKey(null), '');
    assert.deepEqual(
        paddedNormalizedBBox([100, 200, 300, 400], 0.1),
        [80, 180, 320, 420]
    );
    assert.deepEqual(
        normalizedBBoxToCanvasRect([250, 250, 750, 750], 200, 400),
        { x: 50, y: 100, width: 100, height: 200 }
    );
});
