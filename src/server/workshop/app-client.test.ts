import { describe, expect, it, vi } from "vitest";

vi.mock("~/lib/endpoints", () => ({ resolveAppBaseUrl: () => "http://app.local" }));

import { createHttpMediaExecutor } from "./app-client";

describe("createWorkshopHttpExecutor review methods", () => {
  it("posts to workshop review/regenerate tRPC endpoints", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify({ result: { data: { json: { ok: true } } } })),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const ex = createHttpMediaExecutor("http://app.local");

    await ex.reviewScript({ sessionId: "s1" });
    await ex.reviseScript({ sessionId: "s1" });
    await ex.listScriptRevisions?.({ sessionId: "s1" });
    await ex.restoreScriptRevision?.({ sessionId: "s1", revisionId: "rev1" });
    await ex.reviewShot({ sessionId: "s1", shotId: "sh1" });
    await ex.reviewShotImageReview({ sessionId: "s1", shotId: "sh1" });
    await ex.reviewCharacter({ sessionId: "s1", characterId: "c1" });
    await ex.autoselectShot({ sessionId: "s1", shotId: "sh1", taskIds: ["t1", "t2"] });
    await ex.regenerateShot({ sessionId: "s1", shotId: "sh1", mode: "gacha" });

    const urls = (fetchMock.mock.calls as Array<Array<unknown>>).map((c) => String(c[0]));
    expect(urls).toEqual([
      "http://app.local/api/trpc/workshop.reviewScript",
      "http://app.local/api/trpc/workshop.reviseScript",
      `http://app.local/api/trpc/workshop.scriptRevisions?input=${encodeURIComponent(JSON.stringify({ json: { sessionId: "s1" } }))}`,
      "http://app.local/api/trpc/workshop.restoreScriptRevision",
      "http://app.local/api/trpc/workshop.reviewShot",
      "http://app.local/api/trpc/workshop.reviewShotImage",
      "http://app.local/api/trpc/workshop.reviewCharacter",
      "http://app.local/api/trpc/workshop.autoselectShot",
      "http://app.local/api/trpc/workshop.regenerateShot",
    ]);
  });
});
