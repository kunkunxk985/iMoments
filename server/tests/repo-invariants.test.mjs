import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(fileURLToPath(import.meta.url), '../../..');
const MP_DIR = join(ROOT_DIR, 'miniprogram');
const SERVER_DIR = join(ROOT_DIR, 'server');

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

function parseCssVars(block) {
  const map = new Map();
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    map.set(m[1], m[2].trim());
  }
  return map;
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function relLuminance([r, g, b]) {
  const lin = [r, g, b].map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(hexA, hexB) {
  const la = relLuminance(hexToRgb(hexA));
  const lb = relLuminance(hexToRgb(hexB));
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

test('app.wxss light/dark tokens are symmetric and meet WCAG AA contrast >= 4.5:1', () => {
  const txt = readFileSync(join(MP_DIR, 'app.wxss'), 'utf8');
  const idx = txt.indexOf('@media (prefers-color-scheme: dark)');
  assert.ok(idx > 0, 'Missing dark color-scheme block in app.wxss');

  const lightVars = parseCssVars(txt.slice(0, idx));
  const darkVars = parseCssVars(txt.slice(idx));

  const lightKeys = [...lightVars.keys()].sort();
  const darkKeys = [...darkVars.keys()].sort();
  assert.deepEqual(lightKeys, darkKeys, 'Light and dark token sets in app.wxss must stay symmetric');

  const pairs = [
    ['--ink', '--bg-card'],
    ['--ink', '--bg-page'],
    ['--ink-2', '--bg-card'],
    ['--ink-3', '--bg-card'],
    ['--ink-3', '--bg-page'],
    ['--gold', '--bg-card'],
    ['--gold', '--bg-page'],
    ['--gold-deep', '--bg-card'],
    ['--gold-ink', '--bg-card'],
    ['--on-gold', '--brand'],
    ['--on-gold', '--brand-soft'],
    ['--on-accent', '--danger-deep'],
    ['--danger-text', '--bg-card'],
    ['--medal-1-ink', '--medal-1-bg'],
    ['--medal-2-ink', '--medal-2-bg'],
    ['--medal-3-ink', '--medal-3-bg'],
  ];

  for (const [modeName, vars] of [['light', lightVars], ['dark', darkVars]]) {
    for (const [fg, bg] of pairs) {
      const fgVal = vars.get(fg);
      const bgVal = vars.get(bg);
      assert.ok(fgVal?.startsWith('#') && bgVal?.startsWith('#'), `Expected hex values for ${fg}/${bg} in ${modeName}`);
      const ratio = contrastRatio(fgVal, bgVal);
      assert.ok(ratio >= 4.5, `${modeName} contrast ${fg}(${fgVal}) on ${bg}(${bgVal}) = ${ratio.toFixed(2)} < 4.5`);
    }
  }
});

test('pages wxss use zero literal colors and custom-tab-bar declares its own light/dark tokens', () => {
  const pageWxss = walk(join(MP_DIR, 'pages'), p => p.endsWith('.wxss'));
  const literalViolations = [];
  for (const f of pageWxss) {
    const txt = readFileSync(f, 'utf8');
    const hits = txt.match(/(?:#[0-9a-fA-F]{3,8}\b|rgba?\([^)]+\))/g);
    if (hits) literalViolations.push(`${relative(ROOT_DIR, f)}: ${hits.join(', ')}`);
  }
  assert.deepEqual(literalViolations, [], `Literal color(s) found in page WXSS: ${literalViolations.join('; ')}`);

  const pageJs = [...walk(join(MP_DIR, 'pages'), p => p.endsWith('.js')), join(MP_DIR, 'app.js'), join(MP_DIR, 'custom-tab-bar/index.js')];
  const jsColorViolations = [];
  for (const f of pageJs) {
    const txt = readFileSync(f, 'utf8');
    const hits = txt.match(/(?:#[0-9a-fA-F]{3,8}\b|rgba?\([^)]+\))/g);
    if (hits) jsColorViolations.push(`${relative(ROOT_DIR, f)}: ${hits.join(', ')}`);
  }
  assert.deepEqual(jsColorViolations, [], `Literal color(s) found in page/app JS (use ICONS/theme helpers): ${jsColorViolations.join('; ')}`);

  const tabWxss = readFileSync(join(MP_DIR, 'custom-tab-bar/index.wxss'), 'utf8');
  const darkIdx = tabWxss.indexOf('@media (prefers-color-scheme: dark)');
  assert.ok(darkIdx > 0, 'custom-tab-bar/index.wxss must carry its own dark token block');
  const lightTab = parseCssVars(tabWxss.slice(0, darkIdx));
  const darkTab = parseCssVars(tabWxss.slice(darkIdx));
  for (const m of tabWxss.matchAll(/var\((--[a-z0-9-]+)\)/g)) {
    assert.ok(lightTab.has(m[1]), `custom-tab-bar uses ${m[1]} without declaring it in light .tabbar`);
    assert.ok(darkTab.has(m[1]), `custom-tab-bar uses ${m[1]} without declaring it in dark .tabbar`);
  }
});

test('miniprogram follows rpx sizing, !important button width, no photo aspectFit, and no emoji icons', () => {
  const wxmlFiles = walk(MP_DIR, p => p.endsWith('.wxml'));
  const buttonClasses = new Set();
  const buttonTags = [];
  const scrollXClasses = new Set();
  for (const f of wxmlFiles) {
    const txt = readFileSync(f, 'utf8');
    for (const m of txt.matchAll(/<button\b([^>]*)>/g)) {
      const attrs = m[1];
      const clsMatch = attrs.match(/\bclass="([^"]+)"/);
      const classes = clsMatch ? clsMatch[1].split(/\s+/).map(s => s.trim()).filter(c => c && !c.includes('{{')) : [];
      for (const cls of classes) buttonClasses.add(cls);
      buttonTags.push({
        file: relative(ROOT_DIR, f),
        isMini: /\bsize="mini"/.test(attrs),
        isBlock: classes.includes('btn-block'),
        classes,
      });
    }
    for (const m of txt.matchAll(/<scroll-view\b([^>]*)>/g)) {
      if (/\bscroll-x\b/.test(m[1])) {
        const clsMatch = m[1].match(/\bclass="([^"]+)"/);
        if (clsMatch) {
          for (const cls of clsMatch[1].split(/\s+/).filter(Boolean)) scrollXClasses.add(cls);
        }
      }
    }
  }

  const wxssFiles = walk(MP_DIR, p => p.endsWith('.wxss'));
  const badPx = [];
  const badBtnWidth = [];
  const classesWithImportantWidth = new Set();
  const scrollXRules = new Map();
  for (const f of wxssFiles) {
    const txt = readFileSync(f, 'utf8');
    const lines = txt.split('\n');
    let block = '';
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.includes('backdrop-filter') && !line.trim().startsWith('/*')) {
        for (const m of line.matchAll(/(?<![a-z0-9_-])(\d+(?:\.\d+)?)px\b/g)) {
          if (m[1] !== '1' && m[1] !== '0') badPx.push(`${relative(ROOT_DIR, f)}:${i + 1} (${m[0]})`);
        }
      }
      if (line.includes('{')) block = line;
      const blockClasses = [...block.matchAll(/\.([a-zA-Z0-9_-]+)/g)].map(m => m[1]);
      if (blockClasses.some(c => buttonClasses.has(c)) && /^\s*width\s*:/.test(line)) {
        if (line.includes('!important')) {
          for (const c of blockClasses) classesWithImportantWidth.add(c);
        } else {
          badBtnWidth.push(`${relative(ROOT_DIR, f)}:${i + 1}`);
        }
      }
      if (line.includes('}')) block = '';
    }
    for (const m of txt.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      const sel = m[1];
      const body = m[2];
      for (const cls of scrollXClasses) {
        if (new RegExp(`\\.${cls}(?![a-zA-Z0-9_-])`).test(sel)) {
          scrollXRules.set(cls, (scrollXRules.get(cls) || '') + '\n' + body);
        }
      }
    }
  }
  assert.deepEqual(badPx, [], `Non-1px px units found (use rpx): ${badPx.join('; ')}`);
  assert.deepEqual(badBtnWidth, [], `<button> width without !important gets overridden by 184px default: ${badBtnWidth.join('; ')}`);
  const unguardedButtons = buttonTags.filter(
    b => !b.isMini && !b.isBlock && !b.classes.some(c => classesWithImportantWidth.has(c))
  );
  assert.deepEqual(unguardedButtons, [], `<button> without size="mini", .btn-block, or width !important gets WeChat 184px width: ${JSON.stringify(unguardedButtons)}`);

  const appWxss = readFileSync(join(MP_DIR, 'app.wxss'), 'utf8');
  assert.match(appWxss, /view,\s*text,\s*button,\s*input,\s*textarea,\s*image,\s*scroll-view\s*\{\s*box-sizing:\s*border-box;/, 'app.wxss must keep global border-box reset');
  for (const cls of scrollXClasses) {
    const css = scrollXRules.get(cls) || '';
    assert.match(css, /box-sizing\s*:\s*border-box/, `Horizontal scroll-view .${cls} must declare box-sizing: border-box`);
    assert.match(css, /white-space\s*:\s*nowrap/, `Horizontal scroll-view .${cls} must declare white-space: nowrap`);
  }

  const badAspectFit = [];
  const emojiHits = [];
  for (const f of wxmlFiles) {
    const txt = readFileSync(f, 'utf8');
    for (const m of txt.matchAll(/<image\b[^>]*>/g)) {
      const tag = m[0];
      if (tag.includes('mode="aspectFit"') && !tag.includes('icons.') && !tag.includes('activeIcon') && !tag.includes('tab-svg') && !tag.includes('-svg')) {
        badAspectFit.push(`${relative(ROOT_DIR, f)}: ${tag.slice(0, 80)}`);
      }
    }
    const lines = txt.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (/[⌂◫↓○♛]/.test(lines[i])) {
        emojiHits.push(`${relative(ROOT_DIR, f)}:${i + 1}`);
      }
    }
  }
  assert.deepEqual(badAspectFit, [], `Photo image must not use mode="aspectFit": ${badAspectFit.join('; ')}`);
  assert.deepEqual(emojiHits, [], `Emoji placeholder icon forbidden (use utils/icons.js): ${emojiHits.join('; ')}`);
});

test('tabBar has 4 items matching custom-tab-bar, create is pushed-only, and detail sheet hides tabbar', () => {
  const appJson = JSON.parse(readFileSync(join(MP_DIR, 'app.json'), 'utf8'));
  const tabPaths = appJson.tabBar.list.map(item => `/${item.pagePath}`);
  assert.equal(tabPaths.length, 4);
  assert.ok(!appJson.tabBar.list.some(item => item.pagePath.includes('create')), 'create must remain a pushed page, not a tab');

  const tabJs = readFileSync(join(MP_DIR, 'custom-tab-bar/index.js'), 'utf8');
  const jsPaths = [...tabJs.matchAll(/pagePath:\s*'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(jsPaths, tabPaths, 'custom-tab-bar list must match app.json tabBar.list exactly');

  const createJs = readFileSync(join(MP_DIR, 'pages/create/index.js'), 'utf8');
  assert.ok(!createJs.includes('getTabBar'), 'Pushed page create/index.js must not call dead getTabBar()');

  const tabWxml = readFileSync(join(MP_DIR, 'custom-tab-bar/index.wxml'), 'utf8');
  assert.ok(tabWxml.includes('wx:if="{{visible}}"'), 'custom-tab-bar must toggle visibility cleanly');

  const roomJs = readFileSync(join(MP_DIR, 'pages/room/index.js'), 'utf8');
  assert.ok(roomJs.includes('toggleTabBar(false)') && roomJs.includes('toggleTabBar(true)'), 'room/index.js must hide/restore tabbar around detail sheet');
  assert.ok(roomJs.includes('visible: !this.data.detailMoment'), 'room onShow must resync tabbar visibility');

  for (const f of walk(join(MP_DIR, 'pages'), p => p.endsWith('.js'))) {
    const js = readFileSync(f, 'utf8');
    if (js.includes('toggleTabBar(false)') || /visible\s*:\s*false/.test(js)) {
      const onShowMatch = js.match(/onShow\s*\([^)]*\)\s*\{[\s\S]*?\n\s*\},/);
      assert.ok(onShowMatch, `${relative(ROOT_DIR, f)} hides tabbar and must implement onShow`);
      assert.match(onShowMatch[0], /visible\s*:\s*!/, `${relative(ROOT_DIR, f)} onShow must compute tabbar visible conditionally (not unconditional visible: true)`);
    }
  }

  const appJs = readFileSync(join(MP_DIR, 'app.js'), 'utf8');
  assert.match(appJs, /removeStorageSync\(\s*['"]im_active_slug['"]\s*\)/, 'app.js setActiveRoom must clear im_active_slug when slug is empty');
});

test('ablation-pruned agent prose stays removed (replaced by executable invariants)', () => {
  assert.throws(() => readFileSync(join(ROOT_DIR, 'DESIGN.md'), 'utf8'), { code: 'ENOENT' });
  assert.throws(() => readFileSync(join(ROOT_DIR, 'docs/reference/README.md'), 'utf8'), { code: 'ENOENT' });
  assert.throws(() => readFileSync(join(ROOT_DIR, 'docs/reference/apple-DESIGN.md'), 'utf8'), { code: 'ENOENT' });
  assert.throws(() => readFileSync(join(ROOT_DIR, 'docs/reference/stripe-DESIGN.md'), 'utf8'), { code: 'ENOENT' });
});

test('server env vars match .env.example, no truthy env coercion, and legacy web/Qoder tokens stay removed', () => {
  const envExample = readFileSync(join(ROOT_DIR, '.env.example'), 'utf8');
  const declared = new Set([...envExample.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map(m => m[1]));
  const builtIn = new Set(['NODE_ENV', 'DASHSCOPE_API_KEY', 'AI_VISION_MODEL']);

  const serverFiles = walk(SERVER_DIR, p => p.endsWith('.mjs') && !p.includes('/tests/'));
  const missingEnv = [];
  const boolCoercion = [];
  const legacyLeaks = [];
  const legacyRx = /\b(password_salt|password_hash|moment_parts|cover_seed_key|seed_key|original-parts)\b|app-d\[/;

  for (const f of serverFiles) {
    const txt = readFileSync(f, 'utf8');
    for (const m of txt.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) {
      if (!declared.has(m[1]) && !builtIn.has(m[1])) missingEnv.push(`${relative(ROOT_DIR, f)}: ${m[1]}`);
    }
    for (const m of txt.matchAll(/readEnv\(\s*['"]([A-Z][A-Z0-9_]+)['"]\s*\)/g)) {
      if (!declared.has(m[1]) && !builtIn.has(m[1])) missingEnv.push(`${relative(ROOT_DIR, f)}: ${m[1]}`);
    }
    if (/\bBoolean\([^)]*process\.env/.test(txt)) {
      boolCoercion.push(relative(ROOT_DIR, f));
    }
    if (!f.endsWith('pg-adapter.mjs') && legacyRx.test(txt)) {
      legacyLeaks.push(relative(ROOT_DIR, f));
    }
  }
  const schemaTxt = readFileSync(join(ROOT_DIR, 'schema.sql'), 'utf8');
  if (legacyRx.test(schemaTxt)) legacyLeaks.push('schema.sql');

  assert.deepEqual(missingEnv, [], `Undeclared env vars missing from .env.example: ${missingEnv.join('; ')}`);
  assert.deepEqual(boolCoercion, [], `Unsafe Boolean(process.env...) coercion: ${boolCoercion.join('; ')}`);
  assert.deepEqual(legacyLeaks, [], `Legacy web/Qoder identifiers found: ${legacyLeaks.join('; ')}`);
});
