import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openStore } from '../src/backend/store.js';
import { initialState } from '../src/core/engine.js';
import { DEFAULT_SETTINGS } from '../src/core/settings.js';
import { MINUTE, toIso } from '../src/core/time.js';

const T0 = Date.UTC(2026, 10, 27, 14, 0, 0);
const at = minutes => T0 + minutes * MINUTE;
const study = (from, to) => ({ t: 'study', start: toIso(at(from)), end: toIso(at(to)) });

function dataDirectory(t) {
	const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'study-timer-store-'));
	t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
	return path.join(parent, 'data'); // does not exist yet
}
const read = (directory, file) => fs.readFileSync(path.join(directory, file), 'utf8');
const json = (directory, file) => JSON.parse(read(directory, file));
const lines = directory => read(directory, 'log.jsonl').split('\n').filter(Boolean).map(line => JSON.parse(line));
const open = (directory, now = T0) => openStore(directory, { now: () => now });
/** Every file's bytes, to prove that nothing was written. */
const bytes = directory => Object.fromEntries(fs.readdirSync(directory).sort().map(name => [name, read(directory, name)]));

test('the first run creates the three files', t => {
	const directory = dataDirectory(t);
	const store = open(directory);
	assert.deepEqual(store.settings, { ...DEFAULT_SETTINGS });
	assert.deepEqual(store.state, initialState());
	assert.deepEqual(json(directory, 'settings.json'), { version: 1, ...DEFAULT_SETTINGS });
	assert.deepEqual(json(directory, 'state.json'), initialState());
	assert.deepEqual(lines(directory), [{ t: 'goal', at: toIso(T0), minutes: 60 }]);
	assert.deepEqual(fs.readdirSync(directory).sort(), ['log.jsonl', 'settings.json', 'state.json']);
});

test('opening again reads what was saved and adds nothing', t => {
	const directory = dataDirectory(t);
	const first = open(directory);
	first.saveSettings({ ...DEFAULT_SETTINGS, studyMinutes: 50 });
	first.saveState({ ...initialState(), paused: true, rounds: 2 });
	first.append([study(0, 10)]);

	const second = open(directory, at(60));
	assert.equal(second.settings.studyMinutes, 50);
	assert.equal(second.state.paused, true);
	assert.equal(second.state.rounds, 2);
	assert.deepEqual(second.readLog(), [{ t: 'goal', at: toIso(T0), minutes: 60 }, study(0, 10)]);
});

test('saving replaces a whole file and leaves no temporary file behind', t => {
	const directory = dataDirectory(t);
	const store = open(directory);
	for (let rounds = 1; rounds <= 5; rounds++) store.saveState({ ...initialState(), rounds });
	assert.equal(store.state.rounds, 5);
	assert.equal(json(directory, 'state.json').rounds, 5);
	assert.deepEqual(fs.readdirSync(directory).sort(), ['log.jsonl', 'settings.json', 'state.json']);
});

test('the log is appended to, one JSON object per line, and read back in time order', t => {
	const directory = dataDirectory(t);
	const store = open(directory);
	store.append([study(20, 30)]);
	store.append([study(0, 10), { t: 'skip', at: toIso(at(10)), kind: 'short' }]);
	store.append([]);
	assert.equal(read(directory, 'log.jsonl').endsWith('\n'), true);
	assert.equal(lines(directory).length, 4, 'earlier lines are never rewritten');
	assert.deepEqual(store.readLog().map(entry => entry.t), ['goal', 'study', 'skip', 'study']);
});

test('a torn last line is skipped, and the next entry starts on a line of its own', t => {
	const directory = dataDirectory(t);
	const store = open(directory);
	store.append([study(0, 10)]);
	fs.appendFileSync(path.join(directory, 'log.jsonl'), '{"t":"study","start":"2026-11-27T14:2');
	assert.deepEqual(store.readLog().map(entry => entry.t), ['goal', 'study']);

	store.append([study(40, 50)]);
	assert.deepEqual(store.readLog(), [{ t: 'goal', at: toIso(T0), minutes: 60 }, study(0, 10), study(40, 50)]);
});

test('lines this version cannot use are skipped on reading and left in the file', t => {
	const directory = dataDirectory(t);
	const store = open(directory);
	fs.appendFileSync(path.join(directory, 'log.jsonl'), 'not json\n{"t":"mystery","at":"2026-11-27T14:00:00.000Z"}\n[1,2]\n');
	store.append([study(0, 10)]);
	assert.deepEqual(store.readLog().map(entry => entry.t), ['goal', 'study']);
	assert.match(read(directory, 'log.jsonl'), /mystery/);
});

test('two study entries with one start are read as one, the longest', t => {
	const directory = dataDirectory(t);
	const store = open(directory);
	store.append([study(0, 10)]);
	store.append([study(0, 12)]);
	assert.deepEqual(store.readLog().filter(entry => entry.t === 'study'), [study(0, 12)]);
});

test('files from a newer version are refused and not touched', t => {
	for (const file of ['settings.json', 'state.json']) {
		const directory = dataDirectory(t);
		open(directory);
		const newer = { ...json(directory, file), version: 2, shape: 'unknown' };
		fs.writeFileSync(path.join(directory, file), JSON.stringify(newer));
		const before = bytes(directory);
		assert.throws(() => open(directory, at(5)), /newer version of Study Timer/);
		assert.deepEqual(bytes(directory), before);
	}
});

test('a damaged file is an error, never a silent reset', t => {
	const cases = [
		['settings.json', '{"version":1,"studyMinutes":'],
		['settings.json', JSON.stringify({ version: 1, studyMinutes: 9999 })],
		['settings.json', JSON.stringify({ studyMinutes: 25 })],
		['state.json', 'garbage'],
		['state.json', JSON.stringify({ ...initialState(), rounds: -3 })],
		['state.json', JSON.stringify({ ...initialState(), version: 'one' })],
	];
	for (const [file, content] of cases) {
		const directory = dataDirectory(t);
		open(directory);
		fs.writeFileSync(path.join(directory, file), content);
		const before = bytes(directory);
		assert.throws(() => open(directory, at(5)), new RegExp(`Could not read ${file.replace('.', '\\.')}`), `${file}: ${content}`);
		assert.deepEqual(bytes(directory), before);
	}
});

test('a missing state file starts a fresh working state and keeps the history', t => {
	const directory = dataDirectory(t);
	const first = open(directory);
	first.append([study(0, 10)]);
	first.saveState({ ...initialState(), rounds: 3 });
	fs.rmSync(path.join(directory, 'state.json'));

	const second = open(directory, at(30));
	assert.deepEqual(second.state, initialState());
	assert.equal(second.readLog().length, 2, 'no second goal entry');
});

test('a missing settings file restores the defaults and records the default goal', t => {
	const directory = dataDirectory(t);
	const first = open(directory);
	first.saveSettings({ ...DEFAULT_SETTINGS, dailyGoalMinutes: 120 });
	first.append([{ t: 'goal', at: toIso(at(1)), minutes: 120 }]);
	fs.rmSync(path.join(directory, 'settings.json'));

	const second = open(directory, at(30));
	assert.equal(second.settings.dailyGoalMinutes, 60);
	assert.deepEqual(second.readLog().at(-1), { t: 'goal', at: toIso(at(30)), minutes: 60 });
});

test('folders the host keeps in the data directory are left alone', t => {
	const directory = dataDirectory(t);
	fs.mkdirSync(path.join(directory, 'agents'), { recursive: true });
	fs.mkdirSync(path.join(directory, 'tasks'));
	open(directory);
	assert.deepEqual(fs.readdirSync(directory).sort(), ['agents', 'log.jsonl', 'settings.json', 'state.json', 'tasks']);
});
