import { FIGURE_PIPELINE_PROFILE } from '../figures/figure-limits.js';

export const MISTRAL_OCR_MODEL_ID = 'mistral-ocr-4-1';

export const MISTRAL_OCR_REQUEST_OPTIONS = Object.freeze({
    include_blocks: true,
    include_image_base64: true,
    table_format: 'markdown',
});

// Keep every behavior that affects the extracted document in the cache identity.
const PREVIOUS_PARSER_OPTIONS = Object.freeze({
    provider: 'mistral',
    model: MISTRAL_OCR_MODEL_ID,
    request: MISTRAL_OCR_REQUEST_OPTIONS,
    headerFooter: 'edge-filter-v5-retain-chrome-ranges',
    textFlow: 'same-and-cross-page-column-continuation-v3',
    resultAdapter: 'mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts',
    sourceMap: 'pixel-bbox-0-1000-v1',
    figureStructure: 'figure-region-v14',
    figureCoordinateFrame: 'unverified-preserve-v1',
});

const LABEL_RECOVERY_PARSER_OPTIONS = Object.freeze({
    ...PREVIOUS_PARSER_OPTIONS,
    figureLabelRecovery: 'verified-pdf-image-v1',
});

const FIGURE_CAPTION_SHIFT_PARSER_OPTIONS = Object.freeze({
    ...LABEL_RECOVERY_PARSER_OPTIONS,
    figureCaptions: 'shifted-panel-run-v1',
});

const FIGURE_PANEL_PAIR_PARSER_OPTIONS = Object.freeze({
    ...FIGURE_CAPTION_SHIFT_PARSER_OPTIONS,
    figureCaptions: 'panel-pair-captions-v2',
});

const PUBLISHER_COPYRIGHT_PARSER_OPTIONS = Object.freeze({
    ...FIGURE_PANEL_PAIR_PARSER_OPTIONS,
    headerFooter: 'edge-filter-v6-publisher-copyright',
    textFlow: 'same-and-cross-page-column-continuation-v4',
});

// Shipped v14 cache identity. Keep this literal so a profile bump cannot rewrite it.
export const MISTRAL_FIGURE_REGION_V14_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v5-retain-chrome-ranges","textFlow":"same-and-cross-page-column-continuation-v3","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v14","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

// Shipped v16 cache identity. Keep this literal so a profile bump cannot rewrite it.
export const MISTRAL_FIGURE_REGION_V16_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v16","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}}';

// Shipped v15 cache identity. Keep this literal so a profile bump cannot rewrite it.
export const MISTRAL_FIGURE_REGION_V15_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v15","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}}';

// The last shipped identity before embedded-image recovery.
export const MISTRAL_FIGURE_REGION_V17_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v17","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

// Preserve the embedded-image test build's correction identity.
export const MISTRAL_FIGURE_REGION_V18_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v18","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

// Preserve corrections from before cross-page caption recovery.
export const MISTRAL_FIGURE_REGION_V19_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v19","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

export const MISTRAL_FIGURE_REGION_V20_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v20","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

// The identity before the shared-legend panel-label repair. Kept as a literal
// so corrections made under it stay reachable after the profile bump.
export const MISTRAL_FIGURE_REGION_V21_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v21","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

// The shared figure-profile bump for the bounded PDF caption protection. The
// document identity did not change, only the figure structure version.
export const MISTRAL_FIGURE_REGION_V24_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v24","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

// The last shipped identity before the verified multi-row caption grid.
export const MISTRAL_FIGURE_REGION_V23_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v23","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

export const MISTRAL_FIGURE_REGION_V22_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v22","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

// Keep the last figure profile literal so existing corrections stay reachable.
export const MISTRAL_FIGURE_REGION_V25_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v25","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

// The identity before the unified shared-group and complete-caption repair.
// Kept as a literal so corrections made under it stay reachable.
export const MISTRAL_FIGURE_REGION_V26_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v26","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

export const MISTRAL_FIGURE_REGION_V27_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v27","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

export const MISTRAL_FIGURE_REGION_V28_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v28","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

export const MISTRAL_FIGURE_REGION_V29_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v29","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';
export const MISTRAL_FIGURE_REGION_V30_PARSER_PROFILE_ID = '{"provider":"mistral","model":"mistral-ocr-4-1","request":{"include_blocks":true,"include_image_base64":true,"table_format":"markdown"},"headerFooter":"edge-filter-v6-publisher-copyright","textFlow":"same-and-cross-page-column-continuation-v4","resultAdapter":"mistral-ocr-result-v11-retain-page-chrome-ranges-text-flow-figure-layouts","sourceMap":"pixel-bbox-0-1000-v1","figureStructure":"figure-region-v30","figureCoordinateFrame":"unverified-preserve-v1","figureLabelRecovery":"verified-pdf-image-v1","figureCaptions":"panel-pair-captions-v2","figureReadingOrder":"verified-pdf-title-order-v1"}';

export const MISTRAL_PREVIOUS_PARSER_PROFILE_IDS = Object.freeze([
    MISTRAL_FIGURE_REGION_V30_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V29_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V28_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V27_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V26_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V25_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V24_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V23_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V22_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V21_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V20_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V19_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V18_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V17_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V16_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V15_PARSER_PROFILE_ID,
    MISTRAL_FIGURE_REGION_V14_PARSER_PROFILE_ID,
    JSON.stringify({
        ...FIGURE_PANEL_PAIR_PARSER_OPTIONS,
        figureStructure: 'figure-region-v15',
        figureReadingOrder: 'verified-pdf-title-order-v1',
    }),
    JSON.stringify({
        ...FIGURE_CAPTION_SHIFT_PARSER_OPTIONS,
        figureReadingOrder: 'verified-pdf-title-order-v1',
    }),
    JSON.stringify({
        ...LABEL_RECOVERY_PARSER_OPTIONS,
        figureReadingOrder: 'verified-pdf-title-order-v1',
    }),
    JSON.stringify(LABEL_RECOVERY_PARSER_OPTIONS), JSON.stringify(PREVIOUS_PARSER_OPTIONS),
]);

export const MISTRAL_PARSER_PROFILE_ID = JSON.stringify({
    ...PUBLISHER_COPYRIGHT_PARSER_OPTIONS,
    figureStructure: FIGURE_PIPELINE_PROFILE,
    figureReadingOrder: 'verified-pdf-title-order-v1',
});

// A text-flow change is already baked into cached Markdown. Reusing an older
// profile would keep a copyright notice embedded in the sentence it split.
export const MISTRAL_COMPATIBLE_CACHE_PROFILE_IDS = Object.freeze(
    MISTRAL_PREVIOUS_PARSER_PROFILE_IDS.filter(profile => {
        try {
            const parsed = JSON.parse(profile);
            return parsed.textFlow === PUBLISHER_COPYRIGHT_PARSER_OPTIONS.textFlow
                && parsed.headerFooter === PUBLISHER_COPYRIGHT_PARSER_OPTIONS.headerFooter
                && parsed.figureStructure === FIGURE_PIPELINE_PROFILE;
        }
        catch {
            return false;
        }
    })
);
