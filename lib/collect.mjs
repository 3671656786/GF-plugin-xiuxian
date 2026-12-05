/* ============================================================
 * lib/collect.mjs —— 题目采集引擎
 * ------------------------------------------------------------
 * 主人【开始采集题目】→ 本群进入采集态 → 主动 @出题机器人 发【开始答题】
 * → 出题机器人发题 → 10 秒内 md 格式 @它回答案（无多余文字）
 * → 解析判定（答对/答错+正确答案）写回 xiuxian_date.json
 * → 每轮「挑战完成」自动申请下一轮，循环，直到主人【停止采集题目】
 * → 30 秒无回复自动停止并 @主人。
 *
 * 防干扰：只处理出题机器人本人发的「题目消息」或「判定消息」，
 * 普通用户聊天、其他玩法消息一律忽略；采集态按群隔离，互不串扰。
 * ============================================================ */
import { 提取题目含选项, 解析判定, 取目标用户 } from './extract.mjs?v=v1796477125443';
import { 艾特 } from './reply.mjs?v=v1796477125443';
import { 读配置 } from './config.mjs?v=v1796477125443';
import { 取采集态, 设采集态 } from './state.mjs?v=v1796477125443';
import {
  读采集题库, 写采集题库, 查采集题, 记采集题, 归一化问题,
} from './date-bank.mjs?v=v1796477125443';
import { 读累计统计, 累加累计统计 } from './collect-stats.mjs?v=v1796477125443';
export { 读累计统计 };  // 供自动答题页展示累计数据

// 容错阶段：每 10 秒一级，两轮（重发答案→重申请）后停止
const 容错步长 = 10 * 1000;
const 容错最大阶段 = 4;  // 阶段0重发答案/1重申请/2再重发/3再重申请，到阶段4停止
const 超时毫秒 = 容错步长;  // 定时器改 10 秒一跳（由 处理超时到点 按阶段决策）
const 申请指令 = '开始答题';
/** 默认间隔（毫秒）：答题 3 秒、申请下一轮 8 秒；太快出题机器人识别不过来会误判超时 */
const 默认答题间隔 = 3000;
const 默认申请间隔 = 8000;
const 睡眠 = (ms) => new Promise((r) => setTimeout(r, Math.max(0, Number(ms) || 0)));
function 答题间隔(cfg) { return Number(cfg?.采集答题间隔 ?? 默认答题间隔); }
function 申请间隔(cfg) { return Number(cfg?.采集申请间隔 ?? 默认申请间隔); }

/**
 * 采集定时器（仿 wenda loop.mjs）：按群一个 setTimeout，不轮询、不刷屏。
 * 收到出题机器人消息时重置；到点无新消息则判定超时并停止。
 */
const 定时器 = new Map();  // gid -> handle

function 清超时(gid) {
  const h = 定时器.get(String(gid));
  if (h) { try { clearTimeout(h); } catch {} }
  定时器.delete(String(gid));
}

/** 采集诊断日志：仅 cfg.调试日志 开启时输出，定位「运行几分钟后消息被丢弃/超时停」 */
function 诊断(ctx, cfg, 文本) {
  if (cfg?.调试日志) ctx.logger?.info?.(`[采集诊断] ${文本}`);
}

/**
 * 安排/重置 30 秒超时（仿 wenda 的 setTimeout 单次调度，句柄 unref 不阻塞退出）。
 * 关键：到点若采集态已停则结束；若静默不足 30 秒（时序竞争/计时被推进）必须【重新安排】，
 * 否则定时器删掉后不再有超时保护 → 采集永不关闭（用户反馈的 2 分钟不关 bug）。
 */
function 排超时(ctx, event, cfg, 态) {
  const gid = String(群ID(event) || '');
  清超时(gid);
  const handle = setTimeout(async () => {
    定时器.delete(gid);
    try {
      await 处理超时到点(ctx, event, cfg, gid);
    } catch {
      // 异常也不能让超时保护消失：采集态仍在运行就重新排一次
      try { if (取采集态(gid)?.运行中) 排超时(ctx, event, cfg, 取采集态(gid)); } catch {}
    }
  }, 超时毫秒);
  handle.unref?.();
  定时器.set(gid, handle);
}

/**
 * 10 秒一跳的容错定时器决策（导出便于测试）。
 * 状态：态.容错阶段 = -1 表示已收到判定（不动作）；>=0 表示已答但没收到判定，按阶段推进：
 *   0 → 重发原答案（第1轮）；1 → 重发【开始答题】（第1轮）
 *   2 → 重发原答案（第2轮）；3 → 重发【开始答题】（第2轮）
 *   4 → 仍无判定，停止。
 * 收到任何判定会把阶段重置 -1（见判定分支），整套容错作废。
 */
export async function 处理超时到点(ctx, event, cfg, gid) {
  const 当前 = 取采集态(gid);
  const 阶段 = Number(当前?.容错阶段 ?? -1);
  诊断(ctx, cfg, `容错定时器 群=${gid} 运行=${!!当前?.运行中} 阶段=${阶段} 待判定=${!!当前?.待判定}`);
  if (!当前?.运行中 || 阶段 < 0) return { 动作: '不动作', 阶段 };

  if (阶段 >= 容错最大阶段) {
    await 停止采集(ctx, event, '两轮重试后出题机器人仍未响应，已自动停止', true, true);
    return { 动作: '停止', 阶段 };
  }

  // 阶段 0/2 = 重发原答案；阶段 1/3 = 重发【开始答题】
  const 该发答案 = 阶段 === 0 || 阶段 === 2;
  当前.容错阶段 = 阶段 + 1;
  设采集态(gid, 当前);
  if (该发答案) {
    const 答案内容 = R(当前.上次答案?.内容 || '');
    if (答案内容 && 当前.上次答案?.事件) {
      const ok = await 发(ctx, 当前.上次答案.事件, 答案内容, true);
      // 重发同一道题不重复计入「回答题目」（回答题目=本次实际作答的题目数，答对答错都算）
      诊断(ctx, cfg, `容错阶段${阶段}→重发答案 ${答案内容} 成功=${ok}`);
    } else {
      诊断(ctx, cfg, `容错阶段${阶段}→无答案可重发（可能已重申请），跳过`);
    }
    // 重发答案后继续等 10 秒进入下一阶段
    排超时(ctx, event, cfg, 当前);
    return { 动作: '重发答案', 阶段, 答案: 答案内容 };
  }
  // 阶段 1/3 → 重发【开始答题】。注意：申请题目内部会清待判定+重排定时器，
  // 但它不知道容错阶段，这里手动保持阶段递增（上面已设）。
  await 申请题目(ctx, event, cfg, 当前);
  诊断(ctx, cfg, `容错阶段${阶段}→重发【开始答题】，当前阶段=${当前.容错阶段}`);
  return { 动作: '重申请', 阶段 };
}

function R(v) { return String(v ?? '').trim(); }
function 群ID(event) { return R(event?.group_openid ?? event?.group_open_id ?? event?.guild_id ?? event?.channel_id); }
function 发送者(event) {
  const a = event?.author || {};
  return R(a.member_openid || a.user_openid || a.openid || a.id);
}

/** 出题机器人 openid：配置优先，兜底默认值 */
function 出题方(cfg) {
  return R(cfg?.出题机器人openid) || 'FBFFE6DF6BB68AF85B4B184ED1452271';
}

/** 答题目标 openid：出题机器人 @ 的人（真正被出题的对象） */
function 答题目标(cfg) {
  return R(cfg?.答题目标openid) || '6A511E72CB258111C323EBD3EE3A081B';
}

/** 采集目标校验：出题机器人必须是有效 openid */
function 目标合法(cfg) {
  return !!出题方(cfg);
}

/**
 * 题目是否出给「答题目标本人」：出题机器人 @ 的人（mentions 里非机器人）必须等于配置的目标。
 * 出题机器人常用其他玩法 @ 别人，那些题不是出给我们的，必须忽略。
 */
function 是出给目标的(event, cfg) {
  const 目标 = 答题目标(cfg);
  if (!目标) return false;
  const 被出题人 = 取目标用户(event, 出题方(cfg));
  return 被出题人 === 目标;
}

/**
 * 纯文本发送（msg_type:0，不走 markdown）——手表等客户端对 markdown 支持差，
 * 自动停止后的重启提示必须用纯文本，确保手表用户能收到。
 */
async function 发纯文本(ctx, event, 文本) {
  const gid = 群ID(event);
  const target = gid ? `/v2/groups/${gid}/messages` : `/v2/users/${R(event?.author?.user_openid)}/messages`;
  try {
    await ctx.actions.call(target, { content: String(文本 ?? ''), msg_type: 0 });
    return true;
  } catch { return false; }
}

/** 统一发送器（成功 true / 失败 false） */
async function 发(ctx, event, 内容, 回复msgId = false) {
  const gid = 群ID(event);
  const target = gid ? `/v2/groups/${gid}/messages` : `/v2/users/${R(event?.author?.user_openid)}/messages`;
  const body = { content: '1', msg_type: 2, markdown: { content: 内容 } };
  if (回复msgId && event?.id) { body.msg_id = event.id; body.msg_seq = 1; }
  try { await ctx.actions.call(target, body); return true; }
  catch (e) {
    // 诊断：采集被动回复失败（含 40011000）必须记录下来，否则静默降级无法排查"答案没发出去"
    ctx.logger?.warn?.(`[修仙答题] 采集消息发送失败（被动 msg_id=${event?.id || ''}）：${e?.message || e}；降级主动消息`);
    // 被动回复失败（含无 msg_id 的申请/@主人）降级为主动消息
    try { await ctx.actions.call(target, { content: '1', msg_type: 2, markdown: { content: 内容 } }); return true; }
    catch (e2) {
      ctx.logger?.error?.(`[修仙答题] 采集消息降级发送也失败：${e2?.message || e2}`);
      return false;
    }
  }
}

/**
 * 落盘内存题库（写入规则）：判定只改内存，落盘发生在三处——
 *   ① 轮间 8 秒等待期间（每轮结束）；② 主人手动停止；③ 30 秒超时自动停止。
 * 只改传入的态对象，不回写 Map（停止时态已从 Map 移除，回写会"复活"采集态）。
 */
export function 落盘采集题库(ctx, 态) {
  if (!态 || !态.脏 || !Array.isArray(态.内存题库?.题目)) return { ok: true, 跳过: true };
  const r = 写采集题库(ctx, 态.内存题库.题目);
  if (r.ok) 态.脏 = false;
  return r;
}

/** 申请下一轮：主动 @出题机器人，只发【开始答题】，无任何多余文字 */
export async function 申请题目(ctx, event, cfg, 态) {
  const at = 艾特(出题方(cfg));
  const ok = await 发(ctx, event, `${at} ${申请指令}`);
  态.上次互动 = Date.now();
  态.待判定 = null;
  设采集态(群ID(event), 态);
  排超时(ctx, event, cfg, 态);  // 申请后开始等 30 秒，仿 wenda 单次定时调度
  return ok;
}

/** 启动采集（主人指令调用） */
export async function 开始采集(ctx, event, cfg) {
  const gid = 群ID(event);
  if (!gid) return { ok: false, 原因: '仅群内可采集' };
  // 安全：出题机器人不能是本机器人自己，否则会 @ 自己、把自己消息当题目采集
  if (!目标合法(cfg)) return { ok: false, 原因: '出题机器人 openid 无效或误填为本机器人自己，请到控制台修正' };
  const 态 = {
    群: gid, 运行中: true, 待判定: null, 上次互动: Date.now(), 轮次: 0,
    // 记录「实际发指令开启采集的人」（可能是小主人），自动停止时 @ 他，而不是固定最高主人
    主人: 发送者(event) || R(cfg?.主人openid) || '6E0B188704AC0611617425B687DB9034',
    // 内存题库：采集期间判定先改内存，到轮间/停止时才落盘，减少写文件频次
    内存题库: 读采集题库(ctx), 脏: false, 容错阶段: -1, 上次答案: null,
    // 本次采集统计（停止时发总结）：回答=实际作答题目数（答对答错都算，重发不重复计）
    统计: { 回答: 0, 新增: 0, 更正: 0 },
  };
  设采集态(gid, 态);
  const ok = await 申请题目(ctx, event, cfg, 态);
  return { ok, 态 };
}

/** 停止采集（主人指令或超时/完成触发）。notify=true 时 @主人 告知；自动停止额外发纯文本重启提示 */
export async function 停止采集(ctx, event, 原因 = '', 通知主人 = true, 自动 = false) {
  const gid = 群ID(event);
  const 态 = 取采集态(gid);
  清超时(gid);
  // 停止时必须落盘：把内存里未写入的采集结果保存下来（手动/自动停止都经过这里）
  if (态) {
    const w = 落盘采集题库(ctx, 态);
    if (!w.ok) ctx.logger?.warn?.(`[修仙答题] 采集停止落盘失败：${w.原因}`);
  }
  设采集态(gid, null);
  if (通知主人 && 态) {
    const at = 艾特(态.主人);
    const 尾巴 = 原因 ? `\n\n> ${原因}` : '';
    await 发(ctx, event, `${at} 采集已停止${尾巴}`);
  }
  // 本次采集总结（自动/手动停止都发，独立于「通知主人」开关）+ 累计全局数据
  if (态) {
    const 统计 = 态.统计 || { 回答: 0, 新增: 0, 更正: 0 };
    let 当前题数 = 0;
    try { 当前题数 = (Array.isArray(态.内存题库?.题目) ? 态.内存题库 : 读采集题库(ctx)).题目.length; } catch {}
    // 先把本次累加进全局（v1.3.7 起记录，旧数据不计）
    const 累计 = 累加累计统计(ctx, 统计);
    const at = 艾特(态.主人);
    await 发(ctx, event, [
      `${at} 本次采集总结`,
      `> 回答题目：**${统计.回答 ?? 统计.回复 ?? 0}** 条 · 累计 ${累计.回答} 条`,
      `> 收录题目：**${统计.新增 || 0}** 条 · 累计 ${累计.新增} 条`,
      `> 更正题目：**${统计.更正 || 0}** 条 · 累计 ${累计.更正} 条`,
      `> 当前题目：**${当前题数}** 条`,
      `> 累计自 ${累计.开始时间} 起记录`,
    ].join('\n'));
  }
  // 自动停止：下一条发纯文本重启提示，确保手表用户也能收到（markdown 手表支持差）
  if (自动) await 发纯文本(ctx, event, '采集已自动停止，发【开始采集题目】重新开启');
  return { ok: true, 原因, 自动 };
}

/**
 * 判定消息是否是出题机器人发的（防其他用户/玩法干扰）。
 * 不在这里校验 sende r== 出题方，因为调用方 hooks 已能拿到 from；
 * 这里只做「内容形态」识别，双重校验最稳。
 */
function 是题目消息(content) {
  return /请听题|游戏开始啦/.test(content) && /第\s*\d{1,2}\s*题/.test(content);
}
function 是判定消息(content) {
  return /答对[！!]?|答错[！!]?|答题挑战完成|挑战完成/.test(content);
}

/**
 * 采集时答题：【同时查两个题库】—— 先查新题库，命中即用；未命中再查旧题库；
 * 两个都没有才随便答一个（修仙答1-4），以触发出题机器人返回正确答案。
 * @param 旧匹配 (question) => 答案字符串|null，由 hooks 注入，避免本模块依赖 bank 实现
 */
function 选答案(ctx, question, 题号, cfg, 旧匹配, 内存库) {
  // ① 新题库（优先查内存快照，含尚未落盘的最新采集结果；无内存快照才读磁盘）
  const 库 = Array.isArray(内存库?.题目) ? 内存库 : 读采集题库(ctx);
  const hit = 查采集题(库, question);
  if (hit?.answer) return { 答案: hit.answer, 来源: '新题库' };
  // ② 旧题库兜底 —— 与新题库「同时寻找」，只是优先级在后
  if (typeof 旧匹配 === 'function') {
    const old = 旧匹配(question);
    if (old) return { 答案: old, 来源: '旧题库' };
  }
  // ③ 两个题库都没有 → 随便答一个（确定性：题号 % 4 + 1）
  const n = ((Number(题号) || 1) - 1) % 4 + 1;
  return { 答案: `修仙答${n}`, 来源: '盲答' };
}

/**
 * 处理一条采集相关消息。仅当该消息来自出题机器人且形态匹配时才处理。
 * @returns {{handled:boolean, 类型?:string, 说明?:string}}
 */
export async function 处理采集消息(ctx, event, cfg, 选项 = {}) {
  const gid = 群ID(event);
  const 态 = 取采集态(gid);
  if (!态?.运行中) return { handled: false };
  // 第一重过滤：发送者必须是出题机器人本人（其他用户聊天/玩法消息全部忽略）
  // 第二重（题目是否出给目标本人）在「新题目」分支做——判定消息不一定 @ 人，不能一刀切。
  const from = 发送者(event);
  if (!from || from !== 出题方(cfg)) return { handled: false };

  const content = String(event?.content || '');
  诊断(ctx, cfg, `处理消息 id=${event?.id} len=${content.length} 待判定=${!!态.待判定} 上次互动距今=${Date.now() - Number(态.上次互动 || 0)}ms 内存题=${态.内存题库?.题目?.length || 0}`);
  // ⚠ 不在这里重置超时计时！之前每次收到出题机器人消息都重置，而它的判定消息间隔常 24 秒
  // 一条（截图 24017ms/24498ms），计时被反复重置 → 30 秒超时永远不触发 → 2 分钟都不关闭。
  // 计时只在【成功作答】和【申请下一轮】时推进（见答题分支与申请题目），代表采集真正在往前走。
  const 题 = 提取题目含选项(content);
  const 判 = 解析判定(content);
  诊断(ctx, cfg, `解析结果 题号=${题?.题号 || 0} 题干=${R(题?.题干).slice(0, 30)} 判定=${判?.类型 || '无'} 正确答案=${判?.正确答案 || 0}`);

  // ① 先处理判定（针对上一题），但【不 return】——判定文本与新题常在同一条消息里
  //    （截图：答对了+第2题同条），处理完判定必须继续答本条里的新题，否则无法自动下一题。
  let 判定结果 = null;
  诊断(ctx, cfg, `判定分支 判=${判?.类型 || '无'} 待判定=${!!态.待判定}`);
  if (判 && 态.待判定) {
    const 待 = 态.待判定;
    态.待判定 = null;
    态.容错阶段 = -1;  // 收到判定说明链路正常，整套容错作废（定时器到点会不动作）
    if (判.类型 === '完成') {
      // 末题无正确答案、不记录；本轮结束 → 在 8 秒轮间等待【期间落盘】，再申请下一轮。
      // 写入规则：判定只改内存，落盘统一在轮间等待/手动停止/自动停止三处。
      const w = 落盘采集题库(ctx, 态);
      // 完成判定代表采集在推进：计时推进到现在并重排 30 秒，避免旧的 30 秒定时器
      // 在 8 秒轮间等待期间误触发停止（8s < 30s，本不该停）。申请下一轮时还会再重置。
      态.上次互动 = Date.now();
      态.容错阶段 = -1;  // 收到判定（完成），容错作废
      设采集态(gid, 态);
      排超时(ctx, event, cfg, 态);
      await 睡眠(申请间隔(cfg));
      if (!取采集态(gid)?.运行中) return { handled: true, 类型: '已停止', 说明: '轮间延迟期间采集已停止' };
      // 落盘失败不清脏标记：内存数据仍在，下一轮落盘会重试；不因一次写失败卡死采集循环。
      if (!w.ok) ctx.logger?.warn?.(`[修仙答题] 轮间落盘失败（下轮重试）：${w.原因}`);
      await 申请题目(ctx, event, cfg, 态);
      return { handled: true, 类型: '完成', 说明: '本轮结束，未记录末题', 落盘: w.ok ? '成功' : '失败待重试' };
    }
    const 正确答案 = 判.类型 === '答错' && 判.正确答案
      ? `修仙答${判.正确答案}` : 待.answer;  // 待判定用英文键 answer，勿用中文（会取到 undefined）
    // 判定只改【内存题库】并标脏，不立即写文件；落盘留给轮间等待/停止时统一执行。
    const 内存库 = Array.isArray(态.内存题库?.题目) ? 态.内存题库 : 读采集题库(ctx);
    const r = 记采集题(内存库, { question: 待.question, answer: 正确答案, options: 待.options });
    态.内存题库 = r.库;
    态.脏 = true;
    if (态.统计) {
      // 重复题（变更='不变'）不误计为新增/更正——出题机器人题库有限，同题会反复出现；
      // 「回答题目」按作答次数计（见答题分支），重复作答照样计入。
      if (r.变更 === '新增') 态.统计.新增 += 1;
      else if (r.变更 === '更新') 态.统计.更正 += 1;
    }
    await 发(ctx, event, `已记录「${R(待.question).slice(0, 24)}」${r.变更 === '更新' ? '（答案已更正）' : ''}`);
    判定结果 = { handled: true, 类型: 判.类型, 说明: r.变更, 正确答案, 待落盘: true };
    设采集态(gid, 态);
  }

  // ② 处理同一条消息里的新题目：必须先确认「题是出给目标本人的」。
  //    出题机器人用别的玩法 @ 其他人时忽略，避免误答/误采集。
  if (题 && 题.题干) {
    const 出给目标 = 是出给目标的(event, cfg);
    诊断(ctx, cfg, `目标校验 出给目标=${出给目标} mentions=${JSON.stringify((event?.mentions || []).map((m) => ({ id: m?.member_openid || m?.user_openid || m?.id, bot: m?.bot })))} 期望目标=${答题目标(cfg)}`);
    if (!出给目标) return 判定结果 || { handled: false, 类型: '非目标题', 说明: '题目不是出给目标本人的' };
    const { 答案 } = 选答案(ctx, 题.题干, 题.题号, cfg, 选项.旧匹配, 态.内存题库);
    // 答题间隔（默认3秒）：出题机器人处理不过来时答太快会被误判超时。延迟期间主人可能叫停，
    // 答前复查采集态，避免停止后还发出答案。
    await 睡眠(答题间隔(cfg));
    if (!取采集态(gid)?.运行中) return 判定结果 || { handled: true, 类型: '已停止', 说明: '答题延迟期间采集已停止' };
    // md 格式 @出题机器人 + 纯答案，无任何多余文字
    const at = 艾特(出题方(cfg));
    const 发送ok = await 发(ctx, event, `${at} ${答案}`, true);
    if (态.统计) 态.统计.回答 += 1;  // 实际作答题目数（答对答错都算；重发同一道不重复计）
    诊断(ctx, cfg, `答案已发 第${题.题号}题=${答案} 发送成功=${发送ok} 延迟=${答题间隔(cfg)}ms`);
    态.待判定 = { question: 题.题干, answer: 答案, options: 题.选项, 题号: 题.题号 };
    态.上次答案 = { 内容: `${at} ${答案}`, 事件: event };  // 供容错阶段重发原答案
    态.容错阶段 = 0;  // 启动容错链：10秒后重发答案→20秒重申请→再2轮→停
    态.上次互动 = Date.now();
    设采集态(gid, 态);
    排超时(ctx, event, cfg, 态);  // 从「答完题」起每 10 秒一跳检查判定
    return {
      handled: true, 类型: '已答', 说明: `${题.题号} → ${答案}`,
      判定: 判定结果?.类型 || '',  // 便于日志观察本条同时处理了判定+新题
    };
  }

  // ③ 纯判定消息（无新题）：返回判定结果；无待判定的残留判定则忽略
  if (判定结果) return 判定结果;
  if (判) return { handled: true, 类型: '忽略判定', 说明: '无待判定记录' };
  return { handled: false };
}

/** 超时检查：30 秒无出题机器人回复 → 自动停止并 @主人 */
export async function 检查采集超时(ctx, event, cfg) {
  const gid = 群ID(event);
  const 态 = 取采集态(gid);
  if (!态?.运行中) return { 超时: false };
  if (Date.now() - Number(态.上次互动 || 0) < 超时毫秒) return { 超时: false };
  await 停止采集(ctx, event, '30 秒内出题机器人未回复，已自动停止', true, true);
  return { 超时: true };
}
