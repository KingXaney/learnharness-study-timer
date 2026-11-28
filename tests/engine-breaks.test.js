import assert from 'node:assert/strict';
import test from 'node:test';
import {
	endBreak, initialState, isBreakDue, nextBreakKind, recordActivity, recover, settle, sinceBreakMs,
	skipBreak, snoozeBreak, startBreak, stopStretch,
} from '../src/core/engine.js';
import { DEFAULT_SETTINGS } from '../src/core/settings.js';
import { MINUTE, SECOND, toIso } from '../src/core/time.js';

const T0 = Date.UTC(2026, 10, 27, 14, 0, 0);
const at = (minutes, seconds = 0) => T0 + minutes * MINUTE + seconds * SECOND;
const settings = DEFAULT_SETTINGS; // study 25, short 5, long 15, rounds 4, snooze 5, idle 5

function deepFreeze(value) {
	if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); }
	return value;
}
function runFrom(start, ...steps) {
	let state = deepFreeze(start);
	const log = [];
	for (const step of steps.flat()) {
		const result = step(state);
		state = deepFreeze(result.state);
		log.push(...result.log);
	}
	return { state, log };
}
const run = (...steps) => runFrom(initialState(), ...steps);
const activity = (now, last = now, using = settings) => state => recordActivity(state, using, now, last);
const stop = now => state => stopStretch(state, settings, now);
const settled = (now, using = settings) => state => settle(state, using, now);
/** Input once a minute from `from` to `to`, inclusive. */
const studying = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => activity(at(from + index)));

test('study time since the last break adds closed stretches to the open one', () => {
	// Two minutes away is shorter than a short break, so the clock carries on.
	const { state } = run(studying(0, 10), stop(at(10)), studying(12, 15));
	assert.equal(state.carriedMs, 10 * MINUTE);
	assert.equal(sinceBreakMs(state, at(15)), 13 * MINUTE);
	assert.equal(sinceBreakMs(state, at(15, 30)), 13 * MINUTE + 30 * SECOND);
});

test('study time since the last break is never negative', () => {
	const { state } = run(activity(at(10)));
	assert.equal(sinceBreakMs(state, at(4)), 0);
});

test('a break is due once the study interval is reached', () => {
	const { state } = run(studying(0, 24));
	assert.equal(isBreakDue(state, settings, at(24, 59)), false);
	assert.equal(isBreakDue(state, settings, at(25)), true);
});

test('no break comes due with reminders off, or during a break', () => {
	const { state } = run(studying(0, 26));
	assert.equal(isBreakDue(state, { ...settings, remindersEnabled: false }, at(26)), false);
	const onBreak = startBreak(state, settings, at(26)).state;
	assert.equal(isBreakDue(onBreak, settings, at(27)), false);
});

test('a changed study interval applies at once, mid-round', () => {
	const { state } = run(studying(0, 20));
	assert.equal(isBreakDue(state, settings, at(20)), false);
	assert.equal(isBreakDue(state, { ...settings, studyMinutes: 15 }, at(20)), true);
	assert.equal(isBreakDue(state, { ...settings, studyMinutes: 50 }, at(20)), false);
});

test('snooze reminds again after that much more study', () => {
	const { state } = run(studying(0, 25), state => snoozeBreak(state, settings, at(25)), studying(26, 29));
	assert.equal(state.snoozeUntilMs, 30 * MINUTE);
	assert.equal(isBreakDue(state, settings, at(29, 59)), false);
	assert.equal(isBreakDue(state, settings, at(30)), true);
});

test('skip logs the skip, closes the stretch and restarts the break clock', () => {
	const { state, log } = run(studying(0, 25), state => skipBreak(state, settings, at(25)));
	assert.deepEqual(log, [
		{ t: 'study', start: toIso(at(0)), end: toIso(at(25)) },
		{ t: 'skip', at: toIso(at(25)), kind: 'short' },
	]);
	assert.equal(state.stretch, null);
	assert.equal(state.carriedMs, 0);
	assert.equal(state.snoozeUntilMs, null);
	assert.equal(state.rounds, 1);
});

test('skip after a snooze clears the snooze', () => {
	const { state } = run(studying(0, 25), state => snoozeBreak(state, settings, at(25)), studying(26, 30), state => skipBreak(state, settings, at(30)));
	assert.equal(state.snoozeUntilMs, null);
	assert.equal(state.carriedMs, 0);
});

test('taking a break closes the stretch and starts a short countdown', () => {
	const { state, log } = run(studying(0, 25), state => startBreak(state, settings, at(25)), activity(at(26)), activity(at(27)));
	assert.deepEqual(log, [{ t: 'study', start: toIso(at(0)), end: toIso(at(25)) }]);
	assert.deepEqual(state.break, { start: toIso(at(25)), plannedMs: 5 * MINUTE, kind: 'short' });
	assert.equal(state.stretch, null, 'input is ignored during a break');
});

test('ending a break logs it, counts a round and restarts the break clock', () => {
	const { state, log } = run(studying(0, 25), state => startBreak(state, settings, at(25)), state => endBreak(state, settings, at(30, 2)));
	assert.deepEqual(log.at(-1), { t: 'break', start: toIso(at(25)), end: toIso(at(30, 2)), plannedMs: 5 * MINUTE, kind: 'short' });
	assert.equal(state.break, null);
	assert.equal(state.rounds, 1);
	assert.equal(state.carriedMs, 0);
	assert.equal(state.snoozeUntilMs, null);
});

test('a break can be ended early and still counts as taken', () => {
	const { state, log } = run(studying(0, 25), state => startBreak(state, settings, at(25)), state => endBreak(state, settings, at(25, 10)));
	assert.equal(log.at(-1).t, 'break');
	assert.equal(log.at(-1).end, toIso(at(25, 10)));
	assert.equal(state.rounds, 1);
});

test('the fourth round is a long break, and then the count starts over', () => {
	const three = { ...initialState(), rounds: 3 };
	assert.equal(nextBreakKind({ ...initialState(), rounds: 2 }, settings), 'short');
	assert.equal(nextBreakKind(three, settings), 'long');

	const taken = runFrom(three, studying(0, 25), state => startBreak(state, settings, at(25)));
	assert.deepEqual(taken.state.break, { start: toIso(at(25)), plannedMs: 15 * MINUTE, kind: 'long' });
	const ended = endBreak(taken.state, settings, at(40));
	assert.equal(ended.log[0].kind, 'long');
	assert.equal(ended.state.rounds, 0);

	const skipped = runFrom(three, studying(0, 25), state => skipBreak(state, settings, at(25)));
	assert.deepEqual(skipped.log.at(-1), { t: 'skip', at: toIso(at(25)), kind: 'long' });
	assert.equal(skipped.state.rounds, 0);
});

test('the round count before a long break follows the setting', () => {
	const two = { ...settings, roundsBeforeLong: 2 };
	assert.equal(nextBreakKind(initialState(), two), 'short');
	assert.equal(nextBreakKind({ ...initialState(), rounds: 1 }, two), 'long');
	assert.equal(nextBreakKind({ ...initialState(), rounds: 7 }, two), 'long');
});

test('time away for one short break restarts the break clock without logging a break', () => {
	const base = run(studying(0, 10), stop(at(10)), state => snoozeBreak(state, settings, at(10)));
	assert.equal(base.state.snoozeUntilMs, 15 * MINUTE);

	const early = settle(base.state, settings, at(14, 59));
	assert.equal(early.state.carriedMs, 10 * MINUTE);

	const away = settle(base.state, settings, at(15));
	assert.equal(away.state.carriedMs, 0);
	assert.equal(away.state.snoozeUntilMs, null);
	assert.equal(away.state.rounds, 0);
	assert.deepEqual(away.log, [], 'time away is not listed as a break');
});

test('time away for one long break also restarts the round count', () => {
	const base = runFrom({ ...initialState(), rounds: 2 }, studying(0, 10), stop(at(10)));
	assert.equal(settle(base.state, settings, at(24, 59)).state.rounds, 2);
	assert.equal(settle(base.state, settings, at(25)).state.rounds, 0);
});

test('time away is measured from the last input when the stretch ended by going idle', () => {
	// Idle limit 5 min: the gap from 3:00 to 9:30 is longer than a short break.
	const away = run(activity(at(0)), activity(at(3)), activity(at(9, 30)));
	assert.equal(away.state.carriedMs, 0);

	// Idle limit 2 min: study from 0:00 to 3:00, then a 3 min gap. That ends the
	// stretch but is shorter than a short break, so the break clock carries on.
	const shortIdle = { ...settings, idleMinutes: 2 };
	const back = run([0, 1, 2, 3, 6].map(minute => activity(at(minute), at(minute), shortIdle)));
	assert.equal(back.state.carriedMs, 3 * MINUTE);
	assert.deepEqual(back.state.stretch, { start: toIso(at(6)), last: toIso(at(6)) });
});

test('time away does not apply while studying or during a break', () => {
	const studyingNow = runFrom({ ...initialState(), rounds: 2, carriedMs: 7 * MINUTE, lastStudyEnd: toIso(at(-60)) }, studying(0, 4));
	assert.equal(studyingNow.state.carriedMs, 0, 'the gap before this stretch was long');
	const carried = runFrom({ ...initialState(), rounds: 2, carriedMs: 7 * MINUTE, lastStudyEnd: toIso(at(-1)) }, studying(0, 30));
	assert.equal(carried.state.carriedMs, 7 * MINUTE, 'an open stretch is never time away');
	assert.equal(carried.state.rounds, 2);

	const onBreak = run(studying(0, 10), state => startBreak(state, settings, at(10)), settled(at(50)));
	assert.equal(onBreak.state.carriedMs, 10 * MINUTE);
	assert.notEqual(onBreak.state.break, null);
});

test('a late return from a short break also restarts the round count', () => {
	const { state } = runFrom({ ...initialState(), rounds: 1 }, studying(0, 10), state => startBreak(state, settings, at(10)),
		state => endBreak(state, settings, at(30)), settled(at(30)));
	assert.equal(state.rounds, 0);
});

test('starting or ending twice changes nothing', () => {
	const onBreak = run(studying(0, 5), state => startBreak(state, settings, at(5))).state;
	const again = startBreak(onBreak, settings, at(6));
	assert.equal(again.state, onBreak);
	assert.deepEqual(again.log, []);

	const idle = run(studying(0, 5), stop(at(5))).state;
	const ended = endBreak(idle, settings, at(6));
	assert.equal(ended.state, idle);
	assert.deepEqual(ended.log, []);
});

test('a break can start while paused and leaves the pause in place', () => {
	const paused = { ...initialState(), paused: true };
	const { state } = runFrom(paused, state => startBreak(state, settings, at(1)), state => endBreak(state, settings, at(6)));
	assert.equal(state.paused, true);
	assert.equal(state.rounds, 1);
});

test('at start-up an open stretch is closed at its last input', () => {
	const open = { ...initialState(), stretch: { start: toIso(at(0)), last: toIso(at(3)) } };
	const { state, log } = recover(open, settings, at(4));
	assert.equal(state.stretch, null);
	assert.deepEqual(log, [{ t: 'study', start: toIso(at(0)), end: toIso(at(3)) }]);
	assert.equal(state.carriedMs, 3 * MINUTE);
});

test('at start-up a break whose time is up is closed at its planned end', () => {
	const expired = { ...initialState(), lastStudyEnd: toIso(at(0)), break: { start: toIso(at(0)), plannedMs: 5 * MINUTE, kind: 'short' } };
	const { state, log } = recover(expired, settings, at(8));
	assert.deepEqual(log, [{ t: 'break', start: toIso(at(0)), end: toIso(at(5)), plannedMs: 5 * MINUTE, kind: 'short' }]);
	assert.equal(state.break, null);
	assert.equal(state.rounds, 1);
});

test('at start-up a break that is still running keeps running', () => {
	const running = { ...initialState(), lastStudyEnd: toIso(at(0)), break: { start: toIso(at(0)), plannedMs: 5 * MINUTE, kind: 'short' } };
	const { state, log } = recover(running, settings, at(3));
	assert.equal(state, running);
	assert.deepEqual(log, []);
});
