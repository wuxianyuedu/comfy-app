// ── 预置供应商**基线文件**在哪（唯一出处，纯常量、无 IO）─────────────────
// 与 `workshop/model-adapter-defaults-path.ts` 同一手法：这个路径有两类读者，
// 而它们**都不能**引对方那一侧 ——
//   · 服务端：`builtin-providers-presets.server.ts`（带 `server-only`）据此读盘 / 写盘；
//   · 视图层：保存成功后要告诉用户「写进了仓库里的哪个文件」，而 `.server.ts`
//     引不得（§18.4 的浏览器图边界）。
// 各写一份字符串必然漂移，而漂移的表现就是「界面说的位置不是真的那个」。

/** 预置供应商基线相对**仓库根**（= 运行期的 `process.cwd()`）的路径。
 *
 *  入库、跟代码走（ISSUE #5880）：提交后每个检出与每个桌包都带这份基线；
 *  桌包那侧读的是静态 import 进产物的快照（`builtin-providers.ts`）。 */
export const BUILTIN_PROVIDERS_REL_PATH = "src/lib/llm/builtin-providers.json";
