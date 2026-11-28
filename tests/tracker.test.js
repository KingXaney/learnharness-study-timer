import assert from 'node:assert/strict';
import test from 'node:test';
import { SECOND } from '../src/core/time.js';
import { PING_EVERY_MS, createTracker } from '../src/frontend/tracker.js';

const T0 = Date.UTC(2026, 10, 27, 14, 0, 0);

/** A window, a document and a client, each reduced to what the tracker uses. */
function setup(t, { phase = 'idle', counting = false } = {}) {
	const win = new EventTarget(), doc = new EventTarget();
	const page = { win, doc, clock: T0, focused: true, visibility: 'visible', sent: [], noted: [], settle: [] };
	doc.hasFocus = () => page.focused;
	Object.defineProperty(doc, 'visibilityState', { get: () => page.visibility });
	const send = (operation, last) => {
		page.sent.push({ operation, last });
		// A sent ping opens a stretch, as the backend would report it.
		if (operation === 'activity' && page.client.view) page.client.view = { ...page.client.view, phase: 'studying', counting: true };
		if (operation === 'stop' && page.client.view) page.client.view = { ...page.client.view, phase: 'idle', counting: false };
		return new Promise((resolve, reject) => page.settle.push({ resolve, reject }));
	};
	page.client = {
		view: phase === null ? null : { phase, counting },
		noteInput: ms => page.noted.push(ms),
		activity: last => send('activity', last),
		stop: last => send('stop', last),
	};
	page.tracker = createTracker({ win, doc, client: page.client, now: () => page.clock });
	t.after(() => page.tracker.dispose());
	page.input = (type = 'keydown') => win.dispatchEvent(new Event(type));
	page.advance = ms => { page.clock += ms; };
	/** Let every sent call finish. */
	page.finish = async () => { for (const call of page.settle.splice(0)) call.resolve(); await new Promise(resolve => setImmediate(resolve)); };
	return page;
}

test('the first input is reported at once, with the time of the input', async t => {
	const page = setup(t);
	page.advance(3 * SECOND);
	page.input();
	assert.deepEqual(page.sent, [{ operation: 'activity', last: T0 + 3 * SECOND }]);
	assert.deepEqual(page.noted, [T0 + 3 * SECOND]);
});

test('every kind of input counts', async t => {
	for (const type of ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart', 'touchmove']) {
		const page = setup(t);
		page.input(type);
		assert.equal(page.sent.length, 1, type);
	}
});

test('content that scrolls by itself is not input', async t => {
	const page = setup(t);
	page.input('scroll');
	assert.deepEqual(page.sent, []);
	assert.deepEqual(page.noted, []);
});

test('while one report is on its way, more input sends nothing more', async t => {
	const page = setup(t);
	page.input();
	page.advance(200);
	page.input('pointermove');
	page.input('pointermove');
	assert.equal(page.sent.length, 1);
	assert.equal(page.noted.length, 3, 'every input is still noted for the display');
});

test('after that, input is reported at most once per interval', async t => {
	const page = setup(t);
	page.input();
	await page.finish();
	for (let second = 1; second < 15; second++) { page.advance(SECOND); page.input('pointermove'); page.tracker.tick(); }
	assert.equal(page.sent.length, 1, 'nothing more inside the interval');

	page.advance(SECOND);
	page.tracker.tick();
	assert.deepEqual(page.sent.at(-1), { operation: 'activity', last: T0 + 14 * SECOND });
	assert.equal(page.sent.length, 2);
	assert.equal(PING_EVERY_MS, 15 * SECOND);
});

test('with no new input there is nothing to report', async t => {
	const page = setup(t);
	page.input();
	await page.finish();
	for (let second = 0; second < 60; second++) { page.advance(SECOND); page.tracker.tick(); }
	assert.equal(page.sent.length, 1);
});

test('input over a window that is not in focus is ignored', async t => {
	const page = setup(t);
	page.focused = false;
	page.input('pointermove');
	page.focused = true;
	page.visibility = 'hidden';
	page.input('keydown');
	assert.deepEqual(page.sent, []);
	assert.deepEqual(page.noted, []);
});

test('losing focus stops the stretch, passing on input not yet reported', async t => {
	const page = setup(t);
	page.input();
	await page.finish();
	page.advance(4 * SECOND);
	page.input('pointermove');
	page.advance(2 * SECOND);
	page.focused = false;
	page.win.dispatchEvent(new Event('blur'));
	assert.deepEqual(page.sent.at(-1), { operation: 'stop', last: T0 + 4 * SECOND });

	page.win.dispatchEvent(new Event('blur'));
	page.doc.dispatchEvent(new Event('visibilitychange'));
	assert.equal(page.sent.length, 2, 'stop is sent once');
});

test('losing focus with everything reported sends a plain stop', async t => {
	const page = setup(t);
	page.input();
	await page.finish();
	page.focused = false;
	page.win.dispatchEvent(new Event('blur'));
	assert.deepEqual(page.sent.at(-1), { operation: 'stop', last: null });
});

test('a hidden window stops the stretch too, and so does leaving the page', async t => {
	for (const leave of [page => { page.visibility = 'hidden'; page.doc.dispatchEvent(new Event('visibilitychange')); },
		page => { page.focused = false; page.win.dispatchEvent(new Event('pagehide')); }]) {
		const page = setup(t);
		page.input();
		await page.finish();
		leave(page);
		assert.equal(page.sent.at(-1).operation, 'stop');
	}
});

test('focus moving inside the window is not losing focus', async t => {
	const page = setup(t);
	page.input();
	await page.finish();
	page.win.dispatchEvent(new Event('blur')); // for example into an embedded frame: the document still has focus
	assert.equal(page.sent.length, 1);
});

test('a window that never reported anything has nothing to stop', async t => {
	const page = setup(t);
	page.focused = false;
	page.win.dispatchEvent(new Event('blur'));
	assert.deepEqual(page.sent, []);
});

test('after coming back, the next input is reported at once again', async t => {
	const page = setup(t);
	page.input();
	await page.finish();
	page.focused = false;
	page.win.dispatchEvent(new Event('blur'));
	await page.finish();
	page.focused = true;
	page.advance(SECOND);
	page.input();
	assert.deepEqual(page.sent.map(call => call.operation), ['activity', 'stop', 'activity']);
});

test('while paused or on a break input is noted but not reported', async t => {
	for (const phase of ['paused', 'onBreak', 'breakOver']) {
		const page = setup(t, { phase });
		page.input();
		page.advance(20 * SECOND);
		page.input();
		page.tracker.tick();
		assert.deepEqual(page.sent, [], phase);
		assert.equal(page.noted.length, 2, phase);
	}
});

test('before the first snapshot nothing is reported', async t => {
	const page = setup(t, { phase: null });
	page.input();
	assert.deepEqual(page.sent, []);
	page.client.view = { phase: 'idle', counting: false };
	page.tracker.tick();
	assert.equal(page.sent.length, 1, 'the input seen meanwhile is reported once the page is ready');
});

test('a stretch that went idle is reopened by the next input at once', async t => {
	const page = setup(t);
	page.input();
	await page.finish();
	page.client.view = { phase: 'idle', counting: false }; // the idle limit passed
	page.advance(SECOND);
	page.input();
	assert.equal(page.sent.length, 2);
});

test('a failed report is not fatal: the next input tries again', async t => {
	const page = setup(t);
	page.input();
	page.client.view = { phase: 'idle', counting: false };
	for (const call of page.settle.splice(0)) call.reject(new Error('Backend not reachable'));
	await new Promise(resolve => setImmediate(resolve));
	page.advance(SECOND);
	page.input();
	assert.equal(page.sent.length, 2);
});

test('after dispose the tracker listens to nothing', async t => {
	const page = setup(t);
	page.tracker.dispose();
	page.input();
	page.focused = false;
	page.win.dispatchEvent(new Event('blur'));
	page.tracker.tick();
	assert.deepEqual(page.sent, []);
});
