import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { readRegistry } from "../scripts/devtools/tool-dispatch.mjs";

const ROOT = process.cwd();
const ENTRY = path.join(ROOT, "tools/start/agent-index.ps1");

describe("agent-index 双击入口契约", () => {
  const raw = fs.readFileSync(ENTRY);

  it("入口存在，且以 UTF-8 with BOM 开头", () => {
    expect(raw.length).toBeGreaterThan(0);
    expect(raw.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(true);
  });

  it("入口是调用统一 dispatcher 的生成薄壳，不内嵌索引逻辑", () => {
    const code = raw.toString("utf8");
    expect(code).toContain("scripts/devtools/tool-dispatch.mjs");
    expect(code).toContain('"ps1:tools/start/agent-index.ps1"');
    expect(code).toContain("exit $LASTEXITCODE");
    expect(code).not.toMatch(/^\s*(?<cmd>codegraph|zg)\s+\w/m);
  });

  it("registry 把无参默认补 --init 与 Node 目标登记为元数据", () => {
    const tool = readRegistry(ROOT).tools.find(
      (item) => item.id === "ps1:tools/start/agent-index.ps1",
    );
    expect(tool).toBeDefined();
    if (!tool) {
      throw new Error("未找到 agent-index 注册项");
    }
    expect(tool.kind).toBe("ps1");
    expect(tool.dispatch).toMatchObject({
      kind: "node",
      script: "scripts/platform/agent-index.mjs",
      defaultArgs: ["--init"],
    });
  });
});
