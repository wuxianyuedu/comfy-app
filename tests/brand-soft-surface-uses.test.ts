/**
 * `scripts/gates/brand-soft-surface-uses.cjs` 的自测（ISSUE #5433）。
 *
 * 这份判据治的是「判据分层缺一层」：`tests/surface-neutrality.test.ts` 判**token 值**染没染回
 * 蓝紫，#5405 那一轮它全绿，而用户照样看见整片紫的卡片 —— 漏网的是**用法**
 * （`bg-primary-soft/30` 把品牌浅底当整块卡片底）。所以这里的断言分三组：
 *
 *   ① 判决面：调淡的品牌浅底任何文件都红；顶格只许出现在登记过的记号文件里；
 *      `text-primary-soft`（深底上的浅字）与 `border-primary-soft`（随 box 走）**不**在这条判据里。
 *   ② 排除面：用例 / stories 与**注释**里的类名不算命中 —— 注释里正在讨论被禁写法
 *      是常态（判据自己的文件头就是），拿原文匹配等于自打自。
 *   ③ 跳过面：`--staged` 未触及 `src` 时跳过并打印理由。只看退出码挡不住「永远跳过」，
 *      所以断言的是「跳过了」与「没跳过却判干净」两种输出**可分**（ISSUE #1747 那一族）。
 *
 * 规范：docs/standards/03-样式与-tailwind.md §3.6.5。
 */
import { defineGateRepo } from "./helpers/gate-repo";

const { test, expect } = defineGateRepo({
  script: "gates/brand-soft-surface-uses.cjs",
  workdir: "brand-soft-gate",
  /* 判据复用门禁扫描面的共用读取（`walkForScan` / `readForScan` / `--staged` 短路器）。
   * 漏带这份的表现是脚本 exit 2，读起来像「判据自己坏了」。判决出口 `ci-log.mjs` 由
   * `copy` 之外的 require 路径解析，同 gates/ 目录下即可，不必显式拷。 */
  copy: [
    { from: "scripts/gates/gate-scan-read.cjs", to: "scripts/gates/gate-scan-read.cjs" },
    /* 剥注释是**唯一实现**（§12.18）：判据走类型剥离 import 这份 `.ts`，沙箱里没有它
     * 就是 `Cannot find module` —— 看起来像判据坏了，实际是夹具少带一个文件。 */
    { from: "tests/helpers/strip-comments.ts", to: "tests/helpers/strip-comments.ts" },
  ],
  /* `--staged` 那两档的被测输入是**暂存区本身**，工作区必须是真 git 仓库。 */
  setup: (repo) => {
    repo.git("init", "-q");
    repo.git("config", "user.email", "t@local");
    repo.git("config", "user.name", "t");
    repo.git("config", "commit.gpgsign", "false");
  },
});

/** 一个把类名挂在整块卡片上的组件（#5426 修复前的那一形）。 */
const CARD_WITH_SOFT_ALPHA = [
  "export function Panel() {",
  '  return <section className="border-primary-soft bg-primary-soft/30 rounded-xl border p-4" />;',
  "}",
  "",
].join("\n");

test("调淡的品牌浅底 ⇒ 红（#5426 修复前的那一形）", ({ repo }) => {
  repo.write("src/components/workshop/Probe.tsx", CARD_WITH_SOFT_ALPHA);
  const { code, output } = repo.run();
  expect(code, output).toBe(1);
  expect(output).toContain("调淡的品牌浅底");
  expect(output).toContain("src/components/workshop/Probe.tsx:2");
  expect(output).toContain("bg-primary-soft/30");
});

test("调淡的 accent-soft 同样红（第二品牌色不是例外）", ({ repo }) => {
  repo.write(
    "src/components/studio/Probe.tsx",
    'export const A = () => <div className="bg-accent-soft/40 p-3" />;\n',
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(1);
  expect(output).toContain("bg-accent-soft/40");
});

test("面走中性表面 token ⇒ 绿（对照：同位置换成 bg-surface 就不红）", ({ repo }) => {
  repo.write(
    "src/components/workshop/Probe.tsx",
    'export const A = () => <section className="border-border bg-surface rounded-xl border p-4" />;\n',
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(0);
  expect(output).toContain("没有当「面」用");
});

test("未登记的顶格品牌浅底 ⇒ 红，且出路点名登记在哪", ({ repo }) => {
  repo.write(
    "src/components/studio/Probe.tsx",
    'export const A = () => <span className="bg-primary-soft text-primary-strong rounded-full" />;\n',
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(1);
  expect(output).toContain("未登记的品牌浅底记号");
  expect(output).toContain("MARK_FILES");
});

test("登记过的记号文件里顶格用 ⇒ 绿（白名单确实在承重）", ({ repo }) => {
  repo.write(
    "src/components/workshop/IndexDot.tsx",
    'export const A = () => <span className="bg-primary-soft text-primary" />;\n',
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(0);
});

test("`text-primary-soft` / `border-primary-soft` 不在这条判据的面里（另一回事，别误伤）", ({
  repo,
}) => {
  /* 前者是「深底上的浅字」（§3.6.2 那两颗 token 的区分），后者随 box 走、不是面。
   * 判据只认**当底**的那一对 —— 把它们一起收进来会让每次写描边都要登记。 */
  repo.write(
    "src/components/studio/Probe.tsx",
    'export const A = () => <div className="border-primary-soft text-primary-soft rounded-md" />;\n',
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(0);
});

test("注释里的类名不算命中（判据自己的文件头就写着这些串）", ({ repo }) => {
  repo.write(
    "src/components/studio/Probe.tsx",
    [
      "/* 这里曾经是 bg-primary-soft/30，改成 bg-surface 了。 */",
      "// 也别写成 bg-primary-soft/20",
      'export const A = () => <div className="bg-surface" />;',
      "",
    ].join("\n"),
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(0);
});

test("用例与 stories 不在扫描面里（它们断言的正是这些类名）", ({ repo }) => {
  repo.write("src/components/studio/Probe.test.tsx", CARD_WITH_SOFT_ALPHA);
  repo.write("src/components/studio/Probe.stories.tsx", CARD_WITH_SOFT_ALPHA);
  const { code, output } = repo.run();
  expect(code, output).toBe(0);
});

test("--staged：暂存区不碰 src ⇒ 跳过，且输出写明「跳过」", ({ repo }) => {
  repo.write("docs/note.md", "# 与主题无关\n");
  repo.git("add", "docs/note.md");
  const { code, output } = repo.run(["--staged"]);
  expect(code, output).toBe(0);
  expect(output).toContain("跳过");
});

test("--staged：暂存区碰了 src ⇒ 照常判（判到违规就红）", ({ repo }) => {
  repo.write("src/components/studio/Probe.tsx", CARD_WITH_SOFT_ALPHA);
  repo.git("add", "src/components/studio/Probe.tsx");
  const { code, output } = repo.run(["--staged"]);
  expect(code, output).toBe(1);
  expect(output).toContain("调淡的品牌浅底");
});

test("--report：只出清单不判失败（盘点档）", ({ repo }) => {
  repo.write("src/components/studio/Probe.tsx", CARD_WITH_SOFT_ALPHA);
  const { code, output } = repo.run(["--report"]);
  expect(code, output).toBe(0);
  expect(output).toContain("bg-primary-soft/30");
});
