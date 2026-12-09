/**
 * ── oxlint 的 store selector 名单（唯一出处）──────────────────────────
 *
 * 从 `oxlint.parity.config.mjs` 与 `oxlint.config.ts` 里抽出来（#6415）：
 * 这两份都是同一条闸的输入 —— 判决配置（CI parity 档跑的）与全量评估尺（本地
 * `pnpm lint` 跑的）。原先两边各抄一份名单，`tests/store-selector-shape.test.ts`
 * 就得再写一条「两份逐字一致」的对照；名单一旦超过 900 行的基础设施层硬闸
 * （§12.6 R5 / §12.13），唯一的出口是拆 —— 拆到这里，两份配置改成 import 同一处，
 * 「两处各说各话」这件事从根上没有了。
 *
 * 判据本体（那条规则为什么存在、反面长什么样）见 `tests/store-selector-shape.test.ts`
 * 文件头；新增一个真 zustand store 时只改这一份，两份配置自动随动。
 *
 * §18.4 三选一：本模块是第三类（纯数据、零 Node 内建 import、零依赖），
 * 由 `.mjs` 配置与 `.ts` 配置在构建期共同静态 import，不带 `server-only`。
 */

/**
 * 受保护的 store 订阅 hook 名单。
 *
 * 按名字限定而不是 `/^use[A-Z]/` 泛匹配：泛匹配会把 `useMemo` / `useState` 里
 * 合法的「返回对象 / 返回新数组」一并报红（理由记在 `oxlint.parity.config.mjs`
 * 的规则注释里）。
 *
 * @type {ReadonlyArray<string>}
 */
export const STORE_SELECTOR_HOOKS = Object.freeze([
  "useDebugStore",
  "useLaunchTimingsEntryStore",
  "useLogCategoryStore",
  "useLogPanel",
  "useLogStore",
  "useMessageCenterStore",
  "useShellTabs",
  "useSidebarLibraryGroupStore",
  "useUpdateCheckStore",
]);

/**
 * 两条 ESLint 风格 selector 规则项（oxlint `jsPlugins` 消费的形状）。
 *
 * 从配置里抽出来而不是留在两份里各写一遍：selector 文本里要插名单，
 * 两份各写就会各飘一份。
 *
 * @type {Array<{ message: string, selector: string }>}
 */
export const storeSelectorEntries = [
  {
    selector: `CallExpression[callee.name=/^(${STORE_SELECTOR_HOOKS.join("|")})$/] > ArrowFunctionExpression[body.type="ObjectExpression"]`,
    message:
      "store selector 里现拼对象字面量 = 每次 store 写入都返回新引用（字段没变也重渲染）。改成只返回原始值/稳定引用，或把派生下沉进 store；useShallow 是最后手段（规范 01 §1.2 / 07 §7.15.1）。",
  },
  {
    selector: `CallExpression[callee.name=/^(${STORE_SELECTOR_HOOKS.join("|")})$/] > ArrowFunctionExpression CallExpression[callee.property.name=/^(map|filter|slice|concat|sort|split)$/]`,
    message:
      "store selector 里用 .map/.filter/.slice 造新数组 = 每次求值都是新引用（字段没变也重渲染）。把它下沉进 store 或抽成 store 内的稳定切片（规范 01 §1.2）。",
  },
];
