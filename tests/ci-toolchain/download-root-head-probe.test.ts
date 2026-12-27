// 工具链自证的判据（原 `tests/ci-toolchain-selfcheck.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：下载根探测：HEAD 答不了就真取字节。
import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  browserCandidates,
  httpDownloadProbe,
  isReachableVerdict,
  playwrightProbeUrl,
  read,
  firstStdoutMatch,
} from "../helpers/ci-toolchain-fixtures";

/**
 * 「这个下载根**到不到得了**」：判据必须**真把字节取回来**（那次改动 续集）。立案现场 `cnb-ald-1k51g8dt9` —— HEAD 答的是「允不允许被取」。
 * HEAD 给 200，真实下载同一个 URL 却 `timed out after 120000ms`（**0 字节**），于是 `环境前提` 报绿、30 分钟后的失败原样放行。故在**真 HTTP 服务**上判（注入 `probe` 等于换掉要判的东西）：四种现场都造（206 / 302 / 有头无 body / 404），且 206 只取一小段、302 跟随、有头无 body 与连不上分开、404 有响应头也不算通。
 * ⚠️ 服务须起在**子进程**里：探测是 `spawnSync` 起的另一个 node 进程，容器里子进程够不到父进程监听的 localhost（实测同进程 `fetch` 通、`spawnSync` 起 `ECONNRESET`），兄弟子进程才通 ⇒ 服务用 `spawn` 起、探测用 `spawnSync` 起。
 */

describe("下载根探测：HEAD 答不了「取得下来吗」，必须真取字节（那次改动）", () => {
  /** 现场类型 → 起在子进程里的那个握手服务。 */
  const SERVER_CASES: Record<string, string> = {
    /** 206 + 一段 body。 */
    ok: `res.writeHead(206, { "content-length": "4096" }); res.end(Buffer.alloc(4096, 7));`,
    /** 302 → 真资源（Playwright 自己也跟随）。 */
    redirect: `if (req.url === "/root/builds/cft/1/win64/x.zip") { res.writeHead(302, { location: "/real/x.zip" }); res.end(); return; } res.writeHead(200); res.end(Buffer.alloc(1024, 1));`,
    /** 响应头给了、body 一个字节都不给 —— 现场那一档。 */
    stall: `res.writeHead(200, { "content-length": "1048576" }); res.flushHeaders();`,
    /** 首跳 302 到一个**永不给 body** 的真资源 —— 「重定向那一跳卡住」的形态。 */
    redirectStall: `if (req.url === "/root/builds/cft/1/win64/x.zip") { res.writeHead(302, { location: "/stall/x.zip" }); res.end(); return; } res.writeHead(200, { "content-length": "1048576" }); res.flushHeaders();`,
    /** 404。 */
    missing: `res.writeHead(404); res.end("nope");`,
  };

  /**
   * 起一个**子进程**服务，把它的端口交给 `body`，一定收掉。端口由服务 `listen(0)` 自选后再打在
   * stdout 上，用例不猜端口 —— 猜端口在并行 / 端口被占时会变成一条**看起来像判据红**的假红。
   */
  async function withServer(kind: keyof typeof SERVER_CASES, body: (base: string) => void) {
    const script = `
      const { createServer } = require("node:http");
      const kind = ${JSON.stringify(SERVER_CASES[kind])};
      const s = createServer((req, res) => { ${SERVER_CASES[kind]} });
      s.listen(0, "0.0.0.0", () => { process.stdout.write(String(s.address().port) + "\\n"); });
    `;
    const child = spawn(process.execPath, ["-e", script], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      const port = await firstStdoutMatch(child, /^\s*(?<value>\d+)\s*$/m, {
        what: "本地服务的端口",
      });
      body(`http://127.0.0.1:${port}`);
    } finally {
      child.kill();
    }
    void kind;
  }

  it("206 + 一段 body ⇒ 判通，并把实收字节数报出来", async () => {
    await withServer("ok", (base) => {
      const verdict = httpDownloadProbe(`${base}/a.zip`);
      expect(verdict, "真取回字节却没判通").toMatch(/^HTTP 206/);
      expect(verdict, "读数里没有实收字节数 —— 人判不出「到底有没有量到东西」").toContain("字节");
      expect(isReachableVerdict(verdict)).toBe(true);
    });
  });

  it("**响应头来了、body 一个字节都不给** ⇒ 不通，且与「连不上」分得开", async () => {
    /* 现场那一档：TLS 握手能成、响应头也能回，**大 body 停住**。HEAD 在这一档上
     * 与好链路逐字同形 —— 这正是它被换掉的原因。 */
    await withServer("stall", (base) => {
      const verdict = httpDownloadProbe(`${base}/stall.zip`, {
        timeoutMs: 400,
      });
      expect(isReachableVerdict(verdict), "0 字节被判成了「通」").toBe(false);
      expect(verdict, "「连上了但 0 字节」与「压根没连上」必须分得开 —— 处置不同").toContain(
        "连上了但 0 字节",
      );
    });
  });

  it("3xx ⇒ 跟随（Playwright 自己也跟随，裸看会把 302 读成「没量到」）", async () => {
    await withServer("redirect", (base) => {
      const verdict = httpDownloadProbe(`${base}/root/builds/cft/1/win64/x.zip`);
      expect(
        verdict,
        "没跟随重定向 —— 候选根里 `registry.npmmirror.com/-/binary/playwright` 就回 302，" +
          "裸看会把它读成一个到不了的根",
      ).toMatch(/^HTTP 200/);
      expect(isReachableVerdict(verdict)).toBe(true);
    });
  });

  it("首跳重定向后面那一段卡住 ⇒ 仍然判得出「连上了但 0 字节」，且不拖过下一档的总时限", async () => {
    /* 这一条治**重定向之后**那一跳：镜像根常先回 302/307（`registry.npmmirror.com` 实测 302），真资源在下一跳。
     * 超时只看第一跳的话，卡在第二跳的链路会被读成「第一跳超时」（指错方向），或拖成每跳一个满额超时 × 重定向次数。
     * 判两条：结论**不算到得了**；总耗时 ≤ `timeoutMs × (maxRedirects + 1)`（**总闸**，不是每跳各给一份）。
     * ⚠️ 刻意**不**断言话术：本机实测这一档走 `res` 的 `error` 回调（而非 `end`），读数形如「响应出错了但 0 字节（200）」；要守的是「一个字节都没到 ⇒ 不许判通」，话术随时间会变。 */
    await withServer("redirectStall", (base) => {
      const started = Date.now();
      const verdict = httpDownloadProbe(`${base}/root/builds/cft/1/win64/x.zip`, {
        timeoutMs: 400,
        maxRedirects: 3,
      });
      const elapsed = Date.now() - started;
      expect(
        isReachableVerdict(verdict),
        `0 字节被判成了「通」（读数：${verdict}）—— 那一跳只是重定向，` + "真资源一个字节都没到",
      ).toBe(false);
      expect(
        elapsed,
        `这一档拖了 ${elapsed}ms —— 总闸应是 timeoutMs ×(重定向次数+1) 而不是每跳各给一份`,
      ).toBeLessThan(400 * 4 + 2500);
    });
  });

  it("4xx ⇒ 不通（拿到了响应头不等于量到了东西）", async () => {
    await withServer("missing", (base) => {
      const verdict = httpDownloadProbe(`${base}/missing.zip`);
      expect(verdict).toContain("404");
      expect(isReachableVerdict(verdict)).toBe(false);
    });
  });

  it("**收到第一批字节就收手** —— 它是判通不通，不是下载", async () => {
    /* 一个 8 MiB 的资源：探测若把 body 读完，这一步就从「几秒的前置判定」退化成
     * 一次真下载（而它跑在流水线最前）。服务端把「到底写了多少」报回来。
     *
     * 夹具必须按背压写，不能用 setInterval(0) 无视 res.write 返回值猛灌：那样在
     * Windows 上会在 close 事件到达前先把几十 MiB 排进服务端内存队列，written
     * 量的是「入队量」而非「被探测继续读走的量」，于是同一份正确实现也会随时序
     * 假红。按背压逐块写时：正确探测收到首块就断开 ⇒ 不再 drain，written 停在
     * 首块；错误探测把 body 读完 ⇒ 才会一路 drain 到 8 MiB。 */
    const script = `
      const { createServer } = require("node:http");
      const total = 8 * 1024 * 1024;
      const chunk = Buffer.alloc(64 * 1024, 3);
      let written = 0;
      let reported = false;
      const report = () => {
        if (reported) return;
        reported = true;
        process.stdout.write("WRITTEN " + written + String.fromCharCode(10), () => process.exit(0));
      };
      const s = createServer((req, res) => {
        res.writeHead(200, { "content-length": String(total) });
        const pump = () => {
          if (reported || res.destroyed || res.writableEnded) return;
          if (written >= total) { res.end(); return; }
          const ok = res.write(chunk);
          written += chunk.length;
          if (ok) setImmediate(pump);
          else res.once("drain", pump);
        };
        pump();
        res.on("close", report);
        res.on("finish", report);
        req.on("close", report);
      });
      s.listen(0, "0.0.0.0", () => { process.stdout.write("PORT " + s.address().port + String.fromCharCode(10)); });
    `;
    const child = spawn(process.execPath, ["-e", script], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      const port = await firstStdoutMatch(child, /^PORT (?<value>\d+)/m, {
        what: "本地服务的端口",
      });
      const verdict = httpDownloadProbe(`http://127.0.0.1:${port}/big.zip`, {
        timeoutMs: 5000,
      });
      expect(isReachableVerdict(verdict), "8 MiB 的流没判通").toBe(true);
      /* 服务端在连接被切断时把它写了多少报回来（探测必须**先**把它切断）。 */
      const written = Number(
        await firstStdoutMatch(child, /WRITTEN (?<value>\d+)/m, {
          what: "服务端写出的字节数",
        }),
      );
      expect(
        written,
        "服务端没报回写入量 —— 这条用例量不到东西（夹具问题，不是判据问题）",
      ).toBeGreaterThan(0);
      expect(written, "探测把整个 body 读完了 —— 它不是下载，收到第一批字节就该收手").toBeLessThan(
        8 * 1024 * 1024,
      );
    } finally {
      child.kill();
    }
  });

  it("候选表按本档那一件的 `mirrors` 来，不许抄三档内置镜像那张表（否则恒 400）", () => {
    /* 上游对本档（Chromium 的 CfT 包）走 `cftUrl()`，它的 `mirrors` **只有 `cdn.playwright.dev` 一条**；
     * 三档那张 `PLAYWRIGHT_CDN_MIRRORS`（含两条 `…/dbazure/download/playwright`）服务的是老的
     * `builds/chromium/<revision>/…` 形状 —— 给它们接上 `builds/cft/…` 永远供不上（实测 400），
     * 而人照读数「换一个能通的根」就会换到那里去（现场 `cnb-oqf-1k51ifhis` 那两条逐字是 400）。 */
    const candidates /** @type {string[]} */ = /** @type {unknown} */ browserCandidates;
    for (const legacy of [
      "https://cdn.playwright.dev/dbazure/download/playwright",
      "https://playwright.download.prss.microsoft.com/dbazure/download/playwright",
    ]) {
      expect(
        candidates,
        `候选表里还有 \`${legacy}\` —— 它是老路径形状那一族，接上 \`builds/cft/…\` 恒 400`,
      ).not.toContain(legacy);
    }
    /* 正的那一条必须在（它就是这一件真正的内置镜像）。 */
    expect(candidates).toContain("https://cdn.playwright.dev");
    /* 与「量的是真资源」那条呼应：每一条都要能拼出 `builds/cft/…` 的地址。 */
    for (const c of candidates) {
      expect(playwrightProbeUrl(c)).toContain("/builds/cft/");
    }
  });

  it("不发 HEAD：载荷里没有 `HEAD` 这个动词，且带上了 `Range`", () => {
    /* 结构性一条：上面几条判的是行为，这条判的是「它没被改回去」——
     * HEAD 与 GET 在本地服务上可能都回 206，但真链路上完全不同。 */
    const src = read("scripts/ci/ci-toolchain-browser-reach.mjs");
    expect(src, "浏览器探测又回到 HEAD 了 —— HEAD 答不了「取得下来吗」").not.toContain(
      'method: "HEAD"',
    );
    expect(src, "探测里没有 `Range` —— 那就不是「取一小段」的判法").toContain("Range");
    expect(src, "函数头里没了「为什么不发 HEAD」那条理由 —— 下一个人会把它改回去").toContain(
      "为什么不是 HEAD",
    );
  });
});
