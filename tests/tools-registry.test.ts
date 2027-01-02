/**
 * 统一入口注册表与调度器契约：元数据只在 registry 维护，薄入口由生成器产出。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildInvocation,
  findRegisteredTool,
  normalizeArgs,
  readRegistry,
} from "../scripts/devtools/tool-dispatch.mjs";
import { validateScriptsReadme } from "../scripts/devtools/tools-registry.mjs";

const ROOT = process.cwd();
const ENTRY_LOGICS_DIR = "tools/scripts/";

function diskEntries(): Array<string> {
  const out: Array<string> = [];
  const walk = (dir: string) => {
    for (const item of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${item.name}`;
      if (item.isDirectory()) {
        if (rel !== "tools/scripts") {
          walk(rel);
        }
        continue;
      }
      if (
        item.name.endsWith(".ps1") &&
        !rel.startsWith(ENTRY_LOGICS_DIR) &&
        !rel.endsWith(".logic.ps1")
      ) {
        out.push(rel);
      }
    }
  };
  walk("tools");
  return out.sort();
}

describe("tools/tools.registry.json：唯一入口元数据", () => {
  const registry = readRegistry(ROOT);

  it("所有 tools 下的双击入口都已登记，且每项都能查到调度目标", () => {
    const registered = new Set(
      registry.tools.filter((tool) => tool.kind === "ps1").map((tool) => tool.entry),
    );
    expect([...registered].sort()).toEqual(diskEntries());
    for (const entry of diskEntries()) {
      const tool = registry.tools.find((item) => item.entry === entry);
      if (!tool) {
        throw new Error(`未找到注册入口：${entry}`);
      }
      expect(tool.dispatch.script, entry).toBeTruthy();
      expect(tool.description.length, entry).toBeGreaterThan(10);
    }
  });

  it("薄入口只含定位、调用 dispatcher 与退出码，不再内嵌业务编排", () => {
    for (const tool of registry.tools.filter((item) => item.kind === "ps1")) {
      const text = fs.readFileSync(path.join(ROOT, tool.entry ?? ""), "utf8");
      expect(text, tool.id).toContain("scripts/devtools/tool-dispatch.mjs");
      expect(text, tool.id).toContain("exit $LASTEXITCODE");
      expect(text.split("\n").length, tool.id).toBeLessThanOrEqual(12);
      expect(text, tool.id).not.toContain("Start-Process");
      expect(text, tool.id).not.toContain("Invoke-Entry");
    }
  });
});

describe("tool-dispatch：参数归一与命令拼装", () => {
  const registry = readRegistry(ROOT);

  it("无参时套用 defaultArgs，显式参数原样覆盖", () => {
    const doctor = findRegisteredTool(registry, "ps1:tools/start/doctor.ps1");
    expect(doctor).toBeTruthy();
    expect(doctor ? normalizeArgs(doctor, []) : []).toEqual([]);
    expect(doctor ? normalizeArgs(doctor, ["-Fix", "--json"]) : []).toEqual(["--fix", "--json"]);
    const agent = findRegisteredTool(registry, "ps1:tools/start/agent-index.ps1");
    expect(agent && normalizeArgs(agent, [])).toEqual(["--init"]);
    expect(agent && normalizeArgs(agent, ["--help"])).toEqual(["--help"]);
  });

  it("pnpm 目标把 fixedArgs 放在透传参数之前", () => {
    const toolbox = findRegisteredTool(registry, "ps1:tools/start/toolbox.ps1");
    expect(toolbox).toBeTruthy();
    expect(toolbox ? normalizeArgs(toolbox, ["--port", "4319"]) : []).toEqual([
      "--open",
      "--port",
      "4319",
    ]);
  });

  it("Node 调度目标指向登记脚本并透传归一后的参数", () => {
    const doctor = findRegisteredTool(registry, "ps1:tools/start/doctor.ps1");
    expect(doctor).toBeTruthy();
    const invocation = doctor ? buildInvocation(doctor, ["-Fix"]) : null;
    expect(invocation && "command" in invocation ? invocation.command : "").toBe(process.execPath);
    expect(invocation && "args" in invocation ? invocation.args : []).toEqual([
      path.join(ROOT, "scripts/doctor/doctor.mjs"),
      "--fix",
    ]);
  });
});

describe("tools/scripts/README.md：入口/逻辑对照表与磁盘、注册表一致", () => {
  it("真仓库通过（表内路径存在、与 dispatch 一致、tools/scripts 文件全部登记）", () => {
    expect(validateScriptsReadme(ROOT, readRegistry(ROOT))).toEqual([]);
  });

  it("表里留着不存在的入口或逻辑 → 失败", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tools-readme-"));
    try {
      fs.mkdirSync(path.join(dir, "tools/build"), { recursive: true });
      fs.mkdirSync(path.join(dir, "tools/scripts"), { recursive: true });
      fs.writeFileSync(path.join(dir, "tools/build/a.ps1"), "");
      fs.writeFileSync(path.join(dir, "tools/scripts/a.ps1"), "");
      fs.writeFileSync(
        path.join(dir, "tools/scripts/README.md"),
        "| 入口 | 逻辑 |\n| --- | --- |\n| `build/a.ps1` | `a.ps1` |\n| `build/dead.ps1` | `dead.ps1` |\n",
      );
      const registry = {
        groups: [],
        tools: [
          {
            id: "ps1:tools/build/a.ps1",
            groupId: "g",
            label: "a",
            description: "desc",
            kind: "ps1" as const,
            entry: "tools/build/a.ps1",
            doubleClick: true,
            dispatch: { kind: "powershell" as const, script: "tools/scripts/a.ps1" },
          },
        ],
      };
      const problems = validateScriptsReadme(dir, registry);
      expect(problems.some((item) => item.includes("tools/build/dead.ps1"))).toBe(true);
      expect(problems.some((item) => item.includes("tools/scripts/dead.ps1"))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("注册表里的逻辑入口漏表、或 tools/scripts 文件未被点名 → 失败", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tools-readme-"));
    try {
      fs.mkdirSync(path.join(dir, "tools/build"), { recursive: true });
      fs.mkdirSync(path.join(dir, "tools/scripts"), { recursive: true });
      fs.writeFileSync(path.join(dir, "tools/build/a.ps1"), "");
      fs.writeFileSync(path.join(dir, "tools/scripts/a.ps1"), "");
      fs.writeFileSync(path.join(dir, "tools/scripts/extra.ps1"), "");
      fs.writeFileSync(path.join(dir, "tools/scripts/README.md"), "# empty\n");
      const registry = {
        groups: [],
        tools: [
          {
            id: "ps1:tools/build/a.ps1",
            groupId: "g",
            label: "a",
            description: "desc",
            kind: "ps1" as const,
            entry: "tools/build/a.ps1",
            doubleClick: true,
            dispatch: { kind: "powershell" as const, script: "tools/scripts/a.ps1" },
          },
        ],
      };
      const problems = validateScriptsReadme(dir, registry);
      expect(problems.some((item) => item.includes("tools/build/a.ps1 -> a.ps1"))).toBe(true);
      expect(problems.some((item) => item.includes("tools/scripts/extra.ps1"))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
