/**
 * `scripts/ship/ship-ga-logs-digest.mjs` 的判据（轻量失败点直取）。
 *
 * 钉住四件事：
 *   ① 能只凭 GA 正文列清「文件(行,列) → 错误行」，不靠完整日志；
 *   ② 收尾噪声（exit code / 判据汇总红 / vitest 点阵）不混进失败点；
 *   ③ 同一处失败只列一次、超上限给「另有 N 条」；抓不到已知形状时回空；
 *   ④ 判据级失败（`[红] <判据>（…）` / `[skip] <判据>（这一条没判：…）`）也是失败点 ——
 *      整格红的日志里可能一条编译器诊断都没有，只收文件行号会让摘要空着。
 */
import { describe, expect, it } from "vitest";

import {
  DIGEST_MAX_ITEMS,
  extractFailureDigest,
  renderCommentDigest,
  renderFailureDigestLines,
} from "../scripts/ship/ship-ga-logs-digest.mjs";

/** 贴按需全量日志的真实错误行形状（TS 诊断 + 判据汇总 + 收尾噪声）。 */
const REAL_LOG = [
  "2026-12-22T08:50:50.5163880Z ##[error]scripts/ship/ship-ga-logs-cnb.mjs(181,30): error TS18048: 'hit' is possibly 'undefined'.",
  "2026-12-22T08:50:50.5172832Z ##[error]scripts/ship/ship-ga-logs-cnb.mjs(181,39): error TS18048: 'hit' is possibly 'undefined'.",
  "2026-12-22T08:50:53.9096755Z ##[error]Process completed with exit code 1.",
  "2026-12-22T08:51:21.6960774Z [红] 脚本档类型检查(tsc 的 .mjs 全量面)（退出码 1 · 14 行输出 · 6124ms）",
  "2026-12-22T08:51:21.6963399Z         · scripts/ship/ship-ga-logs-cnb.mjs TS18048: 基线 0 → 当前 2（新增 2 处）",
  "2026-12-22T08:51:21.7014011Z ##[error]重档静态判据 红（退出码 1）：[重档] 合计：红 1、没判 1、判过 75（共 77 条）",
  "2026-12-22T08:54:51.9617408Z \u001B[33m·\u001B[39m·\u001B[32m·\u001B[39mstdout | tests/ship.test.ts",
].join("\n");

describe("① 真实日志形状：一条一行点出文件与行号", () => {
  it("TS 诊断带文件(行,列)与错误码，同一 job 重复报的只留一条", () => {
    const digest = extractFailureDigest(REAL_LOG);
    expect(digest.redGates).toEqual(["脚本档类型检查(tsc 的 .mjs 全量面)"]);
    /* 2 条 TS 诊断 + 1 条判据汇总 + 1 条判据红行（`[红] …` 自己就是失败点）。 */
    expect(digest.items).toHaveLength(4);
    expect(digest.items[0]).toMatchObject({
      code: "TS18048",
      col: "30",
      file: "scripts/ship/ship-ga-logs-cnb.mjs",
      line: "181",
    });
    const body = renderCommentDigest(digest);
    expect(body).toContain("**红在哪**");
    expect(body).toContain("scripts/ship/ship-ga-logs-cnb.mjs(181,30) → error TS18048");
    expect(body).toContain("scripts/ship/ship-ga-logs-cnb.mjs(181,39) → error TS18048");
    expect(body).not.toContain("Process completed with exit code");
    expect(body).not.toContain("重档静态判据 红");
    expect(body).not.toContain("stdout |");
    expect(body).toContain("判据红：脚本档类型检查(tsc 的 .mjs 全量面)");
  });

  it("vitest 的 FAIL 行与断言原文也能抽出来", () => {
    const digest = extractFailureDigest(
      "FAIL tests/foo.test.ts > ① 某条用例\nAssertionError: expected 1 to be 2",
    );
    expect(digest.items[0]?.file).toBe("tests/foo.test.ts");
    expect(digest.items[0]?.kind).toBe("test");
    expect(renderFailureDigestLines(digest).join("\n")).toContain("tests/foo.test.ts");
  });
});

describe("② 边界：噪声不冒充失败点、超额有读数、空摘要回空串", () => {
  it("只有收尾噪声时回空摘要（`重档静态判据 红` 那行是汇总噪声，不是失败点）", () => {
    const digest = extractFailureDigest(
      "##[error]Process completed with exit code 1.\n" +
        "##[error]重档静态判据 红（退出码 1）：[重档] 合计：红 1、没判 0、判过 76（共 77 条）",
    );
    expect(digest.items).toHaveLength(0);
    expect(renderCommentDigest(digest)).toBe("");
    expect(renderFailureDigestLines(digest)).toEqual([]);
  });

  /* ④ 判据级失败点：现场（GA 那一跑）整格红只有 `[skip]` 那一行、没有编译器诊断
   * ⇒ 旧抽取面回 0 条，`--brief` 与评论同时读成「没有失败点」。 */
  it("`[skip] <判据>（这一条没判：…）` 与 `[红] <判据>（退出码 1）` 都进失败点", () => {
    const digest = extractFailureDigest(
      [
        "2026-12-22T10:44:08.6580009Z [skip] 格式化提交与行为改动分离（这一条没判：没有 CNB_COMMIT ⇒ 没有可用的判决面）",
        "2026-12-22T10:30:18.5322070Z [红] 已清零 oxlint 规则集（暂存面快检）（退出码 1 · 81 行输出 · 12202ms）",
      ].join("\n"),
    );
    expect(digest.items).toHaveLength(2);
    const text = renderFailureDigestLines(digest).join("\n");
    expect(text).toContain("判据没判：格式化提交与行为改动分离");
    expect(text).toContain("没有 CNB_COMMIT ⇒ 没有可用的判决面");
    expect(text).toContain("判据红：已清零 oxlint 规则集（暂存面快检）");
    /* 有失败点时那块摘要不再回空串：这就是评论里「红在哪」那一块。 */
    expect(renderCommentDigest(digest)).toContain("失败点 2 条");
  });

  it("超过上限时保留前 N 条并给「另有 M 条」", () => {
    const lines = Array.from(
      { length: DIGEST_MAX_ITEMS + 3 },
      (_, i) => `##[error]src/a.mjs(${String(i + 1)},1): error TS18048: msg ${String(i)}`,
    );
    const digest = extractFailureDigest(lines.join("\n"));
    expect(digest.items).toHaveLength(DIGEST_MAX_ITEMS);
    expect(digest.total).toBe(DIGEST_MAX_ITEMS + 3);
    expect(renderFailureDigestLines(digest).at(-1)).toContain("另有 3 条");
  });
});
