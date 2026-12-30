import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  GH_LOGS_DIR,
  SHIP_WINDOW_MAX_BYTES,
  classifyFailureName,
  classifyFailureOrigin,
  renderFailureWindow,
  renderRelayLogs,
  shipFailureWindow,
  writeGhLogsFile,
} from "../scripts/ship/ship-gh-logs.mjs";

const madeDirs: Array<string> = [];

afterEach(() => {
  for (const dir of madeDirs.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-gh-logs-relay-scope-test-"));
  madeDirs.push(dir);
  return dir;
}

function renderRelay(text: string, scope: "all" | "failed"): string {
  const lines: Array<string> = [];
  renderRelayLogs(
    text,
    { run: "4242", sha: "c".repeat(40), pr: "3195", jobs: "3", bytes: "99", scope },
    { log: (line) => lines.push(line), dir: tempDir(), windowMaxBytes: SHIP_WINDOW_MAX_BYTES },
    {
      classifyFailureName,
      classifyFailureOrigin,
      renderFailureWindow,
      shipFailureWindow,
      writeGhLogsFile,
      SHIP_WINDOW_MAX_BYTES,
      GH_LOGS_DIR,
    },
  );
  return lines.join("\n");
}

describe("CNB relay 全量档归因", () => {
  it("scope=all 且全部 job 判绿：结论如实说判绿，不把 job 名念成内容判据", () => {
    const greenLog = [
      "== run 4242 / job「heavy-gates」（success）==",
      "##[group]Run pnpm lint",
      "lint ok",
      "##[endgroup]",
      "== run 4242 / job「test-gates」（success）==",
      "##[group]Run pnpm vitest",
      "12 tests passed",
      "##[endgroup]",
      "== run 4242 / job「static-gates」（success）==",
      "##[group]Run pnpm lint",
      "lint ok",
      "##[endgroup]",
    ].join("\n");

    const text = renderRelay(greenLog, "all");
    expect(text).toContain("[ship] 结论：这一跑判绿、没有失败 job");
    expect(text).not.toContain("内容判据");
  });

  it("scope=all 且含失败 job：只按失败 job 归因，不被判绿 job 名带偏", () => {
    const mixedLog = [
      "== run 4242 / job「test-gates」（success）==",
      "##[group]Run pnpm vitest",
      "12 tests passed",
      "##[endgroup]",
      "== run 4242 / job「checkout」（failure）==",
      "##[group]Run actions/checkout",
      "##[error]Process completed with exit code 1.",
      "##[endgroup]",
    ].join("\n");

    const text = renderRelay(mixedLog, "all");
    expect(text).toContain("环境侧（失败在准备步骤「checkout」");
    expect(text).not.toContain("内容判据");
  });
});
