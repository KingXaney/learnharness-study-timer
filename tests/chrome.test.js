import assert from 'node:assert/strict';
import test from 'node:test';
import { SECOND } from '../src/core/time.js';
import { ACTION_ID, createChrome } from '../src/frontend/chrome.js';
import { createClient } from '../src/frontend/client.js';
import { at, createFixture } from './helpers/fixture.js';

function setup(t) {
	const fixture = createFixture(t);
	const client = createClient({ ctx: fixture.ctx, now: fixture.now, clientId: 'this-window' });
	const opened = [];
	const chrome = createChrome({ ctx: fixture.ctx, client, onOpen: () => opened.push('panel') });
	const name = () => fixture.actions.get(ACTION_ID)?.name;
	return { fixture, client, chrome, opened, name };
}

test('one action is registered and placed in the sidebar and the lesson top bar', t => {
	const { fixture, name } = setup(t);
	assert.equal(fixture.actions.size, 1);
	assert.equal(name(), 'Study Timer', 'before the first snapshot');
	assert.match(fixture.actions.get(ACTION_ID).icon, /^<svg[\s\S]*<\/svg>$/);
	assert.deepEqual([...fixture.placements.values()], [
		{ id: 'sidebar', actionId: ACTION_ID, location: 'sidebar' },
		{ id: 'session-top-bar', actionId: ACTION_ID, location: 'top-bar', sessions: ['teaching', 'practice'] },
	]);
});

test('the label follows the state by registering the action again under the same id', async t => {
	const { fixture, client, name } = setup(t);
	await client.refresh();
	assert.equal(name(), 'Study 0m');
	assert.deepEqual(fixture.actionLog, [
		{ type: 'register', id: ACTION_ID, name: 'Study Timer' },
		{ type: 'unregister', id: ACTION_ID, name: 'Study Timer' },
		{ type: 'register', id: ACTION_ID, name: 'Study 0m' },
	]);
	assert.equal(fixture.placements.size, 2, 'the placements stay as they are');
});

test('the action is only registered again when the text changes', async t => {
	const { fixture, client, name } = setup(t);
	await client.refresh();
	fixture.clock = at(0);
	await client.activity(at(0));
	const before = fixture.actionLog.length;
	for (let second = 1; second < 60; second++) { fixture.clock = at(0, second); client.noteInput(fixture.clock); client.tick(); }
	assert.equal(fixture.actionLog.length, before, 'fifty-nine ticks, same minute, no registration');

	fixture.clock = at(1);
	client.noteInput(fixture.clock);
	client.tick();
	assert.equal(name(), 'Study 1m');
	assert.equal(fixture.actionLog.length, before + 2);
});

test('every state reaches the button', async t => {
	const { fixture, client, name } = setup(t);
	fixture.study(0, 24);
	await client.refresh();
	assert.equal(name(), 'Study 24m');

	await client.pause();
	assert.equal(name(), 'Paused');
	await client.resume();

	fixture.study(25, 50);
	await client.refresh();
	assert.equal(name(), 'Break due');

	await client.startBreak();
	assert.equal(name(), 'Break 5m');
	fixture.clock += 4 * 60 * SECOND + 10 * SECOND;
	client.tick();
	assert.equal(name(), 'Break 1m');
	fixture.clock += 60 * SECOND;
	client.tick();
	assert.equal(name(), 'Break over');
});

test('when the backend cannot be reached the button falls back to its plain name', async t => {
	const { fixture, client, name } = setup(t);
	await client.refresh();
	fixture.fail = () => new Error('Backend not reachable');
	await client.refresh().catch(() => {});
	assert.equal(name(), 'Study Timer');
	fixture.fail = null;
	await client.refresh();
	assert.equal(name(), 'Study 0m');
});

test('running the action opens the panel', async t => {
	const { fixture, client, opened } = setup(t);
	await client.refresh();
	fixture.actions.get(ACTION_ID).run({ placement: 'sidebar', surface: 'sidebar' });
	assert.deepEqual(opened, ['panel']);
});

test('dispose removes the action and its placements and stops following the state', async t => {
	const { fixture, client, chrome } = setup(t);
	await client.refresh();
	chrome.dispose();
	assert.equal(fixture.actions.size, 0);
	assert.equal(fixture.placements.size, 0);
	await client.pause();
	assert.equal(fixture.actions.size, 0);
});
