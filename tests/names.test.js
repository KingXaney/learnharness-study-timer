import assert from 'node:assert/strict';
import test from 'node:test';
import { sessionNames } from '../src/backend/names.js';

const A = 'chat_mb2k1x9q_1a2b3c4d', B = 'chat_mb2k2z00_9f8e7d6c', C = 'chat_mb2k3aaa_00000000';
const study = (hour, session) => ({
	t: 'study', start: `2026-12-07T${hour}:00:00.000Z`, end: `2026-12-07T${hour}:20:00.000Z`,
	...(session === undefined ? {} : { session }),
});
/** One item of the app's session list, with the other things the app puts in it. */
const item = (id, title, kind = 'teach') => ({
	id, title, kind, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-07T10:00:00.000Z',
	messageCount: 42, preview: 'What is an eigenvalue?', busy: false, compacting: false,
});
/** A stand-in for `ctx.learning`. It counts the reads of the list, and a read of a session fails the test. */
function learning(list) {
	const stand = {
		reads: 0,
		listSessions() { stand.reads++; return typeof list === 'function' ? list() : list; },
		getSession() { assert.fail('the plugin never reads a session'); },
	};
	return stand;
}
const idle = { stretch: null };
const everything = [item(A, 'Linear algebra: eigenvalues'), item(B, 'Practice: integrals', 'practice'), item(C, 'Organic chemistry')];

test('title and kind come back for the sessions in the history', () => {
	const app = learning(everything);
	assert.deepEqual(sessionNames(app, [study('09', A), study('10', B), study('11', A)], idle), {
		[A]: { title: 'Linear algebra: eigenvalues', kind: 'teach' },
		[B]: { title: 'Practice: integrals', kind: 'practice' },
	});
	assert.equal(app.reads, 1, 'the list is read once');
});

test('nothing else from the list comes back: no other session and no other field', () => {
	const names = sessionNames(learning(everything), [study('09', A)], idle);
	assert.deepEqual(Object.keys(names), [A], 'a session without time is not named');
	assert.deepEqual(Object.keys(names[A]), ['title', 'kind']);
});

test('the session of the open stretch is named too', () => {
	const state = { stretch: { start: '2026-12-07T12:00:00.000Z', last: '2026-12-07T12:03:00.000Z', session: C } };
	assert.deepEqual(sessionNames(learning(everything), [], state), { [C]: { title: 'Organic chemistry', kind: 'teach' } });
});

test('a session the app no longer lists is left out', () => {
	assert.deepEqual(sessionNames(learning([item(A, 'Kept')]), [study('09', A), study('10', 'chat_gone')], idle), { [A]: { title: 'Kept', kind: 'teach' } });
	assert.deepEqual(sessionNames(learning([]), [study('09', A)], idle), {});
});

test('with no session in the history the app is not asked', () => {
	const app = learning(everything);
	const entries = [
		study('08'), study('09', null),                            // not recorded, outside sessions
		study('10', 12), study('11', 'a.b'), study('12', [A]),      // damaged values
		{ t: 'break', start: '2026-12-07T13:00:00.000Z', end: '2026-12-07T13:05:00.000Z', kind: 'short', plannedMs: 300000, session: A },
		null, 'text',
	];
	assert.deepEqual(sessionNames(app, entries, idle), {});
	assert.deepEqual(sessionNames(app, [], { stretch: { start: '2026-12-07T12:00:00.000Z', last: '2026-12-07T12:03:00.000Z' } }), {});
	assert.deepEqual(sessionNames(app, [], idle), {});
	assert.equal(app.reads, 0);
});

test('a list that cannot be read gives null', () => {
	const failing = learning(() => { throw new Error('The session folder cannot be read.'); });
	assert.equal(sessionNames(failing, [study('09', A)], idle), null);
	for (const answer of [null, undefined, {}, 'text', 7, Promise.resolve(everything)]) {
		assert.equal(sessionNames(learning(answer), [study('09', A)], idle), null, `not a list: ${String(answer)}`);
	}
	assert.equal(sessionNames(undefined, [study('09', A)], idle), null, 'an app without learning data');
});

test('items of the list that cannot be used are passed over', () => {
	const list = [null, 'text', { id: 5, title: 'A number as id' }, { title: 'No id' }, { id: A, title: 7, kind: null }, item(B, 'Good', 'practice')];
	assert.deepEqual(sessionNames(learning(list), [study('09', A), study('10', B)], idle), {
		[A]: { title: '', kind: '' },
		[B]: { title: 'Good', kind: 'practice' },
	});
});

test('an id that is the name of something every object has is a plain entry', () => {
	const names = sessionNames(learning([item('__proto__', 'Prototypes'), item('constructor', 'Builders')]), [study('09', '__proto__'), study('10', 'constructor'), study('11', 'toString')], idle);
	assert.equal(Object.getPrototypeOf(names), Object.prototype);
	assert.deepEqual(Object.keys(names).sort(), ['__proto__', 'constructor']);
	assert.deepEqual(Object.getOwnPropertyDescriptor(names, '__proto__').value, { title: 'Prototypes', kind: 'teach' });
	assert.equal(Object.hasOwn(names, 'toString'), false);
	// It arrives at the page as JSON and is still a plain entry there.
	assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(names))).sort(), ['__proto__', 'constructor']);
});
