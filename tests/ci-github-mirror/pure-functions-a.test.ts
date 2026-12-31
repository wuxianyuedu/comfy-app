// ci-github-mirror-push 的判据（原 `tests/ci-github-mirror-push.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：纯函数（上）：派发状态写入、ref 命名、令牌脱敏、LFS 推送参数。
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_REPO,
  buildPushUrl,
  classifyLfsPushFailure,
  explainLfsPushFailure,
  explainRemoteProbeFailure,
  gitSubcommand,
  gitTimeoutFor,
  LFS_FAILURE_KINDS,
  lfsLockVerifyOff,
  lfsPushArgs,
  MIRROR_REMOTE_NAME,
  mirrorRefFor,
  parseLfsObjectCount,
  pushArgs,
  pushLfsObjects,
  renderMirrorSummary,
  sanitize,
} from "../../scripts/ci/ci-github-mirror-push.mjs";
import { PUSH_TIMEOUT_MS } from "../../scripts/ci/ci-mirror-retry-policy.mjs";
import { parseRemoteRefSha } from "../../scripts/ci/ci-mirror-push-verify.mjs";
import {
  describeLfsCheckFailure,
  LFS_FAILURE_SHORT_ACTIONS,
  writeDispatchState,
} from "../../scripts/ci/ci-mirror-failure-report.mjs";
import { TOKEN, SHA, REMOTE_REF, remoteRefLine } from "../helpers/ci-mirror-push-fixtures";

const HASH = "#";

describe("纯函数" + " · 第 1 段", () => {
  it("writeDispatchState：建目录与写文件都走注入面，假根不碰真文件系统", () => {
    /* 回归 GA 的 ubuntu 假绿：真 mkdirSync("/repo/.comfy-ci") 抛 EACCES 被吞后，
     * 写入假件连试都没试，回读格拿到的派发形状成了空对象。两跳都注入，且路径
     * 用宿主 join 判（这条用例本身不许再写死路径分隔符）。 */
    const dirs: Array<string> = [];
    const written: Array<{ data: string; file: string }> = [];
    writeDispatchState(
      (file, data) => written.push({ file, data }),
      "/repo",
      { dispatched: true, reason: "已派发" },
      (dir) => dirs.push(dir),
    );
    expect(dirs).toEqual([path.join("/repo", ".comfy-ci")]);
    expect(written).toHaveLength(1);
    expect(written[0]?.file).toBe(path.join("/repo", ".comfy-ci", "mirror-dispatch.json"));
    expect(JSON.parse(written[0]?.data ?? "{}")).toMatchObject({
      dispatched: true,
      reason: "已派发",
    });
  });

  it("writeDispatchState：建目录抛错不外抛，落盘是增益不是判据", () => {
    expect(() => {
      writeDispatchState(
        () => {
          throw new Error("目录没建成时不该走到写入");
        },
        "/repo",
        { dispatched: false, reason: "探活没通" },
        () => {
          throw new Error("EACCES");
        },
      );
    }).not.toThrow();
  });

  it("mirrorRefFor：按请求 ID 收口成专属 ref 名", () => {
    expect(mirrorRefFor("2649")).toBe("cnb-pr-2649");
  });

  it("sanitize：URL 形态与裸值形态的令牌都换掉", () => {
    const line = `fatal: could not read Username for 'https://x-access-token:${TOKEN}@github.com': terminal prompts disabled`;
    expect(sanitize(line, TOKEN)).not.toContain(TOKEN);
    expect(sanitize(`token=${TOKEN} end`, TOKEN)).toBe("token=*** end");
    expect(sanitize("没有令牌的行", TOKEN)).toBe("没有令牌的行");
  });

  it("buildPushUrl：令牌只进 URL 这一处（oauth2 形态，PAT 的 Basic 凭据口）", () => {
    expect(buildPushUrl(DEFAULT_REPO, TOKEN)).toBe(
      `https://oauth2:${TOKEN}@github.com/${DEFAULT_REPO}.git`,
    );
    // fine-grained PAT 有「必须真实用户名」的实测反馈 ⇒ 用户名可覆盖（那次改动）。
    expect(buildPushUrl(DEFAULT_REPO, TOKEN, "f-win")).toBe(
      `https://f-win:${TOKEN}@github.com/${DEFAULT_REPO}.git`,
    );
  });

  it("pushArgs：这一次推送不经过本仓的 pre-push（-c core.hooksPath=）", () => {
    /* 平台侧检出是一棵工作区，`.githooks/pre-push` 会跟着每一次 `git push` 跑 ——
     * 而它判的是「这条分支要不要合进本仓 master」，对镜像仓库这一推没有对象（文件头第 6 条）。 */
    const args = pushArgs("https://example.invalid/x.git", "refs/heads/cnb-pr-1");
    expect(args.slice(0, 2)).toEqual(["-c", "core.hooksPath="]);
    expect(args[2]).toBe("push");
    expect(args).toContain("HEAD:refs/heads/cnb-pr-1");
    /* `-c` 必须排在子命令**之前**，否则它会被 git 当参数吞掉、钩子照跑。 */
    expect(args.indexOf("-c")).toBeLessThan(args.indexOf("push"));
  });

  it("lfsPushArgs：目标是具名 remote（不是裸 URL）、不带本仓钩子、不带 --all", () => {
    /* 文件头第 9 条：`git lfs push <remote> HEAD` 只推「HEAD 可达且远端还没有」的对象 ——
     * `--all` 会把存量历史全部重推计一次带宽，免费档 1 GiB/月 经不起这个。
     * 第 11 条（那次改动）：目标必须是**具名 remote** —— 裸 URL 派生不出 remote 名，
     * git-lfs 因此发不出 batch 请求（现场：`missing protocol: ""` + 锁 API 那句）。 */
    const args = lfsPushArgs(MIRROR_REMOTE_NAME);
    expect(args.indexOf("-c")).toBeLessThan(args.indexOf("lfs"));
    expect(args).toEqual([
      "-c",
      "core.hooksPath=",
      "-c",
      lfsLockVerifyOff(MIRROR_REMOTE_NAME),
      "lfs",
      "push",
      MIRROR_REMOTE_NAME,
      "HEAD",
    ]);
    expect(args).not.toContain("--all");
    /* 目标那一格不许是 URL：那一形正是 那次改动 的现场（`missing protocol: ""`）。 */
    expect(args).not.toContain("https://");
    /* 超时档位：lfs 与内容推送同量级（对象可以有几 MB），必须吃 PUSH_TIMEOUT_MS 而不是不限时。 */
    expect(gitSubcommand(args)).toBe("lfs");
    expect(gitTimeoutFor(args)).toBe(PUSH_TIMEOUT_MS);
  });

  it("lfsLockVerifyOff：键按 remote 名收口，不是全局的 lfs.locksverify", () => {
    /* git-lfs 3.x 的键形态是 `lfs.<remote>.locksverify`。同一个键它也接受不带 remote 段的
     * `lfs.locksverify`，但那是**全局**语义 —— 与「只影响这一次调用」的纪律对不上。 */
    expect(lfsLockVerifyOff("comfy-mirror")).toBe("lfs.comfy-mirror.locksverify=false");
    expect(lfsLockVerifyOff("comfy-mirror")).not.toBe("lfs.locksverify=false");
  });

  /* ── 那次改动：LFS 那一跳的目标只能是具名 remote ─────────────────────────── */

  it("pushLfsObjects：先挂 remote、按名字推、收尾拆掉（三条 git 调用都在）", async () => {
    const calls: Array<Array<string>> = [];
    const out = await pushLfsObjects({
      log: () => undefined,
      prefix: "mirror",
      remote: MIRROR_REMOTE_NAME,
      runGit: (args: Array<string>) => {
        calls.push(args);
        return { code: 0, stderr: "", stdout: "" };
      },
      runGitWithRetry: (args: Array<string>) => {
        calls.push(args);
        return Promise.resolve({ attempts: 1, code: 0, stderr: "", stdout: "" });
      },
      sanitize: (text: string) => text,
      sleep: () => Promise.resolve(),
      token: "tok",
      url: "https://oauth2:tok@example.invalid/x.git",
    });
    expect(out.code).toBe(0);
    /* 挂：先拆后挂（上一跑的残留），URL 带凭据但只进 remote 配置、不进日志。 */
    expect(calls[0]).toEqual(["remote", "remove", MIRROR_REMOTE_NAME]);
    expect(calls[1]).toEqual([
      "remote",
      "add",
      MIRROR_REMOTE_NAME,
      "https://oauth2:tok@example.invalid/x.git",
    ]);
    /* 推：目标是 remote 名，不是 URL。 */
    expect(calls[2]).toContain(MIRROR_REMOTE_NAME);
    expect(calls[2]?.join(" ")).not.toContain("https://");
    /* 拆：成功也要拆 —— 别把带凭据的 remote 配置留给同一工作区的下一段。 */
    expect(calls.at(-1)).toEqual(["remote", "remove", MIRROR_REMOTE_NAME]);
  });

  it("pushLfsObjects：推失败也照样拆 remote（收尾不受退码影响）", async () => {
    const calls: Array<Array<string>> = [];
    const out = await pushLfsObjects({
      log: () => undefined,
      prefix: "mirror",
      remote: MIRROR_REMOTE_NAME,
      runGit: (args: Array<string>) => {
        calls.push(args);
        return { code: 0, stderr: "", stdout: "" };
      },
      runGitWithRetry: (args: Array<string>) => {
        calls.push(args);
        return Promise.resolve({ attempts: 1, code: 128, stderr: "Connection reset", stdout: "" });
      },
      sanitize: (text: string) => text,
      sleep: () => Promise.resolve(),
      token: "tok",
      url: "https://oauth2:tok@example.invalid/x.git",
    });
    expect(out.code).not.toBe(0);
    expect(calls.at(-1)).toEqual(["remote", "remove", MIRROR_REMOTE_NAME]);
  });

  it("pushLfsObjects：remote 挂不上 ⇒ 交账并给这一形专属的下一动作（不回退裸 URL）", async () => {
    const calls: Array<Array<string>> = [];
    const heard: Array<string> = [];
    const out = await pushLfsObjects({
      log: (line: string) => heard.push(line),
      prefix: "mirror",
      remote: MIRROR_REMOTE_NAME,
      runGit: (args: Array<string>) => {
        calls.push(args);
        return args[0] === "remote" && args[1] === "add"
          ? { code: 128, stderr: "fatal: could not create work tree dir", stdout: "" }
          : { code: 0, stderr: "", stdout: "" };
      },
      runGitWithRetry: () => {
        throw new Error(`不该走到推送：remote 都没挂上，裸 URL 那一形正是 ${HASH}5534 的现场`);
      },
      sanitize: (text: string) => text,
      sleep: () => Promise.resolve(),
      token: "tok",
      url: "https://oauth2:tok@example.invalid/x.git",
    });
    expect(out.code).not.toBe(0);
    expect(out.failure?.kind).toBe("REMOTE_ATTACH");
    expect(out.failure?.next).toContain("git remote add");
    /* 一次推送都没发起 —— 不许静默回退到裸 URL（那正是这次的根因形态）。 */
    expect(calls.filter((c) => c.includes("push"))).toHaveLength(0);
    expect(heard.join("\n")).toContain("git remote add");
  });

  it("explainLfsPushFailure：四族失败各有明确话术，不静默降级", () => {
    /* 未安装 git-lfs ⇒ 下一动作是装它，不许被读成网络问题。 */
    expect(explainLfsPushFailure("git: 'lfs' is not a git command. See 'git --help'.")).toContain(
      "装 git-lfs",
    );
    /* 配额撞墙 ⇒ 指去 Billing，不指代码（免费档 1 GiB 存储 + 1 GiB/月带宽）。 */
    expect(
      explainLfsPushFailure("batch response: This repository is over its data quota."),
    ).toContain("Billing");
    /* 端点没开 / 令牌够不到 ⇒ 指去 Settings 开 Git LFS。 */
    expect(
      explainLfsPushFailure("batch request: Repository or object not found: exit status 404"),
    ).toContain("Settings");
    /* 不认得的形态 ⇒ 不编理由，叫人看 git-lfs 原话。 */
    expect(explainLfsPushFailure("lock verify failed")).toContain("原话");
  });

  it("classifyLfsPushFailure：六类 + 本地 ref 一档各有 label 与下一动作（那次改动）", () => {
    /* 这一形是用户截图里的**实测现场**（CNB build `cnb-c92-1k6gk1ry00`）：旧话术把它归进
     * 「其他」，人判不出该动哪一层。现在它单独成类，下一动作指向检出形态而不是网络。 */
    const localRefs = classifyLfsPushFailure("exit status 1\nError getting local refs.");
    expect(localRefs.kind).toBe("LOCAL_REFS");
    expect(localRefs.label).toBe(LFS_FAILURE_KINDS.LOCAL_REFS);
    expect(localRefs.next).toContain("检出形态");
    expect(localRefs.next).toContain("--object-id");
    /* 每一类都带**原文那一行**（脱敏后，最后一条非空行）。 */
    expect(localRefs.evidence).toBe("Error getting local refs.");

    const missing = classifyLfsPushFailure("git: 'lfs' is not a git command. See 'git --help'.");
    expect(missing.kind).toBe("LFS_MISSING");
    expect(missing.label).toBe(LFS_FAILURE_KINDS.LFS_MISSING);
    expect(missing.next).toContain("装 git-lfs");

    const auth = classifyLfsPushFailure(
      "fatal: Authentication failed for 'https://github.com/x/y.git/'",
    );
    expect(auth.kind).toBe("AUTH");
    expect(auth.label).toBe(LFS_FAILURE_KINDS.AUTH);
    expect(auth.next).toContain("GITHUB_MIRROR_TOKEN");

    const quota = classifyLfsPushFailure("batch response: This repository is over its data quota.");
    expect(quota.kind).toBe("QUOTA");
    expect(quota.label).toBe(LFS_FAILURE_KINDS.QUOTA);
    expect(quota.next).toContain("Billing");

    const disabled = classifyLfsPushFailure(
      "batch request: Repository or object not found: exit status 404",
    );
    expect(disabled.kind).toBe("LFS_DISABLED");
    expect(disabled.label).toBe(LFS_FAILURE_KINDS.LFS_DISABLED);
    expect(disabled.next).toContain("Settings");

    const egress = classifyLfsPushFailure(
      "fatal: unable to access 'https://github.com/x/y.git/': Failed to connect to github.com port 443 after 21114 ms",
    );
    expect(egress.kind).toBe("EGRESS");
    expect(egress.label).toBe(LFS_FAILURE_KINDS.EGRESS);
    expect(egress.next).toContain("节点侧");

    const other = classifyLfsPushFailure("lock verify failed");
    expect(other.kind).toBe("OTHER");
    expect(other.label).toBe(LFS_FAILURE_KINDS.OTHER);
    expect(other.next).toContain("原话");
    /* 空回话也不许判成 egress（它会让「没拿到任何回话」被读成网络抖动）。 */
    expect(classifyLfsPushFailure("").kind).toBe("OTHER");
  });

  it("describeLfsCheckFailure：核对跳的读数不带 git-lfs 原话（那次改动）", () => {
    const failure = describeLfsCheckFailure("LFS 核对请求没跑起来（网络层）：fetch failed");
    expect(failure.label).toBe("LFS 核对没通过");
    expect(failure.short).toContain("fetch failed");
    expect(failure.short).not.toContain("git-lfs");
    expect(failure.short).not.toBe(LFS_FAILURE_SHORT_ACTIONS.OTHER);
    expect(failure.next).toContain("batch API");
  });

  it("parseLfsObjectCount：读得到就给 n/m，读不到给 null（不编数字）", () => {
    expect(parseLfsObjectCount("Uploading LFS objects: 100% (3/3), 8.6 MB | 0 B/s, done.")).toBe(
      "3/3",
    );
    expect(parseLfsObjectCount("exit status 1\nError getting local refs.")).toBeNull();
    expect(parseLfsObjectCount("LFS objects already present")).toBeNull();
  });

  it("renderMirrorSummary：三件结论并排；读数档标注写在**同一行**里", () => {
    const line = renderMirrorSummary({
      dispatch: null,
      elapsedMs: 1200,
      failure: classifyLfsPushFailure("Error getting local refs."),
      lfs: false,
      objects: null,
      prefix: "mirror",
      readout: false,
      retries: 1,
      wire: "通（refs/heads/cnb-pr-2649 @ 26a3c3ed）",
    });
    expect(line.startsWith("[mirror] 小结（判决）：")).toBe(true);
    expect(line).toContain("wire=通（refs/heads/cnb-pr-2649 @ 26a3c3ed）");
    expect(line).toContain(`LFS=败（类别：${LFS_FAILURE_KINDS.LOCAL_REFS}）`);
    expect(line).toContain("对象数=未读到");
    expect(line).toContain("耗时=1.2s");
    expect(line).toContain("重试=1 次");
    expect(line).toContain("下一步=");
    /* 读数档：**折的是退码**，类别与下一动作照旧在，标注也在同一行。 */
    const readout = renderMirrorSummary({
      elapsedMs: 800,
      failure: classifyLfsPushFailure("remote: Permission denied"),
      lfs: false,
      prefix: "mirror",
      readout: true,
      wire: "通（refs/heads/cnb-pr-2649 @ 26a3c3ed）",
    });
    expect(readout).toContain("读数档：不影响流水线结论");
    expect(readout).toContain(`LFS=败（类别：${LFS_FAILURE_KINDS.AUTH}）`);
    const inconclusive = renderMirrorSummary({
      elapsedMs: 60_000,
      inconclusive: true,
      lfs: true,
      objects: "2/2",
      prefix: "mirror",
      wire: "回读没通（没结论，可重试）",
    });
    expect(inconclusive.startsWith("[mirror] 小结（没结论（可重试；不是判据红））：")).toBe(true);
    /* 通那一档不给「下一步」编动作。 */
    const ok = renderMirrorSummary({
      elapsedMs: 300,
      lfs: true,
      objects: "2/2",
      prefix: "mirror-master",
      wire: "通（refs/heads/master @ 26a3c3ed）",
    });
    expect(ok).toContain("LFS=通");
    expect(ok).toContain("对象数=2/2");
    expect(ok).toContain("下一步=无需");
    expect(ok.startsWith("[mirror-master]")).toBe(true);
  });

  it("parseRemoteRefSha：只认逐字相同的 ref；零行 / 别的 ref 都不算回读到", () => {
    /* 旧探活那一形（空仓库 ⇒ 零行）的等价覆盖：现在它落在「推完之后回读」这一跳上 ——
     * 远端没有目标 ref 时，回读必须回 null，而不是拿任意一行当代理。 */
    expect(parseRemoteRefSha(`${REMOTE_REF}\n`, "refs/heads/main")).toBe(SHA);
    expect(parseRemoteRefSha("", "refs/heads/main")).toBeNull();
    expect(parseRemoteRefSha("\n  \n", "refs/heads/main")).toBeNull();
    expect(
      parseRemoteRefSha(`${remoteRefLine("refs/heads/master-old")}\n`, "refs/heads/master"),
    ).toBeNull();
  });

  it("explainRemoteProbeFailure：仓库没建 / 里外不是同一种下一动作", () => {
    expect(
      explainRemoteProbeFailure("remote: Repository not found.\nfatal: Authentication failed"),
    ).toContain("先去建仓库");
    expect(explainRemoteProbeFailure("fatal: could not read Username")).toContain("ls-remote");
  });

  it("explainRemoteProbeFailure：egress 那一形不许被念成令牌问题（那次改动）", () => {
    /* 实测原话（build `cnb-61a-1k6d4na5o` 的 `stage-endStages-2`）。补这一支之前它落到默认
     * 那句上，把人的下一动作指到令牌去 —— 而令牌是好的，坏的是节点到 443 的出网。 */
    const egress = explainRemoteProbeFailure(
      "fatal: unable to access 'https://github.com/wuxianyuedu/comfy-app.git/': " +
        "Failed to connect to github.com port 443 after 21114 ms: Could not connect to server",
    );
    expect(egress).toContain("这一跳没通");
    expect(egress).not.toContain("令牌活不活");
    /* 本仓自己给的超时（`gitTimeoutFor` 那两支）归同一类，而不是「git 回了个非零」。 */
    expect(
      explainRemoteProbeFailure("git ls-remote 超时（>15000 ms）：这一跳没拿到任何回话"),
    ).toContain("这一跳没通");
    expect(explainRemoteProbeFailure("fatal: unable to access: Could not resolve host")).toContain(
      "这一跳没通",
    );
    /* 反控制：真·仓库 / 真·身份那两形不许被 egress 分支一口吞掉。 */
    expect(explainRemoteProbeFailure("remote: Repository not found.")).toContain("先去建仓库");
    expect(explainRemoteProbeFailure("remote: Repository access blocked")).toContain("身份够不到");
  });

  it.for([
    {
      label: "现场原话（括号里是 failed）",
      reason: "failed",
      text:
        " ! [remote rejected]       HEAD -> cnb-pr-5537 (failed)\n" +
        "error: failed to push some refs to 'https://wuxianyuedu/comfy-app.git'",
    },
    {
      label: "pre-receive hook 拒绝",
      reason: "pre-receive hook declined",
      text: " ! [remote rejected] HEAD -> cnb-pr-5537 (pre-receive hook declined)",
    },
    {
      label: "分支保护拒绝",
      reason: "protected branch hook declined",
      text: " ! [remote rejected] HEAD -> cnb-pr-5537 (protected branch hook declined)",
    },
  ])(
    "explainRemoteProbeFailure：remote rejected 念出这一条 ref 被拒 + 括号原因 + 查 ruleset（$label）",
    ({ reason, text }) => {
      const readout = explainRemoteProbeFailure(text);
      expect(readout).toContain("这一条 ref 被拒");
      expect(readout).toContain(reason);
      expect(readout).toContain("ruleset");
      expect(readout).toContain("cnb-pr-*");
      /* 下一动作从三选一收成一选一：不再让人去那台机器上 ls-remote / dry-run。 */
      expect(readout).not.toContain("现场拿真值在本地");
    },
  );

  it("explainRemoteProbeFailure：GH008（引用缺失 LFS 对象）自成一族，不许把人指去查 ruleset", () => {
    /* 现场原话（镜像格实际拒推那一次）：`remote rejected … (pre-receive hook declined)` 是
     * 外壳，真正的原因是它上面那几行 GH008。照第四支念会让人去查 ruleset —— 那里什么都没有。 */
    const gh008 = [
      "remote: error: GH008: Your push referenced at least 2 unknown Git LFS objects:",
      "remote:     624d0d554bc205bbdc33e22a68a2c3c20edebb3e573011ead8878a65e5329b23",
      "remote:     12c2b97e95e700783a6a550dc0eee2d7880aeedccef9ae67bc4c5a2f0f2631a2",
      "remote: Try to push them with 'git lfs push --all'.",
      "remote: pre-receive hook declined",
      " ! [remote rejected]       HEAD -> cnb-pr-6854 (pre-receive hook declined)",
    ].join("\n");
    const readout = explainRemoteProbeFailure(gh008);
    expect(readout).toContain("GH008");
    expect(readout).toContain("LFS");
    expect(readout).toContain("git lfs push");
    expect(readout).toContain("2 个");
    expect(readout).toContain("624d0d554bc205bbdc33e22a68a2c3c20edebb3e573011ead8878a65e5329b23");
    /* 下一动作是 LFS，不是 ruleset / 分支保护。 */
    expect(readout).not.toContain("ruleset");
    expect(readout).not.toContain("cnb-pr-*");
    /* 反控制：没有 GH008 那一行的那一形仍走 ruleset 那一支（两支不互相吞）。 */
    expect(
      explainRemoteProbeFailure(
        " ! [remote rejected] HEAD -> cnb-pr-5537 (pre-receive hook declined)",
      ),
    ).toContain("ruleset");
  });

  it("explainRemoteProbeFailure：没有括号原因词也不退回三选一", () => {
    const readout = explainRemoteProbeFailure(" ! [remote rejected] HEAD -> cnb-pr-5537");
    expect(readout).toContain("这一条 ref 被拒");
    expect(readout).toContain("没带括号原因词");
    expect(readout).not.toContain("现场拿真值在本地");
  });
});
