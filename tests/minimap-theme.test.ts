/**
 * MiniMap 主题化回归（ISSUE #6421）：项目画布与工作流画布共用全局规则，
 * 背景必须走 light / dark 两档语义 token，不能回落到 React Flow 默认白底。
 */
import fs from "node:fs";
import path from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { compiledGlobalsCss, themeTokens } from "./helpers/theme-tokens";

const ROOT = process.cwd();
const GLOBALS = path.join(ROOT, "src", "app", "globals.css");

let cssSource: string;
let compiledCss: string;
let light: ReturnType<typeof themeTokens>;
let dark: ReturnType<typeof themeTokens>;

beforeAll(async () => {
  cssSource = fs.readFileSync(GLOBALS, "utf8");
  compiledCss = await compiledGlobalsCss();
  light = themeTokens("light", compiledCss);
  dark = themeTokens("dark", compiledCss);
});

describe("MiniMap 主题 token", () => {
  it("背景 token 与画布底色在 light / dark 两档都收口", () => {
    const token = "--color-canvas-minimap-bg";

    expect(light.get(token)).toBe(light.get("--color-canvas"));
    expect(dark.get(token)).toBe(dark.get("--color-canvas"));
    expect(light.get(token)).toBe("#f6f7f9");
    expect(dark.get(token)).toBe("#0a0a0b");
    expect(dark.get(token)).not.toMatch(
      /^(?:#fff(?:fff)?|rgb\(255 255 255\)|rgb\(255, 255, 255\))$/i,
    );
  });

  it("`.react-flow__minimap` 用背景 token，而不是回落默认白底", () => {
    const block =
      /\.react-flow__minimap\s*\{(?<body>[\s\S]*?)\n\}/.exec(cssSource)?.groups?.["body"] ?? "";

    expect(block).toContain("--xy-minimap-background-color: var(--color-canvas-minimap-bg);");
    expect(block).toContain("background-color: var(--color-canvas-minimap-bg);");
    expect(block).toContain("z-index: 60 !important;");
  });

  it("既有 `maskColor` / `nodeColor` 没有被组件侧写死覆盖", () => {
    const projectCanvas = fs.readFileSync(
      path.join(ROOT, "src", "components", "studio", "canvas", "ProjectCanvas.tsx"),
      "utf8",
    );
    const workflowCanvas = fs.readFileSync(
      path.join(ROOT, "src", "components", "studio", "workflow-editor", "WorkflowEditorCanvas.tsx"),
      "utf8",
    );

    for (const source of [projectCanvas, workflowCanvas]) {
      expect(source).toContain('maskColor="var(--color-canvas-minimap-mask)"');
      expect(source).toContain("nodeColor={miniMapNodeColor}");
    }
  });
});
