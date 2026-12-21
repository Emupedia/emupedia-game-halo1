// The tooltips of the page, in the page's theme instead of the browser's own.  What has a title (a server's button and the reason it cannot be pressed, the buttons of OpenCE's toolbar) shows it in a panel
// of the launcher's look when the pointer rests on it, or when it has the keyboard's focus; the browser's tooltip is not shown, because the title is taken off the element while the panel is up and put
// back after (so a screen reader has it the rest of the time).  The shell's own screens (#stage) have tips of their own and are left alone.
//
// A disabled button takes no pointer in some browsers (the mouse events are not sent at all), and its reason is the very thing worth telling, so style.css lets the pointer through it and the place of
// the disabled buttons under the pointer is looked at here.

const GAP = 10;          // between the element and its tooltip
const MARGIN = 8;        // between the tooltip and the edge of the window
const DELAY = 350;       // ms of rest before a pointer's tooltip shows, as the browser's own has (a focus shows it at once)
const ID = 'page-tip';

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/**
 * Where a tooltip of `size` goes for an `anchor` ({ left, top, right, bottom }) in a `viewport` ({ width, height }): under the anchor and in the middle of it, or over it when there is no room
 * below and there is above, and always inside the window with `margin` to spare.  Answers { left, top, placement: 'below' | 'above' }.
 */
export function place({ anchor, size, viewport, gap = GAP, margin = MARGIN }) {
	const left = clamp((anchor.left + anchor.right) / 2 - size.width / 2, margin, Math.max(margin, viewport.width - margin - size.width));
	const roomBelow = viewport.height - margin - (anchor.bottom + gap);
	const roomAbove = anchor.top - gap - margin;
	const placement = roomBelow >= size.height ? 'below' : roomAbove >= size.height ? 'above' : roomBelow >= roomAbove ? 'below' : 'above';
	const wanted = placement === 'below' ? anchor.bottom + gap : anchor.top - gap - size.height;
	return { left, top: clamp(wanted, margin, Math.max(margin, viewport.height - margin - size.height)), placement };
}

/** Starts the tooltips on the page: answers { stop }. */
export function tooltips(document, window = document.defaultView) {
	const tip = document.createElement('div');
	tip.className = 'page-tip';
	tip.id = ID;
	tip.setAttribute('role', 'tooltip');
	tip.hidden = true;
	document.body.append(tip);
	let current = null, timer = 0, queued = false, last = null;

	const inside = (element, x, y) => {
		const box = element.getBoundingClientRect();
		return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
	};
	// the element under the pointer that has a title: the nearest one up from where the pointer is, or the one the tooltip is up for while the pointer is still on it (its title is off while it is up), or a
	// disabled button of the same row that the pointer is over (it takes no pointer: the row has it)
	const find = (target, x, y) => {
		if (!(target instanceof Element) || target.closest('#stage')) return null;
		const own = target.closest('[title]');
		if (own) return own;
		if (current && inside(current, x, y)) return current;
		const scope = target.closest('li, .row, .button-bar, .part, section') ?? target;
		for (const button of scope.querySelectorAll(':disabled[title]')) if (inside(button, x, y)) return button;
		return null;
	};
	const hide = () => {
		clearTimeout(timer);
		timer = 0;
		tip.hidden = true;
		if (!current) return;
		const element = current;
		current = null;
		if (element.dataset.tipText !== undefined) {
			element.setAttribute('title', element.dataset.tipText);
			delete element.dataset.tipText;
		}
		if (element.getAttribute('aria-describedby') === ID) element.removeAttribute('aria-describedby');
	};
	// the title comes off the element when the pointer arrives (the browser's own tooltip waits longer than this one, and must never show) and goes back when the tooltip is down
	const stash = (element) => {
		const text = element.getAttribute('title');
		if (text === null) return;
		element.dataset.tipText = text;
		element.removeAttribute('title');
	};
	const show = (element) => {
		const text = element.dataset.tipText;
		if (!text || !text.trim()) return;
		if (!element.hasAttribute('aria-describedby')) element.setAttribute('aria-describedby', ID);
		tip.textContent = text;
		tip.style.left = '0px';
		tip.style.top = '0px';
		tip.hidden = false;
		const size = tip.getBoundingClientRect();
		const spot = place({ anchor: element.getBoundingClientRect(), size: { width: size.width, height: size.height }, viewport: { width: window.innerWidth, height: window.innerHeight } });
		tip.style.left = `${Math.round(spot.left)}px`;
		tip.style.top = `${Math.round(spot.top)}px`;
		tip.dataset.placement = spot.placement;
	};
	const rest = (element, delay) => {
		if (element === current) return;
		hide();
		if (!element) return;
		current = element;
		stash(element);
		timer = setTimeout(() => {
			timer = 0;
			if (current === element) show(element);
		}, delay);
	};

	const onMove = (event) => {
		if (event.pointerType === 'touch') return;
		last = event;
		if (queued) return;
		queued = true;
		window.requestAnimationFrame(() => {
			queued = false;
			if (!last) return;
			rest(find(last.target, last.clientX, last.clientY), DELAY);
		});
	};
	const onFocus = (event) => {
		const element = event.target instanceof Element ? event.target.closest('[title]') : null;
		if (!element || element.closest('#stage') || !element.matches(':focus-visible')) return;
		rest(element, 0);
	};
	const onKey = (event) => { if (event.key === 'Escape') hide(); };
	const stops = [
		['pointermove', onMove, { passive: true }], ['pointerdown', hide, true], ['scroll', hide, { capture: true, passive: true }], ['focusin', onFocus, true], ['focusout', hide, true], ['keydown', onKey, true],
	];
	for (const [type, fn, options] of stops) document.addEventListener(type, fn, options);
	document.documentElement.addEventListener('pointerleave', hide);
	return {
		stop() {
			hide();
			for (const [type, fn, options] of stops) document.removeEventListener(type, fn, options);
			document.documentElement.removeEventListener('pointerleave', hide);
			tip.remove();
		},
	};
}
