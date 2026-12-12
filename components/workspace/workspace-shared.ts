import type { QAPair, ReviewDraft, ReviewStyle } from "@/lib/types";

export type LoadingKind = "questions" | "final" | "date" | null;

/** 复盘首页跨路由保留的展开状态，live 与 demo 使用各自的 pageKey */
export type WorkspacePageState = {
  archiveBannerExpanded: boolean;
  followUpCollapsed: boolean;
  followUpExpanded: boolean;
};

export type SavePayload = {
  date: string;
  rawInput: string;
  draft: ReviewDraft;
  style: ReviewStyle;
  conversation: QAPair[];
  round: number;
};

export type GenerateConfig = {
  style: ReviewStyle;
  answers: QAPair[];
  round: number;
  conversationAfter: QAPair[];
  rawInput?: string;
  restyle?: boolean;
};

export type CallConfig = {
  mode: "questions" | "final" | "restyle";
  style: ReviewStyle;
  answers: QAPair[];
  round: number;
  conversationAfter: QAPair[];
  rawInput?: string;
};

export const QUESTION_LOADING_MESSAGES = [
  "正在检查有没有漏掉的信息…",
  "正在核对五个核心栏目…",
  "正在整理需要确认的问题…",
];
