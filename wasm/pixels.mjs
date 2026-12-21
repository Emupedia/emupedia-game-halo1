// A screenshot, read pixel by pixel, for the checks that ask whether two lines meet on the same device pixel (shell-check.mjs).  Only what Chrome writes: 8 bits, RGB or RGBA, not interlaced.
import zlib from 'node:zlib';

/** Decodes a PNG: { width, height, at(x, y) -> [r, g, b, a] }.  Throws for a file that is not one it reads. */
export function decodePng(buffer) {
	const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
	if (!buffer.subarray(0, 8).equals(signature)) throw new Error('not a PNG');
	let at = 8, width = 0, height = 0, depth = 0, kind = 0, interlace = 0;
	const parts = [];
	while (at + 8 <= buffer.length) {
		const length = buffer.readUInt32BE(at), type = buffer.toString('latin1', at + 4, at + 8), data = buffer.subarray(at + 8, at + 8 + length);
		if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; kind = data[9]; interlace = data[12]; }
		else if (type === 'IDAT') parts.push(data);
		else if (type === 'IEND') break;
		at += 12 + length;
	}
	if (depth !== 8 || (kind !== 2 && kind !== 6) || interlace !== 0) throw new Error(`a PNG that is not 8 bit RGB(A) and plain: depth ${depth}, kind ${kind}, interlace ${interlace}`);
	const channels = kind === 6 ? 4 : 3, stride = width * channels, raw = zlib.inflateSync(Buffer.concat(parts)), pixels = Buffer.alloc(height * stride);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)], line = y * (stride + 1) + 1;
		for (let x = 0; x < stride; x++) {
			const left = x >= channels ? pixels[y * stride + x - channels] : 0, up = y ? pixels[(y - 1) * stride + x] : 0, corner = x >= channels && y ? pixels[(y - 1) * stride + x - channels] : 0;
			let value = raw[line + x];
			if (filter === 1) value += left;
			else if (filter === 2) value += up;
			else if (filter === 3) value += (left + up) >> 1;
			else if (filter === 4) {
				const guess = left + up - corner, a = Math.abs(guess - left), b = Math.abs(guess - up), c = Math.abs(guess - corner);
				value += a <= b && a <= c ? left : b <= c ? up : corner;
			}
			pixels[y * stride + x] = value & 255;
		}
	}
	return { width, height, at: (x, y) => { const i = y * stride + x * channels; return [pixels[i], pixels[i + 1], pixels[i + 2], channels === 4 ? pixels[i + 3] : 255]; } };
}

/** Whether a pixel is the colour of the launcher's lines, rgb(34, 153, 255), give or take what the browser's smoothing does to it. */
export const isEdgeColour = ([r, g, b]) => Math.abs(r - 34) <= 24 && Math.abs(g - 153) <= 24 && b >= 230;
