/** 提交门槛自检：黑盒跑 `scripts/gates/check-file-structure.cjs`（子进程 = pre-commit 的 `node scripts/*.cjs` + cwd 定位扫描根），
 * 钉的是「入口/结构硬规则真阻断提交」而非只写在文档里（launch-and-build.md §8）。坐标：R7/R8 禁 .bat/.cmd/.vbs、
 * 中文 .ps1 必须 UTF-8 BOM（cmd/PS5.1 走 GBK 必乱码，#23）；R9 根目录禁 .ps1 双击入口（#29）；R10 注释禁历史流水（#46）；
 * R11 代理约定名 src/proxy.ts（#489）；R12 src/ 禁控制字符（NUL 会让 git/diff/grep 判成二进制）；R5 超 900 行即阻断、
 * 扫全 `src/` 不分层（#536 / #575 / #1811）。 */
// 本用例把下列路径拼出来读（不是 import），显式登记给「受影响用例」增量面（§13.5.8）：
// @affected-source src-tauri/
// @affected-source public/splash.html
// @affected-source src/app/layout.tsx
// @affected-source drizzle/
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firstRunnableOrEmpty } from "../src/lib/process/probe-exe";
import { pythonCandidates } from "../src/lib/process/python-candidates";
import { copyGateDeps } from "./helpers/gate-repo";
import { stripComments } from "./helpers/strip-comments";
/**
 * 外来值（`JSON.parse` 的结果 / `execFileSync` 抛出的对象）一律先落 `unknown`：
 * 过这道守卫拿到宽松对象视图，再逐字段 `typeof` 收窄才使用，不用类型断言。
 */
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** 「这台机器上有没有某个解释器」的候选表与探测参数 —— 顺序取自各自判据，本文件不抄第二份。
 * `powershell` 在前：Windows PowerShell 5.1 每台 Windows 都有，`pwsh`(7) 是可选安装；反过来先试 `pwsh` 只会在
 * 装了 7 的机器上多起一次进程。`python` 那条走 `pythonCandidates()`（平台差异在原处回答，见那份模块头注）。 */
/* SAFETY: 类型断言已复核 */
const POWER_SHELL_CANDIDATES = ["powershell", "pwsh"] as const;
/** 探测与真跑共用同一条参数形态：探测要回答的正是「这条形态跑得通吗」。 */
const POWER_SHELL_PROBE_ARGS = ["-NoProfile", "-Command", "exit 0"];
/** 本组用例的条数（`env` 档跳过的登记表里记的就是这个数，见
 * `tests/conditional-skip-registry.test.ts`）。改动这一组时同批改那里。 */
const PS_SKIP_COUNT = 6;
const PYTHON_CANDIDATES = pythonCandidates();
/** 同 `POWER_SHELL_PROBE_ARGS`：探测用的就是真跑那一条（`-c` 是最小的可执行语句）。 */
const PYTHON_PROBE_ARGS = ["-c", "import sys; sys.exit(0)"];

const SCRIPT = join(process.cwd(), "scripts", "gates/check-file-structure.cjs");
// 构建前置守卫：断言它真的能认出「路径落在本仓库 src-tauri\target\ 下的 app.exe」，
// 而不是把同名的无关进程（如别处的 app.exe）当成目标壳误杀。
const GUARD = join(process.cwd(), "tools", "scripts", "Build-Guard.ps1");
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

let workdir = "";

function run(): { code: number; output: string } {
  return runWith([]);
}

/** 「这台机器上有没有某个解释器」的判据收在 `src/lib/process/probe-exe.ts`：要「起得来**且**解释得了参数」——
 * 旧写法只认 spawn 抛没抛错，盘上一个同名的别的可执行文件 spawn 得起来却把 `-NoProfile` 当自己的参数退 2，
 * 被判成在场 ⇒ 用例照跑、断言等满 20s 以超时红，一句「这台机器判不了」记成了「判据红了」（ISSUE #2316）。
 * 搬到地基层是复用不是搬屋：`scripts/lib/python-probe.mjs` 与 `python-resolve.ts` 同用一条判据，
 * `tests/skip-probe-readings-gate` 守「探不到时打逐候选读数」；本文件两处调用点走同一入口。 */

/** 带参数的调用（R5 的翻闸断头用例要传 `--update` 正面证明它不存在，规范 §12.6）。 */
function runWith(args: Array<string>): { code: number; output: string } {
  try {
    const output = execFileSync(
      process.execPath,
      [join(workdir, "scripts", "gates", "check-file-structure.cjs"), ...args],
      { cwd: workdir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return { code: 0, output };
  } catch (error) {
    const fields = isRecord(error) ? error : null;
    const status = fields?.["status"];
    const stdout = fields?.["stdout"];
    const stderr = fields?.["stderr"];
    return {
      code: typeof status === "number" ? status : 1,
      output: `${typeof stdout === "string" ? stdout : ""}${typeof stderr === "string" ? stderr : ""}`,
    };
  }
}

beforeEach(() => {
  workdir = mkdtempSync(join(tmpdir(), "structure-gate-"));
  /* 沙箱布局镜像真实仓库（#3930）：判据在 `scripts/gates/`，它的 `../file-structure-rules.cjs`、
   * `../ci/ci-log.mjs` 等 `../` 依赖由 copyGateDeps 落回 `scripts/`，不越过沙箱根。 */
  mkdirSync(join(workdir, "scripts", "gates"), { recursive: true });
  copyFileSync(SCRIPT, join(workdir, "scripts", "gates", "check-file-structure.cjs"));
  /* 判据走 `require("./gate-scan-read.cjs")` 取共用读取器（容错遍历，口径见该文件头）：临时仓库只放被测那一份时
   * 是 `MODULE_NOT_FOUND`，红得像「判据坏了」，实际是夹具少带一个文件。本用例不在 `defineGateRepo` 的靶子里
   *（§11.16.1 要求 `tmpdir()` + 从 `workdir` 拉脚本 + 不 import 共享件三条同时成立；这里造的是「缓冲内容」、也没
   * 从工作区拉脚本），所以自己调 `copyGateDeps` 补齐同目录依赖 —— 与夹具内那一层同一件事。 */
  copyGateDeps(join(workdir, "scripts", "gates", "check-file-structure.cjs"));
  // 脚本无条件扫描 src/（R1-R6 规则），临时工作区必须存在该目录
  mkdirSync(join(workdir, "src"));
  mkdirSync(join(workdir, "tools", "build"), { recursive: true });
  /* R13 的默认前提：src/lib 存在（判据只看它的顶层条目）。临时工作区不带它时
   * R13 整块跳过 —— 那些 R5 棘轮用例要的是「无 R13 噪声」，所以这里把目录建出来，
   * 不往里放任何东西（空目录既不违反 R13，也不触发 R14）。 */
  mkdirSync(join(workdir, "src", "lib"), { recursive: true });
  /* R11 的默认前提：Next 16 代理约定文件在 src/ 根。真实仓库里它一直在，
   * 所以「干净工作区放行」这类基线用例必须带上它，否则测的不是真实形态。 */
  writeFileSync(join(workdir, "src", "proxy.ts"), "export function proxy() {}\n");
});

afterEach(() => {
  rmSync(workdir, { recursive: true, force: true });
});

describe("check-file-structure.cjs（提交门槛）", () => {
  it("干净的工作区放行", () => {
    writeFileSync(
      join(workdir, "scripts", "ok.ps1"),
      Buffer.concat([BOM, Buffer.from('Write-Host "中文提示"\n')]),
    );
    const { code, output } = run();
    expect(output).toContain("[ok] 文件结构硬规则");
    expect(code).toBe(0);
  });

  it("R9：根目录新增 .ps1 双击入口被阻断（ISSUE #29）", () => {
    writeFileSync(
      join(workdir, "start-web.ps1"),
      Buffer.concat([BOM, Buffer.from('Write-Host "启动"\n')]),
    );
    const { code, output } = run();
    expect(code).toBe(1);
    expect(output).toContain("R9");
    expect(output).toContain("start-web.ps1");
  });

  it("R9：tools/start/ 下的入口放行（入口归位不误伤）", () => {
    mkdirSync(join(workdir, "tools", "start"), { recursive: true });
    writeFileSync(
      join(workdir, "tools", "start", "start-web.ps1"),
      Buffer.concat([BOM, Buffer.from('Write-Host "启动"\n')]),
    );
    const { code, output } = run();
    expect(output).toContain("[ok] 文件结构硬规则");
    expect(code).toBe(0);
  });

  it("R9：根目录的非 .ps1 文件不受约束（配置/文档照旧）", () => {
    // R9 只针对双击入口，不收紧根目录的工程配置与文档
    writeFileSync(join(workdir, "package.json"), "{}\n");
    writeFileSync(join(workdir, "README.md"), "# demo\n");
    const { code, output } = run();
    expect(output).toContain("[ok] 文件结构硬规则");
    expect(code).toBe(0);
  });

  it("R9：根目录的 git 临时状态文件被阻断（ISSUE #1586）", () => {
    // 实测形态：`.merge_msg` 曾随一次 squash 合并进 master（27 行合并说明）。
    // 名字不区分大小写，带不带前导点都认 —— 这一族唯一的稳定特征就是名字。
    for (const name of [".merge_msg", "MERGE_MSG", "SQUASH_MSG", "COMMIT_EDITMSG"]) {
      rmSync(join(workdir, name), { force: true });
      writeFileSync(join(workdir, name), "合并说明\n");
      const { code, output } = run();
      expect(code, `${name} 应被阻断`).toBe(1);
      expect(output).toContain("R9");
      expect(output).toContain("git 临时状态文件");
      expect(output).toContain(name);
    }
  });

  it("R9：同名的工程配置不受约束（判据认名不认后缀之外的形态）", () => {
    // 反面对照：判据是「名字在这一族里」而不是「根目录有额外文件」。
    // 曾经存在的 `.merge_msg` 被删掉之后，仓库里别的根文件一个都不该被牵连。
    writeFileSync(join(workdir, "merge-msg-notes.md"), "设计说明\n");
    /* 这份夹具的名字**跟着现役格式化器走**：prettier 已随 #2541 移出依赖，留着一个
     * `.prettierignore` 就是给这条对照造一份「已经不存在的防线」的现场（ISSUE #2603
     * 第 3 条数到的四处之一）。R9 判的是「同名的工程配置放行」，与后缀无关，
     * 所以换成 `.oxfmtrc.json` 判的还是同一件事。 */
    writeFileSync(join(workdir, ".oxfmtrc.json"), '{"ignorePatterns":[]}\n');
    const { code, output } = run();
    expect(output).toContain("[ok] 文件结构硬规则");
    expect(code).toBe(0);
  });

  it("R7：新增 .bat 入口被阻断", () => {
    writeFileSync(join(workdir, "scripts", "foo.bat"), "@echo off\r\n");
    const { code, output } = run();
    expect(code).toBe(1);
    expect(output).toContain("R7");
    expect(output).toContain("scripts/foo.bat");
  });

  it("R7：.cmd 与 .vbs 同样被阻断", () => {
    writeFileSync(join(workdir, "tools", "b.cmd"), "@echo off\r\n");
    writeFileSync(join(workdir, "start-tauri.vbs"), "WScript.Quit\r\n");
    const { code, output } = run();
    expect(code).toBe(1);
    expect(output).toContain("tools/b.cmd");
    expect(output).toContain("start-tauri.vbs");
  });

  it("R8：含中文但无 BOM 的 .ps1 被阻断", () => {
    writeFileSync(join(workdir, "tools", "build", "bad.ps1"), 'Write-Host "中文提示"\n');
    const { code, output } = run();
    expect(code).toBe(1);
    expect(output).toContain("R8");
    expect(output).toContain("tools/build/bad.ps1");
  });

  it("R8：纯 ASCII 的 .ps1 不强制 BOM（不制造无谓噪音）", () => {
    writeFileSync(join(workdir, "tools", "build", "ascii.ps1"), 'Write-Host "hello"\n');
    const { code, output } = run();
    expect(code).toBe(0);
    expect(output).not.toContain("R8");
  });

  it("R8：带 BOM 的中文 .ps1 放行", () => {
    const content = Buffer.concat([BOM, Buffer.from('Write-Host "桌面版自检"\n')]);
    writeFileSync(join(workdir, "tools", "build", "good.ps1"), content);
    const { code } = run();
    expect(code).toBe(0);
  });

  // ── R10：注释里的「历史流水」(ISSUE #46 / 规范 12.4.2 / 反模式表 G4) ──
  // 三类标记都是「哪一批改动留下的」，git log 天然可查，写进注释会随代码
  // 搬迁过期失真（改过一次的代码上仍挂着三个月前的编号）。
  describe("R10：注释里的历史流水被阻断（ISSUE #46）", () => {
    const writeSrc = (name: string, body: string) => {
      mkdirSync(join(workdir, "src"), { recursive: true });
      writeFileSync(join(workdir, "src", name), body);
    };

    it("改动编号 R-ardot114 被阻断", () => {
      writeSrc("a.ts", "// R-ardot114 (2026-08-17): SSE 心跳\nexport const a = 1;\n");
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("R10");
      expect(output).toContain("R-ardot114");
    });

    it("短编号 R83 与批次号 T12-3 被阻断", () => {
      writeSrc("b.ts", "/* 2026-08-13 R83: 失败面板 */\n/* T12-3 抽离 */\nexport const b = 2;\n");
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("R83");
      expect(output).toContain("T12-3");
    });

    it("模式码里的 R+数字（R2VA / R2V）不是改动编号，放行（#4999）", () => {
      /* HISTORY_TAG 曾把模式码 R2VA 误读成改动编号 `R2`（\bR\d+ 后面没有
         边界约束）。音视频模式落地后，注释里合法出现 R2VA / R2V 这类
         模式码应当放行；真编号后面跟的是标点或空白，加尾边界后两者可分。 */
      writeSrc(
        "f.ts",
        [
          "/* 音视频档（T2VA / FLF2VA / R2VA，ISSUE #4999）按视频处理 */",
          'export const mode = "R2VA";',
          "// R2V 是参考图生视频的模式码",
          "export const b = 4;",
        ].join("\n"),
      );
      const { code, output } = run();
      expect(code).toBe(0);
      expect(output).not.toContain("R10");
    });

    it("只写当前 Why（无日期无编号）的注释放行", () => {
      writeSrc("c.ts", "// SSE 心跳：防止 Nginx 60s 空闲断开。\nexport const c = 3;\n");
      const { code } = run();
      expect(code).toBe(0);
    });

    it("代码里的日期字面量不属于注释流水，放行", () => {
      writeSrc(
        "d.ts",
        'export const SINCE = "2026-08-17";\nexport const KEY = `wfdetail:R6:v2`;\n',
      );
      const { code } = run();
      expect(code).toBe(0);
    });

    it("块注释的续行（不以 * 开头）同样被扫 —— JSX 注释里的编号不再漏网", () => {
      /* 只按行首形态判会把「块内顶格书写 / JSX 注释块里的多行说明」整段漏掉：
         实测 src/ 里有 3 行 `R-ardot` / 日期标记长期如此（WorkflowWirePortRows
         与 ImageGenerationPanel 的多行 JSX 注释块）。 */
      writeSrc(
        "e.tsx",
        [
          "export const A = () => (",
          "  <div>",
          "    {/* 步骤 2：模型",
          "  R-ardot89: 只显示当前 type 下有工作流的模型标签。 */}",
          "  </div>",
          ");",
          "",
        ].join("\n"),
      );
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("R10");
      expect(output).toContain("R-ardot89");
    });

    it("对反模式表的交叉引用（反模式 T5 / §14 T5）不算流水，放行", () => {
      /* 块注释续行放宽之后，「反模式 T5」这类**当前有效的指路**会和任务批次号
         的裸 `T11` 撞形；放宽的判据必须显式排除它，否则会逼人删掉有用的交叉引用。 */
      mkdirSync(join(workdir, "src", "app"), { recursive: true });
      writeFileSync(
        join(workdir, "src", "app", "globals.css"),
        [
          "/* ── CodeBlock：行号列 + 代码列 ──",
          "   违反规范 03 §3.5（反模式 T5：CSS 注入走静态文件）,",
          "   同类见 §14 的 T12。 */",
          ".a { color: red; }",
          "",
        ].join("\n"),
      );
      const { code, output } = run();
      expect(code).toBe(0);
      expect(output).not.toContain("R10");
    });

    it("样式文件（.css）里的流水注释同样被阻断", () => {
      /* 只扫 TS 时 `.css` 是盲区，而样式块恰恰常被整段搬运 —— 收口前
         globals.css 里就有三处（编号 T10 / T11）长期未被发现。 */
      mkdirSync(join(workdir, "src", "app"), { recursive: true });
      writeFileSync(
        join(workdir, "src", "app", "globals.css"),
        "/* 沉浸式表面 — T11 */\n.a { color: red; }\n",
      );
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("R10");
      expect(output).toContain("globals.css");
    });

    it("样式文件里只写当前 Why 的注释放行", () => {
      mkdirSync(join(workdir, "src", "app"), { recursive: true });
      writeFileSync(
        join(workdir, "src", "app", "globals.css"),
        "/* 滚动条外观的唯一出口：三档取值各有出处 */\n.a { color: red; }\n",
      );
      const { code } = run();
      expect(code).toBe(0);
    });
  });

  // ── R11：Next 16 起代理约定名是 proxy（`middleware` 已废弃，ISSUE #489）──
  // 删文件与改回旧名都会「消掉警告」，但代价是代理落点一起消失 / 警告回流，
  // 所以两条都要在提交阶段拦下，而不是等构建期那条 deprecation 提示。
  describe("R11：Next 16 代理约定（ISSUE #489）", () => {
    const writeProxy = (rel: string) => {
      const abs = join(workdir, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, "export function proxy() {}\n");
    };

    it("src/proxy.ts 存在时放行（约定名不被 R2 kebab 规则误伤）", () => {
      writeProxy("src/proxy.ts");
      const { code, output } = run();
      expect(code).toBe(0);
      expect(output).not.toContain("R2");
    });

    it("缺少 src/proxy.ts 时阻断（代理落点被删，构建期不报错）", () => {
      rmSync(join(workdir, "src", "proxy.ts"));
      //（外层的 beforeEach 已建好该文件，这里模拟「被删掉」）
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("R11");
    });

    it("改回 src/middleware.ts 时阻断（Next 16 已废弃的约定名）", () => {
      writeProxy("src/middleware.ts");
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("R11");
    });

    it("约定文件被挪离 src/ 根时阻断（Next 不会加载，静默失效）", () => {
      writeProxy("src/app/proxy.ts");
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("R11");
    });

    it("同名的测试文件不算约定文件（src/proxy.test.ts 放行）", () => {
      // 判据读的是「摘掉扩展名与 `.test` 之后的 base」，不清理 `.test` 就会把
      // 放在约定文件旁边的那份用例判成「约定文件放错位置」—— 而测试文件既不会被
      // Next 加载，也就谈不上「静默丢失」。这条是实测撞出来的：给 proxy 补用例时
      // 直接被拦，而正确修法当时看起来只有「把测试挪去 tests/」这一种。
      writeProxy("src/proxy.test.ts");
      const { code, output } = run();
      expect(code).toBe(0);
      expect(output).not.toContain("R11");
    });
  });

  // ── R12：src/ 源码里不得内嵌控制字符（规范 §12.11）──
  // 判据来自真实事故：`lib/comfyui/markdown.ts`（ISSUE #1329 后迁到 `lib/markdown/`）曾用真 NUL 字节做占位符哨兵，
  // 于是 git / diff / grep / 编辑器都当二进制：`git diff` 只回「Binary files differ」、`grep -rn` 静默跳过。
  // 哨兵改可打印形式后，这条规则负责防回潮。
  describe("R12：源码内嵌控制字符被阻断（规范 §12.11）", () => {
    /* NUL 只能用**转义**写进用例源码——直接嵌一个真字节会把本测试文件自己也
     * 变成二进制（正是 R12 要拦的形态）。写进临时文件时才还原成真字节。 */
    const NUL = "\u0000";
    const writeSrc = (name: string, body: string) => {
      mkdirSync(join(workdir, "src"), { recursive: true });
      writeFileSync(join(workdir, "src", name), body);
    };

    it("内嵌 NUL 字节被阻断", () => {
      writeSrc("a.ts", `export const SENTINEL = "${NUL}CODE0${NUL}";\n`);
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("R12");
      expect(output).toContain("NUL");
    });

    it("制表符 / 换行 / 回车属于正常排版，放行", () => {
      writeSrc("b.ts", "export const a = 1;\r\n\tconst b = 2;\n");
      const { code, output } = run();
      expect(code).toBe(0);
      expect(output).not.toMatch(/^ {4}R12 /m);
    });

    it("正文里的**转义写法** `\\u0000` 是普通字符，放行", () => {
      // 关键区分：源码里写的是 6 个可见字符（反斜杠 + u0000），
      // 不是一个控制字节。要常量本身带 NUL 的场合（如果真有）才需要它，
      // 而那时文件依然是纯文本，git 与 grep 都读得动。
      writeSrc("c.ts", 'export const ESCAPED = "\\u0000";\n');
      const { code, output } = run();
      expect(code).toBe(0);
      expect(output).not.toMatch(/^ {4}R12 /m);
    });

    it("普通注释里的中文与 emoji 不是控制字符，放行", () => {
      writeSrc("d.ts", "// 哨兵 → 用可打印形式，别用真的 NUL 字节 ✅\nexport const d = 4;\n");
      const { code, output } = run();
      expect(code).toBe(0);
      expect(output).not.toMatch(/^ {4}R12 /m);
    });
  });

  /* ── R13/R14：src/lib 的域归属纪律（ISSUE #565 / 规范 §12.5.3）──
   * 价值全在「新增模块会被要求先回答归属」，而最容易的失效方式是「判定永远为绿」（如只看目录名、不递归看
   * 顶层文件）。所以这里既测「该拦的拦」、也测「豁免清单里的单例不被误伤」，还把「域目录名未登记」单独钉住：
   * 漏登记会让 R13 的归属判据形同虚设。 */
  describe("R13/R14：src/lib 子域纪律（规范 §12.5.3）", () => {
    const writeLib = (rel: string, body = "export const x = 1;\n") => {
      const abs = join(workdir, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, body);
    };

    it("根目录散放的普通模块被阻断", () => {
      writeLib("src/lib/orphaned-helper.ts");
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("R13");
      expect(output).toContain("src/lib/orphaned-helper.ts");
    });

    it("归入已登记子域后放行", () => {
      writeLib("src/lib/media/size-presets.ts");
      const { code, output } = run();
      expect(output).not.toContain("R13");
      expect(code).toBe(0);
    });

    it("未登记的子域目录被阻断（新增域要同时登记 DOMAINS 与覆盖率门槛）", () => {
      writeLib("src/lib/brand-new-domain/a.ts");
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("R14");
      expect(output).toContain("brand-new-domain");
    });

    it("根目录的测试伙伴文件跟着被测模块走（不因用例单独散放而红）", () => {
      writeLib("src/lib/utils.test.ts");
      const { code, output } = run();
      expect(output).not.toContain("R13");
      expect(code).toBe(0);
    });
  });

  // ── R5：超 900 行的文件即阻断（硬闸，ISSUE #536 立口径 / #575 加棘轮 / #1811 翻硬闸）──
  // 范围钉死为整个 `src/`、不分层不分文件类型：历史口径只扫 `src/components/*.tsx`，让最大的
  // `settings/SettingsPageView.tsx`(2499) 与 `lib/comfyui/lifecycle.ts`(1041) 都不设防。
  // 「只提醒」(#536) 挡不住新增长文件；#575 棘轮在 #1811 存量清零后收掉（只剩「手改 JSON 登记存量」
  // 这条中间态，§13.6.2），连带收掉 `baselineRev` 重数机制（#637）；翻闸后一份超限即退 1，无 `--update`。
  describe("R5：超 900 行的文件即阻断（ISSUE #536 / #575 / #1811）", () => {
    /** 造一个恰好 `lines` 行的源文件。 */
    const writeLines = (rel: string, lines: number) => {
      const abs = join(workdir, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, Array.from({ length: lines }, () => "// x").join("\n"));
    };

    it("src/app 下的超长视图即阻断（不再只是提醒）", () => {
      writeLines("src/app/(main)/settings/SettingsPageView.tsx", 901);
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("R5 超限文件");
      expect(output).toContain("src/app/(main)/settings/SettingsPageView.tsx");
      /* 报的是行数与阈值 —— 一个只打「建议拆分」的版本对作者没有可行动作。 */
      expect(output).toContain("901 行");
      expect(output).toContain("900");
    });

    it("src/lib 下的超长逻辑模块同判（不再只管 .tsx）", () => {
      writeLines("src/lib/comfyui/lifecycle.ts", 901);
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("src/lib/comfyui/lifecycle.ts");
    });

    it("src/components 下的超长文件照旧阻断（不因扩范围而丢）", () => {
      writeLines("src/components/studio/logs/LogPanel.tsx", 901);
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("src/components/studio/logs/LogPanel.tsx");
    });

    it("刚好 900 行不算超阈值（判据是「超过」而不是「达到」）", () => {
      writeLines("src/app/(main)/settings/SettingsPageView.tsx", 900);
      const { code } = run();
      expect(code).toBe(0);
    });

    /* ── 临近拆分提醒（ISSUE #3473）：≥800 进读数、不进 problems ──
     * 899 停着不提醒 = 等撞闸才知道要拆。边界与 infra 档那份同口径：
     * 提醒线 ≥800（800 整进、799 不进）、硬闸上界含 900（它不红但最该提醒）。 */
    describe("R5 临近拆分提醒（≥800 行，只读数不阻断；ISSUE #3473）", () => {
      it("850 行：退 0 且点名", () => {
        writeLines("src/lib/comfyui/lifecycle.ts", 850);
        const { code, output } = run();
        expect(code).toBe(0);
        expect(output).toContain("临近拆分提醒");
        expect(output).toContain("src/lib/comfyui/lifecycle.ts");
      });

      it("799 行不提醒、800 行整提醒（下边界）", () => {
        writeLines("src/lib/comfyui/lifecycle.ts", 799);
        expect(run().output).not.toContain("临近拆分提醒");
        writeLines("src/lib/comfyui/lifecycle.ts", 800);
        expect(run().output).toContain("临近拆分提醒");
      });

      it("900 行整：提醒在、阻断不在", () => {
        writeLines("src/lib/comfyui/lifecycle.ts", 900);
        const { code, output } = run();
        expect(code).toBe(0);
        expect(output).toContain("临近拆分提醒");
        expect(output).not.toContain("R5 超限文件");
      });

      it("测试文件不进提醒面（与 R5 同一张排除清单）", () => {
        writeLines("src/lib/comfyui/huge.test.ts", 850);
        const { code, output } = run();
        expect(code).toBe(0);
        expect(output).not.toContain("临近拆分提醒");
      });
    });

    it("测试文件不进扫描面（用例体量不是可维护性信号）", () => {
      writeLines("src/app/(main)/settings/hooks/use-settings-page.test.ts", 901);
      const { code, output } = run();
      expect(code).toBe(0);
      expect(output).not.toContain("R5 超限文件");
    });

    it("`.d.ts` 不进扫描面（类型声明不是实现）", () => {
      writeLines("src/lib/media/huge.d.ts", 901);
      const { code, output } = run();
      expect(code).toBe(0);
      expect(output).not.toContain("R5 超限文件");
    });

    /* ── 翻闸后的两条否定式：没有任何登记通道 ──
     *
     * 这两格是「硬闸」与「棘轮」的全部差别所在。它们**没有正面判据会盯**（判据
     * 本体不再写任何 JSON、也不再有基线），所以必须在这里正面钉住 —— 否则下一个
     * 人把 `--update` 与基线加回来，不会有任何一格变红。 */
    it("`--update` 这个出口**已经不存在**：既不落盘 JSON、也不放宽判定（断头用例）", () => {
      writeLines("src/lib/media/huge.ts", 1000);
      const { code } = runWith(["--update"]);
      /* `--update` 不再是已知旗标（脚本里连 ARGS 都不读了）。传它照判 —— 阻断。 */
      expect(code).toBe(1);
      /* 工作区里不许出现任何由本脚本写出的 JSON（旧形态的落点是
       * `.file-size-baseline.json`，在脚本同级）。 */
      expect(existsSync(join(workdir, ".file-size-baseline.json"))).toBe(false);
    });

    it("`--update` 被传进来时，R1–R12 照判（那是另一条车道，不跟着失效）", () => {
      /* 「翻闸」只该关掉 R5 的放宽通道，不该连结构硬规则本身一起放过：传 `--update` 走 R5 那条已删
       * 分支，但 R1–R12 的判定与参数无关。这一格防「有人把某规则挂进 ARGS 判断、顺手短路了主判定」——
       * 那种形态下前一条断头用例照样绿，红的是这一格。探针取 R9（根目录 .ps1 双击入口）而非 R1：
       * 实测脚本对根目录 .ps1 报的就是 R9，写 R1 会得到「断言的是另一条规则」的假绿。 */
      writeFileSync(
        join(workdir, "start-web.ps1"),
        Buffer.concat([BOM, Buffer.from('Write-Host "启动"\n')]),
      );
      const { code, output } = runWith(["--update"]);
      expect(code).toBe(1);
      expect(output).toContain("R9");
      expect(output).toContain("start-web.ps1");
      expect(existsSync(join(workdir, ".file-size-baseline.json"))).toBe(false);
    });

    it("基线文件在场也**不影响**判定（硬闸不认它，只看行数）", () => {
      /* 翻闸时最容易漏的一件事：把判定换成硬闸，却留着「先读基线」那一段 ——
       * 于是旧的基线文件（别人检出里还留着一份）会让判据的读数随文件内容变。
       * 这里正面钉住：放一份写满豁免的基线，判据照样阻断。 */
      writeLines("src/lib/media/huge.ts", 1000);
      writeFileSync(
        join(workdir, ".file-size-baseline.json"),
        JSON.stringify({
          threshold: 900,
          total: 1,
          files: { "src/lib/media/huge.ts": 9999 },
        }),
      );
      const { code, output } = run();
      expect(code).toBe(1);
      expect(output).toContain("R5 超限文件");
    });

    it("超限文件按行数降序报（先看最大那一份）", () => {
      writeLines("src/lib/media/small-overflow.ts", 901);
      writeLines("src/lib/media/big-overflow.ts", 1500);
      const { code, output } = run();
      expect(code).toBe(1);
      const idxBig = output.indexOf("src/lib/media/big-overflow.ts");
      const idxSmall = output.indexOf("src/lib/media/small-overflow.ts");
      expect(idxBig).toBeGreaterThan(-1);
      expect(idxBig).toBeLessThan(idxSmall);
    });
  });
});

describe("Build-Guard.ps1（构建前置守卫）", () => {
  /* 用例真实 spawn PowerShell（5.1 冷启动 + 造数据 + 收输出），单条常态就要
   * 3~4s；全量并行满载时 5s 默认超时偶发击穿（2026-09-13 两次）。整组放宽到
   * 20s——只影响本 describe，不掩盖其它文件的真实挂起。 */
  vi.setConfig({ testTimeout: 20_000 });
  /**
   * 复现并锁住「cargo 覆盖 target\release\app.exe 拒绝访问 (os error 5)」（规范 §5）：壳还在跑 →
   * 覆盖被拒 → 整轮编译白跑。判据是「进程 exe 路径落在本仓库 src-tauri\target\{release,debug}」，
   * 故用 PowerShell 打桩 Get-CimInstance、喂两类进程：本仓库 target 下的 app.exe（含大小写/相对段
   * 差异）必须命中；别处路径、或命令行恰含项目根但路径在外的 app.exe 必须不命中。 */
  // Windows PowerShell 5.1 与 7 都可用；非 Windows（Linux CI）没有 powershell，相关用例跳过，
  // 规则本身由 scripts/gates/check-file-structure.cjs 与本文件其它用例覆盖。
  // 「在场」必须由 `firstRunnableOrEmpty()` 判 —— 判据是「起得来**且**解释得了参数」（ISSUE #2316）：
  // 同名的别的可执行文件让这一格照跑，`spawnSync(candidate,["-NoProfile",…])` 退 2 ⇒ 守卫脚本 `HITS=`
  // 一个都不出现 ⇒ 等满 20s 以超时红、指不到真因；探不到时它打逐候选读数（区分「没装」与「名字被占」）。
  const psExe = firstRunnableOrEmpty({
    candidates: POWER_SHELL_CANDIDATES,
    probeArgs: () => POWER_SHELL_PROBE_ARGS,
    label: `PowerShell（本组 ${PS_SKIP_COUNT} 条用例按 env 档跳过）`,
    // 那一行是成品（`[probe]` 前缀与「不是通过」都由 `probe-exe.ts` 给全），这里只写出去 ——
    // 调用点再拼一次前缀会让终端上出现两个 `[probe]`。
    report: (line) => process.stdout.write(`${line}\n`),
  });

  // 结论在 stdout，守卫的日志（`Log` 被桩件改写到 stderr）要一起收，
  // 否则「回收陈旧桌面壳」「非交互构建」「正在运行的壳进程」这些可见出口断言不到。
  // PS 5.1 对重定向输出默认按系统 ANSI 代码页（zh-CN 为 GBK）编码中文，这里
  // 按 UTF-8 读必是乱码，故在会话内先强制 UTF-8（pwsh 7 本就 UTF-8，前置语句
  // 是无害重复；setter 在无控制台句柄的宿主可能抛错，吞掉即可）。
  const psUtf8Prelude =
    "try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}\n";
  const runGuard = (script: string): string => {
    const proc = spawnSync(
      psExe,
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psUtf8Prelude + script],
      { encoding: "utf8" },
    );
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    return `${proc.stdout ?? ""}${proc.stderr ?? ""}`;
  };

  // 打桩 Get-CimInstance（进程枚举）与 taskkill（回收）：验证筛选规则，也验证 ISSUE #412 的两条判据
  //（陈旧壳 / 非交互构建自动回收后继续；用户可能正开着应用才中止）—— 不真的动本机进程。
  // 造数据 `{ Id, Path, Cmd, Name }`：Name 按名过滤（桌面壳只有 `app.exe`）；`ProcessId=<n>` 回答
  //「我是谁 / 我爹是谁」（`Test-UnattendedBuild` 靠它判是否资源管理器双击）；桩件查自身回 `$PID`、
  // 查父进程回 `opts.parent`。
  const guardScript = (
    procsJson: string,
    opts: { parent?: string; processes?: Array<unknown> } = {},
  ): string => `
$ErrorActionPreference = "Stop"
function Log { param([string]$Msg) Write-Output $Msg }
function Get-CimInstance {
  param([string]$ClassName, [string]$Filter)
  $rows = '${procsJson}' | ConvertFrom-Json
  if ($Filter -match "ProcessId=(\\d+)") {
    $want = [int]$Matches[1]
    if ($want -eq $PID) {
      [pscustomobject]@{ ProcessId = $PID; ParentProcessId = 9001; Name = "pwsh.exe" }
    } elseif ($want -eq 9001) {
      [pscustomobject]@{ ProcessId = 9001; ParentProcessId = 0; Name = "${opts.parent ?? "pwsh.exe"}" }
    }
    return
  }
  foreach ($r in $rows) {
    if ($r.Name -and $Filter -notlike ("*" + [char]39 + $r.Name + [char]39 + "*")) { continue }
    if ($global:KILLED_PIDS -contains [int]$r.Id) { continue }
    [pscustomobject]@{ ProcessId = $r.Id; ExecutablePath = $r.Path; CommandLine = $r.Cmd }
  }
}
function Get-Process {
  # 打桩进程表：Modules 是「文件被映射进了哪个进程」的判据，产物目录的占用者靠它查
  # （见 Get-ProductDirHolder）。不桩掉就会去扫本机的真实进程表 —— 断言会随开发机
  # 当下开着什么而变，红/绿不再可归因。
  param([Parameter(ValueFromRemainingArguments = $true)]$Args)
  $rows = '${JSON.stringify(opts.processes ?? [])}' | ConvertFrom-Json
  foreach ($r in $rows) {
    [pscustomobject]@{
      Id = $r.Id
      ProcessName = $r.Name
      Path = $r.Path
      Modules = @($r.Modules | ForEach-Object { [pscustomobject]@{ FileName = $_ } })
    }
  }
}
function taskkill {
  param([Parameter(ValueFromRemainingArguments = $true)]$Args)
  Write-Output ("KILL " + ($Args -join " "))
  $global:KILLED = [int]$global:KILLED + 1
  # 记下参数形态：守卫把 taskkill 的**输出**重定向到 Out-Null，只看 KILL 行断言不到
  # 「杀的是不是整棵树（/T /F）」，所以在桩件里留一份参数供断言。
  $global:KILL_ARGS += ($Args -join " ")
  # 模拟回收：记住被杀掉的 PID，后续查询不再返回它们（否则「回收后复查」这条路
  # 在桩件里永远走不通，测不出守卫真实的继续/中止分支）
  if ($Args.Count -ge 2 -and $Args[0] -eq "/PID") {
    $global:KILLED_PIDS += [int]$Args[1]
  }
}
$global:KILLED_PIDS = @()
$script:KILLED_PIDS = @()
$global:KILL_ARGS = @()
. "${GUARD}"
$root = "${process.cwd()}"
$hits = @(Get-RunningShellProcess -ProjectRoot $root)
Write-Output ("HITS=" + $hits.Count)
foreach ($h in $hits) { Write-Output ("HIT=" + $h.Id) }
`;

  it.skipIf(!psExe)("命中本仓库 target 下的运行中壳", () => {
    const root = process.cwd();
    const json = JSON.stringify([
      {
        Id: 111,
        Path: join(root, "src-tauri", "target", "release", "app.exe"),
        Cmd: "",
        Name: "app.exe",
      },
      { Id: 222, Path: String.raw`D:\other\app.exe`, Cmd: "", Name: "app.exe" },
      { Id: 333, Path: "", Cmd: `other ${root} unrelated`, Name: "app.exe" },
    ]);
    const out = runGuard(guardScript(json));
    expect(out).toContain("HITS=2");
    expect(out).toContain("HIT=111");
    expect(out).toContain("HIT=333");
  });

  it.skipIf(!psExe)("路径大小写不同也算命中", () => {
    const root = process.cwd();
    const json = JSON.stringify([
      {
        Id: 444,
        Path: join(root, "SRC-TAURI", "Target", "Release", "APP.EXE"),
        Cmd: "",
        Name: "app.exe",
      },
    ]);
    const out = runGuard(guardScript(json));
    expect(out).toContain("HITS=1");
    expect(out).toContain("HIT=444");
  });

  it.skipIf(!psExe)("没有任何壳进程时返回 0 项", () => {
    const out = runGuard(guardScript(JSON.stringify([])));
    expect(out).toContain("HITS=0");
  });

  /**
   * ISSUE #412：双击 build-all 一上来被「目标文件被占用」挡下、提示「请先关闭桌面窗口」——可窗口
   * 早就关了，照做也关不掉，卡成死循环。判据收敛成：陈旧壳（exe 路径已指不到本仓库 = 提权实例 /
   * 老式命令行残留）与非交互构建下的占用自动回收后继续；只有「用户可能正开着应用」才中止。这里用
   * 打桩进程表把三条各锁一次（回收动作走 Write-Output 便于断言）。 */
  // 结论走 stdout、守卫日志走 stderr（同 dev-launcher 用例的套路）：`Log` 若也写
  // stdout，正文会与 `CODE=` 挤在同一行，断言被日志粘住而失衡。
  // KILLED 计数用 `$global:`（Assert-ShellNotRunning 有自己的作用域，`$script:` 改不到）。
  const assertShellScript = (procsJson: string, opts: { parent?: string } = {}): string =>
    `${guardScript(procsJson, opts)
      .replace(
        "function Log { param([string]$Msg) Write-Output $Msg }",
        "function Log { param([string]$Msg) [Console]::Error.WriteLine($Msg) }",
      )
      .replace("$global:KILLED_PIDS = @()", "$global:KILLED = 0\n$global:KILLED_PIDS = @()")}
$code = Assert-ShellNotRunning -ProjectRoot $root -Purpose "构建 release 壳"
Write-Output ("CODE=" + $code)
Write-Output ("KILLED=" + $global:KILLED)
Write-Output ("KILLS=" + ($global:KILL_ARGS -join "|"))
Write-Output ("|END")
`;

  it.skipIf(!psExe)(
    "陈旧壳（exe 路径指不到本仓库的残留进程）自动回收后继续构建，不再要求用户去关窗口",
    () => {
      const root = process.cwd();
      // 提权实例取不到 ExecutablePath、只有命令行提到项目根的老式残留：窗口早关了，
      // 只剩进程，留着会让每次构建都被挡一次。
      const json = JSON.stringify([
        {
          Id: 711,
          /* 陈旧壳的现行判据（ISSUE #784 去掉启动器概念之后）：进程快照里
           * 拿不到可执行路径（壳已退出 / 快照过期）。Path 留空，命令行里
           * 仍带本仓库路径 —— Get-RunningShellProcess 靠 Cmd 命中它。 */
          Path: "",
          Cmd: `app.exe working-dir ${root}`,
          Name: "app.exe",
        },
      ]);
      const out = runGuard(assertShellScript(json));
      expect(out).toContain("CODE=0");
      expect(out).toContain("KILLED=1");
      expect(out).toContain("回收陈旧桌面壳");
      // 回收必须杀整棵树：单杀 leader 会留下它拉起的 node / next（占端口、锁产物）。
      // 这条契约原先钉在 `dev-launcher.ps1` 的自有实现上，那份实现已收进本守卫，
      // 断言随之搬到这里（旧用例测的函数早已不存在，只剩一句永远失败的断言）。
      expect(out).toContain("KILLS=/PID 711 /T /F");
    },
  );

  it.skipIf(!psExe)(
    "exe 就在本仓库 target 下 = 用户可能正开着应用：不自动回收，中止并点名占用者",
    () => {
      const root = process.cwd();
      const json = JSON.stringify([
        {
          Id: 721,
          Path: join(root, "src-tauri", "target", "release", "app.exe"),
          Cmd: "",
          Name: "app.exe",
        },
      ]);
      // 有人守着终端（父进程是终端）时脚本不替用户决定关窗口：判成「陈旧」却误杀
      // 用户正开着的窗口，比多让他关一次代价大得多（见 Test-StaleShellProcess 注释）。
      const out = runGuard(assertShellScript(json, { parent: "pwsh.exe" }));
      expect(out).toContain("CODE=1");
      expect(out).toContain("KILLED=0");
      expect(out).toContain("正在运行的壳进程：PID 721");
    },
  );

  it.skipIf(!psExe)("双击构建（父进程 explorer）没人能确认，占用一律自动回收后继续", () => {
    const root = process.cwd();
    const json = JSON.stringify([
      {
        Id: 731,
        Path: join(root, "src-tauri", "target", "release", "app.exe"),
        Cmd: "",
        Name: "app.exe",
      },
    ]);
    // 路径命中本仓库 -> 不是陈旧壳，本该中止；非交互（双击）没人能确认，改走自动回收分支。
    const out = runGuard(assertShellScript(json, { parent: "explorer.exe" }));
    expect(out).toContain("CODE=0");
    expect(out).toContain("KILLED=1");
    expect(out).toContain("非交互构建");
  });
});

describe("启动链路「不抢前台」判据（唯一的入口是壳）", () => {
  /** ISSUE #359：启动要几十秒，用户常已切走，加载完顶窗即打断；判据只在壳里 ——
   * `decide_front_when_self_launched()` 默认 false（双击不给前台，窗口安静进任务栏），仅显式注入的
   * `COMFYAPP_FOREGROUND` 覆盖；唤起已有实例则经 `another_instance_running()` 发焦点事件、
   * `spawn_focus_waiter` 以 `request_focus=true` 显示（显式意图必须给前台）；断言源码因 Win32 前台在
   * CI 取不到，而二者是编译期常量决策（python 启动器已随 #784 移除）。#359 当时的「闪烁提醒」
   * 已在 #3562 移除，现行口径见 launch-and-build.md §1.3.1。 */
  const rust = readFileSync(join(process.cwd(), "src-tauri", "src", "shell_launch.rs"), "utf8");

  it("双击启动默认**不**抢前台（判据是常量 false，不是查进程表）", () => {
    const fn = rust.slice(
      rust.indexOf("pub fn decide_front_when_self_launched()"),
      rust.indexOf("pub fn read_foreground_env()"),
    );
    expect(fn).toMatch(/->\s*bool\s*{\s*false\s*}/);
  });

  it("显式注入的 COMFYAPP_FOREGROUND 覆盖默认值（脚本 / 终端调用场景）", () => {
    expect(rust).toContain("pub fn read_foreground_env()");
    // 空串按「未表态」处理：启动脚本在后台场景会显式写 "0"，而 .env 里留空
    // 不该被误读成「要抢前台」。
    expect(rust).toMatch(/value\.is_empty\(\)\s*{[\s\S]{0,80}return None/);
  });

  it("壳用「读到的注入值 ?? 双击默认值」这一条判据，不另写一份", () => {
    const lib = readFileSync(join(process.cwd(), "src-tauri", "src", "lib.rs"), "utf8");
    expect(lib).toContain("shell_launch::read_foreground_env()");
    expect(lib).toContain("shell_launch::decide_front_when_self_launched");
    // 启动期不给 → 交给窗口显示那一层执行（它负责「不抢前台地进任务栏」）
    expect(lib).toContain("show_main_window_without_focus");
  });
});

describe("窗口显示幂等与任务栏闪烁（ISSUE #3562）", () => {
  /** 用户报的三个现象同源：① 点图标收起/显示发卡、② 后台莫名红色闪烁、
   * ③ 切到别的应用几秒后窗口自己又弹回来。`show_main_window_without_focus`
   * 无条件 show()（Windows 的 SW_SHOW 会激活并提到 Z 序最前），而页面导航
   * Finished / 前端组件重挂 / 安全网都会重放它；任务栏闪烁又只请求、从不停止。
   * Win32 前台在 CI 取不到，判据按源码形态钉住。 */
  const rust = readFileSync(join(process.cwd(), "src-tauri", "src", "lib.rs"), "utf8");
  const show = rust.slice(
    rust.indexOf("fn show_main_window_without_focus"),
    rust.indexOf("fn open_comfyui_window"),
  );

  it("自动显示路径只允许交接一次（页面导航重放不许再把窗口顶到前面）", () => {
    expect(show).toContain("if already_shown && !request_focus {");
  });

  it("已可见的窗口不再重复发窗口动作（托盘唤起不卡、不盖住别的应用）", () => {
    expect(show).toContain("} else if !visible {");
  });

  it("不再请求任务栏闪烁，改为窗口到前台时主动停止", () => {
    // tao 0.37 Windows：Informational = FLASHW_TRAY 闪 4 次，None = FLASHW_STOP。
    expect(show).not.toContain("UserAttentionType::Informational");
    expect(show).toContain("request_user_attention(None)");
    const splash = rust.slice(
      rust.indexOf("fn bring_splash_to_front"),
      rust.indexOf("// 为什么 main 窗上必须调"),
    );
    expect(splash).not.toContain("UserAttentionType::Informational");
  });

  it("启动前台标记被前端一次性消费（组件重挂不再抢前台）", () => {
    expect(rust).toContain("fn take_startup_activation(");
    expect(rust).toContain("state.take_startup_activation()");
  });

  it("窗口交接完成后，页面再次导航不再重放交接", () => {
    const handover = rust.slice(
      rust.indexOf("fn on_main_page_finished"),
      rust.indexOf("/// 启动页关闭 = 放弃本次启动"),
    );
    expect(handover).toContain('get_webview_window("splash").is_none()');
  });
});

describe("窗口显示运行期诊断信号（ISSUE #3569）", () => {
  /** #3562 的判据只钉住「源码形态」，看不出交接完成后有没有被重放。这一层补
   * 可机器读的计数与日志信号：壳冒烟脚本将来靠它判「交接完成后计数还在不在涨」，
   * 真实 Win32 前台 / Z 序那一层归 #3570。 */
  const rust = readFileSync(join(process.cwd(), "src-tauri", "src", "lib.rs"), "utf8");
  const show = rust.slice(
    rust.indexOf("fn show_main_window_without_focus"),
    rust.indexOf("fn open_comfyui_window"),
  );

  it("AppState 带三个计数位，且明确只做诊断不参与判决", () => {
    expect(rust).toContain("show_attempts: AtomicU32");
    expect(rust).toContain("auto_show_skipped: AtomicU32");
    expect(rust).toContain("focus_granted: AtomicU32");
    expect(rust).toContain("只做诊断，不参与前台判决");
  });

  it("每次进入显示链路都记一次，自动早退额外记 skipped", () => {
    expect(show).toContain("note_show_attempt()");
    expect(show).toContain("note_auto_show_skipped()");
    expect(rust).toContain("reason=already_shown skipped={} attempts={}");
  });

  it("前台真正到手才记 focus_granted", () => {
    expect(show).toContain("note_focus_granted()");
    expect(show.indexOf("note_focus_granted()")).toBeGreaterThan(
      show.indexOf("request_user_attention(None)"),
    );
  });

  it("有只读诊断命令，并注册进 generate_handler", () => {
    expect(rust).toContain("fn window_show_diagnostics(");
    const handler = rust.slice(
      rust.indexOf("tauri::generate_handler!["),
      rust.indexOf(".setup(move |app|"),
    );
    expect(handler).toContain("window_show_diagnostics");
  });

  it("退出时把整段读数汇总进壳日志", () => {
    expect(rust).toContain("window-show diagnostics at exit");
    expect(rust).toContain("window_show_snapshot()");
  });
});

describe("窗口交接时刻的前台归属复核（独立进程，ISSUE #359 回归）", () => {
  /** ISSUE #359 回归：启动期判决只管「双击后是否立刻走开」，用户一走几分钟即失真。真正要紧的是交接
   * 时刻 —— 启动页带 WS_EX_TOOLWINDOW，关掉它主窗任务栏按钮重建，Windows 会把前台**自动放行**给主窗，
   * 壳里任何 set_focus() 都「成功」，策略当场被架空（用户回报的「构建后启动仍抢前台」）。故交接再裁定
   * 一次：`scripts/devtools/win32-window-focus.py` 的 `decide_handoff` 只有启动期允许才 give、系统自动放行要
   * restore、前台本是别的应用则 leave；此处抽出源码打桩断言判决表（Win32 在 Linux CI 跑不到）。 */
  /* 与上面 `psExe` 同一形态（ISSUE #2316 的「同形同批」）：这里是 `python` 那一处。
   * 判据要的是「起得来**且**解释得了 `-c`」，所以探测用的就是真跑那一条
   * `["-c", "import sys; sys.exit(0)"]` —— 冒牌同名文件在这里退非零，如实判「不在场」。 */
  const FOCUS_SCRIPT = join(process.cwd(), "scripts", "devtools", "win32-window-focus.py");
  const python = firstRunnableOrEmpty({
    candidates: PYTHON_CANDIDATES,
    probeArgs: () => PYTHON_PROBE_ARGS,
    label: "Python（前台归属那组用例按 env 档跳过）",
    // 那一行是成品（`[probe]` 前缀与「不是通过」都由 `probe-exe.ts` 给全），这里只写出去 ——
    // 调用点再拼一次前缀会让终端上出现两个 `[probe]`。
    report: (line) => process.stdout.write(`${line}\n`),
  });

  /** 抽出 decide_handoff 直接断言判决表。 */
  const decide = (call: string): string => {
    const script = `
import ast, json, sys

src = open(${JSON.stringify(FOCUS_SCRIPT)}, encoding="utf-8").read()
tree = ast.parse(src)
blocks = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "decide_handoff"]
namespace = {}
exec(compile(ast.Module(body=blocks, type_ignores=[]), "<stub>", "exec"), namespace)
print("RESULT=" + json.dumps(namespace["decide_handoff"](${call})))
`;
    const proc = spawnSync(python, ["-c", script], { encoding: "utf8" });
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    return `${proc.stdout ?? ""}${proc.stderr ?? ""}`;
  };

  it.skipIf(!python)("用户就在等它（启动期判决允许）时把前台拿到手", () => {
    expect(
      decide("startup_allowed=True, window_visible=True, window_was_foreground=False"),
    ).toContain('RESULT="give"');
    expect(
      decide("startup_allowed=True, window_visible=True, window_was_foreground=True"),
    ).toContain('RESULT="give"');
  });

  it.skipIf(!python)("不该给但系统交接时自动放行了前台 -> 把前台还回去", () => {
    expect(
      decide("startup_allowed=False, window_visible=True, window_was_foreground=True"),
    ).toContain('RESULT="restore"');
  });

  it.skipIf(!python)("用户切走了（前台是别的应用）时什么都不做，窗口留在任务栏", () => {
    expect(
      decide("startup_allowed=False, window_visible=True, window_was_foreground=False"),
    ).toContain('RESULT="leave"');
  });

  it.skipIf(!python)("窗口没显示时不做任何前台动作", () => {
    expect(
      decide("startup_allowed=False, window_visible=False, window_was_foreground=True"),
    ).toContain('RESULT="leave"');
    expect(
      decide("startup_allowed=True, window_visible=False, window_was_foreground=False"),
    ).toContain('RESULT="leave"');
  });

  it("壳侧不再无条件 set_focus 试探（那条路径让「别打断用户」形同虚设）", () => {
    const rust = readFileSync(join(process.cwd(), "src-tauri", "src", "lib.rs"), "utf8");
    const body = rust.slice(
      rust.indexOf("fn show_main_window_without_focus"),
      rust.indexOf("fn open_comfyui_window"),
    );
    expect(body).toContain("if activate {");
    // 无条件 set_focus：只在 activate 分支里才允许出现一次
    expect(body.match(/win\.set_focus\(\)/g)?.length).toBe(1);
    // 交接时刻的前台复审入口必须存在（把系统自动放行的前台还回去）
    expect(rust).toContain("win32-window-focus.py");
  });

  it("启动页被用户关闭而主窗仍未显示时，壳整体退出（不留无窗壳进程）", () => {
    // 主窗在 setup 时就以隐藏态创建：只关 splash 的话壳会带着看不见的主窗
    // 继续活着——任务栏残留、dev server 继续拉起、服务就绪后主窗还会自己
    // 弹出来。启动页的关闭请求必须在主窗尚未显示时让整个壳退出。
    const rust = readFileSync(join(process.cwd(), "src-tauri", "src", "lib.rs"), "utf8");
    // 关闭请求的处理：钩子挂在 splash 窗口对象上、检查主窗可见性、放弃时退出
    const handler = rust.slice(
      rust.indexOf("启动页关闭 = 放弃本次启动"),
      rust.indexOf("启动页看门狗"),
    );
    expect(handler).toContain("WindowEvent::CloseRequested");
    expect(handler).toContain('get_webview_window("splash")');
    expect(handler).toContain("mark_abandoned()");
    expect(handler).toContain(".exit(0)");
    // 交接与安全网等「显示主窗」的路径都要被 abandoned 标记拦住
    // （CloseRequested 处理器之外的调用点：交接 / 150s 安全网 / 就绪兜底导航）
    const abandonedGuards = rust.match(/is_abandoned\(\)/g)?.length ?? 0;
    expect(abandonedGuards, "is_abandoned 拦截必须覆盖全部「显示主窗」路径").toBeGreaterThanOrEqual(
      3,
    );
  });

  it("交接复核进程的唯一调用方是启动脚本（Python 启动器已移除）", () => {
    // 复核进程原先由 Python 启动器在三条完成路径上拉起（prebuilt / tauri dev /
    // standalone）。启动器随 ISSUE #784 移除后，**没有调用方**是一个必须显式
    // 记住的现状：判据脚本本身（win32-window-focus.py，判据部分仍被这条与下面
    // 几条用例断言）留着，谁需要「把系统自动放行的前台还回去」就经它派发。
    const focus = readFileSync(FOCUS_SCRIPT, "utf8");
    expect(focus).toContain("def decide_handoff(");
    expect(focus).toContain("foreground-watch.log");
    expect(existsSync(join(process.cwd(), "scripts", "start_tauri_launcher.py"))).toBe(false);
  });

  it("启动页首次可见时被带到前台（双击的直接反馈，不是「别打断」那一档）", () => {
    // 现场（ISSUE #576）：双击启动，启动页被文件资源管理器压住 →「双击了没反应」。根因是**同一套
    //「不抢前台」策略套在了启动页**：那套针对几十秒后才冒出的应用窗口（用户可能早已切走），而启动页是
    // 刚点下去的直接反馈，必须在前。启动器移除后执行者换成壳（`setup_splash_window` 的
    // `bring_splash_to_front`），判据（`should_front_splash` / `run_bring_splash`）留在复核脚本供派发。
    const lib = readFileSync(join(process.cwd(), "src-tauri", "src", "lib.rs"), "utf8");
    const focus = readFileSync(FOCUS_SCRIPT, "utf8");
    expect(lib).toContain("fn bring_splash_to_front(");
    expect(lib).toMatch(/bring_splash_to_front\(&splash\)/);
    // 判据在复核脚本里，复用已验证可靠的前台手段（Alt + AttachThreadInput）
    expect(focus).toContain("def should_front_splash(");
    expect(focus).toContain("def run_bring_splash(");
    expect(focus).toContain("focus_window(hwnd)");
    // 启动页与主窗是两套判据，不许合并成一条
    expect(focus.indexOf("def should_front_splash(")).toBeGreaterThan(-1);
    expect(focus).toContain("两套判据");
  });

  /** ISSUE #730：启动后有一段「未连接」——主窗先露 WebView2 空白 / Edge 错误页，几秒后才成 workspace。
   * 与 §5「壳编译没带 custom-protocol」同族不同档：那条导航目标错（devUrl），这条目标对但**首帧未画**；
   * dev 下要等 next dev 首编译，这期间主窗 `decorations: false` 又无页面接管标题行 ⇒ 用户看到「窗口
   * 没有关闭按钮」。判据：启动等待期的画面只有一个出口 —— 首帧前只许壳注入的加载占位；TCP 可达
   * （url_reachable）不足以防住，连接被接受但首编译未完成时 on_page_load(Finished) 照样触发并换掉画面。 */
  it("主窗首帧之前由壳注入加载占位，应用挂载时收尾（ISSUE #730）", () => {
    const rust = readFileSync(join(process.cwd(), "src-tauri", "src", "lib.rs"), "utf8");
    // ① 注入端：占位必须由壳侧 eval 注入（导航一发起 WebView2 就已切走画面，
    //    应用那一端此刻连首帧都没有，能抢在它前面的只有壳）
    expect(rust).toContain("const MAIN_LOADING_STUB_JS");
    expect(rust).toContain("fn watch_main_first_paint(");
    expect(rust).toContain("win.eval(MAIN_LOADING_STUB_JS)");
    // ② 起看护的时机：navigate_to_app 里**导航之前**就要起
    const navigate = rust.slice(
      rust.indexOf("fn navigate_to_app("),
      rust.indexOf("/// 让已显示的应用窗口回到前台"),
    );
    expect(navigate).toContain("watch_main_first_paint(");
    expect(navigate.indexOf("watch_main_first_paint(")).toBeLessThan(
      navigate.indexOf(".navigate(parsed)"),
    );
    // ③ 退出界标：应用文档已渲染 / 主窗已显示 / 用户放弃，三者任一即收手
    const watch = rust.slice(
      rust.indexOf("fn watch_main_first_paint("),
      rust.indexOf("/// 应用退出时回收 sidecar"),
    );
    expect(watch).toContain("is_main_shown()");
    expect(watch).toContain("app_document_shown(");
    expect(watch).toContain("is_abandoned()");
    // ④ 收尾端：交接时清一次，应用挂载时再清一次（占位自带重贴定时器，
    //    不收就会在真界面画好之后又盖回来）
    expect(rust).toContain("fn main_window_clear_loading_stub(");
    expect(rust).toContain('main_window_clear_loading_stub(&main, "swap")');
    const stub = rust.slice(
      rust.indexOf("const MAIN_LOADING_STUB_JS"),
      rust.indexOf("const MAIN_LOADING_STUB_JS") + 2000,
    );
    // 占位要能在「错误页换掉整个 DOM」之后自己贴回来，否则用户看到的还是错误页
    expect(stub).toContain("setInterval(");
    // 但必须有上限，不能永久压着真界面
    expect(stub).toContain("clearInterval(");
    // ⑤ 注入脚本承载的 HTML 必须纯 ASCII：Tauri 的 asset 处理器按字节切响应体
    //    补 nonce，多字节字符会让切片落到字符内部（与 splash-assets 同一条约束）。
    //    注释是中文，所以只对「字面量体」做断言（`r#"` 到 `"#;` 之间）。
    const stubStart = rust.indexOf('const MAIN_LOADING_STUB_JS: &str = r#"');
    const stubEnd = rust.indexOf('"#;', stubStart);
    const stubLiteral = rust.slice(stubStart, stubEnd);
    expect(
      [...stubLiteral].filter((c) => c.charCodeAt(0) > 127).length,
      "承载 HTML 的字符串字面量必须纯 ASCII，中文只许出现在注释里",
    ).toBe(0);
    // …而中文注释里的说明必须是「应用侧怎么收尾」那条（注入端与收尾端同源）
    expect(rust.slice(stubEnd, stubEnd + 400)).toContain("clearLaunchLoadingStub");
    // ⑥ 应用侧收尾：根布局挂载即清（浏览器里没有占位，调用是空操作）
    const cleaner = readFileSync(
      join(process.cwd(), "src", "app", "LaunchLoadingStubCleaner.tsx"),
      "utf8",
    );
    expect(cleaner).toContain("clearLaunchLoadingStub");
    const layout = readFileSync(join(process.cwd(), "src", "app", "layout.tsx"), "utf8");
    expect(layout).toContain("<LaunchLoadingStubCleaner />");
    const client = readFileSync(
      join(process.cwd(), "src", "lib", "shell", "desktop-shell-client.ts"),
      "utf8",
    );
    expect(client).toContain("export function clearLaunchLoadingStub(");
    expect(client).toContain("__comfyapp_loading_stub");
    // 两端的标记必须是同一个字符串：壳注入的 id / 定时器键与应用侧清理的
    // 键名各写一份就会静默失效（占位永远收不掉）
    expect(stub).toContain("__comfyapp_loading_stub");
    expect(stub).toContain("__comfyappStubTimer");
    expect(client).toContain("__comfyappStubTimer");
  });

  it("standalone 模式不注入占位（内嵌 server 随壳就绪，注入只会白闪）", () => {
    const rust = readFileSync(join(process.cwd(), "src-tauri", "src", "lib.rs"), "utf8");
    const shellLaunch = readFileSync(
      join(process.cwd(), "src-tauri", "src", "shell_launch.rs"),
      "utf8",
    );
    const READ = 'std::env::var("COMFYAPP_LAUNCH_MODE")';
    /* 判据本体是启动模式**谁读、谁写**的形态，不是某句字面出现几次。原先钉「lib.rs 里 READ 恰 3 次、
     * 第三处在 `collect()`」；那次计数把一个有意的修复判成回归（`collect()` 改收 `launch_mode` 参数，
     * 值取自 `run()` 调 `ensure_launch_mode()` 的返回 —— 自读那一轮发生在写入之前，旧缺陷见 lib.rs
     * 注释）。计数与不变式不是一回事，故改方向性判据：净效果更严（多「collect 不许自读」「写入点全仓
     * 唯一且不在 lib.rs」两条），也不再依赖「第三处读在哪」。 */
    expect(
      rust,
      "collect 必须收 launch_mode 参数（值来自 ensure_launch_mode 的返回），不要再自己读",
    ).toContain("fn collect(self_launch: bool, launch_mode: &str)");
    expect(rust).toContain('expect_slow_first_paint: launch_mode != "standalone"');
    expect(rust).toContain(
      "watch_main_first_paint(app.handle().clone(), expect_slow_first_paint);",
    );
    // collect 函数体内不许出现那次读：读了就回到「读发生在写之前」的老缺陷。
    // 函数体用**括号配平**取：按「下一个同级 `fn`」切尾不可靠 —— collect 可能是
    // 该 impl 里最后一个函数，那样会把后面别的函数的读取点一起扫进来（实测如此）。
    const collectAt = rust.indexOf("fn collect(self_launch: bool");
    expect(collectAt, "找不到 collect 的定义（判据落点漂了）").toBeGreaterThan(-1);
    const bodyStart = rust.indexOf("{", collectAt);
    let depth = 0;
    let bodyEnd = -1;
    for (let i = bodyStart; i < rust.length; i += 1) {
      const ch = rust[i];
      if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          bodyEnd = i;
          break;
        }
      }
    }
    expect(bodyEnd, "collect 的函数体括号没配平（判据取形失败）").toBeGreaterThan(-1);
    const collectBody = rust.slice(bodyStart, bodyEnd + 1);
    expect(collectBody).not.toContain(READ);
    // 两处消费点各自可指认：一处在 setup_standalone_runtime（决定起不起内嵌
    // server 的那个瞬间），一处在 standalone 载荷解析里的 refuses_dev_fallback
    // （显式 standalone 不许悄悄回退 dev）。
    expect(rust, "setup_standalone_runtime 那一处读不见了").toContain(
      `let launch_mode = ${READ}.unwrap_or_default();`,
    );
    /* 去掉全部空白后再比：`cargo fmt` 会把这段 matches! 拆成多行、并在括号后
     * 留缩进（ISSUE #5422 的全量格式化）；这条判据判的是「拒绝回退 dev 的那处读
     * 还在不在」，不是空格与换行长什么样。 */
    expect(rust.replaceAll(/\s+/g, ""), "拒绝回退 dev 的那处读不见了").toContain(
      `matches!(${READ}.as_deref(), Ok("standalone"))`.replaceAll(/\s+/g, ""),
    );
    expect(
      rust.split(READ).length - 1,
      "lib.rs 里启动模式的读取点只许两处：setup_standalone_runtime + refuses_dev_fallback" +
        "（collect 收参数、不自己读；写入点在 shell_launch）",
    ).toBe(2);
    // 写入点全仓唯一，就在「决定者」里；lib.rs 一行都不许写。
    expect(rust).toContain("shell_launch::ensure_launch_mode(project_root)");
    expect(
      shellLaunch.split('set_var("COMFYAPP_LAUNCH_MODE"').length - 1,
      "ensure_launch_mode 之外不许再写启动模式",
    ).toBe(1);
    expect(rust).not.toContain('set_var("COMFYAPP_LAUNCH_MODE"');
    expect(shellLaunch.split(READ).length - 1, "决定者自己只许读一次（已写过就返回那个值）").toBe(
      1,
    );
  });

  it("壳侧启动页也显式置前一次（本地冷启动时无须等复核进程）", () => {
    const rust = readFileSync(join(process.cwd(), "src-tauri", "src", "lib.rs"), "utf8");
    expect(rust).toContain("fn bring_splash_to_front(");
    // 只 `show()` 不给前台的写法不够：启动页要真的到前面
    expect(rust).toContain("splash.set_focus()");
    // 用了「不抢前台」那套的话会只闪任务栏 —— 那正是被压住的原因
    expect(rust).toContain("bring_splash_to_front(&splash)");
  });
});

/** ISSUE #730 的 release 壳构建失败（`cargo build --release --features custom-protocol`）当年是两条互不相干的
 * 编译错误：① `generate_context!` 报插件全局 API 脚本路径解析失败（折行 + serde_json 尾随逗号），判据随
 * #2541 删 prettier 退役（#2602；oxfmt 只扫 `src/**` 与 `.storybook/**`，见 `scripts/gates/check-format.cjs` 头注）；
 * ② 「上限 × 间隔」两常量相乘报 `expected u32, found u64`，随 #2192 退役（预算改由 `poll_clock::PollClock` 持
 * `Duration`）。共同点：本地 lint/tsc/单测全绿，只有真编 release 才暴露 ⇒ 判据只能落在「编译前提」。 */
describe("release 壳构建的地雷（ISSUE #730）", () => {
  it("首帧看护的超时预算由 poll_clock 持有 —— 「两常数相乘」的旧形状不得回潮（#2328 / #2192）", () => {
    const rust = readFileSync(join(process.cwd(), "src-tauri", "src", "lib.rs"), "utf8");
    // 旧形状：`PROBE_ATTEMPTS * PROBE_INTERVAL_MS`（u32 * u64 的 E0277 地雷）与
    // 「看护只在该支自己睡」的事故同源 —— #2192 把预算收进 poll_clock（墙钟
    // `Instant`），相乘与手写计数一起退役。这条钉住退役不回潮：
    // ① 常数不再存在；② 超时日志的秒数来自 `clock.budget_secs()`。
    /* 形状扫的是**剥掉注释后的代码** —— 注释里正当会出现「PROBE_ATTEMPTS ×
     * PROBE_INTERVAL_MS」这类退役前的旧账叙述（那是在讲它为什么退役），
     * 拿原文去匹配就是自打自。 */
    const code = stripComments(rust);
    expect(code, "常数声明不得回来").not.toMatch(/const PROBE_ATTEMPTS/);
    expect(code, "相乘表达式不得回来").not.toContain("(PROBE_ATTEMPTS * PROBE_INTERVAL_MS)");
    expect(rust).toContain("clock.budget_secs()");
  });
});

describe("启动页窗口即内容（紧凑 + 展开日志两档，无边框自绘标题行）", () => {
  /** 启动页日志是 `white-space: pre` 一行一条（07 §7.18.6）⇒ 窗口宽度即可读宽度，太窄每行被切；「给得宽」
   * 也走极端（#412：1680×1000 开窗而卡片只有 720/1400，2K/4K 大片空白）。现取向 **窗口即内容**：开窗紧凑档
   * （SPLASH_WINDOW_SIZE）、展开日志由壳调 SPLASH_WINDOW_SIZE_EXPANDED（页面只 `set_splash_compact`，不写
   * 第二份尺寸常量）、两档按显示器收敛；`decorations: false`，最小化/关闭由启动页按钮提供。改三份副本 /
   * lib.rs 前先看这条（#4440 起 splash 窗口由壳程序化创建，tauri.conf.json 不再声明窗口表）。 */
  const LIB_RS = join(process.cwd(), "src-tauri", "src", "lib.rs");
  const SPLASH_COPIES = [
    join(process.cwd(), "src-tauri", "splash-assets", "splash.html"),
    join(process.cwd(), "src-tauri", "splash-assets", "index.html"),
    join(process.cwd(), "public", "splash.html"),
  ];

  /** 从 lib.rs 里取某个尺寸常量（`const NAME: (f64, f64) = (w, h);`）。 */
  const sizeConst = (rust: string, name: string): [number, number] => {
    const m = new RegExp(
      `const ${name}: \\(f64, f64\\) = \\((\\d+(?:\\.\\d+)?), (\\d+(?:\\.\\d+)?)\\);`,
    ).exec(rust);
    if (!m) {
      throw new Error(`lib.rs 里没有常量 ${name}`);
    }
    return [Number(m[1]), Number(m[2])];
  };

  /** #4440 起 splash 窗口由壳**程序化建窗**（`WebviewWindowBuilder::new(app, "splash", …)`），
   * tauri.conf.json 不再声明窗口表 ⇒ 尺寸 / 装饰的真值来源是 lib.rs 的
   * `SPLASH_WINDOW_SIZE` 常量与 builder 链。这里从 lib.rs 读，保证「测的就是
   * 开窗用的那一份」，而不是另立一份会漂的配置读数。 */
  const splashWindow = (): {
    decorations?: boolean;
    height: number;
    label?: string;
    width: number;
  } => {
    const rust = readFileSync(LIB_RS, "utf8");
    const [width, height] = sizeConst(rust, "SPLASH_WINDOW_SIZE");
    const at = rust.indexOf('WebviewWindowBuilder::new(app, "splash"');
    if (at === -1) {
      throw new Error("lib.rs 里没有 splash 的程序化建窗");
    }
    const builder = rust.slice(at, at + 800);
    if (!builder.includes(".inner_size(SPLASH_WINDOW_SIZE.0, SPLASH_WINDOW_SIZE.1)")) {
      throw new Error("splash 建窗没用 SPLASH_WINDOW_SIZE 常量——开窗与回落档会是两个尺寸");
    }
    return {
      decorations: !builder.includes(".decorations(false)"),
      height,
      label: "splash",
      width,
    };
  };

  it("splash 开窗是紧凑的一条，不铺满屏幕留空白", () => {
    const win = splashWindow();
    // 高度必须贴着「收起日志时的内容高度」：#4504 曾因全量时间线逐行铺开放到
    // 512；#4588 撤掉逐段耗时条后内容只剩「标题 + 阶段 + 消息 + 服务端动态 +
    // 页脚」，#4638 把高度收到 200 贴合内容（300 时页脚上方留约 120px 空白）。
    // 宽度下界 560（#4588）：紧凑档不含日志面板，日志一行的可读宽度由展开档
    // （≥1400）保证，紧凑档不再为日志宽度兜底。旧值 1680×1000 是「窗口大于
    // 内容」空白的来源。
    expect(win.width).toBeLessThanOrEqual(900);
    expect(win.height).toBeLessThanOrEqual(512);
    expect(win.width).toBeGreaterThanOrEqual(560);
    // 紧凑档必须与壳里的常量一致，否则开窗和回落档会是两个尺寸
    const rust = readFileSync(LIB_RS, "utf8");
    const [compactWidth, compactHeight] = sizeConst(rust, "SPLASH_WINDOW_SIZE");
    expect(compactWidth).toBe(win.width);
    expect(compactHeight).toBe(win.height);
  });

  it("页面侧兜底 COMPACT_SIZE 与壳侧 SPLASH_WINDOW_SIZE 同值（#4375）", () => {
    // splash.html 的 COMPACT_SIZE 是「与壳侧 SPLASH_WINDOW_SIZE 同值」的复述常量
    //（壳过旧 / 纯 Web 预览、set_splash_compact 调不动时的回落档）。这条一致
    // 性原先只写在注释里——改壳侧常量忘了改页面侧时钩子全绿，只有回落场景
    // 退回旧尺寸。conf⇄lib.rs 那一对已有上一条判据，这里补页面侧三份副本。
    const rust = readFileSync(LIB_RS, "utf8");
    const [shellWidth, shellHeight] = sizeConst(rust, "SPLASH_WINDOW_SIZE");
    for (const copy of SPLASH_COPIES) {
      const html = readFileSync(copy, "utf8");
      const m = /const COMPACT_SIZE = \{ width: (?<w>\d+), height: (?<h>\d+) \};/.exec(html);
      if (!m?.groups) {
        throw new Error(`${copy} 里没有 COMPACT_SIZE 常量`);
      }
      expect(Number(m.groups["w"]), `${copy} 的 COMPACT_SIZE.width 要跟壳侧同值`).toBe(shellWidth);
      expect(Number(m.groups["h"]), `${copy} 的 COMPACT_SIZE.height 要跟壳侧同值`).toBe(
        shellHeight,
      );
    }
  });

  it("展开日志那一档够放下未折行的日志（旧的 1280 太窄）", () => {
    const rust = readFileSync(LIB_RS, "utf8");
    const [expandedWidth, expandedHeight] = sizeConst(rust, "SPLASH_WINDOW_SIZE_EXPANDED");
    expect(expandedWidth).toBeGreaterThanOrEqual(1400);
    expect(expandedHeight).toBeGreaterThanOrEqual(700);
    // 紧凑档必须比展开档小，否则「两档」没有意义
    const [compactWidth, compactHeight] = sizeConst(rust, "SPLASH_WINDOW_SIZE");
    expect(compactWidth).toBeLessThan(expandedWidth);
    expect(compactHeight).toBeLessThan(expandedHeight);
  });

  it("窗口尺寸按显示器收敛，小屏上不会被推出屏幕外", () => {
    const rust = readFileSync(LIB_RS, "utf8");
    expect(rust).toContain("fn splash_window_size");
    // 必须真的取过显示器尺寸并用于收敛，而不是只写了个函数
    expect(rust).toContain("primary_monitor()");
    expect(rust).toContain("splash_window_size(app.handle())");
    // 展开档也要过同一条收敛路径
    expect(rust).toContain("fn clamp_to_monitor");
  });

  it("启动页自己提供最小化 / 关闭（窗口没有原生标题栏）", () => {
    const win = splashWindow();
    expect(win.decorations).toBe(false);
    const html = readFileSync(SPLASH_COPIES[0] ?? "", "utf8");
    // 页面里的两个按钮 + 壳侧的窗口动作都要在，缺一个就是「关不掉也缩不了」
    expect(html).toContain('id="btn-minimize"');
    expect(html).toContain('id="btn-close"');
    expect(html).toContain("minimize()");
    expect(html).toContain("close()");
    // 拖拽由页面脚本显式接管（拖不动见 ISSUE #608 那条用例），按钮不吞点击
    expect(html).toContain("startDragging()");
    expect(html).toContain("-webkit-app-region: no-drag");
  });

  /** ISSUE #608：启动页**拖不动**。无原生标题栏（`decorations: false`）⇒ 拖拽区只能自声明，两成因缺一仍不动：
   * ① 权限 —— 启动页来自内嵌本地源，`core:default` **不含** `core:window:allow-start-dragging`，未授权时拖拽被
   * ACL 静默拒绝（页面正常就是不动）；主窗能拖是因为 `capabilities/{default,remote}.json` 各自补了（07 §7.18.7）。
   * ② 拖拽区 —— 此前只有 `.titlebar`（十几像素、右侧被按钮占），现由页面脚本统一接管：落点不在交互件上就
   * `startDragging()`。判据即「权限 + 显式拖拽路径 + 交互件排除」三件套。 */
  it("启动页能拖动位置：显式 startDragging + 交互件排除 + 拖拽权限", () => {
    const html = readFileSync(SPLASH_COPIES[0] ?? "", "utf8");

    // ① 显式拖拽路径（CSS 非客户区判定在各引擎上并不一致，不走那条）
    expect(html).toContain("startSplashDrag");
    expect(html).toContain("startDragging()");
    // 整窗都要能拖：不能只把标题行一条设成 drag（那正是「拖不动」的观感来源）
    expect(html).not.toMatch(/\.titlebar \{[^}]*app-region: drag/);

    // ② 交互件必须被排除，否则点击被拖拽吞掉、日志也没法选中复制
    expect(html).toContain("INTERACTIVE_SELECTOR");
    expect(html).toContain("closest(INTERACTIVE_SELECTOR)");
    const interactive = html.slice(
      html.indexOf("const INTERACTIVE_SELECTOR"),
      html.indexOf("const INTERACTIVE_SELECTOR") + 200,
    );
    expect(interactive).toContain("button");
    expect(interactive).toContain("[data-no-drag]");
    // 窗口按钮 / 查看日志 / 日志面板各自声明 no-drag（与脚本判据同源）
    /* SAFETY: 类型断言已复核 */
    for (const [start, end] of [
      [".win-buttons {", ".win-btn {"],
      [".log-toggle {", ".log-toggle:hover"],
      [".log-panel {", ".log-panel pre"],
    ] as const) {
      const rule = html.slice(html.indexOf(start), html.indexOf(end));
      expect(rule).toContain("-webkit-app-region: no-drag");
    }

    // ③ 权限：漏了这条，拖拽会被 ACL 静默拒绝（页面完全正常就是不动）
    const splashCap = readFileSync(
      join(process.cwd(), "src-tauri", "capabilities", "splash.json"),
      "utf8",
    );
    expect(splashCap).toContain('"core:window:allow-start-dragging"');
    // 主窗走的是另两份 capability，一并守住「这条权限是每窗各自声明的」
    for (const name of ["default.json", "remote.json"]) {
      expect(
        readFileSync(join(process.cwd(), "src-tauri", "capabilities", name), "utf8"),
      ).toContain('"core:window:allow-start-dragging"');
    }
  });

  it("三份启动页副本一致，且日志展开由壳统一调尺寸", () => {
    const texts = SPLASH_COPIES.map((p) => readFileSync(p, "utf8"));
    expect(new Set(texts).size).toBe(1);
    const html = texts[0];
    expect(html).toBeDefined();
    if (html === undefined || html === "") {
      return;
    }
    // 页面只报「紧凑 / 展开」，尺寸常量只在壳里一份（避免两处常量漂移）
    expect(html).toContain("set_splash_compact");
    expect(html).not.toContain(".card.wide");
    const rust = readFileSync(LIB_RS, "utf8");
    expect(rust).toContain("fn set_splash_compact");
    // 新增应用命令要三处同步：build.rs / capabilities（否则运行期 not allowed by ACL）
    expect(readFileSync(join(process.cwd(), "src-tauri", "build.rs"), "utf8")).toContain(
      '"set_splash_compact"',
    );
    expect(
      readFileSync(join(process.cwd(), "src-tauri", "capabilities", "splash.json"), "utf8"),
    ).toContain('"allow-set-splash-compact"');
  });

  /** 「窗口按钮点了没反应」的第一道闸：**按钮必须真能调到窗口能力**（ISSUE #412 二次回报：最小化 / 关闭无效）。
   * 成因不在画得对不对，而在「点击后调用了什么」：监听没绑上/被顶掉时内联 onclick 仍要递出动作；壳过期
   * （改了 src-tauri 没重编）时 Tauri window API 可能整块不可用，需**应用自建命令**兜底（win_minimize /
   * win_close，随壳走 ACL 三处同步），都不可用时要可见提示而非静默；拖拽区与按钮须分开声明，别被拖拽吞点击。
   * 改启动页按钮或壳命令时先看这条。 */
  it("启动页的窗口按钮有内联兜底，不是只靠 addEventListener", () => {
    const html = readFileSync(SPLASH_COPIES[0] ?? "", "utf8");
    // 内联 onclick 是「脚本没跑到绑定」时的第二道；两条路必须汇到同一个入口
    expect(html).toContain("window.__splashWinAction");
    expect(html).toMatch(
      /onclick="window\.__splashWinAction && window\.__splashWinAction\('minimize'\)"/,
    );
    expect(html).toMatch(
      /onclick="window\.__splashWinAction && window\.__splashWinAction\('close'\)"/,
    );
    expect(html).toContain("performWinAction");
    // 按钮容器整体也不拖拽（个别按钮漏标 no-drag 时的第二层保险）
    const buttonsCss = html.slice(html.indexOf(".win-buttons {"), html.indexOf(".win-btn {"));
    expect(buttonsCss).toContain("-webkit-app-region: no-drag");
  });

  it("窗口按钮有壳命令兜底，且命令三处同步", () => {
    const html = readFileSync(SPLASH_COPIES[0] ?? "", "utf8");
    expect(html).toContain("win_minimize");
    expect(html).toContain("win_close");
    // 失败必须可见：都调不通时给出提示，不许静默
    expect(html).toContain("noticeWindowAction");

    const rust = readFileSync(LIB_RS, "utf8");
    expect(rust).toContain("fn win_minimize");
    expect(rust).toContain("fn win_close");
    expect(rust).toContain("win_minimize,");
    expect(rust).toContain("win_close,");

    expect(readFileSync(join(process.cwd(), "src-tauri", "build.rs"), "utf8")).toContain(
      '"win_close"',
    );
    const splashCap = readFileSync(
      join(process.cwd(), "src-tauri", "capabilities", "splash.json"),
      "utf8",
    );
    expect(splashCap).toContain('"allow-win-close"');
    expect(splashCap).toContain('"allow-win-minimize"');
  });

  it("自绘启动器（Python Win32 弹窗）已整体移除，画面只剩一个出口", () => {
    // 同一张「启动中」画面曾有两个实现（壳内嵌启动页 + 启动器自绘置顶弹窗），
    // 尺寸/最小化语义各写一份就会改一处、两边不一致。ISSUE #784 的第二轮把
    // 整个 Python 启动器删掉，画面从此只有壳内嵌的启动页一处 —— 这里把「不再
    // 长出第二份实现」变成可失败断言，避免下一个人为了「双击反馈」再画一个。
    expect(existsSync(join(process.cwd(), "scripts", "start_tauri_launcher.py"))).toBe(false);
    // 启动页那一个出口仍在，且仍有自己的紧凑 / 展开两档尺寸。
    const win = splashWindow();
    expect(win.width).toBeGreaterThan(0);
    expect(win.height).toBeGreaterThan(0);
  });

  it("日志面板吃掉窗口剩余高度（展开后不是一条窄缝，也不留空白）", () => {
    const html = readFileSync(SPLASH_COPIES[0] ?? "", "utf8");
    const panel = html.slice(html.indexOf(".log-panel {"), html.indexOf(".log-panel pre"));
    // 不再写死高度：面板 flex 撑满窗口剩余空间，窗口放大多少就显示多少行
    expect(panel).toContain("flex: 1 1 auto");
    expect(panel).not.toMatch(/height:\s*\d+px/);
    // 单行不折行 + 横向滚动必须保留，否则「加宽」会被折行悄悄取代
    expect(html).toContain("white-space: pre;");
    expect(html).toContain("overflow-x: auto;");
  });

  it("启动页把「页面加载失败」画出来，日志按级别着色（ISSUE #4328）", () => {
    const html = readFileSync(SPLASH_COPIES[0] ?? "", "utf8");
    // 交换失败（壳注入的 navigateStalled）必须有可见的错误/重试态，
    // 且重试期间不再重复 invoke 已被壳侧一次性标记挡掉的导航命令。
    expect(html).toContain("app-page-stalled");
    expect(html).toContain("navigateStalled");
    expect(html).toContain("应用页面加载失败，正在自动重试");
    expect(html).toContain("!status?.navigateStalled");
    // 日志按级别着色：级别判据与四档颜色类、段头结构线都在场
    expect(html).toContain("logLineClass");
    expect(html).toContain("LOG_LEVEL_CLASS");
    for (const cls of ["lv-error", "lv-warn", "lv-ok", "lv-step", "log-section"]) {
      expect(html).toContain(cls);
    }
    // 逐行 textContent 渲染，不走 innerHTML（日志里可能有用户数据拼出的 <）
    expect(html).toContain("replaceChildren");
    expect(html).not.toContain("logPre.innerHTML");

    const rust = readFileSync(LIB_RS, "utf8");
    // 壳侧把重导航状态注入启动页轮询的启动状态（借同一条 250ms 通道透出）
    expect(rust).toContain("fn inject_navigate_stalled");
    expect(rust).toContain('value["navigateStalled"]');
    expect(rust).toContain("renavigating: AtomicBool");
    // tcp_probe 逐个尝试全部解析地址（localhost 先解析出 ::1 的现场不再误判）
    expect(rust).toContain("for addr in addrs");
    expect(rust).not.toContain("let Some(addr) = addrs.next()");
  });

  /** ISSUE #6084：面板加了「全部 / 每份一份」的切换按钮。切分判据是段头里的
   * `[#id]` —— 壳侧写它、页面按它长按钮、`get_launch_log_section` 按它只读那一份。
   * 三处任一处改名都是静默错屏（按钮点了显示另一份 / 单份读数读不到），所以：
   * 段头必须有 id、id 必须唯一、按 id 取段的命令必须连同 ACL 三处（build.rs /
   * capabilities）一起长出来，页面侧必须用同一套正则认段头。 */
  it("日志面板按份切分：段头带 [#id]，按 id 只读一份（ISSUE #6084）", () => {
    const html = readFileSync(SPLASH_COPIES[0] ?? "", "utf8");
    const rust = readFileSync(LIB_RS, "utf8");

    // ① 壳侧：段头写成 `─ 标题 [#id] ─`，五份日志各有一个稳定 id
    expect(rust).toContain("fn render_launch_log_section");
    expect(rust).toContain("fn launch_log_sections");
    expect(rust).toContain("fn section_id_of");
    // 六个 id 是「面板能切出几屏」的上限：少一个就是那一份日志挤在「全部」
    // 里再也单看不出来。名字直接出现在 rust 源码里（for 循环那两个也在元组
    // 里逐字写着），所以这里按字面量比对。
    for (const id of [
      "launcher",
      "launcher-stderr",
      "shell",
      "nextjs-stdout",
      "nextjs-stderr",
      "shell-launch",
    ]) {
      expect(rust, `段 id ${id} 必须在壳侧存在（页面按它长按钮）`).toContain(`"${id}"`);
    }

    // ② 按 id 只读一份的命令：注册 + ACL 三处（否则运行期 not allowed by ACL）
    const rustNoTests = rust.slice(0, rust.indexOf("#[cfg(test)]"));
    expect(rustNoTests).toContain("async fn get_launch_log_section(");
    expect(rust).toContain("get_launch_log_section,");
    expect(readFileSync(join(process.cwd(), "src-tauri", "build.rs"), "utf8")).toContain(
      '"get_launch_log_section"',
    );
    expect(
      readFileSync(join(process.cwd(), "src-tauri", "capabilities", "splash.json"), "utf8"),
    ).toContain('"allow-get-launch-log-section"');

    // ③ 页面侧：标签栏 + 「全部」+ 只认段头锚点（不按段名猜）
    expect(html).toContain('id="log-tabs"');
    expect(html).toContain('class="log-tab"');
    expect(html).toContain("selectLogSection");
    expect(html).toContain("ALL_SECTION_ID");
    expect(html).toContain("SECTION_HEADER_RE");
    // 切换后常驻轮询只读那一份（把五份日志尾每轮全读一遍是白花 IO）
    expect(html).toContain("get_launch_log_section");
  });
});

/** 仓库卫生（ISSUE #4616）：db-migrate 的旧夹具曾把真 `drizzle/` 整体 rename 走来造「前提不成立」，
 * 进程死在恢复前就留下「drizzle/ 消失 + drizzle.test-bak-<pid> 孤儿备份」的现场（git status 一片 D），
 * 且 Windows 上目录 rename 常被句柄占用判 EPERM。那条夹具已改为沙箱指路（`COMFY_DB_MIGRATIONS_DIR`），
 * 这里把当年的事故形态钉成固定结构判据：仓库根不许有测试备份孤儿，被跟踪的迁移文件必须真在工作树。 */
describe("仓库卫生：迁移目录不许被测试夹具挪走（ISSUE #4616）", () => {
  it("仓库根没有 drizzle.test-bak-* 孤儿备份", () => {
    const orphans = readdirSync(process.cwd()).filter((entry) =>
      entry.startsWith("drizzle.test-bak-"),
    );
    expect(orphans, `发现 rename 夹具留下的孤儿备份：${orphans.join("、")}`).toEqual([]);
  });

  it("被 git 跟踪的 drizzle/ 迁移文件都在工作树里（不被删空）", () => {
    const tracked = execFileSync("git", ["ls-files", "drizzle"], { encoding: "utf8" })
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    expect(tracked.length, "git 里登记的 drizzle/ 文件清单不应为空").toBeGreaterThan(0);
    const missing = tracked.filter((file) => !existsSync(join(process.cwd(), file)));
    expect(missing, `这些被跟踪的迁移文件在工作树里缺失：${missing.join("、")}`).toEqual([]);
  });
});

/* ── R5 棘轮（ISSUE #6511 立，ISSUE #6601 改判）：900 是硬上限不是目标 —— 改动一个基线 > 推荐(500)
 * 的 src 文件时**不得增长**（上限 = 基线），触碰但没改长 ⇒ 放行、只出收缩建议读数。基线取自 git
 * 合并基线（沙箱无 origin ⇒ 回落 HEAD）；不碰不受限；无基线（非 git 环境）⇒ 跳过、不误伤。 ── */
describe("R5 棘轮：改超限文件不得增长（ISSUE #6511 / #6601）", () => {
  /** 写一个恰好 n 行的 .ts（每行一条普通注释，不触发其它规则）；`mark` 改内容不改行数。 */
  function writeSrcLines(rel: string, n: number, mark = "") {
    const abs = join(workdir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    const body = Array.from({ length: n }, (_, i) => `// row${mark} ${i + 1}`).join("\n");
    writeFileSync(abs, `${body}\n`);
  }
  function git(args: Array<string>) {
    execFileSync("git", args, { cwd: workdir, stdio: "ignore" });
  }
  /** 把当前工作树作为基线提交（沙箱没有 origin ⇒ 判据的 resolveBaseRef 回落到 HEAD）。 */
  function commitBase() {
    git(["init", "-q"]);
    git(["config", "user.email", "gate@example.com"]);
    git(["config", "user.name", "gate"]);
    // 宿主全局开了 commit.gpgsign 时临时仓裸 commit 会失败，显式关掉（同族夹具一致）。
    git(["config", "commit.gpgsign", "false"]);
    git(["add", "-A"]);
    git(["commit", "-q", "-m", "base"]);
  }

  it("基线 > 推荐、本次改大 → 阻断并点名文件", () => {
    writeSrcLines("src/lib/comfyui/big.ts", 600);
    commitBase();
    writeSrcLines("src/lib/comfyui/big.ts", 610);
    const { code, output } = run();
    expect(code).toBe(1);
    expect(output).toContain("R5 收缩棘轮");
    expect(output).toContain("src/lib/comfyui/big.ts");
  });

  it("改大一行即拦（#6601：上限就是基线）", () => {
    writeSrcLines("src/lib/comfyui/big.ts", 600);
    commitBase();
    writeSrcLines("src/lib/comfyui/big.ts", 601);
    const { code, output } = run();
    expect(code).toBe(1);
    expect(output).toContain("R5 收缩棘轮");
    // 锁不变量而不是锁字面值（行数按 split("\n") 数，与写入口的 n 差一个尾行）：上限 == 基线。
    expect(output).toMatch(/基线 (?<base>\d+) 行 > 推荐 500,不得增长\(上限 \k<base> 行\)/);
  });

  it("#6571 现场：改内容不改行数 → 放行，但出收缩建议读数", () => {
    writeSrcLines("src/lib/comfyui/tier.ts", 603);
    commitBase();
    // 纯换 token 那一族：行数一字不变（603 → 603），原口径要它净减 30 行才放行。
    writeSrcLines("src/lib/comfyui/tier.ts", 603, "s");
    const { code, output } = run();
    expect(code).toBe(0);
    expect(output).not.toContain("R5 收缩棘轮");
    expect(output).toContain("R5 棘轮读数");
    expect(output).toMatch(/建议收到 ≤ \d+ 行/);
  });

  it("基线 > 推荐、本次变小 → 放行（不再强塞收缩台阶）", () => {
    writeSrcLines("src/lib/comfyui/big.ts", 600);
    commitBase();
    writeSrcLines("src/lib/comfyui/big.ts", 560);
    const { code, output } = run();
    expect(output).not.toContain("R5 收缩棘轮");
    expect(code).toBe(0);
  });

  it("接近推荐：降到推荐以上也放行（520→510）", () => {
    writeSrcLines("src/lib/comfyui/near.ts", 520);
    commitBase();
    writeSrcLines("src/lib/comfyui/near.ts", 510);
    const { code, output } = run();
    expect(output).not.toContain("R5 收缩棘轮");
    expect(code).toBe(0);
  });

  it("接近推荐：改大一行仍拦（520→521，不再要求降到 500 以下）", () => {
    writeSrcLines("src/lib/comfyui/near.ts", 520);
    commitBase();
    writeSrcLines("src/lib/comfyui/near.ts", 521);
    const { code, output } = run();
    expect(output).toContain("R5 收缩棘轮");
    expect(code).toBe(1);
  });

  it("基线 ≤ 推荐：不受棘轮，可增长", () => {
    writeSrcLines("src/lib/comfyui/small.ts", 400);
    commitBase();
    writeSrcLines("src/lib/comfyui/small.ts", 480);
    const { code, output } = run();
    expect(output).not.toContain("R5 收缩棘轮");
    expect(code).toBe(0);
  });

  it("不碰的超限文件：不受限（不是第二道尺寸闸，也不出读数）", () => {
    writeSrcLines("src/lib/comfyui/untouched.ts", 600);
    commitBase();
    writeSrcLines("src/lib/comfyui/other.ts", 10);
    const { code, output } = run();
    expect(output).not.toContain("R5 收缩棘轮");
    expect(output).not.toContain("R5 棘轮读数");
    expect(code).toBe(0);
  });

  it("非 git 环境（无基线）：棘轮跳过，硬闸仍在", () => {
    writeSrcLines("src/lib/comfyui/huge.ts", 901);
    const { code, output } = run();
    expect(output).not.toContain("R5 收缩棘轮");
    expect(output).toContain("R5 超限文件");
    expect(code).toBe(1);
  });

  it("测试文件同口径：src 下基线 > 推荐的 .test.ts 被改大 → 阻断", () => {
    writeSrcLines("src/lib/comfyui/heavy.test.ts", 600);
    commitBase();
    writeSrcLines("src/lib/comfyui/heavy.test.ts", 610);
    const { code, output } = run();
    expect(code).toBe(1);
    expect(output).toContain("R5 收缩棘轮");
    expect(output).toContain("src/lib/comfyui/heavy.test.ts");
  });

  it("新建文件超过 500 行 → 阻断并点名（src 面）", () => {
    commitBase();
    writeSrcLines("src/lib/comfyui/fresh.ts", 501);
    git(["add", "-A"]);
    const { code, output } = run();
    expect(code).toBe(1);
    expect(output).toContain("R5 新文件目标值");
    expect(output).toContain("src/lib/comfyui/fresh.ts");
  });

  it("新建文件 500 行整 → 放行（边界）", () => {
    commitBase();
    writeSrcLines("src/lib/comfyui/fresh.ts", 499);
    git(["add", "-A"]);
    const { code, output } = run();
    expect(output).not.toContain("R5 新文件目标值");
    expect(code).toBe(0);
  });

  it("tests/ 下新建超过 500 行的测试文件同口径阻断", () => {
    commitBase();
    mkdirSync(join(workdir, "tests"), { recursive: true });
    writeFileSync(
      join(workdir, "tests", "fresh.test.ts"),
      Array.from({ length: 501 }, (_, i) => `// row ${i + 1}`).join("\n"),
    );
    git(["add", "-A"]);
    const { code, output } = run();
    expect(code).toBe(1);
    expect(output).toContain("R5 新文件目标值");
    expect(output).toContain("tests/fresh.test.ts");
  });
});
