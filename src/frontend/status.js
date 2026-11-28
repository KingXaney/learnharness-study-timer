/** The live block shared by the quick panel and the page: the clock, one line that
 * says what is going on, today's numbers and the two controls. */
import { MINUTE, formatClock, formatCountdown, formatDuration } from '../core/time.js';
import { createButtonRow, element, plural, setAttribute, setText } from './dom.js';

const NO_TIME = '–:––';

function lineFor(view) {
	switch (view.phase) {
		case 'studying':
			if (view.untilBreakMs === null) return 'Break reminders are off';
			return `Next ${view.nextBreakKind === 'long' ? 'long break' : 'break'} in ${formatCountdown(view.untilBreakMs)}`;
		case 'paused': return 'Paused';
		case 'breakDue': return 'Break due';
		case 'onBreak': return `On a break, ${formatCountdown(view.breakRemainingMs)} left`;
		case 'breakOver': return 'Break over';
		default: return 'Not counting: no activity';
	}
}

export function todayLine(summary) {
	if (!summary) return 'Today: loading…';
	const { studyMs, taken, goalMinutes } = summary.today;
	const parts = [`Today ${formatDuration(studyMs)}${goalMinutes ? ` of ${formatDuration(goalMinutes * MINUTE)}` : ''}`, plural(taken, 'break')];
	if (goalMinutes) parts.push(`Streak ${plural(summary.streakDays, 'day')}`);
	return parts.join(' · ');
}

export function mountStatus({ ctx, client, doc, container, signal }) {
	const root = element(doc, 'section', 'st-status');
	root.setAttribute('aria-label', 'Study timer');
	const part = (tag, className, name, text) => {
		const node = element(doc, tag, className, text);
		node.setAttribute('data-part', name);
		return node;
	};
	const clock = part('p', 'st-clock', 'clock', NO_TIME);
	clock.setAttribute('role', 'timer');
	clock.setAttribute('aria-live', 'off'); // a running clock is not announced every second
	const caption = part('p', 'st-caption', 'caption', 'since your last break');
	const line = part('p', 'st-line', 'line', '');
	const today = part('p', 'st-today', 'today', '');
	const actions = element(doc, 'div', 'st-actions');
	root.append(clock, caption, line, today, actions);
	container.append(root);

	const buttons = createButtonRow({ ctx, doc, container: actions, signal });
	const releaseHistory = client.wantHistory();

	function render() {
		const { status, view } = client;
		setAttribute(root, 'data-status', status);
		setText(clock, view ? formatClock(view.sinceBreakMs) : NO_TIME);
		if (status === 'error') {
			setAttribute(line, 'role', 'alert');
			setText(line, `${client.error} Your records were not changed.`);
			setText(today, '');
			buttons([{ key: 'retry', label: 'Retry', variant: 'outline', onClick: () => client.refresh() }]);
			return;
		}
		setAttribute(line, 'role', null);
		if (!view) {
			setText(line, 'Loading…');
			setText(today, '');
			buttons([]);
			return;
		}
		setAttribute(root, 'data-phase', view.phase);
		setText(line, lineFor(view));
		setText(today, todayLine(client.summary()));
		const onBreak = view.phase === 'onBreak' || view.phase === 'breakOver';
		const paused = client.snapshot.state.paused;
		buttons([
			{ key: 'toggle', label: paused ? 'Resume' : 'Pause', variant: 'outline', disabled: onBreak, onClick: () => (paused ? client.resume() : client.pause()) },
			{ key: 'break', label: 'Take a break now', variant: 'outline', disabled: onBreak, onClick: () => client.startBreak() },
		]);
	}

	const unsubscribe = client.subscribe(render);
	render();
	signal.addEventListener('abort', () => { unsubscribe(); releaseHistory(); }, { once: true });
}
