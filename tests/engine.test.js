import assert from 'node:assert/strict';
import test from 'node:test';
import { initialState, pause, recordActivity, resume, settle, stopStretch } from '../src/core/engine.js';
import { DEFAULT_SETTINGS } from '../src/core/settings.js';
import { MINUTE, SECOND, toIso } from '../src/core/time.js';

const T0 = Date.UTC(2026, 10, 27, 14, 0, 0);
const at = (minutes, seconds = 0) => T0 + minutes * MINUTE + seconds * SECOND;
const settings = DEFAULT_SETTINGS; // idle limit 5 min

function deepFreeze(value) {
	if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); }
	return value;
}
/** Apply steps in order, collecting log entries. Each input state is frozen: the engine must not mutate. */
function run(...steps) {
	let state = deepFreeze(initialState());
	const log = [];
	for (const step of steps) {
		const result = step(state);
		state = deepFreeze(result.state);
		log.push(...result.log);
	}
	return { state, log };
}
const activity = (now, last = now) => state => recordActivity(state, settings, now, last);
const stop = now => state => stopStretch(state, settings, now);

test('a fresh state has nothing open', () => {
	assert.deepEqual(initialState(), {
		version: 1, stretch: null, paused: false, carriedMs: 0, snoozeUntilMs: null, rounds: 0, lastStudyEnd: null, break: null,
	});
});

test('the first input opens a stretch at the time of that input', () => {
	const { state, log } = run(activity(at(0, 10), at(0, 4)));
	assert.deepEqual(state.stretch, { start: toIso(at(0, 4)), last: toIso(at(0, 4)) });
	assert.deepEqual(log, []);
});

test('later input moves the stretch forward and never backward', () => {
	const { state, log } = run(activity(at(0)), activity(at(2)), activity(at(3), at(1)));
	assert.deepEqual(state.stretch, { start: toIso(at(0)), last: toIso(at(2)) });
	assert.deepEqual(log, []);
});

test('input reported from the future is clamped to now', () => {
	const { state } = run(activity(at(1), at(9)));
	assert.deepEqual(state.stretch, { start: toIso(at(1)), last: toIso(at(1)) });
});

test('a stretch stays open up to the idle limit', () => {
	const { state, log } = run(activity(at(0)), activity(at(3)), state => settle(state, settings, at(8)));
	assert.notEqual(state.stretch, null);
	assert.deepEqual(log, []);
});

test('going idle closes the stretch at the last input and drops the tail', () => {
	// A short break longer than the idle limit keeps the break clock out of this test.
	const longerBreak = { ...settings, shortBreakMinutes: 10 };
	const { state, log } = run(activity(at(0)), activity(at(3)), state => settle(state, longerBreak, at(8, 1)));
	assert.equal(state.stretch, null);
	assert.deepEqual(log, [{ t: 'study', start: toIso(at(0)), end: toIso(at(3)) }]);
	assert.equal(state.carriedMs, 3 * MINUTE);
	assert.equal(state.lastStudyEnd, toIso(at(3)));
});

test('input after an idle gap closes the old stretch and opens a new one', () => {
	// The gap (3:00 to 9:30) is longer than a short break, so the break clock restarts.
	const { state, log } = run(activity(at(0)), activity(at(3)), activity(at(9, 30)));
	assert.deepEqual(log, [{ t: 'study', start: toIso(at(0)), end: toIso(at(3)) }]);
	assert.deepEqual(state.stretch, { start: toIso(at(9, 30)), last: toIso(at(9, 30)) });
	assert.equal(state.lastStudyEnd, toIso(at(3)));
});

test('settling twice changes nothing more', () => {
	const first = run(activity(at(0)), activity(at(3)), state => settle(state, settings, at(20)));
	const second = settle(first.state, settings, at(20));
	assert.equal(second.state, first.state, 'the same object comes back when nothing changed');
	assert.deepEqual(second.log, []);
});

test('stop closes the stretch at that moment, counting the time since the last input', () => {
	const { state, log } = run(activity(at(0)), activity(at(2)), stop(at(4)));
	assert.equal(state.stretch, null);
	assert.deepEqual(log, [{ t: 'study', start: toIso(at(0)), end: toIso(at(4)) }]);
	assert.equal(state.carriedMs, 4 * MINUTE);
	assert.equal(state.lastStudyEnd, toIso(at(4)));
});

test('stop after the idle limit still ends the stretch at the last input', () => {
	const { log } = run(activity(at(0)), activity(at(2)), stop(at(30)));
	assert.deepEqual(log, [{ t: 'study', start: toIso(at(0)), end: toIso(at(2)) }]);
});

test('stop with nothing open is a no-op', () => {
	const { state, log } = run(stop(at(1)));
	assert.deepEqual(state, initialState());
	assert.deepEqual(log, []);
});

test('a stretch of no length leaves no log entry', () => {
	const { state, log } = run(activity(at(0)), stop(at(0)));
	assert.deepEqual(log, []);
	assert.equal(state.carriedMs, 0);
	assert.equal(state.lastStudyEnd, toIso(at(0)));
});

test('a clock that jumps backwards never produces a negative stretch', () => {
	const { state, log } = run(activity(at(10)), stop(at(4)));
	assert.deepEqual(log, []);
	assert.equal(state.carriedMs, 0);
	assert.equal(state.stretch, null);
});

test('pause closes the stretch and holds until resume', () => {
	const paused = run(activity(at(0)), state => pause(state, settings, at(2)), activity(at(3)), activity(at(4)));
	assert.equal(paused.state.paused, true);
	assert.equal(paused.state.stretch, null, 'input is ignored while paused');
	assert.deepEqual(paused.log, [{ t: 'study', start: toIso(at(0)), end: toIso(at(2)) }]);

	const resumed = resume(paused.state, settings, at(5));
	assert.equal(resumed.state.paused, false);
	assert.equal(resumed.state.stretch, null, 'resume alone does not open a stretch');
	const again = recordActivity(resumed.state, settings, at(5), at(5));
	assert.deepEqual(again.state.stretch, { start: toIso(at(5)), last: toIso(at(5)) });
});

test('a late ping from before the last stretch ended is ignored', () => {
	const { state, log } = run(activity(at(0)), stop(at(2)), activity(at(2, 1), at(1, 58)));
	assert.equal(state.stretch, null);
	assert.equal(log.length, 1);
});

test('a ping at the very moment the last stretch ended opens the next one', () => {
	const { state } = run(activity(at(0)), stop(at(2)), activity(at(2), at(2)));
	assert.deepEqual(state.stretch, { start: toIso(at(2)), last: toIso(at(2)) });
});

test('a ping that is already older than the idle limit does not leave a stretch open', () => {
	const { state, log } = run(activity(at(20), at(1)));
	assert.equal(state.stretch, null);
	assert.deepEqual(log, []);
});

test('a saved state is read back strictly', async () => {
	const { readState } = await import('../src/core/engine.js');
	const saved = {
		version: 1, stretch: { start: toIso(at(0)), last: toIso(at(3)) }, paused: true, carriedMs: 90_000, snoozeUntilMs: 1_800_000,
		rounds: 2, lastStudyEnd: toIso(at(-9)), break: { start: toIso(at(4)), plannedMs: 300_000, kind: 'short' },
	};
	assert.deepEqual(readState(saved), saved);
	assert.deepEqual(readState({ ...initialState(), somethingNewer: 1 }), initialState(), 'unknown keys are dropped');

	const bad = [
		'text', null, [],
		{ ...saved, stretch: { start: 'soon', last: toIso(at(3)) } },
		{ ...saved, stretch: { start: toIso(at(0)) } },
		{ ...saved, paused: 'no' },
		{ ...saved, carriedMs: -1 },
		{ ...saved, carriedMs: '90000' },
		{ ...saved, snoozeUntilMs: Number.NaN },
		{ ...saved, rounds: 1.5 },
		{ ...saved, rounds: -1 },
		{ ...saved, lastStudyEnd: 12 },
		{ ...saved, break: { start: toIso(at(4)), plannedMs: 0, kind: 'short' } },
		{ ...saved, break: { start: toIso(at(4)), plannedMs: 300_000, kind: 'nap' } },
	];
	for (const value of bad) assert.throws(() => readState(value), /timer state/, JSON.stringify(value));
});
