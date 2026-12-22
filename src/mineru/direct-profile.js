import {
    MINERU_CLOUD_MODEL_VERSIONS, MINERU_FILE_OPTIONS, MINERU_DOCUMENT_PIPELINE,
    normalizeMineruModelVersion,
    MINERU_LOCAL_REQUEST_PROFILE_ID, MINERU_LOCAL_PARSER_PROFILE_ID,
    mineruBatchOptionsFor, mineruCloudProfilesFor,
} from './parser-profile.js';
import { FIGURE_PIPELINE_PROFILE } from '../figures/figure-limits.js';

export const MINERU_LANGUAGES = Object.freeze([
    'ch', 'ch_server', 'en', 'japan', 'korean', 'chinese_cht', 'ta', 'te',
    'ka', 'el', 'th', 'latin', 'arabic', 'cyrillic', 'east_slavic', 'devanagari',
]);
export const MINERU_OCR_MODES = Object.freeze(['auto', 'txt', 'ocr']);

function invalidOptions() {
    return Object.assign(new TypeError('Invalid MinerU options'), { code: 'MINERU_OPTIONS_INVALID' });
}

export function directMinerUProfile(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidOptions();
    const fields = Object.keys(value);
    const hasOnly = names => fields.length === names.length && names.every(name => fields.includes(name));
    const { endpoint, modelVersion, isOCR, language, ocrMode } = value;
    if (endpoint === 'local') {
        if (!hasOnly(['endpoint', 'ocrMode']) || !MINERU_OCR_MODES.includes(ocrMode)) throw invalidOptions();
        const historical = ocrMode === 'auto';
        const withMode = id => historical ? id : JSON.stringify({ ...JSON.parse(id), ocrMode });
        return Object.freeze({
            options: Object.freeze({ endpoint, ocrMode }), historical,
            requestProfile: withMode(MINERU_LOCAL_REQUEST_PROFILE_ID),
            cacheProfile: withMode(MINERU_LOCAL_PARSER_PROFILE_ID),
        });
    }
    if (endpoint !== 'cloud' || !hasOnly(['endpoint', 'isOCR', 'language', 'modelVersion'])
        || !MINERU_CLOUD_MODEL_VERSIONS.includes(modelVersion)
        || typeof isOCR !== 'boolean' || !MINERU_LANGUAGES.includes(language)) throw invalidOptions();
    const batch = Object.freeze({
        ...mineruBatchOptionsFor(modelVersion),
        ...(language === 'ch' ? {} : { language }),
    });
    const file = Object.freeze({ ...MINERU_FILE_OPTIONS, is_ocr: isOCR });
    const historical = isOCR && language === 'ch';
    const legacy = mineruCloudProfilesFor(modelVersion);
    return Object.freeze({
        options: Object.freeze({ endpoint, modelVersion, isOCR, language }), historical, batch, file,
        requestProfile: historical ? legacy.requestProfile : JSON.stringify({ batch, file }),
        cacheProfile: historical ? legacy.cacheProfile : JSON.stringify({
            batch, file, document: MINERU_DOCUMENT_PIPELINE, figureStructure: FIGURE_PIPELINE_PROFILE,
        }),
    });
}

export function cloudProfileForCall(modelVersion, parseOptions) {
    const model = normalizeMineruModelVersion(modelVersion);
    const profile = directMinerUProfile(parseOptions === undefined
        ? { endpoint: 'cloud', modelVersion: model, isOCR: true, language: 'ch' }
        : parseOptions);
    if (profile.options.endpoint !== 'cloud'
        || (modelVersion !== undefined && model !== profile.options.modelVersion)) throw invalidOptions();
    return profile;
}

export function localProfileForCall(ocrMode = 'auto', parseOptions) {
    const profile = directMinerUProfile(parseOptions === undefined ? { endpoint: 'local', ocrMode } : parseOptions);
    if (profile.options.endpoint !== 'local') throw invalidOptions();
    return profile;
}

export function allDirectCacheProfiles() {
    const ids = [];
    for (const modelVersion of MINERU_CLOUD_MODEL_VERSIONS) {
        for (const isOCR of [true, false]) {
            for (const language of MINERU_LANGUAGES) {
                ids.push(directMinerUProfile({ endpoint: 'cloud', modelVersion, isOCR, language }).cacheProfile);
            }
        }
    }
    for (const ocrMode of MINERU_OCR_MODES) {
        ids.push(directMinerUProfile({ endpoint: 'local', ocrMode }).cacheProfile);
    }
    return Object.freeze(ids);
}
