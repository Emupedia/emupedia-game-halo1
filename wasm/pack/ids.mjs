// The ids of a page: OpenCE's app.js looks its elements up by id, so a page that has every id that OpenCE's index.html has can run it, whatever it looks like.

/** Every id="..." (or id='...') of a piece of HTML.  (data-id and aria-labelledby are not ids.) */
export function idsOf(html) {
	const ids = new Set();
	for (const match of html.matchAll(/(?<![\w-])id=(["'])([^"']+)\1/g)) ids.add(match[2]);
	return ids;
}

/** The ids of the first page that the second one lacks, sorted. */
export function missingIds(upstreamHtml, pageHtml) {
	const have = idsOf(pageHtml);
	return [...idsOf(upstreamHtml)].filter((id) => !have.has(id)).sort();
}
