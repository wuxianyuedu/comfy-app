// 工具链自证的判据（原 `tests/ci-toolchain-selfcheck.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：pnpm 那一格与装完复验。
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findPnpm } from "../../scripts/ci/ci-toolchain-pnpm.mjs";
import { ROOT } from "../helpers/ci-toolchain-fixtures";

describe("工具链自证：pnpm 那一格（那次改动）", () => {
  /** 造一个「只有某个候选在盘上」的注入现场。 */
  const winEnv = (dir: string): Record<string, string | undefined> => ({
    PATH: dir,
    // 真实 Windows 默认 PATHEXT —— **不含 `.PS1`**，这正是现场的关键。
    PATHEXT: ".COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC",
  });

  it("多条目的 PATH 按**目标平台**的分隔符切（宿主是 POSIX 也要判对 Windows）", () => {
    /* `findPnpm()` 的 `platform` 是可注入的，而单测正是在 POSIX 上判 Windows 的形态。
     * 拿宿主的 `path.delimiter`（POSIX 是 `:`）去切一串 `;` 分隔的 Windows PATH，
     * 会把整串当成**一条**目录 —— 每个候选都拼成不存在的路径、判据静默答「没有」。
     * 现场那台机的 PATH 是几十条 `;` 分隔的条目，所以这不是假想形态。 */
    const firstDir = String.raw`C:\Windows\system32`;
    const nodeDir = String.raw`D:\Program Files\nodejs`;
    const hostExe = String.raw`C:\Program Files\PowerShell\7\pwsh.EXE`;
    // 真正的 pnpm 在**第二条**上：分隔符切错就整串都命中不了。
    /* `findPnpm()` 用宿主（POSIX）的 `path.join` 拼候选，分隔符会是 `/`；
     * 而这里判的是 Windows 的**形态**。把两侧的分隔符归一，判据才不依赖宿主 ——
     * 与上面那条「大小写按 NTFS 不敏感处理」是同一条理由。 */
    const normWindows = (p: string) => p.replaceAll(/[\\/]+/g, "\\").toLowerCase();
    const onDisk = new Set(
      [nodeDir + String.raw`\pnpm`, nodeDir + String.raw`\pnpm.ps1`, hostExe].map(normWindows),
    );
    const r = findPnpm({
      platform: "win32",
      env: { PATH: `${firstDir};${nodeDir}`, PATHEXT: ".COM;.EXE;.BAT;.CMD" },
      isFile: (p: string) => onDisk.has(normWindows(p)),
      host: () => hostExe,
      probeRun: (cmd, args) => {
        // 真垫片语义：`pwsh -File pnpm.ps1 -v` 答版本；少了 `-v` 退非零。
        if (cmd === hostExe && args.includes("-v")) {
          return { command: cmd, args, out: "12.4.1" };
        }
        return null;
      },
    });
    expect(r.ok, "第二条 PATH 上的 pnpm 必须被找到（切错分隔符会整串当成一条）").toBe(true);
    expect(r.out).toBe("12.4.1");
  });

  it("只有 `.ps1` 在盘上时也被找到，且给出「宿主 + -File」的形态", () => {
    /* 盘上只有 `pnpm.PS1`（corepack 三个形态里唯一能被 Node 起的那一个）。
     * 大小写按判据拼出来的形态写：Windows 不敏感，而 CI 跑在 POSIX 上 ——
     * 写小写会让这条用例判的是宿主的大小写敏感，不是被测逻辑。 */
    const dir = "/bin";
    const ps1 = path.join(dir, "pnpm.PS1");
    const hostExe = path.join("/host", "pwsh.EXE");
    const onDisk = new Set([ps1.toLowerCase(), hostExe.toLowerCase()]);
    // 模拟 NTFS：不敏感大小写。
    const isFile = (p: string): boolean => onDisk.has(p.toLowerCase());
    const started: Array<[string, Array<string>]> = [];
    const r = findPnpm({
      platform: "win32",
      env: winEnv(dir),
      isFile,
      host: () => hostExe,
      probeRun: (cmd: string, args: Array<string>) => {
        started.push([cmd, args]);
        return { command: cmd, args, out: "12.4.1" };
      },
    });
    expect(r.ok, "`.ps1` 在盘上却没被解析出来").toBe(true);
    expect(r.out).toBe("12.4.1");
    // 真正要 spawn 的是宿主，不是那个 `.ps1` 自己。
    expect(r.command.toLowerCase()).toBe(hostExe.toLowerCase());
    expect(r.args).toContain("-File");
    expect(r.args).toContain(ps1);
    expect(started.length).toBe(1);
  });

  it("探 `.ps1` 时**把 `-v` 一并交给垫片**（少了它，唯一能用的形态会被判成起不来）", () => {
    /* `findPnpm()` 找出 `.ps1` 后 `usablePnpm` 会**真起一次**它；第一次写时只交了宿主前缀、
     * **忘了接 `-v`** ⇒ 垫片收到空参数，corepack 的 `pnpm.ps1` 裸跑打 usage 并**退非零**
     * （实测无参数退非零、`pnpm -v` 退 0），而 `runProbe` 按退出码判 ⇒ 唯一能用的形态被否掉。
     * 注入的 `probeRun` 一律成功，故探针参数对不上只有真机看得见 —— 这一条判的就是那串参数。 */
    const dir = "/bin";
    const ps1 = path.join(dir, "pnpm.PS1");
    const hostExe = path.join("/host", "pwsh.EXE");
    const onDisk = new Set([ps1.toLowerCase(), hostExe.toLowerCase()]);
    const calls: Array<[string, Array<string>]> = [];
    const r = findPnpm({
      platform: "win32",
      env: winEnv(dir),
      isFile: (p: string) => onDisk.has(p.toLowerCase()),
      host: () => hostExe,
      /* 复刻真垫片的语义：**没收到 `-v` 就退非零**（`pnpm` 裸跑打 usage）。
       * 少了这条模拟，探针参数丢了也照绿 —— 那正是这次漏网的原因。 */
      probeRun: (cmd: string, args: Array<string>) => {
        calls.push([cmd, args]);
        return args.includes("-v") ? { command: cmd, args, out: "12.4.1" } : null;
      },
    });
    expect(r.ok, "垫片没收到 -v ⇒ 被当成起不来 ⇒ 又报「pnpm 不可用」").toBe(true);
    expect(calls.length).toBeGreaterThan(0);
    for (const [, args] of calls) {
      expect(args, "探 `.ps1` 时 `-v` 没接在宿主前缀后面").toContain("-v");
      // 宿主前缀本身不许丢（丢了就变成「拿 .ps1 当可执行文件起」）。
      expect(args).toEqual(
        expect.arrayContaining(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1]),
      );
    }
  });

  it("`.CMD` 不被当成可用形态（它在 Windows 上只有 cmd.exe 解释得了）", () => {
    /* corepack 只剩 `.cmd` 的形态：判据必须**不**认它，改报「没有可用形态」——
     * 认了就等于把「起不来的命令」交给上层，失败推迟到下一个 stage、且报错不指真因。 */
    const dir = "/bin";
    const onDisk = new Set([path.join(dir, "pnpm.CMD").toLowerCase()]);
    const r = findPnpm({
      platform: "win32",
      env: winEnv(dir),
      isFile: (/** @type {string} */ p) => onDisk.has(p.toLowerCase()),
      host: () => null,
      /**
       * @param {string} cmd
       * @param {string[]} args
       */
      probeRun: (cmd, args) => ({ command: cmd, args, out: "should-not-run" }),
    });
    expect(r.ok).toBe(false);
  });

  it("`.CMD` + `.ps1` 并排时走 `.ps1`（同目录回退），不经 cmd.exe", () => {
    const dir = "/bin";
    const ps1 = path.join(dir, "pnpm.PS1");
    const hostExe = path.join("/host", "pwsh.EXE");
    const onDisk = new Set([
      path.join(dir, "pnpm.CMD").toLowerCase(),
      ps1.toLowerCase(),
      hostExe.toLowerCase(),
    ]);
    const probed: Array<string> = [];
    const r = findPnpm({
      platform: "win32",
      env: winEnv(dir),
      isFile: (p: string) => onDisk.has(p.toLowerCase()),
      host: () => hostExe,
      probeRun: (cmd: string, args: Array<string>) => {
        probed.push(cmd);
        return { command: cmd, args, out: "12.4.1" };
      },
    });
    expect(r.ok).toBe(true);
    // 一次都没往 `.CMD` 上真起过（起了也起不来）。
    expect(probed.some((c) => /\.cmd$/i.test(c))).toBe(false);
    expect(r.args).toContain(ps1);
  });

  it("盘上什么都没有时报不可用（这一档要红，不许静默放过）", () => {
    const r = findPnpm({
      platform: "win32",
      env: winEnv("/bin"),
      isFile: () => false,
      host: () => null,
      /**
       * @param {string} cmd
       * @param {string[]} args
       */
      probeRun: (cmd, args) => ({ command: cmd, args, out: "x" }),
    });
    expect(r.ok).toBe(false);
  });

  it("POSIX 上仍认无扩展名形态（判据不按平台之外的东西分叉）", () => {
    const dir = "/bin";
    const shim = path.join(dir, "pnpm");
    const r = findPnpm({
      platform: "linux",
      env: { PATH: dir },
      isFile: (p: string) => p === shim,
      host: () => null,
      probeRun: (cmd: string, args: Array<string>) => ({
        command: cmd,
        args,
        out: "12.4.1",
      }),
    });
    expect(r.ok).toBe(true);
    expect(r.command).toBe(shim);
    expect(r.args).toEqual(["-v"]);
  });

  it("执行入口走的是它 —— 不是裸起 pnpm 名字的旧写法（那次改动 起执行者在 GA daily.yml）", () => {
    const yml = readFileSync(path.join(ROOT, ".github/workflows/daily.yml"), "utf8");
    expect(
      yml,
      "GA daily.yml 里没有 `node scripts/ci/ci-toolchain-selfcheck.mjs` —— 执行者丢了",
    ).toContain("node scripts/ci/ci-toolchain-selfcheck.mjs");
    /* 脚本自己也不许退回裸名字（那正是这一格红掉的形态）。 */
    const scriptSrc = readFileSync(
      path.join(ROOT, "scripts", "ci/ci-toolchain-selfcheck.mjs"),
      "utf8",
    );
    const code = scriptSrc
      .split("\n")
      .map((line) => line.replace(/^\s*\/\/.*$/, ""))
      .join("\n");
    expect(
      /(?:spawn|spawnSync|exec|execFile)\s*\(\s*["'`]pnpm["'`]/.test(code),
      "又退回「裸起一个 pnpm 名字」的写法了",
    ).toBe(false);
  });
});
/**
 * 「装完必须复验」那一层（那次改动）。`playwright install` 是**下载**命令，有三种「退 0 但东西
 * 没落地」：传输截断、落点不可写、CDN 回错误页（HTTP 200 的 HTML，Playwright 不解析）。
 * 所以装完有一条**活判据**（按落点找 headless shell），与「装完回到 `findPython()` 再探」同一口径：装与判是两件事。这一组两个方向都真跑，并钉「复验那一行永远到得了」（`return 0` 提前返回是这类守卫最常见的失效形态）。
 */
describe("工具链自证：装完必须复验（那次改动）", () => {
  it("落点里有 headless shell ⇒ 判过；没有 / 读不到 ⇒ 判不过", async () => {
    const { browserExecutableExists } = await import("../../scripts/ci/ci-toolchain-selfcheck.mjs");
    const root = process.platform === "win32" ? String.raw`C:\x\ms-playwright` : "/x/ms-playwright";
    const exe =
      process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";

    /* 「齐」那一半边用**真临时目录**跑：判据是**活的**（`findFileUnder` 真去读 fs），
     * 只喂目录名不算数 —— 而「真读盘」恰好是这一条要与实现同源的形态。 */
    const dir = mkdtempSync(path.join(tmpdir(), "pw-"));
    try {
      const rev = path.join(dir, "chromium_headless_shell-1243");
      const nested = path.join(rev, "chrome-headless-shell-linux64");
      mkdirSync(nested, { recursive: true });
      writeFileSync(path.join(nested, exe), "");
      const hit = browserExecutableExists({
        platform: process.platform,
        env: { PLAYWRIGHT_BROWSERS_PATH: dir },
      });
      expect(hit.ok, hit.out).toBe(true);
      expect(hit.out).toContain(exe);

      // 目录在、文件不在 ⇒ 判不过（**这一格就是「退 0 但没落地」**）。
      rmSync(path.join(nested, exe));
      const miss = browserExecutableExists({
        platform: process.platform,
        env: { PLAYWRIGHT_BROWSERS_PATH: dir },
      });
      expect(miss.ok).toBe(false);
      expect(miss.out).toContain(exe);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // 一个 `chromium_headless_shell-*` 都没有（只装了完整 chromium 的机器）⇒ 判不过。
    const none = browserExecutableExists({
      platform: process.platform,
      env: { PLAYWRIGHT_BROWSERS_PATH: root },
      list: () => ["chromium-1243", "ffmpeg-1011"],
    });
    expect(none.ok).toBe(false);
    expect(none.out).toContain("chromium_headless_shell-");

    // 落点根读不到（盘符不在这台机上 / 权限）⇒ 判不过，且把根打出来。
    const unreadable = browserExecutableExists({
      platform: process.platform,
      env: { PLAYWRIGHT_BROWSERS_PATH: "/definitely/not/here" },
      list: () => {
        throw new Error("ENOENT");
      },
    });
    expect(unreadable.ok).toBe(false);
    expect(unreadable.out).toContain("/definitely/not/here");
  });

  it("落点根按平台推（不写死盘符 / 认环境变量）", async () => {
    const { playwrightBrowsersRoot } = await import("../../scripts/ci/ci-toolchain-selfcheck.mjs");
    /* ⚠️ 期望值一律用**目标平台**的 join 拼（`node:path` 是**宿主**那一份）。判据可注入 `platform`，
     * 这组会**在一种平台上判另一种平台** —— 拿宿主 `path.join` 会随跑判据的机器变（平台侧实测报
     * 「`expected` 反斜杠路径、`to be` 正斜杠路径」）。与 `executable-resolve.ts` 那句「大小写不敏感
     * 只按目标平台」同一口径。 */
    /* 包成箭头函数：直接传 `path.win32.join` 会被 `unbound-method` 判为「方法与
     * 自己的对象分了家」（`path.join` 本身不读 `this`，但规则看不出来）。 */
    const win = (...parts: Array<string>) => path.win32.join(...parts);
    const posix = (...parts: Array<string>) => path.posix.join(...parts);
    expect(
      playwrightBrowsersRoot({
        platform: "win32",
        env: { LOCALAPPDATA: String.raw`D:\Users\ci\AppData\Local` },
      }),
    ).toBe(win(String.raw`D:\Users\ci\AppData\Local`, "ms-playwright"));
    expect(
      playwrightBrowsersRoot({
        platform: "darwin",
        env: { HOME: "/h" },
      }),
    ).toBe(posix("/h", "Library", "Caches", "ms-playwright"));
    expect(playwrightBrowsersRoot({ platform: "linux", env: { HOME: "/h" } })).toBe(
      posix("/h", ".cache", "ms-playwright"),
    );
    // 显式指定就听它的（自托管那台机把用户数据放在 D: 盘）。
    expect(
      playwrightBrowsersRoot({
        platform: "win32",
        env: { PLAYWRIGHT_BROWSERS_PATH: String.raw`E:\pw` },
      }),
    ).toBe(String.raw`E:\pw`);
  });

  it("复验真的排在「装」之后，且不过要非零退出（不许提前 return 0）", () => {
    /* 浏览器那一层的实现住在 `scripts/ci/ci-toolchain-browser.mjs`（§12.6 R5 的 900 行
     * 硬闸下拆出来的，与 `ci-toolchain-python.mjs` 同一条边界）。 */
    const src = readFileSync(path.join(ROOT, "scripts", "ci/ci-toolchain-browser.mjs"), "utf8");
    const body = src.slice(
      src.indexOf("export function playwrightOnly("),
      src.indexOf("export function browserExecutableExists("),
    );
    const installAt = body.indexOf("runPlaywrightInstall({");
    /* ⚠️ **从 `installAt` 之后找**：函数里有两处 `browserExecutableExists` —— 一处是装**之前**
     * 「已装就跳过」（排在 `installAt` 前），一处才是复验。从函数头 `indexOf` 会命中前者，
     * 于是这条判据答的是「跳过那一支在装之前」而**照样会绿** —— 判据指到了同形的邻居上。 */
    const verifyAt = body.indexOf("browserExecutableExists({ env })", installAt);
    expect(installAt).toBeGreaterThan(0);
    expect(
      verifyAt,
      "复验那一行不见了 —— `playwright install` 退 0 就成了唯一判据，而它有三种「退 0 但没落地」的形态",
    ).toBeGreaterThan(installAt);
    // 复验不过的分支里必须退非零（只是打印一句不算）。
    const after = body.slice(verifyAt);
    expect(after).toContain("if (!present.ok)");
    expect(after).toContain("return 1");
  });
});
