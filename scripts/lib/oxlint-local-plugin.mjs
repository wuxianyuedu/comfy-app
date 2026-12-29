/**
 * oxlint 本地 JS 插件 —— 两条仓内自有规则（经 `oxlint.parity.config.mjs` /
 * `oxlint.config.ts` 的 `jsPlugins` 以 `local` 名字加载）：
 *
 *   · `disable-directive-reason`：每条 `oxlint-disable` / `-next-line` / `-line`
 *     禁用指令都必须带 `-- <理由>`，理由去掉首尾空白后 ≥ `MIN_REASON_CHARS` 个字符；
 *   · `sequential-await`：循环（for / for-in / for-of / while / do-while）里的 `await`
 *     必须有文件头声明 `/* sequential-await: <理由 ≥ MIN_REASON_CHARS 字> *\/`
 *     （同一文件声明一次即可）—— 把「顺序等待是刻意的」从逐行禁用换成一处可见声明。
 */
const MIN_REASON_CHARS = 12;

const LOOP_TYPES = new Set([
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
]);
const FN_TYPES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

/**
 * @typedef {{ type?: string, value: string, loc?: { start?: { line: number, column: number }, end?: { line: number, column: number } } }} CommentToken
 * @typedef {{
 *   type?: string,
 *   loc?: { start?: { line: number, column: number }, end?: { line: number, column: number } },
 *   parent?: AstNode,
 *   right?: AstNode
 * }} AstNode
 * @typedef {{
 *   sourceCode?: { getAllComments?: () => CommentToken[] },
 *   report: (d: { loc?: CommentToken["loc"], node?: AstNode, messageId: string }) => void
 * }} RuleContext
 */

/**
 * @param {string} raw
 * @returns {string}
 */
function normalizeReason(raw) {
  return raw
    .replace(/\*\/\s*$/, "")
    .replaceAll(/^\s*\*+\s?/gm, "")
    .replaceAll(/\s+/g, " ")
    .trim();
}

/**
 * @param {RuleContext} context
 * @returns {CommentToken[]}
 */
function allComments(context) {
  const getter = context.sourceCode?.getAllComments;
  if (typeof getter !== "function") {
    return [];
  }
  return getter.call(context.sourceCode);
}

/**
 * @param {RuleContext} context
 */
function createDisableDirectiveReasonRule(context) {
  const comments = allComments(context);
  return {
    Program() {
      for (const comment of comments) {
        /* 注释值去掉 `//` / `/*` 前缀后，只认「指令形态」：`oxlint-disable*` 后跟规则名
         * （小写 / @ 起头）—— 散文里写「禁用指令」不会命中。 */
        const directive = /^\s*oxlint-disable(?:-next-line|-line)?\s+(?<rest>[a-z@][\s\S]*)$/.exec(
          comment.value,
        );
        const rest = directive?.groups?.["rest"];
        if (rest === undefined) {
          continue;
        }
        const parts = rest.split("--");
        const reason = parts.length > 1 ? normalizeReason(parts.slice(1).join("--")) : "";
        if ([...reason].length >= MIN_REASON_CHARS) {
          continue;
        }
        context.report({ loc: comment.loc, messageId: "missingReason" });
      }
    },
  };
}

/**
 * 文件头声明：`sequential-await: <理由>`（注释里出现即可，理由 ≥ MIN_REASON_CHARS 字）。
 * @param {CommentToken[]} comments
 * @returns {boolean}
 */
function hasSequentialDeclaration(comments) {
  return comments.some((comment) => {
    const match = /sequential-await\s*:\s*(?<reason>[^\n]*)/.exec(comment.value);
    const reason = match?.groups?.["reason"];
    if (reason === undefined) {
      return false;
    }
    return [...normalizeReason(reason)].length >= MIN_REASON_CHARS;
  });
}

/**
 * @param {RuleContext} context
 */
function createSequentialAwaitRule(context) {
  const declared = hasSequentialDeclaration(allComments(context));
  if (declared) {
    return {};
  }
  return {
    /** @param {AstNode} node */
    AwaitExpression(node) {
      let child = node;
      let current = node.parent;
      while (current) {
        if (current.type && FN_TYPES.has(current.type)) {
          return;
        }
        if (current.type && LOOP_TYPES.has(current.type)) {
          /* `for (const x of await f())` 的 await 在循环头只求值一次，不是逐轮等待
           * （内置 no-await-in-loop 也不判这一处）。 */
          const inForHead =
            (current.type === "ForOfStatement" || current.type === "ForInStatement") &&
            child === current.right;
          if (!inForHead) {
            context.report({ node, messageId: "awaitInLoop" });
            return;
          }
        }
        child = current;
        current = current.parent;
      }
    },
  };
}

const localPlugin = {
  meta: { name: "local" },
  rules: {
    "disable-directive-reason": {
      meta: {
        type: "problem",
        docs: {
          description: "oxlint-disable 禁用指令必须带 >= 12 字的理由（-- 理由）",
        },
        schema: [],
        messages: {
          missingReason:
            "禁用指令必须带 `-- <理由 ≥ 12 字>`（说清为什么这里只能禁用，不是重述规则）",
        },
      },
      create: createDisableDirectiveReasonRule,
    },
    "sequential-await": {
      meta: {
        type: "problem",
        docs: {
          description: "循环里的 await 须有文件头 sequential-await 声明（理由 >= 12 字）",
        },
        schema: [],
        messages: {
          awaitInLoop:
            "循环里的 await 须在文件头声明 `/* sequential-await: <理由 ≥ 12 字> */`（说清为什么顺序等待是刻意的）",
        },
      },
      create: createSequentialAwaitRule,
    },
  },
};

export default localPlugin;
