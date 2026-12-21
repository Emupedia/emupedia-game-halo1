// The PNG reader of the checks (wasm/pixels.mjs).   node --test "wasm/test/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { decodePng, isEdgeColour } from '../pixels.mjs';

/** A PNG of `rows` (each a list of [r, g, b(, a)]) with the filter that the row's index says (0 to 4), built here so that the reader is tested on all five. */
function png(rows, kind = 2) {
	const channels = kind === 6 ? 4 : 3, width = rows[0].length, stride = width * channels;
	const chunk = (type, data) => {
		const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1');
		const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])), 0);
		return Buffer.concat([head, data, crc]);
	};
	const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(rows.length, 4); header[8] = 8; header[9] = kind;
	const raw = [], previous = [];
	rows.forEach((row, y) => {
		const bytes = row.flatMap((pixel) => pixel.slice(0, channels)), filter = y % 5, line = [filter];
		bytes.forEach((value, x) => {
			const left = x >= channels ? bytes[x - channels] : 0, up = y ? previous[y - 1][x] : 0, corner = x >= channels && y ? previous[y - 1][x - channels] : 0;
			let predicted = 0;
			if (filter === 1) predicted = left; else if (filter === 2) predicted = up; else if (filter === 3) predicted = (left + up) >> 1;
			else if (filter === 4) { const guess = left + up - corner, a = Math.abs(guess - left), b = Math.abs(guess - up), c = Math.abs(guess - corner); predicted = a <= b && a <= c ? left : b <= c ? up : corner; }
			line.push((value - predicted) & 255);
		});
		previous.push(bytes);
		raw.push(Buffer.from(line));
	});
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(Buffer.concat(raw))), chunk('IEND', Buffer.alloc(0))]);
}

test('a PNG is read back as it was written, with each of the five filters of its rows', () => {
	const rows = Array.from({ length: 10 }, (_, y) => Array.from({ length: 7 }, (_, x) => [(x * 37 + y * 11) & 255, (x * 5 + y * 90) & 255, (x * y * 3) & 255]));
	const read = decodePng(png(rows));
	assert.equal(read.width, 7);
	assert.equal(read.height, 10);
	for (let y = 0; y < 10; y++) for (let x = 0; x < 7; x++) assert.deepEqual(read.at(x, y), [...rows[y][x], 255], `pixel ${x},${y}`);
});

test('a PNG with an alpha channel keeps it', () => {
	const read = decodePng(png([[[1, 2, 3, 4], [5, 6, 7, 8]]], 6));
	assert.deepEqual(read.at(0, 0), [1, 2, 3, 4]);
	assert.deepEqual(read.at(1, 0), [5, 6, 7, 8]);
});

test('what is not a PNG that the reader reads is refused, not guessed at', () => {
	assert.throws(() => decodePng(Buffer.from('not a picture at all')), /not a PNG/);
});

test('the colour of the lines is the edge blue and not the blue of the glow, the fill or the words', () => {
	assert.equal(isEdgeColour([34, 153, 255]), true);
	assert.equal(isEdgeColour([44, 160, 255]), true);
	assert.equal(isEdgeColour([54, 175, 255]), true, 'the brighter blue of the hover and of the links is near enough: the lines are told from the fill, which is dark');
	assert.equal(isEdgeColour([0, 10, 24]), false, 'the fill of a screen');
	assert.equal(isEdgeColour([7, 40, 82]), false, 'the page behind');
	assert.equal(isEdgeColour([255, 255, 255]), false, 'the words');
});
