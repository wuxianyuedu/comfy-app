import { describe, expect, it } from "vitest";

import { parseArgs, validateArgs } from "../scripts/platform/agent-film-lib.mjs";
import {
  buildReviewCall,
  parseReviewArg,
  reviewActionOf,
} from "../scripts/platform/agent-film-review-lib.mjs";

describe("agent-film 剧本历史版本 CLI 参数", () => {
  it("--script-revisions 解析成 GET workshop.scriptRevisions", () => {
    const opts = parseArgs(["--script-revisions", "--session", "s1", "--url", "http://x/"]);
    expect(opts.scriptRevisions).toBe(true);
    expect(reviewActionOf(opts)).toBe("script-revisions");
    expect(validateArgs(opts)).toEqual([]);
    const call = buildReviewCall({ ...opts, url: "http://x/" });
    expect(call.method).toBe("GET");
    expect(call.url).toContain("/api/trpc/workshop.scriptRevisions?input=");
    expect(decodeURIComponent(call.url)).toContain('"sessionId":"s1"');
  });

  it("--restore-script-revision <id> 解析成 POST workshop.restoreScriptRevision", () => {
    const opts = parseArgs([
      "--restore-script-revision",
      "rev_1",
      "--session",
      "s1",
      "--url",
      "http://x",
    ]);
    expect(opts.restoreScriptRevision).toBe("rev_1");
    expect(reviewActionOf(opts)).toBe("restore-script-revision");
    expect(validateArgs(opts)).toEqual([]);
    const call = buildReviewCall({ ...opts, url: "http://x" });
    expect(call).toEqual({
      method: "POST",
      url: "http://x/api/trpc/workshop.restoreScriptRevision",
      body: { json: { sessionId: "s1", revisionId: "rev_1" } },
    });
  });

  it("缺 --session 时校验报错；多个评审动作互斥", () => {
    const noSession = parseArgs(["--script-revisions"]);
    expect(validateArgs(noSession)).toContain("评审/重出动作需要 --session <sessionId>");
    const many = parseArgs([
      "--script-revisions",
      "--restore-script-revision",
      "r1",
      "--session",
      "s1",
    ]);
    expect(reviewActionOf(many)).toBe("__many__");
    expect(validateArgs(many)).toContain("评审/重出动作一次只能给一个");
  });

  it("parseReviewArg 直接处理两个新旗标", () => {
    const opts = parseArgs([]);
    let i = 0;
    const argv = ["--script-revisions", "--restore-script-revision", "r9"];
    const next = () => argv[++i] ?? "";
    expect(parseReviewArg(opts, argv[i] ?? "", next)).toBe(true);
    expect(opts.scriptRevisions).toBe(true);
    i++;
    expect(parseReviewArg(opts, argv[i] ?? "", next)).toBe(true);
    expect(opts.restoreScriptRevision).toBe("r9");
  });
});
