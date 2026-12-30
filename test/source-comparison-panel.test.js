import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createSourceComparisonPanel } from '../src/ui/source-comparison-panel.js';

function entry(from, to, locations) {
    return {
        type: 'text',
        markdownFrom: from,
        markdownTo: to,
        locations: locations.map(({ pageIndex, bbox }) => ({
            pageIndex,
            bbox,
        })),
    };
}

function location(pageIndex, bbox = [100, 100, 400, 300]) {
    return { pageIndex, bbox };
}

function createPanel({ renderPage, revealMarkdown, followMarkdown } = {}) {
    const { document } = parseHTML('<html><body></body></html>');
    const panel = createSourceComparisonPanel({
        document,
        translate: (key, { page, index, total } = {}) => key === 'viewer.sourcePeekPage'
            ? `Page ${page}`
            : [key, page, index, total].filter(Boolean).join(' '),
        renderPage: renderPage || (async location => ({
            dataURL: `data:image/jpeg;base64,page-${location.pageIndex}`,
            pageIndex: location.pageIndex,
        })),
        revealMarkdown: revealMarkdown || (() => {}),
        followMarkdown,
    });
    document.body.appendChild(panel.element);
    const viewport = panel.element.querySelector('.markdown-source-comparison-viewport');
    const shells = () => [...viewport.querySelectorAll('.markdown-source-comparison-page-shell')];
    function layout() {
        const pages = shells();
        Object.defineProperties(viewport, {
            clientHeight: { value: 400 },
            scrollHeight: { value: pages.length * 1000 },
            scrollTop: { value: 0, writable: true },
        });
        pages.forEach((page, i) => {
            Object.defineProperties(page, {
                offsetTop: { value: i * 1000 },
                offsetHeight: { value: 1000 },
            });
        });
    }
    async function scroll(top) {
        viewport.scrollTop = top;
        viewport.dispatchEvent(new document.defaultView.Event('scroll'));
        await new Promise(resolve => setImmediate(resolve));
    }
    return { document, panel, viewport, shells, layout, scroll };
}

test('opens with a high-resolution matched page and highlights each mapped region', async () => {
    const calls = [];
    const { panel } = createPanel({
        renderPage: async (source, options) => {
            calls.push({ source, options });
            return {
                dataURL: `data:image/jpeg;base64,page-${source.pageIndex}`,
                pageIndex: source.pageIndex,
            };
        },
    });
    const sourceMap = [entry(0, 40, [
        location(2, [100, 120, 300, 240]),
        location(2, [500, 300, 800, 500]),
    ])];

    assert.equal(panel.element.hidden, true);
    await panel.update(sourceMap, 12, 40);
    await panel.setOpen(true);

    assert.equal(panel.element.hidden, false);
    assert.equal(panel.element.querySelector('.markdown-source-comparison-header'), null);
    assert.equal(panel.element.querySelector('.markdown-source-comparison-image').getAttribute('src'), 'data:image/jpeg;base64,page-2');
    assert.equal(panel.element.querySelectorAll('.markdown-source-comparison-region').length, 2);
    assert.ok(calls[0].options.maxWidth > 160);
    assert.ok(calls[0].options.maxHeight > 220);
    assert.equal(panel.element.querySelector('.markdown-source-comparison-page-controls'), null);
    assert.equal(panel.element.querySelector('[data-page-index="2"]').getAttribute('aria-label'), 'Page 3');
});

test('switches source pages and jumps to the clicked fragment or neighbor in Markdown', async () => {
    const jumps = [];
    const { panel, layout, scroll, shells } = createPanel({
        revealMarkdown: range => jumps.push(range),
    });
    const first = location(2);
    const continuation = location(4, [200, 300, 800, 600]);
    await panel.update([{
        ...entry(0, 40, [first, continuation]),
        locationRanges: [
            { markdownFrom: 0, markdownTo: 18, location: first },
            { markdownFrom: 19, markdownTo: 40, location: continuation },
        ],
    }, entry(42, 60, [location(4, [200, 650, 800, 900])])], 12, 60);
    await panel.setOpen(true);

    layout();
    await scroll(4250);
    const boxes = shells()[4].querySelectorAll('.markdown-source-comparison-region');
    assert.equal(boxes.length, 2);
    boxes[0].click();
    boxes[1].click();
    assert.deepEqual(jumps, [{ from: 19, to: 40 }, { from: 42, to: 60 }]);
});

test('scrolls continuously through unmapped and trailing pages, retaining only nearby images', async () => {
    const calls = [];
    const followed = [];
    const { panel, shells, layout, scroll, viewport } = createPanel({
        renderPage: async ({ pageIndex }) => {
            calls.push(pageIndex);
            return { pageIndex, pageCount: 100, width: 600, height: 800, dataURL: 'data:image/jpeg;base64,aQ==' };
        },
        followMarkdown: offset => followed.push(offset),
    });
    const map = [entry(0, 40, [location(0)]), entry(42, 82, [location(2)])];
    await panel.update(map, 0, 82);
    await panel.setOpen(true);
    assert.equal(shells().length, 100);
    layout();
    await scroll(1100);
    assert.ok(shells()[1].querySelector('img'));
    assert.deepEqual(followed, []);
    await scroll(2100);
    assert.deepEqual(followed, [62]);
    await scroll(99600);
    assert.ok(shells()[99].querySelector('img'));
    assert.equal(shells()[0].querySelector('img'), null);
    assert.equal(viewport.querySelectorAll('img').length, 2);
    assert.ok(calls.length < 10);
    assert.deepEqual(followed, [62]);
    await panel.setOpen(false);
    assert.equal(shells().length, 0);
});

test('tracks progress in both directions across a joined paragraph without scroll feedback', async () => {
    const first = location(0);
    const last = location(2, [100, 300, 800, 700]);
    const map = [{
        ...entry(0, 100, [first, last]),
        locationRanges: [
            { markdownFrom: 0, markdownTo: 40, location: first },
            { markdownFrom: 40, markdownTo: 100, location: last },
        ],
    }];
    const passive = [];
    const clicks = [];
    const { panel, layout, viewport, scroll, shells } = createPanel({
        followMarkdown: (offset, anchor) => {
            passive.push({ offset, anchor });
            panel.update(map, offset, 100);
        },
        revealMarkdown: range => {
            clicks.push(range);
            panel.update(map, range.from, 100);
        },
    });
    await panel.update(map, 0, 100);
    await panel.setOpen(true);
    layout();
    await panel.update(map, 55, 100);
    assert.equal(viewport.scrollTop, 2300);
    await scroll(2300);
    assert.deepEqual(passive, []);
    await scroll(2400);
    assert.equal(passive.at(-1).offset, 85);
    assert.equal(viewport.scrollTop, 2400);
    assert.deepEqual(clicks, []);
    await scroll(2350);
    assert.equal(passive.at(-1).offset, 70);
    assert.equal(passive[0].anchor.signal.aborted, true);
    shells()[2].querySelector('button').click();
    assert.deepEqual(clicks, [{ from: 40, to: 100 }]);
    assert.equal(viewport.scrollTop, 2350);
    assert.equal(passive.at(-1).anchor.signal.aborted, true);
    await panel.update(map, 20, 100);
    assert.equal(viewport.scrollTop, 100);
});

test('opens a PDF without a source map and resets pages for a different attachment', async () => {
    const { panel, shells } = createPanel({
        renderPage: async ({ pageIndex }) => ({
            pageIndex, pageCount: 5, dataURL: 'data:image/jpeg;base64,aQ==',
        }),
    });
    const map = [];
    await panel.update(map, 0, 0, 'item-1');
    await panel.setOpen(true);
    const first = shells()[0].querySelector('img');
    assert.equal(shells().length, 5);
    assert.equal(panel.element.querySelector('button'), null);
    await panel.update(map, 0, 0, 'item-2');
    assert.equal(first.hasAttribute('src'), false);
    assert.ok(shells()[0].querySelector('img'));
});

test('discards a stale page render when the reading position changes', async () => {
    const requests = [];
    const { panel } = createPanel({
        renderPage: (location, options) => new Promise(resolve => {
            requests.push({ location, options, resolve });
        }),
    });
    await panel.update([entry(0, 20, [location(1)])], 4, 40);
    const firstRender = panel.setOpen(true);
    await Promise.resolve();
    const secondRender = panel.update([entry(20, 40, [location(3)])], 25, 40);
    await Promise.resolve();
    assert.equal(requests[0].options.signal.aborted, true);

    requests[1].resolve({
        dataURL: 'data:image/jpeg;base64,current',
        pageIndex: 3,
    });
    await secondRender;
    requests[0].resolve({
        dataURL: 'data:image/jpeg;base64,stale',
        pageIndex: 1,
    });
    await firstRender;

    assert.equal(panel.element.querySelector('.markdown-source-comparison-image').getAttribute('src'), 'data:image/jpeg;base64,current');
});

test('shows a localized error inside the affected page', async () => {
    const { panel } = createPanel({
        renderPage: async () => {
            throw new Error('PDF page unavailable');
        },
    });
    await panel.update([entry(0, 20, [location(1)])], 4, 40);
    await panel.setOpen(true);

    assert.equal(
        panel.element.querySelector(
            '.markdown-source-comparison-render-status'
        ).textContent,
        'viewer.sourceComparisonFailed'
    );
    assert.equal(panel.element.querySelector('img'), null);
});

test('keeps page buttons while scrolling and refreshes jump targets when Markdown changes', async () => {
    const calls = [];
    const jumps = [];
    const { panel } = createPanel({
        revealMarkdown: range => jumps.push(range),
        renderPage: async source => {
            calls.push(source);
            return { dataURL: 'data:image/jpeg;base64,cGFnZQ==', pageIndex: source.pageIndex };
        },
    });
    const map = [entry(0, 10, [location(2)]), entry(11, 20, [location(2, [100, 700, 500, 800])])];
    await panel.update(map, 1, 20);
    await panel.setOpen(true);
    const buttons = () => panel.element.querySelectorAll('.markdown-source-comparison-region');
    const [first, second] = buttons();
    assert.equal(first.classList.contains('is-current'), true);
    assert.equal(second.classList.contains('is-current'), false);
    assert.equal(second.style.top, '70%');
    second.click();
    await panel.update(map, 12, 20);
    assert.ok(buttons()[0] === first && buttons()[1] === second);
    assert.equal(first.classList.contains('is-current'), false);
    assert.equal(second.classList.contains('is-current'), true);

    await panel.update([map[0], entry(13, 20, map[1].locations)], 14, 20);
    second.click();
    buttons()[1].click();
    assert.deepEqual(jumps, [{ from: 11, to: 20 }, { from: 13, to: 20 }]);
    assert.equal(calls.length, 1);
    await panel.setOpen(false);
    assert.equal(panel.element.querySelector('img'), null);
    panel.destroy();
});

test('closing or destroying comparison cancels pending renders and cannot publish old images', async () => {
    const requests = [];
    const { panel } = createPanel({
        renderPage: (_, { signal }) => new Promise(resolve => requests.push({ signal, resolve })),
    });
    await panel.update([entry(0, 20, [location(0)])], 1, 20);
    for (const end of [() => panel.setOpen(false), () => panel.destroy()]) {
        const pending = panel.setOpen(true);
        await Promise.resolve();
        const { signal, resolve } = requests.at(-1);
        end();
        assert.equal(signal.aborted, true);
        resolve({ pageIndex: 0, dataURL: 'data:image/jpeg;base64,cGFnZQ==' });
        await pending;
        assert.equal(panel.element.querySelector('img'), null);
    }
});
