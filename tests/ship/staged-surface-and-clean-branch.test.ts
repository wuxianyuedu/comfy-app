// ship 的取数判据（原 `tests/ship.test.ts` 按 describe 组拆分，用例体逐行搬移、不重排）：暂存面封闭（--add）、classifyStagedSurface、cleanBranch 判决。
import { describe, expect, it } from "vitest";
import { CODE, decideCleanBranch } from "../../scripts/ship/ship-core.mjs";
import {
  addPathKey,
  classifyStagedSurface,
  runCommitStage,
  splitStagedNames,
} from "../../scripts/ship/ship-local.mjs";

describe("runCommitStage：--add 的暂存面是封闭的（那次改动）", () => {
  /* 现场还原（那次改动）：另一份并行检出的在途工作被基线同步的 `git apply --3way`
   * 放进暂存区，而 `--add` 只点名本次那几份 —— `git commit` 吃整个 index，
   * 于是那 15 行 `scripts/gates/check-allow-builds.cjs` 随提交上了主干（不在点名名单里、
   * 没有配套用例、事后要三张单子披露）。下面的用例把三条分支钉住：
   * 命中即拦 / 点名目录算覆盖 / 显式 `--allow-staged` 才放行。 */
  function stage(adds: Array<string>, staged: Array<string>, allowStaged = false) {
    const logs: Array<string> = [];
    const calls: Array<string> = [];
    const run = (cmd: string, args: Array<string>) => {
      calls.push([cmd, ...args].join(" "));
      if (cmd === "git" && args[0] === "status") {
        /* 点名路径「还有差异」那一查：这里让每条点名都脏（否则会先走「全在 HEAD」那支）。 */
        const p = args[3] ?? "";
        return { error: null, status: 0, stderr: "", stdout: adds.includes(p) ? ` M ${p}` : "" };
      }
      if (cmd === "git" && args[0] === "-c" && args[2] === "diff") {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: staged.map((f) => `${f}\u0000`).join(""),
        };
      }
      return { error: null, status: 0, stderr: "", stdout: "" };
    };
    const got = runCommitStage({
      opt: { message: "fix(x): y", messageFile: null, adds, allowStaged },
      root: "/tmp/nowhere",
      staged,
      unstagedModified: [],
      untracked: [],
      log: (s: string) => logs.push(s),
      run,
      relay: () => undefined,
    });
    return { got, logs, calls };
  }

  it("暂存区里另有未点名的预暂存文件 ⇒ 退 2、逐个念出路径、一次 commit 都不发", () => {
    const { got, logs, calls } = stage(
      ["src/a.ts", "changelog.d/3597-x.md"],
      ["scripts/gates/check-allow-builds.cjs", "src/a.ts"],
    );
    expect(got).toEqual({ stop: true, codes: [CODE.NOT_RUN] });
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(false);
    const line = logs.join("\n");
    expect(line).toContain("另有 1 个文件不在本次 --add 点名里");
    /* 泄漏的是谁必须逐个念出来：只说「有未点名文件」等于让人自己回去翻 index。 */
    expect(line).toContain("· scripts/gates/check-allow-builds.cjs");
    expect(line).toContain("这一笔不提交（退 2 NOT_RUN）");
    /* 三条出口都在话术里（撤暂存 / 补点名 / 显式放行）—— 只给「停」不给出口就是死路。 */
    expect(line).toContain("git restore --staged");
    expect(line).toContain("--allow-staged");
  });

  it("点名覆盖整个目录 ⇒ 该目录下已暂存的文件都算声明过（不误拦）", () => {
    const { got, logs } = stage(["scripts"], ["scripts/a.mjs", "scripts/nested/b.mjs"]);
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(logs.join("\n")).toContain("暂存面封闭：2 个已暂存文件全部在 --add 点名里");
  });

  it("那次改动/那次改动：--no-commit ⇒ 跳过提交段、一条 git 命令都不发，HEAD 原样进推送段", () => {
    const logs: Array<string> = [];
    const calls: Array<string> = [];
    const run = (cmd: string, args: Array<string>) => {
      calls.push([cmd, ...args].join(" "));
      return { error: null, status: 0, stderr: "", stdout: "" };
    };
    const got = runCommitStage({
      opt: { message: null, messageFile: null, adds: [], allowStaged: false, noCommit: true },
      root: "/tmp/nowhere",
      /* 树上挂着别的会话的常驻脏文件（那次改动 现场）：它们不属于这一跳，保持原样。 */
      staged: ["oxlint.config.ts"],
      unstagedModified: ["tests/check-allow-builds.test.ts"],
      untracked: [".scratch-t3597/x"],
      log: (s: string) => logs.push(s),
      run,
      relay: () => undefined,
    });
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(calls, "跳过提交段 = 一次 git 伸手都没有").toEqual([]);
    const line = logs.join("\n");
    expect(line).toContain("--no-commit：这一笔已由我自己提交过");
    expect(line).toContain("HEAD 原样进推送段");
  });

  it("那次改动：--no-commit + --add ⇒ 核对面：点名的路径都已在 HEAD 里就放行（不代提交）", () => {
    const logs: Array<string> = [];
    const calls: Array<string> = [];
    const run = (cmd: string, args: Array<string>) => {
      calls.push([cmd, ...args].join(" "));
      /* 空输出 = 这条路径与 HEAD 逐字一致（`git status --porcelain -- <路径>` 的判法）。 */
      return { error: null, status: 0, stderr: "", stdout: "" };
    };
    const got = runCommitStage({
      opt: {
        message: null,
        messageFile: null,
        adds: ["src/a.ts", "changelog.d/5489-x.md"],
        allowStaged: false,
        noCommit: true,
      },
      root: "/tmp/nowhere",
      staged: [],
      unstagedModified: [],
      untracked: [],
      log: (s: string) => logs.push(s),
      run,
      relay: () => undefined,
    });
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    /* 只核对、不提交：一次 `git add` / `git commit` 都不许发。 */
    expect(calls).toEqual([
      "git status --porcelain -z -- src/a.ts",
      "git status --porcelain -z -- changelog.d/5489-x.md",
    ]);
    expect(logs.join("\n")).toContain("--add 核对：点名的 2 个路径已全部在 HEAD 里");
  });

  it("那次改动：--no-commit + --add 而那条路径还在工作树里 ⇒ 退 2 并逐条点名（不代提交）", () => {
    const logs: Array<string> = [];
    const calls: Array<string> = [];
    const run = (cmd: string, args: Array<string>) => {
      const line = [cmd, ...args].join(" ");
      calls.push(line);
      /* 第一条干净、第二条还有差异（「我说提交过了，它其实没进」）。 */
      const dirty = line.endsWith("-- src/b.ts");
      return { error: null, status: 0, stderr: "", stdout: dirty ? " M src/b.ts\n" : "" };
    };
    const got = runCommitStage({
      opt: {
        message: null,
        messageFile: null,
        adds: ["src/a.ts", "src/b.ts"],
        allowStaged: false,
        noCommit: true,
      },
      root: "/tmp/nowhere",
      staged: [],
      unstagedModified: ["src/b.ts"],
      untracked: [],
      log: (s: string) => logs.push(s),
      run,
      relay: () => undefined,
    });
    expect(got).toEqual({ stop: true, codes: [CODE.NOT_RUN] });
    const line = logs.join("\n");
    expect(line).toContain("还不是");
    expect(line).toContain("· src/b.ts");
    expect(line).not.toContain("· src/a.ts");
    /* 出口两条都念出来：自己提交（推荐）或去掉 --add。 */
    expect(line).toContain("先把它们自己提交掉再重跑");
    expect(calls.some((c) => c.startsWith("git add"))).toBe(false);
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(false);
  });

  it("那次改动：--no-commit + --message-file ⇒ 念一行「不用于提交，只兜标题」", () => {
    const logs: Array<string> = [];
    const got = runCommitStage({
      opt: {
        message: null,
        messageFile: ".git/msg.txt",
        adds: [],
        allowStaged: false,
        noCommit: true,
      },
      root: "/tmp/nowhere",
      staged: [],
      unstagedModified: [],
      untracked: [],
      log: (s: string) => logs.push(s),
      run: () => {
        throw new Error("跳过提交段 = 一次 git 伸手都没有");
      },
      relay: () => undefined,
    });
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(logs.join("\n")).toContain("提交段已跳过 ⇒ 这枚不用于提交");
  });

  it("`scripts/lib` 那种前缀不许把 `scripts/libfoo.ts` 也算进来", () => {
    const { got, logs } = stage(["src/lib"], ["src/libfoo.ts"]);
    expect(got).toEqual({ stop: true, codes: [CODE.NOT_RUN] });
    expect(logs.join("\n")).toContain("· src/libfoo.ts");
  });

  it("显式 --allow-staged ⇒ 放行，并把「提交面比点名更大」念出来", () => {
    const { got, logs, calls } = stage(
      ["src/a.ts"],
      ["scripts/gates/check-allow-builds.cjs", "src/a.ts"],
      true,
    );
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(true);
    expect(logs.join("\n")).toContain("--allow-staged：放行");
  });

  it("负控：没给 --add ⇒ 一次都不读暂存面（那条路的暂存面由调用方负责）", () => {
    const { got, calls } = stage([], ["scripts/gates/check-allow-builds.cjs"]);
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(calls.some((c) => c.includes("--cached"))).toBe(false);
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(true);
  });

  it("读不到暂存清单 ⇒ 不按「没有多余文件」放行（拿不到测量 ≠ 结果是绿的）", () => {
    const logs: Array<string> = [];
    const calls: Array<string> = [];
    const run = (cmd: string, args: Array<string>) => {
      calls.push([cmd, ...args].join(" "));
      if (cmd === "git" && args[0] === "status") {
        return { error: null, status: 0, stderr: "", stdout: " M src/a.ts" };
      }
      if (cmd === "git" && args[0] === "-c") {
        return { error: null, status: 128, stderr: "fatal: bad index", stdout: "" };
      }
      return { error: null, status: 0, stderr: "", stdout: "" };
    };
    const got = runCommitStage({
      opt: { message: "fix(x): y", messageFile: null, adds: ["src/a.ts"] },
      root: "/tmp/nowhere",
      staged: ["src/a.ts"],
      unstagedModified: [],
      untracked: [],
      log: (s: string) => logs.push(s),
      run,
      relay: () => undefined,
    });
    expect(got).toEqual({ stop: true, codes: [CODE.NOT_RUN] });
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(false);
    expect(logs.join("\n")).toContain("读不到暂存清单");
  });
});

describe("classifyStagedSurface：封闭暂存面的纯判据（那次改动）", () => {
  it("点名目录算覆盖，点名文件算覆盖，其余都是未点名", () => {
    const r = classifyStagedSurface({
      staged: ["src/a.ts", "docs/b.md", "scripts/c.mjs", "src/libfoo.ts"],
      adds: ["src", "docs/b.md"],
      root: "/repo",
    });
    expect(r.covered).toEqual(["docs/b.md", "src/a.ts", "src/libfoo.ts"]);
    expect(r.unclaimed).toEqual(["scripts/c.mjs"]);
    expect(r.allowed).toBe(false);
  });

  it("Windows 形态的点名（反斜杠 / `./` 前缀 / 绝对路径）归一后仍命中", () => {
    for (const add of [String.raw`src\a.ts`, "./src/a.ts", String.raw`G:\repo\src\a.ts`]) {
      const r = classifyStagedSurface({
        staged: ["src/a.ts"],
        adds: [add],
        root: String.raw`G:\repo`,
      });
      expect(r.unclaimed, `add=${add}`).toEqual([]);
      expect(r.allowed).toBe(true);
    }
  });

  it("空点名集合 ⇒ 一切都算未点名（只在真有 --add 时才被调用）", () => {
    const r = classifyStagedSurface({ staged: ["a.ts"], adds: [], root: "/repo" });
    expect(r.unclaimed).toEqual(["a.ts"]);
    expect(r.allowed).toBe(false);
  });

  it("allowStaged 打开 ⇒ 放行但清单照旧给出来（读数不被吞掉）", () => {
    const r = classifyStagedSurface({
      staged: ["a.ts", "b.ts"],
      adds: ["a.ts"],
      root: "/repo",
      allowStaged: true,
    });
    expect(r.allowed).toBe(true);
    expect(r.unclaimed).toEqual(["b.ts"]);
  });

  it("splitStagedNames：NUL 分隔原样切开，中文与空格名不被转义", () => {
    /* 读出来的是原值：本仓文档名含中文，而 `core.quotePath` 默认的八进制转义形态
     * 与 `--add` 里的人写的原值逐字对不上，名单匹配会永远「没命中自己」。 */
    expect(splitStagedNames("docs/中文 名.md\u0000src/a.ts\u0000")).toEqual([
      "docs/中文 名.md",
      "src/a.ts",
    ]);
    expect(splitStagedNames("")).toEqual([]);
  });

  it("addPathKey：反斜杠 / `./` / 绝对路径 / 结尾斜杠都归一，且不改大小写", () => {
    expect(addPathKey(String.raw`scripts\a.mjs`, String.raw`G:\repo`)).toBe("scripts/a.mjs");
    expect(addPathKey(String.raw`.\scripts/a.mjs`, String.raw`G:\repo`)).toBe("scripts/a.mjs");
    expect(addPathKey(String.raw`G:\repo\scripts\a.mjs`, String.raw`G:\repo`)).toBe(
      "scripts/a.mjs",
    );
    expect(addPathKey("scripts/", String.raw`G:\repo`)).toBe("scripts");
    expect(addPathKey("Docs/Readme.md", "/repo")).toBe("Docs/Readme.md");
  });
});

describe("decideCleanBranch：只跟在验真的合并之后，且只删这一次那一条", () => {
  it("没给 --clean-branch ⇒ 这一格根本不存在", () => {
    const d = decideCleanBranch({
      requested: false,
      landedVerified: true,
      branch: "feat/x",
    });
    expect(d.act).toBe(false);
    expect(d.code).toBeNull();
  });

  it("要求了但这一跳没有验真的合并 ⇒ 2 并说明（本地那条是这些提交唯一的对象）", () => {
    const d = decideCleanBranch({
      requested: true,
      landedVerified: false,
      branch: "feat/x",
    });
    expect(d.act).toBe(false);
    expect(d.code).toBe(CODE.NOT_RUN);
    expect(d.reason).toContain("唯一的对象");
  });

  it("负控制：分支名为空 / 是 master ⇒ 不删（不猜名字，更不删主干）", () => {
    for (const branch of ["", "master", "HEAD"]) {
      const d = decideCleanBranch({
        requested: true,
        landedVerified: true,
        branch,
      });
      expect(d.act, `分支名「${branch}」不该走到删除`).toBe(false);
      expect(d.code).toBe(CODE.NOT_RUN);
    }
  });

  it("验真过 + 正常分支名 ⇒ 才允许动 ref", () => {
    expect(
      decideCleanBranch({
        requested: true,
        landedVerified: true,
        branch: "feat/x",
      }),
    ).toEqual({ act: true, code: null, branch: "feat/x", reason: "" });
  });
});
