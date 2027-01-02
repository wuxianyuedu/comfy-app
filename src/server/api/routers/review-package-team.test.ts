/**
 * 项目级 producer 成员导入评审包意见：按项目行读取生产数据，写入仍归项目 owner。
 * 走内存 SQLite 真仓储 + 临时产物根，不联网、不碰真实数据。
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
import { createCallerFactory } from "~/server/api/trpc";
import { db } from "~/server/db";
import * as schema from "~/server/db/schema";
import { reviewPackageRouter } from "~/server/api/routers/review-package";
import { isPlainRecord } from "~/lib/is-record";
import { projectRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { parseReviewYaml, serializeReviewYaml } from "~/lib/review-package/review-yaml";
import { createZip, readTextEntry, readZip } from "~/lib/review-package/zip";
import { getTestDb, seedUser } from "../../../../tests/harness";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(reviewPackageRouter);
const USER_ID = "user-a";
const PROJECT_ID = "proj_review_team";
let tempRoot = "";
let previousRoot: string | undefined;

function recordList(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter(isPlainRecord) : [];
}

function recordOf(value: unknown): Record<string, unknown> {
  return isPlainRecord(value) ? value : {};
}

function putArtifact(relPath: string, text: string): void {
  const abs = path.join(tempRoot, relPath);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, text);
}

async function seedFixture(): Promise<void> {
  seedUser(getTestDb(), { id: USER_ID, email: "a@test.dev" });
  putArtifact("projects/proj_review_team/t/final.png", "final-bytes");
  putArtifact("projects/proj_review_team/t/sketch.png", "sketch-bytes");
  putArtifact("projects/proj_review_team/t/portrait.png", "portrait-bytes");
  await projectRepository.upsertForUser(USER_ID, {
    id: PROJECT_ID,
    name: "团队评审项目",
    nodes: [
      {
        id: "n1",
        data: { imageUrl: "/api/generated/projects/proj_review_team/t/final.png" },
      },
    ],
    edges: [],
  });
  await productionRepository.upsertForUser(USER_ID, {
    id: PROJECT_ID,
    title: "雨夜",
    scriptMarkdown: "# 第一场\n雨夜街头。",
    shots: [
      {
        id: "shot-1",
        index: 1,
        rev: 2,
        description: "雨夜",
        dialogue: "你好",
        duration: 3,
        imageUrl: "/api/generated/projects/proj_review_team/t/final.png",
        previewUrl: "/api/generated/projects/proj_review_team/t/sketch.png",
      },
      { id: "shot-2", index: 2, rev: 1, description: "空镜", dialogue: "" },
    ],
    characters: [
      {
        id: "char-1",
        rev: 1,
        name: "小林",
        portraitUrl: "/api/generated/projects/proj_review_team/t/portrait.png",
      },
    ],
  });
}

function base64Of(zip: Uint8Array): string {
  return Buffer.from(zip).toString("base64");
}

async function editReviewZip(
  zipBase64: string,
  mutate: (doc: ReturnType<typeof parseReviewYaml>) => void,
): Promise<string> {
  const files = await readZip(new Uint8Array(Buffer.from(zipBase64, "base64")));
  const doc = parseReviewYaml(readTextEntry(files, "review.yaml") ?? "");
  mutate(doc);
  const entries = [...files.entries()].map(([entryPath, data]) =>
    entryPath === "review.yaml"
      ? { path: entryPath, data: new TextEncoder().encode(serializeReviewYaml(doc)) }
      : { path: entryPath, data },
  );
  return base64Of(createZip(entries));
}

beforeEach(async () => {
  previousRoot = process.env["COMFYAPP_GENERATED_ROOT"];
  tempRoot = mkdtempSync(path.join(tmpdir(), "review-pkg-team-"));
  process.env["COMFYAPP_GENERATED_ROOT"] = tempRoot;
  getTestDb().$reset();
  await seedFixture();
});

afterEach(() => {
  if (previousRoot === undefined) {
    delete process.env["COMFYAPP_GENERATED_ROOT"];
  } else {
    process.env["COMFYAPP_GENERATED_ROOT"] = previousRoot;
  }
  rmSync(tempRoot, { recursive: true, force: true });
});

describe("reviewPackage 团队协作", () => {
  it("项目级 producer 成员可导入他人项目的评审包意见，写入仍归项目 owner", async () => {
    const PRODUCER = "producer-1";
    const now = new Date();
    seedUser(getTestDb(), { id: PRODUCER, email: "producer@test.dev" });
    await db
      .insert(schema.teamMember)
      .values({ addedBy: USER_ID, createdAt: now, userId: PRODUCER });
    await db.insert(schema.teamRoleAssignment).values({
      assignedBy: USER_ID,
      createdAt: now,
      id: "tra-producer-1",
      role: "producer",
      scopeId: PROJECT_ID,
      scopeType: "project",
      updatedAt: now,
      userId: PRODUCER,
    });
    const ownerCaller = createCaller(makeCtx());
    const exported = await ownerCaller.exportReviewPackage({ projectId: PROJECT_ID });
    const edited = await editReviewZip(exported.base64, (doc) => {
      doc.shots[0]!.pass = true;
      doc.shots[0]!.note = "制片评审通过";
      doc.shots[0]!.rating = 5;
    });
    const member = createCaller(
      makeCtx({ user: { id: PRODUCER, email: "producer@test.dev", name: null } }),
    );
    const result = await member.importReviewPackage({
      projectId: PROJECT_ID,
      zipBase64: edited,
    });
    expect(result.applied.shotVerdicts).toBe(1);
    expect(result.errors).toEqual([]);
    const row = await productionRepository.getByProjectId(PROJECT_ID);
    expect(row?.userId).toBe(USER_ID);
    const shots = recordList(row?.shots);
    const shot1 = shots.find((shot) => shot["id"] === "shot-1");
    expect(recordOf(shot1?.["humanVerdict"])).toMatchObject({
      pass: true,
      note: "制片评审通过",
    });
    expect(shot1?.["humanRating"]).toBe(5);
  });
});
