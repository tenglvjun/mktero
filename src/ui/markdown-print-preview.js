import { createRuntimeAbortController } from '../platform/abort-controller.js';
import { createLucideIcon, LUCIDE_ICONS } from '../icons/lucide-icon.js';

const XHTML = 'http://www.w3.org/1999/xhtml';

export function openMarkdownPrintPreview({
    parent, title, translate, prepare, onClose, onError,
}) {
    const document = parent.ownerDocument;
    const createController = () => createRuntimeAbortController({
        globalObject: document.defaultView || globalThis,
    });
    const lifetime = createController();
    const element = (tag, attributes = {}, text = '') => {
        const node = document.createElementNS(XHTML, tag);
        for (const [name, value] of Object.entries(attributes)) {
            node.setAttribute(name, value);
        }
        node.textContent = text;
        return node;
    };
    const button = (action, label, icon, handler, { iconOnly = false } = {}) => {
        const name = translate(label);
        const node = element('button', {
            type: 'button',
            class: `mktero-print-preview-button${iconOnly ? ' is-icon' : ''}`,
            'data-print-preview-action': action,
            'aria-label': name,
            title: name,
        });
        if (icon) node.appendChild(createLucideIcon(document, icon, { size: 16 }));
        if (!iconOnly) node.appendChild(element('span', {}, name));
        node.addEventListener('click', handler);
        return node;
    };

    const dialog = element('dialog', {
        class: 'mktero-print-preview',
        'aria-labelledby': 'mktero-print-preview-title',
    });
    const header = element('header', { class: 'mktero-print-preview-header' });
    const heading = element('div', { class: 'mktero-print-preview-heading' });
    heading.append(element('h2', { id: 'mktero-print-preview-title' }, (
        translate('viewer.printPreviewTitle')
    )));
    if (title) heading.append(element('p', { title }, title));
    const pager = element('div', { class: 'mktero-print-preview-pager' });
    pager.hidden = true;
    const previous = button('previous', 'viewer.printPreviousPage',
        LUCIDE_ICONS.chevronLeft, () => showPage(pageIndex - 1), { iconOnly: true });
    const next = button('next', 'viewer.printNextPage',
        LUCIDE_ICONS.chevronRight, () => showPage(pageIndex + 1), { iconOnly: true });
    const pageLabel = element('span', { 'aria-live': 'polite' });
    pager.append(previous, pageLabel, next);
    const closeButton = button('close', 'viewer.printClosePreview',
        LUCIDE_ICONS.x, () => close(), { iconOnly: true });
    header.append(heading, pager, closeButton);

    const body = element('div', { class: 'mktero-print-preview-body' });
    const outline = element('nav', {
        class: 'mktero-print-preview-outline',
        'aria-label': translate('viewer.printOutline'),
    });
    outline.hidden = true;
    const pages = element('div', {
        class: 'mktero-print-preview-pages',
        role: 'region',
        'aria-label': translate('viewer.printPreviewTitle'),
        tabindex: '0',
    });
    const pageMessage = element('p', {
        class: 'mktero-print-preview-message', role: 'status',
    }, translate('viewer.printPreparing'));
    pages.append(pageMessage);
    body.append(outline, pages);

    const footer = element('footer', { class: 'mktero-print-preview-footer' });
    const outputStatus = element('p', {
        class: 'mktero-print-preview-output-status', role: 'status',
    });
    const print = button('print', 'viewer.printToPrinter', LUCIDE_ICONS.printer,
        () => void output('print'));
    const save = button('save', 'viewer.printSavePDF', null,
        () => void output('savePDF'));
    save.classList.add('is-primary');
    footer.append(outputStatus, print, save);
    dialog.append(header, body, footer);

    let session = null;
    let renderController = null;
    let pageIndex = -1;
    let canvas = null;
    let presented = false;
    let outputBusy = false;
    let closed = false;
    let currentBookmark = null;

    function syncButtons() {
        previous.disabled = pageIndex <= 0;
        next.disabled = !session || pageIndex + 1 >= session.pageCount;
        save.disabled = print.disabled = !presented || outputBusy;
    }

    function reportError(error, label, status) {
        onError(error);
        status.textContent = translate(label);
        status.hidden = false;
    }

    function renderOutline() {
        const list = element('ol');
        for (const item of session.outline) {
            const entry = element('li');
            const target = element('button', {
                type: 'button',
                title: item.title,
            });
            target.style.setProperty('--print-outline-level', item.level - 1);
            target.append(element('span', {}, item.title), element('span', {
                'aria-hidden': 'true',
            }, String(item.pageIndex + 1)));
            target.addEventListener('click', () => {
                currentBookmark?.removeAttribute('aria-current');
                currentBookmark = target;
                target.setAttribute('aria-current', 'location');
                void showPage(item.pageIndex, { keepBookmark: true });
            });
            entry.append(target);
            list.append(entry);
        }
        outline.append(
            element('h3', {}, translate('viewer.printOutline')),
            session.outline.length ? list : element('p', {}, translate(
                session.outlineFailed ? 'viewer.printOutlineFailed' : 'viewer.outlineEmpty'
            ))
        );
        outline.hidden = false;
    }

    async function showPage(target, { keepBookmark = false } = {}) {
        if (closed || !session || target < 0 || target >= session.pageCount) return;
        if (!keepBookmark) {
            currentBookmark?.removeAttribute('aria-current');
            currentBookmark = null;
        }
        if (target === pageIndex && canvas) {
            pages.scrollTop = 0;
            return;
        }
        renderController?.abort();
        const controller = createController();
        renderController = controller;
        pageIndex = target;
        const label = translate('viewer.printPage', {
            page: pageIndex + 1,
            total: session.pageCount,
        });
        pageLabel.textContent = label;
        syncButtons();
        discardCanvas();
        pages.scrollTop = 0;
        pageMessage.textContent = translate('viewer.printPageLoading');
        pageMessage.hidden = false;
        const nextCanvas = element('canvas', { role: 'img', 'aria-label': label });
        try {
            await session.renderPage(target, nextCanvas, { signal: controller.signal });
            if (closed || controller.signal.aborted) return;
            canvas = nextCanvas;
            pages.append(canvas);
            pageMessage.hidden = true;
            presented = true;
            syncButtons();
        }
        catch (error) {
            if (closed || controller.signal.aborted) return;
            reportError(error, 'viewer.printPageFailed', pageMessage);
        }
        finally {
            if (nextCanvas !== canvas) releaseCanvas(nextCanvas);
        }
    }

    function discardCanvas() {
        if (!canvas) return;
        releaseCanvas(canvas);
        canvas = null;
    }

    function showOutlineWarning() {
        outputStatus.textContent = session.outlineFailed
            ? translate('viewer.printOutlineFailed')
            : '';
    }

    async function output(action) {
        if (closed || !presented || outputBusy) return;
        outputBusy = true;
        syncButtons();
        outputStatus.textContent = translate(action === 'print'
            ? 'viewer.printOpeningPrinter' : 'viewer.printSavingPDF');
        try {
            const result = await session[action]();
            if (closed) return;
            if (result?.status === 'saved') {
                outputStatus.textContent = result.outlined
                    ? translate('viewer.savePDFSaved', { count: result.outlineCount })
                    : translate(session.outlineFailed
                        ? 'viewer.savePDFNoOutline' : 'viewer.printPDFSaved');
            }
            else showOutlineWarning();
        }
        catch (error) {
            if (closed) return;
            reportError(error, action === 'print'
                ? 'viewer.printPrinterFailed' : 'viewer.savePDFFailed', outputStatus);
        }
        finally {
            outputBusy = false;
            if (!closed) syncButtons();
        }
    }

    function close({ restoreFocus = true } = {}) {
        if (closed) return;
        closed = true;
        renderController?.abort();
        lifetime.abort();
        if (session) void session.dispose().catch(onError);
        discardCanvas();
        if (dialog.open) dialog.close();
        dialog.remove();
        onClose({ restoreFocus });
    }

    async function load() {
        try {
            const result = await prepare(lifetime.signal);
            if (result?.status === 'cancelled') {
                close();
                return;
            }
            if (closed) {
                await result.dispose();
                return;
            }
            session = result;
            pager.hidden = false;
            renderOutline();
            await showPage(0);
        }
        catch (error) {
            if (!closed) reportError(error, 'viewer.printFailed', pageMessage);
        }
    }

    dialog.addEventListener('cancel', event => {
        event.preventDefault();
        close();
    });
    dialog.addEventListener('close', () => close());
    closeButton.setAttribute('autofocus', '');
    syncButtons();
    parent.append(dialog);
    try {
        dialog.showModal();
    }
    catch (error) {
        dialog.remove();
        throw error;
    }
    void load();
    return { close };
}

function releaseCanvas(canvas) {
    canvas.remove();
    canvas.width = 0;
    canvas.height = 0;
}
