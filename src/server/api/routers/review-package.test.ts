/**
 * FR-TM-02 服务端入口集成测试：评审包导出 / 导入意见转调既有裁决通道 / 项目包导出与导入。
 * 走内存 SQLite 真仓储 + 临时产物根（COMFYAPP_GENERATED_ROOT），不联网、不碰真实数据。
 */
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { db } from "~/server/db";
import * as schema from "~/server/db/schema";
import { reviewPackageRouter } from "~/server/api/routers/review-package";
import { isPlainRecord } from "~/lib/is-record";
import { projectRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { generatedRoot } from "~/lib/media/output-paths";
import { parseReviewYaml, serializeReviewYaml } from "~/lib/review-package/review-yaml";
import { createZip, readTextEntry, readZip } from "~/lib/review-package/zip";
import { getTestDb, seedUser } from "../../../../tests/harness";
import { errorEnvelope, makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(reviewPackageRouter);
const USER_ID = "user-a";
function recordList(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter(isPlainRecord) : [];
}
function recordOf(value: unknown): Record<string, unknown> {
  return isPlainRecord(value) ? value : {};
}
function sha256Of(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
function casUrlOf(text: string): string {
  const hash = sha256Of(text);
  return `/api/generated/objects/sha256/${hash.slice(0, 2)}/${hash}`;
}

function casDiskPathOf(text: string): string {
  const hash = sha256Of(text);
  return path.join(generatedRoot(), "objects", "sha256", hash.slice(0, 2), hash);
}
const PROJECT_ID = "proj_review_1";
let tempRoot = "";
let previousRoot: string | undefined;

function putArtifact(relPath: string, text: string): void {
  const abs = path.join(tempRoot, relPath);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, text);
}

async function seedFixture(): Promise<void> {
  seedUser(getTestDb(), { id: USER_ID, email: "a@test.dev" });
  putArtifact("projects/proj_review_1/t/final.png", "final-bytes");
  putArtifact("projects/proj_review_1/t/sketch.png", "sketch-bytes");
  putArtifact("projects/proj_review_1/t/portrait.png", "portrait-bytes");
  await projectRepository.upsertForUser(USER_ID, {
    id: PROJECT_ID,
    name: "测试项目",
    nodes: [{ id: "n1", data: { imageUrl: "/api/generated/projects/proj_review_1/t/final.png" } }],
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
        imageUrl: "/api/generated/projects/proj_review_1/t/final.png",
        previewUrl: "/api/generated/projects/proj_review_1/t/sketch.png",
      },
      { id: "shot-2", index: 2, rev: 1, description: "空镜", dialogue: "" },
    ],
    characters: [
      {
        id: "char-1",
        rev: 1,
        name: "小林",
        portraitUrl: "/api/generated/projects/proj_review_1/t/portrait.png",
        threeViewUrl: "/api/generated/projects/proj_review_1/t/missing.png",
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
  tempRoot = mkdtempSync(path.join(tmpdir(), "review-pkg-"));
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

describe("reviewPackage 路由", () => {
  it("导出评审包：剧本 / CSV / 定稿与草图 / 定妆照 / 空 review.yaml，缺失产物单独报出", async () => {
    const caller = createCaller(makeCtx());
    const out = await caller.exportReviewPackage({ projectId: PROJECT_ID });
    expect(out.fileName).toBe("review-proj_review_1.zip");
    expect(out.mimeType).toBe("application/zip");
    expect(out.summary).toEqual({ shots: 2, characters: 1, frames: 1 });
    expect(out.missingAssets).toEqual(["/api/generated/projects/proj_review_1/t/missing.png"]);
    const files = await readZip(new Uint8Array(Buffer.from(out.base64, "base64")));
    expect([...files.keys()].sort()).toEqual([
      "characters/char-1-portrait.png",
      "frames/shot-01-final.png",
      "frames/shot-01-sketch.png",
      "review.yaml",
      "script.md",
      "shots.csv",
    ]);
    expect(new TextDecoder().decode(files.get("script.md"))).toContain("雨夜街头");
    expect(new TextDecoder().decode(files.get("shots.csv"))).toContain("1,雨夜,你好,3");
    const doc = parseReviewYaml(readTextEntry(files, "review.yaml") ?? "");
    expect(doc.script.pass).toBeNull();
    expect(doc.shots.every((shot) => shot.pass === null && shot.rating === null)).toBe(true);
  });

  it("导入意见：逐条写回既有裁决 / 评分通道，旧版指纹给提示但仍写回", async () => {
    const caller = createCaller(makeCtx());
    const exported = await caller.exportReviewPackage({ projectId: PROJECT_ID });
    const edited = await editReviewZip(exported.base64, (doc) => {
      doc.script.pass = false;
      doc.script.note = "开场太慢";
      doc.script.rating = 3;
      doc.shots[0]!.pass = false;
      doc.shots[0]!.note = "重拍雨景";
      doc.shots[0]!.rating = 2;
      doc.shots[1]!.pass = true;
      doc.shots[1]!.note = "";
      doc.shots[1]!.rating = 5;
      doc.characters[0]!.pass = true;
      doc.characters[0]!.note = "定妆通过";
      doc.characters[0]!.rating = 4;
    });
    const result = await caller.importReviewPackage({
      projectId: PROJECT_ID,
      zipBase64: edited,
    });
    expect(result.stale).toBe(false);
    expect(result.applied).toEqual({
      script: true,
      shotVerdicts: 2,
      shotRatings: 2,
      characterVerdicts: 1,
    });
    expect(result.errors).toEqual([]);
    expect(result.notes.join("|")).toContain("剧本评分");
    expect(result.notes.join("|")).toContain("角色 char-1 的评分");
    const row = await productionRepository.getForUser(USER_ID, PROJECT_ID);
    const scriptReview = recordOf(row?.scriptReview);
    const scriptVerdict = recordOf(scriptReview["humanVerdict"]);
    expect(scriptVerdict["pass"]).toBe(false);
    expect(scriptVerdict["note"]).toBe("开场太慢");
    const shots = recordList(row?.shots);
    const shot1 = shots.find((shot) => shot["id"] === "shot-1");
    const shot2 = shots.find((shot) => shot["id"] === "shot-2");
    expect(recordOf(shot1?.["humanVerdict"])).toMatchObject({
      pass: false,
      note: "重拍雨景",
    });
    expect(shot1?.["humanRating"]).toBe(2);
    expect(recordOf(shot2?.["humanVerdict"])["pass"]).toBe(true);
    expect(shot2?.["humanRating"]).toBe(5);
    const characters = recordList(row?.characters);
    expect(
      recordOf(characters.find((item) => item["id"] === "char-1")?.["humanVerdict"]),
    ).toMatchObject({
      pass: true,
      note: "定妆通过",
    });

    // 项目内容变了：同包再导入要报旧版提示，但裁决仍写回
    await productionRepository.patchContent(USER_ID, PROJECT_ID, {
      scriptMarkdown: "# 第二版\n改过了。",
    });
    const staleResult = await caller.importReviewPackage({
      projectId: PROJECT_ID,
      zipBase64: edited,
    });
    expect(staleResult.stale).toBe(true);
    expect(staleResult.warning).toContain("旧版");
  });

  it("导入意见：未知镜头 / 角色进 errors 不吞，其余条目继续；超长备注截断并说明", async () => {
    const caller = createCaller(makeCtx());
    const exported = await caller.exportReviewPackage({ projectId: PROJECT_ID });
    const edited = await editReviewZip(exported.base64, (doc) => {
      doc.shots[0]!.pass = true;
      doc.shots[0]!.note = "长".repeat(260);
      doc.shots.push({
        ...doc.shots[0]!,
        id: "missing-shot",
        number: 99,
        note: "找不到",
      });
      doc.characters[0]!.pass = false;
      doc.characters[0]!.note = "换人";
      doc.characters.push({ ...doc.characters[0]!, id: "missing-char", name: "不存在" });
    });
    const result = await caller.importReviewPackage({ projectId: PROJECT_ID, zipBase64: edited });
    expect(result.applied.shotVerdicts).toBe(1);
    expect(result.applied.characterVerdicts).toBe(1);
    expect(result.errors.map((item) => `${item.section}:${item.id}`)).toEqual([
      "shots:missing-shot",
      "characters:missing-char",
    ]);
    expect(result.notes.join("|")).toContain("超过 200 字");
    const row = await productionRepository.getForUser(USER_ID, PROJECT_ID);
    const shots = recordList(row?.shots);
    const shot1Verdict = recordOf(shots.find((shot) => shot["id"] === "shot-1")?.["humanVerdict"]);
    expect(shot1Verdict["note"]).toHaveLength(200);

    // 去掉不存在条目后其余条目照常写回
    const fixed = await editReviewZip(exported.base64, (doc) => {
      doc.characters[0]!.pass = true;
      doc.characters[0]!.note = "";
    });
    const ok = await caller.importReviewPackage({ projectId: PROJECT_ID, zipBase64: fixed });
    expect(ok.applied.characterVerdicts).toBe(1);
    expect(ok.errors).toEqual([]);
  });

  it("导入拒收：缺 review.yaml / 坏 YAML / 项目不一致 / 坏 zip / 无生产数据", async () => {
    const caller = createCaller(makeCtx());
    const exported = await caller.exportReviewPackage({ projectId: PROJECT_ID });
    const files = await readZip(new Uint8Array(Buffer.from(exported.base64, "base64")));
    const withoutReview = base64Of(
      createZip(
        [...files.entries()]
          .filter(([entryPath]) => entryPath !== "review.yaml")
          .map(([entryPath, data]) => ({ path: entryPath, data })),
      ),
    );
    expect(
      (
        await errorEnvelope(
          caller.importReviewPackage({ projectId: PROJECT_ID, zipBase64: withoutReview }),
        )
      ).message,
    ).toContain("缺少 review.yaml");
    const badYaml = await editReviewZip(exported.base64, (doc) => {
      doc.projectId = "proj_other";
    });
    expect(
      (
        await errorEnvelope(
          caller.importReviewPackage({ projectId: PROJECT_ID, zipBase64: badYaml }),
        )
      ).message,
    ).toContain("与当前项目不一致");
    const broken = base64Of(
      createZip([
        {
          path: "review.yaml",
          data: new TextEncoder().encode("version: 9\n"),
        },
      ]),
    );
    expect(
      (
        await errorEnvelope(
          caller.importReviewPackage({ projectId: PROJECT_ID, zipBase64: broken }),
        )
      ).message,
    ).toContain("版本不受支持");
    expect(
      (
        await errorEnvelope(
          caller.importReviewPackage({ projectId: PROJECT_ID, zipBase64: "not-zip" }),
        )
      ).message,
    ).toContain("ZIP");
    expect(
      (
        await errorEnvelope(
          caller.importReviewPackage({ projectId: "proj_missing", zipBase64: exported.base64 }),
        )
      ).code,
    ).toBe("PRECONDITION_FAILED");
    expect(
      (await errorEnvelope(caller.exportReviewPackage({ projectId: "proj_missing" }))).code,
    ).toBe("PRECONDITION_FAILED");
  });

  it("项目包导出 → 导入：新项目 id、产物改写为 CAS 逻辑地址、原项目与原产物不动", async () => {
    const caller = createCaller(makeCtx());
    const exported = await caller.exportProjectPackage({ projectId: PROJECT_ID });
    expect(exported.fileName).toBe("project-proj_review_1.zip");
    expect(exported.assets).toBe(3);
    expect(exported.missingAssets).toEqual(["/api/generated/projects/proj_review_1/t/missing.png"]);
    const zipFiles = await readZip(new Uint8Array(Buffer.from(exported.base64, "base64")));
    expect([...zipFiles.keys()].sort()).toEqual([
      "assets/001-final.png",
      "assets/002-portrait.png",
      "assets/004-sketch.png",
      "manifest.json",
      "production.json",
      "project.json",
    ]);
    const manifest: unknown = JSON.parse(new TextDecoder().decode(zipFiles.get("manifest.json")));
    expect(recordOf(manifest)["version"]).toBe(2);
    const imported = await caller.importProjectPackage({ zipBase64: exported.base64 });
    expect(imported.projectId).toMatch(/^proj_[0-9a-f]{16}$/);
    expect(imported.projectId).not.toBe(PROJECT_ID);
    expect(imported.name).toBe("测试项目");
    expect(imported.assetsWritten).toBe(3);
    expect(imported.missingAssets).toEqual(["/api/generated/projects/proj_review_1/t/missing.png"]);
    expect(imported.warnings.length).toBe(1);
    const newProject = await projectRepository.findById(imported.projectId);
    expect(newProject?.name).toBe("测试项目");
    const nodes = recordList(newProject?.nodes);
    const nodeData = recordOf(nodes[0]?.["data"]);
    expect(nodeData["imageUrl"]).toBe(casUrlOf("final-bytes"));
    const newProduction = await productionRepository.getForUser(USER_ID, imported.projectId);
    expect(newProduction?.title).toBe("雨夜");
    const shots = recordList(newProduction?.shots);
    expect(shots[0]?.["imageUrl"]).toBe(casUrlOf("final-bytes"));
    expect(shots[0]?.["previewUrl"]).toBe(casUrlOf("sketch-bytes"));
    const written = casDiskPathOf("final-bytes");
    expect(existsSync(written)).toBe(true);
    expect(readFileSync(written, "utf8")).toBe("final-bytes");
    expect(existsSync(casDiskPathOf("sketch-bytes"))).toBe(true);
    expect(existsSync(casDiskPathOf("portrait-bytes"))).toBe(true);
    // 不再复制到新项目目录
    expect(existsSync(path.join(generatedRoot(), "projects", imported.projectId, "package"))).toBe(
      false,
    );
    // 原项目 / 原产物仍在
    const original = await productionRepository.getForUser(USER_ID, PROJECT_ID);
    const originalShots = recordList(original?.shots);
    expect(originalShots[0]?.["imageUrl"]).toBe(
      "/api/generated/projects/proj_review_1/t/final.png",
    );
    expect(existsSync(path.join(tempRoot, "projects/proj_review_1/t/final.png"))).toBe(true);
  });

  it("同一份项目包导入两次：同一素材只落一份 CAS 对象，两个项目引用各自可读", async () => {
    const caller = createCaller(makeCtx());
    const exported = await caller.exportProjectPackage({ projectId: PROJECT_ID });
    const first = await caller.importProjectPackage({ zipBase64: exported.base64 });
    const second = await caller.importProjectPackage({ zipBase64: exported.base64 });
    expect(second.projectId).not.toBe(first.projectId);
    const firstProduction = await productionRepository.getForUser(USER_ID, first.projectId);
    const secondProduction = await productionRepository.getForUser(USER_ID, second.projectId);
    const firstShot = recordList(firstProduction?.shots)[0];
    const secondShot = recordList(secondProduction?.shots)[0];
    expect(firstShot?.["imageUrl"]).toBe(casUrlOf("final-bytes"));
    expect(secondShot?.["imageUrl"]).toBe(firstShot?.["imageUrl"]);
    const hash = sha256Of("final-bytes");
    const prefixDir = path.join(generatedRoot(), "objects", "sha256", hash.slice(0, 2));
    const entries = readdirSync(prefixDir);
    expect(entries.filter((name) => name === hash)).toHaveLength(1);
    expect(readFileSync(casDiskPathOf("final-bytes"), "utf8")).toBe("final-bytes");
  });

  it("导入篡改 / 缺件的项目包：拒收并逐条指出文件，不写库、不删已有 CAS 对象", async () => {
    const caller = createCaller(makeCtx());
    const exported = await caller.exportProjectPackage({ projectId: PROJECT_ID });
    const files = await readZip(new Uint8Array(Buffer.from(exported.base64, "base64")));
    const tampered = new Map(files);
    tampered.set("assets/001-final.png", new TextEncoder().encode("tamper-data"));
    const tamperedZip = base64Of(
      createZip([...tampered.entries()].map(([entryPath, data]) => ({ path: entryPath, data }))),
    );
    const tamperedError = await errorEnvelope(
      caller.importProjectPackage({ zipBase64: tamperedZip }),
    );
    expect(tamperedError.code).toBe("BAD_REQUEST");
    expect(tamperedError.message).toContain("assets/001-final.png");
    expect(tamperedError.message).toMatch(/哈希不符|大小不符/);

    const missing = new Map(files);
    missing.delete("assets/002-portrait.png");
    const missingZip = base64Of(
      createZip([...missing.entries()].map(([entryPath, data]) => ({ path: entryPath, data }))),
    );
    const missingError = await errorEnvelope(
      caller.importProjectPackage({ zipBase64: missingZip }),
    );
    expect(missingError.code).toBe("BAD_REQUEST");
    expect(missingError.message).toContain("assets/002-portrait.png");
  });

  it("项目包导入拒收坏包；项目归属别人时导出 NOT_FOUND", async () => {
    const caller = createCaller(makeCtx());
    expect(
      (await errorEnvelope(caller.importProjectPackage({ zipBase64: "bad-zip" }))).message,
    ).toContain("ZIP");
    const emptyZip = base64Of(
      createZip([{ path: "readme.txt", data: new TextEncoder().encode("x") }]),
    );
    expect(
      (await errorEnvelope(caller.importProjectPackage({ zipBase64: emptyZip }))).message,
    ).toContain("manifest.json");
    seedUser(getTestDb(), { id: "user-b", email: "b@test.dev" });
    const other = createCaller(
      makeCtx({ user: { id: "user-b", email: "b@test.dev", name: null } }),
    );
    expect((await errorEnvelope(other.exportProjectPackage({ projectId: PROJECT_ID }))).code).toBe(
      "NOT_FOUND",
    );
    const denied = await db.select().from(schema.auditLog);
    expect(
      denied.some(
        (row) =>
          row.event === "permission_denied" &&
          row.objectId === PROJECT_ID &&
          row.userId === "user-b" &&
          row.actorId === "user-b",
      ),
    ).toBe(true);
  });

  it("系列授权成员可导出本系列项目包；无权限用户导入他人项目包被拒并写 permission_denied 审计", async () => {
    const now = new Date();
    seedUser(getTestDb(), { id: "user-m", email: "m@test.dev" });
    await db.insert(schema.series).values({
      createdAt: now,
      id: "series-1",
      title: "系列一",
      updatedAt: now,
      userId: USER_ID,
    });
    await db.insert(schema.season).values({
      createdAt: now,
      id: "season-1",
      seasonNumber: 1,
      seriesId: "series-1",
      title: "第一季",
      updatedAt: now,
    });
    await db.insert(schema.episode).values({
      createdAt: now,
      episodeNumber: 1,
      id: "ep-1",
      projectId: PROJECT_ID,
      seasonId: "season-1",
      synopsis: "",
      title: "第一集",
      updatedAt: now,
    });
    await db.insert(schema.teamMember).values({ addedBy: USER_ID, userId: "user-m" });
    await db.insert(schema.teamRoleAssignment).values({
      role: "producer",
      scopeId: "series-1",
      scopeType: "series",
      userId: "user-m",
    });
    const member = createCaller(
      makeCtx({ user: { id: "user-m", email: "m@test.dev", name: null } }),
    );
    const exportedByMember = await member.exportProjectPackage({ projectId: PROJECT_ID });
    expect(exportedByMember.assets).toBe(3);
    const exportedByOwner = await createCaller(makeCtx()).exportProjectPackage({
      projectId: PROJECT_ID,
    });
    const outsider = createCaller(
      makeCtx({ user: { id: "user-b", email: "b@test.dev", name: null } }),
    );
    const importedError = await errorEnvelope(
      outsider.importProjectPackage({ zipBase64: exportedByOwner.base64 }),
    );
    expect(importedError.code).toBe("FORBIDDEN");
    const auditRows = await db.select().from(schema.auditLog);
    expect(
      auditRows.some(
        (row) =>
          row.event === "permission_denied" &&
          row.objectId === PROJECT_ID &&
          row.userId === "user-b" &&
          row.actorId === "user-b",
      ),
    ).toBe(true);
  });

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

  it("导出引用了其他系列独占产物的项目包：跨系列默认拒绝并写 permission_denied 审计", async () => {
    seedUser(getTestDb(), { id: "user-b", email: "b@test.dev" });
    const foreignHash = "b".repeat(64);
    const foreignUrl = `/api/generated/objects/sha256/bb/${foreignHash}`;
    await productionRepository.upsertForUser("user-b", {
      id: "proj-b",
      shots: [{ id: "shot-b", imageUrl: foreignUrl }],
      title: "别的系列",
    });
    await projectRepository.upsertForUser(USER_ID, {
      edges: [],
      id: "proj-cross",
      name: "跨系列项目",
      nodes: [{ data: { imageUrl: foreignUrl }, id: "n1" }],
    });
    const caller = createCaller(makeCtx());
    const error = await errorEnvelope(caller.exportProjectPackage({ projectId: "proj-cross" }));
    expect(error.code).toBe("FORBIDDEN");
    expect(error.message).toContain("跨系列");
    const auditRows = await db.select().from(schema.auditLog);
    expect(
      auditRows.some(
        (row) =>
          row.event === "permission_denied" &&
          row.objectId === foreignUrl &&
          row.userId === USER_ID &&
          row.meta?.includes("cross_series") === true,
      ),
    ).toBe(true);
  });
});
