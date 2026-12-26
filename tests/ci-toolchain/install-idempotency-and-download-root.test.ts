// 工具链自证的判据（原 `tests/ci-toolchain-selfcheck.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：装过就不装 / 下载根由外面给 / 量「到得了哪」。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runPlaywrightInstall } from "../../scripts/ci/ci-toolchain-selfcheck.mjs";
import {
  playwrightDownloadRoots,
  playwrightHostsToTry,
  playwrightOnly,
  playwrightReachability,
  silentPorts,
} from "../helpers/ci-toolchain-fixtures";

/**
 * 「已装就不下载」那一支（那次改动 第三次红）。这一跑 1732s 门禁全绿，最后红在这步下载，
 * 而机器上**什么都不缺**（浏览器早在盘上，只是这一步无条件又下了一遍）。判两层：装过的**不装**
 * （跳过而非重下），且跳过这一支仍判「东西落地了」—— 不许把「只装了一半」放过去。
 */

describe("工具链自证：装过的就不装（那次改动）", () => {
  /** 造一份「headless shell 已在落点」的假 env + 假落点。 */
  function readyEnv() {
    const dir = mkdtempSync(path.join(tmpdir(), "pw-ready-"));
    const exe =
      process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
    const nested = path.join(dir, "chromium_headless_shell-1243", "chrome-headless-shell-linux64");
    mkdirSync(nested, { recursive: true });
    writeFileSync(path.join(nested, exe), "");
    return dir;
  }

  it("落点里两件都齐 ⇒ 一次下载都不发起（`playwright install` 根本没被起过）", () => {
    const dir = readyEnv();
    try {
      /** @type {string[][]} */
      const spawned: Array<Array<string>> = [];
      const code = playwrightOnly({
        env: { PLAYWRIGHT_BROWSERS_PATH: dir },
        find: () => ({
          ok: true,
          command: "pnpm",
          prefixArgs: [],
          args: ["-v"],
          out: "12.4.1",
        }),
        seed: () => ({ ok: false, out: "（判据里不真取）" }),
        exec: (/** @type {string} */ _cmd, /** @type {string[]} */ args) => {
          spawned.push(args);
          return { ok: false, out: "(不该被调到)" };
        },
        ...silentPorts(),
      });
      expect(code).toBe(0);
      expect(
        spawned,
        "装过的机器上仍然去下了 —— 链路一抖，一条什么都不缺的流水线也会红在这里",
      ).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("只装了完整 chromium（没有 headless shell）⇒ 仍然要装，不许跳过", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pw-half-"));
    try {
      // 只有 `chromium-1243`：这是 headless 档**真正要用的那一件不在**的形态。
      mkdirSync(path.join(dir, "chromium-1243"), { recursive: true });
      /** @type {string[][]} */
      const spawned = [];
      const code = playwrightOnly({
        env: { PLAYWRIGHT_BROWSERS_PATH: dir },
        find: () => ({
          ok: true,
          command: "pnpm",
          prefixArgs: [],
          args: ["-v"],
          out: "12.4.1",
        }),
        /* ⚠️ **自取那条通道必须一起注入成「不装」**：缺省实现会去 CDN 真取 120 MiB（分片那条路
         * 在这台机器上 23 秒取完、装进这个临时落点），于是这条量到的是「自取成功 ⇒ 跳过老路」，
         * 与它要判的「只装了完整 chromium 时**不许跳过**」是两件事 —— 而它照样会红/绿。
         * 判据里也不许出网：`pnpm test` 在离线容器里要绿。 */
        seed: () => ({
          ok: false,
          out: "（判据里不真取：这一条判的是老路会不会被跳过）",
        }),
        exec: (/** @type {string} */ _cmd, /** @type {string[]} */ args) => {
          spawned.push(args);
          return { ok: false, out: "boom" };
        },
        ...silentPorts(),
      });
      expect(
        spawned.length,
        "只装了完整 chromium 就跳过了 —— headless 档用的是 chromium_headless_shell，" +
          "两者是 browsers.json 里的两个条目",
      ).toBeGreaterThan(0);
      expect(code).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
/**
 * 「下载根从哪来」那一档（那次改动）。`PLAYWRIGHT_DOWNLOAD_HOST` 设了就**只用它**（人已知道该
 * 走哪儿，不必再陪 Playwright 挨试三档不通的内置镜像）；没设则回空宿主 = 走默认行为，**不替它挑**
 * 第三方镜像 —— 那等于把「哪面墙怎么过」写死在仓里，换台机器就静默失效。
 */
describe("工具链自证：下载根由外面给，不由本仓猜（那次改动）", () => {
  it("设了就只用它；没设就回退到 Playwright 的默认（不发明第二个镜像）", () => {
    expect(playwrightHostsToTry({ PLAYWRIGHT_DOWNLOAD_HOST: "https://m/x" })).toEqual([
      "https://m/x",
    ]);
    expect(playwrightHostsToTry({})).toEqual([undefined]);
  });

  /**
   * **「只用它」是一条判据，不是一句注释**（那次改动 第四次红）。现场 `cnb-g9d-1k515kvrq` 两条「正在从同一个根下载」后 `timed out after 120000ms` —— 同一个根被拆成两条。
   * 外面给的根替不掉它自己那一族，再试内置族不是多一条出路，还把 `playwrightInstallHints()` 两档读数搅坏；上面那条用例只钉函数返回值，钉不住 `runPlaywrightInstall()` 怎么用它们（换回循环里行为就回去）。
   * 故这一条改判**真响了几次**：设了根且量不到时恰好一次且就是它；补「先量一次再挑根」后前提变细 —— 只试一个根从「配了根」变成「配了根**且**量得到」，两分支处置相反、各判一条（`pickPlaywrightRoots()`）。
   */
  it("配着的根量得到 ⇒ 仍然只起一次、且用的就是它（别去试那些不通的）", () => {
    /** @type {Array<string | undefined>} */
    const hosts: Array<string | undefined> = [];
    const r = runPlaywrightInstall({
      env: { PLAYWRIGHT_DOWNLOAD_HOST: "https://m/x" },
      find: () => ({
        ok: true,
        command: "pnpm",
        prefixArgs: [],
        args: ["-v"],
        out: "12.4.1",
      }),
      /* 判据一律注入探测面：**这条用例不许出网**（缺省会真去量一圈候选，
       * 结论还取决于跑判据那台机器连不连得上 CDN —— 那种判据只会在别人机器上红）。 */
      probe: () => "HTTP 200",
      exec: (
        /** @type {string} */ _cmd,
        /** @type {string[]} */ _args,
        /** @type {string | undefined} */ host,
      ) => {
        hosts.push(host);
        return { ok: false, out: "Download failure, code=1" };
      },
    });
    expect(
      hosts[0],
      "配着的根本来就量得到，却还去试它替不掉的那一族 —— 同一次不通再花一遍时间，" +
        "而且试过的根一多，「同族被反复试」那档读数就再也不成立（实测被读成另一个方向）",
    ).toBe("https://m/x");
    expect(r.ok).toBe(false);
  });

  /**
   * 另一半：**配着的那个根量不到时，候选表接过去**（那次改动 第六跑，本格第六次红）。现场 `cnb-t3f-1k51ho0k2` 的 `环境前提 ✓`（`cdn.npmmirror.com` 200 / `cdn.playwright.dev` 307），四十秒后 `浏览器安装 ✗ timed out after 120000ms` —— 同一根、同一机、同一分钟。
   * 「哪个根到得了」早有读数，却与「装」之间没有执行者（结论只落在一行会滚走的读数里），同一句超时连着红三次（`cnb-gt1-1k513ill4` / `cnb-g9d-1k515kvrq` / `cnb-t3f-1k51ho0k2`）。
   * 这与「给上了就只用它」不冲突：那条反对**盲目重试同族**，这里试的根是**量出来的**（先 HEAD 一次，2xx 才进候选）。
   */
  it("配着的根量不到 ⇒ 量得到的那个接过去（这一步从「配一次」变成「量一次」）", () => {
    /** @type {Array<string | undefined>} */
    const hosts: Array<string | undefined> = [];
    const r = runPlaywrightInstall({
      env: { PLAYWRIGHT_DOWNLOAD_HOST: "https://m/x" },
      find: () => ({
        ok: true,
        command: "pnpm",
        prefixArgs: [],
        args: ["-v"],
        out: "12.4.1",
      }),
      /* 只有 npmmirror 那一个根量得到（现场就是这样：配着的那个超时、别的根 200）。 */
      probe: (url) =>
        url.includes("npmmirror.com/binaries") ? "HTTP 200" : "超时（8000ms 内没有响应）",
      exec: (
        /** @type {string} */ _cmd,
        /** @type {string[]} */ _args,
        /** @type {string | undefined} */ host,
      ) => {
        hosts.push(host);
        return { ok: true, out: "ok" };
      },
    });
    expect(r.ok).toBe(true);
    /* 配着的那个根（判为超时）**不再打头**：改从量得到的那个开始。
     * 断言的是「第一个换人了」，不是「恰好几次」—— 后面还能试几个由候选表说了算，
     * 写死次数等于把这张表的长度也钉进判据里（它本来就会随新增镜像变）。 */
    expect(
      hosts[0],
      "配着的根量不到、而别的根量得到 —— 装那一步却还是从配着的那个开始，它必然再红一次",
    ).toContain("npmmirror.com/binaries");
    /* 换根之后那一次就成功了 ⇒ 配着的那个根**一次都没被试过**（不是「试了两次」）。
     * 这正是与旧行为的分界：旧行为里 `hosts[0]` 恒是配着的那个。 */
    expect(hosts).not.toContain("https://m/x");
    expect(
      r.probes?.join("\n"),
      "换根这件事必须在读数里留痕（哪几个量到了、用的哪个）—— 否则下一次核对配置与日志时" +
        "会以为配置被吃掉了",
    ).toContain("https://m/x");
  });

  it("没设根时不许替它挑一个镜像（源码里不写死任何根）", () => {
    expect(
      playwrightDownloadRoots({}),
      "没设 `PLAYWRIGHT_DOWNLOAD_HOST` 时本仓自己给了一个根 —— 那等于把" +
        "「哪面墙怎么过」写死在仓里，换台机器就静默失效",
    ).toEqual([undefined]);
    expect(playwrightDownloadRoots({ PLAYWRIGHT_DOWNLOAD_HOST: "https://m/x" })).toEqual([
      "https://m/x",
    ]);
  });

  it("`runPlaywrightInstall` 把根逐次交给子进程（不是设一次全局）", () => {
    /** @type {Array<string | undefined>} */
    const hosts: Array<string | undefined> = [];
    const r = runPlaywrightInstall({
      env: { PLAYWRIGHT_DOWNLOAD_HOST: "https://m/x" },
      find: () => ({
        ok: true,
        command: "pnpm",
        prefixArgs: [],
        args: ["-v"],
        out: "12.4.1",
      }),
      exec: (
        /** @type {string} */ _cmd,
        /** @type {string[]} */ _args,
        /** @type {string | undefined} */ host,
      ) => {
        hosts.push(host);
        return { ok: true, out: "ok" };
      },
      /* 同上：注入探测面（配着的根量得到 ⇒ 只试它），这条用例**不出网**。 */
      probe: () => "HTTP 200",
    });
    expect(r.ok).toBe(true);
    expect(hosts[0]).toBe("https://m/x");
    expect(hosts).toHaveLength(1);
    // 命令行里**不许**出现探针参数（那是 `findPnpm().args` 的形态，拼进去只会打印版本）。
    expect(r.args).not.toContain("-v");
  });
});
/**
 * 失败后**当场量一次**「这台机器出得去哪些下载域」（那次改动 第四跑）。镜像那行是在别处量出来能用的（`cdn.npmmirror.com` 回 200、15s 收到 99 MiB），
 * 而平台节点上照旧 `timed out after 120000ms` ⇒「换个镜像」看起来做了、实际没解决。缺的不是再猜一个镜像，而是**一条关于这台机器的事实**。
 * 判据三条：每个候选都出一条结论（不吞）、三条结论分得开（超时 / 解析不了）、且**只打印不阻断**（真判据仍是「装完能起才放行」）。
 */
describe("工具链自证：下载失败时当场量「到得了哪」（那次改动）", () => {
  it("逐个候选都出一条结论，且「超时」与「解析不了」分得开", () => {
    const lines = playwrightReachability({
      candidates: ["https://ok/x", "https://slow/x", "https://nxdomain/x"],
      probe: (url) =>
        url.includes("ok")
          ? "HTTP 200"
          : url.includes("slow")
            ? "超时（8000ms 内没有响应）"
            : "ENOTFOUND：getaddrinfo",
      /* 量的是**真资源 URL**（`builds/cft/<版本>/<档>/<包>`）不是裸根 ——
       * 根对这几个地址都回 4xx（那次改动），所以这里把「根 → 真资源 URL」
       * 那一步钉成固定值，读数才可断言、且不依赖盘上的 `browsers.json`。 */
      probeUrlOf: (root: string) =>
        `${root}/builds/cft/TESTV/win64/chrome-headless-shell-win64.zip`,
      updateHost: "https://ok/x",
    }).join("\n");
    // 每个候选都要在读数里 —— 少一条，「哪条路走不通」就答不全。
    expect(lines).toContain(
      "https://ok/x/builds/cft/TESTV/win64/chrome-headless-shell-win64.zip → HTTP 200",
    );
    expect(lines).toContain(
      "https://slow/x/builds/cft/TESTV/win64/chrome-headless-shell-win64.zip → 超时",
    );
    /* 「连上了但不说话」与「域名都解析不了」是两件事（链路慢 / 被拦 vs DNS 被切），
     * 处置不同 —— 糊成一句「不通」等于把这一格又还回去。 */
    expect(lines).toContain(
      "https://nxdomain/x/builds/cft/TESTV/win64/chrome-headless-shell-win64.zip → ENOTFOUND",
    );
    // 当前值也打出来：它是「人配的那个」与「真能通的那个」对账的锚。
    expect(lines).toContain("当前 PLAYWRIGHT_DOWNLOAD_HOST: https://ok/x");
    // 判读那几句要说清「全都超时 ⇒ 换镜像也不会变」——不然人只会再换一个域名。
    expect(lines).toContain("换镜像也不会变");
  });

  it("探测本身出错也当成一条读数（不抛、不吞）", () => {
    const lines = playwrightReachability({
      candidates: ["https://x/y"],
      probe: () => {
        throw new Error("boom");
      },
    }).join("\n");
    expect(lines).toContain("探测本身出错");
    expect(lines).toContain("boom");
  });

  it("装失败时它真的被打印（不是写了没人调）", () => {
    /** @type {string[]} */
    const printed: Array<string> = [];
    const code = playwrightOnly({
      env: { PLAYWRIGHT_DOWNLOAD_HOST: "https://x" },
      find: () => ({
        ok: true,
        command: "pnpm",
        prefixArgs: [],
        args: ["-v"],
        out: "12.4.1",
      }),
      exec: () => ({ ok: false, out: "Download failure, code=1" }),
      probe: () => "超时（8000ms 内没有响应）",
      ...silentPorts(),
      log: (/** @type {string} */ line: string) => printed.push(line),
    });
    expect(code).toBe(1);
    expect(
      printed.join("\n"),
      "装失败时没有打「到得了哪」那份现场 —— 下一个动作就只能靠猜",
    ).toContain("这台机器出得去哪些下载域");
  });
});
