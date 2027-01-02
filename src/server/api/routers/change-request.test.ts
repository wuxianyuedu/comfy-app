/**
 * FR-TM-04 验收：AI 改分镜 → 落待批变更单 → 批准前旧值不变 → 批准后生效且审计多一条；
 * 另覆盖驳回不改内容、auto 策略自动审批、tRPC 写操作中间件 before/after 留痕与只读筛选。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/server/agent/run-engine", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory26(),
);

import { createCallerFactory } from "~/server/api/trpc";
import { appRouter } from "~/server/api/root";
import { auditRouter } from "./audit";
import { changeRequestRouter } from "./change-request";
import { productionRepository } from "~/lib/core/repository-production";
import { normalizeProductionRun } from "~/lib/production/run-types";
import * as schema from "~/server/db/schema";
import { writeAiContentPatch } from "~/server/lib/change-request";
import { getTestDb, seedUser } from "../../../../tests/harness";
import { makeCtx, makeUser } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(appRouter);
const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj-audit";
const OLD_SHOT = { id: "s1", index: 0, prompt: "旧分镜", rev: 0, status: "idle" };
const NEW_SHOT = { ...OLD_SHOT, prompt: "AI 新分镜", description: "新描述" };

async function seedProduction(): Promise<void> {
  tdb.$reset();
  seedUser(tdb, { email: "a@test.dev", id: USER });
  await productionRepository.upsertForUser(USER, {
    characters: [],
    id: PROJ,
    logline: "",
    progress: { rendered: false, stage: "storyboard" },
    scenes: [],
    scriptMarkdown: "# 剧本",
    shots: [OLD_SHOT],
    title: "审计测试",
    tone: "",
    type: "short_video",
  });
  const row = await productionRepository.getForUser(USER, PROJ);
  const run = normalizeProductionRun(row?.run);
  await productionRepository.updateRun(USER, PROJ, {
    ...run,
    approvalMode: "stage",
    awaitingStage: "storyboard",
    runId: "run-1",
    stage: "storyboard",
    status: "awaiting_approval",
  });
}

function callerOf(id = USER) {
  return createCaller(makeCtx({ user: makeUser({ email: `${id}@test.dev`, id }) }));
}

beforeEach(async () => {
  await seedProduction();
});

describe("FR-TM-04 AI 变更单与审计", () => {
  it("AI 改分镜 → 待批 → 批准前旧值 → run.approve 后生效且审计多一条", async () => {
    const caller = callerOf();
    const proposed = await writeAiContentPatch({
      userId: USER,
      projectId: PROJ,
      run: { approvalMode: "stage", runId: "run-1" },
      patch: { shots: [NEW_SHOT] },
      reason: "AI 改分镜",
    });
    expect(proposed.status).toBe("pending");
    expect(proposed.requestId).not.toBeNull();

    const beforeApprove = await productionRepository.getForUser(USER, PROJ);
    expect(beforeApprove?.shots).toEqual([OLD_SHOT]);

    const pending = await caller.changeRequest.list({
      projectId: PROJ,
      status: "pending",
    });
    expect(pending.items).toHaveLength(1);
    expect(pending.items[0]).toMatchObject({
      actorType: "ai",
      runId: "run-1",
      status: "pending",
    });
    expect(pending.items[0]?.before).toMatchObject({ shots: [OLD_SHOT] });
    expect(pending.items[0]?.after).toMatchObject({ shots: [NEW_SHOT] });

    const requestedAudit = await caller.audit.list({
      actorType: "ai",
      projectId: PROJ,
    });
    expect(requestedAudit.items.some((row) => row.event === "change_requested")).toBe(true);
    const requestedRow = requestedAudit.items.find((row) => row.event === "change_requested");
    expect(requestedRow?.runId).toBe("run-1");
    expect(requestedRow?.before).toMatchObject({ shots: [OLD_SHOT] });
    expect(requestedRow?.after).toMatchObject({ shots: [NEW_SHOT] });

    await caller.run.approve({ projectId: PROJ });

    const afterApprove = await productionRepository.getForUser(USER, PROJ);
    expect(afterApprove?.shots).toEqual([NEW_SHOT]);

    const approved = await caller.changeRequest.list({ projectId: PROJ });
    expect(approved.items[0]).toMatchObject({ status: "approved" });
    expect(approved.items[0]?.decidedBy).toBe(USER);

    const auditRows = await tdb.select().from(schema.auditLog);
    const approvalRows = auditRows.filter((row) => row.event === "change_approved");
    expect(approvalRows).toHaveLength(1);
    expect(approvalRows[0]).toMatchObject({
      actorId: USER,
      actorType: "human",
      changeRequestId: proposed.requestId,
      outcome: "applied",
      runId: "run-1",
    });
    expect(JSON.parse(approvalRows[0]?.before ?? "null")).toMatchObject({ shots: [OLD_SHOT] });
    expect(JSON.parse(approvalRows[0]?.after ?? "null")).toMatchObject({ shots: [NEW_SHOT] });

    const humanAudit = await caller.audit.list({ actorType: "human", projectId: PROJ });
    expect(humanAudit.items.some((row) => row.event === "run_approved")).toBe(true);
  });

  it("驳回：内容保持旧值，落 change_rejected 审计", async () => {
    const caller = callerOf();
    const proposed = await writeAiContentPatch({
      userId: USER,
      projectId: PROJ,
      run: { approvalMode: "stage", runId: "run-1" },
      patch: { shots: [NEW_SHOT] },
      reason: "AI 改分镜",
    });
    await caller.changeRequest.reject({ id: proposed.requestId!, note: "不通过" });

    const row = await productionRepository.getForUser(USER, PROJ);
    expect(row?.shots).toEqual([OLD_SHOT]);
    const list = await caller.changeRequest.list({ projectId: PROJ });
    expect(list.items[0]).toMatchObject({
      decisionNote: "不通过",
      decidedBy: USER,
      status: "rejected",
    });
    const auditRows = await caller.audit.list({ projectId: PROJ });
    expect(auditRows.items.some((item) => item.event === "change_rejected")).toBe(true);
    expect(auditRows.items.some((item) => item.event === "change_approved")).toBe(false);
  });

  it("人类提案 → 待批 → changeRequest.approve 生效，只读审计可查", async () => {
    const ctx = makeCtx({ user: makeUser({ email: `${USER}@test.dev`, id: USER }) });
    const changeCaller = createCallerFactory(changeRequestRouter)(ctx);
    const auditCaller = createCallerFactory(auditRouter)(ctx);
    const proposed = await changeCaller.requestContent({
      projectId: PROJ,
      reason: "人工覆盖分镜",
      patch: { shots: [NEW_SHOT] },
    });
    expect(proposed.request.status).toBe("pending");
    expect((await productionRepository.getForUser(USER, PROJ))?.shots).toEqual([OLD_SHOT]);

    const approved = await changeCaller.approve({ id: proposed.request.id });
    expect(approved.request.status).toBe("approved");
    expect((await productionRepository.getForUser(USER, PROJ))?.shots).toEqual([NEW_SHOT]);

    const audit = await auditCaller.list({ projectId: PROJ });
    expect(audit.items.some((row) => row.event === "change_requested")).toBe(true);
    expect(audit.items.some((row) => row.event === "change_approved")).toBe(true);
  });

  it("提案后同字段被改：批准返回 CONFLICT、保留 pending、不静默覆盖新内容", async () => {
    const ctx = makeCtx({ user: makeUser({ email: `${USER}@test.dev`, id: USER }) });
    const changeCaller = createCallerFactory(changeRequestRouter)(ctx);
    const proposed = await changeCaller.requestContent({
      projectId: PROJ,
      reason: "旧提案",
      patch: { shots: [NEW_SHOT] },
    });
    const CONFLICT_SHOT = { ...OLD_SHOT, prompt: "提案后的人工新改动" };
    await productionRepository.patchContent(USER, PROJ, { shots: [CONFLICT_SHOT] });

    await expect(changeCaller.approve({ id: proposed.request.id })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(changeCaller.approve({ id: proposed.request.id })).rejects.toThrow("shots");
    expect((await productionRepository.getForUser(USER, PROJ))?.shots).toEqual([CONFLICT_SHOT]);
    const list = await changeCaller.list({ projectId: PROJ });
    expect(list.items.find((item) => item.id === proposed.request.id)?.status).toBe("pending");
  });

  it("auto 审批策略：提案后立即生效，仍留提案与批准两条审计", async () => {
    const caller = callerOf();
    const result = await writeAiContentPatch({
      userId: USER,
      projectId: PROJ,
      run: { approvalMode: "auto", runId: "run-auto" },
      patch: { shots: [NEW_SHOT] },
      reason: "auto 自动落盘",
    });
    expect(result.status).toBe("approved");
    const row = await productionRepository.getForUser(USER, PROJ);
    expect(row?.shots).toEqual([NEW_SHOT]);
    const list = await caller.changeRequest.list({ projectId: PROJ });
    expect(list.items[0]).toMatchObject({ decidedBy: "policy:auto", status: "approved" });
    const events = (await tdb.select().from(schema.auditLog)).map((item) => item.event);
    expect(events).toContain("change_requested");
    expect(events).toContain("change_approved");
  });

  it("人类写操作经 tRPC 中间件留 before/after，并可按对象/actor 筛选", async () => {
    const caller = callerOf();
    await caller.run.setHumanVerdict({
      kind: "shot",
      note: "人工通过",
      pass: true,
      projectId: PROJ,
      targetId: "s1",
    });
    const row = await productionRepository.getForUser(USER, PROJ);
    expect(row?.shots).toMatchObject([{ humanVerdict: { pass: true } }]);

    const auditRows = await caller.audit.list({
      actorType: "human",
      objectType: "run",
      projectId: PROJ,
    });
    const update = auditRows.items.find((item) => item.event === "record_updated");
    expect(update?.before).toBeTruthy();
    expect(update?.after).toBeTruthy();
    expect(JSON.stringify(update?.after)).toContain("shots");
  });

  it("项目级 producer 成员可控制运行、提交并审批变更单，owner 与成员审计互见", async () => {
    const PRODUCER = "producer-1";
    seedUser(tdb, { email: "producer@test.dev", id: PRODUCER });
    await tdb.insert(schema.teamMember).values({ addedBy: USER, userId: PRODUCER });
    await tdb.insert(schema.teamRoleAssignment).values({
      role: "producer",
      scopeId: PROJ,
      scopeType: "project",
      userId: PRODUCER,
    });
    const producer = callerOf(PRODUCER);
    const owner = callerOf();

    // 运行控制：按项目行写入，owner 仍是生产行归属人
    await producer.run.setHumanVerdict({
      kind: "shot",
      note: "制片通过",
      pass: true,
      projectId: PROJ,
      targetId: "s1",
    });
    const afterRun = await productionRepository.getByProjectId(PROJ);
    expect(afterRun?.shots).toMatchObject([{ humanVerdict: { pass: true } }]);
    expect(afterRun?.userId).toBe(USER);

    // 成员提交并审批变更单
    const proposed = await producer.changeRequest.requestContent({
      patch: { shots: [NEW_SHOT] },
      projectId: PROJ,
      reason: "制片调整分镜",
    });
    expect(proposed.request.status).toBe("pending");
    const approved = await producer.changeRequest.approve({ id: proposed.request.id });
    expect(approved.request.status).toBe("approved");
    expect(approved.request.decidedBy).toBe(PRODUCER);
    const afterApprove = await productionRepository.getByProjectId(PROJ);
    expect(afterApprove?.shots).toEqual([NEW_SHOT]);
    expect(afterApprove?.userId).toBe(USER);

    // owner 再提一单，成员与 owner 都能看到双方记录与审计
    const ownerProposal = await owner.changeRequest.requestContent({
      projectId: PROJ,
      reason: "owner 提案",
      patch: { scriptMarkdown: "# 更新剧本" },
    });
    const ownerList = await owner.changeRequest.list({ projectId: PROJ });
    expect(ownerList.items.map((item) => item.id)).toEqual(
      expect.arrayContaining([proposed.request.id, ownerProposal.request.id]),
    );
    const producerList = await producer.changeRequest.list({ projectId: PROJ });
    expect(producerList.items.map((item) => item.id)).toEqual(
      expect.arrayContaining([proposed.request.id, ownerProposal.request.id]),
    );

    const producerAudit = await producer.audit.list({ projectId: PROJ });
    const actorIds = new Set(producerAudit.items.map((item) => item.actorId));
    expect(actorIds.has(PRODUCER)).toBe(true);
    expect(actorIds.has(USER)).toBe(true);
    const ownerAudit = await owner.audit.list({ projectId: PROJ });
    const ownerActorIds = new Set(ownerAudit.items.map((item) => item.actorId));
    expect(ownerActorIds.has(PRODUCER)).toBe(true);
    expect(ownerActorIds.has(USER)).toBe(true);
  });
});
