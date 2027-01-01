/**
 * 工具链自证里「node 这一格」的判定（`ci-toolchain-selfcheck.mjs` 的 node 段拆到这里）。
 *
 * 拆的边界与 `ci-toolchain-python.mjs` / `ci-toolchain-pnpm.mjs` 相同：自证本体回答
 * 「这台机器够不够跑门禁链」，本文件回答「这一格的 node 够不够用、不够用时念什么」。
 * 本文件只 import `node:` 内置 —— 流水线第一步要在「什么都还没装好」的机器上跑，
 * 不许依赖仓库内任何模块。
 *
 * 判据只有一份：版本够不够用是 {@link nodeAllowed}，读不出版本是 {@link parseVersion}
 * 回 `null`，两者合起来是 {@link nodeVerdict}。自证本体只调 `nodeVerdict`，不再自己
 * 写一遍守卫（同一个判据有两份写法，就必然有两份读数）。
 */

/**
 * `engines.node` 的区间 —— `package.json` 里今天写的是 **`>=26.12.1`**
 * （此前是 `^22.22.2 || ^24.15.0 || >=26.0.0`，随依赖下限收紧成一档）。
 *
 * 抄成**闭区间**而不是「只记下界」：caret 的上界是要紧的，`24.14.9` 不在范围里而
 * `24.15.0` 在 —— 只比下界的话这一格会被读成「过」，而 Node 版本的 gate 恰好是
 * 那种**不报错、只让某几条用例以奇怪的方式红**的东西（`useTypeScriptCli` 的配对
 * 判据就见 `tests/turbopack-tracing-excludes.test.ts`）。
 *
 * `min` 含、`max` 不含；`max: null` = 无上界。
 *
 * ⚠️ 这一份必须与 `package.json` 的 `engines.node` **两侧同时改**：声明收紧之后这一份
 * 没跟着动的现场是 —— 那一格的读数是「Node 26.12.0 / 24.20.0 都被判过」，与声明逐字冲突。
 * 与 `package.json` 对账的那一处判据是
 * `tests/ci-toolchain/python-engines-and-rust.test.ts` 的「与 package.json 的 engines.node 对账」
 * （改了一侧另一侧会红，别把用例改成「反正过」）。
 */
const NODE_ENGINES = /** @type {Array<{min: number[], max: number[] | null}>} */ ([
  { min: [26, 12, 1], max: null },
]);

/**
 * 版本三元组比大小（`a < b` 为负）。
 *
 * @param {number[]} a
 * @param {number[]} b
 */
function cmpVersion(a, b) {
  for (let i = 0; i < 3; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) {
      return x - y;
    }
  }
  return 0;
}

/**
 * 版本号比大小（`v24.20.0` / `24.20.0` 都认）。
 *
 * @param {string} text
 * @returns {{major: number, minor: number, patch: number} | null}
 */
export function parseVersion(text) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const m = /(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)/.exec(text ?? "");
  if (!m) {
    return null;
  }
  return {
    major: Number(m.groups?.["major"] ?? 0),
    minor: Number(m.groups?.["minor"] ?? 0),
    patch: Number(m.groups?.["patch"] ?? 0),
  };
}

/**
 * 这个版本落不落在 `engines.node` 的任何一个区间里。
 *
 * `v` 取自 {@link parseVersion}（形如 `{major, minor, patch}`）。
 *
 * @param {{major: number, minor: number, patch: number}} v
 * @returns {boolean}
 */
export function nodeAllowed(v) {
  const trip = [v.major, v.minor, v.patch];
  return NODE_ENGINES.some(
    ({ min, max }) => cmpVersion(trip, min) >= 0 && (max === null || cmpVersion(trip, max) < 0),
  );
}

/**
 * 把 {@link NODE_ENGINES} 念回一句区间串（形如 `>=26.12.1`）—— 判红那一行要带上它，
 * 而**不能在那里再抄一份字面量**：声明收紧之后那句会变成与事实相反的话（区间收紧成
 * `>=26.12.1` 之后日志里还印着旧的 `^22.22.2 || …`，就是这一处）。
 *
 * @returns {string}
 */
export function enginesRangeText() {
  return NODE_ENGINES.map(({ min, max }) => {
    const lo = `${min.join(".")}`;
    return max === null ? `>=${lo}` : `>=${lo} <${max.join(".")}`;
  }).join(" || ");
}

/**
 * 「node 这一格」判什么 —— 只答一个问题：这一格的 node 够不够用。
 *
 * 够用回 `null`，不够用回一行问题。两件不同的事分开念：**没探到 node**
 * （`node.ok` 为假，或输出里读不出版本）与 **版本不在 `engines.node` 范围内** ——
 * 下一动作不同（缺件 vs 升级）。
 *
 * ⚠️ 读不到版本时**不把 `null` 交给 {@link nodeAllowed}**：它按 `v.major` 取字段，
 * 那一格会抛 `TypeError`，而这里要念的是「node 不可用」。
 *
 * 范围那一串不在这里重抄：声明的唯一出处是 `package.json` 的 `engines.node`。
 *
 * @param {{ok: boolean, out: string}} node
 * @returns {string | null}
 */
export function nodeVerdict(node) {
  const v = parseVersion(node.out);
  if (!node.ok || !v) {
    return "node 不可用";
  }
  return nodeAllowed(v)
    ? null
    : `node ${node.out} 不在 engines.node 范围内（${enginesRangeText()}）`;
}
