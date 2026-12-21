// Where a tooltip of the page goes (wasm/web/tooltips.js).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { place } from '../web/tooltips.js';

const viewport = { width: 800, height: 600 };
const box = (left, top, right, bottom) => ({ left, top, right, bottom });

test('a tooltip is under its element, in the middle of it, 10 px below', () => {
	assert.deepEqual(place({ anchor: box(100, 100, 200, 130), size: { width: 120, height: 40 }, viewport }), { left: 90, top: 140, placement: 'below' });
});

test('a tooltip that would go past the right or the left edge of the window is moved in, with 8 px to spare', () => {
	assert.equal(place({ anchor: box(740, 100, 790, 130), size: { width: 200, height: 40 }, viewport }).left, 800 - 8 - 200);
	assert.equal(place({ anchor: box(0, 100, 30, 130), size: { width: 200, height: 40 }, viewport }).left, 8);
	assert.equal(place({ anchor: box(100, 100, 200, 130), size: { width: 900, height: 40 }, viewport }).left, 8, 'one wider than the window starts at the edge');
});

test('a tooltip that does not fit under its element and fits above it goes above, 10 px over it', () => {
	assert.deepEqual(place({ anchor: box(100, 540, 200, 570), size: { width: 120, height: 40 }, viewport }), { left: 90, top: 490, placement: 'above' });
});

test('a tooltip that fits neither side goes where there is more room, inside the window', () => {
	const below = place({ anchor: box(100, 100, 200, 300), size: { width: 120, height: 400 }, viewport });
	assert.equal(below.placement, 'below');
	assert.ok(below.top + 400 <= 600 - 8, 'inside at the bottom');
	const above = place({ anchor: box(100, 300, 200, 500), size: { width: 120, height: 400 }, viewport });
	assert.equal(above.placement, 'above');
	assert.ok(above.top >= 8, 'inside at the top');
});
