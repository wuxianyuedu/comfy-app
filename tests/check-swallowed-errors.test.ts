/**
 * `scripts/gates/check-swallowed-errors.cjs` 的判据：三种合规出口（throw / 日志上报 / catch-ignore 标记）
 * 与「只判改动到的 catch」的口径；标记理由门槛与 `.gate-thresholds.json` 同批（这里钉住 12）。
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  MIN_REASON_CHARS,
  analyzeCatch,
  judgeStagedFile,
  markerReasons,
} from "../scripts/gates/check-swallowed-errors.cjs";

function parse(code: string) {
  return ts.createSourceFile("probe.ts", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function firstCatch(code: string) {
  const sf = parse(code);
  let found: ts.CatchClause | undefined;
  const visit = (n: ts.Node) => {
    if (!found && ts.isCatchClause(n)) {
      found = n;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (!found) {
    throw new Error("探针里没有 catch");
  }
  return { sf, node: found };
}

const verdict = (code: string) => {
  const { sf, node } = firstCatch(code);
  return analyzeCatch(sf, node);
};

describe("吞异常判据：只有注释的 catch 必红", () => {
  it("只有注释、没有标记 → 不合规（指出缺 catch-ignore 理由）", () => {
    const v = verdict("try { f(); } catch { /* 关闭时忽略 */ }");
    expect(v.ok).toBe(false);
    expect(v.commentOnly).toBe(true);
    expect(v.why).toContain("只有注释");
  });

  it("只有标记但理由不足 12 字 → 不合规", () => {
    const v = verdict("try { f(); } catch { /* catch-ignore: 太短 */ }");
    expect(v.ok).toBe(false);
    expect(v.why).toContain(`不足 ${MIN_REASON_CHARS} 字`);
  });

  it("合规标记（理由 ≥ 12 字）→ 通过", () => {
    const reason = "关闭流时的 EBUSY 属正常路径，可忽略";
    const v = verdict(`try { f(); } catch { /* catch-ignore: ${reason} */ }`);
    expect(v.ok).toBe(true);
    const { sf, node } = firstCatch(`try { f(); } catch { /* catch-ignore: ${reason} */ }`);
    expect(markerReasons(sf.text.slice(node.block.getStart(sf), node.block.getEnd()))).toEqual([
      reason,
    ]);
  });
});

describe("吞异常判据：三种留下原因的出口都通过", () => {
  it("含 throw（重新抛出）→ 通过", () => {
    expect(verdict("try { f(); } catch (e) { throw e; }").ok).toBe(true);
  });

  it("含日志 / 上报出口调用（console / logger / postAppRuntimeLog）→ 通过", () => {
    expect(verdict("try { f(); } catch (e) { console.warn('失败', e); }").ok).toBe(true);
    expect(verdict("try { f(); } catch (e) { logger.error({ err: e }, '失败'); }").ok).toBe(true);
    expect(
      verdict("try { f(); } catch (e) { postAppRuntimeLog('error', '失败', String(e)); }").ok,
    ).toBe(true);
  });

  it("有语句且 return 错误值给调用方 → 通过", () => {
    expect(
      verdict("function f() { try { g(); } catch (e) { return { ok: false, error: e }; } }").ok,
    ).toBe(true);
  });

  it("有语句但没有 throw / 日志上报 / 标记 / return → 不合规", () => {
    const v = verdict("function f() { try { g(); } catch { cleanup(); } }");
    expect(v.ok).toBe(false);
    expect(v.commentOnly).toBe(false);
    expect(v.why).toContain("没有 throw");
  });
});

describe("吞异常判据：只判改动到的 catch", () => {
  it("新增行只落在第一个 catch 的区间 → 只判第一个", () => {
    const code = [
      "function a() {",
      "  try { f(); } catch {",
      "    // 只有注释",
      "  }",
      "}",
      "function b() {",
      "  try { f(); } catch (e) {",
      "    logger.error(e);",
      "  }",
      "}",
    ].join("\n");
    const sf = parse(code);
    const result = judgeStagedFile(sf, "src/a.ts", new Set([3]));
    expect(result.judged).toBe(1);
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]).toMatchObject({ rel: "src/a.ts", line: 2 });
  });

  it("没有新增行落在 catch 区间 → 不判（存量不产生噪音）", () => {
    const sf = parse("try { f(); } catch { /* 关闭时忽略 */ }\nconst ok = 1;");
    const result = judgeStagedFile(sf, "src/a.ts", new Set([2]));
    expect(result).toEqual({ judged: 0, hits: [] });
  });
});
