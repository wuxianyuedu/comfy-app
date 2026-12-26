// 工具链自证的判据（原 `tests/ci-toolchain-selfcheck.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：退出码转出、下载失败的读数。
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { playwrightInstallHints } from "../../scripts/ci/ci-toolchain-selfcheck.mjs";
import { ROOT, playwrightInstallHintFacts, read } from "../helpers/ci-toolchain-fixtures";

/**
 * 「退出码真的转出去了」（那次改动，本文件自己的第二个坑）。守卫此前是裸 `main();`，而它的
 * 返回值就是退出码 ⇒ `--python-only` / `--playwright-only` 里的 `return 1` **全被吞掉**，进程恒退 0。
 * 实测：复验指到空落点时它打了「报了成功，但那一件二进制不在盘上」并 `return 1`，退出码仍是 0 —— 那段话是给人看的，判据读的是退出码；这两步存在的意义就是「缺件时红」，而它们从来红不了。
 */
describe("工具链自证：退出码必须转出去（那次改动）", () => {
  it("守卫把 `main()` 的返回值交给 `process.exitCode`", () => {
    const src = readFileSync(path.join(ROOT, "scripts", "ci/ci-toolchain-selfcheck.mjs"), "utf8");
    /* 按源码形状钉：末尾那一段里必须有 `process.exitCode = main()`（或历史的
     * `process.exit(main())` —— 两者都把返回值交给进程，后者只是会截断未 flush 的
     * stdout，`unicorn/no-process-exit` 清账时统一改成前者）。
     * 裸 `main();` 正是被吞码的形态 —— 它的表现是「打了未通过、退出码 0」。 */
    const guard = src.slice(src.indexOf("import.meta.filename"));
    expect(
      /process\.exitCode\s*=\s*main\(\)|process\.exit\(\s*main\(\)\s*\)/.test(guard),
      "守卫又写成裸 `main();` 了 —— `--python-only` / `--playwright-only` 的 `return 1` 会被吞掉，进程恒退 0",
    ).toBe(true);
  });

  it("真起一次进程：`--playwright-only` 判不过时**退出码是 1**", () => {
    /* 真起子进程跑一次（不 import）：退出码只在**进程**那一层看得见。用「落点指空目录」造出
     * 「install 报成功、二进制不在盘上」那一态。`ci-toolchain-browser.mjs` 里的可选自取 /
     * 下载 / 装 / 复验都换成不触网的最短路径；`ci-toolchain-selfcheck.mjs` 的守卫
     *（`process.exitCode = main()`）走**真实现**。 */
    const empty = mkdtempSync(path.join(tmpdir(), "pw-empty-"));
    const browserProbe = path.join(ROOT, "scripts", "ci/ci-toolchain-browser.mjs");
    const probe = path.join(ROOT, "scripts", "ci", ".tmp-exitcode-probe.mjs");
    const backup = path.join(tmpdir(), `browser-backup-${Date.now()}.mjs`);
    const browserSrc = readFileSync(browserProbe, "utf8");
    writeFileSync(backup, browserSrc);
    try {
      /* ⚠️ 补丁都是按源码**原文**替换的（`String.replace` 不匹配时**静默
       * no-op**），而 `ci-toolchain-browser.mjs` 会变 —— 实测过一次：`install` 那处
       * 在 `runPlaywrightInstall({` 多行化之后就没再匹配上，于是这一条不再判
       * 「退出码转没转出去」，退化成「这台机器装没装浏览器」（多数机器装得上 ⇒
       * **照样绿**）。所以每处各自判一次「真的改了」，缺一即红。 */
      writeFileSync(
        browserProbe,
        browserSrc
          // ① 装那一步假装成功（不动真落点、不下 100MB）。
          //    ⚠️ 锚点取**调用开头那半句**（后面是换行的参数列表），
          //    把 `runPlaywrightInstall({` 到它闭合的那一段整块换掉。
          .replace(
            / {2}const install = runPlaywrightInstall\(\{[\s\S]*?^ {2}\}\);\n/m,
            '  const install = { ok: true, out: "(probe: 假装 install 退 0)" };\n',
          )
          // ①′ 「已装就跳过下载」那一支也要让开：它按**真落点**判，而这一条的现场
          //     恰恰是「install 报成功、二进制不在盘上」—— 不让开的话它会先返回 0。
          .replace(
            "  const already = browserExecutableExists({ env });",
            "  const already = { ok: false, out: '(probe: 不跳过)' };",
          )
          // ①″ **自取那一步**不进这个「只验证退出码」的探针：它会真去网络取浏览器，
          //     在全量负载下可能拖过本用例的 30s 预算。本用例只判 `main()` 的返回值，
          //     自取 / 下载链路各有独立用例；这里明确让它返回“没取到，走老路”。
          .replace(
            "const seeded = seedBrowserOnOwn({ seed, env, root: seedRoot, log });",
            'const seeded = { ok: false, out: "(probe: 自取不跑)" };',
          )
          // ② 复验指向一个空落点 ⇒ 「退 0 但没落地」那一态
          .replace(
            "  const present = browserExecutableExists({ env });",
            `  const present = browserExecutableExists({ env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: ${JSON.stringify(
              empty,
            )} } });`,
          ),
      );
      /* **反向复算**：installation / already / 自取 / 复验 / 早退都必须真的落到盘上。
       * 少了任何一处，这一条就变成在测「这台机器装没装浏览器」——那是**恒真**的。 */
      const patchedSrc = readFileSync(browserProbe, "utf8");
      const planted: Array<[string, (s: string) => boolean]> = [
        ["安装那一步（①）", (t) => t.includes('const install = { ok: true, out: "(probe')],
        [
          "「已装就跳过」（①′）",
          (t) => t.includes("const already = { ok: false, out: '(probe: 不跳过)' }"),
        ],
        [
          "自取那一步（①″）",
          (t) => t.includes('const seeded = { ok: false, out: "(probe: 自取不跑)" };'),
        ],
        [
          "复验指向空落点（②）",
          (t) =>
            t.includes(
              "browserExecutableExists({ env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH:",
            ),
        ],
      ];
      for (const [label, hit] of planted) {
        expect(
          hit(patchedSrc),
          `补丁「${label}」没落到盘上 —— 这一条会退回成「这台机器装没装浏览器」` +
            "（那多半是装得上的，于是它**照样绿**）",
        ).toBe(true);
      }
      /* 子进程跑**真**的那个入口（它 import 的是补过的那份 browser 模块）。
       * 那次改动 起 selfcheck 与它的兄弟件同住 `scripts/ci/`——探针必须拷进**同一目录**，
       * `./ci-toolchain-python.mjs` / `./ci-toolchain-browser.mjs` 这类兄弟导入才指得回。 */
      writeFileSync(
        probe,
        readFileSync(path.join(ROOT, "scripts", "ci/ci-toolchain-selfcheck.mjs"), "utf8"),
      );
      const r = spawnSync(process.execPath, [probe, "--playwright-only"], {
        encoding: "utf8",
      });
      expect(
        r.status,
        "复验判不过时退出码仍是 0 —— 守卫把 `main()` 的返回值吞了，" +
          "而这一步存在全部意义就是「缺件时红」",
      ).toBe(1);
      expect(
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        `${r.stdout ?? ""}${r.stderr ?? ""}`,
        "判不过时得把那句话打出来（退出码与话术两件都要有）",
      ).toContain("不在盘上");
    } finally {
      /* 把真实现还原回去 —— 这一条**改的是盘上的实现文件**（判据必须在真进程里跑），
       * 所以还原进 `finally`，任何一条断言失败都不许把它留在改过的状态上。 */
      writeFileSync(browserProbe, readFileSync(backup, "utf8"));
      rmSync(backup, { force: true });
      rmSync(probe, { force: true });
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
/**
 * 装浏览器失败时给的是**读数**（那次改动，同一格第五个面）。此前只有「网络到 CDN 不通、或磁盘满」，而两种处置相反：
 * 不通要换镜像（`PLAYWRIGHT_DOWNLOAD_HOST`），没量完要放宽超时（`PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT`）。现场 `cnb-rkr-1k510rsgg` 是后者 —— 180 MiB 撞上 Playwright 默认 30s 套接字超时（`NET_DEFAULT_TIMEOUT`，原文 `timed out after 30000ms`）。
 * 判两条：真撞上下载失败时逐条点出试过的地址 + 两个出口；别的失败形态（pnpm 不可用、盘满）不许被塞这两条建议。
 */
describe("工具链自证：下载失败的读数是读数，不是又一句「装不上」（那次改动）", () => {
  it("下载超时的现场：逐条地址 + 两个环境变量出口", () => {
    const text = playwrightInstallHints(
      [
        "Downloading Chrome for Testing …",
        "Failed to install browsers",
        "Error: Request to https://cdn.playwright.dev/builds/cft/153.0.8010.12/win64/chrome-win64.zip timed out after 30000ms",
      ].join("\n"),
    ).join("\n");
    // 试着下过哪一件 —— 没有它，下一个人只能再猜一轮。
    expect(text).toContain("chrome-win64.zip");
    // 两个出口都是 Playwright 自己的键（本仓不发明第二套）。
    expect(text).toContain("PLAYWRIGHT_DOWNLOAD_HOST");
    expect(text).toContain("PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT");
    // 「不是结论」这一层要说出来：30s 是套接字超时，不是「这个地址不通」。
    expect(text).toContain("套接字");
  });

  it("别的失败形态不给这两条建议（读数只跟着它对得上的那一档）", () => {
    expect(playwrightInstallHints("pnpm 不可用，装不了浏览器")).toEqual([]);
    expect(playwrightInstallHints("")).toEqual([]);
  });

  it("执行入口把套接字超时放宽了（只关「多久放弃」，不改任何判据；那次改动 起在 GA daily.yml）", () => {
    const daily = read(".github/workflows/daily.yml");
    /* 这一步是本档**唯一**能碰到「下载」这件事的地方：`env` 的键写错了不会有任何
     * 解析期报错，只会在下一次下载时以同一个形态（180 MiB 撞 30s）再红一次。
     * 那次改动 起这一格在 GA daily.yml 的浏览器安装 step（键的逐字在场由
     * no-platform-ci-config 的「套接字超时」判据同钉）。 */
    expect(
      daily,
      "GA daily.yml 的浏览器安装 step 没设 `PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT` —— " +
        "默认的 30s 是**套接字**超时，180 MiB 的包在慢链路上会被它按时掐断",
    ).toContain("PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT");
  });

  it("同族域名被反复试时，出口是「给一个能通的根」而不是「再放宽一点」", () => {
    /* 第三次红（`cnb-gt1-1k513ill4`）的形态：日志里 5 条 `Downloading … from
     * cdn.playwright.dev`，然后 `Download failure, code=1`。Playwright 自己的三个内置
     * 镜像**全同族**（`cdn.playwright.dev` / `playwright.download.prss.microsoft.com`），
     * 这一族一起不通时它 `retryCount = 5` 的回退等于没有 —— 所以那一段读数必须点名
     * 「缺的是一条能通的根」，而不是把人引到「超时再改大一点」那条错路上。 */
    const text = playwrightInstallHints(
      [
        "Downloading Chrome for Testing 153.0.8010.12 (playwright chromium v1243) from https://cdn.playwright.dev/builds/cft/153.0.8010.12/win64/chrome-win64.zip",
        "Downloading Chrome for Testing 153.0.8010.12 (playwright chromium v1243) from https://cdn.playwright.dev/builds/cft/153.0.8010.12/win64/chrome-win64.zip",
        "Failed to install browsers",
        "Error: Request to https://cdn.playwright.dev/builds/cft/153.0.8010.12/win64/chrome-win64.zip timed out after 120000ms",
      ].join("\n"),
    ).join("\n");
    expect(text).toContain("同族");
    expect(text).toContain("PLAYWRIGHT_DOWNLOAD_HOST");
    // 同族那一档**不许**再给「放宽超时」那条建议 —— 它在这里没用（试过了）。
    expect(text).not.toContain("PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT=120000");
  });

  /**
   * **读数不许推荐已经做过的动作**（那次改动 续集，现场 `cnb-ald-1k51g8dt9`）。那一次 `.cnb.yml`
   * 已配 `PLAYWRIGHT_DOWNLOAD_HOST`、超时已放宽到 120000，而失败那趟用的**就是**那个根与 120000ms；
   * 旧话术照旧说「30s 是默认」并建议「放宽到 120000」，两句都指回做过的动作 ⇒ 照做再红一次（§13.5.3.5.1）。
   */
  it("配着的第三方根失败了 ⇒ 那两条常用出口点名为「已经做过」，并给出剩下的出路", () => {
    const out = [
      "下载根由 PLAYWRIGHT_DOWNLOAD_HOST 指定：https://cdn.npmmirror.com/binaries/playwright",
      "Downloading Chrome Headless Shell 153.0.8010.12 from https://cdn.npmmirror.com/binaries/playwright/builds/cft/153.0.8010.12/win64/chrome-headless-shell-win64.zip",
      "Downloading Chrome Headless Shell 153.0.8010.12 from https://cdn.npmmirror.com/binaries/playwright/builds/cft/153.0.8010.12/win64/chrome-headless-shell-win64.zip",
      "Failed to install browsers",
      "Error: Download failure, code=1",
      "Error: Request to https://cdn.npmmirror.com/binaries/playwright/builds/cft/153.0.8010.12/win64/chrome-headless-shell-win64.zip timed out after 120000ms",
    ].join("\n");
    const facts = playwrightInstallHintFacts({
      PLAYWRIGHT_DOWNLOAD_HOST: "https://cdn.npmmirror.com/binaries/playwright",
      PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT: "120000",
    });
    const text = playwrightInstallHints(out, facts).join("\n");
    /* ① 生效的超时值必须与现场对得上（旧话术在这里说的是「30s」）。 */
    expect(text, "读数里的超时值与现场对不上 —— 人照它改会改错方向").toContain("120000ms");
    expect(text).not.toContain("30s 是 Playwright 的默认");
    /* ② 那两条出口要**点名为已经做过**，而不是再建议一遍。 */
    expect(text).toContain("都已经做过了");
    expect(text, "又把「放宽到 120000」当建议给出来了 —— 那正是现场已经配着的值").not.toContain(
      "放宽：PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT=120000",
    );
    /* ③ 剩下的出路必须给出来（在宿主机 / 网络侧，不是仓库里）。 */
    expect(text).toContain("预先把 chromium-headless-shell 装进落点");
  });

  it("**实测那个数**才算数：超时还是缺省时，「放宽」那一条照旧给（反向复算）", () => {
    /* 现场是 30s（缺省）那一档 ⇒ 「放宽」是真的还没走过。
     * ⚠️ 判据按**实测的那个数**分岔，不按「env 里有没有提过这个键」：
     * 输出里那句 `timed out after <N>ms` 比 env 更贴现场（env 可能没传进子进程）。 */
    const out = [
      "Downloading Chrome Headless Shell 153.0.8010.12 from https://cdn.npmmirror.com/binaries/playwright/builds/cft/153.0.8010.12/win64/x.zip",
      "Failed to install browsers",
      "Error: Request to https://cdn.npmmirror.com/binaries/playwright/builds/cft/153.0.8010.12/win64/x.zip timed out after 30000ms",
    ].join("\n");
    const notRaised = playwrightInstallHints(
      out,
      playwrightInstallHintFacts({
        PLAYWRIGHT_DOWNLOAD_HOST: "https://cdn.npmmirror.com/binaries/playwright",
      }),
    ).join("\n");
    expect(notRaised, "缺省超时那一档把「放宽」也吞掉了 —— 那是还没走过的出口").toContain(
      "PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT",
    );
  });

  it("`playwrightInstallHintFacts()` 读的是**生效值**：0 / 空 / 非数字不算放宽", () => {
    expect(
      playwrightInstallHintFacts({
        PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT: "120000",
      }).timeoutMs,
    ).toBe(120_000);
    /* 与 Playwright 自己的算法同口径（`+(v || "0") || NET_DEFAULT_TIMEOUT`）：
     * 这类值会被它当成「没设」，读数里点它们只会把人指错。 */
    for (const raw of ["", "0", "abc"]) {
      expect(
        playwrightInstallHintFacts({
          PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT: raw,
        }).timeoutMs,
        `把 ${JSON.stringify(raw)} 当成了生效的超时值`,
      ).toBe(null);
    }
  });

  it("执行入口给了一个下载根 —— 同一族不通的节点上这是唯一的出路（那次改动 起在 GA daily.yml）", () => {
    const daily = read(".github/workflows/daily.yml");
    expect(
      daily,
      "GA daily.yml 的浏览器安装 step 没给 `PLAYWRIGHT_DOWNLOAD_HOST`：Playwright 的三个内置镜像**同族**，" +
        "这一族不通时它自己的重试等于没有（实测 5 次全落在同一个域名上）",
    ).toContain("PLAYWRIGHT_DOWNLOAD_HOST");
  });
});
