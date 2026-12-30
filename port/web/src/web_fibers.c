/*
WEB_FIBERS.C

The game's threads in a page that has none. A page that is not cross-origin
isolated (one inside another page, say) cannot have SharedArrayBuffer, and so
cannot have threads; this runtime stands in for them. Each thread of the game
is a fiber (Emscripten's, which Asyncify suspends), and a fiber runs when the
one before it waits: for an event, a lock, a sleep, or the page. Nothing runs
at the same time.

The C library's own waits (pthread_*, nanosleep, sched_yield, and the wait on
a word of memory, emscripten_futex_wait) are replaced at the link (-Wl,--wrap), so the platform layer and the game's sources are as
they are: xbox_kernel.c's events and threads, the renderer's vertical blank
clock, the cache file thread.

What a thread has of its own on a machine with threads (__thread: the last error, the asynchronous
procedure calls queued for it, in xbox_kernel.c) is one set for all the fibers here. Nothing the game
does depends on a thread not seeing another's.

A call from the page into the game (a socket's frame, SDL's audio callback) runs while a fiber is
suspended in the page, as the current one; it must not wait, and takes only locks that are free.

web_fibers_pump gives the other fibers their turn; the frame loop calls it
once an iteration (from the frame it shows, or, when it shows none, from the
loop itself), so that a thread that was woken by an event (a read the cache
file thread was asked for) runs without the game waiting for it.
*/

#include <emscripten.h>
#include <emscripten/console.h>
#include <emscripten/fiber.h>
#include <emscripten/threading.h>
#include <errno.h>
#include <stdarg.h>
#include <pthread.h>
#include <sched.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#include "web_fibers.h"

#define STACK_ALIGNMENT 16
#define FIBER_ASYNCIFY_STACK_SIZE (256 * 1024)
#define FIBER_MINIMUM_STACK_SIZE (64 * 1024)
#define FIBER_DEFAULT_STACK_SIZE (256 * 1024)
/* the longest the page goes without the browser's turn when a fiber only
yields: a loop that waits on something the page does (a download) would
otherwise never let it */
#define BROWSER_TURN_INTERVAL_MS 8.0
/* the longest a wait that nothing wakes is slept, so that what the page does
(a socket's data) is seen */
#define IDLE_POLL_MS 4.0

enum
{
	FIBER_RUNNABLE,
	FIBER_BLOCKED,
	FIBER_DONE
};

struct fiber
{
	emscripten_fiber_t context;
	struct fiber *next;
	void *(*start)(void *);
	void *argument;
	void *result;
	int state;
	int detached;
	int timed_out;
	/* what a blocked fiber waits for: a condition, a lock, a fiber to end;
	nothing for a sleep */
	const void *waiting_on;
	/* when a wait ends, in emscripten_get_now's milliseconds; 0 for no end */
	double deadline;
	unsigned long order;
	int serial;
	unsigned char *c_stack;
	unsigned char *asyncify_stack;
};

static struct fiber root_fiber;
static struct fiber *fibers;
static struct fiber *current;
static unsigned long wait_counter;
static double last_browser_turn;
static int others_exist;
static int trace_on = -1;
static int fiber_serial;

/* HALO_FIBERS_TRACE=1 (the page's ?set=HALO_FIBERS_TRACE=1): each switch, wait and end, in the browser's console */
static void trace(const char *format, ...)
{
	char text[200];
	va_list arguments;

	if (trace_on < 0)
		trace_on = getenv("HALO_FIBERS_TRACE") != NULL;
	if (!trace_on)
		return;
	va_start(arguments, format);
	vsnprintf(text, sizeof(text), format, arguments);
	va_end(arguments);
	emscripten_console_log(text);
}

/* ---------- fibers */

static void fibers_initialize(void)
{
	void *stack;

	if (current)
		return;
	stack = aligned_alloc(STACK_ALIGNMENT, FIBER_ASYNCIFY_STACK_SIZE);
	emscripten_fiber_init_from_current_context(&root_fiber.context, stack, FIBER_ASYNCIFY_STACK_SIZE);
	root_fiber.state = FIBER_RUNNABLE;
	root_fiber.asyncify_stack = stack;
	fibers = &root_fiber;
	current = &root_fiber;
	root_fiber.serial = fiber_serial++;
	last_browser_turn = emscripten_get_now();
}

/* the page's turn: its events, its timers and its promises (the main loop is
held while the fiber sleeps: Asyncify) */
static void browser_turn(double milliseconds)
{
	emscripten_sleep(milliseconds > 0.0 ? (unsigned int)milliseconds : 0);
	last_browser_turn = emscripten_get_now();
}

static void switch_to(struct fiber *next)
{
	struct fiber *previous = current;

	trace("fiber %d -> %d (%.1f)", previous->serial, next->serial, emscripten_get_now());
	current = next;
	emscripten_fiber_swap(&previous->context, &next->context);
	/* (back, by whoever made this fiber the current one) */
}

static void wake(struct fiber *fiber, int timed_out)
{
	fiber->state = FIBER_RUNNABLE;
	fiber->waiting_on = NULL;
	fiber->deadline = 0.0;
	fiber->timed_out = timed_out;
}

static void wake_due(double now)
{
	struct fiber *fiber;

	for (fiber = fibers; fiber; fiber = fiber->next)
	{
		if (fiber->state == FIBER_BLOCKED && fiber->deadline > 0.0 && fiber->deadline <= now)
			wake(fiber, 1);
	}
}

/* the fiber after the current one, round about, that can run: the current
one too, when nothing else can */
static struct fiber *next_runnable(void)
{
	struct fiber *fiber = current->next ? current->next : fibers;
	struct fiber *start = fiber;

	do
	{
		if (fiber->state == FIBER_RUNNABLE)
			return fiber;
		fiber = fiber->next ? fiber->next : fibers;
	}
	while (fiber != start);
	return NULL;
}

static double earliest_deadline(void)
{
	struct fiber *fiber;
	double earliest = 0.0;

	for (fiber = fibers; fiber; fiber = fiber->next)
	{
		if (fiber->state == FIBER_BLOCKED && fiber->deadline > 0.0 && (earliest == 0.0 || fiber->deadline < earliest))
			earliest = fiber->deadline;
	}
	return earliest;
}

static void reap(void)
{
	struct fiber **link = &fibers;

	while (*link)
	{
		struct fiber *fiber = *link;

		if (fiber != &root_fiber && fiber != current && fiber->state == FIBER_DONE && fiber->detached)
		{
			*link = fiber->next;
			free(fiber->c_stack);
			free(fiber->asyncify_stack);
			free(fiber);
		}
		else
		{
			link = &fiber->next;
		}
	}
}

/* Runs another fiber, or the page, until the current fiber can go on: it
returns when the current fiber is runnable and the next to run. The current
fiber is blocked (or yielding, runnable) when it is called. */
static void schedule(void)
{
	for (;;)
	{
		double now = emscripten_get_now();
		struct fiber *next;
		double until;

		wake_due(now);
		next = next_runnable();
		if (next)
		{
			if (next != current)
			{
				switch_to(next);
				reap();
			}
			return;
		}
		/* nothing can run: the time until the first wait ends, or the page's
		events (a wait that nothing here wakes) */
		until = earliest_deadline();
		browser_turn(until > 0.0 && until - now < IDLE_POLL_MS ? until - now : IDLE_POLL_MS);
	}
}

/* waits for what the object is (a condition, a lock, a fiber), until the
deadline (0: for ever); not 0 when the deadline ended it */
static int block(const void *object, double deadline)
{
	fibers_initialize();
	trace("fiber %d waits on %p until %.1f", current->serial, object, deadline);
	current->state = FIBER_BLOCKED;
	current->waiting_on = object;
	current->deadline = deadline;
	current->timed_out = 0;
	current->order = ++wait_counter;
	schedule();
	return current->timed_out;
}

/* wakes the first fiber waiting for the object, or every one */
static void notify(const void *object, int everyone)
{
	struct fiber *fiber;
	struct fiber *first = NULL;

	for (fiber = fibers; fiber; fiber = fiber->next)
	{
		if (fiber->state == FIBER_BLOCKED && fiber->waiting_on == object)
		{
			if (everyone)
				wake(fiber, 0);
			else if (!first || fiber->order < first->order)
				first = fiber;
		}
	}
	if (first)
		wake(first, 0);
}

static void fiber_entry(void *argument)
{
	struct fiber *self = argument;

	trace("fiber %d starts", self->serial);
	self->result = self->start(self->argument);
	trace("fiber %d ends", self->serial);
	self->state = FIBER_DONE;
	notify(self, 1);
	for (;;)
		schedule();
}

/* ---------- the page's frame */

/* web_library.js's: the page's next frame, which the calling fiber waits for
(Asyncify suspends it, the page draws and goes on) */
void web_js_next_frame(void);

static void (*loop_function)(void);
static int loop_stopped;
/* no more iterations, though the loop goes on (emscripten_pause_main_loop: a
lost graphics context, web_main.c): the game is not run again, nor left */
static int loop_paused;
/* whether the other fibers have had their turn since the loop began this iteration */
static int pumped;

/* The game's main loop is the browser's frames, one iteration of
loop_function for each (source/main/main.c). Emscripten's own, which calls the
function from the browser's timers, would start an iteration while another
fiber is suspended in the page; here the loop is the root fiber's own, and the
page's turn comes at the end of an iteration, as it does for any wait.

An iteration that showed no frame (a game that is loading, or paused) gives the
other fibers their turn here: a frame's does it (web_frame_shown), and the
thread that talks to the other machines of a game, or the one that reads a map,
would otherwise wait for the next frame that is shown. */
void __wrap_emscripten_set_main_loop(void (*function)(void), int frames_per_second, int simulate_infinite_loop)
{
	(void)frames_per_second;
	(void)simulate_infinite_loop;
	fibers_initialize();
	loop_function = function;
	loop_stopped = 0;
	loop_paused = 0;
	pumped = 0;
	while (!loop_stopped)
	{
		if (!loop_paused)
			loop_function();
		if (loop_stopped)
			break;
		if (!pumped)
			web_fibers_pump();
		pumped = 0;
		web_js_next_frame();
		last_browser_turn = emscripten_get_now();
	}
}

void __wrap_emscripten_cancel_main_loop(void)
{
	loop_stopped = 1;
}

void __wrap_emscripten_pause_main_loop(void)
{
	loop_paused = 1;
}

void web_fibers_pump(void)
{
	pumped = 1;
	if (!others_exist)
		return;
	/* the page's turn for what it was asked for, now and then, however busy
	the fibers are */
	current->state = FIBER_RUNNABLE;
	schedule();
}

/* ---------- threads */

int __wrap_pthread_create(pthread_t *thread, const pthread_attr_t *attributes, void *(*start)(void *), void *argument)
{
	struct fiber *fiber;
	size_t stack_size = FIBER_DEFAULT_STACK_SIZE;
	int detached = 0;
	struct fiber *last;

	fibers_initialize();
	if (attributes)
	{
		size_t requested = 0;
		int state = 0;

		if (pthread_attr_getstacksize(attributes, &requested) == 0 && requested)
			stack_size = requested;
		if (pthread_attr_getdetachstate(attributes, &state) == 0)
			detached = state == PTHREAD_CREATE_DETACHED;
	}
	if (stack_size < FIBER_MINIMUM_STACK_SIZE)
		stack_size = FIBER_MINIMUM_STACK_SIZE;
	/* (the compiled code relies on the stack pointer being a multiple of 16, as
	it is at the top of a stack that was aligned: malloc's blocks are 8 only,
	and a function that finds its frame's second iovec by "or 8" on a stack that
	was not aligned finds the first: one fiber's stdio write never ended) */
	stack_size = (stack_size + STACK_ALIGNMENT - 1) & ~((size_t)STACK_ALIGNMENT - 1);
	fiber = calloc(1, sizeof(*fiber));
	if (!fiber)
		return EAGAIN;
	fiber->c_stack = aligned_alloc(STACK_ALIGNMENT, stack_size);
	fiber->asyncify_stack = aligned_alloc(STACK_ALIGNMENT, FIBER_ASYNCIFY_STACK_SIZE);
	if (!fiber->c_stack || !fiber->asyncify_stack)
	{
		free(fiber->c_stack);
		free(fiber->asyncify_stack);
		free(fiber);
		return EAGAIN;
	}
	fiber->serial = fiber_serial++;
	trace("fiber %d created, stack %u", fiber->serial, (unsigned)stack_size);
	fiber->start = start;
	fiber->argument = argument;
	fiber->detached = detached;
	fiber->state = FIBER_RUNNABLE;
	emscripten_fiber_init(&fiber->context, fiber_entry, fiber, fiber->c_stack, stack_size,
		fiber->asyncify_stack, FIBER_ASYNCIFY_STACK_SIZE);
	for (last = fibers; last->next; last = last->next)
		;
	last->next = fiber;
	others_exist = 1;
	if (thread)
		*thread = (pthread_t)fiber;
	return 0;
}

int __wrap_pthread_join(pthread_t thread, void **result)
{
	struct fiber *fiber = (struct fiber *)thread;
	struct fiber **link;

	while (fiber->state != FIBER_DONE)
		block(fiber, 0.0);
	if (result)
		*result = fiber->result;
	for (link = &fibers; *link; link = &(*link)->next)
	{
		if (*link == fiber)
		{
			*link = fiber->next;
			break;
		}
	}
	free(fiber->c_stack);
	free(fiber->asyncify_stack);
	free(fiber);
	return 0;
}

int __wrap_pthread_detach(pthread_t thread)
{
	struct fiber *fiber = (struct fiber *)thread;

	fiber->detached = 1;
	return 0;
}

void __wrap_pthread_exit(void *result)
{
	fibers_initialize();
	current->result = result;
	current->state = FIBER_DONE;
	notify(current, 1);
	for (;;)
		schedule();
}

/* ---------- locks */

/* musl's layout: the type in the first word, the owner in the second, the
count in the sixth */
#define LOCK_TYPE(mutex) (((int *)(mutex))[0])
#define LOCK_OWNER(mutex) (((int *)(mutex))[1])
#define LOCK_COUNT(mutex) (((int *)(mutex))[5])

int __wrap_pthread_mutex_init(pthread_mutex_t *mutex, const pthread_mutexattr_t *attributes)
{
	memset(mutex, 0, sizeof(*mutex));
	LOCK_TYPE(mutex) = attributes ? (int)(*(const unsigned *)attributes & 3) : 0;
	return 0;
}

int __wrap_pthread_mutex_lock(pthread_mutex_t *mutex)
{
	fibers_initialize();
	for (;;)
	{
		if (!LOCK_OWNER(mutex))
		{
			LOCK_OWNER(mutex) = (int)current;
			LOCK_COUNT(mutex) = 1;
			return 0;
		}
		if (LOCK_OWNER(mutex) == (int)current)
		{
			if ((LOCK_TYPE(mutex) & 3) == PTHREAD_MUTEX_RECURSIVE)
			{
				LOCK_COUNT(mutex)++;
				return 0;
			}
			return EDEADLK;
		}
		block(mutex, 0.0);
	}
}

int __wrap_pthread_mutex_trylock(pthread_mutex_t *mutex)
{
	fibers_initialize();
	if (!LOCK_OWNER(mutex))
	{
		LOCK_OWNER(mutex) = (int)current;
		LOCK_COUNT(mutex) = 1;
		return 0;
	}
	if (LOCK_OWNER(mutex) == (int)current && (LOCK_TYPE(mutex) & 3) == PTHREAD_MUTEX_RECURSIVE)
	{
		LOCK_COUNT(mutex)++;
		return 0;
	}
	return EBUSY;
}

int __wrap_pthread_mutex_unlock(pthread_mutex_t *mutex)
{
	fibers_initialize();
	if (LOCK_OWNER(mutex) != (int)current)
		return EPERM;
	if (--LOCK_COUNT(mutex) > 0)
		return 0;
	LOCK_OWNER(mutex) = 0;
	notify(mutex, 1);
	return 0;
}

int __wrap_pthread_mutex_destroy(pthread_mutex_t *mutex)
{
	(void)mutex;
	return 0;
}

/* ---------- conditions */

static double deadline_of(const struct timespec *absolute_time)
{
	struct timespec now;
	double remaining;

	clock_gettime(CLOCK_REALTIME, &now);
	remaining = (double)(absolute_time->tv_sec - now.tv_sec) * 1000.0 +
		(double)(absolute_time->tv_nsec - now.tv_nsec) / 1000000.0;
	if (remaining < 0.001)
		remaining = 0.001;
	return emscripten_get_now() + remaining;
}

static int condition_wait(pthread_cond_t *condition, pthread_mutex_t *mutex, double deadline)
{
	int count, timed_out;

	fibers_initialize();
	count = LOCK_COUNT(mutex);
	LOCK_OWNER(mutex) = 0;
	LOCK_COUNT(mutex) = 0;
	notify(mutex, 1);
	timed_out = block(condition, deadline);
	__wrap_pthread_mutex_lock(mutex);
	LOCK_COUNT(mutex) = count;
	return timed_out ? ETIMEDOUT : 0;
}

int __wrap_pthread_cond_wait(pthread_cond_t *condition, pthread_mutex_t *mutex)
{
	return condition_wait(condition, mutex, 0.0);
}

int __wrap_pthread_cond_timedwait(pthread_cond_t *condition, pthread_mutex_t *mutex, const struct timespec *absolute_time)
{
	return condition_wait(condition, mutex, deadline_of(absolute_time));
}

int __wrap_pthread_cond_signal(pthread_cond_t *condition)
{
	notify(condition, 0);
	return 0;
}

int __wrap_pthread_cond_broadcast(pthread_cond_t *condition)
{
	notify(condition, 1);
	return 0;
}

/* ---------- time */

static void sleep_for(double milliseconds)
{
	fibers_initialize();
	if (milliseconds < 0.001)
		milliseconds = 0.001;
	block(NULL, emscripten_get_now() + milliseconds);
}

/* the wait on a word of memory that something changes, which without threads
returns at once: the platform layer asks the page for a lock or a file's time
so (posix_files.c, web_mcc_storage.c), and the page answers in the word */
int __wrap_emscripten_futex_wait(volatile void *address, uint32_t value, double milliseconds)
{
	double end;

	if (!address)
		return -EINVAL;
	if (*(volatile uint32_t *)address != value)
		return -EWOULDBLOCK;
	end = emscripten_get_now() + milliseconds;
	while (*(volatile uint32_t *)address == value)
	{
		double remaining = end - emscripten_get_now();

		if (remaining <= 0.0)
			return -ETIMEDOUT;
		sleep_for(remaining < IDLE_POLL_MS ? remaining : IDLE_POLL_MS);
	}
	return 0;
}

int __wrap_sched_yield(void)
{
	double now;

	fibers_initialize();
	now = emscripten_get_now();
	if (now - last_browser_turn > BROWSER_TURN_INTERVAL_MS)
		browser_turn(0.0);
	current->state = FIBER_RUNNABLE;
	schedule();
	return 0;
}

int __wrap_nanosleep(const struct timespec *request, struct timespec *remaining)
{
	if (remaining)
		remaining->tv_sec = remaining->tv_nsec = 0;
	if (request->tv_sec == 0 && request->tv_nsec == 0)
		return __wrap_sched_yield();
	sleep_for((double)request->tv_sec * 1000.0 + (double)request->tv_nsec / 1000000.0);
	return 0;
}

int __wrap_clock_nanosleep(clockid_t clock, int flags, const struct timespec *request, struct timespec *remaining)
{
	struct timespec now;
	double milliseconds;

	if (remaining)
		remaining->tv_sec = remaining->tv_nsec = 0;
	if (flags & TIMER_ABSTIME)
	{
		clock_gettime(clock, &now);
		milliseconds = (double)(request->tv_sec - now.tv_sec) * 1000.0 +
			(double)(request->tv_nsec - now.tv_nsec) / 1000000.0;
	}
	else
	{
		milliseconds = (double)request->tv_sec * 1000.0 + (double)request->tv_nsec / 1000000.0;
	}
	if (milliseconds > 0.0)
		sleep_for(milliseconds);
	else
		__wrap_sched_yield();
	return 0;
}

int __wrap_usleep(useconds_t microseconds)
{
	sleep_for((double)microseconds / 1000.0);
	return 0;
}

unsigned int __wrap_sleep(unsigned int seconds)
{
	sleep_for((double)seconds * 1000.0);
	return 0;
}
