/**
 * `.cnb.yml` 里某个 stage 那一项的原文（从它的 `- name:` 到下一项 / 更浅的键）。
 *
 * ## 为什么要有这份**文本副本**
 *
 * 这一段与 `tests/no-platform-ci-config.test.ts` 导出的 `stageBlock()` 是**同一个
 * 解析**，两份文本副本的理由与 `ps7OnlySyntaxIn` 逐字相同：那一条是 `.ts`，而本步跑在
 * `Install dependencies` **之前**（`node_modules` 那时还没有），import 不到。
 * 处置照旧 —— 两份文本 + 一条对账判据（`tests/ci-env-probe.test.ts` 逐项比命中面，
 * 漂了就红）。**报告面**刻意不同：那一条跑在开发机上（给人改配置用），这一份在
 * 构建机上（给这一步的判据用）。
 *
 * 按**缩进收口**而不是正则一次到底：stage 项里嵌着 `script: |` 块（里面是缩进更深的
 * 任意文本）与 `env:` 子映射，一次匹配很容易多吃或少吃 —— `stageBlock()` 的头注记过
 * 同一格。
 *
 * @param {string | null | undefined} text `.cnb.yml` 原文
 * @param {string} name stage 名
 * @returns {string | null} 找不到回 `null`（调用方据此只记读数，不判红）
 */
export function stageBlockIn(text, name) {
  const lines = String(text ?? "").split("\n");
  /* **活的 stage 优先；没有就看它是不是被注释掉了**（`COMFYAPP_CI_DISABLED_GATES`
   * 的停用形态）。停用不等于删除：那一项的 `env:` 仍是配置里一条**真的事实**
   * （人改的就是那一行），所以「这一步会拿到哪个下载根」在停用期间同样要答得出。
   * ⚠️ 这与 `tests/no-platform-ci-config.test.ts` 的 `stageBlock()` **同一口径** ——
   * 那份 `.ts` 侧的停用读取在 `commentedStageBlock()`（下面这一支是它的对等物）。 */
  const live = /^ {2}-\s+name:\s*(?<name>\S.*?)\s*$/;
  const commented = /^#\s+-\s+name:\s*(?<name>\S.*?)\s*$/;
  let start = -1;
  /** @type {(l: string) => string} */
  let strip = (l) => l;
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    const item = live.exec(raw);
    if (item?.groups?.["name"] === name) {
      start = i;
      break;
    }
  }
  if (start < 0) {
    for (let i = 0; i < lines.length; i += 1) {
      const item = commented.exec(lines[i] ?? "");
      if (item?.groups?.["name"] === name) {
        start = i;
        strip = (l) => l.replace(/^#\s?/, "");
        break;
      }
    }
  }
  if (start < 0) {
    return null;
  }
  const out = [strip(lines[start] ?? "")];
  for (let i = start + 1; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    /* 下一个同级 stage 项（活的或注释态）/ 回到**未注释**的更浅键都算收尾
     * （空行不算 —— 配置里正文之间有空行）。⚠️ 判据不能写成「`^\S` 就收尾」：
     * 注释块里每一行都以 `#` 开头，那也是 `\S`。 */
    if (live.test(raw) || commented.test(raw) || (/^\S/.test(raw) && !raw.startsWith("#"))) {
      break;
    }
    out.push(strip(raw));
  }
  return out.join("\n");
}
