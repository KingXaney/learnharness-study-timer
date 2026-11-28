import assert from 'node:assert/strict';
import test from 'node:test';
import { MINUTE, toIso } from '../src/core/time.js';
import { createClient } from '../src/frontend/client.js';
import { at, createFixture } from './helpers/fixture.js';

function setup(t) {
	const fixture = createFixture(t);
	const client = createClient({ ctx: fixture.ctx, now: fixture.now, clientId: 'this-window' });
	const published = [];
	client.subscribe(() => published.push(client.view?.label ?? client.status));
	return { fixture, client, published };
}

test('the client starts out loading and becomes ready with a view', async t => {
	const { fixture, client, published } = setup(t);
	assert.equal(client.status, 'loading');
	assert.equal(client.view, null);
	assert.equal(client.summary(), null);

	await client.refresh();
	assert.equal(client.status, 'ready');
	assert.equal(client.view.phase, 'idle');
	assert.equal(client.view.label, 'Study 0m');
	assert.deepEqual(fixture.calls, [{ operation: 'snapshot', input: { client: 'this-window' } }]);
	assert.deepEqual(published, ['Study 0m']);
});

test('operations send instants, update the view and tell subscribers', async t => {
	const { fixture, client } = setup(t);
	await client.refresh();
	fixture.clock = at(1);
	await client.activity(at(0, 58));
	assert.deepEqual(fixture.calls.at(-1), { operation: 'activity', input: { last: toIso(at(0, 58)), client: 'this-window' } });
	assert.equal(client.view.phase, 'studying');

	await client.pause();
	assert.equal(client.view.phase, 'paused');
	await client.resume();
	assert.equal(client.view.phase, 'studying');
	await client.stop(null);
	assert.deepEqual(fixture.calls.at(-1), { operation: 'stop', input: { client: 'this-window' } });
	assert.equal(client.view.phase, 'idle');

	await client.startBreak();
	assert.equal(client.view.phase, 'onBreak');
	await client.endBreak();
	assert.equal(client.view.phase, 'studying');
	await client.snooze();
	assert.equal(client.snapshot.state.snoozeUntilMs, 5 * MINUTE);
	await client.skip();
	assert.equal(client.snapshot.state.rounds, 2);
	assert.deepEqual(fixture.operations().slice(-4), ['break-start', 'break-end', 'break-snooze', 'break-skip']);
});

test('calls reach the backend one at a time, in the order they were made', async t => {
	const { fixture, client } = setup(t);
	await client.refresh();
	let release;
	fixture.gate = new Promise(resolve => { release = resolve; });
	const first = client.activity(at(0));
	const second = client.stop(at(0));
	await fixture.settle();
	assert.deepEqual(fixture.operations().slice(1), ['activity'], 'the second call waits for the first');
	fixture.gate = null;
	release();
	await Promise.all([first, second]);
	assert.deepEqual(fixture.operations().slice(1), ['activity', 'stop']);
});

test('a failed call shows as an error and the next success clears it', async t => {
	const { fixture, client, published } = setup(t);
	fixture.fail = () => new Error('Could not read state.json: it is not valid JSON.');
	await assert.rejects(client.refresh(), /state\.json/);
	assert.equal(client.status, 'error');
	assert.equal(client.error, 'Could not read state.json: it is not valid JSON.');
	assert.equal(client.view, null);
	assert.deepEqual(published, ['error']);

	fixture.fail = null;
	await client.refresh();
	assert.equal(client.status, 'ready');
	assert.equal(client.error, null);
});

test('an error after a good snapshot keeps the last view but reports the error', async t => {
	const { fixture, client } = setup(t);
	await client.refresh();
	fixture.fail = () => new Error('Backend not reachable');
	await assert.rejects(client.pause(), /not reachable/);
	assert.equal(client.status, 'error');
	assert.equal(client.view.phase, 'idle', 'the last known state is still there');
});

test('a refused setting is reported to the caller without an error state', async t => {
	const { client } = setup(t);
	await client.refresh();
	await assert.rejects(client.saveSettings({ studyMinutes: 0 }), /Study interval/);
	assert.equal(client.status, 'ready');
	await client.saveSettings({ studyMinutes: 50 });
	assert.equal(client.snapshot.settings.studyMinutes, 50);
});

test('a change made in another window is picked up; the echo of an own change is not', async t => {
	const { fixture, client } = setup(t);
	await client.refresh();
	fixture.ctx.onNotification(event => client.handleNotification(event));

	fixture.backend('pause', { client: 'other-window' });
	await fixture.settle();
	assert.equal(client.view.phase, 'paused');

	const before = fixture.calls.length;
	await client.resume();
	await fixture.settle();
	assert.equal(fixture.calls.length, before + 1, 'no refetch for the echo');

	client.handleNotification({ pluginId: 'study-timer', topic: 'something-else', data: null });
	await fixture.settle();
	assert.equal(fixture.calls.length, before + 1);
});

test('the history is loaded on demand and reloaded when it grows', async t => {
	const { fixture, client } = setup(t);
	await client.refresh();
	assert.equal(client.history, null);
	assert.deepEqual(fixture.operations(), ['snapshot'], 'nobody asked for the history yet');

	const release = client.wantHistory();
	await fixture.settle();
	assert.equal(client.history.length, 1, 'the first goal entry');
	assert.deepEqual(fixture.operations(), ['snapshot', 'history']);

	fixture.clock = at(1);
	await client.activity(at(1));
	assert.deepEqual(fixture.operations().slice(2), ['activity'], 'an open stretch is not history');
	fixture.clock = at(3);
	await client.stop(null);
	await fixture.settle();
	assert.deepEqual(fixture.operations().slice(2), ['activity', 'stop', 'history']);
	assert.equal(client.history.length, 2);

	release();
	await client.activity(at(3));
	fixture.clock = at(4);
	await client.stop(null);
	await fixture.settle();
	assert.equal(fixture.operations().at(-1), 'stop', 'nobody wants the history any more');
});

test('the summary counts the open stretch and what has just gone idle', async t => {
	const { fixture, client } = setup(t);
	await client.refresh();
	client.wantHistory();
	await fixture.settle();
	fixture.clock = at(0);
	await client.activity(at(0));
	fixture.clock = at(3);
	await client.activity(at(3));
	fixture.clock = at(4);
	client.tick();
	assert.equal(client.summary().today.studyMs, 4 * MINUTE, 'the open stretch counts as it runs');

	fixture.clock = at(12); // idle since 3:00; the backend has not been asked since
	client.tick();
	assert.equal(client.view.phase, 'idle');
	assert.equal(client.summary().today.studyMs, 3 * MINUTE, 'the stretch ended at the last input');
	assert.equal(client.summary().today.goalMinutes, 60);
});

test('input seen by this page keeps the view alive between two pings', async t => {
	const { fixture, client, published } = setup(t);
	await client.refresh();
	fixture.clock = at(0);
	await client.activity(at(0));
	fixture.clock = at(7);
	client.noteInput(at(6, 50));
	client.tick();
	assert.equal(client.view.phase, 'studying');
	assert.equal(client.view.label, 'Study 7m');
	assert.equal(published.at(-1), 'Study 7m');
});

test('after dispose nothing is published any more', async t => {
	const { fixture, client, published } = setup(t);
	await client.refresh();
	const pending = client.pause();
	client.dispose();
	await pending.catch(() => {});
	await fixture.settle();
	client.tick();
	assert.deepEqual(published, ['Study 0m']);
});

test('a subscriber removed during a round is not called in that round', async t => {
	const { client } = setup(t);
	const calls = [];
	let removeSecond;
	client.subscribe(() => { calls.push('first'); removeSecond(); });
	removeSecond = client.subscribe(() => calls.push('second'));
	await client.refresh();
	assert.deepEqual(calls, ['first']);
});
