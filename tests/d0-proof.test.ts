import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  checkD0Proof,
  computeD0ProofKey,
  markD0Proof,
  readD0Proof,
} from "../scripts/gates/d0-proof.mjs";

function makeRepo() {
  const root = mkdtempSync(path.join(tmpdir(), "d0-proof-"));
  mkdirSync(path.join(root, ".githooks"), { recursive: true });
  mkdirSync(path.join(root, "scripts", "gates"), { recursive: true });
  writeFileSync(
    path.join(root, ".githooks", "pre-commit"),
    [
      'run_group D0 "形态前置档（这次提交自身的形态）" sh -c \'',
      '  run "a" node scripts/gates/a.mjs --staged',
      '  run "b" node scripts/gates/b.mjs',
      "'",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(path.join(root, "scripts", "gates", "a.mjs"), "console.log('a');\n", "utf8");
  writeFileSync(path.join(root, "scripts", "gates", "b.mjs"), "console.log('b');\n", "utf8");
  return root;
}

const steps = [
  { label: "a", argv: ["node", "scripts/gates/a.mjs", "--staged"] },
  { label: "b", argv: ["node", "scripts/gates/b.mjs"] },
];

describe("d0-proof", () => {
  it("writes and hits for same tree + same commands + same scripts", () => {
    const root = makeRepo();
    const marked = markD0Proof({ root, tree: "tree1" });
    expect(marked.ok).toBe(true);
    const hit = checkD0Proof({ root, tree: "tree1" });
    expect(hit.hit).toBe(true);
    expect(hit.proof?.tree).toBe("tree1");
  });

  it("misses when tree changes", () => {
    const root = makeRepo();
    markD0Proof({ root, tree: "tree1" });
    const hit = checkD0Proof({ root, tree: "tree2" });
    expect(hit.hit).toBe(false);
    expect(hit.reason).toContain("树哈希");
  });

  it("misses when a D0 script changes", () => {
    const root = makeRepo();
    markD0Proof({ root, tree: "tree1" });
    writeFileSync(
      path.join(root, "scripts", "gates", "b.mjs"),
      "console.log('changed');\n",
      "utf8",
    );
    const hit = checkD0Proof({ root, tree: "tree1" });
    expect(hit.hit).toBe(false);
    expect(hit.reason).toContain("脚本内容");
  });

  it("misses when hook command list changes", () => {
    const root = makeRepo();
    markD0Proof({ root, tree: "tree1" });
    writeFileSync(
      path.join(root, ".githooks", "pre-commit"),
      [
        'run_group D0 "形态前置档（这次提交自身的形态）" sh -c \'',
        '  run "a" node scripts/gates/a.mjs --staged',
        '  run "b" node scripts/gates/b.mjs',
        '  run "c" node scripts/gates/c.mjs',
        "'",
        "",
      ].join("\n"),
      "utf8",
    );
    const hit = checkD0Proof({ root, tree: "tree1" });
    expect(hit.hit).toBe(false);
    expect(hit.reason).toContain("命令清单");
  });

  it("key is stable for same inputs", () => {
    const root = makeRepo();
    const a = computeD0ProofKey({ root, steps });
    const b = computeD0ProofKey({ root, steps });
    expect(a).toEqual(b);
    expect(readD0Proof(root)).toBeNull();
  });
});
