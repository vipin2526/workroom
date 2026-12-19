/* Test entry point for the shutdown test. Windows cannot deliver a real
 * POSIX SIGTERM to a child process without terminating it immediately, so the
 * parent asks this wrapper to emit the same signal event the server listens
 * for. The server's own SIGTERM handler and shutdown path still run. */
import '../../src/index.js';

process.on('message', (message) => {
  if (message === 'SIGTERM') process.emit('SIGTERM');
});
