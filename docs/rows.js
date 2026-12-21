// The game's own settings, as rows of the game bar: Music and Sound FX (Sound); Frame rate, Scale and Field of view (Video, laid out as Half-Life's is, with the rows the game cannot have grayed); Mouse sensitivity, Vertical sensitivity, Invert mouse, Aim assist and
// Instant aim (Controls, Mouse controls); Controller navigation, Auto button detection and the sticks' dead zones (Controls, Gamepad controls); Show controls and Aim assist (Controls, Touch
// controls).  The keys and mouse buttons are the key screens' (halo-keys.js), but they are read here too, so that the game's own Controls Setup screen moves them.  Each is a setting of the game's (config.toml), read and set through the mailbox (settings-link.js), the ones that the
// game's own Settings screens show, with the values that those screens offer (tools/port_settings.py), so that the two agree.  The rows keep the shell's own: this adds to its lists.
//
// The shell asks a row for its value at once, so the rows read what the link has cached; `watch` keeps that current, and says when the game's own Settings screens changed something.

import { ACTIONS } from './halo-keys.js';

// the settings of the Game page: the HUD, the talking timer and the look of the menus, which the game's own Multiplayer HUD and User Interface screens have (tools/port_settings.py)
const GAME_SETTINGS = [
	'display.high_res_hud', 'display.high_res_text', 'display.match_timer', 'display.time_remaining', 'display.text_chat', 'display.chat_style', 'display.player_names', 'display.player_name_scale',
	'display.scoreboard_team_layout', 'display.scoreboard_background', 'audio.talking_timer', 'audio.timer_volume', 'display.map_selection_layout', 'display.map_thumbnail_style', 'display.widescreen_loading',
];

// the settings that the rows show: read when the game starts, and again when the game says one changed
export const SETTINGS = [
	'audio.music_volume', 'audio.effects_volume', 'display.vsync', 'display.max_fps', 'display.resolution_scaling', 'display.fov',
	'input.mouse_sensitivity', 'input.mouse_vertical_sensitivity', 'input.invert_mouse', 'input.mouse_aim_assist', 'display.direct_camera', 'input.touch_controls', 'input.touch_aim_assist',
	'input.controller_navigation', 'input.auto_button_detection', 'input.left_stick_dead_zone', 'input.right_stick_dead_zone',
	...GAME_SETTINGS,
	...ACTIONS.map((action) => action.id),
];

// how far a stick moves before it does anything: the game's own (about 27%), then 0% to 50% in steps of 5, as the game's Stick Dead Zones screen has them (tools/port_settings.py)
export const DEAD_ZONES = [['Default', '-1'], ...Array.from({ length: 11 }, (_, i) => [`${i * 5}%`, String(i * 5)])];

// the rates of the game's Frame rate limit that the row offers: the display's own (vsync on), or a count of frames a second with it off (display.max_fps counts only then)
export const FRAME_RATES = ['Display rate', '30', '60', '120', '144', '240'];
// the game's Resolution scaling: a part of the display, or the Xbox's own 480 lines
export const SCALES = [['Native', 'native'], ['75%', '75%'], ['50%', '50%'], ['25%', '25%'], ['Original', 'original']];
const SHOW = [['Auto', 'auto'], ['On', 'on'], ['Off', 'off']];
// the field of view goes from 80 to 150 degrees, with the game's own, 0, before it: the slider's first position is Default (75)
const FOV = { min: 75, max: 150, step: 5, dflt: 75 };
// the words of the game's own screens for the Game page's choices (tools/port_settings.py)
const TEXT_CHAT = [['Show', 'true'], ['Hide', 'false']];
const CHAT_STYLE = [['Colors', 'colors'], ['White', 'white']];
const PLAYER_NAMES = [['All', 'all'], ['Allies', 'allies'], ['Enemies', 'enemies'], ['None', 'none']];
const NAME_SIZES = [0.5, 0.75, 1, 1.25, 1.5, 2].map((size) => [`${size}x`, String(size)]);
const SCOREBOARD = [['Teams', 'teams'], ['By score', 'score']];
const MENU_STYLES = [['Default', 'original'], ['Modern', 'filmstrip'], ['Xbox', 'xbox']];
const THUMBNAILS = [['Default', 'default'], ['Original', 'original']];
const SENSITIVITY = { min: 0.1, max: 4, step: 0.1, dflt: 1 };
const VERTICAL = { min: 0, max: 4, step: 0.1, dflt: 0 };

const HELP = {
	music: 'The game\'s own volume for its music. The volume of the bar is the loudness of the whole page; this is the balance inside the game.',
	effects: 'The game\'s own volume for its sound effects and voices.',
	frameRate: 'The most frames a second the game draws. Display rate waits for the screen instead, which is as fast as the screen is.',
	scale: 'How much of the screen\'s own resolution the game draws at. Native is all of it; 75% to 25% draw less and are lighter on the graphics card; Original is the Xbox\'s 480 lines.',
	fov: 'How wide the view is on foot, in degrees, at 16:9. Default keeps the game\'s own view.',
	renderer: 'What draws the picture. The game chose it when it started; it cannot be changed here.',
	aspect: 'The shape of the picture in the window. The game fills its window. Holding it to another shape needs the page to resize its picture, which it cannot do while the game draws on a thread of its own.',
	scaler: 'How a picture smaller than the window is enlarged to it. The page cannot do that for this game: it gets no pixels from the game, which draws on a thread of its own. Scale, above, is how large the game draws.',
	screenEffects: 'Screen effects (CRT, LCD and handheld looks) are drawn over a copy of the game\'s picture. The page gets no pixels from the game, which draws on a thread of its own, so there is nothing to draw them over.',
	performance: 'Turns off what copies the game\'s picture on every frame: the screen effects and the Scaler. The page cannot copy this game\'s picture while the game draws on a thread of its own, so neither is here to turn off.',
	sensitivity: 'How far the view turns for each movement of the mouse. The game starts at 1.',
	vertical: 'How far the view turns up and down for each movement of the mouse. Same follows the sensitivity above.',
	invert: 'Move the mouse back to look up, and forward to look down, as a flight stick does.',
	show: 'When the touch controls show: Auto while there is a touchscreen and no controller, On, or Off.',
	assist: 'A swipe on the screen turns the view with the game\'s aim assist, as the stick does, so that the sights stay on a target.',
	mouseAssist: 'Slow and drag the view along with a target while aiming with the mouse, as with a controller.',
	instant: 'In first person, turn the view the moment the mouse moves, not up to two ticks later.',
	navigation: 'Use the controller\'s buttons for shortcuts in the game\'s menus.',
	buttons: 'Show the controller\'s buttons in the game while a pad is connected, and the keyboard\'s again when it is unplugged.',
	leftStick: 'How far the left stick moves before you move. Default is the game\'s own, about 27%.',
	rightStick: 'How far the right stick moves before the view turns. Default is the game\'s own, about 27%.',
	highResHud: 'Draw the HUD from the high-res redraws. Off draws the game\'s own pictures, as the Xbox had them.',
	highResText: 'Draw text and titles with high-res fonts. Off draws the game\'s own.',
	matchTimer: 'Draw a clock at the bottom right in multiplayer, counting up from the start of the game.',
	timeRemaining: 'Count down a time limit\'s end in the HUD\'s messages, as Halo PC does.',
	textChat: 'Show the text chat in multiplayer, or hide it: no lines, and its keys open nothing.',
	chatText: 'The text chat\'s colors: Colors gives each name its team\'s color; White is as Custom Edition has it.',
	playerNames: 'In multiplayer, whose names are drawn above their heads.',
	nameSize: 'How large the players\' names are drawn.',
	scoreboardLayout: 'A team game\'s scoreboard: a column for each team, or every player in order of score.',
	scoreboardPanel: 'Draw a panel behind the scoreboard, for clearer text.',
	talkingTimer: 'Call the game clock aloud in multiplayer: the seconds left, a countdown, and each new minute.',
	timerVolume: 'The talking timer\'s voice. 80% plays it as recorded; 100% is 25% louder.',
	appearance: 'How the game\'s menus list the maps: the style of the list, its thumbnails, and the loading screen.',
	menuStyle: 'Default lists names. Modern adds thumbnails. Xbox shows three cards side by side.',
	thumbnails: 'Default fills the panel. Original centres a smaller picture with a border.',
	widescreenLoading: 'Widen the original loading screen, keeping its stock sweep and glow trails.',
	saved: 'The saved games and settings that this browser keeps for the game: export them, import them, or forget them.',
};
export const GAME_HELP = 'The game\'s HUD and the look of its menus, the talking timer, and its saved games.';
export const GAMEPAD_HELP ='The controller: its menu shortcuts, which buttons the game shows, and how far each stick moves before it does anything.';
export const TOUCH_HELP = 'The touch controls for phones and tablets: when they show, and whether a swipe gets the aim assist.';

// the folders of saved files that the Saved Data page lists; the rest are counted
const SHOWN_SAVES = 12;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const number = (text) => {
	if (text === null || text === '') return null;
	const value = Number(text);
	return Number.isFinite(value) ? value : null;
};

/** The label of the game's frame rate: the display's own while it waits for the screen, else the count of frames a second, or Custom (...) for a limit that its screens set and the row does not offer; null while it is not known. */
export function frameRateChoice(vsync, maxFps) {
	if (vsync === null || maxFps === null) return null;
	if (vsync === 'true') return 'Display rate';
	if (FRAME_RATES.includes(maxFps) && maxFps !== 'Display rate') return maxFps;
	if (maxFps === '-1') return 'Custom (no limit)';
	if (maxFps === '0') return 'Custom (auto)';
	return `Custom (${maxFps})`;
}

/** The settings to write for a label of FRAME_RATES, in order. */
export function frameRateSettings(label) {
	return label === 'Display rate' ? [['display.vsync', 'true']] : [['display.vsync', 'false'], ['display.max_fps', label]];
}

const NONE = Symbol('nothing waiting');

/**
 * A function that sends the newest of the values it is given, at most one at a time and at most once for each `interval` ms, the first at once: a slider that is dragged for a second writes about
 * 8 times, each of them a write of config.toml, and the last value always goes.  send(value) answers a promise.  idle() says whether none is waiting or on its way.
 */
export function throttled(send, { interval = 125, schedule = (fn, ms) => setTimeout(fn, ms), now = () => performance.now() } = {}) {
	let pending = NONE, inFlight = false, waiting = false, last = -Infinity;
	const go = () => {
		if (inFlight || waiting || pending === NONE) return;
		const wait = last + interval - now();
		if (wait > 0) {
			waiting = true;
			schedule(() => { waiting = false; go(); }, wait);
			return;
		}
		const value = pending;
		pending = NONE;
		inFlight = true;
		last = now();
		Promise.resolve(send(value)).catch(() => {}).then(() => { inFlight = false; go(); });
	};
	const write = (value) => { pending = value; go(); };
	write.idle = () => pending === NONE && !inFlight;
	return write;
}

/**
 * The rows for a link (settings-link.js).  onNotKept() is called when the game set a value and could not write config.toml.  Answers { menu, watch }: menu is what createCanvasShell takes as bar.menu (icons, sound,
 * video, mouse.rows, touch), each of them a function that adds its rows to the shell's list `d` (with the shell's helpers `ui`) and adds none while the engine has no mailbox; watch(onChange) looks, every
 * `period` ms, at whether the game says a setting changed, reads the settings again when it does, and calls onChange() when a value moved (never in the middle of a slider being dragged); it answers a function that stops it.
 */
export function haloRows(link, { schedule = (fn, ms) => setTimeout(fn, ms), now = () => performance.now(), onNotKept = () => {}, saved = null } = {}) {
	let seen = null;            // the game's count of changed settings when the settings were last read
	let ownBase = 0;            // how many of the rows' own writes had been answered by then
	let ownAnswered = 0;        // how many of the rows' own writes have been answered: each moved the game's count by one
	let outstanding = 0;        // how many are on their way
	let lastWrite = -Infinity;
	const writers = new Map();

	// a write of a row's own moves the game's count too, which is not a change to read again: they are counted, and a change beyond them is someone else's (the game's own Settings screens)
	const write = (name, value) => {
		lastWrite = now();
		outstanding++;
		return link.set(name, value).then((answer) => {
			outstanding--;
			if (answer.status === 'done' || answer.status === 'notKept') ownAnswered++;
			lastWrite = now();
			if (answer.status === 'notKept') onNotKept();
			return answer;
		}, (error) => {
			outstanding--;
			throw error;
		});
	};
	const foreign = () => link.changes() - seen - (ownAnswered - ownBase);
	const slider = (name) => {
		if (!writers.has(name)) writers.set(name, throttled((value) => write(name, value), { schedule, now }));
		return writers.get(name);
	};
	// a slider that was dragged shows where it was dragged to until the game has the value: what the link has cached is the one before, and the slider would go back to it when it is let go of
	const dragged = new Map();
	const held = (name, cached) => (dragged.has(name) && !writers.get(name).idle() ? dragged.get(name) : cached());
	const send = (name, shown, text) => {
		dragged.set(name, shown);
		slider(name)(text);
	};
	const busy = () => [...writers.values()].some((writer) => !writer.idle());
	const writeAll = (pairs, ui) => pairs.reduce((done, [name, value]) => done.then(() => write(name, value)), Promise.resolve()).then(() => ui.render());

	const percent = (name) => {
		const value = number(link.cached(name));
		return value === null ? null : clamp(Math.round(value * 100), 0, 100);
	};
	const volume = (label, name, help, { step = 1, dflt = 100 } = {}) => ({
		kind: 'range', label, min: 0, max: 100, step, dflt, live: true, help, fmt: (value) => `${Math.round(value)}%`,
		get: () => held(name, () => percent(name) ?? dflt),
		set: (value) => send(name, value, String(Math.round(value) / 100)),
	});
	const toggle = (ui, label, name, dflt, help) => {
		const cached = link.cached(name);
		const on = cached === null ? dflt : cached === 'true';
		return { kind: 'toggle', label, value: on ? 'On' : 'Off', help, act: () => { write(name, String(!on)).then(() => ui.render()); } };
	};
	// a list of the labels of a setting's words: the row shows the one it has, and a choice is made at once
	// (the game says a size as 1.0, and the list has 1: the same size, so a number is compared as one)
	const same = (a, b) => a === b || (a !== null && b !== null && a !== '' && b !== '' && Number.isFinite(Number(a)) && Number(a) === Number(b));
	const words = (ui, label, help, name, list) => {
		const cached = link.cached(name);
		const shown = list.find(([, word]) => same(word, cached));
		return ui.choiceRow({
			label, help, value: shown ? shown[0] : cached ?? '',
			choices: () => list.map(([text, word]) => ({ label: text, checked: same(link.cached(name), word), set: () => writeAll([[name, word]], ui) })),
		});
	};

	// a stick's dead zone: the row shows the percent that the game has, whether or not the list has it, and Default while it has not been read
	const deadZone = (ui, label, name, help) => {
		const cached = link.cached(name);
		const shown = DEAD_ZONES.find(([, word]) => word === cached);
		const percent = number(cached);
		return ui.choiceRow({
			label, help, value: shown ? shown[0] : percent === null ? DEAD_ZONES[0][0] : `${percent}%`,
			choices: () => DEAD_ZONES.map(([text, word]) => ({ label: text, checked: link.cached(name) === word, set: () => writeAll([[name, word]], ui) })),
		});
	};

	const menu = {
		icons: {
			Music: 'note', 'Sound FX': 'sparkles', 'Field of view': 'eye', 'Mouse sensitivity': 'gauge', 'Vertical sensitivity': 'vmove', 'Invert mouse': 'repeat', 'Aim assist': 'target', 'Instant aim': 'gauge',
			// (Game and About Halo have Master Chief's helmet, which the shell draws as an outline: ICON.halo, bar.js)
			Game: 'halo', 'About Halo': 'halo', 'High-res HUD': 'image', 'High-res text': 'type', 'Match timer': 'stopwatch', 'Time remaining': 'stopwatch', 'Text chat': 'voice', 'Chat text': 'type', 'Player names': 'tag',
			'Player name size': 'zoom', 'Scoreboard layout': 'list', 'Scoreboard panel': 'layers', 'Talking timer': 'volume', 'Timer volume': 'volume', 'Menu appearance': 'list', 'Menu style': 'grid',
			'Thumbnail style': 'image', 'Widescreen loading': 'wide',
		},
		sound(d) {
			if (!link.available()) return d;
			d.push(volume('Music', 'audio.music_volume', HELP.music), volume('Sound FX', 'audio.effects_volume', HELP.effects));
			return d;
		},
		// The Video section is laid out as Half-Life's is: what draws, the frame rate, the shape and size of the picture, the Scaler and the Effects, then Brightness, and Performance mode.  The shell has put
		// Brightness (and a separator) in `d` before this runs; the rows go around it.  The ones that the game cannot have are grayed, and their bubbles say why: the game draws on a thread of its own and gives the page
		// no pixels (shell options `effects: false`), so what needs a copy of its picture, or a size that the page chooses, is not there.
		video(d, ui) {
			if (!link.available()) return d;
			const grayed = (label, value, help) => ({ kind: 'go', label, value, help, disabled: true, act() {} });
			const current = () => frameRateChoice(link.cached('display.vsync'), link.cached('display.max_fps'));
			const frameRate = ui.choiceRow({
				label: 'Frame rate', help: HELP.frameRate, value: current() ?? '',
				choices: () => FRAME_RATES.map((rate) => ({ label: rate, checked: rate === current(), set: () => writeAll(frameRateSettings(rate), ui) })),
			});
			const fov = {
				kind: 'range', label: 'Field of view', ...FOV, live: true, help: HELP.fov, fmt: (value) => (value === FOV.min ? 'Default' : `${Number(Number(value).toFixed(1))}°`),
				get: () => held('display.fov', () => {
					const value = number(link.cached('display.fov'));
					// (a field of view below the slider's first place, which a config.toml that was edited can have, is said in degrees with the slider at its first place; 75 itself is 75.01, as 75 is Default)
					if (value === null || value <= 0) return FOV.dflt;
					if (value < FOV.min + FOV.step) return value === FOV.min ? FOV.min + 0.01 : value;
					return clamp(Math.round(value / FOV.step) * FOV.step, FOV.min, FOV.max);
				}),
				set: (value) => send('display.fov', value, value <= FOV.min ? '0' : String(Math.round(value))),
			};
			const above = [
				grayed('Renderer', 'WebGL 2', HELP.renderer), frameRate, grayed('Aspect ratio', 'Fill the window', HELP.aspect),
				words(ui, 'Scale', HELP.scale, 'display.resolution_scaling', SCALES), grayed('Scaler', '—', HELP.scaler), grayed('Effects', 'Off', HELP.screenEffects),
			];
			const at = d.findIndex((item) => item.label === 'Brightness');
			const brightness = at < 0 ? d.length : at;
			d.splice(brightness, 0, ...above);
			d.splice(brightness + above.length + 1, 0, fov);                    // (under Brightness, where Half-Life has Gamma)
			if (d.at(-1)?.kind !== 'sep') d.push({ kind: 'sep' });
			d.push({ kind: 'toggle', label: 'Performance mode', value: 'Off', help: HELP.performance, disabled: true, act() {} });
			return d;
		},
		mouse: {
			rows(d, ui) {
				if (!link.available()) return d;
				const sensitivity = (label, name, range, help) => ({
					kind: 'range', label, ...range, live: true, help, fmt: (value) => (range.min === 0 && value === 0 ? 'Same' : Number(value).toFixed(1)),
					get: () => held(name, () => clamp(number(link.cached(name)) ?? range.dflt, range.min, range.max)),
					set: (value) => send(name, value, String(Math.round(value * 10) / 10)),
				});
				d.push(sensitivity('Mouse sensitivity', 'input.mouse_sensitivity', SENSITIVITY, HELP.sensitivity));
				d.push(sensitivity('Vertical sensitivity', 'input.mouse_vertical_sensitivity', VERTICAL, HELP.vertical));
				d.push(toggle(ui, 'Invert mouse', 'input.invert_mouse', false, HELP.invert));
				d.push(toggle(ui, 'Aim assist', 'input.mouse_aim_assist', false, HELP.mouseAssist));
				d.push(toggle(ui, 'Instant aim', 'display.direct_camera', true, HELP.instant));
				return d;
			},
		},
		gamepad: {
			help: GAMEPAD_HELP,
			rows(d, ui) {
				if (!link.available()) return d;
				d.push(toggle(ui, 'Controller navigation', 'input.controller_navigation', true, HELP.navigation));
				d.push(toggle(ui, 'Auto button detection', 'input.auto_button_detection', true, HELP.buttons));
				d.push(deadZone(ui, 'Left stick dead zone', 'input.left_stick_dead_zone', HELP.leftStick));
				d.push(deadZone(ui, 'Right stick dead zone', 'input.right_stick_dead_zone', HELP.rightStick));
				return d;
			},
		},
		touch: {
			help: TOUCH_HELP,
			rows(d, ui) {
				if (!link.available()) return d;
				d.push(words(ui, 'Show controls', HELP.show, 'input.touch_controls', SHOW));
				d.push(toggle(ui, 'Aim assist', 'input.touch_aim_assist', true, HELP.assist));
				return d;
			},
		},
		// The Game page: the HUD, the talking timer and the look of the menus, then the saved games.  Without the mailbox it has the saved games alone, which the page reads from the browser's files itself.
		game: {
			help: GAME_HELP,
			rows(d, ui) {
				if (link.available()) {
					d.push({ kind: 'grp', label: 'HUD' });
					d.push(toggle(ui, 'High-res HUD', 'display.high_res_hud', true, HELP.highResHud));
					d.push(toggle(ui, 'High-res text', 'display.high_res_text', true, HELP.highResText));
					d.push(toggle(ui, 'Match timer', 'display.match_timer', false, HELP.matchTimer));
					d.push(toggle(ui, 'Time remaining', 'display.time_remaining', true, HELP.timeRemaining));
					d.push(words(ui, 'Text chat', HELP.textChat, 'display.text_chat', TEXT_CHAT));
					d.push(words(ui, 'Chat text', HELP.chatText, 'display.chat_style', CHAT_STYLE));
					d.push(words(ui, 'Player names', HELP.playerNames, 'display.player_names', PLAYER_NAMES));
					d.push(words(ui, 'Player name size', HELP.nameSize, 'display.player_name_scale', NAME_SIZES));
					d.push(words(ui, 'Scoreboard layout', HELP.scoreboardLayout, 'display.scoreboard_team_layout', SCOREBOARD));
					d.push(toggle(ui, 'Scoreboard panel', 'display.scoreboard_background', true, HELP.scoreboardPanel));
					d.push({ kind: 'sep' });
					d.push(toggle(ui, 'Talking timer', 'audio.talking_timer', false, HELP.talkingTimer));
					d.push(volume('Timer volume', 'audio.timer_volume', HELP.timerVolume, { step: 10, dflt: 80 }));
					d.push({ kind: 'sep' });
					const style = MENU_STYLES.find(([, word]) => word === link.cached('display.map_selection_layout'));
					d.push(ui.goRow('Menu appearance', 'appearance', style ? style[0] : '', HELP.appearance));
				}
				d.push(ui.goRow('Saved Data', 'saved', saved?.summary() ?? '', HELP.saved));
				return d;
			},
		},
		// the pages of the game's own that the Game page opens (the shell's `bar.menu.views`)
		views: {
			appearance(d, ui) {
				if (!link.available()) return d;
				d.push(words(ui, 'Menu style', HELP.menuStyle, 'display.map_selection_layout', MENU_STYLES));
				d.push(words(ui, 'Thumbnail style', HELP.thumbnails, 'display.map_thumbnail_style', THUMBNAILS));
				d.push(toggle(ui, 'Widescreen loading', 'display.widescreen_loading', true, HELP.widescreenLoading));
				return d;
			},
			saved(d, ui) {
				const groups = saved?.groups() ?? [];
				if (!groups.length) d.push({ kind: 'note', label: 'No saved games yet.', info: true });
				else {
					d.push({ kind: 'grp', label: 'Saved games' });
					for (const { label, text } of groups.slice(0, SHOWN_SAVES)) d.push({ kind: 'info', label, value: text });
					if (groups.length > SHOWN_SAVES) d.push({ kind: 'note', label: `and ${groups.length - SHOWN_SAVES} more`, info: true });
				}
				return ui.dataRows(d);
			},
		},
	};

	const watch = (onChange, { period = 120 } = {}) => {
		let stopped = false, refreshing = false, dirty = false;
		// (a value moved: draw the rows again, once nothing of the player's is being written)
		const draw = () => {
			if (!dirty || now() - lastWrite < 300 || busy()) return;
			dirty = false;
			onChange();
		};
		const refresh = async () => {
			refreshing = true;
			const at = link.changes(), first = seen === null, answeredAtStart = ownAnswered;
			let complete = true;
			for (const name of SETTINGS) {
				const before = link.cached(name);
				const answer = await link.get(name);
				// (no answer at all: the game shows no frames, and it is asked again; any other answer is the game's last word, a build without the setting among them)
				if (answer.status === 'timeout' || answer.status === 'unavailable') { complete = false; break; }
				if (answer.status !== 'done') continue;
				if (link.cached(name) !== before) dirty = true;
			}
			if (complete) {
				seen = at;
				ownBase = answeredAtStart;
				// (a setting that someone set through the link has its value cached already: the rows are drawn again all the same)
				if (!first) dirty = true;
			}
			refreshing = false;
			draw();
		};
		const tick = () => {
			if (stopped) return;
			if (link.available() && !refreshing && outstanding === 0 && (seen === null || foreign() !== 0)) refresh();
			draw();
			schedule(tick, period);
		};
		schedule(tick, period);
		return () => { stopped = true; };
	};

	return { menu, watch };
}
