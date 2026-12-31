/**
 * `scripts/ship/ship-ga-logs-digest.mjs` 的判据（轻量失败点直取）。
 *
 * 钉住四件事：
 *   ① 能只凭 GA 正文列清「文件(行,列) → 错误行」，不靠完整日志；
 *   ② 收尾噪声（exit code / 判据汇总红 / vitest 点阵）不混进失败点；
 *   ③ 同一处失败只列一次、超上限给「另有 N 条」；抓不到已知形状时回空；
 *   ④ 判据级失败（`[红] <判据>（…）` / `[skip] <判据>（这一条没判：…）`）也是失败点 ——
 *      整格红的日志里可能一条编译器诊断都没有，只收文件行号会让摘要空着；
 *   ⑤ vitest 的 `FAIL   node  <文件> > …` 带环境标签、紧随的 `AssertionError: …` 原因行
 *      与 `❯ <文件>:<行>:<列>` 堆栈首帧合并成一条失败点，点出具体文件、行号与失败原因；
 *   ⑥ 带代码位置的 GA `##[warning]` 注解也是失败点（`oxlint --deny-warnings` 让整格退 1
 *      时唯一的失败行就是它），不带位置的基础设施警告不在此列；
 *   ⑦ `R\d+ <规则说明>` 判据证据行（如 `R5 超限文件(src/… → 912 行,阈值 900)`）也是失败点 ——
 *      文件结构硬规则(R1-R12，R5 硬闸) 的违规明细没有 `TSxxxx` / `· ` 前缀，只认前几形会
 *      让「判据红」底下看不到是哪个文件、违反了哪条；
 *   ⑧ `H1/H2 <说明> → <文件>（<证据>）` UI/逻辑分离硬闸证据行与
 *      `· <文件>:<行> → "<说明符>"` 断链 import 证据行也是失败点，且同类证据按 code 限流
 *      （不然 45 条 H1 会挤满上限，把断链与测试失败挤掉）；
 *   ⑨ `  <文件>:<行>:<列>  <规则码>  <消息>` 判据诊断行（已清零 oxlint 规则集回潮）
 *      与 `##[error]<格名> 红（退出码 N）：<原因>` 阶段级红行也是失败点 —— 否则评论只剩
 *      「判据红：…（退出码 1 · 82 行输出）」，看不到是哪个文件哪条规则回了潮。
 */
import { describe, expect, it } from "vitest";

import {
  DIGEST_MAX_ITEMS,
  extractFailureDigest,
  isFailureEvidenceLine,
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

/** ANSI 转义前缀（控制字符按码位构造，不写字面量）。 */
const ESC = String.fromCharCode(27);

/** vitest 真实失败块：环境标签 + 彩色 FAIL 行 + 断言原因 + diff + 堆栈首帧 + 收尾汇总。 */
const VITEST_LOG = [
  `2026-12-23T04:56:51.6841813Z ${ESC}[41m${ESC}[1m FAIL ${ESC}[22m${ESC}[49m ${ESC}[30m${ESC}[43m node ${ESC}[49m${ESC}[39m tests/trpc-surface-executors.test.ts${ESC}[2m > ${ESC}[22mtRPC 挂载面：每条 procedure 都要有执行者${ESC}[2m > ${ESC}[22m每条 procedure 都被某份测试调用过`,
  `2026-12-23T04:56:51.6842451Z ${ESC}[31m${ESC}[1mAssertionError${ESC}[22m: expected [ 'workshop.addToAssetLibrary', …(10) ] to deeply equal []${ESC}[39m`,
  "2026-12-23T04:56:51.6843103Z - []",
  "2026-12-23T04:56:51.6849538Z  ❯ tests/trpc-surface-executors.test.ts:200:23",
  `2026-12-23T04:56:51.6852207Z ${ESC}[31m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯${ESC}[39m`,
  "2026-12-23T04:56:51.6860511Z [affected-launch] vitest 失败：退出码 1",
  "2026-12-23T04:56:51.6917183Z [ci-affected] 收尾复述：并发 --maxWorkers=2（4 核，os）· 子进程原值退出码 1· 分文件读数 2 份",
  "2026-12-23T04:56:51.6998524Z ##[error]固定结构用例 红（退出码 1）：[ci-affected] 收尾复述：并发 --maxWorkers=2（4 核，os）· 子进程原值退出码 1· 分文件读数 2 份",
  "2026-12-23T04:56:51.7031321Z ##[error]Process completed with exit code 1.",
].join("\n");

describe("⑤ vitest 失败块：跳过环境标签，合并文件 / 行号 / 用例 / 断言原因", () => {
  it("只有收尾汇总行时也能从 FAIL 行点出具体失败文件与原因", () => {
    const digest = extractFailureDigest(VITEST_LOG);
    /* 1 条测试失败（原因与堆栈首帧并入同一条）+ 1 条判据收尾红行。 */
    expect(digest.total).toBe(2);
    expect(digest.items).toHaveLength(2);
    expect(digest.items[0]).toMatchObject({
      file: "tests/trpc-surface-executors.test.ts",
      line: "200",
      col: "23",
      kind: "test",
    });
    const body = renderCommentDigest(digest);
    expect(body).toContain("tests/trpc-surface-executors.test.ts(200,23) →");
    expect(body).toContain("每条 procedure 都被某份测试调用过");
    expect(body).toContain(
      "AssertionError: expected [ 'workshop.addToAssetLibrary', …(10) ] to deeply equal []",
    );
    expect(body).not.toContain("Process completed with exit code");
    expect(body).not.toContain("- []");
    expect(body).not.toContain("⎯");
  });

  it("连续两个失败块各自绑定自己的断言原因与堆栈行，不串台", () => {
    const log = [
      "FAIL   node  tests/a.test.ts > 第一条",
      "AssertionError: 第一条的原因",
      "  ❯ tests/a.test.ts:11:5",
      "⎯⎯⎯⎯⎯[1/2]⎯",
      "FAIL   jsdom  tests/b.test.tsx > 第二条",
      "TypeError: 第二条的原因",
      "  ❯ SomeClass.run src/lib/b.ts:22:9",
      "⎯⎯⎯⎯⎯[2/2]⎯",
    ].join("\n");
    const lines = renderFailureDigestLines(extractFailureDigest(log));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("tests/a.test.ts(11,5) → 第一条 → AssertionError: 第一条的原因");
    expect(lines[1]).toContain("src/lib/b.ts(22,9) → 第二条 → TypeError: 第二条的原因");
  });

  it("vitest 点阵进度里夹的 WARN 时间戳不是失败点", () => {
    const log = [
      "······[05:20:32.250] WARN: 代码成片渲染失败",
      "····x···[05:20:41.352] WARN: COMBO 候选富化失败",
      "FAIL   node  tests/demo.test.ts > 真正的失败",
      "AssertionError: expected 1 to be 2",
      "  ❯ tests/demo.test.ts:42:9",
    ].join("\n");
    const lines = renderFailureDigestLines(extractFailureDigest(log));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(
      "tests/demo.test.ts(42,9) → 真正的失败 → AssertionError: expected 1 to be 2",
    );
    expect(lines.join("\n")).not.toContain("WARN:");
  });
});

describe("⑥ GA 的 `##[warning]` 注解：带代码位置的那一行是失败点", () => {
  /* 现场（一次 PR 的 GA 判红）：`typecheck-db-format` 整份日志唯一的失败行是
   * `##[warning]src/lib/workshop/prompt-builder.ts:146:16: This loops over ...`，
   * `oxlint --deny-warnings` 让它退 1；旧抽取面只认 `##[error]` 与 `error <码>:`，
   * 于是摘要回 0 条、评论读成「0 条可识别的失败行」。 */
  const TYPE_LINT_LOG = [
    "2026-12-23T16:15:43.3045958Z $ oxlint --type-aware --deny-warnings --config oxlint.parity.config.mjs src tests",
    "2026-12-23T16:16:16.4411332Z ##[warning]src/lib/workshop/prompt-builder.ts:146:16: This loops over your list twice because .filter().map() makes two passes, so do it in one pass with .reduce() or a for...of loop",
    "2026-12-23T16:16:16.4419191Z Found 1 warning and 0 errors.",
    "2026-12-23T16:16:16.5545038Z [ELIFECYCLE] Command failed with exit code 1.",
    "2026-12-23T16:16:16.5575780Z ##[error]Process completed with exit code 1.",
  ].join("\n");

  it("带文件:行:列 的 ##[warning] 进失败点，点出文件与行号", () => {
    const digest = extractFailureDigest(TYPE_LINT_LOG);
    expect(digest.total).toBe(1);
    expect(digest.items[0]).toMatchObject({
      col: "16",
      file: "src/lib/workshop/prompt-builder.ts",
      kind: "warning",
      line: "146",
    });
    const body = renderCommentDigest(digest);
    expect(body).toContain("**红在哪**");
    expect(body).toContain("src/lib/workshop/prompt-builder.ts(146,16) → warning:");
    expect(body).toContain("loops over your list twice");
    expect(body).not.toContain("Process completed with exit code");
  });

  it("不带代码位置的 ##[warning]（runner / 缓存那类）不冒充失败点", () => {
    const digest = extractFailureDigest(
      [
        "##[warning]Node 20 actions are deprecated.",
        "##[warning]Cache restore failed: unexpected EOF",
        "##[error]Process completed with exit code 1.",
      ].join("\n"),
    );
    expect(digest.items).toHaveLength(0);
    expect(renderCommentDigest(digest)).toBe("");
  });

  it("同一行重复报的 ##[warning] 只留一条", () => {
    const digest = extractFailureDigest(`${TYPE_LINT_LOG}\n${TYPE_LINT_LOG}`);
    expect(digest.total).toBe(2);
    expect(digest.items).toHaveLength(1);
  });
});

describe("⑦ R 编号判据证据行：文件结构硬规则点名违规文件与条款", () => {
  /* 判据红「文件结构硬规则(R1-R12，R5 硬闸)」底下是
   * `    R5 超限文件(src/… → 912 行,阈值 900)` 这类缩进证据行，旧抽取面不认它，
   * 评论只剩两条「判据红：文件结构硬规则…」，读者看不出是哪个文件违反了哪条。 */
  const STRUCTURE_LOG = [
    "== run 51745995885 / job「文件结构硬规则(R1-R12，R5 硬闸)」（failure）==",
    "[红] 文件结构硬规则(R1-R12，R5 硬闸)（退出码 1 · 8 行输出 · 681ms）",
    "    [红] 文件结构硬规则 · R1-R12（命中 1 条）",
    "    R5 超限文件(src/lib/core/repository.part2.test.ts → 912 行,阈值 900)。拆分(规范 §12.6 R5)",
    "    R2 模块文件须 kebab-case:src/lib/core/FooBar.ts",
    "    R10 注释禁止历史流水(日期 / 编号 / 批次号归 git):src/foo.ts:12 → 2026-01-01",
  ].join("\n");

  it("R5 / R2 / R10 证据行进失败点，带规则号与文件路径", () => {
    const digest = extractFailureDigest(STRUCTURE_LOG);
    const body = renderCommentDigest(digest);
    expect(body).toContain("**红在哪**");
    expect(body).toContain("判据红：文件结构硬规则(R1-R12，R5 硬闸)");
    expect(body).toContain("R5 超限文件(src/lib/core/repository.part2.test.ts → 912 行,阈值 900)");
    expect(body).toContain("R2 模块文件须 kebab-case:src/lib/core/FooBar.ts");
    expect(body).toContain("R10 注释禁止历史流水");
    expect(digest.items.some((x) => x.kind === "gate-evidence" && x.code === "R5")).toBe(true);
  });

  it("判据红行与证据行分列，不被去重吞掉", () => {
    const digest = extractFailureDigest(STRUCTURE_LOG);
    expect(digest.total).toBe(4);
    expect(digest.items.filter((x) => x.kind === "gate-red").length).toBeGreaterThanOrEqual(1);
    expect(digest.items.filter((x) => x.kind === "gate-evidence").length).toBeGreaterThanOrEqual(3);
  });
});

describe("⑧ H1/H2 与断链 import 证据行：破解「违规 0 处」与「退出码 1」的空标题", () => {
  /* 现场：UI/逻辑分离 detail 报「违规 0 处 · 0 个文件」（H1 硬闸不计入 ratchet），
   * 断链 import(硬闸) 只报「退出码 1 · 4 行输出」。判据红标题下真正点名文件的是
   * `H1 ... → <file>（<specs>）` 与 `· <file>:<行> → "<spec>"` 两类证据行。 */
  const HARD_LOG = [
    "== run 51615550740 / job「static-gates」（failure）==",
    "[红] UI/逻辑分离（违规 0 处 · 0 个文件）",
    "      → 判据是硬闸（无基线、无 --update）：存量已清零，新增即阻断。",
    "    H1 逻辑模块反引 .tsx → src/components/agent-run/hooks/use-shot-review.ts（~/components/studio/panels/ToastProvider.tsx）",
    "    H2 src/lib 内禁止 React → src/lib/foo.ts（改用 components/<feature>/hooks/）",
    "[红] 断链 import(硬闸)（退出码 1 · 4 行输出 · 320ms）",
    '  · src/components/workshop/ScriptRevisionPanel.tsx:9 → "~/components/studio/ToastProvider"',
  ].join("\n");

  it("H1 / H2 与断链证据行进失败点，点名源文件与说明符", () => {
    const digest = extractFailureDigest(HARD_LOG);
    const body = renderCommentDigest(digest);
    expect(body).toContain("判据红：UI/逻辑分离（违规 0 处 · 0 个文件）");
    expect(body).toContain(
      "H1 逻辑模块反引 .tsx → src/components/agent-run/hooks/use-shot-review.ts（~/components/studio/panels/ToastProvider.tsx）",
    );
    expect(body).toContain("H2 src/lib 内禁止 React → src/lib/foo.ts");
    expect(body).toContain("判据红：断链 import(硬闸)（退出码 1 · 4 行输出 · 320ms）");
    expect(body).toContain(
      'src/components/workshop/ScriptRevisionPanel.tsx:9 → "~/components/studio/ToastProvider"（断链 import）',
    );
    /* hint 行「→ 判据是硬闸…」不是证据，不进摘要。 */
    expect(body).not.toContain("判据是硬闸");
  });

  it("同类证据按 code 限流：45 条 H1 只列 3 条，断链与其它判据不被挤掉", () => {
    const h1s = Array.from(
      { length: 45 },
      (_, i) =>
        `    H1 逻辑模块反引 .tsx → src/components/hooks/use-${String(i)}.ts（~/panels/ToastProvider.tsx）`,
    );
    const digest = extractFailureDigest(
      [
        "[红] UI/逻辑分离（违规 0 处 · 0 个文件）",
        ...h1s,
        "[红] 断链 import(硬闸)（退出码 1 · 4 行输出 · 320ms）",
        '  · src/foo.ts:9 → "~/missing"',
        "##[error]src/bar.ts(3,1): error TS2307: Cannot find module 'x'.",
      ].join("\n"),
    );
    expect(digest.items.filter((x) => x.kind === "gate-evidence" && x.code === "H1")).toHaveLength(
      3,
    );
    const body = renderFailureDigestLines(digest).join("\n");
    expect(body).toContain("src/components/hooks/use-0.ts");
    expect(body).toContain('src/foo.ts:9 → "~/missing"（断链 import）');
    expect(body).toContain("error TS2307");
    expect(body).toContain("另有");
    /* total 仍是去重前的真实命中数，折叠的 42 条体现在「另有 N 条」里。 */
    expect(digest.total).toBe(45 + 1 + 1 + 1 + 1);
  });
});

describe("⑨ 判据诊断行与阶段级红行：破解「82 行输出」与「分文件读数 3 份」的空标题", () => {
  /* 现场：PR 判红评论里两条「判据红：已清零 oxlint 规则集（… · 82 行输出 · …）」
   * 底下没有证据行。判据自己的红输出是 76 行「<规则>: 报错 0 / 豁免 …」读数 +
   * 逐条 `  <文件>:<行>:<列>  <规则码>  <消息>` 命中文，旧抽取面两条都不认。 */
  const ZERO_RULES_LOG = [
    "[红] 已清零 oxlint 规则集（暂存面快检）（退出码 1 · 82 行输出 · 12193ms）",
    "[zero-rules] 每条已清规则：报错数 / 豁免数（行内禁用 + 文件级关闭）：",
    "  unicorn/filename-case: 报错 0 / 豁免 0 条（行内 0 + 文件级 0 对） —— 已清",
    "  no-console: 报错 0 / 豁免 2554 条（行内 31 + 文件级 2523 对） —— 未清：豁免 2554 条",
    "已清零 oxlint 规则集回潮：2 处命中（清单 76 条，溯源见 scripts/gates/check-oxlint-zero-rules.mjs 的 ZERO_RULES）：",
    "  scripts/gates/run-ast-gates.cjs:224:7  typescript/no-unsafe-assertion  Unsafe assertion from `any` detected.",
    "  src/foo.ts:3:11  typescript(array-type)  Array type using 'string[]' is forbidden. Use 'Array<string>' instead.",
    "修法：按该规则清零批的既有形态改写（读数与形态见对应 changelog 碎片），不是抬基线、不是加禁用。当前未清：豁免 9350 条。",
    "[红] 已清零 oxlint 规则集（41 条全仓 0 命中）（退出码 1 · 82 行输出 · 11139ms）",
  ].join("\n");

  it("oxlint 零规则回潮命中文进失败点，点出文件、行列与规则码", () => {
    const digest = extractFailureDigest(ZERO_RULES_LOG);
    const body = renderCommentDigest(digest);
    expect(body).toContain("判据红：已清零 oxlint 规则集（暂存面快检）");
    expect(body).toContain(
      "scripts/gates/run-ast-gates.cjs(224,7) → typescript/no-unsafe-assertion Unsafe assertion from `any` detected.",
    );
    expect(body).toContain(
      "src/foo.ts(3,11) → typescript(array-type) Array type using 'string[]' is forbidden.",
    );
    expect(digest.items.filter((x) => x.kind === "gate-red")).toHaveLength(2);
    /* 76 行按规则的读数汇总与修法句子不是失败点。 */
    expect(body).not.toContain("每条已清规则：报错数");
    expect(body).not.toContain("豁免 2554 条");
    expect(body).not.toContain("修法：按该规则清零批");
  });

  it("阶段级 `##[error]<格名> 红（退出码 N）：<原因>` 标成判据红，并与后续用例失败并列", () => {
    const log = [
      "##[error]固定结构用例 红（退出码 1）：[ci-affected] 收尾复述：并发 --maxWorkers=2（4 核，os）· 子进程原值退出码 1· 分文件读数 3 份",
      "FAIL   node  tests/foo.test.ts > 某条用例",
      "AssertionError: expected 1 to be 2",
      "  ❯ tests/foo.test.ts:42:9",
    ].join("\n");
    const digest = extractFailureDigest(log);
    const lines = renderFailureDigestLines(digest);
    expect(digest.redGates).toContain("固定结构用例");
    expect(lines[0]).toContain("判据红：固定结构用例（退出码 1）");
    expect(lines[0]).toContain("[ci-affected] 收尾复述");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(
      "tests/foo.test.ts(42,9) → 某条用例 → AssertionError: expected 1 to be 2",
    );
  });

  it("通用带文件行号的判据证据行（如视图热点明细）也进失败点", () => {
    const digest = extractFailureDigest(
      [
        "[红] 视图热点增量判据（退出码 1 · 12 行输出 · 300ms）",
        "  - src/components/studio/queue/QueueRowParts.tsx:296  QueueRowLineBase() 273 行（上限 200）",
      ].join("\n"),
    );
    const body = renderCommentDigest(digest);
    expect(body).toContain(
      "src/components/studio/queue/QueueRowParts.tsx(296) → QueueRowLineBase() 273 行（上限 200）",
    );
  });
});

describe("⑩ 其他判据证据形状：P/Z/✗/计数/裸路径/[没跑起来]/非 TS 后缀（统一识别面）", () => {
  it("P/Z 规则号证据行进失败点", () => {
    const digest = extractFailureDigest(
      [
        "[红] UI 原语护栏（退出码 1 · 6 行输出 · 200ms）",
        "    P1 原生 <button> → src/components/foo.tsx（3 处）",
        "    Z2 DialogContent 缺 z-index → src/components/bar.tsx（1 处）",
      ].join("\n"),
    );
    const body = renderCommentDigest(digest);
    expect(body).toContain("P1 原生 <button> → src/components/foo.tsx（3 处）");
    expect(body).toContain("Z2 DialogContent 缺 z-index → src/components/bar.tsx（1 处）");
    expect(digest.items.some((x) => x.code === "P1")).toBe(true);
    expect(digest.items.some((x) => x.code === "Z2")).toBe(true);
  });

  it("✗ 前缀 / [标签] / commit 前缀的文件行号证据行进失败点（含 .ps1/.md/.yml）", () => {
    const digest = extractFailureDigest(
      [
        "  ✗ src/lib/foo.ts:12（规则 no-x）bad thing",
        "  · [P2] src/components/a.tsx:88 — 文字截断",
        "  · abc1234 scripts/tools/run.ps1:9 token leak",
        "[issue-refs] docs/guide.md:3 — 出现了 tracker 引用某号",
      ].join("\n"),
    );
    const body = renderCommentDigest(digest);
    expect(body).toContain("src/lib/foo.ts(12) → （规则 no-x）bad thing");
    expect(body).toContain("src/components/a.tsx(88) → — 文字截断");
    expect(body).toContain("scripts/tools/run.ps1(9) → token leak");
    expect(body).toContain("docs/guide.md(3) → — 出现了 tracker 引用某号");
  });

  it("文件计数与裸文件路径证据行进失败点", () => {
    const digest = extractFailureDigest(
      [
        "  · src/components/studio/a.tsx（3 处）",
        "  · 2 处  src/components/studio/b.tsx",
        "    src/lib/core/repo.ts",
        "    ⇄ src/lib/core/repo-copy.ts",
      ].join("\n"),
    );
    const body = renderCommentDigest(digest);
    expect(body).toContain("src/components/studio/a.tsx → 3 处");
    expect(body).toContain("src/components/studio/b.tsx → 2 处");
    expect(body).toContain("src/lib/core/repo.ts → 命中");
    expect(body).toContain("src/lib/core/repo-copy.ts → 命中");
  });

  /* 现场（一张 PR 的判红日志）：`--brief` 报「失败点 2 条」，其中一条是
   * `· [读数] tests/shell-gate.test.ts（基线 1307 行 > 推荐 500，本次 1305 行；建议收到 ≤ 1277 行）`
   * —— 那是 `check-file-structure.cjs` 的 R5 **棘轮读数**（改过但没改大的收缩建议，
   * 同格那一跑判绿），不是失败点。判决者用 `[读数]` 标记声明语义，摘要不再靠「本次/当前」措辞反推。 */
  it("R5 棘轮读数行（[读数] 标记）不是失败点，同族真红证据行照旧是", () => {
    const ratchet = [
      "[structure] ⚠️ R5 棘轮读数（改过的超限文件，只读数、不阻断；不得增长才拦）：1 个",
      "  · [读数] tests/shell-gate.test.ts（基线 1307 行 > 推荐 500，本次 1305 行；建议收到 ≤ 1277 行）",
    ];
    expect(isFailureEvidenceLine(ratchet[1] ?? "")).toBe(false);
    expect(extractFailureDigest(ratchet.join("\n")).total).toBe(0);
    expect(renderCommentDigest(extractFailureDigest(ratchet.join("\n")))).toBe("");
    /* 同族另一形（基础设施档的棘轮读数）也带同一标记，同样不是失败点。 */
    expect(
      isFailureEvidenceLine(
        "  · [读数] scripts/gates/big.mjs（基线 900 行 > 推荐 500，本次 890 行；建议收到 ≤ 870 行）",
      ),
    ).toBe(false);
    /* 判红那一档没有 [读数] 标记：那不是读数，收进失败点。 */
    expect(
      isFailureEvidenceLine(
        "  · scripts/gates/big.mjs（基线 900 行 > 推荐 500，当前 890 行；建议收到 ≤ 870 行）",
      ),
    ).toBe(true);
    /* 「· <文件>（N 处）」那一形一字不动，照旧是失败点。 */
    const red = extractFailureDigest("  · src/components/studio/a.tsx（3 处）");
    expect(red.total).toBe(1);
    expect(renderCommentDigest(red)).toContain("src/components/studio/a.tsx → 3 处");
  });

  it("[没跑起来] 标成没判（不是红证据、也不是噪声）", () => {
    const digest = extractFailureDigest("[没跑起来] cargo 不在 PATH");
    expect(digest.total).toBe(1);
    expect(digest.items[0]?.kind).toBe("gate-skip");
    expect(renderCommentDigest(digest)).toContain("判据没跑起来：cargo 不在 PATH");
  });

  it("isFailureEvidenceLine 与摘要同源：识别证据行、放过绿读数噪声", () => {
    expect(isFailureEvidenceLine("[红] 某判据（退出码 1 · 1 行输出 · 1ms）")).toBe(true);
    expect(
      isFailureEvidenceLine(
        "  scripts/gates/run-ast-gates.cjs:224:7  typescript/no-unsafe-assertion  bad",
      ),
    ).toBe(true);
    expect(isFailureEvidenceLine("  ✗ src/lib/foo.ts:12（规则 no-x）bad thing")).toBe(true);
    expect(isFailureEvidenceLine("[没跑起来] cargo 不在 PATH")).toBe(true);
    expect(isFailureEvidenceLine("[ok] 文件结构硬规则 · R1-R12（R1-R12 全过）")).toBe(false);
    expect(isFailureEvidenceLine("[theme-colors] 扫描 src/**：未豁免写死色值 0 处 / 0 文件")).toBe(
      false,
    );
  });
});
