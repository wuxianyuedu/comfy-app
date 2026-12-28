// ship 的取数判据（原 `tests/ship.test.ts` 第四批分片，用例体逐行搬移、不重排）：origin 解析与 PR 查询的前置。
import { describe, expect, it } from "vitest";
import {
  findPullForBranch,
  looksNewlineMangled,
  parseSlug,
  resolveUpstream,
} from "../../scripts/ship/ship-core.mjs";
import { findMergedPullForHeadSha } from "../../scripts/ship/ship-scan.mjs";

describe("parseSlug：https 与 ssh 两种 origin 都要认", () => {
  it("取不到就回 null（不猜一个仓库名 —— 猜错会把 PR 开到别处）", () => {
    expect(parseSlug("https://cnb.cool/moon-read/comfy-app-t3")).toBe("moon-read/comfy-app-t3");
    expect(parseSlug("https://cnb.cool/moon-read/comfy-app-t3.git")).toBe("moon-read/comfy-app-t3");
    expect(parseSlug("git@cnb.cool:moon-read/comfy-app-t3.git")).toBe("moon-read/comfy-app-t3");
    expect(parseSlug("")).toBeNull();
    expect(parseSlug("https://cnb.cool/")).toBeNull();
  });
});

/**
 * 远端名与上游基线的推导。这版曾把 `origin` 写死在五处（`get-url origin` / `origin/master...HEAD` / `push -u origin` /
 * `fetch origin master` / `cat-file origin/master:<碎片>`），而本仓按硬规则 6 只有 `cnb` 一个远端 —— 五条全失败，
 * 且每一处都长得像「答案为空」：碎片那查拿到空串 ⇒ preflight 报「没有 changelog.d 碎片」⇒ `pnpm ship` 自第一次跑起就没工作过。
 */

describe("looksNewlineMangled：`pnpm run` 把 argv 里的换行改写成字面量这一格", () => {
  it(String.raw`认「没有真换行 + 带字面量 \n」这一形，其余一律不拦`, () => {
    // 实测形状：`pnpm ship --message "一行<换行>二行"` 到 node 手里成了一条
    // `一行\n二行`（真换行没了）；`pnpm exec node` 那条路径则保留真换行。
    expect(looksNewlineMangled(String.raw`标题\n\n正文一段\n正文二段`)).toBe(true);
    /* 真换行在 ⇒ 不是改写产物（`--message-file` 读出来的、`pnpm exec` 传进来的都是这形）。 */
    expect(looksNewlineMangled("标题\n\n正文")).toBe(false);
    // 普通单行不受影响 —— 判据必须只认那一形，别顺手多拦。
    expect(looksNewlineMangled("fix(a): 单行提交信息")).toBe(false);
    expect(looksNewlineMangled("")).toBe(false);
    expect(looksNewlineMangled(null)).toBe(false);
  });
});

describe("resolveUpstream：远端名与主干基线（两处都是每台克隆自己的事实）", () => {
  it("① 有上游就用上游 —— 这是 git 已经知道的事，不另推", () => {
    expect(resolveUpstream({ upstream: "cnb/master", remotes: ["cnb"] })).toEqual({
      remote: "cnb",
      base: "cnb/master",
      source: "upstream",
    });
    /* 带斜杠的分支名不能被截断（`cnb` + `release/2026-10`）。 */
    expect(resolveUpstream({ upstream: "cnb/release/2026-10", remotes: ["cnb"] }).base).toBe(
      "cnb/release/2026-10",
    );
  });

  it("② 没有上游但只有唯一远端 ⇒ 推 `<远端>/master`，并标明是推的", () => {
    const got = resolveUpstream({ upstream: "", remotes: ["cnb"] });
    expect(got).toEqual({
      remote: "cnb",
      base: "cnb/master",
      source: "sole-remote",
    });
    /* 推出来的东西必须读得出它是推的：默认分支不叫 master 时这一档会偏，
     * 而调用方靠「基线引用验不过」那一格把它抓住 —— 不是靠这里猜对。 */
    expect(got.source).not.toBe("upstream");
  });

  it("③ 多个远端且没有上游 ⇒ 回到 origin 的习惯；再没有就给 null", () => {
    expect(resolveUpstream({ upstream: null, remotes: ["origin", "gitee"] }).remote).toBe("origin");
    expect(resolveUpstream({ upstream: null, remotes: ["cnb", "gitee"] })).toEqual({
      remote: null,
      base: null,
      source: "none",
    });
    /* `null` 是「没有执行者」的入参，不是「基线是空字符串」——
     * 后者会让 `${base}...HEAD` 变成一条语法合法、语义全错的 git 命令。 */
    expect(resolveUpstream({ upstream: null, remotes: [] }).base).toBeNull();
  });

  it("④ 上游取的是「谁在跟踪」，不是「主干在哪」 —— 自跟踪必须退回主干", () => {
    /* `git push -u origin feat/x` 之后 `@{u}` = `cnb/feat/x`（分支自己在远端的副本）。
     * 拿它当基线 ⇒ `cnb/feat/x...HEAD` 恒空 ⇒ 碎片那一查报 0 份。这一档必须让位于
     * 「远端默认分支」那条事实。 */
    expect(
      resolveUpstream({
        upstream: "cnb/feat/x",
        remotes: ["cnb"],
        localBranch: "feat/x",
        remoteHead: "refs/remotes/cnb/master",
      }),
    ).toEqual({ remote: "cnb", base: "cnb/master", source: "remote-head" });

    /* 反过来：上游是**别的目标分支**（人显式设的，如往 release 线开 PR）时，
     * 那仍然是最贴事实的基线，不能被默认分支顶掉。 */
    expect(
      resolveUpstream({
        upstream: "cnb/release/2026-10",
        remotes: ["cnb"],
        localBranch: "feat/x",
        remoteHead: "refs/remotes/cnb/master",
      }).base,
    ).toBe("cnb/release/2026-10");

    /* 这台克隆没有 `refs/remotes/<远端>/HEAD`（手工 clone 常见）⇒ 只能推
     * `<远端>/master`，且来源要读得出是推的，不能冒充 `upstream`。 */
    const guessed = resolveUpstream({
      upstream: "cnb/feat/x",
      remotes: ["cnb"],
      localBranch: "feat/x",
      remoteHead: null,
    });
    expect(guessed.base).toBe("cnb/master");
    expect(guessed.source).not.toBe("upstream");

    /* 在 master 上自跟踪时，「基线 = 上游」本来就成立 —— 这一档不能把那条也顶掉，
     * 否则①那一档的真语义就没了。 */
    expect(
      resolveUpstream({
        upstream: "cnb/master",
        remotes: ["cnb"],
        localBranch: "master",
        remoteHead: "refs/remotes/cnb/master",
      }).base,
    ).toBe("cnb/master");
  });
});

describe("findPullForBranch：重跑不产生第二个 PR", () => {
  const LIST = {
    data: [
      { number: 2029, state: "open", head: { ref: "refs/heads/fix/a" } },
      { number: 2025, state: "open", head: { ref: "refs/heads/feat/b" } },
    ],
  };

  it("按 head.ref 命中；没有就回 null（⇒ 才去建）", () => {
    expect(findPullForBranch(LIST, "feat/b")).toBe(2025);
    expect(findPullForBranch(LIST, "feat/nope")).toBeNull();
    expect(findPullForBranch({}, "feat/b")).toBeNull();
    expect(findPullForBranch(null, "feat/b")).toBeNull();
  });
});

describe("findMergedPullForHeadSha：这一笔是不是已经随某条已合并的 PR 落过地（那次改动）", () => {
  /* 样本取**平台真实形状**（`list-pulls --state closed -v` 实测）：列表页没有 `merged`
   * 这一档，`closed` 里混着「合了」与「关了没合」，所以只认逐条 `is_merged`。 */
  const CLOSED = {
    data: [
      {
        number: 2237,
        state: "closed",
        is_merged: true,
        head: { ref: "refs/heads/fix/a", sha: "dd16f7ec" },
      },
      {
        number: 2244,
        state: "closed",
        is_merged: false,
        head: { ref: "refs/heads/fix/b", sha: "aa11bb22" },
      },
      {
        number: 2245,
        state: "closed",
        is_merged: true,
        head: { ref: "refs/heads/fix/c", sha: "cc33dd44" },
      },
    ],
  };

  it("sha 逐字相等且 `is_merged` 为真才算命中", () => {
    expect(findMergedPullForHeadSha(CLOSED, "dd16f7ec")).toBe(2237);
    /* 同一笔 sha 挂在别的分支上也算：判的是「这一笔进过主干」，不是「这条分支合过」。 */
    expect(findMergedPullForHeadSha(CLOSED, "cc33dd44")).toBe(2245);
  });

  it("三条反面各拦一种误读：关了没合 / sha 不同 / sha 为空", () => {
    /* is_merged=false 的那条 sha 就算撞上也不算 —— 列表状态词与「合了」是两件事。 */
    expect(findMergedPullForHeadSha(CLOSED, "aa11bb22")).toBeNull();
    expect(findMergedPullForHeadSha(CLOSED, "ff99ee88")).toBeNull();
    expect(findMergedPullForHeadSha(CLOSED, "")).toBeNull();
    expect(
      /* 故意喂非串（undefined）——判的就是「sha 缺席要落 null」。
         类型层不让直说，就地豁免这一格（B5 清账：文件级豁免收到行级）。 */
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
      findMergedPullForHeadSha(CLOSED, undefined as never),
    ).toBeNull();
  });

  it("信封形状：只给 HTTP `status` 不给 data 时不算命中（与「信封不等于终态」同一条）", () => {
    expect(findMergedPullForHeadSha({ status: 200 }, "dd16f7ec")).toBeNull();
    expect(findMergedPullForHeadSha(null, "dd16f7ec")).toBeNull();
    /* `data.data` 那一层嵌套（分页信封）也要认，否则整格恒为「没查到」。 */
    expect(
      findMergedPullForHeadSha(
        {
          data: { data: [{ number: 1, is_merged: true, head: { sha: "x" } }] },
        },
        "x",
      ),
    ).toBe(1);
  });
});
