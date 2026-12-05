// ── 预置供应商基线文件的**读写**（ISSUE #5880）────────────────────────────
// 与模型适配器的官方预制（`workshop/model-adapter-defaults.server.ts`，#5401）
// 同一套手法：
//
//   · 基线落在**入库的** `src/lib/llm/builtin-providers.json`（路径常量见
//     `builtin-providers-path.ts`）——提交后每个检出与每个桌包都带这份数据；
//   · **开发检出里现读磁盘**：改了基线（改代码 / 提 PR / 界面上保存）即生效、
//     不必重启；桌包载荷里没有这份源码 ⇒ 回落编译进包的那份快照（静态 import）；
//   · 写入只有一条显式通道：「保存为预置」——开发期把界面上这一条供应商
//     写进入库基线，随后由人随代码提交；它不是用户编辑的自动落点（用户编辑
//     照旧落 DB，`providerSave`）。写完提示「随代码提交」，因为它不进用户库。
//
// 读失败（文件不在 / 坏了 / 一条都不成立）**回落快照**而不是回落空表：
// 预置清空的表现是「升级后预置供应商整片消失」，比读到旧数据坏得多。

import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { atomicWriteTextIfChanged } from "~/lib/workshop/atomic-write.server";
import { errorText } from "~/lib/error-message";
import { isDevCheckout } from "~/lib/shell/dev-checkout.server";

import {
  BUILTIN_PROVIDERS,
  builtinProvidersToDoc,
  parseBuiltinProvidersDoc,
  type BuiltinProviderSeed,
} from "./builtin-providers";
import { BUILTIN_PROVIDERS_REL_PATH } from "./builtin-providers-path";

/**
 * 生效的预置注册表：开发检出现读磁盘上的基线，其余情形取编译进包的快照。
 *
 * 盘上那份解析出来**一条都不成立**时回落快照（坏文件不该让预置整片消失）；
 * 只要解析出东西就用它 —— 那是人刚保存 / 刚改的那一份。
 */
export async function readBuiltinProviders(
  root: string = process.cwd(),
): Promise<ReadonlyArray<BuiltinProviderSeed>> {
  if (!isDevCheckout(root)) {
    return BUILTIN_PROVIDERS;
  }
  const file = path.join(/*turbopackIgnore: true*/ root, BUILTIN_PROVIDERS_REL_PATH);
  let parsed: Array<BuiltinProviderSeed>;
  try {
    parsed = parseBuiltinProvidersDoc(JSON.parse(await fs.readFile(file, "utf8")) as unknown);
  } catch {
    return BUILTIN_PROVIDERS;
  }
  return parsed.length > 0 ? parsed : BUILTIN_PROVIDERS;
}

/**
 * 把**一条**预置供应商写进入库基线（`BUILTIN_PROVIDERS_REL_PATH`）。
 *
 * 按 `id` 定位、只换这一条，其余供应商原样保留（与官方预制的「按模型合并」
 * 同一取向：改一个不该顺手格式化别人的那条）。id 不在基线里 = 这条不是预置
 * （或者刚被改名成非预置 id）⇒ 抛错，不凭空插一条近似重复的供应商进去。
 *
 * 写入前过一遍「注册表 → 文件形状」的反向归一化（只留差异字段），所以基线里
 * 不会长出「与推断结果逐字相同」的陈旧副本。
 *
 * 只有开发检出可以调：正式包没有源码可写，这一格调用本身就是错用 ——
 * 大声失败，而不是静默写进某个不该写的地方。
 *
 * @returns `file` = 绝对路径；`relPath` = 仓库相对路径（界面提示用）。
 */
export async function saveBuiltinProviderPreset(
  provider: BuiltinProviderSeed,
  root: string = process.cwd(),
): Promise<{ file: string; relPath: string }> {
  if (!isDevCheckout(root)) {
    throw new Error(
      "保存为预置只在开发检出可用（这份检出里没有 scripts/dev-launcher.mjs）——" +
        "正式包里的供应商改动请留在「保存」（只落本机数据库）。",
    );
  }
  const current = await readBuiltinProviders(root);
  if (!current.some((entry) => entry.id === provider.id)) {
    throw new Error(`「${provider.name}」不在预置基线里，无法保存为预置（只有预置供应商可写回）。`);
  }
  const next = current.map((entry) => (entry.id === provider.id ? provider : entry));
  const text = `${JSON.stringify(builtinProvidersToDoc(next), null, 2)}\n`;
  const file = path.join(/*turbopackIgnore: true*/ root, BUILTIN_PROVIDERS_REL_PATH);
  try {
    /* 内容相同就跳过（ISSUE #4253）：这份文件在 src/ 树内，每次写入都会
     * 触发 Turbopack 增量重编译。 */
    await atomicWriteTextIfChanged(file, text);
  } catch (error) {
    throw new Error(errorText(error, `预置写入失败（${file}）`), { cause: error });
  }
  return { file, relPath: BUILTIN_PROVIDERS_REL_PATH };
}
