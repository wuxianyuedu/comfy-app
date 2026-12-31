import { spawnSync } from "node:child_process";
import fs, { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** `check-deps-freshness.mjs --json` 的「一致」读数（阶段 0 读它，见 ISSUE ＃2390）。 */
const FRESH_OK = JSON.stringify({
  code: 0,
  remoteChecked: true,
  remoteAgeMs: 1000,
  remoteDrifts: [],
  installDrift: null,
  envBroken: false,
});
export type MainFakeResult = {
  error: string | null;
  status: number;
  stderr: string;
  stdout: string;
  /** 二进制档（`encoding: "buffer"`）的原字节 —— `git archive` 的 tar 流走这一路。 */
  stdoutBytes?: Buffer;
};

/** 现场形状。 */
export type FakeEnv = {
  /** 那条上游引用在不在本地（验不验得过）。false = `rev-parse --verify` 退非 0。 */
  baseExists?: boolean;
  branch?: string;
  /** 这条分支相对上游基线**已提交**的碎片（第二次跑那一向）。 */
  branchFrags?: Array<string>;
  /** 这条分支相对主干**自己带进来的**提交 subject（`log --no-merges --reverse`）。 */
  branchSubjects?: Array<string>;
  /** 答齐全链（轮询 / 合并 / 清理）那几跳 —— 默认关，见 `fake()` 里那段注释。 */
  chain?: boolean;
  cnbMissing?: boolean;
  commitStatus?: number;
  /** 假 `git commit` 往 **stderr** 写的话（钩子的输出面）。 */
  commitStderr?: string;
  /** 本次要暂存的文件（触发真提交那一支）。 */
  dirty?: Array<string>;
  frags?: Array<string>;
  /** 当前顶端那一笔的 subject（`log -1 --pretty=%s`）—— 默认给一个合并节点形状。 */
  headSubject?: string;
  /**
   * 合并态复算那一格（ISSUE ＃5560）怎么答。默认 `"clean"`：`merge-tree` 给一棵树、
   * 快照装配得出来、两条登记过的判据在那棵树上退 0 —— 也就是「假定它是绿的」。
   * `"no-git"` 演「这台机器的 git 没有 `--write-tree`」那一形（退 129 ⇒ 念「不可测」）。
   */
  mergeState?: "clean" | "no-git";
  /** 直接覆盖 `git status --porcelain` 的返回（喂非默认形状，见 ＃2073 那格）。 */
  porcelain?: string;
  /** `show-ref --verify` 查得到那个 ref（--branch 那一跳的「名字已被占用」形态）。 */
  refExists?: boolean;
  /** 远端默认分支的符号引用（`git symbolic-ref refs/remotes/<远端>/HEAD`）。
   *  `null` = 这台克隆没有它（那样就只能推 `<远端>/master`，且要读得出是推的）。 */
  remoteHead?: string | null;
  /** HEAD 的上游（`git rev-parse --abbrev-ref --symbolic-full-name @{u}`）。 */
  upstream?: string | null;
};

/** 一份合法的空 tar（只需造一次：`tar -c -T /dev/null` 常量输出）。 */
let emptyTarCache: Buffer | null = null;
const EMPTY_TAR = (): Buffer => {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  emptyTarCache ??= spawnSync("tar", ["-c", "-T", "/dev/null"]).stdout ?? Buffer.alloc(0);
  return emptyTarCache;
};

/**
 * 造一个 git / cnb / node 的替身，并**记录每一次调用**。
 * 记录才是这一组的核心：断言的不是返回值，而是「它有没有伸手去改世界」。
 */
export function fake(env: FakeEnv = {}) {
  const calls: Array<string> = [];
  const branch = env.branch ?? "feat/x";
  const frags = env.frags ?? ["changelog.d/0-x.md"];
  const dirty = env.dirty ?? [];
  const ok = (stdout: string, stderr = ""): MainFakeResult => ({
    status: 0,
    stdout,
    stderr,
    error: null,
  });
  const run = (cmd: string, args: Array<string>): MainFakeResult => {
    calls.push([cmd, ...args].join(" "));
    const key = args.join(" ");
    if (cmd === "cnb" && args[0] === "--version") {
      return env.cnbMissing === true
        ? { status: -1, stdout: "", stderr: "", error: "ENOENT" }
        : ok("1.15.25");
    }
    /* ⚠️ 必须排在下面那条通用 `--abbrev-ref` **之前**：HEAD 那一查与上游那一查
     * 共用同一个前缀，顺序反了上游查询会拿到分支名，于是「远端解析」这一格
     * 判的是夹具自己的形状。 */
    if (cmd === "git" && key.includes("@{u}")) {
      return ok(env.upstream === null ? "" : (env.upstream ?? "cnb/master"));
    }
    /* 主干那一条有本地可读的权威事实：远端的 `HEAD` 符号引用。
     * 夹具默认给出（与真实克隆一致），`remoteHead: null` 那一格专门演「没有它」。 */
    if (cmd === "git" && key.includes("symbolic-ref")) {
      return env.remoteHead === null
        ? { status: 1, stdout: "", stderr: "", error: null }
        : ok(env.remoteHead ?? "refs/remotes/cnb/master");
    }
    if (cmd === "git" && key.includes("--abbrev-ref")) {
      return ok(branch);
    }
    if (cmd === "git" && key === "remote") {
      return ok("cnb\n");
    }
    if (cmd === "git" && key.includes("rev-parse --verify --quiet")) {
      return env.baseExists === false
        ? { status: 1, stdout: "", stderr: "", error: null }
        : ok("d02ec96364d5f3713b77c91b0d3fe789878f1747");
    }
    /* `show-ref --verify --quiet <ref>`：git 的语义是**查不到退 1**。默认答「查不到」，
     * 因为这一格在 --branch 那一跳判的是「这个名字有没有被占用」—— 拿通用兜底的
     * 退 0 当默认值，等于让夹具自己担保「名字都撞车了」，于是建分支那一格永远走不到。 */
    if (cmd === "git" && key.startsWith("show-ref --verify --quiet")) {
      return env.refExists === true
        ? ok("9b1bade9cafe9b5a4d76e0c0d0bfb1d1a3a4f9b2")
        : { status: 1, stdout: "", stderr: "", error: null };
    }
    if (cmd === "git" && key.includes("rev-parse HEAD")) {
      return ok("d02ec96364d5f3713b77c91b0d3fe789878f1747");
    }
    // ⚠️ 顺序要紧：碎片那一查也是 `status --porcelain`，只是多一个 `-- changelog.d`。
    if (cmd === "git" && key.includes("status --porcelain -- changelog.d")) {
      return ok(frags.map((f) => `?? ${f}`).join("\n"));
    }
    if (cmd === "git" && key.includes("status --porcelain")) {
      return ok(env.porcelain ?? dirty.map((f) => `M  ${f}`).join("\n"));
    }
    /* 分支相对上游**已提交**的碎片（同一条分支上第二次跑就靠这一格不为空）。
     * 这里**不**按某个写死的基线名命中 —— 命中基线名等于替被测代码担保「它选的
     * 那条引用是对的」。改为照 git 的语义答：拿 HEAD 自己这条分支的远端副本当基线
     * 就是自己比自己 ⇒ 结果必空，这正是那条缺陷的现场。 */
    if (cmd === "git" && key.includes("diff --name-only") && key.includes("...HEAD")) {
      const base = key.replace("diff --name-only ", "").split("...")[0] ?? "";
      if (base === `cnb/${branch}`) {
        return ok("");
      }
      return ok((env.branchFrags ?? []).join("\n"));
    }
    /* 标题的取数面（`deriveTitle` 那一格）：`--no-merges --reverse` 给的是这条分支
     * **自己带进来的**那些提交，`log -1` 给的是当前顶端那一笔。默认把后者设成一个
     * 合并节点、前者设成主体那一笔 —— 缺陷正是拿后者当标题（＃2057 在主干上留下的
     * 那行 `Merge branch 'master' into …` 就是这么来的）。 */
    if (cmd === "git" && key.includes("log --no-merges")) {
      return ok((env.branchSubjects ?? ["fix(x): 主体的那一笔"]).join("\n"));
    }
    if (cmd === "git" && key.includes("log -1 --pretty=%s")) {
      return ok(env.headSubject ?? "Merge branch 'master' into fix/x");
    }
    if (cmd === "git" && key.startsWith("commit")) {
      return {
        status: env.commitStatus ?? 0,
        stdout: "",
        stderr: env.commitStderr ?? "",
        error: null,
      };
    }
    if (cmd === "git" && key.includes("get-url")) {
      return ok("https://cnb.cool/moon-read/comfy-app-t3\n");
    }
    /* 依赖新鲜度那一格读的是**判据自己的 `--json` 原值**（ISSUE ＃2390），
     * 所以夹具要答那份形状：只回一句 "OK" 会被读成「读数不完整」（`unknown` ⇒ 落 2）。 */
    if (cmd === "node" && key.includes("check-deps-freshness")) {
      return ok(FRESH_OK);
    }
    /* 合并态复算那一格（ISSUE ＃5560）：夹具**树造不出来**（老 git 的形态）⇒ 它落
     * 「没跑起来」家族，既不念成红也不念成绿。这一段要显式给 —— 缺了它 `merge-tree`
     * 会落到后面某条通用分支上拿到 0，ship 接着去 `git archive` 一棵不存在的树，
     * 而这一格和那些用例要钉的东西无关。 */
    /* 合并态复算那一格（ISSUE ＃5560）：默认**绿**（树造得出来、装配得起来、判据退 0）。
     * 「没跑起来」那一条只由点名 `mergeState: "no-git"` 的用例演 —— 让它成为默认会让
     * 每一条碰阶段 0 的用例都压一个 `NOT_RUN`，那与它们要钉的东西无关。 */
    if (cmd === "git" && key.startsWith("merge-tree")) {
      return env.mergeState === "no-git"
        ? { status: 129, stdout: "", stderr: "unknown option `write-tree'", error: null }
        : ok(`${"c".repeat(40)}\n`);
    }
    if (cmd === "git" && key.startsWith("archive")) {
      /* 合法的空归档（`tar -c -T /dev/null` 的字节）—— 二进制档要真字节，空串会被
       * `tar -x` 判成「这不是归档」（exit 2）。 */
      return { ...ok(""), stdoutBytes: EMPTY_TAR() };
    }
    if (cmd === "git" && key.startsWith("cat-file blob")) {
      return ok("{}");
    }
    /* 快照上那两条判据：`--root <快照>` 是它们的唯一输入面。 */
    if (cmd === "node" && key.includes("--root")) {
      return ok("");
    }
    /* ── 整链形状（`chain: true` 才答）───────────────────────────
     * 默认不答，是为了不惊动已有那些用例：它们中好几条判的正是「建 PR 那一跳的
     * 各种失败出口」，一旦 list-pulls 有了可解析的响应就会改走「复用」那条支路。 */
    if (env.chain !== true) {
      return ok("");
    }
    if (cmd === "git" && key.startsWith("rev-parse --short")) {
      return ok("edda13b6");
    }
    if (cmd === "git" && key.startsWith("cat-file -e")) {
      return ok("");
    }
    if (cmd === "git" && key.startsWith("push cnb --delete")) {
      return ok("");
    }
    if (cmd === "git" && key.startsWith("ls-remote --heads")) {
      return ok("");
    }
    if (cmd === "git" && key.startsWith("branch -D")) {
      return ok("");
    }
    if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-logs") {
      return ok(
        JSON.stringify({
          status: 200,
          data: {
            data: [
              {
                sn: "cnb-267-1k5h0qvib",
                sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
                event: "pull_request",
                createTime: "2026-10-22T05:20:07.000Z",
              },
            ],
          },
        }),
      );
    }
    if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-status") {
      return ok(JSON.stringify({ status: 200, data: { status: "success" } }));
    }
    if (cmd === "cnb" && args[0] === "pulls" && args[1] === "list-pulls") {
      return ok(
        JSON.stringify({
          status: 200,
          data: [
            {
              number: 777,
              head: { ref: `refs/heads/${branch}` },
              base: { ref: "refs/heads/master" },
            },
          ],
        }),
      );
    }
    if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
      return ok(
        JSON.stringify({
          status: 200,
          data: {
            number: 777,
            is_merged: true,
            mergeable_state: "mergeable",
          },
        }),
      );
    }
    if (cmd === "cnb" && args[0] === "pulls" && args[1] === "merge-pull") {
      return ok(
        JSON.stringify({
          status: 200,
          data: {
            merged: true,
            sha: "906bce4c1a0b3f0d6a1c2b3e4f50617283a4b5c6",
          },
        }),
      );
    }
    return ok("");
  };
  return { run, calls };
}

/** 会改动世界的命令形状 —— dry-run 一条都不许碰。 */
export const WRITE_SHAPES = [
  "git add",
  "git commit",
  "git push",
  "git checkout",
  "git fetch",
  /* 建分支与删分支都在这一族里：`git checkout -b` 动 HEAD、`git branch -D` 动 ref。
   * 前者被上面那条 `git checkout` 前缀覆盖，后者没有 —— 漏一条就等于给 dry-run
   * 留了一个「可以悄悄动 ref」的口子。 */
  "git branch -D",
  "cnb pulls post-pull",
  "cnb pulls merge-pull",
  /* 关一张单子是把状态写到别人也看得见、且不会自动回退的地方 —— 与合并同一档。 */
  "cnb issues update-issue",
  /* `--gh-logs pr:<号>` 的按需搬运会代发一条 GA `workflow_dispatch`（平台侧写动作），
   * dry-run 也不许发。 */
  "cnb build start-build",
  /* 杀进程是这一族里最不可逆的一格：dev server 里可能正跑着人没存的东西。 */
  "node scripts/reap-process.mjs",
];

/** 把 `main` 的输出吞掉：这一组判的是**调用面**，不是它说了什么。
 *  `probeCnb` 也一并注入 —— 否则每条用例都会去探一遍真机的 PATH，
 *  结论就随「这台机器装没装 cnb」漂了。 */
export const quiet = {
  root: process.cwd(),
  log: () => undefined,
  probeCnb: () => true,
};
/** 让假执行者按命令**覆盖应答**，但记录照旧走 `fake()` 那一份。
 *  先 `base.run` 再覆盖 —— 反过来写会绕过记录，于是「断言它有没有伸出这条手」
 *  拿到的是空数组，看起来像「没伸手」，实际是我的量具没接上（这一格错过一次）。 */
export function overrideRun(base: ReturnType<typeof fake>, answers: Record<string, string>) {
  return (cmd: string, args: Array<string>): MainFakeResult => {
    const r = base.run(cmd, args);
    const key = args.join(" ");
    for (const [needle, stdout] of Object.entries(answers)) {
      if (cmd === "cnb" && key.includes(needle)) {
        return { status: 0, stdout, stderr: "", error: null };
      }
    }
    return r;
  };
}

/** 自带一份合并前证明的现场。
 *
 * `push` 那一段会读 `comfy-premerge-proof.json`，读不到就压上 `NOT_RUN` —— 开发机上它
 * 在（真推送过），CI 节点上没有，于是凡「断言走到 PR / 合并那一段的结论」的格子都会
 * **本地绿、节点红**（实测 ＃2064 第一条就这样）。凡要断退出码的走完整链的格子，都用这一份。 */
export function proofRoot(tag: string): { gitDir: string; tmpRoot: string } {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), `ship-${tag}-`));
  const gitDir = path.join(tmpRoot, "gitdir");
  fs.mkdirSync(gitDir, { recursive: true });
  fs.writeFileSync(
    path.join(gitDir, "comfy-premerge-proof.json"),
    JSON.stringify({
      headSha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
      upstreamSha: "1c649c36b2b51cc7fc96141f8e26da2f5e88d9c3",
      verifiedAt: "2026-01-01T00:00:00.000Z",
      baselineRed: [],
    }),
    "utf8",
  );
  return { tmpRoot, gitDir };
}
