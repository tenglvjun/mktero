import test from 'node:test';
import assert from 'node:assert/strict';
import { directMinerUProfile, MINERU_LANGUAGES } from '../src/mineru/direct-profile.js';
import {
    mineruCloudProfilesFor, MINERU_LOCAL_PARSER_PROFILE_ID, MINERU_LOCAL_REQUEST_PROFILE_ID,
} from '../src/mineru/parser-profile.js';

const base = { endpoint: 'cloud', modelVersion: 'vlm', isOCR: true, language: 'ch' };

test('67 direct configurations have distinct keys and preserve all three defaults', () => {
    const profiles = [];
    for (const modelVersion of ['vlm', 'pipeline']) {
        for (const isOCR of [true, false]) {
            for (const language of MINERU_LANGUAGES) {
                const p = directMinerUProfile({ ...base, modelVersion, isOCR, language });
                profiles.push(p);
                assert.equal(p.file.is_ocr, isOCR);
                assert.equal(p.batch.language, language === 'ch' ? undefined : language);
                if (isOCR && language === 'ch') {
                    const old = mineruCloudProfilesFor(modelVersion);
                    assert.equal(p.cacheProfile, old.cacheProfile);
                    assert.equal(p.requestProfile, old.requestProfile);
                }
            }
        }
    }
    for (const ocrMode of ['auto', 'txt', 'ocr']) {
        const p = directMinerUProfile({ endpoint: 'local', ocrMode });
        profiles.push(p);
        if (ocrMode === 'auto') {
            assert.equal(p.cacheProfile, MINERU_LOCAL_PARSER_PROFILE_ID);
            assert.equal(p.requestProfile, MINERU_LOCAL_REQUEST_PROFILE_ID);
        }
    }
    assert.equal(new Set(profiles.map(p => p.cacheProfile)).size, 67);
    assert.equal(new Set(profiles.map(p => p.requestProfile)).size, 67);
    assert.equal(profiles.filter(p => p.historical).length, 3);
});

test('rejects foreign fields and wrong types before any network request', () => {
    for (const value of [null, { ...base, isOCR: 'false' }, { ...base, language: 'ja' },
        { ...base, callback: 'x' }, { ...base, modelVersion: 'MinerU-HTML' },
        { endpoint: 'local', ocrMode: 'ocr', language: 'en' }]) {
        assert.throws(() => directMinerUProfile(value), { code: 'MINERU_OPTIONS_INVALID' });
    }
});
