import { describe, expect, it } from "vitest";

import { characterInputSchema, shotInputSchema } from "./write-input";
import { describeDraftDifference, type WorkshopDraftDto } from "./draft-sync-shared";

/* 变更差异摘要（ISSUE #5530）：本机 ↔ 服务端草稿的可读对比。 */

function makeDraft(overrides: Partial<WorkshopDraftDto> = {}): WorkshopDraftDto {
  return {
    characters: [],
    meta: { logline: "", title: "", tone: "", type: "short_video" },
    scenes: [],
    scriptMarkdown: "",
    shots: [],
    ...overrides,
  };
}

const shot = shotInputSchema.parse({ id: "s1", index: 1 });
const character = characterInputSchema.parse({ id: "c1", name: "林晚" });

describe("describeDraftDifference", () => {
  it("有一侧为 null → 提示有一侧没有草稿内容", () => {
    expect(describeDraftDifference(null, makeDraft())).toEqual(["有一侧没有草稿内容"]);
    expect(describeDraftDifference(makeDraft(), null)).toEqual(["有一侧没有草稿内容"]);
  });

  it("完全一致 → 提示无需采纳，不列差异", () => {
    const a = makeDraft({ scriptMarkdown: "正文", shots: [shot] });
    const b = makeDraft({ scriptMarkdown: "正文", shots: [shot] });
    expect(describeDraftDifference(a, b)).toEqual(["两侧内容一致，可能只是保存时间不同，无需采纳"]);
  });

  it("剧本不同 → 报字数", () => {
    const rows = describeDraftDifference(
      makeDraft({ scriptMarkdown: "短" }),
      makeDraft({ scriptMarkdown: "更长的剧本" }),
    );
    expect(
      rows.some(
        (row) =>
          row.startsWith("剧本：不同") && row.includes("本机 1 字") && row.includes("服务端 5 字"),
      ),
    ).toBe(true);
  });

  it("条数不同 → 报本机/服务端数量", () => {
    const rows = describeDraftDifference(makeDraft({ shots: [shot] }), makeDraft({ shots: [] }));
    expect(rows).toContain("镜头：本机 1条 / 服务端 0条");
  });

  it("条数一样但内容被改过 → 报内容不同", () => {
    const a = makeDraft({ characters: [character] });
    const b = makeDraft({ characters: [characterInputSchema.parse({ id: "c1", name: "林晚2" })] });
    expect(describeDraftDifference(a, b)).toContain("角色卡：内容不同");
  });

  it("键序不同但语义相同 → 不误报", () => {
    const a = makeDraft({ shots: [{ ...shot }] });
    const b = makeDraft({ shots: [{ ...shot }] });
    expect(describeDraftDifference(a, b)).toEqual(["两侧内容一致，可能只是保存时间不同，无需采纳"]);
  });

  it("已出图镜头数不同 → 报出图差异", () => {
    const imaged = { ...shot, imageUrl: "/api/generated/1.png" };
    const rows = describeDraftDifference(
      makeDraft({ shots: [imaged] }),
      makeDraft({ shots: [shot] }),
    );
    expect(rows).toContain("已出图镜头：本机 1 张 / 服务端 0 张");
  });
});
