import { describe, expect, it, vi } from "vitest";

const review = vi.hoisted(() => ({
  reviewScript: vi.fn(() => Promise.resolve({ verdict: { pass: true }, history: [] })),
  reviseScript: vi.fn(() => Promise.resolve("# revised")),
  reviewContent: vi.fn(() => Promise.resolve({ pass: true, score: 90 })),
  reviewShotImage: vi.fn(() => Promise.resolve({ pass: true, score: 88 })),
  autoselectShotImage: vi.fn(() => Promise.resolve({ winnerTaskId: "t2" })),
  regenerateShot: vi.fn(() => Promise.resolve(undefined)),
}));

const workshopRepo = vi.hoisted(() => ({
  getSession: vi.fn(),
  saveSession: vi.fn(),
  updateState: vi.fn(() => Promise.resolve(undefined)),
}));

const scriptRevisions = vi.hoisted(() => ({
  listScriptRevisions: vi.fn(() => Promise.resolve({ versions: [] })),
  restoreScriptRevision: vi.fn(() =>
    Promise.resolve({ undoRevisionId: "rev2", markdown: "# old", restoredId: "rev1" }),
  ),
}));

vi.mock("~/server/agent/review", () => review);
vi.mock("~/server/agent/script-revisions", () => scriptRevisions);
vi.mock("~/server/workshop/repository", () => workshopRepo);

import { reviewMethods, writeBackImageToSession } from "./workshop-media-executor-review";

describe("workshop-media-executor-review", () => {
  it("reviewMethods delegates to review functions with resolved owner", async () => {
    const resolveOwner = vi.fn(() => Promise.resolve({ projectId: "p1", userId: "u1" }));
    const m = reviewMethods(resolveOwner);

    await expect(m.reviewScript({ sessionId: "s1" })).resolves.toEqual({
      verdict: { pass: true },
      history: [],
    });
    expect(review.reviewScript).toHaveBeenCalledWith("u1", "p1");

    await expect(m.reviseScript({ sessionId: "s1" })).resolves.toEqual({ markdown: "# revised" });
    expect(review.reviseScript).toHaveBeenCalledWith("u1", "p1");

    await expect(m.listScriptRevisions?.({ sessionId: "s1" })).resolves.toEqual({ versions: [] });
    expect(scriptRevisions.listScriptRevisions).toHaveBeenCalledWith("u1", "p1");

    await expect(
      m.restoreScriptRevision?.({ sessionId: "s1", revisionId: "rev1" }),
    ).resolves.toEqual({ undoRevisionId: "rev2", markdown: "# old", restoredId: "rev1" });
    expect(scriptRevisions.restoreScriptRevision).toHaveBeenCalledWith("u1", "p1", "rev1");

    await expect(m.reviewShot({ sessionId: "s1", shotId: "shot-1" })).resolves.toEqual({
      verdict: { pass: true, score: 90 },
    });
    expect(review.reviewContent).toHaveBeenCalledWith("u1", "p1", "shot", "shot-1");

    await expect(m.reviewShotImageReview({ sessionId: "s1", shotId: "shot-1" })).resolves.toEqual({
      verdict: { pass: true, score: 88 },
    });
    expect(review.reviewShotImage).toHaveBeenCalledWith("u1", "p1", "shot-1");

    await expect(m.reviewCharacter({ sessionId: "s1", characterId: "c1" })).resolves.toEqual({
      verdict: { pass: true, score: 90 },
    });
    expect(review.reviewContent).toHaveBeenCalledWith("u1", "p1", "character", "c1");

    await expect(
      m.autoselectShot({ sessionId: "s1", shotId: "shot-1", taskIds: ["t1", "t2"] }),
    ).resolves.toEqual({
      winnerTaskId: "t2",
    });
    expect(review.autoselectShotImage).toHaveBeenCalledWith("u1", "p1", "shot-1", ["t1", "t2"]);

    await expect(
      m.regenerateShot({ sessionId: "s1", shotId: "shot-1", mode: "gacha" }),
    ).resolves.toEqual({ ok: true });
    expect(review.regenerateShot).toHaveBeenCalledWith("u1", "p1", "shot-1", "gacha", undefined);
  });

  it("writeBackImageToSession updates shot/character state", async () => {
    workshopRepo.getSession.mockResolvedValue({
      shots: [{ id: "shot-1", imageUrl: "", status: "todo" }],
      characters: [{ id: "c1", positivePrompt: "" }],
    });

    await writeBackImageToSession("s1", { shotId: "shot-1" }, "http://img", "p");
    expect(workshopRepo.updateState).toHaveBeenCalledWith(
      "s1",
      expect.objectContaining({
        shots: [expect.objectContaining({ id: "shot-1", imageUrl: "http://img", status: "done" })],
      }),
    );

    workshopRepo.updateState.mockClear();
    workshopRepo.getSession.mockResolvedValue({
      shots: [],
      characters: [{ id: "c1", positivePrompt: "" }],
    });
    await writeBackImageToSession("s1", { characterId: "c1" }, "http://img2", "prompt2");
    expect(workshopRepo.updateState).toHaveBeenCalledWith(
      "s1",
      expect.objectContaining({
        characters: [expect.objectContaining({ id: "c1", positivePrompt: "prompt2" })],
      }),
    );

    workshopRepo.updateState.mockClear();
    workshopRepo.getSession.mockResolvedValue(null);
    await writeBackImageToSession("s1", { shotId: "shot-1" }, "x", "p");
    expect(workshopRepo.updateState).not.toHaveBeenCalled();
  });
});
