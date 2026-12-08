/**
 * ship-comment.mjs —— 「往单子 / PR 的评论区写一条评论」的**唯一实现**（ISSUE #2719）。
 *
 * ## 为什么要收成一份
 *
 * 这条链（正文落盘 → `post-*-comment` → 独立回读）此前有两份：
 * `ship-claim.mjs` 的 `ensureComment`（领取 / 结束 / 关单收尾）与
 * `ship-issue-new.mjs` 的 `runAppendIssueComment`（两条 CI 立案链）。
 * 两份各写一遍的漂移形态是「一边补了回读、另一边没有」—— 而漏了回读的那一边念的是
 * 「写成功了」。收成一份之后，**命令形状**只有这里一处。
 *
 * ## 边界
 *
 * 只放**写 + 回读**这一半。「回读拿到之后算什么」由调用方判，三处判据本来就不同：
 *
 *   · 状态评论认正文那句（`handleCommentState`，`ship-claim.mjs`）；
 *   · CI 读数认 marker（构建号，`runAppendIssueComment`）；
 *   · `--comment` 认**逐字相同**（去末尾换行 + 图片资产链接归一后，见 `sameCommentBody`）。
 */

import { asArray } from "./ship-build.mjs";
import { cnbJson } from "./ship-exec.mjs";

/**
 * 评论落点两档：单子评论区与 PR 评论区。
 *
 * 命令头**写成字面量**而不是从表里拼 —— `tests/ship.test.ts` 的「计划 ⇄ 源码同集合」
 * 对账是从 `cnbJson(run, ["…", "…"` 这段字面量里抽「模块+工具」的；拼出来就抽不到，
 * 计划里那两条会变成「源码里没人调」。参数尾巴共用 `tail`，不抄第二份。
 */

/**
 * 读评论正文（**新到旧**）。取不到回 `null` —— 空数组会被读成「查过了、没有」，
 * 而 `null` 才是「没拿到列表」。
 *
 * @param {{run:any, slug:string, number:number, route?:"issue"|"pull"}} ctx
 * @returns {string[] | null}
 */
export function readCommentBodies({ run, slug, number, route = "issue" }) {
  const head = ["--repo", slug, "--number", String(number)];
  /* 参数尾巴按 route 拼开（ISSUE #3279）：`--sort -created` 只有单子评论区
   * （`issues list-issue-comments`）支持，PR 侧的 `pulls list-pull-comments`
   * 没有这一项 —— 共用一个 tail 时 PR 侧命令直接 `unknown option`，写成功了
   * 也念成「回读没跑起来」，人会去重跑造成重复评论。回读这一格本来就是
   * 逐字找最新那条，PR 侧不带 sort 不承载任何判据。 */
  const tail =
    route === "pull"
      ? ["--page-size", "100", "-v"]
      : ["--sort", "-created", "--page-size", "100", "-v"];
  const got =
    route === "pull"
      ? cnbJson(run, ["pulls", "list-pull-comments", ...head, ...tail])
      : cnbJson(run, ["issues", "list-issue-comments", ...head, ...tail]);
  if (!got) {
    return null;
  }
  const list = asArray(got.json);
  if (!list) {
    return null;
  }
  return list.map((c) => String(c?.body ?? ""));
}

/**
 * 从 `cnb` 的 JSON 回执里抽失败读数（ISSUE #6360）。
 *
 * 只看进程退出码不够：`cnb` 在接口 404 时可能退 0、把错误写进 stdout 的信封
 * （`{status:404,data:{errcode:404,errmsg:"not found"}}`）。这里把三处原值
 * （退出码 / status / errcode+errmsg）一起留下，供调用点**念出来**，不再吞成
 * 一句通用的「没跑起来」。
 *
 * @param {any} res `cnbJson` 的返回（或 null）
 * @returns {{code:number|null, errcode:number|null, errmsg:string, status:number|null}}
 */
function commentFailure(res) {
  const json = res?.json;
  const data = json && typeof json === "object" ? json.data : undefined;
  const statusRaw = json && typeof json === "object" ? json.status : undefined;
  const errRaw = data && typeof data === "object" ? (data.errcode ?? data.error_code) : undefined;
  const msgRaw = data && typeof data === "object" ? (data.errmsg ?? data.message) : undefined;
  const code = typeof res?.code === "number" ? res.code : null;
  const status = Number.isFinite(Number(statusRaw)) ? Number(statusRaw) : null;
  const errcode = Number.isFinite(Number(errRaw)) ? Number(errRaw) : null;
  return { code, errcode, errmsg: String(msgRaw ?? ""), status };
}

/**
 * 回执是不是失败（进程退出码非 0，或信封里的 status / errcode ≥ 400）。
 *
 * @param {any} res `cnbJson` 的返回（或 null）
 * @param {{code:number|null, errcode:number|null, errmsg:string, status:number|null}} error
 * @returns {boolean}
 */
function commentFailed(res, error) {
  if (!res) {
    return true;
  }
  if (res.code !== 0) {
    return true;
  }
  return (
    (error.status !== null && error.status >= 400) ||
    (error.errcode !== null && error.errcode >= 400)
  );
}

/**
 * 404 是「这个号不在当前命名空间」的唯一判据（issue 号与 PR 号共用编号）。
 *
 * @param {{code:number|null, errcode:number|null, errmsg:string, status:number|null}} error
 * @returns {boolean}
 */
function commentNotFound(error) {
  return error.code === 404 || error.status === 404 || error.errcode === 404;
}

/**
 * 把失败读数拼成一行（调用点直接拼进日志）。
 *
 * @param {{code?:number|null, errcode?:number|null, errmsg?:string, status?:number|null,
 *   route?:"issue"|"pull"} | null | undefined} error
 * @returns {string}
 */
export function commentFailureText(error) {
  if (!error) {
    return "没有回执（cnb 没起得来 / 输出不是 JSON）";
  }
  const bits = [];
  if (error.route) {
    bits.push(`${error.route} 路由`);
  }
  if (error.code !== null) {
    bits.push(`退出码 ${error.code}`);
  }
  if (error.status !== null) {
    bits.push(`status ${error.status}`);
  }
  if (error.errcode !== null) {
    bits.push(`errcode ${error.errcode}`);
  }
  if (error.errmsg) {
    bits.push(error.errmsg);
  }
  return bits.length === 0 ? "没有回执读数" : bits.join(" · ");
}

/**
 * 写一条评论并**独立回读**。
 *
 * `route` 缺省时按「issue → PR」自动路由（ISSUE #6360：`--comment` 点的是 PR 号时
 * `issues post-issue-comment` 404，重试 `pulls post-pull-comment`）。显式给 `route`
 * 的调用点（建单 / CI 立案链）不受影响。
 *
 * @param {{run:any, log:(s:string)=>void, slug:string, number:number, body:string,
 *   mkTmp:(name:string, text:string)=>string|null, route?:"issue"|"pull"}} ctx
 * @returns {{posted:boolean, bodies:string[] | null, route:"issue"|"pull",
 *   error?: {code:number|null, errcode:number|null, errmsg:string, status:number|null, route:"issue"|"pull"}}}
 */
export function appendComment({ run, log, slug, number, body, mkTmp, route }) {
  const explicit = route ?? null;
  const file = mkTmp(explicit === "pull" ? "pull-comment" : "issue-comment", body);
  if (!file) {
    log("[ship] ✗ 取不到 git 目录 ⇒ 评论正文没有落点，这一步没有执行者。");
    return { posted: false, bodies: null, route: explicit ?? "issue" };
  }
  const tail = ["--repo", slug, "--number", String(number), "--body-file", file, "-v"];
  /**
   * @param {"issue"|"pull"} onRoute
   * @returns {{error:{code:number|null, errcode:number|null, errmsg:string, status:number|null}, res:any}}
   */
  const post = (onRoute) => {
    const res =
      onRoute === "pull"
        ? cnbJson(run, ["pulls", "post-pull-comment", ...tail])
        : cnbJson(run, ["issues", "post-issue-comment", ...tail]);
    return { error: commentFailure(res), res };
  };
  let actual = explicit ?? "issue";
  let attempt = post(actual);
  /* 自动路由只认 404：网络 / 权限 / 5xx 不重试（重试也只会换个路由再错一次）。 */
  if (explicit === null && commentNotFound(attempt.error)) {
    log(`[ship] #${number} 单子评论路由 404 ⇒ 改试 PR 评论路由（pulls post-pull-comment）。`);
    actual = "pull";
    attempt = post(actual);
  }
  if (commentFailed(attempt.res, attempt.error)) {
    return {
      posted: false,
      bodies: null,
      error: { ...attempt.error, route: actual },
      route: actual,
    };
  }
  return {
    posted: true,
    bodies: readCommentBodies({ run, slug, number, route: actual }),
    route: actual,
  };
}

/**
 * 去掉**末尾**一个换行（`\n` 或 `\r\n`）。
 *
 * 平台会把评论正文末尾那个换行收掉：实测同一份 39 行正文，文件 1818 字符、回读 1817 字符，
 * 逐字全等、差的只有末尾这一枚。比对不先归一 ⇒ **写对了也会读回「不一致」**，
 * 而下一个人会去改正文而不是改比对（ISSUE #2719 的 ⑤）。
 *
 * @param {unknown} text
 * @returns {string}
 */
export function stripTrailingNewline(text) {
  return String(text ?? "").replace(/\r?\n$/, "");
}

/**
 * 把「指向 `/-/imgs/`、`/-/files/` 资产的绝对地址」剥回相对形态。
 *
 * 平台存评论 / PR 正文时会把**上传图片与附件**的相对链接改写成绝对地址（ISSUE #3655、
 * #3636）：发出去的是相对形态 `/-/imgs/issues/<id>/<key>/<file>.png`（附件是
 * `/-/files/...`），落库后变成 `https://<host>/<组织>/<仓库>/-/imgs/...`。只归一这一类
 * **平台会改写**的形状，且对两边同做 —— 对称归一只让「同一份正文」能对上，不吞任何
 * 别的差异：其余 URL、正文、标点仍逐字比对，不放宽成「包含即算命中」。
 *
 * @param {unknown} text 发出的或回读的正文
 * @returns {string} 图片 / 附件资产链接已归一成相对形态的文本
 */
export function normalizeImageAssetLinks(text) {
  return String(text ?? "").replaceAll(
    /https?:\/\/[^\s)"'<>]+?(?<asset>\/-\/(?:imgs|files)\/)/g,
    "$<asset>",
  );
}

/**
 * 「发出去的那份」与「回读回来的那份」是不是同一条评论。
 *
 * @param {unknown} sent 落盘发给文件的那份原文
 * @param {unknown} readBack 平台回读回来的正文
 * @returns {boolean}
 */
export function sameCommentBody(sent, readBack) {
  return (
    normalizeImageAssetLinks(stripTrailingNewline(sent)) ===
    normalizeImageAssetLinks(stripTrailingNewline(readBack))
  );
}
