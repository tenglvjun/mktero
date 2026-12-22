import { createLucideIcon, LUCIDE_ICONS } from '../icons/lucide-icon.js';
import { setConfirmationButtonContent } from './confirmation-dialog.js';
import { mountMinerUOptions } from './mineru-options-form.js';

export function createParsingOptionsDialog({ document, parent, t }) {
    let close;
    const element = (tag, className, text) => {
        const node = document.createElementNS('http://www.w3.org/1999/xhtml', tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    };

    function open(state) {
        close?.();
        const backdrop = element('div', 'mktero-confirmation-backdrop');
        const dialog = element('section', 'mktero-confirmation-dialog');
        dialog.setAttribute('data-mineru-dialog', '');
        dialog.setAttribute('tabindex', '-1');
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby', 'mktero-mineru-title');
        dialog.setAttribute('aria-describedby', 'mktero-mineru-current mktero-mineru-notice');
        const header = element('header', 'mktero-confirmation-header');
        const symbol = element('div', 'mktero-confirmation-symbol');
        symbol.setAttribute('aria-hidden', 'true');
        symbol.appendChild(createLucideIcon(document, LUCIDE_ICONS.settings, { size: 20 }));
        const copy = element('div', 'mktero-confirmation-copy');
        const title = element('h2', 'mktero-confirmation-title', t('mineruOptions.title'));
        title.id = 'mktero-mineru-title';
        const current = element('p', 'mktero-confirmation-message', t('mineruOptions.current', {
            summary: state.currentLabel,
        }));
        current.id = 'mktero-mineru-current';
        copy.append(title, current);
        header.append(symbol, copy);
        dialog.appendChild(header);
        const form = mountMinerUOptions({ document, parent: dialog, backdrop, t, state });
        const notice = element('p', 'mktero-confirmation-message', t(state.endpoint === 'local'
            ? 'mineruOptions.uploadLocal' : 'mineruOptions.uploadCloud', { service: state.serviceLabel }));
        notice.id = 'mktero-mineru-notice';
        const actions = element('footer', 'mktero-confirmation-actions');
        const cancel = element('button', 'mktero-confirmation-button mktero-confirmation-button--cancel');
        const apply = element('button', 'mktero-confirmation-button mktero-confirmation-button--confirm');
        setConfirmationButtonContent(document, cancel, LUCIDE_ICONS.x, t('dialog.cancel'));
        setConfirmationButtonContent(document, apply, LUCIDE_ICONS.check, t('mineruOptions.apply'));
        cancel.type = apply.type = 'button';
        cancel.setAttribute('data-action', 'cancel');
        apply.setAttribute('data-action', 'apply');
        actions.append(cancel, apply);
        dialog.append(notice, actions);
        backdrop.appendChild(dialog);
        parent.appendChild(backdrop);

        return new Promise(resolve => {
            const settle = (draft = null) => {
                if (close !== settle) return;
                close = null;
                form.destroy();
                backdrop.remove();
                resolve(draft);
            };
            close = settle;
            cancel.addEventListener('click', () => settle());
            apply.addEventListener('click', () => settle(form.read()));
            backdrop.addEventListener('click', event => {
                if (event.target === backdrop) settle();
            });
            backdrop.addEventListener('keydown', event => {
                event.stopPropagation();
                if (event.key === 'Escape') {
                    event.preventDefault();
                    const trigger = form.closePicker();
                    if (trigger) trigger.focus();
                    else settle();
                    return;
                }
                if (event.key !== 'Tab') return;
                event.preventDefault();
                const current = form.closePicker() ?? event.target;
                const inputs = Array.from(dialog.querySelectorAll('[data-field], [data-action]'));
                const index = inputs.indexOf(current);
                const next = event.shiftKey
                    ? inputs[index - 1] ?? inputs.at(-1)
                    : inputs[index + 1] ?? inputs[0];
                next.focus();
                next.scrollIntoView?.({ block: 'nearest' });
            });
            form.focus();
        });
    }

    return {
        open,
        get visible() { return Boolean(close); },
        destroy() { close?.(); },
    };
}
