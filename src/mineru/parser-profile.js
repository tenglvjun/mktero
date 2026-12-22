import { FIGURE_PIPELINE_PROFILE } from '../figures/figure-limits.js';

export const MINERU_BATCH_OPTIONS = Object.freeze({
    model_version: 'vlm',
    enable_formula: true,
    enable_table: true,
});

export const MINERU_FILE_OPTIONS = Object.freeze({
    is_ocr: true,
});

const VERIFIED_VLM_FIGURE_LAYOUT_OPTIONS = Object.freeze({
    backend: 'vlm',
    versions: Object.freeze(['3.4.5']),
    unit: 'pdf-user-unit',
});

export const MINERU_FIGURE_LAYOUT_OPTIONS = Object.freeze({
    backends: Object.freeze(['vlm', 'hybrid']),
    versions: Object.freeze(['3.4.4', '3.4.5']),
    unit: 'pdf-user-unit',
});

const PREVIOUS_SOURCE_MAP_OPTIONS = Object.freeze({
    textMatching: 'exact-then-academic-v2',
    figurePanels: 'same-page-horizontal-or-labeled-vertical-ab-v2',
    figureLayouts: 'same-page-image-group-layout-v1',
    textFlow: 'cross-page-continuation-v1',
    prose: 'unclosed-parenthetical-comma-v1',
    columns: 'same-page-two-column-reading-order-v6',
    blockFlow: 'misplaced-code-page-order-v2',
    chrome: 'page-edge-repeated-v1',
    figureStructure: 'figure-region-v14',
    figureLayout: VERIFIED_VLM_FIGURE_LAYOUT_OPTIONS,
});

const LABEL_RECOVERY_SOURCE_MAP_OPTIONS = Object.freeze({
    ...PREVIOUS_SOURCE_MAP_OPTIONS,
    figureLabelRecovery: 'verified-pdf-image-v1',
});

const READING_ORDER_SOURCE_MAP_OPTIONS = Object.freeze({
    ...LABEL_RECOVERY_SOURCE_MAP_OPTIONS,
    figureReadingOrder: 'verified-pdf-title-order-v1',
});

const FIGURE_LAYOUT_SOURCE_MAP_OPTIONS = Object.freeze({
    ...READING_ORDER_SOURCE_MAP_OPTIONS,
    figureLayout: MINERU_FIGURE_LAYOUT_OPTIONS,
});

const EMBEDDED_CAPTION_SOURCE_MAP_OPTIONS = Object.freeze({
    ...FIGURE_LAYOUT_SOURCE_MAP_OPTIONS,
    embeddedCaptions: 'trailing-figure-caption-v1',
});

const TEXT_MATCHING_SOURCE_MAP_OPTIONS = Object.freeze({
    ...EMBEDDED_CAPTION_SOURCE_MAP_OPTIONS,
    textMatching: 'exact-then-academic-v4',
});

const STANDALONE_LINK_SOURCE_MAP_OPTIONS = Object.freeze({
    ...TEXT_MATCHING_SOURCE_MAP_OPTIONS,
    standaloneLinks: 'bare-address-lines-v1',
});

const FIGURE_TABLE_SOURCE_MAP_OPTIONS = Object.freeze({
    ...STANDALONE_LINK_SOURCE_MAP_OPTIONS,
    figureTables: 'figure-captioned-tables-v1',
});

const FIGURE_CAPTION_SHIFT_SOURCE_MAP_OPTIONS = Object.freeze({
    ...FIGURE_TABLE_SOURCE_MAP_OPTIONS,
    figureCaptions: 'shifted-panel-run-v1',
});

const FIGURE_PANEL_PAIR_SOURCE_MAP_OPTIONS = Object.freeze({
    ...FIGURE_CAPTION_SHIFT_SOURCE_MAP_OPTIONS,
    figureCaptions: 'panel-pair-captions-v2',
});

const PAGE_BANNER_TEXT_FLOW_SOURCE_MAP_OPTIONS = Object.freeze({
    ...FIGURE_PANEL_PAIR_SOURCE_MAP_OPTIONS,
    textFlow: 'cross-page-continuation-v2',
    figureStructure: 'figure-region-v15',
});

// The Markdown heuristics before the document IR. The last of them shipped as
// the v17 identity below and is kept for corrected revisions only.

// Shipped v17 cache identity: the last profile that rewrote MinerU's full.md.
// Keep this literal so a profile bump cannot rewrite it.
export const MINERU_FIGURE_REGION_V17_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"sourceMap":{"textMatching":"exact-then-academic-v4","figurePanels":"same-page-horizontal-or-labeled-vertical-ab-v2","figureLayouts":"same-page-image-group-layout-v1","textFlow":"cross-page-continuation-v3","prose":"unclosed-parenthetical-comma-v1","columns":"same-page-two-column-reading-order-v6","blockFlow":"misplaced-code-page-order-v2","chrome":"publisher-copyright-cluster-v1","figureStructure":"figure-region-v17","figureLayout":{"backends":["vlm","hybrid"],"versions":["3.4.4","3.4.5"],"unit":"pdf-user-unit"},"figureLabelRecovery":"verified-pdf-image-v1","figureReadingOrder":"verified-pdf-title-order-v1","embeddedCaptions":"trailing-figure-caption-v1","standaloneLinks":"bare-address-lines-v1","figureTables":"figure-captioned-tables-v1","figureCaptions":"panel-pair-captions-v2"}}';

// Shipped v14 cache identity. Keep this literal so a profile bump cannot rewrite it.
export const MINERU_FIGURE_REGION_V14_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"sourceMap":{"textMatching":"exact-then-academic-v4","figurePanels":"same-page-horizontal-or-labeled-vertical-ab-v2","figureLayouts":"same-page-image-group-layout-v1","textFlow":"cross-page-continuation-v2","prose":"unclosed-parenthetical-comma-v1","columns":"same-page-two-column-reading-order-v6","blockFlow":"misplaced-code-page-order-v2","chrome":"page-edge-repeated-v1","figureStructure":"figure-region-v14","figureLayout":{"backends":["vlm","hybrid"],"versions":["3.4.4","3.4.5"],"unit":"pdf-user-unit"},"figureLabelRecovery":"verified-pdf-image-v1","figureReadingOrder":"verified-pdf-title-order-v1","embeddedCaptions":"trailing-figure-caption-v1","standaloneLinks":"bare-address-lines-v1","figureTables":"figure-captioned-tables-v1","figureCaptions":"panel-pair-captions-v2"}}';

// Shipped v16 cache identity. Keep this literal so a profile bump cannot rewrite it.
export const MINERU_FIGURE_REGION_V16_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"sourceMap":{"textMatching":"exact-then-academic-v4","figurePanels":"same-page-horizontal-or-labeled-vertical-ab-v2","figureLayouts":"same-page-image-group-layout-v1","textFlow":"cross-page-continuation-v3","prose":"unclosed-parenthetical-comma-v1","columns":"same-page-two-column-reading-order-v6","blockFlow":"misplaced-code-page-order-v2","chrome":"publisher-copyright-cluster-v1","figureStructure":"figure-region-v16","figureLayout":{"backends":["vlm","hybrid"],"versions":["3.4.4","3.4.5"],"unit":"pdf-user-unit"},"figureLabelRecovery":"verified-pdf-image-v1","figureReadingOrder":"verified-pdf-title-order-v1","embeddedCaptions":"trailing-figure-caption-v1","standaloneLinks":"bare-address-lines-v1","figureTables":"figure-captioned-tables-v1","figureCaptions":"panel-pair-captions-v2"}}';

// Shipped v15 cache identity. Keep this literal so a profile bump cannot rewrite it.
export const MINERU_FIGURE_REGION_V15_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"sourceMap":{"textMatching":"exact-then-academic-v4","figurePanels":"same-page-horizontal-or-labeled-vertical-ab-v2","figureLayouts":"same-page-image-group-layout-v1","textFlow":"cross-page-continuation-v3","prose":"unclosed-parenthetical-comma-v1","columns":"same-page-two-column-reading-order-v6","blockFlow":"misplaced-code-page-order-v2","chrome":"publisher-copyright-cluster-v1","figureStructure":"figure-region-v15","figureLayout":{"backends":["vlm","hybrid"],"versions":["3.4.4","3.4.5"],"unit":"pdf-user-unit"},"figureLabelRecovery":"verified-pdf-image-v1","figureReadingOrder":"verified-pdf-title-order-v1","embeddedCaptions":"trailing-figure-caption-v1","standaloneLinks":"bare-address-lines-v1","figureTables":"figure-captioned-tables-v1","figureCaptions":"panel-pair-captions-v2"}}';

// Markdown cached by an earlier profile came from the full.md heuristics, so
// no earlier profile is reused for reading. A document cached by an earlier
// profile is converted again, from the raw result store when it has one.
export const MINERU_COMPATIBLE_CACHE_PROFILE_IDS = Object.freeze([]);

// Shipped document-IR cache identities. Keep these literals so a profile bump
// cannot make stored corrections or translations unreachable.
export const MINERU_DOCUMENT_IR_V30_FIGURE_V30_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v30","figureStructure":"figure-region-v30"}';
export const MINERU_DOCUMENT_IR_V31_FIGURE_V30_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v31","figureStructure":"figure-region-v30"}';
export const MINERU_DOCUMENT_IR_V32_FIGURE_V30_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v32","figureStructure":"figure-region-v30"}';
export const MINERU_DOCUMENT_IR_V29_FIGURE_V29_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v29","figureStructure":"figure-region-v29"}';
export const MINERU_DOCUMENT_IR_V28_FIGURE_V29_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v28","figureStructure":"figure-region-v29"}';
export const MINERU_DOCUMENT_IR_V27_FIGURE_V29_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v27","figureStructure":"figure-region-v29"}';
export const MINERU_DOCUMENT_IR_V26_FIGURE_V29_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v26","figureStructure":"figure-region-v29"}';
export const MINERU_DOCUMENT_IR_V25_FIGURE_V28_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v25","figureStructure":"figure-region-v28"}';
export const MINERU_DOCUMENT_IR_V24_FIGURE_V27_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v24","figureStructure":"figure-region-v27"}';
export const MINERU_DOCUMENT_IR_V23_FIGURE_V27_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v23","figureStructure":"figure-region-v27"}';
export const MINERU_DOCUMENT_IR_V22_FIGURE_V27_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v22","figureStructure":"figure-region-v27"}';
export const MINERU_DOCUMENT_IR_V21_FIGURE_V26_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v21","figureStructure":"figure-region-v26"}';
export const MINERU_DOCUMENT_IR_V20_FIGURE_V25_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v20","figureStructure":"figure-region-v25"}';
export const MINERU_DOCUMENT_IR_V19_FIGURE_V24_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v19","figureStructure":"figure-region-v24"}';
export const MINERU_DOCUMENT_IR_V18_FIGURE_V23_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v18","figureStructure":"figure-region-v23"}';
export const MINERU_DOCUMENT_IR_V17_FIGURE_V22_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v17","figureStructure":"figure-region-v22"}';
export const MINERU_DOCUMENT_IR_V15_FIGURE_V20_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v15","figureStructure":"figure-region-v20"}';
export const MINERU_DOCUMENT_IR_V14_FIGURE_V20_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v14","figureStructure":"figure-region-v20"}';
// The identity before the shared-legend panel-label repair. Corrections made
// under it must stay reachable, so it is a literal, not a computed string.
export const MINERU_DOCUMENT_IR_V16_FIGURE_V21_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v16","figureStructure":"figure-region-v21"}';
export const MINERU_DOCUMENT_IR_V13_FIGURE_V20_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v13","figureStructure":"figure-region-v20"}';
export const MINERU_DOCUMENT_IR_V13_FIGURE_V19_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v13","figureStructure":"figure-region-v19"}';
export const MINERU_DOCUMENT_IR_V12_FIGURE_V19_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v12","figureStructure":"figure-region-v19"}';
export const MINERU_DOCUMENT_IR_V12_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v12","figureStructure":"figure-region-v17"}';
export const MINERU_DOCUMENT_IR_V11_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v11","figureStructure":"figure-region-v17"}';
export const MINERU_DOCUMENT_IR_V10_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v10","figureStructure":"figure-region-v17"}';
export const MINERU_DOCUMENT_IR_V9_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v9","figureStructure":"figure-region-v17"}';
export const MINERU_DOCUMENT_IR_V8_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v8","figureStructure":"figure-region-v17"}';

// Local test builds also keep their correction identity after a figure fix.
export const MINERU_FIGURE_REGION_V18_PARSER_PROFILE_ID = '{"batch":{"model_version":"vlm","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v12","figureStructure":"figure-region-v18"}';

export const MINERU_PREVIOUS_PARSER_PROFILE_IDS = Object.freeze([
    MINERU_DOCUMENT_IR_V32_FIGURE_V30_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V31_FIGURE_V30_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V30_FIGURE_V30_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V29_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V28_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V27_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V26_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V25_FIGURE_V28_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V24_FIGURE_V27_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V23_FIGURE_V27_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V22_FIGURE_V27_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V21_FIGURE_V26_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V20_FIGURE_V25_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V19_FIGURE_V24_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V18_FIGURE_V23_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V17_FIGURE_V22_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V16_FIGURE_V21_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V15_FIGURE_V20_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V14_FIGURE_V20_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V13_FIGURE_V20_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V13_FIGURE_V19_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V12_FIGURE_V19_PARSER_PROFILE_ID,
    MINERU_FIGURE_REGION_V18_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V12_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V11_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V10_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V9_PARSER_PROFILE_ID,
    MINERU_DOCUMENT_IR_V8_PARSER_PROFILE_ID,
    MINERU_FIGURE_REGION_V17_PARSER_PROFILE_ID,
    MINERU_FIGURE_REGION_V16_PARSER_PROFILE_ID,
    MINERU_FIGURE_REGION_V15_PARSER_PROFILE_ID,
    MINERU_FIGURE_REGION_V14_PARSER_PROFILE_ID,
    ...[
        PAGE_BANNER_TEXT_FLOW_SOURCE_MAP_OPTIONS,
        FIGURE_PANEL_PAIR_SOURCE_MAP_OPTIONS, FIGURE_CAPTION_SHIFT_SOURCE_MAP_OPTIONS,
        FIGURE_TABLE_SOURCE_MAP_OPTIONS,
        STANDALONE_LINK_SOURCE_MAP_OPTIONS,
        TEXT_MATCHING_SOURCE_MAP_OPTIONS,
        EMBEDDED_CAPTION_SOURCE_MAP_OPTIONS, FIGURE_LAYOUT_SOURCE_MAP_OPTIONS,
        READING_ORDER_SOURCE_MAP_OPTIONS, LABEL_RECOVERY_SOURCE_MAP_OPTIONS,
        PREVIOUS_SOURCE_MAP_OPTIONS,
    ].map(sourceMap => JSON.stringify({
        batch: MINERU_BATCH_OPTIONS,
        file: MINERU_FILE_OPTIONS,
        sourceMap,
    })),
]);

// How Mktero reads a MinerU result into its reading document. Bump it with
// any change to the document IR or its Markdown.
export const MINERU_DOCUMENT_PIPELINE = 'mineru-document-ir-v33';

export const MINERU_PARSER_PROFILE_ID = JSON.stringify({
    batch: MINERU_BATCH_OPTIONS,
    file: MINERU_FILE_OPTIONS,
    document: MINERU_DOCUMENT_PIPELINE,
    figureStructure: FIGURE_PIPELINE_PROFILE,
});

// Identifies what MinerU was asked to produce, independent of how Mktero
// reads the result. It keys the raw-result store, so a document-pipeline
// change reuses stored results while a request change does not.
export const MINERU_REQUEST_PROFILE_ID = JSON.stringify({
    batch: MINERU_BATCH_OPTIONS,
    file: MINERU_FILE_OPTIONS,
});

// Direct MinerU cloud can submit either batch model. `vlm` is the historical
// identity above, byte for byte, so every entry written before model selection
// stays readable. `pipeline` derives its own request and cache identities from
// the same document and figure versions, so neither model can read the other's
// result.
export const MINERU_CLOUD_MODEL_VERSIONS = Object.freeze(['vlm', 'pipeline']);

// Keep Pipeline's shipped identity separate from the VLM correction history.
export const MINERU_PIPELINE_DOCUMENT_IR_V30_FIGURE_V30_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v30","figureStructure":"figure-region-v30"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V31_FIGURE_V30_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v31","figureStructure":"figure-region-v30"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V32_FIGURE_V30_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v32","figureStructure":"figure-region-v30"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V29_FIGURE_V29_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v29","figureStructure":"figure-region-v29"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V28_FIGURE_V29_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v28","figureStructure":"figure-region-v29"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V27_FIGURE_V29_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v27","figureStructure":"figure-region-v29"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V26_FIGURE_V29_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v26","figureStructure":"figure-region-v29"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V25_FIGURE_V28_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v25","figureStructure":"figure-region-v28"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V24_FIGURE_V27_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v24","figureStructure":"figure-region-v27"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V23_FIGURE_V27_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v23","figureStructure":"figure-region-v27"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V22_FIGURE_V27_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v22","figureStructure":"figure-region-v27"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V21_FIGURE_V26_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v21","figureStructure":"figure-region-v26"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V20_FIGURE_V25_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v20","figureStructure":"figure-region-v25"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V19_FIGURE_V24_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v19","figureStructure":"figure-region-v24"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V18_FIGURE_V23_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v18","figureStructure":"figure-region-v23"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V17_FIGURE_V22_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v17","figureStructure":"figure-region-v22"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V15_FIGURE_V20_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v15","figureStructure":"figure-region-v20"}';
// Pipeline's identity before the shared-legend panel-label repair.
export const MINERU_PIPELINE_DOCUMENT_IR_V16_FIGURE_V21_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v16","figureStructure":"figure-region-v21"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V14_FIGURE_V20_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v14","figureStructure":"figure-region-v20"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V13_FIGURE_V20_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v13","figureStructure":"figure-region-v20"}';
export const MINERU_PIPELINE_DOCUMENT_IR_V13_FIGURE_V19_PARSER_PROFILE_ID = '{"batch":{"model_version":"pipeline","enable_formula":true,"enable_table":true},"file":{"is_ocr":true},"document":"mineru-document-ir-v13","figureStructure":"figure-region-v19"}';

export const MINERU_PIPELINE_PREVIOUS_PARSER_PROFILE_IDS = Object.freeze([
    MINERU_PIPELINE_DOCUMENT_IR_V32_FIGURE_V30_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V31_FIGURE_V30_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V30_FIGURE_V30_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V29_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V28_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V27_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V26_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V25_FIGURE_V28_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V24_FIGURE_V27_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V23_FIGURE_V27_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V22_FIGURE_V27_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V21_FIGURE_V26_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V20_FIGURE_V25_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V19_FIGURE_V24_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V18_FIGURE_V23_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V17_FIGURE_V22_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V16_FIGURE_V21_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V15_FIGURE_V20_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V14_FIGURE_V20_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V13_FIGURE_V20_PARSER_PROFILE_ID,
    MINERU_PIPELINE_DOCUMENT_IR_V13_FIGURE_V19_PARSER_PROFILE_ID,
]);

function cloudBatchOptions(modelVersion) {
    return Object.freeze({
        ...MINERU_BATCH_OPTIONS,
        model_version: modelVersion,
    });
}

const MINERU_CLOUD_CACHE_PROFILES = Object.freeze({
    vlm: MINERU_PARSER_PROFILE_ID,
    pipeline: JSON.stringify({
        batch: cloudBatchOptions('pipeline'),
        file: MINERU_FILE_OPTIONS,
        document: MINERU_DOCUMENT_PIPELINE,
        figureStructure: FIGURE_PIPELINE_PROFILE,
    }),
});

const MINERU_CLOUD_REQUEST_PROFILES = Object.freeze({
    vlm: MINERU_REQUEST_PROFILE_ID,
    pipeline: JSON.stringify({
        batch: cloudBatchOptions('pipeline'),
        file: MINERU_FILE_OPTIONS,
    }),
});

// Only the two batch models are accepted. An omitted value means the
// historical vlm model; an explicit null is not an omission, it is a caller
// bug, so it is refused like any other unknown model instead of being guessed.
export function normalizeMineruModelVersion(modelVersion) {
    if (modelVersion === undefined) return 'vlm';
    if (MINERU_CLOUD_MODEL_VERSIONS.includes(modelVersion)) return modelVersion;
    const error = new TypeError(
        'The MinerU model must be one of: '
        + MINERU_CLOUD_MODEL_VERSIONS.join(', ')
    );
    error.code = 'MINERU_UNKNOWN_MODEL';
    throw error;
}

/** The batch options one cloud model is requested with. */
export function mineruBatchOptionsFor(modelVersion = 'vlm') {
    return cloudBatchOptions(normalizeMineruModelVersion(modelVersion));
}

/** The cache and raw-result identities one cloud model owns. */
export function mineruCloudProfilesFor(modelVersion = 'vlm') {
    const model = normalizeMineruModelVersion(modelVersion);
    return Object.freeze({
        modelVersion: model,
        cacheProfile: MINERU_CLOUD_CACHE_PROFILES[model],
        requestProfile: MINERU_CLOUD_REQUEST_PROFILES[model],
    });
}

/** Earlier correction and translation identities owned by this cloud profile. */
export function mineruCloudPreviousParserProfilesFor(parserProfile) {
    if (parserProfile === MINERU_CLOUD_CACHE_PROFILES.vlm) {
        return MINERU_PREVIOUS_PARSER_PROFILE_IDS;
    }
    if (parserProfile === MINERU_CLOUD_CACHE_PROFILES.pipeline) {
        return MINERU_PIPELINE_PREVIOUS_PARSER_PROFILE_IDS;
    }
    return [];
}

// Default cloud profiles for cleanup. Direct variants are registered as they are used.
export const MINERU_CLOUD_CACHE_PROFILE_IDS = Object.freeze(
    MINERU_CLOUD_MODEL_VERSIONS.map(modelVersion => MINERU_CLOUD_CACHE_PROFILES[modelVersion])
);

export const MINERU_CLOUD_REQUEST_PROFILE_IDS = Object.freeze(
    MINERU_CLOUD_MODEL_VERSIONS.map(modelVersion => MINERU_CLOUD_REQUEST_PROFILES[modelVersion])
);

// Local V1 results do not share the hosted batch contract or figure layout.
// What the self-hosted service is asked for; it keys the raw-result store.
export const MINERU_LOCAL_REQUEST_PROFILE_ID = JSON.stringify({
    transport: 'local-v1',
    tier: 'standard',
    ocrMode: 'auto',
    output: 'zip',
});

// A self-hosted MinerU 4.0 result is read from its middle_json.json through
// the same document pipeline as cloud results. A pipeline change reads the
// stored result again; it does not need the service.
export const MINERU_LOCAL_PARSER_PROFILE_ID = JSON.stringify({
    transport: 'local-v1',
    tier: 'standard',
    ocrMode: 'auto',
    output: 'zip-middle-v2',
    document: MINERU_DOCUMENT_PIPELINE,
    figureStructure: FIGURE_PIPELINE_PROFILE,
});

// Shipped local profiles, kept as literals so their corrections still open.
export const MINERU_LOCAL_DOCUMENT_IR_V30_FIGURE_V30_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v30","figureStructure":"figure-region-v30"}';
export const MINERU_LOCAL_DOCUMENT_IR_V31_FIGURE_V30_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v31","figureStructure":"figure-region-v30"}';
export const MINERU_LOCAL_DOCUMENT_IR_V32_FIGURE_V30_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v32","figureStructure":"figure-region-v30"}';
export const MINERU_LOCAL_DOCUMENT_IR_V29_FIGURE_V29_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v29","figureStructure":"figure-region-v29"}';
export const MINERU_LOCAL_DOCUMENT_IR_V28_FIGURE_V29_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v28","figureStructure":"figure-region-v29"}';
export const MINERU_LOCAL_DOCUMENT_IR_V27_FIGURE_V29_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v27","figureStructure":"figure-region-v29"}';
export const MINERU_LOCAL_DOCUMENT_IR_V26_FIGURE_V29_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v26","figureStructure":"figure-region-v29"}';
export const MINERU_LOCAL_DOCUMENT_IR_V25_FIGURE_V28_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v25","figureStructure":"figure-region-v28"}';
export const MINERU_LOCAL_DOCUMENT_IR_V24_FIGURE_V27_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v24","figureStructure":"figure-region-v27"}';
export const MINERU_LOCAL_DOCUMENT_IR_V23_FIGURE_V27_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v23","figureStructure":"figure-region-v27"}';
export const MINERU_LOCAL_DOCUMENT_IR_V22_FIGURE_V27_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v22","figureStructure":"figure-region-v27"}';
export const MINERU_LOCAL_DOCUMENT_IR_V21_FIGURE_V26_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v21","figureStructure":"figure-region-v26"}';
export const MINERU_LOCAL_DOCUMENT_IR_V20_FIGURE_V25_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v20","figureStructure":"figure-region-v25"}';
export const MINERU_LOCAL_DOCUMENT_IR_V19_FIGURE_V24_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v19","figureStructure":"figure-region-v24"}';
export const MINERU_LOCAL_DOCUMENT_IR_V18_FIGURE_V23_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v18","figureStructure":"figure-region-v23"}';
export const MINERU_LOCAL_DOCUMENT_IR_V17_FIGURE_V22_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v17","figureStructure":"figure-region-v22"}';
export const MINERU_LOCAL_DOCUMENT_IR_V15_FIGURE_V20_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v15","figureStructure":"figure-region-v20"}';
// The local identity before the shared-legend panel-label repair.
export const MINERU_LOCAL_DOCUMENT_IR_V16_FIGURE_V21_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v16","figureStructure":"figure-region-v21"}';
export const MINERU_LOCAL_DOCUMENT_IR_V14_FIGURE_V20_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v14","figureStructure":"figure-region-v20"}';
export const MINERU_LOCAL_DOCUMENT_IR_V13_FIGURE_V20_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v13","figureStructure":"figure-region-v20"}';
export const MINERU_LOCAL_DOCUMENT_IR_V13_FIGURE_V19_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v13","figureStructure":"figure-region-v19"}';
export const MINERU_LOCAL_DOCUMENT_IR_V12_FIGURE_V19_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v12","figureStructure":"figure-region-v19"}';
export const MINERU_LOCAL_DOCUMENT_IR_V12_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v12"}';
export const MINERU_LOCAL_DOCUMENT_IR_V11_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v11"}';
export const MINERU_LOCAL_DOCUMENT_IR_V10_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v10"}';
export const MINERU_LOCAL_DOCUMENT_IR_V9_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v9"}';
export const MINERU_LOCAL_DOCUMENT_IR_V8_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v8"}';

export const MINERU_LOCAL_FIGURE_REGION_V18_PARSER_PROFILE_ID = '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-middle-v2","document":"mineru-document-ir-v12","figureStructure":"figure-region-v18"}';

export const MINERU_LOCAL_PREVIOUS_PARSER_PROFILE_IDS = Object.freeze([
    MINERU_LOCAL_DOCUMENT_IR_V32_FIGURE_V30_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V31_FIGURE_V30_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V30_FIGURE_V30_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V29_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V28_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V27_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V26_FIGURE_V29_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V25_FIGURE_V28_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V24_FIGURE_V27_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V23_FIGURE_V27_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V22_FIGURE_V27_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V21_FIGURE_V26_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V20_FIGURE_V25_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V19_FIGURE_V24_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V18_FIGURE_V23_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V17_FIGURE_V22_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V16_FIGURE_V21_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V15_FIGURE_V20_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V14_FIGURE_V20_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V13_FIGURE_V20_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V13_FIGURE_V19_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V12_FIGURE_V19_PARSER_PROFILE_ID,
    MINERU_LOCAL_FIGURE_REGION_V18_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V12_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V11_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V10_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V9_PARSER_PROFILE_ID,
    MINERU_LOCAL_DOCUMENT_IR_V8_PARSER_PROFILE_ID,
    '{"transport":"local-v1","tier":"standard","ocrMode":"auto","output":"zip-markdown-v1"}',
]);
