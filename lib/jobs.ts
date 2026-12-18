/** Run a job, retrying failures up to `attempts` times. Reports each attempt number. */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, attempts: number, onAttempt?: (n: number) => void): Promise<T> {
  let last: unknown;
  for (let n = 1; n <= attempts; n++) {
    onAttempt?.(n);
    try {
      return await fn(n);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}
