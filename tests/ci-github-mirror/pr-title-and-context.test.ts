// ci-github-mirror-push 的判据（原 `tests/ci-github-mirror-push.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：PR 标题回读与 resolveContext。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_REPO, resolveContext } from "../../scripts/ci/ci-github-mirror-push.mjs";
import {
  buildRunName,
  MANUAL_PR_MARKER,
  normalizeRunTitle,
  pullTitleArgs,
  readPullTitle,
  resolvePrTitle,
  RUN_TITLE_LIMIT,
} from "../../scripts/ci/ci-mirror-payload.mjs";
import { TOKEN, SHA, okEnv, gitOk } from "../helpers/ci-mirror-push-fixtures";

const HASH = "#";

/** PR 标题那一格：run 列表的可读性（`pr-gate.yml` 的 run-name）。
 *
 *  GitHub 侧的真渲染在本地跑不出来 ⇒ 这里钉的是**本仓那一侧**能钉的部分：
 * 归一口径、缺标题的回落、超长截断、以及 workflow 与 `buildRunName` 的**同形契约**。 */
describe("PR 标题（ci-mirror-payload）", () => {
  it("normalizeRunTitle：控制字符→空格、空白折叠、去首尾；非字符串回空串", () => {
    /* 换行 / 制表符落进 run 标题只会把同一句读成好几行 ⇒ 一律压成单行。 */
    expect(normalizeRunTitle("fix(ci): run 标题\n带上\tPR 标题")).toBe(
      "fix(ci): run 标题 带上 PR 标题",
    );
    /* 控制字符先换空格再折叠 —— 反过来会粘成 `ab`，那是改写内容而不是排版。 */
    expect(normalizeRunTitle("a\u0007b")).toBe("a b");
    expect(normalizeRunTitle(`  ${HASH}3156 · 中文 (括号)  `)).toBe(`${HASH}3156 · 中文 (括号)`);
    expect(normalizeRunTitle(undefined)).toBe("");
    expect(normalizeRunTitle(null)).toBe("");
    expect(normalizeRunTitle("   \n\t ")).toBe("");
    /* `(`、`#`、中文都是普通字符：不转义、不删改（run-name 是表达式插值，不是再解析一遍的 YAML）。 */
    expect(normalizeRunTitle(`fix(${HASH}3156): 标题 (mirror)`)).toBe(
      `fix(${HASH}3156): 标题 (mirror)`,
    );
  });

  it("normalizeRunTitle：超长截到 RUN_TITLE_LIMIT（含省略号），边界前后各留一例", () => {
    const exact = "标".repeat(RUN_TITLE_LIMIT);
    expect(normalizeRunTitle(exact)).toBe(exact);
    expect(normalizeRunTitle(`${exact}超`)).toBe(`${"标".repeat(RUN_TITLE_LIMIT - 1)}…`);
    expect(normalizeRunTitle(`${exact}超`).length).toBe(RUN_TITLE_LIMIT);
    /* 前缀 + 标题 + ` · ` + 40 位 sha 必须落在 run-name 的 256 上限之内。 */
    const preview = buildRunName({ prNumber: "3156", sha: SHA, title: `${exact}超` });
    expect(preview.length).toBeLessThan(256);
    /* sha 放在末尾、不截断：回读格靠整 sha 子串认领本跑。 */
    expect(preview.endsWith(SHA)).toBe(true);
  });

  it("readPullTitle：只认 `data.title` 的字符串；缺键 / 非字符串 ⇒ 空串（不编标题）", () => {
    expect(readPullTitle({ data: { title: "fix(ci): 标题" } })).toBe("fix(ci): 标题");
    expect(readPullTitle({ data: { title: "  a\n b  " } })).toBe("a b");
    expect(readPullTitle({ data: {} })).toBe("");
    expect(readPullTitle({ data: { title: 42 } })).toBe("");
    expect(readPullTitle({})).toBe("");
    expect(readPullTitle(null)).toBe("");
  });

  it("pullTitleArgs：与 ship 那一族的 get-pull 形状一致（-v 才是带 data.title 的应答）", () => {
    expect(pullTitleArgs("root/comfy-app", "2649")).toEqual([
      "pulls",
      "get-pull",
      "--repo",
      "root/comfy-app",
      "--number",
      "2649",
      "-v",
    ]);
  });

  it("buildRunName：有标题 `PR #n · 标题 · sha`；没标题回落到老格式 `PR #n · sha`", () => {
    expect(buildRunName({ prNumber: "3156", sha: SHA, title: "fix(ci): 本跑在修什么" })).toBe(
      `PR ${HASH}3156 · fix(ci): 本跑在修什么 · ${SHA}`,
    );
    /* 缺失 / 空串都退回老格式 —— 不会出现 `PR 那次改动 ·  · sha` 这种空标题。 */
    expect(buildRunName({ prNumber: "3156", sha: SHA })).toBe(`PR ${HASH}3156 · ${SHA}`);
    expect(buildRunName({ prNumber: "3156", sha: SHA, title: "   " })).toBe(
      `PR ${HASH}3156 · ${SHA}`,
    );
    /* 带上 CNB 源分支头短 sha：GA 列表能直接对到 CNB build 行的 sha。 */
    expect(
      buildRunName({
        prNumber: "3156",
        sha: SHA,
        title: "fix(ci): 本跑在修什么",
        cnbCommit: "abcdef0123456789",
      }),
    ).toBe(`PR #${String(3156)} · fix(ci): 本跑在修什么 · CNB abcdef01 · ${SHA}`);
  });

  it("buildRunName：按需档没有 PR 号 ⇒ 标题与 sha 两段（`<标题> · <sha>`），不编 `manual`（那次改动）", () => {
    /* 现场：`PR #manual · <sha>` 一句里只有 sha，念不出在修什么，也分不出「这是按需档」
     * 与「自动档漏了 PR 号」。没有 PR 号就不占那一格，标题自己顶上去。 */
    expect(buildRunName({ prNumber: "", sha: SHA, title: "fix(ci): 在修什么" })).toBe(
      `fix(ci): 在修什么 · ${SHA}`,
    );
    /* 两段都缺 ⇒ 只剩 sha（也不会拼出 `PR #manual`）。 */
    expect(buildRunName({ prNumber: "", sha: SHA })).toBe(SHA);
    /* 派发侧显式送标签时，标签照常占位（按需档的标签由派发者点名，不由这里编）。 */
    expect(buildRunName({ prNumber: MANUAL_PR_MARKER, sha: SHA, title: "x" })).toBe(
      `PR #manual · x · ${SHA}`,
    );
  });

  it("resolvePrTitle：平台注入的 CNB_PULL_REQUEST_TITLE 优先 —— 不起 cnb 通道（那次改动）", () => {
    /* 托管机实验格跑在平台池容器里，没有 cnb 二进制 —— 标题改读平台注入的内置变量后，
     * 那一格的 run 名不再退「PR #号 · sha」老格式。归一与回读路径同一把 normalizeRunTitle。 */
    const titleCalls: Array<Array<string>> = [];
    const heard: Array<string> = [];
    const got = resolvePrTitle({
      cnbJson: (_run: unknown, args: Array<string>) => {
        titleCalls.push(args);
        return { json: { data: { title: "不该被读到" } } };
      },
      env: { ...okEnv, CNB_PULL_REQUEST_TITLE: "  托管机实验：镜像预装 git-lfs  " },
      iid: "2649",
      log: (line: string) => heard.push(line),
    });
    expect(got).toBe("托管机实验：镜像预装 git-lfs");
    expect(titleCalls, "env 在场就不该再走 cnb 通道（托管机格没有 cnb）").toHaveLength(0);
    expect(heard.join("\n")).toContain("[mirror] PR 标题：托管机实验：镜像预装 git-lfs");
  });

  it("resolvePrTitle：env 缺席 ⇒ 原有 cnb 回读兜底不变", () => {
    const titleCalls: Array<Array<string>> = [];
    const heard: Array<string> = [];
    const got = resolvePrTitle({
      cnbJson: (_run: unknown, args: Array<string>) => {
        titleCalls.push(args);
        return { json: { data: { title: "回读兜底标题" } } };
      },
      env: okEnv,
      iid: "2649",
      log: (line: string) => heard.push(line),
    });
    expect(heard.join(" ")).toContain("[mirror] PR 标题：回读兜底标题");
    expect(got).toBe("回读兜底标题");
    expect(titleCalls).toHaveLength(1);
  });

  it("resolvePrTitle：读到标题就归一后返回，并念一行读数", () => {
    const heard: Array<string> = [];
    const seen: Array<Array<string>> = [];
    const got = resolvePrTitle({
      cnbJson: (_run: unknown, args: Array<string>) => {
        seen.push(args);
        return { json: { data: { title: "fix(ci): run 标题\n带上 PR 标题" } } };
      },
      env: okEnv,
      iid: "2649",
      log: (line: string) => heard.push(line),
    });
    expect(got).toBe("fix(ci): run 标题 带上 PR 标题");
    expect(seen[0]).toEqual(pullTitleArgs("root/comfy-app", "2649"));
    expect(heard.join("\n")).toContain("[mirror] PR 标题：fix(ci): run 标题 带上 PR 标题");
  });

  it("resolvePrTitle：三种「没有标题」都留一行读数、都回空串（不改三态）", () => {
    /* ① slug 缺席：平台注入没给 ⇒ 连 get-pull 都不发。 */
    const noSlug: Array<string> = [];
    let calls = 0;
    const missingSlug = resolvePrTitle({
      cnbJson: () => {
        calls += 1;
        return { json: { data: { title: "不该被读到" } } };
      },
      env: { ...okEnv, CNB_REPO_SLUG: "" },
      iid: "2649",
      log: (line: string) => noSlug.push(line),
    });
    expect(missingSlug).toBe("");
    expect(calls).toBe(0);
    expect(noSlug.join("\n")).toContain("CNB_REPO_SLUG` 缺席");

    /* ② get-pull 没跑起来（cnbJson 回 null）：读数缺失，不是「平台标题为空」。 */
    const noRead: Array<string> = [];
    const failed = resolvePrTitle({
      cnbJson: () => null,
      env: okEnv,
      iid: "2649",
      log: (line: string) => noRead.push(line),
    });
    expect(failed).toBe("");
    expect(noRead.join("\n")).toContain("回读没跑起来");
    expect(noRead.join("\n")).toContain(`root/comfy-app${HASH}2649`);

    /* ③ 平台标题本身为空：不编标题。 */
    const empty: Array<string> = [];
    expect(
      resolvePrTitle({
        cnbJson: () => ({ json: { data: { title: "" } } }),
        env: okEnv,
        iid: "2649",
        log: (line: string) => empty.push(line),
      }),
    ).toBe("");
    expect(empty.join("\n")).toContain("平台上是空的");
  });

  it("workflow 契约：run-name 的 pr_title 在 sha 之前、缺席时回落老格式（生成源在本仓）", () => {
    /* 镜像仓的 `.github/workflows/pr-gate.yml` 由本仓 `--master` 镜像那一跳送过去
     * ⇒ 源在这里；改这里才是改源，只改镜像仓的生成物下一次推送就被覆盖回去。 */
    const yml = readFileSync(
      path.resolve(import.meta.dirname, "..", "..", ".github", "workflows", "pr-gate.yml"),
      "utf8",
    );
    const line = yml.split("\n").find((item) => item.trimStart().startsWith("run-name:")) ?? "";
    expect(line).not.toBe("");
    /* 三段各自可选（那次改动）：标签位认 `client_payload.pr_label` / `pr_number`，
     * 标题位认 `client_payload.pr_title`（手动派发读 `inputs.pr_title`），分隔符只在
     * 前一段非空时出现 —— 三者一起才排得出「缺哪段都不留空位」。 */
    expect(line).toContain("client_payload.pr_label");
    expect(line).toContain("client_payload.pr_number");
    expect(line).toContain("client_payload.pr_title");
    expect(line).toContain("github.event.inputs.pr_label");
    expect(line).toContain("github.event.inputs.pr_title");
    expect(line).toContain("client_payload.cnb_short");
    expect(line).toContain("' · '");
    /* 源分支头短 sha 排在 sha 之前、标题在 cnb_short 之前，便于一眼对上 CNB build 行。 */
    expect(line.indexOf("client_payload.pr_title")).toBeLessThan(line.indexOf("cnb_short"));
    expect(line.indexOf("cnb_short")).toBeLessThan(line.indexOf("head_sha"));
    /* sha 全量留在标题里，且排在标题之后（认领靠整 sha 子串匹配，截断动不到它）。 */
    expect(line).toContain("client_payload.head_sha");
    expect(line.indexOf("pr_title")).toBeLessThan(line.indexOf("head_sha"));
    /* 单行：run-name 是单行展示面，换行落进去会把标题读成好几行。 */
    expect(line).not.toContain("\n");
  });
});

describe("resolveContext（fail-closed 的读数半边）", () => {
  it("令牌缺席 ⇒ 不通过，并点名缺什么", () => {
    const got = resolveContext({ env: { CNB_PULL_REQUEST_IID: "2649" }, runGit: gitOk });
    expect(got.ok).toBe(false);
    if (got.ok) {
      throw new Error("unreachable：ok=false 已由上一行断言");
    }
    expect(got.reasons.join("\n")).toContain("GITHUB_MIRROR_TOKEN");
  });

  it("IID 非纯数字 ⇒ 不通过（本格只挂 PR 流水线）", () => {
    const got = resolveContext({
      env: { GITHUB_MIRROR_TOKEN: TOKEN, CNB_PULL_REQUEST_IID: "abc" },
      runGit: gitOk,
    });
    expect(got.ok).toBe(false);
  });

  it("HEAD 取不到 ⇒ 不通过", () => {
    const got = resolveContext({
      env: okEnv,
      runGit: () => ({ code: 128, stdout: "", stderr: "not a repo" }),
    });
    expect(got.ok).toBe(false);
  });

  it("齐了 ⇒ ok，ref / repo / sha 各归各位；GITHUB_MIRROR_REPO 可覆盖坐标", () => {
    const got = resolveContext({ env: okEnv, runGit: gitOk });
    expect(got).toMatchObject({
      ok: true,
      repo: DEFAULT_REPO,
      ref: "cnb-pr-2649",
      headSha: SHA,
    });
    const overridden = resolveContext({
      env: { ...okEnv, GITHUB_MIRROR_REPO: "other/repo" },
      runGit: gitOk,
    });
    expect(overridden).toMatchObject({ ok: true, repo: "other/repo" });
  });

  it("mergeTree：取 HEAD^{tree} 进上下文；取不到留空串（GA 侧只打印配方不核对，那次改动）", () => {
    /* gitOk 对任何 rev-parse 都回 SHA ⇒ 树指纹就是它（假件不分 HEAD 与 HEAD^{tree}）。 */
    const got = resolveContext({ env: okEnv, runGit: gitOk });
    expect(got.ok).toBe(true);
    if (!got.ok) {
      throw new Error("unreachable：ok=true 已由上一行断言");
    }
    expect(got.mergeTree).toBe(SHA);
    /* rev-parse HEAD^{tree} 失败 ⇒ 指纹留空，不阻断本格（与 base sha 缺席同一档）。 */
    const noTree = resolveContext({
      env: okEnv,
      runGit: (args: Array<string>) =>
        args[0] === "rev-parse" && args[1] === "HEAD^{tree}"
          ? { code: 128, stdout: "", stderr: "fatal: not a repo" }
          : gitOk(args),
    });
    expect(noTree).toMatchObject({ ok: true, mergeTree: "" });
  });
});
