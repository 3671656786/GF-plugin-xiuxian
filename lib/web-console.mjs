/* ============================================================
 * lib/web-console.mjs —— 修仙答题助手网页控制台后端
 * ------------------------------------------------------------
 * 仿 GF-plugin-wenda / GF-plugin-xjyl 控制台接线：
 *   - ctx.router.page() 注册内嵌 React 页面（webui/remote.js）
 *   - 所有 API 挂 /xiuxian/*，除登录态查询外一律校验本插件令牌
 *   - 在线更新复用 lib/update.mjs（签名门禁 + 风险确认）
 *   - 答题配置 / 统计只写 ctx.dataPath
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  仓库 as 更新仓库, 取源, 下载源表, 查发布, 查额度, 清空发布缓存,
  执行更新, 解析安装源目录, 当前版本 as 运行时版本,
  读更新配置, 写更新配置, 读进度, 读状态,
  验证官方签名,
} from './update.mjs?v=v1796457897814';
import { 读GitHub令牌, 写GitHub令牌 } from './update-commands.mjs?v=v1796457897814';
import { 采集题库概览 } from './date-bank.mjs?v=v1796457897814';

const 前缀 = '/xiuxian';
const 初始密码 = '12345678';
const 会话时长 = 7 * 24 * 60 * 60 * 1000;
const 最多失败 = 5;
const 锁定时长 = 24 * 60 * 60 * 1000;

function 包装(处理器) {
  return async (req, res) => {
    try { await 处理器(req, res); }
    catch (e) {
      const 消息 = String((e && e.message) || e || '请求失败');
      if (!res.headersSent) res.status(500).json({ code: -1, message: 消息 });
    }
  };
}
function 成功(res, data, message = 'ok') { res.json({ code: 0, data, message }); }
function 失败(res, message, status = 400, extra = {}) { res.status(status).json({ code: -1, message, ...extra }); }
function 取IP(req) {
  const 原始 = String(req?.ip || req?.socket?.remoteAddress || '').replace(/^::ffff:/i, '');
  return !原始 || 原始 === '127.0.0.1' || 原始 === '::1' ? 'local' : 原始;
}

export function 注册网页后台(ctx, 依赖) {
  const 路由 = ctx?.router;
  if (!路由 || typeof 路由.get !== 'function' || typeof 路由.post !== 'function') {
    ctx?.logger?.warn?.('[修仙答题] 宿主未提供 router，跳过网页后台注册');
    return false;
  }
  const 路径 = (p) => (p ? `${前缀}${p.startsWith('/') ? p : `/${p}`}` : 前缀);
  const 数据文件 = (名) => path.join(String(ctx.dataPath || ''), 名);

  function 读JSON(文件, 兜底) {
    try {
      if (!fs.existsSync(文件)) return 兜底;
      const v = JSON.parse(fs.readFileSync(文件, 'utf8'));
      return v && typeof v === 'object' ? v : 兜底;
    } catch { return 兜底; }
  }
  function 写JSON(文件, 值) {
    fs.mkdirSync(path.dirname(文件), { recursive: true });
    fs.writeFileSync(文件, `${JSON.stringify(值, null, 2)}\n`, 'utf8');
  }
  function 哈希(密码, 盐) { return crypto.scryptSync(String(密码 ?? ''), String(盐 ?? ''), 64).toString('hex'); }
  function 认证记录() {
    const f = 数据文件('auth.json');
    const raw = 读JSON(f, null);
    if (raw && typeof raw.hash === 'string' && typeof raw.salt === 'string') {
      return { hash: raw.hash, salt: raw.salt, 已改密码: raw.已改密码 === true };
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const rec = { hash: 哈希(初始密码, salt), salt, 已改密码: false, updatedAt: Date.now() };
    try { 写JSON(f, rec); } catch {}
    return { ...rec };
  }
  function 令牌哈希(t) { return crypto.createHash('sha256').update(String(t || '')).digest('hex'); }
  function 会话表() {
    const raw = 读JSON(数据文件('auth-sessions.json'), { sessions: [] });
    const map = new Map();
    for (const x of (Array.isArray(raw.sessions) ? raw.sessions : [])) {
      if (x?.key && Number(x.exp) > Date.now()) map.set(String(x.key), { ip: String(x.ip || ''), exp: Number(x.exp) });
    }
    return map;
  }
  function 保存会话(map) {
    写JSON(数据文件('auth-sessions.json'), { sessions: [...map.entries()].map(([key, v]) => ({ key, ip: v.ip, exp: v.exp })) });
  }
  function 取令牌(req) { return String(req?.headers?.['x-xiuxian-token'] || req?.query?.token || '').trim(); }
  function 验令牌(req) { const t = 取令牌(req); return !!t && 会话表().has(令牌哈希(t)); }
  function 读锁定() { return 读JSON(数据文件('auth-locks.json'), { ips: {} }); }
  function 记失败(ip) {
    const state = 读锁定();
    const rec = state.ips[ip] || { failures: 0, lockedUntil: 0 };
    if (Number(rec.lockedUntil) > Date.now()) return { locked: true };
    rec.failures = (Number(rec.failures) || 0) + 1;
    rec.lastFailAt = Date.now();
    if (rec.failures >= 最多失败) rec.lockedUntil = Date.now() + 锁定时长;
    state.ips[ip] = rec;
    try { 写JSON(数据文件('auth-locks.json'), state); } catch {}
    return { locked: false, remaining: Math.max(0, 最多失败 - rec.failures) };
  }
  function 清失败(ip) {
    const state = 读锁定();
    if (state.ips[ip]) { delete state.ips[ip]; try { 写JSON(数据文件('auth-locks.json'), state); } catch {} }
  }
  function 校验令牌中间件(处理器) {
    return (req, res) => {
      if (!验令牌(req)) { 失败(res, '未登录或会话已过期', 401); return; }
      return 处理器(req, res);
    };
  }

  /* ---------------- 认证 ---------------- */
  路由.get(路径('/auth/status'), 包装((req, res) => {
    const lock = 读锁定().ips[取IP(req)];
    成功(res, {
      已登录: 验令牌(req),
      初始密码: !认证记录().已改密码,
      锁定: !!lock && Number(lock.lockedUntil) > Date.now(),
    });
  }));
  路由.post(路径('/auth/login'), 包装((req, res) => {
    const ip = 取IP(req);
    const lock = 读锁定().ips[ip];
    if (lock && Number(lock.lockedUntil) > Date.now()) { 失败(res, '尝试次数过多，请稍后再试', 429); return; }
    const password = String(req?.body?.password ?? '');
    const rec = 认证记录();
    if (哈希(password, rec.salt) !== rec.hash) {
      const r = 记失败(ip);
      失败(res, r.locked ? '密码错误次数过多，账号已锁定' : `密码错误，剩余 ${r.remaining} 次`, 401);
      return;
    }
    清失败(ip);
    const token = crypto.randomBytes(32).toString('hex');
    const map = 会话表();
    map.set(令牌哈希(token), { ip, exp: Date.now() + 会话时长 });
    保存会话(map);
    成功(res, { token, 有效期: 会话时长 });
  }));
  路由.post(路径('/auth/logout'), 校验令牌中间件((req, res) => {
    const map = 会话表();
    if (map.delete(令牌哈希(取令牌(req)))) { try { 保存会话(map); } catch {} }
    成功(res, {});
  }));
  路由.post(路径('/auth/password'), 校验令牌中间件((req, res) => {
    const oldPwd = String(req?.body?.oldPassword ?? '');
    const newPwd = String(req?.body?.newPassword ?? '');
    if (newPwd.length < 6) { 失败(res, '新密码至少 6 位'); return; }
    const rec = 认证记录();
    if (哈希(oldPwd, rec.salt) !== rec.hash) { 失败(res, '原密码不正确'); return; }
    const salt = crypto.randomBytes(16).toString('hex');
    写JSON(数据文件('auth.json'), { hash: 哈希(newPwd, salt), salt, 已改密码: true, updatedAt: Date.now() });
    成功(res, {});
  }));

  /* ---------------- GitHub Token ---------------- */
  路由.get(路径('/settings/token'), 校验令牌中间件((req, res) => {
    const t = 读GitHub令牌(ctx);
    const mask = t ? `${t.slice(0, 4)}${'•'.repeat(12)}${t.slice(-4)}` : '';
    成功(res, { 已配置: !!t, 掩码: mask });
  }));
  路由.post(路径('/settings/token'), 校验令牌中间件((req, res) => {
    const token = String(req?.body?.token ?? '').trim();
    if (!token) { 失败(res, 'token 不能为空'); return; }
    写GitHub令牌(ctx, token);
    成功(res, { 已配置: true });
  }));
  路由.get(路径('/settings/rate-limit'), 校验令牌中间件(async (req, res) => {
    const r = await 查额度(读GitHub令牌(ctx));
    成功(res, r);
  }));

  /* ---------------- 总览 ---------------- */
  路由.get(路径('/overview'), 校验令牌中间件((req, res) => {
    const 题库 = 依赖.题库() || { 题目数: 0, 报告: { 文件: [], 错误: [] } };
    const cfg = 依赖.读配置();
    const s = 依赖.读统计();
    const 快照 = 依赖.统计快照 ? 依赖.统计快照('') : s;
    // 群维度快照：一次性给出所有群的四维统计，前端下拉切换无需额外请求
    const 群快照 = {};
    for (const gid of (快照?.群列表 || [])) 群快照[gid] = 依赖.统计快照(gid);
    成功(res, {
      当前版本: 依赖.当前版本(),
      题库数: 题库.题目数 || 0,
      题库文件: (题库.报告?.文件 || []).map((f) => `${f.文件}（${f.源 || '插件'}）`),
      题库错误: 题库.报告?.错误 || [],
      已复制题库: (题库.已复制 || 0) + (题库.已更新 || 0),
      配置: cfg,
      统计: s,
      统计快照: 快照,
      群快照,
      采集题库: 采集题库概览(ctx),
    });
  }));

  /* ---------------- 配置 ---------------- */
  路由.post(路径('/config'), 校验令牌中间件((req, res) => {
    const patch = req?.body || {};
    const allowed = ['启用', '出题机器人白名单', '关键词', '相似度阈值', '只答群', '排除群', '调试日志', '主人openid', '小主人openid', '出题机器人openid', '答题目标openid', '回复方式', '群新题库', '采集申请间隔', '采集答题间隔'];
    const clean = {};
    for (const k of allowed) if (k in patch) clean[k] = patch[k];
    const next = 依赖.写配置(clean);
    if (!next) { 失败(res, '配置写入失败', 500); return; }
    成功(res, next);
  }));
  路由.post(路径('/reload-bank'), 校验令牌中间件((req, res) => {
    const r = 依赖.重载题库();
    成功(res, { 题目数: r.题目数, 文件: r.报告.文件, 错误: r.报告.错误, 已复制: (r.已复制 || 0) + (r.已更新 || 0) });
  }));

  /* ---------------- 更新 ---------------- */
  路由.get(路径('/update/status'), 校验令牌中间件((req, res) => {
    成功(res, {
      当前版本: 依赖.当前版本(),
      下载源表: 下载源表.map((x) => ({ 键: x.键, 名: x.名 })),
      当前源: 取源(读更新配置(ctx.dataPath).源).键,
      仓库: 更新仓库,
    });
  }));
  路由.post(路径('/update/check'), 校验令牌中间件(async (req, res) => {
    // 主动点「检查更新」＝强制刷新，绕过 5 分钟缓存，确保能跨版本拿到刚发布的最新版
    清空发布缓存();
    const r = await 查发布(String(req?.body?.tag || ''), 读GitHub令牌(ctx));
    成功(res, r);
  }));
  // 实时进度：前端轮询此接口显示下载/校验/安装进度
  路由.get(路径('/update/progress'), 校验令牌中间件((req, res) => {
    成功(res, 读进度(ctx.dataPath));
  }));
  路由.get(路径('/update/status-full'), 校验令牌中间件((req, res) => {
    成功(res, 读状态(ctx.dataPath));
  }));
  // 独立验证官方签名（前端「验证签名」按钮）
  路由.post(路径('/update/verify'), 校验令牌中间件(async (req, res) => {
    const 版本 = String(req?.body?.version || '').trim();
    if (!/^\d+\.\d+\.\d+$/.test(版本)) { 失败(res, '版本号不合法'); return; }
    const r = await 验证官方签名(版本, 读GitHub令牌(ctx));
    成功(res, r);
  }));
  路由.post(路径('/update/source'), 校验令牌中间件((req, res) => {
    const key = String(req?.body?.source || '').trim();
    if (!下载源表.some((x) => x.键 === key)) { 失败(res, '未知下载源'); return; }
    写更新配置(ctx.dataPath, { 源: key });
    成功(res, { 当前源: key });
  }));
  let 更新中 = false;
  路由.post(路径('/update/install'), 校验令牌中间件(async (req, res) => {
    if (更新中) { 失败(res, '已有更新任务进行中'); return; }
    const 目标版本 = String(req?.body?.version || '').trim();
    const 允许无签名 = req?.body?.acceptRisk === true;
    if (!/^\d+\.\d+\.\d+$/.test(目标版本)) { 失败(res, '版本号不合法'); return; }
    const 安装源 = 解析安装源目录(ctx);
    const 插件目录 = String(ctx.pluginPath || '').trim();
    if (!插件目录 || !fs.existsSync(插件目录) || !安装源) { 失败(res, '识别不到插件安装源目录，已取消更新', 500); return; }
    更新中 = true;
    try {
      const r = await 执行更新({
        插件目录, 安装源目录: 安装源, dataPath: ctx.dataPath, 目标版本,
        源键: 取源(读更新配置(ctx.dataPath).源).键,
        允许无签名, 令牌: 读GitHub令牌(ctx),
      });
      if (r.需要风险确认 && !允许无签名) { 成功(res, { ...r, 需要风险确认: true }); return; }
      if (!r.ok) { 失败(res, r.原因 || '更新失败', 500, { 阶段: r.阶段 }); return; }
      成功(res, r);
      setTimeout(() => {
        try {
          const pm = ctx.pluginManager;
          if (pm && typeof pm.reloadPlugin === 'function') pm.reloadPlugin('GF-plugin-xiuxian');
          else ctx.logger?.warn?.('[修仙答题] 宿主未提供 pluginManager.reloadPlugin，请手动重载');
        } catch (e) { ctx.logger?.error?.('[修仙答题] 自更新后重载失败:', e); }
      }, 2500);
    } finally { 更新中 = false; }
  }));

  /* ---------------- 控制台页面 ---------------- */
  if (typeof 路由.page === 'function') {
    try {
      路由.page({
        path: 'admin',
        kind: 'module',
        title: '修仙答题助手 · 管理控制台',
        icon: 'message-square',
        description: '题库状态 · 开关配置 · 运行统计 · 在线更新',
        module: 'webui/remote.js',
      });
    } catch (e) { ctx.logger?.warn?.('[修仙答题] page() 注册失败:', e); }
  }
  ctx.logger?.info?.('[修仙答题] 网页控制台已注册：/xiuxian/*');
  return true;
}
