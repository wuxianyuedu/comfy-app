// ci-github-mirror-push 的判据（原 `tests/ci-github-mirror-push.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：runMirror（上）：推成 / LFS 先行 / 派发 payload。
import { describe, expect, it } from "vitest";
import {
  CODE,
  DEFAULT_REPO,
  buildPushUrl,
  exitCodeFor,
  LFS_FAILURE_KINDS,
  MIRROR_REMOTE_NAME,
  runMirror,
} from "../../scripts/ci/ci-github-mirror-push.mjs";
import { RETRY_BACKOFF_MS } from "../../scripts/ci/ci-mirror-retry-policy.mjs";
import { pullTitleArgs } from "../../scripts/ci/ci-mirror-payload.mjs";
import {
  TOKEN,
  SHA,
  dispatchedState,
  readDispatchBody,
  harnessPush,
} from "../helpers/ci-mirror-push-fixtures";

const HASH = "#";

describe("runMirror（git 与 fetch 全假件）" + " · 第 1 段", () => {
  it("推成 + 204 ⇒ 退 0；push 用 --force 打到专属 ref；payload 与请求一致", async () => {
    const { io, pushes, lfsPushes, remoteConfigCalls, calls, heard, written } = harnessPush();
    const code = await runMirror(io);
    expect(code).toBe(CODE.OK);
    /* 派发成功 ⇒ 给回读格留 `dispatched: true`（那次改动：它据此知道「值得等」）。 */
    expect(dispatchedState(written)).toMatchObject({ dispatched: true });
    expect(pushes[0]?.[0]).toBe("-c");
    expect(pushes[0]?.[1]).toBe("core.hooksPath=");
    expect(pushes[0]).toContain("--force");
    expect(pushes[0]).toContain(`HEAD:refs/heads/cnb-pr-2649`);
    expect(pushes[0]).toContain(buildPushUrl(DEFAULT_REPO, TOKEN));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`https://api.github.com/repos/${DEFAULT_REPO}/dispatches`);
    const body = readDispatchBody(calls[0]?.bodyText ?? "");
    expect(body.event_type).toBe("cnb-pr-sync");
    expect(body.client_payload?.head_sha).toBe(SHA);
    /* 树指纹随 payload 走（那次改动）：假 git 对 rev-parse HEAD^{tree} 也回 SHA。 */
    expect(body.client_payload?.merge_tree).toBe(SHA);
    /* 派发前打印配方：base / head / merge_tree 三元组进日志（GA 侧配方格同词表对账）。 */
    expect(heard.some((l) => l.includes("计划：") && l.includes(`tree ${SHA.slice(0, 8)}`))).toBe(
      true,
    );
    expect(heard.some((l) => l.includes("已推") && l.includes("已派发"))).toBe(true);
    /* 第二跳 LFS：同一条认证路径、不带 --all（增量由 git-lfs 自己对账，文件头第 9 条）；
     * 目标只能是具名 remote —— 裸 URL 派生不出 remote 名，git-lfs 会发不出 batch 请求
     * （那次改动 的现场：`missing protocol: ""` + 锁 API 那句）。URL 现在落在
     * `remote add` 那一跳上，凭据路径没变。 */
    expect(lfsPushes).toHaveLength(1);
    expect(lfsPushes[0]?.slice(0, 2)).toEqual(["-c", "core.hooksPath="]);
    expect(lfsPushes[0]).toContain("lfs");
    expect(lfsPushes[0]).toContain(MIRROR_REMOTE_NAME);
    expect(lfsPushes[0]?.join(" ")).not.toContain("https://");
    expect(lfsPushes[0]).not.toContain("--all");
    const addedRemote = remoteConfigCalls.find((a) => a[1] === "add");
    expect(addedRemote).toEqual([
      "remote",
      "add",
      MIRROR_REMOTE_NAME,
      buildPushUrl(DEFAULT_REPO, TOKEN),
    ]);
    /* 收尾必拆：带凭据的 remote 配置不许留给同一工作区的下一段。 */
    expect(remoteConfigCalls.at(-1)).toEqual(["remote", "remove", MIRROR_REMOTE_NAME]);
    expect(heard.some((l) => l.includes("LFS 推送：通"))).toBe(true);
  });

  it("写动作顺序：LFS 对象先于 refs 推送（GH008 会把引用缺失 LFS 对象的那一推拒掉）", async () => {
    const { io, writeOrder, heard } = harnessPush();
    const code = await runMirror(io);
    expect(code).toBe(CODE.OK);
    expect(writeOrder).toEqual(["lfs", "push"]);
    /* 读数的可读性：计划行与两跳各自念出先后，读的人不必猜。 */
    const all = heard.join("\n");
    expect(all).toContain("LFS 增量推送 → 推 refs");
    expect(all).toContain("LFS 对象回读：");
    expect(all).toContain("推送后回读：");
  });

  it("LFS 先行那一跳失败 ⇒ refs 一拍都不发（推了也只会在 pre-receive 被拒）", async () => {
    const { io, pushes, lfsPushes, calls, heard } = harnessPush({
      lfsCode: 1,
      lfsStderr: "batch request: exit status 1",
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(lfsPushes.length).toBeGreaterThan(0);
    expect(pushes).toHaveLength(0);
    expect(calls).toHaveLength(0);
    const all = heard.join("\n");
    expect(all).toContain("不推 refs、不派发");
    expect(all).toContain("没跑（LFS 先行，还没到这一跳）");
  });

  it("LFS 对象核对没通过 ⇒ 同样拦住 refs 与派发（对象没到齐照样被 GH008 拒）", async () => {
    const { io, pushes, calls, heard, written } = harnessPush({
      fetchThrows: true,
      lfsJsonStdout: JSON.stringify({ files: [{ oid: "a".repeat(64), size: 1 }] }),
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.NO_FACT);
    expect(pushes).toHaveLength(0);
    /* 核对那一跳发过 batch 请求（失败），但一次 dispatches 都没有。 */
    expect(calls.filter((c) => c.url.includes("/dispatches"))).toHaveLength(0);
    expect(heard.join("\n")).toContain("LFS=败（类别：LFS 核对没通过）");
    expect(dispatchedState(written)).toMatchObject({ dispatched: false });
    expect(dispatchedState(written).reason).toContain("refs 没推");
  });

  it("派发 payload 带上 PR 标题；run 标题读数同口径（PR #号 · 标题 · sha）", async () => {
    const { io, calls, heard, titleCalls } = harnessPush({
      cnbJson: () => ({ json: { data: { title: "fix(ci): run 标题带上 PR 标题" } } }),
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.OK);
    /* 只读一次、参数与 ship 那一族同形（-v 才带 data.title）。 */
    expect(titleCalls).toHaveLength(1);
    expect(titleCalls[0]).toEqual(pullTitleArgs("root/comfy-app", "2649"));
    const body = readDispatchBody(calls[0]?.bodyText ?? "");
    expect(body.client_payload?.pr_title).toBe("fix(ci): run 标题带上 PR 标题");
    /* 派发前的自证行与 workflow 的 run-name 同口径（sha 在末尾、不截断）。 */
    expect(heard.join("\n")).toContain(
      `[mirror] GitHub run 标题：PR ${HASH}2649 · fix(ci): run 标题带上 PR 标题 · ${SHA}`,
    );
  });

  it("PR 标题读不到 ⇒ payload 留空、run 标题回落老格式，派发照旧、退 0（不判红）", async () => {
    const { io, calls, heard } = harnessPush();
    const code = await runMirror(io);
    expect(code).toBe(CODE.OK);
    const body = readDispatchBody(calls[0]?.bodyText ?? "");
    expect(body.client_payload?.pr_title).toBe("");
    /* 没有标题时不能出现 `PR 那次改动 ·  · sha` 的双空格。 */
    expect(heard.join("\n")).toContain(`[mirror] GitHub run 标题：PR ${HASH}2649 · ${SHA}`);
    expect(heard.join("\n")).toContain("回读没跑起来");
  });

  it("dry-run：一次 PR 标题回读都不发（那一档不读平台），标题展示回落格式", async () => {
    const { io, titleCalls, heard } = harnessPush();
    const code = await runMirror({ ...io, dryRun: true });
    expect(code).toBe(CODE.OK);
    expect(titleCalls).toHaveLength(0);
    expect(heard.join("\n")).toContain(`[mirror] GitHub run 标题：PR ${HASH}2649 · ${SHA}`);
  });

  /* 现场 PR 那次改动 / 那次改动 的端到端复位：wire 与 LFS 推送都通，LFS batch 核对
   * 第一次撞上 `TypeError: fetch failed`（egress 抖动）。修好之前这一跳单次即交账 ⇒
   * 整格 exit 2、派发不发生；修好之后重试一次就通，整格退 0 且派发照发。 */
  it("LFS 核对 fetch 抖动一次 ⇒ 重试后通、整格退 0 且派发（那次改动 现场复位）", async () => {
    const { io, calls, heard, written, sleeps } = harnessPush({
      batchThrowsOnce: true,
      lfsJsonStdout: JSON.stringify({ files: [{ oid: "a".repeat(64), size: 1 }] }),
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.OK);
    /* batch 发了两次、dispatch 发了一次 ⇒ 核对这一跳确实挺过了那一次抖动。 */
    const batch = calls.filter((c) => c.url.includes("objects/batch"));
    const dispatch = calls.filter((c) => c.url.includes("/dispatches"));
    expect(batch).toHaveLength(2);
    expect(dispatch).toHaveLength(1);
    expect(dispatchedState(written)).toMatchObject({ dispatched: true });
    expect(heard.join("\n")).toContain("网络抖动 / 远端 5xx 重试");
    expect(sleeps).toEqual([RETRY_BACKOFF_MS[0]]);
  });

  it("LFS 推送失败 ⇒ 退 1，一跳都不派发（派出去只会让 GitHub 侧拿指针文件跑假红）", async () => {
    const { io, pushes, lfsPushes, calls, heard, written } = harnessPush({
      lfsCode: 1,
      lfsStderr: `batch request: exit status 1 (token ${TOKEN})`,
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    /* 派发没发生这件事要留给回读格（那次改动）：它据此一秒不轮询，而不是空转 45m。 */
    expect(dispatchedState(written)).toMatchObject({ dispatched: false });
    /* LFS 是**先行**那一跳：它挂了 ⇒ refs 一拍都不发（推了也只会在 GitHub 的 pre-receive
     * 被 GH008 拒掉），派发更不许发。 */
    expect(pushes).toHaveLength(0);
    expect(lfsPushes).toHaveLength(1);
    expect(calls).toHaveLength(0);
    const all = heard.join("\n");
    expect(all).toContain("LFS 推送失败");
    expect(all).toContain("不派发");
    /* 硬规则 17 在第二跳同样成立：git-lfs 的回话先过脱敏再回显。 */
    expect(all).not.toContain(TOKEN);
  });

  it("推送失败（认证 / egress）⇒ 退 2，同样留 `dispatched: false`（回读格据此提前收工）", async () => {
    /* 推送失败那一跳：refs 都没到镜像仓，GitHub 侧不可能有 run。自 那次改动 起推送前不再
     * 探活，推送本身的失败一律按「前提没落地」交账（2，不是判出的实例红 1）。 */
    const pushFail = harnessPush({
      pushCode: 128,
      pushStderr: "fatal: schannel: server closed abruptly",
    });
    expect(await runMirror(pushFail.io)).toBe(CODE.NO_FACT);
    expect(dispatchedState(pushFail.written)).toMatchObject({ dispatched: false });
    expect(dispatchedState(pushFail.written).reason).toContain("refs 推送没通");

    /* 一次都没推送出去（首刀 egress）同样是「没跑起来」那一档。 */
    const egressFail = harnessPush({
      pushCode: 128,
      pushStderr: "fatal: unable to access: Could not resolve host",
      pushResults: [{ code: 128, stderr: "fatal: unable to access: Could not resolve host" }],
    });
    expect(await runMirror(egressFail.io)).toBe(CODE.NO_FACT);
    expect(dispatchedState(egressFail.written)).toMatchObject({ dispatched: false });
    expect(dispatchedState(egressFail.written).reason).toContain("refs 推送没通");

    /* 前提没配齐那一跳（令牌缺席）：一条都没发。 */
    const noToken = harnessPush({ env: { CNB_PULL_REQUEST_IID: "2649" } });
    expect(await runMirror(noToken.io)).toBe(CODE.NO_FACT);
    expect(dispatchedState(noToken.written)).toMatchObject({ dispatched: false });
  });

  it("LFS 推送撞上「没装 git-lfs」⇒ 话术指去装 git-lfs，不是网络问题", async () => {
    const { io, calls, heard } = harnessPush({
      lfsCode: 1,
      lfsStderr: "git: 'lfs' is not a git command. See 'git --help'.",
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(calls).toHaveLength(0);
    expect(heard.join("\n")).toContain("装 git-lfs");
  });

  it("LFS 推送撞上「端点没开」（404 族）⇒ 话术指去 Settings，不静默降级", async () => {
    const { io, calls, heard } = harnessPush({
      lfsCode: 1,
      lfsStderr: "batch request: Repository or object not found: exit status 404",
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    expect(calls).toHaveLength(0);
    expect(heard.join("\n")).toContain("Settings");
  });

  it("LFS 失败全形（实测 `Error getting local refs.`）⇒ 类别单列，原文与小结都在，结尾是判词", async () => {
    const { io, heard } = harnessPush({
      lfsCode: 1,
      lfsStderr: "exit status 1\nError getting local refs.",
    });
    const code = await runMirror(io);
    expect(code).toBe(CODE.FAIL);
    const all = heard.join("\n");
    expect(all).toContain(`类别=${LFS_FAILURE_KINDS.LOCAL_REFS}`);
    expect(all).toContain("原文：Error getting local refs.");
    expect(all).toContain("最终错因=Error getting local refs.");
    /* 判读成本（用户第 5 条）：最关键的一行在结尾 —— CNB UI 只显示最后 N 行。 */
    const last = heard.at(-1) ?? "";
    expect(last).toContain("小结（判决）");
    expect(last).toContain(`LFS=败（类别：${LFS_FAILURE_KINDS.LOCAL_REFS}）`);
    expect(last).toContain("下一步=");
    expect(last).toContain("--object-id");
  });

  it("读数档：退码折成 0，但失败类别与下一动作照旧打印，标注在同一行（那次改动 第 2 条）", async () => {
    const { io, heard } = harnessPush({ lfsCode: 1, lfsStderr: "Error getting local refs." });
    const code = await runMirror({ ...io, readout: true });
    /* 内部三态原值不变（FAIL），对外那一位被 `--readout` 折成 0。 */
    expect(code).toBe(CODE.FAIL);
    expect(exitCodeFor(code, true)).toBe(0);
    const all = heard.join("\n");
    expect(all).toContain("读数档：不影响流水线结论");
    expect(all).toContain(`类别=${LFS_FAILURE_KINDS.LOCAL_REFS}`);
    expect(all).toContain("不派发");
    const last = heard.at(-1) ?? "";
    expect(last).toContain("读数档：不影响流水线结论");
    expect(last).toContain(`LFS=败（类别：${LFS_FAILURE_KINDS.LOCAL_REFS}）`);
  });

  /* ── 那次改动：ref 枚举不到时按对象 OID 回退（话术里那条出口要有实现） ────── */
});
