import fs, { rmSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fake, overrideRun, proofRoot, type MainFakeResult } from "./helpers/ship-main-fixtures";
import { CODE } from "../scripts/ship/ship-core.mjs";
import { main } from "../scripts/ship/ship.mjs";

describe("main()：用注入的假执行者钉住「哪些命令真的会被跑」 · 第 2 部分", () => {
  it("整链：复用已有 PR + --pr-body-file ⇒ 整篇经 patch-pull 写入，回读一致才收 0", async () => {
    const { tmpRoot, gitDir } = proofRoot("prbody-reuse");
    try {
      const prFile = path.join(tmpRoot, "pr.md");
      fs.writeFileSync(prFile, "## 根因\n\n读数：这条 PR 的正文由 ship 注入。\n", "utf8");
      const base = fake({ chain: true });
      /** `fake()` 里的 `ok` 是闭包内的，这里补一份同形的应答。 */
      const answer = (stdout: string): MainFakeResult => ({
        status: 0,
        stdout,
        stderr: "",
        error: null,
      });
      let written = "";
      const run = (cmd: string, args: Array<string>): MainFakeResult => {
        const key = args.join(" ");
        if (cmd === "cnb" && key.includes("patch-pull")) {
          const at = args.indexOf("--body-file");
          /* 文件会在 `main` 的 finally 里被回收，所以在伸手那一瞬读 —— 这也正是
           * 「写出去的正文就是这一份」的唯一可观察点。 */
          written = fs.readFileSync(args[at + 1] ?? "", "utf8");
          return answer('{"status":200,"data":{}}');
        }
        if (cmd === "cnb" && key.includes("get-pull") && written !== "") {
          return answer(
            JSON.stringify({
              status: 200,
              data: {
                number: 777,
                is_merged: true,
                mergeable_state: "mergeable",
                base: { ref: "refs/heads/master" },
                body: written,
              },
            }),
          );
        }
        return base.run(cmd, args);
      };
      const heard: Array<string> = [];
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--pr-body-file", prFile, "--no-wait"],
      });
      expect(code).toBe(0);
      /* `written` 只在 `patch-pull` 那一支被赋值（wrapper 在 `base.run` 之前返回，
       * 所以 `base.calls` 里看不到这一跳）。非空 = 那一跳伸了手，且正文就是这一份。 */
      expect(written).toContain("## 根因");
      expect(written.indexOf("## 根因")).toBeLessThan(written.indexOf("## 本 PR 带的变更碎片"));
      expect(heard.join("\n")).toContain("正文已更新并回读一致");
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("整链：复用已有 PR 但没给 --pr-body-file ⇒ 一个字节都不写（不发 patch-pull）", async () => {
    const { tmpRoot, gitDir } = proofRoot("prbody-silent");
    try {
      const base = fake({ chain: true });
      const code = await main({
        root: tmpRoot,
        run: base.run,
        log: () => undefined,
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      expect(code).toBe(0);
      expect(base.calls.some((c) => c.includes("patch-pull"))).toBe(false);
      /* 判的是「建 PR」那一跳本身；`post-pull-labels` 也含这个前缀，不能拿 includes 判。 */
      expect(base.calls.some((c) => c.startsWith("cnb pulls post-pull "))).toBe(false);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("建 PR 用的标题：取分支第一笔非常规提交，顶端那个合并节点不算", async () => {
    /* 与上面那格同一件事的执行侧：`git log -1 --pretty=%s` 在「先合 master 再 ship」
     * 与「最后补一笔碎片」两种走法下都会顶掉主体那一笔，而 PR 标题与 squash 那一行
     * 都从它取。夹具默认把顶端设成 `Merge branch 'master' into fix/x`。 */
    const { tmpRoot, gitDir } = proofRoot("title");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "list-pulls": '{"status":200,"data":[]}',
        "post-pull": '{"status":201,"data":{"number":2999}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      const post = base.calls.find((c) => c.includes("post-pull")) ?? "";
      expect(post, "没建 PR，或标题没进 argv").toContain("--title fix(x): 主体的那一笔");
      expect(post).not.toContain("--title Merge branch");
      expect(heard.join("\n")).toContain("标题取自 branch-first");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("栈式 PR：标题区间跟平台回读的 base.ref，不跟本地 upstream（ISSUE \u00233021）", async () => {
    /* 现场（PR ＃3017）：本地 upstream 是父分支的远端副本，那段区间里混着父分支上
     * **别人**的提交；平台侧这条 PR 的 `base.ref` 是父分支，真实 diff 只有自己那一笔。
     * 取数必须按平台的 `base.ref` —— 否则标题会是别人的提交，`--close-issue` 的推定
     * 也会指向另一张单子。 */
    const { tmpRoot, gitDir } = proofRoot("stacked-base");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true });
      const run = (cmd: string, args: Array<string>): MainFakeResult => {
        const key = args.join(" ");
        if (cmd === "git" && key.includes("log --no-merges")) {
          return key.includes("cnb/feat/parent..HEAD")
            ? { status: 0, stdout: "fix(x): 我这一笔", stderr: "", error: null }
            : {
                status: 0,
                stdout: "fix(parent): 别人的一笔 (\u00232955)",
                stderr: "",
                error: null,
              };
        }
        if (cmd === "cnb" && key.includes("get-pull")) {
          return {
            status: 0,
            stdout: JSON.stringify({
              status: 200,
              data: {
                number: 777,
                title: "",
                base: { ref: "refs/heads/feat/parent" },
                is_merged: true,
                mergeable_state: "mergeable",
              },
            }),
            stderr: "",
            error: null,
          };
        }
        return base.run(cmd, args);
      };
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--merge"],
      });
      const all = heard.join("\n");
      const merge = base.calls.find((c) => c.includes("merge-pull")) ?? "";
      expect(merge, "标题取了别人的提交（区间跟的是本地 upstream）").toContain(
        "--commit-title fix(x): 我这一笔",
      );
      expect(merge).not.toContain("(#");
      expect(all).toContain("比对区间跟 PR 的目标分支：cnb/feat/parent");
      expect(all).toContain("本地 upstream 是 cnb/master，不是目标分支");
      expect(all).not.toContain("别人的一笔 (\u00232955)");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("非栈式：标题与 diffstat 仍按主干，且取数前先刷新目标分支（ISSUE \u00233021 不回归）", async () => {
    const { tmpRoot, gitDir } = proofRoot("diff-base-master");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "list-pulls": '{"status":200,"data":[]}',
        "post-pull": '{"status":201,"data":{"number":2999}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      const post = base.calls.find((c) => c.includes("post-pull")) ?? "";
      expect(post).toContain("--title fix(x): 主体的那一笔");
      expect(post).toContain("--base master");
      const diff = base.calls.find((c) => c.includes("diff --stat")) ?? "";
      expect(diff).toBe("git diff --stat cnb/master...HEAD");
      /* 顺序也是判据：先刷新、再取数。过期的远端跟踪引用正是那条缺陷的真因。 */
      const fetchAt = base.calls.findIndex((c) => c === "git fetch cnb master");
      expect(fetchAt, "取数前没有刷新目标分支的远端跟踪引用").toBeGreaterThan(-1);
      expect(fetchAt).toBeLessThan(base.calls.findIndex((c) => c.includes("diff --stat")));
      expect(heard.join("\n")).toContain("比对区间跟 PR 的目标分支：cnb/master");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("栈式建 PR：标题与 diffstat 都按父分支区间，不出现 master 的数字（ISSUE \u00233021）", async () => {
    /* 与上一条同一条纪律，但这次是**建 PR**那一跳：本地 upstream 是 `cnb/feat/parent`，
     * 平台 `--base` 也是 `feat/parent`。diffstat 必须取 `cnb/feat/parent...HEAD` ——
     * 取成 master 区间，正文里的「改了哪些文件」就会算进父分支那一段。 */
    const { tmpRoot, gitDir } = proofRoot("stacked-diff-stat");
    try {
      const heard: Array<string> = [];
      const calls: Array<string> = [];
      const base = fake({ upstream: "cnb/feat/parent" });
      const run = (cmd: string, args: Array<string>): MainFakeResult => {
        const key = args.join(" ");
        calls.push([cmd, ...args].join(" "));
        if (cmd === "git" && key.includes("log --no-merges")) {
          return key.includes("cnb/feat/parent..HEAD")
            ? { status: 0, stdout: "feat(x): 我这一笔", stderr: "", error: null }
            : {
                status: 0,
                stdout: "fix(parent): 别人的一笔 (\u00232955)",
                stderr: "",
                error: null,
              };
        }
        if (cmd === "cnb" && key.includes("post-pull")) {
          return {
            status: 201,
            stdout: '{"status":201,"data":{"number":2999}}',
            stderr: "",
            error: null,
          };
        }
        return base.run(cmd, args);
      };
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      const post = calls.find((c) => c.includes("post-pull")) ?? "";
      expect(post).toContain("--base feat/parent");
      expect(post).toContain("--title feat(x): 我这一笔");
      const diff = calls.find((c) => c.includes("diff --stat")) ?? "";
      expect(diff, "diffstat 取了 master 区间，栈式 PR 会算进父分支的提交").toBe(
        "git diff --stat cnb/feat/parent...HEAD",
      );
      expect(diff).not.toContain("cnb/master");
      const fetchAt = calls.findIndex((c) => c === "git fetch cnb feat/parent");
      expect(fetchAt, "取数前没有刷新父分支的远端跟踪引用").toBeGreaterThan(-1);
      expect(fetchAt).toBeLessThan(calls.findIndex((c) => c.includes("diff --stat")));
      expect(heard.join("\n")).toContain("比对区间跟 PR 的目标分支：cnb/feat/parent");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("两处都取不到标题 ⇒ 不伸手建 PR，退 2 而不是建出一条没有标题的", async () => {
    /* 自带证明这一份现场（见 `proofRoot`），否则这里的 `NOT_RUN` 可能只是「缺证明」
     * 压上来的，断言就成了空转。 */
    const { tmpRoot, gitDir } = proofRoot("no-title");
    try {
      const heard: Array<string> = [];
      const base = fake({ branchSubjects: [], headSubject: "" });
      const run = overrideRun(base, {
        "list-pulls": '{"status":200,"data":[]}',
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
        '标题是空串也不该把 `--title ""` 发给平台',
      ).toBe(false);
      const all = heard.join("\n");
      expect(all).toContain("标题取自 none");
      expect(all).toContain("不建 PR");
      expect(code).toBe(CODE.NOT_RUN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("内容已随某条已合并 PR 落地 ⇒ 不再建 PR：退 6 并给「开新分支」的出口（ISSUE \u00232250）", async () => {
    /* 现场形状：squash 合并成功会把 PR 转 `closed`，于是「开放清单里没有」那格失效，
     * 同一条分支上再跑一次 ship 会建出一条**内容已在主干**的幽灵 PR —— 它能被再合一次
     * （主干落重复提交），还白烧一轮 CI。夹具的 HEAD 是 `d02ec96…`，这里就让它逐字命中。 */
    const { tmpRoot, gitDir } = proofRoot("landed");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "--state open": '{"status":200,"data":[]}',
        "--state closed":
          '{"status":200,"data":[{"number":2237,"state":"closed","is_merged":true,"head":{"ref":"refs/heads/feat/x","sha":"d02ec96364d5f3713b77c91b0d3fe789878f1747"}}]}',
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
        "已落地却还伸手建 PR —— 那条就是幽灵 PR",
      ).toBe(false);
      const all = heard.join("\n");
      expect(all).toContain("已随 PR \u00232237 落地");
      expect(all).toContain("开新分支");
      expect(all).toContain("已在阶段 0 拦下");
      /* 守卫必须在 push 之前生效，别先把远端分支推活再退 6。 */
      expect(
        base.calls.some((c) => c.startsWith("git push")),
        "已落地还在 push —— 远端会被重新推活",
      ).toBe(false);
      expect(base.calls.some((c) => c.startsWith("git commit"))).toBe(false);
      /* ＃3083 码表化：已落地守卫从泛化的 2 细分到 6 GUARD_REFUSED。 */
      expect(code).toBe(CODE.GUARD_REFUSED);
      /* 它确实去问了 closed 那一档，而不是拿 open 那份读数凑过去。 */
      expect(base.calls.some((c) => c.includes("list-pulls") && c.includes("--state closed"))).toBe(
        true,
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("\u00235489：--no-commit 与 --allow-staged 同行仍退 2（唯一还矛盾的组合：没有可放行的对象）", async () => {
    /* ＃5489 之前 `--add` 也在这条红线上；现在它有了执行者（核对面），只剩
     * `--allow-staged` 恒矛盾 —— 它给的是「`--add` 点名的暂存面放行」，而这一跳
     * 不看暂存面。 */
    const { tmpRoot, gitDir } = proofRoot("no-commit-clash");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const code = await main({
        root: tmpRoot,
        run: base.run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-commit", "--add", "src/a.ts", "--allow-staged"],
      });
      expect(code).toBe(CODE.NOT_RUN);
      const all = heard.join("\n");
      expect(all).toContain("--no-commit 说的是");
      expect(all).toContain("--allow-staged");
      expect(all).toContain("没有可放行的对象");
      /* 矛盾在进任何阶段之前就点名：一条 git / cnb 命令都不该发。 */
      expect(base.calls).toEqual([]);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("反面：closed 里那条是「关了没合」⇒ 照常建 PR（落地判定不许把所有历史都当已落地）", async () => {
    /* `--state` 没有 `merged` 这一档，`closed` 混着两种 —— 只认 `is_merged` 这件事
     * 只有配上这一格才算钉住：把它写成「sha 出现在 closed 清单里就停」，
     * 被关掉的 PR 那条分支就永远发不出去，而这条红看起来像「幂等坏了」。 */
    const { tmpRoot, gitDir } = proofRoot("closed-unmerged");
    try {
      const base = fake();
      const run = overrideRun(base, {
        "--state open": '{"status":200,"data":[]}',
        "--state closed":
          '{"status":200,"data":[{"number":2240,"state":"closed","is_merged":false,"head":{"ref":"refs/heads/feat/x","sha":"d02ec96364d5f3713b77c91b0d3fe789878f1747"}}]}',
        "post-pull": '{"status":201,"data":{"number":3002}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: () => undefined,
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      expect(
        base.calls.find((c) => c.includes("post-pull")) ?? "",
        "关了没合的那条不算落地，PR 该建",
      ).toContain("--title");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
