import { TRANSLATION_PROFILE_ID } from '../ai/translation-profile.js';
import { toUint8Array } from '../mineru/binary.js';
import { MINERU_PARSER_PROFILE_ID } from '../mineru/parser-profile.js';
import {
    isValidSourceLocation,
    isValidSourceMapEntry,
} from '../core/markdown-source-map.js';
import {
    MAX_CHROME_RANGES_BYTES,
    normalizeChromeRanges,
} from '../markdown/chrome-ranges.js';
import { sha256Hex } from '../core/sha256.js';
import { FIGURE_LIMITS } from '../figures/figure-limits.js';
import { serializeFigureMap, parseFigureMapJSON } from '../figures/figure-map-serialization.js';
import {
    serializeFigureRestorationInput,
    parseFigureRestorationInputJSON,
} from '../figures/figure-restoration-input-serialization.js';
import { throwIfFigureAborted } from '../figures/figure-async.js';

const CACHE_SCHEMA_VERSION = 1;
const METADATA_FILE = 'entry.json';
const MARKDOWN_FILE = 'document.md';
const TRANSLATION_SCHEMA_VERSION = 2;
const SCOPED_TRANSLATION_SCHEMA_VERSION = 3;
export const DEFAULT_MAX_SOURCE_MAP_BYTES = 20 * 1024 * 1024;
export const DEFAULT_MAX_SOURCE_LOCATIONS = 100_000;
export const DEFAULT_MAX_TRANSLATION_BYTES = 16 * 1024 * 1024;
export const DEFAULT_MINERU_PARSER_PROFILE = MINERU_PARSER_PROFILE_ID;

export function createZoteroMarkdownCache({ zotero, ioUtils, pathUtils }) {
    const profilePath = zotero?.Profile?.dir;
    if (!profilePath) throw new Error('The Zotero profile directory is unavailable');
    return new MarkdownCache({
        rootPath: pathUtils.join(profilePath, 'mktero-cache', 'v1'),
        ioUtils,
        pathUtils,
    });
}

export async function createMarkdownCacheKey(fileData, {
    crypto = globalThis.crypto,
    parserProfile = DEFAULT_MINERU_PARSER_PROFILE,
} = {}) {
    if (typeof parserProfile !== 'string' || !parserProfile) {
        throw new TypeError('A parser profile is required');
    }
    const sourceHash = await sha256Hex(fileData, { crypto });
    return createMarkdownCacheKeyFromHash(sourceHash, { crypto, parserProfile });
}

export async function createMarkdownCacheKeyFromHash(sourceHash, {
    crypto = globalThis.crypto, parserProfile = DEFAULT_MINERU_PARSER_PROFILE,
} = {}) {
    validateCacheKey(sourceHash);
    if (typeof parserProfile !== 'string' || !parserProfile) throw new TypeError('A parser profile is required');
    const descriptor = new TextEncoder().encode([
        `cache-schema:${CACHE_SCHEMA_VERSION}`,
        `parser-profile:${parserProfile}`,
        `source-sha256:${sourceHash}`,
    ].join('\n'));
    return sha256Hex(descriptor, { crypto });
}

export async function createMinerUCacheKey(fileData, options = {}) {
    return createMarkdownCacheKey(fileData, {
        ...options,
        parserProfile: options.parserProfile || DEFAULT_MINERU_PARSER_PROFILE,
    });
}

export { sha256Hex };

export class MarkdownCache {
    constructor({
        rootPath,
        ioUtils,
        pathUtils,
        now = Date.now,
        maxSourceMapBytes = DEFAULT_MAX_SOURCE_MAP_BYTES,
        maxSourceLocations = DEFAULT_MAX_SOURCE_LOCATIONS,
        maxTranslationBytes = DEFAULT_MAX_TRANSLATION_BYTES,
        maxChromeRangesBytes = MAX_CHROME_RANGES_BYTES,
        maxFigureMapBytes = FIGURE_LIMITS.maxMapBytes,
        maxFigureRestorationBytes = FIGURE_LIMITS.maxMapBytes,
        hash = sha256Hex,
    }) {
        if (!rootPath) throw new TypeError('A cache root path is required');
        if (!ioUtils) throw new TypeError('An IOUtils adapter is required');
        if (!pathUtils) throw new TypeError('A PathUtils adapter is required');
        this.rootPath = rootPath;
        this.io = ioUtils;
        this.path = pathUtils;
        this.now = now;
        this.maxSourceMapBytes = maxSourceMapBytes;
        this.maxSourceLocations = maxSourceLocations;
        this.maxTranslationBytes = maxTranslationBytes;
        this.maxChromeRangesBytes = maxChromeRangesBytes;
        this.maxFigureMapBytes = maxFigureMapBytes;
        this.maxFigureRestorationBytes = maxFigureRestorationBytes;
        this.hash = hash;
        this.onStoreChange = null;
        this.operationTail = Promise.resolve();
    }

    setStoreChangeListener(listener) {
        this.onStoreChange = typeof listener === 'function' ? listener : null;
    }

    async get(cacheKey, { throwOnReadError = false } = {}) {
        validateCacheKey(cacheKey);
        return this.#withOperation(() => this.#get(cacheKey, throwOnReadError));
    }

    async #get(cacheKey, throwOnReadError) {
        const entryPath = this.#entryPath(cacheKey);
        const metadataPath = this.path.join(entryPath, METADATA_FILE);
        if (!(await this.io.exists(metadataPath))) return null;

        try {
            let metadata = JSON.parse(await this.io.readUTF8(metadataPath));
            validateMetadata(
                metadata,
                cacheKey,
                this.maxSourceMapBytes,
                this.maxChromeRangesBytes,
                this.maxFigureRestorationBytes
            );
            metadata = await this.#repairInvalidTranslationMetadata(
                entryPath,
                metadataPath,
                metadata
            );
            const markdownFile = metadata.markdownFile || MARKDOWN_FILE;
            const [markdown, assets, sourceMapJSON, chromeRangesJSON] = await Promise.all([
                this.io.readUTF8(this.path.join(entryPath, markdownFile)),
                Promise.all(metadata.assets.map(async asset => {
                    const data = await this.io.read(
                        this.path.join(entryPath, 'assets', asset.file)
                    );
                    if (data.length !== asset.size) {
                        throw new Error('Cached image size does not match its metadata');
                    }
                    return {
                        path: asset.path,
                        mimeType: asset.mimeType,
                        data,
                    };
                })),
                metadata.sourceMapFile
                    ? this.#readSourceMapJSON(entryPath, metadata)
                    : null,
                metadata.chromeRangesFile
                    ? this.#readChromeRangesJSON(entryPath, metadata)
                    : null,
            ]);
            if (new TextEncoder().encode(markdown).length !== metadata.markdownBytes) {
                throw new Error('Cached Markdown size does not match its metadata');
            }
            let sourceMap;
            if (sourceMapJSON !== null) {
                if (new TextEncoder().encode(sourceMapJSON).length
                    !== metadata.sourceMapBytes) {
                    throw new Error('Cached source map size does not match its metadata');
                }
                sourceMap = JSON.parse(sourceMapJSON);
                validateSourceMap(
                    sourceMap,
                    markdown.length,
                    this.maxSourceLocations
                );
            }
            let chromeRanges;
            if (chromeRangesJSON !== null) {
                try {
                    if (new TextEncoder().encode(chromeRangesJSON).length
                        === metadata.chromeRangesBytes) {
                        const normalized = normalizeChromeRanges(
                            JSON.parse(chromeRangesJSON),
                            markdown.length
                        );
                        if (normalized.length) chromeRanges = normalized;
                    }
                }
                catch {}
            }
            metadata.lastAccessedAt = this.now();
            const figureMap = await this.#readFigureMap(entryPath, metadata, {
                markdown, assets, assetBasePath: metadata.assetBasePath,
            });
            const restoration = await this.#readFigureRestoration(entryPath, metadata, {
                markdown, assets, assetBasePath: metadata.assetBasePath,
            });
            await this.#writeMetadata(metadataPath, metadata).catch(error => {
                if (error?.name === 'AbortError') throw error;
            });

            return {
                markdown,
                assets,
                assetBasePath: metadata.assetBasePath,
                extractedPages: metadata.extractedPages,
                totalPages: metadata.totalPages,
                ...(sourceMap ? { sourceMap } : {}),
                ...(chromeRanges ? { chromeRanges } : {}),
                ...(figureMap ? { figureMap } : {}),
                ...(restoration
                    ? { figureRestoration: restoration.state,
                        ...(restoration.input ? { restorationInput: restoration.input } : {}) }
                    : {}),
                ...(metadata.userEdited ? { userEdited: true } : {}),
                ...(metadata.documentStructure ? { documentStructure: metadata.documentStructure } : {}),
            };
        }
        catch (error) {
            if (throwOnReadError || error?.name === 'AbortError') throw error;
            await this.io.remove(entryPath, { recursive: true, ignoreAbsent: true })
                .catch(cleanupError => {
                    if (cleanupError?.name === 'AbortError') throw cleanupError;
                });
            this.#notifyStoreChange({ type: 'removed', cacheKeys: [cacheKey] });
            return null;
        }
    }

    async put(cacheKey, result, {
        allowEmptyMarkdown = false,
        signal,
        figureRestoration = null,
        canCommit = alwaysCanCommit,
    } = {}) {
        throwIfFigureAborted(signal);
        validateCacheKey(cacheKey);
        if (typeof canCommit !== 'function') throw new TypeError('canCommit must be a function');
        if (typeof result?.markdown !== 'string'
            || (!allowEmptyMarkdown && !result.markdown.trim())) {
            throw new TypeError('Cached Markdown must be a non-empty string');
        }
        if (figureRestoration !== null && figureRestoration?.status !== 'pending'
            && figureRestoration?.status !== 'complete') {
            throw new TypeError('Cached figure restoration status is invalid');
        }

        return this.#withOperation(() => this.#put(
            cacheKey,
            result,
            signal,
            figureRestoration,
            canCommit
        ));
    }

    getTranslation(cacheKey, translationKey) {
        validateCacheKey(cacheKey);
        validateCacheKey(translationKey);
        return this.#withOperation(() => this.#getTranslation(
            cacheKey,
            translationKey
        ));
    }

    async #getTranslation(cacheKey, translationKey) {
        const entryPath = this.#entryPath(cacheKey);
        const metadataPath = this.path.join(entryPath, METADATA_FILE);
        if (!(await this.io.exists(metadataPath))) return null;
        let metadata;
        try {
            metadata = JSON.parse(await this.io.readUTF8(metadataPath));
            validateMetadata(
                metadata,
                cacheKey,
                this.maxSourceMapBytes,
                this.maxChromeRangesBytes,
                this.maxFigureRestorationBytes
            );
            metadata = await this.#repairInvalidTranslationMetadata(
                entryPath,
                metadataPath,
                metadata
            );
        }
        catch {
            return null;
        }
        const descriptor = (metadata.translations || []).find(candidate => (
            candidate.translationKey === translationKey
        ));
        if (!descriptor) return null;
        try {
            const record = await this.#readTranslationRecord(
                entryPath,
                descriptor
            );
            return translationValue(record);
        }
        catch {
            await this.#removeTranslationReference(
                entryPath,
                metadataPath,
                metadata,
                translationKey
            ).catch(() => {});
            return null;
        }
    }

    // A reader can explain a cache miss from the entry index alone.
    listOutdatedTranslationLanguages(cacheKey, currentProfile = TRANSLATION_PROFILE_ID) {
        validateCacheKey(cacheKey);
        return this.#withOperation(async () => {
            const entryPath = this.#entryPath(cacheKey);
            const metadata = await this.#readMetadata(entryPath, this.path.join(entryPath, METADATA_FILE), cacheKey);
            const outdated = (metadata?.translations || []).filter(entry => entry.translationProfile !== currentProfile);
            return [...new Set(outdated.map(entry => entry.targetLanguage))];
        });
    }

    getTranslationByLanguage(cacheKey, targetLanguage, identity = null) {
        validateCacheKey(cacheKey);
        validateTargetLanguage(targetLanguage);
        return this.#withOperation(() => this.#getTranslationByLanguage(
            cacheKey,
            targetLanguage,
            identity
        ));
    }

    async #getTranslationByLanguage(cacheKey, targetLanguage, identity) {
        const entryPath = this.#entryPath(cacheKey);
        const metadataPath = this.path.join(entryPath, METADATA_FILE);
        if (!(await this.io.exists(metadataPath))) return null;
        let metadata;
        try {
            metadata = JSON.parse(await this.io.readUTF8(metadataPath));
            validateMetadata(
                metadata,
                cacheKey,
                this.maxSourceMapBytes,
                this.maxChromeRangesBytes,
                this.maxFigureRestorationBytes
            );
            metadata = await this.#repairInvalidTranslationMetadata(
                entryPath,
                metadataPath,
                metadata
            );
        }
        catch {
            return null;
        }
        const descriptors = metadata.translations || [];
        for (let index = descriptors.length - 1; index >= 0; index--) {
            const descriptor = descriptors[index];
            if (descriptor.targetLanguage !== targetLanguage
                || (identity && descriptor.translationProfile !== identity.translationProfile)) continue;
            try {
                const record = await this.#readTranslationRecord(entryPath, descriptor);
                if (identity && (record.promptVersion !== identity.promptVersion
                    || record.settingsIdentity !== identity.settingsIdentity)) continue;
                return translationValue(record);
            }
            catch {
                metadata = await this.#removeTranslationReference(
                    entryPath, metadataPath, metadata, descriptor.translationKey
                );
            }
        }
        return null;
    }

    putTranslation(cacheKey, translationKey, translation, { signal } = {}) {
        validateCacheKey(cacheKey);
        validateCacheKey(translationKey);
        validateTranslationValue(translation);
        return this.#withOperation(() => this.#putTranslation(
            cacheKey,
            translationKey,
            translation,
            signal
        ));
    }

    // A new parser profile can reuse translations of unchanged source blocks
    // from the same PDF, but only within the current translation profile.
    // Returns the number of translations copied.
    copyTranslations(fromCacheKey, toCacheKey) {
        validateCacheKey(fromCacheKey);
        validateCacheKey(toCacheKey);
        if (fromCacheKey === toCacheKey) return Promise.resolve(0);
        return this.#withOperation(() => this.#copyTranslations(fromCacheKey, toCacheKey));
    }

    async #copyTranslations(fromCacheKey, toCacheKey) {
        const toPath = this.#entryPath(toCacheKey);
        const target = await this.#readMetadata(toPath, this.path.join(toPath, METADATA_FILE), toCacheKey);
        if (!target || target.translations?.some(entry => entry.translationProfile === TRANSLATION_PROFILE_ID)) return 0;
        const fromPath = this.#entryPath(fromCacheKey);
        const source = await this.#readMetadata(fromPath, this.path.join(fromPath, METADATA_FILE), fromCacheKey);
        const descriptors = source?.translations || [];
        let copied = 0;
        for (const descriptor of descriptors) {
            if (descriptor.translationProfile !== TRANSLATION_PROFILE_ID) continue;
            let record;
            try {
                record = await this.#readTranslationRecord(fromPath, descriptor);
            }
            catch {
                continue;
            }
            await this.#putTranslation(toCacheKey, descriptor.translationKey, translationValue(record));
            copied++;
        }
        return copied;
    }

    deleteTranslation(cacheKey) {
        validateCacheKey(cacheKey);
        return this.#withOperation(() => this.#deleteTranslation(cacheKey));
    }

    async #deleteTranslation(cacheKey) {
        const entryPath = this.#entryPath(cacheKey);
        const metadataPath = this.path.join(entryPath, METADATA_FILE);
        const metadata = await this.#readMetadata(
            entryPath,
            metadataPath,
            cacheKey
        );
        const translations = metadata?.translations || [];
        if (!translations.length) return false;
        const nextMetadata = withoutTranslationReferences(metadata);
        await this.#writeMetadata(metadataPath, nextMetadata);
        await Promise.all(translations.map(descriptor => this.io.remove(
            this.path.join(entryPath, descriptor.translationFile),
            { ignoreAbsent: true }
        ).catch(() => {})));
        return true;
    }

    async #putTranslation(cacheKey, translationKey, translation, signal) {
        checkTranslationSignal(signal);
        const entryPath = this.#entryPath(cacheKey);
        const metadataPath = this.path.join(entryPath, METADATA_FILE);
        const metadata = await this.#readMetadata(
            entryPath,
            metadataPath,
            cacheKey
        );
        if (!metadata) throw new Error('The Markdown cache entry is unavailable');
        checkTranslationSignal(signal);
        const generation = createGenerationID(this.now());
        const translationFile = `translation-${generation}.json`;
        const translationPath = this.path.join(entryPath, translationFile);
        const temporaryPath = `${translationPath}.tmp`;
        const record = {
            schemaVersion: translation.untranslatedBlockIDs?.length
                ? SCOPED_TRANSLATION_SCHEMA_VERSION : TRANSLATION_SCHEMA_VERSION,
            translationKey,
            ...translationValue(translation),
        };
        const serialized = JSON.stringify(record);
        const translationBytes = new TextEncoder().encode(serialized).length;
        if (translationBytes > this.maxTranslationBytes) {
            throw new Error('Cached translation exceeds the size limit');
        }
        try {
            await this.io.writeUTF8(translationPath, serialized, {
                tmpPath: temporaryPath,
            });
            const previousTranslations = metadata.translations || [];
            const retainedTranslations = previousTranslations
                .filter(descriptor => descriptor.translationKey !== translationKey);
            const translations = [
                ...retainedTranslations,
                {
                    translationFile,
                    translationKey,
                    translationBytes,
                    targetLanguage: translation.targetLanguage,
                    ...(translation.translationProfile && { translationProfile: translation.translationProfile }),
                },
            ];
            const nextMetadata = {
                ...metadata,
                translations,
                sizeBytes: cachedDocumentSize(metadata)
                    + translations.reduce((total, descriptor) => (
                        total + descriptor.translationBytes
                    ), 0),
                lastAccessedAt: this.now(),
            };
            checkTranslationSignal(signal);
            await this.#writeMetadata(metadataPath, nextMetadata);
            const retainedFiles = new Set(retainedTranslations.map(
                descriptor => descriptor.translationFile
            ));
            await Promise.all(previousTranslations
                .filter(descriptor => !retainedFiles.has(
                    descriptor.translationFile
                ))
                .map(descriptor => this.io.remove(
                    this.path.join(entryPath, descriptor.translationFile),
                    { ignoreAbsent: true }
                ).catch(() => {})));
        }
        catch (error) {
            await Promise.all([translationPath, temporaryPath].map(filePath => (
                this.io.remove(filePath, { ignoreAbsent: true }).catch(() => {})
            )));
            throw error;
        }
        await this.#scan({ removeInvalid: true });
    }

    async #put(cacheKey, result, signal, figureRestoration, canCommit) {
        throwIfFigureAborted(signal);
        if (!canCommit()) return;
        const serializedFigureMap = await serializeFigureMap(result.figureMap, result, {
            hash: this.hash, maxBytes: this.maxFigureMapBytes,
        });
        throwIfFigureAborted(signal);
        const entryPath = this.#entryPath(cacheKey);
        const assetsPath = this.path.join(entryPath, 'assets');
        await this.#ensureRoot();
        await this.io.makeDirectory(entryPath, { ignoreExisting: true });
        await this.io.makeDirectory(assetsPath, { ignoreExisting: true });

        const metadataPath = this.path.join(entryPath, METADATA_FILE);
        const previousMetadata = await this.#readMetadata(
            entryPath,
            metadataPath,
            cacheKey
        );
        const generation = createGenerationID(this.now());
        const markdownFile = `document-${generation}.md`;
        const sourceMapFile = `source-map-${generation}.json`;
        const chromeRangesFile = `chrome-ranges-${generation}.json`;
        const figureMapFile = `figure-map-${generation}.json`;
        const restorationFile = `restoration-${generation}.json`;
        const writtenPaths = [];
        const temporaryPaths = [];
        const assets = [];
        try {
            for (const [index, asset] of (result.assets || []).entries()) {
                throwIfFigureAborted(signal);
                const file = `${generation}-${String(index).padStart(4, '0')}.bin`;
                const data = toUint8Array(asset.data, 'Cached image');
                const filePath = this.path.join(assetsPath, file);
                const temporaryPath = `${filePath}.tmp`;
                temporaryPaths.push(temporaryPath);
                await this.io.write(filePath, data, { tmpPath: temporaryPath });
                writtenPaths.push(filePath);
                assets.push({
                    file,
                    path: String(asset.path),
                    mimeType: String(asset.mimeType),
                    size: data.length,
                });
            }

            const markdownPath = this.path.join(entryPath, markdownFile);
            const temporaryMarkdownPath = `${markdownPath}.tmp`;
            temporaryPaths.push(temporaryMarkdownPath);
            await this.io.writeUTF8(markdownPath, result.markdown, {
                tmpPath: temporaryMarkdownPath,
            });
            writtenPaths.push(markdownPath);
            const timestamp = this.now();
            const markdownBytes = new TextEncoder().encode(result.markdown).length;
            let sourceMapBytes = 0;
            if (Array.isArray(result.sourceMap)) {
                validateSourceMap(
                    result.sourceMap,
                    result.markdown.length,
                    this.maxSourceLocations
                );
                const sourceMapJSON = JSON.stringify(result.sourceMap);
                sourceMapBytes = new TextEncoder().encode(sourceMapJSON).length;
                if (sourceMapBytes > this.maxSourceMapBytes) {
                    throw new Error('Cached source map exceeds the source map size limit');
                }
                const sourceMapPath = this.path.join(entryPath, sourceMapFile);
                const temporarySourceMapPath = `${sourceMapPath}.tmp`;
                temporaryPaths.push(temporarySourceMapPath);
                await this.io.writeUTF8(sourceMapPath, sourceMapJSON, {
                    tmpPath: temporarySourceMapPath,
                });
                writtenPaths.push(sourceMapPath);
            }
            let chromeRangesBytes = 0;
            let storedChromeRanges = false;
            if (Array.isArray(result.chromeRanges)) {
                const chromeRanges = normalizeChromeRanges(
                    result.chromeRanges,
                    result.markdown.length
                );
                if (chromeRanges.length) {
                    const chromeRangesJSON = JSON.stringify(chromeRanges);
                    chromeRangesBytes = new TextEncoder().encode(chromeRangesJSON).length;
                    if (chromeRangesBytes > this.maxChromeRangesBytes) {
                        throw new Error('Cached chrome ranges exceed the size limit');
                    }
                    const chromeRangesPath = this.path.join(entryPath, chromeRangesFile);
                    const temporaryChromeRangesPath = `${chromeRangesPath}.tmp`;
                    temporaryPaths.push(temporaryChromeRangesPath);
                    await this.io.writeUTF8(chromeRangesPath, chromeRangesJSON, {
                        tmpPath: temporaryChromeRangesPath,
                    });
                    writtenPaths.push(chromeRangesPath);
                    storedChromeRanges = true;
                }
            }
            if (serializedFigureMap) {
                const figureMapPath = this.path.join(entryPath, figureMapFile);
                const temporaryPath = `${figureMapPath}.tmp`;
                temporaryPaths.push(temporaryPath);
                await this.io.writeUTF8(figureMapPath, serializedFigureMap.json, { tmpPath: temporaryPath });
                writtenPaths.push(figureMapPath);
            }
            let restorationInputBytes = 0;
            let storedRestorationInput = false;
            if (figureRestoration?.status === 'pending' && figureRestoration.input) {
                throwIfFigureAborted(signal);
                const serializedRestoration = serializeFigureRestorationInput(
                    figureRestoration.input,
                    { maxBytes: this.maxFigureRestorationBytes }
                );
                const restorationPath = this.path.join(entryPath, restorationFile);
                const temporaryPath = `${restorationPath}.tmp`;
                temporaryPaths.push(temporaryPath);
                await this.io.writeUTF8(restorationPath, serializedRestoration.json, {
                    tmpPath: temporaryPath,
                });
                writtenPaths.push(restorationPath);
                restorationInputBytes = serializedRestoration.bytes;
                storedRestorationInput = true;
            }
            const metadata = {
                schemaVersion: CACHE_SCHEMA_VERSION,
                cacheKey,
                createdAt: timestamp,
                lastAccessedAt: timestamp,
                markdownFile,
                assetBasePath: String(result.assetBasePath || ''),
                extractedPages: result.extractedPages ?? null,
                totalPages: result.totalPages ?? null,
                markdownBytes,
                sizeBytes: markdownBytes + sourceMapBytes + chromeRangesBytes
                    + (serializedFigureMap?.bytes || 0)
                    + restorationInputBytes
                    + assets.reduce((total, asset) => total + asset.size, 0),
                assets,
            };
            if (Array.isArray(result.sourceMap)) {
                metadata.sourceMapFile = sourceMapFile;
                metadata.sourceMapBytes = sourceMapBytes;
            }
            if (storedChromeRanges) {
                metadata.chromeRangesFile = chromeRangesFile;
                metadata.chromeRangesBytes = chromeRangesBytes;
            }
            if (result.userEdited) metadata.userEdited = true;
            if (isDocumentStructure(result.documentStructure)) {
                metadata.documentStructure = result.documentStructure;
            }
            if (serializedFigureMap) {
                metadata.figureMapFile = figureMapFile;
                metadata.figureMapBytes = serializedFigureMap.bytes;
            }
            if (figureRestoration?.status === 'pending') {
                const restoration = {
                    status: 'pending',
                    completedFigureIds: Array.isArray(figureRestoration.completedFigureIds)
                        ? [...figureRestoration.completedFigureIds]
                        : [],
                };
                if (isRestorationSource(figureRestoration.source)) restoration.source = figureRestoration.source;
                if (storedRestorationInput) {
                    restoration.inputFile = restorationFile;
                    restoration.inputBytes = restorationInputBytes;
                }
                metadata.figureRestoration = restoration;
            }
            else if (figureRestoration?.status === 'complete') {
                metadata.figureRestoration = { status: 'complete' };
            }
            temporaryPaths.push(`${metadataPath}.tmp`);
            throwIfFigureAborted(signal);
            if (!canCommit()) {
                await Promise.all([...writtenPaths, ...temporaryPaths].map(filePath => (
                    this.io.remove(filePath, { ignoreAbsent: true }).catch(() => {})
                )));
                return;
            }
            // Invoking the metadata write commits this generation; later writes stay queued.
            await this.#writeMetadata(metadataPath, metadata);
            await this.#removeReferencedFiles(entryPath, previousMetadata);
        }
        catch (error) {
            await Promise.all([...writtenPaths, ...temporaryPaths].map(filePath => (
                this.io.remove(filePath, { ignoreAbsent: true }).catch(() => {})
            )));
            throw error;
        }
        await this.#scan({ removeInvalid: true });
        this.#notifyStoreChange({ type: 'written', cacheKey });
    }

    hasReadable(cacheKey) {
        validateCacheKey(cacheKey);
        return this.#withOperation(() => this.#hasReadable(cacheKey));
    }

    listReadableEntries() {
        return this.#withOperation(() => this.#listReadableEntries());
    }

    prune() {
        return this.#withOperation(() => this.#scan({ removeInvalid: true }));
    }

    async #scan({ removeInvalid }) {
        const entriesPath = this.path.join(this.rootPath, 'entries');
        if (!(await this.io.exists(entriesPath))) {
            return { entries: 0, sizeBytes: 0 };
        }

        const entries = [];
        const removedKeys = [];
        for (const entryPath of await this.io.getChildren(entriesPath)) {
            try {
                if ((await this.io.stat(entryPath)).type !== 'directory') continue;
                const metadata = JSON.parse(
                    await this.io.readUTF8(this.path.join(entryPath, METADATA_FILE))
                );
                const cacheKey = this.path.filename(entryPath);
                validateCacheKey(cacheKey);
                validateMetadata(
                    metadata,
                    cacheKey,
                    this.maxSourceMapBytes,
                    this.maxChromeRangesBytes,
                    this.maxFigureRestorationBytes
                );
                const repairedMetadata = await this.#repairInvalidTranslationMetadata(
                    entryPath,
                    this.path.join(entryPath, METADATA_FILE),
                    metadata,
                    { persist: removeInvalid }
                );
                entries.push({
                    path: entryPath,
                    cacheKey,
                    lastAccessedAt: repairedMetadata.lastAccessedAt,
                    sizeBytes: repairedMetadata.sizeBytes,
                });
            }
            catch {
                if (removeInvalid) {
                    await this.#removeEntry(entryPath, null, removedKeys);
                }
            }
        }

        const sizeBytes = entries.reduce((total, entry) => total + entry.sizeBytes, 0);
        if (removedKeys.length) {
            this.#notifyStoreChange({ type: 'removed', cacheKeys: removedKeys });
        }
        return { entries: entries.length, sizeBytes };
    }

    getStats() {
        return this.#withOperation(() => this.#scan({
            removeInvalid: false,
        }));
    }

    delete(cacheKey) {
        validateCacheKey(cacheKey);
        return this.#withOperation(async () => {
            await this.io.remove(this.#entryPath(cacheKey), { recursive: true, ignoreAbsent: true });
            this.#notifyStoreChange({ type: 'removed', cacheKeys: [cacheKey] });
        });
    }

    clear() {
        return this.#withOperation(() => this.#clear());
    }

    async #clear() {
        await this.io.remove(this.rootPath, { recursive: true, ignoreAbsent: true });
        await this.#ensureRoot();
        this.#notifyStoreChange({ type: 'cleared' });
    }

    async #hasReadable(cacheKey) {
        const metadata = await this.#readReadableMetadata(cacheKey);
        return metadata
            ? { cacheKey, expiresAt: null }
            : null;
    }

    async #listReadableEntries() {
        const entriesPath = this.path.join(this.rootPath, 'entries');
        if (!(await this.io.exists(entriesPath))) return [];
        const readable = [];
        for (const entryPath of await this.io.getChildren(entriesPath)) {
            try {
                if ((await this.io.stat(entryPath)).type !== 'directory') continue;
                const cacheKey = this.path.filename(entryPath);
                const metadata = await this.#readReadableMetadata(cacheKey);
                if (!metadata) continue;
                readable.push({
                    cacheKey,
                    expiresAt: null,
                });
            }
            catch {
                // An unreadable directory is not a live Markdown result.
            }
        }
        return readable;
    }

    async #readReadableMetadata(cacheKey) {
        const metadataPath = this.path.join(this.#entryPath(cacheKey), METADATA_FILE);
        if (!(await this.io.exists(metadataPath))) return null;
        try {
            const metadata = JSON.parse(await this.io.readUTF8(metadataPath));
            validateMetadata(
                metadata,
                cacheKey,
                this.maxSourceMapBytes,
                this.maxChromeRangesBytes,
                this.maxFigureRestorationBytes
            );
            return metadata;
        }
        catch {
            return null;
        }
    }

    async #removeEntry(entryPath, cacheKey, removedKeys) {
        const key = CACHE_KEY_PATTERN.test(String(cacheKey || ''))
            ? cacheKey
            : this.path.filename?.(entryPath);
        await this.io.remove(entryPath, { recursive: true, ignoreAbsent: true });
        if (CACHE_KEY_PATTERN.test(String(key || ''))) removedKeys.push(key);
    }

    #notifyStoreChange(event) {
        const listener = this.onStoreChange;
        if (typeof listener !== 'function' || !event) return;
        const notification = event.cacheKeys
            ? { ...event, cacheKeys: [...event.cacheKeys] }
            : { ...event };
        const notify = () => {
            try {
                listener(notification);
            }
            catch {
                // Readiness display must not affect cache reads or writes.
            }
        };
        if (typeof queueMicrotask === 'function') queueMicrotask(notify);
        else Promise.resolve().then(notify);
    }

    #entryPath(cacheKey) {
        return this.path.join(this.rootPath, 'entries', cacheKey);
    }

    async #ensureRoot() {
        const parentPath = this.path.parent?.(this.rootPath);
        if (parentPath) {
            await this.io.makeDirectory(parentPath, { ignoreExisting: true });
        }
        await this.io.makeDirectory(this.rootPath, { ignoreExisting: true });
        await this.io.makeDirectory(this.path.join(this.rootPath, 'entries'), {
            ignoreExisting: true,
        });
    }

    #writeMetadata(metadataPath, metadata) {
        return this.io.writeUTF8(metadataPath, JSON.stringify(metadata), {
            tmpPath: `${metadataPath}.tmp`,
        });
    }

    async #readFigureMap(entryPath, metadata, document) {
        if (!validFigureMapFile(metadata.figureMapFile)
            || !Number.isSafeInteger(metadata.figureMapBytes)
            || metadata.figureMapBytes < 1 || metadata.figureMapBytes > this.maxFigureMapBytes) return null;
        try {
            const path = this.path.join(entryPath, metadata.figureMapFile);
            const info = await this.io.stat(path);
            if (info.size !== metadata.figureMapBytes || info.type !== 'regular') return null;
            const json = await this.io.readUTF8(path);
            if (new TextEncoder().encode(json).length !== metadata.figureMapBytes) return null;
            return await parseFigureMapJSON(json, document, { hash: this.hash, maxBytes: this.maxFigureMapBytes });
        }
        catch (error) {
            if (error?.name === 'AbortError') throw error;
            return null;
        }
    }

    async #readFigureRestoration(entryPath, metadata, document) {
        const state = metadata.figureRestoration;
        if (state?.status !== 'pending') return null;
        const normalized = {
            status: 'pending',
            completedFigureIds: Array.isArray(state.completedFigureIds)
                ? [...state.completedFigureIds] : [],
            ...(isRestorationSource(state.source) ? { source: state.source } : {}),
        };
        if (!isSafeRestorationFile(state.inputFile)
            || !Number.isSafeInteger(state.inputBytes)
            || state.inputBytes < 1
            || state.inputBytes > this.maxFigureRestorationBytes) {
            return { state: normalized, input: null };
        }
        try {
            const filePath = this.path.join(entryPath, state.inputFile);
            const info = await this.io.stat(filePath);
            if (info?.type !== 'regular' || info.size !== state.inputBytes) {
                return { state: normalized, input: null };
            }
            const json = await this.io.readUTF8(filePath);
            const input = parseFigureRestorationInputJSON(json, {
                document, maxBytes: this.maxFigureRestorationBytes,
            });
            return { state: normalized, input };
        }
        catch (error) {
            if (error?.name === 'AbortError') throw error;
            return { state: normalized, input: null };
        }
    }

    async #readSourceMapJSON(entryPath, metadata) {
        const filePath = this.path.join(entryPath, metadata.sourceMapFile);
        const fileInfo = await this.io.stat(filePath);
        if (!Number.isSafeInteger(fileInfo?.size)
            || fileInfo.size !== metadata.sourceMapBytes
            || fileInfo.size > this.maxSourceMapBytes) {
            throw new Error('Cached source map file size is invalid');
        }
        return this.io.readUTF8(filePath);
    }

    async #readChromeRangesJSON(entryPath, metadata) {
        try {
            const filePath = this.path.join(entryPath, metadata.chromeRangesFile);
            const fileInfo = await this.io.stat(filePath);
            if (!Number.isSafeInteger(fileInfo?.size)
                || fileInfo.size !== metadata.chromeRangesBytes
                || fileInfo.size > this.maxChromeRangesBytes) {
                return null;
            }
            return await this.io.readUTF8(filePath);
        }
        catch (error) {
            if (error?.name === 'AbortError') throw error;
            return null;
        }
    }

    async #readMetadata(entryPath, metadataPath, cacheKey) {
        if (!(await this.io.exists(metadataPath))) return null;
        try {
            const metadata = JSON.parse(await this.io.readUTF8(metadataPath));
            validateMetadata(
                metadata,
                cacheKey,
                this.maxSourceMapBytes,
                this.maxChromeRangesBytes,
                this.maxFigureRestorationBytes
            );
            return this.#repairInvalidTranslationMetadata(
                entryPath,
                metadataPath,
                metadata
            );
        }
        catch {
            return null;
        }
    }

    async #repairInvalidTranslationMetadata(
        entryPath,
        metadataPath,
        metadata,
        { persist = true } = {}
    ) {
        const storedTranslations = Array.isArray(metadata.translations)
            ? metadata.translations
            : null;
        const candidates = storedTranslations
            ? storedTranslations
            : legacyTranslationDescriptor(metadata)
                ? [legacyTranslationDescriptor(metadata)]
                : [];
        const legacy = metadata.translations === undefined
            && hasLegacyTranslationMetadata(metadata);
        const translations = [];
        const rejectedFiles = new Set();
        const acceptedFiles = new Set();
        const acceptedKeys = new Set();
        for (const candidate of candidates) {
            let descriptor = candidate;
            if (legacy && isValidTranslationDescriptor(candidate, {
                maxBytes: this.maxTranslationBytes,
                requireTargetLanguage: false,
            })) {
                try {
                    const record = await this.#readTranslationRecord(
                        entryPath,
                        candidate
                    );
                    descriptor = {
                        ...candidate,
                        targetLanguage: record.targetLanguage,
                    };
                }
                catch (error) {
                    if (error?.name === 'AbortError') throw error;
                    descriptor = null;
                }
            }
            const valid = isValidTranslationDescriptor(descriptor, {
                maxBytes: this.maxTranslationBytes,
                requireTargetLanguage: true,
            });
            if (!valid
                || acceptedFiles.has(descriptor.translationFile)
                || acceptedKeys.has(descriptor.translationKey)) {
                if (isSafeTranslationFile(candidate?.translationFile)) {
                    rejectedFiles.add(candidate.translationFile);
                }
                continue;
            }
            translations.push({
                translationFile: descriptor.translationFile,
                translationKey: descriptor.translationKey,
                translationBytes: descriptor.translationBytes,
                targetLanguage: descriptor.targetLanguage,
                ...(descriptor.translationProfile && { translationProfile: descriptor.translationProfile }),
            });
            acceptedFiles.add(descriptor.translationFile);
            acceptedKeys.add(descriptor.translationKey);
        }
        for (const file of acceptedFiles) rejectedFiles.delete(file);
        const nextMetadata = withTranslationReferences(metadata, translations);
        const changed = JSON.stringify(nextMetadata) !== JSON.stringify(metadata);
        if (!persist || !changed) return nextMetadata;
        await this.#writeMetadata(metadataPath, nextMetadata);
        await Promise.all([...rejectedFiles].map(file => this.io.remove(
            this.path.join(entryPath, file),
            { ignoreAbsent: true }
        ).catch(error => {
            if (error?.name === 'AbortError') throw error;
        })));
        return nextMetadata;
    }

    async #removeTranslationReference(
        entryPath,
        metadataPath,
        metadata,
        translationKey
    ) {
        const translations = metadata.translations || [];
        const removed = translations.filter(descriptor => (
            descriptor.translationKey === translationKey
        ));
        const nextMetadata = withTranslationReferences(
            metadata,
            translations.filter(descriptor => (
                descriptor.translationKey !== translationKey
            ))
        );
        try {
            await this.#writeMetadata(metadataPath, nextMetadata);
            await Promise.all(removed.map(descriptor => this.io.remove(
                this.path.join(entryPath, descriptor.translationFile), {
                    ignoreAbsent: true,
                }).catch(() => {})));
        }
        catch {}
        return nextMetadata;
    }

    async #readTranslationRecord(entryPath, descriptor) {
        const translationPath = this.path.join(
            entryPath,
            descriptor.translationFile
        );
        const fileInfo = await this.io.stat(translationPath);
        if (!Number.isSafeInteger(fileInfo?.size)
            || fileInfo.size !== descriptor.translationBytes
            || fileInfo.size > this.maxTranslationBytes
            || (fileInfo.type && fileInfo.type !== 'regular')) {
            throw new Error('Cached translation file size is invalid');
        }
        const serialized = await this.io.readUTF8(translationPath);
        if (new TextEncoder().encode(serialized).length !== fileInfo.size) {
            throw new Error('Cached translation size is invalid');
        }
        const record = JSON.parse(serialized);
        validateTranslationRecord(
            record,
            descriptor.translationKey,
            this.maxTranslationBytes
        );
        if (descriptor.targetLanguage
            && record.targetLanguage !== descriptor.targetLanguage) {
            throw new Error('Cached translation language is inconsistent');
        }
        if (descriptor.translationProfile !== record.translationProfile) {
            throw new Error('Cached translation profile is inconsistent');
        }
        return record;
    }

    async #removeReferencedFiles(entryPath, metadata) {
        if (!metadata) return;
        const files = [
            this.path.join(entryPath, metadata.markdownFile || MARKDOWN_FILE),
            ...(metadata.sourceMapFile
                ? [this.path.join(entryPath, metadata.sourceMapFile)]
                : []),
            ...(validFigureMapFile(metadata.figureMapFile)
                ? [this.path.join(entryPath, metadata.figureMapFile)] : []),
            ...(isSafeRestorationFile(metadata.figureRestoration?.inputFile)
                ? [this.path.join(entryPath, metadata.figureRestoration.inputFile)]
                : []),
            ...(metadata.chromeRangesFile
                ? [this.path.join(entryPath, metadata.chromeRangesFile)]
                : []),
            ...(metadata.assets || []).map(asset => (
                this.path.join(entryPath, 'assets', asset.file)
            )),
            ...translationFiles(metadata).map(file => (
                this.path.join(entryPath, file)
            )),
        ];
        await Promise.all(files.map(filePath => this.io.remove(filePath, {
            ignoreAbsent: true,
        }).catch(() => {})));
    }

    async #withOperation(operation) {
        const previous = this.operationTail;
        const pending = previous.catch(() => {}).then(operation);
        this.operationTail = pending;
        try {
            return await pending;
        }
        finally {
            if (this.operationTail === pending) {
                this.operationTail = Promise.resolve();
            }
        }
    }
}

function alwaysCanCommit() {
    return true;
}

function createGenerationID(timestamp) {
    const random = globalThis.crypto?.randomUUID?.().replaceAll('-', '')
        || Math.random().toString(36).slice(2);
    return `${Number(timestamp).toString(36)}-${random}`;
}

const CACHE_KEY_PATTERN = /^[a-f0-9]{64}$/;

function validateCacheKey(cacheKey) {
    if (!CACHE_KEY_PATTERN.test(String(cacheKey))) {
        throw new TypeError('A SHA-256 cache key is required');
    }
}

function validateMetadata(
    metadata,
    cacheKey,
    maxSourceMapBytes,
    maxChromeRangesBytes,
    maxFigureRestorationBytes = FIGURE_LIMITS.maxMapBytes
) {
    if (metadata?.schemaVersion !== CACHE_SCHEMA_VERSION
        || metadata.cacheKey !== cacheKey
        || !Number.isFinite(metadata.markdownBytes)
        || metadata.markdownBytes < 0
        || !Number.isFinite(metadata.sizeBytes)
        || metadata.sizeBytes < metadata.markdownBytes
        || !Number.isFinite(metadata.lastAccessedAt)
        || (metadata.markdownFile !== undefined
            && !/^document-[a-z0-9-]+\.md$/.test(metadata.markdownFile))
        || (metadata.sourceMapFile !== undefined
            && !/^source-map-[a-z0-9-]+\.json$/.test(metadata.sourceMapFile))
        || (metadata.sourceMapFile !== undefined
            && (!Number.isSafeInteger(metadata.sourceMapBytes)
                || metadata.sourceMapBytes < 0
                || metadata.sourceMapBytes > maxSourceMapBytes))
        || (metadata.sourceMapBytes !== undefined
            && metadata.sourceMapFile === undefined)
        || (metadata.chromeRangesFile !== undefined
            && !/^chrome-ranges-[a-z0-9-]+\.json$/.test(metadata.chromeRangesFile))
        || (metadata.chromeRangesFile !== undefined
            && (!Number.isSafeInteger(metadata.chromeRangesBytes)
                || metadata.chromeRangesBytes < 0
                || metadata.chromeRangesBytes > maxChromeRangesBytes))
        || (metadata.chromeRangesBytes !== undefined
            && metadata.chromeRangesFile === undefined)
        || typeof metadata.assetBasePath !== 'string'
        || (metadata.userEdited !== undefined
            && typeof metadata.userEdited !== 'boolean')
        || (metadata.documentStructure !== undefined
            && !isDocumentStructure(metadata.documentStructure))
        || (metadata.figureRestoration !== undefined
            && !isValidFigureRestorationMetadata(
                metadata.figureRestoration,
                maxFigureRestorationBytes
            ))
        || !Array.isArray(metadata.assets)
        || metadata.assets.length > 1000) {
        throw new Error('Invalid cache metadata');
    }
    for (const asset of metadata.assets) {
        if (!/^(?:\d{4}|[a-z0-9-]+-\d{4})\.bin$/.test(asset?.file)
            || typeof asset.path !== 'string'
            || typeof asset.mimeType !== 'string'
            || !Number.isFinite(asset.size)
            || asset.size < 0) {
            throw new Error('Invalid cached image metadata');
        }
    }
}

function isSafeTranslationFile(file) {
    return /^translation-[a-z0-9-]+\.json$/.test(String(file || ''));
}

function isSafeRestorationFile(file) {
    return /^restoration-[a-z0-9-]+\.json$/.test(String(file || ''));
}

// The derived document's structure, so the reader can trust its heading
// levels. Short, lower-case identifiers only.
function isDocumentStructure(value) {
    return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/u.test(value);
}

// Where a pending restoration starts again: the raw MinerU result store
// keeps the bundle, so the cache only records that it is there.
function isRestorationSource(value) {
    return value === 'mineru-result-store';
}

function isValidFigureRestorationMetadata(state, maxBytes) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) return false;
    if (state.status === 'complete') {
        return state.inputFile === undefined
            && state.inputBytes === undefined
            && state.completedFigureIds === undefined;
    }
    if (state.status !== 'pending') return false;
    if (state.source !== undefined && !isRestorationSource(state.source)) return false;
    const ids = state.completedFigureIds;
    const idsValid = ids === undefined || (Array.isArray(ids) && ids.every(id => (
        typeof id === 'string' && id.length > 0 && id.length <= 200
    )));
    const inputValid = state.inputFile === undefined
        ? state.inputBytes === undefined
        : isSafeRestorationFile(state.inputFile)
            && Number.isSafeInteger(state.inputBytes)
            && state.inputBytes > 0
            && state.inputBytes <= maxBytes;
    return idsValid && inputValid;
}

function isValidTranslationDescriptor(descriptor, {
    maxBytes,
    requireTargetLanguage,
}) {
    return isSafeTranslationFile(descriptor?.translationFile)
        && /^[a-f0-9]{64}$/.test(String(descriptor?.translationKey))
        && Number.isSafeInteger(descriptor?.translationBytes)
        && descriptor.translationBytes >= 0
        && descriptor.translationBytes <= maxBytes
        && (!requireTargetLanguage
            || typeof descriptor.targetLanguage === 'string'
                && descriptor.targetLanguage.length > 0
                && descriptor.targetLanguage.length <= 64);
}

function hasLegacyTranslationMetadata(metadata) {
    return [
        metadata.translationFile,
        metadata.translationKey,
        metadata.translationBytes,
    ].some(value => value !== undefined);
}

function legacyTranslationDescriptor(metadata) {
    if (!hasLegacyTranslationMetadata(metadata)) return null;
    return {
        translationFile: metadata.translationFile,
        translationKey: metadata.translationKey,
        translationBytes: metadata.translationBytes,
    };
}

function translationFiles(metadata) {
    const files = Array.isArray(metadata?.translations)
        ? metadata.translations
            .map(descriptor => descriptor?.translationFile)
            .filter(isSafeTranslationFile)
        : [];
    if (isSafeTranslationFile(metadata?.translationFile)) {
        files.push(metadata.translationFile);
    }
    return [...new Set(files)];
}

function validFigureMapFile(value) {
    return typeof value === 'string' && /^figure-map-[a-z0-9-]+\.json$/u.test(value);
}

function cachedDocumentSize(metadata) {
    return metadata.markdownBytes
        + (metadata.sourceMapBytes || 0)
        + (metadata.chromeRangesBytes || 0)
        + (Number.isSafeInteger(metadata.figureMapBytes) && metadata.figureMapBytes > 0
            && validFigureMapFile(metadata.figureMapFile) ? metadata.figureMapBytes : 0)
        + (Number.isSafeInteger(metadata.figureRestoration?.inputBytes)
            && metadata.figureRestoration.inputBytes > 0
            && isSafeRestorationFile(metadata.figureRestoration.inputFile)
            ? metadata.figureRestoration.inputBytes : 0)
        + metadata.assets.reduce((total, asset) => total + asset.size, 0);
}

function withTranslationReferences(metadata, translations) {
    const value = { ...metadata };
    delete value.translationFile;
    delete value.translationKey;
    delete value.translationBytes;
    if (translations.length) value.translations = translations;
    else delete value.translations;
    value.sizeBytes = cachedDocumentSize(value)
        + translations.reduce((total, descriptor) => (
            total + descriptor.translationBytes
        ), 0);
    return value;
}

function withoutTranslationReferences(metadata) {
    return withTranslationReferences(metadata, []);
}

function checkTranslationSignal(signal) {
    if (signal?.aborted) {
        throw signal.reason || Object.assign(new Error('Translation canceled'), { name: 'AbortError' });
    }
}

function validateTranslationRecord(record, translationKey, maxBytes) {
    if (![1, TRANSLATION_SCHEMA_VERSION, SCOPED_TRANSLATION_SCHEMA_VERSION].includes(record?.schemaVersion)
        || (record.schemaVersion === SCOPED_TRANSLATION_SCHEMA_VERSION) !== Boolean(record.untranslatedBlockIDs?.length)
        || record.translationKey !== translationKey
        || new TextEncoder().encode(JSON.stringify(record)).length > maxBytes) {
        throw new Error('Invalid cached translation metadata');
    }
    validateTranslationValue(record);
}

function validateTranslationValue(value) {
    const failedBlocks = value?.failedBlocks ?? [];
    const { untranslatedBlockIDs = [] } = value ?? {};
    const partial = value?.partial ?? false;
    if (typeof value?.translatedMarkdown !== 'string'
        || typeof value.comparisonMarkdown !== 'string'
        || !Array.isArray(value.blocks)
        || value.blocks.length > 100_000
        || typeof value.model !== 'string'
        || typeof value.targetLanguage !== 'string'
        || typeof value.promptVersion !== 'string'
        || (value.translationProfile !== undefined && (typeof value.translationProfile !== 'string'
            || !value.translationProfile || value.translationProfile.length > 128))
        || (value.partial !== undefined && typeof value.partial !== 'boolean')
        || !Array.isArray(failedBlocks)
        || !Array.isArray(untranslatedBlockIDs)
        || partial !== Boolean(failedBlocks.length || untranslatedBlockIDs.length)
        || failedBlocks.length + untranslatedBlockIDs.length > value.blocks.length) {
        throw new Error('Invalid cached document translation');
    }
    for (const block of value.blocks) {
        if (typeof block?.id !== 'string'
            || !block.id
            || typeof block.markdown !== 'string') {
            throw new Error('Invalid cached Markdown block translation');
        }
    }
    const blockIDs = new Set(value.blocks.map(block => block.id));
    if (value.sourceBlocks !== undefined) {
        if (!Array.isArray(value.sourceBlocks)
            || value.sourceBlocks.length !== value.blocks.length) {
            throw new Error('Invalid cached Markdown translation sources');
        }
        const sourceBlockIDs = new Set();
        for (const block of value.sourceBlocks) {
            if (typeof block?.id !== 'string'
                || !blockIDs.has(block.id)
                || sourceBlockIDs.has(block.id)
                || typeof block.markdown !== 'string') {
                throw new Error('Invalid cached Markdown translation source');
            }
            sourceBlockIDs.add(block.id);
        }
    }
    if (value.settingsIdentity !== undefined
        && (typeof value.settingsIdentity !== 'string'
            || !value.settingsIdentity
            || value.settingsIdentity.length > 8_192)) {
        throw new Error('Invalid cached translation settings identity');
    }
    const failedIDs = new Set();
    for (const failure of failedBlocks) {
        if (typeof failure?.id !== 'string'
            || !blockIDs.has(failure.id)
            || failedIDs.has(failure.id)
            || typeof failure.message !== 'string') {
            throw new Error('Invalid cached Markdown block failure');
        }
        failedIDs.add(failure.id);
    }
    if (blockIDs.size !== value.blocks.length
        || new Set(untranslatedBlockIDs).size !== untranslatedBlockIDs.length
        || untranslatedBlockIDs.some(id => !blockIDs.has(id) || failedIDs.has(id))) {
        throw new Error('Invalid cached translation coverage');
    }
}

function translationValue(value) {
    const failedBlocks = value.failedBlocks ?? [];
    const sourceBlocks = Array.isArray(value.sourceBlocks)
        ? value.sourceBlocks
        : null;
    return {
        translatedMarkdown: value.translatedMarkdown,
        // The comparison view is rebuilt from source and translated blocks.
        comparisonMarkdown: sourceBlocks ? '' : value.comparisonMarkdown,
        blocks: value.blocks.map(block => {
            const alignment = value.schemaVersion !== 1 && copyTranslationAlignment(block.alignment);
            return { id: block.id, markdown: block.markdown, ...(alignment ? { alignment } : {}) };
        }),
        ...(sourceBlocks ? {
            sourceBlocks: sourceBlocks.map(block => ({
                id: block.id,
                markdown: block.markdown,
            })),
        } : {}),
        ...(typeof value.settingsIdentity === 'string'
            && value.settingsIdentity ? {
                settingsIdentity: value.settingsIdentity,
            } : {}),
        model: value.model,
        targetLanguage: value.targetLanguage,
        promptVersion: value.promptVersion,
        ...(value.translationProfile && { translationProfile: value.translationProfile }),
        partial: Boolean(value.partial),
        ...(value.untranslatedBlockIDs?.length ? {
            untranslatedBlockIDs: [...value.untranslatedBlockIDs],
        } : {}),
        failedBlocks: failedBlocks.map(failure => ({
            id: failure.id,
            message: failure.message,
        })),
    };
}

// A damaged index does not invalidate readable translated text. Source and
// translation identity are checked again when building the current views.
function copyTranslationAlignment(alignment) {
    if (alignment?.version !== 1 || !Array.isArray(alignment.units)
        || !alignment.units.length || alignment.units.length > 100_000) return null;
    const ids = new Set();
    const units = [];
    for (const unit of alignment.units) {
        if (typeof unit?.id !== 'string' || !unit.id || unit.id.length > 512 || ids.has(unit.id)
            || typeof unit.translatedMarkdown !== 'string' || !unit.translatedMarkdown.trim()) return null;
        if (!Array.isArray(unit.sourceRanges) || !unit.sourceRanges.length
            || unit.sourceRanges.some(range => !Number.isSafeInteger(range?.from) || range.from < 0
                || !Number.isSafeInteger(range.to) || range.to <= range.from)) return null;
        ids.add(unit.id);
        units.push({ id: unit.id, translatedMarkdown: unit.translatedMarkdown,
            sourceRanges: unit.sourceRanges.map(({ from, to }) => ({ from, to })) });
    }
    return { version: 1, units };
}

function validateTargetLanguage(targetLanguage) {
    if (typeof targetLanguage !== 'string'
        || !targetLanguage
        || targetLanguage.length > 64) {
        throw new TypeError('A translation target language is required');
    }
}

function validateSourceMap(sourceMap, markdownLength, maxLocations) {
    if (!Array.isArray(sourceMap) || sourceMap.length > 100_000) {
        throw new Error('Invalid cached source map');
    }
    let locationCount = 0;
    for (const entry of sourceMap) {
        if (typeof entry?.type !== 'string'
            || !Number.isSafeInteger(entry.markdownFrom)
            || !Number.isSafeInteger(entry.markdownTo)
            || entry.markdownFrom < 0
            || entry.markdownTo <= entry.markdownFrom
            || entry.markdownTo > markdownLength
            || !Array.isArray(entry.locations)
            || !entry.locations.length
            || entry.locations.length > 1000) {
            throw new Error('Invalid cached source map entry');
        }
        locationCount += entry.locations.length;
        if (locationCount > maxLocations) {
            throw new Error('Cached source map exceeds the source map location limit');
        }
        for (const location of entry.locations) {
            if (!isValidSourceLocation(location)) {
                throw new Error('Invalid cached source location');
            }
        }
        if (!isValidSourceMapEntry(entry, markdownLength)) {
            throw new Error('Invalid cached source map entry');
        }
    }
}
