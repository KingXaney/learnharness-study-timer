/** The page's copy of the backend's truth.
 *
 * Holds the latest snapshot and, when somebody wants it, the history. Wraps every
 * backend operation, and works out what to show (`view`) from the snapshot and the
 * current time. It never decides anything itself: the rules are in `core/`.
 */
import { summarize } from '../core/days.js';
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
	/** The latest input this page has seen, reported or not. */
	let localInput = null;
	let disposed = false;
	let queue = Promise.resolve();
	const listeners = new Set();

	const compute = () => (snapshot ? deriveView(withLocalInput(snapshot.state, localInput), snapshot.settings, now()) : null);

	function publish() {
		if (disposed) return;
		view = compute();
		// A subscriber that an earlier one removed in this round (a closed dialog) is skipped.
		for (const listener of [...listeners]) if (listeners.has(listener)) listener();
	}

	/** Calls reach the backend one at a time and in order, so that a late `stop`
	 * can never close a stretch that a newer `activity` has opened. */
	function request(operation, input = {}, { quiet = false } = {}) {
		const run = queue.then(async () => {
			if (disposed) throw new Error('Study Timer is no longer active in this window.');
			let result;
			try {
				result = await ctx.call(operation, { ...input, client: clientId });
			} catch (failure) {
				if (!disposed && !quiet) { status = 'error'; error = messageOf(failure); publish(); }
				throw failure;
			}
			if (disposed) return result;
			snapshot = { state: result.state, settings: result.settings, revision: result.revision };
			if (Array.isArray(result.entries)) { history = result.entries; historyRevision = result.revision; }
			status = 'ready';
			error = null;
			publish();
			syncHistory();
			return result;
		});
		queue = run.catch(() => {});
		return run;
	}

	/** Reload the history when somebody wants it and it has grown. */
	function syncHistory() {
		if (disposed || !historyWanted || historyLoading || !snapshot || historyRevision === snapshot.revision) return;
		historyLoading = true;
		request('history').catch(() => {}).finally(() => { historyLoading = false; syncHistory(); });
	}

	return {
		clientId,
		get status() { return status; },
		get error() { return error; },
		get snapshot() { return snapshot; },
		get view() { return view; },
		get history() { return history; },

		/** Be told after every change and every tick. Returns the unsubscribe function. */
		subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
		/** Time has passed: work out the view again. */
		tick: publish,
		/** This page saw input at `ms`. */
		noteInput(ms) { if (localInput === null || ms > localInput) localInput = ms; },

		/** Ask for the history to be kept current. Returns the function that stops it. */
		wantHistory() {
			historyWanted++;
			syncHistory();
			let released = false;
			return () => { if (!released) { released = true; historyWanted--; } };
		},
		/** Totals for now, or null until both the snapshot and the history are here. */
		summary() {
			const current = compute();
			if (!current || !history) return null;
			const unsaved = [...current.pendingLog];
			if (current.liveStretch) unsaved.push({ t: 'study', start: toIso(current.liveStretch.start), end: toIso(current.liveStretch.end) });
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
