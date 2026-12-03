/*!
 * 时区覆盖 / Timezone Override — 时区列表与展示辅助
 */
(function (global) {
  'use strict';

  const REGION_LABELS = {
    Asia: '亚洲',
    Europe: '欧洲',
    America: '美洲',
    Australia: '大洋洲',
    Pacific: '太平洋',
    Africa: '非洲',
    Atlantic: '大西洋',
    Indian: '印度洋',
    Antarctica: '南极洲',
    Arctic: '北极',
    Etc: '基准/其他',
    Others: '其他'
  };

  const REGION_ORDER = ['Asia', 'Europe', 'America', 'Australia', 'Pacific', 'Africa', 'Atlantic', 'Indian', 'Antarctica', 'Arctic', 'Etc', 'Others'];

  // 常用时区的中文名（用于列表展示与搜索）
  const CITY_ZH = {
    'Asia/Shanghai': '上海 / 北京',
    'Asia/Chongqing': '重庆',
    'Asia/Harbin': '哈尔滨',
    'Asia/Urumqi': '乌鲁木齐',
    'Asia/Hong_Kong': '中国香港',
    'Asia/Macau': '中国澳门',
    'Asia/Taipei': '中国台北',
    'Asia/Tokyo': '东京',
    'Asia/Seoul': '首尔',
    'Asia/Singapore': '新加坡',
    'Asia/Kuala_Lumpur': '吉隆坡',
    'Asia/Bangkok': '曼谷',
    'Asia/Jakarta': '雅加达',
    'Asia/Manila': '马尼拉',
    'Asia/Ho_Chi_Minh': '胡志明市',
    'Asia/Saigon': '胡志明市',
    'Asia/Phnom_Penh': '金边',
    'Asia/Yangon': '仰光',
    'Asia/Rangoon': '仰光',
    'Asia/Dhaka': '达卡',
    'Asia/Kolkata': '加尔各答 / 新德里',
    'Asia/Calcutta': '加尔各答 / 新德里',
    'Asia/Karachi': '卡拉奇',
    'Asia/Kathmandu': '加德满都',
    'Asia/Katmandu': '加德满都',
    'Asia/Colombo': '科伦坡',
    'Asia/Dubai': '迪拜',
    'Asia/Riyadh': '利雅得',
    'Asia/Tehran': '德黑兰',
    'Asia/Jerusalem': '耶路撒冷',
    'Asia/Istanbul': '伊斯坦布尔',
    'Asia/Almaty': '阿拉木图',
    'Asia/Tashkent': '塔什干',
    'Asia/Vladivostok': '符拉迪沃斯托克',
    'Asia/Yekaterinburg': '叶卡捷琳堡',
    'Europe/London': '伦敦',
    'Europe/Dublin': '都柏林',
    'Europe/Lisbon': '里斯本',
    'Europe/Paris': '巴黎',
    'Europe/Berlin': '柏林',
    'Europe/Madrid': '马德里',
    'Europe/Rome': '罗马',
    'Europe/Amsterdam': '阿姆斯特丹',
    'Europe/Brussels': '布鲁塞尔',
    'Europe/Zurich': '苏黎世',
    'Europe/Vienna': '维也纳',
    'Europe/Prague': '布拉格',
    'Europe/Warsaw': '华沙',
    'Europe/Budapest': '布达佩斯',
    'Europe/Athens': '雅典',
    'Europe/Helsinki': '赫尔辛基',
    'Europe/Kiev': '基辅',
    'Europe/Kyiv': '基辅',
    'Europe/Stockholm': '斯德哥尔摩',
    'Europe/Oslo': '奥斯陆',
    'Europe/Copenhagen': '哥本哈根',
    'Europe/Moscow': '莫斯科',
    'Europe/Kyiv': '基辅',
    'America/New_York': '纽约',
    'America/Chicago': '芝加哥',
    'America/Denver': '丹佛',
    'America/Phoenix': '凤凰城',
    'America/Los_Angeles': '洛杉矶 / 旧金山',
    'America/Anchorage': '安克雷奇',
    'America/Vancouver': '温哥华',
    'America/Edmonton': '埃德蒙顿',
    'America/Toronto': '多伦多',
    'America/Mexico_City': '墨西哥城',
    'America/Panama': '巴拿马城',
    'America/Bogota': '波哥大',
    'America/Lima': '利马',
    'America/Santiago': '圣地亚哥',
    'America/Sao_Paulo': '圣保罗',
    'America/Argentina/Buenos_Aires': '布宜诺斯艾利斯',
    'Pacific/Honolulu': '檀香山',
    'Pacific/Auckland': '奥克兰',
    'Pacific/Fiji': '苏瓦',
    'Australia/Sydney': '悉尼',
    'Australia/Melbourne': '墨尔本',
    'Australia/Brisbane': '布里斯班',
    'Australia/Perth': '珀斯',
    'Australia/Adelaide': '阿德莱德',
    'Africa/Cairo': '开罗',
    'Africa/Johannesburg': '约翰内斯堡',
    'Africa/Lagos': '拉各斯',
    'Africa/Nairobi': '内罗毕',
    'UTC': '协调世界时 UTC',
    'Etc/UTC': '协调世界时 UTC',
    'Etc/GMT': '格林尼治 GMT'
  };

  const FALLBACK_ZONES = [
    'UTC', 'Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Taipei', 'Asia/Tokyo', 'Asia/Seoul',
    'Asia/Singapore', 'Asia/Bangkok', 'Asia/Jakarta', 'Asia/Kolkata', 'Asia/Dubai',
    'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Europe/Moscow',
    'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
    'America/Sao_Paulo', 'Australia/Sydney', 'Pacific/Auckland', 'Pacific/Honolulu'
  ];

  let cache = null;

  function allZones() {
    if (cache) return cache;
    let list = [];
    try {
      list = Intl.supportedValuesOf('timeZone');
    } catch (e) {
      list = FALLBACK_ZONES.slice();
    }
    if (!list || !list.length) list = FALLBACK_ZONES.slice();
    // 统一补上 UTC
    if (list.indexOf('UTC') < 0) list.push('UTC');
    list.sort((a, b) => a.localeCompare(b, 'en'));
    cache = list;
    return list;
  }

  function regionOf(id) {
    const i = id.indexOf('/');
    if (i < 0) return 'Others';
    const prefix = id.slice(0, i);
    return REGION_LABELS[prefix] ? prefix : 'Others';
  }

  function regionLabel(prefix) {
    return REGION_LABELS[prefix] || '其他';
  }

  function cityName(id) {
    return CITY_ZH[id] || '';
  }

  function displayName(id) {
    const zh = cityName(id);
    return zh ? id + ' · ' + zh : id;
  }

  function formatOffset(id, ts) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: id,
        timeZoneName: 'longOffset'
      }).formatToParts(ts === undefined ? nowTs() : ts);
      for (const p of parts) {
        if (p.type === 'timeZoneName') {
          return p.value === 'GMT' ? 'GMT+00:00' : p.value;
        }
      }
    } catch (e) {
      /* ignore */
    }
    return '';
  }

  function nowTs() {
    return Date.now();
  }

  /** 生成按大洲分组的选项数据 */
  function buildGroups() {
    const groups = new Map();
    const zones = allZones();
    for (const z of zones) {
      const r = regionOf(z);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(z);
    }
    const out = [];
    for (const r of REGION_ORDER) {
      if (groups.has(r)) out.push({ region: r, label: regionLabel(r), zones: groups.get(r) });
    }
    for (const [r, zs] of groups) {
      if (REGION_ORDER.indexOf(r) < 0) out.push({ region: r, label: regionLabel(r), zones: zs });
    }
    return out;
  }

  /** 搜索：支持 IANA id、中文城市名、别名 */
  function search(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return allZones();
    const out = [];
    for (const z of allZones()) {
      const zh = cityName(z);
      if (z.toLowerCase().indexOf(q) >= 0) out.push(z);
      else if (zh && zh.toLowerCase().indexOf(q) >= 0) out.push(z);
    }
    // 中文精确度优先
    out.sort((a, b) => {
      const sa = a.toLowerCase() === q ? 0 : 1;
      const sb = b.toLowerCase() === q ? 0 : 1;
      return sa - sb || a.localeCompare(b, 'en');
    });
    return out;
  }

  function isValidZone(id) {
    if (!id) return false;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: id });
      return true;
    } catch (e) {
      return false;
    }
  }

  // 本机（真实系统）时区
  function systemTimeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch (e) {
      return 'UTC';
    }
  }

  global.TZZones = {
    allZones,
    buildGroups,
    search,
    displayName,
    cityName,
    formatOffset,
    isValidZone,
    systemTimeZone
  };
})(typeof self !== 'undefined' ? self : this);
