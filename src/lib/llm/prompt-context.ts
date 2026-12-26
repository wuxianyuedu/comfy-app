/** 评审时的创作上下文（判断内容是否贴合项目意图）。字段都可能是空串，构建时兜底。 */
export type ContentReviewContext = {
  logline: string;
  /** 剧本节选（判一致性用）：镜头取所在场景、角色取出现场景，不再按字符硬切。 */
  scriptExcerpt: string;
  title: string;
  tone: string;
  type: string;
};
