/* ============================================================
 * lib/update.mjs —— 修仙答题助手（GF-plugin-xiuxian）自更新（零第三方依赖）
 * ------------------------------------------------------------
 * 参照「星甲娱乐」GF-plugin-xjyl 与 GF-kzt 的在线更新链路：
 *   GitHub Release 检测 → 官方签名验证 → 多下载源 → 内存解压校验
 *   → 备份 → 双目录覆盖 → 回读校验（重载由调用方负责）。
 *
 * 与 kzt 的差异：
 *   1. 仓库历史 tag 为「1.2.0」（无 v），从 v1.3.0 起带 v；签名验证 / 查版本
 *      两种格式都兼容。
 *   2. 旧版发布资产名固定为 GF-plugin-xiuxian.zip（不带版本号）；新包用
 *      GF-plugin-xiuxian-<版本>.zip，优先匹配带版本号的包。
 *   3. 包内只有 index.mjs / package.json / plugin.json 是必需文件，
 *      修仙答题助手没有 webui。
 *   4. 备份放插件目录同级的 <插件ID>.bak-*（星甲逻辑），绝不写 data 目录。
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';

export const 仓库 = '3671656786/GF-plugin-xiuxian';
export const 插件ID = 'GF-plugin-xiuxian';
export const Release接口 = `https://api.github.com/repos/${仓库}/releases/latest`;
export const 下载超时毫秒 = 90000;
export const 备份保留数 = 3;
export const 状态文件 = 'update-status.json';
export const 配置文件 = 'update-config.json';
export const 备份目录名 = '.bak-';

const 资产正则 = /^GF-plugin-xiuxian-?v?(\d+\.\d+\.\d+(?:[-.][0-9A-Za-z]+)?)\.zip$/i;
const 旧资产名 = 'gf-plugin-xiuxian.zip';

export const 下载源表 = [
  { 键: 'direct', 名: 'GitHub 直连', 拼: (u) => u, 需要资产id: false },
  { 键: 'api', 名: 'GitHub 官方 API', 拼: (u, id) => `https://api.github.com/repos/${仓库}/releases/assets/${id}`, 需要资产id: true },
  { 键: 'ghproxy', 名: 'gh-proxy 加速', 拼: (u) => `https://gh-proxy.com/${u}`, 需要资产id: false },
  { 键: 'catmak', 名: 'catmak 加速', 拼: (u) => `https://gh.catmak.name/${u}`, 需要资产id: false },
];
export const 默认源键 = 'direct';

export function 取源(键) {
  return 下载源表.find((x) => x.键 === String(键 || '')) || 下载源表.find((x) => x.键 === 默认源键);
}

/** 版本比较：a > b 返回 1，a < b 返回 -1，相等 0；忽略前导 v 与预发布后缀 */
export function 比较版本(a, b) {
  const 取段 = (v) => String(v || '0').replace(/^v/i, '').split(/[-+]/)[0].split('.').map((x) => Number(x) || 0);
  const pa = 取段(a), pb = 取段(b);
  for (let i = 0; i < 3; i += 1) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/* ------------------------------------------------------------------ HTTP */
function 请求头(额外 = {}, 令牌 = '') {
  const t = String(令牌 || '').trim();
  return {
    'User-Agent': 'xiuxian-self-update',
    Accept: 'application/vnd.github+json,application/octet-stream;q=0.9,*/*;q=0.8',
    'X-GitHub-Api-Version': '2022-11-28',
    // 填了 GitHub Token 就把认证带上：未认证 API 只有 60 次/小时，
    // 带 token 后核心额度提升到 5000 次/小时（额度以 token 所属账号计）。
    ...(t ? { Authorization: `Bearer ${t}` } : {}),
    ...额外,
  };
}

async function 取JSON用fetch(url, 头, 超时毫秒) {
  const ctrl = new AbortController();
  const 计时 = setTimeout(() => ctrl.abort(), 超时毫秒);
  try {
    const res = await fetch(url, { headers: 头, redirect: 'follow', signal: ctrl.signal });
    if (!res.ok) return { ok: false, 状态: res.status, 原因: `HTTP ${res.status}` };
    return { ok: true, json: JSON.parse(await res.text()) };
  } catch (e) {
    return { ok: false, 原因: String((e && e.message) || e) };
  } finally {
    clearTimeout(计时);
  }
}

function 取JSON用模块(url, 头, 超时毫秒, 层数 = 0) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch { resolve({ ok: false, 原因: '地址不合法' }); return; }
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.get(url, { headers: 头, timeout: 超时毫秒 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (层数 >= 5) { resolve({ ok: false, 原因: '重定向过多' }); return; }
        resolve(取JSON用模块(new URL(res.headers.location, url).toString(), 头, 超时毫秒, 层数 + 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        resolve({ ok: false, 状态: res.statusCode, 原因: `HTTP ${res.statusCode}` });
        return;
      }
      let 文 = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { 文 += d; });
      res.on('end', () => {
        try { resolve({ ok: true, json: JSON.parse(文) }); }
        catch (e) { resolve({ ok: false, 原因: `JSON 解析失败：${e.message}` }); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('超时')));
    req.on('error', (e) => resolve({ ok: false, 原因: String((e && e.message) || e) }));
  });
}

async function 取JSON(url, 头 = 请求头(), 超时毫秒 = 15000) {
  const a = await 取JSON用fetch(url, 头, 超时毫秒);
  if (a.ok) return a;
  const b = await 取JSON用模块(url, 头, 超时毫秒);
  return b.ok ? b : a;
}

/* -------------------------------------------------------------- 签名验证 */
const 官方账号 = 仓库.split('/')[0];
const 官方邮箱 = '3671656786@qq.com';

/**
 * 验证 Release 对应 commit 的 GitHub 签名。
 * "官方" = GitHub 验签通过（verified + reason=valid）且提交作者是仓库主人。
 * 兼容 v1.3.0 与历史 1.2.0 两种 tag 写法。
 */
export async function 验证官方签名(版本, 令牌 = '') {
  const tag = String(版本 || '').replace(/^v/i, '');
  const 地址组 = [
    `https://api.github.com/repos/${仓库}/commits/v${tag}`,
    `https://api.github.com/repos/${仓库}/commits/${tag}`,
  ];
  let r = { ok: false, 状态: 404, 原因: 'tag 不存在' };
  for (const url of 地址组) {
    r = await 取JSON(url, 请求头({}, 令牌));
    if (r.ok) break;
    if (r.状态 !== 404) break;
  }
  if (!r.ok) {
    return {
      官方已验证: false,
      已验证: false,
      原因: `签名信息获取失败（${r.状态 ? 'HTTP ' + r.状态 : r.原因}）`,
      提交: '',
      作者登录: '',
      作者邮箱: '',
    };
  }
  const c = r.json && typeof r.json === 'object' ? r.json : {};
  const v = c.commit && c.commit.verification ? c.commit.verification : {};
  const 已验证 = v.verified === true && String(v.reason || '') === 'valid';
  const payload = String(v.payload || '');
  const 邮箱 = (payload.match(/^author .* <([^>]+)>/m) || [])[1] || '';
  const 作者登录 = String((c.author && c.author.login) || '');
  const 作者匹配 = 邮箱 === 官方邮箱 || 作者登录 === 官方账号;
  const 官方已验证 = 已验证 && 作者匹配;
  const 原因 = 官方已验证
    ? `GitHub 已验证官方签名（提交 ${String(c.sha || '').slice(0, 7)}，作者 ${作者登录 || 邮箱}）`
    : !已验证
      ? `提交未通过 GitHub 验签（reason=${String(v.reason || '未知')}），无法确认包出自官方`
      : `签名虽通过 GitHub 验签，但作者 ${作者登录 || 邮箱 || '未知'} 不是官方账号 ${官方账号}`;
  return {
    官方已验证,
    已验证,
    原因,
    提交: String(c.sha || ''),
    作者登录,
    作者邮箱: 邮箱,
    验证时间: String(v.verified_at || ''),
  };
}

/* -------------------------------------------------------------- 版本检测 */
const 信息缓存 = new Map();
const 缓存毫秒 = 5 * 60 * 1000;
export function 清空发布缓存() { 信息缓存.clear(); }

/** 查 GitHub API 额度：前端据此显示「核心 4967/5000」这样的实时数字 */
export async function 查额度(令牌 = '') {
  const r = await 取JSON('https://api.github.com/rate_limit', 请求头({}, 令牌), 10000);
  if (!r.ok) return { ok: false, 原因: `额度查询失败：${r.状态 ? 'HTTP ' + r.状态 : r.原因}` };
  const 资源 = r.json?.resources || {};
  const 核 = 资源.core || {}, 搜 = 资源.search || {};
  return {
    ok: true,
    核心剩余: Number(核.remaining) || 0,
    核心上限: Number(核.limit) || 0,
    搜索剩余: Number(搜.remaining) || 0,
    搜索上限: Number(搜.limit) || 0,
    重置时间: Number(核.reset) || 0,
    已认证: !!String(令牌 || '').trim(),
  };
}

/** 查 Release；tag 为空 = 最新版；缓存 5 分钟，避免控制台轮询打爆 GitHub API */
export async function 查发布(tag = '', 令牌 = '') {
  const 版本键 = String(tag || '').replace(/^v/i, '');
  const 键 = 版本键 || '__latest__';
  const 旧 = 信息缓存.get(键);
  // 令牌换了要重新查：额度与可见性都随认证状态变化
  if (旧 && 旧.令牌 === 令牌 && Date.now() - 旧.时间 < 缓存毫秒) return 旧.结果;

  const 地址组 = 版本键
    ? [
        `https://api.github.com/repos/${仓库}/releases/tags/v${版本键}`,
        `https://api.github.com/repos/${仓库}/releases/tags/${版本键}`,
      ]
    : [Release接口];
  let r = { ok: false, 状态: 404, 原因: 'tag 不存在' };
  for (const url of 地址组) {
    r = await 取JSON(url, 请求头({}, 令牌));
    if (r.ok) break;
    if (r.状态 !== 404) break;
  }
  if (!r.ok) {
    return {
      ok: false,
      原因: r.状态 === 404
        ? `GitHub 上没有 v${版本键 || ''} 这个版本`
        : `检查更新失败：${r.原因}（若开着代理，请把 github.com / api.github.com 设为直连）`,
    };
  }
  const j = r.json;
  if (!j || !j.tag_name) return { ok: false, 原因: 'GitHub 返回的 Release 没有版本号' };
  const 版本号 = String(j.tag_name).replace(/^v/i, '');
  const 资产列表 = Array.isArray(j.assets) ? j.assets : [];
  let 资产 = 资产列表.find((a) => 资产正则.test(String(a.name || '')));
  if (!资产) 资产 = 资产列表.find((a) => String(a.name || '').toLowerCase() === 旧资产名);
  if (!资产) return { ok: false, 原因: `Release v${版本号} 里没有 GF-plugin-xiuxian-*.zip 发布包` };

  const 签名 = await 验证官方签名(版本号, 令牌);
  const 结果 = {
    ok: true,
    版本: 版本号,
    标题: String(j.name || j.tag_name || ''),
    发布时间: String(j.published_at || ''),
    说明: String(j.body || ''),
    zip名: String(资产.name),
    资产id: Number(资产.id) || 0,
    下载地址: String(资产.browser_download_url || ''),
    资产大小: Number(资产.size) || 0,
    页面: String(j.html_url || ''),
    签名,
  };
  信息缓存.set(键, { 时间: Date.now(), 令牌, 结果 });
  return 结果;
}

/* ------------------------------------------------------------------ 下载 */
/**
 * 下载进度回调：百分比 35–64（下载阶段）。
 * 修复另外插件的「卡进度」坑：
 *   ① 无 content-length 时不再直接 return（会卡在 35%），按已收字节做乐观估算并爬升；
 *   ② 百分比上限 63%，留 64% 给下载完成，避免完成后跳变。
 */
function 报下载进度(回调, 已收, 总计) {
  if (typeof 回调 !== 'function') return;
  const kb = (已收 / 1024).toFixed(0);
  if (总计) {
    const 比 = Math.min(1, 已收 / 总计);
    回调(35 + Math.round(比 * 28), `正在下载更新包：${Math.round(比 * 100)}%（${kb} / ${(总计 / 1024).toFixed(0)} KB）`);
  } else {
    // 没有总长度：按已收字节乐观估算（每 64KB 约 1%，封顶 62%），至少显示字节数让用户知道在动
    const 估算 = Math.min(62, 35 + Math.floor(已收 / (64 * 1024)));
    回调(估算, `正在下载更新包：已收 ${kb} KB（服务器未返回总大小）`);
  }
}

async function 下载用fetch(url, 头, 超时毫秒, 进度) {
  const ctrl = new AbortController();
  const 计时 = setTimeout(() => ctrl.abort(), 超时毫秒);
  try {
    const res = await fetch(url, { headers: 头, redirect: 'follow', signal: ctrl.signal });
    if (!res.ok) return { ok: false, 原因: `HTTP ${res.status}` };
    const 总计 = Number(res.headers.get('content-length')) || 0;
    let buf;
    if (总计 && res.body && typeof res.body.getReader === 'function') {
      // 流式读取，逐块上报真实进度（不再等 arrayBuffer 一次性结束）
      const 读 = res.body.getReader(), 块 = [];
      let 已收 = 0;
      for (;;) {
        const { done, value } = await 读.read();
        if (done) break;
        块.push(Buffer.from(value));
        已收 += value.length;
        报下载进度(进度, 已收, 总计);
      }
      buf = Buffer.concat(块);
    } else {
      buf = Buffer.from(await res.arrayBuffer());
      报下载进度(进度, buf.length, buf.length);
    }
    if (buf.length < 1024) return { ok: false, 原因: `内容过小（${buf.length} 字节）` };
    return { ok: true, 内容: buf, 通道: 'fetch' };
  } catch (e) {
    return { ok: false, 原因: String((e && e.message) || e) };
  } finally {
    clearTimeout(计时);
  }
}

function 下载用模块(url, 头, 超时毫秒, 层数 = 0, 进度) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch { resolve({ ok: false, 原因: '地址不合法' }); return; }
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.get(url, { headers: 头, timeout: 超时毫秒 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (层数 >= 5) { resolve({ ok: false, 原因: '重定向过多' }); return; }
        resolve(下载用模块(new URL(res.headers.location, url).toString(), 头, 超时毫秒, 层数 + 1, 进度));
        return;
      }
      if (res.statusCode !== 200) { res.resume(); resolve({ ok: false, 原因: `HTTP ${res.statusCode}` }); return; }
      const 块 = [];
      const 总计 = Number(res.headers['content-length']) || 0;
      let 已收 = 0;
      res.on('data', (d) => { 块.push(d); 已收 += d.length; 报下载进度(进度, 已收, 总计); });
      res.on('end', () => {
        const buf = Buffer.concat(块);
        if (buf.length < 1024) { resolve({ ok: false, 原因: `内容过小（${buf.length} 字节）` }); return; }
        resolve({ ok: true, 内容: buf, 通道: 'https' });
      });
    });
    req.on('timeout', () => req.destroy(new Error('下载超时')));
    req.on('error', (e) => resolve({ ok: false, 原因: String((e && e.message) || e) }));
  });
}

async function 下载单源(源, 发布, 令牌 = '', 进度) {
  if (源.需要资产id && !发布.资产id) return { ok: false, 原因: '该源需要资产 id，但 Release 没有提供' };
  const url = 源.拼(发布.下载地址, 发布.资产id);
  const 头 = 请求头(源.需要资产id ? { Accept: 'application/octet-stream' } : {}, 令牌);
  const a = await 下载用fetch(url, 头, 下载超时毫秒, 进度);
  if (a.ok) return { ...a, 源: 源.名 };
  const b = await 下载用模块(url, 头, 下载超时毫秒, 0, 进度);
  return b.ok ? { ...b, 源: 源.名 } : { ok: false, 原因: a.原因, 源: 源.名 };
}

/** 顺序降级：首选源不通就换下一个，并把试过的源如实回报 */
export async function 下载zip(源键, 发布, 令牌 = '', 进度) {
  const 首选 = 取源(源键);
  const 顺序 = [首选, ...下载源表.filter((x) => x.键 !== 首选.键)];
  const 试过 = [];
  for (const 源 of 顺序) {
    const r = await 下载单源(源, 发布, 令牌, 进度);
    if (r.ok) {
      return {
        ok: true,
        内容: r.内容,
        源: 源.名,
        源键: 源.键,
        通道: r.通道,
        换过源: 源.键 !== 首选.键,
        提示: 源.键 !== 首选.键 ? `首选源「${首选.名}」不可用，已改用「${源.名}」` : '',
        试过,
      };
    }
    试过.push({ 源: 源.名, 原因: String(r.原因 || '').slice(0, 60) });
  }
  return { ok: false, 原因: `所有下载源都失败：\n${试过.map((x) => `· ${x.源}：${x.原因}`).join('\n')}`, 试过 };
}

/* ------------------------------------------------------------------ 解压 */
const EOCD签名 = 0x06054b50;
const 中央目录签名 = 0x02014b50;
const 本地头签名 = 0x04034b50;

function 找EOCD(buf) {
  const 起点 = Math.max(0, buf.length - 66000);
  for (let i = buf.length - 22; i >= 起点; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD签名) return i;
  }
  return -1;
}

/** 解压 zip 到内存 Map<相对路径, Buffer>；只支持 Stored(0) / Deflate(8) */
export function 解压到内存(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) return { ok: false, 原因: '文件太短，不是有效的 zip' };
  const eocd = 找EOCD(buf);
  if (eocd < 0) return { ok: false, 原因: '找不到 zip 中央目录结尾，包可能损坏' };
  const 条目数 = buf.readUInt16LE(eocd + 10);
  const 目录大小 = buf.readUInt32LE(eocd + 12);
  const 目录偏移 = buf.readUInt32LE(eocd + 16);
  if (目录偏移 + 目录大小 > buf.length) return { ok: false, 原因: 'zip 中央目录偏移越界' };

  const 原始 = [];
  let p = 目录偏移;
  for (let i = 0; i < 条目数; i += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 中央目录签名) break;
    const 方式 = buf.readUInt16LE(p + 10);
    const 压缩大小 = buf.readUInt32LE(p + 20);
    const 原始大小 = buf.readUInt32LE(p + 24);
    const 名长 = buf.readUInt16LE(p + 28);
    const 扩长 = buf.readUInt16LE(p + 30);
    const 注长 = buf.readUInt16LE(p + 32);
    const 本地偏移 = buf.readUInt32LE(p + 42);
    let 名 = buf.slice(p + 46, p + 46 + 名长).toString('utf8').replace(/\\/g, '/').replace(/^\.\//, '');
    p += 46 + 名长 + 扩长 + 注长;

    if (!名 || 名.endsWith('/')) continue;
    if (名.includes('..') || path.isAbsolute(名) || /^[A-Za-z]:/.test(名)) continue;
    if (原始大小 > 200 * 1024 * 1024) return { ok: false, 原因: `zip 内含超大文件：${名}` };
    if (本地偏移 + 30 > buf.length || buf.readUInt32LE(本地偏移) !== 本地头签名) {
      return { ok: false, 原因: `本地头校验失败：${名}` };
    }
    const 本地名长 = buf.readUInt16LE(本地偏移 + 26);
    const 本地扩长 = buf.readUInt16LE(本地偏移 + 28);
    const 起点 = 本地偏移 + 30 + 本地名长 + 本地扩长;
    const 数据 = buf.slice(起点, 起点 + 压缩大小);
    try {
      const 内容 = 方式 === 0 ? Buffer.from(数据) : 方式 === 8 ? zlib.inflateRawSync(数据) : null;
      if (!内容) return { ok: false, 原因: `不支持的压缩方式 ${方式}（${名}）` };
      原始.push([名, 内容]);
    } catch (e) {
      return { ok: false, 原因: `解压失败：${名}（${e.message}）` };
    }
  }
  if (!原始.length) return { ok: false, 原因: 'zip 里没有可解压的文件' };

  // 兼容带顶层 GF-plugin-xiuxian/ 的包；只有全部文件共享这一层时才剥
  const 前缀 = 原始.every(([名]) => 名.split('/').length > 1 && 名.split('/')[0].toLowerCase() === 插件ID.toLowerCase())
    ? `${插件ID}/`
    : '';
  const 条目 = new Map();
  for (const [名, 内容] of 原始) {
    const 相对 = 前缀 ? 名.slice(前缀.length) : 名;
    if (!相对 || 相对.includes('..')) continue;
    条目.set(相对, 内容);
  }
  if (!条目.size) return { ok: false, 原因: '剥掉顶层目录后 zip 是空的' };
  return { ok: true, 条目, 剥掉前缀: 前缀 || void 0 };
}

/** 包体校验：关键文件齐全 + 版本号与 Release 标注一致 */
export function 校验包(条目, 期望版本) {
  // 必需文件包含全部运行期 import 的模块。v1.1.2 曾因发布白名单漏了 lib/reply.mjs，
  // 而这里只校验三个基础文件，导致坏包通过校验、安装后模块加载失败——故加严。
  const 必需 = [
    'index.mjs', 'package.json', 'plugin.json',
    'lib/bank.mjs', 'lib/extract.mjs', 'lib/session.mjs', 'lib/config.mjs',
    'lib/state.mjs', 'lib/core.mjs', 'lib/commands.mjs', 'lib/hooks.mjs',
    'lib/ui.mjs', 'lib/reply.mjs', 'lib/update.mjs', 'lib/update-commands.mjs',
    'lib/web-console.mjs', 'webui/remote.js',
  ];
  for (const 文件 of 必需) {
    if (!条目.get(文件)) return { ok: false, 原因: `压缩包里缺少 ${文件}，不是有效的修仙答题助手插件包` };
  }
  let 版本 = '';
  try {
    版本 = String(JSON.parse(条目.get('package.json').toString('utf8')).version || '');
  } catch {
    return { ok: false, 原因: 'package.json 解析失败，已放弃安装' };
  }
  if (期望版本 && 版本 !== String(期望版本).replace(/^v/i, '')) {
    return { ok: false, 原因: `包内版本（${版本}）与 Release 标注（${期望版本}）不一致，已放弃` };
  }
  return { ok: true, 版本 };
}

/* ------------------------------------------------------------ 状态 / 备份 */
function 读JSON(文件, 兜底) {
  try {
    if (!fs.existsSync(文件)) return 兜底;
    return JSON.parse(fs.readFileSync(文件, 'utf8'));
  } catch { return 兜底; }
}
function 写JSON(文件, 数据) {
  fs.mkdirSync(path.dirname(文件), { recursive: true });
  fs.writeFileSync(文件, `${JSON.stringify(数据, null, 2)}\n`, 'utf8');
}

export function 读状态(dataPath) {
  const raw = 读JSON(path.join(String(dataPath || ''), 状态文件), {});
  return raw && typeof raw === 'object' ? raw : {};
}
export function 写状态(dataPath, patch) {
  const next = { ...读状态(dataPath), ...(patch || {}) };
  // 进度对象：前端「在线更新」页轮询 /update/progress 实时显示
  if (patch && patch.进度 !== undefined) {
    const p = patch.进度 || {};
    next.进度 = {
      百分比: Math.max(0, Math.min(100, Number(p.百分比) || 0)),
      阶段: String(p.阶段 || next.阶段 || ''),
      说明: String(p.说明 || ''),
      时间: Number(p.时间) || Date.now(),
    };
  }
  写JSON(path.join(String(dataPath || ''), 状态文件), next);
  return next;
}

/** 供网页控制台轮询的进度快照 */
export function 读进度(dataPath) {
  const s = 读状态(dataPath);
  const p = s.进度 || {};
  return {
    进行中: !!s.进行中,
    阶段: s.阶段 || '',
    百分比: Number(p.百分比) || 0,
    说明: p.说明 || '',
    错误: s.错误 || '',
    开始时间: Number(s.开始时间) || 0,
    更新时间: Number(p.时间) || 0,
    当前版本: s.当前版本 || '',
    最新版本: s.最新版本 || '',
  };
}
export function 读更新配置(dataPath) {
  const raw = 读JSON(path.join(String(dataPath || ''), 配置文件), {});
  return raw && typeof raw === 'object' ? raw : {};
}
export function 写更新配置(dataPath, patch) {
  const next = { ...读更新配置(dataPath), ...(patch || {}) };
  写JSON(path.join(String(dataPath || ''), 配置文件), next);
  return next;
}

export function 读包版本(dir) {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version || '');
  } catch { return ''; }
}

/** 当前运行版本：优先插件目录的 package.json，回退 ctx 传入的常量 */
export function 当前版本(ctx, 兜底 = '') {
  const dir = String(ctx?.pluginPath || '').trim();
  const v = dir ? 读包版本(dir) : '';
  return v || String(兜底 || '');
}

/**
 * 备份放插件目录同级（星甲逻辑）：<父目录>/<插件目录名>.bak-<时间戳>-<随机>。
 * 绝不写 data 目录（用户明确要求），也不在插件目录内部建子目录（会被当成插件资源）。
 */
export function 备份目录(dir) {
  const 目标目录 = String(dir || '').trim();
  if (!目标目录 || !fs.existsSync(目标目录)) return { ok: false, 原因: '插件目录不存在，无法备份' };
  const 父 = path.dirname(目标目录);
  const 名 = path.basename(目标目录);
  // 带随机后缀：同一秒备份安装源与运行副本时不会互相覆盖
  const 戳 = `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${Math.random().toString(16).slice(2, 6)}`;
  const 目标 = path.join(父, `${名}${备份目录名}${戳}`);
  try {
    fs.cpSync(目标目录, 目标, { recursive: true, force: true });
  } catch (e) {
    return { ok: false, 原因: `备份失败：${e.message}`, 路径: 目标 };
  }
  try {
    const 旧 = fs.readdirSync(父).filter((x) => x.startsWith(`${名}${备份目录名}`)).sort();
    while (旧.length > 备份保留数) fs.rmSync(path.join(父, 旧.shift()), { recursive: true, force: true });
  } catch { /* 清理旧备份失败不影响本次更新 */ }
  return { ok: true, 路径: 目标 };
}

/** 逐文件覆盖，不删除本地多余文件（data/、日志、备份都不在覆盖范围内） */
export function 覆盖安装(条目, 目录组) {
  let 写了 = 0;
  const 明细 = [];
  for (const 目录 of 目录组) {
    let n = 0;
    for (const [名, 内容] of 条目) {
      const 目标 = path.join(目录, 名);
      const 相对 = path.relative(目录, 目标);
      if (相对.startsWith('..') || path.isAbsolute(相对)) continue;
      fs.mkdirSync(path.dirname(目标), { recursive: true });
      fs.writeFileSync(目标, 内容);
      n += 1;
    }
    写了 += n;
    明细.push({ 目录, 文件数: n, 回读版本: 读包版本(目录) });
  }
  return { ok: true, 写了, 明细 };
}

/**
 * 从 ctx 推导安装源目录 plugins/<插件ID>（星甲「取源目录」同款四重兜底）。
 * 宿主重载时会从这个目录强制覆盖 plugins_two/<账号>/<插件ID> 运行副本，
 * 所以在线更新必须把它和运行副本一起写，否则重载后会被旧文件覆盖回去。
 * 只找到运行副本时返回空串，让调用方明确报错，而不是假装成功。
 */
export function 解析安装源目录(ctx) {
  const 运行 = String(ctx?.pluginPath || '').trim();
  const 候选 = [];
  const 加 = (p) => {
    const s = String(p || '').trim();
    if (s && !候选.some((x) => path.resolve(x) === path.resolve(s))) 候选.push(s);
  };
  // ① 框架项目根：最可靠，安装源恒等于 <root>/plugins/<插件ID>
  const 根 = String(ctx?.frameworkEnv?.projectRoot || '').trim();
  if (根) 加(path.join(根, 'plugins', 插件ID));
  // ② pluginManager.getPluginPath()（多账号宿主可能没有这个方法）
  try {
    const pm = ctx?.pluginManager;
    const base = pm && typeof pm.getPluginPath === 'function' ? String(pm.getPluginPath() || '') : '';
    if (base) 加(path.join(base, 插件ID));
  } catch { /* ignore */ }
  // ③ 从运行副本反推：plugins_two/<账号>/<插件ID> → plugins/<插件ID>（账号段要去掉）
  //    跨平台：先把路径 resolve 成绝对路径，再用 path.dirname 逐级上溯，
  //    绝对不能用 split(/[\\/]+/).join(path.sep) 手动重组——那样会丢掉 Linux 的根「/」，
  //    把 /home/x/plugins_two/... 变成相对路径 home/x/plugins/...，Ubuntu 上找不到安装源。
  if (运行) {
    const 绝对 = path.resolve(运行);
    // 逐级上溯收集每一级目录（含根），用 basename 比对，不依赖分隔符
    const 祖先 = [];
    let 游标 = 绝对;
    for (let n = 0; n < 32; n += 1) {
      祖先.push({ 路径: 游标, 名: path.basename(游标) });
      const 父 = path.dirname(游标);
      if (父 === 游标) break;  // 到根（Windows 盘符根 / Linux /）
      游标 = 父;
    }
    const iTwo = 祖先.findIndex((x) => x.名 === 'plugins_two');
    if (iTwo >= 0) {
      // 祖先[iTwo].路径 = .../plugins_two，其父即项目根
      const 根路径 = path.dirname(祖先[iTwo].路径);
      for (const id of [插件ID, path.basename(绝对)]) {
        if (id) 加(path.join(根路径, 'plugins', id));
      }
    } else {
      const iP = 祖先.findIndex((x) => x.名 === 'plugins');
      // ④ 运行副本本身就在 plugins/<插件ID> 下（宿主没有多账号机制）
      if (iP === 1) 加(绝对);  // 祖先[0]=插件目录, 祖先[1]=plugins
    }
  }
  for (const dir of 候选) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
  }
  return '';
}

/**
 * 执行更新：签名门禁 → 查版本 → 下载 → 校验 → 备份 → 覆盖 → 回读。
 * 不含重载：调用方要先发完状态消息，再调 ctx.pluginManager.reloadPlugin。
 */
export async function 执行更新({ 插件目录, 安装源目录, dataPath, 目标版本 = '', 源键 = 默认源键, 允许无签名 = false, 令牌 = '' }) {
  const 置状态 = (patch) => 写状态(dataPath, patch);
  // 阻塞阶段（解压/备份/写入）前让出事件循环，否则前端 /update/progress 轮询排在后面，
  // 进度条看起来卡死（另外插件的坑）。setImmediate 让出一轮即可。
  const 让出 = () => new Promise((r) => setImmediate(r));
  const 开始 = Date.now();
  try {
    置状态({ 阶段: '检查版本', 进行中: true, 错误: '', 开始时间: 开始, 进度: { 百分比: 5, 阶段: '检查版本', 说明: '正在连接 GitHub 检查最新版本…' } });

    // 签名门禁：官方签名通过 → 直接装；否则必须用户显式同意承担风险
    const 查预览 = await 查发布(目标版本, 令牌);
    if (!查预览.ok) throw Object.assign(new Error(查预览.原因), { 阶段: '检查版本' });
    const 签名 = 查预览.签名 || await 验证官方签名(查预览.版本, 令牌);
    if (!签名.官方已验证 && !允许无签名) {
      const 原因 = `${签名.原因}。如仍要安装，请发「答题确认更新#风险」表示已知风险。`;
      const 结果 = { ok: false, 阶段: '签名验证', 需要风险确认: true, 原因, 签名 };
      写状态(dataPath, { 阶段: '失败', 进行中: false, 错误: `【签名验证】${原因}`, 签名, 最后结果: 结果, 完成时间: Date.now(), 进度: { 百分比: 100, 阶段: '失败', 说明: 原因 } });
      return 结果;
    }
    置状态({ 阶段: '签名验证', 签名, 风险已确认: !签名.官方已验证 && 允许无签名, 进度: { 百分比: 20, 阶段: '签名验证', 说明: 签名.官方已验证 ? '官方签名已验证' : '签名未通过，已按风险确认继续' } });

    const 查 = 查预览;
    if (目标版本 && 查.版本 !== String(目标版本).replace(/^v/i, '')) {
      throw Object.assign(new Error(`版本不匹配（想要 v${目标版本}，GitHub 返回 v${查.版本}）`), { 阶段: '检查版本' });
    }
    // 每次更新都必须升版本号：同源同版本重装、降级都在入口拦下
    const 安装源路径 = String(安装源目录 || '').trim();
    const 当前 = 读包版本(安装源路径 && fs.existsSync(安装源路径) ? 安装源路径 : 插件目录);
    if (当前 && 比较版本(查.版本, 当前) <= 0) {
      throw Object.assign(
        new Error(`目标版本 v${查.版本} 不高于当前版本 v${当前}；每次更新都必须升版本号`),
        { 阶段: '版本检查' }
      );
    }

    置状态({ 阶段: '下载', 最新版本: 查.版本, 进度: { 百分比: 35, 阶段: '下载', 说明: `正在从${源键}下载 v${查.版本} 更新包…` } });
    // 下载阶段实时上报字节进度（35%→63%），前端不再卡在下载态。
    // 单调包装：多源降级/重试时进度只前进不后退，避免进度条倒退看起来像卡住。
    let 上次下载百分比 = 35;
    const 下 = await 下载zip(源键, 查, 令牌, (百分比, 说明) => {
      const 单调 = Math.max(上次下载百分比, Math.min(63, Number(百分比) || 35));
      上次下载百分比 = 单调;
      置状态({ 阶段: '下载', 进度: { 百分比: 单调, 阶段: '下载', 说明 } });
    });
    if (!下.ok) throw Object.assign(new Error(下.原因), { 阶段: '下载' });

    置状态({ 阶段: '校验', 进度: { 百分比: 65, 阶段: '校验', 说明: '正在解压并校验包完整性…' } });
    await 让出();
    const 解 = 解压到内存(下.内容);
    if (!解.ok) throw Object.assign(new Error(解.原因), { 阶段: '解压' });
    const 校 = 校验包(解.条目, 查.版本);
    if (!校.ok) throw Object.assign(new Error(校.原因), { 阶段: '校验' });

    const 目录组 = [];
    const src = String(安装源目录 || '').trim();
    const run = String(插件目录 || '').trim();
    if (!run || !fs.existsSync(run)) throw Object.assign(new Error('插件目录不存在，无法更新'), { 阶段: '备份' });
    if (src && fs.existsSync(src) && path.resolve(src) !== path.resolve(run)) 目录组.push(src);
    目录组.push(run);

    const 旧版本 = 读包版本(src && fs.existsSync(src) ? src : run);

    置状态({ 阶段: '备份', 进度: { 百分比: 75, 阶段: '备份', 说明: '正在备份当前插件目录…' } });
    await 让出();
    const 备份 = [];
    for (const dir of 目录组) {
      const b = 备份目录(dir, dataPath);
      if (!b.ok) throw Object.assign(new Error(`${b.原因}（${dir}）`), { 阶段: '备份' });
      备份.push({ 目录: dir, 路径: b.路径 });
    }

    置状态({ 阶段: '安装', 进度: { 百分比: 85, 阶段: '安装', 说明: '正在写入安装源与运行副本…' } });
    await 让出();
    const 写 = 覆盖安装(解.条目, 目录组);
    const 没对上 = 写.明细.filter((x) => x.回读版本 !== 校.版本);
    if (没对上.length) {
      throw Object.assign(
        new Error(`写入后版本没对上（期望 v${校.版本}，实际 ${没对上.map((x) => `${x.目录}:v${x.回读版本 || '未知'}`).join(' / ')}）；备份在插件同级 .bak-* 目录`),
        { 阶段: '回读校验' }
      );
    }

    const 结果 = {
      ok: true,
      旧版本,
      新版本: 校.版本,
      标题: 查.标题,
      页面: 查.页面,
      说明: 查.说明,
      下载源: 下.源,
      换过源: !!下.换过源,
      源提示: 下.提示 || '',
      试过: 下.试过 || [],
      写了: 写.写了,
      明细: 写.明细,
      备份,
      签名,
      风险已确认: !签名.官方已验证 && 允许无签名,
      耗时毫秒: Date.now() - 开始,
    };
    置状态({
      阶段: '完成',
      进行中: false,
      进度: { 百分比: 100, 阶段: '完成', 说明: `已更新到 v${校.版本}` },
      当前版本: 校.版本,
      最新版本: 校.版本,
      签名,
      最后结果: 结果,
      错误: '',
      完成时间: Date.now(),
    });
    return 结果;
  } catch (e) {
    const 阶段 = String((e && e.阶段) || '更新');
    const 原因 = String((e && e.message) || e);
    const 结果 = { ok: false, 阶段, 原因, 备份位置: '插件目录同级的 .bak-* 目录' };
    写状态(dataPath, { 阶段: '失败', 进行中: false, 最后结果: 结果, 错误: `【${阶段}】${原因}`, 完成时间: Date.now(), 进度: { 百分比: 100, 阶段: '失败', 说明: 原因 } });
    return 结果;
  }
}
