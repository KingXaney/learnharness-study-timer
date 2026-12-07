import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeEntries } from '../src/core/days.js';
import {
	STATE_VERSION, dueThresholdMs, endBreak, initialState, isBreakDue, pause, readState, recordActivity, recover, resume, settle,
	sinceBreakMs, skipBreak, snoozeBreak, startBreak, stopStretch,
} from '../src/core/engine.js';
import { DEFAULT_SETTINGS } from '../src/core/settings.js';
import { MINUTE, SECOND, toIso, toMs } from '../src/core/time.js';

const T0 = Date.UTC(2026, 11, 8, 14, 0, 0);
const at = (minutes, seconds = 0) => T0 + minutes * MINUTE + seconds * SECOND;
const settings = DEFAULT_SETTINGS; // study 25, short 5, long 15, rounds 4, snooze 5, idle 5
const A = 'chat_mb2k1x9q_1a2b3c4d', B = 'chat_mb2k2z00_9f8e7d6c';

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
/** Input at `now`, seen in the place `session`. */
const input = (now, session, last = now) => state => recordActivity(state, settings, now, last, session);
const stop = now => state => stopStretch(state, settings, now);
const study = (start, end, session) => ({ t: 'study', start: toIso(start), end: toIso(end), ...(session === undefined ? {} : { session }) });

test('time counted in a session carries the id of that session', () => {
	const open = run(input(at(0), A), input(at(3), A));
	assert.deepEqual(open.state.stretch, { start: toIso(at(0)), last: toIso(at(3)), session: A });
	assert.deepEqual(run(input(at(0), A), input(at(3), A), stop(at(4))).log, [study(at(0), at(4), A)]);
});

test('time counted on any other page is marked as outside sessions', () => {
	const { log } = run(input(at(0), null), stop(at(2)));
	assert.deepEqual(log, [study(at(0), at(2), null)]);
	assert.equal(Object.hasOwn(log[0], 'session'), true);
});

test('time that is not recorded keeps exactly the shape 0.1.0 wrote', () => {
	const open = run(input(at(0), undefined));
	assert.deepEqual(Object.keys(open.state.stretch), ['start', 'last']);
	const { log } = run(input(at(0), undefined), stop(at(2)));
	assert.deepEqual(Object.keys(log[0]), ['t', 'start', 'end']);
});

test('moving to another session ends the stretch at that input and starts the next one there', () => {
	const { state, log } = run(input(at(0), A), input(at(5), A), input(at(6, 30), B), input(at(7), B));
	assert.deepEqual(log, [study(at(0), at(6, 30), A)]);
	assert.deepEqual(state.stretch, { start: toIso(at(6, 30)), last: toIso(at(7)), session: B });

	const done = run(input(at(0), A), input(at(5), A), input(at(6, 30), B), stop(at(8)));
	assert.deepEqual(done.log, [study(at(0), at(6, 30), A), study(at(6, 30), at(8), B)]);
	assert.equal(done.log[0].end, done.log[1].start, 'the two entries meet: no gap and no overlap');
});

test('a move is taken at the last input, also when that input was reported before', () => {
	// The page noticed the move a second after the last input it had already reported.
	const { state, log } = run(input(at(0), A), input(at(5), A), input(at(5, 1), B, at(5)));
	assert.deepEqual(log, [study(at(0), at(5), A)]);
	assert.deepEqual(state.stretch, { start: toIso(at(5)), last: toIso(at(5)), session: B });
});

test('from a session to another page and back gives three entries', () => {
	const { log } = run(input(at(0), A), input(at(2), null), input(at(3), A), stop(at(4)));
	assert.deepEqual(log, [study(at(0), at(2), A), study(at(2), at(3), null), study(at(3), at(4), A)]);
});

test('switching between recorded and not recorded is a move too', () => {
	const { log } = run(input(at(0), A), input(at(2), undefined), input(at(3), null), stop(at(4)));
	assert.deepEqual(log, [study(at(0), at(2), A), study(at(2), at(3)), study(at(3), at(4), null)]);
});

test('input older than what the stretch already has moves nothing', () => {
	const before = run(input(at(0), A), input(at(5), A));
	// A late report from a window that lost focus: its input is from 4 min, its session is B.
	const late = recordActivity(before.state, settings, at(5, 2), at(4), B);
	assert.equal(late.state, before.state, 'the state is the same object');
	assert.deepEqual(late.log, []);
});

test('more input from the same place does not split the stretch', () => {
	const { state, log } = run(input(at(0), A), input(at(1), A), input(at(1, 5), A, at(1)), input(at(2), A));
	assert.deepEqual(log, []);
	assert.deepEqual(state.stretch, { start: toIso(at(0)), last: toIso(at(2)), session: A });
});

test('a move right when the stretch began leaves no entry of no length', () => {
	const { state, log } = run(input(at(0), A), input(at(0, 1), B, at(0)));
	assert.deepEqual(log, []);
	assert.deepEqual(state.stretch, { start: toIso(at(0)), last: toIso(at(0)), session: B });
});

test('a move while paused or on a break records nothing', () => {
	const paused = run(input(at(0), A), state => pause(state, settings, at(1)), input(at(2), B), input(at(3), null));
	assert.equal(paused.state.stretch, null);
	assert.deepEqual(paused.log, [study(at(0), at(1), A)]);

	const onBreak = run(input(at(0), A), state => startBreak(state, settings, at(1)), input(at(2), B));
	assert.equal(onBreak.state.stretch, null);
	assert.deepEqual(onBreak.log, [study(at(0), at(1), A)]);
});

test('every way a stretch can end keeps its session', () => {
	const open = [input(at(0), A), input(at(2), A)];
	const endings = {
		'going idle': [state => settle(state, settings, at(20)), at(2)],
		'losing focus': [stop(at(3)), at(3)],
		'pause': [state => pause(state, settings, at(3)), at(3)],
		'taking a break': [state => startBreak(state, settings, at(3)), at(3)],
		'skipping a break': [state => skipBreak(state, settings, at(3)), at(3)],
		'start-up after a crash': [state => recover(state, settings, at(90)), at(2)],
	};
	for (const [name, [ending, end]] of Object.entries(endings)) {
		const { log } = run(...open, ending);
		assert.deepEqual(log.filter(entry => entry.t === 'study'), [study(at(0), end, A)], name);
	}
});

/** What the learner did, as the backend composes it from engine steps. The fourth value is the place. */
const SCRIPT = [
	[0, 0, 'input', A], [4, 0, 'input', A], [8, 30, 'input', B], [8, 31, 'input', B], [12, 0, 'input', null],
	[16, 0, 'input', A], [20, 0, 'input', A], [24, 0, 'input', B], [26, 0, 'input', B], // the break comes due at 25 min
	[26, 30, 'snooze', B], [29, 0, 'input', A], [31, 40, 'input', B], // due again after 5 more minutes of study
	[32, 0, 'skip', A], [36, 0, 'input', B], [40, 0, 'input', null], [47, 0, 'settle'], // idle from 40 on
	[50, 0, 'input', A], [52, 0, 'pause'], [53, 0, 'input', B], [54, 0, 'resume', B], [55, 0, 'input', A],
	[58, 0, 'break'], [59, 0, 'input', B], [63, 0, 'endBreak', A], [64, 0, 'input', B], [70, 0, 'stop'],
];
const ACTIONS = {
	input: (now, session) => [state => recordActivity(state, settings, now, now, session)],
	snooze: (now, session) => [state => recordActivity(state, settings, now, now, session), state => snoozeBreak(state, settings, now)],
	skip: (now, session) => [state => skipBreak(state, settings, now), state => recordActivity(state, settings, now, now, session)],
	resume: (now, session) => [state => resume(state, settings, now), state => recordActivity(state, settings, now, now, session)],
	endBreak: (now, session) => [state => endBreak(state, settings, now), state => recordActivity(state, settings, now, now, session)],
	break: now => [state => startBreak(state, settings, now)],
	pause: now => [state => pause(state, settings, now)],
	stop: now => [state => stopStretch(state, settings, now)],
	settle: now => [state => settle(state, settings, now)],
};
/** Everything a move must leave alone, at the moment `now`. */
function numbers(state, now) {
	const settled = settle(state, settings, now).state;
	return {
		sinceBreakMs: sinceBreakMs(settled, now), breakDue: isBreakDue(settled, settings, now), dueAtMs: dueThresholdMs(settled, settings),
		rounds: settled.rounds, paused: settled.paused, break: settled.break, counting: Boolean(settled.stretch),
		lastInput: settled.stretch?.last ?? null, lastStudyEnd: settled.stretch ? null : settled.lastStudyEnd,
	};
}
/** Run the script; `place` decides what the engine is told about where the learner is. */
function play(place) {
	let state = deepFreeze(initialState());
	const log = [], trace = [];
	for (const [minutes, seconds, action, session] of SCRIPT) {
		const now = at(minutes, seconds);
		for (const step of ACTIONS[action](now, place(session))) {
			const result = step(state);
			state = deepFreeze(result.state);
			log.push(...result.log);
		}
		trace.push({ now: toIso(now), action, ...numbers(state, now) });
	}
	return { log, trace };
}
/** Study entries joined wherever one ends exactly where the next begins. */
function joined(log) {
	const spans = [];
	for (const entry of log.filter(candidate => candidate.t === 'study')) {
		const previous = spans.at(-1);
		if (previous && previous.end === entry.start) previous.end = entry.end;
		else spans.push({ start: entry.start, end: entry.end });
	}
	return spans;
}

test('the same input with and without moves gives the same breaks, rounds and totals', () => {
	const moving = play(session => session), still = play(() => undefined);
	assert.deepEqual(moving.trace, still.trace, 'after every step: time since the last break, the due moment, rounds, pause and break');
	assert.equal(still.trace.some(step => step.breakDue), true, 'the script reaches a due break');
	assert.equal(still.trace.at(-1).rounds, 2, 'one break skipped and one taken');

	const total = log => log.filter(entry => entry.t === 'study').reduce((sum, entry) => sum + toMs(entry.end) - toMs(entry.start), 0);
	assert.equal(total(moving.log), total(still.log));
	assert.deepEqual(joined(moving.log), joined(still.log), 'the same spans of time, only cut at the moves');
	assert.deepEqual(moving.log.filter(entry => entry.t !== 'study'), still.log.filter(entry => entry.t !== 'study'), 'the same breaks and skips');
	assert.ok(moving.log.filter(entry => entry.t === 'study').length > still.log.filter(entry => entry.t === 'study').length, 'the moves really cut the stretches');
	assert.deepEqual([...new Set(moving.log.filter(entry => entry.t === 'study').map(entry => entry.session))].sort(), [A, B, null].sort());
	assert.ok(still.log.every(entry => !Object.hasOwn(entry, 'session')));
});

test('a crash between the two writes of a move counts no time twice', () => {
	const before = run(input(at(0), A), input(at(5), A));
	const move = recordActivity(before.state, settings, at(6, 30), at(6, 30), B);
	// The entry of the ended stretch reached the history, the new state did not. At the
	// next start the old state is recovered and writes its stretch once more, shorter.
	const recovered = recover(before.state, settings, at(90));
	assert.deepEqual(recovered.log, [study(at(0), at(5), A)]);
	assert.deepEqual(normalizeEntries([...move.log, ...recovered.log]), [study(at(0), at(6, 30), A)], 'of two entries with one start the longer is kept');
});

test('a saved state keeps its version and its session', () => {
	assert.equal(STATE_VERSION, 1, 'so that 0.1.0 can still read the file');
	const saved = { ...initialState(), stretch: { start: toIso(at(0)), last: toIso(at(3)), session: A }, lastStudyEnd: toIso(at(-9)) };
	assert.deepEqual(readState(saved), saved);
	const outside = { ...saved, stretch: { ...saved.stretch, session: null } };
	assert.deepEqual(readState(outside), outside);
});

test('a state saved by 0.1.0, or with a damaged session, is read without an error', () => {
	const from010 = { ...initialState(), stretch: { start: toIso(at(0)), last: toIso(at(3)) } };
	assert.deepEqual(readState(from010), from010);
	for (const session of [12, '', 'a.b', {}, [A]]) {
		const damaged = { ...from010, stretch: { ...from010.stretch, session } };
		assert.deepEqual(readState(damaged), from010, `not recorded: ${JSON.stringify(session)}`);
	}
});
