// ship 的取数判据（原 `tests/ship.test.ts` 第五批分片，用例体逐行搬移、不重排）：planCommands 与 deriveTitle。
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { deriveTitle, planCommands } from "../../scripts/ship/ship-core.mjs";

describe("planCommands：dry-run 打印的就是真跑时会执行的同一份 argv", () => {
  const st = {
    branch: "feat/x",
    sha: "abcdef1234567890",
    slug: "moon-read/comfy-app-t3",
    adds: ["src/a.ts"],
    hasMessage: true,
    merge: true,
    /* 远端名是**每台克隆机器自己的事实**（并行检出里实测见过 `cnb`，本检出是
     * `origin`，见 docs/audits/2026-10-12 R12-01），所以夹具故意给一个不是 `origin`
     * 的名字：计划里那一行必须用**解析出的**远端名 —— 写死 `origin` 时这一版在 push
     * 那一段就起不来，而 dry-run 照样打印得很漂亮：计划与执行两头都写着同一条错。 */
    remote: "cnb",
    baseBranch: "master",
  };

  it("逐条含命令本体，且平台调用一律带 -v（JSON 是唯一取数面）", () => {
    const plan = planCommands(st);
    expect(plan).toContain("git add -- src/a.ts");
    expect(plan).toContain("git push -u cnb feat/x");
    expect(plan.some((l) => l.includes("--base master --head feat/x"))).toBe(true);
    for (const line of plan.filter((l) => l.startsWith("cnb "))) {
      expect(line, `计划里这条 cnb 调用没带 -v：${line}`).toContain("-v");
    }
  });

  it("那次改动 封闭暂存面那一读在计划里：只在给了 --add 时出现", () => {
    /* dry-run 是给人的第一份说明书。执行面在 `git add` 与 `git commit` 之间多了一次
     * 暂存清单的读，计划里不写它，读者就会以为这两个动作之间没有收口 —— 而那个收口
     * 正是 那次改动 补上的东西。没给 `--add` 时那条路不判暂存面，计划里也不该有它。 */
    const withAdd = planCommands(st);
    expect(withAdd).toContain("git diff --cached --name-only -z");
    expect(withAdd.indexOf("git add -- src/a.ts")).toBeLessThan(
      withAdd.indexOf("git diff --cached --name-only -z"),
    );
    expect(withAdd.indexOf("git diff --cached --name-only -z")).toBeLessThan(
      withAdd.indexOf("git commit --message=<提交信息原文>"),
    );
    expect(planCommands({ ...st, adds: [] }).join("\n")).not.toContain("--cached");
  });

  it("那次改动/那次改动：--no-commit ⇒ 计划里没有 add / 暂存面 / commit，代之以一句跳过说明", () => {
    const plan = planCommands({ ...st, noCommit: true }).join("\n");
    expect(plan).not.toContain("git add -- src/a.ts");
    expect(plan).not.toContain("--cached");
    expect(plan).not.toContain("git commit --message=");
    expect(plan).toContain("--no-commit：跳过提交段");
    /* push 与平台段照旧：跳过的只是提交段，后面的链路原样走。 */
    expect(plan).toContain("git push -u cnb feat/x");
  });

  it("PR 处理人标签与独立回读成对出现，且只在配了留痕时进计划", () => {
    const plain = planCommands(st).join("\n");
    expect(plain).not.toContain("post-pull-labels");
    const withLabel = planCommands({ ...st, handle: "yuedu-win" }).join("\n");
    expect(withLabel).toContain("cnb pulls post-pull-labels");
    expect(withLabel).toContain("--labels 处理人:yuedu-win");
    // 回读不是可选步骤：只打不回读，dry-run 就把「回执即结论」教给读者。
    expect(withLabel).toContain("cnb pulls list-pull-labels");
    expect(withLabel.indexOf("post-pull-labels")).toBeLessThan(
      withLabel.indexOf("list-pull-labels"),
    );
  });

  it("领取 / 结束 / 列表三格只在各自旗标下进计划，且每条写动作后都有回读", () => {
    const plain = planCommands(st).join("\n");
    expect(plain).not.toContain("--claim");
    expect(plain).not.toContain("delete-issue-label");
    expect(plain).not.toContain("list-issues");

    const claim = planCommands({
      ...st,
      handle: "yuedu-win",
      claim: 2187,
    }).join("\n");
    expect(claim).toContain("cnb issues post-issue-labels");
    expect(claim).toContain("--labels 处理人:yuedu-win");
    expect(claim).toContain("--labels 参与人:yuedu-win");
    expect(claim).toContain("cnb issues post-issue-comment");
    // 两枚标签都打完才回读：两枚都看得见才念「已打上」。
    expect(claim.lastIndexOf("--labels 参与人:yuedu-win")).toBeLessThan(
      claim.lastIndexOf("get-issue"),
    );
    // 打标签与发评论之后各有一处独立回读（get-issue / list-issue-comments）。
    expect(claim.indexOf("post-issue-labels")).toBeLessThan(claim.lastIndexOf("get-issue"));
    expect(claim.indexOf("post-issue-comment")).toBeLessThan(
      claim.lastIndexOf("list-issue-comments"),
    );

    const release = planCommands({
      ...st,
      handle: "yuedu-win",
      release: 2188,
    }).join("\n");
    expect(release).toContain("cnb issues post-issue-comment");
    expect(release).toContain("cnb issues delete-issue-label");
    expect(release).toContain("--name 处理人:yuedu-win");
    // 先评论、再撤标签：反过来的顺序会把「结束」这句话丢掉。
    expect(release.indexOf("post-issue-comment")).toBeLessThan(
      release.indexOf("delete-issue-label"),
    );

    const list = planCommands({
      ...st,
      handle: "yuedu-win",
      claims: true,
    }).join("\n");
    expect(list).toContain("cnb issues list-issues");
    expect(list).toContain("--labels 处理人:yuedu-win");
    expect(list).toContain("--state open");
  });

  it("合并那一行只在 merge 为真时出现（默认不合并这条纪律的自证）", () => {
    expect(planCommands(st).some((l) => l.includes("merge-pull"))).toBe(true);
    expect(planCommands({ ...st, merge: false }).some((l) => l.includes("merge-pull"))).toBe(false);
  });

  it("建分支与清分支那两跳同样只在旗标下出现，且清分支的**回读**也在计划里", () => {
    /* 默认那份计划里两条都不该有 —— 「不给旗标就出现在计划里」意味着 dry-run 教的
     * 执行面比人请求过的大。 */
    const plain = planCommands(st).join("\n");
    expect(plain).not.toContain("git checkout -b");
    expect(plain).not.toContain("branch -D");
    const made = planCommands({ ...st, createBranch: "feat/new" }).join("\n");
    expect(made).toContain("git checkout -b feat/new");
    const cleaned = planCommands({ ...st, cleanBranch: true });
    expect(cleaned).toContain("git push cnb --delete feat/x");
    expect(cleaned).toContain("git ls-remote --heads cnb feat/x");
    expect(cleaned).toContain("git branch -D feat/x");
    expect(cleaned).toContain("git show-ref --verify --quiet refs/heads/feat/x");
    /* 远端名用解析出来的那个（夹具里是 cnb），写死 origin 就是两头一起错。 */
    expect(cleaned.join("\n")).not.toContain("origin --delete");
  });

  it("计划里的碎片那一查与执行面同形（取并的两条，不是那条已经没人跑的 ls-files）", () => {
    /* `planCommands` 是抄本，抄本会过期：那次改动 把执行面从 `git ls-files changelog.d`
     * （数出整个目录 118 份 ⇒ 那条守卫恒真）改成「分支相对主干已提交的 ∪ 还没提交的」
     * 之后，计划里那一行还停在旧取数面上。dry-run 是给人的第一份说明书，
     * 它写着一件不存在的查询，就把错的取数面教给了读者。 */
    const plan = planCommands(st);
    expect(plan).toContain("git diff --name-only cnb/master...HEAD -- changelog.d");
    expect(plan).toContain("git status --porcelain -- changelog.d");
    expect(plan.join("\n")).not.toContain("git ls-files");
    /* 带斜杠的主干名（往 release 线开 PR）不能被拼成 `cnb/release`。 */
    expect(
      planCommands({
        ...st,
        remote: "cnb",
        baseBranch: "release/2026-10",
      }).some((l) => l.includes("git diff --name-only cnb/release/2026-10...HEAD")),
    ).toBe(true);
  });

  it("--diagnose / --new-issue 的计划各自只在自己的旗标下出现", () => {
    /* 默认那份计划里两格都不该有：`--diagnose` 是额外读的一格，`--new-issue` 是
     * 伸手建单 —— 出现在默认计划里，dry-run 教的执行面就比人请求的大。 */
    const plain = planCommands(st).join("\n");
    expect(plain).not.toContain("get-build-stage");
    expect(plain).not.toContain("create-issue");

    expect(planCommands({ ...st, diagnose: true }).join("\n")).toContain(
      "cnb build get-build-stage",
    );
    const made = planCommands({
      ...st,
      handle: "yuedu-win",
      newIssue: true,
    }).join("\n");
    expect(made).toContain("cnb issues create-issue");
    expect(made).toContain("--labels 提单人:yuedu-win");
    // 标签只能建完之后按（create-issue --labels 实测不落地）。
    expect(made.indexOf("create-issue")).toBeLessThan(made.indexOf("post-issue-labels"));
    expect(made.indexOf("post-issue-labels")).toBeLessThan(made.indexOf("get-issue"));
  });

  it("那次改动：--fetch-issue 的三条读命令只在它的旗标下进计划", () => {
    const plain = planCommands(st).join("\n");
    expect(plain).not.toContain("get-imgs");
    const plan = planCommands({ ...st, fetchIssue: 3965 }).join("\n");
    expect(plan).toContain("cnb issues get-issue --repo moon-read/comfy-app-t3 --number 3965 -v");
    expect(plan).toContain("cnb issues list-issue-comments");
    expect(plan).toContain("cnb issues get-imgs");
  });

  it("对账：计划里的「模块+工具」对 ⇄ 源码里真实调用的，必须同集合", () => {
    /* `planCommands` 是命令清单的第二份抄本 —— 正是要避免的形态，故与真执行面逐条对账：任何一侧新增/改名
     * 而另一侧没跟，这条就红。只比「模块 + 工具」对（参数值含 `<tmp>` / `…` 占位，逐字比会脆）。取数面是
     * `scripts/ship*.mjs` 整族 + `ci-build-readout.mjs`（`--diagnose` 与它共用取数）：只读单份会抓 0 条 ⇒ 两侧空集恒绿，前置断言拦这个。 */
    /* 那次改动 起 ship 族归入 `scripts/ship/`，`ci-build-readout.mjs` 归入 `scripts/ci/`：
     * 取数面按域目录各取一份再拼接，过滤口径不变。 */
    const scriptsDir = path.resolve(__dirname, "../../scripts");
    const shipDir = path.join(scriptsDir, "ship");
    /* `ship-ga-logs-cnb.mjs` 是 `--gh-logs`（与主流程互斥的单件动作）的站内读回层：
     * 它的 cnb 调用不进主流程的 `--dry-run` 计划（那一条由 `runGhLogs` 自己念），
     * 所以不在这本「计划 ⇄ 执行」账的提取面里。排除它而不是给它编一条不会拨的
     * 旗标 —— 后者正是这条判据要防的「两处各写一遍」。 */
    const src = [
      ...readdirSync(shipDir)
        .filter((f) => /^ship.*\.mjs$/.test(f) && f !== "ship-ga-logs-cnb.mjs")
        .map((f) => `ship/${f}`),
      "ci/ci-build-readout.mjs",
    ]
      .map((f) => readFileSync(path.join(scriptsDir, f), "utf8"))
      .join("\n");
    /** 从 `cnbJson(run, ["pulls", "post-pull", …])` 里抽出前两个字符串。 */
    const called = new Set<string>();
    for (const m of src.matchAll(
      /cnbJson\(run,\s*\[\s*"(?<module>\w+)"\s*,\s*"(?<tool>[\w-]+)"/g,
    )) {
      called.add(`${m.groups?.["module"] ?? ""} ${m.groups?.["tool"] ?? ""}`);
    }
    const planned = new Set<string>();
    /* 两个显式动作**都拨上**才是「源码里可能伸手的全部集合」：`--merge` 与
     * `--close-issue` 各自的命令都只在对应旗标下进计划（默认那份是子集）。
     * 只拨一个的话，另一格新增的调用会在这条对账里被漏看 —— 而这条对账的存在
     * 理由恰恰是「计划与执行两头一起错时没人响」。`--diagnose` / `--new-issue`
     * 与领取那三格同理：它们的读 / 写命令只在各自旗标下出现。 */
    for (const line of planCommands({
      ...st,
      merge: true,
      closeIssue: true,
      handle: "yuedu-win",
      claim: 2187,
      release: 2188,
      claims: true,
      newIssue: true,
      comment: true,
      diagnose: true,
      prBodyFile: true,
      fetchIssue: 3965,
      screenshotReply: 5191,
      status: true,
    })) {
      const m = /^cnb (?<module>\w+) (?<tool>[\w-]+)/.exec(line);
      if (m) {
        planned.add(`${m.groups?.["module"] ?? ""} ${m.groups?.["tool"] ?? ""}`);
      }
    }
    // 前置断言：提取本身要真的抓到东西（正则写漂会让两侧都成空集、于是恒绿）。
    expect(called.size, "从源码里一条 cnb 调用都没抽到 ⇒ 提取正则坏了").toBeGreaterThan(0);
    expect(planned).toEqual(called);
  });
});

describe("deriveTitle：PR 标题与主干那一行该取自哪一笔", () => {
  it("① 分支相对主干的第一笔非常规提交 —— 合并节点与补碎片那一笔都不算", () => {
    /* 实测代价（主干上留着两条坏行）：标题取 `git log -1 --pretty=%s`，于是
     * 「先把 master 合进来再 `pnpm ship --merge`」把主干那一行写成
     * `Merge branch 'master' into fix/…`（那次改动），而「最后补一笔碎片」把它写成
     * `docs(changelog): 碎片按合流后的实际落地面重写`（那次改动）——
     * 两条都不描述这次变更，squash 之后读者只能看到一个与内容无关的标题。 */
    expect(
      deriveTitle({
        subjects: ["fix(ship): 主体的那一笔", "docs(changelog): 补碎片", "test: 加一条反向样本"],
        head: "Merge branch 'master' into fix/x",
      }),
    ).toEqual({ title: "fix(ship): 主体的那一笔", source: "branch-first" });
  });

  it("② 人显式给的 `--title` 压过一切推导", () => {
    expect(
      deriveTitle({
        subjects: ["fix(a): 一笔"],
        head: "fix(a): 一笔",
        explicit: "feat(b): 这整条 PR 是一件更大的事",
      }),
    ).toEqual({
      title: "feat(b): 这整条 PR 是一件更大的事",
      source: "flag",
    });
  });

  it("③ 分支上没有非常规提交时退回 HEAD，两处都空就是空 —— 不许编一个", () => {
    expect(deriveTitle({ subjects: [], head: "fix(c): 只有这一笔" })).toEqual({
      title: "fix(c): 只有这一笔",
      source: "head",
    });
    /* `subjects` 里塞合并节点是调用方的责任（`--no-merges`），这里不重复判；
     * 但两处都取不到时必须交回空串 —— 空标题会被调用方按「没跑起来」处理，
     * 而不是把 `--title ""` 发给平台建出一个没有标题的 PR。 */
    expect(deriveTitle({ subjects: [], head: "" })).toEqual({
      title: "",
      source: "none",
    });
    expect(deriveTitle({ subjects: ["  "], head: "" })).toEqual({
      title: "",
      source: "none",
    });
  });

  it("那次改动：复用平台上改过标题的 PR ⇒ 平台现标题插到 branch-first 之前", () => {
    /* 优先级是 `--title` > **平台现标题** > branch-first：平台上那条标题是最新的人意图，
     * 而 branch-first 只描述**第一笔**提交。给 `--title` 时平台那个仍要退位（人以显式旗标为准）。 */
    expect(
      deriveTitle({
        subjects: ["fix(ship): 第一笔"],
        head: "fix(ship): 第一笔",
        platform: "feat(ship): 评审后改的方向",
      }),
    ).toEqual({
      title: "feat(ship): 评审后改的方向",
      source: "platform",
    });
    expect(
      deriveTitle({
        subjects: ["fix(ship): 第一笔"],
        head: "fix(ship): 第一笔",
        explicit: "feat(x): 人给的",
        platform: "feat(ship): 平台上那版",
      }),
    ).toEqual({ title: "feat(x): 人给的", source: "flag" });
    /* 平台那个没给到 / 是空串 ⇒ 照原样退回 branch-first，不是退回 none。 */
    expect(
      deriveTitle({
        subjects: ["fix(ship): 第一笔"],
        head: "fix(ship): 第一笔",
        platform: "  ",
      }),
    ).toEqual({ title: "fix(ship): 第一笔", source: "branch-first" });
  });
});
