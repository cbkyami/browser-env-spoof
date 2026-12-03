/*!
 * 页面主世界补丁 (MAIN world, document_start)
 *
 * 三项能力，共用一次配置下发：
 *   1. 时区：重写 Date / Intl.DateTimeFormat
 *   2. 语言：重写 navigator.language(s) 与 Intl 默认区域
 *   3. 字体：拦截 canvas / OffscreenCanvas 的宽度探测与 document.fonts.check
 *
 * 不修改系统时间；不使用 chrome.debugger / CDP，因此没有调试横幅。
 */
(() => {
  'use strict';

  if (window.__tzovShimInstalled__) return;
  window.__tzovShimInstalled__ = true;

  const NativeDate = window.Date;
  const NativeIntl = window.Intl;
  const NativeDTF = NativeIntl && NativeIntl.DateTimeFormat;
  if (!NativeDTF || !NativeDate) return;

  const proto = NativeDate.prototype;

  /* ================================================================== *
   * 状态
   * ================================================================== */
  let target = null;        // IANA 时区；null = 不覆盖
  let targetLocale = null;  // 语言标签，如 en-US
  let langList = null;      // 冻结的语言数组（与原生一样返回同一实例）
  let fontSet = null;       // Set<string> 小写字体族名；null = 不屏蔽

  /* ================================================================== *
   * 原生方法引用
   * ================================================================== */
  const N = {
    getTime: proto.getTime,
    getFullYear: proto.getFullYear,
    getMonth: proto.getMonth,
    getDate: proto.getDate,
    getDay: proto.getDay,
    getHours: proto.getHours,
    getMinutes: proto.getMinutes,
    getSeconds: proto.getSeconds,
    getYear: proto.getYear,
    getTimezoneOffset: proto.getTimezoneOffset,
    setTime: proto.setTime,
    setFullYear: proto.setFullYear,
    setMonth: proto.setMonth,
    setDate: proto.setDate,
    setHours: proto.setHours,
    setMinutes: proto.setMinutes,
    setSeconds: proto.setSeconds,
    setMilliseconds: proto.setMilliseconds,
    toString: proto.toString,
    toDateString: proto.toDateString,
    toTimeString: proto.toTimeString,
    toLocaleString: proto.toLocaleString,
    toLocaleDateString: proto.toLocaleDateString,
    toLocaleTimeString: proto.toLocaleTimeString
  };

  const SETTER_MAP = {
    setFullYear: 'setUTCFullYear',
    setMonth: 'setUTCMonth',
    setDate: 'setUTCDate',
    setHours: 'setUTCHours',
    setMinutes: 'setUTCMinutes',
    setSeconds: 'setUTCSeconds',
    setMilliseconds: 'setUTCMilliseconds'
  };

  /* ================================================================== *
   * 时区：格式化器与工具函数
   * ================================================================== */
  const fmtCache = new Map();
  let memoKey = null;
  let memoVal = null;
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function getFmt(tz) {
    let f = fmtCache.get(tz);
    if (f) return f;
    const mk = (extra) => new NativeDTF('en-US', Object.assign({ timeZone: tz }, extra));
    f = {
      parts: mk({
        hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      }),
      // 原生 toString 的括号内时区名跟随浏览器区域设置，故不加 locale
      zoneLong: new NativeDTF(undefined, { timeZone: tz, timeZoneName: 'long' })
    };
    fmtCache.set(tz, f);
    return f;
  }

  /** 时间戳 -> 目标时区的墙上时间 */
  function tzParts(t) {
    if (t === memoKey && memoVal) return memoVal;
    const raw = getFmt(target).parts.formatToParts(t);
    let y = 0, mo = 0, d = 1, h = 0, mi = 0, s = 0;
    for (let i = 0; i < raw.length; i++) {
      const type = raw[i].type;
      const v = +raw[i].value;
      if (type === 'year') y = v;
      else if (type === 'month') mo = v - 1;
      else if (type === 'day') d = v;
      else if (type === 'hour') h = v % 24;
      else if (type === 'minute') mi = v;
      else if (type === 'second') s = v;
    }
    const out = { y, mo, d, h, mi, s, ms: ((t % 1000) + 1000) % 1000, wd: -1, off: 0 };
    memoKey = t;
    memoVal = out;
    return out;
  }

  function offsetMinutes(t) {
    const p = tzParts(t);
    const asUTC = NativeDate.UTC(p.y, p.mo, p.d, p.h, p.mi, p.s, p.ms);
    return Math.round((asUTC - t) / 60000);
  }

  /**
   * toString 系额外需要的星期与偏移，由 tzParts 的同一份结果惰性补算，
   * 这样 getHours() 这类热点路径不需要为它付钱。
   */
  function wallParts(t) {
    const p = tzParts(t);
    if (p.wd < 0) {
      const tmp = new NativeDate(0);
      tmp.setUTCFullYear(p.y, p.mo, p.d);
      tmp.setUTCHours(p.h, p.mi, p.s, p.ms);
      p.off = Math.round((tmp.getTime() - t) / 60000);
      p.wd = tmp.getUTCDay();
    }
    return p;
  }

  /** 墙上时间 -> 真实时间戳 */
  function wallToTs(wallMs) {
    if (wallMs !== wallMs) return NaN;
    const o1 = offsetMinutes(wallMs);
    let t = wallMs - o1 * 60000;
    const o2 = offsetMinutes(t);
    if (o2 !== o1) t = wallMs - o2 * 60000;
    return t;
  }

  function timeOf(self) {
    return N.getTime.call(self);
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function padded4(n) {
    return String(n).padStart(4, '0');
  }

  function offsetText(minutesEast) {
    const sign = minutesEast >= 0 ? '+' : '-';
    const abs = Math.abs(minutesEast);
    return 'GMT' + sign + pad2(Math.floor(abs / 60)) + pad2(abs % 60);
  }

  let zoneKey = null;
  let zoneVal = '';

  function zoneLongName(t) {
    if (t === zoneKey) return zoneVal;
    try {
      // 只声明 timeZoneName 时，format() 的返回值就是纯时区名，
      // 比 formatToParts() 快约 3 倍
      zoneVal = getFmt(target).zoneLong.format(t);
    } catch (e) {
      zoneVal = target;
    }
    zoneKey = t;
    return zoneVal;
  }

  /* ================================================================== *
   * 时区：读取类
   * ================================================================== */
  proto.getFullYear = function () {
    if (!target) return N.getFullYear.call(this);
    const t = timeOf(this);
    return t === t ? tzParts(t).y : NaN;
  };

  proto.getMonth = function () {
    if (!target) return N.getMonth.call(this);
    const t = timeOf(this);
    return t === t ? tzParts(t).mo : NaN;
  };

  proto.getDate = function () {
    if (!target) return N.getDate.call(this);
    const t = timeOf(this);
    return t === t ? tzParts(t).d : NaN;
  };

  proto.getDay = function () {
    if (!target) return N.getDay.call(this);
    const t = timeOf(this);
    if (t !== t) return NaN;
    const p = tzParts(t);
    const days = Math.floor(NativeDate.UTC(p.y, p.mo, p.d) / 86400000) + 4;
    return ((days % 7) + 7) % 7;
  };

  proto.getHours = function () {
    if (!target) return N.getHours.call(this);
    const t = timeOf(this);
    return t === t ? tzParts(t).h : NaN;
  };

  proto.getMinutes = function () {
    if (!target) return N.getMinutes.call(this);
    const t = timeOf(this);
    return t === t ? tzParts(t).mi : NaN;
  };

  proto.getSeconds = function () {
    if (!target) return N.getSeconds.call(this);
    const t = timeOf(this);
    return t === t ? tzParts(t).s : NaN;
  };

  proto.getYear = function () {
    if (!target) return N.getYear.call(this);
    const t = timeOf(this);
    return t === t ? tzParts(t).y - 1900 : NaN;
  };

  proto.getTimezoneOffset = function () {
    if (!target) return N.getTimezoneOffset.call(this);
    const t = timeOf(this);
    if (t !== t) return NaN;
    const v = -offsetMinutes(t);
    return v === 0 ? 0 : v;
  };

  /* ================================================================== *
   * 时区：写入类（按目标时区的墙上时间语义）
   * ================================================================== */
  Object.keys(SETTER_MAP).forEach((name) => {
    const utcName = SETTER_MAP[name];
    const nativeSetter = N[name];
    proto[name] = function (...args) {
      if (!target) return nativeSetter.apply(this, args);
      const t = timeOf(this);
      if (t !== t) return NaN;
      if (args.length === 0) {
        N.setTime.call(this, NaN);
        return NaN;
      }
      const nums = [];
      for (let i = 0; i < args.length; i++) {
        const v = Number(args[i]);
        if (v !== v) {
          N.setTime.call(this, NaN);
          return NaN;
        }
        nums.push(v);
      }
      const p = tzParts(t);
      const wallDate = new NativeDate(NativeDate.UTC(p.y, p.mo, p.d, p.h, p.mi, p.s, p.ms));
      wallDate[utcName](...nums);
      const next = wallToTs(wallDate.getTime());
      N.setTime.call(this, next);
      return next;
    };
  });

  /* ================================================================== *
   * 语言：参数修补
   * ================================================================== */
  function pickLocales(locales) {
    if (targetLocale && (locales === undefined || locales === null)) return targetLocale;
    return locales;
  }

  function fixLocaleArgs(args) {
    if (!targetLocale) return args;
    const locales = args[0];
    if (locales === undefined || locales === null) {
      const copy = args.slice();
      copy[0] = targetLocale;
      return copy;
    }
    return args;
  }

  /** toLocale* 的 options：补上目标时区（显式 timeZone 时尊重调用方） */
  function withTimeZone(options) {
    if (!target) return options;
    if (options === undefined) return { timeZone: target };
    if (options === null || typeof options !== 'object') return options;
    if (options.timeZone !== undefined) return options;
    const out = {};
    for (const k in options) out[k] = options[k];
    out.timeZone = target;
    return out;
  }

  function needsLocalePatch() {
    return !!(target || targetLocale);
  }

  /* ---------------- toLocale*：缓存 formatter，避免每次调用都重建 ---------------- *
   * 原生 Date#toLocaleString 每次都会走一遍 CreateDateTimeFormat，
   * 实测单次 47~55 µs；换成缓存的 formatter.format() 后约 0.7 µs。            */

  const LOC_OPTS = [
    'localeMatcher', 'weekday', 'era', 'year', 'month', 'day', 'dayPeriod',
    'hour', 'minute', 'second', 'fractionalSecondDigits', 'timeZone',
    'timeZoneName', 'hour12', 'hourCycle', 'calendar', 'numberingSystem',
    'dateStyle', 'timeStyle', 'formatMatcher'
  ];
  const DT_DATE_KEYS = ['weekday', 'year', 'month', 'day'];
  const DT_TIME_KEYS = ['dayPeriod', 'hour', 'minute', 'second', 'fractionalSecondDigits'];
  const DEF_ANY = {
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric'
  };
  const DEF_DATE = { year: 'numeric', month: 'numeric', day: 'numeric' };
  const DEF_TIME = { hour: 'numeric', minute: 'numeric', second: 'numeric' };
  const locFmtCache = new Map();
  const LOC_FMT_MAX = 40;

  /**
   * 复刻 ToDateTimeOptions，返回可复用的 DateTimeFormat。
   * options 含非原始值（无法安全生成缓存键）时返回 null，由调用方回落原生路径。
   */
  function getLocaleFormatter(locales, options, required) {
    if (options === null) return null;
    const filled = {};
    if (options !== undefined) {
      const to = typeof options;
      if (to !== 'object' && to !== 'function') return null;
      for (let i = 0; i < LOC_OPTS.length; i++) {
        const k = LOC_OPTS[i];
        const v = options[k];
        if (v !== undefined) filled[k] = v;
      }
    }

    let needDefaults = true;
    if (required !== 'time') {
      for (let i = 0; i < DT_DATE_KEYS.length; i++) {
        if (filled[DT_DATE_KEYS[i]] !== undefined) { needDefaults = false; break; }
      }
    }
    if (needDefaults && required !== 'date') {
      for (let i = 0; i < DT_TIME_KEYS.length; i++) {
        if (filled[DT_TIME_KEYS[i]] !== undefined) { needDefaults = false; break; }
      }
    }
    if (needDefaults) {
      const d = required === 'time' ? DEF_TIME : required === 'date' ? DEF_DATE : DEF_ANY;
      for (const k in d) if (filled[k] === undefined) filled[k] = d[k];
    }

    if (target && filled.timeZone === undefined) filled.timeZone = target;

    let key = (locales === undefined ? '#' : typeof locales === 'string' ? locales : String(locales)) +
      '|' + required + '|';
    for (let i = 0; i < LOC_OPTS.length; i++) {
      const k = LOC_OPTS[i];
      const v = filled[k];
      if (v === undefined) continue;
      const tv = typeof v;
      if (tv !== 'string' && tv !== 'number' && tv !== 'boolean') return null;
      key += k + ':' + v + ';';
    }

    let f = locFmtCache.get(key);
    if (!f) {
      f = new NativeDTF(locales, filled);
      if (locFmtCache.size >= LOC_FMT_MAX) locFmtCache.clear();
      locFmtCache.set(key, f);
    }
    return f;
  }

  function toLocaleValue(self, locales, options, required, nativeFn) {
    let t;
    try {
      t = N.getTime.call(self);
    } catch (e) {
      // 不是 Date（如 Date.prototype.toLocaleString.call({})），交给原生抛 TypeError
      return nativeFn.call(self, locales, options);
    }
    const loc = pickLocales(locales);
    const f = getLocaleFormatter(loc, options, required);
    if (!f) return nativeFn.call(self, loc, withTimeZone(options));
    return f.format(t);
  }

  /* ================================================================== *
   * 字符串化
   * ================================================================== */
  proto.toString = function () {
    if (!target) return N.toString.call(this);
    const t = timeOf(this);
    if (t !== t) return 'Invalid Date';
    const p = wallParts(t);
    return (
      WEEKDAYS[p.wd] + ' ' +
      MONTHS[p.mo] + ' ' +
      pad2(p.d) + ' ' +
      padded4(p.y) + ' ' +
      pad2(p.h) + ':' + pad2(p.mi) + ':' + pad2(p.s) + ' ' +
      offsetText(p.off) + ' (' + zoneLongName(t) + ')'
    );
  };

  proto.toDateString = function () {
    if (!target) return N.toDateString.call(this);
    const t = timeOf(this);
    if (t !== t) return 'Invalid Date';
    const p = wallParts(t);
    return WEEKDAYS[p.wd] + ' ' + MONTHS[p.mo] + ' ' + pad2(p.d) + ' ' + padded4(p.y);
  };

  proto.toTimeString = function () {
    if (!target) return N.toTimeString.call(this);
    const t = timeOf(this);
    if (t !== t) return 'Invalid Date';
    const p = wallParts(t);
    return (
      pad2(p.h) + ':' + pad2(p.mi) + ':' + pad2(p.s) + ' ' +
      offsetText(p.off) + ' (' + zoneLongName(t) + ')'
    );
  };

  proto.toLocaleString = function (locales, options) {
    if (!needsLocalePatch()) return N.toLocaleString.call(this, locales, options);
    return toLocaleValue(this, locales, options, 'any', N.toLocaleString);
  };

  proto.toLocaleDateString = function (locales, options) {
    if (!needsLocalePatch()) return N.toLocaleDateString.call(this, locales, options);
    return toLocaleValue(this, locales, options, 'date', N.toLocaleDateString);
  };

  proto.toLocaleTimeString = function (locales, options) {
    if (!needsLocalePatch()) return N.toLocaleTimeString.call(this, locales, options);
    return toLocaleValue(this, locales, options, 'time', N.toLocaleTimeString);
  };

  /* ================================================================== *
   * Date 构造函数
   * ================================================================== */
  const DateProxy = new Proxy(NativeDate, {
    construct(nativeCtor, args, newTarget) {
      const actualNewTarget = newTarget === DateProxy ? nativeCtor : newTarget;
      if (!target || args.length < 2) {
        return Reflect.construct(nativeCtor, args, actualNewTarget);
      }
      const nums = [];
      const limit = Math.min(args.length, 7);
      for (let i = 0; i < limit; i++) {
        const v = Number(args[i]);
        if (v !== v) return Reflect.construct(nativeCtor, [NaN], actualNewTarget);
        nums.push(v);
      }
      const wall = NativeDate.UTC(...nums);
      return Reflect.construct(nativeCtor, [wallToTs(wall)], actualNewTarget);
    },

    apply(nativeCtor, thisArg, args) {
      if (!target) return Reflect.apply(nativeCtor, thisArg, args);
      return proto.toString.call(new NativeDate());
    }
  });

  try {
    window.Date = DateProxy;
    Object.defineProperty(proto, 'constructor', {
      value: DateProxy,
      writable: true,
      configurable: true,
      enumerable: false
    });
  } catch (e) {
    /* ignore */
  }

  /* ================================================================== *
   * Intl：默认时区 + 默认区域
   * ================================================================== */
  function fixDateTimeFormatArgs(args) {
    const locales0 = args[0];
    const options0 = args[1];
    const nextLocales = (targetLocale && (locales0 === undefined || locales0 === null)) ? targetLocale : locales0;
    let nextOptions = options0;

    if (target) {
      if (options0 === undefined) {
        nextOptions = { timeZone: target };
      } else if (options0 !== null && typeof options0 === 'object' && options0.timeZone === undefined) {
        const out = {};
        for (const k in options0) out[k] = options0[k];
        out.timeZone = target;
        nextOptions = out;
      }
    }

    if (nextLocales === locales0 && nextOptions === options0) return args;
    return [nextLocales, nextOptions];
  }

  const DTFProxy = new Proxy(NativeDTF, {
    construct(nativeCtor, args, newTarget) {
      const actualNewTarget = newTarget === DTFProxy ? nativeCtor : newTarget;
      return Reflect.construct(nativeCtor, fixDateTimeFormatArgs(args), actualNewTarget);
    },
    apply(nativeCtor, thisArg, args) {
      return Reflect.apply(nativeCtor, thisArg, fixDateTimeFormatArgs(args));
    }
  });

  try {
    NativeIntl.DateTimeFormat = DTFProxy;
  } catch (e) {
    /* ignore */
  }

  ['NumberFormat', 'Collator', 'RelativeTimeFormat', 'PluralRules', 'ListFormat', 'DisplayNames', 'Segmenter']
    .forEach((name) => {
      const NativeCtor = NativeIntl[name];
      if (typeof NativeCtor !== 'function') return;
      const P = new Proxy(NativeCtor, {
        construct(nativeCtor, args, newTarget) {
          const actualNewTarget = newTarget === P ? nativeCtor : newTarget;
          return Reflect.construct(nativeCtor, fixLocaleArgs(args), actualNewTarget);
        },
        apply(nativeCtor, thisArg, args) {
          return Reflect.apply(nativeCtor, thisArg, fixLocaleArgs(args));
        }
      });
      try {
        NativeIntl[name] = P;
      } catch (e) {
        /* ignore */
      }
    });

  /* 其他使用默认区域的 API */
  (function patchOtherLocaleConsumers() {
    const numProto = Number.prototype;
    const numToLocale = numProto.toLocaleString;
    try {
      numProto.toLocaleString = function (locales, options) {
        if (!targetLocale) return numToLocale.call(this, locales, options);
        return numToLocale.call(this, pickLocales(locales), options);
      };
    } catch (e) { /* ignore */ }

    if (typeof BigInt === 'function' && BigInt.prototype) {
      const bProto = BigInt.prototype;
      const bToLocale = bProto.toLocaleString;
      try {
        bProto.toLocaleString = function (locales, options) {
          if (!targetLocale) return bToLocale.call(this, locales, options);
          return bToLocale.call(this, pickLocales(locales), options);
        };
      } catch (e) { /* ignore */ }
    }

    const strProto = String.prototype;
    ['toLocaleUpperCase', 'toLocaleLowerCase'].forEach((name) => {
      const nativeFn = strProto[name];
      if (typeof nativeFn !== 'function') return;
      try {
        strProto[name] = function (locales) {
          if (!targetLocale) return nativeFn.call(this, locales);
          return nativeFn.call(this, pickLocales(locales));
        };
      } catch (e) { /* ignore */ }
    });

    const nativeCompare = strProto.localeCompare;
    try {
      strProto.localeCompare = function (that, locales, options) {
        if (!targetLocale) return nativeCompare.call(this, that, locales, options);
        return nativeCompare.call(this, that, pickLocales(locales), options);
      };
    } catch (e) { /* ignore */ }
  })();

  /* ================================================================== *
   * navigator.language(s) / userAgentData.languages
   * ================================================================== */
  (function patchNavigator() {
    const navProto = window.Navigator && window.Navigator.prototype;
    if (navProto) {
      const dLang = Object.getOwnPropertyDescriptor(navProto, 'language');
      const dLangs = Object.getOwnPropertyDescriptor(navProto, 'languages');
      const nativeLang = dLang && dLang.get;
      const nativeLangs = dLangs && dLangs.get;
      try {
        if (nativeLang) {
          Object.defineProperty(navProto, 'language', {
            configurable: true,
            enumerable: dLang.enumerable,
            get() {
              return langList ? langList[0] : nativeLang.call(this);
            }
          });
        }
        if (nativeLangs) {
          Object.defineProperty(navProto, 'languages', {
            configurable: true,
            enumerable: dLangs.enumerable,
            get() {
              // 原生每次返回同一个冻结数组，这里保持一致
              return langList ? langList : nativeLangs.call(this);
            }
          });
        }
      } catch (e) {
        /* ignore */
      }
    }

    const uaProto = window.NavigatorUAData && window.NavigatorUAData.prototype;
    if (uaProto) {
      const d = Object.getOwnPropertyDescriptor(uaProto, 'languages');
      if (d && d.get) {
        try {
          Object.defineProperty(uaProto, 'languages', {
            configurable: true,
            enumerable: d.enumerable,
            get() {
              return langList ? langList : d.get.call(this);
            }
          });
        } catch (e) {
          /* ignore */
        }
      }
    }
  })();

  /* ================================================================== *
   * 字体：拦截宽度探测
   * ================================================================== */
  let cssProbe = null;
  const fontParseCache = new Map();

  function getCssProbe() {
    if (!cssProbe) {
      try {
        cssProbe = document.createElement('div').style;
      } catch (e) {
        cssProbe = null;
      }
    }
    return cssProbe;
  }

  /** 用浏览器的 CSS 解析器拆出 canvas font 字符串的 { 前缀, 字体族列表 } */
  function parseFont(fontStr) {
    if (!fontStr || typeof fontStr !== 'string') return null;
    const st = getCssProbe();
    if (!st) return null;
    st.cssText = '';
    st.font = fontStr;
    const full = st.font;
    const fam = st.fontFamily;
    if (!full || !fam || full.length <= fam.length) return null;
    if (full.slice(full.length - fam.length) !== fam) return null;
    return { prefix: full.slice(0, full.length - fam.length), familyText: fam };
  }

  function splitFamilies(text) {
    const out = [];
    let cur = '';
    let quote = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quote) {
        cur += ch;
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        cur += ch;
      } else if (ch === ',') {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out.map((s) => s.trim()).filter(Boolean);
  }

  function familyKey(entry) {
    let s = entry.trim();
    if ((s.charAt(0) === '"' && s.charAt(s.length - 1) === '"') ||
        (s.charAt(0) === "'" && s.charAt(s.length - 1) === "'")) {
      s = s.slice(1, -1);
    }
    return s.trim().toLowerCase();
  }

  function familyListOf(fontStr) {
    const parsed = parseFont(fontStr);
    return parsed ? splitFamilies(parsed.familyText) : null;
  }

  /** 去掉被屏蔽的字体族；无变化返回 null */
  function rewriteFont(fontStr) {
    if (!fontSet || !fontStr) return null;
    if (fontParseCache.has(fontStr)) return fontParseCache.get(fontStr);

    let result = null;
    const parsed = parseFont(fontStr);
    if (parsed) {
      const list = splitFamilies(parsed.familyText);
      const kept = list.filter((f) => !fontSet.has(familyKey(f)));
      if (kept.length !== list.length) {
        result = parsed.prefix + (kept.length ? kept.join(', ') : 'sans-serif');
      }
    }
    if (fontParseCache.size > 200) fontParseCache.clear();
    fontParseCache.set(fontStr, result);
    return result;
  }

  function installCanvasPatches() {
    const ctorNames = ['CanvasRenderingContext2D', 'OffscreenCanvasRenderingContext2D'];
    for (const name of ctorNames) {
      const Ctor = window[name];
      if (!Ctor || !Ctor.prototype) continue;
      const nativeMeasure = Ctor.prototype.measureText;
      if (typeof nativeMeasure !== 'function') continue;
      try {
        Ctor.prototype.measureText = function (text) {
          if (!fontSet) return nativeMeasure.call(this, text);
          const rewritten = rewriteFont(this.font);
          if (!rewritten) return nativeMeasure.call(this, text);
          const original = this.font;
          try {
            this.font = rewritten;
            return nativeMeasure.call(this, text);
          } finally {
            this.font = original;
          }
        };
      } catch (e) {
        /* ignore */
      }
    }

    const FFS = window.FontFaceSet;
    if (FFS && FFS.prototype && typeof FFS.prototype.check === 'function') {
      const nativeCheck = FFS.prototype.check;
      try {
        FFS.prototype.check = function (font, text) {
          if (fontSet) {
            const list = familyListOf(font);
            if (list && list.some((f) => fontSet.has(familyKey(f)))) return false;
          }
          return nativeCheck.apply(this, arguments);
        };
      } catch (e) {
        /* ignore */
      }
    }
  }

  installCanvasPatches();

  /* ================================================================== *
   * WebRTC：页面级禁用
   * ================================================================== */
  const RTC_KEYS = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel'];
  let rtcSaved = null; // null = 未阻断

  function installWebRTCBlock(on) {
    if (on === !!rtcSaved) return;
    if (on) {
      const saved = [];
      for (const key of RTC_KEYS) {
        if (!(key in window)) continue;
        const desc = Object.getOwnPropertyDescriptor(window, key);
        saved.push({ key, desc });
        try {
          Object.defineProperty(window, key, {
            configurable: true,
            enumerable: desc ? desc.enumerable : false,
            get() {
              return undefined;
            }
          });
        } catch (e) {
          /* ignore */
        }
      }
      rtcSaved = saved;
    } else {
      for (const item of rtcSaved) {
        try {
          if (item.desc) Object.defineProperty(window, item.key, item.desc);
          else delete window[item.key];
        } catch (e) {
          /* ignore */
        }
      }
      rtcSaved = null;
    }
  }

  /* ================================================================== *
   * 配置下发
   * ================================================================== */
  function setTarget(tz) {
    let next = null;
    if (typeof tz === 'string' && tz) {
      try {
        new NativeDTF('en-US', { timeZone: tz });
        next = tz;
      } catch (e) {
        next = null;
      }
    }
    target = next;
    memoKey = null;
    memoVal = null;
    zoneKey = null;
    zoneVal = '';
    locFmtCache.clear();
  }

  function setLanguage(list) {
    let next = null;
    if (Array.isArray(list) && list.length) {
      const clean = list
        .filter((x) => typeof x === 'string' && x.trim())
        .map((x) => x.trim());
      if (clean.length) next = Object.freeze(clean);
    }
    langList = next;
    targetLocale = next ? next[0] : null;
  }

  function setFonts(list) {
    fontParseCache.clear();
    if (!Array.isArray(list) || !list.length) {
      fontSet = null;
      return;
    }
    const set = new Set();
    for (const f of list) {
      if (typeof f === 'string' && f.trim()) set.add(f.trim().toLowerCase());
    }
    fontSet = set.size ? set : null;
  }

  function applyConfig(cfg) {
    const c = cfg || {};
    setTarget(c.timezone || null);
    setLanguage(c.languages || null);
    setFonts(c.fontFamilies || null);
    installWebRTCBlock(c.webrtc === 'block');
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const data = ev.data;
    if (!data || data.__tzOverride !== 1) return;
    if (data.cmd === 'config') applyConfig(data.config);
    else if (data.cmd === 'clear') applyConfig(null);
  }, false);

  // 告知隔离世界：补丁就位，可以下发配置
  try {
    window.postMessage({ __tzOverride: 1, cmd: 'hello' }, '*');
  } catch (e) {
    /* ignore */
  }
})();
