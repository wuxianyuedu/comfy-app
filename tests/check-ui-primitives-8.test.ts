import { describe, expect, test } from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 8 部分", () => {
  test('SSE 帧前缀 startsWith("data:") 不算 P52（那是流式解析）', ({ repo }) => {
    repo.write(
      "src/lib/llm/thing.ts",
      [
        "export const frame = (line: string) => {",
        '  if (!line.startsWith("data:")) return null;',
        "  return line.slice(5).trim();",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 data-url 出口的落点不再被 P52 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      [
        'import { base64PayloadOf, toDataUrl } from "~/lib/media/data-url";',
        "export const inline = (bytes: Uint8Array, mime: string) =>",
        "  toDataUrl(bytes, mime);",
        "export const payload = (url: string) => base64PayloadOf(url);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  /* ── P53：键盘键判据（规范 §16.2.4.57）───────────────────────────── */

  test("手写 event.key 字面量比对直接阻断（规范 P53）", ({ repo }) => {
    repo.write(
      "src/components/studio/key.tsx",
      [
        "export function K({ run }: { run: () => void }) {",
        "  return (",
        '    <div role="tab" onKeyDown={(e) => { if (e.key === "Enter") repo.run(); }} />',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P53");
  });

  test("反向比对（!== 字面量）同样计入 P53（同一形态的两半）", ({ repo }) => {
    repo.write(
      "src/components/studio/key.tsx",
      [
        "export const isTab = (e: { key: string }) => {",
        '  if (e.key !== "Tab") return false;',
        "  return true;",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P53");
  });

  test("走 simpleKeyHandler 的落点不再被 P53 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/key.tsx",
      [
        'import { simpleKeyHandler } from "~/components/ui/simple-key-handler";',
        "export function K() {",
        '  return <div role="tab" {...simpleKeyHandler(["Space", "Enter"], () => {})} />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("走 ~/lib/keyboard 归一的落点不再被 P53 计（两个出口共用一个判据）", ({ repo }) => {
    repo.write(
      "src/components/studio/key.ts",
      [
        'import { KEY, isKeyIn } from "~/lib/keyboard";',
        "export const hit = (key: string) => isKeyIn(key, [KEY.Space, KEY.Enter]);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("入口自身与 use-enter-commit / use-hotkey 不被 P53 误伤（显式豁免）", ({ repo }) => {
    repo.write("src/lib/keyboard.ts", 'export const isEnter = (key: string) => key === "Enter";\n');
    repo.write(
      "src/components/ui/simple-key-handler.ts",
      'export const isEnter = (event: { key: string }) => event.key === "Enter";\n',
    );
    repo.write(
      "src/components/ui/use-enter-commit.ts",
      'export const isCommit = (event: { key: string }) => event.key === "Enter";\n',
    );
    repo.write(
      "src/components/ui/use-hotkey.ts",
      'export const isEsc = (event: { key: string }) => event.key === "Escape";\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P54：SGR 转义序列（规范 §16.2.4.58）─────────────────────────── */

  test("自写 SGR 转义序列直接阻断（规范 P54）", ({ repo }) => {
    repo.write(
      "src/lib/log/thing.ts",
      [
        String.raw`export const SGR_RE = /\x1b\[[0-9;:]*m/g;`,
        'export const strip = (t: string) => t.replace(SGR_RE, "");',
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P54");
  });

  test("u001b 转义写法（`\\u001b`）同样计入 P54（同一形态的两种字面量）", ({ repo }) => {
    repo.write("src/lib/log/thing.ts", 'export const RESET = "\\u001b[0m";\n');
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P54");
  });

  test("走 log-ansi 出口的落点不再被 P54 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/logs/thing.ts",
      [
        'import { hasSgr, stripSgr } from "~/lib/log/log-ansi";',
        "export const on = (t: string) => hasSgr(t);",
        "export const clean = (t: string) => stripSgr(t);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("出口自身（lib/log/log-ansi.ts）不被 P54 误伤（显式豁免）", ({ repo }) => {
    repo.write(
      "src/lib/log/log-ansi.ts",
      [
        String.raw`export const SGR_RE = /\x1b\[[0-9;:]*m/g;`,
        'export const strip = (t: string) => t.replace(SGR_RE, "");',
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test(String.raw`单独的 \x1b（光标移动等，不带 [Nm 形态）不算 P54（另一条账）`, ({ repo }) => {
    repo.write(
      "src/lib/log/thing.ts",
      [String.raw`export const moveCursor = (t: string) => t.replace(/\x1b\[/g, "");`].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P55：书写法换算（规范 §16.2.4.59）───────────────────────────── */

  test("自写驼峰 → kebab 换算直接阻断（规范 P55）", ({ repo }) => {
    repo.write(
      "src/lib/shell/thing.ts",
      [
        "export const kebab = (tone: string) =>",
        "  tone.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P55");
  });

  test("走 case-token 出口的落点不再被 P55 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/shell/thing.ts",
      [
        'import { toKebabCase } from "~/lib/case-token";',
        "export const kebab = (tone: string) => toKebabCase(tone);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("别的 [A-Z] 用法不算 P55（大写化 / 校验正则不是本条账）", ({ repo }) => {
    repo.write(
      "src/lib/shell/thing.ts",
      [
        "export const upper = (t: string) => t.toUpperCase();",
        "export const isUpper = (t: string) => /^[A-Z]+$/.test(t);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P56：路径展示（规范 §16.2.4.60）─────────────────────────────── */

  test("服务端手工相对化路径直接阻断（规范 P56）", ({ repo }) => {
    repo.write(
      "src/app/api/fixture/logs-list/route.ts",
      ["import path from 'node:path';", "export const R = () => path.relative('/a', '/a/b');"].join(
        "\n",
      ),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P56");
  });

  test("取末段（split pop）与反斜杠归一都计入 P56（同一形态的两种写法）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        String.raw`export const tail = (p: string) => p.split(/[\\/]/).pop();`,
        String.raw`export const slash = (p: string) => p.replace(/\\/g, '/');`,
        "export const tail2 = (p: string) => p.split('/').pop();",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P56");
  });

  test("走 path-display 出口的落点不再被 P56 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        'import { toDisplayPath, normalizeSlashes } from "~/lib/path-display";',
        "export const d = (p: string) => toDisplayPath(p);",
        "export const s = (p: string) => normalizeSlashes(p);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test('包含判据（startsWith("..") / isAbsolute）不算 P56（那不是展示）', ({ repo }) => {
    repo.write(
      "src/app/api/fixture/debug-source/route.ts",
      [
        "import path from 'node:path';",
        "export const inRoot = (root: string, p: string) => {",
        "  const rel = path.relative(root, p);",
        '  return !rel.startsWith("..") && !path.isAbsolute(rel);',
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P57：props 透传（规范 §16.2.4.61）───────────────────────────── */

  test("基元自写 props 剔除表直接阻断（规范 P57）", ({ repo }) => {
    repo.write(
      "src/components/ui/thing.tsx",
      [
        "import * as React from 'react';",
        'interface P extends Omit<React.ComponentProps<"input">, "value" | "onChange"> { value: number }',
        "export function T({ value, onChange, ...rest }: P) {",
        "  return <input {...rest} value={value} onChange={onChange} />;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P57");
  });

  test("走 dom-props 出口的落点不再被 P57 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/ui/thing.tsx",
      [
        "import * as React from 'react';",
        'import { type OmitOwnProps } from "~/lib/dom-props";',
        "const OWN = ['value', 'onChange'] as const;",
        "interface P extends OmitOwnProps<React.ComponentProps<'input'>, (typeof OWN)[number]> { value: number }",
        "export function T({ value, onChange, ...rest }: P) {",
        "  return <input {...rest} value={value} onChange={onChange} />;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("数据模型的 Omit（Omit<LogEntry, 'seq'>）不算 P57（不是 DOM 属性）", ({ repo }) => {
    repo.write(
      "src/components/ui/thing.ts",
      [
        "interface LogEntry { id: string; seq: number }",
        'export type New = Omit<LogEntry, "id" | "seq">;',
        'export type One = Omit<LogEntry, "id">;',
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P58：异步超时（规范 §16.2.4.62）─────────────────────────────── */

  test("Promise.race + setTimeout 的超时样板直接阻断（规范 P58）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export function withT<T>(p: Promise<T>, ms: number) {",
        "  let timer: ReturnType<typeof setTimeout>;",
        "  const t = new Promise<never>((_, reject) => {",
        "    timer = setTimeout(() => reject(new Error('timeout')), ms);",
        "  });",
        "  return Promise.race([p, t]).finally(() => clearTimeout(timer));",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P58");
  });

  test("定时器在回调里结算 Promise（不用 race）也计入 P58", ({ repo }) => {
    /* 这一档**不用** `Promise.race`，靠「谁先结算谁算数」，一样要清定时器、
     * 一样各写各的（`waitForImage` / `runFFmpeg` / `waitForDetachMediator`）。 */
    repo.write(
      "src/lib/thing.ts",
      [
        "export function wait(ms: number, onDone: () => void) {",
        "  return new Promise<string>((resolve) => {",
        "    const timer = setTimeout(() => resolve('timeout'), ms);",
        "    onDone();",
        "    return timer;",
        "  }).finally(() => clearTimeout(timer));",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P58");
  });
});
