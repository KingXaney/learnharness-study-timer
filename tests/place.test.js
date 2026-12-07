import assert from 'node:assert/strict';
import test from 'node:test';
import { isSessionId, reportedSession, sessionFromPathname, sessionKey, storedSession } from '../src/core/place.js';

const ID = 'chat_mb2k1x9q_1a2b3c4d';
const on = { timePerSession: true }, off = { timePerSession: false };

test('a session page gives the session id', () => {
	assert.equal(sessionFromPathname(`/chat/${ID}`), ID);
	assert.equal(sessionFromPathname(`/chat/${ID}/`), ID, 'a trailing slash changes nothing');
	assert.equal(sessionFromPathname('/chat/chat%5Fabc'), 'chat_abc', 'the id is decoded as the app encodes it');
});

test('every other page is outside sessions', () => {
	for (const pathname of ['/', '/settings', '/plugins/study-timer/history', '/chat', '/chat/', `/chat/${ID}/more`, `/chats/${ID}`, `/x/chat/${ID}`, '']) {
		assert.equal(sessionFromPathname(pathname), null, pathname);
	}
});

test('the new-session page is outside sessions: no session exists yet', () => {
	assert.equal(sessionFromPathname('/chat/new'), null);
	assert.equal(sessionFromPathname('/chat/new/'), null);
});

test('an address that does not hold a usable id is outside sessions', () => {
	assert.equal(sessionFromPathname('/chat/a.b'), null, 'a character the app never uses');
	assert.equal(sessionFromPathname('/chat/a%20b'), null, 'a space');
	assert.equal(sessionFromPathname('/chat/..%2F..%2Fsecret'), null, 'a path');
	assert.equal(sessionFromPathname('/chat/%E0%A4%A'), null, 'a broken encoding');
	assert.equal(sessionFromPathname(`/chat/${'a'.repeat(129)}`), null, 'too long');
	for (const value of [undefined, null, 12, {}, ['/chat/x']]) assert.equal(sessionFromPathname(value), null, 'not text');
});

test('an id is 1 to 128 letters, digits, underscores or hyphens', () => {
	for (const id of [ID, 'a', 'A-b_9', 'a'.repeat(128), '__proto__']) assert.equal(isSessionId(id), true, id);
	for (const value of ['', 'a'.repeat(129), 'a.b', 'a b', '../x', 'a/b', 'é', 12, null, undefined, {}, [ID]]) assert.equal(isSessionId(value), false, String(value));
});

test('a call from a page is stored as an id, as outside sessions or not at all', () => {
	assert.equal(reportedSession({ session: ID }, on), ID);
	assert.equal(reportedSession({ session: null }, on), null, 'a page that is not a session');
	assert.equal(reportedSession({}, on), undefined, 'a window that does not say where it is');
	assert.equal(reportedSession({ session: undefined }, on), undefined);
});

test('an id that fails the check is stored as outside sessions', () => {
	for (const session of ['', 'a.b', '../x', 'a'.repeat(129), 12, true, {}, [ID]]) {
		assert.equal(reportedSession({ session }, on), null, JSON.stringify(session));
	}
});

test('with the setting off nothing about the session is stored', () => {
	assert.equal(reportedSession({ session: ID }, off), undefined);
	assert.equal(reportedSession({ session: null }, off), undefined);
	assert.equal(reportedSession({}, off), undefined);
});

test('a stored value is read as an id, as outside sessions, or as not recorded', () => {
	assert.equal(storedSession({ session: ID }), ID);
	assert.equal(storedSession({ session: null }), null);
	assert.equal(storedSession({}), undefined, 'written by 0.1.0, or with the setting off');
	for (const session of ['', 'a.b', 12, {}, [ID], false]) assert.equal(storedSession({ session }), undefined, `damaged: ${JSON.stringify(session)}`);
	for (const record of [null, undefined, 'text']) assert.equal(storedSession(record), undefined);
});

test('the stored key is left out when nothing is recorded', () => {
	assert.deepEqual(sessionKey(ID), { session: ID });
	assert.deepEqual(sessionKey(null), { session: null });
	assert.deepEqual(sessionKey(undefined), {}, 'the shape 0.1.0 wrote');
});
