// ship 的取数判据（原 `tests/ship.test.ts` 第三批分片，用例体逐行搬移、不重排）：ship-claim · 第 1 段。
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import {
  claimComment,
  decideClaim,
  decideRelease,
  handleCommentState,
  releaseComment,
} from "../../scripts/ship/ship-claim.mjs";
import { handle } from "../helpers/ship-claim-fixtures";

describe("ship-claim：领取 / 结束释放 / 我的领取列表（那次改动）" + " · 第 1 段", () => {
  it("评论文案：第一行是粗体署名，正文那句人话在下面 —— 领取 / 结束各一条", () => {
    /* 尾部那个换行来自 `withCommentHeader` 的统一收口（正文类文字以换行结尾）；
     * 状态判据走 `handleCommentState` 的 `includes`，不依赖尾部形状。 */
    expect(claimComment(handle)).toBe(
      `**[评论人：${handle}]**\n\n开发者 ${handle} 已接单，正在开发中。\n`,
    );
    expect(releaseComment(handle)).toBe(`**[评论人：${handle}]**\n\n开发者 ${handle} 开发结束。\n`);
  });

  it("handleCommentState 认的是**最新一条**自己的状态评论（领取→结束→再领取）", () => {
    const claim = claimComment(handle);
    const release = releaseComment(handle);
    expect(handleCommentState([], handle)).toBeNull();
    expect(handleCommentState([claim], handle)).toBe("claim");
    // 列表是「新到旧」：第一条命中的才是这一轮的状态。
    expect(handleCommentState([release, claim], handle)).toBe("release");
    expect(handleCommentState([claim, release], handle)).toBe("claim");
    // 别人的状态评论不影响我的判读。
    expect(handleCommentState([claimComment("someone-else")], handle)).toBeNull();
    // 旧格式（末尾 `处理人:`）的评论仍认得出动作 —— 换格式不能把历史评论读丢。
    expect(handleCommentState([`开发者 ${handle} 开发结束。\n\n处理人:${handle}`], handle)).toBe(
      "release",
    );
  });

  it("decideClaim：未配 ⇒ 2；非 open ⇒ 1；别人名下 ⇒ 1 且说明「仍可评论」", () => {
    expect(decideClaim({ number: 7, state: "open", labels: [], handle: null }).code).toBe(
      CODE.NOT_RUN,
    );
    expect(decideClaim({ number: 7, state: "closed", labels: [], handle }).code).toBe(CODE.RED);
    const taken = decideClaim({
      number: 7,
      state: "open",
      labels: [{ name: "处理人:someone-else" }],
      handle,
    });
    expect(taken.act).toBe(false);
    expect(taken.code).toBe(CODE.RED);
    expect(taken.reason).toContain("仍然可以在单子上评论");
  });

  it("decideClaim：我是唯一处理人 ⇒ 幂等；我和别人同时挂着 ⇒ 冲突（不替谁撤标签）", () => {
    const mine = decideClaim({
      number: 7,
      state: "open",
      labels: [{ name: `处理人:${handle}` }],
      handle,
    });
    expect(mine).toMatchObject({ act: true, already: true, others: [] });
    const conflict = decideClaim({
      number: 7,
      state: "open",
      labels: [{ name: `处理人:${handle}` }, { name: "处理人:someone-else" }],
      handle,
    });
    expect(conflict.act).toBe(false);
    expect(conflict.code).toBe(CODE.RED);
    expect(conflict.others).toEqual(["someone-else"]);
    expect(conflict.reason).toContain("人裁定");
  });

  it("decideRelease：不是我且开着 ⇒ 1；不是我且已关 ⇒ 0 无需动作；是我 ⇒ act", () => {
    expect(decideRelease({ number: 7, state: "open", labels: [], handle }).code).toBe(CODE.RED);
    const closed = decideRelease({
      number: 7,
      state: "closed",
      labels: [],
      handle,
    });
    expect(closed.act).toBe(false);
    expect(closed.code).toBe(CODE.GREEN);
    expect(
      decideRelease({
        number: 7,
        state: "open",
        labels: [{ name: `处理人:${handle}` }],
        handle,
      }).act,
    ).toBe(true);
  });
});
