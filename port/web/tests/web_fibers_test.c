/*
WEB_FIBERS_TEST.C

web_fibers.c's scheduler (the game's threads in a page that has none) around a
main loop that shows no frame: a game that is loading, or paused, runs its
iterations and draws nothing, and the thread it started (the one that talks to
the other machines of a game, the one that reads the maps) must go on, and the
loop must wait for the page's next frame each time (web_st_library.js's, which
the test links as the build does). The test is compiled with emcc and run with
node by web_fibers.test.js.
*/

#include <emscripten.h>
#include <emscripten/threading.h>
#include <errno.h>
#include <stdint.h>
#include <pthread.h>
#include <stdio.h>
#include <unistd.h>

/* an iteration of the loop, and what the thread did meanwhile */
enum
{
	ITERATIONS = 200
};

static int iterations;
static double started;
static double elapsed;
static volatile int worked;
static volatile int stop;

/* a thread that works every millisecond, as the one of a game's network does */
static void *worker(void *argument)
{
	(void)argument;
	while (!stop)
	{
		worked++;
		usleep(1000);
	}
	return NULL;
}

/* an iteration that shows no frame (web_frame_shown, which pumps the other
fibers, is not called) and never waits */
static void loop(void)
{
	pthread_t thread;

	iterations++;
	if (iterations == 1)
	{
		started = emscripten_get_now();
		pthread_create(&thread, NULL, worker, NULL);
		pthread_detach(thread);
	}
	if (iterations == ITERATIONS)
	{
		elapsed = emscripten_get_now() - started;
		stop = 1;
		emscripten_cancel_main_loop();
	}
}

/* waits on a word of memory that the page changes, as the file locks of the
platform layer do (posix_files.c, web_mcc_storage.c) */
static void waits_on_a_word(void)
{
	static volatile uint32_t word, other;
	int answered, timed_out, differs;

	EM_ASM({ var at = $0 >> 2; setTimeout(function () { HEAP32[at] = 1; }, 20); }, &word);
	answered = emscripten_futex_wait(&word, 0, 1000.0);
	timed_out = emscripten_futex_wait(&other, 0, 10.0);
	differs = emscripten_futex_wait(&other, 1, 10.0);
	printf("answered %d\n", answered == 0 && word == 1);
	printf("timed out %d\n", timed_out == -ETIMEDOUT);
	printf("differs %d\n", differs == -EWOULDBLOCK);
}

int main(void)
{
	waits_on_a_word();
	emscripten_set_main_loop(loop, 0, 1);
	printf("iterations %d\n", iterations);
	printf("worked %d\n", worked);
	printf("elapsed %d\n", (int)elapsed);
	return 0;
}
