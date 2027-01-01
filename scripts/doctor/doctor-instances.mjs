/**
 * doctor-instances.mjs —— `pnpm doctor:env` 的「开发实例」项薄桥。
 *
 * 为什么不直接写进 `doctor-checks.mjs`：那份已顶在 540 行（`check-infra-file-size.cjs`
 * 的存量增长棘轮：基线以上可改但**不许变长**）。这一层只做两件事：调
 * `pnpm dev:status` 的同一份取数（`launcher-core/dev-instances.mjs` 的
 * `inspectInstances`），把它的读数交给 `doctor-core.mjs` 的纯判定
 * `describeDevInstances` —— **一个判定都不加**（判据只有一份出处）。
 *
 * 三态：量到了且无孤儿 → `ok`；有孤儿 → `missing`（出口 `pnpm dev:clean --apply`）；
 * 进程表 / 监听表没量到 → `unknown`（「没量到」绝不折成「没有孤儿」）。
 */
import { describeDevInstances, item } from "./doctor-core.mjs";
import { inspectInstances } from "../launcher-core/dev-instances.mjs";

/** 这一项在报告里的 id 与标题（打印层与用例共用同一份）。 */
export const DEV_INSTANCES_ID = "dev-instances";
export const DEV_INSTANCES_TITLE = "开发实例（跨检出孤儿巡检）";

/**
 * 取数并翻译成 doctor 的一项读数。
 *
 * `inspect` 既可以是取数函数（用例注入），也可以是「已经取好的读数」（`runChecks`
 * 的 `overrides.checks[id]` 就是那种形态 —— 它返回的是读数本身）。
 *
 * @param {string} root
 * @param {typeof inspectInstances} [inspect] 取数方式（用例注入）
 * @returns {Promise<import("./doctor-core.mjs").DoctorItem>}
 */
export async function checkDevInstances(root, inspect = inspectInstances) {
  try {
    const reading = await inspect({ root });
    const orphans = reading.instances
      .filter((inst) => inst.registered && inst.orphan && inst.pids.length > 0)
      .map((inst) => ({ root: inst.root, rssBytes: inst.rssBytes }));
    /* 「在跑」的判据是这条检出下有应用进程（`pids.length > 0`，与 `dev:status`
     * 念「未在跑」那一支同一条）—— 检出的条目数不等于实例数。 */
    const running = reading.instances.filter((inst) => inst.pids.length > 0).length;
    return item({
      id: DEV_INSTANCES_ID,
      title: DEV_INSTANCES_TITLE,
      ...describeDevInstances({
        total: reading.instances.length,
        running,
        orphans,
        unavailable: null,
      }),
    });
  } catch (error) {
    return item({
      id: DEV_INSTANCES_ID,
      title: DEV_INSTANCES_TITLE,
      ...describeDevInstances({
        total: 0,
        running: 0,
        orphans: [],
        unavailable: error instanceof Error ? error.message : String(error),
      }),
    });
  }
}
