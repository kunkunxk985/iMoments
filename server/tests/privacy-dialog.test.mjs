import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const readMp = rel => readFileSync(new URL(`../../miniprogram/${rel}`, import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function loadIcons(wx) {
  const code = readMp('utils/icons.js');
  const mod = { exports: {} };
  const fn = vm.runInNewContext(`(function(module, exports, wx){ ${code}\n })`, { module: mod, exports: mod.exports, wx, encodeURIComponent });
  fn(mod, mod.exports, wx);
  return mod.exports;
}

function createPrivacyHarness({ theme = 'light', page, contractName = '《测试隐私保护指引》' } = {}) {
  const hooks = [];
  const events = [];
  const calls = { privacySetting: 0, openContract: 0 };
  const bar = { visible: true };
  const currentPage = page || {
    getTabBar: () => ({ setData: patch => Object.assign(bar, patch) }),
  };
  const wx = {
    getAppBaseInfo: () => ({ theme }),
    getSystemInfoSync: () => ({ theme }),
    onNeedPrivacyAuthorization: fn => { hooks.push(fn); },
    getPrivacySetting: opts => {
      calls.privacySetting++;
      if (opts && typeof opts.success === 'function') {
        opts.success({ needAuthorization: true, privacyContractName: contractName });
      }
    },
    openPrivacyContract: () => { calls.openContract++; },
  };
  const icons = loadIcons(wx);
  let def = null;
  const Component = cfg => { def = cfg; };
  vm.runInNewContext(readMp('components/privacy-dialog/index.js'), {
    Component, wx, console, setTimeout, clearTimeout,
    getCurrentPages: () => [currentPage],
    require: path => path.endsWith('/icons') ? icons : {},
  });
  assert.ok(def, 'Component() must be called');

  function mount() {
    const comp = {
      data: { ...def.data },
      setData(patch) { Object.assign(this.data, patch); },
      triggerEvent(name, detail) { events.push({ name, detail }); },
    };
    for (const [key, fn] of Object.entries(def.methods)) comp[key] = fn.bind(comp);
    return comp;
  }
  const comp = mount();
  def.lifetimes.attached.call(comp);
  return { comp, def, mount, hooks, events, calls, bar, wx, currentPage, icons };
}

test('privacy component registers one global wx.onNeedPrivacyAuthorization hook and reads wx.getPrivacySetting', () => {
  const h = createPrivacyHarness({ contractName: '《拾光相册隐私保护指引》' });
  assert.equal(h.hooks.length, 1);
  assert.ok(h.calls.privacySetting >= 1);
  assert.equal(h.comp.data.contractName, '《拾光相册隐私保护指引》');
  assert.equal(h.comp.data.visible, false);

  // 第二个页面实例复用同一全局监听，不重复注册
  const second = h.mount();
  h.def.lifetimes.attached.call(second);
  assert.equal(h.hooks.length, 1, 'only one global privacy listener should be registered');
});

test('need-privacy callback opens the dialog, hides tabbar, and agree resolves with buttonId + event', () => {
  const h = createPrivacyHarness();
  const results = [];
  h.hooks[0](arg => results.push(arg));
  assert.equal(h.comp.data.visible, true);
  assert.equal(h.bar.visible, false);
  assert.deepEqual(plain(h.events.at(-1)), { name: 'privacychange', detail: { visible: true } });

  h.comp.handleAgree();
  assert.equal(h.comp.data.visible, false);
  assert.equal(h.bar.visible, true);
  assert.deepEqual(plain(results), [{ buttonId: 'privacy-agree-btn', event: 'agree' }]);
  assert.deepEqual(plain(h.events.at(-1)), { name: 'privacychange', detail: { visible: false } });

  const wxml = readMp('components/privacy-dialog/index.wxml');
  assert.match(wxml, /<button[\s\S]*?id="privacy-agree-btn"[\s\S]*?open-type="agreePrivacyAuthorization"[\s\S]*?bindagreeprivacyauthorization="handleAgree"/);
  assert.match(wxml, /wx:if="\{\{visible\}\}"/);
});

test('disagree resolves all pending privacy requests, openContract delegates to WeChat, and page hide closes the dialog', () => {
  const h = createPrivacyHarness();
  const results = [];
  h.hooks[0](arg => results.push(arg));
  h.hooks[0](arg => results.push(arg));
  h.comp.handleDisagree();
  assert.deepEqual(plain(results), [{ event: 'disagree' }, { event: 'disagree' }]);
  assert.equal(h.comp.data.visible, false);
  assert.equal(h.bar.visible, true);

  h.comp.openContract();
  assert.equal(h.calls.openContract, 1);

  const late = [];
  h.hooks[0](arg => late.push(arg));
  assert.equal(h.comp.data.visible, true);
  h.def.pageLifetimes.hide.call(h.comp);
  assert.equal(h.comp.data.visible, false);
  assert.deepEqual(plain(late), [{ event: 'disagree' }]);
});

test('tabbar restore prefers page.syncTabBar so room overlays stay respected, and page show refreshes theme icons', () => {
  let syncCalls = 0;
  const bar = { visible: true };
  const page = {
    getTabBar: () => ({ setData: patch => Object.assign(bar, patch) }),
    syncTabBar() { syncCalls++; bar.visible = false; return false; },
  };
  const h = createPrivacyHarness({ page });
  h.hooks[0](() => {});
  assert.equal(bar.visible, false);
  h.comp.handleAgree();
  assert.equal(syncCalls, 1, 'restore must delegate to page.syncTabBar when available');
  assert.equal(bar.visible, false, 'room overlay keeps tabbar hidden after privacy dialog closes');

  h.def.pageLifetimes.show.call(h.comp);
  assert.equal(h.comp.data.icons.heart.includes('%23e3c08a'), false, 'light theme icons stay light');

  const dark = createPrivacyHarness({ theme: 'dark' });
  dark.def.pageLifetimes.show.call(dark.comp);
  assert.ok(dark.comp.data.icons.heart.includes('%23e3c08a'), 'dark theme refreshes icons to the bright palette');
});

test('every page mounts privacy-dialog, enables privacy check, and component styles obey Liquid Glass invariants', () => {
  const appJson = JSON.parse(readMp('app.json'));
  assert.equal(appJson.__usePrivacyCheck__, true);
  for (const page of ['home', 'room', 'create', 'downloads', 'mine']) {
    const wxml = readMp(`pages/${page}/index.wxml`);
    const json = JSON.parse(readMp(`pages/${page}/index.json`));
    assert.ok(wxml.includes('<privacy-dialog id="privacyDialog" />'), `${page} must mount privacy-dialog`);
    assert.equal(json.usingComponents?.['privacy-dialog'], '/components/privacy-dialog/index', `${page} must register privacy-dialog`);
  }

  const wxss = readMp('components/privacy-dialog/index.wxss');
  const js = readMp('components/privacy-dialog/index.js');
  assert.equal(/(?:#[0-9a-fA-F]{3,8}\b|rgba?\([^)]+\))/.test(wxss), false, 'component wxss must use tokens, not literal colors');
  assert.equal(/(?:#[0-9a-fA-F]{3,8}\b|rgba?\([^)]+\))/.test(js), false, 'component js must not contain literal colors');
  assert.match(wxss, /background:\s*var\(--glass-surface-strong\)/);
  assert.match(wxss, /box-shadow:[\s\S]*?inset 0 2rpx 0 var\(--glass-specular\)/);
  assert.match(wxss, /border:\s*1rpx solid var\(--glass-edge\)/);
  assert.match(wxss, /-webkit-backdrop-filter:\s*blur\(30px\) saturate\(180%\);/);
  assert.match(wxss, /backdrop-filter:\s*blur\(30px\) saturate\(180%\);/);
  assert.match(wxss, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.match(wxss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(wxss, /\.privacy-btn\s*\{[^}]*width:\s*auto !important;/);

  // 组件里引用的每个 CSS 变量都必须在 app.wxss 浅/深令牌里成对存在
  const appWxss = readMp('app.wxss');
  const darkIdx = appWxss.indexOf('@media (prefers-color-scheme: dark)');
  const parse = block => new Set([...block.matchAll(/(--[a-z0-9-]+)\s*:/g)].map(m => m[1]));
  const lightVars = parse(appWxss.slice(0, darkIdx));
  const darkVars = parse(appWxss.slice(darkIdx));
  for (const m of wxss.matchAll(/var\((--[a-z0-9-]+)\)/g)) {
    assert.ok(lightVars.has(m[1]), `privacy-dialog uses ${m[1]} missing from light tokens`);
    assert.ok(darkVars.has(m[1]), `privacy-dialog uses ${m[1]} missing from dark tokens`);
  }

  // 房间页 onShow 的条件恢复仍包含隐私/邀请叠加态
  const roomJs = readMp('pages/room/index.js');
  assert.match(roomJs, /visible:\s*!this\.data\.detailMoment && !this\.data\.uploadCount && !this\.data\.inviteOpen/);
  assert.match(roomJs, /syncTabBar\(\)\s*\{/);
});
