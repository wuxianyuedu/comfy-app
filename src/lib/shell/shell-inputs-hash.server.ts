// ── 「壳源码有没有变过」的内容指纹（TS 侧那一半，给 `/api/update-check` 用）──
//
// 与 `scripts/launcher-core/shell-inputs.mjs` 同一判据的两个消费面：那份判「编出来的
// 壳比源码旧吗」（启动预检 / 提交门禁），本份判「运行期源码有没有被改过」（每 30s
// 轮询的 `/api/update-check`）。两处都必须只认**字节**：mtime+size 会给 `touch` /
// `git checkout` 换回旧版本这类只改时间戳的动作给出与事实相反的结论。
//
// 路由侧（`src/app/api/update-check/route.ts`）负责「扫描 → 逐文件指纹 → 比对」，
// 这里只提供那个可单测的零件：单文件的内容哈希。
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

/** 单个文件的**内容**指纹：sha256 十六进制（64 位）。流式读取，不把大文件整份进内存。 */
export async function hashFileContent(absPath: string): Promise<string | null> {
  try {
    return await new Promise<string>((resolve, reject) => {
      const hash = createHash("sha256");
      const stream = createReadStream(absPath);
      stream.on("data", (chunk) => {
        hash.update(chunk);
      });
      stream.on("error", (error) => {
        reject(error);
      });
      stream.on("end", () => {
        resolve(hash.digest("hex"));
      });
    });
  } catch {
    /* 读不到 = 文件不存在 / 权限 / 目录：都算「这一份不在」，由调用方按 missing 处理 */
    return null;
  }
}
