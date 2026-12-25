import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createDehyphenatedPdfAnnotationTextIndex,
    createHyphenFoldedPdfAnnotationTextIndex,
    createHyphenPreservingPdfAnnotationTextIndex,
    createPdfAnnotationTextIndex,
    normalizePdfAnnotationText,
} from '../src/markdown/pdf-annotation-text.js';

test('normalizes mathematical operator whitespace while preserving source ranges', () => {
    const markdown = 'Results (p<0.001), (r=0.563), from −3 to +2, ±2.';
    const pdf = 'Results (p < 0.001), (r = 0.563), from − 3 to + 2, ± 2.';
    const index = createPdfAnnotationTextIndex(pdf);
    const normalized = normalizePdfAnnotationText(pdf);
    const target = 'p<0.001';
    const from = index.text.indexOf(target);
    const range = index.sourceRange(from, target.length);

    assert.equal(normalizePdfAnnotationText(markdown), normalized);
    assert.equal(normalized, 'Results (p<0.001), (r=0.563), from -3 to +2, ±2.');
    assert.equal(pdf.slice(range.from, range.to), 'p < 0.001');
    assert.equal(normalizePdfAnnotationText('well - being'), 'well - being');
});

test('normalizes signed-number spacing after opening delimiters', () => {
    const source = 'Limits ( \t± 2 days), range [ + 3 ], set { − 4 }, '
        + 'LaTeX ( \\pm 5 days).';
    const index = createPdfAnnotationTextIndex(source);
    const normalized = 'Limits (±2 days), range [+3 ], set {-4 }, '
        + 'LaTeX (±5 days).';

    assert.equal(index.text, normalized);
    const target = '(±2 days)';
    const range = index.sourceRange(
        normalized.indexOf(target),
        target.length
    );
    assert.equal(source.slice(range.from, range.to), '( \t± 2 days)');
    assert.equal(normalizePdfAnnotationText('( ± value)'), '( ± value)');
    assert.equal(normalizePdfAnnotationText('( example)'), '( example)');
    assert.equal(normalizePdfAnnotationText('( \\pm value)'), '( ± value)');
});

test('handles repeated oversized signed-number spacing', () => {
    const fragment = `( ${' '.repeat(256)}± ${' '.repeat(256)}2)`;
    const source = Array(512).fill(fragment).join(' ');
    const expected = Array(512).fill('(±2)').join(' ');

    assert.equal(normalizePdfAnnotationText(source), expected);
});

test('normalizes PDF.js spacing around degree units while preserving source ranges', () => {
    const markdown = 'Basal body temperature increases by 0.3 °C.';
    const pdf = 'Basal body temperature increases by 0.3   ° C.';
    const markdownIndex = createPdfAnnotationTextIndex(markdown);
    const pdfIndex = createPdfAnnotationTextIndex(pdf);

    assert.equal(pdfIndex.text, markdownIndex.text);
    assert.equal(
        pdfIndex.text,
        'Basal body temperature increases by 0.3°C.'
    );

    const target = '0.3°C';
    const range = pdfIndex.sourceRange(
        pdfIndex.text.indexOf(target),
        target.length
    );
    assert.equal(pdf.slice(range.from, range.to), '0.3   ° C');
});

test('limits misencoded degree recovery to standalone temperature units', () => {
    assert.equal(
        normalizePdfAnnotationText('Thresholds 0.2\uFFFDC and 1\uFFFDF.'),
        'Thresholds 0.2°C and 1°F.'
    );
    assert.equal(
        normalizePdfAnnotationText(
            'Unrelated A\uFFFDC, 0.2\uFFFDK, 0.2\uFFFDCase, 0.2\uFFFDC2.'
        ),
        'Unrelated A\uFFFDC, 0.2\uFFFDK, 0.2\uFFFDCase, 0.2\uFFFDC2.'
    );
});

test('normalizes MinerU LaTeX symbols while preserving source ranges', () => {
    const markdown = 'Difference 0.30\\;^{\\circ}\\mathrm{C}; window \\pm2.';
    const pdf = 'Difference 0.30 °C; window ± 2.';
    const markdownIndex = createPdfAnnotationTextIndex(markdown);
    const pdfIndex = createPdfAnnotationTextIndex(pdf);
    const normalized = 'Difference 0.30°C; window ±2.';

    assert.equal(markdownIndex.text, normalized);
    assert.equal(pdfIndex.text, normalized);

    const degree = '0.30°C';
    const markdownDegreeRange = markdownIndex.sourceRange(
        normalized.indexOf(degree),
        degree.length
    );
    const pdfDegreeRange = pdfIndex.sourceRange(
        normalized.indexOf(degree),
        degree.length
    );
    assert.equal(
        markdown.slice(markdownDegreeRange.from, markdownDegreeRange.to),
        '0.30\\;^{\\circ}\\mathrm{C}'
    );
    assert.equal(
        pdf.slice(pdfDegreeRange.from, pdfDegreeRange.to),
        '0.30 °C'
    );

    const plusMinus = '±2';
    const plusMinusRange = markdownIndex.sourceRange(
        normalized.indexOf(plusMinus),
        plusMinus.length
    );
    assert.equal(
        markdown.slice(plusMinusRange.from, plusMinusRange.to),
        '\\pm2'
    );
    assert.equal(normalizePdfAnnotationText('\\pmod2'), '\\pmod2');
});

test('normalizes LaTeX Greek symbols and braced subscripts from PDF text', () => {
    const markdown = 'Raw Layer stores traces \\tau_{i} \\in T_{train,k} collected from training.';
    const pdf = 'Raw Layer stores traces 𝜏𝑖 ∈ Ttrain,𝑘 collected from training.';
    const markdownIndex = createPdfAnnotationTextIndex(markdown);
    const pdfIndex = createPdfAnnotationTextIndex(pdf);
    const normalized = 'Raw Layer stores traces τi∈Ttrain,k collected from training.';

    assert.equal(markdownIndex.text, normalized);
    assert.equal(pdfIndex.text, normalized);

    const formula = 'τi∈Ttrain,k';
    const formulaRange = markdownIndex.sourceRange(
        normalized.indexOf(formula),
        formula.length
    );
    assert.equal(
        markdown.slice(formulaRange.from, formulaRange.to),
        '\\tau_{i} \\in T_{train,k}'
    );
    assert.equal(
        normalizePdfAnnotationText('\\epsilon \\phi \\vartheta \\varkappa'),
        normalizePdfAnnotationText('𝜀 𝜙 𝜗 𝜘')
    );
    assert.equal(normalizePdfAnnotationText('Table_1 foo_bar'), 'Table_1 foo_bar');
    assert.equal(normalizePdfAnnotationText('A_B a_b X_1'), 'A_B a_b X_1');
    assert.equal(normalizePdfAnnotationText('foo_{bar}'), 'foobar');
    assert.equal(normalizePdfAnnotationText('\\input_{secret}'), '\\input_{secret}');
    assert.equal(normalizePdfAnnotationText('\\operatorname{foo}_{bar}'), '\\operatorname{foo}_{bar}');
    assert.equal(normalizePdfAnnotationText('\\tau_i'), 'τi');
    assert.equal(
        normalizePdfAnnotationText('A _ {t} = (P, \\Sigma_t, O _ {t}),\\tag{2}'),
        'At=(P, Σt, Ot),(2)'
    );
    assert.equal(
        normalizePdfAnnotationText(
            '(R _ {t}, \\Delta \\Sigma_ {t}, a _ {t}), \\tag{3}'
        ),
        '(Rt, ΔΣt, at),(3)'
    );
    assert.equal(
        normalizePdfAnnotationText('\\Delta\\Sigma_{t} is a structured state update'),
        'ΔΣt is a structured state update'
    );
    assert.equal(
        normalizePdfAnnotationText('\\Delta\\Sigma_{t} is a structured state update'),
        normalizePdfAnnotationText('ΔΣ_t is a structured state update')
    );
    assert.equal(
        normalizePdfAnnotationText('\\Delta \\Sigma_{t}'),
        normalizePdfAnnotationText('∆Σt')
    );
    assert.equal(normalizePdfAnnotationText('literal \\_value'), 'literal \\_value');
    assert.equal(normalizePdfAnnotationText('\\\\tau_i'), '\\\\tau_i');
    assert.equal(normalizePdfAnnotationText('\\\\tau_{i}'), '\\\\tau_{i}');
});

test('normalizes LaTeX relational operators while preserving source ranges', () => {
    const markdown = 'Limits x \\geq 2, y \\le 3, z \\neq 4.';
    const pdf = 'Limits x >= 2, y <= 3, z != 4.';
    const index = createPdfAnnotationTextIndex(markdown);
    const pdfIndex = createPdfAnnotationTextIndex(pdf);
    const normalized = 'Limits x≥2, y≤3, z≠4.';

    assert.equal(index.text, normalized);
    assert.equal(pdfIndex.text, normalized);
    assert.equal(
        normalizePdfAnnotationText('Limits x ≥ 2, y ≤ 3, z ≠ 4.'),
        normalized
    );
    const target = 'x≥2';
    const range = index.sourceRange(
        normalized.indexOf(target),
        target.length
    );
    const pdfRange = pdfIndex.sourceRange(
        normalized.indexOf(target),
        target.length
    );
    assert.equal(markdown.slice(range.from, range.to), 'x \\geq 2');
    assert.equal(pdf.slice(pdfRange.from, pdfRange.to), 'x >= 2');
    assert.equal(
        normalizePdfAnnotationText('x \\ge 2, y \\leq 3, z \\ne 4'),
        'x≥2, y≤3, z≠4'
    );
});

test('normalizes escaped Markdown percentages while preserving source ranges', () => {
    const markdown = 'Responses were 82\\% and 50\\%.';
    const index = createPdfAnnotationTextIndex(markdown);
    const target = '82%';
    const range = index.sourceRange(
        index.text.indexOf(target),
        target.length
    );

    assert.equal(index.text, 'Responses were 82% and 50%.');
    assert.equal(markdown.slice(range.from, range.to), '82\\%');
    assert.equal(normalizePdfAnnotationText('literal \\\\%'), 'literal \\\\%');
    assert.equal(
        normalizePdfAnnotationText('command \\percent'),
        'command \\percent'
    );
});

test('normalizes relational operators after opening delimiters', () => {
    const markdown = 'PA encompasses any body movement that results in energy '
        + 'expenditure ( \\geq 1.5 MET).';
    const pdf = 'PA encompasses any body movement that results in energy '
        + 'expenditure (≥\u20091.5 MET).';
    const markdownIndex = createPdfAnnotationTextIndex(markdown);
    const pdfIndex = createPdfAnnotationTextIndex(pdf);
    const normalized = 'PA encompasses any body movement that results in '
        + 'energy expenditure (≥1.5 MET).';

    assert.equal(markdownIndex.text, normalized);
    assert.equal(pdfIndex.text, normalized);

    const target = '(≥1.5 MET)';
    const markdownRange = markdownIndex.sourceRange(
        normalized.indexOf(target),
        target.length
    );
    const pdfRange = pdfIndex.sourceRange(
        normalized.indexOf(target),
        target.length
    );
    assert.equal(
        markdown.slice(markdownRange.from, markdownRange.to),
        '( \\geq 1.5 MET)'
    );
    assert.equal(
        pdf.slice(pdfRange.from, pdfRange.to),
        '(≥\u20091.5 MET)'
    );
    assert.equal(normalizePdfAnnotationText('( example)'), '( example)');
    assert.equal(normalizePdfAnnotationText('( \\\\geq 1.5)'), '( \\\\geq 1.5)');
    assert.equal(normalizePdfAnnotationText('( \\geqslant 1.5)'), '( \\geqslant 1.5)');
});

test('normalizes LaTeX temperature units from saved Markdown annotations', () => {
    const markdown = 'Temperature increased by 0.3^{\\circ}\\mathrm{C}.';
    const pdf = 'Temperature increased by 0.3 °C.';
    const markdownIndex = createPdfAnnotationTextIndex(markdown);
    const pdfIndex = createPdfAnnotationTextIndex(pdf);

    assert.equal(markdownIndex.text, 'Temperature increased by 0.3°C.');
    assert.equal(markdownIndex.text, pdfIndex.text);
    const range = markdownIndex.sourceRange(
        markdownIndex.text.indexOf('0.3°C'),
        '0.3°C'.length
    );
    assert.equal(
        markdown.slice(range.from, range.to),
        '0.3^{\\circ}\\mathrm{C}'
    );
});

test('normalizes statistical exponents before relational operators', () => {
    const markdown = 'The fitted model reports R^{2}=0.99.';
    const pdf = 'The fitted model reports R2 = 0.99.';
    const index = createPdfAnnotationTextIndex(markdown);
    const normalized = normalizePdfAnnotationText(markdown);

    assert.equal(normalized, normalizePdfAnnotationText(pdf));
    assert.equal(normalized, 'The fitted model reports R2=0.99.');
    const target = 'R2';
    const range = index.sourceRange(
        normalized.indexOf(target),
        target.length
    );
    assert.equal(markdown.slice(range.from, range.to), 'R^{2}');
    assert.equal(normalizePdfAnnotationText('x^{2}.'), 'x^{2}.');
    assert.equal(
        normalizePdfAnnotationText('R^{12345}=1'),
        'R^{12345}=1'
    );
});

test('leaves escaped, malformed, and oversized LaTeX-like input unchanged', () => {
    const fragment = '\\\\pm 2 ( \\\\pm 3) 0.30\\\\;^{\\circ}C '
        + '\\\\geq 2 \\geqslant 3 \\leqmatrix \\neqalign '
        + '\\pmod2 \\pmatrix '
        + '\\input{secret} 0.30\\;^{\\cir';
    const source = Array(1_000).fill(fragment).join(' ');

    assert.equal(normalizePdfAnnotationText(source), source);
});

test('distinguishes powers from numeric affiliation marks throughout a long author list', () => {
    const authors = 'Smith$^{1}$, Lin$^{2}$, ';
    const powers = 'x$^{2}$, 10 $^{2}$, α $^{2}$, Ab$^{2}$, Ab $^{2}$';
    const source = authors.repeat(512) + powers;
    const index = createPdfAnnotationTextIndex(source);
    assert.equal(index.text, 'Smith1, Lin2, '.repeat(512) + 'x$^{2}$, 10 $^{2}$, α $^{2}$, Ab$^{2}$, Ab 2');
    const range = index.sourceRange(index.text.lastIndexOf('Lin2') + 3, 1);
    assert.equal(source.slice(range.from, range.to), '$^{2}$');
});

test('normalizes bracketed MinerU superscript citations to PDF citation text', () => {
    const markdown = 'Sudden cardiac death $^{[1-4]}$ . Experimental evidence.';
    const pdf = 'Sudden cardiac death 1-4. Experimental evidence.';
    const markdownIndex = createPdfAnnotationTextIndex(markdown);
    const pdfIndex = createPdfAnnotationTextIndex(pdf);

    assert.equal(markdownIndex.text, pdfIndex.text);
    assert.equal(
        markdownIndex.text,
        'Sudden cardiac death 1-4. Experimental evidence.'
    );
    const target = '1-4';
    const range = markdownIndex.sourceRange(
        markdownIndex.text.indexOf(target),
        target.length
    );
    assert.equal(markdown.slice(range.from, range.to), '$^{[1-4]}$');
    assert.equal(
        normalizePdfAnnotationText('model x^{[1-4]}.'),
        'model x^{[1-4]}.'
    );
    assert.equal(
        normalizePdfAnnotationText('death $^{[not a citation]}$ .'),
        'death $^{[not a citation]}$.'
    );
});

test('flattens biological marker superscripts onto the PDF text layer', () => {
    const markdown = 'less naïve CD4 $^{+}$ T cells, a PD-1 $^{hi}$ population, '
        + 'and 2B4 $^{+}$ PD-1l $^{o}$ cells';
    const pdf = 'less na\u00A8\u0131ve CD4+ T cells, a PD-1hi population, '
        + 'and 2B4+ PD-1lo cells';
    const index = createPdfAnnotationTextIndex(markdown);

    assert.equal(
        normalizePdfAnnotationText(markdown),
        normalizePdfAnnotationText(pdf)
    );
    const target = 'CD4+';
    const range = index.sourceRange(
        index.text.indexOf(target),
        target.length
    );
    assert.equal(markdown.slice(range.from, range.to), 'CD4 $^{+}$');
    assert.equal(
        normalizePdfAnnotationText('$^{+}$ Treg had a PD-1 $^{+}$ phenotype'),
        '+ Treg had a PD-1+ phenotype'
    );
});

test('attaches a MinerU Greek symbol to surrounding punctuation', () => {
    const pdf = 'frequencies of IFN-\u03b3\u2013, TNF-';

    assert.equal(
        normalizePdfAnnotationText('frequencies of IFN- $\\gamma$ \u2013, TNF-'),
        normalizePdfAnnotationText(pdf)
    );
    assert.equal(
        normalizePdfAnnotationText('frequencies of IFN- \\gamma \u2013, TNF-'),
        normalizePdfAnnotationText(pdf)
    );
});

test('maps PDF line-end hyphens back to their original source range', () => {
    const source = '😀 Words were inves-\ntigated and evidence-based.';
    const index = createDehyphenatedPdfAnnotationTextIndex(source);
    const target = 'investigated';
    const from = index.text.indexOf(target);
    const range = index.sourceRange(from, target.length);

    assert.equal(
        index.text,
        '😀 Words were investigated and evidence-based.'
    );
    assert.equal(source.slice(range.from, range.to), 'inves-\ntigated');
});

test('preserves lexical hyphens without following whitespace', () => {
    const index = createDehyphenatedPdfAnnotationTextIndex(
        'evidence-based and well- being'
    );

    assert.equal(index.text, 'evidence-based and wellbeing');
});

test('preserves a lexical hyphen split across a PDF line', () => {
    const source = 'According to these authors 16, state-\nspace models.';
    const index = createHyphenPreservingPdfAnnotationTextIndex(source);
    const target = 'state-space';
    const from = index.text.indexOf(target);
    const range = index.sourceRange(from, target.length);

    assert.equal(
        index.text,
        'According to these authors 16, state-space models.'
    );
    assert.equal(source.slice(range.from, range.to), 'state-\nspace');
});

test('folds hyphen variants without losing their original source range', () => {
    const source = 'pre-\nexercise and evidence-based outcomes';
    const index = createHyphenFoldedPdfAnnotationTextIndex(source);
    const target = 'preexercise and evidencebased';
    const from = index.text.indexOf(target);
    const range = index.sourceRange(from, target.length);

    assert.equal(index.text, 'preexercise and evidencebased outcomes');
    assert.equal(
        source.slice(range.from, range.to),
        'pre-\nexercise and evidence-based'
    );
});

test('flattens LaTeX accents, sums, and exponents onto inline PDF glyphs', () => {
    const markdown = 'set point \\hat{G} = \\mu +\\sum_{i}\\beta_{i} and '
        + '\\bar{P}_t with \\sigma_G^2 +\\sigma_\\varepsilon^2, '
        + 'g_{i}\\in \\{0,1,2\\}.';
    const index = createPdfAnnotationTextIndex(markdown);

    assert.equal(
        index.text,
        'set point G=μ +Σiβi and Pt with σG2 +σε2, gi∈{0,1,2}.'
    );
    const target = 'G=μ';
    const range = index.sourceRange(index.text.indexOf(target), 1);
    assert.equal(markdown.slice(range.from, range.to), '\\hat{G}');
    assert.equal(
        createPdfAnnotationTextIndex('set point \u02C6G and \u0304Pt').text,
        'set point G and Pt'
    );
    assert.equal(
        normalizePdfAnnotationText('gi ∈ {0, 1, 2}'),
        'gi∈{0,1,2}'
    );
    assert.equal(
        normalizePdfAnnotationText('\\hat{G}{\\mathrm{genomic}}'),
        'Ggenomic'
    );
});

test('flattens HTML and TeX footnote superscripts onto inline PDF glyphs', () => {
    assert.equal(normalizePdfAnnotationText('Value<sup>2</sup> grows'), 'Value2 grows');
    assert.equal(normalizePdfAnnotationText('H<sub>2</sub>O'), 'H2O');
    assert.equal(normalizePdfAnnotationText('Smith$^{\\dagger}$ wrote'), 'Smith† wrote');
    assert.equal(normalizePdfAnnotationText('Smith ${}^{\\ddagger}$'), 'Smith‡');
    assert.equal(normalizePdfAnnotationText('Smith† wrote'), 'Smith† wrote');
    assert.equal(normalizePdfAnnotationText('<sup class="x">2</sup>'), '2');
    assert.match(normalizePdfAnnotationText('a <sup>2 and b</sub>'), /<sup>2 and b<\/sub>/u);
    const markdown = 'Value<sup>2</sup>';
    const index = createPdfAnnotationTextIndex(markdown);
    const range = index.sourceRange(index.text.indexOf('2'), 1);
    assert.equal(markdown.slice(range.from, range.to), '2');
});

test('a space between joined selection segments matches a PDF line break', () => {
    assert.equal(normalizePdfAnnotationText('Hello World'), 'Hello World');
    assert.equal(
        normalizePdfAnnotationText('Hello World'),
        normalizePdfAnnotationText('Hello\nWorld')
    );
    assert.notEqual(
        normalizePdfAnnotationText('HelloWorld'),
        normalizePdfAnnotationText('Hello\nWorld')
    );
});

test('a literal dagger and a TeX dagger normalize to the same text', () => {
    // The reader saves `Smith $^{\dagger}$` as "Smith † wrote", keeping the
    // space MinerU writes before the mark; the PDF text layer has "Smith†".
    const pdf = normalizePdfAnnotationText('Smith† wrote');
    assert.equal(normalizePdfAnnotationText('Smith † wrote'), pdf);
    assert.equal(normalizePdfAnnotationText('Smith $^{\\dagger}$ wrote'), pdf);
    assert.equal(normalizePdfAnnotationText('Lee ‡ said'), normalizePdfAnnotationText('Lee‡ said'));
    // Spacing away from a mark is unchanged.
    assert.equal(normalizePdfAnnotationText('Smith wrote'), 'Smith wrote');
});

test('TeX, reader, and PDF forms of a footnote mark normalize to the same text', () => {
    // The reader shows `$^{*}$` as KaTeX "∗" (or "*" as a footnote link) and
    // `$^{\star}$` as "⋆"; the PDF text layer has "Smith*" or "Smith∗".
    for (const [tex, glyphs, pdf] of [
        ['Smith $^{*}$ wrote', ['Smith ∗ wrote', 'Smith∗ wrote'], ['Smith* wrote', 'Smith∗ wrote']],
        ['Smith$^{\\ast}$ wrote', ['Smith∗ wrote'], ['Smith* wrote', 'Smith∗ wrote']],
        ['Smith $^{a,*}$ wrote', ['Smitha,∗ wrote'], ['Smitha,* wrote', 'Smitha,∗ wrote']],
        ['Smith $^{\\S}$ wrote', ['Smith § wrote', 'Smith§ wrote'], ['Smith§ wrote']],
        ['Smith $^{\\P}$ wrote', ['Smith¶ wrote'], ['Smith¶ wrote']],
        ['Smith $^{\\#}$ wrote', ['Smith# wrote'], ['Smith# wrote']],
        ['Smith $^{\\dag}$ wrote', ['Smith † wrote', 'Smith† wrote'], ['Smith† wrote']],
        ['Smith $^{\\star}$ wrote', ['Smith ⋆ wrote', 'Smith⋆ wrote'], ['Smith* wrote', 'Smith⋆ wrote']],
        ['Smith $^{1,\\dagger}$ wrote', ['Smith 1,† wrote', 'Smith1,† wrote'], ['Smith1,† wrote']],
        ['Smith${}^{*}$ wrote', ['Smith∗ wrote'], ['Smith* wrote']],
    ]) {
        const expected = normalizePdfAnnotationText(pdf[0]);
        assert.equal(normalizePdfAnnotationText(tex), expected, tex);
        for (const value of [...glyphs, ...pdf]) {
            assert.equal(normalizePdfAnnotationText(value), expected, value);
        }
    }
    assert.equal(normalizePdfAnnotationText('Smith $^{*}$ wrote'), 'Smith* wrote');
    assert.equal(normalizePdfAnnotationText('Smith $^{1,\\dagger}$ wrote'), 'Smith1,† wrote');
    // The mark maps back to its whole TeX source.
    const markdown = 'Smith $^{\\ast}$ wrote';
    const index = createPdfAnnotationTextIndex(markdown);
    const range = index.sourceRange(index.text.indexOf('*'), 1);
    assert.equal(markdown.slice(range.from, range.to), '$^{\\ast}$');
    // Ordinary spacing and other superscripts are unchanged.
    assert.equal(normalizePdfAnnotationText('Smith wrote 1, 2'), 'Smith wrote 1,2');
    assert.equal(normalizePdfAnnotationText('x $^{a}$ y'), 'xa y');
    assert.equal(normalizePdfAnnotationText('Smith $^{1,2}$ wrote'), 'Smith 1,2 wrote');
    assert.equal(normalizePdfAnnotationText('$^{\\foo}$'), '$^{\\foo}$');
});

test('an ASCII asterisk or hash in prose keeps its spacing', () => {
    assert.equal(normalizePdfAnnotationText('a * b'), 'a * b');
    assert.equal(normalizePdfAnnotationText('5 * 3'), '5 * 3');
    assert.equal(normalizePdfAnnotationText('item # 4'), 'item # 4');
    // Letters or digits alone in a superscript are not a mark.
    assert.equal(normalizePdfAnnotationText('Smith $^{ab}$ wrote'), normalizePdfAnnotationText('Smith $^{ab}$ wrote'));
});
