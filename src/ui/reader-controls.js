import { createLucideIcon, LUCIDE_ICONS } from '../icons/lucide-icon.js';

function element(document, tag, className) {
    const node = document.createElementNS('http://www.w3.org/1999/xhtml', tag);
    node.className = className;
    if (tag === 'button') node.type = 'button';
    return node;
}

export function createReaderSwitch(document, id, labelID) {
    const button = element(document, 'button', 'markdown-source-peek-switch');
    button.id = id;
    button.setAttribute('aria-labelledby', labelID);
    const thumb = element(document, 'span', 'markdown-source-peek-switch-thumb');
    thumb.setAttribute('aria-hidden', 'true');
    button.appendChild(thumb);
    return button;
}

export function createReaderOption(document, { value, labelKey }, t) {
    const button = element(document, 'button', 'markdown-reader-font-option');
    button.value = value;
    button.setAttribute('role', 'option');
    button.setAttribute('aria-selected', 'false');
    button.setAttribute('tabindex', '-1');
    const label = element(document, 'span', 'markdown-reader-font-option-label');
    label.setAttribute('data-i18n', labelKey);
    label.textContent = t(labelKey);
    button.append(createLucideIcon(document, LUCIDE_ICONS.check, {
        className: 'markdown-reader-font-option-check', size: 14,
    }), label);
    return button;
}

export function createReaderPicker(document, { id, optionsID, label }) {
    const picker = element(document, 'div', 'markdown-reader-font-picker');
    const current = element(document, 'span', 'markdown-reader-font-current');
    const trigger = element(document, 'button', 'markdown-reader-font-select');
    trigger.id = id;
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', optionsID);
    trigger.append(current, createLucideIcon(document, LUCIDE_ICONS.chevronDown, {
        className: 'markdown-reader-font-chevron', size: 14,
    }));
    const options = element(document, 'div', 'markdown-reader-font-options');
    options.id = optionsID;
    options.setAttribute('role', 'listbox');
    options.setAttribute('aria-label', label);
    options.hidden = true;
    picker.append(trigger, options);

    function select(value) {
        trigger.value = value;
        for (const button of options.children) {
            const selected = button.value === value;
            button.setAttribute('aria-selected', String(selected));
            button.classList.toggle('is-selected', selected);
            button.setAttribute('tabindex', !options.hidden && selected ? '0' : '-1');
            if (selected) current.textContent = button.textContent;
        }
        const description = options.getAttribute('aria-label') + ': ' + current.textContent;
        trigger.setAttribute('aria-label', description);
        trigger.setAttribute('title', description);
    }

    function setOpen(open) {
        trigger.setAttribute('aria-expanded', String(open));
        options.hidden = !open;
        for (const button of options.children) {
            const active = open && button.value === trigger.value;
            button.setAttribute('tabindex', active ? '0' : '-1');
        }
    }

    function revealActive() {
        options.querySelector('[tabindex="0"]')?.scrollIntoView?.({ block: 'nearest' });
    }

    function focusSelected() {
        options.querySelector('[aria-selected="true"]')?.focus();
    }

    return { element: picker, trigger, options, select, setOpen, revealActive, focusSelected };
}

export function navigateReaderOptions(event, option) {
    if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        option.click();
        return;
    }
    const buttons = [...option.parentElement.children];
    const index = buttons.indexOf(option);
    const targets = {
        ArrowDown: (index + 1) % buttons.length,
        ArrowUp: (index - 1 + buttons.length) % buttons.length,
        Home: 0,
        End: buttons.length - 1,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    const target = buttons[targets[event.key]];
    for (const button of buttons) {
        button.setAttribute('tabindex', button === target ? '0' : '-1');
    }
    target.focus();
}
