// ship 的取数判据（原 `tests/ship.test.ts` 的 diffstat describe 按子域拆出，用例体逐行搬移、不重排）。
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { buildPullBody, mentionsCloses } from "../../scripts/ship/ship-pull-body.mjs";
import { createOrReusePull } from "../../scripts/ship/ship-platform.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";

const H = "#";

describe("PR 正文：diffstat 是摘要而不是清单（中：分页扫与冲突回读）", () => {
  const ok = (stdout: string): FakeResult => ({
    status: 0,
    stdout,
    stderr: "",
    error: null,
  });

  /** 直调 `createOrReusePull` 的量具：记下每一次命令，以及交给 `mkTmp` 的那份正文。
   *  `openPullsPages` 给**开放清单**的逐页读数（下标 0 = 第 1 页），页号取自请求里的
   *  `--page N`（那次改动：复用判定必须翻页，量具得能按页给不同的答案）。 */
  function pullHarness(
    env: {
      /** closed 清单的分页（落地判定那一格用；那次改动 的分支形守卫样本）。 */
      closedPullsPages?: Array<string>;
      echoBody?: boolean;
      /** `echoBody` 时平台回读的 `base.ref`（默认主干；栈式用例给父分支）。 */
      echoBodyBase?: string;
      /** 平台上**已有**的正文（复用路径没给 `--pr-body-file` 时，get-pull 回读拿它）。 */
      existingBody?: string;
      /** 平台上**已有**的标题（复用路径的标题回读比对用；那次改动）。 */
      existingTitle?: string;
      /** `git fetch` 退非 0 且 stdout 无可解析内容 —— 引用可能过期那一格。 */
      fetchFail?: boolean;
      getPull?: FakeResult;
      /** 首拉就取不到（stdout 里没有可解析 JSON）—— `scanPullPages` 的 `ran=false` 那一格。 */
      openPullsFail?: boolean;
      openPullsPages?: Array<string>;
      /** 覆盖 io 里的 `explicitTitle`（默认「fix(x): 一句话说得完」；那次改动 的标题用例用）。 */
      overrideExplicitTitle?: string | null;
      patchPull?: FakeResult;
      postPull?: FakeResult;
      /** 平台落库时对正文的改写（那次改动：上传图片的相对链接 → 绝对地址）。 */
      rewriteBody?: (body: string) => string;
      stat?: string;
      /** 目标分支的远端跟踪引用在本地解析不到（`rev-parse --verify` 退非 0）。 */
      targetRefMissing?: boolean;
    } = {},
  ) {
    const calls: Array<string> = [];
    const bodies: Array<string> = [];
    const heard: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      const key = args.join(" ");
      calls.push(`${cmd} ${key}`);
      if (cmd === "cnb" && key.includes("list-pulls")) {
        if (env.openPullsFail === true && key.includes("--state open")) {
          /* 平台没答：`cnbJson` 只认 stdout 里的 `{`，不给 JSON 就是「取不到」。 */
          return { status: 1, stdout: "boom", stderr: "list-pulls failed", error: null };
        }
        if (env.openPullsPages && key.includes("--state open")) {
          const page = Number(/--page (?<page>\d+)/.exec(key)?.groups?.["page"] ?? "1");
          return ok(env.openPullsPages[page - 1] ?? '{"status":200,"data":[]}');
        }
        if (env.closedPullsPages && key.includes("--state closed")) {
          const page = Number(/--page (?<page>\d+)/.exec(key)?.groups?.["page"] ?? "1");
          return ok(env.closedPullsPages[page - 1] ?? '{"status":200,"data":[]}');
        }
        return ok('{"status":200,"data":[]}');
      }
      if (env.fetchFail === true && cmd === "git" && key.startsWith("fetch")) {
        return { status: 1, stdout: "", stderr: "network down", error: null };
      }
      if (
        env.targetRefMissing === true &&
        cmd === "git" &&
        key.includes("rev-parse") &&
        key.includes("cnb/feat/parent")
      ) {
        return { status: 1, stdout: "", stderr: "", error: null };
      }
      if (cmd === "cnb" && key.includes("patch-pull")) {
        return env.patchPull ?? ok('{"status":200,"data":{}}');
      }
      if (cmd === "cnb" && key.includes("get-pull")) {
        if (env.echoBody) {
          /* 平台形状：目标分支在 `base.ref`，标题在 `title`，正文在 `body`。回读拿到的就是刚
           * `mkTmp` 落过的那一份 —— 与真平台「写什么读什么」同形；`rewriteBody`
           * 模拟平台对正文内容的改写（图片链接绝对化，那次改动）。 */
          const echoed = bodies.at(-1) ?? env.existingBody ?? "";
          return ok(
            JSON.stringify({
              status: 200,
              data: {
                number: 2649,
                title: env.existingTitle ?? "fix(x): 一句话说得完",
                base: { ref: env.echoBodyBase ?? "refs/heads/master" },
                mergeable_state: "mergeable",
                blocked_on: "",
                is_merged: false,
                state: "open",
                body: env.rewriteBody ? env.rewriteBody(echoed) : echoed,
              },
            }),
          );
        }
        /* 不给就回空（回读没跑起来）—— 正好也是「按未知处理、不拦」的夹具（那次改动）。 */
        return env.getPull ?? ok("");
      }
      if (cmd === "cnb" && key.includes("post-pull")) {
        return env.postPull ?? ok('{"status":201,"data":{"number":3002}}');
      }
      if (cmd === "git" && key.startsWith("diff --stat")) {
        return ok(env.stat ?? "");
      }
      return ok("");
    };
    const io = {
      run,
      log: (s: string) => heard.push(s),
      mkTmp: (_name: string, text: string) => {
        bodies.push(text);
        return "C:/tmp/comfy-ship-tmp/body";
      },
      root: process.cwd(),
      slug: "x/y",
      branch: "feat/big",
      frags: ["changelog.d/0-x.md"],
      baseRef: "cnb/master",
      baseBranch: "master",
      explicitTitle:
        env.overrideExplicitTitle === undefined
          ? "fix(x): 一句话说得完"
          : env.overrideExplicitTitle,
      handle: null,
    };
    return { calls, bodies, heard, io };
  }

  it("那次改动：建 PR 后立即回读 —— 冲突 ⇒ stop=3 CONFLICT，念读数与出口（平台不会派生 CI）", () => {
    /* 活证据 PR 那次改动 的形状：建出来的那一刻 mergeable_state 就是 conflict。 */
    const { heard, io } = pullHarness({
      getPull: ok(
        '{"status":200,"data":{"number":3002,"mergeable_state":"conflict","blocked_on":"code_conflict","is_merged":false,"state":"open"}}',
      ),
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(3002);
    expect(out.stop).toBe(CODE.CONFLICT);
    const all = heard.join("\n");
    expect(all).toContain("mergeable_state=conflict");
    expect(all).toContain("平台不会为这条 PR 派生 CI");
    /* 出口点名这份检出的基线（量具的 baseRef 是 cnb/master），不许念成「排队」。 */
    expect(all).toContain("git fetch cnb && git merge cnb/master");
    expect(all).toContain("pnpm ship");
    expect(all).not.toContain("可能仍在排队");
  });

  it("那次改动：复用路径同样回读 —— 开放 PR 冲突 ⇒ stop=3 CONFLICT", () => {
    const { heard, io } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      getPull: ok(
        '{"status":200,"data":{"number":2649,"mergeable_state":"conflict","blocked_on":"","is_merged":false,"state":"open"}}',
      ),
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(2649);
    expect(out.stop).toBe(CODE.CONFLICT);
    expect(heard.join("\n")).toContain("平台不会为这条 PR 派生 CI");
  });

  it("那次改动（负控制）：可合并 ⇒ stop:null；回读没跑起来 ⇒ 按未知不拦（缺读数不新增结论）", () => {
    const good = pullHarness({
      getPull: ok(
        '{"status":200,"data":{"number":3002,"mergeable_state":"mergeable","blocked_on":"","is_merged":false,"state":"open"}}',
      ),
    });
    const goodOut = createOrReusePull(good.io);
    expect(goodOut.stop).toBeNull();
    expect(good.heard.join("\n")).toContain("mergeable_state=mergeable");
    expect(good.heard.join("\n")).not.toContain("派生 CI");

    /* 量具默认 get-pull 回空串 ⇒ cnbJson 取不到 ⇒ 按「未知」念一句，stop:null。 */
    const unread = pullHarness({});
    const unreadOut = createOrReusePull(unread.io);
    expect(unreadOut.number).toBe(3002);
    expect(unreadOut.stop).toBeNull();
    expect(unread.heard.join("\n")).toContain("按「未知」处理，不拦");
  });

  it("--pr-body-file：不给旗标 ⇒ 输出与旧形态逐字节相同（回归断言）", () => {
    /* 这一条钉的是「不给旗标 ⇒ 行为与现在**逐字**相同」：把整篇输出写成字面量，
     * 任何一处排版（多一个空行、少一句尾巴）动了，都会在这里红。 */
    const expected = [
      "**[评论人：未配]**",
      "",
      "## 本 PR 带的变更碎片（`changelog.d/`）",
      "",
      "",
      "## 改动量（`git diff --stat` 对 PR 的目标分支）",
      "",
      "```",
      " 1 file changed",
      "```",
      "",
      "> 本段由 `pnpm ship` 拼装，内容全部是它当场量到的事实（碎片标题与 diffstat）。",
      "> 判断、读数与因果请写在下面的正文里 —— 脚本不代写；开头那行「评论人」只是这一跑的留痕，不是对正文的判断背书。",
      "",
    ].join("\n");
    const noFlag = buildPullBody({
      root: process.cwd(),
      fragments: [],
      diffstat: " 1 file changed",
    });
    expect(noFlag).toBe(expected);
    expect(noFlag, "缺省值与显式 null 必须是同一支").toBe(
      buildPullBody({
        root: process.cwd(),
        fragments: [],
        diffstat: " 1 file changed",
        userBody: null,
      }),
    );
  });

  it("--pr-body-file：人写的正文在前、自动事实段在后，中间有分隔线", () => {
    const userBody = "## 根因\n\n读数：这一格此前只有碎片清单。\n";
    const body = buildPullBody({
      root: process.cwd(),
      fragments: ["changelog.d/0-x.md"],
      diffstat: " 1 file changed",
      handle: "yuedu-win",
      userBody,
    });
    expect(body.startsWith("**[评论人：yuedu-win]**\n\n## 根因")).toBe(true);
    expect(body).toContain("\n\n---\n\n");
    expect(body).toContain("以下为 `pnpm ship` 自动拼装的事实段");
    expect(body.indexOf("## 根因")).toBeLessThan(body.indexOf("## 本 PR 带的变更碎片"));
    /* 尾巴要改成「上面」：注入之后「下面的正文」已经没有正文了。 */
    expect(body).toContain("写在**上面那份正文**里");
    expect(body).not.toContain("写在下面的正文里");
  });

  it("mentionsCloses：只认整词 Closes（Refs / encloses 不算）", () => {
    expect(mentionsCloses(`Closes ${H}123`)).toBe(true);
    expect(mentionsCloses(`closes ${H}1`)).toBe(true);
    expect(mentionsCloses(`Refs ${H}123\n\n不关单`)).toBe(false);
    expect(mentionsCloses(`encloses ${H}1`)).toBe(false);
    expect(mentionsCloses("")).toBe(false);
  });

  it("建 PR：--pr-body-file 的正文与自动事实段都进 post-pull 的正文文件", () => {
    const { calls, bodies, io } = pullHarness();
    const out = createOrReusePull({ ...io, prBody: "## 根因\n\n读数：注入正文。" });
    expect(out.number).toBe(3002);
    expect(calls.some((c) => c.includes("post-pull"))).toBe(true);
    const [body = ""] = bodies;
    expect(body).toContain("## 根因");
    expect(body).toContain("## 本 PR 带的变更碎片");
    expect(body.indexOf("## 根因")).toBeLessThan(body.indexOf("## 本 PR 带的变更碎片"));
  });

  it("复用 PR + --pr-body-file：整篇更新经 patch-pull 写入，回读一致 ⇒ stop:null", () => {
    const { calls, bodies, heard, io } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      echoBody: true,
    });
    const out = createOrReusePull({ ...io, prBody: "## 改动\n\n读数：复用这一跳要把正文换掉。" });
    expect(out.number).toBe(2649);
    expect(out.stop).toBeNull();
    expect(calls.some((c) => c.includes("patch-pull"))).toBe(true);
    expect(
      calls.some((c) => c.includes("post-pull")),
      "复用命中还发 post-pull 会长出第二条 PR",
    ).toBe(false);
    expect(bodies.length).toBe(1);
    expect(bodies[0]).toContain("## 改动");
    expect(heard.join("\n")).toContain("正文已更新并回读一致");
  });

  it("那次改动：复用 PR 未给 --pr-body-file ⇒ 自动事实段仍刷新，标记前的人写内容原样保留", () => {
    const existing = [
      "**[评论人：yuedu-win]**",
      "",
      "人写的正文（平台上手工补过的也算）。",
      "",
      "---",
      "",
      "> 以下为 `pnpm ship` 自动拼装的事实段（碎片清单 + diffstat），不是上面那份正文的一部分。",
      "",
      "## 本 PR 带的变更碎片（`changelog.d/`）",
      "",
      "- `changelog.d/0-x.md` → ## Added",
      "",
      "## 改动量（`git diff --stat` 对 PR 的目标分支）",
      "",
      "```",
      "1 file changed",
      "```",
    ].join("\n");
    const { calls, bodies, io, heard } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      echoBody: true,
      existingBody: existing,
      stat: "3 files changed, 12 insertions(+)",
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(2649);
    expect(out.stop).toBeNull();
    expect(calls.some((c) => c.includes("patch-pull") && c.includes("--body-file"))).toBe(true);
    const [body = ""] = bodies;
    /* 人写部分（含平台上手工补的内容）原样保留；自动事实段是这一跑现量的。 */
    expect(body).toContain("人写的正文（平台上手工补过的也算）。");
    expect(body).toContain("3 files changed, 12 insertions(+)");
    expect(body).not.toContain("1 file changed");
    expect(heard.join("\n")).toContain("自动事实段已刷新");
  });

  it("那次改动：复用 PR 现正文没有自动事实段标记 ⇒ 不动正文并念出原因", () => {
    const { calls, bodies, io, heard } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      echoBody: true,
      existingBody: "纯手工写的正文（平台上改的）",
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(2649);
    expect(out.stop).toBeNull();
    expect(calls.some((c) => c.includes("patch-pull") && c.includes("--body-file"))).toBe(false);
    expect(bodies, "正文没动就不该有落盘").toEqual([]);
    expect(heard.join("\n")).toContain("正文未刷新");
  });

  it("那次改动：复用 PR 给了 --title ⇒ patch-pull 更新标题并独立回读", () => {
    const { calls, io, heard } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      echoBody: true,
      existingTitle: "fix(x): 一句话说得完（含拖入字体文件）",
      overrideExplicitTitle: "fix(x): 一句话说得完（含拖入字体文件）",
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(2649);
    expect(out.stop).toBeNull();
    expect(calls.some((c) => c.includes("--title") && c.includes("含拖入字体文件"))).toBe(true);
    expect(heard.join("\n")).toContain("标题已按 --title 更新并回读一致");
  });
});
