/* ============================================================
 * lib/session.mjs —— 多用户会话隔离与去重
 * ------------------------------------------------------------
 * key = 群ID + 被@用户openid
 * 每个会话独立记录题号、已答题干指纹、发送时间戳。
 * msg_id 去重防止官方重复推送导致同一道题答两次。
 * ============================================================ */

const 会话上限 = 200;
const 去重上限 = 500;
const 去重TTL = 5 * 60 * 1000; // 5 分钟

/** 会话表：key -> { 群, 目标用户, 题号, 指纹, 更新于 } */
const 会话 = new Map();
/** msg_id -> 时间戳 */
const 去重表 = new Map();

function keyOf(群, 目标用户) {
  return `${群 || '私'}::${目标用户 || '?'}`;
}

/** 判断 msg_id 是否重复（=true 表示已处理过，应跳过） */
export function 是重复消息(msgId) {
  if (!msgId) return false;
  const now = Date.now();
  for (const [k, t] of 去重表) {
    if (now - t > 去重TTL) 去重表.delete(k);
  }
  if (去重表.has(msgId)) return true;
  去重表.set(msgId, now);
  if (去重表.size > 去重上限) {
    const oldest = [...去重表.entries()].sort((a, b) => a[1] - b[1])[0];
    if (oldest) 去重表.delete(oldest[0]);
  }
  return false;
}

/**
 * 判断这道题是否已在当前会话答过（防止重复出题/重投）。
 * 用「题号 + 题干指纹」双条件：题号相同且题干相同才算重复。
 * @returns {boolean} true=已答过，应跳过
 */
export function 已答过(群, 目标用户, 题号, 指纹) {
  const key = keyOf(群, 目标用户);
  const s = 会话.get(key);
  if (!s) return false;
  return s.题号 === 题号 && s.指纹 === 指纹;
}

/** 记录一次作答 */
export function 记作答(群, 目标用户, 题号, 指纹) {
  const key = keyOf(群, 目标用户);
  会话.set(key, { 群, 目标用户, 题号, 指纹, 更新于: Date.now() });
  // 淘汰最旧的会话
  if (会话.size > 会话上限) {
    let oldestKey = '', oldestAt = Infinity;
    for (const [k, v] of 会话) {
      if (v.更新于 < oldestAt) { oldestAt = v.更新于; oldestKey = k; }
    }
    if (oldestKey) 会话.delete(oldestKey);
  }
}

/** 会话快照（供控制台展示） */
export function 快照() {
  const out = [];
  for (const [k, v] of 会话) {
    out.push({ key: k, 群: v.群, 目标用户: v.目标用户, 题号: v.题号, 更新于: v.更新于 });
  }
  return out.sort((a, b) => b.更新于 - a.更新于);
}

export function 清空() {
  会话.clear();
  去重表.clear();
}

/** 简单字符串指纹（避免存整段题干） */
export function 指纹(text) {
  const s = String(text ?? '');
  let h = 0;
  for (let i = 0; i < s.length; i += 1) {
    h = (h * 31 + s.charCodeAt(i)) | 0;
  }
  return String(h);
}
