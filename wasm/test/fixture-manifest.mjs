// A manifest for the tests (the format of wasm/web/maps.json): the 24 Xbox maps with their lengths, the larger ones in parts, chunks of 4 MiB, and hashes and an address that are
// made up (example.test is not a real site).
import crypto from 'node:crypto';

export const CHUNK = 4194304;
export const PART = 33554432;
const SPLIT_OVER = 104857600;
const BASE = 'https://maps.example.test/site/';

const MAPS = [
	['a10.map', 173903872],
	['a30.map', 152610816],
	['a50.map', 176224256],
	['b30.map', 162877440],
	['b40.map', 186873856],
	['beavercreek.map', 22122496],
	['bloodgulch.map', 22571008],
	['boardingaction.map', 22075392],
	['c10.map', 166926336],
	['c20.map', 76980224],
	['c40.map', 166295552],
	['carousel.map', 20215808],
	['chillout.map', 20336640],
	['d20.map', 131012608],
	['d40.map', 170405888],
	['damnation.map', 23756800],
	['hangemhigh.map', 21338112],
	['longest.map', 20512768],
	['prisoner.map', 21323776],
	['putput.map', 19777536],
	['ratrace.map', 23840768],
	['sidewinder.map', 24823808],
	['ui.map', 14145536],
	['wizard.map', 19687424],
];

/** The manifest as it is read from JSON. */
export function fixtureManifest() {
	const maps = {};
	for (const [name, bytes] of MAPS) {
		const entry = { bytes, base: BASE };
		if (bytes > SPLIT_OVER) {
			entry.parts = [];
			for (let at = 0; at < bytes; at += PART) entry.parts.push(Math.min(PART, bytes - at));
		}
		entry.sha256 = Array.from({ length: Math.ceil(bytes / CHUNK) }, (_, index) => crypto.createHash('sha256').update(`${name}:${index}`).digest('hex'));
		maps[name] = entry;
	}
	return { build: ['01.10.12.2276'], chunk: CHUNK, maps };
}
