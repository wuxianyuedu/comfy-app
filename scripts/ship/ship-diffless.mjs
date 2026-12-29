/**
 * ship-diffless.mjs — 「这枚 PR 的改动还在不在」的**只读**读数（ISSUE #5475 / 规范 §13.6.5）。
 *
 * ── 为什么要有这一件 ────────────────────────────────────────────
 *
 * 同一张诉求被两条分支各做一遍之后（#5475 现场：#5433 / #5437 的「品牌浅底用法」
 * 同时被 `pr-5451` 与 `#5447` 两条线登记），其中一边先合，另一边就退化成
 * **零内容的 PR** —— 它在平台上长得和「真在等人合并」**逐字相同**：`state=open`、
 * `mergeable_state=conflict`、`处理人:` 标签还挂着。上一轮处置它的人只能靠手敲
 * `git diff origin/master...origin/pr-5451` 去发现「只剩一行注释、而那一行 master 上早就有了」，
 * 再靠人判「解完等于没解、该关」。这条读数此前**没有任何入口**，于是第二个执行者
 * 会再解一次同一行注释。
 *
 * ── 判据是什么、不是什么 ─────────────────────────────────────────
 *
 * 判据是**平台自己的文件级 diff**（`pulls list-pull-files` 的 `data[].patch`）：把这枚 PR
 * 相对 base 的每一处增 / 删行抽出来，在**base 当前的内容**里逐行找。一行都找不全 ⇒
 * 「这一侧的每一处改动，base 上都已经有等价物了」。这条判据刻意不吃本地 git 三点
 * （`base...head`）—— 那一路在 squash 拓扑下有已知的恒假形态（`ship-branches.mjs`
 * 文件头那一节），而这里要回答的问题与分支拓扑无关，只与「平台算出来的差异」有关。
 *
 * 三态（缺一不可，「没取到」不许被读成另外两档）：
 *   · `diffless`     —— 每一行改动在 base 上都找得到；这条 PR 合并进去 **不会改变任何文件**；
 *   · `has-content`  —— 至少一处改动在 base 上找不到（**正面事实**：这枚 PR 还有内容）；
 *   · `unknown`      —— 没拿到差异 / 平台没给 patch / base 侧读不到那个文件。**不是结论**。
 *
 * ── 它不做什么 ─────────────────────────────────────────────────
 *
 *   · **一次也不关单**（硬规则 28 红线 ①：关闭是取舍动作，要人点名）。这条读数只把
 *     「看不出还有内容」这件事念出来，出口由 `--status` 那一段印给人看。
 *   · **不判白改**：`patch` 截断（平台对超大 diff 会给省略形态）与二进制文件（没有 `patch`）
 *     一律落 `unknown` —— 用半份差异宣布「零内容」是按缺键猜方向。
 *   · **不发明第二套文件列表读法**：命令形状、信封解包、分页口径全走既有实现。
 */
import { asArray } from "./ship-build.mjs";
import { cnbJson } from "./ship-exec.mjs";

/* 一处改动的一行（增行或删行，**已去掉 diff 前缀**）：`{file, side:"add"|"del", text}`。
 * 不写成 `@typedef` —— 那会让注解里出现一个注解外不存在的名字，而本仓 typescript6
 * 的 CLI 对「注解引用了定义外的类型」报得比编辑器狠（入口两侧的报错不一致）。 */

/**
 * 解析一处 `patch`（unified diff 的**单文件**片段）成交动行清单。
 *
 * 只认两种行首：`+` 与 `-`。`---` / `+++` 两个文件头行要排除（它们在 hunk 之外，
 * 且都以那两种符号开头 —— 不排除的话每个文件都会凭空多出两行「内容」）。
 * hunk 头（两个 @ 包起来的那一行）与上下文行（空格开头）不参与：这一格判的是「这一侧改了什么」。
 * 行的形状是 `{file, side: "add" | "del", text}`（与 `readPullFileDiffs` 产出的同一份）。
 *
 * 返回类型必须窄到 `"add" | "del"`（不是宽 `string`）：调用点要拿它去比「这一行 base 上
 * 还有没有」，而 `lines` 的声明形状本来就是这两个取值 —— 在产生值的那一侧说清楚，
 * 消费点就不必再写一处「比原类型更窄」的断言（那正是 `no-unsafe-type-assertion` 判的形态）。
 *
 * @param {unknown} patch 平台给的 `data[].patch` 原文（可能缺失 / 为 null）
 * @returns {Array<{file:string, side:"add"|"del", text:string}> | null} 认不出 ⇒ null（没有结论）
 */
export function parsePatchTouchedLines(patch) {
  if (typeof patch !== "string" || patch.trim() === "") {
    return null;
  }
  /** @type {{file:string, side:"add"|"del", text:string}[]} */
  const out = [];
  const raw = patch.split(/\r?\n/);
  for (let i = 0; i < raw.length; i += 1) {
    const line = raw[i] ?? "";
    /* 文件头两行（`--- a/x` / `+++ b/x`）跳过：它们紧跟在 diff 的最前面。 */
    if (line.startsWith("--- ") || line.startsWith("+++ ")) {
      continue;
    }
    if (line.startsWith("+")) {
      out.push({ file: "", side: "add", text: line.slice(1) });
      continue;
    }
    if (line.startsWith("-")) {
      out.push({ file: "", side: "del", text: line.slice(1) });
    }
  }
  return out;
}

/**
 * 文件列表应答 → 逐文件的改动清单（**缺 patch 的文件单独记账**，不许被当成「零改动」）。
 *
 * @param {unknown} json `cnb pulls list-pull-files -v` 的解析结果
 * @returns {{ok:boolean, files:{filename:string, path:string, lines:{file:string, side:"add"|"del", text:string}[]}[], noPatch:string[], note:string|null}}
 *   `ok:false` ⇒ 清单本身没拿到 / 形状认不出；`noPatch` 非空 ⇒ 那些文件没有可比对的差异，
 *   整格只能落 `unknown`（见文件头「不判白改」那条）。
 */
export function readPullFileDiffs(json) {
  /* 信封解包走单一出处（`ship-build.mjs` 的 `asArray`）：它认 `data` 与 `data.data` 两层，
   * 认不出回 null —— 「清单没答」与「清单是空的」在这一层就分得开。 */
  const list = asArray(json);
  if (!list) {
    return {
      ok: false,
      files: [],
      noPatch: [],
      note: "list-pull-files 没答或形状认不出来 ⇒ 整格没有结论",
    };
  }
  /** @type {{filename:string, path:string, lines:{file:string, side:"add"|"del", text:string}[]}[]} */
  const files = [];
  /** @type {string[]} */
  const noPatch = [];
  for (const rec of list) {
    const filename = String(rec?.filename ?? "");
    const touched = parsePatchTouchedLines(rec?.patch);
    if (touched === null) {
      if (filename) {
        noPatch.push(filename);
      }
      continue;
    }
    files.push({
      filename,
      path: repoPathOf(rec),
      lines: touched,
    });
  }
  return { ok: true, files, noPatch, note: null };
}

/**
 * 逐文件回答「这一处改动 base 上还有没有」——**纯函数**：`baseLines` 由调用方给。
 *
 * 为什么按「行在不在」而不按「这个文件在 base 上有几行」：判的是「合并进去会不会改变
 * 文件内容」，同一行内容在 base 上出现的位置无关（#5475 现场的形态正是「同一行、
 * 位置不同」）。
 *
 * @param {{filename:string, path:string, lines:{file:string, side:"add"|"del", text:string}[]}[]} files
 *   `readPullFileDiffs` 的产物（逐文件的增删行 + 仓库内路径）
 * @param {(path:string) => string[] | null} readBaseFile base 侧那个文件的全文（读不到回 null）
 * @returns {{ok:boolean, files:{filename:string, lines:number, missing:number}[], found:number, missing:number, unreadable:string[], note:string|null}}
 */
export function classifyDiffsAgainstBase(files, readBaseFile) {
  /** @type {{filename:string, lines:number, missing:number}[]} */
  const rows = [];
  /** @type {string[]} */
  const unreadable = [];
  let found = 0;
  let missing = 0;
  for (const f of files) {
    /* 一处改动都没有的文件（平台给的空 patch）不算「找不到」也不算「都存在」——
     * 它对「合并会不会改变内容」这件事不贡献读数，跳过并在条数上如实体现。 */
    if (f.lines.length === 0) {
      continue;
    }
    const baseLines = readBaseFile(f.path);
    if (baseLines === null) {
      unreadable.push(f.filename);
      continue;
    }
    const present = new Set(baseLines.map((l) => l.trim()));
    let fileMissing = 0;
    for (const l of f.lines) {
      if (present.has(l.text.trim())) {
        found += 1;
      } else {
        fileMissing += 1;
        missing += 1;
      }
    }
    rows.push({ filename: f.filename, lines: f.lines.length, missing: fileMissing });
  }
  return {
    ok: unreadable.length === 0,
    files: rows,
    found,
    missing,
    unreadable,
    note:
      unreadable.length === 0
        ? null
        : `base 侧读不到 ${unreadable.length} 个文件 ⇒ 整格没有结论（不是「零内容」）`,
  };
}

/**
 * 整格结论（三态，唯一出处）。
 *
 * 优先级：**没取到压过「有内容」压过「零内容」** —— 与 `ship-codes.mjs` 的压栈语义同族
 * （「没拿到测量」与「测量结果是红的」是两件事）。
 *
 * @param {{ok:boolean, files:{filename:string, lines:number, missing:number}[], found:number, missing:number, unreadable:string[], note:string|null}} verdict
 * @param {string[]} noPatch 平台没给 patch 的文件（`readPullFileDiffs` 的产物）
 * @returns {{verdict:"diffless"|"has-content"|"unknown", note:string|null}}
 */
export function classifyDiffless(verdict, noPatch) {
  if (!verdict.ok) {
    return { verdict: "unknown", note: verdict.note };
  }
  if (noPatch.length > 0) {
    return {
      verdict: "unknown",
      note: `${noPatch.length} 个文件平台没给 patch（二进制或超大 diff）⇒ 差异不全，不判零内容`,
    };
  }
  if (verdict.missing > 0) {
    return { verdict: "has-content", note: null };
  }
  if (verdict.found === 0) {
    return {
      verdict: "unknown",
      note: "这枚 PR 的文件清单里一处改动都没有 ⇒ 平台上没有可比对的对象",
    };
  }
  return { verdict: "diffless", note: null };
}

/**
 * 把平台 `data[].filename` 还原成**仓库内路径**。
 *
 * ⚠️ 实测（#5475）：`pulls list-pull-files` 的 `filename` 是**去掉了目录的裸文件名**
 * —— `pre-commit` 而不是 `.githooks/pre-commit`、`5455-….md` 而不是
 * `changelog.d/5455-….md`。同一份记录里只有 `blob_url` / `raw_url` 带着完整路径。
 * 直接拿裸名去 `git show` 会 100% `path does not exist` ⇒ 每一枚 PR 都落 `unknown`，
 * 这条读数就退化成一句永远念不出来的话（而它长得和「没有结论」一模一样）。
 *
 * 所以路径**只从 `blob_url` 的 `/-/blob/<sha>/<path>` 段取**；取不到时退回裸名
 * （那一条自会落 `unknown`，因为 base 侧读不到它）。
 *
 * @param {{filename?: unknown, blob_url?: unknown}} rec 一条文件记录
 * @returns {string} 仓库内路径（可能为空串）
 */
export function repoPathOf(rec) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const bare = String(rec?.filename ?? "");
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const blob = typeof rec?.blob_url === "string" ? rec.blob_url : "";
  const m = /\/-\/blob\/[^/]+\/(?<path>.+)$/.exec(blob);
  return m?.groups?.["path"] ?? bare;
}

/**
 * 取 base 那个文件的全文行（读不到回 null，**不猜**）。
 *
 * 走 `git show <rev>:<path>`：`rev` 是平台给的 `base.sha`（平台自己在算这枚 PR 的差异时
 * 用的就是它），`path` 是**仓库内路径**（`repoPathOf` 还原出来的，不是平台那列裸名）。
 * 任何一步失败都回 null —— 这一格宁可退 `unknown`，也不拿空数组冒充「base 上什么都没有」
 * （那会把每一枚 PR 都判成有内容）。
 *
 * @param {(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult} run 执行者（用例可注入）
 * @param {string} rev base 侧那个提交（空串 ⇒ 没有 base 读数）
 * @param {string} path 仓库内路径
 * @returns {string[] | null}
 */
export function readBaseFileLines(run, rev, path) {
  if (!rev || !path) {
    return null;
  }
  const got = run("git", ["show", `${rev}:${path}`]);
  if (got.status !== 0) {
    return null;
  }
  return got.stdout.split(/\r?\n/);
}

/**
 * 一次读完一枚 PR 的「零内容了没有」（`--status` 那一格的执行体）。
 *
 * 取数三条读命令：`pulls list-pull-files`（平台算出的差异）+ `git show`（base 侧内容）。
 * 它**只读**，一次也不写平台、一次也不动本地 ref。
 *
 * @param {{run:(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult, slug:string, number:number, baseSha:string}} ctx
 * @returns {{verdict:"diffless"|"has-content"|"unknown", note:string|null, files:{filename:string, lines:number, missing:number}[], found:number, missing:number}}
 */
export function readPullDiffless({ run, slug, number, baseSha }) {
  const got = cnbJson(run, [
    "pulls",
    "list-pull-files",
    "--repo",
    slug,
    "--number",
    String(number),
    "-v",
  ]);
  if (!got) {
    return {
      verdict: "unknown",
      note: "list-pull-files 没跑起来 ⇒ 这一格没有结论",
      files: [],
      found: 0,
      missing: 0,
    };
  }
  const parsed = readPullFileDiffs(got.json);
  if (!parsed.ok) {
    return { verdict: "unknown", note: parsed.note, files: [], found: 0, missing: 0 };
  }
  /* 第二个入参是**仓库内路径**（`readPullFileDiffs` 已按 `blob_url` 还原）——
   * 平台那列 `filename` 是裸名，拿它去 `git show` 每次都 path 不存在（实测）。 */
  const against = classifyDiffsAgainstBase(parsed.files, (path) =>
    readBaseFileLines(run, baseSha, path),
  );
  const decided = classifyDiffless(against, parsed.noPatch);
  return {
    verdict: decided.verdict,
    note: decided.note,
    files: against.files,
    found: against.found,
    missing: against.missing,
  };
}

/** 三种结论的一句人话（念在 `--status` 那一段，不放别处）。 */
export const DIFFLESS_TEXT = {
  diffless: "**每一处改动 base 上都已经有了** —— 合进去不会改变任何文件",
  "has-content": "还有内容（至少一处改动 base 上没有）",
  unknown: "没有结论（差异不全 / 读不到）—— 不等于零内容",
};
