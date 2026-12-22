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
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby', 'mktero-mineru-title');
        const content = element('div', 'mineru-options-content');
        const title = element('h2', 'mktero-confirmation-title', t('mineruOptions.title'));
        title.id = 'mktero-mineru-title';
        const current = element('p', 'mktero-confirmation-message', t('mineruOptions.current', {
            summary: state.currentLabel,
        }));
        const source = element('label');
        const scope = element('select');
        scope.setAttribute('data-field', 'scope');
        const follow = element('option', '', t('mineruOptions.follow'));
        follow.value = 'follow';
        const fixed = element('option', '', t('mineruOptions.onlyThis'));
        fixed.value = 'fixed';
        scope.append(follow, fixed);
        if (state.selected) fixed.selected = true;
        else follow.selected = true;
        source.append(element('span', '', t('mineruOptions.source')), scope);
        const fields = element('div');
        const form = mountMinerUOptions({
            document, parent: fields, t, value: state.selected ?? state.defaults, includeModel: true,
            onChange() { fixed.selected = true; },
        });
        scope.addEventListener('change', () => {
            if (follow.selected) form.set(state.defaults);
        });
        const notice = element('p', 'mktero-confirmation-message', t(state.endpoint === 'local'
            ? 'mineruOptions.uploadLocal' : 'mineruOptions.uploadCloud', { service: state.serviceLabel }));
        content.append(title, current, source, fields, notice);
        const actions = element('footer', 'mktero-confirmation-actions');
        const cancel = element('button', 'mktero-confirmation-button', t('dialog.cancel'));
        const apply = element('button', 'mktero-confirmation-button mktero-confirmation-button--confirm',
            t('mineruOptions.apply'));
        cancel.type = apply.type = 'button';
        cancel.setAttribute('data-action', 'cancel');
        apply.setAttribute('data-action', 'apply');
        actions.append(cancel, apply);
        dialog.append(content, actions);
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
            apply.addEventListener('click', () => settle({
                followDefault: follow.selected,
                options: follow.selected ? state.defaults : form.read(),
            }));
            backdrop.addEventListener('click', event => {
                if (event.target === backdrop) settle();
            });
            backdrop.addEventListener('keydown', event => {
                event.stopPropagation();
                if (event.key === 'Escape') {
                    event.preventDefault();
                    settle();
                }
                if (event.key !== 'Tab') return;
                event.preventDefault();
                const inputs = Array.from(dialog.querySelectorAll('input, select, button'));
                const index = inputs.indexOf(event.target);
                inputs[(index + (event.shiftKey ? -1 : 1) + inputs.length) % inputs.length].focus();
            });
            scope.focus();
        });
    }

    return {
        open,
        get visible() { return Boolean(close); },
        destroy() { close?.(); },
    };
}
