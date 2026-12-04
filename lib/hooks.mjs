/* ============================================================
 * lib/hooks.mjs —— 生命周期与消息主循环
 * ============================================================ */
import { 提取题目, 取目标用户 } from './extract.mjs?v=v1796382840704';
import { 匹配题干 } from './bank.mjs?v=v1796382840704';
import { 是重复消息, 已答过, 记作答, 指纹 } from './session.mjs?v=v1796382840704';
import { 读配置, 写配置, 读统计, 统计快照, 加统计, 记匹配方式 } from './config.mjs?v=v1796382840704';
import { 注册网页后台 } from './web-console.mjs?v=v1796382840704';
import { 标记请求开始 } from './reply.mjs?v=v1796382840704';
import { 处理指令 } from './commands.mjs?v=v1796382840704';
import {
  R, 发送者, 群ID, 是出题消息, 发答案, 重载题库,
} from './core.mjs?v=v1796382840704';
import {
  版本, 日志前缀, GROUP_TYPES, 取题库, 出题方缓存, seqByMsg, 清空运行态,
} from './state.mjs?v=v1796382840704';
import { 当前版本 as 运行时版本 } from './update.mjs?v=v1796382840704';

export async function plugin_init(ctx) {
  const cfg = 读配置(ctx);
  重载题库(ctx);
  if (cfg.调试日志) ctx.logger?.debug?.(`${日志前缀} v${运行时版本(ctx, 版本)} 已加载，自动答题：${cfg.启用 ? '开' : '关'}`);
  try {
    注册网页后台(ctx, {
      当前版本: () => 运行时版本(ctx, 版本),
      题库: () => 取题库(),
      重载题库: () => 重载题库(ctx),
      读配置: () => 读配置(ctx),
      写配置: (p) => 写配置(ctx, p),
      读统计: () => 读统计(ctx),
      统计快照: (gid) => 统计快照(读统计(ctx), gid),
    });
  } catch (e) {
    ctx.logger?.warn?.(`${日志前缀} 控制台注册失败：${e?.message || e}`);
  }
}

export async function plugin_cleanup(ctx) {
  seqByMsg.clear();
  清空运行态();
  try { if (读配置(ctx).调试日志) ctx.logger?.debug?.(`${日志前缀} 已卸载`); } catch { /* 卸载时不强求 */ }
}

export async function plugin_onmessage(ctx, event) {
  if (!event || typeof event !== 'object') return;
  try {
    const t = String(event.t || '');
    if (!GROUP_TYPES.includes(t)) return;
    // 登记耗时起点（按 msg_id 隔离，多用户并发不串）
    标记请求开始(event);

    // 注意：不能过滤 author.bot===true —— 出题机器人正是监听对象。
    // 只排除自己发的消息，防止自问自答。
    const from = 发送者(event);
    const 自己 = R(ctx?.botOpenId || ctx?.selfOpenId || ctx?.account?.openid || ctx?.robot?.openid);
    if (自己 && from === 自己) return;

    if (是重复消息(event.id)) return;

    const cfg = 读配置(ctx);
    // 高频日志默认静默：框架控制台连 DEBUG 都刷屏，只有显式开启「调试日志」才输出
    const 调试 = (msg) => { if (cfg.调试日志) ctx.logger?.debug?.(msg); };
    // 用户指令先行（普通用户发的），避免被当成题目
    if (!event.author?.bot && await 处理指令(ctx, event, cfg)) return;

    const gid = 群ID(event);
    // 本群开关默认关闭，只有主人在群里发「答题开启」才置 true；全局启用作为总闸
    if (!cfg.启用 || cfg.群开关?.[gid] !== true) return;

    const 只答群 = Array.isArray(cfg.只答群) ? cfg.只答群.map(R) : [];
    const 排除群 = Array.isArray(cfg.排除群) ? cfg.排除群.map(R) : [];
    if (只答群.length && !只答群.includes(gid)) return;
    if (排除群.includes(gid)) return;

    if (!是出题消息(event, cfg)) { 加统计(ctx, '排除', 1, gid); return; }
    出题方缓存.set(gid, from);
    加统计(ctx, '收到', 1, gid);

    const 题 = 提取题目(event.content);
    if (!题) { 加统计(ctx, '排除', 1, gid); return; }

    // @ 出题机器人 @ 的目标用户（mentions[0]），绝不 @ 出题机器人本人
    const 目标用户 = 取目标用户(event, 自己 || from);
    if (!目标用户) {
      调试(`${日志前缀} 未找到被@的目标用户，跳过第${题.题号}题`);
      return;
    }

    const fp = 指纹(题.题干);
    if (已答过(gid, 目标用户, 题.题号, fp)) {
      调试(`${日志前缀} 重复题目已跳过：群${gid} 用户${目标用户} 第${题.题号}题`);
      return;
    }

    const hit = 匹配题干(题.题干, 取题库());
    if (!hit) {
      加统计(ctx, '未命中', 1, gid);
      调试(`${日志前缀} 未命中：第${题.题号}题「${题.题干.slice(0, 40)}」`);
      return;
    }

    const ok = await 发答案(ctx, event, 目标用户, hit.答案);
    if (ok) {
      记作答(gid, 目标用户, 题.题号, fp);
      加统计(ctx, '命中', 1, gid);
      加统计(ctx, '发送', 1, gid);
      记匹配方式(ctx, hit.方式, gid);
      调试(`${日志前缀} 第${题.题号}题 → ${hit.答案}（${hit.方式}${hit.相似度 < 1 ? ' ' + hit.相似度 : ''}）→ 群${gid} 用户${目标用户}`);
    } else {
      加统计(ctx, '失败', 1, gid);
    }
  } catch (e) {
    ctx.logger?.error?.(`${日志前缀} 处理失败：${e?.message || e}`);
  }
}
