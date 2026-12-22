import { directMinerUProfile, MINERU_LANGUAGES, MINERU_OCR_MODES } from '../mineru/direct-profile.js';
import { MINERU_CLOUD_MODEL_VERSIONS } from '../mineru/parser-profile.js';
import {
    createReaderOption,
    createReaderPicker,
    createReaderSwitch,
    navigateReaderOptions,
} from './reader-controls.js';

const selectOptions = {
    scope: [
        { value: 'follow', labelKey: 'mineruOptions.follow' },
        { value: 'fixed', labelKey: 'mineruOptions.onlyThis' },
    ],
    modelVersion: optionsFor(MINERU_CLOUD_MODEL_VERSIONS, 'preferences.conversion.mineruCloudModel.'),
    language: optionsFor(MINERU_LANGUAGES, 'mineruOptions.language.'),
    ocrMode: optionsFor(MINERU_OCR_MODES, 'mineruOptions.mode.'),
};

function optionsFor(values, prefix) {
    return values.map(value => ({ value, labelKey: prefix + value }));
}

export function populateMinerUSelect(select, name, t) {
    select.replaceChildren();
    for (const { value, labelKey } of selectOptions[name]) {
        const option = select.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml', 'option');
        option.value = value;
        option.textContent = t(labelKey);
        select.appendChild(option);
    }
}

export function mountMinerUOptions({ document, parent, backdrop, state, t }) {
    const fields = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    fields.className = 'mineru-options-fields';
    const pickers = new Map();
    let openPicker = null;
    let followDefault = !state.selected;
    let draft = directMinerUProfile(state.selected ?? state.defaults).options;
    let ocr;

    function addRow(name, labelKey) {
        const row = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
        row.className = 'markdown-typography-row mineru-options-row';
        const label = document.createElementNS('http://www.w3.org/1999/xhtml', 'label');
        const id = 'mktero-mineru-' + name;
        label.id = id + '-label';
        label.className = 'markdown-typography-label';
        label.setAttribute('for', id);
        label.textContent = t(labelKey);
        row.appendChild(label);
        if (name === 'isOCR') {
            ocr = createReaderSwitch(document, id, label.id);
            ocr.setAttribute('data-field', name);
            row.classList.add('markdown-typography-switch-row');
            row.appendChild(ocr);
        }
        else {
            const picker = createReaderPicker(document, {
                id, optionsID: id + '-options', label: label.textContent,
            });
            picker.trigger.setAttribute('data-field', name);
            for (const option of selectOptions[name]) {
                picker.options.appendChild(createReaderOption(document, option, t));
            }
            pickers.set(name, picker);
            row.appendChild(picker.element);
        }
        fields.appendChild(row);
    }

    addRow('scope', 'mineruOptions.source');
    if (draft.endpoint === 'local') {
        addRow('ocrMode', 'mineruOptions.mode');
    }
    else {
        addRow('modelVersion', 'preferences.conversion.mineruCloudModelLabel');
        addRow('language', 'mineruOptions.language');
        addRow('isOCR', 'mineruOptions.isOCR');
    }
    parent.appendChild(fields);

    function render() {
        for (const [name, picker] of pickers) {
            if (name === 'scope') picker.select(followDefault ? 'follow' : 'fixed');
            else picker.select(draft[name]);
        }
        ocr?.setAttribute('aria-pressed', String(draft.isOCR));
    }

    function closePicker() {
        if (!openPicker) return null;
        const { trigger } = openPicker;
        openPicker.setOpen(false);
        openPicker = null;
        return trigger;
    }

    function showPicker(picker) {
        closePicker();
        openPicker = picker;
        picker.setOpen(true);
        fitOptions(picker, backdrop);
        picker.focusSelected();
    }

    function change(name, value) {
        followDefault = name === 'scope' && value === 'follow';
        if (followDefault) draft = state.defaults;
        else if (name !== 'scope') draft = directMinerUProfile({ ...draft, [name]: value }).options;
        render();
    }

    function clicked(event) {
        // The label forwards its click to the associated button.
        if (event.target.closest('label')) return;
        const button = event.target.closest('button');
        if (button && openPicker?.options.contains(button)) {
            const trigger = closePicker();
            if (trigger.value !== button.value) change(trigger.dataset.field, button.value);
            trigger.focus();
            return;
        }
        const picker = pickers.get(button?.dataset.field);
        if (picker && picker !== openPicker) {
            showPicker(picker);
            return;
        }
        const trigger = closePicker();
        if (button === ocr) {
            change('isOCR', !draft.isOCR);
            ocr.focus();
        }
        else trigger?.focus();
    }

    function keydown(event) {
        if (openPicker?.options.contains(event.target)) {
            navigateReaderOptions(event, event.target);
            return;
        }
        const picker = pickers.get(event.target.dataset.field);
        if (picker && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            showPicker(picker);
        }
    }

    render();
    const ResizeObserverType = document.defaultView?.ResizeObserver;
    const observer = ResizeObserverType && new ResizeObserverType(() => {
        if (openPicker) fitOptions(openPicker, backdrop);
    });
    observer?.observe(backdrop);
    parent.addEventListener('click', clicked);
    fields.addEventListener('keydown', keydown);
    return {
        focus() { pickers.get('scope').trigger.focus(); },
        read() { return { followDefault, options: draft }; },
        closePicker,
        destroy() {
            observer?.disconnect();
            parent.removeEventListener('click', clicked);
            fields.removeEventListener('keydown', keydown);
            fields.remove();
        },
    };
}

function fitOptions(picker, backdrop) {
    const { trigger, options } = picker;
    const bounds = backdrop.getBoundingClientRect();
    if (!bounds.height) return;
    trigger.scrollIntoView?.({ block: 'nearest' });
    const anchor = trigger.getBoundingClientRect();
    const scale = bounds.height / (backdrop.offsetHeight || bounds.height);
    const below = (bounds.bottom - anchor.bottom) / scale - 14;
    const above = (anchor.top - bounds.top) / scale - 14;
    const upward = below < Math.min(options.scrollHeight + 2, 220) && above > below;
    options.classList.toggle('opens-above', upward);
    options.style.maxHeight = Math.max(64, Math.min(220, upward ? above : below)) + 'px';
    picker.revealActive();
}
