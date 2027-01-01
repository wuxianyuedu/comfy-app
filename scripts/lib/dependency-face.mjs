/**
 * 依赖面（the dependency face）—— **唯一出处**：改了什么会让依赖 / 构建产物变。
 *
 * ## 为什么收成一处
 *
 * 同一份清单此前在仓里有四处各自手抄，条目还不一致（三件 / 四件 / 三件 + 一条单列正则 /
 * YAML 的 paths + 用例里再抄一遍）。抄的那份不会跟着长，将来清单加第五项时，按三件判的
 * 那几处静默漏判（§12.12：漂开的形态是静默的）。这里给**一份**带逐件理由的全表，
 * 各消费点按自己的语义取子集 —— 子集由下面两个导出给出，不许再在别处手写文件名。
 *
 * ⚠️ 本模块**是叶子**：只依赖自己，不许 import 任何带下游的模块（`lockfile/*`、
 * `launcher-core/*` 都不能进来）。它被 `check-allow-builds.cjs` 与 `sync-attribution.mjs`
 * 之类静态 import —— 后者在桌包 `scripts/` 白名单里，多一条依赖就是桌包加载期
 * `ERR_MODULE_NOT_FOUND`（表现只是「双击没反应」）。也因此它要同时登记在
 * `scripts/standalone-private-inputs.mjs` 的 `RUNTIME_SCRIPTS` 与
 * `scripts/gates/check-standalone-contents.cjs` 的 `ALLOWED_SCRIPTS`。
 *
 * ⚠️ **与源码改动面的那类判据刻意不共用**（口径见 `check-deps-freshness.mjs` 里
 * `matchedDependencyFiles()` 的文件头）：本份问的是「依赖与构建输入的声明变没变」，
 * 与「源码改动面」集合与语义不同 —— 合并会让任一侧的收窄静默改变另一侧的行为。
 */

/**
 * 依赖面全表：每一件带「它为什么在面里」与它属于哪一类子集。
 *
 * - `kind: "declaration"` —— 依赖声明与安装规则：动它才可能换版本、换解析结果、换装法；
 * - `kind: "build-config"` —— 构建配置：不改装什么，但改**装完 / 构建出来的产物形态**。
 *
 * 两类各自不可替代，也**不合并成一个名义**：
 *   · 「基线旧不旧」「会不会带进新的构建脚本」问的只是 declaration（见下面那句「取子集」）；
 *   · 「这一套已装好的 node_modules 还算不算数」「桌包要不要重建」要连 build-config 一起看
 *     —— `next.config.js` 里钉着的 `experimental.useTypeScriptCli` 一变，同一份 lockfile
 *     装出来能跑起来的东西就不同（判宽只是少省几秒，判窄是拿一套旧依赖去跑门禁）。
 */
export const DEPENDENCY_FACE = Object.freeze([
  Object.freeze({
    file: "package.json",
    kind: "declaration",
    why: "直接依赖与版本声明；`scripts` 之外的键一变，装出来的东西就变",
  }),
  Object.freeze({
    file: "pnpm-lock.yaml",
    kind: "declaration",
    why: "解析结果：传递依赖的新版本可能新带一个带构建脚本的包，`pnpm install --frozen-lockfile` 只认它",
  }),
  Object.freeze({
    file: "pnpm-workspace.yaml",
    kind: "declaration",
    why: "安装规则：`allowBuilds` / `overrides` / `onlyBuiltDependencies` 变了，同一份 lockfile 装出来的东西都可能不同",
  }),
  Object.freeze({
    file: "next.config.js",
    kind: "build-config",
    why: "构建配置：`output` / `experimental`（含钉死项 `useTypeScriptCli`）/ `outputFileTracingExcludes` 决定 `pnpm build` 的 standalone 载荷与内嵌 node_modules 长什么样",
  }),
]);

/**
 * 面里**全部**文件名（四件）：给「装好的这套还作不作数」「桌包要不要重建」那一类判据。
 *
 * 类型标成 `readonly string[]` 而不是让它收窄成字面量联合：消费方拿它去 `Set<string>.has(x)`
 * 判任意路径（`has` 的参数是 `string`），字面量联合会把每次调用都报成「string 进不了那三个
 * 字面量」（`check-scripts-typecheck` 当场红）。
 * @type {readonly string[]}
 */
export const DEPENDENCY_FACE_FILES = Object.freeze(DEPENDENCY_FACE.map((entry) => entry.file));

/**
 * 子集：**依赖声明与安装规则**三件（不含 `next.config.js`）。
 *
 * 取子集的理由是语义，不是省事：问「基线旧不旧」（`check-deps-freshness.mjs`）、
 * 「哪些包会带进新构建脚本」（`check-allow-builds.cjs`）、「这次拉取动没动依赖」
 * （`launcher-core/sync-attribution.mjs` 的归因）都只关心**装什么** —— `next.config.js`
 * 不引入任何包，进面只会让那几处多判一份无关文件。
 *
 * @type {readonly string[]}
 */
export const DEPENDENCY_DECLARATION_FILES = Object.freeze(
  DEPENDENCY_FACE.filter((entry) => entry.kind === "declaration").map((entry) => entry.file),
);

/**
 * `next.config.*` 的判定：改它可能改变输出 / 追踪 / 实验开关（构建配置，不是依赖声明）。
 *
 * 规则从面里那一条 `build-config` 的文件名派生（`next.config.js` → `next.config.<ext>`），
 * 不在别处再手抄一遍文件名：面里换名字，这里跟着换，不会留下一条判不到任何东西的正则。
 */
const NEXT_CONFIG_STEM = (
  DEPENDENCY_FACE.find((entry) => entry.kind === "build-config")?.file ?? ""
)
  .replace(/\.\w+$/, "")
  .replaceAll(".", String.raw`\.`);
export const NEXT_CONFIG_FILE_RE = new RegExp(`(?:^|/)${NEXT_CONFIG_STEM}\\.(?:js|ts|mjs|cjs)$`);
