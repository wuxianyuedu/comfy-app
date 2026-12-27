// ship 的取数判据（原 `tests/ship.test.ts` 第二批分片，用例体逐行搬移、不重排）：cleanBranch 回读、删除被拒的分型、ticketReading、issueAuthoring。
import { rmSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CODE, classifyBranchDeleteRefusal } from "../../scripts/ship/ship-core.mjs";
import { issueAuthoring, ticketReading } from "../../scripts/ship/ship-ticket.mjs";
import { cleanupBranch } from "../../scripts/ship/ship-platform.mjs";
import { fragRoot } from "../helpers/ship-fixtures";

const H = "#";

describe("cleanBranch：删的是 ref，判的还是回读 —— 两边各问一次事实", () => {
  type CleanBranchFakeResult = {
    error: string | null;
    status: number;
    stderr: string;
    stdout: string;
  };

  /**
   * git 的替身。形状按真实输出给：`ls-remote` 命中是一行 `<sha>\trefs/heads/<名>`、
   * 没命中是**空串退 0**（这正是这一格的判点：空与失败不是一件事）。
   */
  function gitIo(
    opts: {
      branchStatus?: number;
      /** `git branch -D` 的 stderr 原文（那次改动：拒删时 git 把占用路径写在这一侧）。 */
      branchStderr?: string;
      localStillThere?: boolean;
      lsRemoteFails?: boolean;
      pushStatus?: number;
      remoteStillThere?: boolean;
      /** `git rev-parse --show-toplevel` 的应答（当前检出根）。 */
      toplevel?: string;
    } = {},
  ) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const ok = (stdout = "", status = 0): CleanBranchFakeResult => ({
      status,
      stdout,
      stderr: "",
      error: null,
    });
    const run = (_cmd: string, args: Array<string>): CleanBranchFakeResult => {
      calls.push(args.join(" "));
      const key = args.join(" ");
      if (key.startsWith("rev-parse --short")) {
        return ok("dead123");
      }
      if (key.startsWith("rev-parse --show-toplevel")) {
        return ok(opts.toplevel ?? "");
      }
      if (key.startsWith("push cnb --delete")) {
        return ok("", opts.pushStatus ?? 0);
      }
      if (key.startsWith("ls-remote --heads")) {
        if (opts.lsRemoteFails === true) {
          return ok("", 128);
        }
        return ok(opts.remoteStillThere === true ? "abc123\trefs/heads/feat/x" : "", 0);
      }
      if (key.startsWith("branch -D")) {
        return {
          status: opts.branchStatus ?? 0,
          stdout: "",
          stderr: opts.branchStderr ?? "",
          error: null,
        };
      }
      if (key.startsWith("show-ref --verify")) {
        return ok("", opts.localStillThere === true ? 0 : 1);
      }
      return ok("");
    };
    return { run, calls, log };
  }

  const base = { remote: "cnb", branch: "feat/x", landedVerified: true };

  it("两边都回读到「没有了」才算清理完成，并把恢复线那行 sha 打出来", () => {
    const f = gitIo();
    const code = cleanupBranch({
      run: f.run,
      log: (l) => f.log.push(l),
      ...base,
      cleanBranch: true,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.log.join("\n")).toContain("git branch feat/x dead123");
    expect(f.calls).toEqual([
      "rev-parse --short feat/x",
      "push cnb --delete feat/x",
      "ls-remote --heads cnb feat/x",
      "branch -D feat/x",
      "show-ref --verify --quiet refs/heads/feat/x",
    ]);
  });

  it("负控制①：push 退 0 但远端回读仍然有 ⇒ 红（回执不算结论）", () => {
    const f = gitIo({ remoteStillThere: true });
    expect(
      cleanupBranch({
        run: f.run,
        log: (l) => f.log.push(l),
        ...base,
        cleanBranch: true,
      }),
    ).toBe(CODE.RED);
  });

  it("负控制②：远端回读**没跑起来** ⇒ 2，不判「已删」也不判「还在」", () => {
    const f = gitIo({ lsRemoteFails: true });
    expect(
      cleanupBranch({
        run: f.run,
        log: (l) => f.log.push(l),
        ...base,
        cleanBranch: true,
      }),
    ).toBe(CODE.NOT_RUN);
  });

  it("负控制③：本地 show-ref 仍查得到 ⇒ 红，不记「已清理」", () => {
    const f = gitIo({ localStillThere: true });
    expect(
      cleanupBranch({
        run: f.run,
        log: (l) => f.log.push(l),
        ...base,
        cleanBranch: true,
      }),
    ).toBe(CODE.RED);
  });

  it("没有验真的合并 ⇒ 一次伸手都不伸（`-D` 那一步是删唯一的对象）", () => {
    const f = gitIo();
    const code = cleanupBranch({
      run: f.run,
      log: (l) => f.log.push(l),
      remote: "cnb",
      branch: "feat/x",
      landedVerified: false,
      cleanBranch: true,
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls).toEqual([]);
  });

  it("没要求 ⇒ 这一格根本不存在（不落码、不打字、不伸手）", () => {
    const f = gitIo();
    const code = cleanupBranch({
      run: f.run,
      log: (l) => f.log.push(l),
      ...base,
      cleanBranch: false,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls).toEqual([]);
    expect(f.log).toEqual([]);
  });

  it("远端名取不到 ⇒ 2，且不去删本地那一半冒充「清理完成」", () => {
    const f = gitIo();
    const code = cleanupBranch({
      run: f.run,
      log: (l) => f.log.push(l),
      remote: null,
      branch: "feat/x",
      landedVerified: true,
      cleanBranch: true,
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls.filter((c) => c.startsWith("branch -D"))).toEqual([]);
  });

  it("本地删被别的 worktree 占用拒掉 ⇒ 仍红，但带出占用路径与切走出口（那次改动）", () => {
    const f = gitIo({
      branchStatus: 1,
      branchStderr: "error: cannot delete branch 'feat/x' used by worktree at 'C:/ws/sunny-canyon'",
      localStillThere: true,
      toplevel: "C:/ws/branch3",
    });
    const code = cleanupBranch({
      run: f.run,
      log: (l) => f.log.push(l),
      ...base,
      cleanBranch: true,
    });
    expect(code).toBe(CODE.RED);
    const all = f.log.join("\n");
    expect(all).toContain("原因与出口");
    expect(all).toContain("别的 worktree 检出占用");
    expect(all).toContain("C:/ws/sunny-canyon");
    expect(all).toContain("git branch -D feat/x");
  });

  it("被当前检出占用 ⇒ 出口是先 detach 到恢复线那一笔再删（那次改动）", () => {
    const f = gitIo({
      branchStatus: 1,
      branchStderr: "error: cannot delete branch 'feat/x' used by worktree at 'C:/ws/branch3'",
      localStillThere: true,
      toplevel: "C:/ws/branch3",
    });
    const code = cleanupBranch({
      run: f.run,
      log: (l) => f.log.push(l),
      ...base,
      cleanBranch: true,
    });
    expect(code).toBe(CODE.RED);
    const all = f.log.join("\n");
    expect(all).toContain("当前检出");
    expect(all).toContain("git checkout --detach dead123");
  });
});

describe("classifyBranchDeleteRefusal：git branch -D 拒删的现场归因（那次改动）", () => {
  it("别的 worktree 占用：从 stderr 原话里分出占用路径", () => {
    const r = classifyBranchDeleteRefusal(
      "error: cannot delete branch 'feat/x' used by worktree at 'C:/ws/sunny-canyon'",
      "C:/ws/branch3",
    );
    expect(r.kind).toBe("other-worktree");
    expect(r.path).toBe("C:/ws/sunny-canyon");
  });

  it("当前检出占用：路径与 show-toplevel 同形 ⇒ current-worktree（Windows 盘符路径大小写不敏感）", () => {
    const r = classifyBranchDeleteRefusal(
      "error: cannot delete branch 'feat/x' checked out at 'G:/Ws/Branch3'",
      "G:/ws/branch3",
    );
    expect(r.kind).toBe("current-worktree");
    expect(r.path).toBe("G:/Ws/Branch3");
  });

  it("认不出的形状 ⇒ other 且 path 为空（不猜）；不给当前根时占用路径只报 other-worktree", () => {
    expect(classifyBranchDeleteRefusal("error: some other reason", "G:/ws")).toEqual({
      kind: "other",
      path: null,
    });
    expect(classifyBranchDeleteRefusal("error: x used by worktree at 'C:/a'")).toEqual({
      kind: "other-worktree",
      path: "C:/a",
    });
  });
});

describe("ticketReading：这次变更挂在哪张单子上（读数，不是闸）", () => {
  it("带号的碎片被列出来（`<号>-` 与 `#<号>-` 两种形态都认，与形态门禁同一条正则）", () => {
    const root = fragRoot({
      "2127-a.md": "## Fixed\n\n- 条目\n",
      [`${H}408-b.md`]: `## Changed\n\n- 条目\n`,
    });
    try {
      const r = ticketReading({
        root,
        fragments: ["changelog.d/2127-a.md", `changelog.d/${H}408-b.md`],
      });
      expect(r.numbers).toEqual([2127, 408]);
      expect(r.anonymous).toEqual([]);
      expect(r.lines[0]).toContain(`${H}2127 ${H}408`);
      expect(r.lines.join("\n")).not.toContain("先立案");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("`## Fixed` 而号是 0 ⇒ 点名「先立案」，并给建单出口（本脚本不替人按下去）", () => {
    const root = fragRoot({ "0-a14-kernel.md": "## Fixed\n\n- 条目\n" });
    try {
      const r = ticketReading({
        root,
        fragments: ["changelog.d/0-a14-kernel.md"],
      });
      expect(r.anonymousFixed).toEqual(["0-a14-kernel.md"]);
      const all = r.lines.join("\n");
      expect(all).toContain("0-a14-kernel.md");
      expect(all).toContain("先立案");
      // 命令只有一份实现（在 `issueAuthoring` 那两行里）⇒ 这一格只指路，不抄第二份。
      expect(all).toContain("建单的出口在下面那两行");
      expect(all).not.toContain("cnb issues create-issue");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("负控制①：段落不是 Fixed 的无号碎片**不报违规** —— §13.10.8 第 2 条那条 `0-` 出口照旧可用", () => {
    const root = fragRoot({ "0-ship-driver.md": "## Added\n\n- 条目\n" });
    try {
      const r = ticketReading({
        root,
        fragments: ["changelog.d/0-ship-driver.md"],
      });
      expect(r.anonymous).toEqual(["0-ship-driver.md"]);
      expect(r.anonymousFixed).toEqual([]);
      expect(r.lines.join("\n")).not.toContain("先立案");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("负控制②：首行读不到 ⇒ 不判段落，**不凭空指控**人没立案", () => {
    const root = fragRoot({});
    try {
      const r = ticketReading({
        root,
        fragments: ["changelog.d/0-not-on-disk.md"],
      });
      expect(r.anonymous).toEqual(["0-not-on-disk.md"]);
      expect(r.anonymousFixed).toEqual([]);
      expect(r.lines.join("\n")).not.toContain("先立案");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("号去重按出现顺序、非 `<号>-` 形态的文件不参与（README.md 没有号这一格可判）", () => {
    const root = fragRoot({
      "2070-a.md": "## Fixed\n\n- 条目\n",
      "2070-b.md": "## Added\n\n- 条目\n",
      "0-c.md": "## Fixed\n\n- 条目\n",
      "0-d.md": "## Added\n\n- 条目\n",
      "README.md": "# changelog.d —— CHANGELOG 碎片目录\n",
    });
    try {
      const r = ticketReading({
        root,
        fragments: [
          "changelog.d/2070-a.md",
          "changelog.d/2070-b.md",
          "changelog.d/0-c.md",
          "changelog.d/0-d.md",
          "changelog.d/README.md",
        ],
      });
      expect(r.numbers).toEqual([2070]);
      expect(r.anonymous).toEqual(["0-c.md", "0-d.md"]);
      expect(r.anonymousFixed).toEqual(["0-c.md"]);
      // 两份无号里只有一份是 Fixed：另一份要在话术上被明确排除，不然读者会以为全部碎片都违规。
      expect(r.lines.join("\n")).toContain("另 1 份无号碎片的段落不是");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("issueAuthoring：单子的两格身份（提单人 / 优先级）—— 是读数，不参与判决", () => {
  it("配了留痕 ⇒ 念出 `提单人:<短名>` 标签，优先级指回平台原生 --priority（本脚本不代填）", () => {
    const all = issueAuthoring({
      handle: "yuedu-win",
      platform: "linux",
      showExits: true,
    }).lines.join("\n");
    expect(all).toContain("提单人=yuedu-win");
    expect(all).toContain("标签 提单人:yuedu-win");
    expect(all).toContain("读数，不改退码");
    // 实测 `create-issue --labels` 不落地（回读是空）⇒ 出口必须是两条，而不是一条说了不算。
    expect(all).toContain("cnb issues create-issue");
    expect(all).toContain("--priority <P0|P1|P2|P3>");
    expect(all).toContain("cnb issues post-issue-labels");
    expect(all).toContain("--labels 提单人:yuedu-win");
    // 前缀是角色（谁提的），不是仓库名 —— 换仓库由 --repo 区分。
    expect(all).not.toContain("dev:");
  });

  it("Windows 且没配 ⇒ 点名要配，并给 `.env` 里那个键名与占位标签", () => {
    const r = issueAuthoring({
      handle: null,
      platform: "win32",
      root: "/checkout/one",
      showExits: true,
    });
    expect(r.required).toBe(true);
    const all = r.lines.join("\n");
    expect(all).toContain("Windows 开发者");
    expect(all).toContain("COMFYAPP_DEV_HANDLE");
    expect(all).toContain("--labels 提单人:<名称>");
    // 一台机器上多份并行检出时，「去 .env 里加一行」指不出是哪一份（那次改动 的现场），
    // 而整行缺失时下一动作是那一条命令 —— 两句都要把人带到能动的地方。
    expect(all).toContain("checkout");
    expect(all).toContain("env:init");
  });

  it("负控制：非 Windows 且调用方给了空值 ⇒ 不点名要求，但把取值链与出口都念出来", () => {
    /* `handle: null` 现在只可能来自装配层显式传空 —— 取值链保证给得出名字。
     * 这一格钉的是「不点名要求配」（本轮只管 Windows）+「照旧指得出能动的地方」。 */
    const r = issueAuthoring({ handle: null, platform: "linux" });
    expect(r.required).toBe(false);
    const all = r.lines.join("\n");
    expect(all).toContain("dev-handle.mjs");
    expect(all).toContain("COMFYAPP_DEV_HANDLE");
    expect(all).not.toContain("Windows 开发者按规范在");
  });

  it("两格都在场、又不缺单 ⇒ 只念身份那一行（出口每次都刷屏就没人看了）", () => {
    const r = issueAuthoring({
      handle: "yuedu-win",
      platform: "win32",
      showExits: false,
    });
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toContain("提单人=yuedu-win");
  });

  it("出口只教「怎么按对」，不出现任何跳过形态", () => {
    const all = issueAuthoring({
      handle: null,
      platform: "win32",
      showExits: true,
    }).lines.join("\n");
    expect(all).not.toContain("--no-verify");
    expect(all).not.toContain("--allow");
  });
});
