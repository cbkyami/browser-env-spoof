/*!
 * 设置模型与网站匹配（SW / 弹窗 / 设置页共用）
 */
(function (global) {
  'use strict';

  /** 默认屏蔽的中文字体族（简繁 + 常见开源字体） */
  const DEFAULT_FONT_FAMILIES = [
    'Microsoft YaHei', '微软雅黑',
    'Microsoft YaHei UI',
    'Microsoft YaHei Light', '微软雅黑 Light',
    'SimSun', '宋体', 'NSimSun', '新宋体',
    'SimHei', '黑体',
    'KaiTi', '楷体', 'FangSong', '仿宋',
    'DengXian', '等线',
    'Microsoft JhengHei', '微軟正黑體',
    'PingFang SC', 'PingFang TC', 'PingFang HK', '苹方', '蘋方',
    'Hiragino Sans GB', '冬青黑体',
    'STHeiti', '华文黑体', 'STXihei', '华文细黑',
    'STSong', '华文宋体', 'STKaiti', '华文楷体',
    'PMingLiU', '新細明體', 'MingLiU', '細明體', 'DFKai-SB', '標楷體', 'LiHei Pro', '儷黑 Pro',
    'Source Han Sans SC', 'Source Han Sans CN', '思源黑体', 'Noto Sans CJK SC', 'Noto Sans SC',
    'Source Han Serif SC', '思源宋体', 'Noto Serif CJK SC', 'Noto Serif SC',
    'WenQuanYi Micro Hei', '文泉驿微米黑'
  ];

  /** WebRTC 模式 -> chrome.privacy 的 webRTCIPHandlingPolicy 取值 */
  const WEBRTC_MODES = ['off', 'public-only', 'no-udp', 'block'];
  const WEBRTC_PREF = {
    off: 'default',
    'public-only': 'default_public_interface_only',
    'no-udp': 'disable_non_proxied_udp',
    block: 'disable_non_proxied_udp'
  };

  const DEFAULT_SETTINGS = {
    enabled: true,
    timezone: 'Asia/Shanghai',
    rules: [],      // [{ id, pattern, timezone, enabled }]
    excluded: [],   // ['bank.com', '*.internal.example.com']
    language: {
      enabled: false,
      languages: ['en-US', 'en'],
      spoofHeader: true
    },
    fonts: {
      enabled: false,
      families: DEFAULT_FONT_FAMILIES.slice()
    },
    webrtc: {
      mode: 'off'   // off | public-only | no-udp | block
    }
  };

  function genId() {
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function toStringList(value, fallback) {
    if (!Array.isArray(value)) return (fallback || []).slice();
    const seen = new Set();
    const out = [];
    for (const item of value) {
      if (typeof item !== 'string') continue;
      const s = item.trim();
      if (!s) continue;
      const k = s.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(s);
    }
    return out;
  }

  function normalizeSettings(raw) {
    const out = {
      enabled: true,
      timezone: DEFAULT_SETTINGS.timezone,
      rules: [],
      excluded: [],
      language: {
        enabled: false,
        languages: DEFAULT_SETTINGS.language.languages.slice(),
        spoofHeader: true
      },
      fonts: {
        enabled: false,
        families: DEFAULT_FONT_FAMILIES.slice()
      },
      webrtc: {
        mode: 'off'
      }
    };
    if (!raw || typeof raw !== 'object') return out;

    if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled;
    if (typeof raw.timezone === 'string' && raw.timezone) out.timezone = raw.timezone;

    if (Array.isArray(raw.rules)) {
      out.rules = raw.rules
        .filter((r) => r && typeof r.pattern === 'string' && r.pattern.trim())
        .map((r) => ({
          id: typeof r.id === 'string' && r.id ? r.id : genId(),
          pattern: r.pattern.trim(),
          timezone: typeof r.timezone === 'string' && r.timezone ? r.timezone : out.timezone,
          enabled: r.enabled !== false
        }));
    }

    out.excluded = toStringList(raw.excluded, []);

    // 语言
    const lang = raw.language;
    if (lang && typeof lang === 'object') {
      if (typeof lang.enabled === 'boolean') out.language.enabled = lang.enabled;
      if (typeof lang.spoofHeader === 'boolean') out.language.spoofHeader = lang.spoofHeader;
      if (Array.isArray(lang.languages)) {
        const list = toStringList(lang.languages, []);
        if (list.length) out.language.languages = list;
      }
    }

    // WebRTC
    const rtc = raw.webrtc;
    if (rtc && typeof rtc === 'object' && WEBRTC_MODES.indexOf(rtc.mode) >= 0) {
      out.webrtc.mode = rtc.mode;
    }

    // 字体
    const fonts = raw.fonts;
    if (fonts && typeof fonts === 'object') {
      if (typeof fonts.enabled === 'boolean') out.fonts.enabled = fonts.enabled;
      if (Array.isArray(fonts.families)) {
        out.fonts.families = toStringList(fonts.families, []);
      }
    }

    return out;
  }

  /** 把 "example.com/a"、"*.example.com"、"https://example.com/x" 解析成结构 */
  function parsePattern(pattern) {
    if (!pattern) return null;
    let p = String(pattern).trim();
    if (!p) return null;

    let scheme = null;
    const m = /^([a-z][a-z0-9+.-]*):\/\//i.exec(p);
    if (m) {
      scheme = m[1].toLowerCase();
      p = p.slice(m[0].length);
    }

    let path = '';
    const slash = p.indexOf('/');
    if (slash >= 0) {
      path = p.slice(slash);
      p = p.slice(0, slash);
    }

    const host = p.toLowerCase().replace(/:\d+$/, '');
    if (!host) return null;
    return { scheme, host, path };
  }

  function matchHost(patternHost, host) {
    if (!patternHost || !host) return false;
    if (patternHost === '*') return true;
    if (patternHost.startsWith('*.')) {
      const base = patternHost.slice(2);
      return host === base || host.endsWith('.' + base);
    }
    return host === patternHost || host.endsWith('.' + patternHost);
  }

  function matchPattern(pattern, url) {
    const pat = parsePattern(pattern);
    if (!pat) return false;
    let u;
    try {
      u = new URL(url);
    } catch (e) {
      return false;
    }
    if (pat.scheme && u.protocol !== pat.scheme + ':') return false;
    if (!matchHost(pat.host, u.hostname.toLowerCase())) return false;
    if (pat.path && pat.path !== '/' && pat.path !== '/*') {
      const full = u.pathname + u.search;
      if (full.indexOf(pat.path.replace(/\*$/, '')) !== 0) return false;
    }
    return true;
  }

  function isExcluded(excluded, url) {
    if (!url || !Array.isArray(excluded)) return false;
    for (let i = 0; i < excluded.length; i++) {
      if (matchPattern(excluded[i], url)) return true;
    }
    return false;
  }

  /** 匹配精度：域名越长越精确，带路径的再加分 */
  function specificity(pattern) {
    const pat = parsePattern(pattern);
    if (!pat) return -1;
    const host = pat.host.replace(/^\*\./, '');
    return host.length * 100 + (pat.path ? pat.path.length : 0);
  }

  /** 返回命中规则中最精确的一条（与规则顺序无关） */
  function findRule(rules, url) {
    if (!url || !Array.isArray(rules)) return null;
    let best = null;
    let bestScore = -1;
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      if (!r || r.enabled === false) continue;
      if (!matchPattern(r.pattern, url)) continue;
      const score = specificity(r.pattern);
      if (score > bestScore) {
        bestScore = score;
        best = r;
      }
    }
    return best;
  }

  /**
   * 计算某个 frame 实际生效的伪装配置。
   * 时区优先级：本 frame 的排除 > 本 frame 的规则 > 顶层页面排除 > 顶层规则 > 全局
   * 语言与字体为全局设置，同样受排除列表与总开关约束。
   */
  function resolveConfig(settings, frameUrl, topUrl) {
    const s = settings || DEFAULT_SETTINGS;
    const none = { active: false, timezone: null, language: null, fonts: null, webrtc: null };

    if (!s.enabled) return Object.assign({}, none, { reason: 'disabled' });

    const frame = frameUrl || '';
    const top = topUrl || frame;

    if (isExcluded(s.excluded, frame)) return Object.assign({}, none, { reason: 'excluded' });

    const language = (s.language && s.language.enabled && s.language.languages && s.language.languages.length)
      ? { languages: s.language.languages.slice(), spoofHeader: !!s.language.spoofHeader }
      : null;
    const fonts = (s.fonts && s.fonts.enabled && s.fonts.families && s.fonts.families.length)
      ? { families: s.fonts.families.slice() }
      : null;
    // 浏览器级策略是全局的，这里只负责页面级阻断（可按站点排除）
    const webrtc = (s.webrtc && s.webrtc.mode === 'block') ? 'block' : null;

    let timezone = null;
    let source = null;
    let pattern = null;

    const ownRule = findRule(s.rules, frame);
    if (ownRule) {
      timezone = ownRule.timezone;
      source = 'site';
      pattern = ownRule.pattern;
    } else if (top && top !== frame) {
      if (isExcluded(s.excluded, top)) return Object.assign({}, none, { reason: 'excluded' });
      const topRule = findRule(s.rules, top);
      if (topRule) {
        timezone = topRule.timezone;
        source = 'site';
        pattern = topRule.pattern;
      }
    }

    if (!timezone && s.timezone) {
      timezone = s.timezone;
      source = 'global';
    }

    const active = !!(timezone || language || fonts || webrtc);
    if (!active) return Object.assign({}, none, { reason: 'no-config' });

    return { active: true, timezone, language, fonts, webrtc, source, pattern };
  }

  const api = {
    DEFAULT_SETTINGS,
    DEFAULT_FONT_FAMILIES,
    WEBRTC_MODES,
    WEBRTC_PREF,
    genId,
    normalizeSettings,
    parsePattern,
    matchHost,
    matchPattern,
    specificity,
    isExcluded,
    findRule,
    resolveConfig
  };

  global.TZRules = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);
