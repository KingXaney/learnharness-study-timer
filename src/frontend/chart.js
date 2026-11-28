/** The 14-day bar chart. The bars are one SVG image with a sentence that sums it
 * up, and each bar carries its own title for pointer users. The day labels are
 * ordinary text under the image, so they keep their size when the chart shrinks. */
import { MINUTE, formatDuration } from '../core/time.js';
import { element, replaceChildren } from './dom.js';

const SVG = 'http://www.w3.org/2000/svg';
const SLOT = 40, BAR = 22, TOP = 8, PLOT = 120;

function shape(doc, tag, attributes = {}, text) {
	const node = doc.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
	if (text !== undefined) node.textContent = text;
	return node;
}

export function createChart({ doc, container, formats }) {
	let drawn = null;
	/** `days` is oldest first and ends today. Redraws only when a shown value changed. */
	return function render(days, goalMinutes) {
		const signature = `${goalMinutes}|${days.map(day => `${day.key}:${Math.floor(day.studyMs / MINUTE)}`).join('|')}`;
		if (signature === drawn) return;
		drawn = signature;

		const width = days.length * SLOT, baseline = TOP + PLOT, goalMs = goalMinutes * MINUTE;
		const scale = PLOT / Math.max(goalMs, MINUTE, ...days.map(day => day.studyMs));
		const total = days.reduce((sum, day) => sum + day.studyMs, 0);
		const longest = days.reduce((best, day) => (day.studyMs > best.studyMs ? day : best), days[0]);
		const summary = `Study time over the last ${days.length} days: ${formatDuration(total)} in total.`
			+ (longest.studyMs > 0 ? ` Longest day: ${formats.day(longest.dayStart)}, ${formatDuration(longest.studyMs)}.` : '');

		// The image stretches to the box; the labels below share its fourteen columns.
		const svg = shape(doc, 'svg', { class: 'st-chart-svg', viewBox: `0 0 ${width} ${baseline}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': summary });
		const labels = element(doc, 'ol', 'st-chart-days');
		labels.setAttribute('aria-hidden', 'true'); // the summary and the table already say this
		svg.append(shape(doc, 'line', { class: 'st-axis', x1: 0, x2: width, y1: baseline, y2: baseline }));
		days.forEach((day, index) => {
			const height = day.studyMs > 0 ? Math.max(2, Math.round(day.studyMs * scale * 10) / 10) : 0;
			const bar = shape(doc, 'rect', {
				class: index === days.length - 1 ? 'st-bar st-bar-today' : 'st-bar', 'data-day': day.key,
				x: index * SLOT + (SLOT - BAR) / 2, y: baseline - height, width: BAR, height,
			});
			bar.append(shape(doc, 'title', {}, `${formats.day(day.dayStart)}: ${formatDuration(day.studyMs)}`));
			svg.append(bar);
			const label = element(doc, 'li', index === days.length - 1 ? 'st-chart-day st-chart-day-today' : 'st-chart-day');
			label.append(element(doc, 'span', '', formats.weekday(day.dayStart)), element(doc, 'span', '', formats.dayNumber(day.dayStart)));
			labels.append(label);
		});
		if (goalMs > 0) {
			const y = Math.round((baseline - goalMs * scale) * 10) / 10;
			svg.append(shape(doc, 'line', { class: 'st-goal-line', 'data-goal': goalMinutes, x1: 0, x2: width, y1: y, y2: y }));
		}
		replaceChildren(container, svg, labels);
	};
}
