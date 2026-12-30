import { selectSourceComparison, sourceComparisonRegions } from '../core/source-peek.js';
import { createLucideIcon, LUCIDE_ICONS } from '../icons/lucide-icon.js';

const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const PAGE_RENDER_MAX_WIDTH = 1200;
const PAGE_RENDER_MAX_HEIGHT = 1600;

export function createSourceComparisonPanel({
    document,
    translate = key => key,
    renderPage,
    revealMarkdown,
} = {}) {
    if (!document?.createElementNS) {
        throw new TypeError('A document is required');
    }
    if (typeof renderPage !== 'function') {
        throw new TypeError('A PDF page renderer is required');
    }
    if (typeof revealMarkdown !== 'function') {
        throw new TypeError('A Markdown navigation function is required');
    }

    const panel = createElement(document, 'section', {
        class: 'markdown-source-comparison',
        role: 'region',
        'aria-label': translate('viewer.sourceComparison'),
        hidden: 'true',
    });
    const header = createElement(document, 'div', {
        class: 'markdown-source-comparison-header',
    });
    const title = createElement(document, 'h2', {
        class: 'markdown-source-comparison-title',
    }, translate('viewer.sourceComparison'));
    const pageControls = createElement(document, 'div', {
        class: 'markdown-source-comparison-page-controls',
    });
    const previousButton = createPageButton(
        document,
        'markdown-source-comparison-previous',
        'viewer.sourceComparisonPreviousPage',
        LUCIDE_ICONS.chevronLeft,
        translate
    );
    const pageLabel = createElement(document, 'span', {
        class: 'markdown-source-comparison-page',
        'aria-live': 'polite',
    });
    const nextButton = createPageButton(
        document,
        'markdown-source-comparison-next',
        'viewer.sourceComparisonNextPage',
        LUCIDE_ICONS.chevronRight,
        translate
    );
    appendChildren(pageControls, previousButton, pageLabel, nextButton);
    appendChildren(header, title, pageControls);

    const status = createElement(document, 'p', {
        class: 'markdown-source-comparison-status',
        role: 'status',
        'aria-live': 'polite',
    });
    const renderStatus = createElement(document, 'p', {
        class: 'markdown-source-comparison-render-status',
        role: 'status',
        'aria-live': 'polite',
    });
    const pageViewport = createElement(document, 'div', {
        class: 'markdown-source-comparison-viewport',
    });
    const page = createElement(document, 'div', {
        class: 'markdown-source-comparison-page-shell',
        hidden: 'true',
    });
    const image = createElement(document, 'img', {
        class: 'markdown-source-comparison-image',
        alt: '',
        draggable: 'false',
    });
    const regions = createElement(document, 'div', {
        class: 'markdown-source-comparison-regions',
        'aria-label': translate('viewer.sourceComparisonRegions'),
    });
    appendChildren(page, image, regions);
    pageViewport.appendChild(page);
    appendChildren(panel, header, status, renderStatus, pageViewport);

    let open = false;
    let destroyed = false;
    let selection = unavailableSelection();
    let currentPageIndex = 0;
    let renderedKey = '';
    let pendingKey = '';
    let generation = 0;
    let abortController = null;
    let pendingPromise = null;
    let sourceMap;
    let documentLength;
    let regionPageIndex;
    const regionButtons = new Map();

    previousButton.addEventListener('click', () => {
        if (currentPageIndex <= 0) return;
        currentPageIndex -= 1;
        syncSelectionUI();
        void renderCurrentPage();
    });
    nextButton.addEventListener('click', () => {
        if (currentPageIndex >= selection.pages.length - 1) return;
        currentPageIndex += 1;
        syncSelectionUI();
        void renderCurrentPage();
    });

    function setOpen(value) {
        if (destroyed) return Promise.resolve();
        open = Boolean(value);
        panel.hidden = !open;
        if (!open) {
            cancelRender();
            image.removeAttribute('src');
            page.hidden = true;
            renderedKey = '';
            setRenderStatus('');
            return Promise.resolve();
        }
        return renderCurrentPage();
    }

    function update(nextSourceMap, offset, nextLength) {
        if (destroyed) return Promise.resolve();
        if (sourceMap !== nextSourceMap || documentLength !== nextLength) {
            sourceMap = nextSourceMap;
            documentLength = nextLength;
            regionPageIndex = null;
        }
        const next = selectSourceComparison(sourceMap, offset, documentLength);
        const currentPageNumber = selection.pages[currentPageIndex]?.pageIndex;
        selection = next;
        const nextIndex = selection.pages.findIndex(item => (
            item.pageIndex === currentPageNumber
        ));
        currentPageIndex = nextIndex >= 0 ? nextIndex : 0;
        syncSelectionUI();
        if (selection.status === 'unavailable') {
            cancelRender();
            image.removeAttribute('src');
            page.hidden = true;
            renderedKey = '';
            setRenderStatus('');
            return Promise.resolve();
        }
        return open ? renderCurrentPage() : Promise.resolve();
    }

    function syncSelectionUI() {
        const statusKeys = {
            matched: 'viewer.sourceComparisonMatched',
            previous: 'viewer.sourceComparisonPrevious',
            unavailable: 'viewer.sourceComparisonUnavailable',
        };
        status.dataset.state = selection.status;
        status.textContent = translate(statusKeys[selection.status]);
        status.hidden = selection.status === 'matched';
        const selectedPage = selection.pages[currentPageIndex];
        const hasPage = Boolean(selectedPage);
        pageViewport.hidden = !hasPage;
        pageLabel.hidden = !hasPage;
        pageLabel.textContent = hasPage
            ? selection.pages.length > 1
                ? translate('viewer.sourceComparisonPage', {
                    page: selectedPage.pageIndex + 1,
                    index: currentPageIndex + 1,
                    total: selection.pages.length,
                })
                : translate('viewer.sourcePeekPage', {
                    page: selectedPage.pageIndex + 1,
                })
            : '';
        const hasMultiplePages = selection.pages.length > 1;
        previousButton.hidden = !hasMultiplePages;
        nextButton.hidden = !hasMultiplePages;
        previousButton.disabled = !hasPage || currentPageIndex === 0;
        nextButton.disabled = !hasPage
            || currentPageIndex >= selection.pages.length - 1;
        pageControls.hidden = !hasPage;
        syncRegions(selectedPage);
    }

    function syncRegions(selectedPage) {
        if (regionPageIndex !== selectedPage?.pageIndex) {
            regionPageIndex = selectedPage?.pageIndex;
            regionButtons.clear();
            regions.replaceChildren();
            if (selectedPage) renderRegions(selectedPage.pageIndex);
        }
        if (!selectedPage) return;
        const current = new Set(selectedPage.boxes.map(box => box.join(',')));
        for (const [key, button] of regionButtons) {
            button.classList.toggle('is-current', current.has(key));
        }
    }

    function renderRegions(pageIndex) {
        const targets = sourceComparisonRegions(sourceMap, pageIndex, documentLength);
        targets.forEach(({ bbox, from, to }, index) => {
            const label = translate('viewer.sourceComparisonOpenRegion', {
                page: pageIndex + 1,
                region: index + 1,
            });
            const region = createElement(document, 'button', {
                class: 'markdown-source-comparison-region',
                type: 'button',
                'aria-label': label,
                title: label,
            });
            region.style.left = `${bbox[0] / 10}%`;
            region.style.top = `${bbox[1] / 10}%`;
            region.style.width = `${(bbox[2] - bbox[0]) / 10}%`;
            region.style.height = `${(bbox[3] - bbox[1]) / 10}%`;
            region.addEventListener('click', async () => {
                if (!open || destroyed || region.parentNode !== regions) return;
                try {
                    await revealMarkdown({ from, to });
                }
                catch {
                    if (open && region.parentNode === regions) {
                        setRenderStatus('viewer.sourceComparisonNavigationFailed');
                    }
                }
            });
            regionButtons.set(bbox.join(','), region);
            regions.appendChild(region);
        });
    }

    function renderCurrentPage() {
        if (destroyed || !open) return Promise.resolve();
        const selectedPage = selection.pages[currentPageIndex];
        if (!selectedPage) return Promise.resolve();
        const key = `${selectedPage.pageIndex}:${PAGE_RENDER_MAX_WIDTH}:${PAGE_RENDER_MAX_HEIGHT}`;
        if (key === renderedKey && image.getAttribute('src')) {
            return Promise.resolve();
        }
        if (key === pendingKey && pendingPromise) return pendingPromise;

        cancelRender();
        image.removeAttribute('src');
        page.hidden = true;
        renderedKey = '';
        const requestGeneration = ++generation;
        abortController = new AbortController();
        pendingKey = key;
        setRenderStatus('viewer.sourceComparisonLoading');
        const request = Promise.resolve().then(() => renderPage({
            pageIndex: selectedPage.pageIndex,
            bbox: [...selectedPage.boxes[0]],
        }, {
            maxWidth: PAGE_RENDER_MAX_WIDTH,
            maxHeight: PAGE_RENDER_MAX_HEIGHT,
            signal: abortController.signal,
        })).then(result => {
            if (destroyed || requestGeneration !== generation) return;
            if (typeof result?.dataURL !== 'string'
                || !result.dataURL.startsWith('data:image/')) {
                image.removeAttribute('src');
                page.hidden = true;
                renderedKey = '';
                setRenderStatus('viewer.sourceComparisonFailed');
                return;
            }
            image.setAttribute('src', result.dataURL);
            page.hidden = false;
            renderedKey = key;
            setRenderStatus('');
        }).catch(error => {
            if (destroyed || requestGeneration !== generation
                || error?.name === 'AbortError') {
                return;
            }
            image.removeAttribute('src');
            page.hidden = true;
            renderedKey = '';
            setRenderStatus('viewer.sourceComparisonFailed');
        }).finally(() => {
            if (requestGeneration !== generation) return;
            abortController = null;
            pendingKey = '';
            pendingPromise = null;
        });
        pendingPromise = request;
        return request;
    }

    function cancelRender() {
        generation += 1;
        abortController?.abort();
        abortController = null;
        pendingKey = '';
        pendingPromise = null;
    }

    function setRenderStatus(key) {
        renderStatus.dataset.state = key ? 'active' : 'idle';
        renderStatus.textContent = key ? translate(key) : '';
        renderStatus.hidden = !key;
    }

    function destroy() {
        if (destroyed) return;
        destroyed = true;
        open = false;
        cancelRender();
        panel.remove();
    }

    syncSelectionUI();
    return { element: panel, setOpen, update, destroy };
}

function createPageButton(document, className, labelKey, icon, translate) {
    const button = createElement(document, 'button', {
        class: className,
        type: 'button',
        'aria-label': translate(labelKey),
        title: translate(labelKey),
    });
    button.appendChild(createLucideIcon(document, icon, { size: 16 }));
    return button;
}

function createElement(document, tag, attributes = {}, text = '') {
    const element = document.createElementNS(XHTML_NAMESPACE, tag);
    for (const [name, value] of Object.entries(attributes)) {
        if (name === 'hidden') {
            element.hidden = value === 'true';
        }
        else {
            element.setAttribute(name, value);
        }
    }
    if (text) element.textContent = text;
    return element;
}

function appendChildren(parent, ...children) {
    for (const child of children) parent.appendChild(child);
    return parent;
}

function unavailableSelection() {
    return {
        status: 'unavailable',
        markdownFrom: null,
        markdownTo: null,
        pages: [],
    };
}
