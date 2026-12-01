import { GFM, Line, parser } from '@lezer/markdown';
import { isDisplayMathCloser, readDisplayMathOpening } from './math-source.js';

export const DISPLAY_MATH_BLOCK = 'DisplayMath';
export const DISPLAY_MATH_PREFIX = 'DisplayMathContainerPrefix';
const CODE_FENCE = /^ {0,3}(?:`{3,}[^`]*|~{3,}.*)$/u;
const plainMarkdown = parser.configure(GFM);
const lookaheadByContext = new WeakMap();
const lookaheadByTree = new WeakMap();

export const displayMathExtension = {
    defineNodes: [{ name: DISPLAY_MATH_BLOCK, block: true }, DISPLAY_MATH_PREFIX],
    wrap: trackMathLookahead,
    parseBlock: [{
        name: DISPLAY_MATH_BLOCK,
        after: 'FencedCode',
        endLeaf(cx, line, leaf) {
            const start = displayMathStart(cx, line, line.depth);
            if (!start) return false;
            if (leaf.content.includes('`') && insideMultilineCode(cx, line)) return false;
            const paragraphStart = cx.parsedPos - cx.lineStart + leaf.start;
            const lookahead = lookaheadByContext.get(cx);
            lookahead.from = Math.min(lookahead.from, paragraphStart);
            return true;
        },
        parse(cx, line) {
            const start = displayMathStart(cx, line, cx.depth);
            if (!start) return false;
            const from = cx.lineStart + line.pos;
            const prefixes = [];
            for (let i = 0; i < start.followingLines; i++) {
                cx.nextLine();
                if (line.basePos > 0) {
                    prefixes.push(cx.elt(
                        DISPLAY_MATH_PREFIX,
                        cx.lineStart,
                        cx.lineStart + line.basePos
                    ));
                }
            }
            const to = cx.lineStart + line.text.length;
            cx.nextLine();
            cx.addElement(cx.elt(DISPLAY_MATH_BLOCK, from, to, prefixes));
            return true;
        },
    }],
};

export const markdownWithDisplayMath = parser.configure([GFM, displayMathExtension]);

function trackMathLookahead(parse, input, fragments, ranges) {
    const lookahead = { input, ranges, from: Infinity, to: 0, codeTree: null };
    lookaheadByContext.set(parse, lookahead);
    for (const fragment of fragments) {
        const old = lookaheadByTree.get(fragment.tree);
        if (!old) continue;
        const from = Math.max(fragment.from, old.from - fragment.offset);
        const to = old.to - fragment.offset;
        if (from >= fragment.to || from >= to) continue;
        // Lezer's Markdown fragment reuse only looks at node boundaries.
        // An edit after a reused node can close a previously unpaired block.
        const sameInput = old.input === input || (input.doc && old.input.doc === input.doc);
        if (to > fragment.to && !sameInput) {
            parse.fragments = null;
            lookahead.from = Infinity;
            lookahead.to = 0;
            break;
        }
        lookahead.from = Math.min(lookahead.from, from);
        lookahead.to = Math.max(lookahead.to, to);
    }
    return {
        get parsedPos() { return parse.parsedPos; },
        get stoppedAt() { return parse.stoppedAt; },
        stopAt(pos) { parse.stopAt(pos); },
        advance() {
            const tree = parse.advance();
            if (tree && lookahead.from < lookahead.to) {
                const { from, to } = lookahead;
                lookaheadByTree.set(tree, { input, from, to });
            }
            return tree;
        },
    };
}

function insideMultilineCode(cx, line) {
    const lookahead = lookaheadByContext.get(cx);
    const { input, ranges } = lookahead;
    lookahead.codeTree ??= plainMarkdown.parse(input, [], ranges);
    let node = lookahead.codeTree.resolveInner(cx.parsedPos + line.pos - ranges[0].from, 1);
    while (node) {
        if (node.name === 'InlineCode') return true;
        node = node.parent;
    }
    return false;
}

function displayMathStart(cx, line, depth) {
    if (line.indent - line.baseIndent >= 4 || (line.next !== 36 && line.next !== 92)) {
        return null;
    }
    const opening = readDisplayMathOpening(line.text.slice(line.pos));
    if (!opening) return null;
    if (opening.text !== null) return { followingLines: 0 };
    const probe = forkBlockContext(cx, line, depth);
    const match = findDisplayMathEnd(probe, opening.close);
    const lookahead = lookaheadByContext.get(cx);
    lookahead.from = Math.min(lookahead.from, cx.parsedPos + line.pos);
    lookahead.to = Math.max(lookahead.to, probe.parsedPos + probe.line.text.length + 1);
    return match;
}

function findDisplayMathEnd(lookahead, close) {
    let followingLines = 0;
    let hasContent = false;
    while (lookahead.nextLine()) {
        const next = lookahead.line;
        const source = next.text.slice(next.basePos);
        if (next.depth < lookahead.depth
            && (source.trim() || leavesBlockquote(lookahead, next.depth))) {
            return null;
        }
        followingLines++;
        const canBeDelimiter = next.indent - next.baseIndent < 4;
        if (canBeDelimiter && isDisplayMathCloser(source, close)) {
            return hasContent ? { followingLines } : null;
        }
        if (CODE_FENCE.test(source)
            || (canBeDelimiter && readDisplayMathOpening(next.text.slice(next.pos)))) {
            return null;
        }
        if (source.trim()) hasContent = true;
    }
    return null;
}

function leavesBlockquote(context, fromDepth) {
    for (let depth = fromDepth; depth < context.depth; depth++) {
        if (context.parentType(depth).name === 'Blockquote') return true;
    }
    return false;
}

// Lezer exposes nextLine(), but it can only look one line ahead without
// consuming input. Use a separate line and stack for that operation so
// Lezer applies its own list indentation, tabs, and quote continuation
// rules. The adapter relies on the pinned @lezer/markdown BlockContext.
function forkBlockContext(context, line, depth) {
    const stack = context.stack.slice(0, depth).map(block => ({ ...block }));
    const currentLine = new Line();
    currentLine.text = line.text;
    return Object.assign(Object.create(Object.getPrototypeOf(context)), context, {
        line: currentLine,
        stack,
        block: stack.at(-1),
    });
}

export function displayMathBlockSource(markdown, node) {
    const prefixes = node.getChildren(DISPLAY_MATH_PREFIX);
    let from = node.from;
    const parts = [];
    for (const prefix of prefixes) {
        parts.push(markdown.slice(from, prefix.from));
        from = prefix.to;
    }
    parts.push(markdown.slice(from, node.to));
    return parts.join('');
}
