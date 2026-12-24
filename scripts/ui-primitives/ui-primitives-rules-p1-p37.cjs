#!/usr/bin/env node
/* 规则对象按 P 编号顺序合并；对象键顺序与拆分前一致。 */
module.exports = {
  ...require("./ui-primitives-rules-p1-p27.cjs"),
  ...require("./ui-primitives-rules-p28-p37.cjs"),
};
