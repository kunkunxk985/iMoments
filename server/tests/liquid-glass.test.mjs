import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(fileURLToPath(import.meta.url), '../../..');
const MP_DIR = join(ROOT_DIR, 'miniprogram');

function walk(dir, pred) {
  const out = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'data') continue;
    const full = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full, pred));
    else if (!pred || pred(full)) out.push(full);
  }
  return out;
}

function parseVars(block) {
  const map = new Map();
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) map.set(m[1], m[2].trim());
  return map;
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  return [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16));
}

function luminance(hex) {
  const lin = hexToRgb(hex).map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const appWxss = readFileSync(join(MP_DIR, 'app.wxss'), 'utf8');
const darkIdx = appWxss.indexOf('@media (prefers-color-scheme: dark)');
const baseLightVars = parseVars(appWxss.slice(0, appWxss.indexOf('}', appWxss.indexOf('page {'))));
const darkBlock = appWxss.slice(darkIdx);
const baseDarkVars = parseVars(darkBlock.slice(0, darkBlock.indexOf('}\n}') + 3));

test('liquid-glass tokens exist in both light and dark, with translucent base values and opaque reduced-transparency fallbacks', () => {
  const glass = ['--glass-surface', '--glass-surface-strong', '--glass-specular', '--glass-edge', '--glass-shadow', '--card-sheen'];
  for (const key of glass) {
    assert.ok(baseLightVars.has(key), `missing light token ${key}`);
    assert.ok(baseDarkVars.has(key), `missing dark token ${key}`);
  }
  for (const key of ['--glass-surface', '--glass-surface-strong', '--glass-edge', '--glass-shadow']) {
    assert.match(baseLightVars.get(key), /^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0?\.\d+\)$/, `light ${key} should be translucent rgba`);
    assert.match(baseDarkVars.get(key), /^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0?\.\d+\)$/, `dark ${key} should be translucent rgba`);
  }
  // 深色玻璃必须保留透明度（< 0.9），避免退化成实色卡片
  for (const key of ['--glass-surface', '--glass-surface-strong']) {
    const alpha = Number(baseDarkVars.get(key).match(/,\s*([\d.]+)\)$/)[1]);
    assert.ok(alpha < 0.9, `dark ${key} alpha ${alpha} should stay translucent`);
  }
  assert.match(appWxss, /@media \(prefers-reduced-transparency: reduce\)\s*\{\s*page\s*\{[^}]*--glass-surface:\s*rgba\(\s*255,\s*255,\s*255,\s*0?\.9[0-9]\)/);
  assert.match(appWxss, /@media \(prefers-reduced-transparency: reduce\) and \(prefers-color-scheme: dark\)\s*\{\s*page\s*\{[^}]*--glass-surface:\s*rgba\(\s*32,\s*32,\s*37,\s*0?\.9[0-9]\)/);
});

test('palette moves to gallery alabaster / obsidian charcoal with high-contrast ink tag pill', () => {
  const lightPage = baseLightVars.get('--bg-page');
  const darkPage = baseDarkVars.get('--bg-page');
  assert.ok(luminance(lightPage) > 0.9, `light page ${lightPage} should be alabaster bright`);
  assert.ok(luminance(darkPage) < 0.02, `dark page ${darkPage} should be obsidian deep`);
  const [dr, dg, db] = hexToRgb(darkPage);
  assert.ok(Math.max(dr, dg, db) - Math.min(dr, dg, db) <= 4, `dark page ${darkPage} must drop the brown cast`);
  const [lr, lg, lb] = hexToRgb(lightPage);
  assert.ok(Math.max(lr, lg, lb) - Math.min(lr, lg, lb) <= 8, `light page ${lightPage} must drop the old-paper yellow`);

  for (const [name, vars] of [['light', baseLightVars], ['dark', baseDarkVars]]) {
    const tagBg = vars.get('--tag-active-bg');
    assert.ok(luminance(tagBg) < 0.08, `${name} tag-active-bg ${tagBg} should be deep obsidian`);
    assert.ok(contrast('#ffffff', tagBg) >= 12, `${name} white text on tag-active-bg ${tagBg} must stay crisp`);
  }
  // 深色危险色不跟随提亮，保证红底白字 ≥ 4.5
  assert.equal(baseDarkVars.get('--danger'), '#d9434e');
  assert.ok(contrast('#ffffff', baseDarkVars.get('--danger-deep')) >= 4.5);
});

test('theme.json native nav/tab colors stay in sync with app.wxss tokens', () => {
  const theme = JSON.parse(readFileSync(join(MP_DIR, 'theme.json'), 'utf8'));
  assert.equal(theme.light.navBgColor, baseLightVars.get('--bg-page'));
  assert.equal(theme.light.bgColor, baseLightVars.get('--bg-page'));
  assert.equal(theme.light.tabBg, baseLightVars.get('--bg-card'));
  assert.equal(theme.light.tabColor, baseLightVars.get('--ink-3'));
  assert.equal(theme.light.tabSelected, baseLightVars.get('--gold'));
  assert.equal(theme.dark.navBgColor, baseDarkVars.get('--bg-page'));
  assert.equal(theme.dark.bgColor, baseDarkVars.get('--bg-page'));
  assert.equal(theme.dark.tabBg, baseDarkVars.get('--bg-card'));
  assert.equal(theme.dark.tabColor, baseDarkVars.get('--ink-3'));
  assert.equal(theme.dark.tabSelected, baseDarkVars.get('--gold'));
});

test('every backdrop-filter is paired with -webkit- prefix, saturate(180%) and a reduced-transparency fallback', () => {
  const wxssFiles = walk(MP_DIR, p => p.endsWith('.wxss'));
  const offenders = [];
  for (const f of wxssFiles) {
    const txt = readFileSync(f, 'utf8');
    const lines = txt.split('\n');
    let used = false;
    for (const line of lines) {
      const m = line.match(/(?<!-webkit-)backdrop-filter:\s*([^;]+);/);
      if (!m) continue;
      used = true;
      const value = m[1].trim();
      if (value !== 'none') {
        if (!/saturate\(180%\)/.test(value)) offenders.push(`${relative(ROOT_DIR, f)}: backdrop-filter missing saturate(180%): ${line.trim()}`);
        const prefixed = lines.some(l => {
          if (!l.includes('-webkit-backdrop-filter:')) return false;
          return l.split('-webkit-backdrop-filter:')[1].replace(/;\s*$/, '').trim() === value;
        });
        if (!prefixed) offenders.push(`${relative(ROOT_DIR, f)}: missing -webkit-backdrop-filter pair for ${value}`);
      }
    }
    if (used && !/@media \(prefers-reduced-transparency: reduce\)/.test(txt)) {
      offenders.push(`${relative(ROOT_DIR, f)}: uses backdrop-filter without prefers-reduced-transparency fallback`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('custom-tab-bar is a floating glass dock with an active highlight capsule and safe bottom clearance', () => {
  const wxss = readFileSync(join(MP_DIR, 'custom-tab-bar/index.wxss'), 'utf8');
  assert.match(wxss, /left:\s*24rpx;/);
  assert.match(wxss, /right:\s*24rpx;/);
  assert.match(wxss, /bottom:\s*calc\(18rpx \+ env\(safe-area-inset-bottom\)\);/);
  assert.match(wxss, /\.tabbar\s*\{[^}]*border-radius:\s*999rpx;/);
  assert.match(wxss, /\.tab-item\.active\s*\{[^}]*background:\s*var\(--tab-active-bg\);/);
  assert.match(wxss, /\.tab-item\s*\{[^}]*border-radius:\s*999rpx;/);

  const wxml = readFileSync(join(MP_DIR, 'custom-tab-bar/index.wxml'), 'utf8');
  assert.ok(wxml.includes('wx:if="{{visible}}"'));
  assert.match(wxml, /class="tab-item \{\{selected === index \? 'active' : ''\}\}"/);

  const appPadding = appWxss.match(/\.silk-page\s*\{[^}]*padding:\s*24rpx 28rpx calc\((\d+)rpx \+ env\(safe-area-inset-bottom\)\)/);
  assert.ok(appPadding && Number(appPadding[1]) >= 200, 'app .silk-page must reserve room for the floating dock');
  const dlWxss = readFileSync(join(MP_DIR, 'pages/downloads/index.wxss'), 'utf8');
  const dlPad = dlWxss.match(/\.dl-page\s*\{[^}]*padding-bottom:\s*calc\((\d+)rpx \+ env\(safe-area-inset-bottom\)\)/);
  assert.ok(dlPad && Number(dlPad[1]) >= 300, 'downloads page must clear dock + batch save bar');
  const dlBarBottom = dlWxss.match(/\.dl-bar-wrap\s*\{[^}]*(?:bottom|padding):[^;]*?calc\((\d+)rpx \+ env\(safe-area-inset-bottom\)\)/);
  assert.ok(dlBarBottom && Number(dlBarBottom[1]) >= 130, 'downloads batch bar must sit above the floating dock');

  const roomWxss = readFileSync(join(MP_DIR, 'pages/room/index.wxss'), 'utf8');
  const fabBottom = roomWxss.match(/\.fab-upload\s*\{[^}]*bottom:\s*calc\((\d+)rpx \+ env\(safe-area-inset-bottom\)\)/);
  assert.ok(fabBottom && Number(fabBottom[1]) >= 150, 'room FAB must clear the floating dock');
  assert.match(roomWxss, /\.sheet-place\s*\{[^}]*margin:\s*0\b/, 'sheet-place must align flush with sheet-scroll content');
});

test('fluid easing is applied to controls and sheets while reduced-motion stays supported', () => {
  const FLUID = 'cubic-bezier(0.22, 1, 0.36, 1)';
  assert.ok(appWxss.includes(FLUID), 'app.wxss should use fluid easing');
  assert.match(appWxss, /\.gold-btn\s*\{[^}]*transition:[^;]*cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
  assert.match(appWxss, /\.ghost-btn\s*\{[^}]*transition:[^;]*cubic-bezier\(0\.22, 1, 0\.36, 1\)/);

  const roomWxss = readFileSync(join(MP_DIR, 'pages/room/index.wxss'), 'utf8');
  assert.match(roomWxss, /\.detail-sheet\s*\{[^}]*transition:[^}]*cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
  assert.match(roomWxss, /\.sheet-mask\s*\{[^}]*transition:[^;]*cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
  assert.match(roomWxss, /\.seg-item\s*\{[^}]*transition:[^;]*cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
  assert.match(roomWxss, /\.detail-sheet\s*\{[^}]*box-shadow:\s*inset 0 2rpx 0 var\(--glass-specular\)/);
  assert.match(roomWxss, /\.upload-sheet|\.detail-sheet\.upload-sheet/);

  const tabWxss = readFileSync(join(MP_DIR, 'custom-tab-bar/index.wxss'), 'utf8');
  assert.ok(tabWxss.includes(FLUID));
  assert.match(tabWxss, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.tab-item\s*\{\s*transition:\s*none !important;/);

  for (const file of ['app.wxss', 'pages/room/index.wxss', 'pages/home/index.wxss', 'pages/downloads/index.wxss', 'pages/mine/index.wxss', 'custom-tab-bar/index.wxss']) {
    const txt = readFileSync(join(MP_DIR, file), 'utf8');
    assert.match(txt, /@media \(prefers-reduced-motion: reduce\)/, `${file} must keep a reduced-motion block`);
  }
});

test('sheet.wxs rubber-bands overscroll for medium and large detents while snapping on raw dy', () => {
  const code = readFileSync(join(MP_DIR, 'pages/room/sheet.wxs'), 'utf8');
  const mod = { exports: {} };
  vm.runInNewContext(code, { module: mod, exports: mod.exports, Math });
  const sheet = mod.exports;

  const styles = [], calls = [];
  const ins = {
    selectComponent: () => ({
      addClass() {}, removeClass() {},
      setStyle(style) { styles.push(style); },
    }),
    callMethod(name, payload) { calls.push({ name, payload }); },
  };
  const winH = 800;
  const plain = value => JSON.parse(JSON.stringify(value));
  const ev = (detent, y) => ({ currentTarget: { dataset: { detent, winH } }, touches: [{ clientY: y }], changedTouches: [{ clientY: y }] });

  // medium 上拉未越界：1:1 跟手
  sheet.touchStart(ev('medium', 400), ins);
  sheet.touchMove(ev('medium', 300), ins); // dy = -100
  assert.equal(styles.at(-1).height, 'calc(62vh + 100px)');
  // medium 上拉越界（maxExpand = 208）：进入阻尼，增长变慢
  sheet.touchMove(ev('medium', 100), ins); // dy = -300 → 208 + 92 * 0.35 = 240.2 → 240
  assert.equal(styles.at(-1).height, 'calc(62vh + 240px)');
  sheet.touchEnd(ev('medium', 100), ins);
  assert.deepEqual(plain(calls.at(-1)), { name: 'onWxsSheetEnd', payload: { dy: -300, moved: true, detent: 'medium' } });
  assert.deepEqual(plain(styles.at(-1)), { transform: '', height: '' });

  // medium 下拉越界（limit = 144）：位移阻尼
  sheet.touchStart(ev('medium', 300), ins);
  sheet.touchMove(ev('medium', 600), ins); // dy = 300 → 144 + 156 * 0.35 = 198.6 → 199
  assert.equal(styles.at(-1).transform, 'translate3d(0, 199px, 0)');
  sheet.touchEnd(ev('medium', 600), ins);
  assert.deepEqual(plain(calls.at(-1).payload), { dy: 300, moved: true, detent: 'medium' });

  // large 下拉越界（limit = 64）：位移阻尼更紧
  sheet.touchStart(ev('large', 300), ins);
  sheet.touchMove(ev('large', 500), ins); // dy = 200 → 64 + 136 * 0.35 = 111.6 → 112
  assert.equal(styles.at(-1).transform, 'translate3d(0, 112px, 0)');
  // large 上拉不越界，且复位此前下拉留下的内联位移
  sheet.touchMove(ev('large', 250), ins); // dy = -50
  assert.deepEqual(plain(styles.at(-1)), { transform: 'translate3d(0, 0, 0)', height: '' });
  sheet.touchEnd(ev('large', 250), ins);
  assert.deepEqual(plain(calls.at(-1).payload), { dy: -50, moved: true, detent: 'large' });

  // 未移动的小抖动不触发 callMethod
  const before = calls.length;
  sheet.touchStart(ev('medium', 400), ins);
  sheet.touchMove(ev('medium', 401), ins);
  sheet.touchEnd(ev('medium', 401), ins);
  assert.equal(calls.length, before + 1);
  assert.equal(calls.at(-1).payload.moved, false);
});

test('icons expose theme-aware palettes with dark-mode vector contrast >= 3:1', () => {
  const code = readFileSync(join(MP_DIR, 'utils/icons.js'), 'utf8');
  const load = theme => {
    const mod = { exports: {} };
    const wx = { getAppBaseInfo: () => ({ theme }), getSystemInfoSync: () => ({ theme }) };
    const fn = vm.runInNewContext(`(function(module, exports, wx){ ${code}\n })`, { module: mod, exports: mod.exports, wx, encodeURIComponent });
    fn(mod, mod.exports, wx);
    return mod.exports;
  };
  const lightIcons = load('light');
  const darkIcons = load('dark');
  assert.equal(typeof lightIcons.pick, 'function');
  assert.notEqual(lightIcons.pick('light').tabHome, lightIcons.pick('dark').tabHome);
  assert.notEqual(lightIcons.pick('light').heart, lightIcons.pick('dark').heart);
  assert.equal(lightIcons.pick('dark').tabHome, darkIcons.pick().tabHome);
  assert.equal(lightIcons.modalDangerColor(), '#c8454f');
  assert.equal(darkIcons.modalDangerColor(), '#f27c85');

  const lightHeart = decodeURIComponent(lightIcons.pick('light').heart);
  const darkHeart = decodeURIComponent(lightIcons.pick('dark').heart);
  const darkCard = baseDarkVars.get('--bg-card');
  assert.ok(darkHeart.includes('#e3c08a'), 'dark icons should brighten the deep-gold strokes');
  assert.ok(contrast('#e3c08a', darkCard) >= 3, 'dark gold icon stroke must clear 3:1 non-text contrast');
  assert.ok(contrast('#a8a5a0', darkCard) >= 3, 'dark muted icon stroke must clear 3:1 non-text contrast');
  assert.ok(lightHeart.includes('#9b7130'));
});
