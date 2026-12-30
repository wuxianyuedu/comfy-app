// review-types 纯逻辑单测（Phase 8 · P8-1a）：评审判定的宽容解析 + 通用写回 reducer。
import { describe, expect, it } from "vitest";

import { asRecord } from "~/lib/is-record";
import {
  applyHumanCharacterVerdict,
  applyHumanRating,
  applyHumanVerdict,
  applyImageReview,
  applyReview,
  applyScriptHumanVerdict,
  applyScriptReview,
  getRecordHumanVerdict,
  getRecordImageReview,
  getRecordReview,
  normalizeHumanRating,
  normalizeHumanVerdict,
  normalizeReviewMode,
  normalizeReviewVerdict,
  normalizeScriptReviewState,
  recordScriptRevision,
  reviewScoreMean,
  weakScoreEntries,
  type HumanVerdict,
  type ReviewVerdict,
} from "./review-types";

describe("normalizeReviewMode", () => {
  it("合法值原样，非法/缺省回落 gacha", () => {
    expect(normalizeReviewMode("gacha")).toBe("gacha");
    expect(normalizeReviewMode("reprompt")).toBe("reprompt");
    expect(normalizeReviewMode("乱")).toBe("gacha");
    expect(normalizeReviewMode(undefined)).toBe("gacha");
    expect(normalizeReviewMode(1)).toBe("gacha");
  });
});

describe("normalizeReviewVerdict", () => {
  it("非对象 / 缺 pass 布尔 → null（没评过，不硬造默认判定）", () => {
    expect(normalizeReviewVerdict(null)).toBeNull();
    expect(normalizeReviewVerdict("x")).toBeNull();
    expect(normalizeReviewVerdict({})).toBeNull();
    expect(normalizeReviewVerdict({ pass: "true" })).toBeNull();
    expect(normalizeReviewVerdict([])).toBeNull();
  });

  it("完整判定原样读出", () => {
    const v = normalizeReviewVerdict({
      pass: false,
      issues: ["画面含混", "与基调不符"],
      suggestion: "补充光线与人物动作",
      scoredAt: "t1",
    });
    expect(v).toEqual({
      pass: false,
      issues: ["画面含混", "与基调不符"],
      suggestion: "补充光线与人物动作",
      scoredAt: "t1",
    });
  });

  it("pass=true 也认（合格是有效判定）；可选字段缺省回落", () => {
    const v = normalizeReviewVerdict({ pass: true });
    expect(v).toEqual({
      pass: true,
      issues: [],
      suggestion: "",
      scoredAt: "",
    });
  });

  it("issues 只收非空字符串、trim；非数组丢弃；suggestion 非字符串回落空", () => {
    const v = normalizeReviewVerdict({
      pass: false,
      issues: ["  缺陷A  ", "", 1, null, "缺陷B"],
      suggestion: 42,
    });
    expect(v?.issues).toEqual(["缺陷A", "缺陷B"]);
    expect(v?.suggestion).toBe("");
  });

  it("scores：合法维度收下、越界分夹取 1~5、note trim；非法条目丢弃（FR-QA-07）", () => {
    const v = normalizeReviewVerdict({
      pass: false,
      scores: {
        画面: { score: 9, note: " 太空 " },
        一致性: { score: -1 },
        节奏: { score: "4" },
        废维度: { nope: true },
      },
    });
    expect(v?.scores).toEqual({
      画面: { score: 5, note: "太空" },
      一致性: { score: 1, note: "" },
      // 「节奏」给了字符串分 → 非有限 number，整条丢弃（不硬转，防模型噪声）
    });
  });

  it("旧数据无 scores / scores 为空对象 → 不挂键（读作「未评分」不报错）", () => {
    expect(normalizeReviewVerdict({ pass: true })?.scores).toBeUndefined();
    expect(normalizeReviewVerdict({ pass: true, scores: {} })?.scores).toBeUndefined();
    expect(normalizeReviewVerdict({ pass: true, scores: "垃圾" })?.scores).toBeUndefined();
  });

  it("rubricVersion：非空字符串才挂键", () => {
    expect(normalizeReviewVerdict({ pass: true, rubricVersion: "v1" })?.rubricVersion).toBe("v1");
    expect(
      normalizeReviewVerdict({ pass: true, rubricVersion: "  " })?.rubricVersion,
    ).toBeUndefined();
    expect(normalizeReviewVerdict({ pass: true, rubricVersion: 3 })?.rubricVersion).toBeUndefined();
  });
});

describe("getRecordReview", () => {
  it("读记录上的 review；非对象 / 无 review / 非法 review → null", () => {
    const verdict: ReviewVerdict = {
      pass: false,
      issues: ["x"],
      suggestion: "y",
      scoredAt: "t",
    };
    expect(getRecordReview({ id: "a", review: verdict })?.pass).toBe(false);
    expect(getRecordReview("字符串")).toBeNull();
    expect(getRecordReview({ id: "a" })).toBeNull();
    expect(getRecordReview({ id: "a", review: { nope: 1 } })).toBeNull();
  });
});

describe("applyReview", () => {
  const verdict: ReviewVerdict = {
    pass: false,
    issues: ["画面含混"],
    suggestion: "更具体",
    scoredAt: "t",
  };

  it("按 id 命中写回 review；其它记录原样引用（镜头 / 角色共用）", () => {
    const entities = [
      { id: "a", prompt: "p" },
      { id: "b", name: "角色" },
    ];
    const out = applyReview(entities, "b", verdict);
    expect(out[0]).toBe(entities[0]);
    expect(out[1]).not.toBe(entities[1]);
    expect(asRecord(out[1])?.["review"]).toEqual(verdict);
    // 不改原入参（不可变）
    expect(asRecord(entities[1])?.["review"]).toBeUndefined();
  });

  it("无命中 / 非记录项 → 原样返回入参引用（调用方据此判断无需落库）", () => {
    const entities = ["字符串项", { id: "a" }];
    expect(applyReview(entities, "missing", verdict)).toBe(entities);
  });

  it("轮次历史：记录上已有的有效判定进 reviewHistory，当前判定始终在 review", () => {
    const first: ReviewVerdict = {
      pass: false,
      issues: ["第一轮缺陷"],
      suggestion: "改",
      scoredAt: "t1",
      scores: { 画面: { score: 2, note: "差" } },
    };
    const second: ReviewVerdict = {
      pass: true,
      issues: [],
      suggestion: "",
      scoredAt: "t2",
      scores: { 画面: { score: 4, note: "好了" } },
    };
    const out = applyReview(applyReview([{ id: "a" }], "a", first), "a", second);
    const record = asRecord(out[0]);
    expect(record?.["review"]).toEqual(second);
    // history 只存「本轮之前」的判定；曲线 = [...reviewHistory, review]（旧→新）
    expect(record?.["reviewHistory"]).toEqual([first]);
  });

  it("轮次历史：旧判定无效（缺 pass）时不塞垃圾；历史超上限从头裁剪", () => {
    let entities: Array<unknown> = [{ id: "a", review: { nope: true } }];
    entities = applyReview(entities, "a", verdict);
    expect(asRecord(entities[0])?.["reviewHistory"]).toBeUndefined();

    let chain: Array<unknown> = [{ id: "a" }];
    for (let i = 0; i < 12; i++) {
      chain = applyReview(chain, "a", { ...verdict, scoredAt: `t${i}` });
    }
    const historyRaw = asRecord(chain[0])?.["reviewHistory"];
    const history = Array.isArray(historyRaw) ? historyRaw : [];
    expect(history).toHaveLength(9); // REVIEW_HISTORY_LIMIT
    expect(asRecord(history[0])?.["scoredAt"]).toBe("t2"); // 最早的 2 轮被裁掉
    expect(asRecord(chain[0])?.["review"]).toMatchObject({
      scoredAt: "t11",
    });
  });
});

describe("applyImageReview / getRecordImageReview（P8-2 视觉评审写回）", () => {
  const verdict: ReviewVerdict = {
    pass: false,
    issues: ["手畸"],
    suggestion: "修手",
    scoredAt: "t",
    scores: { artifacts: { score: 2, note: "畸形" } },
  };

  it("写回 shot.imageReview，不污染 shot.review（两者独立）", () => {
    const out = applyImageReview(
      [
        {
          id: "a",
          review: { pass: true, issues: [], suggestion: "", scoredAt: "x" },
        },
      ],
      "a",
      verdict,
    );
    const record = asRecord(out[0]);
    expect(record?.["imageReview"]).toEqual(verdict);
    expect(record?.["review"]).toEqual({
      pass: true,
      issues: [],
      suggestion: "",
      scoredAt: "x",
    });
  });

  it("读回：imageReview 经 normalizeReviewVerdict 宽容解析；无则 null", () => {
    expect(getRecordImageReview({ imageReview: verdict })).toEqual(verdict);
    expect(getRecordImageReview({})).toBeNull();
    expect(getRecordImageReview({ imageReview: { pass: "错" } })).toBeNull();
  });

  it("id 不命中 → 原样返回入参引用", () => {
    const entities = [{ id: "a" }];
    expect(applyImageReview(entities, "missing", verdict)).toBe(entities);
  });
});

describe("reviewScoreMean", () => {
  it("维度均分；未评分 / 空评分 → null（调用方走「不过」旧路）", () => {
    expect(
      reviewScoreMean({
        pass: true,
        issues: [],
        suggestion: "",
        scoredAt: "t",
        scores: { a: { score: 2, note: "" }, b: { score: 5, note: "" } },
      }),
    ).toBe(3.5);
    expect(
      reviewScoreMean({
        pass: true,
        issues: [],
        suggestion: "",
        scoredAt: "t",
      }),
    ).toBeNull();
  });
});

describe("剧本评审位 · 改写留档与低分维度（#2478）", () => {
  const verdict: ReviewVerdict = {
    pass: false,
    issues: ["高潮缺失"],
    suggestion: "补对峙",
    scoredAt: "t1",
    scores: {
      structure: { score: 2, note: "无高潮" },
      concreteness: { score: 4, note: "尚可" },
    },
  };

  it("recordScriptRevision：改写前旧版进 revisions（尾部追加、超限从头裁剪）", () => {
    let state = normalizeScriptReviewState(null);
    state = recordScriptRevision(state, "v0", "t0");
    state = applyScriptReview(state, verdict);
    state = recordScriptRevision(state, "v1", "t1");
    expect(state.revisions.map((r) => r.markdown)).toEqual(["v0", "v1"]);
    expect(state.revisions[1]).toMatchObject({ at: "t1" });
    // 评审位不受留档影响：判定与历史原样保留
    expect(state.review?.scoredAt).toBe("t1");
  });

  it("recordScriptRevision 超 SCRIPT_REVISION_LIMIT(3) 从头裁剪；畸形条目丢弃", () => {
    let state = normalizeScriptReviewState(null);
    for (let i = 0; i < 5; i++) {
      state = recordScriptRevision(state, `v${i}`, `t${i}`);
    }
    expect(state.revisions.map((r) => r.markdown)).toEqual(["v2", "v3", "v4"]);
    // 畸形留档（缺 markdown / 空串）在读取时被丢弃
    const dirty = normalizeScriptReviewState({
      revisions: [{ at: "t" }, { markdown: "" }, { at: "t2", markdown: "ok" }],
    });
    expect(dirty.revisions).toEqual([{ at: "t2", markdown: "ok" }]);
  });

  it("维度分解析只收「有限数字分 + 非空 key」，其余条目丢弃（不抛）", () => {
    /* 模型给回的 JSON 是自由形状：key 全空白、分不是数字、分是 NaN、条目不是对象
       都在真机上出现过。宽容口径是「丢掉这一条」，不是让整份判定读不出来。 */
    const v = normalizeReviewVerdict({
      pass: true,
      issues: [],
      suggestion: "",
      scoredAt: "t",
      scores: {
        "  ": { score: 3, note: "" },
        broken: "不是对象",
        nan: { score: Number.NaN, note: "" },
        ok: { score: 9, note: " 越界夹取 " },
      },
    });
    expect(v?.scores).toEqual({ ok: { score: 5, note: "越界夹取" } });
    // 一条可用的都没有 → 整层按「未评分」缺席
    expect(
      normalizeReviewVerdict({ pass: true, issues: [], suggestion: "", scoredAt: "t", scores: {} })
        ?.scores,
    ).toBeUndefined();
  });

  it("weakScoreEntries：低分维度升序（最差先改）；未评分 → 空数组", () => {
    expect(weakScoreEntries(verdict)).toEqual([{ key: "structure", score: 2, note: "无高潮" }]);
    expect(
      weakScoreEntries({
        pass: false,
        issues: [],
        suggestion: "",
        scoredAt: "t",
        scores: {
          b: { score: 3, note: "bb" },
          a: { score: 2, note: "aa" },
          c: { score: 4, note: "" },
        },
      }),
    ).toEqual([
      { key: "a", score: 2, note: "aa" },
      { key: "b", score: 3, note: "bb" },
    ]);
    expect(
      weakScoreEntries({
        pass: true,
        issues: [],
        suggestion: "",
        scoredAt: "t",
      }),
    ).toEqual([]);
  });
});

// ───────────────── 人工裁决与人工评分（FR-QA-07 人工侧 · #2480） ─────────────────

describe("人工裁决 / 人评分（#2480）", () => {
  const verdict: HumanVerdict = {
    pass: false,
    note: "构图崩了",
    at: "t1",
    rev: 3,
  };

  it("normalizeHumanVerdict：缺 pass 布尔 → null；note 裁边 / rev / digest 宽容收", () => {
    expect(normalizeHumanVerdict(null)).toBeNull();
    expect(normalizeHumanVerdict({ note: "x" })).toBeNull();
    expect(normalizeHumanVerdict({ pass: true, note: "  可以  " })).toEqual({
      pass: true,
      note: "可以",
      at: "",
    });
    expect(normalizeHumanVerdict({ pass: false, rev: 2.7, digest: " d " })).toEqual({
      pass: false,
      note: "",
      at: "",
      rev: 2.7,
      digest: "d",
    });
    expect(normalizeHumanVerdict({ pass: false, mode: "reextract" })).toMatchObject({
      mode: "reextract",
    });
    expect(normalizeHumanVerdict({ pass: false, mode: "乱写" })).not.toHaveProperty("mode");
  });

  it("applyHumanVerdict：写 humanVerdict 不碰 AI 判定；无命中原样返回入参引用", () => {
    const entities = [
      {
        id: "a",
        review: { pass: true, issues: [], suggestion: "", scoredAt: "x" },
        imageReview: { pass: true, issues: [], suggestion: "", scoredAt: "y" },
      },
    ];
    const out = applyHumanVerdict(entities, "a", verdict);
    const record = asRecord(out[0]);
    expect(record?.["humanVerdict"]).toEqual(verdict);
    // AI 的两套判定原样保留
    expect(record?.["review"]).toMatchObject({ pass: true });
    expect(record?.["imageReview"]).toMatchObject({ pass: true });
    expect(applyHumanVerdict(entities, "missing", verdict)).toBe(entities);
  });

  it("applyHumanCharacterVerdict：写角色裁决并保留 mode 快照（#2623）", () => {
    const verdictWithMode: HumanVerdict = {
      pass: false,
      note: "衣服不对",
      at: "t",
      rev: 2,
      mode: "reextract",
    };
    const characters = [{ id: "c1", rev: 2, name: "阿宁" }];
    const out = applyHumanCharacterVerdict(characters, "c1", verdictWithMode);
    const record = asRecord(out[0]);
    expect(record?.["humanVerdict"]).toEqual(verdictWithMode);
    expect(record?.["rev"]).toBe(2);
    expect(applyHumanCharacterVerdict(characters, "missing", verdictWithMode)).toBe(characters);
  });

  it("getRecordHumanVerdict：宽容读；没裁决过 → null", () => {
    expect(getRecordHumanVerdict({ humanVerdict: verdict })).toEqual(verdict);
    expect(getRecordHumanVerdict({})).toBeNull();
    expect(getRecordHumanVerdict({ humanVerdict: { note: "缺 pass" } })).toBeNull();
  });

  it("normalizeHumanRating：夹取 0~5 取整；非有限数 → null", () => {
    expect(normalizeHumanRating(3)).toBe(3);
    expect(normalizeHumanRating(7)).toBe(5);
    expect(normalizeHumanRating(-1)).toBe(0);
    expect(normalizeHumanRating(4.6)).toBe(5);
    expect(normalizeHumanRating("4")).toBeNull();
    expect(normalizeHumanRating(Number.NaN)).toBeNull();
  });

  it("applyHumanRating：写 / 清（null）；无命中原样返回入参引用", () => {
    const entities = [{ id: "a" }];
    expect(asRecord(applyHumanRating(entities, "a", 4)[0])?.["humanRating"]).toBe(4);
    expect(asRecord(applyHumanRating(entities, "a", null)[0])?.["humanRating"]).toBeNull();
    expect(applyHumanRating(entities, "missing", 4)).toBe(entities);
  });

  it("剧本裁决：applyScriptHumanVerdict 只动 humanVerdict，AI 判定 / 曲线 / 留档保留", () => {
    let state = normalizeScriptReviewState(null);
    state = applyScriptReview(state, {
      pass: false,
      issues: ["高潮缺失"],
      suggestion: "",
      scoredAt: "t1",
    });
    state = recordScriptRevision(state, "v0", "t0");
    state = applyScriptHumanVerdict(state, {
      pass: true,
      note: "人拍板过",
      at: "t2",
      digest: "d1",
    });
    expect(state.humanVerdict).toMatchObject({ pass: true, digest: "d1" });
    expect(state.review?.pass).toBe(false);
    expect(state.revisions.map((r) => r.markdown)).toEqual(["v0"]);
    // normalize 往返：脏 JSON 里的人工裁决也能宽容读回
    expect(normalizeScriptReviewState({ humanVerdict: verdict }).humanVerdict).toEqual(verdict);
    expect(normalizeScriptReviewState({}).humanVerdict).toBeNull();
  });
});
