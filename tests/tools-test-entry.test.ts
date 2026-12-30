/**
 * `tools/start/run-tests.ps1` 回归护栏：机器化「tools 里有没有能单独跑 vitest 的入口」（此前只跑测试的路径不存在，
 * `verify-quality.ps1` 只能三项串联整档跑）。规范 `docs/standards/11-测试与可观测性.md` §11.12、`launch-and-build.md` §8：
 * 入口只做定位项目根 → 调逻辑脚本 → 收尾（逻辑在 `scripts/`）；参数透传 vitest；基线失败清单唯一来源 `scripts/gates/quality-gate.ps1`。无 pwsh 的 CI 只做文本/结构断言。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { readRegistry } from "../scripts/devtools/tool-dispatch.mjs";

const ENTRY = join(process.cwd(), "tools", "start", "run-tests.ps1");
const LOGIC = join(process.cwd(), "scripts", "affected-tests", "run-tests.ps1");
const GATE = join(process.cwd(), "scripts", "gates", "quality-gate.ps1");
const entry = readFileSync(ENTRY, "utf8");
const logic = readFileSync(LOGIC, "utf8");
const gate = readFileSync(GATE, "utf8");
const registered = readRegistry(process.cwd()).tools.find(
  (tool) => tool.id === "ps1:tools/start/run-tests.ps1",
);

describe("tools 里的 vitest 单跑入口", () => {
  it("入口与逻辑分层齐全（入口归 tools/start/，逻辑归 scripts/）", () => {
    // 入口只负责调用统一 dispatcher；目标脚本登记在唯一注册表里。
    expect(entry).toContain("scripts/devtools/tool-dispatch.mjs");
    expect(entry).toContain('"ps1:tools/start/run-tests.ps1"');
    expect(registered?.dispatch).toMatchObject({
      kind: "powershell",
      script: "scripts/affected-tests/run-tests.ps1",
    });
    expect(logic).toContain('@("exec", "vitest", "run")');
  });

  it("registry 声明参数透传，逻辑脚本仍保留 -Full 开关", () => {
    // 薄入口把原始参数（含 -Full）透传给 dispatcher；少了透传就退化成只能全量跑。
    expect(registered?.passthroughArgs).toBe(true);
    expect(entry).toContain("@args");
    expect(entry).toContain("exit $LASTEXITCODE");
    expect(logic).toContain("ValueFromRemainingArguments");
  });

  it("透传参数时不再追加排除项", () => {
    // 传了具体文件还去 --exclude，会变成「我明明指定了它却不跑」
    const branch = logic.slice(
      logic.indexOf("if ($passthrough.Count -gt 0)"),
      logic.indexOf("$known = @(Get-KnownFailedFiles)"),
    );
    expect(branch).toContain("$vitestArgs += $passthrough");
    // 注释里提到 --exclude 说明「为何不排除」，别把说明文字当成实现在排除
    expect(branch).not.toMatch(/\$vitestArgs \+= @\("-\\-exclude"/);
  });

  it("已知基线失败清单只有一处来源：解析 quality-gate.ps1，不另抄一份", () => {
    // 两处各存一份清单，修好其中一个文件时只会在一处解禁，另一处继续静默跳过
    expect(logic).toContain("Get-KnownFailedFiles");
    expect(logic).toMatch(/quality-gate\.ps1/);
    expect(logic).not.toContain('"src/server/api/routers/task.test.ts"');
    expect(logic).not.toContain('"src/server/api/routers/generate.test.ts"');
    // 被解析的那份声明必须真实存在，否则解析恒为空、排除悄悄失效
    expect(gate).toContain("$KNOWN_FAILED_FILES = @(");
  });

  it("排除参数拼装与门禁共用同一份实现（Get-VitestKnownFailureArgs）", () => {
    expect(gate).toContain("function Get-VitestKnownFailureArgs");
    expect(gate).toContain("$argsAll += @(Get-VitestKnownFailureArgs)");
  });

  it("-Full 保留基线失败文件，默认才排除", () => {
    const fullBranch = logic.slice(logic.indexOf("if ($Full)"), logic.indexOf("# ── 4)"));
    expect(fullBranch).toContain("已知基线失败文件一并运行");
    // -Full 分支只打印说明，不追加排除参数
    expect(fullBranch).not.toMatch(/\$vitestArgs \+= @\("-\\-exclude"/);
  });

  it("含中文的 .ps1 以 UTF-8 BOM 保存（R8，否则 PS 5.1 按 GBK 解码）", () => {
    for (const abs of [ENTRY, LOGIC]) {
      const buf = readFileSync(abs);
      expect([buf[0], buf[1], buf[2]]).toEqual([0xef, 0xbb, 0xbf]);
    }
  });

  it("缺失依赖时给出可照做的中文提示，而不是 vitest 的解析报错", () => {
    expect(logic).toContain(String.raw`node_modules\.bin`);
    expect(logic).toContain("pnpm install");
  });
});

/**
 * 跨平台一致性：同一输入必须推出同一端口。CI 是 Linux、开发者是 Windows，`F:/…` 这类盘符路径若交给平台相关的
 * `path.resolve`，在 POSIX 上会被拼到 cwd 前面，同一检出算出两个端口（多检出并行的前提当场失效）。故把 four-way 锚点
 * `f:/ai/other/comfy-app-t3-branch` 的推导结果按语言无关方式钉死（PowerShell / Python / Rust 侧是同一个值）。
 */
describe("app-port 跨平台一致性", () => {
  const MJS = readFileSync(join(process.cwd(), "scripts", "app-port.mjs"), "utf8");

  it("盘符路径不喂给平台相关的 path.resolve", () => {
    expect(MJS).toContain("isWindowsDrive");
    // 判据本体在源码里写作 /^[a-z]:\//i，这里按字符串比对避免多层正则转义失真
    expect(MJS).toContain(String.raw`/^[a-z]:\//i`);
  });

  it("盘符路径（Windows 写法）与正斜杠写法推导出同一端口，且与四侧锚点一致", async () => {
    // 锚点 3305 / fnv 0x97ecb3a9 由 node 生成并被 PowerShell / Python / Rust 侧
    // 引用；这条断言在 Linux（CI）上同样成立，正是跨平台修复的意义所在。
    /* SAFETY: 类型断言已复核 */
    const { derivePortFromPath } = (await import("../scripts/app-port.mjs")) as {
      derivePortFromPath: (root: string) => number;
    };
    expect(derivePortFromPath(String.raw`F:\AI\Other\comfy-app-t3-branch`)).toBe(3305);
    expect(derivePortFromPath("F:/AI/Other/comfy-app-t3-branch")).toBe(3305);
    expect(derivePortFromPath(String.raw`F:\AI\Other\comfy-app-t3-branch2`)).not.toBe(3305);
  });
});
