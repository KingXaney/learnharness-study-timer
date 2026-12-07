/** Backend entry. Owns the data files and is the one place where state changes.
 *
 * Pages call the operations below through the plugin call bridge. Each operation
 * runs the pure engine, writes the history first and the working state second,
 * returns the new snapshot, and tells other open windows to refetch.
 *
 * A call may say which session its window shows (`session`, see place.js). The
 * operations that record input hand it to the engine; the others ignore it.
 */
import { randomUUID } from 'node:crypto';
import * as engine from '../core/engine.js';
import { reportedSession } from '../core/place.js';
import { applyPatch } from '../core/settings.js';
import { isInstant, toIso, toMs } from '../core/time.js';
import { sessionNames } from './names.js';
import { openStore } from './store.js';

const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function activate(ctx, { now = Date.now, open = openStore } = {}) {
	let store = null;
	/** The revision changes whenever the history grows or the app's session list
	 * changes, so a page knows when to read the history and the titles again. The
	 * boot part keeps a restarted backend from reusing an earlier value. */
	const boot = randomUUID();
	let appended = 0, listChanges = 0;

	/** Append to the history. Always before the working state is saved. */
	function record(target, entries) {
		if (!entries.length) return;
		target.append(entries);
		appended += entries.length;
	}

	/** Save an engine result. Returns whether anything changed. */
	function commit(target, result) {
		const changed = result.state !== target.state || result.log.length > 0;
		record(target, result.log); // history first: a crash must not lose counted time
		if (result.state !== target.state) target.saveState(result.state);
		return changed;
	}

	/** The open store. Opening is retried on every call until it succeeds, so that a
	 * damaged file is reported to the page and Retry works once it has been fixed. */
	function data() {
		if (!store) {
			const opened = open(ctx.dataDirectory, { now });
			commit(opened, engine.recover(opened.state, opened.settings, now()));
			store = opened;
		}
		return store;
	}

	const snapshot = target => ({ now: toIso(now()), state: target.state, settings: target.settings, revision: `${boot}:${appended + listChanges}` });

	/** Register an operation. `run` returns whether it changed anything. */
	function operation(name, run, result = snapshot) {
		ctx.handle(name, (input = {}) => {
			if (!isRecord(input)) throw new Error('Invalid operation input.');
			const target = data();
			const changed = run(target, input);
			if (changed) ctx.events.emit('changed', { client: typeof input.client === 'string' ? input.client : null });
			return result(target, input);
		});
	}

	/** Apply engine steps in order, each to the state the previous one saved. */
	const apply = (target, ...steps) => steps.map(step => commit(target, step(target.state, target.settings, now()))).some(Boolean);
	/** Input at `last`, or now, in the place the calling window says it is in. The
	 * settings are read when the step runs, so a step after a saved setting uses it. */
	const seen = (input, last = null) => (state, settings, time) => (
		engine.recordActivity(state, settings, time, last ?? time, reportedSession(input, settings))
	);
	/** A click in the plugin's own controls is input like any other. */
	const active = input => seen(input);

	function lastInput(input, required) {
		if (input.last === undefined && !required) return null;
		if (!isInstant(input.last)) throw new Error('The last input must be an ISO 8601 UTC instant.');
		return toMs(input.last);
	}

	operation('snapshot', target => apply(target, engine.settle));
	operation('activity', (target, input) => apply(target, seen(input, lastInput(input, true))));
	operation('stop', (target, input) => {
		const last = lastInput(input, false);
		return apply(target, ...(last === null ? [] : [seen(input, last)]), engine.stopStretch);
	});
	// Pausing and starting a break end the stretch and are not input, so they move nothing.
	operation('pause', target => apply(target, engine.pause));
	operation('resume', (target, input) => apply(target, engine.resume, active(input)));
	operation('break-start', target => apply(target, engine.startBreak));
	operation('break-end', (target, input) => apply(target, engine.endBreak, active(input)));
	operation('break-snooze', (target, input) => apply(target, active(input), engine.snoozeBreak));
	operation('break-skip', (target, input) => apply(target, engine.skipBreak, active(input)));
	operation('settings-set', (target, input) => {
		const next = applyPatch(target.settings, input.patch);
		const keys = Object.keys(next).filter(key => next[key] !== target.settings[key]);
		if (!keys.length) return false;
		if (keys.includes('dailyGoalMinutes')) record(target, [{ t: 'goal', at: toIso(now()), minutes: next.dailyGoalMinutes }]);
		target.saveSettings(next);
		// The switch is a move: the click is input, counted with the setting as it is now. An
		// open stretch ends at the click and the next one starts there. What is stored stays.
		if (keys.includes('timePerSession')) apply(target, active(input));
		return true;
	});
	operation('history', target => apply(target, engine.settle), (target, input) => {
		const entries = target.readLog();
		// Titles only for a list that shows them, and only while the learner wants sessions noted.
		const named = input.names === true && target.settings.timePerSession;
		return { ...snapshot(target), entries, ...(named ? { sessions: sessionNames(ctx.learning, entries, target.state) } : {}) };
	});

	// A session was created, renamed or deleted in the app: pages that show titles read them again.
	const stopListening = ctx.events.on(event => {
		if (event?.type !== 'chats-changed' || !store?.settings.timePerSession) return;
		listChanges++;
		ctx.events.emit('changed', { client: null });
	});

	// Close what the last run left open. A failure here is reported by the first operation instead.
	try { data(); } catch { /* damaged or newer data: see data() */ }

	ctx.cleanup(() => {
		stopListening();
		// Disabled or shutting down: the open stretch ends here rather than at the next start.
		try { if (store) commit(store, engine.stopStretch(store.state, store.settings, now())); } catch { /* nothing more to do */ }
		store = null;
	});
}
