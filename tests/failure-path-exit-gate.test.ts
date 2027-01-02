import { createRequire } from "node:module";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const requireFromHere = createRequire(import.meta.url);

type Gate = {
  analyzeCatch(
    sf: ts.SourceFile,
    node: ts.CatchClause,
  ): { ok: true } | { kind: string; ok: false; reason?: string };
  inScope(rel: string): boolean;
  isSilentReturnArg(expr: ts.Node): boolean;
};

function loadGate(): Gate {
  const mod: unknown = requireFromHere("../scripts/gates/check-failure-path-exit.cjs");
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- CJS 门禁脚本无类型声明，测试只按导出契约读取
  return mod as Gate;
}

const gate = loadGate();

function firstCatch(code: string): { node: ts.CatchClause; sf: ts.SourceFile } {
  const sf = ts.createSourceFile("x.ts", code, ts.ScriptTarget.Latest, true);
  let found: ts.CatchClause | undefined;
  const visit = (n: ts.Node) => {
    if (ts.isCatchClause(n)) {
      found = n;
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(sf, visit);
  if (!found) {
    throw new Error("no catch");
  }
  return { sf, node: found };
}

function analyze(code: string) {
  const { sf, node } = firstCatch(code);
  return gate.analyzeCatch(sf, node);
}

describe("failure-path-exit gate", () => {
  it("flags silent fallback return (null/[]/{}/false/0/empty string)", () => {
    expect(analyze(`try { f(); } catch (e) { return null; }`)).toMatchObject({
      ok: false,
      kind: "silent-return",
    });
    expect(analyze(`try { f(); } catch (e) { return []; }`)).toMatchObject({
      ok: false,
      kind: "silent-return",
    });
    expect(analyze(`try { f(); } catch (e) { return {}; }`)).toMatchObject({
      ok: false,
      kind: "silent-return",
    });
    expect(analyze(`try { f(); } catch (e) { return false; }`)).toMatchObject({
      ok: false,
      kind: "silent-return",
    });
    expect(analyze(`try { f(); } catch (e) { return 0; }`)).toMatchObject({
      ok: false,
      kind: "silent-return",
    });
    expect(analyze("try { f(); } catch (e) { return ''; }")).toMatchObject({
      ok: false,
      kind: "silent-return",
    });
    expect(analyze(`try { f(); } catch (e) { return; }`)).toMatchObject({
      ok: false,
      kind: "silent-return",
    });
  });

  it("passes when catch logs", () => {
    expect(analyze(`try { f(); } catch (e) { console.error(e); return null; }`)).toEqual({
      ok: true,
    });
    expect(analyze(`try { f(); } catch (e) { logger.warn("x", e); }`)).toEqual({ ok: true });
  });

  it("passes when catch throws or returns readable error", () => {
    expect(analyze(`try { f(); } catch (e) { throw e; }`)).toEqual({ ok: true });
    expect(analyze(`try { f(); } catch (e) { return { ok: false, reason: String(e) }; }`)).toEqual({
      ok: true,
    });
    expect(
      analyze(
        `try { f(); } catch (e) { return NextResponse.json({ error: "bad" }, { status: 500 }); }`,
      ),
    ).toEqual({ ok: true });
  });

  it("passes with explicit catch-ignore marker and rejects short reason", () => {
    expect(
      analyze(`try { f(); } catch (e) { /* catch-ignore: optional probe, absence is expected */ }`),
    ).toEqual({ ok: true });
    expect(
      analyze(`try { f(); } catch (e) { /* catch-ignore: 太短 */ return null; }`),
    ).toMatchObject({
      ok: false,
      kind: "bad-marker",
    });
  });

  it("flags no-exit catch bodies", () => {
    expect(analyze(`try { f(); } catch (e) { doSomething(e); }`)).toMatchObject({
      ok: false,
      kind: "no-exit",
    });
  });

  it("scope is src/server and src/lib only", () => {
    expect(gate.inScope("src/server/api/foo.ts")).toBe(true);
    expect(gate.inScope("src/lib/db.ts")).toBe(true);
    expect(gate.inScope("src/components/x.tsx")).toBe(false);
    expect(gate.inScope("tests/foo.test.ts")).toBe(false);
  });
});
