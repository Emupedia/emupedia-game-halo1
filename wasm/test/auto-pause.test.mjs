// A game played alone is paused while the page is hidden (wasm/web/auto-pause.js), on fakes of the page, the canvas and the link.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { autoPause } from '../web/auto-pause.js';
import { PAUSE_ASK, PAUSE_STATE } from '../web/settings-link.js';

function fakeTarget() {
	const listeners = new Map();
	return {
		hidden: false, listeners,
		addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) ?? []), fn]); },
		removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) ?? []).filter((other) => other !== fn)); },
		fire(type) { for (const fn of listeners.get(type) ?? []) fn({ type }); },
		count: (type) => (listeners.get(type) ?? []).length,
	};
}

/** What the game says of the clock, and what the page asked. */
function fakeLink(state = PAUSE_STATE.running) {
	const link = { state, asked: [], pauseState: () => link.state, askPause: (code) => link.asked.push(code) };
	return link;
}

function fakeClock() {
	const timers = [];
	let time = 0;
	return {
		schedule: (fn, ms) => { timers.push({ at: time + ms, fn }); },
		run(ms) {
			const end = time + ms;
			while (time < end) {
				time++;
				for (const timer of timers.filter((t) => t.at <= time)) { timers.splice(timers.indexOf(timer), 1); timer.fn(); }
			}
		},
	};
}

function setup(state) {
	const target = fakeTarget(), element = fakeTarget(), link = fakeLink(state), clock = fakeClock(), toasts = [];
	const stop = autoPause({ target, element, link, toast: (text) => toasts.push(text), schedule: clock.schedule, delay: 60 });
	return { target, element, link, clock, toasts, stop };
}

test('the page being hidden asks for the pause, and being shown does not', () => {
	const { target, link } = setup();
	target.hidden = true;
	target.fire('visibilitychange');
	assert.deepEqual(link.asked, [PAUSE_ASK.pause]);
	target.hidden = false;
	target.fire('visibilitychange');
	assert.deepEqual(link.asked, [PAUSE_ASK.pause]);
});

test('shown again with the page\'s own pause, it says so once the game has shown a frame', () => {
	const { target, link, clock, toasts } = setup();
	target.hidden = true;
	target.fire('visibilitychange');
	target.hidden = false;
	target.fire('visibilitychange');
	clock.run(300);
	assert.deepEqual(toasts, [], 'the game has not answered yet');
	link.state = PAUSE_STATE.byPage;
	clock.run(150);
	assert.deepEqual(toasts, ['Paused: click to continue']);
	clock.run(2000);
	assert.equal(toasts.length, 1, 'once');
});

test('shown again with a game that was not paused by the page, it says nothing', () => {
	for (const state of [PAUSE_STATE.running, PAUSE_STATE.otherwise, PAUSE_STATE.impossible]) {
		const { target, link, clock, toasts } = setup(state);
		target.hidden = true;
		target.fire('visibilitychange');
		target.hidden = false;
		target.fire('visibilitychange');
		link.state = state;
		clock.run(1500);
		assert.deepEqual(toasts, [], `state ${state}`);
	}
});

test('a click takes up the page\'s pause after the delay, not before', () => {
	const { element, link, clock } = setup(PAUSE_STATE.byPage);
	element.fire('click');
	clock.run(59);
	assert.deepEqual(link.asked, []);
	clock.run(2);
	assert.deepEqual(link.asked, [PAUSE_ASK.resume]);
});

test('a click does nothing to a pause that is not the page\'s: the player\'s pause menu stays', () => {
	for (const state of [PAUSE_STATE.running, PAUSE_STATE.otherwise, PAUSE_STATE.impossible]) {
		const { element, link, clock } = setup(state);
		element.fire('click');
		clock.run(500);
		assert.deepEqual(link.asked, [], `state ${state}`);
	}
});

test('a pause that is over by the time of the delay is not taken up again', () => {
	const { element, link, clock } = setup(PAUSE_STATE.byPage);
	element.fire('click');
	clock.run(30);
	link.state = PAUSE_STATE.running;
	clock.run(100);
	assert.deepEqual(link.asked, []);
});

test('stop removes the listeners', () => {
	const { target, element, stop } = setup();
	assert.equal(target.count('visibilitychange'), 1);
	assert.equal(element.count('click'), 1);
	stop();
	assert.equal(target.count('visibilitychange'), 0);
	assert.equal(element.count('click'), 0);
});
