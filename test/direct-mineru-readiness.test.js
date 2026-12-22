import test from 'node:test';
import assert from 'node:assert/strict';
import { createDirectMinerUReadiness } from '../src/cache/direct-mineru-readiness.js';
import { createMarkdownCacheKeyFromHash } from '../src/cache/markdown-cache.js';
import { directMinerUProfile } from '../src/mineru/direct-profile.js';

test('replacing the PDF invalidates a pinned readiness marker', async () => {
    const item = { id: 42, libraryID: 1, key: 'PDF1' };
    const defaults = { endpoint: 'local', ocrMode: 'auto' };
    const pinned = { endpoint: 'local', ocrMode: 'ocr' };
    let stamp = 'v1';
    let verified = Promise.withResolvers();
    const firstHash = 'a'.repeat(64);
    const marker = await createMarkdownCacheKeyFromHash(firstHash, {
        parserProfile: directMinerUProfile(pinned).cacheProfile,
    });
    const tracker = createDirectMinerUReadiness({
        index: { hasDirect: () => true, captureDirect: () => id => id.sourceHash === firstHash ? pinned : null },
        readiness: { cacheKeyFor: (_, p) => p === directMinerUProfile(pinned).cacheProfile ? marker : null },
        getFileStamp: () => stamp,
        readHash: async () => stamp === 'v1' ? firstHash : 'b'.repeat(64),
        onChange: () => verified.resolve(),
        onError: error => verified.reject(error),
    });
    assert.equal(tracker.cacheKeyFor(item, defaults, { verify: true }), null);
    await verified.promise;
    assert.equal(tracker.cacheKeyFor(item, defaults, { verify: true }), marker);
    verified = Promise.withResolvers();
    stamp = 'v2';
    assert.equal(tracker.cacheKeyFor(item, defaults, { verify: true }), null);
    await verified.promise;
    assert.equal(tracker.cacheKeyFor(item, defaults, { verify: true }), null);
    tracker.dispose();
});

test('a hidden readiness column does not prevent menu verification, and concurrent requests share one read', async () => {
    const item = { id: 42, libraryID: 1, key: 'PDF1' };
    const defaults = { endpoint: 'local', ocrMode: 'auto' };
    const hash = 'a'.repeat(64);
    const marker = await createMarkdownCacheKeyFromHash(hash, { parserProfile: directMinerUProfile(defaults).cacheProfile });
    const verified = Promise.withResolvers();
    const notifications = [];
    let reads = 0;
    const tracker = createDirectMinerUReadiness({
        index: { hasDirect: () => true, captureDirect: () => () => defaults },
        readiness: { cacheKeyFor: () => marker },
        readHash: async () => { reads++; return hash; },
        getFileStamp: () => 'v1',
        onChange: verified.resolve,
        onError: verified.reject,
    });
    for (const name of ['export', 'selection']) {
        assert.equal(tracker.cacheKeyFor(item, defaults, { onVerified: () => notifications.push(name) }), null);
    }
    await verified.promise;
    assert.deepEqual(notifications, ['export', 'selection']);
    assert.equal(reads, 1);
    assert.equal(tracker.cacheKeyFor(item, defaults, { verify: false }), marker);
    tracker.dispose();
});
