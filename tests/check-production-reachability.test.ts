/**
 * `check-production-reachability.mjs` 的契约测试（ISSUE 7128）：只被测试 / story 引用的
 * src 模块必须被读出来；已登记的模块不再报；入口可达的模块不报。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  computeProductionReachability,
  unregisteredCandidates,
} from "../scripts/gates/check-production-reachability.mjs";

const made: Array<string> = [];
afterAll(() => {
  for (const dir of made.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function write(root: string, rel: string, content: string) {
  const abs = path.join(root, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

function makeFixture() {
  const root = mkdtempSync(path.join(tmpdir(), "prod-reach-"));
  made.push(root);
  write(
    root,
    "src/app/page.tsx",
    'import { live } from "~/lib/live";\nexport default () => live;\n',
  );
  write(root, "src/lib/live.ts", "export const live = 1;\n");
  write(root, "src/lib/dead.ts", "export const dead = 1;\n");
  write(root, "src/lib/dead.test.ts", 'import { dead } from "./dead";\nexpect(dead).toBe(1);\n');
  write(root, "src/lib/live.test.ts", 'import { live } from "./live";\nexpect(live).toBe(1);\n');
  return root;
}

describe("production reachability", () => {
  it("只被测试引用的生产模块被读出；入口可达模块不报", () => {
    const { candidates, unresolved } = computeProductionReachability(makeFixture());
    expect(unresolved).toEqual([]);
    expect(candidates).toEqual(["src/lib/dead.ts"]);
  });

  it("登记后不再报；没登记的仍是未登记", () => {
    const registry = new Map([["src/lib/dead.ts", "仅测试夹具"]]);
    expect(unregisteredCandidates(["src/lib/dead.ts"], registry)).toEqual([]);
    expect(unregisteredCandidates(["src/lib/other.ts"], registry)).toEqual(["src/lib/other.ts"]);
  });

  it("无条件被生产引用的模块不在候选里", () => {
    const root = makeFixture();
    write(root, "src/components/used.tsx", "export const Used = () => null;\n");
    write(
      root,
      "src/app/layout.tsx",
      'import { Used } from "~/components/used";\nexport default Used;\n',
    );
    const { candidates } = computeProductionReachability(root);
    expect(candidates).not.toContain("src/components/used.tsx");
  });

  it("Next 16 的 instrumentation-client.ts 是生产入口（不经 register 也被认）", () => {
    const root = makeFixture();
    write(root, "src/lib/client-sentry.ts", "export const dsn = 'x';\n");
    write(
      root,
      "src/instrumentation-client.ts",
      'import { dsn } from "~/lib/client-sentry";\nexport default dsn;\n',
    );
    const { candidates } = computeProductionReachability(root);
    expect(candidates).not.toContain("src/instrumentation-client.ts");
    expect(candidates).not.toContain("src/lib/client-sentry.ts");
  });
});
