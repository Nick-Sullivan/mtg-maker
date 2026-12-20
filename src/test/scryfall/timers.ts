// Drive Jest's fake timers until a promise settles, so code that sleeps (like
// scryfallFetch's pacing and 429 back-off) runs instantly in tests while
// Date.now() still moves forward realistically.
export const runWithTimers = async <T>(
  promise: Promise<T>,
  { stepMs = 50, maxMs = 10 * 60_000 } = {},
): Promise<T> => {
  let settled = false;
  promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  let elapsed = 0;
  while (!settled) {
    if (elapsed > maxMs) {
      throw new Error(`Promise still pending after ${maxMs}ms of fake time`);
    }
    await jest.advanceTimersByTimeAsync(stepMs);
    elapsed += stepMs;
  }
  return promise;
};
