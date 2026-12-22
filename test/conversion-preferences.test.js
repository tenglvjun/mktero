import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CONVERSION_PROVIDER_MINERU,
    CONVERSION_PROVIDER_MISTRAL,
    CONVERSION_PROVIDER_PREF,
    getConversionProvider,
    getMinerUApiKey,
    getMinerUCacheEnabled,
    getMinerUEndpoint,
    getMinerULocalApiBase,
    getMinerULocalApiKey,
    getMistralApiKey,
    MINERU_API_KEY_PREF,
    MINERU_CACHE_ENABLED_PREF,
    MINERU_CLOUD_MODEL_VERSION_PREF,
    MINERU_CLOUD_IS_OCR_PREF,
    MINERU_CLOUD_LANGUAGE_PREF,
    MINERU_LOCAL_OCR_MODE_PREF,
    MINERU_ENDPOINT_PREF,
    MINERU_LOCAL_API_BASE_PREF,
    MINERU_LOCAL_API_KEY_PREF,
    MISTRAL_API_KEY_PREF,
    getMinerUCloudModelVersion,
    getMinerUDefaults,
    normalizeConversionProvider,
    normalizeMinerUCloudModelVersion,
    normalizeMinerUEndpoint,
    observeConversionProfile,
} from '../src/config/conversion-preferences.js';

test('normalizes conversion providers to the supported values', () => {
    assert.equal(
        normalizeConversionProvider(CONVERSION_PROVIDER_MINERU),
        CONVERSION_PROVIDER_MINERU
    );
    assert.equal(
        normalizeConversionProvider(` ${CONVERSION_PROVIDER_MISTRAL} `),
        CONVERSION_PROVIDER_MISTRAL
    );
    assert.equal(normalizeConversionProvider('unsupported'), 'mktero');
    assert.equal(normalizeConversionProvider(undefined), 'mktero');
});

test('reads the selected conversion provider from global Zotero preferences', () => {
    const calls = [];
    const zotero = {
        Prefs: {
            get(key, global) {
                calls.push({ key, global });
                return key === CONVERSION_PROVIDER_PREF ? 'mistral' : '';
            },
        },
    };

    assert.equal(getConversionProvider(zotero), 'mistral');
    assert.deepEqual(calls, [{ key: CONVERSION_PROVIDER_PREF, global: true }]);
    assert.equal(
        getConversionProvider({ Prefs: { get: () => 'unsupported' } }),
        'mktero'
    );
    assert.equal(
        getConversionProvider({ Prefs: { get: () => undefined } }),
        'mktero'
    );
});

test('refreshes Markdown readiness when the conversion profile changes', () => {
    const observers = [];
    const zotero = {
        Prefs: {
            registerObserver(pref, onChange, global) {
                const observer = { pref, onChange, global };
                observers.push(observer);
                return observer;
            },
            unregisterObserver(observer) {
                observer.removed = true;
            },
        },
    };
    const changes = [];
    const stop = observeConversionProfile(zotero, () => changes.push('changed'));

    assert.deepEqual(observers.map(observer => observer.pref), [
        CONVERSION_PROVIDER_PREF,
        MINERU_ENDPOINT_PREF,
        MINERU_CLOUD_MODEL_VERSION_PREF,
        MINERU_CLOUD_IS_OCR_PREF,
        MINERU_CLOUD_LANGUAGE_PREF,
        MINERU_LOCAL_OCR_MODE_PREF,
    ]);
    assert.equal(observers.every(observer => observer.global === true), true);
    observers[0].onChange();
    observers[1].onChange('local');
    observers[2].onChange('pipeline');
    observers[3].onChange(false);
    observers[4].onChange('en');
    observers[5].onChange('txt');
    stop();

    assert.deepEqual(changes, Array(6).fill('changed'));
    assert.equal(observers.every(observer => observer.removed === true), true);
    assert.equal(typeof observeConversionProfile({}, () => {}), 'function');
});

test('defaults the MinerU cloud model to vlm and ignores unknown values', () => {
    assert.equal(normalizeMinerUCloudModelVersion('vlm'), 'vlm');
    assert.equal(normalizeMinerUCloudModelVersion(' pipeline '), 'pipeline');
    assert.equal(normalizeMinerUCloudModelVersion('hybrid'), 'vlm');
    assert.equal(normalizeMinerUCloudModelVersion(''), 'vlm');
    assert.equal(normalizeMinerUCloudModelVersion(undefined), 'vlm');
});

test('reads the MinerU cloud model from global Zotero preferences', () => {
    const calls = [];
    const zotero = {
        Prefs: {
            get(key, global) {
                calls.push({ key, global });
                return key === MINERU_CLOUD_MODEL_VERSION_PREF ? 'pipeline' : '';
            },
        },
    };

    assert.equal(getMinerUCloudModelVersion(zotero), 'pipeline');
    assert.deepEqual(calls, [
        { key: MINERU_CLOUD_MODEL_VERSION_PREF, global: true },
    ]);
    assert.equal(
        getMinerUCloudModelVersion({ Prefs: { get: () => 'unsupported' } }),
        'vlm'
    );
    assert.equal(getMinerUCloudModelVersion({}), 'vlm');
});

test('reads and trims independent MinerU and Mistral API keys', () => {
    const calls = [];
    const zotero = {
        Prefs: {
            get(key, global) {
                calls.push({ key, global });
                return key === MINERU_API_KEY_PREF
                    ? '  mineru-secret  '
                    : '  mistral-secret  ';
            },
        },
    };

    assert.equal(getMinerUApiKey(zotero), 'mineru-secret');
    assert.equal(getMistralApiKey(zotero), 'mistral-secret');
    assert.deepEqual(calls, [
        { key: MINERU_API_KEY_PREF, global: true },
        { key: MISTRAL_API_KEY_PREF, global: true },
    ]);
});

test('defaults cache reuse to enabled unless explicitly disabled', () => {
    const calls = [];
    const zotero = {
        Prefs: {
            get(key, global) {
                calls.push({ key, global });
                return false;
            },
        },
    };

    assert.equal(getMinerUCacheEnabled(zotero), false);
    assert.deepEqual(calls, [{ key: MINERU_CACHE_ENABLED_PREF, global: true }]);
    assert.equal(
        getMinerUCacheEnabled({ Prefs: { get: () => undefined } }),
        true
    );
});

test('keeps the MinerU local endpoint separate from the cloud token', () => {
    assert.equal(normalizeMinerUEndpoint('local'), 'local');
    assert.equal(normalizeMinerUEndpoint('unsupported'), 'cloud');
    const values = new Map([
        [MINERU_ENDPOINT_PREF, 'local'],
        [MINERU_LOCAL_API_BASE_PREF, ' http://10.0.0.8:8000 '],
        [MINERU_LOCAL_API_KEY_PREF, ' local-secret '],
    ]);
    const zotero = {
        Prefs: { get: key => values.get(key) },
    };

    assert.equal(getMinerUEndpoint(zotero), 'local');
    assert.equal(getMinerULocalApiBase(zotero), 'http://10.0.0.8:8000');
    assert.equal(getMinerULocalApiKey(zotero), 'local-secret');
    assert.equal(
        getMinerULocalApiBase({ Prefs: { get: () => '' } }),
        'http://127.0.0.1:8000'
    );
});

test('defaults preserve boolean false and separate local mode from cloud language', () => {
    const prefs = new Map([
        ['extensions.mktero.mineruCloudIsOCR', false],
        ['extensions.mktero.mineruCloudLanguage', 'japan'],
        ['extensions.mktero.mineruLocalOCRMode', 'ocr'],
    ]);
    const zotero = { Prefs: { get: key => prefs.get(key) } };
    assert.deepEqual(getMinerUDefaults(zotero, 'cloud'), {
        endpoint: 'cloud', modelVersion: 'vlm', isOCR: false, language: 'japan',
    });
    assert.deepEqual(getMinerUDefaults(zotero, 'local'), { endpoint: 'local', ocrMode: 'ocr' });
    prefs.set('extensions.mktero.mineruCloudIsOCR', 'false');
    prefs.set('extensions.mktero.mineruCloudLanguage', 'zz');
    assert.equal(getMinerUDefaults(zotero, 'cloud').isOCR, true);
    assert.equal(getMinerUDefaults(zotero, 'cloud').language, 'ch');
});
