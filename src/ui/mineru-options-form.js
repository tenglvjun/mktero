import { directMinerUProfile, MINERU_LANGUAGES, MINERU_OCR_MODES } from '../mineru/direct-profile.js';
import { MINERU_CLOUD_MODEL_VERSIONS } from '../mineru/parser-profile.js';

export function mountMinerUOptions({ document, parent, value, includeModel = false, t, onChange }) {
    const controls = {};
    const element = tag => document.createElementNS('http://www.w3.org/1999/xhtml', tag);

    function field(name, labelKey, options, prefix) {
        const label = element('label');
        const caption = element('span');
        caption.textContent = t(labelKey);
        const input = element(options ? 'select' : 'input');
        input.setAttribute('data-field', name);
        if (options) {
            for (const code of options) {
                const option = element('option');
                option.value = code;
                option.textContent = t(prefix + code);
                input.appendChild(option);
            }
        }
        else input.type = 'checkbox';
        label.append(caption, input);
        parent.appendChild(label);
        controls[name] = input;
    }

    if (value.endpoint === 'local') {
        field('ocrMode', 'mineruOptions.mode', MINERU_OCR_MODES, 'mineruOptions.mode.');
    }
    else {
        if (includeModel) {
            field('modelVersion', 'preferences.conversion.mineruCloudModelLabel',
                MINERU_CLOUD_MODEL_VERSIONS, 'preferences.conversion.mineruCloudModel.');
        }
        field('language', 'mineruOptions.language', MINERU_LANGUAGES, 'mineruOptions.language.');
        field('isOCR', 'mineruOptions.isOCR');
    }

    function read() {
        if (value.endpoint === 'local') {
            return directMinerUProfile({ endpoint: 'local', ocrMode: controls.ocrMode.value }).options;
        }
        return directMinerUProfile({
            endpoint: 'cloud',
            modelVersion: includeModel ? controls.modelVersion.value : value.modelVersion,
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
