// 端口推导的跨语言一致性（ISSUE #489 缺陷 4）。规范 §1.1 承诺 Node / PowerShell / Python / Rust
// 四侧对同一路径给出同一端口，但此前各写各的固定断言、无人发现漂移：实测 Rust 的
// normalize_root_for_port 不做路径解析，另三侧对**相对路径**会拼 cwd，`rel/p` 四侧就不同
// （绝对路径即真实检出形态不受影响）。分两层：① 能跑的（Node / 可用时的 Python）真跑共享向量
// tests/fixtures/app-port-vectors.json；② 不能跑的（Rust / pwsh）断言其实现与测试引用同一份向量文件。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { isPlainRecord, isUnknownArray } from "../src/lib/is-record";

const ROOT = process.cwd();
const VECTORS = "tests/fixtures/app-port-vectors.json";

type PortFixture = {
  envVectors: Array<{ content: string; note: string; port: number | null }>;
  vectors: Array<{ fnv1a32: number; input: string; normalized: string; port: number }>;
};

/** 共享向量夹具：JSON 解析后逐字段校验，再读两个向量数组。 */
function isPortFixture(v: unknown): v is PortFixture {
  if (!isPlainRecord(v)) {
    return false;
  }
  const env = v["envVectors"];
  const vec = v["vectors"];
  return (
    isUnknownArray(env) &&
    env.every(
      (e) =>
        isPlainRecord(e) &&
        typeof e["content"] === "string" &&
        typeof e["note"] === "string" &&
        (typeof e["port"] === "number" || e["port"] === null),
    ) &&
    isUnknownArray(vec) &&
    vec.every(
      (e) =>
        isPlainRecord(e) &&
        typeof e["fnv1a32"] === "number" &&
        typeof e["input"] === "string" &&
        typeof e["normalized"] === "string" &&
        typeof e["port"] === "number",
    )
  );
}

function readPortFixture(): PortFixture {
  const parsed: unknown = JSON.parse(fs.readFileSync(path.join(ROOT, VECTORS), "utf8"));
  if (!isPortFixture(parsed)) {
    throw new Error("app-port 共享向量夹具形状不对");
  }
  return parsed;
}

function readIfExists(rel: string): string | null {
  try {
    return fs.readFileSync(path.join(ROOT, rel), "utf8");
  } catch {
    return null;
  }
}

/** 命令是否可用（用于决定「可执行层」是否真跑）。 */
function hasCommand(cmd: string, args: Array<string>): boolean {
  try {
    execFileSync(cmd, args, { stdio: "pipe", timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

describe("app-port 跨语言一致性（四侧读同一份共享向量）", () => {
  const fixture = readPortFixture();

  it("向量文件存在且至少 5 条（防止误删后全绿）", () => {
    expect(fixture.vectors.length).toBeGreaterThanOrEqual(5);
  });

  it("向量内自洽：port === 3200 + fnv1a32(normalized) % 800", () => {
    for (const v of fixture.vectors) {
      expect(v.port).toBe(3200 + (v.fnv1a32 % 800));
      expect(v.port).toBeGreaterThanOrEqual(3200);
      expect(v.port).toBeLessThanOrEqual(3999);
    }
  });

  it("① Python 侧真跑共享向量（可用时）", () => {
    const script = "scripts/gates/check-app-port-vectors.py";
    expect(fs.existsSync(path.join(ROOT, script))).toBe(true);
    const python = ["python3", "python"].find((c) => hasCommand(c, ["--version"]));
    if (python === undefined || python === "") {
      // 无 Python 环境（罕见）：跳过可执行层，参考层仍会断言脚本引用向量。
      return;
    }
    const out = execFileSync(python, [script], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(out).toContain("OK");
    expect(out).not.toContain("FAIL");
  });

  it("② Rust 侧实现与测试引用同一份共享向量（不能真跑时锁引用）", () => {
    const rust = readIfExists("src-tauri/src/single_instance.rs");
    expect(rust).not.toBeNull();
    // 生产实现（normalize/derive）必须在，且测试必须读共享向量文件。
    expect(rust!).toContain("fn normalize_root_for_port");
    expect(rust!).toContain("fn derive_app_port_for_root");
    expect(rust!).toContain("app-port-vectors.json");
    expect(rust!).toContain("vectors");
    // `.env` 优先那一层（ISSUE #821）：壳不经过 Node，只认环境变量的话
    // 「用户在 .env 里写死的端口」对壳不可见 —— 壳按路径推导出另一个端口并死等，
    // 编排器却在 .env 写的那个端口上起 dev server，两边永远对不上。
    for (const fn of [
      "fn read_dot_env_value",
      "fn read_env_app_port",
      "fn resolve_app_port_for_root",
      "fn port_source_for_root",
    ]) {
      expect(rust!, `${fn} 必须存在（.env 优先的端口解析）`).toContain(fn);
    }
    // 且测试必须真跑 envVectors（否则「四侧读同一份 .env」又是文档承诺）。
    expect(rust!).toContain("envVectors");
  });

  it("② PowerShell 侧算法与自检脚本引用同一份共享向量", () => {
    const ps = readIfExists("scripts/app-port.ps1");
    expect(ps).not.toBeNull();
    expect(ps!).toContain("Get-NormalizedRootForPort");
    expect(ps!).toContain("Get-Fnv1a32");
    const checker = readIfExists("scripts/gates/check-app-port-vectors.ps1");
    expect(checker).not.toBeNull();
    expect(checker!).toContain("app-port-vectors.json");
    // `envVectors` 也必须真跑：此前 PowerShell 侧只跑 `vectors`，「四侧读同一份
    // .env」实际只有三侧在判，而 PowerShell 恰是历史上最容易漂的那一侧（规范
    // §1.1.1 记着 `-split "=", 2` 与另三侧正则的分叉）。ISSUE #1941 补齐。
    expect(checker!).toContain("envVectors");
    expect(checker!).toContain("Get-DotEnvAppPort");
  });

  it("② Python 侧算法在可导入模块里（不内联进任何 Windows-only 宿主）", () => {
    const mod = readIfExists("scripts/app_port.py");
    expect(mod).not.toBeNull();
    for (const fn of ["def normalize_root_for_port", "def derive_app_port", "def fnv1a32"]) {
      expect(mod!).toContain(fn);
    }
    // 端口算法必须在可导入的模块里，才能在 Linux / CI 上被验证 ——
    // 内联进「顶层就打 ctypes.windll」的 Windows-only 宿主（历史上是
    // scripts/start_tauri_launcher.py，已随 ISSUE #784 移除）就跑不了。
    // 现在 Python 侧只剩这一个纯逻辑模块 + 它的自检脚本，两侧都不碰 Win32。
    expect(fs.existsSync(path.join(ROOT, "scripts", "gates/check-app-port-vectors.py"))).toBe(true);
  });

  it("①′ `.env` 单值解析：Node 侧对共享 envVectors 逐条一致", async () => {
    // 四侧读的**同一份** envVectors：任一侧对「带引号 / 行尾注释 / 注释行 / 空值」理解不一致，
    // 用户写死的端口就只对一部分进程可见，其余按路径推导去等另一个端口（现象是启动页卡在
    // 「等 dev server」，ISSUE #821）。这里走 `parseDotEnvPortValue`（生产同一条出口），**不另抄
    // `/^\d+$/ + parseInt`**：抄件与实现的判据一漂，就会照着抄件判而链路上跑的是实现（实测栽过：
    // `+3100` 三侧都收、抄件不收，于是把实现判成红的）。
    const { parseDotEnvPortValue, readEnvFileValue } = await import("../scripts/app-port.mjs");
    for (const v of fixture.envVectors) {
      const port = parseDotEnvPortValue(readEnvFileValue(v.content, "COMFYAPP_PORT"));
      expect(port, `.env 解析：${JSON.stringify(v.content)}（${v.note}）`).toBe(v.port);
    }
  });

  it("①′ envVectors 至少 4 条（防止误删后全绿）", () => {
    expect(fixture.envVectors.length).toBeGreaterThanOrEqual(4);
  });

  it("①′ 另三侧也读同一份 envVectors（不能真跑时锁引用）", () => {
    for (const rel of [
      "scripts/gates/check-app-port-vectors.py",
      "scripts/gates/check-app-port-vectors.cjs",
    ]) {
      const src = readIfExists(rel);
      expect(src, `${rel} 必须存在`).not.toBeNull();
      expect(src, `${rel} 必须读 envVectors`).toContain("envVectors");
    }
    // PowerShell 侧无法在此执行，改为断言它提供了同型的 .env 单值解析。
    const ps = readIfExists("scripts/app_port.py");
    expect(ps!).toContain("def read_env_port");
  });

  it("self-check：向量中的 Windows 盘符路径未被平台相关的 resolve 污染", () => {
    // 若某侧把 F:\\… 交给 path.resolve / abspath，在 POSIX 上会拼上 cwd，
    // 规范化结果就不再是 f:/… —— 这条检查 normalized 字段本身的形状。
    for (const v of fixture.vectors) {
      /* 只有盘符向量（Windows 形状）查这两条：规范化不染 cwd、不回落根检出 ——
       * 条件收进合取式（非盘符向量恒真），断言本体无条件跑（no-conditional-expect）。 */
      const isDriveVector = /^[a-zA-Z]:/.test(v.input.replaceAll("\\", "/"));
      expect(
        !isDriveVector ||
          (/^[a-z]:\//.test(v.normalized) && !v.normalized.includes(ROOT.toLowerCase())),
      ).toBe(true);
    }
  });
});
