import assert from 'node:assert/strict';
import test from 'node:test';
import { MINUTE, toIso } from '../src/core/time.js';
import { createClient } from '../src/frontend/client.js';
import { mountPage } from '../src/frontend/page.js';
import { at, createFixture } from './helpers/fixture.js';

const DAY = 24 * 60;

async function setup(t, { prepare, ready = true } = {}) {
	const fixture = createFixture(t);
	prepare?.(fixture);
	const client = createClient({ ctx: fixture.ctx, now: fixture.now, clientId: 'this-window' });
	const container = fixture.document.createElement('div');
	fixture.document.body.append(container);
	const mount = new AbortController();
	mountPage({ ctx: fixture.ctx, client, doc: fixture.document, container, signal: mount.signal, locale: 'en-GB' });
	if (ready) { await client.refresh(); await fixture.settle(); }
	const all = selector => [...container.querySelectorAll(selector)];
	const card = name => fixture.text(container.querySelector(`[data-card="${name}"]`));
	/** The rows of the table of days. The page has a second table, By session: `sessionRows`. */
	const rows = () => all('[data-part="days"] tbody tr').map(row => [...row.children].map(cell => cell.textContent));
	const sessionRows = () => all('[data-part="sessions"] tbody tr').map(row => [...row.children].map(cell => cell.textContent));
	const shown = name => { const node = container.querySelector(`[data-part="${name}"]`); return Boolean(node) && !node.hasAttribute('hidden'); };
	return { fixture, client, container, mount, all, card, rows, sessionRows, shown };
}

/** Tuesday to Friday, the test's today: 45 min, 61 min and a break, 60 min and a skip, 30 min. */
function fourDays(fixture) {
	fixture.session(at(-3 * DAY), 45);
	fixture.backend('stop', {});
	fixture.session(at(-2 * DAY), 61);
	fixture.backend('break-start', {});
	fixture.clock += 5 * MINUTE;
	fixture.backend('break-end', {});
	fixture.backend('stop', {});
	fixture.session(at(-1 * DAY), 60);
	fixture.backend('break-skip', {});
	fixture.backend('stop', {});
	fixture.session(at(0), 30);
	fixture.backend('stop', {});
	fixture.clock = at(40);
}

test('before the first snapshot the page says it is loading', async t => {
	const { container, shown, fixture } = await setup(t, { ready: false });
	assert.match(fixture.text(container), /Loading…/);
	assert.equal(shown('cards'), false);
	assert.equal(shown('chart'), false);
	assert.equal(shown('days'), false);
	assert.equal(shown('empty'), false);
});

test('with nothing recorded the totals read zero and a sentence explains why', async t => {
	const { container, card, shown, fixture } = await setup(t);
	assert.equal(card('today'), 'Today 0 min of 1 h goal 0 breaks taken, 0 skipped');
	assert.equal(card('week'), 'Last 7 days 0 min');
	assert.equal(card('all'), 'All time 0 min');
	assert.equal(card('streak'), 'Streak 0 days Today\'s goal not met yet');
	assert.equal(shown('empty'), true);
	assert.equal(container.querySelector('[data-part="empty"]').textContent,
		'No study time recorded yet. Study Timer counts by itself while this window is in focus and you are active.');
	assert.equal(shown('chart'), false);
	assert.equal(shown('days'), false);
	assert.deepEqual(fixture.buttons(container), ['Pause', 'Take a break now']);
});

test('recorded days fill the totals', async t => {
	const { card, shown } = await setup(t, { prepare: fourDays });
	assert.equal(card('today'), 'Today 30 min of 1 h goal 0 breaks taken, 0 skipped');
	assert.equal(card('week'), 'Last 7 days 3 h 16 min');
	assert.equal(card('all'), 'All time 3 h 16 min');
	assert.equal(card('streak'), 'Streak 2 days Today\'s goal not met yet');
	assert.equal(shown('empty'), false);
	assert.equal(shown('chart'), true);
	assert.equal(shown('days'), true);
});

test('the goal bar shows how far today has come', async t => {
	const { container } = await setup(t, { prepare: fourDays });
	const meter = container.querySelector('[data-card="today"] progress');
	assert.equal(meter.getAttribute('max'), '1');
	assert.equal(meter.getAttribute('value'), '0.5');
	assert.equal(meter.getAttribute('aria-label'), 'Progress toward today\'s goal');
});

test('the table lists every day with study time, newest first', async t => {
	const { container, rows } = await setup(t, { prepare: fourDays });
	assert.deepEqual([...container.querySelectorAll('[data-part="days"] thead th')].map(cell => cell.textContent), ['Day', 'Study', 'Breaks', 'Goal']);
	assert.deepEqual(rows(), [
		['Fri 27 Nov', '30 min', '0 taken, 0 skipped', 'Not met'],
		['Thu 26 Nov', '1 h', '0 taken, 1 skipped', 'Goal met'],
		['Wed 25 Nov', '1 h 01 min', '1 taken, 0 skipped', 'Goal met'],
		['Tue 24 Nov', '45 min', '0 taken, 0 skipped', 'Not met'],
	]);
	assert.equal(container.querySelector('[data-part="days"] tbody tr th').getAttribute('scope'), 'row');
	assert.equal(container.querySelector('[data-part="days"] table caption').textContent, 'Days');
});

test('the chart is one image with a summary, fourteen bars and a goal line', async t => {
	const { container, all } = await setup(t, { prepare: fourDays });
	const svg = container.querySelector('[data-part="chart"] svg');
	assert.equal(svg.getAttribute('role'), 'img');
	assert.equal(svg.getAttribute('aria-label'), 'Study time over the last 14 days: 3 h 16 min in total. Longest day: Wed 25 Nov, 1 h 01 min.');
	const bars = all('[data-part="chart"] rect[data-day]');
	assert.equal(bars.length, 14);
	assert.deepEqual(bars.slice(-4).map(bar => bar.querySelector('title').textContent),
		['Tue 24 Nov: 45 min', 'Wed 25 Nov: 1 h 01 min', 'Thu 26 Nov: 1 h', 'Fri 27 Nov: 30 min']);
	assert.equal(bars[0].getAttribute('data-day'), '2026-11-14');
	assert.equal(bars[0].getAttribute('height'), '0');
	const heights = bars.slice(-4).map(bar => Number(bar.getAttribute('height')));
	assert.ok(heights[1] > heights[2] && heights[2] > heights[0] && heights[0] > heights[3], 'taller bars for longer days');
	assert.equal(bars.at(-1).getAttribute('class'), 'st-bar st-bar-today');
	assert.equal(all('[data-part="chart"] line[data-goal]').length, 1);
});

test('day labels sit under the chart as text of a fixed size, not inside the drawing', async t => {
	const { container, all, fixture } = await setup(t, { prepare: fourDays });
	assert.equal(all('[data-part="chart"] svg text').length, 0, 'text inside the drawing would shrink with it');
	const labels = container.querySelector('[data-part="chart"] ol');
	assert.equal(labels.getAttribute('aria-hidden'), 'true', 'the summary and the table already say this');
	const days = all('[data-part="chart"] ol li');
	assert.equal(days.length, 14);
	assert.deepEqual(days.slice(-2).map(day => fixture.text(day)), ['T 26', 'F 27']);
	assert.equal(days.at(-1).getAttribute('class'), 'st-chart-day st-chart-day-today');
	assert.equal(days[0].getAttribute('class'), 'st-chart-day');
});

test('the table keeps its meaning when a narrow layout stacks its rows', async t => {
	const { container, all } = await setup(t, { prepare: fourDays });
	const days = selector => [...container.querySelector('[data-part="days"]').querySelectorAll(selector)];
	assert.equal(container.querySelector('[data-part="days"] table').getAttribute('role'), 'table');
	assert.deepEqual(days('thead, tbody').map(group => group.getAttribute('role')), ['rowgroup', 'rowgroup']);
	assert.ok(days('tr').every(row => row.getAttribute('role') === 'row'));
	assert.ok(days('thead th').every(cell => cell.getAttribute('role') === 'columnheader'));
	assert.ok(days('tbody th').every(cell => cell.getAttribute('role') === 'rowheader'));
	assert.ok(days('tbody td').every(cell => cell.getAttribute('role') === 'cell'));
	assert.equal(days('tbody tr').length, 4);
});

test('while studying, today grows on the page', async t => {
	const { fixture, client, card, rows } = await setup(t, { prepare: fourDays });
	fixture.clock = at(41);
	await client.activity(at(41));
	fixture.clock = at(51);
	client.noteInput(at(51));
	client.tick();
	assert.equal(card('today'), 'Today 40 min of 1 h goal 0 breaks taken, 0 skipped');
	assert.deepEqual(rows()[0], ['Fri 27 Nov', '40 min', '0 taken, 0 skipped', 'Not met']);
});

test('meeting the goal today is said in words and extends the streak', async t => {
	const { fixture, client, card, rows } = await setup(t, { prepare: fourDays });
	fixture.session(at(41), 30);
	await client.refresh();
	await fixture.settle();
	assert.equal(card('today'), 'Today 1 h of 1 h goal 0 breaks taken, 0 skipped');
	assert.equal(card('streak'), 'Streak 3 days Goal met today');
	assert.equal(rows()[0][3], 'Goal met');
});

test('with the goal off there is no goal bar, no streak and no goal line', async t => {
	const { fixture, client, container, card, rows, all, shown } = await setup(t, { prepare: fourDays });
	await client.saveSettings({ dailyGoalMinutes: 0 });
	await fixture.settle();
	assert.equal(card('today'), 'Today 30 min 0 breaks taken, 0 skipped');
	assert.equal(container.querySelector('[data-card="today"] progress').hasAttribute('hidden'), true);
	assert.equal(container.querySelector('[data-card="streak"]').hasAttribute('hidden'), true);
	assert.equal(rows()[0][3], 'No goal');
	assert.equal(rows()[1][3], 'Goal met', 'earlier days keep the goal they were judged against');
	assert.equal(all('[data-part="chart"] line[data-goal]').length, 0);
	assert.equal(shown('chart'), true);
});

test('an error hides the numbers and leaves the message and Retry', async t => {
	const { fixture, client, container, shown } = await setup(t, { prepare: fourDays });
	fixture.fail = () => new Error('Could not read log.jsonl: permission denied');
	await client.refresh().catch(() => {});
	assert.equal(shown('cards'), false);
	assert.equal(shown('chart'), false);
	assert.equal(shown('days'), false);
	assert.match(fixture.text(container), /Could not read log\.jsonl: permission denied Your records were not changed\./);
	fixture.fail = null;
	await fixture.click(container, 'Retry');
	assert.equal(shown('cards'), true);
	assert.equal(shown('days'), true);
});

test('leaving the page stops its updates', async t => {
	const { fixture, client, mount, card } = await setup(t, { prepare: fourDays });
	mount.abort();
	fixture.session(at(41), 10);
	await client.refresh();
	await fixture.settle();
	assert.equal(card('today'), 'Today 30 min of 1 h goal 0 breaks taken, 0 skipped');
});

// ─── By session ──────────────────────────────────────────────────────────────

const A = 'chat_mb2k1x9q_1a2b3c4d', B = 'chat_mb2k2z00_9f8e7d6c';
/** One item of the app's session list. */
const listed = (id, title, kind = 'teach') => ({ id, title, kind, messageCount: 3, busy: false, compacting: false });
const minutes = text => { const [, hours, rest] = /^(?:(\d+) h ?)?(?:(\d+) min)?$/.exec(text); return Number(hours ?? 0) * 60 + Number(rest ?? 0); };

test('a history that cannot be read is said once with Retry, and is not asked for in a loop', async t => {
	const reads = { count: 0 };
	const { fixture, container, shown, card } = await setup(t, {
		prepare(fixture) {
			fourDays(fixture);
			// After 25 reads they work again, so that a loop fails this test instead of hanging it.
			fixture.fail = operation => (operation === 'history' && ++reads.count <= 25 ? new Error('Could not read log.jsonl: permission denied') : null);
		},
	});
	assert.equal(reads.count, 1, 'the page and its live block ask once between them');
	assert.match(fixture.text(container), /Could not read log\.jsonl: permission denied Your records were not changed\./);
	assert.equal(shown('cards'), false);
	assert.equal(shown('days'), false);

	await fixture.click(container, 'Retry');
	assert.equal(reads.count, 2, 'Retry asks once more');
	assert.match(fixture.text(container), /Your records were not changed\./);

	fixture.fail = null;
	await fixture.click(container, 'Retry');
	assert.equal(shown('cards'), true);
	assert.equal(card('all'), 'All time 3 h 16 min');
});

/** Today, in another window: 20 minutes in session A, 10 in B, 3 on the home page. Then it is 9:40. */
function twoSessions(fixture) {
	fixture.sessions = [listed(A, 'Linear algebra: eigenvalues'), listed(B, 'Practice: integrals', 'practice')];
	fixture.session(at(0), 20, A);
	fixture.session(at(20), 10, B);
	fixture.clock = at(30);
	fixture.backend('activity', { last: toIso(at(30)), session: null, client: 'other-window' });
	fixture.clock = at(33);
	fixture.backend('stop', { client: 'other-window' });
	fixture.clock = at(40);
}

test('By session stands between the chart and the days', async t => {
	const { container, shown } = await setup(t, { prepare: twoSessions });
	const parts = [...container.querySelector('.st-page').children].map(node => node.getAttribute('data-part')).filter(Boolean);
	assert.deepEqual(parts, ['cards', 'empty', 'chart', 'sessions', 'days']);
	assert.equal(shown('sessions'), true);
	assert.equal(container.querySelector('[data-part="sessions"] h2').textContent, 'By session');
});

test('each session has its row, and the rows add up to the total for today', async t => {
	const { fixture, card, sessionRows } = await setup(t, { prepare: twoSessions });
	assert.deepEqual(sessionRows(), [
		['Linear algebra: eigenvalues', 'Teaching', '20 min'],
		['Practice: integrals', 'Practice', '10 min'],
		['Outside sessions', '', '3 min'],
	]);
	assert.equal(card('today'), 'Today 33 min of 1 h goal 0 breaks taken, 0 skipped');
	assert.equal(sessionRows().reduce((sum, row) => sum + minutes(row[2]), 0), 33);
	assert.deepEqual(fixture.operations(), ['snapshot', 'history'], 'the titles come with the history, in one call');
	assert.equal(fixture.calls[1].input.names, true);
	assert.equal(fixture.listReads, 1);
});

test('the other ranges add up to their cards too', async t => {
	const { fixture, container, card, sessionRows } = await setup(t, {
		prepare(fixture) {
			fixture.session(at(-9 * DAY), 50, A); // nine days ago: in all time only
			fixture.backend('stop', {});
			fixture.session(at(-2 * DAY), 61); // written without a session, as 0.1.0 did
			fixture.backend('stop', {});
			twoSessions(fixture);
		},
	});
	const total = () => sessionRows().reduce((sum, row) => sum + minutes(row[2]), 0);
	await fixture.click(container, 'Last 7 days');
	assert.deepEqual(sessionRows().at(-1), ['Not recorded', '', '1 h 01 min']);
	assert.equal(card('week'), 'Last 7 days 1 h 34 min');
	assert.equal(total(), 94);
	await fixture.click(container, 'All time');
	assert.deepEqual(sessionRows()[0], ['Linear algebra: eigenvalues', 'Teaching', '1 h 10 min']);
	assert.equal(card('all'), 'All time 2 h 24 min');
	assert.equal(total(), 144);
});

test('while studying in a session its row grows with today', async t => {
	const { fixture, client, card, sessionRows } = await setup(t, { prepare: twoSessions });
	fixture.pathname = `/chat/${B}`;
	fixture.clock = at(41);
	await client.activity(at(41));
	fixture.clock = at(51);
	client.noteInput(at(51));
	client.tick();
	assert.deepEqual(sessionRows(), [
		['Linear algebra: eigenvalues', 'Teaching', '20 min'],
		['Practice: integrals', 'Practice', '20 min'],
		['Outside sessions', '', '3 min'],
	]);
	assert.equal(card('today'), 'Today 43 min of 1 h goal 0 breaks taken, 0 skipped');
});

test('By session is absent while loading, on an error and with no study time', async t => {
	const loading = await setup(t, { ready: false, prepare: twoSessions });
	assert.equal(loading.shown('sessions'), false);

	const nothing = await setup(t);
	assert.equal(nothing.shown('sessions'), false);
	assert.equal(nothing.shown('empty'), true);

	const failing = await setup(t, { prepare: twoSessions });
	failing.fixture.fail = () => new Error('Could not read log.jsonl: permission denied');
	await failing.client.refresh().catch(() => {});
	assert.equal(failing.shown('sessions'), false);
	assert.doesNotMatch(failing.container.querySelector('[data-part="sessions"]').outerHTML, /Linear algebra|Practice: integrals/, 'the hidden list keeps no titles');
	failing.fixture.fail = null;
	await failing.fixture.click(failing.container, 'Retry');
	assert.equal(failing.shown('sessions'), true);
});

test('with the setting off there is no By session, and nothing asks the app for titles', async t => {
	const { fixture, shown, card } = await setup(t, {
		prepare(fixture) {
			twoSessions(fixture);
			fixture.backend('settings-set', { patch: { timePerSession: false } });
		},
	});
	assert.equal(shown('sessions'), false);
	assert.equal(card('today'), 'Today 33 min of 1 h goal 0 breaks taken, 0 skipped', 'everything else is as before');
	assert.equal(shown('days'), true);
	assert.ok(fixture.calls.every(call => call.input.names !== true));
	assert.equal(fixture.listReads, 0);
});

test('switched off the section goes; switched on again the earlier rows are back and the time between is not recorded', async t => {
	const { fixture, client, container, shown, card, sessionRows } = await setup(t, { prepare: twoSessions });
	await client.saveSettings({ timePerSession: false }); // 9:40, on a page that is not a session
	await fixture.settle();
	assert.equal(shown('sessions'), false);
	assert.doesNotMatch(container.querySelector('[data-part="sessions"]').outerHTML, /Linear algebra|Practice: integrals/, 'the hidden list keeps no titles');
	const asked = fixture.calls.length;

	fixture.study(41, 45, A); // another window goes on studying in A: no session is noted now
	await client.refresh();
	await fixture.settle();
	assert.equal(shown('sessions'), false);
	assert.ok(fixture.calls.slice(asked).every(call => call.input.names !== true), 'no titles are asked for while it is off');

	fixture.clock = at(46);
	await client.saveSettings({ timePerSession: true });
	await fixture.settle();
	assert.equal(shown('sessions'), true);
	assert.deepEqual(sessionRows(), [
		['Linear algebra: eigenvalues', 'Teaching', '20 min'],
		['Practice: integrals', 'Practice', '10 min'],
		['Outside sessions', '', '3 min'],
		['Not recorded', '', '6 min'],
	]);
	assert.equal(card('today'), 'Today 39 min of 1 h goal 0 breaks taken, 0 skipped');
});

test('a rename and a deletion in the app change the list while the page is open', async t => {
	const { fixture, client, sessionRows } = await setup(t, { prepare: twoSessions });
	fixture.ctx.onNotification(event => client.handleNotification(event));

	fixture.sessions = [listed(A, 'Eigenvalues and eigenvectors'), listed(B, 'Practice: integrals', 'practice')];
	fixture.appEvent({ type: 'chats-changed' });
	await fixture.settle();
	assert.deepEqual(sessionRows()[0], ['Eigenvalues and eigenvectors', 'Teaching', '20 min']);

	fixture.sessions = [listed(A, 'Eigenvalues and eigenvectors')];
	fixture.appEvent({ type: 'chats-changed' });
	await fixture.settle();
	assert.deepEqual(sessionRows(), [
		['Eigenvalues and eigenvectors', 'Teaching', '20 min'],
		['Outside sessions', '', '3 min'],
		['Deleted sessions', '', '10 min'],
	]);
});

test('when the app cannot give the session names the page says so and keeps every other number', async t => {
	const { fixture, container, card, rows, shown } = await setup(t, {
		prepare(fixture) {
			twoSessions(fixture);
			fixture.sessions = () => { throw new Error('EACCES: permission denied'); };
		},
	});
	assert.equal(shown('sessions'), true);
	assert.equal(fixture.text(container.querySelector('[data-part="sessions"]')), 'By session Session names are not available right now.');
	assert.equal(card('today'), 'Today 33 min of 1 h goal 0 breaks taken, 0 skipped');
	assert.deepEqual(rows(), [['Fri 27 Nov', '33 min', '0 taken, 0 skipped', 'Not met']]);
	assert.equal(shown('chart'), true);
});

test('leaving the page stops asking for titles', async t => {
	const { fixture, client, mount } = await setup(t, { prepare: twoSessions });
	mount.abort();
	fixture.clock = at(41);
	await client.activity(at(41));
	fixture.clock = at(42);
	await client.stop(null);
	await fixture.settle();
	assert.ok(fixture.calls.slice(2).every(call => call.input.names !== true));
	assert.equal(client.sessions, undefined);
});
