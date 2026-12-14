/**
 * 页面级运行时读数的唯一落点（§11.8 / §13.5.4，ISSUE #1781）：判「下载完之后跑得多快」——bundle 没变而主线程打满时只有这里看得见。
 * 口径：每轮 `newPage()` + `close()`（同一 page 反复 goto 时 FCP 结构性缺失，实测 12/12 补齐），弃前 4 轮取稳态 `min`；只抓主线程 / 浏览器侧。
 * 阈值与实测初值在 `e2e/.runtime-budget-baseline.json`：口径是代码事实、阈值是数字（随例外流程变）。
 *
 * ── 轮次的**失败语义**分两种，处置相反（ISSUE #6409）─────────────────────────
 *
 * 本文件此前对这两种一视同仁（一轮抛了，整条采集就抛，用例报红）。而它们的真因根本不是一个：
 *
 * · **超时**（`page.goto` 撞上 `navigationTimeout` / 用例自己的预算）：这是**被同伴抢了核 / 抢了编译队列**的读数，
 *   不是被测页面变慢了。判据一句话是「稳态 `min` 不超过基线的 2 倍」，而一轮卡死的超时既不是 `min`、
 *   也不该被当成「这一轮测得慢」——§11.13 的同一条取向：争用下的红先按负载定性，**不靠抬预算换绿**。
 *   处置 = **原地重测这一轮**（不丢样本、不加轮数）：只重测那一轮，代价一轮导航，不是「重试到绿」。
 * · **其他任何异常**（页面导航报错、`page.evaluate` 抛）：那是取数口径坏了，与性能无关。**照旧抛出去**——
 *   这里刻意**不**吞异常：吞掉就等于把「判据自己坏了」静默改写成「读数正常」。
 *
 * 超时轮次的重测上限做成可见的（`TIMEOUT_RETRIES`）：用完还在超时 ⇒ 那句话要说「这台机在这段时间里
 * 连一次导航都完成不了」，而不是「首屏慢了」。
 */
import type { BrowserContext, Page } from "@playwright/test";

/**
 * 导航轮数：每轮都是真「新开页面 + 导航」，所以它同时是取数总成本。12 / 4 来自立案实测
 * （4 批 × 12 轮）：8 轮稳态足够让 `min` 落定，弃 4 轮是实测斜坡长度（第 5 轮起才稳）。
 * 不写成「越大越准」——每多一轮就是一个新页面 + 一次导航，成本线性。
 */
export const ROUNDS = 12;

/**
 * 弃前几轮 —— 预热斜坡长度（实测）。与 `ROUNDS` 分开：一个是成本、一个是斜坡，
 * 合成一句会在「轮数改了、斜坡没变」时丢掉口径。
 */
export const DISCARD_ROUNDS = 4;

/**
 * 单轮超时的**原地重测**上限（ISSUE #6409）。取 2：一轮导航的成本是一条用例的 1/12，而「同跑被抢核」是
 * 一次性的调度事件（`COLD_COMPILE_WORKERS` 档下同伴把编译队列与 CPU 占满的那几十秒），连续 3 轮都撞上
 * 意味着这台机当时确实跑不动 e2e——那时候该说话的是超时话术，不是靠更多重测把它磨绿。
 */
export const TIMEOUT_RETRIES = 2;

/** 这一轮超时了吗？超时是**负载**形态，要重测；别的异常是口径坏了，要往外抛。 */
function isTimeoutError(error: unknown): boolean {
  const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
  if (name === "TimeoutError") {
    return true;
  }
  /* Playwright 的 goto 超时抛的是 `TimeoutError: page.goto: Timeout 30000ms exceeded`；
   * 判 name 是主路径，文本兜底认「判定链里那一层包装过它」的形态（同 `base-check` 认超时那句）。 */
  const message = error instanceof Error ? error.message : "";
  return /Timeout \d+ms exceeded|TimeoutError/.test(message);
}

/** 一次导航的读数（毫秒，相对 `navigationStart`）。 */
export type NavigationSample = {
  /** `paint` 时序里 `first-contentful-paint` 的 `startTime`。 */
  firstContentfulPaint: number;
  /** `navigation` 时序的 `loadEventEnd`。 */
  loadEventEnd: number;
};

/**
 * 读**当前这一次导航**的两个时序值：必须每次导航后现读（`performance` 条目按导航重置，
 * 缓存上一轮等于把「第一次导航」当基线用）。拿不到给 `null` 不给默认值 —— `loading` 未完成时
 * `loadEventEnd` 是 0，会被 `min` 当成「最快」静默放行；FCP 缺失同样必须能表达「没有」。
 */
export async function readNavigationSample(page: Page): Promise<{
  firstContentfulPaint: number | null;
  loadEventEnd: number | null;
}> {
  return page.evaluate(() => {
    const nav = performance
      .getEntriesByType("navigation")
      .find((e): e is PerformanceNavigationTiming => e instanceof PerformanceNavigationTiming);
    const fcp = performance.getEntriesByName("first-contentful-paint")[0];
    return {
      // `loadEventEnd` 在 load 未完成时是 0 —— 那是「还没有这个读数」，不是「0 毫秒」。
      loadEventEnd: nav && nav.loadEventEnd > 0 ? nav.loadEventEnd : null,
      firstContentfulPaint: fcp ? fcp.startTime : null,
    };
  });
}

/**
 * 取一批读数里**稳态段的最小值** —— 本文件的口径本身。纯函数，好让「弃前 N 轮」被单测真跑一次
 * （它是唯一会被悄悄改成取平均 / 忘了弃斜坡而不报错的地方）。判不了时给 `null`：样本不足 `discard + 1`，
 * 或稳态段里有 `null`（**不做**跳过缺失取 `min`，那会把「读不到」读成「很快」）。@param samples 逐轮读数  @param discard 弃前几轮  @returns 最小值或 `null`
 */
export function steadyMin(
  samples: Array<number | null>,
  discard: number = DISCARD_ROUNDS,
): number | null {
  if (samples.length <= discard) {
    return null;
  }
  const kept = samples.slice(discard);
  if (kept.some((v) => v === null || !Number.isFinite(v))) {
    return null;
  }
  const numbers = kept.filter((v): v is number => v !== null);
  return Math.min(...numbers);
}

/**
 * 跑 `ROUNDS` 轮并收齐读数 —— **每轮一个新 page**（成因见文件头）；在 `context` 而非 `browser` 上开：同一 `browserContext` 带同一份 cookie / 缓存。
 * 换 context 是冷加载，另一件事。`page.close()` 必须包在 `try` 里：漏掉异常路径的 page 会让后续导航越来越慢、读数静默偏高。
 * **超时轮次原地重测**（至多 `TIMEOUT_RETRIES` 次，见文件头）：超时是负载形态，别的异常照旧抛。
 * @param context 已就绪的上下文（**不要**在这里 `newContext()`） @param url 被测路径（相对 `baseURL`） @returns 逐轮读数（按时间顺序）
 */
export async function collectSamples(
  context: BrowserContext,
  url: string,
): Promise<Array<NavigationSample>> {
  const out: Array<NavigationSample> = [];
  for (let i = 0; i < ROUNDS; i++) {
    // oxlint-disable-next-line no-await-in-loop -- e2e 按轮次串行取元素/断言，并行会让失败归因与截图错位
    out.push(await sampleOnce(context, url, i));
  }
  return out;
}

/**
 * 收一轮读数：超时就换一个 page 重测同一轮（**不占轮次**），别的异常原样抛。
 * 重测的上限用完还在超时 ⇒ 抛出去，话术说「这台机连一次导航都完成不了」—— 那是负载／环境的事实，
 * 不是「首屏超过预算」，两者混成一条断言就是把真因藏进性能红里。
 * @param context 已就绪的上下文 @param url 被测路径 @param round 第几轮（只进话术）
 * @returns 这一轮的读数
 */
async function sampleOnce(
  context: BrowserContext,
  url: string,
  round: number,
): Promise<NavigationSample> {
  for (let attempt = 0; ; attempt++) {
    // oxlint-disable-next-line no-await-in-loop -- e2e 按轮次串行取元素/断言，并行会让失败归因与截图错位
    const page = await context.newPage();
    try {
      // oxlint-disable-next-line no-await-in-loop -- e2e 按轮次串行取元素/断言，并行会让失败归因与截图错位
      await page.goto(url, { waitUntil: "load" });
      // oxlint-disable-next-line no-await-in-loop -- e2e 按轮次串行取元素/断言，并行会让失败归因与截图错位
      const s = await readNavigationSample(page);
      return {
        loadEventEnd: s.loadEventEnd ?? Number.NaN,
        firstContentfulPaint: s.firstContentfulPaint ?? Number.NaN,
      };
    } catch (error) {
      /* 只接**超时**：它回答的是「这一轮没测成」，重测一轮即可复现同一次导航。
       * 别的异常（页面报错 / evaluate 抛）说明取数口径坏了，往后传。 */
      if (!isTimeoutError(error) || attempt >= TIMEOUT_RETRIES) {
        throw error instanceof Error && isTimeoutError(error)
          ? new Error(
              `第 ${round + 1} 轮导航连续 ${TIMEOUT_RETRIES + 1} 次超时（共试 ${TIMEOUT_RETRIES + 1} 次）` +
                "—— 这时段这台机连一次导航都完成不了，是负载／环境的事实，不是首屏超预算。" +
                `原错误：${error.message}`,
              { cause: error },
            )
          : error;
      }
    } finally {
      // oxlint-disable-next-line no-await-in-loop -- e2e 按轮次串行取元素/断言，并行会让失败归因与截图错位
      await page.close();
    }
  }
}

/**
 * 把一次采集收成判据要用的两个读数（各自带「弃前 N 轮」那一步）。
 * @param samples 逐轮读数  @returns `{ loadEventEnd, firstContentfulPaint }`（稳态段 `min`，判不了时 `null`）
 */
export function summarize(samples: Array<NavigationSample>): {
  firstContentfulPaint: number | null;
  loadEventEnd: number | null;
} {
  return {
    loadEventEnd: steadyMin(samples.map((s) => s.loadEventEnd)),
    firstContentfulPaint: steadyMin(samples.map((s) => s.firstContentfulPaint)),
  };
}
