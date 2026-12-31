/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
/**
 * `pnpm ship`（`scripts/ship*.mjs` 族）的取数判据：只测「从外部执行者把结论读对」，流程本身各有判据不重测（AGENTS 24）。
 * 最贵的失效是读错字段却不报错：`status:200` 当终态、并行会话挑错 build、「没列表」≠「没我这条」（ISSUE #2027 实测）。
 * 故负控制各留一条；新增组第一步问 `getCurrentTest()?.result?.state` —— vitest 5 的 `-t` 不跳未命中用例体，`passed` 里混着没断言过的绿。
 */
import { spawnSync } from "node:child_process";
import fs, { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { fragRoot } from "./helpers/ship-fixtures";
import {
  fake,
  proofRoot,
  quiet,
  type MainFakeResult,
  WRITE_SHAPES,
} from "./helpers/ship-main-fixtures";

import { CODE } from "../scripts/ship/ship-core.mjs";
import { main } from "../scripts/ship/ship.mjs";

describe("main()：用注入的假执行者钉住「哪些命令真的会被跑」", () => {
  /**
   * 注入执行者的返回形状与 `ship-exec.mjs` 的 `ExecResult` 同形：「同形」由类型强制 —— `main({ run })` 的入参
   * 就是那个 typedef，少一个字段（尤其 `stderr`）会在 `fake()` 调用点报 TS 错。这里用 TS 语法而非 JSDoc `@type`：
   * `.ts` 里 JSDoc 注解被静默忽略（实测报 `Property 'branch' does not exist on type '{}'`）。
   */
  it("dry-run 不执行任何写动作（这才是它敢让人随手跑的理由）", async () => {
    const { run, calls } = fake();
    const code = await main({ ...quiet, run, args: ["--dry-run"] });
    expect(code).toBe(CODE.GREEN);
    for (const w of WRITE_SHAPES) {
      expect(
        calls.filter((c) => c.startsWith(w)),
        `dry-run 竟然执行了：${w}`,
      ).toHaveLength(0);
    }
    // 它仍然要读 —— 不读就没法给出计划。
    expect(calls.some((c) => c.includes("--abbrev-ref"))).toBe(true);
  });

  it("负控制：dry-run 不保证恒退 0 —— 在 master 上照样报阻塞", async () => {
    // 「恒退 0」这句已从声明里撤掉，因为一个会藏掉阻塞事实的预览比不预览更糟。
    // 这条用例钉的是撤完之后行为不再被文档反向拉扯。
    const { run } = fake({ branch: "master" });
    /* #3083 码表化：在 master 上属「本地前置不成立」⇒ 7 PREFLIGHT（此前念红 1）。 */
    expect(await main({ ...quiet, run, args: ["--dry-run"] })).toBe(CODE.PREFLIGHT);
  });

  it("--dry-run + --branch：念出「不建分支」并把那一跳印进计划，一条 ref 都不动", async () => {
    const heard: Array<string> = [];
    const { run, calls } = fake({ branch: "master" });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run", "--branch", "feat/new"],
    });
    const all = heard.join("\n");
    expect(code).toBe(CODE.GREEN);
    expect(all).toContain("不建分支");
    expect(all).toContain("$ git checkout -b feat/new");
    // 预览不许动 ref —— `git checkout` 与 `git branch -D` 都在 WRITE_SHAPES 里。
    for (const w of WRITE_SHAPES) {
      expect(
        calls.filter((c) => c.startsWith(w)),
        `dry-run 竟然执行了：${w}`,
      ).toHaveLength(0);
    }
  });

  it("真跑 + --branch：建分支那一跳真的执行，后面 push 用的就是新名字", async () => {
    const heard: Array<string> = [];
    const { run, calls } = fake({ branch: "master" });
    await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--no-wait", "--branch", "feat/new"],
    });
    expect(calls).toContain("git checkout -b feat/new");
    expect(calls).toContain("git push -u cnb feat/new");
    expect(heard.join("\n")).toContain("已建并切到分支 feat/new");
    // 那句「不动本地 master 上可能存在的误提交」是这条链的边界，不是客套。
    expect(heard.join("\n")).toContain("reset --hard");
  });

  it("名字已被占用 ⇒ 退 2 且不 checkout（「建分支」不等于「覆盖别人的分支」）", async () => {
    const heard: Array<string> = [];
    const { run, calls } = fake({ branch: "master", refExists: true });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--no-wait", "--branch", "feat/new"],
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(heard.join("\n")).toContain("已经存在");
    expect(calls.filter((c) => c.startsWith("git checkout"))).toEqual([]);
  });

  it("--only=clean-branch 不能单跑：它要的是合并那一段的验真结果", async () => {
    const heard: Array<string> = [];
    const { run, calls } = fake();
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--only=clean-branch", "--clean-branch"],
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(heard.join("\n")).toContain("不能单独跑");
    expect(calls.filter((c) => c.startsWith("git branch -D"))).toEqual([]);
  });

  it("整链跑通：合并验真之后才清理，且那句边界声明按这一轮实际做了什么来说", async () => {
    /* 此前没有任何一条用例跑通 `preflight → 轮询 → 合并 → 清理`，而合并段说的话与清理段做的事确实矛盾过
     * （ISSUE #2145）。⚠️ 走整链又断退出码的格子必须自带合并前证明：`push` 段读不到 `comfy-premerge-proof.json`
     * 就压 `NOT_RUN`（开发机有、CI 节点没有 ⇒ 本地绿节点红，同形先例见本文件 `proofRoot` 那段）。 */
    const { tmpRoot, gitDir } = proofRoot("chain-clean");
    try {
      const heard: Array<string> = [];
      const fakeRun = fake({ chain: true });
      /* 合并态复算那一跳要一条**真 tar 流**（`runGateStep` 的二进制档直接把它喂给
       * `tar -x`），而假执行者给不出字节 —— 这一跳换成真 `git archive` 一段空归档，
       * 其余仍走假执行者（这一格钉的是整链的顺序，不是复算本身）。 */
      const emptyTar = spawnSync("tar", ["-c", "-T", "/dev/null"], { cwd: tmpRoot });
      const run = (cmd: string, args: Array<string>) =>
        cmd === "git" && args.join(" ").startsWith("archive")
          ? {
              status: 0,
              stdout: "",
              stderr: "",
              error: null,
              // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
              stdoutBytes: emptyTar.stdout ?? Buffer.alloc(0),
            }
          : fakeRun.run(cmd, args);
      const { calls } = fakeRun;
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--merge", "--clean-branch"],
      });
      const all = heard.join("\n");
      expect(all).toContain("已有开放 PR #777 ⇒ 复用");
      expect(all).toContain("is_merged=true");
      // 没切分支时两道漂移复核都沉默（不误报）—— 这条链本来就是绿的，多一个字都是噪音。
      expect(all).not.toContain("跑期内分支被切换");
      expect(all).not.toContain("没删");
      expect(all).toContain("交给下一段（--clean-branch）收");
      expect(code).toBe(CODE.GREEN);
      /* 顺序也是判点：清理必须在**验真**之后，否则删的就是这些提交唯一的对象。 */
      const at = (needle: string) => calls.findIndex((c) => c.startsWith(needle));
      expect(at("cnb pulls merge-pull")).toBeGreaterThanOrEqual(0);
      expect(at("git push cnb --delete feat/x")).toBeGreaterThan(at("cnb pulls merge-pull"));
      expect(calls.slice(at("git push cnb --delete feat/x") - 1)).toEqual([
        "git rev-parse --short feat/x",
        "git push cnb --delete feat/x",
        "git ls-remote --heads cnb feat/x",
        "git branch -D feat/x",
        "git show-ref --verify --quiet refs/heads/feat/x",
      ]);
      // 恢复线要真的带着那笔 sha，不然「可以恢复」是一句空话。
      expect(all).toContain("git branch feat/x edda13b6");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("ISSUE #2812：跑期内切了分支 ⇒ 停在建 PR 之前，退 6 而不拿漂移的 sha 去推 PR/轮询", async () => {
    /* 现场形状：`pnpm ship` 跑期内（比如等 hook 时）有人切了分支。晚读的
     * `rev-parse HEAD` 会钉到**新分支**的 sha 上，于是抬头说的分支与轮询盯的 sha
     * 分家 —— 拿别人分支的构建给自己的 PR 作证。这里让 `--abbrev-ref` 第一读
     * （preflight 钉住的那个）是 feat/x，第二读变成 feat/switched。 */
    const { tmpRoot, gitDir } = proofRoot("switched");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true });
      /* 「跑期内切的」就按跑期内来演：push 那一跳**之后**再读分支名才变成别的 ——
       * 装配层与 preflight（都在 push 之前）读到的仍是 feat/x。按调用次数翻牌会把
       * 「这一族又多读了一次 HEAD」这种无关变化也演成漂移。 */
      let pushed = false;
      const run = (cmd: string, args: Array<string>): MainFakeResult => {
        const key = args.join(" ");
        if (cmd === "git" && key === "rev-parse --abbrev-ref HEAD" && pushed) {
          return { status: 0, stdout: "feat/switched\n", stderr: "", error: null };
        }
        const r = base.run(cmd, args);
        if (cmd === "git" && key.startsWith("push")) {
          pushed = true;
        }
        return r;
      };
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--merge"],
      });
      expect(code).toBe(CODE.GUARD_REFUSED);
      const all = heard.join("\n");
      expect(all).toContain("跑期内分支被切换");
      expect(all).toContain("feat/switched");
      /* 停在建 PR / 轮询之前：漂移的 sha 一个字都不许被拿去问平台。 */
      expect(base.calls.some((c) => c.includes("post-pull"))).toBe(false);
      expect(base.calls.some((c) => c.includes("merge-pull"))).toBe(false);
      expect(base.calls.some((c) => c.includes("get-build-logs"))).toBe(false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("合并前第二道漂移复核：轮询期间才切的分支第一道拦不到 ⇒ 不合并，退 6", async () => {
    /* 第一道复核在进平台段**前**，而轮询最长 45 分钟 —— 这期间切的分支只有
     * 合并动作前那一道拦得住。这里让切换发生在第一眼 get-build-status 之后，
     * 断言：① 第二道念出来并拦住 merge-pull；② 第一道**不误报**（它该沉默）。 */
    const { tmpRoot, gitDir } = proofRoot("switched-late");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true });
      let polled = false;
      const run = (cmd: string, args: Array<string>): MainFakeResult => {
        const key = args.join(" ");
        if (cmd === "git" && key === "rev-parse --abbrev-ref HEAD" && polled) {
          return { status: 0, stdout: "feat/switched\n", stderr: "", error: null };
        }
        const r = base.run(cmd, args);
        if (cmd === "cnb" && key.includes("get-build-status")) {
          polled = true;
        }
        return r;
      };
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--merge"],
      });
      expect(code).toBe(CODE.GUARD_REFUSED);
      const all = heard.join("\n");
      expect(all).toContain("合并前复核：跑期内分支被切换");
      // 第一道不误报：切换发生在它之后，它一个字都不该念。
      expect(all).not.toContain("[ship] 跑期内分支被切换（feat/x → feat/switched）⇒ 停");
      // 拦住的是合并那一跳，不是轮询：CI 读数照旧走完。
      expect(base.calls.some((c) => c.includes("merge-pull"))).toBe(false);
      expect(base.calls.some((c) => c.includes("get-build-status"))).toBe(true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("平台标题回读没跑起来 ⇒ 明念「读数缺失」并退回 branch-first，不静默（ISSUE #2806 配套）", async () => {
    /* get-pull 在这条链上被读六眼：复用路径的基线读（#3629 起自动事实段刷新也要读
     * 目标分支）、复用路径的现正文读（同上）、建 PR 后的冲突回读（ISSUE #3083）、
     * verdict（阶段 5）、合并前的标题回读、合并后验真。只让**标题那一眼**（第 5 眼）
     * 取不到 —— 其余照常，否则验真那格会把退码搅浑。 */
    const { tmpRoot, gitDir } = proofRoot("title-read-fail");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true });
      let getPulls = 0;
      const run = (cmd: string, args: Array<string>): MainFakeResult => {
        const key = args.join(" ");
        if (cmd === "cnb" && key.includes("get-pull")) {
          getPulls += 1;
          if (getPulls === 5) {
            return { status: 0, stdout: "不是 JSON", stderr: "", error: null };
          }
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
      expect(all).toContain("平台标题回读没跑起来");
      expect(all).toContain("读数缺失");
      expect(all).toContain("标题取自 branch-first");
      const merge = base.calls.find((c) => c.includes("merge-pull")) ?? "";
      expect(merge, "回读失败时退回 branch-first 那一行").toContain(
        "--commit-title fix(x): 主体的那一笔",
      );
      // 主干那一行不许带 tracker 编号（规范 §13.13）：尾数与 issue 号共用编号空间。
      expect(merge).not.toContain("(#");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("负控制：同一轮没给 --clean-branch ⇒ 那句「没删」照旧要念（边界声明不许被删掉）", async () => {
    const heard: Array<string> = [];
    const { run, calls } = fake({ chain: true });
    await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--merge"],
    });
    const all = heard.join("\n");
    expect(all).toContain("远端分支**没删**（这一跳没要 --clean-branch）");
    expect(all).not.toContain("交给下一段");
    expect(calls.filter((c) => c.startsWith("git branch -D"))).toEqual([]);
  });

  it("没有 changelog.d 碎片 ⇒ 退 7（单 PR 单变更那条不成立；#3083 码表化前念红 1）", async () => {
    const { run } = fake({ frags: [] });
    expect(await main({ ...quiet, run, args: ["--dry-run"] })).toBe(CODE.PREFLIGHT);
  });

  it("preflight 的暂存/未暂存读数按列判，不把未暂存改动算成已暂存（#2073）", async () => {
    /* 根因：`status --porcelain` 的 `XY <路径>` 两列，先 trim 就把行首空格吃掉，
     * 未暂存的 ` M file` 塌成 `M file` 被数成已暂存 —— 读数谎报，且「还有未暂存的
     * 改动」那句提醒永不触发。这里喂一组真实形状，断言分类按列、且提醒会触发。 */
    const heard: Array<string> = [];
    const { run } = fake({
      frags: [],
      porcelain: [
        " M README.md", // 改了没 add ⇒ 未暂存（已修改）
        "MM src/a.ts", // 又 add 又改 ⇒ 两边都算
        "A  src/b.ts", // 已暂存新增
        "?? untracked.log", // 未跟踪
      ].join("\n"),
    });
    await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    const line = heard.find((s) => s.includes("暂存")) ?? "";
    // 暂存 = `A` + `MM` = 2；未暂存（已修改）= ` M` + `MM` = 2；未跟踪 = `??` = 1。
    expect(line, `读数谎报：${line}`).toContain("暂存 2 项");
    expect(line).toContain("未暂存 2 项");
    expect(line).toContain("未跟踪 1 项");
    expect(heard.join("\n"), "未暂存改动存在却没提醒").toContain("还有未暂存的改动");
  });

  it("#5255：--no-commit 逐条点名 HEAD 之外的改动，明示平台看不到（读数不拦）", async () => {
    const heard: Array<string> = [];
    const { run } = fake({
      porcelain: [
        " M tests/derived-compute-memo.test.ts", // 解冲突后的工作区修正
        "?? .scratch/note.txt", // 未跟踪
      ].join("\n"),
    });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--no-commit", "--dry-run"],
    });
    const text = heard.join("\n");
    expect(text).toContain("--no-commit：以下改动不在 HEAD 里、平台不会看到");
    expect(text).toContain("· tests/derived-compute-memo.test.ts");
    expect(text).toContain("· .scratch/note.txt");
    // 读数：dry-run 的退码不被这一行改变（原路照走）。
    expect(code).toBe(CODE.GREEN);
  });

  it("#5255：没有 HEAD 之外的改动时 --no-commit 不刷那组读数", async () => {
    const heard: Array<string> = [];
    const { run } = fake();
    await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--no-commit", "--dry-run"],
    });
    const text = heard.join("\n");
    expect(text).not.toContain("不在 HEAD 里、平台不会看到");
  });

  it("阶段 0 念出「单子」那一行，而它是读数：退码不因它改变", async () => {
    /* 默认夹具那份 `changelog.d/0-x.md` 不在盘上 ⇒ 只念「无号碎片 1 份」，
     * **不**指控没立案（首行读不到就不判）。这一条钉的两件事：读数在场、闸不在场。 */
    const heard: Array<string> = [];
    const { run } = fake();
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    expect(code).toBe(CODE.GREEN);
    expect(heard.join("\n")).toContain("单子：（无） · 无号碎片 1 份");
    expect(heard.join("\n")).not.toContain("先立案");
  });

  it("盘上真有「## Fixed + 0-」那份碎片时点名先立案 —— 仍然退 0（这条不是闸）", async () => {
    const root = fragRoot({ "0-lazy-chunk.md": "## Fixed\n\n- 条目\n" });
    const heard: Array<string> = [];
    try {
      const { run } = fake({ frags: ["changelog.d/0-lazy-chunk.md"] });
      const code = await main({
        root,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        args: ["--dry-run"],
      });
      const all = heard.join("\n");
      expect(all).toContain("0-lazy-chunk.md");
      expect(all).toContain("先立案");
      expect(code, "把这条做成闸，人就会去凑一张别人开着的单子（§13.10.8）").toBe(CODE.GREEN);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("基线引用不存在 ⇒ 退 5 并说「没有事实源」，**不许**退成「没有碎片」的红", async () => {
    /* 这一格钉的是「取不到」与「取到且为空」必须长得不一样 —— 而这一版就是在这里
     * 把两件事混成一件的：远端名写死 `origin`，`origin/master...HEAD` 那条 git 直接失败、
     * stdout 为空，于是 preflight 报「没有 changelog.d 碎片」（一条正当的假结论），
     * 而真原因是「这条比对没有事实源」。 */
    const heard: Array<string> = [];
    const { run } = fake({ frags: [], branchFrags: [], baseExists: false });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    const all = heard.join("\n");
    expect(code).toBe(CODE.READOUT_MISSING);
    expect(all).toContain("没有事实源");
    expect(all).not.toContain("单 PR 单变更那条不成立");
  });

  it("cnb 不在 ⇒ 平台那几段没有执行者 ⇒ 退 2，不是退 0", async () => {
    const { run, calls } = fake();
    expect(await main({ ...quiet, run, probeCnb: () => false, args: [] })).toBe(CODE.NOT_RUN);
    // 本地动作照跑，但一个 cnb 平台调用都没发出去。
    expect(calls.some((c) => c.startsWith("cnb pulls"))).toBe(false);
    expect(calls.some((c) => c.startsWith("git push"))).toBe(true);
  });

  it("未知旗标 ⇒ 退 2 并停，不把它读成「没要那个动作」", async () => {
    const { run, calls } = fake();
    expect(await main({ ...quiet, run, args: ["--merg"] })).toBe(CODE.NOT_RUN);
    expect(calls).toHaveLength(0);
  });

  it("--only=poll / verdict / merge 拒绝单独跑（否则是一段没跑却退 0 的假绿灯）", async () => {
    for (const phase of ["poll", "verdict", "merge"]) {
      const { run, calls } = fake();
      expect(
        await main({ ...quiet, run, args: [`--only=${phase}`] }),
        `--only=${phase} 不该被当成「跑过了且没问题」`,
      ).toBe(CODE.NOT_RUN);
      expect(calls).toHaveLength(0);
    }
    // 反向：能单独跑的早期阶段不许被这条守卫误伤。
    const { run } = fake();
    expect(await main({ ...quiet, run, args: ["--only=preflight", "--dry-run"] })).toBe(CODE.GREEN);
  });

  it("提交被钩子拦下时，stderr 上的理由必须被转述出来", async () => {
    /* 这一条是本轮最重的回归。钩子把全部原因写在 **stderr**，而第一版只接 stdout ——
     * 屏幕上就只剩一句「提交被门槛拦下」而一个理由都没有。
     * 一个职责是「如实转述执行者」的工具，把执行者的话弄丢了，比没有这个工具更糟。 */
    const heard: Array<string> = [];
    const { run } = fake({
      dirty: ["src/a.ts"],
      commitStatus: 1,
      commitStderr: "[pre-commit] ✗ 组 C 失败（退出码 1）：tests/x.test.ts 红",
    });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--message=x"],
    });
    const all = heard.join("\n");
    expect(code).toBe(CODE.RED);
    expect(all).toContain("组 C 失败");
    expect(all).toContain("tests/x.test.ts 红");
  });

  it("「单 PR 单变更」数的是本次带来的碎片，不是目录里躺着的全部", async () => {
    /* 第一版用 `git ls-files changelog.d` 数出了 118 份 —— 那条守卫于是恒真、
     * 等于没有，而它看起来像在判什么。现在只数本次工作树里新增/改动的。 */
    const heard: Array<string> = [];
    const { run } = fake({ frags: ["changelog.d/0-only-this.md"] });
    await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    expect(heard.join("\n")).toContain("碎片 1 份");
  });

  it("没有任何一段落下结论时不许退 0（--only=commit / push / pull-request 那一形）", async () => {
    /* 阶段 0 之外的每一段都嵌在 `want("preflight")` 里面，所以单跑这三段时
     * `codes` 是空数组，而 `combineShipCodes([])` 回 0 ⇒ 屏幕落出「全绿到终态」，
     * 实际一段都没跑。实测（拆分之前的同一入口）：
     * `node scripts/ship/ship.mjs --only=commit --dry-run` 只打印那一句结论、退 0。 */
    for (const phase of ["commit", "push", "pull-request"]) {
      const heard: Array<string> = [];
      const { run, calls } = fake();
      expect(
        await main({
          root: process.cwd(),
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          args: [`--only=${phase}`],
        }),
        `--only=${phase} 一段都没跑，不该被读成「跑过了且没问题」`,
      ).toBe(CODE.NOT_RUN);
      /* 而且真的没伸手改世界：这三段各自的写动作一条都不该出现。 */
      expect(
        calls.filter((c) =>
          ["git commit", "git push", "cnb pulls post-pull"].some((w) => c.startsWith(w)),
        ),
        `--only=${phase} 伸出了写动作`,
      ).toEqual([]);
      expect(heard.join("\n")).toContain("没有任何一段落下结论");
    }
    /* 反向：正常跑完阶段 0 的那几条不许被这条守卫误伤。 */
    const { run } = fake();
    expect(await main({ ...quiet, run, args: ["--only=preflight", "--dry-run"] })).toBe(CODE.GREEN);
  });

  it("同一条分支上第二次跑（碎片已提交、工作树干净）不许被那条守卫拒掉", async () => {
    /* 这是把上一条从「恒真」改成「只看工作树」之后**新引入**的失效：
     * 第一次跑提交了碎片 ⇒ 工作树干净 ⇒ 只看工作树就恒假 ⇒
     * `pnpm ship --merge` 在 preflight 被拒（实测：exit 1「没有 changelog.d 碎片」）。
     * 正确的面是「分支相对上游已提交的 ∪ 还没提交的」，所以这一格必须读到 1 份。 */
    const heard: Array<string> = [];
    const { run } = fake({
      frags: [],
      branchFrags: ["changelog.d/0-already-committed.md"],
    });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    const all = heard.join("\n");
    expect(all).toContain("碎片 1 份");
    expect(all).not.toContain("没有 changelog.d/ 碎片");
    expect(code).toBe(CODE.GREEN);
  });

  it("工作区躺着下一件差事的在途碎片 ⇒ 单子照念，落地验真只认本分支的（#3714）", async () => {
    /* #3714 的第二形（#3717 的现场）：并行差事的未提交碎片混进「碎片面」，
     * 合并验真要求它也在合并提交里 ⇒ 本分支自己的碎片明明落地了，验真却给
     * false，关单与清分支被跳过。落地证据只认本分支带进来的；在途的那份照常
     * 进单子读数、不参与验真。 */
    const heard: Array<string> = [];
    const { run } = fake({
      frags: ["changelog.d/3714-in-flight.md"],
      branchFrags: ["changelog.d/3669-landed.md"],
    });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    const all = heard.join("\n");
    expect(all).toContain(
      "在途碎片（工作区有、未随本分支落地 ⇒ 不参与合并验真）：changelog.d/3714-in-flight.md",
    );
    expect(all).toContain("碎片 2 份");
    expect(code).toBe(CODE.GREEN);
  });

  it("上游就是这条分支自己的远端副本时，基线要退回主干而不是拿自己比自己", async () => {
    /* 实测撞在 `pnpm ship --no-wait`：`git push -u origin feat/x` 之后 `@{u}` 是这条分支自己的远端副本，而
     * `resolveUpstream` 的「有上游就用上游」不区分它 ⇒ `git diff --name-only origin/feat/x...HEAD` 恒空（自己比
     * 自己）⇒ 碎片报 0 份 ⇒「单 PR 单变更不成立」，每次推送后重跑都被拒且理由正当。上一条只覆盖「上游是主干」。 */
    const heard: Array<string> = [];
    const { run } = fake({
      frags: [],
      branchFrags: ["changelog.d/0-already-committed.md"],
      upstream: "cnb/feat/x",
    });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    const all = heard.join("\n");
    expect(all, `基线取成了分支自己的副本 ⇒ ${all.split("\n")[0]}`).toContain("基线 cnb/master");
    expect(all).toContain("碎片 1 份");
    expect(code).toBe(CODE.GREEN);
  });

  it("远端没有 HEAD 符号引用时，退回 <远端>/master 并读得出是推的", async () => {
    const heard: Array<string> = [];
    const { run } = fake({
      frags: [],
      branchFrags: ["changelog.d/0-already-committed.md"],
      upstream: "cnb/feat/x",
      remoteHead: null,
    });
    await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    const all = heard.join("\n");
    expect(all).toContain("基线 cnb/master");
    expect(all).toContain("碎片 1 份");
  });

  it("提交信息走 argv 直传 —— 一个临时文件都不建", async () => {
    /* 原先是「写 `.workbuddy/ship-commit-msg-<pid>.tmp` → `git commit -F` → finally 回收」。回收早已修好，但
     * 不建文件更强：少一处落点、少一处依赖工具目录、少一处「提交信息原文躺在盘上」（硬规则 12 把
     * `COMMIT_EDITMSG` 落进工作区点名为「提交完忘了删」的信号）。断言选「什么都没建」，而非「建了又删干净」。 */
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "ship-argv-msg-"));
    try {
      const { run, calls } = fake({
        dirty: ["src/a.ts"],
        commitStatus: 1,
        commitStderr: "[pre-commit] ✗ 组 C 失败",
      });
      const heard: Array<string> = [];
      const code = await main({
        root: tmpRoot,
        run,
        log: (l: string) => heard.push(l),
        probeCnb: () => true,
        args: ['--message=第一行\n\n正文带换行与 "引号" 和 `反引号`'],
      });
      console.log("HEARD", heard.join("\n"));
      expect(code).toBe(CODE.RED);
      const commitCall = calls.find((c) => c.startsWith("git commit"));
      expect(commitCall, "没调到 git commit").toBeTruthy();
      expect(commitCall).toContain("--message=");
      expect(commitCall, "-F 那一套已经撤了").not.toContain("-F");
      // 一个文件都不该建（含隐藏目录）。
      expect(readdirSync(tmpRoot), "工作区里被建了东西").toEqual([]);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("`--message` 被 `pnpm run` 压成一行时，停在提交之前并给出出口", async () => {
    /* 实测：`pnpm ship --message "一行<换行>二行"` 到 node 手里成了一条带字面量 `\n` 的单行 —— `pnpm run` 这层
     * 改写，`pnpm exec` 不改（同一 argv 两条路径对比过）。原样提交得一整行 subject，而 PR 标题取
     * `git log -1 --pretty=%s` ⇒ 平台拒。故断言重点是**伸手之前**就停：`git add` 与 `git commit` 一条都不该出现。 */
    const heard: Array<string> = [];
    const { run, calls } = fake({ dirty: ["src/a.ts"] });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: [String.raw`--message=标题\n\n正文一段\n正文二段`],
    });
    const all = heard.join("\n");
    expect(code).toBe(CODE.RED);
    expect(calls.filter((c) => c.startsWith("git commit"))).toEqual([]);
    expect(calls.filter((c) => c.startsWith("git add"))).toEqual([]);
    expect(all).toContain("--message-file");
    expect(all).toContain("pnpm exec");
  });

  it("PR 正文落在 git 目录里，且用完一定被回收（含中途失败那条路径）", async () => {
    /* 提交信息已经不建文件了，PR 正文还得建（上千行会撞 Windows 32k argv 上限）。
     * 所以「finally 回收」这条保证仍要有对象 —— 不能因为少了一处就宣布不用测了。
     *
     * 选的路径仍是**会中途返回**的那条：post-pull 拿不到可解析响应 ⇒ 退 2。
     * 前置断言用「那个目录被建过」—— 否则「目录是空的」只是因为压根没写过。 */
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "ship-pr-body-"));
    const gitDir = path.join(tmpRoot, "gitdir", "comfy-ship-tmp");
    try {
      const { run } = fake();
      const code = await main({
        root: tmpRoot,
        run,
        log: () => undefined,
        probeCnb: () => true,
        resolveGitDir: () => path.join(tmpRoot, "gitdir"),
        args: [],
      });
      expect(code).toBe(CODE.NOT_RUN);
      expect(fs.existsSync(gitDir), "正文没写到 git 目录里").toBe(true);
      expect(readdirSync(gitDir), "临时文件没被回收").toEqual([]);
      // 工作区那一侧一个东西都不该有（落点全在 git 目录内）。
      expect(
        readdirSync(tmpRoot).filter((n) => n !== "gitdir"),
        "往工作区里写了东西",
      ).toEqual([]);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
