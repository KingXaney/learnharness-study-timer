/** Senses study activity in this window and reports it to the backend.
 *
 * Only the time of an input event is used. Which key was pressed, what was typed
 * and where the pointer is are never read.
 *
 * It also notices when this window has moved to another session or page while
 * time is being counted, and says so at once: the backend then ends the stretch
 * at the last input and starts the next one in the new place.
 */

/** While there is new input, it is reported at most this often. */
export const PING_EVERY_MS = 15_000;

/** Scrolling is covered by `wheel`, `touchmove` and the keyboard. `scroll` itself is
 * left out on purpose: it also fires when content scrolls by itself. */
const INPUT_EVENTS = ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart', 'touchmove'];

/** In these phases the backend ignores activity, so there is nothing to report. */
const SILENT_PHASES = new Set(['paused', 'onBreak', 'breakOver']);

export function createTracker({ win, doc, client, now = Date.now, pingEveryMs = PING_EVERY_MS }) {
	/** The latest input seen in this window while it was in focus. */
	let lastInput = null;
	/** The input time that the latest report covered, and the place it came from. */
	let reported = null, reportedPlace;
	let lastReportAt = null;
	/** A report is on its way. */
	let pending = false;
	/** This window has reported activity since it last sent a stop. */
	let open = false;
	let disposed = false;
	const controller = new AbortController();

	const inFocus = () => doc.visibilityState === 'visible' && doc.hasFocus();
	const canReport = () => Boolean(client.view) && !SILENT_PHASES.has(client.view.phase);
	const unreported = () => lastInput !== null && (reported === null || lastInput > reported);
	/** Time is being counted for another place than the one this window is in. */
	function misplaced(place) {
		const { settings, state } = client.snapshot ?? {};
		return Boolean(settings?.timePerSession && client.view.counting && state.stretch && state.stretch.session !== place);
	}

	/** The client adds the place to the call; `place` is what it reads at this moment. */
	function report(place) {
		reported = lastInput;
		reportedPlace = place;
		lastReportAt = now();
		pending = true;
		open = true;
		client.activity(lastInput).catch(() => {}).finally(() => { pending = false; });
	}

	/** Report at once when nothing is being counted, or when the window has moved;
	 * otherwise once per interval. */
	function consider() {
		if (disposed || pending || lastInput === null || !canReport() || !inFocus()) return;
		const place = client.place();
		// A move is reported with the last input, also when that input was reported before.
		// It is not repeated until the place or the input changes: the backend may have
		// newer input from elsewhere and keep the stretch where it is.
		if (misplaced(place) && (unreported() || place !== reportedPlace)) { report(place); return; }
		if (!unreported()) return;
		if (!open || !client.view.counting || now() - lastReportAt >= pingEveryMs) report(place);
	}

	function onInput() {
		// A pointer passing over a window in the background is not study.
		if (disposed || !inFocus()) return;
		lastInput = now();
		client.noteInput(lastInput);
		consider();
	}

	function stop() {
		if (disposed || !(open || (unreported() && canReport()))) return;
		const last = unreported() ? lastInput : null;
		reported = lastInput;
		open = false;
		client.stop(last).catch(() => {});
	}

	/** `blur` also fires when focus moves into an embedded frame; the document still
	 * has focus then, and that is not leaving. */
	const onAway = () => { if (!inFocus()) stop(); };

	const listen = (target, type, listener, options = {}) => target.addEventListener(type, listener, { ...options, signal: controller.signal });
	for (const type of INPUT_EVENTS) listen(win, type, onInput, { capture: true, passive: true });
	listen(win, 'blur', onAway);
	listen(doc, 'visibilitychange', onAway);
	listen(win, 'pagehide', stop);

	return {
		/** Called once a second: report input that has waited for its interval, or a move. */
		tick: consider,
		dispose() { disposed = true; controller.abort(); },
	};
}
