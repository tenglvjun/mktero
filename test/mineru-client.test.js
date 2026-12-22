import test from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import {
    DEFAULT_MAX_ARCHIVE_BYTES,
    MinerUClient,
} from '../src/mineru/mineru-client.js';
import { MINERU_LANGUAGES } from '../src/mineru/direct-profile.js';
import { createMinerUFigureInput } from '../src/mineru/document/prepare.js';
import { createTestPNG } from './helpers/figure-fixtures.js';
import { createLocalization } from '../src/i18n/localization.js';
import { localizeConversionError } from '../src/ui/provider-neutral-copy.js';

function jsonResponse(body, status = 200, headers = undefined) {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers,
        json: async () => body,
    };
}

test('returns a resumable task after upload without polling for results', async () => {
    const requests = [];
    const responses = [
        jsonResponse({
            code: 0,
            data: {
                batch_id: 'batch-1',
                file_urls: ['https://upload.example/paper'],
            },
        }),
        { ok: true, status: 200 },
    ];
    const client = new MinerUClient({
        fetch: async (url, options = {}) => {
            requests.push({ url, options });
            return responses.shift();
        },
    });

    const task = await client.submit({
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([37, 80, 68, 70]),
        dataID: 'mktero-task-1',
    });

    assert.deepEqual(task, {
        batchID: 'batch-1',
        dataID: 'mktero-task-1',
        fileName: 'paper.pdf',
        modelVersion: 'vlm',
    });
    assert.deepEqual(requests.map(request => request.url), [
        'https://mineru.net/api/v4/file-urls/batch',
        'https://upload.example/paper',
    ]);
});

test('collects a previously uploaded task without uploading the PDF again', async () => {
    const requests = [];
    const responses = [
        jsonResponse({
            code: 0,
            data: {
                extract_result: [{
                    data_id: 'mktero-task-1',
                    state: 'done',
                    full_zip_url: 'https://download.example/result.zip',
                    extract_progress: {
                        extracted_pages: 3,
                        total_pages: 3,
                    },
                }],
            },
        }),
        {
            ok: true,
            status: 200,
            arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        },
    ];
    const client = new MinerUClient({
        fetch: async (url, options = {}) => {
            requests.push({ url, options });
            return responses.shift();
        },
        extractMarkdownFromZip: () => ({
            markdown: '# Resumed result',
            contentList: [{
                type: 'text',
                text: 'Resumed result',
                pageIndex: 0,
                bbox: [100, 100, 900, 180],
            }],
        }),
    });

    const result = await client.collect({
        apiKey: 'secret-token',
        task: {
            batchID: 'batch-1',
            dataID: 'mktero-task-1',
        },
    });

    assert.equal(result.markdown, '# Resumed result');
    assert.equal(result.totalPages, 3);
    assert.deepEqual(result.contentList, [{
        type: 'text',
        text: 'Resumed result',
        pageIndex: 0,
        bbox: [100, 100, 900, 180],
    }]);
    assert.deepEqual(requests.map(request => request.url), [
        'https://mineru.net/api/v4/extract-results/batch/batch-1',
        'https://download.example/result.zip',
    ]);
});

test('forwards the detailed layout that authorizes figure region geometry', async () => {
    const middle = {
        _backend: 'vlm', _version_name: '3.4.5',
        pdf_info: [{
            page_idx: 0, page_size: [600, 800],
            para_blocks: [{
                type: 'image', bbox: [60, 80, 540, 752],
                blocks: [
                    { type: 'image_body', bbox: [60, 80, 540, 640], lines: [{ spans: [{
                        type: 'image', bbox: [60, 80, 540, 640], image_path: 'images/figure.png',
                    }] }] },
                    { type: 'image_caption', bbox: [60, 700, 540, 752], lines: [{ spans: [{
                        type: 'text', content: 'Figure 1. Study flowchart.',
                    }] }] },
                ],
            }],
        }],
    };
    const archive = zipSync({
        'result/full.md': strToU8('![](images/figure.png)\n\nFigure 1. Study flowchart.'),
        'result/paper_middle.json': strToU8(JSON.stringify(middle)),
        'result/images/figure.png': createTestPNG(),
    });
    const responses = [
        jsonResponse({
            code: 0,
            data: {
                extract_result: [{
                    data_id: 'mktero-task-1',
                    state: 'done',
                    full_zip_url: 'https://download.example/result.zip',
                }],
            },
        }),
        {
            ok: true,
            status: 200,
            arrayBuffer: async () => archive.slice().buffer,
        },
    ];
    const client = new MinerUClient({ fetch: async () => responses.shift() });

    const result = await client.collect({
        apiKey: 'secret-token',
        task: { batchID: 'batch-1', dataID: 'mktero-task-1' },
    });

    assert.equal(result.layout?.schema, 'mineru-layout-v2');
    assert.equal('detailedLayout' in result, false);
    const input = createMinerUFigureInput(result);
    assert.equal(input.pages[0].coordinateFrame, 'display-cropbox');
    assert.ok(input.blocks.some(block => block.role === 'panel'
        && block.bboxKind === 'visual-body' && block.parentId));
    assert.ok(input.blocks.some(block => block.role === 'caption'));
});

test('uploads a local PDF and returns MinerU Markdown', async () => {
    const requests = [];
    const responses = [
        jsonResponse({
            code: 0,
            data: {
                batch_id: 'batch-1',
                file_urls: ['https://upload.example/paper'],
            },
        }),
        jsonResponse({
            code: 0,
            data: {
                extract_result: [{
                    data_id: 'zotero-42',
                    file_name: 'paper.pdf',
                    state: 'running',
                    extract_progress: {
                        extracted_pages: 2,
                        total_pages: 4,
                    },
                }],
            },
        }),
        jsonResponse({
            code: 0,
            data: {
                extract_result: [{
                    data_id: 'zotero-42',
                    file_name: 'paper.pdf',
                    state: 'done',
                    full_zip_url: 'https://download.example/result.zip',
                }],
            },
        }),
        {
            ok: true,
            status: 200,
            arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        },
    ];
    const fetch = async (url, options = {}) => {
        requests.push({ url, options });
        if (url === 'https://upload.example/paper') {
            const hasContentType = Object.keys(options.headers || {})
                .some(name => name.toLowerCase() === 'content-type');
            return { ok: !hasContentType, status: hasContentType ? 403 : 200 };
        }
        return responses.shift();
    };
    const progress = [];
    const sleeps = [];
    const client = new MinerUClient({
        fetch,
        sleep: async milliseconds => sleeps.push(milliseconds),
        extractMarkdownFromZip: bytes => {
            assert.deepEqual([...bytes], [1, 2, 3]);
            return '# Parsed by MinerU';
        },
        pollIntervalMs: 25,
    });

    const result = await client.parse({
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([37, 80, 68, 70]),
        dataID: 'zotero-42',
        onProgress: value => progress.push(value),
    });

    assert.equal(result.markdown, '# Parsed by MinerU');
    assert.equal(result.extractedPages, 4);
    assert.equal(result.totalPages, 4);
    assert.deepEqual(sleeps, [25]);
    assert.equal(requests[0].url, 'https://mineru.net/api/v4/file-urls/batch');
    assert.equal(requests[0].options.headers.Authorization, 'Bearer secret-token');
    assert.deepEqual(JSON.parse(requests[0].options.body), {
        files: [{
            name: 'paper.pdf',
            data_id: 'zotero-42',
            is_ocr: true,
        }],
        model_version: 'vlm',
        enable_formula: true,
        enable_table: true,
    });
    assert.equal(requests[1].url, 'https://upload.example/paper');
    assert.equal(requests[1].options.method, 'PUT');
    assert.equal(requests[1].options.headers, undefined);
    assert.equal(
        requests[2].url,
        'https://mineru.net/api/v4/extract-results/batch/batch-1'
    );
    assert.equal(requests[2].options.headers.Authorization, 'Bearer secret-token');
    assert.equal(requests[4].url, 'https://download.example/result.zip');
    assert.equal(requests[4].options.headers, undefined);
    assert.equal(progress.at(-1), 100);
    assert.ok(progress.some(value => value > 50 && value < 100));
});

test('reports MinerU task failures without polling forever', async () => {
    const responses = [
        jsonResponse({
            code: 0,
            data: { batch_id: 'batch-1', file_urls: ['https://upload.example/paper'] },
        }),
        { ok: true, status: 200 },
        jsonResponse({
            code: 0,
            data: {
                extract_result: [{
                    data_id: 'zotero-42',
                    state: 'failed',
                    err_msg: 'page limit exceeded',
                }],
            },
        }),
    ];
    const client = new MinerUClient({
        fetch: async () => responses.shift(),
        sleep: async () => {},
        extractMarkdownFromZip: () => '',
    });

    await assert.rejects(
        () => client.parse({
            apiKey: 'secret-token',
            fileName: 'paper.pdf',
            fileData: new Uint8Array([1]),
            dataID: 'zotero-42',
        }),
        error => error.code === 'MINERU_TASK_FAILED'
            && /page limit exceeded/.test(error.message)
    );
});

test('classifies a missing remote batch as a terminal task failure', async () => {
    const client = new MinerUClient({
        fetch: async () => jsonResponse({ code: 0 }, 404),
        maxRetryAttempts: 1,
    });

    await assert.rejects(
        () => client.collect({
            apiKey: 'secret-token',
            task: {
                batchID: 'batch-missing',
                dataID: 'mktero-task-missing',
            },
        }),
        error => error.code === 'MINERU_TASK_NOT_FOUND'
    );
});

test('rejects an invalid MinerU API token with an actionable error', async () => {
    const client = new MinerUClient({
        fetch: async () => jsonResponse({ code: 'A0202', msg: 'Token error' }, 401),
        sleep: async () => {},
        extractMarkdownFromZip: () => '',
    });

    await assert.rejects(
        () => client.parse({
            apiKey: 'bad-token',
            fileName: 'paper.pdf',
            fileData: new Uint8Array([1]),
            dataID: 'zotero-42',
        }),
        /API Token is invalid/
    );
});

test('asks users to update the API key after a MinerU HTTP 401', async () => {
    const client = new MinerUClient({
        fetch: async () => jsonResponse({ msg: 'authentication required' }, 401),
    });

    await assert.rejects(
        () => client.submit({
            apiKey: 'expired-token',
            fileName: 'paper.pdf',
            fileData: new Uint8Array([1]),
            dataID: 'zotero-42',
        }),
        error => {
            assert.equal(error.code, 'MINERU_API_KEY_INVALID');
            assert.equal(error.status, 401);
            for (const [locale, message] of [
                ['zh-CN', 'API Key 无效或已过期，请在“设置 -> Mktero”中更新。'],
                ['en-US', 'The API key is invalid or expired. Update it in Settings -> Mktero.'],
            ]) {
                const localization = createLocalization({ zoteroLocale: locale });
                assert.equal(
                    localizeConversionError(error, localization.t.bind(localization)),
                    message
                );
            }
            return true;
        }
    );
});

test('recognizes expired MinerU tokens without relying on the HTTP status or business code', async t => {
    const cases = [
        ['unknown business code', { code: -10001, msg: 'user token expired' }, 200],
        ['missing business code', { msg: 'user token expired' }, 403],
        ['message field', { code: 'AUTH_EXPIRED', message: 'User TOKEN EXPIRED' }, 200],
        ['whitespace in message', { code: 'AUTH_EXPIRED', msg: 'user token   expired' }, 200],
    ];
    for (const [name, payload, status] of cases) {
        await t.test(name, async () => {
            const client = new MinerUClient({
                fetch: async () => jsonResponse(payload, status),
                sleep: async () => assert.fail('Expired API keys must not be retried'),
            });

            await assert.rejects(
                () => client.collect({
                    apiKey: 'expired-token',
                    task: { batchID: 'batch-1', dataID: 'zotero-42' },
                }),
                error => error.code === 'MINERU_API_KEY_INVALID'
                    && error.status === status
            );
        });
    }
});

test('recognizes MinerU HTTP 401 responses even without a JSON error body', async t => {
    for (const [name, response] of [
        ['reported expiration', jsonResponse({ msg: 'user token expired' }, 401)],
        ['HTML body', new Response('<html>Unauthorized</html>', { status: 401 })],
        ['empty body', new Response(null, { status: 401 })],
    ]) {
        await t.test(name, async () => {
            const client = new MinerUClient({ fetch: async () => response });
            await assert.rejects(
                () => client.submit({
                    apiKey: 'expired-token',
                    fileName: 'paper.pdf',
                    fileData: new Uint8Array([1]),
                }),
                error => error.code === 'MINERU_API_KEY_INVALID'
                    && error.status === 401
            );
        });
    }
});

test('preserves MinerU authentication business codes in HTTP 200 responses', async t => {
    for (const code of ['A0202', 'A0211']) {
        await t.test(code, async () => {
            const client = new MinerUClient({
                fetch: async () => jsonResponse({ code, msg: 'Authentication failed' }),
            });
            await assert.rejects(
                () => client.submit({
                    apiKey: 'expired-token',
                    fileName: 'paper.pdf',
                    fileData: new Uint8Array([1]),
                }),
                error => error.code === 'MINERU_API_KEY_INVALID'
                    && error.status === 200
            );
        });
    }
});

test('keeps unrelated MinerU errors separate from API key failures', async t => {
    for (const [name, payload, status, code] of [
        ['permission denied', { msg: 'Forbidden' }, 403, 'MINERU_HTTP_ERROR'],
        ['server failure', { msg: 'Service unavailable' }, 503, 'MINERU_HTTP_ERROR'],
        ['expired task', { code: 'TASK_EXPIRED', msg: 'Task expired' }, 200, 'MINERU_API_ERROR'],
        ['unexpired token', { msg: 'Token not expired' }, 403, 'MINERU_HTTP_ERROR'],
    ]) {
        await t.test(name, async () => {
            const client = new MinerUClient({
                fetch: async () => jsonResponse(payload, status),
            });
            await assert.rejects(
                () => client.submit({
                    apiKey: 'valid-token',
                    fileName: 'paper.pdf',
                    fileData: new Uint8Array([1]),
                }),
                error => error.code === code
            );
        });
    }
});

test('does not classify upload or result URL rejections as expired MinerU API keys', async t => {
    await t.test('upload URL', async () => {
        const responses = [
            jsonResponse({
                code: 0,
                data: { batch_id: 'batch-1', file_urls: ['https://upload.example/paper'] },
            }),
            { ok: false, status: 401 },
        ];
        const client = new MinerUClient({ fetch: async () => responses.shift() });
        await assert.rejects(
            () => client.submit({
                apiKey: 'valid-token',
                fileName: 'paper.pdf',
                fileData: new Uint8Array([1]),
            }),
            error => error.code === 'MINERU_HTTP_ERROR' && error.status === 401
        );
    });

    await t.test('result URL', async () => {
        const responses = [
            jsonResponse({
                code: 0,
                data: {
                    extract_result: [{
                        data_id: 'zotero-42',
                        state: 'done',
                        full_zip_url: 'https://download.example/result.zip',
                    }],
                },
            }),
            { ok: false, status: 401 },
        ];
        const client = new MinerUClient({
            fetch: async () => responses.shift(),
            sleep: async () => assert.fail('HTTP 401 must not be retried'),
        });
        await assert.rejects(
            () => client.collect({
                apiKey: 'valid-token',
                task: { batchID: 'batch-1', dataID: 'zotero-42' },
            }),
            error => error.code === 'MINERU_HTTP_ERROR' && error.status === 401
        );
    });
});

test('retries transient polling failures without creating a second task', async () => {
    const requests = [];
    const sleeps = [];
    const responses = [
        jsonResponse({
            code: 0,
            data: { batch_id: 'batch-1', file_urls: ['https://upload.example/paper'] },
        }),
        { ok: true, status: 200 },
        jsonResponse(
            { code: 500, msg: 'try later' },
            503,
            { get: name => name === 'Retry-After' ? '0' : null }
        ),
        jsonResponse({
            code: 0,
            data: {
                extract_result: [{
                    data_id: 'zotero-42',
                    state: 'done',
                    full_zip_url: 'https://download.example/result.zip',
                }],
            },
        }),
        {
            ok: true,
            status: 200,
            arrayBuffer: async () => new Uint8Array([1]).buffer,
        },
    ];
    const client = new MinerUClient({
        fetch: async (url, options = {}) => {
            requests.push({ url, options });
            return responses.shift();
        },
        sleep: async milliseconds => sleeps.push(milliseconds),
        extractMarkdownFromZip: () => '# Complete',
    });

    const result = await client.parse({
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        dataID: 'zotero-42',
    });

    assert.equal(result.markdown, '# Complete');
    assert.deepEqual(sleeps, [0]);
    assert.equal(
        requests.filter(request => request.url.endsWith('/file-urls/batch')).length,
        1
    );
    assert.equal(
        requests.filter(request => request.url.includes('/extract-results/batch/')).length,
        2
    );
});

test('retries MinerU application-level temporary errors while polling', async () => {
    const responses = [
        jsonResponse({
            code: 0,
            data: { batch_id: 'batch-1', file_urls: ['https://upload.example/paper'] },
        }),
        { ok: true, status: 200 },
        jsonResponse({ code: -10001, msg: 'please try again later' }),
        jsonResponse({
            code: 0,
            data: {
                extract_result: [{
                    data_id: 'zotero-42',
                    state: 'done',
                    full_zip_url: 'https://download.example/result.zip',
                }],
            },
        }),
        {
            ok: true,
            status: 200,
            arrayBuffer: async () => new Uint8Array([1]).buffer,
        },
    ];
    const sleeps = [];
    const client = new MinerUClient({
        fetch: async () => responses.shift(),
        sleep: async milliseconds => sleeps.push(milliseconds),
        retryBaseDelayMs: 7,
        extractMarkdownFromZip: () => '# Complete',
    });

    await client.parse({
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        dataID: 'zotero-42',
    });

    assert.deepEqual(sleeps, [7]);
});

test('cancels an active MinerU request through the operation signal', async () => {
    const controller = new AbortController();
    const client = new MinerUClient({
        fetch: async (_url, options) => new Promise((_, reject) => {
            options.signal.addEventListener('abort', () => {
                reject(options.signal.reason);
            }, { once: true });
        }),
        extractMarkdownFromZip: () => '',
    });
    const conversion = client.parse({
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        dataID: 'zotero-42',
        signal: controller.signal,
    });

    controller.abort();

    await assert.rejects(conversion, error => error.name === 'AbortError');
});

test('times out a stalled MinerU request', async () => {
    const client = new MinerUClient({
        fetch: async (_url, options) => new Promise((_, reject) => {
            options.signal.addEventListener('abort', () => {
                reject(options.signal.reason);
            }, { once: true });
        }),
        requestTimeoutMs: 5,
        extractMarkdownFromZip: () => '',
    });

    await assert.rejects(
        () => client.parse({
            apiKey: 'secret-token',
            fileName: 'paper.pdf',
            fileData: new Uint8Array([1]),
            dataID: 'zotero-42',
        }),
        error => error.code === 'MINERU_REQUEST_TIMEOUT'
    );
});

test('rejects a result archive larger than the configured limit', async () => {
    const responses = [
        jsonResponse({
            code: 0,
            data: { batch_id: 'batch-1', file_urls: ['https://upload.example/paper'] },
        }),
        { ok: true, status: 200 },
        jsonResponse({
            code: 0,
            data: {
                extract_result: [{
                    data_id: 'zotero-42',
                    state: 'done',
                    full_zip_url: 'https://download.example/result.zip',
                }],
            },
        }),
        {
            ok: true,
            status: 200,
            headers: { get: name => name === 'Content-Length' ? '3' : null },
            arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        },
    ];
    const client = new MinerUClient({
        fetch: async () => responses.shift(),
        sleep: async () => {},
        maxArchiveBytes: 2,
        extractMarkdownFromZip: () => assert.fail('oversized archive must not be extracted'),
    });

    await assert.rejects(
        () => client.parse({
            apiKey: 'secret-token',
            fileName: 'paper.pdf',
            fileData: new Uint8Array([1]),
            dataID: 'zotero-42',
        }),
        error => error.code === 'MINERU_ARCHIVE_TOO_LARGE'
    );
});

test('uses an injected AbortController when the calling sandbox has none', async t => {
    const NativeAbortController = globalThis.AbortController;
    delete globalThis.AbortController;
    t.after(() => { globalThis.AbortController = NativeAbortController; });
    let controllerCalls = 0;
    const client = new MinerUClient({
        fetch: async () => jsonResponse({ code: 'A0202', msg: 'Token error' }, 401),
        createAbortController: () => {
            controllerCalls++;
            return new NativeAbortController();
        },
        extractMarkdownFromZip: () => '',
    });

    await assert.rejects(
        () => client.parse({
            apiKey: 'bad-token',
            fileName: 'paper.pdf',
            fileData: new Uint8Array([1]),
            dataID: 'zotero-42',
        }),
        /API Token is invalid/
    );
    assert.equal(controllerCalls, 1);
});

test('requests the vlm model by default and never reads a preference', async () => {
    const bodies = [];
    const client = new MinerUClient({
        fetch: async (url, options = {}) => {
            if (url.endsWith('/file-urls/batch')) {
                bodies.push(JSON.parse(options.body));
                return jsonResponse({
                    code: 0,
                    data: { batch_id: 'batch-1', file_urls: ['https://upload.example/paper'] },
                });
            }
            return { ok: true, status: 200 };
        },
    });

    const task = await client.submit({
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        dataID: 'zotero-42',
    });

    assert.deepEqual(bodies[0], {
        files: [{ name: 'paper.pdf', data_id: 'zotero-42', is_ocr: true }],
        model_version: 'vlm',
        enable_formula: true,
        enable_table: true,
    });
    assert.equal(task.modelVersion, 'vlm');
});

test('submits the pipeline model for one operation without changing the vlm request', async () => {
    const bodies = [];
    const client = new MinerUClient({
        fetch: async (url, options = {}) => {
            if (url.endsWith('/file-urls/batch')) {
                bodies.push(JSON.parse(options.body));
                return jsonResponse({
                    code: 0,
                    data: {
                        batch_id: `batch-${bodies.length}`,
                        file_urls: ['https://upload.example/paper'],
                    },
                });
            }
            return { ok: true, status: 200 };
        },
    });
    const base = {
        apiKey: 'secret-token',
        fileName: 'paper.pdf',
        fileData: new Uint8Array([1]),
        dataID: 'zotero-42',
    };

    const pipeline = await client.submit({ ...base, modelVersion: 'pipeline' });
    const vlm = await client.submit(base);

    assert.equal(pipeline.modelVersion, 'pipeline');
    assert.equal(vlm.modelVersion, 'vlm');
    assert.deepEqual(bodies.map(body => body.model_version), ['pipeline', 'vlm']);
    assert.deepEqual(bodies[1], {
        files: [{ name: 'paper.pdf', data_id: 'zotero-42', is_ocr: true }],
        model_version: 'vlm',
        enable_formula: true,
        enable_table: true,
    });
    assert.deepEqual(bodies[0], {
        files: [{ name: 'paper.pdf', data_id: 'zotero-42', is_ocr: true }],
        model_version: 'pipeline',
        enable_formula: true,
        enable_table: true,
    });
});

test('rejects an unknown MinerU model before uploading the PDF', async () => {
    let requested = false;
    const client = new MinerUClient({
        fetch: async () => {
            requested = true;
            return jsonResponse({ code: 0 });
        },
    });

    await assert.rejects(
        () => client.submit({
            apiKey: 'secret-token',
            fileName: 'paper.pdf',
            fileData: new Uint8Array([1]),
            dataID: 'zotero-42',
            modelVersion: 'mineru-html',
        }),
        error => error.code === 'MINERU_UNKNOWN_MODEL'
    );
    assert.equal(requested, false);
});

test('language at batch level and OCR at file level', async () => {
    let body;
    const client = new MinerUClient({ fetch: async (url, init) => {
        if (init.method === 'PUT') return { ok: true, status: 200 };
        assert.ok(url.endsWith('/file-urls/batch'));
        body = JSON.parse(init.body);
        return jsonResponse({ code: 0, data: {
            batch_id: 'batch-1', file_urls: ['https://upload.example/paper'],
        } });
    } });
    for (const modelVersion of ['vlm', 'pipeline']) {
        for (const language of MINERU_LANGUAGES) {
            for (const isOCR of [true, false]) {
                await client.submit({
                    apiKey: 'fixture', fileData: Uint8Array.of(1), fileName: 'paper.pdf', dataID: 'abc',
                    parseOptions: { endpoint: 'cloud', modelVersion, isOCR, language },
                });
                assert.deepEqual(body, {
                    files: [{ name: 'paper.pdf', data_id: 'abc', is_ocr: isOCR }],
                    model_version: modelVersion, enable_formula: true, enable_table: true,
                    ...(language === 'ch' ? {} : { language }),
                });
            }
        }
    }
});
