/* ============================================================
 * lib/update-commands.mjs —— 在线更新的聊天指令接线
 * 仿 GF-plugin-wenda / GF-kzt：检查更新 → 签名门禁 → 确认 → 备份覆盖 → 重载
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import {
  仓库, 插件ID, 取源, 下载源表, 比较版本, 查发布, 执行更新, 清空发布缓存,
  解析安装源目录, 当前版本 as 运行时版本,
  读更新配置, 写更新配置,
} from './update.mjs?v=v1796453106732';
import { 大标题, 分区, 灰块, 蓝链, 页脚 } from './ui.mjs?v=v1796453106732';

const 待确认 = new Map(); // 群/用户 -> {版本,源,到期}

/** GitHub Token 存本机 dataPath（只存明文，不回传给前端） */
export function 读GitHub令牌(ctx) {
  try {
    const f = path.join(String(ctx?.dataPath || ''), 'github-token.json');
    if (!fs.existsSync(f)) return '';
    return String(JSON.parse(fs.readFileSync(f, 'utf8')).token || '').trim();
  } catch { return ''; }
}
export function 写GitHub令牌(ctx, 令牌) {
  try {
    const f = path.join(String(ctx?.dataPath || ''), 'github-token.json');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `${JSON.stringify({ token: String(令牌 || '').trim(), updatedAt: Date.now() }, null, 2)}\n`, 'utf8');
    return String(令牌 || '').trim();
  } catch { return ''; }
}

function keyOf(ctx, event) {
  const gid = event?.group_openid || '';
  const uid = event?.author?.member_openid || event?.author?.user_openid || '';
  return `${gid}::${uid}`;
}

function 签名摘要(签) {
  if (!签) return '签名信息不可用';
  if (签.官方已验证) return `**官方签名已验证**（提交 ${String(签.sha || '').slice(0, 7)}）`;
  return `⚠ 未通过官方验签：${签.原因 || '签名无效'}`;
}

/** 检查更新 */
export async function 检查更新(ctx, event, 发送, 目标版本 = '') {
  // 用户主动检查＝强制刷新：清掉 5 分钟缓存，避免刚发布新版本却仍显示旧版
  // （跨版本更新场景：当前 v1.2.3 刚发了 v1.2.6，缓存里还是 v1.2.4 会误导用户）。
  清空发布缓存();
  const 当前 = 运行时版本(ctx, '1.2.6');
  const 源 = 取源(读更新配置(ctx.dataPath).源);
  const 查 = await 查发布(目标版本, 读GitHub令牌(ctx));
  if (!查.ok) {
    await 发送([
      大标题('检查更新失败'), '',
      分区('当前'),
      灰块([`版本：**v${当前}**`, 查.原因 || '网络或 API 异常', `发布页：https://github.com/${仓库}/releases`]),
      '', 灰块([蓝链([['答题检查更新', '重试'], ['答题更新源', '切换下载源']])]),
      页脚(),
    ].join('\n'));
    return;
  }
  const 比较 = 比较版本(查.版本, 当前);
  待确认.set(keyOf(ctx, event), { 版本: 查.版本, 源: 源.键, 到期: Date.now() + 10 * 60 * 1000 });
  await 发送([
    大标题('修仙答题 · 在线更新'), '',
    分区('版本对比'),
    灰块([`当前 **v${当前}** → 最新 **v${查.版本}**`, `状态：**${比较 > 0 ? '发现新版本' : 比较 < 0 ? '目标是旧版本' : '已是最新版本'}**`]),
    '', 分区('官方签名'), 灰块([签名摘要(查.签名)]),
    '', 分区('详情'),
    灰块([
      `下载源：${源.名}`,
      查.发布时间 ? `发布时间：${String(查.发布时间).slice(0, 10)}` : '',
      查.资产大小 ? `包大小：${Math.round(查.资产大小 / 1024)} KB` : '',
    ].filter(Boolean)),
    '', 灰块([比较 >= 0 ? '确认无误请点【答题确认更新】；若签名未通过会要求再次确认风险。' : '已是最新版本。']),
    '', 灰块([蓝链([['答题确认更新', '确认更新'], ['答题确认更新#风险', '承担风险更新'], ['答题更新源', '切换下载源']])]),
    页脚(),
  ].join('\n'));
}

/** 确认更新（含签名门禁与风险确认） */
export async function 确认更新(ctx, event, 发送, 参数文本 = '') {
  const 段 = String(参数文本 || '').split('#').map((x) => x.trim()).filter(Boolean);
  const 接受风险 = 段.some((x) => /^风险$|风险确认|确认风险|acceptRisk/i.test(x));
  const 指定版本 = 段.find((x) => /^v?\d+\.\d+\.\d+$/i.test(x))?.replace(/^v/i, '') || '';
  const k = keyOf(ctx, event);
  const 待 = 待确认.get(k);
  待确认.delete(k);
  if (!指定版本 && (!待 || 待.到期 < Date.now())) {
    await 发送([大标题('无法确认更新'), '', 灰块(['请先发「答题检查更新」查看版本，再发「答题确认更新」。'])].join('\n'));
    return;
  }
  const 目标版本 = 指定版本 || 待.版本;
  const 当前 = 运行时版本(ctx, '1.2.6');
  if (比较版本(目标版本, 当前) <= 0) {
    await 发送([大标题('版本检查未通过'), '', 灰块([`目标 v${目标版本} 不高于当前 v${当前}；每次更新都必须升版本号。`])].join('\n'));
    return;
  }
  const 安装源 = 解析安装源目录(ctx);
  const 插件目录 = String(ctx.pluginPath || '').trim();
  if (!插件目录 || !fs.existsSync(插件目录) || !安装源) {
    await 发送([大标题('更新已取消'), '', 灰块(['识别不到插件安装源目录（plugins/GF-plugin-xiuxian）；只写运行副本会被重载覆盖。'])].join('\n'));
    return;
  }
  await 发送([大标题('正在更新'), '', 灰块([`目标版本：**v${目标版本}**`, '下载、校验、备份需要一点时间，请稍候…'])].join('\n'));
  const 结果 = await 执行更新({
    插件目录, 安装源目录: 安装源, dataPath: ctx.dataPath, 目标版本,
    源键: 待?.源 || 取源(读更新配置(ctx.dataPath).源).键,
    允许无签名: 接受风险, 令牌: 读GitHub令牌(ctx),
  });
  if (!结果.ok) {
    await 发送([
      大标题(`更新失败 · ${结果.阶段}`), '',
      灰块([结果.原因 || '', 结果.需要风险确认 ? '如确认来源可信并愿承担风险，请发「答题确认更新#风险」继续。' : ''].filter(Boolean)),
      '', 灰块([蓝链([['答题确认更新#风险', '承担风险更新'], ['答题取消更新', '取消']])]),
    ].join('\n'));
    return;
  }
  await 发送([
    大标题(`已更新到 v${结果.新版本}`), '',
    灰块([
      `旧版本：**v${结果.旧版本 || '未知'}**`,
      `下载源：${结果.下载源}`,
      `${签名摘要(结果.签名)}${结果.风险已确认 ? '（你已确认承担风险）' : ''}`,
      '备份位置：插件目录同级的 .bak-* 目录',
      '题库文件在 data/ 下，更新不会删除。',
      '插件将在 2.5 秒后自动重载。',
    ]),
  ].join('\n'));
  setTimeout(async () => {
    try {
      const pm = ctx.pluginManager;
      if (pm && typeof pm.reloadPlugin === 'function') await pm.reloadPlugin(插件ID);
      else ctx.logger?.warn?.('[修仙答题] 宿主未提供 pluginManager.reloadPlugin，请手动重载插件');
    } catch (e) { ctx.logger?.error?.('[修仙答题] 自更新后重载失败:', e); }
  }, 2500);
}

/** 切换下载源 */
export async function 切换更新源(ctx, event, 发送, 参数 = '') {
  const 键 = String(参数 || '').trim().toLowerCase();
  const cfg = 读更新配置(ctx.dataPath);
  if (键) {
    if (!下载源表.some((x) => x.键 === 键)) {
      await 发送([大标题('切换失败'), '', 灰块([`未知下载源：${键}`, '可选：' + 下载源表.map((x) => x.键).join(' / ')])].join('\n'));
      return;
    }
    写更新配置(ctx.dataPath, { 源: 键 });
    await 发送([大标题('下载源已切换'), '', 灰块([`当前：**${取源(键).名}**`]), '', 灰块([蓝链([['答题检查更新', '检查更新']])])].join('\n'));
    return;
  }
  const 当前源 = 取源(cfg.源).键;
  await 发送([
    大标题('切换下载源'), '',
    分区('当前'), 灰块([`**${取源(当前源).名}**`]),
    '', 分区('可选'),
    灰块(下载源表.map((x) => `${x.键 === 当前源 ? '✓ ' : ''}${x.键} · ${x.名}`)),
    '', 灰块([蓝链(下载源表.map((x) => [`答题更新源#${x.键}`, x.键]))]),
    页脚(),
  ].join('\n'));
}

/** 设置 GitHub Token（解除 60 次/小时限流） */
export async function 设置令牌(ctx, event, 发送, 参数 = '') {
  const t = String(参数 || '').trim();
  if (!t) {
    await 发送([大标题('GitHub Token'), '', 灰块(['用法：`答题设置令牌#你的token`', '用于解除未认证 API 的 60 次/小时限流。', 'token 只存本机 dataPath，不会回显。'])].join('\n'));
    return;
  }
  写GitHub令牌(ctx, t);
  await 发送([大标题('Token 已保存'), '', 灰块(['后续检查更新将使用认证 API（5000 次/小时）。'])].join('\n'));
}

export function 取消更新(ctx, event) {
  待确认.delete(keyOf(ctx, event));
}
