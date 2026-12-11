import { translateEnglish } from '../i18n/localization.js';
import { toUint8Array } from '../mineru/binary.js';
import { renderMarkdownHTML } from './markdown-html.js';

const MAX_PRINT_MARKDOWN_BYTES = 50 * 1024 * 1024;
const MAX_PRINT_ASSETS = 2_000;
const MAX_PRINT_ASSET_BYTES = 25 * 1024 * 1024;
const MAX_PRINT_TOTAL_ASSET_BYTES = 80 * 1024 * 1024;
const PRINT_IMAGE_MIME = /^image\/(?:png|jpe?g|webp|gif|bmp|avif|tiff)$/i;
const BASE64_ALPHABET =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const PRINT_STYLES = `
:root {
    color-scheme: light;
}

* {
    box-sizing: border-box;
}

html {
    font-size: 11.5pt;
}

body {
    margin: 0;
    color: #1d1d1f;
    background: #fff;
    font-family: "Source Serif 4", "STIX Two Text", "Songti SC",
        "Noto Serif CJK SC", Georgia, "Times New Roman", serif;
    line-height: 1.65;
    overflow-wrap: break-word;
}

.mktero-print-document {
    max-width: 46rem;
    margin: 0 auto;
}

h1, h2, h3, h4, h5, h6 {
    margin: 1.35em 0 0.55em;
    line-height: 1.25;
    break-after: avoid-page;
}

h1 {
    font-size: 1.9em;
}

h2 {
    font-size: 1.45em;
}

h3 {
    font-size: 1.2em;
}

h4, h5, h6 {
    font-size: 1.05em;
}

p, ul, ol, blockquote, pre, figure, table {
    margin: 0.8em 0;
}

ul, ol {
    padding-inline-start: 1.6em;
}

li + li {
    margin-top: 0.2em;
}

blockquote {
    padding-inline-start: 1em;
    border-inline-start: 3px solid #c8c8c8;
    color: #4c4c4c;
}

a {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.12em;
    overflow-wrap: anywhere;
}

img {
    max-width: 100%;
    height: auto;
    object-fit: contain;
}

figure {
    break-inside: avoid;
    text-align: center;
}

figcaption {
    margin-top: 0.45em;
    color: #444;
    font-size: 0.9em;
    line-height: 1.45;
    text-align: start;
}

.mktero-figure-panels-horizontal {
    display: flex;
    gap: 0.5em;
    align-items: flex-start;
}

.mktero-figure-panel {
    min-width: 0;
    flex: 1 1 0;
}

.mktero-figure-panels-grid {
    display: grid;
    grid-template-columns: repeat(
        var(--mktero-figure-grid-columns, 2),
        minmax(0, 1fr)
    );
    gap: 0.5em;
    align-items: flex-start;
}

.mktero-figure-panel-label {
    margin: 0.25em 0;
    font-size: 0.86em;
    font-weight: 600;
}

.mktero-figure-table-panel {
    overflow: hidden;
}

table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.86em;
    line-height: 1.4;
}

caption {
    margin-bottom: 0.4em;
    caption-side: top;
    font-weight: 600;
    text-align: start;
}

thead {
    display: table-header-group;
}

tfoot {
    display: table-footer-group;
}

tr {
    break-inside: avoid;
}

th, td {
    padding: 0.3em 0.45em;
    border: 1px solid #cfcfcf;
    vertical-align: top;
}

th {
    background: #f3f3f3;
    font-weight: 600;
}

pre {
    padding: 0.7em 0.8em;
    border: 1px solid #ddd;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: #f7f7f7;
    font-size: 0.82em;
    line-height: 1.45;
}

code, pre {
    font-family: ui-monospace, "SFMono-Regular", Consolas,
        "Liberation Mono", monospace;
}

:not(pre) > code {
    padding: 0.08em 0.25em;
    border-radius: 3px;
    background: #f1f1f1;
    font-size: 0.9em;
}

math {
    font-size: 1.04em;
}

math[display="block"] {
    display: block;
    margin: 0.8em 0;
    overflow-x: auto;
    text-align: center;
}

.page-marker {
    display: none !important;
}

.missing-image {
    color: #666;
    font-style: italic;
}

.markdown-source-fallback {
    font-family: ui-monospace, "SFMono-Regular", Consolas,
        "Liberation Mono", monospace;
    white-space: pre-wrap;
}

.mktero-note {
    font-size: 0.9em;
}

@page {
    margin: 18mm 16mm 20mm;
}
`;

export function createMarkdownPrintHTML({
    title = '',
    markdown,
    assets = [],
    assetBasePath = '',
    restoredFigures = null,
    language = '',
    translate = translateEnglish,
} = {}) {
    if (typeof markdown !== 'string') {
        throw new TypeError('Markdown must be a string');
    }
    if (new TextEncoder().encode(markdown).length > MAX_PRINT_MARKDOWN_BYTES) {
        throw new Error('The print document is too large');
    }
    const basePath = normalizeAssetBasePath(assetBasePath);
    const images = collectPrintImages(assets, restoredFigures, basePath);
    let imageFailure = null;
    let embeddedAssetCount = 0;
    let embeddedAssetBytes = 0;
    const dataURLs = new Map();
    const resolveImageURL = source => {
        const path = resolveMarkdownImagePath(source, basePath);
        if (!path) return null;
        if (dataURLs.has(path)) return dataURLs.get(path);
        const image = images.get(path);
        if (!image) return null;
        try {
            const mimeType = String(image.mimeType || '');
            if (!PRINT_IMAGE_MIME.test(mimeType)) {
                throw new Error('The print image type is not supported');
            }
            const data = toUint8Array(image.data, 'Print image');
            if (data.length > MAX_PRINT_ASSET_BYTES) {
                throw new Error('A print image is too large');
            }
            embeddedAssetBytes += data.length;
            embeddedAssetCount += 1;
            if (embeddedAssetCount > MAX_PRINT_ASSETS
                || embeddedAssetBytes > MAX_PRINT_TOTAL_ASSET_BYTES) {
                throw new Error('The print images are too large');
            }
            const url = `data:${mimeType};base64,${encodeBase64(data)}`;
            dataURLs.set(path, url);
            return url;
        }
        catch (error) {
            imageFailure ||= error;
            return null;
        }
    };
    const body = renderMarkdownHTML(markdown, {
        resolveImageURL,
        target: 'print',
        translate,
    });
    if (imageFailure) throw imageFailure;
    const lang = normalizeLanguage(language);
    return `<!doctype html>
<html${lang ? ` lang="${escapeAttribute(lang)}"` : ''}>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${escapeHTML(title || 'Mktero')}</title>
<style>${PRINT_STYLES}</style>
</head>
<body>
<main class="mktero-print-document">${body}</main>
</body>
</html>
`;
}

export function resolveMarkdownImagePath(source, basePath = '') {
    const rawPath = String(source || '').split(/[?#]/, 1)[0];
    if (!rawPath || rawPath.startsWith('/')
        || /^[a-z][a-z0-9+.-]*:/i.test(rawPath)
        || rawPath.includes('\\')) {
        return null;
    }
    let decodedPath;
    try {
        decodedPath = decodeURIComponent(rawPath);
    }
    catch {
        return null;
    }
    if (!decodedPath
        || decodedPath.startsWith('/')
        || decodedPath.includes('\\')
        || /[\u0000-\u001f\u007f]/.test(decodedPath)
        || /^[a-z][a-z0-9+.-]*:/i.test(decodedPath)
        || decodedPath.split('/').includes('..')) {
        return null;
    }
    return resolveAssetPath(normalizeAssetBasePath(basePath), decodedPath);
}

function collectPrintImages(assets, restoredFigures, basePath) {
    const images = new Map();
    for (const asset of Array.isArray(assets) ? assets : []) {
        const path = normalizeAssetPath(asset?.path);
        if (!path) continue;
        const image = {
            mimeType: asset.mimeType,
            data: asset.data,
        };
        images.set(path, image);
        images.set(resolveAssetPath(basePath, path), image);
        if (basePath && path.startsWith(basePath + '/')) {
            images.set(path.slice(basePath.length + 1), image);
        }
    }
    const figures = restoredFigures instanceof Map
        ? restoredFigures.values()
        : Array.isArray(restoredFigures)
            ? restoredFigures
            : [];
    for (const figure of figures) {
        const path = normalizeAssetPath(figure?.assetPath);
        const data = figure?.crop?.data;
        const mimeType = figure?.crop?.mimeType;
        if (!path || !data || typeof mimeType !== 'string' || !mimeType) {
            continue;
        }
        const image = { mimeType, data };
        images.set(path, image);
        const resolved = resolveAssetPath(basePath, path);
        images.set(resolved, image);
        if (basePath && resolved.startsWith(basePath + '/')) {
            images.set(resolved.slice(basePath.length + 1), image);
        }
    }
    return images;
}

function normalizeAssetBasePath(basePath) {
    const value = String(basePath || '').replace(/\\/g, '/');
    return resolveAssetPath('', value);
}

function normalizeAssetPath(path) {
    if (typeof path !== 'string' || !path) return null;
    return resolveAssetPath('', path);
}

function resolveAssetPath(basePath, relativePath) {
    const segments = `${basePath}/${relativePath}`.split('/');
    const resolved = [];
    for (const segment of segments) {
        if (!segment || segment === '.') continue;
        if (segment === '..') {
            resolved.pop();
            continue;
        }
        resolved.push(segment);
    }
    return resolved.join('/');
}

function normalizeLanguage(language) {
    const value = String(language || '').trim();
    return /^[A-Za-z0-9-]{1,35}$/.test(value) ? value : '';
}

function encodeBase64(data) {
    let output = '';
    for (let index = 0; index < data.length; index += 3) {
        const first = data[index];
        const second = data[index + 1];
        const third = data[index + 2];
        output += BASE64_ALPHABET[first >> 2];
        output += BASE64_ALPHABET[
            (first & 0x03) << 4 | (second === undefined ? 0 : second >> 4)
        ];
        output += second === undefined
            ? '='
            : BASE64_ALPHABET[
                (second & 0x0f) << 2
                | (third === undefined ? 0 : third >> 6)
            ];
        output += third === undefined
            ? '='
            : BASE64_ALPHABET[third & 0x3f];
    }
    return output;
}

function escapeHTML(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function escapeAttribute(value) {
    return escapeHTML(value)
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
