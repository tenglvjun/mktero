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

function createPanel({ renderPage, openSourceLocation } = {}) {
    const { document } = parseHTML('<html><body></body></html>');
    const panel = createSourceComparisonPanel({
        document,
        translate: (key, values = {}) => `${key} ${values.page || ''} ${values.total || ''}`.trim(),
        renderPage: renderPage || (async location => ({
            dataURL: `data:image/jpeg;base64,page-${location.pageIndex}`,
            pageIndex: location.pageIndex,
        })),
        openSourceLocation: openSourceLocation || (() => {}),
    });
    document.body.appendChild(panel.element);
    return { document, panel };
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
    assert.equal(panel.element.querySelector('.markdown-source-comparison-status').dataset.state, 'matched');
    assert.equal(panel.element.querySelector('.markdown-source-comparison-image').getAttribute('src'), 'data:image/jpeg;base64,page-2');
    assert.equal(panel.element.querySelectorAll('.markdown-source-comparison-region').length, 2);
    assert.ok(calls[0].options.maxWidth > 160);
    assert.ok(calls[0].options.maxHeight > 220);
});

test('switches across source pages and opens the selected mapped region', async () => {
    const opened = [];
    const { panel } = createPanel({
        openSourceLocation: source => opened.push(source),
    });
    await panel.update([entry(0, 40, [
        location(2, [100, 100, 400, 300]),
        location(4, [200, 300, 800, 600]),
    ])], 12, 40);
    await panel.setOpen(true);

    const next = panel.element.querySelector('.markdown-source-comparison-next');
    next.click();
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.equal(panel.element.querySelector('.markdown-source-comparison-page').textContent, 'viewer.sourceComparisonPage 5 2');
    panel.element.querySelector('.markdown-source-comparison-region').click();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(opened, [{
        pageIndex: 4,
        bbox: [200, 300, 800, 600],
    }]);
});

test('labels a previous mapping and clears page content when no mapping exists', async () => {
    let renderCount = 0;
    const { panel } = createPanel({
        renderPage: async location => {
            renderCount += 1;
            return {
                dataURL: `data:image/jpeg;base64,page-${location.pageIndex}`,
                pageIndex: location.pageIndex,
            };
        },
    });
    await panel.setOpen(true);
    await panel.update([entry(0, 20, [location(1)])], 30, 80);

    assert.equal(panel.element.querySelector('.markdown-source-comparison-status').dataset.state, 'previous');
    assert.equal(panel.element.querySelector('.markdown-source-comparison-image').getAttribute('src'), 'data:image/jpeg;base64,page-1');

    await panel.update([entry(40, 60, [location(3)])], 10, 80);

    assert.equal(panel.element.querySelector('.markdown-source-comparison-status').dataset.state, 'unavailable');
    assert.equal(panel.element.querySelector('.markdown-source-comparison-image').getAttribute('src'), null);
    assert.equal(renderCount, 1);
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

test('shows a localized page error and keeps an unavailable page hidden', async () => {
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
    assert.equal(
        panel.element.querySelector('.markdown-source-comparison-page-shell').hidden,
        true
    );
});
