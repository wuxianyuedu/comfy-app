/**
 * `repository-task-impl` 的**归属守卫**（#6444 拆件）：一条任务行属于哪个宿主片 ——
 * SQL 侧（`ownedBy`）与内存侧（`isOwnedBy`）是同一判据的两面，必须一起改；
 * `KNOWN_CLAIM_MODES` 是回收器要用的补集清单。外加「一次收口写入的结果」四态。
 * 主工厂与队列扫描段都只认这一份。
 */
import { eq, isNull, or } from "drizzle-orm";

import { task } from "~/server/db/schema";

/** 归属片：`inline`（UI 进程）/ `host`（执行器宿主进程）。 */
export type TaskClaimMode = "inline" | "host";

/** 生图暂停态（`generationControl` 单行表的读出形状）。 */
export type GenerationPauseState = {
  /** true = 暂停中：不领取新的生图任务。 */
  paused: boolean;
  /** 最近一次暂停的时刻；null = 未暂停。 */
  pausedAt: Date | null;
};
export function ownedBy(owner: TaskClaimMode) {
  return owner === "host"
    ? eq(task.claimedBy, "host")
    : or(isNull(task.claimedBy), eq(task.claimedBy, "inline"));
}

/** 已知的归属片（值域同上）。回收器要用它的**补集**：一条 `QUEUED` 行只要属于
 *  任何一片，就是「还在等自己那片的领取循环」，不是死信——`ownedBy()` 是正向形态，
 *  这里是反向形态，两者必须一起改。 */
export const KNOWN_CLAIM_MODES: Array<string> = ["inline", "host"];

/** `ownedBy()` 的内存侧同判据（行已经在手里、只需分类「为什么没写进去」时用）。
 *  两条必须同步改：SQL 侧漏一行、内存侧多认一行，就会把别人的行判成「归我」。 */
export function isOwnedBy(claimedBy: string | null, owner: TaskClaimMode): boolean {
  return owner === "host" ? claimedBy === "host" : claimedBy === null || claimedBy === "inline";
}

/**
 * 一次收口写入的结果（P3 §5 ADR §14 D4）。
 *
 * 为什么要四态而不是 boolean：调用点在「0 行受影响」时真正需要知道的是**原因**——
 * 「这一行已经被别处收口了（我的结果该丢）」和「这一行不归我这个宿主（我根本不该
 * 动它）」走的是两条完全不同的排障路径，混成一个 false 就只能靠日志猜。
 */
export type TaskWriteOutcome =
  | "written"
  | "skipped-terminal"
  | "skipped-not-owned"
  | "skipped-missing";

/**
 * 「队列领取 / 孤儿扫描 / 产物落表」这一组从工厂里切出来放这里（规范 §12.13）。
 *
 * 切分轴是**职责**而不是类型或行数：这一组读写的是「队列与扫描」形态（按归属谓词
 * 领行、按 cutoff 扫孤儿、给产物落 TaskImage 行），彼此只共用模块级的 `ownedBy()`；
 * 留在工厂里的那一组是「单条任务的执行写入」形态，共用终态与归属两条守卫
 * （`writeGuard` / `classifySkipped` / `claimStamp`）。两条职责装在一个函数里，
 * 长到 400 行就该显形——拆法是分函数，不是在一个函数里加分段注释。
 *
 * 返回值由工厂 `...` 并进同一个对象，所以 `TaskRepoImpl` 的形状与调用方视角
 * **一字不变**（`owner` 仍是构造期声明，只是从工厂参数转授给这里）。
 */
