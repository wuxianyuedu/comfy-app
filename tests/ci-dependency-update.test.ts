/**
 * 依赖升级候选的形态判据（ISSUE #5425）：钉住「一包一行不漏 / 非 major 才进 pnpm 组 /
 * cargo 侧认 Updating 行 / 分组顺序」与两条实现约束 —— **写失败只重试一次**
 * （多了会堆 PR）、**workflow 的令牌面不许被写宽**。
 *
 * 真正的执行者是每周那一趟 `.github/workflows/dependency-updates.yml`；
 * 本文件判形状，判不了「今天有没有新版本」。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { asRecord } from "~/lib/is-record";

import {
  applyNpmCandidates,
  beijingDate,
  blockedIssueBody,
  blockedIssueTitle,
  branchName,
  cargoCandidates,
  depKindOf,
  groupCandidates,
  majorOf,
  npmCandidates,
  prBody,
  prTitle,
} from "../scripts/ci/ci-dependency-update-model.mjs";
import { fileBlockedIssue } from "../scripts/ci/ci-dependency-update-blocked-issue.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const WORKFLOW = readFileSync(
  path.join(ROOT, ".github", "workflows", "dependency-updates.yml"),
  "utf8",
);
const MODEL_SOURCE = readFileSync(
  path.join(ROOT, "scripts", "ci", "ci-dependency-update-model.mjs"),
  "utf8",
);
const PR_SOURCE = readFileSync(
  path.join(ROOT, "scripts", "ci", "ci-dependency-update-pr.mjs"),
  "utf8",
);
const GIT_SOURCE = readFileSync(
  path.join(ROOT, "scripts", "ci", "ci-dependency-update-git.mjs"),
  "utf8",
);

describe("pnpm 侧候选（npmCandidates）", () => {
  const raw = {
    lodash: {
      current: "4.17.20",
      latest: "4.17.21",
      dependents: [{ type: "dependencies", name: "app" }],
    },
    vitest: {
      current: "4.0.0",
      latest: "4.1.2",
      dependents: [{ type: "devDependencies", name: "app" }],
    },
    next: {
      current: "16.4.6",
      latest: "17.0.1",
      dependents: [{ type: "dependencies", name: "app" }],
    },
    unchanged: {
      current: "1.0.0",
      latest: "1.0.0",
      dependents: [{ type: "dependencies", name: "app" }],
    },
  };

  it("收非 major 的、丢掉已是最新与 major 跳变", () => {
    const names = npmCandidates(raw).map((item) => item.name);
    expect(names).toEqual(["lodash", "vitest"]);
  });

  it("按 dependents 的形状分 dev / prod，认不出就按 prod 算", () => {
    const byName = new Map(npmCandidates(raw).map((item) => [item.name, item.kind]));
    expect(byName.get("vitest")).toBe("dev");
    expect(byName.get("lodash")).toBe("prod");
    expect(depKindOf({})).toBe("prod");
    expect(depKindOf({ dependents: [{ type: "devDependencies" }] })).toBe("dev");
    expect(depKindOf({ dependents: [{ type: "devDependencies" }, { type: "dependencies" }] })).toBe(
      "prod",
    );
  });

  it("版本串取主版本：前缀 / 精确 / 缺字段都不抛", () => {
    expect(majorOf("^1.2.3")).toBe("1");
    expect(majorOf("=16.4.6")).toBe("16");
    expect(majorOf("")).toBe("");
    expect(npmCandidates(null)).toEqual([]);
  });

  it("行不是对象、dependents 的元素不是对象时按 prod 算（收窄不吃 any）", () => {
    /* `JSON.parse` 出来的东西是 `any`：`null` 行、字符串行、`dependents` 里塞了
     * 非对象元素 —— 三种形状都必须走到「认不出就按 prod」那条主路，而不是抛。
     * 这三条钉的是 `asRecord()` 收窄之后的形状（ISSUE #5539）。 */
    expect(depKindOf(null)).toBe("prod");
    expect(depKindOf("not-an-object")).toBe("prod");
    expect(depKindOf({ dependents: [null, "devDependencies", { type: "devDependencies" }] })).toBe(
      "dev",
    );
    expect(depKindOf({ dependents: "devDependencies" })).toBe("prod");
    expect(npmCandidates({ lodash: null, semver: "1.0.0" })).toEqual([]);
  });
});

describe("cargo 侧候选（cargoCandidates）", () => {
  const output = [
    "    Updating crates.io index",
    "    Updating serde v1.0.200 -> v1.0.219",
    "    Updating tauri v2.0.0 -> v2.1.3",
    "      Adding newdep v0.1.0",
    "    Updating same v1.2.3 -> v1.2.3",
  ].join("\n");

  it("只认 Updating 行，同一版本的空更新丢掉", () => {
    expect(cargoCandidates(output)).toEqual([
      { name: "serde", current: "1.0.200", target: "1.0.219" },
      { name: "tauri", current: "2.0.0", target: "2.1.3" },
    ]);
  });

  it("不是 Updating 形状的行一条都不认（不猜）", () => {
    expect(cargoCandidates("Adding x v1.0.0\nDownloaded y v2.0.0")).toEqual([]);
    expect(cargoCandidates("")).toEqual([]);
  });

  it("命名组取不到（正则改了 / 组名对不上）时跳过而不是产出 undefined", () => {
    /* 命名组的字段在 TS 侧是可选的（`m.groups?.name` 可能缺席）；旧实现用一次
     * 对象整体类型断言把这条路封死，现在改成逐字段判空 —— 这条钉「缺席就跳过」，
     * 免得下一次改正则时悄悄推出 `{ name: undefined }` 这种候选（ISSUE #5539）。 */
    expect(cargoCandidates("    Updating serde v1.0.200 -> v1.0.219")).toEqual([
      { name: "serde", current: "1.0.200", target: "1.0.219" },
    ]);
    expect(cargoCandidates("    Updating  -> ")).toEqual([]);
  });
});

describe("分组（groupCandidates）", () => {
  it("空集不出组：0 项不是「一条空 PR」", () => {
    expect(groupCandidates({})).toEqual([]);
    expect(groupCandidates({ npm: [], cargo: [] })).toEqual([]);
  });

  it("固定顺序 dev → prod → tauri(npm) → cargo，组名与 renovate.json 对得上", () => {
    const groups = groupCandidates({
      npm: [
        { name: "a", current: "1.0.0", target: "1.1.0", kind: "prod" },
        { name: "b", current: "1.0.0", target: "1.1.0", kind: "dev" },
        { name: "@tauri-apps/api", current: "2.12.4", target: "2.13.0", kind: "prod" },
      ],
      cargo: [{ name: "serde", current: "1.0.0", target: "1.0.1" }],
    });
    expect(groups.map((group) => group.key)).toEqual([
      "pnpm-dev-deps",
      "pnpm-deps",
      "tauri-npm",
      "cargo-src-tauri",
    ]);
    // tauri 族不许落进 dev/prod 组（壳与前端共用一套 IPC 契约，要一起抬）。
    const prodNames = (groups[1]?.candidates ?? []).map((item) => item.name);
    expect(prodNames).toEqual(["a"]);
    /* `JSON.parse` 返回 `any` ⇒ 先收成宽松对象视图再取字段：读的是「truthy 对象视图」
     * 这个唯一出口（`~/lib/is-record` 的 `asRecord`），不是往 any 上直接查成员
     * （`no-unsafe-member-access` / `no-unsafe-assignment` 要的正是这个形状）。 */
    const renovate = asRecord(JSON.parse(readFileSync(path.join(ROOT, "renovate.json"), "utf8")));
    const packageRules = renovate?.["packageRules"];
    const ruleList: Array<unknown> = Array.isArray(packageRules) ? packageRules : [];
    const groupNames = ruleList.map((rule) => asRecord(rule)?.["groupName"]);
    for (const group of groups) {
      expect(groupNames).toContain(group.groupName);
    }
  });
  it("按实际包名匹配 npm: 别名并保留别名前缀，不误改同名依赖", () => {
    const pkg: {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    } = {
      dependencies: {
        "@typescript/native": "npm:typescript@^7.0.2",
        lodash: "~4.17.20",
      },
      devDependencies: {
        typescript: "npm:@typescript/typescript6@^6.0.2",
      },
    };
    const changed = applyNpmCandidates(pkg, [
      { name: "typescript", target: "7.1.2" },
      { name: "lodash", target: "4.17.21" },
    ]);
    expect(changed).toEqual(["@typescript/native", "lodash"]);
    expect(pkg.dependencies["@typescript/native"]).toBe("npm:typescript@^7.1.2");
    expect(pkg.dependencies["lodash"]).toBe("~4.17.21");
    expect(pkg.devDependencies["typescript"]).toBe("npm:@typescript/typescript6@^6.0.2");
  });

  it("普通依赖保持原有的 ^ / ~ 前缀", () => {
    const pkg = { dependencies: { lodash: "^4.17.20", react: "19.0.0" } };
    const changed = applyNpmCandidates(pkg, [
      { name: "lodash", target: "4.17.21" },
      { name: "react", target: "19.1.0" },
    ]);
    expect(changed).toEqual(["lodash", "react"]);
    expect(pkg.dependencies.lodash).toBe("^4.17.21");
    expect(pkg.dependencies.react).toBe("19.1.0");
  });
});

describe("分支名 / 标题 / 正文", () => {
  const group = {
    key: "pnpm-deps",
    groupName: "pnpm dependencies (non-major)",
    kind: "npm" as const,
    heading: "pnpm 生产依赖（非 major）",
    candidates: [{ name: "lodash", current: "4.17.20", target: "4.17.21", kind: "prod" as const }],
  };

  it("分支名 = 组 + 排班日（同一周重跑覆盖同一条分支）", () => {
    expect(branchName("pnpm-deps", "2026-12-01")).toBe("chore/deps-pnpm-deps-2026-12-01");
    expect(prTitle(group, "2026-12-01")).toBe(
      "chore(deps): pnpm 生产依赖（非 major） 1 项更新（2026-12-01）",
    );
  });

  it("正文带表格、复算命令与「不自动合并」", () => {
    const body = prBody({ group, date: "2026-12-01" });
    expect(body).toContain("| `lodash` | `4.17.20` | `4.17.21` |");
    expect(body).toContain("pnpm check:deps-freshness");
    expect(body).toContain("不自动合并");
  });

  it("cargo 组的复算命令是 cargo 那一条", () => {
    const body = prBody({
      group: { ...group, kind: "cargo", heading: "cargo（src-tauri）" },
      date: "2026-12-01",
    });
    expect(body).toContain("cargo update --dry-run");
  });

  it("日期按北京时间取（排班表同一张表）", () => {
    expect(beijingDate(new Date("2026-11-30T20:00:00Z"))).toBe("2026-12-01");
  });

  it("「没能开 PR」的单点名缺哪一枚令牌", () => {
    const body = blockedIssueBody({ reasons: ["`CNB_TOKEN` 缺席"] });
    expect(body).toContain("CNB_TOKEN");
    expect(body).toContain("repo-pr:rw");
  });

  it("非令牌失败的正文不再写死令牌配置", () => {
    const body = blockedIssueBody({ reasons: ["pnpm-deps：cargo update 退 1"] });
    expect(body).toContain("cargo update 退 1");
    expect(body).not.toContain("repo-pr:rw");
  });
});

describe("失败单幂等与动态标题", () => {
  type FakeResponse = { json: () => Promise<unknown>; ok: boolean; status: number };
  type FakeFetch = (url: string, init?: RequestInit) => Promise<FakeResponse>;
  type FetchCall = { init: RequestInit | undefined; url: string };
  const parseBody = (call: FetchCall | undefined) => {
    const body = call?.init?.body;
    return typeof body === "string" ? asRecord(JSON.parse(body)) : null;
  };

  it("标题按 reasons 动态生成：只有缺令牌才写「缺 CNB 侧令牌」", () => {
    expect(blockedIssueTitle(["`CNB_TOKEN` 缺席（这一格要在 CNB 源库推分支 / 开 PR）"])).toBe(
      "dependency-updates: 候选 PR 开不出来（缺 CNB 侧令牌）",
    );
    const other = blockedIssueTitle(["pnpm-deps：cargo update 退 1"]);
    expect(other).toContain("pnpm-deps：cargo update 退 1");
    expect(other).not.toContain("缺 CNB 侧令牌");
    expect(blockedIssueTitle([])).toBe("dependency-updates: 候选 PR 开不出来");
    const long = blockedIssueTitle(["x".repeat(60)]);
    expect(long).toContain("…");
    expect(long).not.toContain("x".repeat(40));
  });

  it("已有同族 open 单时追加评论，跳过 PR 条目且不新建单", async () => {
    const calls: Array<FetchCall> = [];
    const fetchImpl: FakeFetch = (url, init) => {
      calls.push({ url, init });
      if (url.includes("/issues?")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve([
              {
                number: 99,
                title: "dependency-updates: 候选 PR 开不出来（缺 CNB 侧令牌）",
                pull_request: {},
              },
              { number: 13, title: "dependency-updates: 候选 PR 开不出来（缺 CNB 侧令牌）" },
            ]),
        });
      }
      return Promise.resolve({ ok: true, status: 201, json: () => Promise.resolve({}) });
    };
    const written = await fileBlockedIssue({
      reasons: ["pnpm-deps：git push 退 1"],
      ghRepo: "o/r",
      runUrl: "https://example.test/run/1",
      token: "gh-token",
      fetchImpl,
    });
    expect(written).toBe(true);
    expect(calls.map((call) => call.url)).toEqual([
      "https://api.github.com/repos/o/r/issues?state=open&labels=dependencies&per_page=100",
      "https://api.github.com/repos/o/r/issues/13/comments",
    ]);
    const comment = parseBody(calls[1]);
    expect(comment?.["body"]).toContain("git push 退 1");
  });

  it("没有同族 open 单时按动态标题新建", async () => {
    const calls: Array<FetchCall> = [];
    const fetchImpl: FakeFetch = (url, init) => {
      calls.push({ url, init });
      if (url.includes("/issues?")) {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([]) });
      }
      return Promise.resolve({
        ok: true,
        status: 201,
        json: () => Promise.resolve({ number: 21 }),
      });
    };
    const written = await fileBlockedIssue({
      reasons: ["pnpm-deps：cargo update 退 1"],
      ghRepo: "o/r",
      runUrl: undefined,
      token: "gh-token",
      fetchImpl,
    });
    expect(written).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url).toBe("https://api.github.com/repos/o/r/issues");
    const posted = parseBody(calls[1]);
    expect(posted?.["title"]).toBe(
      "dependency-updates: 候选 PR 开不出来（pnpm-deps：cargo update 退 1）",
    );
    expect(posted?.["labels"]).toEqual(["dependencies"]);
  });

  it("查重失败时不新建，避免重复单", async () => {
    const calls: Array<FetchCall> = [];
    const fetchImpl: FakeFetch = (url, init) => {
      calls.push({ url, init });
      return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
    };
    const written = await fileBlockedIssue({
      reasons: ["`CNB_TOKEN` 缺席"],
      ghRepo: "o/r",
      runUrl: undefined,
      token: "gh-token",
      fetchImpl,
    });
    expect(written).toBe(false);
    expect(calls).toHaveLength(1);
  });
});

describe("实现约束", () => {
  it("模型层不另立分组表（唯一出处是 renovate.json）", () => {
    // 分组口径只能是「读 renovate.json」那一句话，不许在模型层里再写一张 package→group 表。
    expect(MODEL_SOURCE).toContain("renovate.json");
    expect(MODEL_SOURCE).not.toContain("matchPackageNames");
    expect(MODEL_SOURCE).not.toContain("readFileSync");
  });

  it("workflow 的令牌面只许读代码 + 写镜像仓 issue（不写代码、不开 PR 用内置 token）", () => {
    const permissions =
      /permissions:\n(?<body>(?: {2}\S.*\n)+)/.exec(WORKFLOW)?.groups?.["body"] ?? "";
    expect(permissions).toContain("contents: read");
    expect(permissions).toContain("issues: write");
    expect(permissions).not.toContain("contents: write");
    expect(permissions).not.toContain("pull-requests: write");
  });

  /* ISSUE #5535：删掉 `shell:` 之后「Windows 上起得来」这件事必须有另一个答案。
   * 判据钉两层：
   *   ① 编排层 `run()` 走 `resolveCommandInvocation` 并**给出检出根**（那只开关才会
   *      去问 `node_modules/.bin` 里那份垫片指向哪儿）；
   *   ② 整个文件里**一处 `shell` 选项都没有** —— 修 EINVAL 的办法不是把 shell 加回来
   *      （那是 `spawn-shell-scan.mjs` 明令禁止的形态：DEP0190 + 参数不转义）。
   * 反向复算：把 `mjsBinRoot` 摘掉，① 当场红；把 `shell: true` 加回去，② 当场红。 */
  it("run() 经 resolveCommandInvocation 解析命令形态，且给出检出根（ISSUE #5535）", () => {
    expect(GIT_SOURCE).toContain("resolveCommandInvocation(");
    expect(GIT_SOURCE).toContain("mjsBinRoot: ROOT");
  });

  it("编排层不开 shell（修 EINVAL 不许靠 shell: true）", () => {
    /* 只判选项键：正文里出现 `shell` 这个词（比如注释讲「不开 shell」）不算违例。 */
    const shellOption = /^\s*shell\s*:/m.exec(PR_SOURCE);
    expect(shellOption).toBeNull();
    expect(/^\s*shell\s*:/m.exec(GIT_SOURCE)).toBeNull();
  });

  it("提交自带 bot 身份（GitHub 托管 runner 没有全局 git 身份）", () => {
    expect(GIT_SOURCE).toContain("user.name=github-actions[bot]");
    expect(GIT_SOURCE).toContain(
      "user.email=41898282+github-actions[bot]@users.noreply.github.com",
    );
    expect(GIT_SOURCE).toContain('verb === "commit"');
  });

  it("workflow 走镜像令牌开 PR（源库侧），不是内置 token", () => {
    expect(WORKFLOW).toContain("secrets.CNB_MIRROR_TOKEN");
    expect(WORKFLOW).toContain("secrets.CNB_PULL_REQUEST_TOKEN");
    expect(WORKFLOW).toContain("ci-dependency-update-pr.mjs");
    expect(WORKFLOW).toContain("schedule:");
    expect(PR_SOURCE).toContain('io.env["CNB_PULL_REQUEST_TOKEN"] ?? token');
  });

  it("workflow 检出取全量历史（pre-commit 的来源锚要解析历史提交）", () => {
    expect(WORKFLOW).toContain("fetch-depth: 0");
    expect(WORKFLOW).not.toContain("fetch-depth: 1");
  });

  it("候选分支从基线切出并推到 CNB 源库（GitHub 检出的 origin 是镜像仓）", () => {
    expect(PR_SOURCE).toContain('["rev-parse", "HEAD"]');
    expect(GIT_SOURCE).toContain('["checkout", "-B", branch, baseSha]');
    expect(GIT_SOURCE).toContain("https://cnb.cool/${slug}.git");
    expect(GIT_SOURCE).not.toContain('"push", ["--force", "origin"');
  });

  it("先切基线分支再改依赖（上一组的提交已占着工作区，顺序反了 checkout 会退 1）", () => {
    const checkoutAt = PR_SOURCE.indexOf("checkoutBranch(branch, baseSha)");
    const applyAt = PR_SOURCE.indexOf("applyGroup({ group })");
    expect(checkoutAt).toBeGreaterThanOrEqual(0);
    expect(applyAt).toBeGreaterThan(checkoutAt);
  });

  it("重跑同日 workflow 时按 head 复用已有开放 PR，不重复建", () => {
    expect(PR_SOURCE).toContain("pulls?state=open&page=1&page_size=100");
    expect(PR_SOURCE).toContain("findPullForBranch(listed.json, head)");
    expect(PR_SOURCE).toContain("已有开放 PR");
  });

  it("改完 lockfile 后同步安装记录（pre-commit 依赖新鲜度判据要它）", () => {
    expect(PR_SOURCE).toContain('["install", "--lockfile-only"]');
    expect(PR_SOURCE).toContain('["install", "--frozen-lockfile"]');
  });
});
