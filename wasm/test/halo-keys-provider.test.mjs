// The keys provider that the game bar's key screens take (haloKeys of wasm/web/halo-keys.js), on a fake link to the game.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkKeysProvider } from '../shell/web/gamekeys.js';
import { ACTIONS, MOUSE_BUTTONS, engineName, haloKeys } from '../web/halo-keys.js';

/** A link whose game holds `values`: set records each write in order and answers with the status that `statuses` has for the setting (done), and only done and notKept change the value. */
function fakeLink({ values = {}, statuses = {}, available = true, delay = 0 } = {}) {
	const cache = { ...values }, written = [];
	return {
		written, cache,
		available: () => available,
		cached: (name) => (name in cache ? cache[name] : null),
		changes: () => 0,
		async set(name, value) {
			if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
			written.push([name, value]);
			const status = statuses[name] ?? 'done';
			if (status === 'done' || status === 'notKept') cache[name] = value;
			return { status, value: cache[name] ?? '' };
		},
	};
}

const START = { 'controls.move_forward': 'W', 'controls.move_backward': 'S', 'controls.jump': 'Space', 'controls.crouch': 'Left Ctrl, C', 'controls.fire': 'Mouse Left', 'controls.melee': 'F' };

test('it is a provider that the shell takes, with the game\'s actions, two keys each, and its mouse buttons', () => {
	const keys = haloKeys({ link: fakeLink() });
	checkKeysProvider(keys);
	assert.equal(keys.actions.length, 23);
	assert.deepEqual(keys.actions[0], { id: 'controls.move_forward', label: 'Move forward', group: 'Movement' });
	assert.equal(keys.slots, 2);
	assert.equal(keys.live, true);
	assert.deepEqual(keys.mouse.buttons, MOUSE_BUTTONS);
	assert.equal(keys.available(), true);
	assert.equal(haloKeys({ link: fakeLink({ available: false }) }).available(), false);
});

test('read answers the key of each binding: what the game holds, in the engine\'s own names, and the game\'s start for an action not read yet', () => {
	const link = fakeLink({ values: { ...START, 'controls.zoom': 'z, mouse middle', 'controls.reload': 'Hyper' } });
	const read = haloKeys({ link }).read();
	assert.equal(read.W, 'controls.move_forward');
	assert.equal(read.S, 'controls.move_backward');
	assert.equal(read['Left Ctrl'], 'controls.crouch');
	assert.equal(read.C, 'controls.crouch');
	assert.equal(read['Mouse Left'], 'controls.fire');
	assert.equal(read.Z, 'controls.zoom', 'a name in other case is the engine\'s name for it');
	assert.equal(read['Mouse Middle'], 'controls.zoom');
	assert.equal(read.Hyper, 'controls.reload', 'a name that the table does not know is kept as it is');
	assert.equal(read.E, 'controls.action', 'an action that has no value read yet starts as the game starts it');
	assert.equal(engineName('left ctrl'), 'Left Ctrl');
	assert.equal(engineName(' F10 '), 'F10');
});

test('a key given to an action is written in that action\'s setting, after the key it has', () => {
	const link = fakeLink({ values: START });
	return haloKeys({ link }).bind('B', 'controls.jump').then(() => {
		assert.deepEqual(link.written, [['controls.jump', 'Space, B']]);
		assert.equal(haloKeys({ link }).read().B, 'controls.jump');
	});
});

test('a key that another action has is taken from it first, in its own setting: a key does one thing', async () => {
	const link = fakeLink({ values: START });
	await haloKeys({ link }).bind('C', 'controls.jump');
	assert.deepEqual(link.written, [['controls.crouch', 'Left Ctrl'], ['controls.jump', 'Space, C']]);
	const read = haloKeys({ link }).read();
	assert.equal(read.C, 'controls.jump');
	assert.equal(read['Left Ctrl'], 'controls.crouch');
});

test('a key that is bound to none is taken from the action that has it, and an action with none is written empty', async () => {
	const link = fakeLink({ values: START });
	const keys = haloKeys({ link });
	await keys.bind('C', null);
	await keys.bind('F', null);
	assert.deepEqual(link.written, [['controls.crouch', 'Left Ctrl'], ['controls.melee', '']]);
	await keys.bind('B', null);
	assert.equal(link.written.length, 2, 'a key that nothing has is nothing to write');
});

test('a key that the action has already is nothing to write', async () => {
	const link = fakeLink({ values: START });
	await haloKeys({ link }).bind('Space', 'controls.jump');
	assert.deepEqual(link.written, []);
});

test('a third key for an action is refused, with nothing written', async () => {
	const link = fakeLink({ values: { ...START, 'controls.jump': 'Space, B' } });
	await assert.rejects(haloKeys({ link }).bind('N', 'controls.jump'), /two keys at most/);
	assert.deepEqual(link.written, []);
});

test('a write that the game keeps but could not write to config.toml is told, and is not an error', async () => {
	const link = fakeLink({ values: START, statuses: { 'controls.jump': 'notKept' } });
	let told = 0;
	await haloKeys({ link, onNotKept: () => { told++; } }).bind('B', 'controls.jump');
	assert.equal(told, 1);
	assert.equal(haloKeys({ link }).read().B, 'controls.jump');
});

test('a write that the game does not take rejects with the key and the reason, and the screen shows what the game has', async () => {
	for (const status of ['badValue', 'notAllowed', 'noSuchSetting', 'timeout']) {
		const link = fakeLink({ values: START, statuses: { 'controls.jump': status } });
		const keys = haloKeys({ link });
		await assert.rejects(keys.bind('B', 'controls.jump'), (error) => /B/.test(error.message) && /did not take it/.test(error.message) && error.message.includes(status), status);
		assert.equal(keys.read().B, undefined, `${status}: the key is not shown as given`);
		assert.equal(keys.read().Space, 'controls.jump');
	}
});

test('a key that was taken from another action stays taken when the second write fails: what the game holds is what is shown', async () => {
	const link = fakeLink({ values: START, statuses: { 'controls.jump': 'timeout' } });
	const keys = haloKeys({ link });
	await assert.rejects(keys.bind('C', 'controls.jump'));
	assert.equal(keys.read().C, undefined);
	assert.equal(keys.read()['Left Ctrl'], 'controls.crouch');
});

test('the writes of calls made together go one after the other, in the order they were made', async () => {
	const link = fakeLink({ values: START, delay: 5 });
	const keys = haloKeys({ link });
	await Promise.all([keys.bind('B', 'controls.jump'), keys.bind('N', 'controls.melee'), keys.bind('M', 'controls.fire')]);
	assert.deepEqual(link.written, [['controls.jump', 'Space, B'], ['controls.melee', 'F, N'], ['controls.fire', 'Mouse Left, M']]);
});

test('a failed call does not stop the ones after it', async () => {
	const link = fakeLink({ values: START, statuses: { 'controls.melee': 'badValue' } });
	const keys = haloKeys({ link });
	const results = await Promise.allSettled([keys.bind('N', 'controls.melee'), keys.bind('B', 'controls.jump')]);
	assert.deepEqual(results.map((result) => result.status), ['rejected', 'fulfilled']);
	assert.deepEqual(link.written.at(-1), ['controls.jump', 'Space, B']);
});

test('reset writes the start of each action that has another, and only those, one after the other', async () => {
	const link = fakeLink({ values: { ...START, 'controls.jump': 'X', 'controls.crouch': 'C, Left Ctrl', 'controls.fire': 'mouse left' } });
	await haloKeys({ link }).reset();
	// (jump has another key; crouch has the start's key and another; melee has one of the start's two; fire has the start's, in other case; the actions with no value read are at their start)
	assert.deepEqual(link.written, [['controls.jump', 'Space'], ['controls.crouch', 'C'], ['controls.melee', 'F, Mouse 4']]);
	assert.equal(haloKeys({ link }).read().Space, 'controls.jump');
});

test('a key press is a key of the game, or refused with the reason', () => {
	const keys = haloKeys({ link: fakeLink() });
	assert.deepEqual(keys.fromEvent({ code: 'KeyW', key: 'w' }), { key: 'W' });
	assert.deepEqual(keys.fromEvent({ code: 'ControlLeft', key: 'Control' }), { key: 'Left Ctrl' });
	assert.match(keys.fromEvent({ code: 'Escape', key: 'Escape' }).refused, /pause menu/);
	assert.match(keys.fromEvent({ code: 'F5', key: 'F5' }).refused, /reloads/);
	assert.match(keys.fromEvent({ code: 'MetaLeft', key: 'Meta' }).refused, /browser or the system/);
	assert.match(keys.fromEvent({ code: 'Unidentified', key: 'Dead' }).refused, /cannot be used for the game/);
	assert.equal(keys.label('Return'), 'Enter');
	assert.equal(keys.code('W'), 'KeyW');
});

test('every action has a start that the provider reads back as its own', () => {
	const read = haloKeys({ link: fakeLink() }).read();
	for (const action of ACTIONS) for (const name of action.dflt.split(',').map((text) => text.trim())) assert.equal(read[name], action.id, `${action.id}: ${name}`);
});
