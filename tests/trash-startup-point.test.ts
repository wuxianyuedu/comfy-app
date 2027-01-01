/**
 * 项目回收站自动清理的**启动点**判据（源形态）：谁起循环、只有一处。
 *
 * 失败形态是静默的：谁都没起 ⇒ 回收站只涨不落（过期批次永远在盘上）；起两处 ⇒
 * 两个定时器各按配额淘汰一遍（同一批被删两次、日志里两条）。这两件事都没有可单测
 * 的运行期入口，故钉源码形状（与 `tests/film-resume-startup-point.test.ts` 同族），
 * 清理判据本身的行为在 `src/lib/trash/trash-store.server.test.ts`。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { stripComments } from "./helpers/strip-comments";

const ROOT = path.resolve(import.meta.dirname, "..");

const code = (rel: string): string => stripComments(readFileSync(path.join(ROOT, rel), "utf8"));

describe("回收站自动清理的启动点：只在 instrumentation 的 nodejs 分支一处", () => {
  it("instrumentation.ts 里恰好一处 startTrashAutoClean 分支，且 branch 名是 trash-clean", () => {
    const src = code("src/instrumentation.ts");
    expect(src.match(/m\.startTrashAutoClean\(\)/g) ?? []).toHaveLength(1);
    expect(src).toContain('"trash-clean"');
    /* 分支表里得有这一项（只写调用不挂表 ⇒ 永远没被踢出）。 */
    expect(src).toMatch(
      /"trash-clean",\s*\(\) =>\s*import\("\.\/lib\/trash\/trash-clean\.server"\)/,
    );
  });

  it("清理实现自己不起表（起表只在 instrumentation 那一处）", () => {
    const impl = code("src/lib/trash/trash-clean.server.ts");
    expect(impl).toContain("export function startTrashAutoClean");
    /* 模块顶层不许有裸 `startTrashAutoClean();` 调用（那会让 import 即起循环）。 */
    expect(impl).not.toMatch(/^startTrashAutoClean\(\);/m);
  });
});
