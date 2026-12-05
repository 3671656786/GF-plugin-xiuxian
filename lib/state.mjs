/* ============================================================
 * lib/state.mjs —— 共享运行状态（集中管理，便于定位与重置）
 * 题库、出题方缓存、msg_seq 计数都在这里，避免散落各处导致状态污染。
 * ============================================================ */

export const 版本 = '1.3.4';
export const 日志前缀 = '[修仙答题]';
export const GROUP_TYPES = ['GROUP_MESSAGE_CREATE', 'GROUP_AT_MESSAGE_CREATE'];

/** 当前题库（{条目,精确,报告,题目数}），未加载为 null */
let 题库 = null;
export function 取题库() { return 题库; }
export function 设题库(v) { 题库 = v; return 题库; }

/** 出题方缓存：群ID -> 出题机器人 openid（按群隔离，杜绝跨群串） */
export const 出题方缓存 = new Map();

/**
 * 采集态：群ID -> { 群, 运行中, 待判定:{question,answer,options,题号}|null, 上次互动, 轮次 }
 * 主人【开始采集题目】后创建，【停止采集题目】或 30 秒无回复时清除。
 */
export const 采集态 = new Map();

export function 取采集态(gid) { return 采集态.get(String(gid || '')) || null; }
export function 设采集态(gid, v) {
  const k = String(gid || '');
  if (v) 采集态.set(k, v); else 采集态.delete(k);
  return v;
}

/** msg_id -> 已用的 msg_seq */
export const seqByMsg = new Map();

export function nextSeq(msgId) {
  const n = (seqByMsg.get(msgId) || 0) + 1;
  seqByMsg.set(msgId, n);
  if (seqByMsg.size > 500) seqByMsg.clear();
  return n;
}

export function 清空运行态() {
  题库 = null;
  出题方缓存.clear();
  采集态.clear();
  seqByMsg.clear();
}
