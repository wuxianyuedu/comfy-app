## Fixed

P65（异步忙碌位复位）的 useBusyAction 豁免原先只认一种固定引号 / 路径写法：文件已走出口仍会被计命中。豁免改为识别真实 import（单 / 双引号、多行、相对路径）或直接调用 useBusyAction(...)，并补单引号与多行 import 回归用例（#5886）。
