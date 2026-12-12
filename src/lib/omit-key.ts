/**
 * `omit-key.ts` — 「浅拷贝去掉一个键」的唯一出口（`delete obj[key]` 的纯函数形态）。
 *
 * ## 为什么要有这一层
 *
 * 两个判据把「就地删除一个键」堵死了，而它们的理由并不冲突：
 *
 *   · `typescript/no-dynamic-delete` 不许 `delete obj[computed]`；规则文档给的替代
 *     形态是 `Reflect.deleteProperty(obj, key)`。
 *   · `check-react-updater-purity`（ISSUE #141）不许在 **setState 函数式 updater** 里出现
 *     「副作用裸调用语句」—— `Reflect.deleteProperty(next, key);` 正是一个裸调用语句。
 *
 * 于是把这一件事收成一份**纯函数**：内部用 `Reflect.deleteProperty`（满足第一条），对调用方
 * 就是一个「入参不动、返回新对象」的表达式（updater 里写 `(prev) => omitKey(prev, k)` 是
 * 返回表达式而不是裸调用语句，满足第二条）。语义与 `const next = { ...prev }; delete next[k]`
 * 逐字等价：键被移除、其余键值原样（浅拷贝，与展开一致）。
 *
 * ## 边界
 *
 * 只做**浅**拷贝；嵌套结构共享引用（与 `{ ...prev }` 相同）。不是 lodash 的 `omit` 复刻 ——
 * 不收数组入参、不做路径匹配：本仓的用法全是「从一份 Record 里摘掉一个已知的键」。
 *
 * 放在 `src/lib` 根而不是某个子域：消费方横跨设置页、画布生成、参考图库、动态表单、节流进度
 * 五个域，进任何一侧都会让其余四侧反向依赖（与 `display-value` / `format-bytes` 同款
 * 「唯一持有者 + 任意域消费」的顶层单件，登记在 `DOMAIN_EXEMPT` 里）。
 */

/**
 * 返回「去掉了 `key` 这一项」的浅拷贝；入参不动。
 *
 * @template T
 * @param {T} record 源 Record（不要求是普通对象字面量，只要 `Reflect.deleteProperty` 认它）
 * @param {PropertyKey} key 要去掉的键
 * @returns {T} 新对象（键已移除，其余键值原样保留引用）
 */
export function omitKey<T extends object>(record: T, key: PropertyKey): T {
  const next: T = { ...record };
  Reflect.deleteProperty(next, key);
  return next;
}
