/**
 * 独立工具台 · 目录解析自测（ISSUE #6219）。
 *
 * 目录是「名字 → 说明 → 命令」的唯一来源：解析错了，界面就会把工具说明指到
 * 另一个文件上，或者构造出一条跑不起来的命令。夹具覆盖三类形态：
 * `.ps1` 的 `<# … #>` 头、`node scripts/...` 的目标文件头、以及非 Windows 的
 * 「跨平台等价」回退。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  buildToolCatalog,
  findTool,
  firstCommentParagraph,
  parsePs1Header,
} from "../tools/toolbox/catalog";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function write(root: string, rel: string, text: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text, "utf8");
}

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "comfy-toolbox-"));
  write(
    root,
    "package.json",
    JSON.stringify({
      scripts: {
        "design:audit": "node scripts/gates/screen-audit.cjs",
        "check:toolchain": "node scripts/check.cjs",
      },
    }),
  );
  write(
    root,
    "scripts/gates/screen-audit.cjs",
    [
      "#!/usr/bin/env node",
      "/**",
      " * 设计审计 —— 测试夹具里的说明。",
      " *",
      " * 第二段。",
      " */",
      "",
    ].join("\n"),
  );
  write(
    root,
    "scripts/check.cjs",
    ["// 工具链自检的夹具说明。", "// 第二行。", "", "const x = 1;"].join("\n"),
  );
  write(
    root,
    "tools/start/doctor.ps1",
    [
      "#Requires -Version 5.1",
      "<#",
      "doctor.ps1 — 开发期环境健康的汇总读数",
      "",
      "作用：一次回答「我这个检出全不全」。",
      "",
      "跨平台等价：pnpm doctor:env [--fix] [--json]",
      "#>",
      "Write-Host 'doctor'",
    ].join("\n"),
  );
  write(
    root,
    "tools/start/start-web.ps1",
    ["<#", "start-web.ps1 — 启动 Web 开发", "", "长驻服务。", "#>", "Write-Host 'start'"].join(
      "\n",
    ),
  );
  write(
    root,
    "tools/scripts/helper.ps1",
    ["<#", "helper.ps1 — 逻辑件", "", "不是入口。", "#>"].join("\n"),
  );
  write(
    root,
    "tools/build/build-all.ps1",
    ["<#", "build-all.ps1 — 一键构建", "", "会写产物。", "#>"].join("\n"),
  );
  return root;
}

function withFixture(run: (root: string) => void): void {
  const root = fixture();
  try {
    run(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

describe("parsePs1Header：文件名行 / 说明 / 跨平台等价", () => {
  it("从 doctor 形态的头注释取出短名、完整说明与等价命令", () => {
    const parsed = parsePs1Header(
      [
        "<#",
        "doctor.ps1 — 开发期环境健康的汇总读数（Windows 双击入口）",
        "",
        "作用：一次回答「我这个检出全不全」。",
        "",
        "跨平台等价：pnpm doctor:env [--fix]",
        "#>",
      ].join("\n"),
      "doctor.ps1",
    );
    expect(parsed.label).toBe("开发期环境健康的汇总读数");
    expect(parsed.description).toContain("作用：一次回答");
    expect(parsed.altCommand).toBe("pnpm doctor:env");
  });

  it("没有 filename 行时用第一行当短名，不抛", () => {
    const parsed = parsePs1Header("<#\n只有一句说明。\n#>", "foo.ps1");
    expect(parsed.label).toBe("只有一句说明。");
    expect(parsed.description).toContain("只有一句说明");
  });
});

describe("firstCommentParagraph：脚本文件头", () => {
  it("JSDoc 取第一段，不把后面的代码注释拼进来", () => {
    const text = firstCommentParagraph(
      ["/**", " * 第一段。", " *", " * 第二段。", " */", "// 后面的代码注释", "const x = 1;"].join(
        "\n",
      ),
    );
    expect(text).toBe("第一段。");
  });

  it("文件头是 //、后面才有 JSDoc 时，只用文件头那段", () => {
    const text = firstCommentParagraph(
      [
        "// 文件头说明。",
        "// 第二行。",
        "",
        "const x = 1;",
        "/**",
        " * 函数说明（不是文件头）。",
        " */",
      ].join("\n"),
    );
    expect(text).toBe("文件头说明。 第二行。");
  });

  it("连续 // 头只收到第一段代码为止", () => {
    const text = firstCommentParagraph(
      ["// 第一段。", "//", "// 第二段。", "const x = 1;", "// 代码注释"].join("\n"),
    );
    expect(text).toBe("第一段。");
  });
});

describe("buildToolCatalog：两路来源与平台回退", () => {
  it("Windows 下 .ps1 构造 PowerShell 命令；脚本说明取目标文件头", () => {
    withFixture((root) => {
      const catalog = buildToolCatalog(root, {
        platform: "win32",
        powershellPath: String.raw`C:\Program Files\PowerShell\7\pwsh.exe`,
      });
      const design = findTool(catalog, "script:design:audit");
      expect(design?.description).toContain("设计审计 —— 测试夹具里的说明");
      expect(design?.command).toBe("pnpm run design:audit");
      const doctor = findTool(catalog, "ps1:tools/start/doctor.ps1");
      expect(doctor?.command).toContain(
        '-NoProfile -ExecutionPolicy Bypass -File "tools/start/doctor.ps1"',
      );
      expect(doctor?.command).toContain("pwsh.exe");
      expect(doctor?.altCommand).toBe("pnpm doctor:env");
      expect(doctor?.platform).toBe("win32");
      expect(doctor?.danger).toBe(false);
      // tools/scripts 是逻辑件，不进目录。
      expect(findTool(catalog, "ps1:tools/scripts/helper.ps1")).toBeNull();
      // 构建组默认标危险；start-web 标长驻。
      expect(findTool(catalog, "ps1:tools/build/build-all.ps1")?.danger).toBe(true);
      expect(findTool(catalog, "ps1:tools/start/start-web.ps1")?.longRunning).toBe(true);
    });
  });

  it("非 Windows：有跨平台等价的用等价命令；没有的标仅 Windows", () => {
    withFixture((root) => {
      const catalog = buildToolCatalog(root, { platform: "linux", powershellPath: null });
      const doctor = findTool(catalog, "ps1:tools/start/doctor.ps1");
      expect(doctor?.command).toBe("pnpm doctor:env");
      expect(doctor?.platform).toBe("all");
      const start = findTool(catalog, "ps1:tools/start/start-web.ps1");
      expect(start?.command).toBe("");
      expect(start?.platform).toBe("win32");
    });
  });

  it("真仓库：设计审计 / doctor / fetch-daily-shell 都在目录里，说明非空", () => {
    const catalog = buildToolCatalog(ROOT, {
      platform: "win32",
      powershellPath: String.raw`C:\Program Files\PowerShell\7\pwsh.exe`,
    });
    const total = catalog.groups.reduce((sum, group) => sum + group.items.length, 0);
    expect(total).toBeGreaterThan(40);
    for (const id of ["script:design:audit", "script:design:audit:render"]) {
      const tool = findTool(catalog, id);
      expect(tool, id).toBeTruthy();
      expect(tool?.description.length, id).toBeGreaterThan(10);
    }
    for (const id of ["ps1:tools/start/doctor.ps1", "ps1:tools/start/fetch-daily-shell.ps1"]) {
      const tool = findTool(catalog, id);
      expect(tool, id).toBeTruthy();
      expect(tool?.description.length, id).toBeGreaterThan(10);
    }
  });

  it("真仓库：治理/取证类零参入口在目录里，会写文件的标 danger（#6278）", () => {
    const catalog = buildToolCatalog(ROOT, {
      platform: "win32",
      powershellPath: String.raw`C:\Program Files\PowerShell\7\pwsh.exe`,
    });
    const ids = [
      "script:license:check",
      "script:sbom:generate",
      "script:diag:pack",
      "script:deps:triage",
      "script:version:set",
      "script:tw4:scan",
      "script:theme:scan",
      "script:ui:primitives:report",
      "script:code:dup-candidates",
      "script:doc:toc",
      "script:check:scripts-types",
      "script:check:idempotency",
      "script:check:comment-headers",
      "script:check:merged-side-loss",
    ];
    for (const id of ids) {
      const tool = findTool(catalog, id);
      expect(tool, id).toBeTruthy();
      expect(tool?.description.length, id).toBeGreaterThan(8);
    }
    for (const id of ["script:sbom:generate", "script:diag:pack", "script:version:set"]) {
      expect(findTool(catalog, id)?.danger, id).toBe(true);
    }
  });

  it("真仓库：danger 工具都登记具体写入 / 影响目标（#6335）", () => {
    const catalog = buildToolCatalog(ROOT, {
      platform: "win32",
      powershellPath: String.raw`C:\Program Files\PowerShell\7\pwsh.exe`,
    });
    const danger = catalog.groups.flatMap((group) => group.items).filter((tool) => tool.danger);
    expect(danger.length).toBeGreaterThan(10);
    for (const tool of danger) {
      expect(tool.targets.length, tool.id).toBeGreaterThan(0);
    }
    for (const text of ["agent:index", "db:migrate", "build-all"]) {
      const tool = danger.find((item) => item.label.includes(text));
      expect(tool, text).toBeTruthy();
      expect(tool?.targets.join(" "), text).not.toBe("");
    }
    const agent = findTool(catalog, "script:agent:index");
    expect(agent?.targets.join(" ")).toContain(".codegraph/");
    expect(agent?.targets.join(" ")).toContain(".zvec-grep/");
    const migrate = findTool(catalog, "script:db:migrate");
    expect(migrate?.targets.join(" ")).toContain("db.sqlite");
    expect(findTool(catalog, "script:design:audit")?.targets).toEqual([]);
  });
});
