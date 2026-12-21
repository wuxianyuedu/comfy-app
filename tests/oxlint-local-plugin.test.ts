/**
 * `scripts/lib/oxlint-local-plugin.mjs` 两条本地规则的口径：
 *   · `disable-directive-reason`：禁用指令必须带 `-- <理由 ≥ 12 字>`；
 *   · `sequential-await`：循环里的 await 必须有文件头 `sequential-await: <理由 ≥ 12 字>` 声明。
 */
import { describe, expect, it } from "vitest";

import localPlugin from "../scripts/lib/oxlint-local-plugin.mjs";

type MockNode = { parent?: MockNode; right?: MockNode; type: string };
type MockComment = {
  loc: {
    end: { column: number; line: number };
    start: { column: number; line: number };
  };
  value: string;
};
type Reported = { messageId?: string };

function comment(value: string, line: number): MockComment {
  return {
    value,
    loc: { start: { line, column: 0 }, end: { line, column: 4 } },
  };
}

function makeContext(comments: Array<MockComment>, reported: Array<Reported>) {
  return {
    sourceCode: { getAllComments: () => comments },
    report: (descriptor: Reported) => {
      reported.push(descriptor);
    },
  };
}

function runDirectiveRule(values: Array<string>): Array<Reported> {
  const comments = values.map((value, index) => comment(value, index + 1));
  const reported: Array<Reported> = [];
  const visitor = localPlugin.rules["disable-directive-reason"].create(
    makeContext(comments, reported),
  );
  visitor.Program();
  return reported;
}

describe("local/disable-directive-reason", () => {
  it("没有理由的禁用指令必红", () => {
    expect(
      runDirectiveRule([" oxlint-disable-next-line typescript/no-unsafe-type-assertion "]),
    ).toHaveLength(1);
    expect(runDirectiveRule([" oxlint-disable react/set-state-in-effect -- 太短 "])).toHaveLength(
      1,
    );
  });

  it("理由 ≥ 12 字的禁用指令放行；散文里的同词不误伤", () => {
    expect(
      runDirectiveRule([
        " oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状已自行校验 ",
      ]),
    ).toEqual([]);
    expect(runDirectiveRule([" 这里说明 oxlint-disable 指令的写法（散文）"])).toEqual([]);
  });
});

describe("local/sequential-await", () => {
  function node(type: string, extra: Partial<MockNode> = {}): MockNode {
    return { type, ...extra };
  }

  function runSequentialRule(commentValues: Array<string>, awaitNode: MockNode): Array<Reported> {
    const comments = commentValues.map((value, index) => comment(value, index + 1));
    const reported: Array<Reported> = [];
    const visitor = localPlugin.rules["sequential-await"].create(makeContext(comments, reported));
    if ("AwaitExpression" in visitor && typeof visitor.AwaitExpression === "function") {
      visitor.AwaitExpression(awaitNode);
    }
    return reported;
  }

  it("循环里的 await 没有文件头声明 → 红", () => {
    const loop = node("ForStatement");
    const awaitNode = node("AwaitExpression", { parent: loop });
    expect(runSequentialRule([], awaitNode)).toHaveLength(1);
  });

  it("文件头声明理由 ≥ 12 字 → 放行；太短不算", () => {
    const loop = node("ForStatement");
    const awaitNode = node("AwaitExpression", { parent: loop });
    expect(runSequentialRule([" sequential-await: 太短 "], awaitNode)).toHaveLength(1);
    expect(
      runSequentialRule([" sequential-await: 顺序依赖：后一步要用前一步的结果 "], awaitNode),
    ).toEqual([]);
  });

  it("for-of 右侧（循环头只求值一次的 await）不算逐轮等待", () => {
    const loop = node("ForOfStatement");
    const awaitNode = node("AwaitExpression", { parent: loop });
    loop.right = awaitNode;
    expect(runSequentialRule([], awaitNode)).toEqual([]);
  });
});
