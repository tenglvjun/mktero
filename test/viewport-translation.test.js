import test from 'node:test';
import assert from 'node:assert/strict';
import { createViewportTranslation } from '../src/ui/viewport-translation.js';

test('charges only after a stable reading position and stops in the background', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let position = 'A';
    const calls = [];
    const queue = createViewportTranslation({
        read: () => position, run: async value => { calls.push(value); }, onError: assert.fail,
        setTimer: setTimeout, clearTimer: clearTimeout,
    });
    queue.setActive(true);
    queue.moved();
    t.mock.timers.tick(1000);
    assert.deepEqual(calls, []);
    queue.setEnabled(true);
    t.mock.timers.tick(599);
    position = 'B';
    queue.moved();
    t.mock.timers.tick(599);
    assert.deepEqual(calls, []);
    t.mock.timers.tick(1);
    await Promise.resolve();
    assert.deepEqual(calls, ['B']);
    queue.moved();
    queue.setActive(false);
    t.mock.timers.tick(1000);
    queue.setActive(true);
    queue.dispose();
    t.mock.timers.tick(1000);
    assert.deepEqual(calls, ['B']);
});

test('retains just the latest position while one viewport is in flight', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let release;
    const blocked = new Promise(resolve => { release = resolve; });
    const calls = [];
    let position = 'A';
    const queue = createViewportTranslation({ read: () => position,
        run: value => { calls.push(value); return blocked; }, onError: assert.fail,
        setTimer: setTimeout, clearTimer: clearTimeout });
    queue.setActive(true);
    queue.setEnabled(true);
    t.mock.timers.tick(600);
    for (const next of ['B', 'C']) {
        position = next;
        queue.moved();
        t.mock.timers.tick(600);
    }
    assert.deepEqual(calls, ['A']);
    release();
    await Promise.resolve();
    t.mock.timers.tick(600);
    assert.deepEqual(calls, ['A', 'C']);
    queue.dispose();
});
