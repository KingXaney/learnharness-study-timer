import assert from 'node:assert/strict';
import test from 'node:test';
import { ROW_LIMIT, rowTime, sessionLine, sessionRows } from '../src/core/session-rows.js';
import { MINUTE, SECOND } from '../src/core/time.js';

const A = 'chat_mb2k1x9q_1a2b3c4d', B = 'chat_mb2k2z00_9f8e7d6c', C = 'chat_mb2k3aaa_00000000';
const known = {
	[A]: { title: 'Linear algebra: eigenvalues', kind: 'teach' },
	[B]: { title: 'Practice: integrals', kind: 'practice' },
	[C]: { title: 'Organic chemistry', kind: 'teach' },
};
/** One range of the summary, as `days.js` returns it. */
const range = (sessions, outsideMs = 0, unrecordedMs = 0) => ({ sessions: sessions.map(([id, ms]) => ({ id, ms })), outsideMs, unrecordedMs });
const ids = result => result.rows.map(row => row.id);

test('a session row has the title, the kind and the time', () => {
	const result = sessionRows(range([[A, 72 * MINUTE], [B, 24 * MINUTE]]), known);
	assert.deepEqual(result.rows, [
		{ id: A, title: 'Linear algebra: eigenvalues', kind: 'Teaching', ms: 72 * MINUTE, time: '1 h 12 min' },
		{ id: B, title: 'Practice: integrals', kind: 'Practice', ms: 24 * MINUTE, time: '24 min' },
	]);
	assert.deepEqual(result.extras, []);
	assert.equal(result.totalMs, 96 * MINUTE);
});

test('the longest comes first, whatever order the range has', () => {
	assert.deepEqual(ids(sessionRows(range([[B, 5 * MINUTE], [C, 50 * MINUTE], [A, 20 * MINUTE]]), known)), [C, A, B]);
});

test('equal times are in title order, and equal titles in the order of their ids', () => {
	const names = {
		z1: { title: 'Zeta', kind: 'teach' }, a2: { title: 'alpha', kind: 'teach' },
		e1: { title: 'Épsilon', kind: 'teach' }, a1: { title: 'alpha', kind: 'practice' },
	};
	const result = sessionRows(range([['z1', MINUTE], ['a2', MINUTE], ['e1', MINUTE], ['a1', MINUTE]]), names, { locale: 'en' });
	assert.deepEqual(ids(result), ['a1', 'a2', 'e1', 'z1'], 'as a reader of English sorts them, not by character code');
});

test('two sessions with one title stay two rows', () => {
	const names = { [A]: { title: 'Calculus', kind: 'teach' }, [B]: { title: 'Calculus', kind: 'teach' } };
	const result = sessionRows(range([[A, 10 * MINUTE], [B, 30 * MINUTE]]), names);
	assert.deepEqual(result.rows.map(row => [row.id, row.title, row.time]), [[B, 'Calculus', '30 min'], [A, 'Calculus', '10 min']]);
});

test('sessions the app no longer lists are counted together as Deleted sessions', () => {
	const result = sessionRows(range([[A, 30 * MINUTE], ['chat_gone_1', 25 * MINUTE], ['chat_gone_2', 15 * MINUTE]]), known);
	assert.deepEqual(ids(result), [A]);
	assert.deepEqual(result.extras, [{ key: 'deleted', title: 'Deleted sessions', ms: 40 * MINUTE, time: '40 min' }]);
});

test('an id is looked up as an id, also when it is the name of something every object has', () => {
	const builtIn = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf'];
	const gone = sessionRows(range(builtIn.map(id => [id, MINUTE])), {});
	assert.deepEqual(gone.rows, []);
	assert.deepEqual(gone.extras, [{ key: 'deleted', title: 'Deleted sessions', ms: 5 * MINUTE, time: '5 min' }]);
	// As the names arrive from the backend: parsed from JSON, which keeps such keys as plain entries.
	const names = JSON.parse('{"constructor":{"title":"Builders","kind":"teach"},"__proto__":{"title":"Prototypes","kind":"practice"}}');
	const there = sessionRows(range([['constructor', 2 * MINUTE], ['__proto__', MINUTE]]), names);
	assert.deepEqual(there.rows.map(row => [row.id, row.title, row.kind]), [['constructor', 'Builders', 'Teaching'], ['__proto__', 'Prototypes', 'Practice']]);
	assert.deepEqual(there.extras, []);
});

test('a session without a title reads Untitled session', () => {
	const names = { a: { title: '', kind: 'teach' }, b: { title: '   ', kind: 'practice' }, c: { kind: 'teach' }, d: {}, e: null };
	const result = sessionRows(range([['a', 5 * MINUTE], ['b', 4 * MINUTE], ['c', 3 * MINUTE], ['d', 2 * MINUTE], ['e', MINUTE]]), names);
	assert.deepEqual(result.rows.map(row => [row.title, row.kind]), [
		['Untitled session', 'Teaching'], ['Untitled session', 'Practice'], ['Untitled session', 'Teaching'], ['Untitled session', ''], ['Untitled session', ''],
	]);
});

test('a title of 200 characters comes through whole', () => {
	const title = 'Thermodynamics and '.repeat(11).slice(0, 199) + 's';
	assert.equal(title.length, 200);
	assert.equal(sessionRows(range([[A, MINUTE]]), { [A]: { title, kind: 'teach' } }).rows[0].title, title);
});

test('a kind the plugin does not know shows no word', () => {
	const names = { a: { title: 'One', kind: 'exam' }, b: { title: 'Two', kind: 'constructor' }, c: { title: 'Three', kind: 7 }, d: { title: 'Four' } };
	const result = sessionRows(range([['a', 4 * MINUTE], ['b', 3 * MINUTE], ['c', 2 * MINUTE], ['d', MINUTE]]), names);
	assert.deepEqual(result.rows.map(row => row.kind), ['', '', '', '']);
});

test('the three extra rows show only when they have time, in a fixed order', () => {
	assert.deepEqual(sessionRows(range([], 6 * MINUTE, 125 * MINUTE), known).extras, [
		{ key: 'outside', title: 'Outside sessions', ms: 6 * MINUTE, time: '6 min' },
		{ key: 'unrecorded', title: 'Not recorded', ms: 125 * MINUTE, time: '2 h 05 min' },
	]);
	const all = sessionRows(range([['chat_gone', 40 * MINUTE], [A, MINUTE]], 6 * MINUTE, 125 * MINUTE), known);
	assert.deepEqual(all.extras.map(extra => extra.title), ['Outside sessions', 'Deleted sessions', 'Not recorded']);
	assert.deepEqual(sessionRows(range([[A, MINUTE]]), known).extras, []);
});

test('the rows add up to the total of the range, to the millisecond', () => {
	const result = sessionRows(range([[A, 1_234_567], [B, 89], ['chat_gone_1', 4_001], ['chat_gone_2', 77_777], [C, 3_600_001]], 59_999, 10_000_003), known);
	const shown = [...result.rows, ...result.extras].reduce((sum, row) => sum + row.ms, 0);
	assert.equal(shown, 1_234_567 + 89 + 4_001 + 77_777 + 3_600_001 + 59_999 + 10_000_003);
	assert.equal(result.totalMs, shown);
});

test('a range without time has no rows', () => {
	assert.deepEqual(sessionRows(range([]), known), { rows: [], extras: [], totalMs: 0 });
	assert.deepEqual(sessionRows(range([[A, 0]]), known), { rows: [], extras: [], totalMs: 0 }, 'a session without time in the range is not a row');
});

test('a row with less than one minute reads under 1 min', () => {
	assert.equal(rowTime(1), 'under 1 min');
	assert.equal(rowTime(59 * SECOND + 999), 'under 1 min');
	assert.equal(rowTime(MINUTE), '1 min');
	assert.equal(rowTime(64 * MINUTE + 59 * SECOND), '1 h 04 min', 'whole minutes, rounded down, as everywhere on the page');
	assert.equal(sessionRows(range([[A, 20 * SECOND]], 5 * SECOND), known).rows[0].time, 'under 1 min');
	assert.equal(sessionRows(range([[A, 20 * SECOND]], 5 * SECOND), known).extras[0].time, 'under 1 min');
});

test('every session is returned: the list decides how many it shows first', () => {
	const many = Array.from({ length: 34 }, (_, index) => [`chat_${index}`, (index + 1) * MINUTE]);
	const names = Object.fromEntries(many.map(([id]) => [id, { title: `Session ${id}`, kind: 'teach' }]));
	assert.equal(sessionRows(range(many), names).rows.length, 34);
	assert.equal(ROW_LIMIT, 20);
});

const bySession = {
	today: range([[A, 12 * MINUTE + 30 * SECOND], [B, 5 * MINUTE]]),
	last7: range([[A, 40 * MINUTE], [B, 5 * MINUTE]]),
	all: range([[A, 64 * MINUTE], [B, 5 * MINUTE], [C, 90 * MINUTE]]),
};

test('the panel line shows the time of the session today and in all', () => {
	assert.equal(sessionLine(bySession, A), 'This session: 12 min today · 1 h 04 min in all');
	assert.equal(sessionLine(bySession, B), 'This session: 5 min today · 5 min in all');
});

test('the panel line of a session without time says so', () => {
	assert.equal(sessionLine(bySession, 'chat_new_one'), 'This session: no time yet');
	assert.equal(sessionLine({ today: range([]), last7: range([]), all: range([]) }, A), 'This session: no time yet');
});

test('the panel line of a session studied on earlier days only, and of the first seconds', () => {
	assert.equal(sessionLine(bySession, C), 'This session: no time today · 1 h 30 min in all');
	const first = { today: range([[A, 8 * SECOND]]), last7: range([[A, 8 * SECOND]]), all: range([[A, 8 * SECOND]]) };
	assert.equal(sessionLine(first, A), 'This session: under 1 min today · under 1 min in all');
});
