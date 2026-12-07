import assert from 'node:assert/strict';
import test from 'node:test';
import { SECOND } from '../src/core/time.js';
import { PING_EVERY_MS, createTracker } from '../src/frontend/tracker.js';

const T0 = Date.UTC(2026, 10, 27, 14, 0, 0);

/** A window, a document and a client, each reduced to what the tracker uses. */
function setup(t, { phase = 'idle', counting = false, timePerSession = true } = {}) {
	const win = new EventTarget(), doc = new EventTarget();
	const page = {
		win, doc, clock: T0, focused: true, visibility: 'visible', sent: [], noted: [], settle: [],
		/** Where this window is (a session id, or null), and where it was at each sent call. */
		place: null, places: [],
		/** The backend treats reports as old: an open stretch stays in the session it has. */
		old: false,
	};
	doc.hasFocus = () => page.focused;
	Object.defineProperty(doc, 'visibilityState', { get: () => page.visibility });
	/** The latest snapshot, reduced to the setting and the open stretch. */
	const snapshotOf = stretch => ({ settings: { timePerSession }, state: { stretch } });
	page.snapshotOf = snapshotOf;
	const send = (operation, last) => {
		page.sent.push({ operation, last });
		page.places.push(page.place);
		// A sent ping opens a stretch, as the backend would report it, in the place it came from.
		if (operation === 'activity' && page.client.view) {
			page.client.view = { ...page.client.view, phase: 'studying', counting: true };
			if (!page.old || !page.client.snapshot?.state.stretch) page.client.snapshot = snapshotOf(timePerSession ? { session: page.place } : {});
		}
		if (operation === 'stop' && page.client.view) {
			page.client.view = { ...page.client.view, phase: 'idle', counting: false };
			page.client.snapshot = snapshotOf(null);
		}
		return new Promise((resolve, reject) => page.settle.push({ resolve, reject }));
	};
	page.client = {
		view: phase === null ? null : { phase, counting },
		snapshot: phase === null ? null : snapshotOf(counting ? (timePerSession ? { session: null } : {}) : null),
		place: () => page.place,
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

// ─── A move to another session or page ───────────────────────────────────────

const A = 'chat_mb2k1x9q_1a2b3c4d', B = 'chat_mb2k2z00_9f8e7d6c';
/** A window in `session` that is counting there and has reported everything. */
async function studyingIn(t, session, options) {
	const page = setup(t, options);
	page.place = session;
	page.input();
	await page.finish();
	return page;
}
/** A second of nothing, then the tick that comes once a second. */
const second = async page => { page.advance(SECOND); page.tracker.tick(); await page.finish(); };

test('a move while time is counted is reported on the next tick, with the last input', async t => {
	const page = await studyingIn(t, A);
	page.advance(4 * SECOND);
	page.input('pointerdown'); // the click on another session: inside the interval, so not reported yet
	assert.equal(page.sent.length, 1);
	page.place = B; // the address has changed
	page.advance(600);
	page.tracker.tick();
	assert.deepEqual(page.sent.at(-1), { operation: 'activity', last: T0 + 4 * SECOND });
	assert.equal(page.places.at(-1), B);
	assert.equal(page.sent.length, 2, 'not after the 15 seconds of the interval, but now');
});

test('a move is reported also when its input was reported already', async t => {
	const page = await studyingIn(t, A);
	page.place = B;
	await second(page);
	assert.deepEqual(page.sent, [{ operation: 'activity', last: T0 }, { operation: 'activity', last: T0 }]);
	assert.deepEqual(page.places, [A, B]);
});

test('input that comes with the move reports it without waiting for the tick', async t => {
	const page = await studyingIn(t, A);
	page.place = B;
	page.advance(300);
	page.input('pointermove');
	assert.deepEqual(page.sent.at(-1), { operation: 'activity', last: T0 + 300 });
	assert.equal(page.places.at(-1), B);
});

test('once the stretch is in the place of the window the interval applies again', async t => {
	const page = await studyingIn(t, A);
	page.place = B;
	await second(page);
	assert.equal(page.sent.length, 2);
	for (let count = 0; count < 10; count++) { page.advance(SECOND); page.input('pointermove'); page.tracker.tick(); }
	assert.equal(page.sent.length, 2);
});

test('the report of a move is not repeated while neither the place nor the input changes', async t => {
	const page = await studyingIn(t, A);
	page.old = true; // the backend has newer input from elsewhere: the stretch stays in A
	page.place = B;
	for (let count = 0; count < 10; count++) await second(page);
	assert.equal(page.sent.length, 2, 'one report for the move, not one a second');
	assert.equal(page.client.snapshot.state.stretch.session, A);
});

test('new input after a move that was treated as old is reported at once', async t => {
	const page = await studyingIn(t, A);
	page.old = true;
	page.place = B;
	await second(page);
	page.old = false;
	page.advance(2 * SECOND);
	page.input(); // well inside the interval
	assert.deepEqual(page.sent.at(-1), { operation: 'activity', last: T0 + 3 * SECOND });
	assert.equal(page.sent.length, 3);
	assert.equal(page.client.snapshot.state.stretch.session, B);
});

test('a second move is reported like the first', async t => {
	const page = await studyingIn(t, A);
	page.place = B;
	await second(page);
	page.place = null; // on to the home page
	await second(page);
	page.place = A; // and back
	await second(page);
	assert.deepEqual(page.places, [A, B, null, A]);
});

test('a move waits for a report that is on its way', async t => {
	const page = setup(t);
	page.place = A;
	page.input(); // this report has not come back yet
	page.place = B;
	page.advance(SECOND);
	page.tracker.tick();
	assert.equal(page.sent.length, 1);
	await page.finish();
	page.tracker.tick();
	assert.deepEqual(page.places, [A, B]);
});

test('a move sends nothing while nothing is counted: it never starts counting', async t => {
	const idle = await studyingIn(t, A);
	idle.client.view = { phase: 'idle', counting: false }; // the idle limit passed
	idle.place = B;
	for (let count = 0; count < 5; count++) await second(idle);
	assert.equal(idle.sent.length, 1, 'idle');

	for (const phase of ['paused', 'onBreak', 'breakOver']) {
		const page = await studyingIn(t, A);
		page.client.view = { phase, counting: false };
		page.client.snapshot = page.snapshotOf(null);
		page.place = B;
		for (let count = 0; count < 5; count++) await second(page);
		assert.equal(page.sent.length, 1, phase);
	}
});

test('a window that has seen no input has no move to report', async t => {
	const page = setup(t, { phase: 'studying', counting: true }); // another window is counting
	page.client.snapshot = page.snapshotOf({ session: A });
	page.place = B;
	for (let count = 0; count < 5; count++) await second(page);
	assert.deepEqual(page.sent, []);
});

test('a move in a window that is not in focus is not reported', async t => {
	const page = await studyingIn(t, A);
	page.place = B;
	page.focused = false;
	await second(page);
	page.focused = true;
	page.visibility = 'hidden';
	await second(page);
	assert.equal(page.sent.length, 1);
});

test('with the setting off a move is nothing to report', async t => {
	const page = await studyingIn(t, A, { timePerSession: false });
	page.place = B;
	for (let count = 0; count < 10; count++) await second(page);
	page.input('pointermove');
	assert.equal(page.sent.length, 1, 'input still waits for its interval');
});

test('a stretch without a session is moved to the place of this window by its next input', async t => {
	// For example a stretch that a window still running the 0.1.0 page code has opened.
	const page = await studyingIn(t, A);
	page.client.snapshot = page.snapshotOf({});
	await second(page);
	assert.equal(page.sent.length, 1, 'this window has nothing new to say yet');
	page.input('pointermove'); // inside the interval, and reported at once all the same
	assert.deepEqual(page.sent.at(-1), { operation: 'activity', last: T0 + SECOND });
	assert.deepEqual(page.places, [A, A]);
	assert.deepEqual(page.client.snapshot.state.stretch, { session: A });
});

test('leaving the window right after a move passes on the input with the new place', async t => {
	const page = await studyingIn(t, A);
	page.advance(2 * SECOND);
	page.input('pointerdown');
	page.place = B;
	page.focused = false;
	page.win.dispatchEvent(new Event('blur')); // before the tick has seen the move
	assert.deepEqual(page.sent.at(-1), { operation: 'stop', last: T0 + 2 * SECOND });
	assert.equal(page.places.at(-1), B);
});
