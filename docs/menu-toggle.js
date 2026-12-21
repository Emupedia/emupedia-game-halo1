// In a narrow window the launcher's menu is a list that a button in the masthead opens over the page (style.css: the narrow window).  This works the button: it opens and shuts the list, and the list is shut
// by a click on one of its links (the browser takes the reader to the screen that it names), by a click on the dimmed page under it, by Escape, and by the window becoming wide, where the menu is a column
// beside the screens and the button is gone.  The launcher says which with the class menu-open, and the button with aria-expanded and its label.

/** The width at which the menu is a column beside the screens (style.css: min-width), and not a list that is opened. */
export const WIDE = 939;

/**
 * Starts it on the page: answers { close }, or null when the page has no button or no menu.
 */
export function menuToggle(document, window = document.defaultView) {
	const button = document.getElementById('menu-toggle');
	const menu = document.querySelector('#launcher .menu');
	if (!button || !menu) return null;
	const launcher = document.getElementById('launcher');
	const backdrop = document.getElementById('menu-backdrop');
	let open = false;
	const set = (on) => {
		open = on;
		launcher?.classList.toggle('menu-open', on);
		button.setAttribute('aria-expanded', on);
		button.setAttribute('aria-label', on ? 'Close the menu' : 'Open the menu');
	};
	const close = () => set(false);
	button.addEventListener('click', () => set(!open));
	for (const link of menu.querySelectorAll('a')) link.addEventListener('click', close);
	backdrop?.addEventListener('click', close);
	document.addEventListener('keydown', (event) => {
		if (!open || event.key !== 'Escape') return;
		close();
		button.focus();
	});
	window.addEventListener('resize', () => { if (open && window.innerWidth >= WIDE) close(); });
	set(false);
	return { close };
}
