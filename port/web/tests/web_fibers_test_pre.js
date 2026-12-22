/*
The page's animation frame for web_fibers_test.c, which node has not: one every
2 milliseconds, with the time as a page's callback gets it. The library under
test is the build's own (web_st_library.js).
*/

globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 2);
