import { createMarkdownCacheKeyFromHash } from './markdown-cache.js';
import { directMinerUProfile } from '../mineru/direct-profile.js';

// Item-list render is synchronous. Verify pinned choices off that path, one PDF at a time.
export function createDirectMinerUReadiness({ index, readiness, readHash, getFileStamp, onChange, onError }) {
    const verified = new Map();
    const pending = new Map();
    let tail = Promise.resolve();
    let active = true;

    function profileFor(id, defaults, sourceHash) {
        const lookup = index.captureDirect(defaults.endpoint);
        return directMinerUProfile(lookup({ ...id, sourceHash }) ?? defaults).cacheProfile;
    }

    function verifyFile(key, id, item, defaults, stamp) {
        if (pending.get(key)?.stamp === stamp) return;
        const request = { stamp };
        pending.set(key, request);
        const current = () => active && pending.get(key) === request;
        tail = tail.then(async () => {
            if (!current()) return;
            const previous = verified.get(key);
            const hash = previous?.stamp === stamp ? previous.hash : await readHash(item);
            if (!current()) return;
            const parserProfile = profileFor(id, defaults, hash);
            const expectedKey = await createMarkdownCacheKeyFromHash(hash, { parserProfile });
            if (!current() || getFileStamp(item) !== stamp) return;
            verified.set(key, { stamp, hash, parserProfile, expectedKey });
            pending.delete(key);
            onChange?.();
        }).catch(error => {
            if (active) onError?.(error);
        }).finally(() => {
            if (current()) pending.delete(key);
        });
    }

    return {
        cacheKeyFor(item, defaults, { verify = true } = {}) {
            if (!active || !item) return null;
            try {
                const id = { libraryID: item.libraryID, attachmentKey: item.key };
                if (!index.hasDirect(id, defaults.endpoint)) return undefined;
                const stamp = getFileStamp(item);
                if (stamp == null) return null;
                const key = id.libraryID + ':' + id.attachmentKey;
                const known = verified.get(key);
                if (known?.stamp !== stamp || known.parserProfile !== profileFor(id, defaults, known.hash)) {
                    if (verify) verifyFile(key, id, item, defaults, stamp);
                    return null;
                }
                const cached = readiness?.cacheKeyFor(item, known.parserProfile);
                return cached === known.expectedKey ? cached : null;
            }
            catch (error) {
                onError?.(error);
                return null;
            }
        },
        dispose() {
            active = false;
            pending.clear();
            verified.clear();
        },
    };
}
