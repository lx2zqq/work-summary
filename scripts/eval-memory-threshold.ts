import {
  MEMORY_CROSS_CATEGORY_MERGE_THRESHOLD,
  MEMORY_MERGE_THRESHOLD,
  memorySimilarity,
} from "@/lib/memory";
import { percentile } from "@/lib/analytics/stats";
import type { MemoryCategory } from "@/lib/types";

export type LabeledMemoryPair = {
  id: string;
  category: MemoryCategory;
  shouldMerge: boolean;
  note: string;
  existing: string;
  incoming: string;
};

/**
 * 60 对学管常见记忆样本（30 正 / 30 负，虚拟姓名），用于离线扫描 Dice 阈值。
 */
export const LABELED_MEMORY_PAIRS: LabeledMemoryPair[] = [
  // ---------- 正样本（30 对：同一件事的不同措辞或状态推进，应合并更新） ----------
  {
    id: "pos-01",
    category: "报名续费",
    shouldMerge: true,
    note: "报名与交费改写（清晰）",
    existing: "林小满已报名秋季数学班，家长准备周末交费。",
    incoming: "林小满秋季数学班已交费，确认周末开课。",
  },
  {
    id: "pos-02",
    category: "报名续费",
    shouldMerge: true,
    note: "短句报名 vs 交费（边界）",
    existing: "已报名秋季数学",
    incoming: "数学秋季班已交费",
  },
  {
    id: "pos-03",
    category: "报名续费",
    shouldMerge: true,
    note: "试听签单状态推进",
    existing: "陈一鸣数学试听课已签单，家长已交费，安排在周六上课。",
    incoming: "陈一鸣数学试听课已签单，家长已续费，后续安排周六上课。",
  },
  {
    id: "pos-04",
    category: "报名续费",
    shouldMerge: true,
    note: "寒假续费意向更新",
    existing: "周子航妈妈对寒假数学班续费有明确意向，约定月底回复。",
    incoming: "周子航寒假数学班续费已完成交费，妈妈已在微信确认。",
  },
  {
    id: "pos-05",
    category: "报名续费",
    shouldMerge: true,
    note: "定金单补齐尾款",
    existing: "李雨桐数学课程已交定金，待本周核对课时后补尾款。",
    incoming: "李雨桐数学课程定金已转正，本周已核对课时并补齐尾款。",
  },
  {
    id: "pos-06",
    category: "报名续费",
    shouldMerge: true,
    note: "英语扩科意向转已报名",
    existing: "苏晴家长考虑下月扩科报名英语阅读班，先发课表了解。",
    incoming: "苏晴已扩科报名下月英语阅读班，家长确认课表无误。",
  },
  {
    id: "pos-07",
    category: "报名续费",
    shouldMerge: true,
    note: "高难语义改写（重叠度较低）",
    existing: "许嘉禾爸爸说下学期先不续报物理了。",
    incoming: "许嘉禾物理课确认停续，家长计划自行复习。",
  },
  {
    id: "pos-08",
    category: "课时排课",
    shouldMerge: true,
    note: "临时调课改写",
    existing: "陈一鸣本周六下午的数学课临时调到周日上午。",
    incoming: "陈一鸣周六下午数学课已改到周日上午，家长已确认。",
  },
  {
    id: "pos-09",
    category: "课时排课",
    shouldMerge: true,
    note: "感冒请假补课更新",
    existing: "沈知行因感冒请假未到周四晚数学课，待定补课时间。",
    incoming: "沈知行周四晚感冒请假缺课，已确认改到周六下午补数学课。",
  },
  {
    id: "pos-10",
    category: "课时排课",
    shouldMerge: true,
    note: "固定周日上课时间微调",
    existing: "顾念安每周日上午9点的英语课固定不变，由奶奶接送。",
    incoming: "顾念安每周日上午9点半上英语课，仍由奶奶负责接送。",
  },
  {
    id: "pos-11",
    category: "课时排课",
    shouldMerge: true,
    note: "停课学员准备复课",
    existing: "江晚舟目前停课状态，待学校运动会结束后协调复课时间。",
    incoming: "江晚舟学校运动会已结束，正在协调本周恢复上课时间。",
  },
  {
    id: "pos-12",
    category: "课时排课",
    shouldMerge: true,
    note: "晚自习冲突调排课",
    existing: "陆星辰校内晚自习冲突，周三晚物理课申请调到周五晚。",
    incoming: "因校内晚自习冲突，陆星辰周三晚物理课已调整至周五晚。",
  },
  {
    id: "pos-13",
    category: "学习习惯",
    shouldMerge: true,
    note: "错题本订正习惯改写",
    existing: "林小满数学错题习惯只抄答案不写步骤，需要重点盯订正。",
    incoming: "林小满订正数学错题仍容易只写答案跳过步骤，继续督促。",
  },
  {
    id: "pos-14",
    category: "学习习惯",
    shouldMerge: true,
    note: "写作业拖拉改写",
    existing: "周子航在自习室写作业速度慢，容易走神需要定时提醒。",
    incoming: "周子航自习室写作业仍偏慢且易走神，需分段计时提醒。",
  },
  {
    id: "pos-15",
    category: "学习习惯",
    shouldMerge: true,
    note: "背单词进度改写",
    existing: "苏晴每天课前坚持背20个英语单词，默写正确率较高。",
    incoming: "苏晴课前背20个英语单词保持稳定，默写准确率持续良好。",
  },
  {
    id: "pos-16",
    category: "学习习惯",
    shouldMerge: true,
    note: "手机管理习惯改写",
    existing: "许嘉禾自习前需主动把手机放到前台收纳盒，减少分心。",
    incoming: "许嘉禾进入自习室前已配合把手机交前台收纳盒保管。",
  },
  {
    id: "pos-17",
    category: "成绩薄弱点",
    shouldMerge: true,
    note: "函数模块薄弱改写",
    existing: "陈一鸣数学二次函数综合题丢分较多，思路梳理不够清晰。",
    incoming: "陈一鸣数学二次函数综合题依然容易失分，需要加强题型梳理。",
  },
  {
    id: "pos-18",
    category: "成绩薄弱点",
    shouldMerge: true,
    note: "英语阅读细节题薄弱",
    existing: "李雨桐英语阅读理解细节题经常看错题干，定位不够准确。",
    incoming: "李雨桐英语阅读细节题仍易漏看题干要求，需练精准定位。",
  },
  {
    id: "pos-19",
    category: "成绩薄弱点",
    shouldMerge: true,
    note: "高难语义改写（近义词替换）",
    existing: "沈知行物理电学计算老是忘换算单位。",
    incoming: "沈知行做电路题经常因为单位不统一而丢分。",
  },
  {
    id: "pos-20",
    category: "家长沟通",
    shouldMerge: true,
    note: "家长沟通渠道偏好改写",
    existing: "林小满妈妈偏好每周五微信同步作业完成情况，白天不方便接电话。",
    incoming: "林小满妈妈希望每周五用微信发作业情况，平时工作忙少打电话。",
  },
  {
    id: "pos-21",
    category: "家长沟通",
    shouldMerge: true,
    note: "家长会邀约推进",
    existing: "顾念安爸爸已收到周末家长会邀请，暂未确认具体到场时间。",
    incoming: "顾念安爸爸已确认本周六下午准时来校区参加家长会。",
  },
  {
    id: "pos-22",
    category: "性格情绪",
    shouldMerge: true,
    note: "考前焦虑状态改写",
    existing: "江晚舟临近阶段考试容易紧张焦虑，晚上睡不好影响状态。",
    incoming: "江晚舟阶段考前仍有焦虑紧张情绪，已建议放慢刷题节奏。",
  },
  {
    id: "pos-23",
    category: "校区规则",
    shouldMerge: true,
    note: "通用规则措辞更新",
    existing: "所有临时调课必须先经学管登记，再同步家长和任课老师。",
    incoming: "校区规定调课须先由学管登记留痕，确认后再通知家长与老师。",
  },
  {
    id: "pos-24",
    category: "阶段安排",
    shouldMerge: true,
    note: "通用阶段安排推进",
    existing: "本月底前完成在读学员期中复习资料按科目分层打印发放。",
    incoming: "在读学员期中复习分层资料已整理完毕，月底前发放到位。",
  },
  {
    id: "pos-25",
    category: "课时排课",
    shouldMerge: true,
    note: "请假后补课时间确认",
    existing: "周子航周三晚英语课因发烧请假，待周末安排补课。",
    incoming: "周子航周三晚英语课发烧请假，已确认周六上午补课。",
  },
  {
    id: "pos-26",
    category: "报名续费",
    shouldMerge: true,
    note: "试听意向转正式报名",
    existing: "陆星辰化学试听课反馈不错，家长计划本周办理报名。",
    incoming: "陆星辰化学试听课后已办理报名交费，下周起正式上课。",
  },
  {
    id: "pos-27",
    category: "学习习惯",
    shouldMerge: true,
    note: "审题习惯状态更新",
    existing: "江晚舟做数学应用题容易漏看题干里的单位和限定条件。",
    incoming: "江晚舟数学应用题审题时仍常忽略限定条件，已提醒圈画。",
  },
  {
    id: "pos-28",
    category: "成绩薄弱点",
    shouldMerge: true,
    note: "英语写作薄弱点改写",
    existing: "许嘉禾英语作文语法错误较多，句型偏单一需要积累模板。",
    incoming: "许嘉禾英语写作语法错漏仍然偏多，建议背诵高分句型模板。",
  },
  {
    id: "pos-29",
    category: "家长沟通",
    shouldMerge: true,
    note: "面聊约访时间确认",
    existing: "李雨桐爸爸约周四傍晚来校区面聊期中成绩和提分计划。",
    incoming: "李雨桐爸爸已确认周四傍晚到校区面聊期中成绩及后续计划。",
  },
  {
    id: "pos-30",
    category: "性格情绪",
    shouldMerge: true,
    note: "课堂自信心状态更新",
    existing: "苏晴在小组讨论时比较腼腆，回答问题声音小怕说错。",
    incoming: "苏晴在课堂小组讨论时仍略显腼腆，鼓励后已愿意主动举手发言。",
  },

  // ---------- 负样本（30 对：同学生同分类下的不同事件，不应合并） ----------
  {
    id: "neg-01",
    category: "课时排课",
    shouldMerge: false,
    note: "同学生不同周次请假 vs 补课",
    existing: "林小满周四晚数学课请假，已同步家长。",
    incoming: "林小满下周二晚数学课安排补课，已同步家长。",
  },
  {
    id: "neg-02",
    category: "课时排课",
    shouldMerge: false,
    note: "同学生不同学科排课",
    existing: "陈一鸣周六上午固定上数学强化班。",
    incoming: "陈一鸣周日下午新排了物理实验小班课。",
  },
  {
    id: "neg-03",
    category: "课时排课",
    shouldMerge: false,
    note: "共享句式难负例（不同日期和科目）",
    existing: "周子航周五晚数学课临时请假，已跟家长确认。",
    incoming: "周子航周日上午物理课申请加课，已跟家长确认。",
  },
  {
    id: "neg-04",
    category: "课时排课",
    shouldMerge: false,
    note: "接送人变化 vs 寒假停课",
    existing: "顾念安每周五放学由外婆送到校区上英语课。",
    incoming: "顾念安寒假回老家两周，期间暂停线下自习。",
  },
  {
    id: "neg-05",
    category: "报名续费",
    shouldMerge: false,
    note: "不同学科的续费与退费",
    existing: "林小满已续费秋季数学一对一课程。",
    incoming: "林小满确认下月不再续报英语写作班。",
  },
  {
    id: "neg-06",
    category: "报名续费",
    shouldMerge: false,
    note: "本人续费 vs 转介绍新线索",
    existing: "苏晴已完成春季英语小班课续费交费。",
    incoming: "苏晴妈妈转介绍了一位小学同学约周六试听。",
  },
  {
    id: "neg-07",
    category: "报名续费",
    shouldMerge: false,
    note: "共享句式难负例（不同课程）",
    existing: "李雨桐数学寒假班已交定金，待下周补尾款。",
    incoming: "李雨桐英语阅读班已交全款，待开课建群。",
  },
  {
    id: "neg-08",
    category: "报名续费",
    shouldMerge: false,
    note: "试听预约 vs 历史课时核对",
    existing: "沈知行下周三预约了化学试听课。",
    incoming: "沈知行春季数学课时还剩 8 节，下月需提醒续费。",
  },
  {
    id: "neg-09",
    category: "学习习惯",
    shouldMerge: false,
    note: "作业态度 vs 课堂笔记习惯",
    existing: "陆星辰校内数学作业经常抄题粗心漏条件。",
    incoming: "陆星辰课堂笔记非常工整，擅长用思维导图梳理。",
  },
  {
    id: "neg-10",
    category: "学习习惯",
    shouldMerge: false,
    note: "背诵时间偏好 vs 错题整理习惯",
    existing: "李雨桐习惯早上到校先背诵语文古诗词。",
    incoming: "李雨桐习惯每周日晚统一整理本周数学错题本。",
  },
  {
    id: "neg-11",
    category: "学习习惯",
    shouldMerge: false,
    note: "共享句式难负例（不同习惯行为）",
    existing: "许嘉禾自习室写数学作业效率高，很少走神。",
    incoming: "许嘉禾自习室背英语单词容易犯困，需要抽查。",
  },
  {
    id: "neg-12",
    category: "学习习惯",
    shouldMerge: false,
    note: "审题毛躁 vs 课后提问积极",
    existing: "江晚舟做选择题审题偏快，容易跳过否定词。",
    incoming: "江晚舟下课后主动找老师追问不懂的压轴题。",
  },
  {
    id: "neg-13",
    category: "成绩薄弱点",
    shouldMerge: false,
    note: "同学生不同学科薄弱点（难负例）",
    existing: "陈一鸣数学几何证明题辅助线思路薄弱。",
    incoming: "陈一鸣英语完形填空词汇辨析薄弱。",
  },
  {
    id: "neg-14",
    category: "成绩薄弱点",
    shouldMerge: false,
    note: "同学生数学不同模块",
    existing: "周子航数学立体几何空间想象力较弱，三视图容易画错。",
    incoming: "周子航数学概率统计公式记忆不清，计算常出错。",
  },
  {
    id: "neg-15",
    category: "成绩薄弱点",
    shouldMerge: false,
    note: "文科作文 vs 理科实验题",
    existing: "苏晴语文议论文论据单薄，结尾收束不够有力。",
    incoming: "苏晴化学实验装置气密性检查步骤常漏写。",
  },
  {
    id: "neg-16",
    category: "成绩薄弱点",
    shouldMerge: false,
    note: "听力丢分 vs 口语不自信",
    existing: "顾念安英语听力数字和人名题丢分明显。",
    incoming: "顾念安英语阅读长难句分析较慢，考试常做不完。",
  },
  {
    id: "neg-17",
    category: "家长沟通",
    shouldMerge: false,
    note: "沟通渠道偏好 vs 对老师风格的顾虑",
    existing: "林小满妈妈偏好工作日晚上8点后微信接收反馈。",
    incoming: "林小满妈妈希望换一位节奏稍慢一点的数学老师。",
  },
  {
    id: "neg-18",
    category: "家长沟通",
    shouldMerge: false,
    note: "价格顾虑 vs 目标学校规划",
    existing: "许嘉禾爸爸对一对一课时单价比较敏感，关注套餐优惠。",
    incoming: "许嘉禾爸爸目标是明年冲刺市重点高中实验班。",
  },
  {
    id: "neg-19",
    category: "家长沟通",
    shouldMerge: false,
    note: "共享句式难负例（爸爸 vs 妈妈不同诉求）",
    existing: "沈知行爸爸微信反馈希望多布置基础巩固题。",
    incoming: "沈知行妈妈电话反馈希望减少晚间作业总量。",
  },
  {
    id: "neg-20",
    category: "家长沟通",
    shouldMerge: false,
    note: "好评证据 vs 退费询问",
    existing: "陆星辰妈妈在群里表扬最近数学进步明显。",
    incoming: "陆星辰妈妈私聊询问寒假短期班的请假补课规则。",
  },
  {
    id: "neg-21",
    category: "性格情绪",
    shouldMerge: false,
    note: "课堂性格 vs 同伴相处",
    existing: "顾念安课堂上比较内向，很少主动举手发言。",
    incoming: "顾念安考试失利后恢复较快，能接受老师鼓励。",
  },
  {
    id: "neg-22",
    category: "性格情绪",
    shouldMerge: false,
    note: "情绪波动原因不同",
    existing: "江晚舟最近因为和同桌发生矛盾情绪低落。",
    incoming: "江晚舟面对陌生难题容易急躁放弃，需拆小步骤。",
  },
  {
    id: "neg-23",
    category: "校区规则",
    shouldMerge: false,
    note: "调课流程 vs 退费审批流程",
    existing: "课程调整必须提前一天由学管登记并同步三方。",
    incoming: "家长提交退费申请后需校区主管复核并在3日内反馈。",
  },
  {
    id: "neg-24",
    category: "阶段安排",
    shouldMerge: false,
    note: "教研会议 vs 家长开放日",
    existing: "本周三下午组织学管部教研，复盘期中跟进话术。",
    incoming: "下周六上午举办校区家长开放日，需提前布置教室。",
  },
  {
    id: "neg-25",
    category: "课时排课",
    shouldMerge: false,
    note: "共享句式难负例（不同周次和学科调课）",
    existing: "陈一鸣本周三晚数学课临时调到周五，家长已确认。",
    incoming: "陈一鸣下周四下午英语课改到周六，家长已确认。",
  },
  {
    id: "neg-26",
    category: "报名续费",
    shouldMerge: false,
    note: "共享句式难负例（不同学期和学科一对一）",
    existing: "陆星辰秋季物理一对一课程已交定金，约定周六补尾款。",
    incoming: "陆星辰寒假化学一对一课程已签单，周日发放课表。",
  },
  {
    id: "neg-27",
    category: "家长沟通",
    shouldMerge: false,
    note: "共享句式难负例（不同时间与事项反馈）",
    existing: "林小满妈妈每周五微信反馈校内数学作业进度。",
    incoming: "林小满妈妈每周日微信沟通寒假英语阅读计划。",
  },
  {
    id: "neg-28",
    category: "学习习惯",
    shouldMerge: false,
    note: "共享句式难负例（不同学科自习表现）",
    existing: "顾念安在自习室写数学作业容易走神，需要定时提醒。",
    incoming: "顾念安在自习室背英语课文容易犯困，需要抽查进度。",
  },
  {
    id: "neg-29",
    category: "成绩薄弱点",
    shouldMerge: false,
    note: "共享句式难负例（物理不同模块薄弱点）",
    existing: "沈知行物理力学受力分析题容易漏画摩擦力丢分。",
    incoming: "沈知行物理电学电路故障题容易判错短路点丢分。",
  },
  {
    id: "neg-30",
    category: "家长沟通",
    shouldMerge: false,
    note: "共享句式难负例（不同学科班型咨询）",
    existing: "苏晴妈妈微信咨询春季数学小班课的排课时间和费用。",
    incoming: "苏晴妈妈微信咨询寒假英语写作班的试听时间和名额。",
  },
];

type ThresholdMetrics = {
  threshold: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number;
  recall: number;
  f1: number;
};

type ScoredPair = {
  pair: LabeledMemoryPair;
  score: number;
};

function evaluateThreshold(
  scored: ScoredPair[],
  threshold: number,
): ThresholdMetrics {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;

  for (const { pair, score } of scored) {
    const predictedMerge = score >= threshold;
    if (pair.shouldMerge && predictedMerge) tp += 1;
    else if (!pair.shouldMerge && predictedMerge) fp += 1;
    else if (pair.shouldMerge && !predictedMerge) fn += 1;
    else tn += 1;
  }

  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 =
    precision + recall === 0
      ? 0
      : (2 * precision * recall) / (precision + recall);

  return { threshold, tp, fp, fn, tn, precision, recall, f1 };
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function avg(values: number[]): number {
  return values.length === 0
    ? 0
    : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function main() {
  const scored: ScoredPair[] = LABELED_MEMORY_PAIRS.map((pair) => ({
    pair,
    score: memorySimilarity(pair.existing, pair.incoming),
  }));

  const posScores = scored
    .filter((item) => item.pair.shouldMerge)
    .map((item) => item.score)
    .sort((a, b) => a - b);
  const negScores = scored
    .filter((item) => !item.pair.shouldMerge)
    .map((item) => item.score)
    .sort((a, b) => a - b);

  const rows: ThresholdMetrics[] = [];
  for (let t = 30; t <= 60; t += 2) {
    rows.push(evaluateThreshold(scored, Number((t / 100).toFixed(2))));
  }

  const currentRow = evaluateThreshold(scored, MEMORY_MERGE_THRESHOLD);
  const bestF1Row = [...rows].sort(
    (a, b) => b.f1 - a.f1 || a.fp - b.fp || b.threshold - a.threshold,
  )[0];
  const zeroFpRow = rows.find((row) => row.fp === 0) ?? null;

  const lines: string[] = [
    "# 记忆去重 Dice 相似度阈值标定报告",
    "",
    `- 样本总数：${scored.length} 对（正样本 ${posScores.length} 对，负样本 ${negScores.length} 对）`,
    `- 复用实现：\`@/lib/memory\` 的 \`memorySimilarity\`（字符二元组 Dice 系数）`,
    `- 当前生产阈值：同分类 \`MEMORY_MERGE_THRESHOLD = ${MEMORY_MERGE_THRESHOLD.toFixed(2)}\`；跨分类 \`MEMORY_CROSS_CATEGORY_MERGE_THRESHOLD = ${MEMORY_CROSS_CATEGORY_MERGE_THRESHOLD.toFixed(2)}\``,
    `- 正样本得分分布：min ${posScores[0].toFixed(3)} / P25 ${(percentile(posScores, 0.25) ?? 0).toFixed(3)} / P50 ${(percentile(posScores, 0.5) ?? 0).toFixed(3)} / 均值 ${avg(posScores).toFixed(3)} / max ${posScores[posScores.length - 1].toFixed(3)}`,
    `- 负样本得分分布：min ${negScores[0].toFixed(3)} / P50 ${(percentile(negScores, 0.5) ?? 0).toFixed(3)} / P90 ${(percentile(negScores, 0.9) ?? 0).toFixed(3)} / 均值 ${avg(negScores).toFixed(3)} / max ${negScores[negScores.length - 1].toFixed(3)}`,
    "",
    "## 阈值扫描表（0.30 – 0.60，步长 0.02）",
    "",
    "| 阈值 | TP | FP（误合并） | FN（漏合并） | Precision | Recall | F1 |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const row of rows) {
    const isCurrent = Math.abs(row.threshold - MEMORY_MERGE_THRESHOLD) < 1e-6;
    const isBest = Math.abs(row.threshold - bestF1Row.threshold) < 1e-6;
    const label = isCurrent
      ? `**${row.threshold.toFixed(2)}（当前）**`
      : isBest
        ? `${row.threshold.toFixed(2)}（最佳F1）`
        : row.threshold.toFixed(2);
    const wrap = (value: string) => (isCurrent ? `**${value}**` : value);
    lines.push(
      `| ${label} | ${wrap(String(row.tp))} | ${wrap(String(row.fp))} | ${wrap(String(row.fn))} | ${wrap(pct(row.precision))} | ${wrap(pct(row.recall))} | ${wrap(pct(row.f1))} |`,
    );
  }

  lines.push(
    "",
    "## 关键结论",
    "",
    `- 当前阈值 \`${MEMORY_MERGE_THRESHOLD.toFixed(2)}\`：TP=${currentRow.tp}，FP=${currentRow.fp}，FN=${currentRow.fn}，Precision=${pct(currentRow.precision)}，Recall=${pct(currentRow.recall)}，F1=${pct(currentRow.f1)}`,
    `- 最佳 F1 阈值：\`${bestF1Row.threshold.toFixed(2)}\`（F1=${pct(bestF1Row.f1)}，Precision=${pct(bestF1Row.precision)}，Recall=${pct(bestF1Row.recall)}，FP=${bestF1Row.fp}，FN=${bestF1Row.fn}）`,
    `- 零误合并（FP=0）最低阈值：${zeroFpRow ? `\`${zeroFpRow.threshold.toFixed(2)}\`（Recall=${pct(zeroFpRow.recall)}，F1=${pct(zeroFpRow.f1)}）` : "扫描区间内未达到 FP=0"}`,
  );

  const fpAtCurrent = scored.filter(
    (item) =>
      !item.pair.shouldMerge && item.score >= MEMORY_MERGE_THRESHOLD,
  );
  const fnAtCurrent = scored.filter(
    (item) =>
      item.pair.shouldMerge && item.score < MEMORY_MERGE_THRESHOLD,
  );

  lines.push("", `## 阈值 ${MEMORY_MERGE_THRESHOLD.toFixed(2)} 处的误判明细`, "");
  lines.push(`### FP（误合并，共 ${fpAtCurrent.length} 对）`);
  if (fpAtCurrent.length === 0) {
    lines.push("- 无误合并样本");
  } else {
    for (const { pair, score } of fpAtCurrent.sort((a, b) => b.score - a.score)) {
      lines.push(
        `- \`${pair.id}\` [${pair.category}] score=${score.toFixed(3)}（${pair.note}）：「${pair.existing}」vs「${pair.incoming}」`,
      );
    }
  }

  lines.push("", `### FN（漏合并，共 ${fnAtCurrent.length} 对）`);
  if (fnAtCurrent.length === 0) {
    lines.push("- 无漏合并样本");
  } else {
    for (const { pair, score } of fnAtCurrent.sort((a, b) => b.score - a.score)) {
      lines.push(
        `- \`${pair.id}\` [${pair.category}] score=${score.toFixed(3)}（${pair.note}）：「${pair.existing}」vs「${pair.incoming}」`,
      );
    }
  }

  console.log(lines.join("\n"));
}

main();
