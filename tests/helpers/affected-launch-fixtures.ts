/**
 * `tests/affected-launch/*` 的共享夹具。
 *
 * 这些路径常量与三个 helper（收 stderr / 造合成清单 / 解析钩子 C 组体）原先住在
 * 单个 `hook-affected-launch.test.ts` 里（2400+ 行）；按 describe 组拆文件时抽到这里，
 * 避免同一段 helper 在 7 个文件里各留一份（规范 §12.12）。
 *
 * 注意 `ROOT` 的层级：本文件在 `tests/helpers/`，仓库根要上溯两级。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import { groupShBody, withoutCommentLines } from "./hook-groups";

export const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const HOOK_PATH = ".githooks/pre-commit";
export const LAUNCHER_PATH = "scripts/affected-tests/run-affected-tests.mjs";
/* 判决链主体拆出的分片模块与启动器同属一份实现：按真实落点合读源码。 */
export const LAUNCHER_PARTS_PATH = "scripts/affected-tests/run-affected-tests-parts.mjs";
/* 「怎么起一次 vitest」那一层（并发覆盖 / 分块 / 入口定位 / 抓子进程输出）合并 master 之后
 * 出列到这一份 —— 判据按**真实落点**读，机制层不转假出口（转一层的话「搬走了」与
 * 「还能用」长得一样）。启动器那一层留下的仍是判决链。 */
export const SPAWN_LAYER_PATH = "scripts/affected-tests/affected-launch-spawn.mjs";
/* 显式全量档（`--full`）那一整格出列后的真实落点（那一层已贴住 900 行硬闸，
 * 整档搬进自己那份文件）—— 判据按**真实落点**读，不要求内容留在启动器里。 */
export const FULL_RUN_PATH = "scripts/affected-tests/affected-launch-full-run.mjs";

export const readLauncherSource = (): string =>
  `${readFileSync(LAUNCHER_PATH, "utf8")}\n${readFileSync(LAUNCHER_PARTS_PATH, "utf8")}`;

/**
 * 把 `runChunk` 期间 `process.stderr` 的写入收在手里（随返回值交出 `text`）：它的每档判决都写话术，而用例多只
 * 关心退出码；不抓就糊进 vitest 报告，被读成真跑结论（实测：本机误当 C 组输出，平台 `cnb-n1j-1k5ct202i` 第 9 格
 * 与真跑逐字同形）。每处调用都必须走它，漏掉的调用点由 `source-hygiene.test.ts` 钉住。
 */
export async function captureStderr<T>(fn: () => Promise<T>): Promise<{ text: string; value: T }> {
  const chunks: Array<string> = [];
  const realWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = (s: string | Uint8Array) => {
    chunks.push(String(s));
    return true;
  };
  try {
    return { value: await fn(), text: chunks.join("") };
  } finally {
    process.stderr.write = realWrite;
  }
}

/** 造一份「n 个用例」的合成清单，单条长度接近真实值（约 60 字符）。 */
export function syntheticFiles(count: number): Array<string> {
  return Array.from(
    { length: count },
    (_, i) => `src/components/studio/feature-${Math.floor(i / 100)}/hooks/use-thing-${i}.test.ts`,
  );
}

/**
 * C 组实调用体：`run_group C "…" sh -c '<body>'` 里那段 shell，剔掉行首 `#` 的行。必须解析而非 `toContain`：
 * 机制说明里就写着那个脚本名，`toContain` 会在注释上命中 —— 有人把那行注掉，判据照样绿。同
 * `tests/doc-check-hook-wiring.test.ts`（「在场判据要解析、不要 toContain」，规范 §13.5.8）。
 *
 * 解析器本体在 `tests/helpers/hook-groups.ts`（三处消费者共用一份；各写一份就会漂成
 * 「同一份钩子在三条判据里长成三个形状」，§12.12 / §12.18）。
 */
export function cGroupBody(hookText: string): string {
  return withoutCommentLines(groupShBody(hookText, "C"));
}
