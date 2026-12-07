import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { activate } from '../src/backend/index.js';
import { openStore } from '../src/backend/store.js';
import { summarize } from '../src/core/days.js';
import { initialState } from '../src/core/engine.js';
import { DEFAULT_SETTINGS } from '../src/core/settings.js';
import { MINUTE, SECOND, toIso } from '../src/core/time.js';
import { deriveView } from '../src/core/view.js';

const T0 = Date.UTC(2026, 10, 27, 14, 0, 0);
const at = (minutes, seconds = 0) => T0 + minutes * MINUTE + seconds * SECOND;
const OPERATIONS = ['activity', 'break-end', 'break-skip', 'break-snooze', 'break-start', 'history', 'pause', 'resume', 'settings-set', 'snapshot', 'stop'];

/** A plugin backend context with only the documented members this plugin uses. */
function harness(t, { prepare, options = {}, clock = T0 } = {}) {
	const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'study-timer-backend-'));
	t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
	const dataDirectory = path.join(parent, 'data');
	prepare?.(dataDirectory);
	const handlers = new Map(), emitted = [], cleanups = [], listeners = new Set();
	const h = {
		dataDirectory, emitted, clock,
		/** The app's session list. A function is called on every read, so it can fail. */
		sessions: [], listReads: 0,
		ctx: {
			manifest: { id: 'study-timer' }, directory: path.join(parent, 'dist'), dataDirectory, signal: new AbortController().signal,
			cleanup(dispose) { cleanups.push(dispose); },
			handle(name, handler) {
				assert.equal(handlers.has(name), false, `duplicate operation: ${name}`);
				handlers.set(name, handler);
				return () => handlers.delete(name);
			},
			events: {
				on(listener) { listeners.add(listener); return () => listeners.delete(listener); },
				emit(topic, data) { emitted.push({ topic, data }); },
			},
			learning: {
				listSessions() { h.listReads++; return typeof h.sessions === 'function' ? h.sessions() : h.sessions; },
				getSession() { assert.fail('the plugin never reads a session'); },
			},
		},
		/** An event of the app, handed to the backend's listeners as the host does. */
		appEvent(event) { for (const listener of [...listeners]) listener(event); },
		listening: () => listeners.size,
		operations: () => [...handlers.keys()].sort(),
		call(name, input) { return handlers.get(name)(input); },
		/** Input once a minute from `from` to `to`. Without `session` the calls are those of the 0.1.0 page. */
		study(from, to, session) {
			for (let minute = from; minute <= to; minute++) {
				h.clock = at(minute);
				h.call('activity', { last: toIso(at(minute)), ...(session === undefined ? {} : { session }) });
			}
		},
		disk(file) { return JSON.parse(fs.readFileSync(path.join(dataDirectory, file), 'utf8')); },
		log() { return fs.readFileSync(path.join(dataDirectory, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)); },
		async dispose() { for (const dispose of cleanups.splice(0)) await dispose(); },
	};
	const returned = activate(h.ctx, { now: () => h.clock, ...options });
	if (typeof returned === 'function') cleanups.push(returned);
	return h;
}

test('activation registers the eleven operations and creates the data files', t => {
	const h = harness(t);
	assert.deepEqual(h.operations(), OPERATIONS);
	assert.deepEqual(fs.readdirSync(h.dataDirectory).sort(), ['log.jsonl', 'settings.json', 'state.json']);
	assert.deepEqual(h.emitted, []);
});

test('snapshot returns the server time, the state and the settings', t => {
	const h = harness(t);
	const first = h.call('snapshot');
	assert.deepEqual(first, { now: toIso(T0), state: initialState(), settings: { ...DEFAULT_SETTINGS }, revision: first.revision });
	assert.match(first.revision, /^[0-9a-f-]{36}:\d+$/);
	assert.deepEqual(h.call('snapshot', {}), first);
	assert.deepEqual(h.emitted, [], 'reading changes nothing, so nobody is notified');
});

test('activity opens a stretch, saves it and notifies other windows', t => {
	const h = harness(t);
	h.clock = at(0, 5);
	const first = h.call('activity', { last: toIso(at(0, 2)), client: 'window-a' });
	assert.deepEqual(first.state.stretch, { start: toIso(at(0, 2)), last: toIso(at(0, 2)) });
	assert.deepEqual(h.disk('state.json').stretch, first.state.stretch);
	assert.deepEqual(h.emitted, [{ topic: 'changed', data: { client: 'window-a' } }]);

	h.clock = at(0, 20);
	const second = h.call('activity', { last: toIso(at(0, 19)) });
	assert.equal(second.state.stretch.last, toIso(at(0, 19)));
	assert.deepEqual(h.emitted.at(-1), { topic: 'changed', data: { client: null } });
});

test('input that is not understood is refused and changes nothing', t => {
	const h = harness(t);
	assert.throws(() => h.call('activity', {}), /last input/);
	assert.throws(() => h.call('activity', { last: 'just now' }), /last input/);
	assert.throws(() => h.call('activity', { last: 1795800000000 }), /last input/);
	assert.throws(() => h.call('stop', { last: 'just now' }), /last input/);
	assert.throws(() => h.call('activity', 'now'), /Invalid operation input/);
	assert.throws(() => h.call('snapshot', [1]), /Invalid operation input/);
	assert.throws(() => h.call('settings-set', {}), /Settings must be an object/);
	assert.deepEqual(h.disk('state.json'), initialState());
	assert.deepEqual(h.emitted, []);
});

test('stop closes the stretch now, after counting the last input it is told about', t => {
	const h = harness(t);
	h.study(0, 3);
	h.clock = at(4, 30);
	const result = h.call('stop', { last: toIso(at(4, 10)) });
	assert.equal(result.state.stretch, null);
	assert.deepEqual(h.log().at(-1), { t: 'study', start: toIso(at(0)), end: toIso(at(4, 30)) });
	assert.equal(h.disk('state.json').carriedMs, 4 * MINUTE + 30 * SECOND);
	assert.deepEqual(h.call('stop').state, result.state, 'stop works without a last input too');
});

test('the history is written before the state', t => {
	const order = [];
	const h = harness(t, {
		options: {
			open(directory, settings) {
				const store = openStore(directory, settings);
				return {
					get settings() { return store.settings; }, get state() { return store.state; },
					saveSettings: next => store.saveSettings(next), readLog: () => store.readLog(),
					append(entries) { if (entries.length) order.push('log'); store.append(entries); },
					saveState(next) { order.push('state'); store.saveState(next); },
				};
			},
		},
	});
	h.study(0, 2);
	order.length = 0;
	h.clock = at(3);
	h.call('stop');
	assert.deepEqual(order, ['log', 'state']);
});

test('pause holds, and resume counts the click as input', t => {
	const h = harness(t);
	h.study(0, 2);
	h.clock = at(3);
	assert.equal(h.call('pause').state.paused, true);
	h.clock = at(4);
	assert.equal(h.call('activity', { last: toIso(at(4)) }).state.stretch, null);
	h.clock = at(5);
	const resumed = h.call('resume');
	assert.equal(resumed.state.paused, false);
	assert.deepEqual(resumed.state.stretch, { start: toIso(at(5)), last: toIso(at(5)) });
});

test('a break is taken, ended and logged, and study starts again at once', t => {
	const h = harness(t);
	h.study(0, 25);
	const started = h.call('break-start');
	assert.deepEqual(started.state.break, { start: toIso(at(25)), plannedMs: 5 * MINUTE, kind: 'short' });
	assert.equal(started.state.stretch, null);

	h.clock = at(30, 4);
	const ended = h.call('break-end');
	assert.equal(ended.state.break, null);
	assert.equal(ended.state.rounds, 1);
	assert.equal(ended.state.carriedMs, 0);
	assert.deepEqual(ended.state.stretch, { start: toIso(at(30, 4)), last: toIso(at(30, 4)) });
	assert.deepEqual(h.log().slice(-2), [
		{ t: 'study', start: toIso(at(0)), end: toIso(at(25)) },
		{ t: 'break', start: toIso(at(25)), end: toIso(at(30, 4)), plannedMs: 5 * MINUTE, kind: 'short' },
	]);
});

test('snooze sets the next reminder; skip logs the skip and starts a new stretch', t => {
	const h = harness(t);
	h.study(0, 25);
	assert.equal(h.call('break-snooze').state.snoozeUntilMs, 30 * MINUTE);

	h.study(26, 30);
	const skipped = h.call('break-skip');
	assert.equal(skipped.state.rounds, 1);
	assert.equal(skipped.state.snoozeUntilMs, null);
	assert.equal(skipped.state.carriedMs, 0);
	assert.deepEqual(skipped.state.stretch, { start: toIso(at(30)), last: toIso(at(30)) });
	assert.deepEqual(h.log().slice(-2), [
		{ t: 'study', start: toIso(at(0)), end: toIso(at(30)) },
		{ t: 'skip', at: toIso(at(30)), kind: 'short' },
	]);
});

test('settings are validated, saved and returned', t => {
	const h = harness(t);
	const result = h.call('settings-set', { patch: { studyMinutes: 50, soundEnabled: false }, client: 'window-a' });
	assert.equal(result.settings.studyMinutes, 50);
	assert.equal(result.settings.soundEnabled, false);
	assert.equal(h.disk('settings.json').studyMinutes, 50);
	assert.deepEqual(h.emitted, [{ topic: 'changed', data: { client: 'window-a' } }]);

	assert.throws(() => h.call('settings-set', { patch: { studyMinutes: 0 } }), /Study interval/);
	assert.throws(() => h.call('settings-set', { patch: { volume: 3 } }), /Unknown setting/);
	assert.equal(h.disk('settings.json').studyMinutes, 50);

	h.emitted.length = 0;
	h.call('settings-set', { patch: { studyMinutes: 50 } });
	assert.deepEqual(h.emitted, [], 'saving the same value again changes nothing');
});

test('a changed daily goal is recorded in the history, once', t => {
	const h = harness(t);
	h.clock = at(10);
	h.call('settings-set', { patch: { dailyGoalMinutes: 90 } });
	h.call('settings-set', { patch: { dailyGoalMinutes: 90 } });
	h.call('settings-set', { patch: { studyMinutes: 30 } });
	assert.deepEqual(h.log(), [{ t: 'goal', at: toIso(T0), minutes: 60 }, { t: 'goal', at: toIso(at(10)), minutes: 90 }]);
});

test('history returns the usable entries, including a stretch that has just gone idle', t => {
	const h = harness(t);
	h.study(0, 3);
	h.clock = at(20);
	const result = h.call('history');
	assert.deepEqual(result.entries, [{ t: 'goal', at: toIso(T0), minutes: 60 }, { t: 'study', start: toIso(at(0)), end: toIso(at(3)) }]);
	assert.equal(result.state.stretch, null);
	assert.equal(result.now, toIso(at(20)));
});

test('at start-up whatever was left open is closed where it ended', t => {
	const h = harness(t, {
		prepare(directory) {
			const store = openStore(directory, { now: () => at(-120) });
			store.saveState({
				...initialState(), rounds: 1, lastStudyEnd: toIso(at(-70)),
				stretch: { start: toIso(at(-90)), last: toIso(at(-80)) },
				break: { start: toIso(at(-70)), plannedMs: 5 * MINUTE, kind: 'short' },
			});
		},
	});
	const { state } = h.call('snapshot');
	assert.equal(state.stretch, null);
	assert.equal(state.break, null);
	assert.equal(state.rounds, 0, 'more than a long break away restarts the round count');
	assert.deepEqual(h.log().slice(-2), [
		{ t: 'study', start: toIso(at(-90)), end: toIso(at(-80)) },
		{ t: 'break', start: toIso(at(-70)), end: toIso(at(-65)), plannedMs: 5 * MINUTE, kind: 'short' },
	]);
});

test('damaged data does not break activation; operations report it until it is fixed', t => {
	let brokenFile;
	const h = harness(t, {
		prepare(directory) {
			openStore(directory, { now: () => T0 });
			brokenFile = path.join(directory, 'state.json');
			fs.writeFileSync(brokenFile, 'garbage');
		},
	});
	assert.deepEqual(h.operations(), OPERATIONS);
	for (const operation of ['snapshot', 'pause', 'history']) assert.throws(() => h.call(operation), /Could not read state\.json/);
	assert.equal(fs.readFileSync(brokenFile, 'utf8'), 'garbage');
	assert.deepEqual(h.emitted, []);

	fs.rmSync(brokenFile); // the learner removes the damaged working state
	assert.deepEqual(h.call('snapshot').state, initialState());
});

test('disabling the plugin closes an open stretch', async t => {
	const h = harness(t);
	h.study(0, 3);
	h.clock = at(3, 30);
	await h.dispose();
	assert.equal(h.disk('state.json').stretch, null);
	assert.deepEqual(h.log().at(-1), { t: 'study', start: toIso(at(0)), end: toIso(at(3, 30)) });
});

test('the revision changes exactly when the history grows', t => {
	const h = harness(t);
	const start = h.call('snapshot').revision;
	h.study(0, 3);
	assert.equal(h.call('snapshot').revision, start, 'an open stretch is not history yet');
	h.clock = at(3, 30);
	const stopped = h.call('stop').revision;
	assert.notEqual(stopped, start);
	assert.equal(h.call('snapshot').revision, stopped);
	h.call('settings-set', { patch: { studyMinutes: 30 } });
	assert.equal(h.call('snapshot').revision, stopped, 'a setting that is not the goal adds no history');
	h.call('settings-set', { patch: { dailyGoalMinutes: 30 } });
	assert.notEqual(h.call('snapshot').revision, stopped);
});

test('a restarted backend never reuses a revision', t => {
	const first = harness(t);
	const second = harness(t);
	assert.notEqual(first.call('snapshot').revision, second.call('snapshot').revision);
});

// ─── Time per session ────────────────────────────────────────────────────────

const A = 'chat_mb2k1x9q_1a2b3c4d', B = 'chat_mb2k2z00_9f8e7d6c';
/** One item of the app's session list. */
const listed = (id, title, kind = 'teach') => ({ id, title, kind, createdAt: toIso(T0), updatedAt: toIso(T0), messageCount: 3, busy: false, compacting: false });
const studyEntries = h => h.log().filter(entry => entry.t === 'study');
const fileText = (h, file) => fs.readFileSync(path.join(h.dataDirectory, file), 'utf8');
/** What the learner sees of a snapshot: the phase, the time since the last break, the time until the next, the round. */
function timing(snapshot) {
	const view = deriveView(snapshot.state, snapshot.settings, Date.parse(snapshot.now));
	return { phase: view.phase, sinceBreakMs: view.sinceBreakMs, untilBreakMs: view.untilBreakMs, round: view.round, nextBreakKind: view.nextBreakKind };
}

test('activity is counted in the session the window shows, or outside sessions', t => {
	const h = harness(t);
	const first = h.call('activity', { last: toIso(at(0)), session: A });
	assert.deepEqual(first.state.stretch, { start: toIso(at(0)), last: toIso(at(0)), session: A });
	assert.deepEqual(h.disk('state.json').stretch, first.state.stretch);
	h.study(1, 3, A);

	h.clock = at(4); // the click that leaves the session for the home page
	const moved = h.call('activity', { last: toIso(at(4)), session: null });
	assert.deepEqual(moved.state.stretch, { start: toIso(at(4)), last: toIso(at(4)), session: null });
	h.clock = at(6);
	h.call('stop');
	assert.deepEqual(studyEntries(h), [
		{ t: 'study', start: toIso(at(0)), end: toIso(at(4)), session: A },
		{ t: 'study', start: toIso(at(4)), end: toIso(at(6)), session: null },
	]);
});

test('a move splits the stretch at the reported input and changes nothing else', t => {
	const moving = harness(t), staying = harness(t);
	for (const h of [moving, staying]) { h.study(0, 9, A); h.clock = at(10, 20); }
	const moved = moving.call('activity', { last: toIso(at(10, 15)), session: B });
	const stayed = staying.call('activity', { last: toIso(at(10, 15)), session: A });
	assert.deepEqual(moved.state.stretch, { start: toIso(at(10, 15)), last: toIso(at(10, 15)), session: B });
	assert.deepEqual(studyEntries(moving), [{ t: 'study', start: toIso(at(0)), end: toIso(at(10, 15)), session: A }]);
	assert.deepEqual(studyEntries(staying), []);
	assert.deepEqual(timing(moved), timing(stayed));
	assert.equal(timing(moved).sinceBreakMs, 10 * MINUTE + 20 * SECOND);
});

test('with the setting off the files hold what 0.1.0 wrote', t => {
	const h = harness(t);
	h.call('settings-set', { patch: { timePerSession: false }, session: null });
	h.study(0, 3, A);
	h.clock = at(4);
	h.call('activity', { last: toIso(at(4)), session: B });
	assert.deepEqual(h.disk('state.json').stretch, { start: toIso(at(0)), last: toIso(at(4)) });
	h.clock = at(5);
	h.call('stop', { last: toIso(at(5)), session: null });
	assert.deepEqual(studyEntries(h), [{ t: 'study', start: toIso(at(0)), end: toIso(at(5)) }]);
	assert.doesNotMatch(fileText(h, 'log.jsonl') + fileText(h, 'state.json'), /session|chat_/);
});

test('an id that fails the check is stored as outside sessions and is written nowhere', t => {
	const h = harness(t);
	const bad = ['../../secret', 'chat a', 'a'.repeat(129), '', 12, {}, [A], true];
	bad.forEach((session, index) => {
		h.clock = at(index);
		const { state } = h.call('activity', { last: toIso(at(index)), session });
		assert.deepEqual(state.stretch, { start: toIso(at(0)), last: toIso(at(index)), session: null }, JSON.stringify(session));
	});
	h.clock = at(8);
	h.call('stop');
	assert.deepEqual(studyEntries(h), [{ t: 'study', start: toIso(at(0)), end: toIso(at(8)), session: null }]);
	assert.doesNotMatch(fileText(h, 'log.jsonl') + fileText(h, 'state.json'), /secret|chat a|aaaa|chat_/);
});

test('stop counts the input it is told about in the place of the window', t => {
	const h = harness(t);
	h.study(0, 3, A);
	h.clock = at(4, 30);
	const stopped = h.call('stop', { last: toIso(at(4, 10)), session: B });
	assert.equal(stopped.state.stretch, null);
	assert.deepEqual(studyEntries(h), [
		{ t: 'study', start: toIso(at(0)), end: toIso(at(4, 10)), session: A },
		{ t: 'study', start: toIso(at(4, 10)), end: toIso(at(4, 30)), session: B },
	]);
	assert.equal(stopped.state.carriedMs, 4 * MINUTE + 30 * SECOND, 'the same time as without the move');
});

test('stop without input moves nothing: the stretch ends in its own session', t => {
	const h = harness(t);
	h.study(0, 3, A);
	h.clock = at(3, 30);
	h.call('stop', { session: B });
	assert.deepEqual(studyEntries(h), [{ t: 'study', start: toIso(at(0)), end: toIso(at(3, 30)), session: A }]);
});

test('resume and the break actions count their click in the place of the window', t => {
	const h = harness(t);
	h.study(0, 2, A);
	h.clock = at(3);
	h.call('pause', { session: B }); // pausing is not input: the stretch ends where it was
	h.clock = at(5);
	assert.deepEqual(h.call('resume', { session: B }).state.stretch, { start: toIso(at(5)), last: toIso(at(5)), session: B });

	h.study(6, 25, B);
	h.call('break-start', { session: null }); // nor is the start of a break
	h.clock = at(30);
	assert.deepEqual(h.call('break-end', { session: A }).state.stretch, { start: toIso(at(30)), last: toIso(at(30)), session: A });

	h.study(31, 55, A);
	h.clock = at(56);
	const snoozed = h.call('break-snooze', { session: null });
	assert.deepEqual(snoozed.state.stretch, { start: toIso(at(56)), last: toIso(at(56)), session: null });
	assert.equal(snoozed.state.snoozeUntilMs, 31 * MINUTE, '26 minutes since the break, and 5 more');

	h.clock = at(58);
	assert.deepEqual(h.call('break-skip', { session: B }).state.stretch, { start: toIso(at(58)), last: toIso(at(58)), session: B });
	assert.deepEqual(studyEntries(h), [
		{ t: 'study', start: toIso(at(0)), end: toIso(at(3)), session: A },
		{ t: 'study', start: toIso(at(5)), end: toIso(at(25)), session: B },
		{ t: 'study', start: toIso(at(30)), end: toIso(at(56)), session: A },
		{ t: 'study', start: toIso(at(56)), end: toIso(at(58)), session: null },
	]);
});

test('switching the setting off and on again splits the stretch at the click and changes nothing else', t => {
	const switching = harness(t), plain = harness(t);
	// The same input in both: where one clicks the switch, the other clicks something else.
	const click = (h, minute, patch) => {
		h.clock = at(minute, 30);
		// The Settings page is not a session, so its window says null.
		return patch ? h.call('settings-set', { patch, session: null, client: 'window-a' }) : h.call('activity', { last: toIso(at(minute, 30)), session: A });
	};
	for (const h of [switching, plain]) h.study(0, 10, A);
	const off = click(switching, 10, { timePerSession: false });
	assert.equal(off.settings.timePerSession, false);
	assert.deepEqual(off.state.stretch, { start: toIso(at(10, 30)), last: toIso(at(10, 30)) }, 'from the click on nothing is recorded');
	assert.deepEqual(timing(off), timing(click(plain, 10)));
	assert.deepEqual(switching.emitted.at(-1), { topic: 'changed', data: { client: 'window-a' } });

	for (const h of [switching, plain]) h.study(11, 13, A);
	const on = click(switching, 13, { timePerSession: true });
	assert.deepEqual(on.state.stretch, { start: toIso(at(13, 30)), last: toIso(at(13, 30)), session: null }, 'the Settings page is outside sessions');
	assert.deepEqual(timing(on), timing(click(plain, 13)));

	assert.deepEqual(studyEntries(switching), [
		{ t: 'study', start: toIso(at(0)), end: toIso(at(10, 30)), session: A }, // what was stored stays as it is
		{ t: 'study', start: toIso(at(10, 30)), end: toIso(at(13, 30)) },
	]);
	assert.deepEqual(studyEntries(plain), []);
});

test('the switch does not start or resume anything, and other settings move nothing', t => {
	const h = harness(t);
	h.study(0, 2, A);
	h.clock = at(3);
	const other = h.call('settings-set', { patch: { studyMinutes: 30 }, session: B });
	assert.deepEqual(other.state.stretch, { start: toIso(at(0)), last: toIso(at(2)), session: A }, 'another setting is not a move');

	h.call('pause');
	h.clock = at(4);
	const paused = h.call('settings-set', { patch: { timePerSession: false }, session: null });
	assert.equal(paused.state.paused, true);
	assert.equal(paused.state.stretch, null);
	assert.deepEqual(studyEntries(h), [{ t: 'study', start: toIso(at(0)), end: toIso(at(3)), session: A }]);
});

test('history returns titles only when a list asks for them', t => {
	const h = harness(t);
	h.sessions = [listed(A, 'Linear algebra: eigenvalues'), listed(B, 'Practice: integrals', 'practice'), listed('chat_other', 'Never studied')];
	h.study(0, 3, A);
	h.clock = at(4);
	h.call('activity', { last: toIso(at(4)), session: B }); // B is the open stretch, not in the history yet
	h.clock = at(5);

	const plain = h.call('history');
	assert.equal(Object.hasOwn(plain, 'sessions'), false);
	for (const names of [false, 1, 'true', {}, null]) assert.equal(Object.hasOwn(h.call('history', { names }), 'sessions'), false, JSON.stringify(names));
	assert.equal(h.listReads, 0, 'without the request the app is not asked');

	const named = h.call('history', { names: true });
	assert.deepEqual(named.sessions, {
		[A]: { title: 'Linear algebra: eigenvalues', kind: 'teach' },
		[B]: { title: 'Practice: integrals', kind: 'practice' },
	});
	assert.equal(h.listReads, 1);
	const { sessions, ...rest } = named;
	assert.deepEqual(rest, plain, 'everything else is the same answer');
	assert.deepEqual(h.emitted.filter(event => event.data.client !== null), [], 'reading notifies nobody');
});

test('with the setting off history never returns titles and the app is not asked', t => {
	const h = harness(t);
	h.sessions = [listed(A, 'Linear algebra')];
	h.study(0, 3, A);
	h.clock = at(4);
	h.call('settings-set', { patch: { timePerSession: false }, session: null });
	const result = h.call('history', { names: true });
	assert.equal(Object.hasOwn(result, 'sessions'), false);
	assert.equal(h.listReads, 0);
	assert.equal(result.entries.filter(entry => entry.session === A).length, 1, 'what was stored is still returned');
});

test('when the app cannot give its session list the titles are null and everything else is there', t => {
	const h = harness(t);
	h.study(0, 3, A);
	h.sessions = () => { throw new Error('EACCES: permission denied'); };
	h.clock = at(4);
	const result = h.call('history', { names: true });
	assert.equal(result.sessions, null);
	assert.deepEqual(result.entries, [{ t: 'goal', at: toIso(T0), minutes: 60 }]);
	assert.deepEqual(result.state.stretch, { start: toIso(at(0)), last: toIso(at(3)), session: A });
	assert.equal(h.call('snapshot').state.stretch.session, A);
});

test('a session created, renamed or deleted in the app changes the revision and notifies', t => {
	const h = harness(t);
	const before = h.call('snapshot').revision;
	for (const event of [{ type: 'turn-started', chatId: A }, { type: 'turn-settled', chatId: A }, { type: 'changed' }, {}, null, 'chats-changed']) h.appEvent(event);
	assert.equal(h.call('snapshot').revision, before, 'no other event does anything');
	assert.deepEqual(h.emitted, []);

	h.appEvent({ type: 'chats-changed' });
	const after = h.call('snapshot').revision;
	assert.notEqual(after, before);
	assert.match(after, /^[0-9a-f-]{36}:\d+$/);
	assert.deepEqual(h.emitted, [{ topic: 'changed', data: { client: null } }]);

	h.call('settings-set', { patch: { timePerSession: false }, session: null });
	h.emitted.length = 0;
	const off = h.call('snapshot').revision;
	h.appEvent({ type: 'chats-changed' });
	assert.equal(h.call('snapshot').revision, off, 'with the setting off the plugin does not follow the list');
	assert.deepEqual(h.emitted, []);
});

test('no revision comes twice, whatever changes', t => {
	const h = harness(t);
	const seen = [h.call('snapshot').revision];
	const note = () => seen.push(h.call('snapshot').revision);
	h.appEvent({ type: 'chats-changed' }); note();
	h.study(0, 2, A);
	h.clock = at(3);
	h.call('activity', { last: toIso(at(3)), session: B }); note(); // a move adds to the history
	h.appEvent({ type: 'chats-changed' }); note();
	h.clock = at(4);
	h.call('stop'); note();
	h.appEvent({ type: 'chats-changed' }); note();
	assert.equal(new Set(seen).size, seen.length, seen.join(' '));
});

test('disabling the plugin stops listening to the app', async t => {
	const h = harness(t);
	assert.equal(h.listening(), 1);
	await h.dispose();
	assert.equal(h.listening(), 0);
});

test('an app event while the data cannot be read does nothing', t => {
	const h = harness(t, {
		prepare(directory) {
			openStore(directory, { now: () => T0 });
			fs.writeFileSync(path.join(directory, 'state.json'), 'garbage');
		},
	});
	h.appEvent({ type: 'chats-changed' });
	assert.deepEqual(h.emitted, []);
	assert.throws(() => h.call('snapshot'), /Could not read state\.json/);
});

test('a crash between the two writes of a move counts no time twice', t => {
	let cut = false;
	const crashing = harness(t, {
		options: {
			open(directory, settings) {
				const store = openStore(directory, settings);
				return {
					get settings() { return store.settings; }, get state() { return store.state; },
					saveSettings: next => store.saveSettings(next), readLog: () => store.readLog(), append: entries => store.append(entries),
					saveState(next) { if (cut) throw new Error('power cut'); store.saveState(next); },
				};
			},
		},
	});
	crashing.study(0, 3, A);
	crashing.clock = at(4);
	cut = true;
	assert.throws(() => crashing.call('activity', { last: toIso(at(4)), session: B }), /power cut/);
	// The stretch that ended is in the history, and the saved state still has it open.
	assert.deepEqual(studyEntries(crashing), [{ t: 'study', start: toIso(at(0)), end: toIso(at(4)), session: A }]);
	assert.deepEqual(crashing.disk('state.json').stretch, { start: toIso(at(0)), last: toIso(at(3)), session: A });

	// The app starts again on what is on the disk.
	const restarted = harness(t, { clock: at(30), prepare: directory => fs.cpSync(crashing.dataDirectory, directory, { recursive: true }) });
	assert.equal(studyEntries(restarted).length, 2, 'start-up closes the stretch it finds open: two entries with one start');
	const summary = summarize(restarted.call('history').entries, { now: at(30), goalMinutes: 60 });
	assert.equal(summary.allTimeMs, 4 * MINUTE);
	assert.deepEqual(summary.bySession.all, { sessions: [{ id: A, ms: 4 * MINUTE }], outsideMs: 0, unrecordedMs: 0 });
});

test('a state and a history written by 0.1.0 are read as they are', t => {
	const settingsText = `${JSON.stringify({
		version: 1, remindersEnabled: true, studyMinutes: 30, shortBreakMinutes: 5, longBreakMinutes: 15,
		roundsBeforeLong: 4, snoozeMinutes: 5, idleMinutes: 5, soundEnabled: false, dailyGoalMinutes: 90,
	}, null, '\t')}\n`;
	const stateText = `${JSON.stringify({
		version: 1, stretch: { start: toIso(at(-3)), last: toIso(at(-1)) }, paused: false, carriedMs: 20 * MINUTE,
		snoozeUntilMs: null, rounds: 2, lastStudyEnd: toIso(at(-10)), break: null,
	})}\n`;
	const logText = [
		{ t: 'goal', at: toIso(at(-3000)), minutes: 90 },
		{ t: 'study', start: toIso(at(-2000)), end: toIso(at(-1975)) },
		{ t: 'break', start: toIso(at(-1975)), end: toIso(at(-1970)), plannedMs: 5 * MINUTE, kind: 'short' },
		{ t: 'skip', at: toIso(at(-1900)), kind: 'short' },
		{ t: 'study', start: toIso(at(-30)), end: toIso(at(-10)) },
	].map(entry => `${JSON.stringify(entry)}\n`).join('');
	const h = harness(t, {
		prepare(directory) {
			fs.mkdirSync(directory, { recursive: true });
			fs.writeFileSync(path.join(directory, 'settings.json'), settingsText);
			fs.writeFileSync(path.join(directory, 'state.json'), stateText);
			fs.writeFileSync(path.join(directory, 'log.jsonl'), logText);
		},
	});
	// Start-up closes the stretch 0.1.0 left open, in the shape 0.1.0 would have written. Nothing else is touched.
	assert.equal(fileText(h, 'settings.json'), settingsText);
	assert.equal(fileText(h, 'log.jsonl'), `${logText}${JSON.stringify({ t: 'study', start: toIso(at(-3)), end: toIso(at(-1)) })}\n`);

	const { settings, state } = h.call('snapshot');
	assert.deepEqual(settings, { ...DEFAULT_SETTINGS, studyMinutes: 30, soundEnabled: false, dailyGoalMinutes: 90 }, 'time per session is on, the rest is as saved');
	assert.deepEqual([state.stretch, state.carriedMs, state.rounds], [null, 22 * MINUTE, 2]);

	const history = h.call('history', { names: true });
	assert.deepEqual(history.sessions, {});
	assert.equal(h.listReads, 0, 'no session is named in this history, so the app is not asked');
	const summary = summarize(history.entries, { now: h.clock, goalMinutes: 90 });
	assert.equal(summary.allTimeMs, 47 * MINUTE);
	assert.deepEqual(summary.bySession.all, { sessions: [], outsideMs: 0, unrecordedMs: 47 * MINUTE });
});

test('the files keep version 1 and the keys 0.1.0 reads', t => {
	const h = harness(t);
	h.study(0, 3, A);
	const open = h.disk('state.json');
	assert.equal(open.version, 1);
	assert.deepEqual(Object.keys(open.stretch), ['start', 'last', 'session']);
	h.clock = at(4);
	h.call('stop');
	assert.deepEqual(Object.keys(studyEntries(h)[0]), ['t', 'start', 'end', 'session']);
	const settings = h.disk('settings.json');
	assert.equal(settings.version, 1);
	assert.equal(settings.timePerSession, true);
	assert.deepEqual(Object.keys(settings), ['version', ...Object.keys(DEFAULT_SETTINGS)]);
});
