/** Small DOM helpers. Text always goes in as text, never as markup. */

export function element(doc, tag, className, text) {
	const node = doc.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

/** Write text only when it changed, so a tick that changes nothing touches nothing. */
export function setText(node, text) {
	if (node.textContent !== text) node.textContent = text;
}

export function setAttribute(node, name, value) {
	if (value === null || value === undefined || value === false) node.removeAttribute(name);
	else if (node.getAttribute(name) !== String(value)) node.setAttribute(name, String(value));
}

/** Show or hide a node with the `hidden` attribute. */
export function setShown(node, shown) {
	setAttribute(node, 'hidden', shown ? null : '');
}

export function replaceChildren(node, ...children) {
	while (node.firstChild) node.firstChild.remove();
	node.append(...children);
}

export const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** A row of host buttons that follows a wanted list: buttons are mounted, updated
 * and removed as the list changes, and stay in the list's order. */
export function createButtonRow({ ctx, doc, container, signal }) {
	const mounted = new Map(); // key -> { slot, handle, label, disabled }
	return function render(wanted) {
		for (const [key, entry] of mounted) {
			if (wanted.some(button => button.key === key)) continue;
			entry.handle.dispose();
			entry.slot.remove();
			mounted.delete(key);
		}
		let previous = null;
		for (const { key, ...props } of wanted) {
			let entry = mounted.get(key);
			if (!entry) {
				const slot = element(doc, 'span', 'st-button');
				entry = { slot, handle: ctx.ui.mountButton(slot, props, { signal }), label: props.label, disabled: Boolean(props.disabled) };
				mounted.set(key, entry);
			} else if (entry.label !== props.label || entry.disabled !== Boolean(props.disabled)) {
				entry.handle.update(props);
				entry.label = props.label;
				entry.disabled = Boolean(props.disabled);
			}
			const expected = previous ? previous.nextSibling : container.firstChild;
			if (expected !== entry.slot) container.insertBefore(entry.slot, expected);
			previous = entry.slot;
		}
	};
}
