import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
    MarkdownTranslationService,
    TRANSLATION_PROFILE_ID,
    TRANSLATION_PROMPT_VERSION,
} from '../src/ai/markdown-translation-service.js';
import { collectMarkdownTranslationBlocks } from '../src/markdown/markdown-translation-blocks.js';
import { assembleAlignedBlock, createAlignmentPlan } from '../src/markdown/translation-alignment.js';

const settings = {
    enabled: true, streaming: false, provider: 'custom', protocol: 'openai-chat-completions',
    apiBase: 'https://example.invalid/v1', model: 'example', apiKey: 'fixture', targetLanguage: 'zh-CN',
};
const documentKey = 'a'.repeat(64);
const markdown = '# Private heading\n\nAccuracy improved. Latency fell.\n\nKeep this paragraph.';
const options = { markdown, documentKey };
const v7 = 'mktero-translation-v7';
const v8 = 'mktero-translation-v8';
const hash = value => createHash('sha256').update(value).digest('hex');
const words = new Map([['Accuracy improved.', '准确率提高了。'], ['Latency fell.', '延迟下降了。']]);

function response(entries) {
    return entries.map(({ id, text }) => ({ id, text: words.get(text) || text })).reverse();
}

function rowCounts(rows) {
    const byBlock = Map.groupBy(rows, row => row.id.split('.')[0]);
    return Array.from(byBlock.values(), group => group.length);
}

function fixture({ generate = response, unfilteredLanguageLookup = false } = {}) {
    const records = new Map();
    const calls = [];
    const prompts = [];
    const writes = [];
    const service = new MarkdownTranslationService({
        getSettings: () => settings,
        createCacheKey: hash,
        aiGateway: { async generateText(request) {
            const entries = JSON.parse(request.messages[1].content);
            calls.push(entries);
            prompts.push(request.messages[0].content);
            assert.doesNotMatch(JSON.stringify(request.messages), /translation-\d+-|MKTEROPROTECTED|sourceRanges|sectionHeading/);
            for (const entry of entries) {
                const fields = entry.continuesFrom ? ['id', 'text', 'continuesFrom'] : ['id', 'text'];
                assert.deepEqual(Object.keys(entry), fields);
            }
            return { text: JSON.stringify(await generate(entries, calls.length)) };
        } },
        cache: {
            getTranslation: async (key, translationKey) => (
                key === documentKey ? structuredClone(records.get(translationKey) || null) : null
            ),
            getTranslationByLanguage: async (key, language, identity) => {
                if (key !== documentKey) return null;
                assert.equal(identity.promptVersion, TRANSLATION_PROMPT_VERSION);
                assert.equal(identity.translationProfile, TRANSLATION_PROFILE_ID);
                assert.equal(identity.settingsIdentity, JSON.stringify(settingsIdentity(language)));
                const record = [...records.values()].reverse().find(value => value.targetLanguage === language
                    && (unfilteredLanguageLookup || (value.promptVersion === identity.promptVersion
                        && value.translationProfile === identity.translationProfile
                        && value.settingsIdentity === identity.settingsIdentity)));
                return structuredClone(record || null);
            },
            async putTranslation(key, translationKey, value, { signal } = {}) {
                assert.equal(key, documentKey);
                assert.equal(value.partial, value.failedBlocks.length + (value.untranslatedBlockIDs?.length || 0) > 0);
                signal?.throwIfAborted();
                writes.push(translationKey);
                records.delete(translationKey);
                records.set(translationKey, structuredClone(value));
            },
        },
    });
    return { service, records, calls, prompts, writes };
}

function settingsIdentity(targetLanguage = settings.targetLanguage) {
    return {
        provider: settings.provider, protocol: settings.protocol, apiBase: settings.apiBase,
        model: settings.model, reasoning: 'none', targetLanguage, promptVersion: TRANSLATION_PROMPT_VERSION,
        translationProfile: TRANSLATION_PROFILE_ID,
    };
}

function translationKey(source, identity = settingsIdentity()) {
    return hash(JSON.stringify({ documentKey, source, ...identity }));
}

function installLegacy(records, { promptVersion, translationProfile, alignedIndices = [], partial = false }) {
    const identity = { ...settingsIdentity(), promptVersion, translationProfile };
    const key = translationKey(markdown, identity);
    const sourceBlocks = collectMarkdownTranslationBlocks(markdown).filter(block => block.translatable);
    const written = ['# 旧标题', '旧准确率。旧延迟。', '旧保留段落。'];
    const unitsByBlock = [['旧标题'], ['旧准确率。', '旧延迟。'], ['旧保留段落。']];
    const blocks = sourceBlocks.map((block, i) => {
        if (!alignedIndices.includes(i)) return { id: block.id, markdown: written[i] };
        const plan = createAlignmentPlan(block);
        return assembleAlignedBlock(block, plan.units.map(({ id }, j) => ({ id, translatedMarkdown: unitsByBlock[i][j] })), settings.targetLanguage);
    });
    const failedBlocks = partial ? [{ id: blocks[2].id, message: 'Interrupted' }] : [];
    if (partial) blocks[2].markdown = sourceBlocks[2].markdown;
    const record = {
        blocks,
        sourceBlocks: sourceBlocks.map(({ id, markdown }) => ({ id, markdown })),
        translatedMarkdown: blocks.map(block => block.markdown).join('\n\n'), comparisonMarkdown: '',
        settingsIdentity: JSON.stringify(identity), targetLanguage: settings.targetLanguage, model: settings.model,
        promptVersion, translationProfile, partial, failedBlocks,
    };
    records.set(key, record);
    return { key, record };
}

function visibleResult(record, key) {
    const { promptVersion, partial, ...value } = record;
    return { ...value, sourceMarkdown: markdown, translationKey: key, documentKey };
}

for (const [name, legacy] of [
    ['v7', { promptVersion: v7 }],
    ['original fully aligned v8', { promptVersion: v8, alignedIndices: [0, 1, 2] }],
    ['original mixed partial v8', { promptVersion: v8, alignedIndices: [1], partial: true }],
    ['partial v8 with the previous profile', {
        promptVersion: v8, translationProfile: 'mktero-translation-profile-v3', alignedIndices: [1], partial: true,
    }],
]) {
    test(`${name} is skipped for exact reads, correction reuse and visible block retries`, async () => {
        const { service, records, calls, writes } = fixture();
        const { key, record } = installLegacy(records, legacy);
        const old = structuredClone(record);
        const existingTranslation = visibleResult(record, key);
        const corrected = { ...options, markdown: `Added.\n\n${markdown}` };
        for (const source of [options, corrected]) {
            assert.equal(await service.getCachedDocumentTranslation(source), null);
            assert.deepEqual(await service.listCachedDocumentTranslationVariants(source), []);
            assert.equal(await service.reconcileDocumentTranslation({ ...source, existingTranslation }), null);
        }
        assert.deepEqual([calls, writes], [[], []]);
        const result = await service.translateDocument({ ...options, existingTranslation, retryBlockIDs: [record.blocks[2].id] });
        assert.equal(result.cacheHit, false);
        assert.equal(result.partial, false);
        assert.equal(result.promptVersion, TRANSLATION_PROMPT_VERSION);
        assert.equal(result.translationProfile, TRANSLATION_PROFILE_ID);
        assert.equal(result.translationKey, translationKey(markdown));
        assert.notEqual(result.translationKey, key);
        assert.deepEqual(writes, [result.translationKey]);
        assert.deepEqual(records.get(key), old);
        assert.deepEqual(calls.map(entries => entries.length), [4]);
        assert.equal(result.blocks.length, 3);
        assert.ok(result.blocks.every(block => block.alignment));
        assert.doesNotMatch(result.translatedMarkdown, /旧/);
        const reopened = await service.getCachedDocumentTranslation(options);
        assert.deepEqual(reopened.blocks, result.blocks);
        assert.equal(reopened.translationProfile, TRANSLATION_PROFILE_ID);
    });
}

for (const [name, changes] of [
    ['missing explicit profile', { translationProfile: undefined }],
    ['previous sentence segmentation profile', { translationProfile: 'mktero-translation-profile-v1' }],
    ['previous appendix segmentation profile', { translationProfile: 'mktero-translation-profile-v2' }],
    ['previous protected prompt', { promptVersion: v8, translationProfile: 'mktero-translation-profile-v3' }],
    ['non-exact profile', { translationProfile: `${TRANSLATION_PROFILE_ID} ` }],
    ['different prompt', { promptVersion: v7 }],
    ['different settings identity', { settingsIdentity: JSON.stringify({ ...settingsIdentity(), model: 'previous-model' }) }],
]) {
    test(`rejects a record under the current key or visible state with ${name}`, async () => {
        const { service, records, calls, writes } = fixture({ unfilteredLanguageLookup: true });
        const { record } = installLegacy(records, { promptVersion: v8, alignedIndices: [1], partial: true });
        const key = translationKey(markdown);
        const mismatched = {
            ...record,
            promptVersion: TRANSLATION_PROMPT_VERSION,
            settingsIdentity: JSON.stringify(settingsIdentity()),
            translationProfile: TRANSLATION_PROFILE_ID,
            ...changes,
        };
        records.set(key, mismatched);
        const existingTranslation = { ...visibleResult(mismatched, key), promptVersion: mismatched.promptVersion };
        assert.equal(await service.getCachedDocumentTranslation(options), null);
        assert.deepEqual(await service.listCachedDocumentTranslationVariants(options), []);
        assert.equal(await service.reconcileDocumentTranslation({ ...options, existingTranslation }), null);
        const corrected = { ...options, markdown: `Added.\n\n${markdown}` };
        assert.equal(await service.getCachedDocumentTranslation(corrected), null);
        assert.equal(await service.reconcileDocumentTranslation({ ...corrected, existingTranslation }), null);
        assert.deepEqual([calls, writes], [[], []]);
        const result = await service.translateDocument({ ...options, existingTranslation, retryBlockIDs: [record.blocks[2].id] });
        assert.deepEqual(calls.map(entries => entries.length), [4]);
        assert.equal(result.blocks.length, 3);
        assert.equal(result.translationProfile, TRANSLATION_PROFILE_ID);
        assert.doesNotMatch(result.translatedMarkdown, /旧/);
    });
}

test('skips newer legacy records while reusing a partial current profile on correction and retry', async () => {
    let failLastBlock = true;
    const { service, records, calls, writes } = fixture({ generate(entries) {
        return response(entries).filter(row => !failLastBlock || row.text !== 'Keep this paragraph.');
    } });
    const partial = await service.translateDocument(options);
    assert.equal(partial.partial, true);
    assert.equal(partial.translationProfile, TRANSLATION_PROFILE_ID);
    const completedCalls = calls.length;
    failLastBlock = false;
    installLegacy(records, { promptVersion: v8, alignedIndices: [1], partial: true });
    const corrected = { ...options, markdown: `Added.\n\n${markdown}` };
    const [cached] = await service.listCachedDocumentTranslationVariants(corrected);
    assert.equal(cached.translationProfile, TRANSLATION_PROFILE_ID);
    assert.equal(cached.partial, true);
    assert.equal(cached.blocks[2].markdown, partial.blocks[1].markdown);
    assert.equal(cached.blocks[2].alignment.units.length, 2);
    records.delete(partial.translationKey);
    const visible = await service.reconcileDocumentTranslation({
        ...corrected,
        existingTranslation: visibleResult(partial, partial.translationKey),
    });
    assert.deepEqual(visible.failedBlocks, cached.failedBlocks);
    assert.equal(records.get(partial.translationKey).partial, true);
    assert.equal(records.get(partial.translationKey).translationProfile, TRANSLATION_PROFILE_ID);
    const retried = await service.translateDocument(corrected);
    assert.equal(retried.partial, false);
    assert.equal(retried.translationProfile, TRANSLATION_PROFILE_ID);
    const retriedSources = calls.slice(completedCalls).flat().map(row => row.text);
    assert.deepEqual(retriedSources.sort(), ['Added.', 'Keep this paragraph.']);
    assert.deepEqual(writes, [partial.translationKey, partial.translationKey, retried.translationKey]);
    assert.doesNotMatch(retried.translatedMarkdown + retried.comparisonMarkdown, /旧|translation-|alignment|\.s1/);
});

test('rejects a removed per-block alignment upgrade before sending source text', async () => {
    const { service, records, calls, writes } = fixture();
    const { record, key } = installLegacy(records, { promptVersion: v7 });
    await assert.rejects(service.translateDocument({
        ...options, alignmentBlockID: record.blocks[1].id, existingTranslation: visibleResult(record, key),
    }), { code: 'AI_INVALID_REQUEST' });
    assert.deepEqual([calls, writes], [[], []]);
});

for (const [fault, expectedCalls] of [
    ['missing', 2], ['duplicate', 2], ['empty', 2], ['wrong-key', 2], ['foreign', 4], ['cross-block', 3],
]) {
    test(`v9 limits retries for translation row errors (${fault})`, async () => {
        const { service, calls } = fixture({ generate(rows, attempt) {
            const answer = response(rows);
            if (attempt !== 1) return answer;
            const row = answer.find(entry => entry.id === 'b1.s2');
            if (fault === 'missing') return answer.filter(entry => entry !== row);
            if (fault === 'duplicate') answer.push({ ...row });
            if (fault === 'empty') row.text = ' ';
            if (fault === 'wrong-key') {
                row.translatedMarkdown = row.text;
                delete row.text;
            }
            if (fault === 'foreign') row.id = 'b99.s1';
            if (fault === 'cross-block') row.id = 'b2.s1';
            return answer;
        } });
        // A foreign ID invalidates the entire batch. A known ID collision affects only its two owners.
        const source = 'Accuracy improved. Latency fell.\n\nKeep this paragraph.\n\nControl.';
        const result = await service.translateDocument({ documentKey, markdown: source });
        assert.equal(result.partial, false);
        assert.equal(result.completedBlocks, 3);
        assert.equal(calls.length, expectedCalls);
        assert.deepEqual(calls[1].map(row => row.text), [...words.keys()]);
        if (expectedCalls >= 3) assert.deepEqual(calls[2], [{ id: 'b1.s1', text: 'Keep this paragraph.' }]);
        if (expectedCalls === 4) assert.deepEqual(calls[3], [{ id: 'b1.s1', text: 'Control.' }]);
        assert.ok(result.blocks.every(block => block.alignment?.version === 1));
        assert.deepEqual(result.blocks[0].alignment.units.map(unit => unit.translatedMarkdown), [...words.values()]);
    });
}

test('v9 isolates the v8 attachment identity and decodes an aligned v9 copy', async () => {
    const markdown = 'Compare $x$. Measure latency.';
    const { service, calls } = fixture();
    const result = await service.translateDocument({ markdown, documentKey });
    const format = await service.prepareTranslationAttachment({ documentKey, markdown });
    const copy = format.encode(result);
    const legacyKey = await service.createCacheKey(JSON.stringify([
        'mktero-translation-profile-v3', 'mktero-translation-v8', documentKey, markdown,
    ]));
    assert.notEqual(format.identity, legacyKey);
    assert.equal(format.decode({ ...copy, identity: legacyKey }, 'zh-CN'), null);
    const restored = format.decode(copy, 'zh-CN');
    assert.equal(restored.translatedMarkdown, result.translatedMarkdown);
    assert.deepEqual(restored.blocks, result.blocks);
    assert.equal(copy.version, 1);
    assert.match(JSON.stringify(copy), /MKTEROPROTECTED/u);
    assert.doesNotMatch(JSON.stringify(copy), /MK\d+Z|sourceRanges|apiBase/u);
    assert.equal(calls.length, 1);
});

test('v9 restores a reordered reply and retries only the incomplete block', async () => {
    const markdown = 'Compare $x$. Tests improved.\n\n> Note: Preserve [8].';
    const { service, calls, prompts } = fixture({ generate: (rows, attempt) => rows
        .filter(row => attempt !== 1 || row.id !== 'b1.s2')
        .map(({ id, text }) => ({
            id,
            text: text.replace('Compare', '比较').replace('Tests improved.', '结果改善。').replace('Preserve', '保留'),
            sourceRanges: [{ from: 500, to: 600 }],
        }))
        .reverse() });
    const result = await service.translateDocument({ markdown, documentKey });
    assert.deepEqual(calls.map(rows => rows.map(row => row.id)), [
        ['b1.s1', 'b1.s2', 'b2'], ['b1.s1', 'b1.s2'],
    ]);
    assert.match(prompts[1], /Check ids, nonempty text, structure and markers/);
    assert.equal(result.completedBlocks, 2);
    assert.equal(result.translatedMarkdown, '比较 $x$.结果改善。\n\n> Note: 保留 [8].');
    assert.equal(result.blocks[0].alignment.units.length, 2);
    assert.deepEqual(result.blocks[0].alignment.units[0].sourceRanges, [{ from: 0, to: 12 }]);
    assert.match(result.blocks[0].markdown, /MKTEROPROTECTED0PLACEHOLDER/u);
    assert.match(result.blocks[1].markdown, /MKTEROPROTECTED1PLACEHOLDER/u);
    assert.doesNotMatch(JSON.stringify(result.blocks), /MK\d+Z/u);
    assert.equal(result.promptVersion, 'mktero-translation-v9');
    assert.equal(result.translationProfile, 'mktero-translation-profile-v4');
});

test('v9 sends title case and keeps a caption label in its sentence', async () => {
    const title = 'Relative Growth in Expenditures and Math Scores, United States, 1978–2015';
    const markdown = 'See Fig. 1.\n\n![](images/1.png)\n\nFig. 1. ' + title;
    const target = '1978–2015 年美国教育支出与数学成绩的相对增长';
    const { service, calls, prompts } = fixture({ generate: rows => rows.map(({ id, text }) => ({
        id, text: text.replace(title, target),
    })) });
    const result = await service.translateDocument({ markdown, documentKey });
    assert.equal(calls.length, 1);
    assert.match(prompts[0], /figure captions and table titles.*Title Case/u);
    assert.ok(calls[0].some(row => row.text.includes(title)));
    assert.ok(result.translatedMarkdown.includes('Fig. 1. ' + target));
});

test('v9 requires an array of id and text objects even for one title', async () => {
    const title = 'Relative Growth in Expenditures and Math Scores, United States, 1978–2015';
    const target = '1978–2015 年美国教育支出与数学成绩的相对增长';
    const { service, calls, prompts } = fixture({ generate([{ id }], attempt) {
        if (attempt === 1) return [id, target];
        if (attempt === 2) return { id, text: target };
        return [{ id, text: target }];
    } });
    const result = await service.translateDocument({ markdown: '## ' + title, documentKey });
    assert.equal(calls.length, 3);
    for (const prompt of prompts) assert.ok(prompt.includes('[{"id":"b1.s1","text":"..."}]'));
    assert.equal(result.completedBlocks, 1);
    assert.equal(result.translatedMarkdown, '## ' + target);
});

test('v9 repairs a misplaced marker within the affected block', async () => {
    const markdown = 'Compare $x$. Measure latency.\n\nKeep the control.';
    const { service, calls } = fixture({ generate: rows => rows.map(({ id, text }) => {
        if (id.includes('segment-')) return { id, text: '译' + text };
        if (id === 'b1.s1') return { id, text: text.replace('MK0Z', '') };
        if (id === 'b1.s2') return { id, text: text + 'MK0Z' };
        return { id, text };
    }) });
    const result = await service.translateDocument({ markdown, documentKey });
    assert.deepEqual(calls.map(rows => rows.length), [3, 2, 2, 2]);
    assert.deepEqual(calls[3], [
        { id: 's1.segment-0', text: 'Compare' },
        { id: 's2.segment-0', text: 'Measure latency.' },
    ]);
    assert.equal(result.blocks[0].alignment.units.length, 2);
    assert.equal(result.partial, false);
    assert.match(result.blocks[0].alignment.units[0].translatedMarkdown, /MKTEROPROTECTED/u);
    assert.doesNotMatch(result.blocks[0].alignment.units[1].translatedMarkdown, /MKTEROPROTECTED/u);
});

test('persists locally planned sentence groups through reordered responses, reopening and correction reuse', async () => {
    const { service, records, calls } = fixture();
    const group = 'Chen et al. Smith repeated the trial.';
    const source = `Known result. ${group} Final observation.\n\nMore details are in Section A.1.2. Replication used model v2.3.`;
    const result = await service.translateDocument({ documentKey, markdown: source });
    assert.equal(result.partial, false);
    assert.deepEqual(rowCounts(calls[0]), [3, 2]);
    assert.doesNotMatch(JSON.stringify(calls), /sourceKind|sentence-group/);
    assert.deepEqual(result.blocks[0].alignment.units.map(unit => unit.sourceKind),
        [undefined, 'sentence-group', undefined]);
    assert.equal(result.blocks[0].alignment.units[1].translatedMarkdown, group);
    assert.deepEqual(result.blockRanges[0].alignmentUnits.map(unit => unit.sourceKind),
        [undefined, 'sentence-group', undefined]);
    const stored = records.get(result.translationKey);
    stored.blocks[0].alignment.units[0].sourceKind = 'sentence-group';
    delete stored.blocks[0].alignment.units[1].sourceKind;
    const reopened = await service.getCachedDocumentTranslation({ documentKey, markdown: source });
    assert.deepEqual(reopened.blocks[0].alignment.units.map(unit => unit.sourceKind),
        [undefined, 'sentence-group', undefined], 'source precision is reconstructed locally, never trusted from cache');
    const corrected = await service.getCachedDocumentTranslation({ documentKey, markdown: `Preface.\n\n${source}` });
    assert.deepEqual(corrected.blocks[1].alignment.units.map(unit => unit.sourceKind),
        [undefined, 'sentence-group', undefined]);
    assert.equal(corrected.blocks[1].alignment.units[1].translatedMarkdown, group);
    assert.equal(calls.length, 1, 'reopening and relocating verified groups stays offline');
});

test('corrupt current alignments lose provenance while the translation stays readable', async () => {
    const { service, records, calls, writes } = fixture();
    const result = await service.translateDocument(options);
    const stored = records.get(result.translationKey);
    stored.blocks[1].alignment.units[0].translatedMarkdown = 'stale sentence';
    stored.blocks[2].alignment.version = 99;
    const reopened = await service.translateDocument(options);
    assert.equal(reopened.translatedMarkdown, result.translatedMarkdown);
    assert.equal(reopened.partial, false);
    assert.deepEqual(reopened.blocks.map(block => Boolean(block.alignment)), [true, false, false]);
    assert.deepEqual([calls.length, writes.length], [1, 1]);
});

test('incorrect stored source ranges are rejected both on exact reopen and when relocating the old block', async () => {
    const { service, records, calls } = fixture();
    const generated = await service.translateDocument(options);
    const stored = records.get(generated.translationKey);
    const unit = stored.blocks[1].alignment.units[1];
    assert.deepEqual(unit.sourceRanges, [{ from: 19, to: 32 }]);
    unit.sourceRanges = [{ from: 0, to: 18 }];
    const exact = await service.getCachedDocumentTranslation(options);
    const corrected = await service.getCachedDocumentTranslation({ ...options, markdown: `Added.\n\n${markdown}` });
    for (const block of [exact.blocks[1], corrected.blocks[2]]) {
        assert.equal(block.markdown, '准确率提高了。延迟下降了。');
        assert.equal(block.alignment, undefined);
    }
    assert.equal(calls.length, 1);
});

test('v9 keeps a document-wide marker prefix across batches, retries and plain fragments', async () => {
    const source = 'MKX0X7Z is a literal.\n\n# Study\n\n> Compare $x$ and MK0Z.';
    const { service, calls, prompts } = fixture({ generate: rows => rows.map(({ id, text }) => ({
        id, text: text.replace('MKX1X0Z', '').replace('Compare', '比较'),
    })) });
    const result = await service.translateDocument({ documentKey, markdown: source });
    assert.equal(result.partial, false);
    assert.equal(calls.length, 5);
    assert.ok(prompts.slice(0, 4).every(prompt => prompt.includes('MKX1X<digits>Z')));
    assert.ok(prompts[2].includes('[{"id":"b1","text":"..."}]'));
    assert.deepEqual(calls[2], [{ id: 'b1', text: '> Compare MKX1X0Z and MK0Z.' }]);
    assert.deepEqual(calls[3], calls[2]);
    assert.deepEqual(calls[4], [
        { id: 'segment-0', text: '> Compare' },
        { id: 'segment-1', text: 'and MK0Z.' },
    ]);
    assert.equal(result.translatedMarkdown, source.replace('Compare', '比较'));
});

test('revision retains alignment only on a uniquely relocatable, unchanged block', async () => {
    const { service, calls } = fixture();
    const source = 'Accuracy improved. Latency fell.\n\nRepeated.\n\nRepeated.\n\nMarker (1).';
    const baseline = await service.translateDocument({ documentKey, markdown: source });
    const revised = await service.getCachedDocumentTranslation({ documentKey,
        markdown: `Added.\n\n${source.replace('Marker (1).', 'Marker.')}` });
    assert.deepEqual(revised.blocks.map(block => Boolean(block.alignment)), [false, true, false, false, false]);
    assert.notEqual(revised.blocks[1].alignment.units[0].id, baseline.blocks[0].alignment.units[0].id);
    assert.equal(revised.blocks[1].markdown, baseline.blocks[0].markdown);
    assert.deepEqual(revised.failedBlocks.map(block => block.id), [revised.blocks[0].id]);
    assert.equal(calls.length, 1);
});

test('continued equation paragraphs share wire context but do not claim sentence alignment', async () => {
    const { service, calls, prompts } = fixture();
    const source = 'The response is given by\n\n$$x$$\n\nwhere latency matters.';
    const result = await service.translateDocument({ documentKey, markdown: source });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], [
        { id: 'b1', text: 'The response is given by' },
        { id: 'b2', text: 'where latency matters.', continuesFrom: 'b1' },
    ]);
    assert.doesNotMatch(prompts[0], /\[\{"id":/u);
    assert.ok(result.blocks.every(block => !block.alignment));
});

test('batch source budget accounts for per-unit wire overhead without issuing one call per sentence', async () => {
    const { service, calls } = fixture();
    const source = Array.from({ length: 6 }, () => 'Long enough. '.repeat(70).trim()).join('\n\n');
    const result = await service.translateDocument({ documentKey, markdown: source });
    assert.equal(result.partial, false);
    assert.ok(calls.length > 1 && calls.length < 6);
    assert.deepEqual(calls.flatMap(rowCounts), Array(6).fill(70));
});
