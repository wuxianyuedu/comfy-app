// 工坊编排器层乐观并发：getSession 版本凭据、写工具 expectedUpdatedAt
// 透传、返回值上的 stale / updatedAt 读数与同镜头冲突拒绝。
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { workshopDb: createTestDb() };
});

import { eq } from "drizzle-orm";
import type { Shot } from "~/lib/workshop/types";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";
import { production, workshopSession } from "../db/schema";
import { workshopDb } from "./db";
import * as orchestrator from "./orchestrator";
import * as repo from "./repository";
import { WriteConflictError } from "./write-merge";
import { writeOutcomeOf } from "./write-outcome";

const tdb = getTestDb();

function mkShot(id: string, prompt: string, index = 1): Shot {
  return {
    id,
    index,
    sceneId: "",
    sceneHeading: "",
    shotType: "medium",
    description: "原描述",
    characterIds: [],
    prompt,
    negativePrompt: "",
    params: {},
    status: "idle",
  };
}

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

async function seeded() {
  const { sessionId } = await repo.createSession({ title: "编排器 CAS" });
  const rows = await workshopDb
    .select()
    .from(workshopSession)
    .where(eq(workshopSession.id, sessionId));
  const prodId = rows[0]?.projectId;
  if (prodId === undefined || prodId === null) {
    throw new Error("绑定失败：会话行没有 projectId");
  }
  await workshopDb
    .update(production)
    .set({ shots: [mkShot("s1", "旧提示词", 1), mkShot("s2", "旧二号", 2)] })
    .where(eq(production.id, prodId));
  return { prodId, sessionId };
}

describe("工坊编排器乐观并发", () => {
  it("getSession 带 updatedAt；setMeta 带 expectedUpdatedAt 成功时返回新版本读数", async () => {
    const { sessionId } = await seeded();
    const read = await orchestrator.getSession(sessionId);
    if (!read) {
      throw new Error("会话不存在");
    }
    expect(typeof read.updatedAt).toBe("string");
    expect(read.updatedAt).not.toBe("");

    const saved = await orchestrator.setMeta(
      sessionId,
      { title: "新标题" },
      { expectedUpdatedAt: read.updatedAt },
    );
    expect(saved.title).toBe("新标题");
    const outcome = writeOutcomeOf(saved);
    expect(outcome?.stale).toBe(false);
    expect(outcome?.updatedAt).not.toBe(read.updatedAt);
  });

  it("两个客户端带基线 patch 同一镜头：后者被拒并点名冲突镜头", async () => {
    const { sessionId } = await seeded();
    const readA = await orchestrator.getSession(sessionId);
    const readB = await orchestrator.getSession(sessionId);
    if (!readA || !readB) {
      throw new Error("会话不存在");
    }
    await orchestrator.patchShot(
      sessionId,
      "s1",
      { description: "A 改的描述" },
      { expectedUpdatedAt: readA.updatedAt },
    );
    let caught: unknown;
    try {
      await orchestrator.patchShot(
        sessionId,
        "s1",
        { description: "B 改的描述" },
        { expectedUpdatedAt: readB.updatedAt },
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(WriteConflictError);
    expect(caught instanceof Error ? caught.message : "").toContain("s1");
  });
});
