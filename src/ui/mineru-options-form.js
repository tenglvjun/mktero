import { directMinerUProfile, MINERU_LANGUAGES, MINERU_OCR_MODES } from '../mineru/direct-profile.js';
import { MINERU_CLOUD_MODEL_VERSIONS } from '../mineru/parser-profile.js';

const selectOptions = {
    modelVersion: { values: MINERU_CLOUD_MODEL_VERSIONS, prefix: 'preferences.conversion.mineruCloudModel.' },
    language: { values: MINERU_LANGUAGES, prefix: 'mineruOptions.language.' },
    ocrMode: { values: MINERU_OCR_MODES, prefix: 'mineruOptions.mode.' },
};

export function populateMinerUSelect(select, name, t) {
    const { values, prefix } = selectOptions[name];
    select.replaceChildren();
    for (const code of values) {
        const option = select.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml', 'option');
        option.value = code;
        option.textContent = t(prefix + code);
        select.appendChild(option);
    }
}

export function mountMinerUOptions({ document, parent, value, t, onChange }) {
    const controls = {};
    const element = tag => document.createElementNS('http://www.w3.org/1999/xhtml', tag);

    function field(name, labelKey) {
        const label = element('label');
        const caption = element('span');
        caption.textContent = t(labelKey);
        const input = element(name === 'isOCR' ? 'input' : 'select');
        input.setAttribute('data-field', name);
        if (name === 'isOCR') input.type = 'checkbox';
        else populateMinerUSelect(input, name, t);
        label.append(caption, input);
        parent.appendChild(label);
        controls[name] = input;
    }

    if (value.endpoint === 'local') {
        field('ocrMode', 'mineruOptions.mode');
    }
    else {
        field('modelVersion', 'preferences.conversion.mineruCloudModelLabel');
        field('language', 'mineruOptions.language');
        field('isOCR', 'mineruOptions.isOCR');
    }

    function read() {
        if (value.endpoint === 'local') {
            return directMinerUProfile({ endpoint: 'local', ocrMode: controls.ocrMode.value }).options;
        }
        return directMinerUProfile({
            endpoint: 'cloud',
            modelVersion: controls.modelVersion.value,
            language: controls.language.value,
            isOCR: controls.isOCR.checked,
        }).options;
    }

    function set(next) {
        value = directMinerUProfile(next).options;
        for (const [name, input] of Object.entries(controls)) {
            if (name === 'isOCR') input.checked = value.isOCR;
            else {
                const option = Array.from(input.options).find(entry => entry.value === value[name]);
                option.selected = true;
            }
        }
    }

    function changed(event) {
        const name = event.target.getAttribute('data-field');
        if (controls[name] !== event.target) return;
        value = read();
        onChange(value, name);
    }

    set(value);
    parent.addEventListener('change', changed);
    return {
        read, set,
        destroy() {
            parent.removeEventListener('change', changed);
            for (const control of Object.values(controls)) control.parentNode?.remove();
        },
    };
}
