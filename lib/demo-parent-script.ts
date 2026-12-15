import type { ParentScriptScenario, ParentScriptTone } from "./types";

export type DemoParentScriptInput = {
  studentName: string;
  grade?: string | null;
  subjects?: string | null;
  scenario: ParentScriptScenario;
  tone: ParentScriptTone;
  extraNote?: string;
};

export type DemoParentScriptVariant = 0 | 1;

function clean(value: string | null | undefined): string {
  return (value ?? "").trim();
}

function cleanNote(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/[。！？!?；;]+$/u, "");
}

/** 演示模式不调用模型，按学生、科目、场景、语气和补充要点拼出自然话术 */
export function buildDemoParentScript(
  input: DemoParentScriptInput,
  variant: DemoParentScriptVariant = 0,
): string {
  const name = clean(input.studentName) || "孩子";
  const subject =
    clean(input.subjects).replace(/[;；、,，]+/g, "、") || "学习";
  const note = cleanNote(input.extraNote);
  const extraWarm = note ? `另外和您同步一下，${note}。` : "";
  const extraLead = note ? `也跟您同步一下，${note}。` : "";
  const extraAfter = note ? `另外，${note}。` : "";
  const extraPlain = note ? `${note}。` : "";

  if (input.tone === "concise") {
    if (input.scenario === "renewal") {
      return variant === 0
        ? `家长您好，${name}最近在${subject}的学习状态比较稳定，接下来阶段会重点巩固基础。${extraPlain}后续的课时安排我们可以抽空聊一下，结合孩子进度看看怎么衔接更合适。`
        : `家长您好，同步下${name}近期的学习情况：${subject}整体在稳步推进。${extraAfter}关于下一阶段的安排，您有空时我们简单沟通一下，看看怎么规划更合适。`;
    }

    if (input.scenario === "referral") {
      return variant === 0
        ? `家长您好，${name}最近在${subject}的学习状态不错。${extraPlain}如果身边有需要的同学或朋友，欢迎推荐给我们。`
        : `家长您好，和您同步下${name}近期在${subject}上的进步，整体状态比较稳定。${extraAfter}身边有需要的话也欢迎随时推荐。`;
    }

    return variant === 0
      ? `家长您好，${name}最近在${subject}的学习状态不错，上课专注，作业和错题跟进比较及时。${extraPlain}后续有情况再和您同步。`
      : `家长您好，和您同步下${name}最近的情况：${subject}课堂表现稳定，作业完成和订正都在正常推进。${extraAfter}我们会继续跟进。`;
  }

  if (input.scenario === "renewal") {
    return variant === 0
      ? `${name}家长您好，最近${name}在${subject}的学习节奏比较稳，课堂状态和作业完成情况都在慢慢变好。考虑到下一阶段的内容会更综合，我们也在帮孩子梳理接下来的提升重点。${extraWarm}关于后续的课时规划，您方便的时候我们可以聊一聊，结合孩子的进度一起看看怎么安排更合适。`
      : `家长您好，这段时间${name}在${subject}方面整体状态挺稳定的，基础也在一点点夯实。${extraLead}接下来这一阶段对孩子来说比较关键，我们也在提前帮孩子做规划。想和您约个方便的时间，简单聊聊后面的学习安排和续费计划，看看怎么衔接更适合孩子。`;
  }

  if (input.scenario === "referral") {
    return variant === 0
      ? `${name}家长您好，最近${name}在${subject}的学习状态挺不错的，课堂和作业都比较进入状态，我们看着也很开心。${extraWarm}如果身边有朋友家孩子也有${subject}学习方面的需要，欢迎随时推荐给我们，我们会像关注${name}一样认真跟进。`
      : `家长您好，这段时间${name}在${subject}上的表现让我们挺欣慰的，学习习惯和状态都在慢慢变好。${extraLead}要是您身边有同样需要${subject}帮助的同学或朋友，欢迎介绍过来，我们会用心把每个孩子跟进好。`;
  }

  return variant === 0
    ? `${name}家长您好，想和您反馈一下${name}最近在${subject}的学习情况。这段时间孩子上课比较专注，作业和错题订正也在按节奏跟进，整体状态是稳步向好的。${extraWarm}后面我们会继续关注孩子的薄弱环节，有变化及时和您沟通。`
    : `家长您好，跟您说说${name}最近在${subject}的学习状态。孩子课堂参与和课后作业都比较认真，遇到问题也愿意主动沟通，整体在慢慢进入节奏。${extraLead}接下来我们会继续帮孩子把基础打牢，也会多留意课堂上的细节。`;
}
