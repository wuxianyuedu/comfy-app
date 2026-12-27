// ci-github-mirror-push 的判据（原 `tests/ci-github-mirror-push.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：推送后自证。
import { describe, expect, it } from "vitest";
import {
  CODE,
  DEFAULT_REPO,
  runGitWithRetry,
  sanitize,
} from "../../scripts/ci/ci-github-mirror-push.mjs";
import { RETRY_BACKOFF_MS, VERIFY_MAX_ATTEMPTS } from "../../scripts/ci/ci-mirror-retry-policy.mjs";
import {
  parseLfsObjects,
  verifyLfsObjects,
  verifyPushedRef,
} from "../../scripts/ci/ci-mirror-push-verify.mjs";
import { TOKEN, SHA } from "../helpers/ci-mirror-push-fixtures";

describe("推送后自证（ci-mirror-push-verify）", () => {
  const REF = "refs/heads/cnb-pr-2649";
  const OID_A = "a".repeat(64);
  const OID_B = "b".repeat(64);

  /** 回读那一跳：`runGit` 给假回话，重试器用真实现（预算 / 退避都走注入的假钟）。 */
  function verifyRef(
    results: Array<{ code: number; stderr?: string; stdout?: string }>,
    extra: { remoteCode?: number; remoteStderr?: string } = {},
  ) {
    const lines: Array<string> = [];
    let calls = 0;
    const runGit = () => {
      calls += 1;
      const head = results.shift();
      if (head) {
        return { code: head.code, stdout: head.stdout ?? "", stderr: head.stderr ?? "" };
      }
      return { code: extra.remoteCode ?? 0, stdout: "", stderr: extra.remoteStderr ?? "" };
    };
    return {
      calls: () => calls,
      lines,
      run: () =>
        verifyPushedRef({
          headSha: SHA,
          log: (line: string) => {
            lines.push(line);
          },
          now: () => 0,
          prefix: "mirror",
          ref: REF,
          runGit,
          runGitWithRetry,
          sanitize,
          sleep: () => Promise.resolve(),
          token: TOKEN,
          url: "https://x-access-token@github.com/wuxianyuedu/comfy-app.git",
        }),
    };
  }

  it("回读一致 ⇒ 0，拿远端 sha 与 HEAD 逐字比", async () => {
    const fake = verifyRef([{ code: 0, stdout: `${SHA}\t${REF}\n` }]);
    const got = await fake.run();
    expect(got).toMatchObject({ code: CODE.OK, remoteSha: SHA });
    expect(got.note).toContain("回读一致");
  });

  it("回读不符 ⇒ 1（有事实是错），remote/local 都念出来", async () => {
    const other = "b".repeat(40);
    const fake = verifyRef([{ code: 0, stdout: `${other}\t${REF}\n` }]);
    const got = await fake.run();
    expect(got.code).toBe(CODE.FAIL);
    expect(got.note).toContain(`remote=${other} local=${SHA}`);
  });

  it("远端没有这条 ref ⇒ 1，不拿别的 ref 冒充", async () => {
    const other = "c".repeat(40);
    const fake = verifyRef([{ code: 0, stdout: `${other}\t${REF}-old\n` }]);
    const got = await fake.run();
    expect(got.code).toBe(CODE.FAIL);
    expect(got.remoteSha).toBeNull();
    expect(got.note).toContain(`远端没有 ${REF}`);
  });

  it("回读本身没通 ⇒ 2（没结论，不等于通过），认证类不重试", async () => {
    const fake = verifyRef([], {
      remoteCode: 128,
      remoteStderr: "fatal: Authentication failed",
    });
    const got = await fake.run();
    expect(got.code).toBe(CODE.NO_FACT);
    expect(got.attempts).toBe(1);
    expect(got.note).toContain("回读没通");
  });

  it("回读 egress 抖动 ⇒ 按 VERIFY 次数上限重试，耗尽仍是 2", async () => {
    const down = { code: -1, stderr: "git ls-remote 超时：没拿到任何回话" };
    const fake = verifyRef(Array.from({ length: VERIFY_MAX_ATTEMPTS }, () => down));
    const got = await fake.run();
    expect(got.code).toBe(CODE.NO_FACT);
    expect(got.attempts).toBe(VERIFY_MAX_ATTEMPTS);
    expect(fake.calls()).toBe(VERIFY_MAX_ATTEMPTS);
  });

  it("parseLfsObjects：读不懂 / 缺字段都是没结论，合法清单出 {oid,size}", () => {
    expect(parseLfsObjects("not json").error).toContain("不是 JSON");
    expect(parseLfsObjects(JSON.stringify({ files: null })).error).toContain("files 数组");
    expect(
      parseLfsObjects(JSON.stringify({ files: [{ name: "x.ttf", oid: "abc", size: 1 }] })).error,
    ).toContain("缺 oid/size");
    expect(parseLfsObjects(JSON.stringify({ files: [{ oid: OID_A, size: 12 }] })).objects).toEqual([
      { oid: OID_A, size: 12 },
    ]);
  });

  /** `verifyLfsObjects` 的假件：本地清单由 `list` 给，HTTP 面由 `fetchImpl` 给。
   * 重试那一族注入假 `sleep` / `now`（一次真墙钟都不付）；不给 `maxAttempts` 就走缺省单次。 */
  function verifyLfs(
    list: { code: number; stderr?: string; stdout?: string },
    fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
    opts: {
      maxAttempts?: number;
      now?: () => number;
      sleep?: (ms: number) => Promise<void>;
    } = {},
  ) {
    const lines: Array<string> = [];
    const sleeps: Array<number> = [];
    return {
      lines,
      sleeps,
      run: () =>
        verifyLfsObjects({
          fetchImpl,
          log: (line: string) => {
            lines.push(line);
          },
          maxAttempts: opts.maxAttempts,
          now: opts.now ?? (() => 0),
          prefix: "mirror",
          repo: DEFAULT_REPO,
          runGit: () => ({ code: list.code, stdout: list.stdout ?? "", stderr: list.stderr ?? "" }),
          sleep:
            opts.sleep ??
            ((ms: number) => {
              sleeps.push(ms);
              return Promise.resolve();
            }),
          token: TOKEN,
        }),
    };
  }

  it("LFS 清单 0 条 ⇒ 0 且一次 batch 都不发", async () => {
    let calls = 0;
    const fake = verifyLfs({ code: 0, stdout: JSON.stringify({ files: [] }) }, () => {
      calls += 1;
      return Promise.resolve(new Response("{}"));
    });
    const got = await fake.run();
    expect(got).toMatchObject({ code: CODE.OK, objects: 0 });
    expect(calls).toBe(0);
  });

  it("LFS batch 每个对象都有 download ⇒ 0", async () => {
    const bodies: Array<string> = [];
    const fake = verifyLfs(
      {
        code: 0,
        stdout: JSON.stringify({
          files: [
            { oid: OID_A, size: 1 },
            { oid: OID_B, size: 2 },
          ],
        }),
      },
      (_input, init) => {
        bodies.push(typeof init?.body === "string" ? init.body : "");
        return Promise.resolve(
          new Response(
            JSON.stringify({
              objects: [
                { actions: { download: { href: "https://lfs/a" } }, oid: OID_A },
                { actions: { download: { href: "https://lfs/b" } }, oid: OID_B },
              ],
            }),
            { status: 200 },
          ),
        );
      },
    );
    const got = await fake.run();
    expect(got).toMatchObject({ code: CODE.OK, objects: 2 });
    expect(got.note).toContain("2/2 远端可下载");
    expect(JSON.parse(bodies[0] ?? "{}")).toMatchObject({
      operation: "download",
      transfers: ["basic"],
    });
  });

  it("LFS batch 有对象带 error / 没 download ⇒ 1，缺失 OID 点名", async () => {
    const fake = verifyLfs(
      {
        code: 0,
        stdout: JSON.stringify({
          files: [
            { oid: OID_A, size: 1 },
            { oid: OID_B, size: 2 },
          ],
        }),
      },
      () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              objects: [
                { actions: { download: { href: "https://lfs/a" } }, oid: OID_A },
                { error: { code: 404, message: "Object not found" }, oid: OID_B },
              ],
            }),
            { status: 200 },
          ),
        ),
    );
    const got = await fake.run();
    expect(got.code).toBe(CODE.FAIL);
    expect(got.missing).toEqual([OID_B]);
    expect(got.note).toContain("1/2 个 LFS 对象远端拿不到");
  });

  it("LFS batch 请求没跑起来 / HTTP 非 200 / 回话对不上 ⇒ 2（没结论）", async () => {
    const list = { code: 0, stdout: JSON.stringify({ files: [{ oid: OID_A, size: 1 }] }) };
    const thrown = await verifyLfs(list, () => Promise.reject(new Error("dns down"))).run();
    expect(thrown.code).toBe(CODE.NO_FACT);
    expect(thrown.note).toContain("没跑起来");

    const http500 = await verifyLfs(list, () =>
      Promise.resolve(new Response("no", { status: 500 })),
    ).run();
    expect(http500.code).toBe(CODE.NO_FACT);
    expect(http500.note).toContain("HTTP 500");

    const mismatch = await verifyLfs(list, () =>
      Promise.resolve(new Response(JSON.stringify({ objects: [] }), { status: 200 })),
    ).run();
    expect(mismatch.code).toBe(CODE.NO_FACT);
    expect(mismatch.note).toContain("对象数不一致");
  });

  it("LFS 清单读不到 ⇒ 2（没结论），不是 0", async () => {
    const fake = verifyLfs({ code: 128, stderr: "not a git repository" }, () =>
      Promise.resolve(new Response("{}")),
    );
    const got = await fake.run();
    expect(got.code).toBe(CODE.NO_FACT);
    expect(got.note).toContain("读不到本地 LFS 指针清单");
  });

  /* 现场 PR 那次改动 / 那次改动：wire 与 LFS 推送都通了，最后一次 batch 核对撞上
   * `TypeError: fetch failed`（egress 抖动）却一次就交账 ⇒ 整格 exit 2。 */
  describe("LFS 核对 batch 的网络重试（那次改动）", () => {
    const list = {
      code: 0,
      stdout: JSON.stringify({ files: [{ oid: OID_A, size: 1 }] }),
    };
    const okBatch = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            objects: [{ actions: { download: { href: "https://lfs/a" } }, oid: OID_A }],
          }),
          { status: 200 },
        ),
      );

    it("网络层第一次抛、第二次通 ⇒ 0，且只重试了一次（缺省单次档不重试是前提）", async () => {
      let calls = 0;
      const fake = verifyLfs(
        list,
        () => {
          calls += 1;
          if (calls === 1) {
            return Promise.reject(new TypeError("fetch failed"));
          }
          return okBatch();
        },
        { maxAttempts: VERIFY_MAX_ATTEMPTS },
      );
      const got = await fake.run();
      expect(got.code).toBe(CODE.OK);
      expect(got.attempts).toBe(2);
      expect(calls).toBe(2);
      expect(fake.sleeps).toEqual([RETRY_BACKOFF_MS[0]]);
      expect(fake.lines.join("\n")).toContain("网络抖动 / 远端 5xx 重试");
    });

    it("网络层一直抛 ⇒ 吃满 VERIFY 上限后仍是 2，note 念最后一次的原话", async () => {
      let calls = 0;
      const fake = verifyLfs(
        list,
        () => {
          calls += 1;
          return Promise.reject(new TypeError("fetch failed"));
        },
        { maxAttempts: VERIFY_MAX_ATTEMPTS },
      );
      const got = await fake.run();
      expect(got.code).toBe(CODE.NO_FACT);
      expect(got.attempts).toBe(VERIFY_MAX_ATTEMPTS);
      expect(calls).toBe(VERIFY_MAX_ATTEMPTS);
      expect(got.note).toContain("fetch failed");
    });

    it("远端 5xx 重试、4xx 一次交账（认证 / 权限类不重试）", async () => {
      let calls5xx = 0;
      const retry5xx = verifyLfs(
        list,
        () => {
          calls5xx += 1;
          return calls5xx === 1 ? Promise.resolve(new Response("no", { status: 503 })) : okBatch();
        },
        { maxAttempts: VERIFY_MAX_ATTEMPTS },
      );
      expect((await retry5xx.run()).code).toBe(CODE.OK);
      expect(calls5xx).toBe(2);

      let calls401 = 0;
      const noRetry401 = verifyLfs(
        list,
        () => {
          calls401 += 1;
          return Promise.resolve(new Response("no", { status: 401 }));
        },
        { maxAttempts: VERIFY_MAX_ATTEMPTS },
      );
      const got401 = await noRetry401.run();
      expect(got401.code).toBe(CODE.NO_FACT);
      expect(got401.attempts).toBe(1);
      expect(calls401).toBe(1);
      expect(got401.note).toContain("HTTP 401");
    });

    it("回话对不上 / 对象确实缺失是读到的事实，不消耗重试", async () => {
      let mismatchCalls = 0;
      const mismatch = verifyLfs(
        list,
        () => {
          mismatchCalls += 1;
          return Promise.resolve(new Response(JSON.stringify({ objects: [] }), { status: 200 }));
        },
        { maxAttempts: VERIFY_MAX_ATTEMPTS },
      );
      const gotMismatch = await mismatch.run();
      expect(gotMismatch.code).toBe(CODE.NO_FACT);
      expect(gotMismatch.attempts).toBe(1);
      expect(mismatchCalls).toBe(1);

      let missingCalls = 0;
      const missingOne = verifyLfs(
        list,
        () => {
          missingCalls += 1;
          return Promise.resolve(
            new Response(JSON.stringify({ objects: [{ oid: OID_A, error: { code: 404 } }] }), {
              status: 200,
            }),
          );
        },
        { maxAttempts: VERIFY_MAX_ATTEMPTS },
      );
      const gotMissing = await missingOne.run();
      expect(gotMissing.code).toBe(CODE.FAIL);
      expect(gotMissing.attempts).toBe(1);
      expect(missingCalls).toBe(1);
    });

    it("maxAttempts=1（--once 托管机实验档）⇒ 网络失败恰好一发，不重试", async () => {
      let calls = 0;
      const fake = verifyLfs(
        list,
        () => {
          calls += 1;
          return Promise.reject(new TypeError("fetch failed"));
        },
        { maxAttempts: 1 },
      );
      const got = await fake.run();
      expect(got.code).toBe(CODE.NO_FACT);
      expect(got.attempts).toBe(1);
      expect(calls).toBe(1);
      expect(fake.sleeps).toHaveLength(0);
    });

    it("不给 maxAttempts（现存的直接调用）⇒ 缺省单次，逐字保持原行为", async () => {
      let calls = 0;
      const fake = verifyLfs(list, () => {
        calls += 1;
        return Promise.reject(new Error("dns down"));
      });
      const got = await fake.run();
      expect(got.code).toBe(CODE.NO_FACT);
      expect(got.attempts).toBe(1);
      expect(calls).toBe(1);
      expect(got.note).toContain("没跑起来");
    });
  });
});
