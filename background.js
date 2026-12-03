/*!
 * Service Worker
 *   - 回应内容脚本的配置查询
 *   - 同步 Accept-Language 请求头改写规则
 */
importScripts('shared/rules.js');

const STORAGE_KEY = 'settings';
const HEADER_RULE_ID = 1;

const RESOURCE_TYPES = [
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object',
  'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'webtransport',
  'webbundle', 'other'
];

async function getSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  return TZRules.normalizeSettings(data ? data[STORAGE_KEY] : null);
}

/** ['en-US','en'] -> 'en-US,en;q=0.9' */
function acceptLanguageValue(list) {
  return list
    .map((lang, i) => {
      if (i === 0) return lang;
      const q = Math.max(0.1, 1 - i * 0.1).toFixed(1);
      return lang + ';q=' + q;
    })
    .join(',');
}

/**
 * 排除列表里的域名，交给 DNR 的 excludedRequestDomains。
 * IP 与通配符形式无法表达，忽略（这些站点的请求头仍会被改写）。
 */
function excludedDomains(excluded) {
  const out = [];
  const seen = new Set();
  for (const pattern of excluded || []) {
    const pat = TZRules.parsePattern(pattern);
    if (!pat) continue;
    const host = pat.host.replace(/^\*\./, '');
    if (!host || host === '*' || host.indexOf('*') >= 0) continue;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) continue;
    if (seen.has(host)) continue;
    seen.add(host);
    out.push(host);
    if (out.length >= 100) break;
  }
  return out;
}

/** 语言伪装开启时改写 Accept-Language，保持与服务端一致 */
async function syncHeaderRule() {
  const dnr = chrome.declarativeNetRequest;
  if (!dnr || typeof dnr.updateDynamicRules !== 'function') return;

  let rule = null;
  try {
    const s = await getSettings();
    const lang = s.language;
    if (s.enabled && lang && lang.enabled && lang.spoofHeader && lang.languages && lang.languages.length) {
      const condition = { urlFilter: '*', resourceTypes: RESOURCE_TYPES };
      const skip = excludedDomains(s.excluded);
      if (skip.length) condition.excludedRequestDomains = skip;
      rule = {
        id: HEADER_RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'accept-language', operation: 'set', value: acceptLanguageValue(lang.languages) }
          ]
        },
        condition
      };
    }
    await dnr.updateDynamicRules({
      removeRuleIds: [HEADER_RULE_ID],
      addRules: rule ? [rule] : []
    });
  } catch (e) {
    /* 权限缺失或规则非法时静默降级 */
  }
}

/**
 * 同步浏览器级 WebRTC 策略。
 * 这是 chrome.privacy 里的浏览器设置，作用范围是全局（无法按站点区分），
 * 也是真正能阻止 WebRTC 绕过代理泄露公网 IP 的开关。
 */
async function syncWebRTC() {
  const net = chrome.privacy && chrome.privacy.network;
  const policy = net && net.webRTCIPHandlingPolicy;
  if (!policy || typeof policy.set !== 'function') return;

  try {
    const s = await getSettings();
    const mode = s.enabled && s.webrtc ? s.webrtc.mode : 'off';
    const value = TZRules.WEBRTC_PREF[mode] || 'default';
    if (value === 'default') await policy.clear({});
    else await policy.set({ value });
  } catch (e) {
    /* 权限缺失或浏览器不支持时静默降级 */
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  if (!data || typeof data[STORAGE_KEY] === 'undefined') {
    await chrome.storage.local.set({ [STORAGE_KEY]: TZRules.DEFAULT_SETTINGS });
  } else {
    // 补齐新增字段（旧版本没有 language / fonts / webrtc）
    await chrome.storage.local.set({ [STORAGE_KEY]: TZRules.normalizeSettings(data[STORAGE_KEY]) });
  }
  syncHeaderRule();
  syncWebRTC();
});

chrome.runtime.onStartup.addListener(() => {
  syncHeaderRule();
  syncWebRTC();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  syncHeaderRule();
  syncWebRTC();
});

/** 取顶层页面地址（用于让子 frame 继承标签页的按站点规则） */
async function getTopUrl(sender) {
  if (sender.tab && sender.tab.url) return sender.tab.url;
  try {
    if (sender.tab && typeof sender.tab.id === 'number') {
      const tab = await chrome.tabs.get(sender.tab.id);
      if (tab && tab.url) return tab.url;
    }
  } catch (e) {
    /* ignore */
  }
  return sender.url || '';
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;

  if (msg.type === 'tz:get-config') {
    (async () => {
      try {
        const settings = await getSettings();
        const frameUrl = sender.url || (sender.tab && sender.tab.url) || '';
        const topUrl = await getTopUrl(sender);
        sendResponse(TZRules.resolveConfig(settings, frameUrl, topUrl));
      } catch (e) {
        sendResponse({ active: false, reason: 'error', timezone: null, language: null, fonts: null });
      }
    })();
    return true; // 异步响应
  }

  return;
});
