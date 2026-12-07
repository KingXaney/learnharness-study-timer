/** What to show for a working state at a given moment. Pure, like the engine. */
import { dueThresholdMs, isBreakDue, nextBreakKind, settle, sinceBreakMs } from './engine.js';
import { sessionKey } from './place.js';
import { durations } from './settings.js';
import { MINUTE, toIso, toMs } from './time.js';

/** The button label before any state is known, and when the backend cannot be reached. */
export const DEFAULT_LABEL = 'Study Timer';

/** A page may have seen input it has not reported yet. Moving `last` forward in a
 * copy of the snapshot keeps the stretch alive on screen between two pings. */
export function withLocalInput(state, lastInput) {
	if (lastInput === null || lastInput === undefined || !state.stretch || lastInput <= toMs(state.stretch.last)) return state;
	return { ...state, stretch: { ...state.stretch, last: toIso(lastInput) } };
}

function label(phase, since, breakRemainingMs) {
	switch (phase) {
		case 'onBreak': return `Break ${Math.max(1, Math.ceil(breakRemainingMs / MINUTE))}m`;
		case 'breakOver': return 'Break over';
		case 'breakDue': return 'Break due';
		case 'paused': return 'Paused';
		default: return `Study ${Math.floor(since / MINUTE)}m`;
	}
}

export function deriveView(state, settings, now) {
	const { state: settled, log: pendingLog } = settle(state, settings, now);
	const since = sinceBreakMs(settled, now);
	const kind = nextBreakKind(settled, settings);
	const { shortBreakMs, longBreakMs } = durations(settings);

	let phase, breakRemainingMs = null;
	if (settled.break) {
		const end = toMs(settled.break.start) + settled.break.plannedMs;
		breakRemainingMs = Math.max(0, end - now);
		phase = now < end ? 'onBreak' : 'breakOver';
	} else if (isBreakDue(settled, settings, now)) phase = 'breakDue';
	else if (settled.paused) phase = 'paused';
	else if (settled.stretch) phase = 'studying';
	else phase = 'idle';

	return {
		phase,
		/** Study time is being counted right now. */
		counting: Boolean(settled.stretch),
		sinceBreakMs: since,
		/** Null when no reminder is coming: reminders are off, or a break is running. */
		untilBreakMs: settings.remindersEnabled && !settled.break ? Math.max(0, dueThresholdMs(settled, settings) - since) : null,
		nextBreakKind: kind,
		nextBreakMs: kind === 'long' ? longBreakMs : shortBreakMs,
		round: settled.rounds + 1,
		roundsBeforeLong: settings.roundsBeforeLong,
		breakKind: settled.break?.kind ?? null,
		breakPlannedMs: settled.break?.plannedMs ?? null,
		breakRemainingMs,
		/** The open stretch so far, for today's running total, with its session when one is recorded. */
		liveStretch: settled.stretch
			? { start: toMs(settled.stretch.start), end: Math.max(now, toMs(settled.stretch.start)), ...sessionKey(settled.stretch.session) }
			: null,
		/** History entries this settle produced that the backend may not have saved yet. */
		pendingLog,
		label: label(phase, since, breakRemainingMs),
	};
}
