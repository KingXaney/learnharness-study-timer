/** The page's copy of the backend's truth.
 *
 * Holds the latest snapshot and, when somebody wants it, the history and the
 * titles of the sessions in it. Wraps every backend operation, tells the backend
 * with every call which session this window shows, and works out what to show
 * (`view`) from the snapshot and the current time. It never decides anything
 * itself: the rules are in `core/`.
 */
import { summarize } from '../core/days.js';
import { sessionFromPathname } from '../core/place.js';
import { toIso } from '../core/time.js';
import { deriveView, withLocalInput } from '../core/view.js';

const randomId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const messageOf = failure => (failure instanceof Error && failure.message ? failure.message : String(failure));

export function createClient({ ctx, now = Date.now, clientId = randomId() }) {
	let status = 'loading'; // 'loading' | 'ready' | 'error'
	let error = null;
	let snapshot = null; // { state, settings, revision }
	let view = null;
	let history = null, historyRevision = null, historyWanted = 0, historyLoading = false;
	/** The newest state that the loaded history is complete for: see `summary`. */
	let historyState = null;
	/** Title and kind by session id; null when the app could not give them; undefined
	 * until a list has asked for them. Never stored: read when they are shown. */
	let sessions, namesRevision = null, namesWanted = 0;
	/** The latest input this page has seen, reported or not. */
	let localInput = null;
	let disposed = false;
	let queue = Promise.resolve();
	const listeners = new Set();

	const derive = state => deriveView(withLocalInput(state, localInput), snapshot.settings, now());
	const compute = () => (snapshot ? derive(snapshot.state) : null);

	/** The session this window shows, or null on any other page. Read from the address
	 * every time: the app moves between pages without loading the plugin again. */
	function place() {
		try { return sessionFromPathname(ctx.app.pathname()); } catch { return null; }
	}

	function publish() {
		if (disposed) return;
		view = compute();
		// A subscriber that an earlier one removed in this round (a closed dialog) is skipped.
		for (const listener of [...listeners]) if (listeners.has(listener)) listener();
	}

	/** Calls reach the backend one at a time and in order, so that a late `stop`
	 * can never close a stretch that a newer `activity` has opened. */
	function request(operation, input = {}, { quiet = false } = {}) {
		// Where the window is when the call is made, not when its turn in the queue comes.
		const call = { ...input, session: place(), client: clientId };
		const run = queue.then(async () => {
			if (disposed) throw new Error('Study Timer is no longer active in this window.');
			let result;
			try {
				result = await ctx.call(operation, call);
			} catch (failure) {
				if (!disposed && !quiet) { status = 'error'; error = messageOf(failure); publish(); }
				throw failure;
			}
			if (disposed) return result;
			snapshot = { state: result.state, settings: result.settings, revision: result.revision };
			if (Array.isArray(result.entries)) {
				history = result.entries;
				historyRevision = result.revision;
				// An answer without titles (the setting is off) still answers the question.
				if (call.names === true) { sessions = result.sessions ?? null; namesRevision = result.revision; }
			}
			if (result.revision === historyRevision) historyState = result.state;
			status = 'ready';
			error = null;
			publish();
			syncHistory();
			return result;
		});
		queue = run.catch(() => {});
		return run;
	}

	/** Reload the history when somebody wants it and it has grown, together with the
	 * titles when a list wants those and they are not the ones of this revision. */
	function syncHistory() {
		if (disposed || !historyWanted || historyLoading || !snapshot) return;
		const names = namesWanted > 0;
		if (historyRevision === snapshot.revision && (!names || namesRevision === snapshot.revision)) return;
		historyLoading = true;
		request('history', names ? { names: true } : {}).then(
			// A list may have asked for the titles while this read was on its way.
			() => { historyLoading = false; syncHistory(); },
			// A read that failed is shown with Retry and is tried again after the next call
			// that succeeds. Asking again at once would never end while the read keeps failing.
			() => { historyLoading = false; },
		);
	}

	return {
		clientId,
		get status() { return status; },
		get error() { return error; },
		get snapshot() { return snapshot; },
		get view() { return view; },
		get history() { return history; },
		get sessions() { return sessions; },
		place,

		/** Be told after every change and every tick. Returns the unsubscribe function. */
		subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
		/** Time has passed: work out the view again. */
		tick: publish,
		/** This page saw input at `ms`. */
		noteInput(ms) { if (localInput === null || ms > localInput) localInput = ms; },

		/** Ask for the history to be kept current, and with `names` for the titles of
		 * its sessions too. Returns the function that stops it. */
		wantHistory({ names = false } = {}) {
			historyWanted++;
			if (names) namesWanted++;
			syncHistory();
			let released = false;
			return () => {
				if (released) return;
				released = true;
				historyWanted--;
				// Titles are for a list that shows them: without one they are not kept.
				if (names && --namesWanted === 0) { sessions = undefined; namesRevision = null; }
			};
		},
		/** Totals for now, or null until both the snapshot and the history are here. */
		summary() {
			if (!snapshot || !history) return null;
			// The loaded history belongs to the state it was read with. When a stretch has
			// ended since (a move, a break), the entry for it is still on its way, so until
			// it arrives the totals are worked out from that state. They never dip in between.
			const current = derive(snapshot.revision === historyRevision ? snapshot.state : historyState);
			const unsaved = [...current.pendingLog];
			if (current.liveStretch) {
				const { start, end, ...counted } = current.liveStretch; // `counted` is the session, when recorded
				unsaved.push({ t: 'study', start: toIso(start), end: toIso(end), ...counted });
			}
			return summarize([...history, ...unsaved], { now: now(), goalMinutes: snapshot.settings.dailyGoalMinutes });
		},

		refresh: () => request('snapshot'),
		activity: last => request('activity', { last: toIso(last) }),
		stop: last => request('stop', last === null || last === undefined ? {} : { last: toIso(last) }),
		pause: () => request('pause'),
		resume: () => request('resume'),
		startBreak: () => request('break-start'),
		endBreak: () => request('break-end'),
		snooze: () => request('break-snooze'),
		skip: () => request('break-skip'),
		/** A refused value is the caller's to show; it is not a failure of the plugin. */
		saveSettings: patch => request('settings-set', { patch }, { quiet: true }),

		/** Another window changed something. The echo of an own change is ignored. */
		handleNotification(event) {
			if (event?.topic !== 'changed' || event.data?.client === clientId) return;
			request('snapshot').catch(() => {});
		},
		dispose() { disposed = true; listeners.clear(); },
	};
}
