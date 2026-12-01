/**
 * 帧级评审纯判据（ISSUE #5502）：锚点、原因模板、状态写入与 CSV 报告。
 * 判据只有一份，视图与 hook 都通过它读写，不在组件里另算。
 */
import { describe, expect, it } from "vitest";

import {
  addAnnotation,
  applyShotReview,
  approvedOfVerdict,
  decideShot,
  emptyShotReview,
  hasAnchor,
  normalizeShotReview,
  openAnnotationCount,
  REJECTION_REASONS,
  reviewReportCsv,
  setAnnotationStatus,
} from "~/lib/workshop/shot-review";

const at = "2026-12-01T00:00:00.000Z";

describe("评审记录归一", () => {
  it("空记录 = 待审 + 无批注", () => {
    expect(emptyShotReview()).toEqual({ annotations: [], verdict: "pending" });
  });

  it("脏值归到空评审，不让坏记录炸掉分镜表", () => {
    expect(normalizeShotReview("bad")).toEqual(emptyShotReview());
    expect(normalizeShotReview(null)).toEqual(emptyShotReview());
  });

  it("合法记录原样保留", () => {
    const record = { annotations: [], verdict: "approved", reason: "ok" };
    expect(normalizeShotReview(record)).toMatchObject(record);
  });
});

describe("批注锚点", () => {
  it("帧号 / 时间码 / 区域 / 台词任一带上即算有锚点", () => {
    expect(hasAnchor({})).toBe(false);
    expect(hasAnchor({ frame: 0 })).toBe(true);
    expect(hasAnchor({ timecode: "00:00:01:12" })).toBe(true);
    expect(hasAnchor({ dialogue: "台词" })).toBe(true);
    expect(hasAnchor({ region: { x: 1, y: 2, w: 3, h: 4 } })).toBe(true);
    expect(hasAnchor({ timecode: "  " })).toBe(false);
  });

  it("新增 / 关闭 / 重开批注：不改原对象，空正文不记", () => {
    const review = emptyShotReview();
    const ann = {
      anchor: {},
      id: "a",
      author: "本机",
      body: "换脸",
      createdAt: at,
      status: "open" as const,
    };
    const withAnn = addAnnotation(review, ann);
    expect(review.annotations).toEqual([]);
    expect(withAnn.annotations).toHaveLength(1);
    expect(addAnnotation(review, { ...ann, body: "  " }).annotations).toEqual([]);

    const closed = setAnnotationStatus(withAnn, "a", "resolved");
    expect(openAnnotationCount(closed)).toBe(0);
    expect(openAnnotationCount(setAnnotationStatus(closed, "a", "open"))).toBe(1);
    expect(setAnnotationStatus(withAnn, "missing", "resolved")).toBe(withAnn);
  });
});

describe("终审写入", () => {
  it("通过不需要原因；驳回 / 返修必须选模板且写说明", () => {
    const base = { decidedAt: at, decidedBy: "本机" };
    expect(decideShot(emptyShotReview(), { ...base, verdict: "approved" })).toMatchObject({
      verdict: "approved",
    });
    expect(decideShot(emptyShotReview(), { ...base, verdict: "rejected" })).toBeNull();
    expect(
      decideShot(emptyShotReview(), {
        ...base,
        verdict: "rejected",
        reasonCode: "other",
        reason: "  ",
      }),
    ).toBeNull();
    expect(
      decideShot(emptyShotReview(), {
        ...base,
        verdict: "rework",
        reasonCode: "consistency",
        reason: "服装漂移",
        versionId: "v2",
      }),
    ).toMatchObject({ verdict: "rework", versionId: "v2", reason: "服装漂移" });
    expect(REJECTION_REASONS.some((r) => r.code === "consistency")).toBe(true);
  });

  it("待审不是终审结论", () => {
    expect(
      decideShot(emptyShotReview(), { decidedAt: at, decidedBy: "本机", verdict: "pending" }),
    ).toBeNull();
  });

  it("评审结论驱动 approved：驳回/返修 false、通过 true、待审保留", () => {
    expect(approvedOfVerdict("rejected", true)).toBe(false);
    expect(approvedOfVerdict("rework", true)).toBe(false);
    expect(approvedOfVerdict("approved", false)).toBe(true);
    expect(approvedOfVerdict("pending", undefined)).toBeUndefined();
  });

  it("写回镜头数组只替换命中项，不改原对象", () => {
    const shots = [
      { id: "a", approved: true },
      { id: "b", approved: true },
    ];
    const review = decideShot(emptyShotReview(), {
      decidedAt: at,
      decidedBy: "本机",
      reason: "构图",
      reasonCode: "composition",
      verdict: "rejected",
    });
    expect(review).not.toBeNull();
    const next = applyShotReview(shots, "b", review!);
    expect(next[0]).toBe(shots[0]);
    expect(next[1]).toMatchObject({ approved: false, review });
    expect(shots[1]?.approved).toBe(true);
    expect(applyShotReview(shots, "missing", review!)).toEqual(shots);
  });
});

describe("评审报告", () => {
  it("CSV 含表头与逐镜结论，按镜头可定位", () => {
    const rows = [
      {
        id: "s1",
        review: { verdict: "approved", annotations: [] },
      },
      {
        id: "s2",
        review: {
          verdict: "rejected",
          reasonCode: "consistency",
          reason: "换脸",
          annotations: [{ id: "a", body: "帧 12 换脸", createdAt: at, status: "open" }],
        },
      },
    ];
    const csv = reviewReportCsv(rows);
    expect(csv).toContain("镜头,结论,原因分类,原因,未决批注");
    expect(csv).toContain('"s1","通过"');
    expect(csv).toContain('"s2","驳回","角色/场景一致性","换脸","1"');
  });
});
