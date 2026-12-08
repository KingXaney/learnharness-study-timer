import assert from 'node:assert/strict';
import test from 'node:test';
import { MINUTE, SECOND, toIso } from '../src/core/time.js';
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
	assert.deepEqual(fixture.calls, [{ operation: 'snapshot', input: { session: null, client: 'this-window' } }]);
	assert.deepEqual(published, ['Study 0m']);
});

test('operations send instants, update the view and tell subscribers', async t => {
	const { fixture, client } = setup(t);
	await client.refresh();
	fixture.clock = at(1);
	await client.activity(at(0, 58));
	assert.deepEqual(fixture.calls.at(-1), { operation: 'activity', input: { last: toIso(at(0, 58)), session: null, client: 'this-window' } });
	assert.equal(client.view.phase, 'studying');

	await client.pause();
	assert.equal(client.view.phase, 'paused');
	await client.resume();
	assert.equal(client.view.phase, 'studying');
	await client.stop(null);
	assert.deepEqual(fixture.calls.at(-1), { operation: 'stop', input: { session: null, client: 'this-window' } });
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

/** Makes reads of the history fail and counts them. After `cap` reads they work
 * again, so that a client that asks in a loop fails its test instead of hanging it. */
function failingHistory(fixture, cap = 25) {
	const reads = { count: 0 };
	fixture.fail = operation => (operation === 'history' && ++reads.count <= cap ? new Error('Could not read log.jsonl: permission denied.') : null);
	return reads;
}

test('a history that cannot be read is asked for once, not again and again', async t => {
	const { fixture, client } = setup(t);
	await client.refresh();
	const reads = failingHistory(fixture);
	client.wantHistory();
	await fixture.settle();
	assert.equal(reads.count, 1, 'one read, and no second one by itself');
	assert.equal(client.status, 'error');
	assert.equal(client.error, 'Could not read log.jsonl: permission denied.');
	assert.equal(client.history, null);
	assert.equal(client.view.phase, 'idle', 'the last known state is still there');

	client.tick();
	await fixture.settle();
	assert.equal(reads.count, 1, 'time passing does not ask again');
});

test('after a failed read the next call that succeeds asks for the history once more', async t => {
	const { fixture, client } = setup(t);
	await client.refresh();
	const reads = failingHistory(fixture);
	client.wantHistory();
	await fixture.settle();

	await client.refresh(); // what Retry does; an activity report does the same
	await fixture.settle();
	assert.equal(reads.count, 2, 'one more read, and again no loop');
	assert.equal(client.status, 'error');

	fixture.fail = null;
	await client.refresh();
	await fixture.settle();
	assert.equal(client.status, 'ready');
	assert.equal(client.error, null);
	assert.equal(client.history.length, 1, 'the first goal entry');
	assert.deepEqual(fixture.operations(), ['snapshot', 'history', 'snapshot', 'history', 'snapshot', 'history']);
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

// ─── Time per session ────────────────────────────────────────────────────────

const A = 'chat_mb2k1x9q_1a2b3c4d', B = 'chat_mb2k2z00_9f8e7d6c';
/** One item of the app's session list. */
const listed = (id, title, kind = 'teach') => ({ id, title, kind, messageCount: 3, busy: false, compacting: false });
const NOTHING = { sessions: [], outsideMs: 0, unrecordedMs: 0 };

test('the place of a window is the session its address shows', t => {
	const { fixture, client } = setup(t);
	assert.equal(client.place(), null, 'the home page');
	fixture.pathname = `/chat/${A}`;
	assert.equal(client.place(), A, 'read again on every call: the app changes pages without loading the plugin again');
	for (const pathname of ['/chat/new', '/settings', '/plugins/study-timer/history']) {
		fixture.pathname = pathname;
		assert.equal(client.place(), null, pathname);
	}
});

test('an address that cannot be read is outside sessions', t => {
	const { fixture, client } = setup(t);
	fixture.pathname = () => { throw new Error('No address in this window.'); };
	assert.equal(client.place(), null);
	fixture.pathname = () => undefined;
	assert.equal(client.place(), null);
});

test('every call says where the window is', async t => {
	const { fixture, client } = setup(t);
	fixture.pathname = `/chat/${A}`;
	await client.refresh();
	fixture.clock = at(1);
	await client.activity(at(1));
	await client.pause();
	await client.resume();
	await client.startBreak();
	await client.endBreak();
	await client.snooze();
	await client.skip();
	await client.saveSettings({ studyMinutes: 30 });
	await client.stop(at(1));
	client.wantHistory();
	await fixture.settle();
	assert.deepEqual(fixture.operations(), ['snapshot', 'activity', 'pause', 'resume', 'break-start', 'break-end', 'break-snooze', 'break-skip', 'settings-set', 'stop', 'history']);
	for (const call of fixture.calls) assert.equal(call.input.session, A, call.operation);

	fixture.pathname = '/';
	await client.refresh();
	assert.equal(fixture.calls.at(-1).input.session, null);
});

test('a call carries the place the window was in when the call was made', async t => {
	const { fixture, client } = setup(t);
	await client.refresh();
	let release;
	fixture.gate = new Promise(resolve => { release = resolve; });
	fixture.pathname = `/chat/${A}`;
	fixture.clock = at(1);
	const first = client.activity(at(1)); // held at the bridge
	const second = client.activity(at(1)); // waits for its turn
	fixture.pathname = `/chat/${B}`; // the learner moves on before the second call leaves
	fixture.gate = null;
	release();
	await Promise.all([first, second]);
	assert.deepEqual(fixture.calls.slice(1).map(call => call.input.session), [A, A]);
});

test('titles are asked for only while a list wants them, in the same call as the history', async t => {
	const { fixture, client } = setup(t);
	fixture.sessions = [listed(A, 'Linear algebra: eigenvalues'), listed(B, 'Practice: integrals', 'practice')];
	fixture.study(0, 3, A);
	fixture.clock = at(4);
	fixture.backend('stop', { client: 'other-window' });
	await client.refresh();

	const plain = client.wantHistory();
	await fixture.settle();
	assert.equal(fixture.calls.at(-1).operation, 'history');
	assert.equal(Object.hasOwn(fixture.calls.at(-1).input, 'names'), false);
	assert.equal(client.sessions, undefined, 'nobody asked for titles');
	assert.equal(fixture.listReads, 0);

	const named = client.wantHistory({ names: true });
	await fixture.settle();
	assert.equal(fixture.calls.at(-1).operation, 'history');
	assert.equal(fixture.calls.at(-1).input.names, true);
	assert.deepEqual(client.sessions, { [A]: { title: 'Linear algebra: eigenvalues', kind: 'teach' } });
	assert.equal(client.history.filter(entry => entry.t === 'study').length, 1, 'the same answer holds the history');
	assert.equal(fixture.listReads, 1);

	const asked = fixture.calls.length;
	client.tick();
	await fixture.settle();
	assert.equal(fixture.calls.length, asked, 'nothing is asked again while nothing changed');

	named(); // the list is gone
	named(); // releasing twice counts once
	assert.equal(client.sessions, undefined, 'titles are not kept when no list shows them');
	fixture.clock = at(5);
	await client.activity(at(5));
	fixture.clock = at(6);
	await client.stop(null);
	await fixture.settle();
	assert.equal(fixture.calls.at(-1).operation, 'history');
	assert.equal(Object.hasOwn(fixture.calls.at(-1).input, 'names'), false, 'the history alone is read again');
	assert.equal(fixture.listReads, 1);
	plain();
});

test('titles asked for while a read fails come with the next read that works', async t => {
	const { fixture, client } = setup(t);
	fixture.sessions = [listed(A, 'Linear algebra: eigenvalues')];
	fixture.study(0, 3, A);
	fixture.clock = at(4);
	fixture.backend('stop', { client: 'other-window' });
	await client.refresh();
	const reads = failingHistory(fixture);
	client.wantHistory();
	client.wantHistory({ names: true });
	await fixture.settle();
	assert.equal(reads.count, 1, 'two lists, one read');
	assert.equal(client.sessions, undefined);

	fixture.fail = null;
	await client.refresh();
	await fixture.settle();
	assert.deepEqual(client.sessions, { [A]: { title: 'Linear algebra: eigenvalues', kind: 'teach' } });
	assert.deepEqual(fixture.operations(), ['snapshot', 'history', 'snapshot', 'history'], 'one read brings the history and the titles');
	assert.equal(fixture.calls.at(-1).input.names, true);
});

test('a rename and a deletion in the app are followed while a list wants titles', async t => {
	const { fixture, client } = setup(t);
	fixture.ctx.onNotification(event => client.handleNotification(event));
	fixture.sessions = [listed(A, 'Linear algebra')];
	fixture.study(0, 3, A);
	await client.refresh();
	client.wantHistory({ names: true });
	await fixture.settle();
	assert.deepEqual(client.sessions, { [A]: { title: 'Linear algebra', kind: 'teach' } }, 'the session of the running stretch');

	fixture.sessions = [listed(A, 'Eigenvalues and eigenvectors')];
	fixture.appEvent({ type: 'chats-changed' });
	await fixture.settle();
	assert.deepEqual(client.sessions, { [A]: { title: 'Eigenvalues and eigenvectors', kind: 'teach' } });

	fixture.sessions = [];
	fixture.appEvent({ type: 'chats-changed' });
	await fixture.settle();
	assert.deepEqual(client.sessions, {});

	const asked = fixture.calls.length;
	fixture.appEvent({ type: 'turn-settled', chatId: A });
	await fixture.settle();
	assert.equal(fixture.calls.length, asked, 'another event of the app asks nothing');
});

test('titles that cannot be read are null, once, and the history is still there', async t => {
	const { fixture, client } = setup(t);
	fixture.study(0, 3, A);
	fixture.sessions = () => { throw new Error('EACCES: permission denied'); };
	await client.refresh();
	client.wantHistory({ names: true });
	await fixture.settle();
	assert.equal(client.sessions, null);
	assert.equal(client.status, 'ready');
	assert.equal(client.summary().today.studyMs, 3 * MINUTE);
	assert.equal(fixture.operations().filter(operation => operation === 'history').length, 1, 'not asked over and over');
});

test('with the setting off a request for titles gets none and is not repeated', async t => {
	const { fixture, client } = setup(t);
	fixture.sessions = [listed(A, 'Linear algebra')];
	fixture.backend('settings-set', { patch: { timePerSession: false } });
	await client.refresh();
	client.wantHistory({ names: true });
	await fixture.settle();
	client.tick();
	await fixture.settle();
	assert.equal(client.sessions, null);
	assert.equal(fixture.operations().filter(operation => operation === 'history').length, 1);
	assert.equal(fixture.listReads, 0);
});

test('the summary counts the running stretch, and one that has just gone idle, under its session', async t => {
	const { fixture, client } = setup(t);
	fixture.pathname = `/chat/${A}`;
	await client.refresh();
	client.wantHistory();
	await fixture.settle();
	assert.deepEqual(client.summary().bySession.today, NOTHING);

	fixture.clock = at(0);
	await client.activity(at(0));
	fixture.clock = at(3);
	await client.activity(at(3));
	fixture.clock = at(4);
	client.tick();
	assert.deepEqual(client.summary().bySession.today, { ...NOTHING, sessions: [{ id: A, ms: 4 * MINUTE }] });
	assert.equal(client.summary().today.studyMs, 4 * MINUTE);

	fixture.clock = at(12); // idle since 3:00; the backend has not been asked since
	client.tick();
	assert.deepEqual(client.summary().bySession.today, { ...NOTHING, sessions: [{ id: A, ms: 3 * MINUTE }] });
});

test('after a move the totals stay whole while the history is read again', async t => {
	const { fixture, client } = setup(t);
	fixture.pathname = `/chat/${A}`;
	await client.refresh();
	client.wantHistory();
	await fixture.settle();
	fixture.clock = at(0);
	await client.activity(at(0));
	fixture.clock = at(5);
	await client.activity(at(5));

	let release;
	fixture.gate = operation => (operation === 'history' ? new Promise(resolve => { release = resolve; }) : null);
	fixture.pathname = '/'; // the learner goes to the home page
	fixture.clock = at(6);
	await client.activity(at(6)); // the backend ends the stretch in A and starts one outside sessions
	await fixture.settle();
	assert.equal(client.snapshot.state.stretch.session, null);
	assert.equal(fixture.operations().at(-1), 'history', 'the history is asked for and has not arrived');
	assert.equal(client.history.filter(entry => entry.t === 'study').length, 0);
	fixture.clock = at(6, 1);
	client.tick();
	assert.equal(client.summary().today.studyMs, 6 * MINUTE + SECOND, 'the six minutes in A are not missing in between');

	fixture.gate = null;
	release();
	await fixture.settle();
	assert.equal(client.summary().today.studyMs, 6 * MINUTE + SECOND);
	assert.deepEqual(client.summary().bySession.today, { sessions: [{ id: A, ms: 6 * MINUTE }], outsideMs: SECOND, unrecordedMs: 0 });
});
