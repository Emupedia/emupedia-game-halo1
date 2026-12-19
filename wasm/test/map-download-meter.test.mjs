// How fast a download goes and when it ends (wasm/web/map-download-meter.js), with a clock that the test moves.   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMeter } from '../web/map-download-meter.js';

const MB = 1e6;
const clocked = (options = {}) => {
	const clock = { time: 0 };
	return { clock, meter: createMeter({ now: () => clock.time, ...options }) };
};

test('a steady 1 MB each quarter second is 4 MB a second, and the time left is what is left over that', () => {
	const { clock, meter } = clocked();
	for (let step = 0; step <= 8; step++) {
		clock.time = step * 250;
		meter.add(step * MB, 100 * MB);
	}
	const reading = meter.read();
	assert.deepEqual(reading, { done: 8 * MB, total: 100 * MB, percent: 8, speed: 4 * MB, eta: 23, state: 'running' });
});

test('less than a second of samples is calculating, with no speed and no time', () => {
	const { clock, meter } = clocked();
	meter.add(0, 100 * MB);
	clock.time = 400;
	meter.add(2 * MB, 100 * MB);
	clock.time = 999;
	meter.add(4 * MB, 100 * MB);
	assert.deepEqual(meter.read(), { done: 4 * MB, total: 100 * MB, percent: 4, speed: 0, eta: null, state: 'calculating' });
	clock.time = 1000;
	meter.add(5 * MB, 100 * MB);
	assert.equal(meter.read().state, 'running');
});

test('nothing read before any bytes is calculating, and does not divide by nothing', () => {
	const { meter } = clocked();
	assert.deepEqual(meter.read(), { done: 0, total: 0, percent: 0, speed: 0, eta: null, state: 'calculating' });
});

test('the speed is that of the last five seconds: a fast start does not hide a slow stretch', () => {
	const { clock, meter } = clocked();
	let done = 0;
	for (let time = 0; time <= 2000; time += 500) {
		clock.time = time;
		done = (time / 500) * 5 * MB;    // 10 MB a second at first
		meter.add(done, 200 * MB);
	}
	for (let time = 2500; time <= 8000; time += 500) {
		clock.time = time;
		done += 0.5 * MB;                // then 1 MB a second
		meter.add(done, 200 * MB);
	}
	const reading = meter.read();
	assert.equal(reading.state, 'running');
	assert.equal(reading.speed, 1 * MB);
});

test('no bytes for three seconds is stalled, with no speed and no time, and bytes again are running', () => {
	const { clock, meter } = clocked();
	for (let step = 0; step <= 8; step++) {
		clock.time = step * 250;
		meter.add(step * MB, 100 * MB);
	}
	clock.time = 2000 + 2999;
	assert.equal(meter.read().state, 'running');
	clock.time = 2000 + 3000;
	assert.deepEqual(meter.read(), { done: 8 * MB, total: 100 * MB, percent: 8, speed: 0, eta: null, state: 'stalled' });
	meter.add(9 * MB, 100 * MB);
	const again = meter.read();
	assert.equal(again.state, 'running');
	assert.ok(again.speed > 0);
});

test('a download that begins where an earlier try stopped measures from there, not from nothing', () => {
	const { clock, meter } = clocked();
	meter.add(8 * MB, 23 * MB);
	assert.equal(meter.read().percent, 34);
	for (let step = 1; step <= 8; step++) {
		clock.time = step * 250;
		meter.add((8 + step) * MB, 23 * MB);
	}
	const reading = meter.read();
	assert.equal(reading.speed, 4 * MB);                    // not 8 MB a second, which is what 16 MB in two seconds from nothing is
	assert.equal(reading.eta, 2);                           // 7 MB left at 4 MB a second is 1.75 s
});

test('a map that is whole is done: 100 percent, and nothing left to wait for', () => {
	const { clock, meter } = clocked();
	meter.add(0, 10 * MB);
	clock.time = 2000;
	meter.add(10 * MB, 10 * MB);
	clock.time = 9000;                                      // (a long time after: it is not stalled, it is finished)
	assert.deepEqual(meter.read(), { done: 10 * MB, total: 10 * MB, percent: 100, speed: 0, eta: null, state: 'done' });
});

test('the percent does not round up to 100 before the map is whole', () => {
	const { meter } = clocked();
	meter.add(9999999, 10 * MB);
	assert.equal(meter.read().percent, 99);
});

test('a count that goes back (a server that sent a whole file for a range) is not a negative speed', () => {
	const { clock, meter } = clocked();
	meter.add(10 * MB, 100 * MB);
	clock.time = 1000;
	meter.add(20 * MB, 100 * MB);
	clock.time = 2000;
	meter.add(5 * MB, 100 * MB);
	const reading = meter.read();
	assert.equal(reading.speed, 0);
	assert.equal(reading.eta, null);
	assert.equal(reading.state, 'running');
});

test('reset starts again, for the next map', () => {
	const { clock, meter } = clocked();
	meter.add(0, 10 * MB);
	clock.time = 2000;
	meter.add(10 * MB, 10 * MB);
	meter.reset();
	assert.deepEqual(meter.read(), { done: 0, total: 0, percent: 0, speed: 0, eta: null, state: 'calculating' });
	clock.time = 2100;
	meter.add(1 * MB, 20 * MB);
	assert.deepEqual(meter.read(), { done: 1 * MB, total: 20 * MB, percent: 5, speed: 0, eta: null, state: 'calculating' });
});
