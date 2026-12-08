// 复制复盘后自动整理记忆的纯逻辑，便于单测与前端复用

/** 浏览器 keepalive 请求 body 的保守上限（规范限制 64KB） */
export const MEMORY_EXTRACT_KEEPALIVE_LIMIT_BYTES = 60 * 1024;

/**
 * 用 FNV-1a 生成复盘正文签名。
 * 只用于同一页面内的重复复制去重，不需要密码学强度。
 */
export function createMemoryExtractSignature(text: string): string {
  const normalized = text.trim();
  let hash = 0x811c9dc5;

  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return `${normalized.length}:${(hash >>> 0).toString(36)}`;
}

export function shouldTriggerMemoryAutoExtract(input: {
  enabled: boolean;
  extracting: boolean;
  signature: string;
  lastTriggeredSignature: string | null;
}): boolean {
  return (
    input.enabled &&
    !input.extracting &&
    input.signature !== input.lastTriggeredSignature
  );
}

/**
 * 提取前是否需要补保存。
 * 内容没改且已有保存记录时直接跳过，避免刷新 reviews.updated_at
 * 后让服务端的记忆提取去重判断失效。
 */
export function shouldSaveBeforeMemoryExtract(input: {
  dirty: boolean;
  savedAt: string | null;
}): boolean {
  return input.dirty || !input.savedAt;
}

/**
 * body 按 UTF-8 字节数计算；中文按 3 字节算，
 * 超过 60KB 时回退普通 fetch，避免 keepalive 请求被浏览器丢弃。
 */
export function shouldKeepaliveMemoryExtract(body: string): boolean {
  return (
    new TextEncoder().encode(body).byteLength <=
    MEMORY_EXTRACT_KEEPALIVE_LIMIT_BYTES
  );
}

export type MemoryExtractState = {
  lastTriggeredSignature: string | null;
};

/**
 * 后台触发一次自动提取，不阻塞复制流程。
 * 提取失败或请求被占用时清空签名，允许用户下次复制再试。
 */
export async function runAutoMemoryExtract(input: {
  signature: string;
  state: MemoryExtractState;
  extract: () => Promise<boolean>;
}): Promise<boolean> {
  input.state.lastTriggeredSignature = input.signature;

  let okay = false;

  try {
    okay = await input.extract();
  } catch {
    okay = false;
  }

  if (!okay && input.state.lastTriggeredSignature === input.signature) {
    input.state.lastTriggeredSignature = null;
  }

  return okay;
}
