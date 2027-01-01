/* 「这条产物能不能确定是属于别人的」—— 产物读取口（`/api/generated/[...path]`）
 * 的归属判据，与 `~/lib/media/output-paths`（布局）配成一对：那份管路径长什么样，
 * 这份管谁能读。
 *
 * 为什么需要它（台账 A13）：这个端点此前只有「解析后仍在产物根之内」
 * 一条路径判据（那条有判据，#1260 补的），**既不认会话也不认归属** —— 而落点命名里
 * 就写着主人的身份：`projects/<项目 id>/<任务 id>/…`、`materials/<项目 id>/…`、
 * `<任务 id>/…`、`films/<成片 id>.mp4`。于是任何能访问这个端口的一方，都可以按路径
 * 直接把别人的出图、素材和成片拖走；素材列表那一层即便收紧了（A12），猜路径读仍然敞开。
 *
 * 判据只回答它**真知道**的事：返回值是「能确定属于别人」，不是「属于你」——
 * 库里查不到这一行（历史数据、任务已删、单用户模式下的演示 id 漂移）一律不算属于别人，
 * 否则会把自己的图判成 404。真正的默认放行清单写在下面 `UNSCOPED_PREFIXES` 里，
 * 让「还有哪些前缀判不了」是看得见的、而不是被 `return false` 悄悄吸收。
 *
 * 历史上仅在 `loginRequired` 打开时启用；登录页与登录开关已移除（ISSUE #3827），
 * 当前产物读取口不再按该开关做归属拦截，以避免单用户模式下误伤可用产物。 */
import "server-only";

import { filmRepository } from "~/lib/core/repository-film";
import { taskRepository } from "~/lib/core/repository";
import { materialScopeOwnership } from "~/lib/media/materials";
import { TASK_MEDIA_TYPES } from "~/lib/media/output-layout";

/** 判不了归属的前缀 —— 不是「暂时没写」，是**这一类本来就没有主人**：
 *  `films/bgm` 是按标签从公开曲库拉下来的背景音乐，与用户身份无关。
 *  新增落点时先问「它属于某个用户吗」；属于却没出现在这里的，就是漏了一条判据。 */
const UNSCOPED_PREFIXES = new Set(["films/bgm"]);

/** 任务产物的三级分类前缀；四级正好是 taskId（见 output-layout 的 taskOutputSegments）。
 *  清单本身只有一份、住在 `output-layout` 的 `TASK_MEDIA_TYPES` —— 这里只包成一个
 *  Set 供 membership 判断，不再另抄一份字面量。 */
const MEDIA_TYPE_PREFIXES = new Set<string>(TASK_MEDIA_TYPES);

/** 从 `films/<id>.mp4` / `films/_tmp_<id>/…` 里取出成片 id。
 *  两处命名都带 id：收口写 `films/<id>.mp4`，合成前的中间目录写 `films/_tmp_<id>/`；
 *  cuid 里没有点与下划线前缀，所以按「去掉扩展名 + 去掉 `_tmp_`」还原是确定的。 */
function filmIdOf(segment: string): string {
  const bare = segment.replace(/\.[^.]*$/, "");
  return bare.startsWith("_tmp_") ? bare.slice("_tmp_".length) : bare;
}

async function isForeignProject(scope: string | undefined, userId: string): Promise<boolean> {
  if (scope === undefined || scope === "") {
    return false;
  }
  return (await materialScopeOwnership(userId, scope)) === "foreign";
}

async function isForeignFilm(segment: string | undefined, userId: string): Promise<boolean> {
  if (segment === undefined || segment === "" || UNSCOPED_PREFIXES.has(`films/${segment}`)) {
    return false;
  }
  const row = await filmRepository.findById(filmIdOf(segment));
  return !!row && row.userId !== userId;
}

async function isForeignTask(taskId: string, userId: string): Promise<boolean> {
  const task = await taskRepository.findById(taskId);
  return !!task && task.userId !== userId;
}

async function isForeignTypedTask(segments: Array<string>, userId: string): Promise<boolean> {
  /* 媒体类型段出现就一定是三级布局；段数不够时它不可能是任务 id，
   * 不能掉到下面按 "image" 去查任务表（会误判、还多一次无谓查询）。 */
  if (segments.length < 4) {
    return false;
  }
  const taskId = segments[3];
  return taskId === undefined ? false : isForeignTask(taskId, userId);
}

/** 这条产物**能否被确定属于请求者之外的人**（`true` 就不该给读）。
 *  `segments` 是相对于产物根（`generatedRoot()`）的路径片段（已经过 URL 解码）。 */
export async function isForeignOwnedArtifact(
  segments: Array<string>,
  userId: string,
): Promise<boolean> {
  const [first, second] = segments;
  if (first === undefined || first === "") {
    return false;
  }

  if (first === "objects") {
    /* CAS 对象是共享内容寻址存储（可能被多个项目 / 用户引用），单凭哈希无法判归属；
     * 权限隔离由逻辑引用链负责（FR-TM-06 阶段 ③），这里绝不能把 "objects" 当任务 id 查表。 */
    return false;
  }
  if (first === "materials" || first === "projects") {
    return isForeignProject(second, userId);
  }
  if (first === "films") {
    return isForeignFilm(second, userId);
  }
  /* 三级分类下的任务产物：image / <模型> / <模式> / <任务 id> / …。
   * 迁移前的旧平铺形状 `<任务 id>/…` 仍保留在下一支，两边都认得。 */
  if (MEDIA_TYPE_PREFIXES.has(first)) {
    return isForeignTypedTask(segments, userId);
  }
  // 其余落点是迁移前的 `<任务 id>/…`
  return isForeignTask(first, userId);
}
