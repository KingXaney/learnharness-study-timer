import assert from 'node:assert/strict';
import test from 'node:test';
import { initialState, pause, recordActivity, snoozeBreak, startBreak, stopStretch } from '../src/core/engine.js';
import { DEFAULT_SETTINGS } from '../src/core/settings.js';
import { MINUTE, SECOND, toIso } from '../src/core/time.js';
import { DEFAULT_LABEL, deriveView, withLocalInput } from '../src/core/view.js';

const T0 = Date.UTC(2026, 10, 27, 14, 0, 0);
const at = (minutes, seconds = 0) => T0 + minutes * MINUTE + seconds * SECOND;
const settings = DEFAULT_SETTINGS;

/** Input once a minute from `from` to `to`, then whatever `then` does. */
function studied(from, to, start = initialState()) {
	let state = start;
	for (let minute = from; minute <= to; minute++) state = recordActivity(state, settings, at(minute), at(minute)).state;
	return state;
}

test('a fresh state is idle with a full interval ahead', () => {
	const view = deriveView(initialState(), settings, at(0));
	assert.equal(view.phase, 'idle');
	assert.equal(view.counting, false);
	assert.equal(view.sinceBreakMs, 0);
	assert.equal(view.untilBreakMs, 25 * MINUTE);
	assert.equal(view.label, 'Study 0m');
	assert.equal(view.liveStretch, null);
	assert.deepEqual(view.pendingLog, []);
});

test('while studying the clocks run and the label shows whole minutes', () => {
	const view = deriveView(studied(0, 24), settings, at(24, 13));
	assert.equal(view.phase, 'studying');
	assert.equal(view.counting, true);
	assert.equal(view.sinceBreakMs, 24 * MINUTE + 13 * SECOND);
	assert.equal(view.untilBreakMs, 47 * SECOND);
	assert.equal(view.label, 'Study 24m');
	assert.deepEqual(view.liveStretch, { start: at(0), end: at(24, 13) });
});

test('with the window out of focus the clock is frozen', () => {
	const stopped = stopStretch(studied(0, 24), settings, at(24, 13)).state;
	const view = deriveView(stopped, settings, at(26));
	assert.equal(view.phase, 'idle');
	assert.equal(view.counting, false);
	assert.equal(view.sinceBreakMs, 24 * MINUTE + 13 * SECOND);
	assert.equal(view.label, 'Study 24m');
});

test('the view applies the passing of time itself', () => {
	// Last input at 3:00; by 9:00 the stretch is over and the time away is a break.
	const view = deriveView(studied(0, 3), settings, at(9));
	assert.equal(view.phase, 'idle');
	assert.equal(view.sinceBreakMs, 0);
	assert.equal(view.liveStretch, null);
	assert.deepEqual(view.pendingLog, [{ t: 'study', start: toIso(at(0)), end: toIso(at(3)) }]);
});

test('paused says so', () => {
	const view = deriveView(pause(studied(0, 10), settings, at(10)).state, settings, at(11));
	assert.equal(view.phase, 'paused');
	assert.equal(view.label, 'Paused');
	assert.equal(view.counting, false);
});

test('a break is due at the interval', () => {
	const state = studied(0, 25);
	assert.equal(deriveView(state, settings, at(24, 59)).phase, 'studying');
	const view = deriveView(state, settings, at(25));
	assert.equal(view.phase, 'breakDue');
	assert.equal(view.label, 'Break due');
	assert.equal(view.untilBreakMs, 0);
	assert.equal(view.counting, true, 'study time still counts until the break is taken');
	assert.equal(view.nextBreakKind, 'short');
	assert.equal(view.nextBreakMs, 5 * MINUTE);
});

test('after a snooze the next reminder is counted from the snooze', () => {
	const snoozed = snoozeBreak(studied(0, 25), settings, at(25)).state;
	const view = deriveView(studied(26, 27, snoozed), settings, at(27));
	assert.equal(view.phase, 'studying');
	assert.equal(view.untilBreakMs, 3 * MINUTE);
});

test('with reminders off no break comes due and there is no countdown to one', () => {
	const view = deriveView(studied(0, 40), { ...settings, remindersEnabled: false }, at(40));
	assert.equal(view.phase, 'studying');
	assert.equal(view.untilBreakMs, null);
	assert.equal(view.label, 'Study 40m');
});

test('on a break the label counts the minutes left, rounded up', () => {
	const onBreak = startBreak(studied(0, 25), settings, at(25)).state;
	const early = deriveView(onBreak, settings, at(25, 28));
	assert.equal(early.phase, 'onBreak');
	assert.equal(early.breakRemainingMs, 4 * MINUTE + 32 * SECOND);
	assert.equal(early.breakKind, 'short');
	assert.equal(early.breakPlannedMs, 5 * MINUTE);
	assert.equal(early.label, 'Break 5m');
	assert.equal(early.counting, false);
	assert.equal(early.untilBreakMs, null);
	assert.equal(deriveView(onBreak, settings, at(29, 50)).label, 'Break 1m');
});

test('when the countdown is over the break waits to be dismissed', () => {
	const onBreak = startBreak(studied(0, 25), settings, at(25)).state;
	for (const now of [at(30), at(90)]) {
		const view = deriveView(onBreak, settings, now);
		assert.equal(view.phase, 'breakOver');
		assert.equal(view.breakRemainingMs, 0);
		assert.equal(view.label, 'Break over');
	}
});

test('phases are ranked: break, then break due, then paused', () => {
	const duePaused = pause(studied(0, 26), settings, at(26)).state;
	assert.equal(deriveView(duePaused, settings, at(26, 30)).phase, 'breakDue');
	const pausedOnBreak = startBreak(duePaused, settings, at(27)).state;
	assert.equal(deriveView(pausedOnBreak, settings, at(28)).phase, 'onBreak');
});

test('the view says which round this is and how long its break will be', () => {
	const view = deriveView({ ...initialState(), rounds: 3 }, settings, at(0));
	assert.equal(view.round, 4);
	assert.equal(view.roundsBeforeLong, 4);
	assert.equal(view.nextBreakKind, 'long');
	assert.equal(view.nextBreakMs, 15 * MINUTE);
});

test('input the page has seen but not yet reported keeps the stretch alive', () => {
	const state = studied(0, 3); // the backend last heard of input at 3:00
	assert.equal(deriveView(state, settings, at(8, 30)).phase, 'idle');
	const fresh = withLocalInput(state, at(8));
	assert.equal(deriveView(fresh, settings, at(8, 30)).phase, 'studying');
	assert.equal(state.stretch.last, toIso(at(3)), 'the snapshot itself is not changed');
	assert.equal(withLocalInput(state, at(1)), state, 'older input changes nothing');
	assert.equal(withLocalInput(initialState(), at(8)).stretch, null, 'no stretch is invented');
	assert.equal(withLocalInput(state, null), state);
});

test('the label used before any state is known', () => {
	assert.equal(DEFAULT_LABEL, 'Study Timer');
});

const SESSION = 'chat_mb2k1x9q_1a2b3c4d';
/** Input once a minute from `from` to `to`, seen in the place `session`. */
function studiedIn(session, from, to) {
	let state = initialState();
	for (let minute = from; minute <= to; minute++) state = recordActivity(state, settings, at(minute), at(minute), session).state;
	return state;
}

test('the running stretch is shown with the session it is counted in', () => {
	assert.deepEqual(deriveView(studiedIn(SESSION, 0, 3), settings, at(3, 30)).liveStretch, { start: at(0), end: at(3, 30), session: SESSION });
	assert.deepEqual(deriveView(studiedIn(null, 0, 1), settings, at(1)).liveStretch, { start: at(0), end: at(1), session: null });
	assert.deepEqual(Object.keys(deriveView(studied(0, 2), settings, at(2)).liveStretch), ['start', 'end'], 'not recorded: the shape is as before');
});

test('a stretch that has just gone idle is handed on with its session', () => {
	const view = deriveView(studiedIn(SESSION, 0, 2), settings, at(20));
	assert.equal(view.liveStretch, null);
	assert.deepEqual(view.pendingLog, [{ t: 'study', start: toIso(at(0)), end: toIso(at(2)), session: SESSION }]);
});

test('input this page has seen keeps the stretch in its session', () => {
	const kept = withLocalInput(studiedIn(SESSION, 0, 3), at(4));
	assert.deepEqual(kept.stretch, { start: toIso(at(0)), last: toIso(at(4)), session: SESSION });
});
