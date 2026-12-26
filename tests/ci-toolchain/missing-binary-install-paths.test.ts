// 工具链自证的判据（原 `tests/ci-toolchain-selfcheck.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：缺件时的安装路径、pnpm 找不到时的取证。
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  installPython,
  PYTHON_EMBED_VERSION,
  wingetAtStandardLocation,
  wingetCandidates,
} from "../../scripts/ci/ci-toolchain-python.mjs";
import {
  findPnpm,
  pnpmForensics,
  pnpmPathEntries,
  pnpmPathValue,
} from "../../scripts/ci/ci-toolchain-pnpm.mjs";
import { WIN32, read, norm } from "../helpers/ci-toolchain-fixtures";

describe("工具链自证：缺件时的安装路径（那次改动 第二、三轮）", () => {
  /**
   * 把**三条通道的接缝全注入死**的公共夹具（那次改动 第六轮）。
   * 只注入 `findExe` 时 `installPython` 仍会走完三条通道，末条 embed **真去 python.org 下载/解压/写盘**：残留 `python-embeded/` 让下一跑读到上一跑的目录（`expected true to be false`），冷节点上还撞 30s 全局超时。
   * 故接缝按「会不会碰外部世界」列全：`run`/`findExe`、`existing`、`download`/`unzip`/`mkdir`/`cwd`（第三条通道的落点）。
   */
  const noExternalAction = {
    platform: WIN32,
    env: { LOCALAPPDATA: "/L" },
    existing: () => false,
    mkdir: () => undefined,
    download: () => undefined,
    unzip: () => undefined,
    cwd: mkdtempSync(path.join(tmpdir(), "selfcheck-inert-")),
    /* ⚠️ 上面这一串是按「**用例传了什么**」列的，而漏掉一个就仍然会真去读盘。
     * 这一条是**两个**查找面（那次改动）：`findExe` 回答「这台机器上有没有」，
     * `findExeUnder` 回答「这个目录下有没有」—— `scoop` 通道按落点逐个问的是后者。
     * 只给前者时那一半会绕过它直取模块实现读真 fs（下面那条结构判据钉住这件事）。 */
    findExe: () => null,
    findExeUnder: () => null,
    listDirs: () => [],
  };

  it("winget 不在 PATH 上时，仍按用户级标准落点再找一遍", () => {
    /* 现场：`winget` 常年在盘上却不在构建会话的 PATH 上（`WindowsApps` 那条按用户
     * 追加的路径要新会话才生效）。少了这一条，「机器上有 winget」会被读成「没有」。
     * 这里直判落点拼法（本机没有那个文件，所以 `installPython` 的分支由它决定）；
     * 真起 `winget` 那一档不可能在开发机上判 —— 由这段拼法本身承担。 */
    /* 被测实现用平台的 `path.join` 拼，所以落点身份按**归一形态**比。 */
    const want = norm(path.join("/L", "Microsoft", "WindowsApps", "winget.exe"));
    const existing = (p: string) => norm(p) === want;
    expect(norm(wingetAtStandardLocation({ LOCALAPPDATA: "/L" }, existing) ?? "")).toBe(want);
    // 盘上真没有时不编一个路径出来（那会让下面的 `winget install` 以 ENOENT 失败）。
    expect(wingetAtStandardLocation({ LOCALAPPDATA: "/L" }, () => false)).toBeNull();
    // 没有 LOCALAPPDATA 时不拼出一个相对路径来冒充绝对路径。
    expect(wingetAtStandardLocation({})).toBeNull();
  });

  it("落点是**一串**：本账号 → 其他账号的 profile → 各盘 Program Files（只探本账号会把「找错 profile」报成「没有 winget」）", () => {
    /* 现场（那次改动 第四轮）：构建账号是 `NT AUTHORITY\SYSTEM`，而 winget 是
     * **按用户**装的 MSIX 别名 —— 它的落点在**装它的那个用户**的 profile 下，SYSTEM
     * 的 `%LOCALAPPDATA%` 里结构上不可能有它。只探本账号时，日志报的是「盘上也没
     * 找到 winget」，而真因是「找错了账号的 profile」。 */
    /* 列目录注入进来，断言与开发机上有没有 `C:\Users` **无关**（真实现读 `fs`，
     * 在 Linux 上恒空 —— 那样这条用例会随环境静默变绿）。 */
    const cands = wingetCandidates(
      /* PATH 里带 `D:\` —— 盘符靠它反推，与 `pythonInstallRoots` 共用同一份证据。 */
      { PATH: String.raw`D:\x;`, LOCALAPPDATA: "/L", ProgramFiles: "/PF" },
      (root) => (root === String.raw`C:\Users` ? [String.raw`C:\Users\other`] : []),
    );
    /* 一律按**归一形态**比：被测实现用平台的 `path.join` 拼，写死分隔符
     * 只在某一侧的宿主上成立（本文件最初写死了，Windows 节点上红）。 */
    const has = (x: string) => cands.map(norm).includes(norm(x));
    /* 顺序即语义：本账号在最前（人机同账号时它一次就中），机器级在最后兜底。 */
    expect(norm(cands[0] ?? "")).toBe(
      norm(path.join("/L", "Microsoft", "WindowsApps", "winget.exe")),
    );
    /* 其他账号那一条要补 `AppData\Local`（MSIX 按用户安装落在那儿）—— 少补这一段
     * 会拼成一条不存在的路径。 */
    expect(has(String.raw`C:\Users\other\AppData\Local\Microsoft\WindowsApps\winget.exe`)).toBe(
      true,
    );
    /* 盘符从 PATH 反推的 —— `D:` 盘上的程序目录也在候选里（写死 `C:` 就会漏）。 */
    expect(has(String.raw`D:\Program Files\WindowsApps\winget.exe`)).toBe(true);
    expect(has("/PF/Microsoft/WindowsApps/winget.exe")).toBe(true);
  });

  it("别的 profile 读不动时只是少几个候选，不抛", () => {
    /* 真实现是 `fs.readdirSync`，别人 profile 权限不足时会抛 —— 而这一步的语义
     * 只是「少几个候选」，不该让整步工具链自证炸掉。 */
    const cands = wingetCandidates({ LOCALAPPDATA: "/L" }, () => {
      throw new Error("权限不足");
    });
    expect(cands.map(norm)).toContain(
      norm(path.join("/L", "Microsoft", "WindowsApps", "winget.exe")),
    );
  });

  it("POSIX 上按平台挑唯一一个包管理器；一个都不在时不猜、不动手", () => {
    /* Linux：apt-get / dnf / apk 里挑**第一个 `--version` 答得上的**那一档
     * （`apt-get` 排在最前，所以模拟「只有 dnf 在」时 apt-get 会先被问一次、
     * 答不上来才轮到 dnf —— 顺序本身是判据）。 */
    const ran: Array<string> = [];
    const linux = installPython({
      platform: "linux",
      run: (cmd, args) => {
        ran.push(`${cmd} ${args.join(" ")}`);
        // 只有 dnf 在盘上：其余两个连 `--version` 都不答。
        if (cmd === "dnf") {
          return { ok: true, out: "" };
        }
        return { ok: false, out: "" };
      },
    });
    expect(ran[0]).toBe("apt-get --version");
    expect(ran).toContain("dnf --version");
    expect(ran).toContain("dnf install -y python3");
    // 刻意**不**替人 sudo：权限那一层归平台侧的人（无人值守里一次提示 = 一次挂死）。
    expect(ran.some((c) => c.includes("sudo"))).toBe(false);
    expect(linux.reason === null || typeof linux.reason === "string").toBe(true);

    // 一个都不在 ⇒ 如实说「请自行安装」，而不是猜一个可能不存在的包管理器。
    const none = installPython({
      platform: "linux",
      run: () => ({ ok: false, out: "" }),
    });
    expect(none.installed).toBe(false);
    expect(none.reason).toContain("apt-get");

    // macOS 只认 brew（没有它就给 python.org 这条出口）。
    const mac = installPython({
      platform: "darwin",
      run: () => ({ ok: false, out: "" }),
    });
    expect(mac.installed).toBe(false);
    expect(mac.reason).toContain("brew");

    // 有 brew 就真去装（装成与否无所谓，判据只钉「跑了哪条」）。
    const brewRan: Array<string> = [];
    installPython({
      platform: "darwin",
      run: (cmd, args) => {
        brewRan.push(`${cmd} ${args.join(" ")}`);
        // `--version` 答得上 = 它在盘上；装那一趟让它退非零，走的正是失败分支。
        return { ok: args[0] === "--version", out: "" };
      },
    });
    expect(brewRan).toContain("brew --version");
    expect(brewRan).toContain("brew install python@3.12");
  });

  it("`--scope user` 不成时再试机器级 —— SYSTEM 账号看不见用户级安装", () => {
    /* 现场（那次改动 第三轮）：Runner 以 `NT AUTHORITY\SYSTEM` 跑、用的是机器 PATH，
     * 而 `--scope user` 把包装进当前用户的配置目录 —— 那条路对 SYSTEM 要么装不上、
     * 要么装到一个这次构建之后的会话也看不见的地方。所以两个 scope 都要试。 */
    const scopes: Array<string> = [];
    installPython({
      ...noExternalAction,
      /* 「装完找解释器」必须注入成**一定找不到**：真实现扫安装根读真 fs，
       * 而跑判据的那台机器上若碰巧装着 Python，第一条 scope 就会提前成功返回、
       * 第二条根本不会跑 —— 一条判「两条都试」的用例于是随环境变成恒假
       * （本文件最初漏了这个注入面，在自托管 Windows 节点上红了 1 条）。 */
      findExe: () => null,
      // `winget --version` 答得上（用 PATH 上那个名字）；两条 install 都报成功。
      run: (_cmd, args) => {
        if (args.includes("--scope")) {
          scopes.push(args[args.indexOf("--scope") + 1] ?? "");
        }
        return { ok: true, out: "" };
      },
    });
    expect(scopes).toEqual(["user", "machine"]);
  });

  it("winget 那条路**也**经过注入面：两个接缝都注入后，链接目录里真放着解释器也读不到", () => {
    /* 接缝齐了但有一处直呼实现：`winget` 分支在「按链接目录再找一遍」那档**直接调**模块级
     * `findExeUnder` —— 第二个通真 fs 的口（注入的 `findExe` 管不到它）。实测两个接缝都注入
     * `() => null`，链接目录里**真放**一个 `python.exe` 仍得 `installed === true`、path 指向真文件。
     * 用真文件而不 mock `fs`：这一格判的正是「还有没有人去问真 fs」。 */
    const localAppData = mkdtempSync(path.join(tmpdir(), "selfcheck-links-"));
    try {
      const links = path.join(localAppData, "Microsoft", "WinGet", "Links");
      mkdirSync(links, { recursive: true });
      writeFileSync(path.join(links, "python.exe"), "");
      const r = installPython({
        ...noExternalAction,
        env: {
          LOCALAPPDATA: localAppData,
        },
        run: () => ({ ok: true, out: "" }),
      });
      expect(r.installed).toBe(false);
    } finally {
      rmSync(localAppData, { recursive: true, force: true });
    }
  });

  it("两条 scope 都试过仍拿不到解释器时，把「试过什么」写进 reason", () => {
    const r = installPython({
      ...noExternalAction,
      /* `run` 对 `--scope` 那两条报失败，对其余（`winget --version`、`scoop …`）
       * 报成功 —— 后面两条通道因此仍会被走到，它们的接缝同样由夹具注入死。 */
      run: (_cmd, args) =>
        args.includes("--scope") ? { ok: false, out: "boom" } : { ok: true, out: "" },
    });
    expect(r.installed).toBe(false);
    expect(r.reason).toContain("user");
    expect(r.reason).toContain("machine");
  });

  /* 「既判也装」是**三条按序**的通道（那次改动 第三轮）：`winget --scope user` 在本节点上
   * 两条路都不通（msstore 源没达成协议 / `--accept-msstore-source-agreements` 要管理员），
   * 所以最后那条「官方 embed 包解到检出本地」才是这里唯一真跑通过的一条。
   * 下面用注入的 run 把三条各自的**断点**逐条照亮。 */
  const win = {
    platform: WIN32,
    env: {
      LOCALAPPDATA: "/L",
      USERPROFILE: "/U",
      TEMP: "/T",
    },
    existing: () => false,
    /* 「装完找解释器」读真 fs —— 注入成一定找不到，结论才只取决于下面注入的 run。 */
    findExe: () => null,
  };

  it("winget 与 scoop 都不在盘上时，落到官方 embed 包（下载 → 解压 → 复判都走过）", () => {
    const downloaded: Array<string> = [];
    const unzipped: Array<string> = [];
    const r = installPython({
      ...win,
      /* 一个干净的 cwd：embed 包解在 `<cwd>/python-embeded`，指到仓库根会让这条
       * 用例读到**上一跑真装出来的**那个目录、于是下载这一步根本不会发生。 */
      cwd: mkdtempSync(path.join(tmpdir(), "selfcheck-embed-")),
      run: () => ({ ok: false, out: "" }),
      /* `mkdir` 必须是真的：`unzip` 要在里面落一个 `python.exe`，而判据读的正是它。 */
      mkdir: (p: string) => {
        mkdirSync(p, { recursive: true });
      },
      download: (url: string) => {
        downloaded.push(url);
      },
      unzip: (_zip: string, dest: string) => {
        unzipped.push(dest);
        writeFileSync(path.join(dest, "python.exe"), "");
      },
      existing: (p: string) => existsSync(p),
    });
    expect(r.channel).toBe("embed");
    expect(downloaded[0]).toContain("python.org/ftp/python/");
    expect(unzipped[0]).toContain("python-embeded");
    expect(r.installed).toBe(true);
    expect(r.path).toMatch(/python-embeded.*python\.exe$/);
  });

  it("embed 包固定版本号，不取 latest（同一提交在两台节点上要装出同一个 Python）", () => {
    expect(PYTHON_EMBED_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(read("scripts/ci/ci-toolchain-selfcheck.mjs")).not.toContain("/latest/");
  });

  it("三条通道全断时，reason 逐条点名各自断在哪（不糊成一句「装不上」）", () => {
    const r = installPython({
      ...win,
      cwd: mkdtempSync(path.join(tmpdir(), "selfcheck-dead-")),
      run: () => ({ ok: false, out: "" }),
      existing: () => false,
      mkdir: () => undefined,
      download: () => {
        throw new Error("网络不可达");
      },
      unzip: () => undefined,
    });
    expect(r.installed).toBe(false);
    for (const channel of ["winget", "scoop", "embed"]) {
      expect(r.reason, `reason 里没点名 ${channel}`).toContain(channel);
    }
  });
});
/**
 * 「pnpm 不可用」时的取证（那次改动）。两次猜测（cmd.exe 退路、`.PS1` 候选）都没修好，
 * 而历史上同一次构建里 `pnpm install` 跑得通 ⇒ 「缺一条候选规则」解释不通。缺的是**读数**：
 * 这一步看到的 `PATH` 是什么、逐条命中在哪 —— 人答得出而这里答不出，只可能是执行上下文（服务账号读机器 PATH、子进程继承的不是同一份）不同。
 */
describe("工具链自证：pnpm 找不到时要有取证（那次改动）", () => {
  it("逐条打印 PATH，并点名 pnpm* 在各目录的命中", () => {
    const lines = pnpmForensics({
      platform: "win32",
      env: { PATH: String.raw`C:\Windows;C:\Program Files\nodejs` },
      isFile: () => false,
    });
    const text = lines.join("\n");
    // PATH 的两条都要打出来（人是照它判「这个账号看得见什么」的）。
    expect(text).toContain(String.raw`C:\Windows`);
    expect(text).toContain(String.raw`C:\Program Files\nodejs`);
    // 零命中时要说清「是这个账号 PATH 上没有」，而不是留一片空白。
    expect(text).toContain("一个都没命中");
  });

  it("命中时逐条点名（形态一起打，人才判得出「名字在但起不来」）", () => {
    /* 形态大小写按**判据自己拼出来的**写（后缀表用 `PATHEXT` 的大写惯例）——
     * 写小写会让这条用例判的是宿主的大小写敏感，不是被测逻辑（同文件其它用例
     * 对 `.PS1` / `.CMD` 的处理一致）。 */
    const lines = pnpmForensics({
      platform: "win32",
      env: { PATH: String.raw`C:\Program Files\nodejs` },
      isFile: (candidate) => candidate.endsWith("pnpm.CMD"),
    });
    expect(lines.join("\n")).toContain("pnpm.CMD");
  });

  it("按**目标平台**的分隔符切 PATH，不按宿主的 `path.delimiter`", () => {
    /* `ci-toolchain-python.mjs` 的 `pathDrives` 记过这一格：宿主的 `path.delimiter`
     * 在 POSIX 上是 `:`，拿它切一串 Windows PATH 会把 `C:\Windows` 拆成
     * `C` 与 `\Windows` —— 而这条判据的 `platform` 是可注入的，单测就是在 POSIX
     * 上判 Windows 的形态。反向复算：改回 `path.delimiter`，这条当场点名。 */
    const lines = pnpmForensics({
      platform: "win32",
      env: { PATH: String.raw`C:\Windows;C:\nodejs` },
      isFile: () => false,
    });
    const text = lines.join("\n");
    expect(text).toContain(String.raw`C:\Windows`);
    expect(text).toContain(String.raw`C:\nodejs`);
    // 拆坏之后会留下孤立的 `C` 与 `\Windows` 两行。
    expect(text).not.toMatch(/^ {2}C$/m);
  });

  it("失败时按候选逐条报「在盘上但没起来」，并给宿主的结论", () => {
    /* 这是后半段才补上的那一半读数。此前只有「命中在哪几个目录」，
     * 回答不了下一个问题：命中的这几处里**有哪个真被试过、各自怎么败的**。
     * 「候选全对、败在探它的方式」那一轮（`.ps1` 少收了 `-v`）恰好只在这条读数里显形。 */
    const dir = "/bin";
    const tried = [path.join(dir, "pnpm.PS1"), path.join(dir, "pnpm.CMD")];
    const lines = pnpmForensics({
      platform: "win32",
      env: { PATH: dir },
      isFile: (p: string) => p.toLowerCase() === path.join(dir, "pnpm.ps1").toLowerCase(),
      tried,
      hostFound: false,
    });
    const text = lines.join("\n");
    for (const c of tried) {
      expect(text).toContain(c);
    }
    expect(text).toContain("在盘上但**没起起来**的候选");
    // 宿主不在时要把这条结论说全 —— 它是「不必再翻候选表」的那个出口。
    expect(text).toContain("没找到");
    expect(text).toContain("PowerShell");
  });

  it("没有候选进到探测这一步时如实说「没有」，不冒充读完", () => {
    const text = pnpmForensics({
      platform: "win32",
      env: { PATH: "/bin" },
      isFile: () => false,
      tried: [],
      hostFound: true,
    }).join("\n");
    expect(text).toContain("一个候选都没进到探测这一步");
  });

  /* ── 那次改动：失败日志必须能分开「三类同形结论」────────────────
   *
   * 现场：一处只写「pnpm* 命中（一个都没命中）」而**从没打印读到的 PATH 原文**；另一处
   * 「pnpm 忽然不见了」在同机上用 `where pnpm` / `pnpm -v` 当场复算三次都不成立。
   * 共性：读数里没有「判据看到的那一串」，于是「真没装」「键名不是 PATH」「分隔符读错」逐字同形 —— 三者的下一动作完全不同（装 / 改键名 / 改切分）。 */
  it("取证里必须打 PATH **原文** —— 只打切出来的条目分不开那三类成因", () => {
    const text = pnpmForensics({
      platform: "win32",
      env: { PATH: String.raw`C:\Windows;C:\nodejs` },
      isFile: () => false,
    }).join("\n");
    expect(text, "读取到的 PATH 原文没有出现在取证里").toContain("PATH 原文");
    // 原文是**一整串**（含分隔符），不是逐条再拼一遍。
    expect(text).toContain(String.raw`C:\Windows;C:\nodejs`);
  });

  it("PATH 为空时明说「读到的是空」，不写成「这个账号上没有 pnpm」", () => {
    const text = pnpmForensics({
      platform: "win32",
      // 键名写作 `Path`：Windows 环境变量表里的常见写法，`env.PATH` 会读成 undefined。
      env: {},
      isFile: () => false,
    }).join("\n");
    expect(text).toContain("PATH 原文: （空");
  });

  it("键名是 `Path` 时 Windows 判据照样读到那一串（不因此判成「没装」）", () => {
    /* 判定面与读数面必须是**同一份**读法：两处各读一遍，就会出现「判据读的是
     * `Path`、取证打的却是空的 `PATH`」—— 那正是第 2281 号单里读不出根因的那种日志。 */
    const env = { Path: String.raw`C:\Windows;C:\nodejs` };
    expect(pnpmPathValue({ platform: "win32", env })).toBe(String.raw`C:\Windows;C:\nodejs`);
    expect(pnpmPathEntries({ platform: "win32", env })).toEqual([
      String.raw`C:\Windows`,
      String.raw`C:\nodejs`,
    ]);
    // POSIX 上 `Path` 与 `PATH` 是两个变量：不许把不敏感那一条套过去。
    expect(pnpmPathValue({ platform: "linux", env })).toBe("");
  });

  it("`findPnpm()` 失败时把试过的候选与宿主结论一起交出来", () => {
    /* 读数不能只活在取证函数里 —— 它得由**判据自己**在失败路径上产出，
     * 否则 `main()` 拿不到「这一跑试了什么」。这条钉住那条数据链。 */
    const dir = "/bin";
    const r = findPnpm({
      platform: "win32",
      env: { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" },
      // 盘上有两个形态，而两个都起不来。
      isFile: (p: string) =>
        [".ps1", ".cmd"].some((e) => p.toLowerCase() === path.join(dir, `pnpm${e}`)),
      host: () => null,
      probeRun: () => null,
    });
    expect(r.ok).toBe(false);
    expect(r.tried ?? [], "试过的候选一条都没记下来").not.toHaveLength(0);
    expect(r.hostFound, "宿主没有却报找到了").toBe(false);
  });
});
