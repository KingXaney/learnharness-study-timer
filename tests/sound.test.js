import assert from 'node:assert/strict';
import test from 'node:test';
import { MINUTE } from '../src/core/time.js';
import { createClient } from '../src/frontend/client.js';
import { createSound } from '../src/frontend/sound.js';
import { at, createFixture } from './helpers/fixture.js';

/** Just enough of the Web Audio API to see which notes were asked for. */
function audio() {
	const contexts = [];
	class AudioContext {
		constructor() { this.currentTime = 1; this.destination = {}; this.notes = []; this.resumed = 0; contexts.push(this); }
		resume() { this.resumed++; return Promise.resolve(); }
		createOscillator() {
			const context = this;
			return { type: '', frequency: { value: 0 }, connect() {}, start() { context.notes.push(this.frequency.value); }, stop() {} };
		}
		createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
	}
	return { AudioContext, contexts, notes: () => contexts.flatMap(context => context.notes) };
}

function setup(t, win) {
	const fixture = createFixture(t);
	const client = createClient({ ctx: fixture.ctx, now: fixture.now, clientId: 'this-window' });
	const sound = createSound({ win, client });
	return { fixture, client, sound };
}

test('a break coming due while the page watches plays two falling notes', async t => {
	const speakers = audio();
	const { fixture, client } = setup(t, speakers);
	fixture.study(0, 24);
	await client.refresh();
	assert.deepEqual(speakers.notes(), []);

	fixture.clock = at(25);
	client.noteInput(at(25));
	client.tick();
	assert.equal(client.view.phase, 'breakDue');
	const notes = speakers.notes();
	assert.equal(notes.length, 2);
	assert.ok(notes[0] > notes[1], 'falling');
	assert.equal(speakers.contexts[0].resumed, 1);
});

test('the end of the countdown plays two rising notes', async t => {
	const speakers = audio();
	const { fixture, client } = setup(t, speakers);
	fixture.study(0, 25);
	await client.refresh();
	await client.startBreak();
	const before = speakers.notes().length;
	fixture.clock += 5 * MINUTE;
	client.tick();
	assert.equal(client.view.phase, 'breakOver');
	const notes = speakers.notes().slice(before);
	assert.equal(notes.length, 2);
	assert.ok(notes[0] < notes[1], 'rising');
});

test('a page that opens while a break is already due or over stays quiet', async t => {
	const speakers = audio();
	const due = setup(t, speakers);
	due.fixture.study(0, 26);
	await due.client.refresh();
	assert.equal(due.client.view.phase, 'breakDue');

	const over = setup(t, speakers);
	over.fixture.study(0, 25);
	over.fixture.backend('break-start', {});
	over.fixture.clock += 9 * MINUTE;
	await over.client.refresh();
	assert.equal(over.client.view.phase, 'breakOver');
	assert.deepEqual(speakers.notes(), []);
});

test('with sound off nothing plays', async t => {
	const speakers = audio();
	const { fixture, client } = setup(t, speakers);
	await client.refresh();
	await client.saveSettings({ soundEnabled: false });
	fixture.study(0, 24);
	await client.refresh();
	fixture.clock = at(25);
	client.noteInput(at(25));
	client.tick();
	assert.equal(client.view.phase, 'breakDue');
	assert.deepEqual(speakers.contexts, []);
});

test('after a snooze the reminder chimes again, through the same audio context', async t => {
	const speakers = audio();
	const { fixture, client } = setup(t, speakers);
	fixture.study(0, 24);
	await client.refresh();
	fixture.clock = at(25);
	client.noteInput(at(25));
	client.tick();
	await client.snooze();
	assert.equal(client.view.phase, 'studying');
	fixture.study(26, 30);
	await client.refresh();
	assert.equal(client.view.phase, 'breakDue');
	assert.equal(speakers.notes().length, 4);
	assert.equal(speakers.contexts.length, 1);
});

test('coming back from an error straight into a due break is treated like opening the page', async t => {
	const speakers = audio();
	const { fixture, client } = setup(t, speakers);
	fixture.study(0, 20);
	await client.refresh();
	fixture.fail = () => new Error('Backend not reachable');
	await client.refresh().catch(() => {});
	fixture.fail = null;
	fixture.study(21, 26);
	await client.refresh();
	assert.equal(client.view.phase, 'breakDue');
	assert.deepEqual(speakers.notes(), []);
});

test('a browser without audio, or one that refuses it, changes nothing else', async t => {
	for (const win of [{}, { AudioContext: class { constructor() { throw new Error('NotAllowedError'); } } }]) {
		const { fixture, client } = setup(t, win);
		fixture.study(0, 24);
		await client.refresh();
		fixture.clock = at(25);
		client.noteInput(at(25));
		assert.doesNotThrow(() => client.tick());
		assert.equal(client.view.phase, 'breakDue');
	}
});

test('after dispose nothing plays', async t => {
	const speakers = audio();
	const { fixture, client, sound } = setup(t, speakers);
	fixture.study(0, 24);
	await client.refresh();
	sound.dispose();
	fixture.clock = at(25);
	client.noteInput(at(25));
	client.tick();
	assert.deepEqual(speakers.contexts, []);
});
