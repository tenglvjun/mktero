import { directMinerUProfile } from '../src/mineru/direct-profile.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCacheOwnershipStorage, createCacheLibrarySnapshot, createZoteroCacheLifecycle,
    CACHE_DELETE_DELAY_MS, CACHE_STARTUP_DELAY_MS, CACHE_SWEEP_INTERVAL_MS } from '../src/platform/zotero-cache-lifecycle.js';
import { createZoteroMarkdownCache, createMarkdownCacheKey, createMarkdownCacheKeyFromHash } from '../src/cache/markdown-cache.js';
import { createZoteroMinerUResultStore } from '../src/cache/mineru-result-store.js';
import { createZoteroPDFTextIndexCache } from '../src/cache/pdf-text-index-cache.js';
import { createZoteroMarkdownReadingPositionStore } from '../src/cache/markdown-reading-position-store.js';
import { createZoteroMarkdownAnnotationStore } from '../src/cache/markdown-annotation-store.js';
import { createZoteroMarkdownRevisionStore } from '../src/platform/zotero-markdown-revision-store.js';
import { createZoteroMinerUImportIndex } from '../src/cache/mineru-import-index.js';
import { createMarkdownReadinessController } from '../src/cache/markdown-readiness-controller.js';
import { createLLMCacheIdentity } from '../src/mineru/llm-cache-profile.js';
import { ownedCacheResources } from '../src/cache/cache-owned-resources.js';
import { sha256Hex } from '../src/core/sha256.js';

const DATA = Uint8Array.of(1, 2, 3);
const HASH = await sha256Hex(DATA);
const pathUtils = { join: path.join, parent: path.dirname, filename: path.basename };
const tick = () => new Promise(resolve => setImmediate(resolve));

async function fixture(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mktero-cache-lifecycle-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const io = {
        async exists(file) { try { await fs.access(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } },
        async stat(file) { const s = await fs.lstat(file); return { type: s.isFile() ? 'regular' : 'directory', size: s.size, lastModified: s.mtimeMs }; },
        readUTF8: file => fs.readFile(file, 'utf8'),
        read: async file => new Uint8Array(await fs.readFile(file)),
        async writeUTF8(file, data, { tmpPath } = {}) { await fs.writeFile(tmpPath || file, data); if (tmpPath) await fs.rename(tmpPath, file); },
        async write(file, data, { tmpPath } = {}) { await fs.writeFile(tmpPath || file, data); if (tmpPath) await fs.rename(tmpPath, file); },
        makeDirectory: file => fs.mkdir(file, { recursive: true }),
        getChildren: async file => (await fs.readdir(file)).map(name => path.join(file, name)),
        remove: (file, { recursive = false, ignoreAbsent = false } = {}) => fs.rm(file, { recursive, force: ignoreAbsent }),
        move: (from, to) => fs.rename(from, to),
    };
    const items = [];
    const observers = new Map();
    const zotero = { Profile: { dir }, Libraries: { getAll: () => [{ libraryID: 1 }] },
        Items: { async getAll(libraryID, top, deleted) {
            assert.equal(top, false); assert.equal(deleted, true);
            return items.filter(item => item.libraryID === libraryID);
        } },
        Notifier: { registerObserver(observer, types, id) { observers.set(id, { observer, types }); return id; },
            unregisterObserver(id) { observers.delete(id); } },
        Promise: { delay: async () => {} },
    };
    return { dir, io, zotero, items, observers, options: { zotero, ioUtils: io, pathUtils } };
}

function record() {
    return { libraryID: 1, attachmentKey: 'PDF1', itemID: 1, sourceHash: HASH, sourceBytes: 3,
        artifacts: [{ store: 'markdown', key: 'b'.repeat(64) }], orphanedAt: null };
}

test('ownership is atomic, bounded, strict and preserved on corruption', async t => {
    const f = await fixture(t);
    const storage = createCacheOwnershipStorage(f.options);
    assert.deepEqual(await storage.read(), []);
    await storage.write([record()]);
    assert.deepEqual(await storage.read(), [record()]);
    const file = path.join(f.dir, 'mktero-cache-owners/v1/index.json');
    assert.equal(await f.io.exists(`${file}.tmp`), false);
    await fs.writeFile(file, '{broken');
    await assert.rejects(storage.read());
    assert.equal(await fs.readFile(file, 'utf8'), '{broken');
    await assert.rejects(storage.write([record(), record()]), /Duplicate/);
});

test('content-hash key helper preserves shipped keys and resource mapping covers all storage kinds', async () => {
    const profile = 'existing-profile';
    assert.equal(await createMarkdownCacheKey(DATA, { parserProfile: profile }),
        await createMarkdownCacheKeyFromHash(HASH, { parserProfile: profile }));
    const imported = await createLLMCacheIdentity({ fileData: DATA, snapshotHash: 'c'.repeat(64) });
    const artifacts = await ownedCacheResources(HASH, { pdfIndexProfile: 'test-pdf-profile', imports: [imported] });
    assert.deepEqual(new Set(artifacts.map(a => a.store)), new Set(['markdown', 'raw', 'revisions', 'pdfIndex', 'readingPosition']));
    assert.ok(artifacts.some(a => a.store === 'raw' && a.key === imported.rawKey));
    assert.ok(artifacts.some(a => a.store === 'markdown' && a.key === imported.cacheKey));
    assert.ok(artifacts.length < 256);
});

test('library scan includes trashed duplicate PDFs and never requests downloads', async t => {
    const f = await fixture(t);
    const file = path.join(f.dir, 'input.pdf');
    await fs.writeFile(file, DATA);
    f.items.push({ id: 9, libraryID: 1, key: 'UNOPENED', deleted: true,
        isPDFAttachment: () => true, getFilePathAsync: async () => file });
    const scan = createCacheLibrarySnapshot(f.options);
    const result = await scan({ hashes: true });
    assert.equal(result.complete, true);
    assert.ok(result.sources.has(HASH));
    assert.ok(result.owners.has('1:UNOPENED'));
    f.items[0].getFilePathAsync = async () => false;
    const missing = await scan({ hashes: true });
    assert.equal(missing.complete, true);
    // A path that never resolved has no observable size, so it cannot be
    // claimed to share any candidate and is reported separately.
    assert.equal(missing.unidentified[0].reason, 'missing-file');
    assert.equal(missing.uncertainSources.size, 0);
    assert.equal((await scan({ hashes: false })).complete, true);
});

test('unknown libraries, oversized PDFs and files changed while hashing cannot justify cleanup', async t => {
    const f = await fixture(t);
    const scan = createCacheLibrarySnapshot(f.options);
    f.zotero.Libraries.getAll = () => [];
    assert.equal((await scan({ hashes: true })).complete, false);
    f.zotero.Libraries.getAll = () => [{ libraryID: 1 }];
    f.items.push({ id: 1, libraryID: 1, key: 'PDF1', isPDFAttachment: () => true, getFilePathAsync: async () => 'mock' });
    f.io.stat = async () => ({ type: 'regular', size: 512 * 1024 * 1024, lastModified: 1 });
    f.io.read = () => assert.fail('oversized PDF must not be read');
    const oversized = await scan({ hashes: true });
    assert.equal(oversized.complete, true);
    assert.equal(oversized.uncertainSources.get('*')[0].reason, 'oversized-file');
    let modified = 0;
    f.io.stat = async () => ({ type: 'regular', size: 3, lastModified: ++modified });
    f.io.read = async () => DATA;
    assert.equal((await scan({ hashes: true })).complete, false);
});

test('targeted deletion preserves other entries, rejects paths, and notifies only after success', async t => {
    const f = await fixture(t);
    const a = 'a'.repeat(64);
    const b = 'b'.repeat(64);
    const markdown = createZoteroMarkdownCache(f.options);
    const events = [];
    await markdown.put(a, { markdown: 'First', assets: [] });
    await markdown.put(b, { markdown: 'Second', assets: [] });
    markdown.setStoreChangeListener(event => events.push(event));
    await markdown.delete(a);
    await tick();
    assert.equal(await markdown.get(a), null);
    assert.equal((await markdown.get(b)).markdown, 'Second');
    assert.deepEqual(events, [{ type: 'removed', cacheKeys: [a] }]);
    assert.throws(() => markdown.delete('../escape'));
    const remove = f.io.remove;
    f.io.remove = async () => { throw new Error('permission denied'); };
    await assert.rejects(markdown.delete(b), /permission/);
    assert.equal(events.length, 1);
    f.io.remove = remove;
    await markdown.delete(b);
    await markdown.delete(b);

    const position = createZoteroMarkdownReadingPositionStore(f.options);
    await position.save(a, { cacheKey: b, anchor: { offset: 4 } });
    await position.save(b, { cacheKey: b, anchor: { offset: 8 } });
    await position.delete(a);
    assert.equal(await position.load(a, b), null);
    assert.equal((await position.load(b, b)).anchor.offset, 8);

    const pdf = createZoteroPDFTextIndexCache(f.options);
    const pdfRoot = path.join(f.dir, 'mktero-pdf-index/v1/entries');
    await fs.mkdir(path.join(pdfRoot, a), { recursive: true });
    await fs.mkdir(path.join(pdfRoot, b), { recursive: true });
    await pdf.delete(a);
    assert.equal(await f.io.exists(path.join(pdfRoot, a)), false);
    assert.equal(await f.io.exists(path.join(pdfRoot, b)), true);
    assert.throws(() => pdf.delete('../escape'));
});

test('annotation cleanup removes only exact item files and their corrupt backups', async t => {
    const f = await fixture(t);
    const store = createZoteroMarkdownAnnotationStore(f.options);
    await store.put(1, []);
    await store.put(10, []);
    const root = path.join(f.dir, 'mktero-annotations/v1');
    for (const name of ['item-1.corrupt-123.json', 'item-1.corrupt-123-2.json', 'item-10.corrupt-123.json', 'keep.txt']) {
        await fs.writeFile(path.join(root, name), 'keep');
    }
    await store.delete(1);
    assert.deepEqual((await fs.readdir(root)).sort(), ['item-10.corrupt-123.json', 'item-10.json', 'keep.txt']);
    await store.delete(1);
    assert.throws(() => store.delete('../10'));
});

test('per-attachment import and readiness cleanup retains other attachments sharing the cache', async t => {
    const f = await fixture(t);
    const index = createZoteroMinerUImportIndex(f.options);
    const imported = await createLLMCacheIdentity({ fileData: DATA, snapshotHash: 'c'.repeat(64) });
    const selection = { ...imported, libraryID: 1, attachmentKey: 'PDF1', importedAt: 100, binding: 'user-confirmed' };
    await index.publish(selection);
    await index.publish({ ...selection, attachmentKey: 'PDF2' });
    assert.equal(await index.forgetAttachment({ libraryID: 1, attachmentKey: 'PDF1' }), true);
    assert.equal((await index.load()).length, 1);
    assert.equal((await index.load())[0].attachmentKey, 'PDF2');
    let records = [];
    const readiness = createMarkdownReadinessController({ store: {
        load: async () => records, save: async value => { records = value; },
    } });
    await readiness.remember({ libraryID: 1, itemKey: 'PARENT1', attachmentKey: 'PDF1',
        cacheKey: imported.cacheKey, parserProfile: imported.parserProfile, expiresAt: null });
    await readiness.remember({ libraryID: 1, itemKey: 'PARENT2', attachmentKey: 'PDF2',
        cacheKey: imported.cacheKey, parserProfile: imported.parserProfile, expiresAt: null });
    await readiness.forgetAttachment({ libraryID: 1, attachmentKey: 'PDF1' });
    assert.equal(records.length, 1);
    assert.equal(readiness.isReady({ libraryID: 1, key: 'PDF2' }, imported.parserProfile), true);
});

async function runtimeFixture(t, { isBusy = () => false } = {}) {
    const f = await fixture(t);
    const stores = { markdown: createZoteroMarkdownCache(f.options), raw: createZoteroMinerUResultStore(f.options),
        revisions: createZoteroMarkdownRevisionStore(f.options), pdfIndex: createZoteroPDFTextIndexCache(f.options),
        readingPosition: createZoteroMarkdownReadingPositionStore(f.options) };
    const annotations = createZoteroMarkdownAnnotationStore(f.options);
    const groups = createZoteroMarkdownAnnotationStore({ ...f.options, directory: 'groups-v1' });
    const importIndex = createZoteroMinerUImportIndex(f.options);
    const timers = new Map();
    const errors = [];
    const summaries = [];
    const statuses = [];
    let timestamp = 100;
    let serial = 0;
    const adapter = createZoteroCacheLifecycle({ ...f.options, pdfIndexProfile: 'test-profile', stores, annotations, groups,
        importIndex, readiness: { forgetAttachment: async () => {} }, isBusy, now: () => timestamp,
        timers: { setTimer(callback, delay) { timers.set(++serial, { callback, delay, at: timestamp + delay }); return serial; },
            clearTimer: id => timers.delete(id) },
        onError: error => errors.push(error), onSummary: summary => summaries.push(summary),
        onStatus: status => statuses.push(status),
    });
    t.after(() => adapter.dispose());
    const item = { id: 1, libraryID: 1, key: 'PDF1' };
    await adapter.rememberPDF(item, DATA);
    const key = await createMarkdownCacheKey(DATA);
    await stores.markdown.put(key, { markdown: 'First', assets: [] });
    await annotations.put(1, []);
    await groups.put(1, []);
    await stores.readingPosition.save(HASH, { cacheKey: key, anchor: { offset: 1 } });
    adapter.start();
    const notify = (event = 'delete', type = 'item', ids = [1]) => (
        f.observers.get('mktero-cache-ownership').observer.notify(event, type, ids, {})
    );
    const run = async () => {
        const [id, timer] = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        timers.delete(id);
        timestamp = timer.at;
        await timer.callback();
    };
    return { ...f, stores, annotations, groups, importIndex, adapter, timers, errors, summaries, statuses, item, key, notify, run,
        ownership: createCacheOwnershipStorage(f.options), now: () => timestamp,
        nextDelay: () => Math.min(...[...timers.values()].map(timer => timer.at - timestamp)) };
}

test('delete events coalesce for five seconds and clean real files in the first check', async t => {
    const f = await runtimeFixture(t);
    f.adapter.start();
    assert.equal(f.observers.size, 1);
    assert.equal(f.nextDelay(), CACHE_STARTUP_DELAY_MS);
    f.notify();
    f.notify();
    assert.equal(f.timers.size, 1);
    assert.equal(f.nextDelay(), CACHE_DELETE_DELAY_MS);
    const pdf = path.join(f.dir, 'unrelated.pdf');
    await fs.writeFile(pdf, DATA);
    await f.run();
    assert.equal(await f.stores.markdown.get(f.key), null);
    assert.equal(await f.io.exists(path.join(f.dir, 'mktero-annotations/v1/item-1.json')), false);
    assert.equal(await f.io.exists(path.join(f.dir, 'mktero-annotations/groups-v1/item-1.json')), false);
    assert.equal(await f.stores.readingPosition.load(HASH, f.key), null);
    assert.deepEqual(await f.ownership.read(), []);
    assert.deepEqual(await fs.readFile(pdf), Buffer.from(DATA));
    assert.equal(f.summaries[0].removed, 1);
    assert.deepEqual(f.errors, []);
    await f.adapter.dispose();
    assert.equal(f.timers.size, 0);
    assert.equal(f.observers.size, 0);
});

test('parent deletion cleans a permanently removed child PDF when the notification names only the parent', async t => {
    const f = await runtimeFixture(t);
    const parent = { id: 99, libraryID: 1, key: 'PARENT01' };
    const attachment = { ...f.item, isPDFAttachment: () => true };
    f.items.push(parent, attachment);
    f.items.splice(f.items.indexOf(parent), 2);

    f.notify('delete', 'item', [parent.id]);
    assert.equal(f.nextDelay(), CACHE_DELETE_DELAY_MS);
    await f.run();

    assert.equal(await f.stores.markdown.get(f.key), null);
    assert.equal(await f.io.exists(path.join(f.dir, 'mktero-annotations/v1/item-1.json')), false);
    assert.equal(await f.io.exists(path.join(f.dir, 'mktero-annotations/groups-v1/item-1.json')), false);
    assert.deepEqual(await f.ownership.read(), []);
    assert.equal(f.summaries.at(-1).removed, 1);
});

test('full parent-deletion reconciliation preserves trash and cross-library shared PDF caches', async t => {
    const f = await runtimeFixture(t);
    const secondData = Uint8Array.of(9, 8, 7, 6);
    const second = { id: 2, libraryID: 1, key: 'PDF2' };
    await f.adapter.rememberPDF(second, secondData);
    const secondKey = await createMarkdownCacheKey(secondData);
    await f.stores.markdown.put(secondKey, { markdown: 'Second', assets: [] });

    const trashFile = path.join(f.dir, 'trash-copy.pdf');
    const sharedFile = path.join(f.dir, 'shared-copy.pdf');
    await fs.writeFile(trashFile, DATA);
    await fs.writeFile(sharedFile, secondData);
    f.zotero.Libraries.getAll = () => [{ libraryID: 1 }, { libraryID: 2 }];
    f.items.push({ id: 10, libraryID: 1, key: 'TRASH001', deleted: true,
        isPDFAttachment: () => true, getFilePathAsync: async () => trashFile });
    f.items.push({ id: 20, libraryID: 2, key: 'SHARED01',
        isPDFAttachment: () => true, getFilePathAsync: async () => sharedFile });

    f.notify('delete', 'item', [99]);
    await f.run();

    assert.ok(await f.stores.markdown.get(f.key));
    assert.ok(await f.stores.markdown.get(secondKey));
    assert.equal(f.summaries.at(-1).referenced, 2);
    assert.equal(f.summaries.at(-1).removed, 0);
    assert.equal((await f.ownership.read()).length, 2);
});

test('full parent-deletion reconciliation defers a leased cache and retries when use ends', async t => {
    const f = await runtimeFixture(t);
    const parent = { id: 99, libraryID: 1, key: 'PARENT01' };
    const attachment = { ...f.item, isPDFAttachment: () => true };
    f.items.push(parent, attachment);
    f.items.splice(f.items.indexOf(parent), 2);

    let release;
    const active = f.adapter.use(() => new Promise(resolve => { release = resolve; }), { itemID: f.item.id });
    f.notify('delete', 'item', [parent.id]);
    await f.run();

    assert.ok(await f.stores.markdown.get(f.key));
    assert.equal(f.summaries.at(-1).busy, 1);
    assert.equal((await f.ownership.read()).length, 1);

    release();
    await active;
    assert.equal(f.nextDelay(), CACHE_DELETE_DELAY_MS);
    await f.run();

    assert.equal(await f.stores.markdown.get(f.key), null);
    assert.deepEqual(await f.ownership.read(), []);
    assert.equal(f.summaries.at(-1).removed, 1);
});

test('startup reconciles missed deletions and old future-dated tombstones without waiting', async t => {
    const f = await runtimeFixture(t);
    const records = await f.ownership.read();
    records[0].orphanedAt = Date.now() + 90 * 86400_000;
    await f.ownership.write(records);
    await f.run();
    assert.equal(f.now(), 100 + CACHE_STARTUP_DELAY_MS);
    assert.deepEqual(await f.ownership.read(), []);
    assert.equal(await f.stores.markdown.get(f.key), null);
    assert.equal(f.nextDelay(), CACHE_SWEEP_INTERVAL_MS);
});

test('hourly fallback catches deletion when the notification was missed', async t => {
    const f = await runtimeFixture(t);
    f.items.push({ ...f.item, isPDFAttachment: () => true });
    await f.run();
    assert.equal((await f.ownership.read())[0].orphanedAt, null);
    f.items.length = 0;
    assert.equal(f.nextDelay(), CACHE_SWEEP_INTERVAL_MS);
    await f.run();
    assert.equal(await f.stores.markdown.get(f.key), null);
});

test('trash, collection removal and restoration never delete a live attachment', async t => {
    const f = await runtimeFixture(t);
    f.items.push({ ...f.item, deleted: true, isPDFAttachment: () => true });
    f.notify('trash');
    f.notify('remove', 'collection-item');
    assert.equal(f.nextDelay(), CACHE_STARTUP_DELAY_MS);
    await f.run();
    assert.ok(await f.stores.markdown.get(f.key));
    f.items.length = 0;
    f.notify();
    f.items.push({ ...f.item, deleted: false, isPDFAttachment: () => true });
    f.notify('add');
    await f.run();
    assert.ok(await f.stores.markdown.get(f.key));
    assert.equal((await f.ownership.read())[0].orphanedAt, null);
});

test('unrelated readers do not block cleanup and releasing the affected reader retries promptly', async t => {
    let busyID = 2;
    const f = await runtimeFixture(t, { isBusy: record => record.itemID === busyID });
    f.notify();
    await f.run();
    assert.equal(await f.stores.markdown.get(f.key), null);
    await f.adapter.rememberPDF(f.item, DATA);
    await f.stores.markdown.put(f.key, { markdown: 'Again', assets: [] });
    busyID = 1;
    f.notify();
    await f.run();
    assert.ok(await f.stores.markdown.get(f.key));
    assert.equal(f.summaries.at(-1).busy, 1);
    busyID = null;
    f.adapter.retry();
    assert.equal(f.nextDelay(), CACHE_DELETE_DELAY_MS);
    await f.run();
    assert.equal(await f.stores.markdown.get(f.key), null);
});

test('a resource lease release schedules retry without requiring a Zotero notification', async t => {
    const f = await runtimeFixture(t);
    let release;
    const active = f.adapter.use(() => new Promise(resolve => { release = resolve; }), { itemID: 1 });
    f.notify();
    await f.run();
    assert.ok(await f.stores.markdown.get(f.key));
    release();
    await active;
    assert.equal(f.nextDelay(), CACHE_DELETE_DELAY_MS);
    await f.run();
    assert.equal(await f.stores.markdown.get(f.key), null);
});

test('hash batches retain progress and protect a duplicate found in a later batch', async t => {
    const f = await runtimeFixture(t);
    const file = path.join(f.dir, 'duplicate.pdf');
    await fs.writeFile(file, DATA);
    for (let i = 0; i < 101; i++) f.items.push({ id: i + 10, libraryID: 1, key: `ITEM${i}`, isPDFAttachment: () => false });
    f.items.push({ id: 200, libraryID: 1, key: 'DUP', deleted: true,
        isPDFAttachment: () => true, getFilePathAsync: async () => file });
    f.notify();
    await f.run();
    assert.equal(f.summaries.at(-1).continuation, true);
    assert.equal(f.nextDelay(), 250);
    assert.ok(await f.stores.markdown.get(f.key));
    assert.equal(await f.io.exists(path.join(f.dir, 'mktero-annotations/v1/item-1.json')), false);
    await f.run();
    assert.equal(f.summaries.at(-1).referenced, 1);
    assert.ok(await f.stores.markdown.get(f.key));
    f.items.pop();
    f.notify('delete', 'item', [200]);
    await f.run();
    await f.run();
    assert.equal(await f.stores.markdown.get(f.key), null);
    assert.deepEqual(await f.ownership.read(), []);
});

test('a multi-batch manual check publishes only its start and final result to settings', async t => {
    const f = await runtimeFixture(t);
    for (let i = 0; i < 350; i++) f.items.push({ id: i + 10, libraryID: 1, isPDFAttachment: () => false });
    assert.equal(f.statuses.at(-1).state, 'waiting');
    f.statuses.length = 0;
    f.adapter.requestCheck();
    assert.equal(f.nextDelay(), 0);
    assert.equal(f.statuses.length, 1);
    assert.equal(f.statuses[0].state, 'running');
    assert.equal(f.statuses[0].nextRunAt, null);
    for (let i = 0; i < 3; i++) {
        await f.run();
        assert.equal(f.summaries.at(-1).continuation, true);
        assert.equal(f.nextDelay(), 250);
        assert.equal(f.adapter.getStatus().nextRunAt, null);
        assert.equal(f.statuses.length, 1);
    }
    await f.run();
    assert.deepEqual(f.statuses.map(value => value.state), ['running', 'complete']);
    assert.equal(f.statuses[1].removed, 1);
    assert.equal(f.statuses[1].ownersRemoved, 1);
    assert.equal(f.statuses[1].nextRunAt, f.now() + f.nextDelay());
    assert.ok(f.statuses[1].nextRunAt > f.now());
    assert.equal(await f.stores.markdown.get(f.key), null);
});

test('resumable hashing reads each PDF once and invalidates its cursor on library changes', async t => {
    const f = await fixture(t);
    const file = path.join(f.dir, 'duplicate.pdf');
    await fs.writeFile(file, DATA);
    for (let i = 1; i <= 5; i++) f.items.push({ id: i, libraryID: 1, key: `PDF${i}`,
        isPDFAttachment: () => true, getFilePathAsync: async () => file });
    let reads = 0;
    const read = f.io.read;
    f.io.read = async value => { reads++; return read(value); };
    const scan = createCacheLibrarySnapshot({ ...f.options, batchItems: 2 });
    assert.equal((await scan({ hashes: true, generation: 1 })).continuation, true);
    assert.equal(reads, 2);
    await scan({ hashes: false, generation: 1 });
    assert.equal((await scan({ hashes: true, generation: 1 })).continuation, true);
    let complete;
    for (let i = 0; i < 10; i++) {
        complete = await scan({ hashes: true, generation: 1 });
        if (complete.complete) break;
        assert.equal(complete.continuation, true);
    }
    assert.equal(complete.complete, true);
    assert.equal(reads, 5);
    assert.ok(complete.sources.has(HASH));
    await scan({ hashes: true, generation: 2 });
    assert.equal(reads, 7);
    await scan({ hashes: true, generation: 3 });
    assert.equal(reads, 9);
});

for (const initial of [Uint8Array.of(9, 9, 9), Uint8Array.of(9, 9, 9, 9)]) {
    test(`resumed scans recheck a changed ${initial.length === DATA.length ? 'hashed' : 'size-skipped'} PDF without a notification`, async t => {
        const f = await fixture(t);
        const file = path.join(f.dir, 'changed.pdf');
        await fs.writeFile(file, initial);
        await fs.utimes(file, 1, 1);
        f.items.push({ id: 2, libraryID: 1, key: 'SURVIVOR',
            isPDFAttachment: () => true, getFilePathAsync: async () => file });
        const scan = createCacheLibrarySnapshot({ ...f.options, batchItems: 1 });
        const options = { hashes: true, sourceSizes: [DATA.length], generation: 1 };
        const first = await scan(options);
        assert.equal(first.continuation, true);
        assert.equal(first.sources.has(HASH), false);
        await fs.writeFile(file, DATA);
        await fs.utimes(file, 2, 2);
        let result;
        for (let i = 0; i < 10; i++) {
            result = await scan(options);
            if (result.complete) break;
            assert.equal(result.continuation, true);
        }
        assert.equal(result.complete, true);
        assert.equal(result.sources.has(HASH), true);
    });
}

test('a completely missing PDF releases rebuildable caches without keeping unrelated data', async t => {
    const f = await runtimeFixture(t);
    const shared = path.join(f.dir, 'shared.pdf');
    await fs.writeFile(shared, DATA);
    f.items.push({ id: 9, libraryID: 1, key: 'MISSING1', isPDFAttachment: () => true,
        getFilePathAsync: async () => false });
    f.items.push({ id: 10, libraryID: 1, key: 'SHARED01', deleted: true,
        isPDFAttachment: () => true, getFilePathAsync: async () => shared });
    await f.run();
    // A confirmed shared PDF still wins over the missing one.
    assert.equal(f.summaries.at(-1).referenced, 1);
    assert.equal(f.summaries.at(-1).unknown, 0);
    assert.ok(await f.stores.markdown.get(f.key));
    f.items.pop();
    f.notify();
    await f.run();
    const status = f.adapter.getStatus();
    assert.equal(status.state, 'complete');
    assert.equal(status.released, 1);
    assert.equal(status.unknown, 0);
    assert.deepEqual(status.blockers, []);
    assert.equal(status.unidentified[0].attachmentKey, 'MISSING1');
    // Derived caches are gone; the user's corrections and progress survive.
    assert.equal(await f.stores.markdown.get(f.key), null);
    const [record] = await f.ownership.read();
    assert.equal(record.resourcesCleared, true);
    assert.deepEqual(new Set(record.artifacts.map(value => value.store)), new Set(['revisions', 'readingPosition']));
    assert.ok(await f.stores.readingPosition.load(HASH, f.key));
});

test('a read failure only blocks matching sizes while unrelated cached content is cleaned', async t => {
    const f = await runtimeFixture(t);
    const second = Uint8Array.of(1, 2, 3, 4);
    await f.adapter.rememberPDF({ id: 2, libraryID: 1, key: 'OTHERPDF' }, second);
    const secondKey = await createMarkdownCacheKey(second);
    await f.stores.markdown.put(secondKey, { markdown: 'Other', assets: [] });
    const unreadable = path.join(f.dir, 'unreadable.pdf');
    await fs.writeFile(unreadable, DATA);
    f.items.push({ id: 9, libraryID: 1, key: 'BLOCKER1', isPDFAttachment: () => true,
        getFilePathAsync: async () => unreadable });
    const read = f.io.read;
    f.io.read = async file => {
        if (file === unreadable) throw new Error('unreadable');
        return read(file);
    };
    await f.run();
    assert.equal(f.summaries.at(-1).removed, 1);
    assert.equal(f.summaries.at(-1).unknown, 1);
    assert.equal(f.summaries.at(-1).reasons[0].code, 'unreadable-file');
    assert.ok(await f.stores.markdown.get(f.key));
    assert.equal(await f.stores.markdown.get(secondKey), null);
});

test('losing a file during final verification revokes every earlier size-based exclusion', async t => {
    const f = await runtimeFixture(t);
    const second = Uint8Array.of(1, 2, 3, 4);
    await f.adapter.rememberPDF({ id: 2, libraryID: 1, key: 'OTHERPDF' }, second);
    const secondKey = await createMarkdownCacheKey(second);
    await f.stores.markdown.put(secondKey, { markdown: 'Other', assets: [] });
    const file = path.join(f.dir, 'disappearing.pdf');
    await fs.writeFile(file, DATA);
    f.items.push({ id: 9, libraryID: 1, key: 'MISSING1', isPDFAttachment: () => true,
        getFilePathAsync: async () => file });
    const stat = f.io.stat;
    const read = f.io.read;
    let checks = 0;
    f.io.stat = async value => {
        if (value === file && ++checks > 1) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        return stat(value);
    };
    f.io.read = async value => {
        if (value === file) throw new Error('unreadable');
        return read(value);
    };
    await f.run();
    assert.equal(f.summaries.at(-1).removed, 0);
    assert.equal(f.summaries.at(-1).unknown, 2);
    assert.ok(f.summaries.at(-1).reasons.some(value => value.code === 'changed-file'));
    assert.ok(await f.stores.markdown.get(f.key));
    assert.ok(await f.stores.markdown.get(secondKey));
});

test('historical ownership and synchronized hashes never replace a verified file identity', async t => {
    const f = await runtimeFixture(t);
    const missing = { id: 9, libraryID: 1, key: 'MISSING1', isPDFAttachment: () => true,
        getFilePathAsync: async () => false, attachmentSyncedHash: 'd'.repeat(32),
        attachmentSyncState: 2, synced: true, version: 5, isStoredFileAttachment: () => true };
    f.items.push(missing);
    await f.adapter.rememberPDF(missing, Uint8Array.of(4, 5, 6, 7));
    const originalArtifacts = (await f.ownership.read())
        .find(value => value.attachmentKey === 'MISSING1').artifacts;
    await f.run();
    const summary = f.summaries.at(-1);
    // The attachment still exists and only its file is missing, so its own full
    // resource set is untouched: restoring the PDF must not lose user data.
    // Its synced hash is still never treated as proof about the current content.
    assert.equal(summary.released, 1);
    assert.equal(summary.unknown, 0);
    assert.equal(summary.unidentified[0].attachmentKey, 'MISSING1');
    const records = await f.ownership.read();
    const missingRecord = records.find(value => value.attachmentKey === 'MISSING1');
    assert.deepEqual(missingRecord.artifacts, originalArtifacts);
    assert.equal(missingRecord.resourcesCleared, undefined);
    const orphanRecord = records.find(value => value.attachmentKey === 'PDF1');
    assert.deepEqual(new Set(orphanRecord.artifacts.map(value => value.store)),
        new Set(['revisions', 'readingPosition']));
});

test('blocked cleanup retries with backoff and file recovery triggers a prompt check', async t => {
    const f = await runtimeFixture(t);
    // Same size as the cached PDF, different content: the size cannot exclude it,
    // so an unreadable file blocks until its identity is verified.
    const unreadable = path.join(f.dir, 'unreadable.pdf');
    await fs.writeFile(unreadable, Uint8Array.of(9, 8, 7));
    const blocker = { id: 9, libraryID: 1, key: 'BLOCKER1', isPDFAttachment: () => true,
        getFilePathAsync: async () => unreadable };
    f.items.push(blocker);
    const read = f.io.read;
    f.io.read = async file => {
        if (file === unreadable) throw new Error('unreadable');
        return read(file);
    };
    for (const delay of [60_000, 300_000, 900_000, 3600_000, 3600_000]) {
        await f.run();
        assert.equal(f.adapter.getStatus().state, 'blocked');
        assert.equal(f.nextDelay(), delay);
        assert.equal(f.adapter.getStatus().nextRunAt, f.now() + delay);
    }
    f.io.read = read;
    f.notify('modify', 'file', [9]);
    assert.equal(f.nextDelay(), CACHE_DELETE_DELAY_MS);
    await f.run();
    assert.equal(f.adapter.getStatus().state, 'complete');
    assert.equal(f.adapter.getStatus().removed, 1);
    assert.equal(await f.stores.markdown.get(f.key), null);
    assert.deepEqual(f.adapter.getStatus().blockers, []);
});

test('manual checks cannot bypass uncertainty and corrupted ownership is reported safely', async t => {
    const f = await runtimeFixture(t);
    const unreadable = path.join(f.dir, 'unreadable.pdf');
    await fs.writeFile(unreadable, DATA);
    f.items.push({ id: 9, libraryID: 1, key: 'BLOCKER1', isPDFAttachment: () => true,
        getFilePathAsync: async () => unreadable });
    const read = f.io.read;
    f.io.read = async file => {
        if (file === unreadable) throw new Error('unreadable');
        return read(file);
    };
    await f.run();
    f.adapter.requestCheck();
    assert.equal(f.nextDelay(), 0);
    assert.equal(f.adapter.getStatus().state, 'running');
    await f.run();
    assert.equal(f.adapter.getStatus().state, 'blocked');
    assert.ok(await f.stores.markdown.get(f.key));
    await fs.writeFile(path.join(f.dir, 'mktero-cache-owners/v1/index.json'), '{corrupt');
    f.adapter.requestCheck();
    await f.run();
    assert.equal(f.adapter.getStatus().state, 'error');
    assert.deepEqual(f.adapter.getStatus().reasons, [{ code: 'index-unavailable', count: 1 }]);
    assert.ok(await f.stores.markdown.get(f.key));
    const count = f.statuses.length;
    await f.adapter.dispose();
    f.adapter.requestCheck();
    assert.equal(f.timers.size, 0);
    assert.equal(f.statuses.length, count);
});

test('membership enumeration yields even when no PDFs need hashing', async t => {
    const f = await fixture(t);
    for (let i = 1; i <= 250; i++) f.items.push({ id: i, libraryID: 1, isPDFAttachment: () => false });
    let yields = 0;
    const scan = createCacheLibrarySnapshot({ ...f.options, yieldControl: async () => { yields++; } });
    assert.equal((await scan({ hashes: false })).complete, true);
    assert.equal(yields, 2);
});

test('only the chosen parse variant contributes a new document, revision and ZIP key', async () => {
    const args = { pdfIndexProfile: 'fixture' };
    const baseline = await ownedCacheResources(HASH, args);
    const directProfile = directMinerUProfile({ endpoint: 'local', ocrMode: 'ocr' });
    const next = await ownedCacheResources(HASH, { ...args, directProfile });
    const added = next.filter(r => !baseline.some(b => b.store === r.store && b.key === r.key));
    assert.deepEqual(added.map(r => r.store).sort(), ['markdown', 'raw', 'revisions']);
    assert.equal(next.length, baseline.length + 3);
    assert.equal(next.length <= 256, true);
});

test('two libraries retain independent parse choices and share content until the last owner disappears', async t => {
    const f = await runtimeFixture(t);
    const pdf = path.join(f.dir, 'other-library.pdf');
    await fs.writeFile(pdf, DATA);
    const other = {
        id: 2, libraryID: 2, key: 'PDF1',
        isPDFAttachment: () => true, getFilePathAsync: async () => pdf,
    };
    f.zotero.Libraries.getAll = () => [{ libraryID: 1 }, { libraryID: 2 }];
    f.items.push(other);
    const id = item => ({ libraryID: item.libraryID, attachmentKey: item.key, sourceHash: HASH });
    const profile = directMinerUProfile({ endpoint: 'local', ocrMode: 'txt' });
    const second = directMinerUProfile({ endpoint: 'local', ocrMode: 'ocr' });
    for (const [item, choice] of [[f.item, profile], [other, second]]) {
        await f.importIndex.commitDirect(id(item), {
            endpoint: 'local', next: choice.options, expected: null, expectedImport: null,
        });
        await f.adapter.rememberPDF(item, DATA, null, choice);
    }
    const key = await createMarkdownCacheKey(DATA, { parserProfile: profile.cacheProfile });
    await f.stores.markdown.put(key, { markdown: 'Shared variant', assets: [] });
    const records = await f.ownership.read();
    await f.adapter.rememberPDF(f.item, DATA, null, profile);
    assert.deepEqual(await f.ownership.read(), records);
    f.notify();
    await f.run();
    assert.equal(f.importIndex.captureDirect('local')(id(f.item)), null);
    assert.deepEqual(f.importIndex.captureDirect('local')(id(other)), second.options);
    assert.equal((await f.stores.markdown.get(key)).markdown, 'Shared variant');
    f.items.length = 0;
    f.adapter.requestCheck();
    await f.run();
    assert.equal(f.importIndex.captureDirect('local')(id(other)), null);
    assert.equal(await f.stores.markdown.get(key), null);
    assert.deepEqual(await f.ownership.read(), []);
    assert.deepEqual(f.errors, []);
});
