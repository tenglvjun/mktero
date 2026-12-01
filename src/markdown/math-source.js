// Formula copying hands the clipboard plain LaTeX, not the Markdown wrapper
// around it. Every delimiter form the reader can render is listed here, longest
// first so `$$` is never mistaken for two inline `$` markers.
const MATH_DELIMITER_PAIRS = Object.freeze([
    Object.freeze({ open: '$$', close: '$$' }),
    Object.freeze({ open: '\\[', close: '\\]' }),
    Object.freeze({ open: '\\(', close: '\\)' }),
    Object.freeze({ open: '$', close: '$', guarded: true }),
]);

/**
 * Strip the Markdown math delimiters from one formula source.
 *
 * The reader renders KaTeX from normalized source, so the caller usually
 * already holds the bare TeX. Saved snapshots keep the delimiters as text
 * (`$$E = mc^2$$`), and a display formula's widget source is the raw match
 * including them, so both paths need this.
 *
 * A single `$` pair is only unwrapped when nothing inside still looks like a
 * delimiter, so a paragraph that merely starts and ends with `$` is returned
 * unchanged instead of being silently truncated.
 */
export function stripMathDelimiters(source) {
    const text = String(source ?? '').trim();
    if (!text) return '';
    for (const { open, close, guarded } of MATH_DELIMITER_PAIRS) {
        if (text.length <= open.length + close.length) continue;
        if (!text.startsWith(open) || !text.endsWith(close)) continue;
        const inner = text.slice(open.length, text.length - close.length);
        if (guarded && hasUnescapedDollar(inner)) continue;
        const stripped = inner.trim();
        return stripped || text;
    }
    return text;
}

function hasUnescapedDollar(source) {
    return /(^|[^\\])\$/u.test(source);
}

// `line` starts after any Markdown container prefix and opening indent.
export function readDisplayMathOpening(line) {
    const close = line.startsWith('$$') ? '$$' : line.startsWith('\\[') ? '\\]' : null;
    if (!close) return null;
    const rest = line.slice(2).trimEnd();
    if (!rest) return { close, text: null };
    if (!rest.endsWith(close)) return null;
    const text = rest.slice(0, -close.length).trim();
    return text ? { close, text } : null;
}

export function isDisplayMathCloser(line, close) {
    return line.trim() === close;
}

// Scan real TeX groups, including ordinary math groups around a tag:
// escaped braces, comments, and escaped command names do not add tags.
export function equationTags(source) {
    const tags = [];
    let depth = 0;
    for (let index = 0; index < source.length;) {
        const character = source[index];
        if (character === '%') {
            const newline = source.indexOf('\n', index);
            index = newline < 0 ? source.length : newline + 1;
            continue;
        }
        if (character === '\\') {
            const command = /^\\(?:[A-Za-z]+|[^])/u.exec(source.slice(index, index + 64));
            const name = command?.[0] || '\\';
            if (name === '\\tag') {
                const start = index;
                index += name.length;
                const starred = source[index] === '*';
                if (starred) index++;
                while (/\s/u.test(source[index] || '') && index < source.length) index++;
                if (source[index] !== '{') return null;
                const open = index++;
                let groupDepth = 1;
                while (index < source.length && groupDepth) {
                    if (source[index] === '\\') index += 2;
                    else if (source[index] === '%') {
                        const newline = source.indexOf('\n', index);
                        index = newline < 0 ? source.length : newline + 1;
                    }
                    else {
                        if (source[index] === '{') groupDepth++;
                        else if (source[index] === '}') groupDepth--;
                        index++;
                    }
                }
                const closed = groupDepth === 0;
                tags.push({ start, open, end: index, depth, starred, closed,
                    inner: source.slice(open + 1, closed ? index - 1 : index) });
                continue;
            }
            index += name.length;
            continue;
        }
        if (character === '{') depth++;
        else if (character === '}' && --depth < 0) return null;
        index++;
    }
    return depth === 0 ? tags : null;
}

export const EQUATION_NUMBER_SOURCE = '[A-Z]?\\d+(?:\\.\\d+)?[a-z]?';
const EQUATION_NUMBER = new RegExp('^' + EQUATION_NUMBER_SOURCE + '$', 'u');

export function trailingEquationTags(source) {
    const first = source.indexOf('\\tag');
    if (first < 0 || !source.includes('\\tag', first + 4)) return null;
    const tags = equationTags(source);
    if (!tags || tags.length < 2 || source.slice(tags.at(-1).end).trim()) return null;
    const body = source.slice(0, tags[0].start);
    if (!body.trim()) return null;
    for (const [index, tag] of tags.entries()) {
        if (!tag.closed || tag.depth || (index > 0 && source.slice(tags[index - 1].end, tag.start).trim())) {
            return null;
        }
        const label = tag.inner.trim();
        tag.number = EQUATION_NUMBER.test(label) ? label : null;
    }
    return { body, tags };
}
