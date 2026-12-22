/**
 * `scripts/ship/ship-ga-logs-cnb.mjs` 的判据（ISSUE #3437 本地 CNB 站内读回）。
 *
 * 钉住四件最容易静默失效的事：
 *   ① `findRelayComment` 倒着扫列表认**最新**一条 marker（平台列表是旧→新、不支持 sort）；
 *   ② `readRelayAttachment` 只认平台 JSON 信封的 `data` 字符串；
 *   ③ `decodeRelayPayload` 的 gzip→base64 往返，坏数据回 null 不抛；
 *   ④ `readRelayLogs` 三跳任一缺席回 null（由调用方退回 GitHub 链路，不改三态）；
 *   ⑤ `resolveRelayLogs` 按 sha 挑 marker（ISSUE #5890）：不同 sha 的 relay 不会互相冒充，
 *      挑不到时**说清是哪一种没读到**（没有 marker / 没有这一笔 / 读失败）；
 *   ⑥ 读失败要**念出原因**（ISSUE #6439）：平台 500 / `data` 不是文本 / base64 坏掉
 *      各有各的话术，不许再静默 `null` —— 那一格曾被读成「日志不存在」。
 *   ⑦ 附件路径的**两种代际形状**都试（ISSUE #6434）：`<uid>/<uuid>/<文件名>` 读不到时
 *      退回 `<issues|pulls>/<数字 ID>/<key>/<文件名>`；都读不回时把两种形状念出来。
 * 另钉 marker 身份读数与相对/绝对链接两种形状（与 relay 侧同一份 `parseRelayComment`）。
 */
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import type { ExecResult } from "../scripts/ship/ship-exec.mjs";
import {
  assetPathCandidates,
  decodeRelayPayload,
  fetchRelayAttachment,
  findRelayComment,
  listRelayComments,
  normalizeSha,
  pickRelayForSha,
  readRelayAttachment,
  readRelayLogs,
  readRelayMarker,
  resolveRelayLogs,
  RELAY_MARKER,
} from "../scripts/ship/ship-ga-logs-cnb.mjs";

const SHA = "b".repeat(40);
const ASSET = "u/key/f.b64";

/** 造一条 cnb -v 的 JSON 信封输出。 */
function envelope(data: unknown): string {
  return `status: 200\n${JSON.stringify({ status: 200, data })}`;
}

/** 把「命令 → 输出」做成 run 执行者。 */
function fakeRun(map: Record<string, string>) {
  return (_cmd: string, args: Array<string>): ExecResult => {
    const key = args.join(" ");
    for (const [needle, out] of Object.entries(map)) {
      if (key.includes(needle)) {
        return { error: null, status: 0, stderr: "", stdout: out };
      }
    }
    return { error: null, status: 0, stderr: "", stdout: "{}" };
  };
}

function commentBody(extra = ""): string {
  return (
    `<!-- ${RELAY_MARKER} run=4242 sha=${SHA} pr=3437 jobs=2 bytes=99${extra} -->\n` +
    `[f.b64](/-/files/${ASSET})`
  );
}

describe("① 认最新一条 marker（列表旧→新）", () => {
  it("倒着扫，命中最新那条而不是更早的", () => {
    const run = fakeRun({
      "list-comments": envelope([
        { body: "普通评论", id: "1" },
        { body: commentBody(), id: "2" },
        {
          body: `<!-- ${RELAY_MARKER} run=9999 sha=${SHA} pr=3437 jobs=1 bytes=1 -->\n[old](/-/files/u/key/old.b64)`,
          id: "3",
        },
      ]),
    });
    const hit = findRelayComment(run, "moon-read/comfy-app-t3", 3437);
    expect(hit?.run).toBe("9999");
    expect(hit?.assetPath).toBe("u/key/old.b64");
  });
  it("列表读不到 / 没有 marker ⇒ null", () => {
    expect(findRelayComment(fakeRun({ "list-comments": "not json" }), "a/b", 1)).toBeNull();
    expect(
      findRelayComment(
        fakeRun({ "list-comments": envelope([{ body: "none", id: "1" }]) }),
        "a/b",
        1,
      ),
    ).toBeNull();
  });
  it("平台把相对链补成绝对 URL 也认得回", () => {
    const absolute = `<!-- ${RELAY_MARKER} run=7 sha=${SHA} pr=9 jobs=1 bytes=1 -->\n[f](https://cnb.cool/a/b/-/files/${ASSET})`;
    expect(readRelayMarker(absolute)?.assetPath).toBe(ASSET);
  });
});

describe("② 读附件：只认 data 字符串", () => {
  it("正常读回 base64 文本", () => {
    const b64 = Buffer.from("hello").toString("base64");
    expect(readRelayAttachment(fakeRun({ "get-files": envelope(b64) }), "a/b", ASSET)).toBe(b64);
  });
  it("data 不是字符串 / 缺 data / 不是 JSON ⇒ null", () => {
    expect(
      readRelayAttachment(fakeRun({ "get-files": envelope({ x: 1 }) }), "a/b", ASSET),
    ).toBeNull();
    expect(
      readRelayAttachment(fakeRun({ "get-files": JSON.stringify({ status: 200 }) }), "a/b", ASSET),
    ).toBeNull();
    expect(readRelayAttachment(fakeRun({ "get-files": "not json" }), "a/b", ASSET)).toBeNull();
  });
});

describe("⑥ 读不到时把「为什么」念出来（ISSUE #6439）", () => {
  /* 现场：`assets get-files` 恒 500，`readRelayAttachment` 静默 null，屏幕上只剩
   * 「取不到」—— 读者分不出是平台故障、附件坏了，还是本工作区没权限。 */
  it("平台 500（无 data、带 status + message）⇒ 缺因里点名 status 与平台原话", () => {
    const failed = `status: 500\n${JSON.stringify({
      data: { message: "500 服务端内部错误：Internal Server Error" },
      status: 500,
    })}`;
    const got = fetchRelayAttachment(fakeRun({ "get-files": failed }), "a/b", ASSET);
    expect(got.text).toBeNull();
    expect(got.why).toContain("status 500");
    expect(got.why).toContain("Internal Server Error");
  });

  it("信封里有 errcode 时一并念出来（不认识的消息也不吞）", () => {
    const failed = `status: 403\n${JSON.stringify({ data: { errcode: 403 }, status: 403 })}`;
    expect(fetchRelayAttachment(fakeRun({ "get-files": failed }), "a/b", ASSET).why).toContain(
      "errcode 403",
    );
  });

  it("data 不是文本 / 根本不是 JSON ⇒ 各有各的说法，都不回空串", () => {
    const notText = fetchRelayAttachment(
      fakeRun({ "get-files": envelope({ x: 1 }) }),
      "a/b",
      ASSET,
    );
    expect(notText.text).toBeNull();
    expect(notText.why).toContain("不是文本");

    const notJson = fetchRelayAttachment(fakeRun({ "get-files": "not json" }), "a/b", ASSET);
    expect(notJson.text).toBeNull();
    expect(notJson.why).toContain("没有回出可解析的 JSON");
  });

  it("读到了就没有缺因（why 恒 null，不编一句话出来）", () => {
    const b64 = Buffer.from("hello").toString("base64");
    const got = fetchRelayAttachment(fakeRun({ "get-files": envelope(b64) }), "a/b", ASSET);
    expect(got.text).toBe(b64);
    expect(got.why).toBeNull();
  });

  it("resolveRelayLogs 把缺因挂到 attachment / payload 两格上", () => {
    /* 这两条自己造 marker 列表，不去够那一组 describe 里的局部函数（作用域不同）。 */
    const list = `status: 200\n${JSON.stringify({
      data: [
        {
          body: `<!-- ${RELAY_MARKER} run=5555 sha=${SHA} pr=6439 jobs=1 bytes=9 -->\n[n](/-/files/${ASSET})`,
          id: "1",
        },
      ],
    })}`;
    const failed = `status: 500\n${JSON.stringify({ data: { message: "boom" }, status: 500 })}`;
    const attachment = resolveRelayLogs({
      number: 1,
      run: fakeRun({ "get-files": failed, "list-comments": list }),
      sha: SHA,
      slug: "a/b",
    });
    expect(attachment.failed).toBe("attachment");
    expect(attachment.why).toContain("boom");

    const payload = resolveRelayLogs({
      number: 1,
      run: fakeRun({ "get-files": envelope("bad!!!"), "list-comments": list }),
      sha: SHA,
      slug: "a/b",
    });
    expect(payload.failed).toBe("payload");
    expect(payload.why).toContain("base64 → gzip → 正文这一跳坏了");

    /* 「没有这一笔」不是读失败，不该带缺因（两者不是同一件事）。 */
    const mismatch = resolveRelayLogs({
      number: 1,
      run: fakeRun({ "get-files": envelope("x"), "list-comments": list }),
      sha: "f".repeat(40),
      slug: "a/b",
    });
    expect(mismatch.failed).toBe("sha-mismatch");
    expect(mismatch.why).toBeNull();
  });
});

describe("③ base64 → gzip 往返", () => {
  it("能还原正文，且空白（折行）不影响", () => {
    const raw = "== run 4242 / job「heavy-gates」==\n##[error]boom\n";
    const b64 = Buffer.from(gzipSync(Buffer.from(raw))).toString("base64");
    const wrapped = b64.replaceAll(/(?<chunk>.{20})/gu, "$<chunk>\n");
    expect(decodeRelayPayload(b64)).toBe(raw);
    expect(decodeRelayPayload(wrapped)).toBe(raw);
  });
  it("空串 / 坏 base64 / 非 gzip ⇒ null，不抛", () => {
    expect(decodeRelayPayload("")).toBeNull();
    expect(decodeRelayPayload("!!!!not base64!!!!")).toBeNull();
    expect(decodeRelayPayload(Buffer.from("plain text").toString("base64"))).toBeNull();
  });
});

describe("④ readRelayLogs：任一跳缺席回 null", () => {
  const raw = "== run 4242 / job「x」==\n##[error]boom\n";
  const b64 = Buffer.from(gzipSync(Buffer.from(raw))).toString("base64");
  it("三跳齐全 ⇒ 正文 + 身份读数", () => {
    const run = fakeRun({
      "get-files": envelope(b64),
      "list-comments": envelope([{ body: commentBody(), id: "2" }]),
    });
    const r = readRelayLogs({ number: 3437, run, slug: "a/b" });
    expect(r?.text).toBe(raw);
    expect(r?.meta.run).toBe("4242");
    expect(r?.meta.sha).toBe(SHA);
    expect(r?.meta.jobs).toBe(2);
  });
  it("评论缺席 / 附件缺席 / 正文坏掉 ⇒ null", () => {
    expect(
      readRelayLogs({
        number: 1,
        run: fakeRun({
          "get-files": envelope(b64),
          "list-comments": envelope([{ body: "x", id: "1" }]),
        }),
        slug: "a/b",
      }),
    ).toBeNull();
    expect(
      readRelayLogs({
        number: 1,
        run: fakeRun({
          "get-files": "{}",
          "list-comments": envelope([{ body: commentBody(), id: "2" }]),
        }),
        slug: "a/b",
      }),
    ).toBeNull();
    expect(
      readRelayLogs({
        number: 1,
        run: fakeRun({
          "get-files": envelope("bad!!!"),
          "list-comments": envelope([{ body: commentBody(), id: "2" }]),
        }),
        slug: "a/b",
      }),
    ).toBeNull();
  });
});

/* ── ⑤ ISSUE #5890：按 sha 挑 marker ───────────────────────────────
 * 现场：HEAD 换了、GA 还没搬完，`--gh-logs pr:<号>` 读到的是上一笔提交的 relay，
 * 「当前 HEAD 红了、日志却对不上」变成一句无法归因的读数。这一组钉的就是
 * 「不同 sha 的 relay 不许互相冒充」以及「挑不到时能说清是哪一种没读到」。 */
const OLD_SHA = "b".repeat(40);
const NEW_SHA = "c".repeat(40);

describe("⑤ 按 sha 挑 relay（ISSUE #5890）", () => {
  const raw = "== run 5555 / job「heavy-gates」（failure）==\n##[error]boom\n";
  const b64 = Buffer.from(gzipSync(Buffer.from(raw))).toString("base64");

  /** 两条 relay：旧的那笔在前、新的那笔在后（平台列表是旧→新）。 */
  function twoRelays(): string {
    return `status: 200\n${JSON.stringify({
      data: [
        {
          body: `<!-- ${RELAY_MARKER} run=1111 sha=${OLD_SHA} pr=5868 jobs=1 bytes=9 -->\n[o](/-/files/u/k/old.b64)`,
          id: "1",
        },
        {
          body: `<!-- ${RELAY_MARKER} run=5555 sha=${NEW_SHA} pr=5868 jobs=1 bytes=9 -->\n[n](/-/files/u/k/new.b64)`,
          id: "2",
        },
      ],
    })}`;
  }

  it("normalizeSha：认得出短 sha / 长 sha，认不出的回 null（不猜）", () => {
    expect(normalizeSha(NEW_SHA.toUpperCase())).toBe(NEW_SHA);
    expect(normalizeSha(NEW_SHA.slice(0, 8))).toBe(NEW_SHA.slice(0, 8));
    expect(normalizeSha("")).toBeNull();
    expect(normalizeSha("abc")).toBeNull();
    expect(normalizeSha("not-a-sha")).toBeNull();
    expect(normalizeSha(null)).toBeNull();
  });

  it("pickRelayForSha：短 sha 前缀也认，同 sha 取最新；不命中时把见过的 sha 交出来", () => {
    const base = {
      assetPath: "",
      bytes: 9,
      headSha: "",
      jobs: 1,
      pr: "5868",
      run: "1",
      scope: "failed",
      sha: "",
    };
    const hits = [
      { ...base, assetPath: "old", sha: OLD_SHA },
      { ...base, assetPath: "new", sha: NEW_SHA },
    ];
    expect(pickRelayForSha(hits, NEW_SHA.slice(0, 7)).match?.assetPath).toBe("new");
    expect(pickRelayForSha(hits, OLD_SHA).match?.assetPath).toBe("old");
    const miss = pickRelayForSha(hits, "d".repeat(40));
    expect(miss.match).toBeNull();
    expect(miss.shas).toEqual([NEW_SHA, OLD_SHA]);
  });

  it("pickRelayForSha：head_sha=（源分支头）任一命中即认领；老 marker 无该字段照旧", () => {
    const base = {
      assetPath: "",
      bytes: 9,
      headSha: "",
      jobs: 1,
      pr: "7215",
      run: "1",
      scope: "failed",
      sha: "",
    };
    const MERGE_SHA = "c".repeat(40);
    const HEAD_SHA = "e".repeat(40);
    const hits = [
      /* 老 marker（旧）：没有 head_sha 字段 ⇒ 解析出空串，只按 sha 认。 */
      { ...base, assetPath: "legacy", sha: MERGE_SHA },
      /* 自动档（新）：marker `sha=` 绑预合并 sha，`head_sha=` 补源分支头。 */
      { ...base, assetPath: "auto", sha: MERGE_SHA, headSha: HEAD_SHA },
    ];
    expect(pickRelayForSha(hits, HEAD_SHA).match?.assetPath).toBe("auto");
    expect(pickRelayForSha(hits, MERGE_SHA).match?.assetPath).toBe("auto");
    /* 老形态（headSha 空串）不因空字段误命中别的 sha。 */
    expect(
      pickRelayForSha([{ ...base, assetPath: "only-sha", sha: MERGE_SHA }], HEAD_SHA).match,
    ).toBeNull();
    expect(
      pickRelayForSha([{ ...base, assetPath: "only-sha", sha: MERGE_SHA }], MERGE_SHA).match
        ?.assetPath,
    ).toBe("only-sha");
  });

  /* 补写第二身份那一改（`head_sha=`）空转了一轮的原因：`sha-mismatch` 的读数只列 relay
   * 的 `sha=`，读的人看不到「第二身份写在了另一个 sha 上」。列表里两个身份都收。 */
  it("pickRelayForSha：`shas` 两个身份都收（sha= 与 head_sha=），sha-mismatch 才看得出写错对象", () => {
    const base = {
      assetPath: "",
      bytes: 9,
      headSha: "",
      jobs: 1,
      pr: "7266",
      run: "1",
      scope: "failed",
      sha: "",
    };
    const MERGE_SHA = "c".repeat(40);
    const HEAD_SHA = "e".repeat(40);
    const miss = pickRelayForSha(
      [{ ...base, assetPath: "auto", sha: MERGE_SHA, headSha: HEAD_SHA }],
      "d".repeat(40),
    );
    expect(miss.match).toBeNull();
    expect(miss.shas).toEqual([MERGE_SHA, HEAD_SHA]);
  });

  it("listRelayComments：列表读到但没有 marker ⇒ hits 空、read=true；列表读不到 ⇒ read=false", () => {
    expect(
      listRelayComments(fakeRun({ "list-comments": envelope([{ body: "x", id: "1" }]) }), "a/b", 1),
    ).toEqual({ hits: [], read: true });
    expect(listRelayComments(fakeRun({ "list-comments": "not json" }), "a/b", 1)).toEqual({
      hits: [],
      read: false,
    });
  });

  it("resolveRelayLogs 给 sha：拿到的是**这一笔**的附件，不是最新那一条", () => {
    const run = fakeRun({ "get-files": envelope(b64), "list-comments": twoRelays() });
    const r = resolveRelayLogs({ number: 5868, run, sha: OLD_SHA, slug: "a/b" });
    expect(r.failed).toBe("none");
    expect(r.meta?.run).toBe("1111");
    expect(r.text).toBe(raw);
    /* 对照：不给 sha 时读的是「最新一条」（#3437 原行为），两条都成立才对。 */
    const newest = resolveRelayLogs({ number: 5868, run, slug: "a/b" });
    expect(newest.meta?.run).toBe("5555");
  });

  it("resolveRelayLogs：这一笔没有 relay ⇒ sha-mismatch，并给出列表里现有的 sha", () => {
    const run = fakeRun({ "get-files": envelope(b64), "list-comments": twoRelays() });
    const r = resolveRelayLogs({ number: 5868, run, sha: "d".repeat(40), slug: "a/b" });
    expect(r.failed).toBe("sha-mismatch");
    expect(r.text).toBeNull();
    expect(r.shas).toEqual([NEW_SHA, OLD_SHA]);
  });

  it("resolveRelayLogs：没有 marker / 附件读不回 / 正文坏掉 ⇒ 三种可分辨的 failed", () => {
    const empty = resolveRelayLogs({
      number: 1,
      run: fakeRun({ "list-comments": envelope([{ body: "x", id: "1" }]) }),
      sha: NEW_SHA,
      slug: "a/b",
    });
    expect(empty.failed).toBe("no-marker");
    expect(empty.listed).toBe(true);

    const unreadable = resolveRelayLogs({
      number: 1,
      run: fakeRun({ "get-files": "{}", "list-comments": twoRelays() }),
      sha: NEW_SHA,
      slug: "a/b",
    });
    expect(unreadable.failed).toBe("attachment");

    const corrupt = resolveRelayLogs({
      number: 1,
      run: fakeRun({ "get-files": envelope("bad!!!"), "list-comments": twoRelays() }),
      sha: NEW_SHA,
      slug: "a/b",
    });
    expect(corrupt.failed).toBe("payload");
  });
});

describe("⑦ 两种附件路径形状都试（ISSUE #6434）", () => {
  /* 现场：评论里的相对链是 `assets.path` 的尾段（`<uid>/<uuid>/<文件名>`），
   * 而 `cnb pulls get-files` / `cnb issues get-files` 认的是
   * `pulls|issues/<数字 ID>/<key>/<文件名>`。只试前者时「按评论链手工复现」会 404 ——
   * 下面这组钉住「两条形状都试」与「都试过仍读不回时把两种形状念出来」。 */

  it("候选形状：逐字那一段排第一，去掉首段的排第二（三段以上才有第二候选）", () => {
    expect(assetPathCandidates("u/key/f.b64")).toEqual(["u/key/f.b64"]);
    expect(assetPathCandidates("u/key/sub/f.b64")).toEqual(["u/key/sub/f.b64", "key/sub/f.b64"]);
    expect(assetPathCandidates("/u/key/sub/f.b64")).toEqual(["u/key/sub/f.b64", "key/sub/f.b64"]);
    expect(assetPathCandidates("")).toEqual([]);
  });

  it("逐字那一段读得到就**不**试第二种（顺序判据不动，不多发一次调用）", () => {
    const calls: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): ExecResult => {
      calls.push(args.join(" "));
      return { error: null, status: 0, stderr: "", stdout: envelope("BODY") };
    };
    expect(readRelayAttachment(run, "a/b", "u/key/sub/f.b64")).toBe("BODY");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("u/key/sub/f.b64");
  });

  it("回退形状命中时回正文、且 why 恒 null", () => {
    const run = (_cmd: string, args: Array<string>): ExecResult =>
      args.includes("key/sub/f.b64")
        ? { error: null, status: 0, stderr: "", stdout: envelope("BODY") }
        : { error: null, status: 0, stderr: "", stdout: JSON.stringify({ status: 404 }) };
    const got = fetchRelayAttachment(run, "a/b", "u/key/sub/f.b64");
    expect(got.text).toBe("BODY");
    expect(got.why).toBeNull();
  });

  it("两种形状都没读到 ⇒ 缺因把两种形状并列念出来（试错两次才猜到的那件事）", () => {
    const run = (_cmd: string, args: Array<string>): ExecResult => {
      expect(args.join(" ")).toContain("get-files");
      return { error: null, status: 0, stderr: "", stdout: JSON.stringify({ status: 404 }) };
    };
    const got = fetchRelayAttachment(run, "a/b", "u/key/sub/f.b64");
    expect(got.text).toBeNull();
    expect(got.why).toContain("<issues|pulls>/<数字 ID>/<key>/<文件名>");
    expect(got.why).toContain("<uid>/<uuid>/<文件名>");
  });

  it("只有一个候选时不说「都试过」（三段形状没有第二种读法）", () => {
    const run = (): ExecResult => ({
      error: null,
      status: 0,
      stderr: "",
      stdout: JSON.stringify({ status: 404 }),
    });
    const got = fetchRelayAttachment(run, "a/b", "u/key/f.b64");
    expect(got.text).toBeNull();
    expect(got.why).not.toContain("都试过");
  });

  it("附件链是空的 ⇒ 缺因说清是哪一格空，不去发无意义的调用", () => {
    let called = false;
    const run = (): ExecResult => {
      called = true;
      return { error: null, status: 0, stderr: "", stdout: "{}" };
    };
    const got = fetchRelayAttachment(run, "a/b", "");
    expect(got.text).toBeNull();
    expect(got.why).toContain("/-/files/` 之后什么都没有");
    expect(called).toBe(false);
  });
});
