import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { activate } from '../src/backend/index.js';
import { openStore } from '../src/backend/store.js';
import { initialState } from '../src/core/engine.js';
import { DEFAULT_SETTINGS } from '../src/core/settings.js';
import { MINUTE, SECOND, toIso } from '../src/core/time.js';

const T0 = Date.UTC(2026, 10, 27, 14, 0, 0);
const at = (minutes, seconds = 0) => T0 + minutes * MINUTE + seconds * SECOND;
const OPERATIONS = ['activity', 'break-end', 'break-skip', 'break-snooze', 'break-start', 'history', 'pause', 'resume', 'settings-set', 'snapshot', 'stop'];

/** A plugin backend context with only the documented members this plugin uses. */
function harness(t, { prepare, options = {} } = {}) {
	const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'study-timer-backend-'));
	t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
	const dataDirectory = path.join(parent, 'data');
	prepare?.(dataDirectory);
	const handlers = new Map(), emitted = [], cleanups = [];
	const h = {
		dataDirectory, emitted, clock: T0,
		ctx: {
			manifest: { id: 'study-timer' }, directory: path.join(parent, 'dist'), dataDirectory, signal: new AbortController().signal,
			cleanup(dispose) { cleanups.push(dispose); },
			handle(name, handler) {
				assert.equal(handlers.has(name), false, `duplicate operation: ${name}`);
				handlers.set(name, handler);
				return () => handlers.delete(name);
			},
			events: { on: () => () => {}, emit(topic, data) { emitted.push({ topic, data }); } },
		},
		operations: () => [...handlers.keys()].sort(),
		call(name, input) { return handlers.get(name)(input); },
		/** Input once a minute from `from` to `to`. */
		study(from, to) { for (let minute = from; minute <= to; minute++) { h.clock = at(minute); h.call('activity', { last: toIso(at(minute)) }); } },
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
