// toLocale* 等价性验证：当系统时区 == 目标时区时，补丁输出必须与原生完全一致
// 运行： node tests/test-tolocale.js [系统时区] [跨时区目标，可选]
// 运行： TZ=Asia/Tokyo node .build/test-tolocale.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const shimSrc = fs.readFileSync(path.join(__dirname, '..', 'page', 'shim.js'), 'utf8');

// 同上：node test-tolocale.js Asia/Tokyo [跨时区目标]
if (process.argv[2]) process.env.TZ = process.argv[2];
const listeners = [];
class FakeNavigator {
  get language() { return 'zh-CN'; }
  get languages() { return ['zh-CN', 'zh']; }
}
const sandbox = {
  console, setTimeout, setInterval, clearInterval,
  Date, Intl, Map, Set, Symbol, Reflect, Object, Array, String, Number, Boolean, Math, JSON, Error,
  TypeError, isNaN, parseInt, parseFloat, URL,
  Navigator: FakeNavigator, navigator: new FakeNavigator(),
  addEventListener(t, fn) { if (t === 'message') listeners.push(fn); },
  postMessage() {}
};
vm.createContext(sandbox);
vm.runInContext('globalThis.window = globalThis; globalThis.self = globalThis;', sandbox);

const NativeDate = sandbox.Date;
const TARGET = process.argv[3] || process.env.TZ || 'Asia/Tokyo';
// CROSS=1：系统时区 != 目标时区，期望值改用原生 + 显式 timeZone
const CROSS = !!process.argv[3];

vm.runInContext(shimSrc, sandbox);
const W = sandbox.window;
const D = W.Date;
listeners.forEach((fn) => fn({
  source: W,
  data: { __tzOverride: 1, cmd: 'config', config: { timezone: TARGET, languages: ['en-US', 'en'] } }
}));

let pass = 0, fail = 0;
function eq(label, a, b) {
  if (Object.is(a, b)) { pass++; return; }
  fail++;
  if (fail <= 12) console.log('  ✗ ' + label + '\n     补丁: ' + JSON.stringify(a) + '\n     原生: ' + JSON.stringify(b));
}

// 时间戳：跨 DST、跨年、世纪前、远期、无效值
const STAMPS = [
  0, 1, 1700000000000, 1710050400000, 1730613600000,
  946684800000, 4102444800000, -2208988800000, NaN
];

const CASES = [
  [undefined, undefined],
  [undefined, {}],
  ['en-US', undefined],
  ['zh-CN', undefined],
  ['zh-CN', {}],
  ['en-GB', { month: 'long' }],
  ['ja-JP', { dateStyle: 'full' }],
  ['en-US', { timeStyle: 'short' }],
  ['en-US', { hour: '2-digit', minute: '2-digit' }],
  ['de-DE', { weekday: 'long', year: 'numeric' }],
  ['en-US', { hour12: false }],
  ['en-US', { second: 'numeric' }],
  ['ar-EG', { year: 'numeric', month: 'long', day: 'numeric' }],
  ['fa-IR', undefined],
  ['en-US', { numberingSystem: 'arab', year: 'numeric' }],
  ['en-US', { timeZone: 'UTC' }],
  ['en-US', { timeZone: 'America/New_York', hour: 'numeric' }],
  [['en', 'en-US'], { second: 'numeric' }],
  ['en-US', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' }],
  ['th-TH', { dateStyle: 'long', timeStyle: 'medium' }],
  ['en-US', { era: 'short', year: 'numeric' }],
  ['en-US', { dayPeriod: 'long', hour: 'numeric' }]
];

const METHODS = ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'];

for (const m of METHODS) {
  for (const [loc, opt] of CASES) {
    for (const t of STAMPS) {
      const label = m + '(' + JSON.stringify(loc) + ', ' + JSON.stringify(opt) + ') @' + t;
      let a, b, ae, be;
      let expectOpt = opt;
      if (CROSS && !(opt && opt.timeZone)) {
        expectOpt = Object.assign({}, opt, { timeZone: TARGET });
      }
      try { a = new D(t)[m](loc, opt); } catch (e) { ae = e.constructor.name; }
      try { b = new NativeDate(t)[m](loc, expectOpt); } catch (e) { be = e.constructor.name; }
      if (ae || be) eq(label + ' [throw]', ae, be);
      else eq(label, a, b);
    }
  }
}

// 边界行为
console.log('\n[边界行为]');
function throws(label, fn, want = 'TypeError') {
  try { fn(); fail++; console.log('  ✗ ' + label + ' 未抛错'); }
  catch (e) { if (e.constructor.name === want) pass++; else { fail++; console.log('  ✗ ' + label + ' 抛出 ' + e.constructor.name); } }
}
throws('Date.prototype.toLocaleString.call({})', () => Date.prototype.toLocaleString.call({}));
throws('toLocaleString(null options)', () => new D(0).toLocaleString('en', null));
throws('dateStyle + weekday 冲突', () => new D(0).toLocaleString('en', { dateStyle: 'short', weekday: 'long' }));
throws('非法 timeZone', () => new D(0).toLocaleString('en', { timeZone: 'Not/AZone' }), 'RangeError');

// 非 Date 的对象不能被当成数字格式化
const fake = { valueOf() { return 0; } };
eq('call 非 Date 抛错一致性',
  (() => { try { return D.prototype.toLocaleString.call(fake); } catch (e) { return e.constructor.name; } })(),
  (() => { try { return NativeDate.prototype.toLocaleString.call(fake); } catch (e) { return e.constructor.name; } })());

// 显式 timeZone 必须被尊重（不能被目标时区覆盖）
const explicit = new D(0).toLocaleString('en-US', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hour12: false });
eq('显式 timeZone 优先', explicit, '00:00');
if (CROSS) {
  // 期望值由原生 + 显式 timeZone 算出，不写死（目标可能是任意时区）
  eq('无参调用套用了目标时区',
    new D(0).toLocaleString('en-US', { hour: 'numeric', minute: 'numeric', hour12: false }),
    new NativeDate(0).toLocaleString('en-US', { hour: 'numeric', minute: 'numeric', hour12: false, timeZone: TARGET }));
}

// 重复调用结果稳定（验证 formatter 缓存不会串味）
const first = new D(1700000000000).toLocaleString('en-US', { month: 'long' });
for (let i = 0; i < 5; i++) {
  eq('缓存复用第 ' + i + ' 次', new D(1700000000000).toLocaleString('en-US', { month: 'long' }), first);
}
// 不同 options 交替使用不能互相污染
const a1 = new D(1700000000000).toLocaleString('en-US', { month: 'long' });
const b1 = new D(1700000000000).toLocaleString('en-US', { weekday: 'long' });
eq('交替使用 A', new D(1700000000000).toLocaleString('en-US', { month: 'long' }), a1);
eq('交替使用 B', new D(1700000000000).toLocaleString('en-US', { weekday: 'long' }), b1);

console.log('\n通过 ' + pass + '，失败 ' + fail +
  '   （系统时区 ' + (process.env.TZ || '未设置') + '，目标时区 ' + TARGET + '，模式 ' + (CROSS ? '跨时区' : '同时区') + '）');
process.exit(fail ? 1 : 0);
