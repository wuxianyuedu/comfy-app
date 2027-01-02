/**
 * `quality-gate` 门禁表的唯一解析器（§12.18）：唯一实现在 `scripts/gates/quality-gate.mjs` 的 `GATES`，
 * Windows 入口 `quality-gate.ps1` 是薄转发（只保留 `ValidateSet` 单选值）。不能 import（`.mjs` 末尾
 * `process.exit(main())`，等于真跑一遍门禁），只能读源码形状；消费方 `tests/ps1-consistency.test.ts`
 * 用它核对「mjs GATES 键集合 ⇄ ps1 ValidateSet 单选值集合」；判据按入口脚本认档而非名字（改名即可绕过）。
 */

import { stripComments } from "./strip-comments";

/** 一条门禁在某一侧的形状。 */
export type GateEntry = {
  /** 入口脚本体现在 `args` 里出现的那些路径（`../scripts/x.mjs` 形态，未归一化）。 */
  args: Array<string>;
  /** 门禁名（两侧应当一致）。 */
  name: string;
  /** 只在**显式点名**时才跑（`.mjs` 的 `run: false`；`.ps1` 薄入口已无独立门禁表）。 */
  onDemand: boolean;
};

/**
 * 去注释再解析：不剥会咬到「解释这档为什么进不了 `all`」的 JSDoc，同一段文字既当文档又被当登记
 * （实测：注释里提到另一个入口脚本就会认错档）。走 `strip-comments` 共享件（ISSUE #2969）——
 * 原内联两条 replaceAll 会把字符串里的注释起点吃掉、把 `http://…` 截断。
 */
function stripForParsing(src: string): string {
  return stripComments(stripComments(src, { syntax: "hash" }), { trailing: true });
}

/**
 * 从 `.ps1` 薄入口的 `ValidateSet(...)` 取它接受的门禁名（不含 `all`）—— Windows 侧只保留
 * 「参数单选值」这一格，门禁表本身只在 `.mjs` 的 `GATES`（唯一实现）。两侧集合必须一致：
 * 少一个名字会让 `-Mode` 在参数绑定就被拒，多一个名字会把不存在的档名带进 mjs。
 * @param src `scripts/gates/quality-gate.ps1` 全文  @returns 模式名列表（不含 `all`）
 */
export function parsePs1Modes(src: string): Array<string> {
  const m = /\[ValidateSet\((?<set>[^)]*)\)\]/.exec(src);
  if (!m?.groups) {
    return [];
  }
  return [...(m.groups["set"] ?? "").matchAll(/"(?<name>[A-Za-z0-9_]+)"/g)]
    .map((x) => x.groups?.["name"] ?? "")
    .filter((x) => x.length > 0 && x !== "all");
}

/**
 * 从 `.mjs` 的 `GATES` 块取门禁项：每项从 `  key: {` 到下一个 `  key: {`（或收尾 `};`）为止，
 * 与 `ps1-consistency` 的口径逐字一致。
 * @param src `scripts/gates/quality-gate.mjs` 全文  @returns 每项一条
 */
export function parseMjsGates(src: string): Array<GateEntry> {
  const start = src.indexOf("const GATES = {");
  const end = src.indexOf("function parseArgs");
  if (start === -1 || end === -1 || end < start) {
    return [];
  }
  const block = src.slice(start, end);
  return [
    ...block.matchAll(
      /^ {2}(?<gate>[A-Za-z0-9_]+): \{(?<body>[\s\S]*?)(?=^ {2}[A-Za-z0-9_]+: \{|^\};)/gm,
    ),
  ].map((m) => {
    const body = stripForParsing(m.groups?.["body"] ?? "");
    const argsLiteral = /args:\s*\[(?<args>[^\]]*)\]/.exec(body)?.groups?.["args"] ?? "";
    return {
      name: m.groups?.["gate"] ?? "",
      args: [...argsLiteral.matchAll(/"(?<arg>[^"]*)"/g)].map((x) => x.groups?.["arg"] ?? ""),
      onDemand: /\brun:\s*false\b/.test(body),
    };
  });
}

/**
 * 按入口脚本文件名取那一档（不按名字，理由见文件头）：只在唯一命中时返回它；0 条或多条返回 `null` ——
 * 「按入口找不到」正是判据要看见的形状（改名/删档/入口挪位即此），而不是让调用方拿 `undefined` 静默跳过。
 * @param gates 某一侧解析的门禁  @param scriptName 入口文件名，如 `shell-gate.mjs`  @returns 唯一命中或 null
 */
export function gateByEntry(gates: Array<GateEntry>, scriptName: string): GateEntry | null {
  // `.ps1` 里的路径写的是反斜杠（`scripts\\shell-gate.mjs`），`.mjs` 里是正斜杠 ——
  // 先把两侧归一到 `/` 再比：不归一的表现是「同一档在一侧找得到、另一侧找不到」，
  // 而那会被读成「这一档没登记」，与实际相反。
  const hits = gates.filter((g) =>
    g.args.some((a) => {
      const norm = a.replaceAll("\\", "/");
      return norm === scriptName || norm.endsWith(`/${scriptName}`);
    }),
  );
  return hits.length === 1 ? (hits[0] ?? null) : null;
}
