import { Marked } from 'marked';
import katex from 'katex';
import { translateEnglish } from '../i18n/localization.js';
import {
    findMinerUAlgorithmGroups,
    stripMinerUAlgorithmWrappers,
} from './markdown-algorithms.js';
import {
    findAcademicFigureGroups,
    findAcademicTableGroups,
    findConsecutiveImagePacks,
    normalizeMisassignedAcademicCaptions,
    parseFigureLayoutMarker,
    parseAcademicFigureCaption,
    parseLooseAcademicFigureCaption,
    parseTextFigureBlock,
    splitTrailingAcademicFigureCaption,
    TEXT_FIGURE_MARKER,
} from './markdown-figures.js';
import { parseMarkdownDirective, SECTION_LABEL_KEYS } from './markdown-directives.js';
import {
    DISPLAY_MATH_BLOCK,
    displayMathBlockSource,
    markdownWithDisplayMath,
} from './markdown-math-blocks.js';
import { isNumericCitationContent } from './text-normalization.js';
import { safeEpubLinkURL, safeMarkdownLinkURL } from './markdown-links.js';
import { isDisplayMathCloser, readDisplayMathOpening, stripMathDelimiters, trailingEquationTags } from './math-source.js';

export { safeMarkdownLinkURL };

const MAX_MATH_EXPRESSIONS = 1000;
const MAX_MATH_OUTPUT_LENGTH = 250_000;
const MAX_MATH_SOURCE_LENGTH = 10_000;
const MAX_TOTAL_MATH_OUTPUT_LENGTH = 1_000_000;
const MAX_TOTAL_MATH_SOURCE_LENGTH = 100_000;
const MAX_CAPTION_LINK_SOURCE_LENGTH = 8192;
const UNSAFE_MATH_COMMAND = /\\(?:csname|def|edef|futurelet|gdef|global|let|newcommand|providecommand|renewcommand|xdef)\b/;
// Only local object URLs and base64 raster data URLs may reach an image.
// Remote Markdown images stay blocked, and SVG is excluded from print assets.
const SAFE_IMAGE_URL = /^(?:blob:.+|data:image\/(?:png|jpe?g|webp|gif|bmp|avif|tiff);base64,[A-Za-z0-9+/]+={0,2})$/i;
const INLINE_CHILD_TOKEN_TYPES = new Set(['strong', 'em', 'del', 'link', 'image']);
const MATH_RANGE_TOKEN_TYPES = new Set(['text', 'escape', 'strong', 'em', 'del', 'link']);
const SAFE_TABLE_TAGS = new Set([
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
    'caption',
    'colgroup',
    'col',
    'p',
    'br',
    'strong',
    'em',
    'b',
    'i',
    'sub',
    'sup',
    'code',
]);
// OCR output is untrusted. A run of a few thousand `*` overflows marked's
// stack, so a block that fails to render is shown as its escaped source and
// the rest of the document keeps its formatting. Lists or quotes nested
// hundreds deep take seconds and, deeper still, can exhaust memory, which
// cannot be caught, so such a block is never parsed. Marked reads a nested
// line again for each enclosing level, so a line costs about the square of its
// indentation. The limit bounds that sum to a few hundred milliseconds; long
// blocks with shallow indentation, such as long quotes or aligned tables, stay
// far below it.
const MAX_BLOCK_NESTING_COST = 100_000_000;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;

export function renderMarkdownHTML(markdown, options = {}) {
    if (typeof markdown !== 'string') {
        throw new TypeError('Markdown must be a string');
    }
    const blocks = splitMarkdownBlocks(markdown);
    const costly = blocks.map(isCostlyMarkdownBlock);
    if (!costly.some(Boolean)) {
        try {
            return renderMarkdownDocumentHTML(markdown, options);
        }
        catch {
            // A block the guard did not predict failed. Each block is
            // rendered on its own below, so only that block loses formatting.
        }
        if (blocks.length <= 1) return renderMarkdownSourceFallback(markdown);
        const mathBudget = createMathRenderBudget();
        return blocks.map(block => (
            renderMarkdownBlockHTML(block, options, mathBudget)
        )).join('');
    }
    // Blocks between the costly ones are rendered together, so a figure with
    // its caption, or a reference-style link, in that stretch still works.
    // They share one math budget, as a single render would.
    const mathBudget = createMathRenderBudget();
    let html = '';
    let run = [];
    const flush = () => {
        if (run.length) {
            html += renderMarkdownBlockHTML(run.join('\n\n'), options, mathBudget);
        }
        run = [];
    };
    blocks.forEach((block, index) => {
        if (!costly[index]) {
            run.push(block);
            return;
        }
        flush();
        html += renderMarkdownSourceFallback(block);
    });
    flush();
    return html;
}

function renderMarkdownBlockHTML(markdown, options, mathBudget) {
    try {
        return renderMarkdownDocumentHTML(markdown, options, mathBudget);
    }
    catch {
        return renderMarkdownSourceFallback(markdown);
    }
}

function renderMarkdownSourceFallback(markdown) {
    const source = markdown.trim();
    if (!source) return '';
    return '<p class="markdown-source-fallback">'
        + escapeHTML(source).replace(/\r?\n/g, '<br>')
        + '</p>\n';
}

// splitMarkdownBlocks splits at blank lines outside fenced code. It only
// finds and isolates the blocks the parser must not see whole.
function splitMarkdownBlocks(markdown) {
    const blocks = [];
    let current = [];
    let fence = null;
    for (const line of markdown.split('\n')) {
        if (fence) {
            current.push(line);
            if (closesFence(line, fence)) fence = null;
            continue;
        }
        if (!line.trim()) {
            if (current.length) blocks.push(current.join('\n'));
            current = [];
            continue;
        }
        current.push(line);
        fence = FENCE_OPEN.exec(line)?.[1] || null;
    }
    if (current.length) blocks.push(current.join('\n'));
    return blocks;
}

function closesFence(line, fence) {
    const trimmed = line.replace(/^ {0,3}/, '').trimEnd();
    return trimmed.length >= fence.length
        && [...trimmed].every(character => character === fence[0]);
}

function isCostlyMarkdownBlock(block) {
    let cost = 0;
    let fence = null;
    for (const line of block.split('\n')) {
        // Fenced code is not nested Markdown, however far it is indented.
        if (fence) {
            if (closesFence(line, fence)) fence = null;
            continue;
        }
        const opened = FENCE_OPEN.exec(line);
        if (opened) {
            fence = opened[1];
            continue;
        }
        let columns = 0;
        for (const character of line) {
            if (character === ' ' || character === '>') columns += 1;
            else if (character === '\t') columns += 4;
            else break;
        }
        cost += columns * columns;
        if (cost > MAX_BLOCK_NESTING_COST) return true;
    }
    return false;
}

function renderMarkdownDocumentHTML(
    markdown,
    {
        resolveImageURL = () => null,
        resolveImageAttachmentKey = null,
        target = 'mktero',
        translate = translateEnglish,
        exposeImageAssetPath = false,
        resolveMathCitation = null,
    } = {},
    mathBudget = createMathRenderBudget()
) {
    const renderingMarkdown = normalizeMisassignedAcademicCaptions(markdown);

    const renderer = createSafeRenderer(resolveImageURL, mathBudget, {
        resolveImageAttachmentKey,
        target,
        translate,
        exposeImageAssetPath,
    });
    const parser = new Marked({
        gfm: true,
        renderer,
        extensions: [
            createMathBlockExtension(mathBudget, target),
            createMathInlineExtension(mathBudget, target, resolveMathCitation),
            createAcademicTableExtension(mathBudget, target),
            createTextFigureExtension(mathBudget, target),
        ],
    });
    const algorithmHTML = renderStandaloneMinerUAlgorithm(
        renderingMarkdown,
        parser
    );
    if (algorithmHTML) return algorithmHTML;
    const figureGroupHTML = renderStandaloneAcademicFigureGroup(
        renderingMarkdown,
        parser,
        resolveImageURL,
        resolveImageAttachmentKey,
        mathBudget,
        target,
        translate,
        exposeImageAssetPath,
    );
    if (figureGroupHTML) return figureGroupHTML;
    return renderParsedMarkdown(
        stripMinerUAlgorithmWrappers(renderingMarkdown),
        parser
    );
}

function renderStandaloneMinerUAlgorithm(markdown, parser) {
    const groups = findMinerUAlgorithmGroups(markdown);
    if (groups.length !== 1) return null;
    const group = groups[0];
    if (markdown.slice(0, group.from).trim()
        || markdown.slice(group.to).trim()) {
        return null;
    }
    return '<section class="mktero-algorithm">'
        + renderParsedMarkdown(group.content, parser)
        + '</section>\n';
}

function renderParsedMarkdown(markdown, parser) {
    if (!markdown) return '';
    const { source, mathBlocks } = protectDisplayMathBlocks(markdown);
    const tokens = parser.lexer(source);
    const transformedTokens = transformBlockTokens(tokens, parser.Lexer, parser.defaults, {
        links: tokens.links,
        mathBlocks,
    });
    const groupedTokens = groupTextFigureTokens(groupAcademicTableTokens(transformedTokens));
    annotateMarkdownDirectiveTokens(groupedTokens);
    groupedTokens.links = tokens.links;
    return parser.parser(groupedTokens);
}

function protectDisplayMathBlocks(markdown) {
    const mathBlocks = new Map();
    if (!markdown.includes('$$') && !markdown.includes('\\[')) {
        return { source: markdown, mathBlocks };
    }
    // A heading line interrupts paragraphs and lazy list continuations in
    // Marked. Keep its original container prefix so Marked places the math
    // token in the same list item or quote. The placeholder never renders.
    const parts = [];
    let occupied;
    let index = 0;
    let from = 0;
    markdownWithDisplayMath.parse(markdown).iterate({
        enter(node) {
            if (node.name !== DISPLAY_MATH_BLOCK) return;
            occupied ??= new Set(Array.from(
                markdown.matchAll(/mktero-display-math-\d+/gu),
                match => match[0]
            ));
            let key;
            do {
                key = 'mktero-display-math-' + index++;
            } while (occupied.has(key));
            const raw = displayMathBlockSource(markdown, node.node);
            mathBlocks.set(key, {
                type: 'mkteroMathBlock',
                raw,
                text: stripMathDelimiters(raw),
            });
            parts.push(markdown.slice(from, node.from), '# ' + key);
            from = node.to;
            return false;
        },
    });
    parts.push(markdown.slice(from));
    return { source: parts.join(''), mathBlocks };
}

// Top-level HTML comments are the only directives. The class and the section
// label are produced here, never by injecting raw HTML into the Markdown.
function annotateMarkdownDirectiveTokens(tokens) {
    if (!Array.isArray(tokens)) return;
    let pendingNote = false;
    let open = null;
    for (const token of tokens) {
        if (!token || token.type === 'space') continue;
        const directive = token.type === 'html' && token.block === true
            ? parseMarkdownDirective(token.text)
            : null;
        if (directive?.type === 'note') {
            token.mkteroDirective = directive;
            pendingNote = true;
            continue;
        }
        if (pendingNote && token.type === 'blockquote') {
            token.mkteroNote = true;
        }
        pendingNote = false;
        if (!directive) continue;
        token.mkteroDirective = directive;
        if (directive.type === 'section-open') {
            open = open ? null : token;
            continue;
        }
        if (directive.type === 'section-close' && open) {
            open.mkteroPairedSection = true;
            token.mkteroPairedSection = true;
            open = null;
        }
    }
}

function renderMarkdownSectionLabel(kind, translate) {
    const key = SECTION_LABEL_KEYS[kind];
    if (!key) return '';
    return '<p class="mktero-section-label"><strong>'
        + `${escapeHTML(translate(key))}</strong></p>\n`;
}

function createSafeRenderer(
    resolveImageURL,
    mathBudget,
    {
        resolveImageAttachmentKey = null,
        target = 'mktero',
        translate = translateEnglish,
        exposeImageAssetPath = false,
    } = {}
) {
    return {
        html(token) {
            const text = token.text;
            const page = text.trim().match(/^<!--\s*zotero-page:\s*(.*?)\s*-->$/);
            if (page) {
                return `<span class="page-marker" data-page="${escapeAttribute(page[1])}">`
                    + `${escapeHTML(translate('markdown.page', { page: page[1] }))}</span>`;
            }
            if (parseFigureLayoutMarker(text)) return '';
            if (token.block === true && parseMarkdownDirective(text)) {
                const directive = token.mkteroDirective || parseMarkdownDirective(text);
                if (token.mkteroPairedSection && directive?.type === 'section-open') {
                    return renderMarkdownSectionLabel(directive.kind, translate);
                }
                return '';
            }
            const table = sanitizeRawHTMLTable(text, mathBudget, target);
            if (table) return table;
            return escapeKnownInlineTags(escapeHTML(text));
        },

        blockquote(token) {
            const className = token.mkteroNote ? ' class="mktero-note"' : '';
            return `<blockquote${className}>\n${this.parser.parse(token.tokens)}</blockquote>\n`;
        },

        link({ href, tokens }) {
            const label = this.parser.parseInline(tokens);
            const safeHref = target === 'epub'
                ? safeEpubLinkURL(href)
                : safeMarkdownLinkURL(href);
            if (!safeHref) return label;
            return `<a href="${escapeAttribute(safeHref)}" rel="noreferrer">${label}</a>`;
        },

        paragraph({ tokens }) {
            const image = standaloneImageToken(tokens);
            // Captions are rendered from the raw description so escape
            // sequences and math delimiters survive the Markdown tokenizer.
            const description = image
                ? (image.text || imageTokenDescription(image))
                : '';
            let caption = description
                ? parseAcademicFigureCaption(description)
                    || parseLooseAcademicFigureCaption(description)
                : null;
            if (!caption && description) {
                // A legend can lead with a note before its academic label (for
                // example a data-acquisition note in a side column); keep the
                // label and the whole legend instead of dropping the caption.
                const trailing = splitTrailingAcademicFigureCaption(description);
                if (trailing) {
                    caption = {
                        text: description,
                        label: trailing.caption.label,
                        description: [
                            description.slice(0, trailing.from).trim(),
                            trailing.caption.description.trim(),
                        ].filter(Boolean).join(' '),
                    };
                }
            }
            const content = this.parser.parseInline(tokens);
            if (!caption) return `<p>${content}</p>\n`;
            return '<figure class="mktero-figure">'
                + content
                + renderFigureCaption(caption, mathBudget, image.tokens, target)
                + '</figure>\n';
        },

        image(token) {
            return renderImageToken(
                token,
                resolveImageURL,
                resolveImageAttachmentKey,
                translate,
                exposeImageAssetPath
            );
        },
    };
}

function renderStandaloneAcademicFigureGroup(
    markdown,
    parser,
    resolveImageURL,
    resolveImageAttachmentKey,
    mathBudget,
    target,
    translate,
    exposeImageAssetPath = false,
) {
    const groups = findAcademicFigureGroups(markdown);
    const packs = groups.length === 1
        ? groups
        : findConsecutiveImagePacks(markdown);
    if (packs.length !== 1) return null;
    const group = packs[0];
    if (markdown.slice(0, group.from).trim()
        || markdown.slice(group.to).trim()) {
        return null;
    }
    if (group.textBody) return null;

    const panels = group.images.map(image => {
        const tokens = parser.lexer(image.source);
        const paragraph = tokens.find(token => token.type !== 'space');
        const imageToken = paragraph?.type === 'paragraph'
            ? standaloneImageToken(paragraph.tokens)
            : null;
        return imageToken ? {
            imageToken,
            panelLabel: image.panelLabel || '',
            panelLabelPosition: image.panelLabelPosition || 'after',
            panelRun: image.panelRun || '',
        } : null;
    });
    if (panels.some(panel => !panel)) return null;

    const horizontal = group.layout === 'horizontal';
    const vertical = group.layout === 'vertical';
    const grid = group.layout === 'grid';
    const layoutClass = horizontal
        ? ' mktero-figure-group-horizontal'
        : vertical
            ? ' mktero-figure-group-vertical'
            : grid
                ? ' mktero-figure-group-grid'
                : '';
    const renderedPanels = clusterFigurePanelRuns(panels).map((run, index) => (
        renderFigurePanelRun(
            run,
            resolveImageURL,
            mathBudget,
            resolveImageAttachmentKey,
            target,
            translate,
            grid ? group.gridSpans?.[index] : null,
            grid ? group.gridColumns : null,
            exposeImageAssetPath,
        )
    )).join('');
    const panelHTML = horizontal
        ? `<div class="mktero-figure-panels-horizontal">${renderedPanels}</div>`
        : grid
            ? `<div class="mktero-figure-panels-grid"`
                + ` style="--mktero-figure-grid-columns:${group.gridColumns}">`
                + renderedPanels
                + '</div>'
            : renderedPanels;
    const tableHTML = (group.tablePanels || []).map(panel => (
        renderFigureTablePanel(panel, parser, mathBudget, target)
    )).join('');
    return `<figure class="mktero-figure mktero-figure-group${layoutClass}">`
        + panelHTML
        + tableHTML
        + renderFigureCaption(group.caption, mathBudget, null, target)
        + '</figure>\n';
}

function clusterFigurePanelRuns(panels) {
    const runs = [];
    for (const panel of panels) {
        const last = runs.at(-1);
        if (panel.panelRun && last?.panelRun === panel.panelRun) {
            last.panels.push(panel);
            if (panel.panelLabel) {
                last.panelLabel = panel.panelLabel;
                last.panelLabelPosition = panel.panelLabelPosition || 'after';
            }
            continue;
        }
        runs.push({
            panelRun: panel.panelRun || '',
            panels: [panel],
            panelLabel: panel.panelLabel || '',
            panelLabelPosition: panel.panelLabelPosition || 'after',
        });
    }
    return runs;
}

function renderFigurePanelRun(
    run,
    resolveImageURL,
    mathBudget,
    resolveImageAttachmentKey,
    target,
    translate,
    gridColumnSpan = null,
    gridColumns = null,
    exposeImageAssetPath = false,
) {
    if (run.panels.length === 1) {
        return renderFigurePanel(
            run.panels[0],
            resolveImageURL,
            mathBudget,
            resolveImageAttachmentKey,
            target,
            translate,
            gridColumnSpan,
            gridColumns,
            exposeImageAssetPath,
        );
    }
    const inner = run.panels.map(panel => renderImageToken(
        panel.imageToken,
        resolveImageURL,
        resolveImageAttachmentKey,
        translate,
        exposeImageAssetPath,
    )).join('');
    const content = `<div class="mktero-figure-panels-horizontal">${inner}</div>`;
    const before = run.panelLabelPosition === 'before';
    const label = run.panelLabel
        ? '<div class="mktero-figure-panel-label'
            + (before ? ' mktero-figure-panel-label-before' : '')
            + '">'
            + renderCaptionMathSource(run.panelLabel, mathBudget, target)
            + '</div>'
        : '';
    return `<div class="mktero-figure-panel">`
        + (before ? label : '')
        + content
        + (before ? '' : label)
        + '</div>';
}

function renderFigurePanel(
    panel,
    resolveImageURL,
    mathBudget,
    resolveImageAttachmentKey,
    target,
    translate,
    gridColumnSpan = null,
    gridColumns = null,
    exposeImageAssetPath = false,
) {
    const image = renderImageToken(
        panel.imageToken,
        resolveImageURL,
        resolveImageAttachmentKey,
        translate,
        exposeImageAssetPath,
    );
    if (!panel.panelLabel && !gridColumnSpan) return image;
    const before = panel.panelLabelPosition === 'before';
    const spanStyle = gridColumnSpan > 1
        ? gridColumnSpan >= gridColumns
            ? ' style="grid-column:1 / -1"'
            : ` style="grid-column:span ${gridColumnSpan}"`
        : '';
    const label = '<div class="mktero-figure-panel-label'
        + (before ? ' mktero-figure-panel-label-before' : '')
        + '">'
        + renderCaptionMathSource(panel.panelLabel, mathBudget, target)
        + '</div>';
    return `<div class="mktero-figure-panel"${spanStyle}>`
        + (before ? label : '')
        + image
        + (before ? '' : label)
        + '</div>';
}

function renderFigureTablePanel(panel, parser, mathBudget, target) {
    const tables = (panel.sources || [])
        .map(source => renderFigureTableSource(source, parser, mathBudget, target))
        .filter(Boolean)
        .join('');
    if (!tables) return '';
    const before = panel.panelLabelPosition !== 'after';
    const label = panel.panelLabel
        ? '<div class="mktero-figure-panel-label'
            + (before ? ' mktero-figure-panel-label-before' : '')
            + '">'
            + renderCaptionMathSource(panel.panelLabel, mathBudget, target)
            + '</div>'
        : '';
    return `<div class="mktero-figure-panel mktero-figure-table-panel">`
        + (before ? label : '')
        + tables
        + (before ? '' : label)
        + '</div>';
}

function renderFigureTableSource(source, parser, mathBudget, target) {
    const html = sanitizeRawHTMLTable(String(source || '').trim(), mathBudget, target);
    if (html) return html;
    const rendered = renderParsedMarkdown(String(source || '').trim(), parser);
    return /<table\b/i.test(rendered) ? rendered : '';
}

function renderImageToken(
    { href, title, text, tokens },
    resolveImageURL,
    resolveImageAttachmentKey = null,
    translate = translateEnglish,
    exposeImageAssetPath = false
) {
    const alt = imageTokenDescription({ text, tokens });
    const attachmentKey = resolveImageAttachmentKey?.(href);
    if (attachmentKey) {
        const titleAttribute = title
            ? ` title="${escapeAttribute(title)}"`
            : '';
        return `<img data-attachment-key="${escapeAttribute(attachmentKey)}"`
            + ` alt="${escapeAttribute(alt)}"${titleAttribute}>`;
    }
    const resolved = resolveImageURL(href);
    if (!resolved || !SAFE_IMAGE_URL.test(String(resolved))) {
        return `<span class="missing-image">${escapeHTML(
            alt || translate('image.fallbackAlt')
        )}</span>`;
    }
    const titleAttribute = title
        ? ` title="${escapeAttribute(title)}"`
        : '';
    const assetAttribute = exposeImageAssetPath && href
        ? ` data-mktero-asset="${escapeAttribute(href)}"`
        : '';
    return `<img src="${escapeAttribute(resolved)}" alt="${escapeAttribute(alt)}"`
        + `${assetAttribute}${titleAttribute}>`;
}

function renderFigureCaption(caption, mathBudget, tokens = null, target = 'mktero') {
    if (!caption) return '';
    if (caption.label) {
        return '<figcaption>'
            + `<span class="mktero-figure-label">${escapeHTML(caption.label)}</span>`
            + ` ${renderFigureCaptionDescription(caption, mathBudget, tokens, target)}`
            + '</figcaption>';
    }
    // A legend can lead with a note before its academic label (for example a
    // data-acquisition note in a side column); show the label and the whole
    // legend instead of dropping the caption.
    const trailing = splitTrailingAcademicFigureCaption(caption.text || '');
    if (!trailing) return '';
    const leading = caption.text.slice(0, trailing.from).trim();
    const description = [leading, trailing.caption.description.trim()]
        .filter(Boolean).join(' ');
    return '<figcaption>'
        + `<span class="mktero-figure-label">${escapeHTML(trailing.caption.label)}</span>`
        + ` ${renderFigureCaptionDescription({ ...caption, description }, mathBudget, tokens, target)}`
        + '</figcaption>';
}

function renderFigureCaptionDescription(caption, mathBudget, tokens, target) {
    // Keep caption punctuation literal while recognizing explicit links and
    // math. Collapse image-alt backslashes only while reading math, so a
    // link label's escaped closing bracket or backslash stays intact.
    return renderCaptionMathSource(caption.description, mathBudget, target, {
        imageEscapes: Boolean(tokens),
    });
}

const MARKDOWN_ESCAPE_PATTERN = /\\([!-/:-@[-`{-~])/gu;

// Caption text travels through the image alt, where Markdown punctuation is
// escaped. Resolve the escapes (including captions stored by older versions
// with one extra escaping pass) so the caption shows the original characters,
// for example the significance markers "\*", "\*\*" and "\*\*\*".
export function unescapeCaptionText(value) {
    let text = String(value);
    for (let pass = 0; pass < 3; pass++) {
        const next = text.replace(MARKDOWN_ESCAPE_PATTERN, '$1');
        if (next === text) break;
        text = next;
    }
    return text;
}

function renderCaptionMathSource(
    source,
    mathBudget,
    target = 'mktero',
    { imageEscapes = false, links = true } = {}
) {
    const matches = findCaptionInlineMatches(source, { imageEscapes, links });
    let html = '';
    let offset = 0;
    for (const match of matches) {
        html += escapeHTML(unescapeCaptionText(source.slice(offset, match.start)));
        if (match.link) {
            const label = renderCaptionMathSource(match.link.text, mathBudget, target, {
                imageEscapes,
                links: false,
            });
            const href = target === 'epub'
                ? safeEpubLinkURL(match.link.href)
                : safeMarkdownLinkURL(match.link.href);
            html += href
                ? `<a href="${escapeAttribute(href)}" rel="noreferrer">${label}</a>`
                : label;
        }
        else {
            html += renderCaptionMath(match.text, mathBudget, target);
        }
        offset = match.end;
    }
    return html + escapeHTML(unescapeCaptionText(source.slice(offset)));
}

export function findCaptionInlineMatches(source, { imageEscapes = false, links = true } = {}) {
    return selectNonOverlappingRanges(
        findCaptionMathMatches(source, imageEscapes),
        links ? findCaptionLinkMatches(source) : []
    );
}

function findCaptionLinkMatches(source) {
    // Longer captions keep the existing escaped-text plus math rendering.
    // Bound Marked's bracket scans even for providers without caption limits.
    if (source.length > MAX_CAPTION_LINK_SOURCE_LENGTH
        || !source.includes('[') || !source.includes('](')) return [];
    // Only explicit links are syntax here. In particular, significance stars,
    // underscores and HTML stay literal, and labels cannot recurse into links
    // or images. Marked uses false to delegate and undefined to skip a rule.
    const parser = new Marked({
        tokenizer: {
            link() {
                return this.lexer.state.inLink ? undefined : false;
            },
            reflink() {},
            emStrong() {},
            del() {},
            tag() {},
            codespan() {},
            autolink() {},
            url() {},
        },
    });
    const tokens = parser.Lexer.lexInline(source, parser.defaults);
    return createTokenSpans(tokens)
        .filter(span => span.token.type === 'link')
        .map(span => ({ start: span.start, end: span.end, link: span.token }));
}

function findCaptionMathMatches(source, imageEscapes) {
    if (!imageEscapes || !source.includes('\\\\')) return findInlineMathMatches(source);
    const matches = findInlineMathMatches(unescapeImageMathSource(source));
    let rawOffset = 0;
    let offset = 0;
    const sourceOffset = index => {
        while (offset < index) {
            rawOffset += source.startsWith('\\\\', rawOffset) ? 2 : 1;
            offset++;
        }
        return rawOffset;
    };
    return matches.map(match => ({
        ...match,
        start: sourceOffset(match.start),
        end: sourceOffset(match.end),
    }));
}

// A caption extracted from an image needs ordinary Markdown math escapes.
// Keep the surrounding caption Markdown escaped so it retains its meaning.
export function imageCaptionMathEdits(source) {
    if (!source.includes('\\\\')) return [];
    return findCaptionMathMatches(source, true)
        .filter(match => source.slice(match.start, match.end) !== match.raw)
        .map(match => ({ from: match.start, to: match.end, text: match.raw }));
}

function renderCaptionMath(source, mathBudget, target = 'mktero') {
    return renderMath(source, false, mathBudget, target);
}

// A line of plain text with inline math (`$…$`, `\(…\)`), for surfaces that
// show a heading or a quote outside the reader: math is KaTeX MathML with
// the reader's limits and fallback, everything else is escaped text.
export function renderInlineMathTextHTML(text) {
    const source = String(text || '');
    const matches = selectNonOverlappingRanges(
        findDisplayMathMatches(source),
        findInlineMathMatches(source)
    );
    if (!matches.length) return escapeHTML(source);
    const mathBudget = createMathRenderBudget();
    let html = '';
    let offset = 0;
    for (const match of matches) {
        html += escapeHTML(source.slice(offset, match.start));
        // Quotes and outline labels are single-line surfaces. Render display
        // formulas inline so their delimiters disappear without expanding the
        // side panel to display-math width or height. \tag is display-only,
        // so lift it out before KaTeX sees the formula.
        html += renderNoteSurfaceMath(match, mathBudget);
        offset = match.end;
    }
    return html + escapeHTML(source.slice(offset));
}

// Only the formulas can produce markup. PDF prose and provider output are
// literal text, including any HTML, links, and Markdown they contain.
export function renderSelectionMathHTML(segments, mathBudget = createMathRenderBudget()) {
    return segments.map(segment => segment.type === 'math'
        ? renderMath(segment.tex, segment.display, mathBudget)
        : escapeHTML(segment.text)).join('');
}

const DISPLAY_EQUATION_TAG = /\\tag\*?\{([^{}]{0,32})\}/gu;

function renderNoteSurfaceMath(match, mathBudget) {
    const display = match.raw?.startsWith('$$') || match.raw?.startsWith('\\[');
    if (!display) return renderMath(match.text, false, mathBudget);
    const tags = [];
    const formula = match.text.replace(DISPLAY_EQUATION_TAG, (_, tag) => {
        const label = String(tag || '').trim();
        if (label) tags.push(label);
        return '';
    }).replace(/[ \t]*,[ \t]*$/u, '').trim();
    let html = renderMath(formula || match.text, false, mathBudget);
    if (tags.length) html += escapeHTML(` (${tags.join(', ')})`);
    return html;
}

export function renderTableCaptionContent(caption, mathBudget, target = 'mktero') {
    if (!caption?.label) return '';
    const budget = mathBudget || createMathRenderBudget();
    return `<span class="mktero-table-label">${escapeHTML(caption.label)}</span>`
        + ` ${renderCaptionMathSource(caption.description || '', budget, target)}`;
}

function renderTableCaption(caption, mathBudget, target = 'mktero') {
    const content = renderTableCaptionContent(caption, mathBudget, target);
    return content ? `<caption>${content}</caption>` : '';
}

function createAcademicTableExtension(mathBudget, target = 'mktero') {
    return {
        name: 'mkteroAcademicTable',
        renderer(token) {
            const table = this.parser.parse([token.table]).trim();
            return table.replace(
                /^<table>/,
                `<table>${renderTableCaption(token.caption, mathBudget, target)}`
            );
        },
    };
}

function createTextFigureExtension(mathBudget, target) {
    return {
        name: 'mkteroTextFigure',
        renderer(token) {
            return '<figure class="mktero-figure">'
                + this.parser.parse(token.body)
                + renderFigureCaption(token.caption, mathBudget, null, target)
                + '</figure>\n';
        },
    };
}

function groupTextFigureTokens(tokens) {
    const grouped = [];
    for (let index = 0; index < tokens.length; index++) {
        const marker = tokens[index];
        const quote = tokens[index + 1];
        if (marker.type !== 'html' || marker.text.trimEnd() !== TEXT_FIGURE_MARKER
            || quote?.type !== 'blockquote') {
            grouped.push(marker);
            continue;
        }
        const raw = marker.raw + quote.raw;
        const figure = parseTextFigureBlock(raw);
        const captionIndex = quote.tokens.findLastIndex(token => token.type !== 'space');
        if (!figure || quote.tokens[captionIndex]?.type !== 'paragraph') {
            grouped.push(marker);
            continue;
        }
        grouped.push({ type: 'mkteroTextFigure', raw, caption: figure.caption, body: quote.tokens.slice(0, captionIndex) });
        index++;
    }
    return grouped;
}

function groupAcademicTableTokens(tokens) {
    const grouped = [];
    for (let index = 0; index < tokens.length; index++) {
        const firstToken = tokens[index];
        if (['html', 'table'].includes(firstToken.type)) {
            let captionIndex = index + 1;
            while (tokens[captionIndex]?.type === 'space') captionIndex++;
            const groupedTable = tokens[captionIndex]?.type === 'paragraph'
                ? academicTableToken(
                    tokens,
                    index,
                    index,
                    captionIndex
                )
                : null;
            if (groupedTable) {
                grouped.push(groupedTable);
                index = captionIndex;
                continue;
            }
        }
        if (!['heading', 'paragraph'].includes(firstToken.type)) {
            grouped.push(firstToken);
            continue;
        }

        let tableIndex = index + 1;
        while (tokens[tableIndex]?.type === 'space') tableIndex++;
        if (tokens[tableIndex]?.type === 'paragraph') {
            tableIndex++;
            while (tokens[tableIndex]?.type === 'space') tableIndex++;
        }
        const tableToken = tokens[tableIndex];
        if (!['html', 'table'].includes(tableToken?.type)) {
            grouped.push(firstToken);
            continue;
        }

        const groupedTable = academicTableToken(
            tokens,
            index,
            tableIndex,
            tableIndex
        );
        if (!groupedTable) {
            grouped.push(firstToken);
            continue;
        }

        grouped.push(groupedTable);
        index = tableIndex;
    }
    return grouped;
}

function academicTableToken(tokens, startIndex, tableIndex, endIndex) {
    const source = tokens
        .slice(startIndex, endIndex + 1)
        .map(token => token.raw || '')
        .join('');
    const groups = findAcademicTableGroups(source);
    const group = groups.length === 1 ? groups[0] : null;
    const tableToken = tokens[tableIndex];
    const kindMatches = group?.table.kind === 'html'
        ? tableToken?.type === 'html'
        : group?.table.kind === 'gfm' && tableToken?.type === 'table';
    if (!group
        || !kindMatches
        || source.slice(0, group.from).trim()
        || source.slice(group.to).trim()) {
        return null;
    }
    return {
        type: 'mkteroAcademicTable',
        raw: source,
        caption: group.caption,
        table: tableToken,
    };
}

function standaloneImageToken(tokens) {
    return tokens?.length === 1 && tokens[0].type === 'image'
        ? tokens[0]
        : null;
}

function imageTokenDescription({ text, tokens }) {
    return tokens ? inlineTokensToText(tokens) : text;
}

function createMathBlockExtension(mathBudget, target = 'mktero') {
    return {
        name: 'mkteroMathBlock',
        renderer(token) {
            return renderMath(token.text, true, mathBudget, target) + '\n';
        },
    };
}

function createMathInlineExtension(
    mathBudget,
    target = 'mktero',
    resolveMathCitation = null
) {
    return {
        name: 'mkteroMathInline',
        renderer(token) {
            const mathHTML = renderMath(token.text, false, mathBudget, target);
            const href = typeof resolveMathCitation === 'function'
                ? resolveMathCitation(token.text)
                : null;
            return href
                ? `<a href="${escapeHTML(href)}" rel="noreferrer">${mathHTML}</a>`
                : mathHTML;
        },
    };
}

function transformBlockTokens(tokens, Lexer, options, context) {
    const transformed = [];
    for (const token of tokens) {
        if (token.type === 'paragraph' || token.type === 'text') {
            token.tokens = transformInlineTokens(token.tokens, Lexer, options, context);
            transformed.push(token);
            continue;
        }
        if (token.type === 'heading') {
            const math = context.mathBlocks?.get(token.text);
            if (math) {
                transformed.push(math);
                continue;
            }
            token.tokens = transformInlineTokens(token.tokens, Lexer, options, context);
            transformed.push(token);
            continue;
        }
        if (token.type === 'blockquote') {
            token.tokens = transformBlockTokens(token.tokens, Lexer, options, context);
            transformed.push(token);
            continue;
        }
        if (token.type === 'list') {
            for (const item of token.items) {
                item.tokens = transformBlockTokens(
                    item.tokens,
                    Lexer,
                    options,
                    context
                );
            }
            transformed.push(token);
            continue;
        }
        if (token.type === 'table') {
            for (const cell of token.header) {
                cell.tokens = transformInlineTokens(
                    cell.tokens,
                    Lexer,
                    options,
                    context
                );
            }
            for (const row of token.rows) {
                for (const cell of row) {
                    cell.tokens = transformInlineTokens(
                        cell.tokens,
                        Lexer,
                        options,
                        context
                    );
                }
            }
        }
        transformed.push(token);
    }
    return transformed;
}

function transformInlineTokens(tokens, Lexer, options, context = {}) {
    if (!tokens?.length) return [];
    const { inLink = false } = context;
    const spans = createTokenSpans(tokens);
    const source = spans.map(span => span.token.raw).join('');
    const matches = filterReplaceableMathRanges(
        findInlineMathMatches(source),
        spans
    );
    if (matches.length) {
        return replaceInlineMathRanges(source, matches, Lexer, options, context);
    }

    for (const token of tokens) {
        if (INLINE_CHILD_TOKEN_TYPES.has(token.type)
            && Array.isArray(token.tokens)) {
            token.tokens = transformInlineTokens(token.tokens, Lexer, options, {
                ...context,
                inLink: inLink || token.type === 'link',
            });
        }
    }
    return tokens;
}

function createTokenSpans(tokens) {
    let offset = 0;
    return tokens.map(token => {
        const start = offset;
        offset += token.raw.length;
        return { token, start, end: offset };
    });
}

function filterReplaceableMathRanges(matches, spans) {
    const replaceable = [];
    let spanIndex = 0;
    for (const match of matches) {
        while (spanIndex < spans.length && spans[spanIndex].end <= match.start) {
            spanIndex++;
        }
        let touchedCount = 0;
        let onlyTokenType = '';
        let allowed = true;
        for (let index = spanIndex;
            index < spans.length && spans[index].start < match.end;
            index++) {
            const type = spans[index].token.type;
            touchedCount++;
            onlyTokenType = type;
            allowed &&= MATH_RANGE_TOKEN_TYPES.has(type);
        }
        const nestedInContainer = touchedCount === 1
            && onlyTokenType !== 'text'
            && onlyTokenType !== 'escape';
        if (allowed && touchedCount && !nestedInContainer) {
            replaceable.push(match);
        }
    }
    return replaceable;
}

function replaceInlineMathRanges(source, matches, Lexer, options, context) {
    const transformed = [];
    let sourceIndex = 0;
    for (const match of matches) {
        if (match.start > sourceIndex) {
            const tokens = lexInlineFragment(
                source.slice(sourceIndex, match.start),
                Lexer,
                options,
                context
            );
            appendTokens(
                transformed,
                transformInlineTokens(tokens, Lexer, options, context)
            );
        }
        transformed.push({
            type: 'mkteroMathInline',
            raw: match.raw,
            text: match.text,
        });
        sourceIndex = match.end;
    }
    if (sourceIndex < source.length) {
        const tokens = lexInlineFragment(
            source.slice(sourceIndex),
            Lexer,
            options,
            context
        );
        appendTokens(
            transformed,
            transformInlineTokens(tokens, Lexer, options, context)
        );
    }
    return transformed;
}

function appendTokens(target, tokens) {
    for (const token of tokens) target.push(token);
}

function lexInlineFragment(source, Lexer, options, { inLink = false, links } = {}) {
    const lexer = new Lexer(options);
    if (links) lexer.tokens.links = links;
    lexer.state.inLink = inLink;
    return lexer.inlineTokens(source);
}

export function findDisplayMathMatches(source) {
    const dollarMatches = [];
    const bracketMatches = [];
    let dollarOpener = null;
    let bracketOpener = null;
    const lines = splitSourceLines(source);

    for (const line of lines) {
        const opening = readDisplayMathOpening(line.text);
        if (opening?.close === '$$') {
            if (opening.text !== null) {
                dollarMatches.push(createLineMathRange(source, line, opening.text));
            }
            else if (dollarOpener) {
                dollarMatches.push(createMultilineMathRange(
                    source,
                    dollarOpener,
                    line
                ));
                dollarOpener = null;
            }
            else {
                dollarOpener = line;
            }
        }

        if (opening?.close === '\\]') {
            if (opening.text !== null) {
                bracketMatches.push(createLineMathRange(source, line, opening.text));
            }
            else {
                bracketOpener = line;
            }
        }
        else if (bracketOpener && isDisplayMathCloser(line.text, '\\]')) {
            bracketMatches.push(createMultilineMathRange(
                source,
                bracketOpener,
                line
            ));
            bracketOpener = null;
        }
    }

    return selectNonOverlappingRanges(dollarMatches, bracketMatches);
}

function splitSourceLines(source) {
    const lines = [];
    let start = 0;
    while (start < source.length) {
        const newline = source.indexOf('\n', start);
        const end = newline < 0 ? source.length : newline;
        const next = newline < 0 ? end : end + 1;
        lines.push({
            start,
            end,
            next,
            text: source.slice(start, end),
        });
        start = next;
    }
    return lines;
}

function createLineMathRange(source, line, text) {
    return {
        start: line.start,
        end: line.next,
        raw: source.slice(line.start, line.next),
        text,
    };
}

function createMultilineMathRange(source, opener, closer) {
    const contentEnd = closer.start > opener.next
        && source[closer.start - 1] === '\n'
        ? closer.start - 1
        : closer.start;
    return {
        start: opener.start,
        end: closer.next,
        raw: source.slice(opener.start, closer.next),
        text: source.slice(opener.next, contentEnd),
    };
}

export function findInlineMathMatches(source) {
    const dollarMatches = [];
    const parenthesisMatches = [];
    let dollarOpener = -1;
    let parenthesisOpener = -1;

    for (let index = 0; index < source.length; index++) {
        if (source[index] === '\n') {
            // OCR can wrap a long formula across a soft line break. Keep the
            // opener only while the pending content already looks like math,
            // so dollar amounts in prose still cannot pair across lines.
            if (dollarOpener >= 0
                && !pendingInlineDollarIsMath(source, dollarOpener, index)) {
                dollarOpener = -1;
            }
            parenthesisOpener = -1;
            continue;
        }
        if (source.startsWith('\\(', index) && !isEscaped(source, index)) {
            parenthesisOpener = index;
            index++;
            continue;
        }
        if (source.startsWith('\\)', index) && !isEscaped(source, index)) {
            if (parenthesisOpener >= 0) {
                const match = createInlineMathMatch(
                    source,
                    parenthesisOpener,
                    index,
                    '\\(',
                    '\\)'
                );
                if (match) {
                    parenthesisMatches.push(toMathRange(match, parenthesisOpener));
                }
                parenthesisOpener = -1;
            }
            index++;
            continue;
        }
        if (!isSingleDollarAt(source, index)) continue;
        if (dollarOpener < 0) {
            dollarOpener = index;
            continue;
        }
        const citationMatch = createDollarWrappedNumericCitationMatch(
            source,
            dollarOpener,
            index
        );
        const match = citationMatch || createInlineMathMatch(
            source,
            dollarOpener,
            index,
            '$',
            '$',
            {
                rejectClosingBeforeDigit: true,
                rejectSpacedContentBeforeAlphanumeric: true,
            }
        );
        if (match) {
            dollarMatches.push(toMathRange(match, dollarOpener));
            dollarOpener = -1;
        }
        else {
            dollarOpener = index;
        }
    }

    return selectNonOverlappingRanges(dollarMatches, parenthesisMatches);
}

// A pending "$" may cross a soft line break only when the text between the
// delimiters already carries a TeX command and balanced braces.
function pendingInlineDollarIsMath(source, openerIndex, endIndex) {
    const text = source.slice(openerIndex + 1, endIndex);
    if (!text || text.includes('$')) return false;
    if (!/\\(?:[a-zA-Z]+|[,;:!])/u.test(text)) return false;
    let depth = 0;
    for (const character of text) {
        if (character === '{') depth++;
        else if (character === '}' && --depth < 0) return false;
    }
    return depth === 0;
}

function createDollarWrappedNumericCitationMatch(
    source,
    openerIndex,
    closerIndex
) {
    const content = source.slice(openerIndex + 1, closerIndex).trim();
    if (!content.startsWith('[')
        || !content.endsWith(']')
        || !isNumericCitationContent(content.slice(1, -1).trim())) {
        return null;
    }
    return createInlineMathMatch(
        source,
        openerIndex,
        closerIndex,
        '$',
        '$',
        { rejectClosingBeforeDigit: true }
    );
}

function toMathRange(match, start) {
    return {
        ...match,
        start,
        end: start + match.raw.length,
    };
}

function selectNonOverlappingRanges(left, right) {
    const selected = [];
    let leftIndex = 0;
    let rightIndex = 0;
    let selectedEnd = 0;
    while (leftIndex < left.length || rightIndex < right.length) {
        const useLeft = rightIndex >= right.length
            || (leftIndex < left.length
                && left[leftIndex].start <= right[rightIndex].start);
        const candidate = useLeft ? left[leftIndex++] : right[rightIndex++];
        if (candidate.start < selectedEnd) continue;
        selected.push(candidate);
        selectedEnd = candidate.end;
    }
    return selected;
}

function createInlineMathMatch(source, openerIndex, closerIndex, opener, closer, options = {}) {
    if (options.rejectClosingBeforeDigit
        && /\d/.test(source[closerIndex + closer.length] || '')) return null;
    const contentStart = openerIndex + opener.length;
    const openerIsPadded = /\s/.test(source[contentStart] || '');
    const closerIsPadded = /\s/.test(source[closerIndex - 1] || '');
    if (closerIsPadded !== openerIsPadded) return null;
    const text = source.slice(contentStart, closerIndex).trim();
    if (!text) return null;
    const trailingCharacter = source[closerIndex + closer.length] || '';
    const canTouchCJKProse = isCJKCharacter(trailingCharacter)
        && !resemblesDollarWrappedNumericCitation(text);
    if (options.rejectSpacedContentBeforeAlphanumeric
        && /\s/.test(text)
        && /[\p{L}\p{N}]/u.test(trailingCharacter)
        && !canTouchCJKProse) {
        return null;
    }
    return {
        raw: source.slice(openerIndex, closerIndex + closer.length),
        text,
    };
}

function isCJKCharacter(character) {
    return /^(?:\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul})$/u
        .test(character);
}

function resemblesDollarWrappedNumericCitation(text) {
    return /^\[\s*\d[\s\S]*\]$/.test(text);
}

function inlineTokensToText(tokens) {
    return inlineTokenTextSegments(tokens)
        .map(segment => segment.text)
        .join('');
}

function inlineTokenTextSegments(tokens) {
    return tokens.flatMap(token => {
        if (token.type === 'mkteroMathInline') {
            return [{
                text: unescapeImageMathSource(token.text || ''),
                math: true,
            }];
        }
        if (Array.isArray(token.tokens)) {
            return inlineTokenTextSegments(token.tokens);
        }
        const text = token.type === 'br' ? '\n' : token.text || '';
        return text ? [{ text, math: false }] : [];
    });
}

function unescapeImageMathSource(source) {
    return String(source).replace(/\\\\/g, '\\');
}

function isSingleDollarAt(source, index) {
    return source[index] === '$'
        && source[index - 1] !== '$'
        && source[index + 1] !== '$'
        && !isEscaped(source, index);
}

function isEscaped(source, index) {
    let backslashes = 0;
    for (let cursor = index - 1; cursor >= 0 && source[cursor] === '\\'; cursor--) {
        backslashes++;
    }
    return backslashes % 2 === 1;
}

export function createMathRenderBudget() {
    let expressionCount = 0;
    let totalOutputLength = 0;
    let totalSourceLength = 0;
    return {
        claimSource(source) {
            if (source.length > MAX_MATH_SOURCE_LENGTH) return false;
            if (expressionCount >= MAX_MATH_EXPRESSIONS) return false;
            if (totalSourceLength + source.length > MAX_TOTAL_MATH_SOURCE_LENGTH) {
                return false;
            }
            expressionCount++;
            totalSourceLength += source.length;
            return true;
        },
        claimOutput(output) {
            if (output.length > MAX_MATH_OUTPUT_LENGTH) return false;
            if (totalOutputLength + output.length > MAX_TOTAL_MATH_OUTPUT_LENGTH) {
                return false;
            }
            totalOutputLength += output.length;
            return true;
        },
    };
}

function renderMath(source, displayMode, mathBudget, target = 'mktero') {
    const normalizedSource = normalizeOcrMathSource(String(source).trim());
    if (UNSAFE_MATH_COMMAND.test(normalizedSource)
        || !mathBudget.claimSource(normalizedSource)) {
        return wrapMathFallback(normalizedSource, displayMode, target);
    }
    try {
        const result = typesetMath(normalizedSource, displayMode, target, mathBudget);
        const rendered = target === 'zotero-note'
            ? result.html
            : wrapMkteroMath(
                result.html,
                displayMode,
                displayMode && target !== 'print' && /\\tag\*?\s*\{/.test(result.source)
            );
        return rendered && mathBudget.claimOutput(rendered)
            ? rendered
            : wrapMathFallback(normalizedSource, displayMode, target);
    }
    catch {
        return wrapMathFallback(normalizedSource, displayMode, target);
    }
}

function typesetMath(source, displayMode, target, mathBudget = null) {
    const render = target === 'zotero-note' ? renderZoteroNoteMath : renderMathML;
    try {
        return { html: render(source, displayMode), source };
    }
    catch (error) {
        if (!displayMode || !(error instanceof katex.ParseError) || error.rawMessage !== 'Multiple \\tag') throw error;
        const repair = repairTrailingEquationTags(source, target);
        if (!repair || (mathBudget && !mathBudget.claimSource(repair))) throw error;
        return { source: repair, html: render(repair, true) };
    }
}

function repairTrailingEquationTags(source, target) {
    const trailing = trailingEquationTags(source);
    if (!trailing) return null;
    const { body, tags } = trailing;
    const first = tags[0];
    if (tags.every(tag => tag.number)) {
        const sameLabel = tags.every(tag => tag.number === first.number && tag.starred === first.starred);
        return sameLabel ? source.slice(0, first.end) : body.trimEnd();
    }
    // Retain the EPUB recovery for identical plain-text tags.
    const firstTag = source.slice(first.start, first.end);
    if (target === 'epub' && !/[{}]/u.test(first.inner)
        && tags.every(tag => source.slice(tag.start, tag.end) === firstTag)) {
        return source.slice(0, first.end);
    }
    return null;
}

function renderMathML(source, displayMode, options = {}) {
    return katex.renderToString(source, {
        displayMode,
        output: 'mathml',
        throwOnError: true,
        strict: 'ignore',
        trust: false,
        maxExpand: 100,
        maxSize: 100,
        ...options,
    });
}

function renderZoteroNoteMath(source, displayMode) {
    const bounded = renderMathML(source, displayMode);
    const unbounded = renderMathML(source, displayMode, {
        maxSize: Infinity,
    });
    if (bounded !== unbounded) return null;

    const delimiter = displayMode ? '$$' : '$';
    const tagName = displayMode ? 'pre' : 'span';
    return `<${tagName} class="math">${delimiter}`
        + escapeHTML(source)
        + `${delimiter}</${tagName}>`;
}

/**
 * The TeX a Zotero note may store as a formula for `source`, or null when the
 * reader would show it as source instead: an unsafe command, a formula past
 * the length budget, or one KaTeX cannot typeset. The checks match
 * `renderMath` for the `zotero-note` target, so a formula inserted into a
 * note renders there exactly when a copied snapshot's would.
 */
export function zoteroNoteMathSource(source, displayMode = false) {
    const normalizedSource = normalizeOcrMathSource(String(source ?? '').trim());
    if (!normalizedSource
        || UNSAFE_MATH_COMMAND.test(normalizedSource)
        || normalizedSource.length > MAX_MATH_SOURCE_LENGTH) {
        return null;
    }
    try {
        const result = typesetMath(normalizedSource, displayMode, 'zotero-note');
        return result.html && result.html.length <= MAX_MATH_OUTPUT_LENGTH
            ? result.source
            : null;
    }
    catch {
        return null;
    }
}

/**
 * Normalize OCR TeX for standard Markdown copy without running KaTeX.
 * Return null for unsafe or oversized formulas so callers can keep their
 * source as written.
 */
export function portableMathSource(source) {
    const normalizedSource = normalizeOcrMathSource(String(source ?? '').trim());
    if (!normalizedSource
        || UNSAFE_MATH_COMMAND.test(normalizedSource)
        || normalizedSource.length > MAX_MATH_SOURCE_LENGTH) {
        return null;
    }
    return normalizedSource;
}

function wrapMkteroMath(rendered, displayMode, hasEquationTag = false) {
    if (!displayMode) return `<span class="math-inline">${rendered}</span>`;

    const equationNumber = hasEquationTag
        ? renderedEquationNumberMarkup(rendered)
        : '';
    const tagClass = equationNumber
        ? ' math-display-tagged'
        : hasEquationTag ? ' math-display-native-tagged' : '';
    return `<div class="math math-display${tagClass}">${rendered}${equationNumber}</div>`;
}

function renderedEquationNumberMarkup(rendered) {
    // Only copy a complete plain-text tag cell from KaTeX's outer tag table.
    // Mathematical or styled tags keep their native MathML cell visible.
    if (!rendered.includes('<semantics><mtable width="100%"><mtr><mtd width="50%"></mtd><mtd>')) {
        return '';
    }
    const match = rendered.match(
        /<mtd><mtext>([^<]*)<\/mtext><\/mtd><\/mtr><\/mtable><annotation\b/u
    );
    if (!match) return '';
    return `<span class="math-display-equation-number">${match[1]}</span>`;
}

function wrapMathFallback(source, displayMode, target) {
    const fallback = renderMathFallback(source);
    return target === 'zotero-note'
        ? fallback
        : wrapMkteroMath(fallback, displayMode);
}

function renderMathFallback(source) {
    return `<code class="math-fallback">${escapeHTML(source)}</code>`;
}

const MATH_COMMAND_IN_TEXT = /\\(?:mathcal|mathrm|mathbf|mathbb|mathsf|mathit|frac|left|right|begin|end)\b/;

function normalizeOcrMathSource(source) {
    let normalized = unescapeMathHTMLEntities(source);
    normalized = splitTextCommandsContainingMath(normalized);
    normalized = restoreOcrTextSubscripts(normalized);
    normalized = collapseOcrTeXSpacing(normalized);
    normalized = repairOcrMathCommands(normalized);
    return dropOcrSpacingOnlyRows(normalized);
}

function repairOcrMathCommands(source) {
    // MinerU occasionally glues a trailing spacing command onto \end (for
    // example "\qquad\end{array}" becomes "\qend{array}"). KaTeX then rejects
    // the whole environment, so restore the missing command boundary.
    const withEnd = source.replace(/\\(?:q{1,3})end(?=\s*\{)/gu, '\\end');
    // OCR sometimes drops the \mathbf group and leaves an orphaned accent
    // command where a bold letter was typeset (for example "|\u}" for
    // "|\mathbf{u}"). KaTeX rejects the missing argument, so render the letter
    // the command was named after instead.
    return withEnd.replace(/\\(u|v|c|r|H|d|b|t|k)(?=[}_^]|\s*$)/gu, '$1');
}

const OCR_TEX_SPACING = '(?:[ \\t\\r\\n]|\\\\(?:qquad|quad|thinspace|medspace|thickspace|enspace|enskip)|\\\\[,;!:]|\\\\ )';
const OCR_SPACING_ROW = new RegExp(`^(?:${OCR_TEX_SPACING})*$`, 'u');
const OCR_SPACING_BEFORE_END = new RegExp(`^((?:${OCR_TEX_SPACING})*)(\\\\end(?:\\s*\\{[^{}]*\\})?)$`, 'u');

function dropOcrSpacingOnlyRows(source) {
    if (!source.includes('\\\\')) return source;
    const parts = source.split('\\\\');
    const kept = [];
    for (const [index, part] of parts.entries()) {
        const beforeEnd = OCR_SPACING_BEFORE_END.exec(part);
        if (beforeEnd) {
            kept.push(beforeEnd[2]);
            continue;
        }
        // A row that only contains spacing macros is OCR noise from blank
        // space inside a boxed equation; keeping it stretches the array.
        if (index < parts.length - 1 && OCR_SPACING_ROW.test(part)) continue;
        kept.push(part);
    }
    return kept.join('\\\\');
}

function splitTextCommandsContainingMath(source) {
    let output = '';
    let index = 0;
    while (index < source.length) {
        const start = source.indexOf('\\text', index);
        if (start < 0) {
            output += source.slice(index);
            break;
        }
        output += source.slice(index, start);
        const afterName = start + 5;
        if (/[A-Za-z]/.test(source[afterName] || '')) {
            output += source.slice(start, afterName);
            index = afterName;
            continue;
        }
        let brace = afterName;
        while (brace < source.length && /[ \t]/.test(source[brace])) brace++;
        if (source[brace] !== '{') {
            output += source.slice(start, brace);
            index = brace;
            continue;
        }
        const group = readTeXGroup(source, brace);
        if (!group) {
            output += source.slice(start);
            break;
        }
        if (!MATH_COMMAND_IN_TEXT.test(group.inner)) {
            output += source.slice(start, group.end);
            index = group.end;
            continue;
        }
        const leading = group.inner.match(/^[^\\_^]+/)?.[0] || '';
        if (leading) output += `\\text{${leading}}`;
        output += group.inner.slice(leading.length);
        index = group.end;
    }
    return output;
}

function readTeXGroup(source, openBrace) {
    let depth = 1;
    let index = openBrace + 1;
    while (index < source.length && depth > 0) {
        const character = source[index];
        if (character === '\\') {
            index += 2;
            continue;
        }
        if (character === '{') depth++;
        else if (character === '}') depth--;
        index++;
    }
    if (depth !== 0) return null;
    return {
        inner: source.slice(openBrace + 1, index - 1),
        end: index,
    };
}

function restoreOcrTextSubscripts(source) {
    return source
        .replace(/_\s*\{text\s*\{([^}]*)\}\}/g, '_{\\text{$1}}')
        .replace(/_\s*\{text\s*\{([^}]*)\}/g, '_{\\text{$1}');
}

function collapseOcrTeXSpacing(source) {
    return source
        .replace(/\\([A-Za-z]+)\s+\{/g, '\\$1{')
        .replace(/_\s*\{/g, '_{')
        .replace(/\^\s*\{/g, '^{')
        .replace(/\\begin\{array\}\{([^}]+)\}/g, (_, columns) => (
            `\\begin{array}{${columns.replace(/\s+/g, '')}}`
        ));
}

function unescapeMathHTMLEntities(value) {
    return String(value)
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, '\'')
        .replace(/&apos;/g, '\'')
        .replace(/&amp;/g, '&');
}

function escapeHTML(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function escapeAttribute(value) {
    return escapeHTML(value).replace(/[\u0000-\u001F\u007F]/g, '');
}

function escapeKnownInlineTags(value) {
    return value
        .replace(/&lt;(br|sup|sub)&gt;/gi, '<$1>')
        .replace(/&lt;\/(br|sup|sub)&gt;/gi, '</$1>');
}

function sanitizeRawHTMLTable(value, mathBudget, target = 'mktero') {
    const source = String(value).trim();
    if (!/^<table(?:\s|>)/i.test(source) || !/<\/table>$/i.test(source)) {
        return null;
    }

    let output = '';
    let sourceIndex = 0;
    let tableCellDepth = 0;
    let codeDepth = 0;
    const tagPattern = /<\/?[a-z][^<>]*>/gi;
    for (const match of source.matchAll(tagPattern)) {
        const text = source.slice(sourceIndex, match.index);
        output += renderRawTableText(
            text,
            tableCellDepth > 0 && codeDepth === 0,
            mathBudget,
            target
        );
        const closing = /^<\s*\//.test(match[0]);
        const tagName = /^<\s*\/?\s*([a-z][a-z0-9]*)/i.exec(match[0])?.[1]
            ?.toLowerCase();
        if (SAFE_TABLE_TAGS.has(tagName)) {
            output += sanitizeTableTag(match[0], tagName, closing);
            const depthChange = closing ? -1 : 1;
            if (tagName === 'td' || tagName === 'th') {
                tableCellDepth = Math.max(0, tableCellDepth + depthChange);
            }
            if (tagName === 'code') {
                codeDepth = Math.max(0, codeDepth + depthChange);
            }
        }
        else {
            output += escapeHTML(match[0]);
        }
        sourceIndex = match.index + match[0].length;
    }
    const trailingText = source.slice(sourceIndex);
    output += renderRawTableText(
        trailingText,
        tableCellDepth > 0 && codeDepth === 0,
        mathBudget,
        target
    );
    return output;
}

function renderRawTableText(value, renderMath, mathBudget, target) {
    return renderMath
        ? renderRawTableInlineMath(value, mathBudget, target)
        : escapeHTMLText(value);
}

function renderRawTableInlineMath(value, mathBudget, target) {
    const source = String(value);
    const matches = findInlineMathMatches(source);
    if (!matches.length) return escapeHTMLText(source);

    let output = '';
    let sourceIndex = 0;
    for (const match of matches) {
        output += escapeHTMLText(source.slice(sourceIndex, match.start));
        output += renderMath(match.text, false, mathBudget, target);
        sourceIndex = match.end;
    }
    output += escapeHTMLText(source.slice(sourceIndex));
    return output;
}

function sanitizeTableTag(rawTag, tagName, closing) {
    if (closing) return `</${tagName}>`;
    let attributes = '';
    const attributeNames = tagName === 'td' || tagName === 'th'
        ? ['rowspan', 'colspan']
        : tagName === 'col' || tagName === 'colgroup'
            ? ['span']
            : [];
    for (const name of attributeNames) {
        const value = readNumericHTMLAttribute(rawTag, name);
        if (value !== null) attributes += ` ${name}="${value}"`;
    }
    return `<${tagName}${attributes}>`;
}

function readNumericHTMLAttribute(rawTag, name) {
    const source = rawTag
        .replace(/^<\s*[a-z][a-z0-9]*/i, '')
        .replace(/\/?>\s*$/, '');
    const attributePattern = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    for (const match of source.matchAll(attributePattern)) {
        if (match[1].toLowerCase() !== name) continue;
        const rawValue = match[2] ?? match[3] ?? match[4];
        if (!/^\d+$/.test(rawValue)) return null;
        const value = Number(rawValue);
        return Number.isSafeInteger(value) && value >= 1 && value <= 1000
            ? String(value)
            : null;
    }
    return null;
}

function escapeHTMLText(value) {
    return escapeHTML(value).replace(
        /&amp;((?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]+);)/gi,
        '&$1'
    );
}
