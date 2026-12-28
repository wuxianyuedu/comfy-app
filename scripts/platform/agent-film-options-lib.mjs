// ── agent-film 的成片选项纯逻辑（风格 / 视觉圣经 / 画幅 / 帧率 / 剧本文件）──
// 从 agent-film-lib.mjs 拆出：解析入参旗标、校验 500 字目标上限、拼 run.start 请求体字段。
// 纯函数零进程副作用（文件读取在主文件 main 侧完成，结果落回 opts 同名字段）。

/** 解析一个成片选项旗标（命中返回 true，未命中返回 false 交给后面的解析器）。
 *  @param {Record<string, unknown>} opts
 *  @param {string} arg
 *  @param {() => string} next
 *  @returns {boolean} */
export function parseRunOptionArg(opts, arg, next) {
  switch (arg) {
    case "--visual-bible-file": {
      opts.visualBibleFile = next();
      return true;
    }
    case "--negative-extra": {
      opts.negativeExtra = next();
      return true;
    }
    case "--style": {
      opts.styleSlug = next();
      return true;
    }
    case "--skill": {
      opts.skillSlug = next();
      return true;
    }
    case "--size": {
      opts.sizeRatio = next();
      return true;
    }
    case "--clarity": {
      opts.clarity = next();
      return true;
    }
    case "--fps": {
      opts.fps = Number(next());
      return true;
    }
    case "--script-file": {
      opts.scriptFile = next();
      return true;
    }
    case "--delete-project": {
      opts.deleteProject = next();
      return true;
    }
    default: {
      return false;
    }
  }
}

/** 成片选项的入参校验（返回错误列表；空 = 通过）。
 *  @param {{ idea?:string; newProject?:string; deleteProject?:string; project?:string; fps?:number; visualBible?:string; negativeExtra?:string }} opts
 *  @returns {string[]} */
export function validateRunOptions(opts) {
  const errors = [];
  if (opts.deleteProject && opts.project) {
    errors.push("--delete-project 直接给项目 id，不要再给 --project");
  }
  const goalText = opts.idea || opts.newProject || "";
  if (goalText.length > 500) {
    errors.push(
      `--idea 超过服务端 500 字符上限（当前 ${goalText.length} 字符）；请缩短，或把长内容写进 --script-file / --visual-bible-file`,
    );
  }
  if (opts.fps !== undefined && (!Number.isInteger(opts.fps) || opts.fps <= 0)) {
    errors.push("--fps 需要正整数（如 24）");
  }
  if (typeof opts.visualBible === "string" && opts.visualBible.length > 8000) {
    errors.push(`视觉圣经超过服务端 8000 字符上限（当前 ${opts.visualBible.length} 字符）`);
  }
  if (typeof opts.negativeExtra === "string" && opts.negativeExtra.length > 4000) {
    errors.push(
      `--negative-extra 超过服务端 4000 字符上限（当前 ${opts.negativeExtra.length} 字符）`,
    );
  }
  return errors;
}

/** run.start 请求体里的成片选项字段（未给的键不出现，保持旧请求体形状不变）。
 *  @param {{ visualBible?:string; negativeExtra?:string; styleSlug?:string; skillSlug?:string; sizeRatio?:string; clarity?:string; fps?:number; scriptMarkdown?:string }} opts
 *  @returns {Record<string, unknown>} */
export function runOptionStartFields(opts) {
  /** @type {Record<string, unknown>} */
  const fields = {};
  if (opts.visualBible) {
    fields.visualBible = opts.visualBible;
  }
  if (opts.negativeExtra) {
    fields.negativeExtra = opts.negativeExtra;
  }
  if (opts.styleSlug) {
    fields.styleSlug = opts.styleSlug;
  }
  if (opts.skillSlug) {
    fields.skillSlug = opts.skillSlug;
  }
  if (opts.sizeRatio || opts.clarity) {
    fields.size = {
      ...(opts.sizeRatio ? { ratio: opts.sizeRatio } : {}),
      ...(opts.clarity ? { clarity: opts.clarity } : {}),
    };
  }
  if (typeof opts.fps === "number" && Number.isFinite(opts.fps) && opts.fps > 0) {
    fields.fps = opts.fps;
  }
  if (opts.scriptMarkdown) {
    fields.scriptMarkdown = opts.scriptMarkdown;
  }
  return fields;
}
