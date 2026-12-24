/**
 * `repository-llm-settings.ts` — 设置页保存的**唯一跨表入口**（ISSUE #2592）。
 *
 * 从 `./repository-user` 按 `max-classes-per-file`（ISSUE #6444）拆出：本文件没有类，
 * 只有那一条「同一个事务里同步两张表」的入口 —— 它天然跨两个仓储，留在任何一侧都会让
 * 另一侧反向依赖。
 */
import "server-only";

import { db } from "~/lib/db";
import { splitExtraModels } from "~/lib/llm/types";
import { SETTINGS_DB_WRITE } from "~/lib/retry-policy";
import { runWithSqliteBusyRetry } from "~/lib/sqlite/sqlite-busy-retry";

import { llmConfigRepository } from "./repository-llm-config";
import { syncRemoteModels } from "./repository-remote-model";
import type { LlmConfigPatch } from "./repository-llm-config";

/* ── 设置页保存的唯一跨表入口（ISSUE #2592）────────────────────────────── */

/**
 * 一次 LLM 设置保存：在**同一个事务**里同步 `remoteModel` 全量清单、再写 `llmConfig` 单例。
 *
 * 为什么边界在这一层（而不是调用点）：设置页那一条 mutation 此前是两个 await ——
 * `replaceAll` 已提交，`upsertSingleton` 随后失败（AES-GCM 抛错、`SQLITE_BUSY` 都落在
 * 第二条写上），用户就拿到「远端模型列表已经换了、LLM 配置还是旧的」这两张表指向
 * 不同一套模型；而界面下一次读的是 `getConfigForClient()` 拼出来的合并结果，不一致
 * 会被直接呈现。事务开在路由里也能跑，但那是把「谁负责跨表原子性」下放到每条调用链，
 * 第二个保存入口一定会漏。所以这一条链上只有一句话可说：**路由层不写库，跨表原子性
 * 由仓库层这一个入口负责。**
 *
 * 三条刻意的取舍：
 *   · `extraModels` 缺键 ⇒ 本次不动 `remoteModel` 表（候选名单也保持原值）。拆分放在
 *     这里而不是调用点，因为「哪一条候选落哪张表」是存储形状（option C）的决定。
 *   · 重试预算复用 `SETTINGS_DB_WRITE`，与 #2586 同一个数字：事务范围扩到两张表 ⇒ 持锁
 *     更久，撞锁的表现从「偶发丢数据」变成「偶发保存报错」，但那仍是同一格预算的事，
 *     不另立第二个数字。
 *   · 不返回那份合并配置：`getConfigForClient()` 的读**不在**本事务里 —— 读侧一致性
 *     不是这条链的诉求，搬进来只会把持锁时间再拉长。提交之后由调用点自己读。
 */
export async function saveLlmSettings(input: LlmConfigPatch): Promise<void> {
  const split = input.extraModels === undefined ? null : splitExtraModels(input.extraModels);
  // 同样显式 `immediate`（ISSUE #3171）：sqlite-proxy 会把 behavior 拼进 `begin`，
  // 生产与测试宿主一致；不传就退回 deferred，锁要等第一次写才拿。
  await runWithSqliteBusyRetry(
    () =>
      db.transaction(
        async (tx) => {
          if (split) {
            await syncRemoteModels(tx, split.remoteEntries);
          }
          await llmConfigRepository.upsertSingleton(
            { ...input, extraModels: split ? split.localNames : undefined },
            tx,
          );
        },
        { behavior: "immediate" },
      ),
    { policy: SETTINGS_DB_WRITE },
  );
}
