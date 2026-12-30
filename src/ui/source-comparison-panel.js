import {
    createSourceComparisonIndex,
    MAX_SOURCE_PAGES,
    sourceReadingFraction,
} from '../core/source-peek.js';

const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const PAGE_RENDER_MAX_WIDTH = 1200;
const PAGE_RENDER_MAX_HEIGHT = 1600;
const MAX_CONCURRENT_RENDERS = 2;

export function createSourceComparisonPanel({
    document,
    translate = key => key,
    renderPage,
    revealMarkdown,
    followMarkdown,
} = {}) {
    if (!document?.createElementNS) throw new TypeError('A document is required');
    if (typeof renderPage !== 'function') throw new TypeError('A PDF page renderer is required');
    if (typeof revealMarkdown !== 'function') throw new TypeError('A Markdown navigation function is required');

    const win = document.defaultView;
    const panel = createElement(document, 'section', {
        class: 'markdown-source-comparison',
        role: 'region',
        'aria-label': translate('viewer.sourceComparison'),
    });
    panel.hidden = true;
    const viewport = createElement(document, 'div', {
        class: 'markdown-source-comparison-viewport',
        tabindex: '0',
    });
    panel.appendChild(viewport);

    let open = false;
    let destroyed = false;
    let sourceKey;
    let sourceMap;
    let documentLength;
    let index = createSourceComparisonIndex([]);
    let offset = 0;
    let current = null;
    let pageCount = null;
    let defaultRatio = null;
    let anchor = { pageIndex: 0, y: 0, fraction: 0 };
    let lastScrollTop = 0;
    let scrollFrame = null;
    let pendingFollow = null;
    const pages = [];
    const mounted = new Map();
    let resizeObserver = null;
    viewport.addEventListener('scroll', onScroll);

    function setOpen(value) {
        if (destroyed || open === Boolean(value)) return;
        open = Boolean(value);
        panel.hidden = !open;
        if (!open) {
            resizeObserver?.disconnect();
            resetPages();
            return;
        }
        if (typeof win?.ResizeObserver === 'function') {
            resizeObserver ??= new win.ResizeObserver(positionPages);
            resizeObserver.observe(viewport);
        }
        return showOffset();
    }

    function update(nextMap, nextOffset, nextLength, nextSourceKey, fraction) {
        if (destroyed) return;
        const sourceChanged = nextSourceKey !== sourceKey;
        const mapChanged = sourceMap !== nextMap || documentLength !== nextLength;
        if (sourceChanged) {
            sourceKey = nextSourceKey;
            resetPages();
        }
        if (mapChanged) {
            sourceMap = nextMap;
            documentLength = nextLength;
            index = createSourceComparisonIndex(sourceMap, documentLength);
            for (const page of mounted.values()) {
                if (page.image) renderRegions(page);
            }
        }
        // The editor reports the exact position of passive scrolls and clicks.
        // Feeding it back into the PDF would move the page under the pointer.
        if (!sourceChanged && !mapChanged && offset === nextOffset) return;
        offset = nextOffset;
        if (open) return showOffset(fraction);
    }

    function showOffset(fraction = 0.25) {
        cancelFollow();
        resizePages(pageCount ?? index.pageCount);
        const target = index.atOffset(offset);
        if (!target || !pages[target.region.pageIndex]) {
            setCurrent(null);
            if (!offset || index.pages.size) anchor = { pageIndex: 0, y: 0, fraction: 0 };
        }
        else {
            const { region, progress } = target;
            const { bbox, pageIndex } = region;
            setCurrent(region);
            const y = bbox[1] + progress * (bbox[3] - bbox[1]);
            anchor = { pageIndex, y, fraction };
            if (!offset && !pageIndex) anchor.y = 0;
            if (offset === documentLength && pageIndex === pages.length - 1) anchor.y = 1000;
        }
        return positionPages();
    }

    function resizePages(count) {
        while (pages.length > count) {
            unmount(pages.length - 1);
            pages.pop().remove();
        }
        if (anchor.pageIndex >= count) anchor = { pageIndex: count - 1, y: 0, fraction: 0 };
        if (pages.length === count) return;
        const fragment = document.createDocumentFragment();
        while (pages.length < count) {
            const page = createElement(document, 'div', {
                class: 'markdown-source-comparison-page-shell',
                'data-page-index': pages.length,
                role: 'group',
                'aria-label': translate('viewer.sourcePeekPage', { page: pages.length + 1 }),
            });
            pages.push(page);
            fragment.appendChild(page);
        }
        viewport.appendChild(fragment);
    }

    function positionPages() {
        const page = pages[anchor.pageIndex];
        if (!open || !page) return;
        if (viewport.clientHeight && page.offsetHeight) {
            const point = page.offsetTop + page.offsetHeight * anchor.y / 1000;
            const top = point - viewport.clientHeight * anchor.fraction;
            viewport.scrollTop = !anchor.pageIndex && anchor.y <= 0 ? 0 : Math.max(0, top);
            lastScrollTop = viewport.scrollTop;
        }
        return refreshPages();
    }

    function pageAt(height) {
        let low = 0;
        let high = pages.length;
        while (low + 1 < high) {
            const middle = (low + high) >> 1;
            if (pages[middle].offsetTop <= height) low = middle;
            else high = middle;
        }
        return low;
    }

    function onScroll() {
        if (!open || !viewport.clientHeight || scrollFrame !== null) return;
        if (Math.abs(viewport.scrollTop - lastScrollTop) < 0.5) return;
        if (win?.requestAnimationFrame) scrollFrame = win.requestAnimationFrame(readPDFPosition);
        else readPDFPosition();
    }

    function readPDFPosition() {
        scrollFrame = null;
        const { scrollTop, clientHeight } = viewport;
        if (!open || !pages.length || Math.abs(scrollTop - lastScrollTop) < 0.5) return;
        lastScrollTop = scrollTop;
        const fraction = sourceReadingFraction(viewport);
        const point = scrollTop + clientHeight * fraction;
        const pageIndex = pageAt(point);
        const page = pages[pageIndex];
        if (!page.offsetHeight) return;
        const y = scrollTop <= 0 ? 0 : (point - page.offsetTop) * 1000 / page.offsetHeight;
        anchor = { pageIndex, y, fraction };
        refreshPages();
        const target = index.atPage(pageIndex, y, current);
        setCurrent(target?.region ?? null);
        if (!target || offset === target.offset) return;
        offset = target.offset;
        pendingFollow?.abort();
        pendingFollow = new AbortController();
        followMarkdown?.(offset, { viewportFraction: fraction, signal: pendingFollow.signal });
    }

    function cancelFollow() {
        if (scrollFrame !== null) win.cancelAnimationFrame(scrollFrame);
        scrollFrame = null;
        pendingFollow?.abort();
        pendingFollow = null;
    }

    // Only lightweight page boxes span the whole file. Render visible pages
    // before their neighbors and discard far-away bitmaps and click targets.
    function refreshPages() {
        const wanted = new Set([anchor.pageIndex]);
        if (viewport.clientHeight && pages[anchor.pageIndex].offsetHeight) {
            const first = pageAt(viewport.scrollTop);
            const last = pageAt(viewport.scrollTop + viewport.clientHeight);
            for (let i = first; i <= last; i++) wanted.add(i);
            if (last + 1 < pages.length) wanted.add(last + 1);
            if (first > 0) wanted.add(first - 1);
        }
        for (const pageIndex of mounted.keys()) {
            if (!wanted.has(pageIndex)) unmount(pageIndex);
        }
        for (const pageIndex of wanted) {
            if (mounted.has(pageIndex)) continue;
            const shell = pages[pageIndex];
            const status = createElement(document, 'p', {
                class: 'markdown-source-comparison-render-status',
                role: 'status',
            });
            status.textContent = translate('viewer.sourceComparisonLoading');
            shell.appendChild(status);
            mounted.set(pageIndex, { pageIndex, shell, status, buttons: new Map() });
        }
        startRenders();
        return mounted.get(anchor.pageIndex)?.request;
    }

    function startRenders() {
        let slots = MAX_CONCURRENT_RENDERS;
        for (const page of mounted.values()) {
            if (page.loading) slots--;
        }
        for (const page of mounted.values()) {
            if (slots <= 0) break;
            if (page.controller) continue;
            slots--;
            page.controller = new AbortController();
            page.loading = true;
            page.request = loadPage(page);
        }
    }

    async function loadPage(page) {
        const { shell, pageIndex, controller, status } = page;
        const { signal } = controller;
        try {
            const result = await renderPage({ pageIndex, bbox: [0, 0, 1000, 1000] }, {
                maxWidth: PAGE_RENDER_MAX_WIDTH,
                maxHeight: PAGE_RENDER_MAX_HEIGHT,
                signal,
            });
            if (signal.aborted) return;
            // A different page size can move every following page. Capture
            // the user's latest position before adjusting those placeholders.
            if (scrollFrame !== null) {
                win.cancelAnimationFrame(scrollFrame);
                readPDFPosition();
                if (signal.aborted) return;
            }
            if (typeof result?.dataURL !== 'string' || !result.dataURL.startsWith('data:image/')) {
                status.textContent = translate('viewer.sourceComparisonFailed');
                return;
            }
            status.hidden = true;
            page.image = createElement(document, 'img', {
                class: 'markdown-source-comparison-image',
                alt: '',
                draggable: 'false',
                src: result.dataURL,
            });
            shell.appendChild(page.image);
            renderRegions(page);
            const ratio = result.width / result.height;
            let layoutChanged = false;
            if (Number.isSafeInteger(result.pageCount) && result.pageCount > pageIndex
                && result.pageCount <= MAX_SOURCE_PAGES && pageCount === null) {
                pageCount = result.pageCount;
                resizePages(pageCount);
                layoutChanged = true;
            }
            if (Number.isFinite(ratio) && ratio > 0) {
                if (!defaultRatio) {
                    defaultRatio = ratio;
                    viewport.style.setProperty('--source-page-ratio', String(ratio));
                    layoutChanged = true;
                }
                if (ratio !== defaultRatio && shell.style.aspectRatio !== String(ratio)) {
                    shell.style.aspectRatio = String(ratio);
                    layoutChanged = true;
                }
            }
            if (layoutChanged) positionPages();
        }
        catch {
            if (!signal.aborted) status.textContent = translate('viewer.sourceComparisonFailed');
        }
        finally {
            if (!signal.aborted) {
                page.loading = false;
                page.request = null;
                startRenders();
            }
        }
    }

    function setCurrent(region) {
        if (current === region) return;
        mounted.get(current?.pageIndex)?.buttons.get(current)?.classList.remove('is-current');
        current = region;
        mounted.get(current?.pageIndex)?.buttons.get(current)?.classList.add('is-current');
    }

    function renderRegions(page) {
        const { pageIndex, buttons, shell, status } = page;
        buttons.clear();
        page.regions?.remove();
        const regions = createElement(document, 'div', {
            class: 'markdown-source-comparison-regions',
            'aria-label': translate('viewer.sourceComparisonRegions'),
        });
        page.regions = regions;
        const targets = index.pages.get(pageIndex) || [];
        targets.forEach((target, i) => {
            const { bbox, from, to } = target;
            const label = translate('viewer.sourceComparisonOpenRegion', {
                page: pageIndex + 1,
                region: i + 1,
            });
            const button = createElement(document, 'button', {
                class: 'markdown-source-comparison-region',
                type: 'button',
                'aria-label': label,
                title: label,
            });
            button.classList.toggle('is-current', target === current);
            button.style.left = `${bbox[0] / 10}%`;
            button.style.top = `${bbox[1] / 10}%`;
            button.style.width = `${(bbox[2] - bbox[0]) / 10}%`;
            button.style.height = `${(bbox[3] - bbox[1]) / 10}%`;
            button.addEventListener('click', async () => {
                if (regions.parentNode !== shell) return;
                cancelFollow();
                setCurrent(target);
                offset = from;
                status.hidden = true;
                try {
                    await revealMarkdown({ from, to });
                }
                catch {
                    status.textContent = translate('viewer.sourceComparisonNavigationFailed');
                    status.hidden = false;
                }
            });
            buttons.set(target, button);
            regions.appendChild(button);
        });
        shell.appendChild(regions);
    }

    function unmount(pageIndex) {
        const page = mounted.get(pageIndex);
        if (!page) return;
        page.controller?.abort();
        page.image?.removeAttribute('src');
        page.shell.replaceChildren();
        mounted.delete(pageIndex);
    }

    function resetPages() {
        cancelFollow();
        for (const pageIndex of mounted.keys()) unmount(pageIndex);
        viewport.replaceChildren();
        viewport.style.removeProperty('--source-page-ratio');
        pages.length = 0;
        pageCount = null;
        defaultRatio = null;
        current = null;
        lastScrollTop = 0;
        anchor = { pageIndex: 0, y: 0, fraction: 0 };
    }

    function destroy() {
        if (destroyed) return;
        setOpen(false);
        destroyed = true;
        viewport.removeEventListener('scroll', onScroll);
        panel.remove();
    }

    return { element: panel, setOpen, update, cancelFollow, destroy };
}

function createElement(document, tag, attributes) {
    const element = document.createElementNS(XHTML_NAMESPACE, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
}
