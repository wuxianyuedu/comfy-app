/**
 * `tests/ci-github-mirror/*` 的共享夹具：原 `tests/ci-github-mirror-push.test.ts` 的头部常量/helper
 * 与两份 harness（push 档 / master 档）。拆文件时抽到这里，避免同一段夹具在多份里各留一份。
 */
import { MASTER_REF } from "../../scripts/ci/ci-github-mirror-push.mjs";

export const TOKEN = "gh-token-secret-value";
export const SHA = "26a3c3ed06deb679974200d68005ff583178d63f";

export const okEnv = {
  GITHUB_MIRROR_TOKEN: TOKEN,
  GITHUB_MIRROR_USER: "",
  CNB_PULL_REQUEST_IID: "2649",
  CNB_PULL_REQUEST_TARGET_SHA: "26a3c3eddeadbeefdeadbeefdeadbeefdeadbeef",
  /* 平台注入的仓库路径：PR 标题回读（`ci-mirror-payload.mjs`）用它拼 get-pull 的 --repo。 */
  CNB_REPO_SLUG: "root/comfy-app",
};

/* 假仓库的 ref 行：推送后回读按第三个参数问「具体哪条 ref」，假实现必须回同一条。 */
export const REMOTE_REF = `${SHA}\trefs/heads/main`;
export const remoteRefLine = (ref: string) => `${SHA}\t${ref}`;

export const gitOk = (args: Array<string>) => {
  if (args[0] === "rev-parse") {
    return { code: 0, stdout: `${SHA}\n`, stderr: "" };
  }
  if (args[0] === "ls-remote") {
    return { code: 0, stdout: `${REMOTE_REF}\n`, stderr: "" };
  }
  return { code: 0, stdout: "", stderr: "" };
};

/**
 * 外来值（`JSON.parse` 的结果）先落 `unknown`，过这道守卫后逐字段 `typeof`
 * 收窄才使用，不用类型断言。
 */
export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** 数组守卫：把 `unknown` 收成 `Array<unknown>`（`Array.isArray` 那一路是 `any[]`）。 */
export function isUnknownArray(v: unknown): v is Array<unknown> {
  return Array.isArray(v);
}

/** 从落盘假件的量具里取出**最后一份**派发形状（那次改动 给回读格的输入）。 */
export function dispatchedState(written: Array<string>): {
  dispatched?: boolean | undefined;
  reason?: string | undefined;
  sha?: string | undefined;
} {
  const last = written.at(-1) ?? "";
  const json = last.slice(last.indexOf("\n") + 1).trim();
  if (json === "") {
    return {};
  }
  const parsed: unknown = JSON.parse(json);
  if (!isRecord(parsed)) {
    return {};
  }
  const dispatched = parsed["dispatched"];
  const reason = parsed["reason"];
  const sha = parsed["sha"];
  return {
    dispatched: typeof dispatched === "boolean" ? dispatched : undefined,
    reason: typeof reason === "string" ? reason : undefined,
    sha: typeof sha === "string" ? sha : undefined,
  };
}

/**
 * 派发请求体：先落 `unknown`，再逐字段收窄（读不出的字段就是没有，不替它猜）。
 */
export function readDispatchBody(bodyText: string): {
  client_payload?:
    | {
        head_sha?: string | undefined;
        merge_tree?: string | undefined;
        pr_title?: string | undefined;
      }
    | undefined;
  event_type?: string | undefined;
} {
  const parsed: unknown = JSON.parse(bodyText);
  if (!isRecord(parsed)) {
    return {};
  }
  const payload = parsed["client_payload"];
  const client = isRecord(payload) ? payload : undefined;
  const headSha = client?.["head_sha"];
  const mergeTree = client?.["merge_tree"];
  const prTitle = client?.["pr_title"];
  const eventType = parsed["event_type"];
  return {
    client_payload: client
      ? {
          head_sha: typeof headSha === "string" ? headSha : undefined,
          merge_tree: typeof mergeTree === "string" ? mergeTree : undefined,
          pr_title: typeof prTitle === "string" ? prTitle : undefined,
        }
      : undefined,
    event_type: typeof eventType === "string" ? eventType : undefined,
  };
}

/** 收口假件与日志的量具。 */
export function harnessPush(
  opts: {
    /* LFS batch 核对的假件：第一次网络层抛、之后按给定状态回（模拟 egress 抖动一次）。 */
    batchThrowsOnce?: boolean;
    /* PR 标题回读的假件（缺省回 null ⇒「回读没跑起来」，标题留空、照旧派发）。 */
    cnbJson?: (run: unknown, args: Array<string>) => unknown;
    dispatchBody?: string;
    dispatchStatus?: number;
    env?: Record<string, string | undefined>;
    fetchThrows?: boolean;
    lfsCode?: number;
    /* `git lfs ls-files --json` 的回话（推送后核对对象清单）：缺省 0 个对象 ⇒ 不发明请求。
     * `--long` 那一支（ref 枚举不到的回退清单）仍走下面的 `lfsList*`。 */
    lfsJsonCode?: number;
    lfsJsonStdout?: string;
    lfsListCode?: number;
    lfsListResults?: Array<{ code: number; stderr?: string; stdout?: string }>;
    lfsListStdout?: string;
    lfsResults?: Array<{ code: number; stderr?: string; stdout?: string }>;
    lfsStderr?: string;
    lfsStdout?: string;
    pushCode?: number;
    pushResults?: Array<{ code: number; stderr?: string; stdout?: string }>;
    pushStderr?: string;
    /* 推送后回读（`git ls-remote <url> <ref>`）的假回话：未指定时按第三个参数回同一条 ref。 */
    remoteCode?: number;
    remoteResults?: Array<{ code: number; stderr?: string; stdout?: string }>;
    remoteStderr?: string;
    remoteStdout?: string;
  } = {},
) {
  const pushes: Array<Array<string>> = [];
  const lfsPushes: Array<Array<string>> = [];
  /* `remote add` / `remote remove` 那一对（那次改动 的挂与拆）。 */
  const remoteConfigCalls: Array<Array<string>> = [];
  const lfsLists: Array<Array<string>> = [];
  const titleCalls: Array<Array<string>> = [];
  const calls: Array<{ bodyText: string; init: RequestInit; url: string }> = [];
  /* git 写动作的先后次序（`lfs` / `push`）：LFS 必须排在 refs 之前，否则 GitHub 的
   * pre-receive 会以 GH008（引用缺失 LFS 对象）把这一推拒掉。 */
  const writeOrder: Array<string> = [];
  const heard: Array<string> = [];
  const sleeps: Array<number> = [];
  let remoteCalls = 0;
  const remoteSeq = opts.remoteResults ? [...opts.remoteResults] : null;
  const pushSeq = opts.pushResults ? [...opts.pushResults] : null;
  const lfsSeq = opts.lfsResults ? [...opts.lfsResults] : null;
  const lfsListSeq = opts.lfsListResults ? [...opts.lfsListResults] : null;
  const runGit = (args: Array<string>) => {
    /* LFS 那一跳的目标是**具名 remote**（那次改动）：它先 `remote add` 挂上、收尾
     * `remote remove` 拆掉。这两条必须在这里分流掉 —— 否则 `remote add <名> <url>` 会
     * 落进下面的内容推送分支，`pushes` / `lfsPushes` 两个账本全被这条记错。 */
    if (args[0] === "remote") {
      remoteConfigCalls.push(args);
      return { code: 0, stdout: "", stderr: "" };
    }
    if (args[0] === "ls-remote") {
      remoteCalls += 1;
      const head = remoteSeq?.shift();
      if (head) {
        return { code: head.code, stdout: head.stdout ?? "", stderr: head.stderr ?? "" };
      }
      /* ⚠️ 必须按第三个参数回**同一条 ref**：回读问 `refs/heads/cnb-pr-2649`，
       * 假实现回 `refs/heads/main` 会让所有成功用例被判成「远端没有该 ref」。 */
      const requestedRef = String(args[2] ?? "refs/heads/main");
      return {
        code: opts.remoteCode ?? 0,
        stdout: opts.remoteStdout ?? `${remoteRefLine(requestedRef)}\n`,
        stderr: opts.remoteStderr ?? "",
      };
    }
    /* `ls-files --json` 是推送后的对象核对；`--long` 是 ref 枚举不到时的回退清单。 */
    if (args.includes("ls-files") && args.includes("--json")) {
      return {
        code: opts.lfsJsonCode ?? 0,
        stdout: opts.lfsJsonStdout ?? JSON.stringify({ files: [] }),
        stderr: "",
      };
    }
    /* 回退路径的清单读取（`lfs ls-files --long`）：0 条 ref 也要能给出 OID。 */
    if (args.includes("ls-files")) {
      lfsLists.push(args);
      const listHead = lfsListSeq?.shift();
      if (listHead) {
        return {
          code: listHead.code,
          stdout: listHead.stdout ?? "",
          stderr: listHead.stderr ?? "",
        };
      }
      return { code: opts.lfsListCode ?? 0, stdout: opts.lfsListStdout ?? "", stderr: "" };
    }
    /* LFS 那一跳（`lfs push`）参数表里也有 "push"，必须先于内容推送分流，各记各的账。 */
    if (args.includes("lfs")) {
      lfsPushes.push(args);
      writeOrder.push("lfs");
      const lfsHead = lfsSeq?.shift();
      if (lfsHead) {
        return { code: lfsHead.code, stdout: lfsHead.stdout ?? "", stderr: lfsHead.stderr ?? "" };
      }
      if ((opts.lfsCode ?? 0) !== 0) {
        return {
          code: opts.lfsCode ?? 1,
          stdout: opts.lfsStdout ?? "",
          stderr: opts.lfsStderr ?? "",
        };
      }
      return { code: 0, stdout: opts.lfsStdout ?? "LFS objects already present", stderr: "" };
    }
    /* 推送那一条现在带 `-c core.hooksPath=`（文件头第 6 条）⇒ 子命令不在第 0 位。 */
    if (args.includes("push")) {
      pushes.push(args);
      writeOrder.push("push");
      const head = pushSeq?.shift();
      if (head) {
        return { code: head.code, stdout: head.stdout ?? "", stderr: head.stderr ?? "" };
      }
      if ((opts.pushCode ?? 0) !== 0) {
        return {
          code: opts.pushCode ?? 1,
          stdout: "",
          stderr: opts.pushStderr ?? `remote: rejected (token ${TOKEN})`,
        };
      }
      return { code: 0, stdout: "", stderr: "" };
    }
    return gitOk(args);
  };
  let batchCalls = 0;
  const fetchImpl: typeof fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({
      url,
      init: init ?? {},
      bodyText: typeof init?.body === "string" ? init.body : "",
    });
    if (opts.fetchThrows === true) {
      return Promise.reject(new Error("network down"));
    }
    if (opts.batchThrowsOnce === true && url.includes("objects/batch")) {
      batchCalls += 1;
      if (batchCalls === 1) {
        return Promise.reject(new TypeError("fetch failed"));
      }
      /* 清单里的对象逐字回一条 download，让核对判 OK（对象形状与 OID 无关，只数条数）。 */
      const bodyText = typeof init?.body === "string" ? init.body : "{}";
      const asked: unknown = JSON.parse(bodyText);
      const askedObjects = isRecord(asked) ? asked["objects"] : undefined;
      const objects = isUnknownArray(askedObjects) ? askedObjects : [];
      return Promise.resolve(
        new Response(
          JSON.stringify({
            objects: objects.map((o) => ({
              actions: { download: { href: "https://lfs/ok" } },
              oid: isRecord(o) && typeof o["oid"] === "string" ? o["oid"] : "",
            })),
          }),
          { status: 200 },
        ),
      );
    }
    return Promise.resolve(
      new Response(opts.dispatchBody ?? null, {
        status: opts.dispatchStatus ?? 204,
      }),
    );
  };
  /* 落盘假件（那次改动）：一次真文件都不写，只把「留给回读格的那份派发形状」记进量具。 */
  const written: Array<string> = [];
  const io = {
    env: opts.env ?? okEnv,
    fetchImpl,
    runGit,
    /* PR 标题那一格的取数假件：记下调用面，缺省回 null（一次 cnb 子进程都不起）。 */
    cnbJson: (run: unknown, args: Array<string>) => {
      titleCalls.push(args);
      return opts.cnbJson ? opts.cnbJson(run, args) : null;
    },
    /* 退避假件：一次真墙钟都不付，只把「等了多久」记进量具。 */
    sleep: (ms: number) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    log: (line: string) => heard.push(line),
    root: "/repo",
    /* 建目录与写文件同属注入面：不注入时真 mkdirSync("/repo/.comfy-ci") 在 Linux
         runner 上会抛 EACCES 被吞，写入假件连试都没试，派发形状就读成空对象。 */
    mkdirSync: () => undefined,
    writeFileSync: (file: string, data: string) => {
      written.push(`${file}\n${data}`);
    },
  };
  return {
    io,
    pushes,
    lfsPushes,
    remoteConfigCalls,
    lfsLists,
    calls,
    heard,
    sleeps,
    written,
    writeOrder,
    titleCalls,
    remoteCalls: () => remoteCalls,
  };
}

/** 与 runMirror 那套同形的假件；这一支根本没有 fetch 面（不派发是签名级的）。 */
export function harnessMaster(
  opts: {
    env?: Record<string, string | undefined>;
    /* LFS 核对 batch 的 fetch 假件：缺省清单为空、不发请求；给一个恒抛的就能造核对失败。 */
    fetchImpl?: typeof fetch;
    /* 推送前远端更新闸（那次改动）的假事实：缺省「远端 sha 在本地、且是 HEAD 的祖先」⇒ 照推。 */
    headIsAncestor?: boolean;
    lfsCode?: number;
    lfsJsonCode?: number;
    lfsJsonStdout?: string;
    lfsStderr?: string;
    localHasRemote?: boolean;
    pushCode?: number;
    pushResults?: Array<{ code: number; stderr?: string; stdout?: string }>;
    pushStderr?: string;
    remoteCode?: number;
    remoteIsAncestor?: boolean;
    remoteResults?: Array<{ code: number; stderr?: string; stdout?: string }>;
    remoteStderr?: string;
    remoteStdout?: string;
    /* `git rev-parse --is-shallow-repository` 的回话：缺省 false（完整克隆）。 */
    shallow?: boolean;
  } = {},
) {
  const pushes: Array<Array<string>> = [];
  const lfsPushes: Array<Array<string>> = [];
  /* 写动作先后（`lfs` / `push`）：与 PR 档同一顺序 —— LFS 先行。 */
  const writeOrder: Array<string> = [];
  const heard: Array<string> = [];
  const sleeps: Array<number> = [];
  let remoteCalls = 0;
  const remoteSeq = opts.remoteResults ? [...opts.remoteResults] : null;
  const pushSeq = opts.pushResults ? [...opts.pushResults] : null;
  const runGit = (args: Array<string>) => {
    if (args[0] === "ls-remote") {
      remoteCalls += 1;
      const head = remoteSeq?.shift();
      if (head) {
        return { code: head.code, stdout: head.stdout ?? "", stderr: head.stderr ?? "" };
      }
      /* 同样按第三个参数回同一条 ref：master 这一档回读问的是 `refs/heads/master`。 */
      const requestedRef = String(args[2] ?? `refs/heads/${MASTER_REF}`);
      return {
        code: opts.remoteCode ?? 0,
        stdout: opts.remoteStdout ?? `${remoteRefLine(requestedRef)}\n`,
        stderr: opts.remoteStderr ?? "",
      };
    }
    /* 推送后 LFS 对象核对走 `ls-files --json`，别把它记成一次 LFS push。 */
    if (args.includes("ls-files") && args.includes("--json")) {
      return {
        code: opts.lfsJsonCode ?? 0,
        stdout: opts.lfsJsonStdout ?? JSON.stringify({ files: [] }),
        stderr: "",
      };
    }
    /* 与 runMirror 的 harness 同一分流：lfs push 先于内容 push 判，各记各的账。 */
    if (args.includes("lfs")) {
      lfsPushes.push(args);
      writeOrder.push("lfs");
      if ((opts.lfsCode ?? 0) !== 0) {
        return { code: opts.lfsCode ?? 1, stdout: "", stderr: opts.lfsStderr ?? "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    }
    if (args.includes("push")) {
      pushes.push(args);
      writeOrder.push("push");
      const head = pushSeq?.shift();
      if (head) {
        return { code: head.code, stdout: head.stdout ?? "", stderr: head.stderr ?? "" };
      }
      if ((opts.pushCode ?? 0) !== 0) {
        return {
          code: opts.pushCode ?? 1,
          stdout: "",
          stderr: opts.pushStderr ?? `remote: rejected (token ${TOKEN})`,
        };
      }
      return { code: 0, stdout: "", stderr: "" };
    }
    if (args[0] === "cat-file") {
      return { code: opts.localHasRemote === false ? 1 : 0, stdout: "", stderr: "" };
    }
    if (args[0] === "rev-parse" && args.includes("--is-shallow-repository")) {
      return { code: 0, stdout: `${opts.shallow === true ? "true" : "false"}\n`, stderr: "" };
    }
    /* 前闸的两次祖先查询：第一次问「远端是 HEAD 的祖先吗」，第二次问反向。 */
    if (args[0] === "merge-base") {
      const remoteIsOlder = args[3] === SHA;
      const yes = remoteIsOlder ? (opts.remoteIsAncestor ?? true) : (opts.headIsAncestor ?? false);
      return { code: yes ? 0 : 1, stdout: "", stderr: "" };
    }
    return gitOk(args);
  };
  const io = {
    env: opts.env ?? { GITHUB_MIRROR_TOKEN: TOKEN },
    ...(opts.fetchImpl === undefined ? {} : { fetchImpl: opts.fetchImpl }),
    log: (line: string) => heard.push(line),
    runGit,
    sleep: (ms: number) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
  };
  return { heard, io, pushes, lfsPushes, sleeps, writeOrder, remoteCalls: () => remoteCalls };
}
