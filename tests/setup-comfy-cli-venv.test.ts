/**
 * comfy-cli venv 的 PyPI 源取值链（ISSUE #6217）自测。
 *
 * 背景：两台机器直连 pypi.org 连 1800s 都装不上 comfy-cli（doctor:env --fix 的
 * 「准备 comfy-cli 的 Python venv」一步），根因是网络层。修法把镜像**进仓**：
 * `pipIndexUrl()` 的取值链 = 进程环境变量 `PIP_INDEX_URL` > `.env` 同名键 > 仓内默认
 * （清华 TUNA），五个 pip 网络调用（升 pip / 装 comfy-cli / 装 comfy-mcp / 升级
 * comfy-cli / `pip index versions`）全部带源。取值链用注入式 options —— 不搭临时
 * 仓库、不碰真 `.env` 也能覆盖每一种优先级形状；调用点带源另有源码扫描一条。
 */
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { pipIndexArgs, pipIndexUrl } from "../scripts/devtools/setup-comfy-cli-venv.mjs";

const SCRIPT = fileURLToPath(
  new URL("../scripts/devtools/setup-comfy-cli-venv.mjs", import.meta.url),
);
const TUNA = "https://pypi.tuna.tsinghua.edu.cn/simple";
/** `.env` 夹具：落在本测试文件旁边，用完即删（不进库、不碰真 `.env`）。 */
const FIXTURE = fileURLToPath(new URL("fixtures-pip-index.env", import.meta.url));

afterEach(() => {
  rmSync(FIXTURE, { force: true });
});

describe("pipIndexUrl 取值链（ISSUE #6217）", () => {
  it("进程环境变量优先于一切", () => {
    const got = pipIndexUrl({
      env: { PIP_INDEX_URL: "https://example.org/simple" },
      envFile: "nonexistent.env",
    });
    expect(got).toEqual({ url: "https://example.org/simple", source: "环境变量" });
  });

  it("次选 .env 同名键（出处标 .env）", () => {
    writeFileSync(FIXTURE, `# 注释行\nPIP_INDEX_URL="${TUNA}"\n`);
    const got = pipIndexUrl({ env: {}, envFile: FIXTURE });
    expect(got).toEqual({ url: TUNA, source: ".env" });
  });

  it("两处都没给 ⇒ 仓内默认是清华 TUNA（镜像进仓 = 所有人开箱即用）", () => {
    const got = pipIndexUrl({ env: {}, envFile: "nonexistent.env" });
    expect(got).toEqual({ url: TUNA, source: "仓内默认" });
  });

  it("空串键（env:init 补的显式空值）与没写等价 —— 也落回仓内默认", () => {
    expect(pipIndexUrl({ env: { PIP_INDEX_URL: "" }, envFile: "nonexistent.env" })).toEqual({
      url: TUNA,
      source: "仓内默认",
    });
  });

  it(".env 里的值带引号也剥得掉（parseEnvFile 那条口径）", () => {
    writeFileSync(FIXTURE, "PIP_INDEX_URL='https://mirror.example.org/simple'\n");
    const got = pipIndexUrl({ env: {}, envFile: FIXTURE });
    expect(got.url).toBe("https://mirror.example.org/simple");
  });
});

describe("pip 源参数与调用点覆盖", () => {
  it("pipIndexArgs 产出 `-i <默认源>`（注入空环境 = 仓内默认那一档）", () => {
    expect(pipIndexArgs({ env: {}, envFile: "nonexistent.env" })).toEqual(["-i", TUNA]);
  });

  it("五个 pip 网络调用点 + 手工命令提示全部带源（源码扫描）", () => {
    /* 网络调用点：升 pip / 装 comfy-cli / 装 comfy-mcp / 升级 comfy-cli /
     * `pip index versions`（版本查询也走源）；手工命令提示两个平台分支各一处。
     * 少一处 = 那一步继续直连 pypi.org（回到 1800s 超时的老路）。 */
    const code = readFileSync(SCRIPT, "utf8");
    const uses = code.match(/pipIndexArgs\(\)/g) ?? [];
    expect(uses.length).toBeGreaterThanOrEqual(7);
    /* 本地操作不收源：`pip show`（读已装版本）不该被顺手带上 -i。 */
    expect(code).toContain('"pip", "show", "comfy-cli"');
  });

  it(".env.example 有这一键的文档行（显式空值，env:init 会补进已有检出）", () => {
    const example = readFileSync(
      fileURLToPath(new URL("../.env.example", import.meta.url)),
      "utf8",
    );
    expect(example).toMatch(/^PIP_INDEX_URL=""/m);
  });
});

describe("网络步进度可见（双击窗口不再静默）", () => {
  /* 现场：run-local 引导第 6 步「set-up comfy cli」长时间零输出，慢与挂死长得
   * 一样（pip 步骤超时预算 600s/1800s，输出全被捕获进日志）。修法的形态钉住： */
  it("runStep 默认直通窗口，捕获只留给解析输出的本地步（源码扫描）", () => {
    const code = readFileSync(SCRIPT, "utf8");
    expect(code).toContain('stdio: "inherit"');
    // 默认直通：签名缺省即 stream = true，网络步无需逐个传参。
    expect(code).toMatch(/\{ stream = true \} = \{\}/);
    // 捕获档显式点名的本地步恰好两处：pip show 与 pip index versions（要解析 stdout）。
    const captures = code.match(/\n\s+\{ stream: false \},\n/g) ?? [];
    expect(captures).toHaveLength(2);
    expect(code).toContain('"pip", "show", "comfy-cli"');
    expect(code).toContain('"pip", "index", "versions"');
  });

  it("每步有开始/完成/超时三段回显，超时话术带换源出口（源码扫描）", () => {
    const code = readFileSync(SCRIPT, "utf8");
    expect(code).toContain("function sayConsole");
    expect(code).toMatch(/执行中（预算最长/);
    expect(code).toMatch(/完成（用时/);
    expect(code).toMatch(/超时（\$\{budgetSec\}s 未返回）/);
    // 超时的下一步动作必须出现在同一句里：换源键名与官方源回退。
    const timeoutSite = code.indexOf("未返回）—— 多为网络问题");
    expect(timeoutSite).toBeGreaterThan(-1);
    expect(code.slice(timeoutSite, timeoutSite + 220)).toContain("PIP_INDEX_URL");
    expect(code.slice(timeoutSite, timeoutSite + 220)).toContain("pypi.org/simple");
  });

  it("启动引导对第 6 步的提示念出日志路径（ps1 侧一句）", () => {
    const ps1 = readFileSync(
      fileURLToPath(new URL("../scripts/devtools/prepare-local-run.ps1", import.meta.url)),
      "utf8",
    );
    expect(ps1).toContain("comfy-cli-setup.log");
    expect(ps1).toContain("每一步的开始/结束与用时都会打在本窗口");
  });
});
