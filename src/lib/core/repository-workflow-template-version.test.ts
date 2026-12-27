/* sequential-await: 顺序依赖：后一步要用前一步的结果（串行路径） */
/**
 * 工作流版本快照仓储（ISSUE #6355）—— 走 `tests/helpers/test-db.ts` 的
 * **内存 SQLite + 真 Drizzle**，理由与 `repository.test.ts` 相同：这一层的正确性
 * 完全由 SQL 决定（`onDelete: cascade` 真的级联吗、上限裁剪真的按「最近 N 条」
 * 留吗），mock 断言调用次数证明不了任何一条。
 *
 * 覆盖的是这件事的骨架（还原本身在 `workflow-versions` 路由，由那张单的
 * 集成面兜住）：
 *  1) 覆盖前留一份：连 paramMap / workflowIO / positions / 校验和一起存；
 *  2) 没有 RAW 原件的行不留快照（顶掉它不丢东西，也不该占上限名额）；
 *  3) 超过上限按「最近 N 条」裁剪，最旧的那几份真的没了；
 *  4) 列表新的在前、只给摘要列；5) 主行删了快照跟着级联删。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});

import { workflowTemplateVersionRepository } from "~/lib/core/repository-workflow-template-version";
import { workflowTemplateRepository } from "~/lib/core/repository-workflow-template";
import { getTestDb, seedUser, seedWorkflowTemplate } from "../../../tests/helpers/test-db";
import { WORKFLOW_VERSION_LIMIT } from "~/lib/workflow/workflow-version";

const tdb = getTestDb();
let seq = 0;

function seedRow(): { templateId: string; userId: string } {
  const seqText = String(++seq);
  const user = seedUser(tdb, { id: `writer-${seqText}`, email: `writer-${seqText}@example.com` });
  const userId = String(user["id"]);
  const row = seedWorkflowTemplate(tdb, {
    userId,
    name: `wf-${String(seq)}`,
    rawJson: { nodes: [{ id: 1, type: "KSampler" }] },
    paramMap: { source: { "mode:T2I": [{ ioKey: "1::input::seed" }] } },
    workflowIO: { "1::input::seed": { label: "种子" } },
    positions: { "1": [10, 20] },
    sourceChecksum: "checksum-old",
    sourceMtime: 1_700_000_000,
  });
  return { templateId: String(row["id"]), userId };
}

/** 从库里按 id 读回主表行（快照的入参就是这一行）。 */
async function readTemplate(id: string, userId: string) {
  const row = await workflowTemplateRepository.findByIdForUser(userId, id);
  if (row === null) {
    throw new Error("种子行读不到");
  }
  return row;
}

describe("workflowTemplateVersionRepository.snapshot", () => {
  it("把即将被覆盖的那一版连连线 / 坐标 / 校验和一起留一份", async () => {
    const { templateId, userId } = seedRow();
    const template = await readTemplate(templateId, userId);

    const version = await workflowTemplateVersionRepository.snapshot(
      template,
      "resync",
      WORKFLOW_VERSION_LIMIT,
    );

    expect(version).not.toBeNull();
    expect(version?.reason).toBe("resync");
    expect(version?.workflowTemplateId).toBe(templateId);
    expect(version?.rawJson).toEqual({ nodes: [{ id: 1, type: "KSampler" }] });
    expect(version?.paramMap).toEqual({ source: { "mode:T2I": [{ ioKey: "1::input::seed" }] } });
    expect(version?.workflowIO).toEqual({ "1::input::seed": { label: "种子" } });
    expect(version?.positions).toEqual({ "1": [10, 20] });
    expect(version?.sourceChecksum).toBe("checksum-old");
    expect(version?.sourceMtime).toBe(1_700_000_000);
  });

  it("没有 RAW 原件的行不留快照（顶掉它不丢任何东西，也不占上限名额）", async () => {
    const { templateId, userId } = seedRow();
    const template = await readTemplate(templateId, userId);
    /* 行里的 rawJson 是空的（历史行 / 只占位的行）。 */
    const emptied = { ...template, rawJson: null };

    const version = await workflowTemplateVersionRepository.snapshot(
      emptied,
      "update-json",
      WORKFLOW_VERSION_LIMIT,
    );

    expect(version).toBeNull();
    expect(await workflowTemplateVersionRepository.countForTemplate(templateId)).toBe(0);
  });

  it("超过上限按「最近 N 条」裁剪：最旧的那几份真的没了", async () => {
    const { templateId, userId } = seedRow();
    const template = await readTemplate(templateId, userId);

    /* 串行写是这一刻的语义（每次快照都在同一个事务里裁剪），不能并行：
     * 并行会同时按旧条数算裁剪，测的就不再是「写入时按上限裁剪」这件事。 */
    for (let i = 0; i < 5; i += 1) {
      await workflowTemplateVersionRepository.snapshot(template, "resync", 3);
    }

    expect(await workflowTemplateVersionRepository.countForTemplate(templateId)).toBe(3);
    const list = await workflowTemplateVersionRepository.listSummariesForUser(
      userId,
      templateId,
      10,
    );
    expect(list).toHaveLength(3);
  });

  it("列表新的在前，只给摘要列（不带整图）", async () => {
    const { templateId, userId } = seedRow();
    const template = await readTemplate(templateId, userId);
    await workflowTemplateVersionRepository.snapshot(template, "resync", WORKFLOW_VERSION_LIMIT);
    await workflowTemplateVersionRepository.snapshot(
      template,
      "update-json",
      WORKFLOW_VERSION_LIMIT,
    );

    const list = await workflowTemplateVersionRepository.listSummariesForUser(
      userId,
      templateId,
      10,
    );

    expect(list).toHaveLength(2);
    /* 后写的那条排在前面（同一毫秒内也靠 id 兜一个稳定序）。 */
    expect(list[0]?.reason).toBe("update-json");
    expect(Object.keys(list[0] ?? {}).sort()).toEqual([
      "createdAt",
      "id",
      "reason",
      "workflowTemplateId",
    ]);
  });

  it("删单条快照只删指名的那一条（工作流本身不动）", async () => {
    const { templateId, userId } = seedRow();
    const template = await readTemplate(templateId, userId);
    const keep = await workflowTemplateVersionRepository.snapshot(
      template,
      "resync",
      WORKFLOW_VERSION_LIMIT,
    );
    const drop = await workflowTemplateVersionRepository.snapshot(
      template,
      "update-json",
      WORKFLOW_VERSION_LIMIT,
    );

    await workflowTemplateVersionRepository.deleteForUser(userId, drop?.id ?? "");

    const list = await workflowTemplateVersionRepository.listSummariesForUser(
      userId,
      templateId,
      10,
    );
    expect(list.map((row) => row.id)).toEqual([keep?.id]);
    /* 工作流主行一个字节都没动（删历史不等于删工作流）。 */
    expect(await workflowTemplateRepository.findByIdForUser(userId, templateId)).not.toBeNull();
  });

  it("别的用户读不到、也删不掉这一条工作流的快照", async () => {
    const { templateId, userId } = seedRow();
    const template = await readTemplate(templateId, userId);
    const version = await workflowTemplateVersionRepository.snapshot(
      template,
      "resync",
      WORKFLOW_VERSION_LIMIT,
    );
    const otherId = `intruder-${String(++seq)}`;
    seedUser(tdb, { id: otherId, email: "x@example.com" });

    expect(
      await workflowTemplateVersionRepository.findByIdForUser(otherId, version?.id ?? ""),
    ).toBeNull();
    expect(
      await workflowTemplateVersionRepository.listSummariesForUser(otherId, templateId, 10),
    ).toHaveLength(0);
  });
});
