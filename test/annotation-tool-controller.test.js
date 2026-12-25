import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { EditorState } from '@codemirror/state';
import { createAnnotationToolController } from '../src/editor/annotation-tool-controller.js';

function setup(t, ranges = null) {
    const dom = new JSDOM('<div class="cm-content"><div class="cm-line">alpha beta gamma</div></div>',
        { pretendToBeVisual: true });
    const { document } = dom.window;
    const line = document.querySelector('.cm-line');
    const content = line.parentElement;
    const bounds = { top: 0, left: 0, width: 160, height: 24, bottom: 24, right: 160 };
    for (const element of [line, content]) element.getBoundingClientRect = () => bounds;
    document.elementFromPoint = (x, y) => x >= 0 && x < 160 && y >= 0 && y < 24 ? line : null;
    document.caretPositionFromPoint = x => ({ offsetNode: line.firstChild, offset: Math.round(x / 10) });
    const view = {
        dom: content, contentDOM: content, scrollDOM: content, root: document,
        state: EditorState.create({ doc: line.textContent }),
        posAtDOM: (node, offset) => offset,
        posAtCoords: ({ x }) => Math.round(x / 10),
        coordsForChar: pos => ({ ...bounds, left: pos * 10, right: pos * 10 + 10, width: 10 }),
        focus() {},
        dispatch(spec) { this.state = this.state.update(spec).state; },
    };
    const commits = [];
    const rejected = [];
    const controller = createAnnotationToolController({
        view, getTool: () => 'underline',
        getSourceRanges: () => ranges,
        onStart() {},
        onCommit: result => commits.push(result),
        onInvalidRange: () => rejected.push(true),
    });
    t.after(() => {
        controller.destroy();
        dom.window.close();
    });
    function send(type, x, id = 1, pointerType = 'touch') {
        const event = new dom.window.PointerEvent(type, {
            bubbles: true, cancelable: true, composed: true, pointerType, pointerId: id,
            isPrimary: id === 1, clientX: x, clientY: 12, button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
        });
        line.dispatchEvent(event);
        return event;
    }
    return { view, line, controller, send, commits, rejected };
}

test('commits the final reverse range once, even with a compatibility mouseup', t => {
    const { send, line, controller, commits } = setup(t);
    send('pointerdown', 100);
    send('pointermove', 80);
    assert.equal(commits.length, 0);
    send('pointerup', 60);
    const mouseup = new line.ownerDocument.defaultView.MouseEvent('mouseup', {
        bubbles: true, clientX: 60, clientY: 12,
    });
    assert.ok(controller.consumes(mouseup));
    line.dispatchEvent(mouseup);
    send('pointerup', 60);
    assert.deepEqual(commits.map(({ tool, from, to }) => [tool, from, to]), [['underline', 6, 10]]);
});

for (const end of ['pointercancel', 'lostpointercapture', 'second-contact', 'blur', 'wheel', 'destroy']) {
    test('abandons the drag on ' + end, t => {
        const { send, line, controller, commits } = setup(t);
        send('pointerdown', 0);
        send('pointermove', 30);
        const win = line.ownerDocument.defaultView;
        if (end === 'second-contact') send('pointerdown', 70, 2);
        else if (end === 'blur' || end === 'wheel') win.dispatchEvent(new win.Event(end));
        else if (end === 'destroy') controller.destroy();
        else send(end, 30);
        send('pointerup', 50);
        assert.equal(commits.length, 0);
        assert.equal(controller.isActive(), false);
    });
}

test('cancels a continuous annotation if Zotero moves the reader during a drag', t => {
    const { view, send, controller, commits } = setup(t);
    send('pointerdown', 10);
    send('pointermove', 70);
    const previous = view.scrollDOM.getBoundingClientRect();
    view.scrollDOM.getBoundingClientRect = () => ({ ...previous, top: 34 });
    send('pointerup', 90);
    assert.equal(controller.isActive(), false);
    assert.deepEqual(commits, []);
    send('pointerdown', 10);
    send('pointerup', 90);
    assert.equal(commits.length, 1);
});

test('coalesces previews and clears only the cancelled reader selection', t => {
    const { view, send, commits } = setup(t);
    const other = setup(t);
    const frames = [];
    view.contentDOM.ownerDocument.defaultView.requestAnimationFrame = fn => frames.push(fn);
    send('pointerdown', 10);
    send('pointermove', 30);
    send('pointermove', 60);
    assert.equal(frames.length, 1);
    frames.shift()();
    assert.equal(view.state.selection.main.to, 6);
    other.send('pointerdown', 10);
    send('pointerup', 200);
    assert.ok(view.state.selection.main.empty);
    assert.equal(commits.length, 0);
    other.send('pointerup', 80);
    assert.equal(other.commits.length, 1);
    send('pointerdown', 10);
    send('pointermove', 80);
    frames.shift()();
    send('pointerup', 10);
    assert.equal(commits.length, 0);
});

test('suppresses the mouse events of a drag but preserves taps and keyboard clicks', t => {
    const { send, line } = setup(t);
    const mouse = (type, detail = 1) => line.dispatchEvent(new line.ownerDocument.defaultView.MouseEvent(type, {
        bubbles: true, cancelable: true, clientX: 80, clientY: 12, detail,
    }));
    send('pointerdown', 10);
    send('pointerup', 80);
    assert.equal(mouse('mousedown'), false);
    assert.equal(mouse('click'), false);
    assert.equal(mouse('click', 0), true);
    send('pointerdown', 80);
    send('pointerup', 80);
    assert.equal(mouse('click'), true);
});

test('rejects presses and releases in the empty space after a short line', t => {
    const { view, send, controller, commits } = setup(t);
    view.coordsForChar = () => ({ left: 0, right: 40, top: 0, bottom: 24, width: 40, height: 24 });
    assert.ok(send('pointerdown', 80).defaultPrevented);
    assert.equal(controller.isActive(), false);
    send('pointerdown', 10);
    send('pointerup', 80);
    assert.deepEqual(commits, []);
});

test('a wide contact retargeted from the margin to a line only scrolls, even when it moves into text', t => {
    const { view, line, send, commits } = setup(t);
    const win = line.ownerDocument.defaultView;
    const port = line.ownerDocument.createElement('div');
    port.getBoundingClientRect = () => ({ left: -24, right: 184, top: 0, bottom: 24, width: 208, height: 24 });
    view.scrollDOM = port;
    port.scrollTop = 100;
    for (const x of [-8, 168]) {
        const start = port.scrollTop;
        send('pointerdown', x);
        line.dispatchEvent(new win.PointerEvent('pointermove', {
            bubbles: true, pointerId: 1, pointerType: 'touch', clientX: 80, clientY: 2,
        }));
        line.dispatchEvent(new win.PointerEvent('pointerup', {
            bubbles: true, pointerId: 1, pointerType: 'touch', clientX: 80, clientY: 2, button: 0,
        }));
        assert.equal(port.scrollTop, start + 10);
        assert.ok(view.state.selection.main.empty);
        assert.equal(commits.length, 0);
    }
});

test('a translated line crossed between frames cancels the entire gesture', t => {
    const { line, send, commits, rejected } = setup(t, [{ from: 0, to: 5 }]);
    send('pointerdown', 10);
    line.classList.add('cm-mktero-translation-line');
    send('pointermove', 90);
    line.classList.remove('cm-mktero-translation-line');
    send('pointermove', 40);
    send('pointerup', 40);
    assert.equal(commits.length, 0);
    assert.equal(rejected.length, 1);
});

test('destroys an unloading reader without dispatching or leaving listeners', t => {
    const { view, send, controller } = setup(t);
    const win = view.contentDOM.ownerDocument.defaultView;
    let paint;
    win.requestAnimationFrame = fn => { paint = fn; return 1; };
    send('pointerdown', 10);
    send('pointermove', 50);
    paint();
    send('pointermove', 70);
    win.cancelAnimationFrame = () => { throw new Error('window unloaded'); };
    view.dispatch = () => assert.fail('dispatched to a destroyed editor');
    controller.destroy();
    paint();
    send('pointerdown', 10);
    assert.equal(controller.isActive(), false);
});

test('rejects a range crossing the translation between two originals', t => {
    const { send, commits, rejected } = setup(t, [{ from: 0, to: 5 }, { from: 11, to: 16 }]);
    send('pointerdown', 10);
    send('pointermove', 40);
    send('pointerup', 130);
    assert.equal(commits.length, 0);
    assert.equal(rejected.length, 1);
});

for (const kind of ['mouse', 'touch', 'pen']) {
    test('ignores taps and accepts two independent ' + kind + ' drags', t => {
        const { send, commits } = setup(t);
        for (const x of [0, 1, 50, 100]) {
            send('pointerdown', 0, 1, kind);
            send('pointermove', x, 1, kind);
            send('pointerup', x, 1, kind);
        }
        assert.deepEqual(commits.map(event => event.to), [5, 10]);
    });
}
