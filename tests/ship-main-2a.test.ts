import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { fake, overrideRun, proofRoot, type MainFakeResult } from "./helpers/ship-main-fixtures";
import { CODE } from "../scripts/ship/ship-core.mjs";
import { main } from "../scripts/ship/ship.mjs";

describe("main()：用注入的假执行者钉住「哪些命令真的会被跑」 · 第 3 部分", () => {
  it("分支形守卫（\u00233642）：同名分支的已合并历史 PR 与当前 HEAD sha 对不上 ⇒ 也不建，退 6", async () => {
    /* ＃3642 现场：PR ＃3640 在代理工作期间被 squash 合并，分支上补了一笔再跑 ship ——
     * head.sha 已是新 sha、按 sha 认落地失明，开放清单又没有这条分支 ⇒ 旧形状直接
     * 建出重复 PR ＃3641。现在按 `head.ref` 认已合并的历史 PR，同样停（守卫退 6）。 */
    const { tmpRoot, gitDir } = proofRoot("landed-branch");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "--state open": '{"status":200,"data":[]}',
        "--state closed":
          '{"status":200,"data":[{"number":3640,"state":"closed","is_merged":true,"head":{"ref":"refs/heads/feat/x","sha":"c5ced5fd0000000000000000000000000000000a"}}]}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      expect(
        base.calls.some((c) => c.includes("post-pull")),
        "分支的历史 PR 已合并还建 ⇒ 就是那条重复 PR",
      ).toBe(false);
      const all = heard.join("\n");
      expect(all).toContain("已随 PR \u00233640 落地");
      expect(all).toContain("head.ref");
      expect(all).toContain("开新分支");
      expect(all).toContain("已在阶段 0 拦下");
      /* 现场：PR 合并后远端分支已清理，分支上补一笔重跑 ship；
       * 必须停在 push 之前，不再把远端那条分支重新推活。 */
      expect(
        base.calls.some((c) => c.startsWith("git push")),
        "已落地分支仍被 push 到远端 —— 孤儿分支就是这么回来的",
      ).toBe(false);
      expect(base.calls.some((c) => c.startsWith("git commit"))).toBe(false);
      expect(code).toBe(CODE.GUARD_REFUSED);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("分支形缺键：同名分支的 closed PR 缺 is_merged ⇒ 按弱证据不拦，照常建 PR", async () => {
    /* 刻意与 sha 形的「缺键退 5」不同档：按 ref 认本来就是较弱的证据（分支上可能有
     * 未落地的新提交），缺读数时拦下建 PR 等于让一次平台键抖动静默挡住正常工作。 */
    const { tmpRoot, gitDir } = proofRoot("landed-branch-unknown");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "--state open": '{"status":200,"data":[]}',
        "--state closed":
          '{"status":200,"data":[{"number":3640,"state":"closed","head":{"ref":"refs/heads/feat/x","sha":"c5ced5fd0000000000000000000000000000000a"}}]}',
        "post-pull": '{"status":201,"data":{"number":3004}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      expect(base.calls.find((c) => c.includes("post-pull")) ?? "").toContain("--title");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("落地判定读不到清单 ⇒ 念「未判定」并照建：缺读数不撤销结论", async () => {
    /* 与 `combineEvidence` 那条同一口径：「git/平台问不出来」既不算「已落地」，也不算
     * 「没落地」。把它写成「读不到就停」会多出一条新的假阻塞 —— 网络抖一下，
     * 一条正常的 PR 就发不出去，而屏幕上看不出任何区别。 */
    const { tmpRoot, gitDir } = proofRoot("landed-unknown");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "--state open": '{"status":200,"data":[]}',
        "--state closed": "不是 JSON",
        "post-pull": '{"status":201,"data":{"number":3003}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      const all = heard.join("\n");
      expect(all).toContain("未判定");
      expect(all).not.toContain("已随 PR");
      expect(base.calls.some((c) => c.includes("post-pull"))).toBe(true);
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("显式 `--title` 压过推导，且来源读得出是 flag", async () => {
    const { tmpRoot, gitDir } = proofRoot("flag-title");
    try {
      const heard2: Array<string> = [];
      const base2 = fake();
      const run2 = overrideRun(base2, {
        "list-pulls": '{"status":200,"data":[]}',
        "post-pull": '{"status":201,"data":{"number":3001}}',
      });
      await main({
        root: tmpRoot,
        run: run2,
        log: (s: string) => heard2.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait", "--title=feat(z): 整条 PR 其实是这件事"],
      });
      expect(base2.calls.find((c) => c.includes("post-pull")) ?? "").toContain(
        "--title feat(z): 整条 PR 其实是这件事",
      );
      expect(heard2.join("\n")).toContain("标题取自 flag");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("ISSUE \u00232806：复用已在平台上改过标题的 PR ⇒ squash 那一行取平台现标题，不是 branch-first", async () => {
    /* 现场形状：PR 建出后评审在平台上把标题改成了真正的方向（branch-first 只描述
     * **第一笔**提交）。`--merge` 复用这条 PR 时，squash 标题若仍按 branch-first 推导，
     * 主干上就落一行「标题与内容不符」的历史。这里让 get-pull 带 `title` 回来，
     * 断言 merge-pull 的 `--commit-title` 用的是它。 */
    const { tmpRoot, gitDir } = proofRoot("platform-title");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true });
      const run = overrideRun(base, {
        "get-pull":
          '{"status":200,"data":{"number":777,"title":"feat(ship): 评审在平台上改过的标题","is_merged":true,"mergeable_state":"mergeable"}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--merge"],
      });
      const merge = base.calls.find((c) => c.includes("merge-pull")) ?? "";
      expect(merge, "squash 标题没用平台上那条现标题").toContain(
        "--commit-title feat(ship): 评审在平台上改过的标题",
      );
      expect(merge).not.toContain("(#");
      expect(heard.join("\n")).toContain("标题取自 platform");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("响应能解析但没有 PR 号时，不许念出「已建」—— 那句成功必须有号撑着", async () => {
    /* 实测踩过的外形：`cnb pulls post-pull` 的响应**能解析**、`data` 里却没有号
     * （第一次撞到它是 ＃2057：提交信息被 `pnpm run` 压成一整行，发出去的标题就是那一坨），
     * 而上一版先打印 `✓ 已建 PR #null` 再回来看值 —— 平台上根本没有那个 PR，
     * 屏幕上写着成功。所以这一格把「念出口」排在「验到有号」之后，并把响应原文
     * 与 stderr 一起转述出来：这一族宁可说一句「没跑起来」，也不许替执行者总结。 */
    const heard: Array<string> = [];
    const base = fake();
    const run = (cmd: string, args: Array<string>): MainFakeResult => {
      if (cmd === "cnb" && args.join(" ").includes("post-pull")) {
        return {
          status: 0,
          stdout: '{"status":400,"data":{"message":"title invalid"}}',
          stderr: "cnb: bad request",
          error: null,
        };
      }
      return base.run(cmd, args);
    };
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: [],
    });
    const all = heard.join("\n");
    expect(all, "没有号却念了「已建」").not.toContain("已建 PR");
    expect(all).toContain("没有 PR 号");
    // 执行者的原话必须能看见 —— 只说一句「没有结论」等于把线索吞了。
    expect(all).toContain("title invalid");
    expect(all).toContain("bad request");
    expect(code).toBe(CODE.NOT_RUN);
  });

  it("建 PR 后打 dev 标签，并**独立回读**才念成功（回执不算结论，ISSUE \u00232204）", async () => {
    const { tmpRoot, gitDir } = proofRoot("author-label");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "list-pulls": '{"status":200,"data":[]}',
        "post-pull-labels": '{"status":200}',
        "list-pull-labels": '{"status":200,"data":[{"name":"处理人:yuedu-win"}]}',
        "post-pull": '{"status":201,"data":{"number":2999}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
        args: ["--no-wait"],
      });
      const all = heard.join("\n");
      expect(code).toBe(CODE.GREEN);
      expect(base.calls).toContain(
        "cnb pulls post-pull-labels --repo moon-read/comfy-app-t3 --number 2999 --labels 处理人:yuedu-win -v",
      );
      expect(base.calls).toContain(
        "cnb pulls list-pull-labels --repo moon-read/comfy-app-t3 --number 2999 -v",
      );
      // 顺序：先打、再独立回读。反过来写等于拿上一次的状态给自己作证。
      const applyAt = base.calls.findIndex((c) => c.includes("post-pull-labels"));
      const readAt = base.calls.findIndex((c) => c.includes("list-pull-labels"));
      expect(applyAt).toBeGreaterThanOrEqual(0);
      expect(readAt).toBeGreaterThan(applyAt);
      expect(all).toContain("✓ PR \u00232999 标签 处理人:yuedu-win 已回读");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("回执 200 但回读里没有那个标签 ⇒ 不念「已回读」，也不改退码", async () => {
    const { tmpRoot, gitDir } = proofRoot("author-label-missing");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "list-pulls": '{"status":200,"data":[]}',
        "post-pull-labels": '{"status":200}',
        "list-pull-labels": '{"status":200,"data":[]}',
        "post-pull": '{"status":201,"data":{"number":3002}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
        args: ["--no-wait"],
      });
      const all = heard.join("\n");
      expect(all).not.toContain("已回读");
      expect(all).toContain("没有落地证明");
      // 手工补的那条命令必须给全 —— 只说「没打上」等于把下一步吞了。
      expect(all).toContain(
        "cnb pulls post-pull-labels --repo moon-read/comfy-app-t3 --number 3002 --labels 处理人:yuedu-win -v",
      );
      // 留痕是读数，不是闸（＃2175 同一条）：标签没落地照样走到 GREEN。
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("复用已有 PR 而没人填过名字 ⇒ 用取来的短名打标签，并念「这是取的」", async () => {
    const { tmpRoot, gitDir } = proofRoot("author-label-reuse");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "list-pulls":
          '{"status":200,"data":[{"number":2888,"head":{"ref":"refs/heads/feat/x"},"base":{"ref":"refs/heads/master"}}]}',
        "post-pull-labels": '{"status":200}',
        "list-pull-labels": '{"status":200,"data":[{"name":"处理人:yuedu-win"}]}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        env: {},
        args: ["--no-wait"],
      });
      const all = heard.join("\n");
      expect(code).toBe(CODE.GREEN);
      expect(all).toContain("复用，不重建");
      // 没填 ⇒ 不阻断：名字由取值链给，但要念出「这是取的」并给出能固定的下一动作。
      /* 这一跑没有把 `root` 指到临时目录（`main()` 的 root 就是本仓），所以不钉绝对路径 ——
       * 绝对路径那一形由 `whoamiLines` / `issueAuthoring` 的用例钉着。 */
      expect(all).toContain("是**取的**");
      expect(all).toContain("COMFYAPP_DEV_HANDLE");
      expect(all).toContain("pnpm env:init");
      /* 与「填过」那一支的差别只在话术（谁的名字、是不是取的）：取值链给了短名，
       * 标签就照打 —— 过去那支要么打 `处理人:undefined`，要么让「这台机器上没人配」
       * 变成「这张 PR 没有处理人」，两种都更坏。 */
      expect(
        base.calls.find((c) => c.includes("post-pull-labels")),
        "取来的短名也要真的落成标签",
      ).toContain("处理人:");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("复用已有 PR 且配了 handle ⇒ 同样打标签并回读", async () => {
    const { tmpRoot, gitDir } = proofRoot("author-label-reuse-ok");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "list-pulls":
          '{"status":200,"data":[{"number":2888,"head":{"ref":"refs/heads/feat/x"},"base":{"ref":"refs/heads/master"}}]}',
        "post-pull-labels": '{"status":200}',
        "list-pull-labels": '{"status":200,"data":[{"name":"处理人:yuedu-win"}]}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
        args: ["--no-wait"],
      });
      expect(code).toBe(CODE.GREEN);
      expect(base.calls).toContain(
        "cnb pulls post-pull-labels --repo moon-read/comfy-app-t3 --number 2888 --labels 处理人:yuedu-win -v",
      );
      expect(heard.join("\n")).toContain("✓ PR \u00232888 标签 处理人:yuedu-win 已回读");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("--whoami：只读自查，一次也不碰 cnb，也不受 master 守卫影响", async () => {
    const heard: Array<string> = [];
    const base = fake({ branch: "master" });
    const code = await main({
      root: process.cwd(),
      run: base.run,
      log: (s: string) => heard.push(s),
      probeCnb: () => {
        throw new Error("--whoami 不该探 cnb");
      },
      env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
      args: ["--whoami"],
    });
    expect(code).toBe(CODE.GREEN);
    expect(base.calls.filter((c) => c.startsWith("cnb "))).toEqual([]);
    const all = heard.join("\n");
    expect(all).toContain("处理人:yuedu-win");
    expect(all).toContain("提单人:yuedu-win");
    expect(all).toContain("cnb pulls post-pull-labels");
    expect(all).toContain("cnb pulls list-pull-labels");
  });
});
