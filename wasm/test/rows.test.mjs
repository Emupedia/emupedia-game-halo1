// The game's own settings as rows of the game bar (wasm/web/rows.js), on a fake link and a fake shell.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACTIONS } from '../web/halo-keys.js';
import { DEAD_ZONES, FRAME_RATES, SCALES, SETTINGS, frameRateChoice, frameRateSettings, haloRows, throttled } from '../web/rows.js';

/** A link whose game holds `values`; the link's cache holds them too (primed), or nothing until a get (a game just started). `written` is every set, in order; bump() is a setting that the game's own Settings screen changed. */
function fakeLink({ available = true, values = {}, primed = true } = {}) {
	const written = [], reads = [], cache = primed ? { ...values } : {};
	let changes = 0;
	return {
		written, reads, values,
		available: () => available,
		cached: (name) => (name in cache ? cache[name] : null),
		get: async (name) => {
			reads.push(name);
			if (!(name in values)) return { status: 'noSuchSetting', value: '' };
			cache[name] = values[name];
			return { status: 'done', value: values[name] };
		},
		set: async (name, value) => { written.push([name, value]); values[name] = value; cache[name] = value; changes++; return { status: 'done', value }; },
		changes: () => changes,
		bump(name, value) { values[name] = value; changes++; },
	};
}

/** The shell's helpers as a row needs them. */
function fakeUi() {
	const ui = { renders: 0, choiceRow: (spec) => ({ kind: 'go', ...spec, act() {} }), render() { ui.renders++; } };
	return ui;
}

/** Timers that the test moves. */
function fakeClock() {
	const timers = [];
	let time = 0;
	return {
		now: () => time,
		schedule: (fn, ms) => { timers.push({ at: time + ms, fn }); },
		async advance(ms) {
			const end = time + ms;
			while (time < end) {
				time = Math.min(end, time + 1);
				for (const timer of timers.filter((t) => t.at <= time)) { timers.splice(timers.indexOf(timer), 1); timer.fn(); }
				for (let i = 0; i < 6; i++) await Promise.resolve();
			}
		},
	};
}

const START = {
	'audio.music_volume': '0.5', 'audio.effects_volume': '1.0', 'display.vsync': 'false', 'display.max_fps': '60', 'display.resolution_scaling': '75%', 'display.fov': '0.0',
	'input.mouse_sensitivity': '1.5', 'input.mouse_vertical_sensitivity': '0.0', 'input.invert_mouse': 'false', 'input.touch_controls': 'auto', 'input.touch_aim_assist': 'true',
};

// what the shell has in the Video section before the game's rows are added: Brightness, which the shell makes, and the separator that it puts after it for a game with rows of its own
const SHELL_VIDEO = [{ kind: 'range', label: 'Brightness' }, { kind: 'sep' }];

/** The rows of one menu, with the clock and link that built them. */
function menus(values = START, options = {}) {
	const link = fakeLink({ values: { ...values }, primed: options.primed !== false }), clock = fakeClock(), ui = fakeUi();
	const rows = haloRows(link, { schedule: clock.schedule, now: clock.now, ...options });
	const of = (build, seed = []) => { const d = [...seed]; build(d, ui); return d; };
	return {
		link, clock, ui, rows,
		sound: () => of(rows.menu.sound),
		video: () => of(rows.menu.video, SHELL_VIDEO),
		mouse: () => of(rows.menu.mouse.rows),
		touch: () => of(rows.menu.touch.rows),
		gamepad: () => of(rows.menu.gamepad.rows),
	};
}
// (the chain of promises of a write is over by the next turn of the real timers)
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const row = (d, label) => d.find((r) => r.label === label);
const labels = (d) => d.map((r) => r.label);

test('an engine with no mailbox gets no rows', () => {
	const link = fakeLink({ available: false });
	const { menu } = haloRows(link);
	for (const build of [menu.sound, menu.video, menu.mouse.rows, menu.touch.rows, menu.gamepad.rows]) {
		const d = [];
		assert.equal(build(d, fakeUi()), d);
		assert.deepEqual(d, []);
	}
});

test('Sound has Music and Sound FX, 0 to 100 in the game\'s tenths of 1', async () => {
	const m = menus();
	const d = m.sound();
	assert.deepEqual(labels(d), ['Music', 'Sound FX']);
	const music = row(d, 'Music'), effects = row(d, 'Sound FX');
	for (const slider of [music, effects]) assert.deepEqual([slider.kind, slider.min, slider.max, slider.step, slider.dflt, slider.live], ['range', 0, 100, 1, 100, true]);
	assert.equal(music.get(), 50);
	assert.equal(effects.get(), 100);
	assert.equal(music.fmt(30), '30%');
	music.set(30);
	await settle();
	assert.deepEqual(m.link.written, [['audio.music_volume', '0.3']]);
	effects.set(0);
	await m.clock.advance(200);
	assert.deepEqual(m.link.written.at(-1), ['audio.effects_volume', '0']);
});

test('Video is laid out as Half-Life\'s: what draws, frame rate, aspect ratio, scale, scaler and effects, then Brightness and the field of view, and Performance mode', () => {
	const d = menus().video();
	assert.deepEqual(d.filter((r) => r.kind !== 'sep').map((r) => r.label),
		['Renderer', 'Frame rate', 'Aspect ratio', 'Scale', 'Scaler', 'Effects', 'Brightness', 'Field of view', 'Performance mode']);
	const kinds = d.map((r) => r.kind);
	assert.deepEqual(kinds.slice(kinds.indexOf('sep')), ['sep', 'toggle'], 'Performance mode comes after the separator, and nothing after it');
	assert.equal(d.indexOf(row(d, 'Field of view')), d.indexOf(row(d, 'Brightness')) + 1, 'the field of view is right under Brightness');
});

test('the rows that the game cannot have are grayed, each says why, and none does anything', () => {
	const d = menus().video();
	const grayed = d.filter((r) => r.disabled);
	assert.deepEqual(grayed.map((r) => r.label), ['Renderer', 'Aspect ratio', 'Scaler', 'Effects', 'Performance mode']);
	assert.deepEqual(grayed.map((r) => r.value), ['WebGL 2', 'Fill the window', '—', 'Off', 'Off']);
	for (const r of grayed) {
		assert.ok(r.help && r.help.length > 40, `${r.label} says nothing of why`);
		r.act();
	}
	// (the reason is in the bubble of each row that has one, and not in a line of the menu)
	for (const label of ['Aspect ratio', 'Scaler', 'Effects', 'Performance mode']) assert.match(row(d, label).help, /thread of its own/, `the bubble of ${label}`);
	assert.deepEqual(d.filter((r) => r.kind === 'note'), [], 'no line of the menu says it');
	for (const label of ['Frame rate', 'Scale', 'Field of view']) assert.ok(!row(d, label).disabled, `${label} works`);
});

test('Video keeps the shell\'s own rows where they are, and works on a list that has no Brightness', () => {
	const m = menus();
	const brightness = { kind: 'range', label: 'Brightness' }, separator = { kind: 'sep' };
	const seeded = [brightness, separator];
	m.rows.menu.video(seeded, m.ui);
	assert.equal(seeded[0].label, 'Renderer');
	assert.equal(seeded[6], brightness, 'the shell\'s Brightness is the one in the list, not a copy');
	assert.equal(seeded[8], separator, 'and so is its separator');
	const bare = [];
	m.rows.menu.video(bare, m.ui);
	assert.deepEqual(bare.filter((r) => r.kind !== 'sep').map((r) => r.label),
		['Renderer', 'Frame rate', 'Aspect ratio', 'Scale', 'Scaler', 'Effects', 'Field of view', 'Performance mode']);
});

test('Frame rate is the display\'s, or 30, 60, 120, 144 and 240 with the display\'s wait off', async () => {
	assert.deepEqual(FRAME_RATES, ['Display rate', '30', '60', '120', '144', '240']);
	assert.deepEqual(frameRateSettings('Display rate'), [['display.vsync', 'true']]);
	assert.deepEqual(frameRateSettings('60'), [['display.vsync', 'false'], ['display.max_fps', '60']]);
	assert.equal(frameRateChoice('true', '60'), 'Display rate');
	assert.equal(frameRateChoice('false', '60'), '60');
	assert.equal(frameRateChoice('false', '165'), 'Custom (165)');
	assert.equal(frameRateChoice('false', '-1'), 'Custom (no limit)');
	assert.equal(frameRateChoice('false', '0'), 'Custom (auto)');
	assert.equal(frameRateChoice(null, '60'), null);
	const m = menus();
	const frame = row(m.video(), 'Frame rate');
	assert.equal(frame.kind, 'go');
	assert.equal(frame.value, '60');
	const choices = frame.choices();
	assert.deepEqual(choices.map((c) => c.label), FRAME_RATES);
	assert.deepEqual(choices.filter((c) => c.checked).map((c) => c.label), ['60']);
	choices.find((c) => c.label === '120').set();
	await settle();
	assert.deepEqual(m.link.written, [['display.vsync', 'false'], ['display.max_fps', '120']]);
	choices.find((c) => c.label === 'Display rate').set();
	await settle();
	assert.deepEqual(m.link.written.at(-1), ['display.vsync', 'true']);
	assert.ok(m.ui.renders > 0, 'the row draws again with the new value');
});

test('Frame rate says a rate that the game\'s own screens set and the row has not, and checks none', () => {
	for (const [fps, text] of [['165', 'Custom (165)'], ['-1', 'Custom (no limit)'], ['0', 'Custom (auto)']]) {
		const m = menus({ ...START, 'display.max_fps': fps });
		const frame = row(m.video(), 'Frame rate');
		assert.equal(frame.value, text);
		assert.deepEqual(frame.choices().filter((c) => c.checked), []);
	}
});

test('Scale is a percent of the display, and Original is the Xbox\'s 480 lines', async () => {
	assert.deepEqual(SCALES.map(([label]) => label), ['Native', '75%', '50%', '25%', 'Original']);
	const m = menus();
	const scale = row(m.video(), 'Scale');
	assert.equal(scale.value, '75%');
	const choices = scale.choices();
	assert.deepEqual(choices.filter((c) => c.checked).map((c) => c.label), ['75%']);
	choices.find((c) => c.label === 'Original').set();
	await settle();
	assert.deepEqual(m.link.written, [['display.resolution_scaling', 'original']]);
});

test('Field of view starts at Default, which is 0, and goes from 80 to 150', async () => {
	const m = menus();
	const fov = row(m.video(), 'Field of view');
	assert.deepEqual([fov.kind, fov.min, fov.max, fov.step, fov.dflt], ['range', 75, 150, 5, 75]);
	assert.equal(fov.fmt(75), 'Default');
	assert.equal(fov.fmt(95), '95°');
	assert.equal(fov.get(), 75);
	fov.set(100);
	await settle();
	fov.set(75);
	await m.clock.advance(200);
	assert.deepEqual(m.link.written, [['display.fov', '100'], ['display.fov', '0']]);
	m.link.values['display.fov'] = '110';
	await m.link.get('display.fov');
	assert.equal(row(m.video(), 'Field of view').get(), 110);
});

test('Mouse controls have the two sensitivities, Invert mouse, Aim assist and Instant aim', async () => {
	const m = menus();
	const d = m.mouse();
	assert.deepEqual(labels(d), ['Mouse sensitivity', 'Vertical sensitivity', 'Invert mouse', 'Aim assist', 'Instant aim']);
	const [horizontal, vertical, invert] = d;
	assert.deepEqual([horizontal.min, horizontal.max, horizontal.step, horizontal.dflt], [0.1, 4, 0.1, 1]);
	assert.deepEqual([vertical.min, vertical.max, vertical.step, vertical.dflt], [0, 4, 0.1, 0]);
	assert.equal(horizontal.get(), 1.5);
	assert.equal(vertical.fmt(0), 'Same');
	assert.equal(vertical.fmt(2), '2.0');
	horizontal.set(2.3000000000000003);
	await settle();
	assert.deepEqual(m.link.written, [['input.mouse_sensitivity', '2.3']]);
	assert.equal(invert.kind, 'toggle');
	assert.equal(invert.value, 'Off');
	invert.act();
	await settle();
	assert.deepEqual(m.link.written.at(-1), ['input.invert_mouse', 'true']);
	assert.equal(row(m.mouse(), 'Invert mouse').value, 'On');
});

test('the mouse\'s Aim assist starts off and Instant aim on, as the game starts them, and each writes its own setting', async () => {
	const m = menus();
	const [assist, instant] = [row(m.mouse(), 'Aim assist'), row(m.mouse(), 'Instant aim')];
	assert.deepEqual([assist.kind, assist.value, instant.kind, instant.value], ['toggle', 'Off', 'toggle', 'On']);
	assist.act();
	await settle();
	instant.act();
	await settle();
	assert.deepEqual(m.link.written, [['input.mouse_aim_assist', 'true'], ['display.direct_camera', 'false']]);
	assert.equal(row(m.mouse(), 'Aim assist').value, 'On');
	assert.equal(row(m.mouse(), 'Instant aim').value, 'Off');
});

test('Touch controls have Show controls (Auto, On, Off) and Aim assist', async () => {
	const m = menus();
	const d = m.touch();
	assert.deepEqual(labels(d), ['Show controls', 'Aim assist']);
	const show = row(d, 'Show controls');
	assert.equal(show.value, 'Auto');
	assert.deepEqual(show.choices().map((c) => c.label), ['Auto', 'On', 'Off']);
	show.choices().find((c) => c.label === 'Off').set();
	await settle();
	assert.deepEqual(m.link.written, [['input.touch_controls', 'off']]);
	assert.equal(row(d, 'Aim assist').value, 'On');
	row(d, 'Aim assist').act();
	await settle();
	assert.deepEqual(m.link.written.at(-1), ['input.touch_aim_assist', 'false']);
});

test('opening the panel with values outside a row\'s list writes nothing', () => {
	const m = menus({ ...START, 'display.max_fps': '165', 'display.fov': '60.0', 'input.mouse_sensitivity': '7.5', 'input.touch_controls': 'sometimes', 'display.resolution_scaling': '90%', 'audio.music_volume': '3.0' });
	for (const build of [m.sound, m.video, m.mouse, m.touch]) for (const r of build()) { r.get?.(); r.value; r.choices?.(); }
	assert.deepEqual(m.link.written, []);
	const d = m.video();
	const fov = row(d, 'Field of view');
	assert.equal(fov.fmt(fov.get()), '60°', 'a field of view below the first place of the slider is said as it is, not as Default');
	assert.ok(m.sound()[0].get() <= 100, 'a volume above the row\'s is shown at the end');
	assert.equal(row(m.mouse(), 'Mouse sensitivity').get(), 4);
});

test('a dragged slider writes about 8 times a second, and the last value goes out', async () => {
	const clock = fakeClock(), sent = [];
	const write = throttled(async (value) => { sent.push(value); }, { schedule: clock.schedule, now: clock.now });
	for (let i = 1; i <= 50; i++) { write(i); await clock.advance(10); }
	await clock.advance(300);
	assert.ok(sent.length <= 6, `${sent.length} writes in half a second`);
	assert.ok(sent.length >= 3);
	assert.equal(sent.at(-1), 50);
	assert.equal(sent[0], 1, 'the first goes out at once');
});

test('a write in flight is not overtaken: the newest value waits for it', async () => {
	const clock = fakeClock(), sent = [], gates = [];
	const write = throttled((value) => new Promise((resolve) => { sent.push(value); gates.push(resolve); }), { schedule: clock.schedule, now: clock.now });
	write(1);
	write(2);
	write(3);
	await clock.advance(500);
	assert.deepEqual(sent, [1]);
	gates[0]();
	await clock.advance(200);
	assert.deepEqual(sent, [1, 3]);
});

test('the rows look again when the game says a setting changed, and not for their own writes', async () => {
	const m = menus({ ...START }, { primed: false });
	const changed = [];
	const stop = m.rows.watch(() => changed.push(m.link.reads.length), { period: 120 });
	await m.clock.advance(130);
	assert.deepEqual([...new Set(m.link.reads)].sort(), [...SETTINGS].sort(), 'all of the rows\' settings are read when the link is first there');
	assert.equal(changed.length, 1);
	const reads = m.link.reads.length;
	await m.clock.advance(600);
	assert.equal(m.link.reads.length, reads, 'nothing is read while nothing changes');
	// the row's own write moves the game's count too
	row(m.sound(), 'Music').set(10);
	await m.clock.advance(600);
	assert.equal(m.link.reads.length, reads, 'a write of the row\'s is not a change of the game\'s');
	// the game's own Settings screen
	m.link.bump('display.fov', '95.0');
	await m.clock.advance(300);
	assert.ok(m.link.reads.length > reads, 'a change of the game\'s is read');
	assert.equal(changed.length, 2);
	stop();
	const after = m.link.reads.length;
	m.link.bump('display.fov', '100.0');
	await m.clock.advance(600);
	assert.equal(m.link.reads.length, after, 'a stopped watch reads nothing');
});

test('an engine that gets a mailbox late is read when it does', async () => {
	const values = { ...START }, link = fakeLink({ available: false, values }), clock = fakeClock();
	const rows = haloRows(link, { schedule: clock.schedule, now: clock.now });
	const stop = rows.watch(() => {}, { period: 120 });
	await clock.advance(500);
	assert.deepEqual(link.reads, []);
	const available = link.available;
	link.available = () => true;
	await clock.advance(300);
	assert.ok(link.reads.length >= SETTINGS.length);
	link.available = available;
	stop();
});

test('a slider shows the value that is being written until the game has it, not the one it had', async () => {
	const m = menus();
	const gates = [];
	const set = m.link.set;
	m.link.set = (name, value) => new Promise((resolve) => { gates.push(() => resolve(set(name, value))); });
	const music = row(m.sound(), 'Music'), fov = row(m.video(), 'Field of view');
	assert.equal(music.get(), 50);
	music.set(30);
	fov.set(120);
	assert.equal(music.get(), 30, 'the write is on its way: the slider stays where it was dragged');
	assert.equal(fov.get(), 120);
	for (const open of gates.splice(0)) open();
	await settle();
	assert.equal(music.get(), 30, 'and when the game has it');
	assert.equal(fov.get(), 120);
});

test('a setting that someone else set through the link draws the rows again, though the link has the value already', async () => {
	const m = menus({ ...START });
	const changed = [];
	const stop = m.rows.watch(() => changed.push(1), { period: 120 });
	await m.clock.advance(300);
	assert.equal(changed.length, 0, 'nothing moved: the rows were primed with what the game has');
	await m.link.set('display.fov', '95');
	await m.clock.advance(400);
	assert.equal(changed.length, 1);
	stop();
});

test('two writes of the rows\' own that are on their way together are not a change of the game\'s', async () => {
	const m = menus({ ...START });
	const stop = m.rows.watch(() => {}, { period: 120 });
	await m.clock.advance(300);
	const reads = m.link.reads.length;
	const gates = [], set = m.link.set;
	m.link.set = (name, value) => new Promise((resolve) => { gates.push(() => resolve(set(name, value))); });
	row(m.sound(), 'Music').set(30);
	row(m.mouse(), 'Invert mouse').act();
	await m.clock.advance(200);
	assert.equal(gates.length, 2, 'both are out at once');
	// (the game answers the first before the second is done: the count has moved by one, then by two)
	for (const open of gates.splice(0)) { open(); await settle(); }
	await m.clock.advance(900);
	assert.equal(m.link.reads.length, reads, 'the rows read nothing again: the count moved by their own two writes');
	stop();
});

test('a field of view that the game has and the slider has no place for is said in degrees, not as Default', () => {
	for (const [cached, wanted] of [['60.0', '60°'], ['75.0', '75°'], ['79', '79°'], ['0.0', 'Default'], ['100.0', '100°'], ['150', '150°']]) {
		const m = menus({ ...START, 'display.fov': cached });
		const fov = row(m.video(), 'Field of view');
		assert.equal(fov.fmt(fov.get()), wanted, `a field of view of ${cached}`);
	}
	const m = menus({ ...START, 'display.fov': '60.0' });
	assert.deepEqual(m.link.written, []);
});

test('a setting that the game refuses to say is skipped, not asked for again and again', async () => {
	const m = menus({ ...START }, { primed: false });
	const get = m.link.get;
	m.link.get = async (name) => (name === 'display.fov' ? (m.link.reads.push(name), { status: 'notAllowed', value: '' }) : get(name));
	const stop = m.rows.watch(() => {}, { period: 120 });
	await m.clock.advance(400);
	const reads = m.link.reads.length;
	await m.clock.advance(1200);
	assert.equal(m.link.reads.length, reads, 'one read of each, then nothing while nothing changes');
	stop();
});

test('a game that does not answer leaves the rows as they are, and they are read when it does', async () => {
	const m = menus({ ...START }, { primed: false });
	const get = m.link.get;
	let silent = true;
	m.link.get = async (name) => (silent ? { status: 'timeout', value: '' } : get(name));
	const changed = [];
	const stop = m.rows.watch(() => changed.push(1), { period: 120 });
	await m.clock.advance(1000);
	assert.deepEqual(changed, [], 'nothing was read, so nothing moved');
	assert.deepEqual(m.link.written, []);
	silent = false;
	await m.clock.advance(400);
	assert.equal(changed.length, 1, 'the game answers: the rows are drawn with what it has');
	assert.equal(row(m.sound(), 'Music').get(), 50);
	stop();
});

test('a rate that the game\'s own screens set stays a choice: the row offers the others', async () => {
	const m = menus({ ...START, 'display.max_fps': '165' });
	const frame = row(m.video(), 'Frame rate');
	assert.equal(frame.value, 'Custom (165)');
	frame.choices().find((c) => c.label === '60').set();
	await settle();
	assert.deepEqual(m.link.written, [['display.vsync', 'false'], ['display.max_fps', '60']]);
});

/** What the engine starts a setting with, from port_config.c. */
function engineDefault(name) {
	const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
	const text = fs.readFileSync(path.join(root, 'port/linux/src/port_config.c'), 'latin1');
	return new RegExp(`\\{ "${name.replace('.', '\\.')}", _config_\\w+, "([^"]*)"`).exec(text)[1];
}

test('the settings that the rows follow are the 23 controls, the mouse\'s and the gamepad\'s', () => {
	const names = ['input.mouse_aim_assist', 'display.direct_camera', 'input.controller_navigation', 'input.auto_button_detection', 'input.left_stick_dead_zone', 'input.right_stick_dead_zone'];
	for (const name of [...ACTIONS.map((action) => action.id), ...names]) assert.ok(SETTINGS.includes(name), name);
	assert.equal(new Set(SETTINGS).size, SETTINGS.length, 'no setting twice');
});

test('Gamepad controls have Controller navigation, Auto button detection and the two sticks\' dead zones, from the game\'s own screens', async () => {
	const m = menus();
	const d = m.gamepad();
	assert.deepEqual(labels(d), ['Controller navigation', 'Auto button detection', 'Left stick dead zone', 'Right stick dead zone']);
	assert.deepEqual([row(d, 'Controller navigation').value, row(d, 'Auto button detection').value], ['On', 'On']);
	row(d, 'Auto button detection').act();
	await settle();
	assert.deepEqual(m.link.written, [['input.auto_button_detection', 'false']]);
	const left = row(d, 'Left stick dead zone');
	assert.equal(left.value, 'Default');
	assert.deepEqual(left.choices().map((choice) => choice.label), ['Default', ...Array.from({ length: 11 }, (_, i) => `${i * 5}%`)]);
	left.choices().find((choice) => choice.label === '25%').set();
	await settle();
	assert.deepEqual(m.link.written.at(-1), ['input.left_stick_dead_zone', '25']);
	row(m.gamepad(), 'Right stick dead zone').choices().find((choice) => choice.label === 'Default').set();
	await settle();
	assert.deepEqual(m.link.written.at(-1), ['input.right_stick_dead_zone', '-1']);
	assert.equal(row(m.gamepad(), 'Left stick dead zone').value, '25%');
	assert.ok(m.rows.menu.gamepad.help.length > 0);
});

test('a dead zone that the game\'s own screens or config.toml set and the row has no place for is said as a percent, and is not changed by opening the panel', () => {
	const m = menus({ ...START, 'input.left_stick_dead_zone': '27', 'input.right_stick_dead_zone': '5' });
	const d = m.gamepad();
	assert.equal(row(d, 'Left stick dead zone').value, '27%');
	assert.equal(row(d, 'Right stick dead zone').value, '5%');
	assert.deepEqual(m.link.written, []);
});

test('the rows show the game\'s own starts for what the game has not been asked yet, and they are the engine\'s', () => {
	const m = menus(START, { primed: false });
	const mouse = m.mouse(), pad = m.gamepad();
	assert.equal(row(mouse, 'Aim assist').value, engineDefault('input.mouse_aim_assist') === 'true' ? 'On' : 'Off');
	assert.equal(row(mouse, 'Instant aim').value, engineDefault('display.direct_camera') === 'true' ? 'On' : 'Off');
	assert.equal(row(pad, 'Controller navigation').value, engineDefault('input.controller_navigation') === 'true' ? 'On' : 'Off');
	assert.equal(row(pad, 'Auto button detection').value, engineDefault('input.auto_button_detection') === 'true' ? 'On' : 'Off');
	assert.equal(engineDefault('input.left_stick_dead_zone'), '-1');
	assert.equal(engineDefault('input.right_stick_dead_zone'), '-1');
	assert.equal(row(pad, 'Left stick dead zone').value, 'Default');
});

test('the dead zones that the row offers are the game\'s own list (tools/port_settings.py)', () => {
	const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
	const source = fs.readFileSync(path.join(root, 'tools/port_settings.py'), 'utf8');
	assert.ok(source.includes('DEAD_ZONES = [("DEFAULT", "-1")] + [(f"{percent}%", str(percent)) for percent in range(0, 51, 5)]'), 'the game\'s list of dead zones is not the one that the row repeats');
	assert.deepEqual(DEAD_ZONES, [['Default', '-1'], ...Array.from({ length: 11 }, (_, i) => [`${i * 5}%`, String(i * 5)])]);
});
