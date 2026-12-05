/* ============================================================
 * lib/extract.mjs —— 从出题机器人的消息里提取题干
 * ------------------------------------------------------------
 * 依据真实日志（2026-12-04）确认的消息格式：
 *   <@目标用户>
 *   ***
 *   >第1题
 *   >游戏开始啦，请听题！
 *   我国古代著名数学家祖冲之生活在哪个朝代？
 *   请从下面选择出正确答案。
 *   1、三国
 *   ...
 *   >每题限时15秒，超时自动答错
 *   >响应用时:535毫秒
 *
 * 判题结果消息（含「答对了/答错了」）会带上一题的答案，且【与新题在同一条里】。
 * 所以不能整条跳过，而要定位「>第N题」标记，只解析标记之后的部分。
 * 只有「答题挑战完成」（无第N题）才整条跳过。
 * ============================================================ */

/** 结算消息（无后续题目）整条跳过 */
const 结算标记 = /答题挑战完成/;

/**
 * 剥掉官方 content 里的 @ 标记（只用于题干提取，不动原文其他部分）
 */
function 剥艾特(s) {
  return String(s || '')
    .replace(/<qqbot-at-user[^>]*>/gi, '')
    .replace(/<qqbot-at-everyone[^>]*>/gi, '')
    .replace(/<@!?[A-Za-z0-9_-]+>/g, '');
}

/**
 * 从消息里提取题号与题干。
 * @returns {{题号:number, 题干:string}|null}
 */
export function 提取题目(content) {
  const 原文 = String(content ?? '');
  if (!原文) return null;
  // 纯结算消息（答题挑战完成，无后续题目）整条跳过
  if (结算标记.test(原文) && !/第\s*\d{1,2}\s*题/.test(原文)) return null;

  const 行表 = 原文.split(/\r?\n/).map((x) => 剥艾特(x));

  // 关键：判题结果与新题在同一条消息里。定位「>第N题」行，只解析它之后的内容，
  // 这样「答对了/答错了/正确答案是：N」这些上一题的判题文本绝不会被当成题干。
  let 起点 = -1;
  let 题号 = 0;
  for (let i = 0; i < 行表.length; i += 1) {
    const m = 行表[i].replace(/^\s*>\s*/, '').match(/^第\s*(\d{1,2})\s*题\s*$/);
    if (m) { 起点 = i + 1; 题号 = Number(m[1]); break; }
  }
  // 兜底：没有独立成行的「第N题」，宽松匹配任意位置的题号
  if (起点 < 0) {
    for (let i = 0; i < 行表.length; i += 1) {
      const m = 行表[i].match(/第\s*(\d{1,2})\s*题/);
      if (m) { 起点 = i + 1; 题号 = Number(m[1]); break; }
    }
  }
  if (起点 < 0) return null;

  const 段 = 行表.slice(起点);

  // 题干：取「请听题 / 游戏开始啦」之后、「请从下面选择」之前的非空行
  let 开始 = -1;
  let 结束 = 段.length;
  for (let i = 0; i < 段.length; i += 1) {
    if (/请听题|游戏开始啦/.test(段[i])) 开始 = i + 1;
    if (开始 >= 0 && /请从下面选择|请选择出?正确|选出正确答案/.test(段[i])) { 结束 = i; break; }
  }
  // 没有「请听题」标记时，从段首开始
  if (开始 < 0) 开始 = 0;

  let 题干 = '';
  const 清洗 = (x) => x.replace(/^\s*>\s*/, '').trim();
  const 有效 = (x) => x && !/^\d+\s*[、.．)）]/.test(x) && !/每题限时|响应用时|^\*\*\*$/.test(x)
    && !/答对了|答错了|正确答案是|今日累计|当前进度|答对：\d+题|额外奖励|金币|灵力|灵石|材料/.test(x)
    && !/请听题|游戏开始啦|请从下面选择/.test(x);
  const 候选 = 段.slice(开始, 结束).map(清洗).filter(有效);
  题干 = 候选.join('\n').trim();

  // 兜底：段里找以问号结尾的行
  if (!题干) {
    题干 = 段.map(清洗).filter((x) => /[？?]$/.test(x) && 有效(x))[0] || '';
  }

  if (!题干) return null;
  return { 题号, 题干 };
}

/**
 * 从消息里提取题号、题干 + 4 个选项（采集用）。
 * 题干逻辑与 提取题目 完全一致，额外把「1、xxx / 2、xxx ...」四行收集为选项数组。
 * @returns {{题号:number, 题干:string, 选项:string[]}|null}
 */
export function 提取题目含选项(content) {
  const 题 = 提取题目(content);
  if (!题) return null;
  const 原文 = String(content ?? '');
  const 行表 = 原文.split(/\r?\n/).map((x) => 剥艾特(x));

  // 定位「>第N题」标记，只在标记之后找选项（避开上一条判题反馈里的文字）
  let 起点 = -1;
  for (let i = 0; i < 行表.length; i += 1) {
    if (行表[i].replace(/^\s*>\s*/, '').match(/^第\s*\d{1,2}\s*题\s*$/)) { 起点 = i + 1; break; }
  }
  if (起点 < 0) {
    for (let i = 0; i < 行表.length; i += 1) {
      if (行表[i].match(/第\s*\d{1,2}\s*题/)) { 起点 = i + 1; break; }
    }
  }
  const 段 = 起点 >= 0 ? 行表.slice(起点) : 行表;

  const 选项 = [];
  for (const 行 of 段) {
    const 清 = 行.replace(/^\s*>\s*/, '').trim();
    // 匹配「1、选项」「2. 选项」「3）选项」等，序号须 1-4 且递增
    const m = 清.match(/^[1-4]\s*[、.．)）：:]\s*(.+)$/);
    if (m) 选项.push(m[1].trim());
  }
  return { ...题, 选项: 选项.slice(0, 4) };
}

/**
 * 解析判题反馈（采集闭环用）。
 * 判定文本位于「>第N题」标记【之前】（同一条消息里判定+新题共存），
 * 因此只取标记前的部分解析，避免把新题内容误判为反馈。
 * @returns {{类型:'答对'|'答错'|'完成', 正确答案:number, 题号:number}|null}
 */
export function 解析判定(content) {
  const 原文 = String(content ?? '');
  if (!原文) return null;
  const 行表 = 原文.split(/\r?\n/).map((x) => 剥艾特(x));

  // 收集「第N题」标记行号，判定只在其之前
  let 界 = 行表.length;
  for (let i = 0; i < 行表.length; i += 1) {
    if (行表[i].replace(/^\s*>\s*/, '').match(/^第\s*\d{1,2}\s*题\s*$/) || 行表[i].match(/第\s*\d{1,2}\s*题/)) { 界 = i; break; }
  }
  const 前段 = 行表.slice(0, 界).join('\n');

  // 完成结算（最后一题后，无新题）— 整条消息都没有「第N题」时也要识别
  const 完成标记 = /答题挑战完成|挑战完成/.test(原文) && !/第\s*\d{1,2}\s*题/.test(原文);
  if (完成标记) return { 类型: '完成', 正确答案: 0, 题号: 0 };

  // 答错/超时：判定里带「正确答案是：N」或「正确答案是N」。
  // 截图的超时形态是「⏰ 时间到！正确答案是：3」——不限前缀，直接抓「正确答案是：N」，
  // 否则超时判定识别不到 → 不写题库、不发「已记录」（用户反馈的 bug）。
  const 错 = 前段.match(/正确(?:答案)?\s*是?\s*[:：]\s*(\d{1,2})/)
    || 前段.match(/正确(?:答案)?\s*是\s*(\d{1,2})/);
  if (错) {
    const n = Number(错[1]);
    if (n >= 1 && n <= 10) return { 类型: '答错', 正确答案: n, 题号: 0 };
  }
  // 答对：仅有「答对了」无正确答案
  if (/答对[！!]/.test(前段) || /答对了/.test(前段)) return { 类型: '答对', 正确答案: 0, 题号: 0 };
  // 超时兜底：出题机器人有时只说「时间到/超时」而不给「正确答案是：N」，
  // 也要识别为答错（正确答案记为0，采集侧按待判定答案处理并标注超时），否则待判定悬挂导致后续判定错乱。
  if (/时间到|超时|超时未答|未作答/.test(前段)) return { 类型: '答错', 正确答案: 0, 题号: 0, 超时: true };
  return null;
}

/** 取被出题机器人 @ 的目标用户 openid（mentions[0]，绝不能取机器人本人） */
export function 取目标用户(event, 机器人openid = '') {
  const 列表 = Array.isArray(event?.mentions) ? event.mentions : [];
  const 排除 = new Set();
  if (机器人openid) 排除.add(String(机器人openid));
  const author = event?.author || {};
  const 出题者 = String(author.member_openid || author.user_openid || author.id || '');
  if (出题者) 排除.add(出题者);

  for (const m of 列表) {
    const id = String(m?.member_openid || m?.user_openid || m?.id || '').trim();
    if (id && !排除.has(id) && m?.bot !== true) return id;
  }
  // 兜底：官方 mentions 里第一个非机器人的（出题机器人不会 @ 自己）
  for (const m of 列表) {
    const id = String(m?.member_openid || m?.user_openid || m?.id || '').trim();
    if (id && !排除.has(id)) return id;
  }
  return '';
}
