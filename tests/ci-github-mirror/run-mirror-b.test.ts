// ci-github-mirror-push 的判据（原 `tests/ci-github-mirror-push.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：runMirror（中）：LFS 核对与回退、失败话术。
import { describe, expect, it } from "vitest";
import {
  CODE,
  gitTimeoutFor,
  LFS_FAILURE_KINDS,
  lfsLockVerifyOff,
  lfsObjectIdPushArgs,
  lfsPushArgs,
  MIRROR_REMOTE_NAME,
  parseLfsObjectIds,
  runMirror,
} from "../../scripts/ci/ci-github-mirror-push.mjs";
import {
  LFS_PUSH_MAX_ATTEMPTS,
  LFS_PUSH_RETRY_BUDGET_MS,
  PUSH_RETRY_BUDGET_MS,
  PUSH_TIMEOUT_MS,
  RETRY_BACKOFF_MS,
  RETRY_MIN_ATTEMPT_MS,
} from "../../scripts/ci/ci-mirror-retry-policy.mjs";
import { LFS_FAILURE_SHORT_ACTIONS } from "../../scripts/ci/ci-mirror-failure-report.mjs";
import { harnessPush } from "../helpers/ci-mirror-push-fixtures";

describe("runMirror（git 与 fetch 全假件）" + " · 第 2 段", () => {
  it("lfsObjectIdPushArgs：清单非空才有参数表，空清单返回 null（回退没有对象）", () => {
    expect(lfsObjectIdPushArgs(MIRROR_REMOTE_NAME, [])).toBeNull();
    const args = lfsObjectIdPushArgs(MIRROR_REMOTE_NAME, ["a".repeat(64)]);
    expect(args).toEqual([
      "-c",
      "core.hooksPath=",
      "-c",
      lfsLockVerifyOff(MIRROR_REMOTE_NAME),
      "lfs",
      "push",
      "--object-id",
      MIRROR_REMOTE_NAME,
      "a".repeat(64),
    ]);
    /* 同样不带本仓钩子（回退那一跳也走别人的仓库）；目标同样是具名 remote
     * （回退换的是「推哪些对象」，不换「往哪发」，那次改动）。 */
    expect(args?.indexOf("-c")).toBeLessThan(args?.indexOf("lfs") ?? -1);
    expect(args).not.toContain("https://");
  });

  it("parseLfsObjectIds：只认 64 位 hex 首列，去重保序", () => {
    const a = "a".repeat(64);
    const b = "b".repeat(64);
    const out = parseLfsObjectIds(
      [
        `${a} * public/fonts/x.woff2`,
        `${b} * public/fonts/y.woff2`,
        `${a} * z.woff2`,
        "not-an-oid * c.woff2",
        "",
      ].join("\n"),
    );
    expect(out).toEqual([a, b]);
    expect(parseLfsObjectIds("")).toEqual([]);
  });

  it("ref 枚举不到 ⇒ 自动回退 --object-id，回退通了就退 0 并派发（那次改动）", async () => {
    /* 现场形态：`git lfs push <url> HEAD` 回 `Error getting local refs.`；
     * 清单按 index 取得到 ⇒ 回退推成功，这一格不该判红。 */
    const oid = "c".repeat(64);
    const { io, lfsPushes, lfsLists, calls, heard } = harnessPush({
      lfsListStdout: `${oid} * public/fonts/SarasaUiSC-Regular.woff2\n`,
      lfsResults: [
        { code: 1, stderr: "exit status 1\nError getting local refs." },
        { code: 0, stdout: "Uploading LFS objects: 100% (1/1), 8.6 MB | 0 B/s, done." },
      ],
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.OK);
    /* 第一跳是原路径（HEAD），第二跳是回退（--object-id + 清单）。 */
    expect(lfsPushes).toHaveLength(2);
    expect(lfsPushes[0]?.at(-1)).toBe("HEAD");
    expect(lfsPushes[1]).toContain("--object-id");
    expect(lfsPushes[1]).toContain(oid);
    /* 清单只读一次、走的是 ls-files --long（不经 ref 解析）。 */
    expect(lfsLists).toHaveLength(1);
    expect(lfsLists[0]).toContain("--long");
    expect(calls).toHaveLength(1);
    const all = heard.join("\n");
    expect(all).toContain("回退改按对象 OID 推");
    expect(all).toContain("回退路径 --object-id");
    /* 回退通了就不是失败：不许再打失败话术，也不许出现「不派发」。 */
    expect(all).not.toContain("LFS 推送失败");
    expect(all).not.toContain("不派发");
    expect(all).not.toContain(`类别=${LFS_FAILURE_KINDS.LOCAL_REFS}`);
  });

  it("ref 枚举不到 + 回退也失败 ⇒ 退 1、不派发，话术说清「回退也没成」（那次改动）", async () => {
    const oid = "d".repeat(64);
    const { io, lfsPushes, calls, heard } = harnessPush({
      lfsListStdout: `${oid} * public/fonts/x.woff2\n`,
      lfsResults: [
        { code: 1, stderr: "exit status 1\nError getting local refs." },
        { code: 1, stderr: "exit status 1\nError getting local refs." },
      ],
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(lfsPushes).toHaveLength(2);
    expect(calls).toHaveLength(0);
    const all = heard.join("\n");
    expect(all).toContain("含 --object-id 回退");
    expect(all).toContain("不派发");
    expect(all).toContain(`类别=${LFS_FAILURE_KINDS.LOCAL_REFS}`);
  });

  it("ref 枚举不到 + 清单读不到任何 OID ⇒ 回退没有对象，按原失败交账并明说", async () => {
    const { io, lfsPushes, calls, heard } = harnessPush({
      lfsCode: 1,
      lfsListStdout: "",
      lfsStderr: "exit status 1\nError getting local refs.",
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    /* 只推了原路径那一跳：清单空 ⇒ 不发明一条空清单的调用。 */
    expect(lfsPushes).toHaveLength(1);
    expect(calls).toHaveLength(0);
    const all = heard.join("\n");
    expect(all).toContain("回退没有对象");
    expect(all).toContain("不派发");
  });

  it("非 LOCAL_REFS 形态不回退：认证 / 配额类一次就交账（--object-id 救不了它们）", async () => {
    const { io, lfsPushes, lfsLists, heard } = harnessPush({
      lfsCode: 1,
      lfsStderr: "remote: Permission to x/y.git denied\nfatal: Authentication failed",
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(lfsPushes).toHaveLength(1);
    expect(lfsLists).toHaveLength(0);
    expect(heard.join("\n")).toContain(`类别=${LFS_FAILURE_KINDS.AUTH}`);
  });

  it("LFS 重试窗口：单独一份 300s 预算，盖过一次 240s 超时并留出一次最小重试", () => {
    /* LFS 先行、wire 另领 480s 预算；两者加回读 60s 合计 840s，仍在 15m 外框内。
     * 预算必须大于单跳超时 240s + 首刀退避 + 最小尝试，否则首刀挂满超时后重试一次都发不出。 */
    expect(LFS_PUSH_RETRY_BUDGET_MS).toBe(300_000);
    expect(LFS_PUSH_RETRY_BUDGET_MS).toBeLessThan(PUSH_RETRY_BUDGET_MS);
    const waits = RETRY_BACKOFF_MS.slice(0, LFS_PUSH_MAX_ATTEMPTS - 1);
    expect(LFS_PUSH_MAX_ATTEMPTS).toBe(waits.length + 1);
    const total = waits.reduce((sum, ms) => sum + ms, 0);
    expect(total).toBeGreaterThanOrEqual(45_000);
    expect(total).toBeLessThanOrEqual(LFS_PUSH_RETRY_BUDGET_MS);
    expect(LFS_PUSH_RETRY_BUDGET_MS - total).toBeGreaterThanOrEqual(RETRY_MIN_ATTEMPT_MS);
    expect(LFS_PUSH_RETRY_BUDGET_MS).toBeGreaterThanOrEqual(
      PUSH_TIMEOUT_MS + RETRY_BACKOFF_MS[0]! + RETRY_MIN_ATTEMPT_MS,
    );
    /* 首刀不裁超时：300s 预算不许把一次「慢但正常」的 LFS 上传掐死。 */
    expect(gitTimeoutFor(lfsPushArgs(MIRROR_REMOTE_NAME))).toBe(PUSH_TIMEOUT_MS);
  });

  it("LFS egress 重试耗尽 ⇒ 小结带重试次数与最终错因，退 1", async () => {
    /* 全程 egress（`lfsCode` 让每一次都失败，才谈得上「耗尽」），不是「挂两次就通」。 */
    const { io, heard, lfsPushes, sleeps } = harnessPush({
      lfsCode: 128,
      lfsStderr: "Connection reset by peer",
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(lfsPushes).toHaveLength(LFS_PUSH_MAX_ATTEMPTS);
    expect(sleeps).toEqual(RETRY_BACKOFF_MS.slice(0, LFS_PUSH_MAX_ATTEMPTS - 1));
    const all = heard.join("\n");
    expect(all).toContain(`类别=${LFS_FAILURE_KINDS.EGRESS}`);
    expect(all).toContain(`重试 ${String(LFS_PUSH_MAX_ATTEMPTS - 1)} 次`);
    expect(all).toContain("最终错因=Connection reset by peer");
    const last = heard.at(-1) ?? "";
    expect(last).toContain(`重试=${String(LFS_PUSH_MAX_ATTEMPTS - 1)} 次`);
    expect(last).toContain(`LFS=败（类别：${LFS_FAILURE_KINDS.EGRESS}）`);
  });

  it("LFS 撞 Go net connect 超时 ⇒ 小结念 EGRESS 而不是「其他」（那次改动 现场）", async () => {
    const { io, heard } = harnessPush({
      lfsCode: 128,
      lfsStderr:
        'batch response: Post "https://oauth2:***@github.com/x/y.git/info/lfs/objects/batch": dial tcp 20.205.243.166:443: connectex: A connection attempt failed',
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    const all = heard.join("\n");
    expect(all).toContain(`类别=${LFS_FAILURE_KINDS.EGRESS}`);
    expect(all).not.toContain(`类别=${LFS_FAILURE_KINDS.OTHER}`);
    const last = heard.at(-1) ?? "";
    expect(last).toContain(`LFS=败（类别：${LFS_FAILURE_KINDS.EGRESS}）`);
    /* 下一动作指向节点侧出网，而不是「看上一行 git-lfs 原话」。 */
    expect(last).toContain("出网问题在节点侧");
  });

  it("LFS 核对失败 ⇒ 小结念核对回话，不落到「其他 / git-lfs 原话」（那次改动 现场）", async () => {
    const { io, heard } = harnessPush({
      fetchThrows: true,
      lfsJsonStdout: JSON.stringify({ files: [{ oid: "a".repeat(64), size: 1 }] }),
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    const last = heard.at(-1) ?? "";
    expect(last.startsWith("[mirror] 小结（判决）：")).toBe(true);
    expect(last).toContain("LFS=败（类别：LFS 核对没通过）");
    expect(last).not.toContain(`LFS=败（类别：${LFS_FAILURE_KINDS.OTHER}）`);
    expect(last).not.toContain(LFS_FAILURE_SHORT_ACTIONS.OTHER);
    expect(last).toContain("network down");
  });

  it("LFS 通 ⇒ 小结并排 wire / LFS / 派发，对象数从 git-lfs 的进度行读出来", async () => {
    const { io, heard } = harnessPush({
      lfsStdout: "Uploading LFS objects: 100% (3/3), 8.6 MB | 0 B/s, done.",
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.OK);
    const last = heard.at(-1) ?? "";
    expect(last.startsWith("[mirror] 小结（判决）：")).toBe(true);
    expect(last).toContain("LFS=通");
    expect(last).toContain("对象数=3/3");
    expect(last).toContain("派发=通");
  });
});
