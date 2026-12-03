/**
 * 内置工作流固件的服务端读写（#5869）：开发检出现读磁盘目录、可把「存为官方版」
 * 的整行内容写回版本库；正式包读不到 src/ ⇒ 回落编译进包的静态清单，且写回大声拒绝。
 *
 * 静态清单 `BUILTIN_WORKFLOWS` 仍由 registry.ts 编译期 import 一份固件保证同步链路
 *
 * （`builtinTimeoutMsForId` 是同步函数）不变；这里只负责「开发版多出来的固件」那一层。
 * 分类权威仍是版本库里的固件文件：DB 行 id 在固件清单里 = 随版本库发布的内置工作流。
 */
import "server-only";

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { isDevCheckout } from "~/lib/shell/dev-checkout.server";
import { atomicWriteTextIfChanged } from "~/lib/workshop/atomic-write.server";

import {
  BUILTIN_WORKFLOWS,
  parseBuiltinWorkflow,
  validateBuiltinWorkflow,
  type BuiltinWorkflowSeed,
  type OfficializableWorkflowRow,
  seedFromWorkflowRow,
} from "./registry";

/** 固件目录相对仓库根的路径。 */
export const BUILTIN_WORKFLOWS_REL_PATH = "src/lib/workflow/builtin-workflows";

/** 从固件目录读回全部种子。开发检出现读磁盘（含新增的固件），正式包 / 读失败回落静态清单。 */
export async function readBuiltinWorkflowSeeds(
  root: string = process.cwd(),
): Promise<ReadonlyArray<BuiltinWorkflowSeed>> {
  if (!isDevCheckout(root)) {
    return BUILTIN_WORKFLOWS;
  }
  const dir = path.join(/*turbopackIgnore: true*/ root, BUILTIN_WORKFLOWS_REL_PATH);
  try {
    const entries = await readdir(dir);
    const files = entries.filter((name) => name.endsWith(".json")).sort();
    const seeds: Array<BuiltinWorkflowSeed> = [];
    for (const file of files) {
      // oxlint-disable-next-line no-await-in-loop -- 固件数量少、顺序读以便出错时定位文件
      const text = await readFile(path.join(dir, file), "utf8");
      seeds.push(parseBuiltinWorkflow(JSON.parse(text)));
    }
    return seeds;
  } catch {
    return BUILTIN_WORKFLOWS;
  }
}

/** 一个 id 是不是版本库固件（按固件清单判定，不按 origin 字段宽泛匹配 —— 本机
 *  复制出来的 official 行不该被误锁成只读）。 */
export async function isOfficialFirmwareId(
  id: string,
  root: string = process.cwd(),
): Promise<boolean> {
  const seeds = await readBuiltinWorkflowSeeds(root);
  return seeds.some((seed) => seed.id === id);
}

/**
 * 开发版专用：把一条在线工作流整行写回版本库固件目录（#5869）。
 *
 * 校验不通过就地抛（坏固件不该静默写进版本库）；写盘走原子写，重复保存内容
 * 相同则不触发 Turbopack 重编译。文件名取 key，冲突时按 id 复用同名文件。
 */
export async function saveBuiltinWorkflow(input: {
  root?: string;
  row: OfficializableWorkflowRow;
}): Promise<{ key: string; relPath: string; saved: boolean }> {
  const root = input.root ?? process.cwd();
  if (!isDevCheckout(root)) {
    throw new Error(
      "把工作流存为内置固件只在开发检出可用（这份检出里没有 scripts/dev-launcher.mjs）。",
    );
  }
  const seed = seedFromWorkflowRow(input.row);
  const problems = validateBuiltinWorkflow(seed);
  if (problems.length > 0) {
    throw new Error(`工作流固件不一致，拒绝写回：${problems.join("；")}`);
  }
  const dir = path.join(/*turbopackIgnore: true*/ root, BUILTIN_WORKFLOWS_REL_PATH);
  const file = path.join(dir, `${seed.key}.json`);
  await atomicWriteTextIfChanged(file, `${JSON.stringify(seed, null, 2)}\n`);
  return { saved: true, key: seed.key, relPath: `${BUILTIN_WORKFLOWS_REL_PATH}/${seed.key}.json` };
}
