// ── 配置文件的**原子写**（tmp + rename）唯一实现 ─────────────────────────
// 此前这份八行在 `mode-contract.server.ts` 里是私有件（ISSUE #3859：并发写
// 配置时读侧撞到半截 JSON），模型适配的本机存档（#3951）是第二个用家 ——
// 按复用优先收到这里（§12.18），不再各写一份。
//
// 带 `.server.ts` 后缀作为服务端拆件标记；不额外加顶层 `import "server-only"`：
// `app-settings.server.ts` 被纯 Node 宿主 `scripts/executor-host.mjs` 经
// `executor-cli.ts` 静态加载，额外运行期 throw 会让宿主注入链在加载期直接失败。

import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";

/**
 * 把 `text` 原子写进 `file`：先写同目录临时件再 rename —— 读侧要么读到上一份
 * 完整内容、要么读到这一份，不会撞到写了一半的 JSON。失败时清掉临时件并把
 * 原错误抛回（调用方负责把「写到了哪个文件」带进可读的报错文案）。
 */
export async function atomicWriteText(
  file: string,
  text: string,
  options: { mode?: number } = {},
): Promise<void> {
  // 目录不存在时先建（测试桩与深路径都依赖这一步；recursive 对已存在目录是无操作）。
  await fs.mkdir(path.dirname(file), { recursive: true }).catch(() => undefined);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(
      tmp,
      text,
      options.mode === undefined ? "utf8" : { encoding: "utf8", mode: options.mode },
    );
    /* fsync 再 rename：只做 tmp + rename 时，断电 / 系统崩溃仍可能让目标
     * 指向一个内容还没落盘的空壳文件（设置这种关键配置不能冒这个险）。 */
    const handle = await fs.open(tmp, "r+");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, file);
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 「内容相同就跳过」的原子写：目标文件在 `src/` 树内时，每次写入都会触发
 * Turbopack 增量重编译——同内容重复保存不该再付一波重编译。
 *
 * @returns 是否真的写了（`false` = 与磁盘现值逐字节相同，跳过）。
 */
export async function atomicWriteTextIfChanged(file: string, text: string): Promise<boolean> {
  try {
    const current = await fs.readFile(file, "utf8");
    if (current === text) {
      return false;
    }
  } catch {
    /* catch-ignore: 读不到（不存在）→ 按「需要写」处理。 */
  }
  await atomicWriteText(file, text);
  return true;
}
