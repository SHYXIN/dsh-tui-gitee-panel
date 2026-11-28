/**
 * 语义色板 —— 面板里所有颜色的唯一真相源。
 *
 * 只使用主题既有 token 名（accent / green / red / yellow / cyan / magenta），
 * 不发明新颜色；undefined 表示走 dimColor 的默认灰。
 *
 * 语义一一对应（一词一色，余光才可信）：
 *  - state   ：green=通过/批准，red=失败/变更请求，yellow=进行中/冲突/加载
 *  - signal  ：cyan 只表示「上次看之后变了」（• 标记与 (+n) 计数）
 *  - select  ：accent 只表示「品牌 / 当前选中 / 激活的过滤词」
 *  - 段标题  ：bold 白（不加色），层级靠字重与 ▼/▶ 字形
 *  - 桶字母  ：a/@/m/r 自解释，走 dimColor，不占颜色预算
 */

export const SEM = {
  brand: 'accent',
  selected: 'accent',
  filter: 'accent',
  isNew: 'cyan',
  checkPass: 'green',
  checkFail: 'red',
  checkPending: 'yellow',
  reviewChanges: 'red',
  reviewApproved: 'green',
  conflict: 'yellow',
  loading: 'yellow',
  error: 'red',
} as const;
