/*
WEB_FIBERS.H

The game's threads in a page that has none (web_fibers.c).
*/

#ifndef WEB_FIBERS_H
#define WEB_FIBERS_H

/* gives the other threads of the game their turn; a frame that is shown
calls it, and the main loop does when an iteration showed none */
void web_fibers_pump(void);

#endif
