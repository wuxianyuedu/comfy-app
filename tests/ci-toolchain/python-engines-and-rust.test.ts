// 工具链自证的判据（原 `tests/ci-toolchain-selfcheck.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：Python 候选表 / engines.node / Rust 取证 / 失败取证。
import path from "node:path";
import { describe, expect, it } from "vitest";
import { pythonForensics } from "../../scripts/ci/ci-toolchain-python.mjs";
import {
  cargoForensics,
  nodeAllowed,
  nodeVerdict,
  parseVersion,
} from "../../scripts/ci/ci-toolchain-selfcheck.mjs";
import { pythonCandidates, pythonProbeArgs } from "../../src/lib/process/python-candidates";
import {
  read,
  readEnginesNode,
  requireVersion,
  norm,
  candidatesInSource,
} from "../helpers/ci-toolchain-fixtures";

describe("工具链自证：Python 候选表只有一份答案", () => {
  it("脚本里的候选与共享件逐项相同（含顺序）", () => {
    /* 候选表随 Python 那一层拆到了 `ci-toolchain-python.mjs`（selfcheck 的 900 行
     * 硬闸要求把「机制」与「编排」分开）—— 扫描面跟着走，别指到已经搬走的地方。 */
    const text = read("scripts/ci/ci-toolchain-python.mjs");
    /* 扫描面先自证：抠不到表说明下面几条是空转。 */
    const found = candidatesInSource(text, "PY_CANDIDATES");
    expect(found, "抠不到 PY_CANDIDATES —— 扫描面指错了地方").not.toEqual([]);
    expect(found).toEqual([...pythonCandidates("win32"), ...pythonCandidates("linux")]);
  });

  it("`py` 的 `-3` 在脚本里也没丢（裸 py 是「列出已装版本」并退非零）", () => {
    /* 只判「那份表里有 `py: ["-3"` 这一条」这**一件事**，不判它外面套了什么
     * （`/** @type … *\/ ({...})` 这种 JSDoc 归 TS 类型，与判据无关）。 */
    const text = read("scripts/ci/ci-toolchain-python.mjs");
    const block = /PY_PROBE_ARGS[\s\S]{0,120}?\n\n/.exec(text)?.[0] ?? "";
    expect(block, "抠不到 PY_PROBE_ARGS —— 扫描面指错了地方").not.toBe("");
    expect(block).toContain('py: ["-3"');
    expect(pythonProbeArgs("py", ["--version"])).toEqual(["-3", "--version"]);
  });

  it("门禁脚本（.cjs）的候选表也对得上 —— 三处一份答案", () => {
    const gate = read("scripts/gates/check-app-port-vectors.cjs");
    const found = candidatesInSource(gate, "PYTHON_CANDIDATES");
    expect(found, "抠不到 PYTHON_CANDIDATES —— 扫描面指错了地方").not.toEqual([]);
    expect(found).toEqual([...pythonCandidates("win32"), ...pythonCandidates("linux")]);
    expect(gate).toMatch(/PYTHON_PROBE_ARGS\s*=\s*\{\s*py:\s*\["-3"/);
  });
});
describe("工具链自证：engines.node 的区间", () => {
  it("范围之内的过", () => {
    /* `>=26.12.1` 一档（那次改动 收紧之后的 `package.json`）—— 高于下界的都要过。 */
    for (const v of ["26.12.1", "26.12.2", "26.20.0", "27.0.0", "30.1.0"]) {
      expect(nodeAllowed(requireVersion(v)), v).toBe(true);
    }
  });

  it("范围之外的拦 —— 含下界那一个版本自身（26.12.0 是这一次的坑）", () => {
    /* `26.12.0` 正好在下界之下：只比 major / minor 的写法会把它读成「过」。
     * （caret 上界那一档随 那次改动 一起走掉了 —— 现在只剩一个无上界区间。） */
    for (const v of ["20.11.0", "22.22.1", "24.14.9", "25.3.0", "26.12.0"]) {
      expect(nodeAllowed(requireVersion(v)), v).toBe(false);
    }
  });

  it("与 package.json 的 engines.node 对账（改了一侧另一侧会红）", () => {
    const parsed: unknown = JSON.parse(read("package.json"));
    const engines = readEnginesNode(parsed);
    /* 逐段核对：写死的范围与 `package.json` 声明的**同一批边界**。不解析语义版本区间
     * （那要一个依赖，而这一步要在「什么都还没装好」的机器上跑），只判「边界数字对得上」。
     *
     * ⚠️ 那次改动 收紧成 `>=26.12.1` 时这串**没**跟着改 ⇒ 本用例因此变红，而它正是这一格
     * 唯一能对上两侧的判据（那次改动）。 */
    for (const boundary of ["26.12.1"]) {
      expect(engines, `engines.node 里没有 ${boundary}`).toContain(boundary);
    }
    expect(engines).toBe(">=26.12.1");
  });

  it("版本串解析：带不带 `v` 前缀都认，读不到就答 null", () => {
    expect(parseVersion("v24.20.0")).toEqual({
      major: 24,
      minor: 20,
      patch: 0,
    });
    expect(parseVersion("24.20.0")).toEqual({ major: 24, minor: 20, patch: 0 });
    expect(parseVersion("(node 不可用)")).toBeNull();
  });

  it("读不到版本时判「node 不可用」，不把 `null` 交给 nodeAllowed", () => {
    /* 「这一格的 node 够不够用」只有一份判定（`nodeVerdict`），它答的是**两件不同的事**：
     * 「没探到 node」（退出码非 0 / 输出里没有 `x.y.z`）与「版本不在范围内」。
     * 前者绝不能把 `null` 交给 `nodeAllowed`（它按 `v.major` 取字段，会抛 TypeError），
     * 也不能被读成「放行」。 */
    expect(nodeVerdict({ ok: false, out: "" })).toBe("node 不可用");
    expect(nodeVerdict({ ok: true, out: "(node 不可用)" })).toBe("node 不可用");
  });

  it("读得到版本时只答够不够用：够用回 null，不够用带上实际版本", () => {
    expect(nodeVerdict({ ok: true, out: "v26.15.1" })).toBeNull();
    const bad = nodeVerdict({ ok: true, out: "v26.12.0" });
    expect(bad, "下界之下的版本必须被判出来").toContain("不在 engines.node 范围内");
    /* 判红那一行带上的是**声明的下界**，且不另抄一份字面量：与 `package.json` 的
     * `engines.node` 对不上就是那一行又在说假话（声明收紧过的那一次现场）。 */
    expect(bad).toContain("v26.12.0");
    expect(bad).toContain(`（${readEnginesNode(JSON.parse(read("package.json")))}）`);
  });
});
/**
 * Rust 那一格的取证（那次改动）：今天失败只有 `(cargo 不可用)` 五个字，而桌面成品包
 * 02:00 那一跑就是这么红的 —— 机上装着 cargo，差的是**执行账号**（runner 是服务账号，
 * `CARGO_HOME` / `G:\\.cargo\\bin` 在开发者会话那侧）。取证把「这个账号看不见」与「没装」分开。
 */
describe("工具链自证：Rust 那一格的取证（那次改动）", () => {
  /** 把 `path.join` 的盘符形态归一化（Windows 上 join 出 `\`，posix 上出 `/`）。 */
  const normPath = (s: string) => s.replaceAll("\\", "/").toLowerCase();

  it("`CARGO_HOME` 在却在 PATH 上找不到 ⇒ 直说「代理在盘上、缺的是 PATH」", () => {
    const home = path.join("/G", ".cargo");
    const lines = cargoForensics({
      platform: "linux",
      env: { PATH: "/usr/bin", CARGO_HOME: home, RUSTUP_HOME: "/home/u/.rustup" },
      isFile: (p) => normPath(p) === normPath(path.join(home, "bin", "cargo")),
    }).join("\n");
    expect(lines).toContain(`CARGO_HOME：${home}`);
    expect(lines).toContain("这一格的 PATH 上没有它");
    expect(normPath(lines)).toContain(normPath(path.join(home, "bin", "cargo")));
    /* PATH 原文必须念得到 —— 它是「这一格读到的那一串对不对」这件事的唯一读数。 */
    expect(lines).toContain("PATH 原文");
  });

  it("Windows 上 `.exe` / `.EXE` 只算一个命中（不区分大小写的文件系统不许读成两个）", () => {
    const home = String.raw`G:\.cargo`;
    const text = cargoForensics({
      platform: "win32",
      env: { PATH: String.raw`C:\Windows`, CARGO_HOME: home },
      isFile: () => true,
    }).join("\n");
    const listed = text.match(/G:\\\.cargo\\bin\\cargo\S*/g) ?? [];
    expect(listed.length).toBe(1);
  });

  it("那一对变量都不在场 ⇒ 念「这一格的变量表里没有它」（给读绘本的人指路）", () => {
    const lines = cargoForensics({
      platform: "linux",
      env: { PATH: "/usr/bin" },
      isFile: () => false,
    }).join("\n");
    expect(lines).toContain("CARGO_HOME：（这一格的变量表里没有它");
    expect(lines).toContain("RUSTUP_HOME：（这一格的变量表里没有它");
  });

  it("`CARGO_HOME` 在、而它指的地方没有代理 ⇒ 说清楚是真没装 / 值指错了，不谎报「只是 PATH 上没有」", () => {
    const lines = cargoForensics({
      platform: "linux",
      env: { PATH: "/usr/bin", CARGO_HOME: "/nowhere" },
      isFile: () => false,
    }).join("\n");
    expect(lines).toContain("要么工具链不在这台机上、要么 `CARGO_HOME` 这个值指错了");
    expect(lines).not.toContain("只是这一格的 PATH 上没有它");
  });
});
describe("工具链自证：失败时的取证（那次改动 第三轮）", () => {
  it("探到「一个都没有」时，把执行账号 / PATH / 安装位置命中一并打出来", () => {
    /* 落点由脚本用**平台的** `path.join` 拼（POSIX 给 `/L/Programs/Python`、
     * Windows 给 `\\L\\Programs\\Python`），所以注入的两个判据也按同一形态拼 ——
     * 写死正斜杠字面量只在 POSIX 宿主上命中（本文件最初就这么写，在自托管节点上红）。 */
    const lRoot = path.join("/home/u/AppData/Local", "Programs", "Python");
    const lines = pythonForensics({
      env: {
        // 用**宿主的分隔符**拼两条目：`/a:/b` 在 Windows 上是一整条，
        // 那两条断言就会红在「宿主分隔符」而不是被测逻辑上。
        PATH: ["/a", "/b"].join(path.delimiter),
        LOCALAPPDATA: "/home/u/AppData/Local",
        ProgramFiles: "/Program Files",
      },
      account: String.raw`RUNNER\svc`,
      existing: (p) => p === lRoot,
      listDirs: (p) => (p === lRoot ? [path.join(p, "Python312")] : []),
    });
    const text = lines.join("\n");
    expect(text).toContain(String.raw`执行账号: RUNNER\svc`);
    expect(text).toContain("  /a");
    expect(text).toContain("  /b");
    // 位置命中 → 说明「装过、只是这个账号 PATH 里没有」，与「真没装」分开。
    expect(norm(text)).toContain(norm(path.join(lRoot, "Python312")));
    expect(text).not.toContain("一个都没找到");
  });

  it("位置也没命中时明说「更像这台机真的没装」", () => {
    const text = pythonForensics({
      env: { PATH: "/a" },
      account: "svc",
      existing: () => false,
      listDirs: () => [],
    }).join("\n");
    expect(text).toContain("一个都没找到 —— 更像「这台机真的没装」");
  });

  it("落点按「这台机的实际布局」问：PATH 上的盘符与别人的 profile 都算", () => {
    /* 现场教的一课（那次改动 第三轮第二跑）：那台机把用户数据与程序放在 `D:` 盘，
     * 而标准落点（`%LOCALAPPDATA%\Programs\Python` 一族）**零命中** —— 只查标准
     * 落点会得出「这台机真的没装」，可 PATH 里明明带着 `D:\...`。判据是
     * 「取证必须覆盖这台机实际用的盘符，以及**其他账号** profile 里的按用户安装」
     * （`D:\Users\yuedu\...` 正是「yuedu 会话有、SYSTEM 构建账号没有」的那一格）。 */
    const probed: Array<string> = [];
    pythonForensics({
      env: {
        // 只用分号当分隔符（Windows 形态）—— 这里的 env 是合成的 PATH，不是本机的。
        PATH: String.raw`C:\Windows\system32;D:\Program Files\nodejs`,
        LOCALAPPDATA: String.raw`C:\srv\AppData\Local`,
        ProgramFiles: String.raw`C:\Program Files`,
      },
      account: String.raw`NT AUTHORITY\SYSTEM`,
      existing: (p) => {
        probed.push(p);
        return false;
      },
      /* 只让 `D:` 盘那根 Users 列举出一个 profile —— 其余 Users 根返回空。
       * 判「是不是 D: 盘的 Users 根」按**归一后的正斜杠形态**，不写字面量：
       * 脚本用平台的 `path.join` 拼，POSIX 宿主上会得到 `D:\/Users` 这种混种形态，
       * 写死会漂（这是判据自身的可移植性，不是被测逻辑的形态）。 */
      listDirs: (p) =>
        /^d:\/+users\/?$/i.test(p.replaceAll("\\", "/")) ? [String.raw`D:\Users\yuedu`] : [],
    });
    /* 一律按**归一后的正斜杠形态**断言落点身份 —— 脚本用平台 `path.join` 拼，
     * POSIX 宿主上会出现 `D:\/...` 这类混种分隔符；判的是「探了哪个落点」，
     * 不是「分隔符长什么样」。 */
    const normalizeProbed = (x: string) =>
      x
        .replaceAll("\\", "/")
        .replaceAll(/\/{2,}/g, "/")
        .toLowerCase();
    const set = new Set(probed.map(normalizeProbed));
    // 标准落点仍在（不能为了新形态把既有的四个丢了）。
    expect(set.has(normalizeProbed(String.raw`C:\srv\AppData\Local\Programs\Python`))).toBe(true);
    // 这台机 PATH 上出现过的盘符下的同类位置也探了（不是只探 C:）。
    expect(set.has("d:/program files/python")).toBe(true);
    expect(set.has("d:/python")).toBe(true);
    // 别人的按用户安装 —— 最初的症状就在这一格。
    expect(set.has("d:/users/yuedu/appdata/local/programs/python")).toBe(true);
  });

  it("四个安装根都覆盖（含别人装的那两个），不只是「我们指望它装在哪」", () => {
    const roots: Array<string> = [];
    pythonForensics({
      env: {
        PATH: "/a",
        LOCALAPPDATA: "/L",
        ProgramFiles: "/PF",
        "ProgramFiles(x86)": "/PFx86",
        ALLUSERSPROFILE: "/ALL",
      },
      account: "svc",
      existing: (p) => {
        roots.push(p);
        return false;
      },
      listDirs: () => [],
    });
    /* `existing` 收到的就是逐条探过的根 —— 断言的是「探了哪四个」。
     * 期望值同样按**平台的 `path.join`** 拼（脚本就是这么拼的）：写死正斜杠
     * 字面量会让这条判据只在 POSIX 宿主上成立。 */
    expect(roots.map(norm)).toEqual(
      [
        path.join("/L", "Programs", "Python"),
        path.join("/PF", "Python"),
        path.join("/PFx86", "Python"),
        path.join("/ALL", "Python"),
      ].map(norm),
    );
  });
});
