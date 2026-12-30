/* sequential-await: 重试按次数顺序等待退避，失败后才进入下一次尝试 */
/**
 * scripts/lib/retry.mjs — 重试/退避小工具（＃7918）。
 *
 * 只提供机制（次数、延迟、退避、是否重试），不内置任何业务判据；
 * 调用方传入 `shouldRetry`，避免把「什么错该重试」藏进公共层。
 */

/**
 * @param {number} ms
 * @returns {void}
 */
export function sleepSync(ms) {
  if (!Number.isFinite(ms) || ms <= 0) {
    return;
  }
  const buffer = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(buffer), 0, 0, ms);
}

/**
 * @template T
 * @param {() => T} fn
 * @param {{attempts?: number, delayMs?: number, backoff?: number, shouldRetry?: (error: unknown) => boolean, sleep?: (ms: number) => void}} [options]
 * @returns {T}
 */
export function retrySync(fn, options = {}) {
  const attempts = Math.max(1, Math.trunc(options.attempts ?? 3));
  const delayMs = Math.max(0, options.delayMs ?? 100);
  const backoff = options.backoff ?? 2;
  const shouldRetry = options.shouldRetry ?? (() => true);
  const sleep = options.sleep ?? sleepSync;
  /** @type {unknown} */
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return fn();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !shouldRetry(error)) {
        throw error;
      }
      sleep(Math.round(delayMs * backoff ** (attempt - 1)));
    }
  }
  throw lastError;
}

/**
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{attempts?: number, delayMs?: number, backoff?: number, shouldRetry?: (error: unknown) => boolean, sleep?: (ms: number) => Promise<void>}} [options]
 * @returns {Promise<T>}
 */
export async function retryAsync(fn, options = {}) {
  const attempts = Math.max(1, Math.trunc(options.attempts ?? 3));
  const delayMs = Math.max(0, options.delayMs ?? 100);
  const backoff = options.backoff ?? 2;
  const shouldRetry = options.shouldRetry ?? (() => true);
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  /** @type {unknown} */
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !shouldRetry(error)) {
        throw error;
      }
      await sleep(Math.round(delayMs * backoff ** (attempt - 1)));
    }
  }
  throw lastError;
}
