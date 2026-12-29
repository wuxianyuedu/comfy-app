// 工具链自证的判据（原 `tests/ci-toolchain-selfcheck.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：浏览器安装命令行 / 执行入口 / 注入面 / JS 入口。
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runPlaywrightInstall } from "../../scripts/ci/ci-toolchain-selfcheck.mjs";
import { findPnpm } from "../../scripts/ci/ci-toolchain-pnpm.mjs";
import { BROWSER_PACKAGES } from "../../scripts/ci/ci-toolchain-browser.mjs";
import { ROOT, read } from "../helpers/ci-toolchain-fixtures";

/**
 * 「浏览器安装」那一步的命令行（那次改动，自托管节点首次真跑到 E2E）。`findPnpm()` 交的 `args`
 * 是「**探一趟**」形态（`-File pnpm.ps1 -v`），照它拼真跑成 `pnpm -v exec playwright install …`：只打印版本、退 0，
 * 浏览器一个没装 ⇒ 这一步报绿而 E2E 照旧说二进制不在（比直接红更难查）。故另交 `prefixArgs`（去掉探针、含完整宿主前缀），真命令一律用它。
 */
describe("工具链自证：浏览器安装的命令行（那次改动）", () => {
  const hostPrefix = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "/bin/pnpm.PS1"];

  it("真命令里**不带**探针参数 `-v`（带上就变成「只打版本、什么都不装」）", () => {
    const calls: Array<Array<string>> = [];
    const r = runPlaywrightInstall({
      find: () => ({
        command: "/host/pwsh.EXE",
        prefixArgs: hostPrefix,
        args: [...hostPrefix, "-v"],
        out: "12.4.1",
        ok: true,
      }),
      exec: (_cmd, args) => {
        calls.push(args);
        return { ok: true, out: "installed" };
      },
    });
    expect(r.ok).toBe(true);
    expect(calls.length).toBe(1);
    const args = calls[0] ?? [];
    /* 这一条是**反向复算**的那一半：把 `prefixArgs` 换回 `args`，这里当场红。 */
    expect(args, "命令行里混进了探针参数 -v").not.toContain("-v");
    /* 装哪几件从 `BROWSER_PACKAGES` 取，**不在这里抄一份** —— 抄一份就成了第二处
     * 「这一步装什么」的定义，换成只装 headless shell 时它不会跟着变（本笔正是这么
     * 改的，而这一条当场红了一次）。 */
    expect(args).toEqual([...hostPrefix, "exec", "playwright", "install", ...BROWSER_PACKAGES]);
  });

  it("宿主前缀一件不少（少了就变成「拿 .ps1 当可执行文件起」）", () => {
    const seen: Array<[string, Array<string>]> = [];
    runPlaywrightInstall({
      find: () => ({
        command: "/host/pwsh.EXE",
        prefixArgs: hostPrefix,
        args: [...hostPrefix, "-v"],
        out: "12.4.1",
        ok: true,
      }),
      exec: (cmd, args) => {
        seen.push([cmd, args]);
        return { ok: true, out: "" };
      },
    });
    expect(seen[0]?.[0]).toBe("/host/pwsh.EXE");
    for (const one of hostPrefix) {
      expect(seen[0]?.[1]).toContain(one);
    }
  });

  it("pnpm 不可用时如实说，且**不去起**任何进程", () => {
    let ran = false;
    const r = runPlaywrightInstall({
      find: () => ({
        command: "pnpm",
        prefixArgs: [],
        args: ["-v"],
        out: "",
        ok: false,
      }),
      exec: () => {
        ran = true;
        return { ok: true, out: "" };
      },
    });
    expect(r.ok).toBe(false);
    expect(r.out).toContain("pnpm 不可用");
    expect(ran, "pnpm 都没探到还去起进程").toBe(false);
  });

  it("装的是这一档真正要的那一件（多下的那件 205 MB 正是超时的那个）", () => {
    /* 判的是「装了哪几件」，两个方向都要钉住：少了 `chromium-headless-shell` ⇒ headless 档报
     * `Executable doesn't exist`；多了 `chromium` ⇒ 多下 `chrome-win64.zip` 205 MB（headless shell
     * 才 120 MB），实测这台节点因此拉到 120s 超时（`cnb-g9d-1k515kvrq`），这一步红、
     * `E2E 关键流程` 一步都跑不到。本仓 `playwright.config.ts` 只有一个 headless project ⇒ 只需后者。 */
    let args: Array<string> = [];
    runPlaywrightInstall({
      find: () => ({
        command: "pnpm",
        prefixArgs: [],
        args: ["-v"],
        out: "",
        ok: true,
      }),
      exec: (_cmd, a) => {
        args = a;
        return { ok: true, out: "" };
      },
    });
    expect(args).toContain("chromium-headless-shell");
    expect(
      args,
      "又把 `chromium`（205 MB 那件）加回来了 —— 本档只有一个 headless project，用不到它，" +
        "而它正是这台节点上超时的那一件",
    ).not.toContain("chromium");
    /* 复验判的那一件必须在装的那一串里 —— 否则「装上」与「判过」指着两件不同的东西
     * （判据会一直红，而东西其实装了）。 */
    const src = readFileSync(path.join(ROOT, "scripts", "ci/ci-toolchain-browser.mjs"), "utf8");
    for (const pkg of BROWSER_PACKAGES) {
      expect(src, `复验找的形状与 BROWSER_PACKAGES 对不上：${pkg}`).toContain(
        pkg.replaceAll("-", "_"),
      );
    }
  });
});
describe("工具链自证：执行入口走的是这份脚本（那次改动 起执行者在 GA daily.yml）", () => {
  it("那一步走的是这份脚本，不再手写就地 PowerShell", () => {
    const daily = read(".github/workflows/daily.yml");
    expect(
      daily,
      "GA daily.yml 里没有 `node scripts/ci/ci-toolchain-selfcheck.mjs` —— 浏览器安装 step 的执行者丢了",
    ).toContain("node scripts/ci/ci-toolchain-selfcheck.mjs");
    // 老形态的两件特征：就地 winget、就地递归找安装根。
    expect(daily).not.toContain("winget install");
    expect(daily).not.toContain("Get-ChildItem");
    /* 反向登记：CNB 侧的执行面已随 那次改动 退役，脚本不许再在 `.cnb.yml` 里被执行 ——
     * 谁把它加回去，等于把自托管 Windows 那一跳悄悄接回来。 */
    expect(
      read(".cnb.yml"),
      "`.cnb.yml` 又在执行 ci-toolchain-selfcheck —— 那次改动 起它的执行者在 GA daily.yml",
    ).not.toContain("node scripts/ci/ci-toolchain-selfcheck.mjs");
  });
});
/**
 * 「注入面只堵了一半」的结构判据（那次改动）。`installPython` 是**三条按序**的通道，而注入面
 * 此前按「用例传了什么」攒 —— 漏一个那半就直取模块实现：只注入 `run` 时 `viaScoop` 自己起
 * `spawnSync("scoop", …)` 并用模块内 `findExeUnder` 读真 fs。按**源码结构**判（按用例数要维护一张会过期的名单），只要通道内出现直取模块级实现就红。
 */
describe("工具链自证：安装通道的注入面按结构判（那次改动）", () => {
  const script = readFileSync(path.join(ROOT, "scripts", "ci/ci-toolchain-python.mjs"), "utf8");

  it("`installPython` 的注入面覆盖每条通道会伸出去的东西", () => {
    for (const one of [
      "run: runCmd = run",
      "env = process.env",
      "existing =",
      "findExe =",
      "findExeUnder: findUnder =",
      "listDirs =",
      "mkdir =",
      "download =",
      "unzip =",
      "cwd = process.cwd()",
    ]) {
      expect(script, `installPython 的参数表里没有 \`${one}\``).toContain(one);
    }
  });

  it("通道壳把注入面透传下去，而不是在内部直取模块级实现", () => {
    /* `viaScoop` 曾经直接用模块内的 `findExeUnder` —— 注入的 `findExe` 管不到它，
     * 于是「scoop 报成功」那条结论随宿主上有没有 Python 而变。 */
    const pythonSupport = readFileSync(
      path.join(process.cwd(), "scripts/ci/ci-toolchain-python-support.mjs"),
      "utf8",
    );
    const scoop = pythonSupport.slice(
      pythonSupport.indexOf("function viaScoop("),
      pythonSupport.indexOf("function viaEmbed("),
    );
    expect(scoop, "viaScoop 没有接 findExeUnder 注入面").toContain("findExeUnder");
    expect(
      /(?<![.\w])findExeUnder\s*\(/.test(scoop.replace(/findExeUnder:\s*findExe/, "")),
      "viaScoop 又直接调了模块级的 findExeUnder（读真 fs）：注入面形同虚设",
    ).toBe(false);

    /* `listDirs` 是 `wingetCandidates` 的第二个参数：漏传它，那一步会真去列盘上目录。 */
    const shell = script.slice(
      script.indexOf("function viaWinget("),
      script.indexOf("function installViaWinget("),
    );
    expect(shell, "viaWinget 没把 listDirs / existing 透传给实现").toContain("listDirs");
    expect(shell).toContain("existing");
  });

  it("Windows 分支的每个调用点都带 noExternalAction()", () => {
    /* 只判 **Windows** 分支：POSIX 那条只经 `run` 起包管理器，没有网络与解压
     * 那两截 —— 只注入 `run` 在那里是真的够，判它等于误报。
     * 扫**整个目录**而不是本文件：这一族已按 describe 组拆成多份，`installPython(`
     * 的调用点可能落在别的文件里（原判据的「本文件」语义随之失效）。 */
    const self = readdirSync(import.meta.dirname)
      .filter((name) => name.endsWith(".test.ts"))
      .map((name) => readFileSync(path.join(import.meta.dirname, name), "utf8"))
      .join("\n");
    const calls = [...self.matchAll(/installPython\(\{(?<args>[\s\S]*?)\n\s{0,6}\}\);/g)].map(
      (m) => m.groups?.["args"] ?? "",
    );
    const winCalls = calls.filter((args) => args.includes("...noExternalAction"));
    expect(winCalls.length, "没扫到 Windows 分支的调用点，判据失效了").toBeGreaterThan(1);
    expect(
      calls.some((args) => args.includes('platform: "linux"')),
      "POSIX 分支的调用点不见了（判据的另一半）",
    ).toBe(true);
  });
});
/**
 * 「工具链自证」的 pnpm 那一格（那次改动）。自托管 Windows 节点首跑就红在 `pnpm 不可用`，而同一台机上 `pnpm install` 跑得好好的 ⇒ 整条流水线停在不成立的结论上（后 30 个 stage 全 skipped）。
 * 根因是裸名字交给 CreateProcess：corepack 的三种落盘形态 Node 一个都起不来 —— 无扩展名 shim 是 `#!/usr/bin/env node`（libuv 不解析 shebang）、`.cmd` 只有 cmd.exe 认（`EINVAL`）、只有 `.ps1` 要 PowerShell 宿主。
 * 故判「按 PATH × 扩展名解析、取第一个真能起的形态」（与 `whichCommand()` 同一套）；下判 `.ps1` 能被找到并给出可 spawn 的命令。
 */
/**
 * 工具链自证那一格与主判据的**形态选择必须一致**（那次改动）。`findPnpm()` 刻意不 import 仓库内
 * 模块（理由见文件头：要能在「Node 模块链还没被证明可用」的机器上给出可读输出），所以「包真身 JS
 * 入口优先」两边各有一份实现；漂移是**静默的** —— 一边走 `process.execPath` + 入口、另一边继续起 PowerShell 宿主，两边都绿，只是后者每条命令多付一次宿主冷启动。
 */
describe("工具链自证：pnpm 优先跑包真身的 JS 入口（那次改动）", () => {
  /** 造一个「只有垫片 + 包真身」的落点（Windows 现场的形状）。 */
  function makePnpmDropIn(opts: { bin: unknown; entryName: string }) {
    const dir = mkdtempSync(path.join(tmpdir(), "pnpm-js-entry-"));
    const pkgDir = path.join(dir, "node_modules", "pnpm");
    mkdirSync(path.join(pkgDir, "bin"), { recursive: true });
    writeFileSync(
      path.join(pkgDir, "package.json"),
      JSON.stringify({ name: "pnpm", version: "12.4.1", bin: opts.bin }),
    );
    const entry = path.join(pkgDir, opts.entryName);
    writeFileSync(entry, '#!/usr/bin/env node\nprocess.stdout.write("12.4.1\\n");\n');
    // PATH 上那三个垫片（Node 一个都起不来）
    writeFileSync(path.join(dir, "pnpm"), "#!/bin/sh\nexit 0\n");
    writeFileSync(path.join(dir, "pnpm.CMD"), "@ECHO off\r\n");
    writeFileSync(path.join(dir, "pnpm.PS1"), "Write-Output '12.4.1'\n");
    return { dir, entry };
  }

  it("垫片都在、包真身也在：选中 node + 入口，而不是 `.ps1` 宿主", () => {
    const { dir, entry } = makePnpmDropIn({
      bin: "./bin/pnpm.cjs",
      entryName: "bin/pnpm.cjs",
    });
    const r = findPnpm({
      platform: "win32",
      env: { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" },
      // 宿主**在**：这一格要证明的是「即使宿主可用也不走它」
      host: () => "/host/pwsh.EXE",
      probeRun: (cmd, args) => ({ command: cmd, args, out: "12.4.1" }),
    });
    expect(r.ok).toBe(true);
    expect(r.command).toBe(process.execPath);
    expect(r.prefixArgs).toEqual([entry]);
    expect(r.out).toBe("12.4.1");
  });

  it("`bin` 指向原生二进制时改用同包的 Corepack 入口（bin/pnpm.mjs）", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pnpm-js-entry-native-"));
    const pkgDir = path.join(dir, "node_modules", "pnpm");
    mkdirSync(path.join(pkgDir, "bin"), { recursive: true });
    writeFileSync(
      path.join(pkgDir, "package.json"),
      JSON.stringify({ name: "pnpm", bin: { pnpm: "pnpm" } }),
    );
    writeFileSync(path.join(pkgDir, "pnpm"), Buffer.from([0x4d, 0x5a, 0x90, 0x00]));
    const mjs = path.join(pkgDir, "bin", "pnpm.mjs");
    writeFileSync(mjs, '#!/usr/bin/env node\nprocess.stdout.write("12.4.1");\n');
    const r = findPnpm({
      platform: "win32",
      env: { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" },
      host: () => "/host/pwsh.EXE",
      probeRun: (cmd, args) => ({ command: cmd, args, out: "12.4.1" }),
    });
    expect(r.command).toBe(process.execPath);
    expect(r.prefixArgs).toEqual([mjs]);
  });

  it("`bin` 指向 Corepack 的**占位文本**（首行是 `#` 注释）时，同样改用 bin/pnpm.mjs（那次改动）", () => {
    /* 本机现场：`…\corepack\v1\pnpm\<ver>\pnpm` 在 `install.js` 跑过之前只是占位文件，
     * 第一行是一条 `#` 注释（**不是** shebang）。它两个字节都可打印 ⇒ 「像脚本」⇒
     * 从前会被当成交付形态选中，于是每条 pnpm 门禁都退 1（node 解析出 `SyntaxError`），
     * 而那一行读数会把自己报成 `[OK]`。与 `executable-resolve.ts` 那一侧同一条规则、
     * 同一份现场 —— 两份实现各判一次，是因为这一格不许 import 仓库内模块。 */
    const dir = mkdtempSync(path.join(tmpdir(), "pnpm-js-entry-placeholder-"));
    const pkgDir = path.join(dir, "node_modules", "pnpm");
    mkdirSync(path.join(pkgDir, "bin"), { recursive: true });
    writeFileSync(
      path.join(pkgDir, "package.json"),
      JSON.stringify({ name: "pnpm", bin: { pnpm: "pnpm" } }),
    );
    writeFileSync(
      path.join(pkgDir, "pnpm"),
      "# pnpm's native binary replaces this file during installation.\n" +
        "# Until then this hands over to ./bin/pnpm.mjs.\n",
    );
    const mjs = path.join(pkgDir, "bin", "pnpm.mjs");
    writeFileSync(mjs, '#!/usr/bin/env node\nprocess.stdout.write("12.4.1");\n');
    const r = findPnpm({
      platform: "win32",
      env: { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" },
      host: () => "/host/pwsh.EXE",
      probeRun: (cmd, args) => ({ command: cmd, args, out: "12.4.1" }),
    });
    expect(r.ok).toBe(true);
    expect(r.command).toBe(process.execPath);
    expect(r.prefixArgs).toEqual([mjs]);
  });
});
