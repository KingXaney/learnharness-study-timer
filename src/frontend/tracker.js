/** Senses study activity in this window and reports it to the backend.
 *
 * Only the time of an input event is used. Which key was pressed, what was typed
 * and where the pointer is are never read.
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
	/** The input time that the latest report covered. */
	let reported = null;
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

	function report() {
		reported = lastInput;
		lastReportAt = now();
		pending = true;
		open = true;
		client.activity(lastInput).catch(() => {}).finally(() => { pending = false; });
	}

	/** Report at once when nothing is being counted; otherwise once per interval. */
	function consider() {
		if (disposed || pending || !unreported() || !canReport() || !inFocus()) return;
		if (!open || !client.view.counting || now() - lastReportAt >= pingEveryMs) report();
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
		/** Called once a second: report input that has waited for its interval. */
		tick: consider,
		dispose() { disposed = true; controller.abort(); },
	};
}
