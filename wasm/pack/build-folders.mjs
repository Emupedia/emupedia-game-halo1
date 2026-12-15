// The glue that Emscripten wrote (halo.js) marks, with two comment lines, the start and the end of a file it pasted in, and for a temporary file of its own it names the whole path: the folders of the
// machine that built it (C:\Users\<name>\AppData\Local\Temp\tmpXXXX.js).  Nothing reads those lines, and a page that is published should not tell where its build was made, so the pack keeps the name
// of the file and leaves the folders out.  Names that are relative (shell.js, port\web\src\web_pre.js) are not touched.

const ABSOLUTE_INCLUDE = /^(\/\/ (?:end )?include: )(?:[A-Za-z]:[\\/]|\/)[^\r\n]*[\\/]([^\\/\r\n]+)(?=\r?$)/gm;

/** The text with the folders taken out of its absolute "// include:" and "// end include:" lines (they keep the name of the file); every other byte is as it was. */
export function withoutBuildFolders(text) {
	return text.replace(ABSOLUTE_INCLUDE, '$1$2');
}
