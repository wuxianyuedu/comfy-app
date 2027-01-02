/**
 * `scripts/gates/selection-tone-uses.cjs` 的自测（ISSUE #5405 第三轮 / #5454）。
 *
 * 这份判据治的是**选中态拿品牌色当底**：`aria-checked:bg-primary-soft`（三档 chip 形状）、
 * `data-active:bg-primary/15`（导航项）这一族写法，深色档上就是用户贴的那块「看不清的紫」。
 * 上一轮的 `brand-soft-surface-uses` 判的是「结构性表面拿品牌浅底当面」，两者不是同一条：
 * 一字之差（`bg-primary-soft` 有没有带选中态前缀）落的是两个不同的面。
 *
 * 断言分三组：
 *
 *   ① 判决面：选中态前缀 + 品牌底 ⇒ 红；未登记文件里的 `bg-primary/N` ⇒ 红。
 *   ② 排除面：`text-` / `border-` / `ring-` 前缀、`/50` 以上的实心档、注释、用例 —— 都不红。
 *   ③ 跳过面：`--staged` 未触及 `src` 时跳过并打印理由；触及则照常判。
 *
 * 规范：docs/standards/03-样式与-tailwind.md §3.6.6。
 */
import { defineGateRepo } from "./helpers/gate-repo";

const { test, expect } = defineGateRepo({
  script: "gates/selection-tone-uses.cjs",
  workdir: "selection-tone-gate",
  copy: [
    { from: "scripts/gates/gate-scan-read.cjs", to: "scripts/gates/gate-scan-read.cjs" },
    /* 剥注释是唯一实现（§12.18），夹具少带它就是 `Cannot find module`。 */
    { from: "tests/helpers/strip-comments.ts", to: "tests/helpers/strip-comments.ts" },
  ],
  setup: (repo) => {
    repo.git("init", "-q");
    repo.git("config", "user.email", "t@local");
    repo.git("config", "user.name", "t");
    repo.git("config", "commit.gpgsign", "false");
  },
});

/** 修复前的那一形：单选 chip 的选中档整块铺品牌浅底。 */
const CHIP_WITH_SOFT_SELECTED = [
  "export const A = () => (",
  '  <button aria-checked="true" className="aria-checked:bg-primary-soft aria-checked:text-primary-strong" />',
  ");",
  "",
].join("\n");

test("选中态用品牌浅底当底 ⇒ 红（#5454 修复前的那一形）", ({ repo }) => {
  repo.write("src/components/studio/Probe.tsx", CHIP_WITH_SOFT_SELECTED);
  const { code, output } = repo.run();
  expect(code, output).toBe(1);
  expect(output).toContain("选中态用品牌色当底");
  expect(output).toContain("aria-checked:bg-primary-soft");
});

test("选中态用品牌原色 + alpha 当底 ⇒ 红（深色档那块近黑紫）", ({ repo }) => {
  repo.write(
    "src/components/studio/Probe.tsx",
    'export const A = () => <button className="data-active:bg-primary/15" />;\n',
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(1);
  expect(output).toContain("data-active:bg-primary/15");
});

test("`aria-pressed:` / `aria-selected:` / `data-pressed:` 同判（同一件事的四种前缀）", ({
  repo,
}) => {
  repo.write(
    "src/components/studio/Probe.tsx",
    [
      'export const A = () => <button className="aria-pressed:bg-primary/20" />;',
      'export const B = () => <li className="aria-selected:bg-primary-soft" />;',
      'export const C = () => <span className="data-pressed:bg-primary/15" />;',
      "",
    ].join("\n"),
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(1);
  expect(output).toContain("aria-pressed:bg-primary/20");
  expect(output).toContain("aria-selected:bg-primary-soft");
  expect(output).toContain("data-pressed:bg-primary/15");
});

test("框与调底走的是另一颗 token ⇒ 绿（`u-selection` 那一条出口）", ({ repo }) => {
  repo.write(
    "src/components/studio/Probe.tsx",
    [
      "export const A = () => (",
      '  <button aria-current="step" className="u-selection bg-surface data-active:bg-transparent" />',
      ");",
      "",
    ].join("\n"),
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(0);
  expect(output).toContain("选中态没有用品牌色当底");
});

test("未登记文件里的 `bg-primary/N` ⇒ 红，出路点名登记在哪", ({ repo }) => {
  repo.write(
    "src/components/studio/Probe.tsx",
    'export const A = () => <div className="bg-primary/10 text-primary-strong rounded-md" />;\n',
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(1);
  expect(output).toContain("未登记的品牌调底");
  expect(output).toContain("TONE_ALLOW");
});

test("登记过的存量文件 ⇒ 绿（棘轮确实在承重）", ({ repo }) => {
  repo.write(
    "src/components/ui/button.tsx",
    'export const A = () => <span className="bg-primary-500/15" />;\n',
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(0);
});

test("描边 / 字色 / 实心档都不在这条判据的面里（另一回事，别误伤）", ({ repo }) => {
  repo.write(
    "src/components/studio/Probe.tsx",
    [
      'export const A = () => <div className="text-primary border-primary/40 ring-primary/30" />;',
      'export const B = () => <div className="bg-primary hover:bg-primary-600" />;',
      'export const C = () => <div className="bg-primary/60" />;',
      "",
    ].join("\n"),
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(0);
});

test("注释里的类名不算命中（判据自己的文件头就写着这些串）", ({ repo }) => {
  repo.write(
    "src/components/studio/Probe.tsx",
    [
      "/* 这里曾经是 aria-checked:bg-primary-soft，改成 u-selection-tone 了。 */",
      "// 也别写成 data-active:bg-primary/15",
      'export const A = () => <div className="bg-surface" />;',
      "",
    ].join("\n"),
  );
  const { code, output } = repo.run();
  expect(code, output).toBe(0);
});

test("用例与 stories 不在扫描面里（它们断言的正是这些类名）", ({ repo }) => {
  repo.write("src/components/studio/Probe.test.tsx", CHIP_WITH_SOFT_SELECTED);
  repo.write("src/components/studio/Probe.stories.tsx", CHIP_WITH_SOFT_SELECTED);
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
  repo.write("src/components/studio/Probe.tsx", CHIP_WITH_SOFT_SELECTED);
  repo.git("add", "src/components/studio/Probe.tsx");
  const { code, output } = repo.run(["--staged"]);
  expect(code, output).toBe(1);
  expect(output).toContain("选中态用品牌色当底");
});

test("--report：只出清单不判失败（盘点档）", ({ repo }) => {
  repo.write("src/components/studio/Probe.tsx", CHIP_WITH_SOFT_SELECTED);
  const { code, output } = repo.run(["--report"]);
  expect(code, output).toBe(0);
  expect(output).toContain("aria-checked:bg-primary-soft");
});
