## Fixed

- lint 扫描面改为显式列出根目录配置文件，避免 shell 花括号展开差异导致本机与 CI 扫描范围不一致；同时移除 playwright 配置中的无意义 void 表达式
