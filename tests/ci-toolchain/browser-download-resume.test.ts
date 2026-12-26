// 工具链自证的判据（原 `tests/ci-toolchain-selfcheck.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：自取浏览器能续传。
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  playwrightOnly,
  browserDirName,
  extractZipTo,
  fetchRangeToFile,
  fetchUrlResumable,
  FETCH_CHUNK_BACKOFF_MS,
  read,
  makeZip,
  firstStdoutMatch,
} from "../helpers/ci-toolchain-fixtures";

/**
 * 「自取那一件浏览器（分片 + 续传）」那一层（那次改动 第七跑）。这一格红了七跑、形态逐字相同：三个候选根全部 HTTP 206（实收几千~一万五字节），而 `playwright install` 同一个根 `timed out after 120000ms` —— 没有更好的根可挑。
 * 根因是 Playwright 自己那份下载**没有续传**：`browserFetcher.ts` 每次失败都 `unlink(zipPath)` + `removeFolders(browserDirectory)`，**从第 0 字节重来** ——「能握手、能吐前几 KB、然后停住」的链路永远到不了 114 MiB 尽头。
 * 故用只吐固定字节数就挂起的假链路判：片长须自适应退到最小档、已落盘字节一个不丢、整包**逐字节**等于声明长度；服务须在**子进程**（`spawnSync` 阻塞父进程事件循环）。zip 那层判可移植性：不再押「Windows 自带 tar 认 zip」（GNU tar 报 not a tar archive）。
 */
describe("工具链自证：自取浏览器要能续传（那次改动 第七跑）", () => {
  /**
   * 起一个「每次请求只稳吐 `burst` 字节、其余挂起」的假链路（**子进程**里）—— 现场那条链路的形状。
   * `burst` 小于片长时，只有**片长退到 `burst` 以下**才可能整片走完，自适应那一档因此被真量到，
   * 而不是靠注入假装。
   */
  async function withStallingLink(
    total: number,
    burst: number,
    body: (base: string) => Promise<void> | void,
  ) {
    const script = `
      const { createServer } = require("node:http");
      const TOTAL = ${total}, BURST = ${burst};
      const blob = Buffer.alloc(TOTAL, 7);
      const s = createServer((req, res) => {
        const m = /bytes=(\\d+)-(\\d*)/.exec(req.headers.range || "");
        const start = m ? Number(m[1]) : 0;
        const end = m && m[2] ? Number(m[2]) : TOTAL - 1;
        const len = end - start + 1;
        res.writeHead(206, {
          "content-range": "bytes " + start + "-" + end + "/" + TOTAL,
          "content-length": String(len),
        });
        if (len <= BURST) { res.end(blob.subarray(start, start + len)); return; }
        res.write(blob.subarray(start, start + BURST));
        setTimeout(() => { try { res.destroy(); } catch {} }, 120000);
      });
      s.listen(0, "127.0.0.1", () => { process.stdout.write("PORT " + s.address().port + String.fromCharCode(10)); });
    `;
    const child = spawn(process.execPath, ["-e", script], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      const port = await firstStdoutMatch(child, /^\s*PORT (?<value>\d+)\s*$/m, {
        what: "假链路的端口",
      });
      await body(`http://127.0.0.1:${port}`);
    } finally {
      child.kill();
    }
  }

  /* 这一格墙钟 = 停顿片数 × `chunkTimeoutMs`，天生**慢用例**：本机空载隔离单跑 17.9s、每日档 4 worker 并发 40.4s，
   * 而全局 `testTimeout` 是 30s ⇒ 后者必红且红得什么也没说（`cnb-vue-1k59blt4c`）。处置顺序要紧：**先降成本**
   * （700ms → 200ms，35.4s → 17.9s，判据一字未改），**再登记预算**（依据是上面两个实测数，不是「让它过去」；§11.13 禁的是拿预算换绿，与 `check-a11y-rules.test.ts` 的 `CONFIG_BUDGET` 同一处置）。120s 与同 describe 里「真起子进程」的格同档。
   */
  it(
    "**片长自适应地退档**：一条每次只吐 20 KB 的链路也能走完整包（逐字节对上）",
    { timeout: 120_000 },
    async () => {
      const TOTAL = 256 * 1024;
      await withStallingLink(TOTAL, 20 * 1024, (base) => {
        const dest = path.join(mkdtempSync(path.join(tmpdir(), "cnb-fetch-")), "x.bin");
        try {
          const res = fetchUrlResumable(`${base}/x.zip`, dest, {
            chunkBytes: 128 * 1024,
            /* 墙钟 = **停顿片数 × `chunkTimeoutMs`**（假链路对 `> BURST` 只吐 20 KB 就挂住，只能等客户端超时）。
             * 按 700ms 实测**隔离单跑 35.4s** > 全局 `testTimeout` 30s ⇒ 必然红（`cnb-vue-1k59blt4c`）。
             * 处置是**降成本**而非抬预算（§11.13）：判的是「片长退档 + 半成品不留盘」，只要求「片段在超时内收不齐」，
             * 与 700 还是 200 无关；降到 200ms 后实测约 10s，30s 预算留三倍余量。 */
            chunkTimeoutMs: 200,
            retries: 2,
          });
          expect(
            res.ok,
            "一条「每次只吐 20 KB」的链路把整包判成了取不到 —— 片长没有退档，或者退档之后" +
              "已落盘的部分被丢掉了（这正是 Playwright 那条路做不到的那一格）",
          ).toBe(true);
          expect(
            readFileSync(dest).length,
            "取回来的字节数**必须逐字节等于**声明长度：多了说明失败那一片的半成品被留在了" +
              "文件里（下一次重试与它重叠），少了说明收尾没接上",
          ).toBe(TOTAL);
          expect(
            readFileSync(dest).every((b) => b === 7),
            "内容不对 —— 说明片与片之间接错了位置（偏移算错）",
          ).toBe(true);
          expect(res.chunks, "一片都没记到 —— 这条用例没量到东西").toBeGreaterThan(1);
        } finally {
          rmSync(path.dirname(dest), { recursive: true, force: true });
        }
      });
    },
  );

  /* 墙钟同样是**停顿片数 × `chunkTimeoutMs`**（没有自己的预算登记 ⇒ 用全局 30s）。「已落盘 64 KiB /
   * 整包 128 KiB」决定要退两轮（64 → 32 → 16 KiB），从半路接时 16 KiB 一片正好 8 片、每片 2 次 × 700ms
   * ⇒ 本机空载 11.2s，负载下直接撞 30s（`cnb-7t8-1k60klj0p` 唯一一条红）。处置同一形状：先降成本
   * （700ms → 200ms，判的是「偏移没回到 0」「前缀没被覆盖」，与超时无关），再登记预算（120s，同档）。 */
  it(
    "**断了接着来**：已落盘的前缀不被重下（第二次调用从半路接）",
    { timeout: 120_000 },
    async () => {
      const dir = mkdtempSync(path.join(tmpdir(), "cnb-fetch-resume-"));
      const dest = path.join(dir, "x.bin");
      try {
        /* 第一次：只在盘上放前 64 KiB（模拟「上一次走到一半就被掐了」）。 */
        writeFileSync(dest, Buffer.alloc(64 * 1024, 5));
        const TOTAL = 128 * 1024;
        await withStallingLink(TOTAL, 16 * 1024, (base) => {
          /** @type {number[]} */
          const offsets: Array<number> = [];
          const res = fetchUrlResumable(`${base}/x.zip`, dest, {
            chunkBytes: 64 * 1024,
            chunkTimeoutMs: 200,
            retries: 2,
            fetchChunk: (
              /** @type {string} */ url,
              /** @type {string} */ d,
              /** @type {{offset: number; size: number; timeoutMs: number; probeOnly?: boolean}} */ opts,
            ) => {
              /* 只记**取数据**那几次：上面那次 `Range: bytes=0-0` 是「问总长」，
               * 它当然从 0 开始 —— 把它算进来会让这条判据永远看着像「重下了」。 */
              if (opts.probeOnly !== true) {
                offsets.push(opts.offset);
              }
              return fetchRangeToFile(url, d, opts);
            },
          });
          expect(res.ok, "接不上").toBe(true);
          expect(readFileSync(dest).length).toBe(TOTAL);
          expect(
            Math.min(...offsets),
            "第一次请求的偏移回到了 0 —— 已落盘的那 64 KiB 被重下了（那就不是「续传」）",
          ).toBeGreaterThanOrEqual(64 * 1024);
          expect(
            readFileSync(dest)
              .subarray(0, 64 * 1024)
              .every((b) => b === 5),
            "已落盘的前缀被后下的字节覆盖了",
          ).toBe(true);
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("片级重试之间有退避：按基数×attempt 等，成功与最后一轮不再等（那次改动）", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cnb-fetch-backoff-"));
    const dest = path.join(dir, "x.bin");
    try {
      /** @type {number[]} */
      const waits: Array<number> = [];
      let dataCalls = 0;
      const res = fetchUrlResumable("https://nope.invalid/x.zip", dest, {
        /* 注入面：一点网都不出、也一毫秒都不真等，只把退避时长记下来。 */
        fetchChunk: (
          /** @type {string} */ _url,
          /** @type {string} */ _d,
          /** @type {{offset: number; size: number; timeoutMs: number; probeOnly?: boolean}} */ opts,
        ) => {
          if (opts.probeOnly) {
            return { bytes: 0, total: 1024, out: "OK 0 1024" };
          }
          dataCalls += 1;
          /* 前两片失败、第三片才成：正好量到「两次失败各等了一次、成功前不再多等」。 */
          return dataCalls <= 2
            ? { bytes: -1, total: 1024, out: "ERR 端点抖动" }
            : { bytes: 1024, total: 1024, out: "OK 1024 1024" };
        },
        sleep: (/** @type {number} */ ms) => {
          waits.push(ms);
        },
      });
      expect(res.ok, "注入的第三片应当成功").toBe(true);
      expect(dataCalls, "重试轮数不对").toBe(3);
      expect(
        waits,
        "片级重试之间没有按 基数×attempt 退避 —— 失败后仍在连打下载端点（那次改动）",
      ).toEqual([FETCH_CHUNK_BACKOFF_MS, FETCH_CHUNK_BACKOFF_MS * 2]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("取不到总长时如实说「交给老路」，且一个字节都不落盘", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cnb-fetch-nolen-"));
    const dest = path.join(dir, "x.bin");
    try {
      const res = fetchUrlResumable("https://nope.invalid/x.zip", dest, {
        /* 注入面：这一次**一点网都不出**。 */
        fetchChunk: () => ({ bytes: -1, total: null, out: "ERR 连不上" }),
      });
      expect(res.ok).toBe(false);
      expect(res.out, "取不到总长时没说清「这一档交给老路」—— 人读到会以为整条路都断了").toContain(
        "老路",
      );
      expect(existsSync(dest), "总长都没取到却建了文件").toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("zip 解压**不押 Windows 的 tar**（GNU tar 不读 zip，实测就是这个错）", () => {
    /* `ci-toolchain-python.mjs` 那条路走 `tar -xf`（押的是 Windows 10 自带的 bsdtar
     * 认 zip）。而这一步是**全平台**的，GNU tar 对同一个包直接报
     * `This does not look like a tar archive`。所以这里自己读 zip 的 central directory。 */
    const src = read("scripts/ci/ci-toolchain-browser-fetch.mjs");
    expect(
      src,
      "解压又回到 `tar -xf` 了 —— 那条路只在 bsdtar 上成立，Linux / macOS 上必红",
    ).not.toContain('spawnSync("tar"');
    expect(src, "没有读 zip 的 central directory").toContain("inflateRawSync");

    /* 行为那一条：造一个真 zip（deflate + store 两档），解出来逐字节对上。 */
    const dir = mkdtempSync(path.join(tmpdir(), "cnb-unzip-"));
    try {
      const zip = path.join(dir, "t.zip");
      const payload = Buffer.from("hello-续传".repeat(500), "utf8");
      writeFileSync(zip, makeZip([{ name: "a/b.txt", data: payload }]));
      const out = path.join(dir, "out");
      mkdirSync(out, { recursive: true });
      const failure = extractZipTo(zip, out);
      expect(failure, `解压失败：${failure}`).toBeNull();
      expect(readFileSync(path.join(out, "a", "b.txt"))).toEqual(payload);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("落点目录名用 `revision` 而不是 `browserVersion`（拿错号的后果是两边都像成功）", () => {
    /* 上游的目录名是 `chromium_headless_shell-<revision>`（`1243`），而 CDN 路径里用的是
     * `<browserVersion>`（`153.0.8010.12`）。拿错一个号不会报错：包解到一个没人会看的
     * 目录，Playwright 随即 `Removing unused browser` 把整包重下一遍 —— 自取白做，
     * 而日志两个方向都像成功。 */
    expect(browserDirName({ revision: "1243" })).toBe("chromium_headless_shell-1243");
    expect(
      browserDirName({ revision: "1243" }),
      "目录名里出现了 browserVersion —— 那一位不是目录名用的号",
    ).not.toContain("153");
    expect(browserDirName(null, "1243"), "读不到 browsers.json 时没用那档缺省").toBe(
      "chromium_headless_shell-1243",
    );
    expect(
      browserDirName(null),
      "两个号都读不到时给了一个**猜的**目录名 —— 那会装出一份没人会用的东西，而它看起来与成功同形",
    ).toBe("");
  });

  it("自取失败**不阻断**：它是一条尝试，不是判据（老路照走）", () => {
    /* 落点是一个**空目录**：自取这一条明确失败之后，老路必须照走（它有机会成功），
     * 而那一次成功之后复验才放行 —— 判据仍然只有「装完复验」这一条。 */
    const dir = mkdtempSync(path.join(tmpdir(), "pw-seedfail-"));
    try {
      /** @type {string[]} */
      const printed: Array<string> = [];
      /** @type {boolean} */
      let installCalled = false;
      const code = playwrightOnly({
        env: {
          PLAYWRIGHT_BROWSERS_PATH: dir,
          PLAYWRIGHT_DOWNLOAD_HOST: "https://m/x",
        },
        find: () => ({
          ok: true,
          command: "pnpm",
          prefixArgs: [],
          args: ["-v"],
          out: "12.4.1",
        }),
        /* 自取这一条**明确失败**。 */
        seed: () => ({ ok: false, out: "模拟：分片取不下来" }),
        exec: () => {
          installCalled = true;
          /* 老路也失败 —— 这一步该红，而红的原因是「复验没过」，不是「自取抛了」。 */
          return { ok: false, out: "模拟：老路也没成" };
        },
        probe: () => "超时（8000ms 内没有响应）",
        pickRoots: () => ({
          roots: ["https://m/x"],
          verdicts: [],
          probed: false,
          switched: false,
        }),
        log: (/** @type {string} */ line: string) => printed.push(line),
      });
      expect(
        installCalled,
        "自取失败之后没有交给 playwright install 的老路 —— 那等于把一条尝试当成了判据",
      ).toBe(true);
      expect(code, "自取失败时这一步应当由「装完复验」决定收场（这一跑老路也没成 ⇒ 红）").toBe(1);
      expect(printed.join("\n")).toContain("模拟：分片取不下来");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("自取成功 + 落点复验通过 ⇒ **不再交给老路**（它会顺手拉 ffmpeg，而那件取不回）", () => {
    /* 现场 `cnb-7oo-1k51r518b`：自取**成功**（119 MiB headless shell 落到落点、标记也写了），而
     * `playwright install` 照旧碰网拉 **ffmpeg**（chromium 依赖 ~2.5 MB），那一件在同一条链路 5 次
     * `timed out after 120000ms`、0 字节 ⇒ 红在一件已经装好的浏览器旁边，读起来像「浏览器没装成」。
     * 故判据：自取成功**且**落点复验通过（同一个 `browserExecutableExists()`）⇒ 直接放行；本档只要
     * headless shell，ffmpeg 只有录视频才用得上（`playwright.config.ts` 没开 `video`）。 */
    const dir = mkdtempSync(path.join(tmpdir(), "pw-seeded-"));
    try {
      const exe =
        process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
      /** @type {string[]} */
      const printed: Array<string> = [];
      /** @type {boolean} */
      let installCalled = false;
      const code = playwrightOnly({
        env: {
          PLAYWRIGHT_BROWSERS_PATH: dir,
          PLAYWRIGHT_DOWNLOAD_HOST: "https://m/x",
        },
        find: () => ({
          ok: true,
          command: "pnpm",
          prefixArgs: [],
          args: ["-v"],
          out: "12.4.1",
        }),
        /* 自取这一条**真把那件放到落点上**（那一层的判据就是「东西在不在」）。 */
        seed: () => {
          const exePath = path.join(
            dir,
            "chromium_headless_shell-1243",
            "chrome-headless-shell-win64",
            exe,
          );
          mkdirSync(path.dirname(exePath), { recursive: true });
          writeFileSync(exePath, "");
          return { ok: true, out: exePath };
        },
        exec: () => {
          installCalled = true;
          return { ok: false, out: "模拟：老路死在 ffmpeg 上" };
        },
        probe: () => "超时（8000ms 内没有响应）",
        pickRoots: () => ({
          roots: ["https://m/x"],
          verdicts: [],
          probed: false,
          switched: false,
        }),
        log: (/** @type {string} */ line: string) => printed.push(line),
      });
      expect(
        installCalled,
        "自取已经把那一件装好了，却还让 `playwright install` 去碰网 —— 它顺手要拉的 " +
          "ffmpeg 会把这一格判红（实测 cnb-7oo-1k51r518b：浏览器装好了、红在 ffmpeg 上）",
      ).toBe(false);
      expect(code, "落点上已经有那一件，这一步却报红").toBe(0);
      expect(printed.join("\n")).toContain("自取成功");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("（那次改动 反向登记）执行面搬去 GA daily.yml：入口行只在那里，`.cnb.yml` 不许再有", () => {
    /* 那次改动 起每日档构建全在 GA 侧跑，工具链自检的执行行随迁 daily.yml；CNB 只当触发入口。 */
    const daily = read(".github/workflows/daily.yml");
    expect(daily).toContain("--playwright-only");

    /* 自取是那一步**内部**多出来的一条路，不是新 stage：多一个 stage 就多一处
     * 只在平台上跑、本地一条判据都测不到它的逻辑（§13.5.3.5 记过这一格）。
     * 反向只看执行面：剥掉整行注释再判（`.cnb.yml` 历史注释里提到名字不算执行者）。 */
    const code = read(".cnb.yml")
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("#"))
      .join("\n");
    expect(code.match(/--playwright-only|ci-toolchain-browser-fetch/g) ?? []).toHaveLength(0);
  });
});
