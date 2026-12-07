/** The plugin's dialogs. At most one is open, and which one follows from the state:
 *
 *   on a break or break over  ->  the countdown, then "Break over"
 *   break due                 ->  the reminder
 *   otherwise                 ->  the quick panel, if the learner asked for it
 *
 * Closing a dialog with the X or Escape means: Snooze for the reminder, End break
 * for the countdown, and just close for the panel.
 */
import { sessionLine } from '../core/session-rows.js';
import { formatCountdown, formatDuration } from '../core/time.js';
import { createButtonRow, element, setAttribute, setText } from './dom.js';
import { mountStatus } from './status.js';

export const HISTORY_VIEW = 'history';

export function createDialogs({ ctx, client, doc }) {
	let panelWanted = false;
	/** The open dialog: its mode, host handle and current accessible title. */
	let current = null;
	/** An action is on its way to the backend; the dialogs wait for its result. */
	let busy = false;
	let disposed = false;

	function wantedMode() {
		const view = client.status === 'ready' ? client.view : null;
		if (view?.phase === 'onBreak' || view?.phase === 'breakOver') return 'break';
		if (view?.phase === 'breakDue') return 'due';
		return panelWanted ? 'panel' : null;
	}

	function titleFor(mode) {
		const view = client.view;
		if (mode === 'due') return view.nextBreakKind === 'long' ? 'Time for a long break' : 'Time for a break';
		if (mode === 'break') {
			if (view.phase === 'breakOver') return 'Break over';
			return view.breakKind === 'long' ? 'On a long break' : 'On a break';
		}
		return 'Study Timer';
	}

	/** Run one backend action. Clicks while it runs are ignored, so a double click
	 * cannot skip two rounds. A failure reaches the host through the returned promise. */
	async function act(action) {
		if (busy || disposed) return;
		busy = true;
		try { await action(); }
		finally { busy = false; sync(); }
	}

	function part(tag, className, name, text) {
		const node = element(doc, tag, className, text);
		node.setAttribute('data-part', name);
		return node;
	}
	/** Keep `render` current until the dialog content is unmounted. */
	function follow(render, signal) {
		const unsubscribe = client.subscribe(render);
		signal.addEventListener('abort', unsubscribe, { once: true });
		render();
	}

	/** The panel's line for the session this window shows: its time today and in all.
	 * No line on a page that is not a session, or with time per session switched off.
	 * It needs the numbers only, so the panel never asks for session titles. */
	function sessionDetail(summary) {
		if (!summary || !client.snapshot.settings.timePerSession) return null;
		const session = client.place();
		return session === null ? null : sessionLine(summary.bySession, session);
	}

	const contents = {
		panel(container, signal) {
			const root = element(doc, 'div', 'st-dialog st-panel');
			const body = element(doc, 'div', 'st-panel-body'), links = element(doc, 'div', 'st-actions st-links');
			root.append(part('h2', 'st-heading', 'heading', 'Study Timer'), body, links);
			container.append(root);
			mountStatus({ ctx, client, doc, container: body, signal, detail: sessionDetail });
			ctx.ui.mountButton(links, {
				label: 'Open history', variant: 'ghost',
				onClick() { panelWanted = false; sync(); ctx.app.openView(HISTORY_VIEW); },
			}, { signal });
		},

		due(container, signal) {
			const root = element(doc, 'div', 'st-dialog st-due');
			const heading = part('h2', 'st-heading', 'heading', ''), text = part('p', 'st-text', 'text', '');
			const actions = element(doc, 'div', 'st-actions');
			root.append(heading, text, actions);
			container.append(root);
			const buttons = createButtonRow({ ctx, doc, container: actions, signal });
			follow(() => {
				const view = client.view;
				if (view?.phase !== 'breakDue') return; // about to be replaced
				const long = view.nextBreakKind === 'long';
				setText(heading, titleFor('due'));
				setText(text, `You have studied ${formatDuration(view.sinceBreakMs)} since your last break.${long ? ` Round ${view.round} of ${view.roundsBeforeLong}.` : ''}`);
				buttons([
					{ key: 'take', label: `Take a ${formatDuration(view.nextBreakMs)} break`, variant: 'default', onClick: () => act(() => client.startBreak()) },
					{ key: 'snooze', label: `Snooze ${client.snapshot.settings.snoozeMinutes} min`, variant: 'outline', onClick: () => act(() => client.snooze()) },
					{ key: 'skip', label: 'Skip', variant: 'ghost', onClick: () => act(() => client.skip()) },
				]);
			}, signal);
		},

		break(container, signal) {
			const root = element(doc, 'div', 'st-dialog st-break');
			const heading = part('h2', 'st-heading', 'heading', ''), clock = part('p', 'st-clock', 'clock', '');
			clock.setAttribute('role', 'timer');
			clock.setAttribute('aria-live', 'off');
			const text = part('p', 'st-text', 'text', ''), actions = element(doc, 'div', 'st-actions');
			root.append(heading, clock, text, actions);
			container.append(root);
			const buttons = createButtonRow({ ctx, doc, container: actions, signal });
			follow(() => {
				const view = client.view;
				if (!view?.breakKind) return; // about to be closed
				const over = view.phase === 'breakOver';
				setText(heading, titleFor('break'));
				setAttribute(clock, 'hidden', over ? '' : null);
				setText(clock, formatCountdown(view.breakRemainingMs));
				setText(text, over ? `Your ${formatDuration(view.breakPlannedMs)} break has ended.` : 'Study time is paused until you are back.');
				buttons([{
					key: 'end', label: over ? 'Back to studying' : 'End break now', variant: over ? 'default' : 'outline',
					onClick: () => act(() => client.endBreak()),
				}]);
			}, signal);
		},
	};

	/** The learner closed the dialog with the X or Escape. */
	function closedByLearner(mode) {
		if (current?.mode === mode) current = null;
		if (mode === 'panel') { panelWanted = false; return; }
		act(() => (mode === 'due' ? client.snooze() : client.endBreak())).catch(() => {});
	}

	function sync() {
		if (disposed || busy) return;
		const mode = wantedMode();
		if (current && current.mode !== mode) {
			if (current.mode === 'panel') panelWanted = false; // a reminder took over; do not come back by itself
			current.handle.dispose(); // closing from code is not the learner closing it
			current = null;
		}
		if (!mode) return;
		const title = titleFor(mode);
		if (!current) {
			current = { mode, title, handle: null };
			const opened = current;
			opened.handle = ctx.ui.openDialog({ title, content: contents[mode], onClose: () => closedByLearner(mode) }, { signal: ctx.signal });
		} else if (current.title !== title) {
			current.title = title;
			current.handle.update({ title });
		}
	}

	const unsubscribe = client.subscribe(sync);
	sync();

	return {
		openPanel() {
			if (disposed) return;
			panelWanted = true;
			sync();
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			unsubscribe();
			current?.handle?.dispose();
			current = null;
		},
	};
}
