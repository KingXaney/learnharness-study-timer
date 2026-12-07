/** Where a window is: in a session, or outside sessions.
 *
 * A session is one teaching or practice chat of the app, known here by its id
 * only. On its way from the page into the history a `session` has three values:
 *
 *   an id       counted in that session
 *   null        counted outside sessions (home, settings, a plugin page, ...)
 *   undefined   not recorded: the setting is off, or nobody said where it was
 *
 * A value that is not recorded is stored by leaving the key out, which is the
 * shape version 0.1.0 wrote. An id is only compared and stored: it is never part
 * of a path or a file name, and it is never shown.
 */

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** The app's address of a session page. */
const SESSION_PAGE = /^\/chat\/([^/]+)\/?$/;
/** The page where a session is started. No session exists there yet. */
const NEW_SESSION = 'new';

export function isSessionId(value) {
	return typeof value === 'string' && SESSION_ID.test(value);
}

/** The id of the session that a page address shows, or null on any other page. */
export function sessionFromPathname(pathname) {
	const match = typeof pathname === 'string' ? SESSION_PAGE.exec(pathname) : null;
	if (!match) return null;
	let id;
	try { id = decodeURIComponent(match[1]); } catch { return null; }
	return id !== NEW_SESSION && isSessionId(id) ? id : null;
}

/** What to store for a call from a page. An id that fails the check is stored as
 * outside sessions; a call that does not say where it comes from is not recorded. */
export function reportedSession(input, settings) {
	if (!settings.timePerSession || input.session === undefined) return undefined;
	return isSessionId(input.session) ? input.session : null;
}

/** What a saved stretch or history entry says. A value that cannot be read is
 * "not recorded", never an error: the time itself is still good. */
export function storedSession(record) {
	const value = record?.session;
	return value === null || isSessionId(value) ? value : undefined;
}

/** The key to store for a value: left out when nothing is recorded. */
export const sessionKey = session => (session === undefined ? {} : { session });
