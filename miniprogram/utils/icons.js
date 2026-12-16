// Custom fine-line champagne-gold SVG icons encoded as data URIs for crisp Retina rendering in WeChat Mini Program.
// 浅色/深色各一套调色：深色下提亮线条，避免深金描边在曜石炭黑底上发闷。

function svgUri(svg) {
  return 'data:image/svg+xml,' + encodeURIComponent(svg.replace(/\s+/g, ' ').trim());
}

const LIGHT_PALETTE = {
  gold: '#c69d5c',
  goldDark: '#9b7130',
  muted: '#8c7f70',
  white: '#ffffff',
  onGold: '#5b4018',
};

const DARK_PALETTE = {
  gold: '#d9b983',
  goldDark: '#e3c08a',
  muted: '#a8a5a0',
  white: '#ffffff',
  onGold: '#5b4018',
};

function buildIcons({ gold: GOLD, goldDark: GOLD_DARK, muted: MUTED, white: WHITE, onGold: ON_GOLD }) {
  return {
    // Home 4-card refined line art
    cardAlbum: svgUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
        <rect x="14" y="14" width="38" height="30" rx="6" stroke="${GOLD}" stroke-width="2.4" opacity="0.45"/>
        <rect x="8" y="20" width="40" height="32" rx="6" fill="rgba(234,213,176,0.22)" stroke="${GOLD}" stroke-width="2.6"/>
        <circle cx="20" cy="31" r="3.6" stroke="${GOLD}" stroke-width="2.2"/>
        <path d="M12 46l10-10 7 6 8-9 7 13" stroke="${GOLD}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `),
    cardTrophy: svgUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
        <path d="M18 14h28v13c0 8.5-6.2 15-14 15s-14-6.5-14-15V14z" fill="rgba(234,213,176,0.22)" stroke="${GOLD}" stroke-width="2.6" stroke-linejoin="round"/>
        <path d="M18 19h-6c0 7 3 11 7.5 11.5M46 19h6c0 7-3 11-7.5 11.5" stroke="${GOLD}" stroke-width="2.4" stroke-linecap="round"/>
        <path d="M32 42v9M22 51h20" stroke="${GOLD}" stroke-width="2.6" stroke-linecap="round"/>
        <path d="M27 25l3.5 3.5L37 22" stroke="${GOLD_DARK}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `),
    cardCreate: svgUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none">
        <path d="M12 40V22a12 12 0 0 1 24 0v18" stroke="${GOLD}" stroke-width="2.4" stroke-linecap="round"/>
        <path d="M16 40V23a8 8 0 0 1 16 0v17" stroke="${GOLD}" stroke-width="1.8" opacity="0.55"/>
        <path d="M8 40h32" stroke="${GOLD}" stroke-width="2.4" stroke-linecap="round"/>
        <path d="M24 6v4M17 8l2 3M31 8l-2 3" stroke="${GOLD_DARK}" stroke-width="2" stroke-linecap="round"/>
      </svg>
    `),
    cardDownload: svgUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none">
        <path d="M24 10v20m0 0l-7-7m7 7l7-7" stroke="${GOLD}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M11 34v3a3 3 0 0 0 3 3h20a3 3 0 0 0 3-3v-3" stroke="${GOLD}" stroke-width="2.4" stroke-linecap="round"/>
      </svg>
    `),

    // Room floating header botanical bouquet & QR invite
    botanical: svgUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" fill="none">
        <path d="M46 84C45 64 42 46 32 24" stroke="${GOLD}" stroke-width="1.6" stroke-linecap="round"/>
        <path d="M47 84C50 64 56 44 68 26" stroke="${GOLD}" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M46 66C36 62 28 54 22 44" stroke="${GOLD}" stroke-width="1.4" stroke-linecap="round"/>
        <path d="M49 58C59 54 68 48 75 40" stroke="${GOLD}" stroke-width="1.4" stroke-linecap="round"/>
        <circle cx="31" cy="22" r="5" stroke="${GOLD}" stroke-width="1.5"/>
        <circle cx="48" cy="18" r="6" stroke="${GOLD}" stroke-width="1.5"/>
        <circle cx="67" cy="24" r="4.5" stroke="${GOLD}" stroke-width="1.5"/>
        <ellipse cx="26" cy="46" rx="6" ry="3" transform="rotate(-25 26 46)" stroke="${GOLD}" stroke-width="1.3"/>
        <ellipse cx="69" cy="44" rx="6" ry="3" transform="rotate(25 69 44)" stroke="${GOLD}" stroke-width="1.3"/>
        <path d="M38 70c4 3 12 3 17 0" stroke="${GOLD}" stroke-width="1.5" stroke-linecap="round"/>
      </svg>
    `),
    qrInvite: svgUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" fill="none">
        <rect x="4" y="4" width="11" height="11" rx="2" stroke="${ON_GOLD}" stroke-width="2.2"/>
        <rect x="8" y="8" width="3" height="3" fill="${ON_GOLD}"/>
        <rect x="21" y="4" width="11" height="11" rx="2" stroke="${ON_GOLD}" stroke-width="2.2"/>
        <rect x="25" y="8" width="3" height="3" fill="${ON_GOLD}"/>
        <rect x="4" y="21" width="11" height="11" rx="2" stroke="${ON_GOLD}" stroke-width="2.2"/>
        <rect x="8" y="25" width="3" height="3" fill="${ON_GOLD}"/>
        <path d="M21 21h4v4h-4zM28 21h4v4h-4zM21 28h4v4h-4zM28 28h4v4h-4z" fill="${ON_GOLD}"/>
      </svg>
    `),
    fabCamera: svgUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" fill="none">
        <rect x="5" y="9" width="26" height="20" rx="4" stroke="${WHITE}" stroke-width="2.4"/>
        <circle cx="15" cy="17" r="3" stroke="${WHITE}" stroke-width="2"/>
        <path d="M8 26l6-6 4 4 5-6 5 8" stroke="${WHITE}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `),

    // Bottom Tab Bar (normal + active)
    tabHome: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><path d="M5 14.5L16 5l11 9.5V26a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V14.5z" stroke="${MUTED}" stroke-width="2.1" stroke-linejoin="round"/><path d="M12.5 28v-8h7v8" stroke="${MUTED}" stroke-width="2.1" stroke-linejoin="round"/></svg>`),
    tabHomeOn: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><path d="M5 14.5L16 5l11 9.5V26a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V14.5z" fill="rgba(234,213,176,0.45)" stroke="${GOLD_DARK}" stroke-width="2.2" stroke-linejoin="round"/><path d="M12.5 28v-8h7v8" stroke="${GOLD_DARK}" stroke-width="2.2" stroke-linejoin="round"/></svg>`),

    tabRoom: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><rect x="4.5" y="6.5" width="23" height="19" rx="3.5" stroke="${MUTED}" stroke-width="2.1"/><circle cx="11.5" cy="13" r="2.2" stroke="${MUTED}" stroke-width="1.8"/><path d="M7 22.5l5.5-5.5 3.8 3.5 4.2-5 4.5 7" stroke="${MUTED}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`),
    tabRoomOn: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><rect x="4.5" y="6.5" width="23" height="19" rx="3.5" fill="rgba(234,213,176,0.45)" stroke="${GOLD_DARK}" stroke-width="2.2"/><circle cx="11.5" cy="13" r="2.2" fill="${GOLD_DARK}"/><path d="M7 22.5l5.5-5.5 3.8 3.5 4.2-5 4.5 7" stroke="${GOLD_DARK}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`),

    tabDownload: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><path d="M16 6v14m0 0l-5-5m5 5l5-5" stroke="${MUTED}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.5 22v2.5A2.5 2.5 0 0 0 9 27h14a2.5 2.5 0 0 0 2.5-2.5V22" stroke="${MUTED}" stroke-width="2.1" stroke-linecap="round"/></svg>`),
    tabDownloadOn: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><path d="M16 6v14m0 0l-5-5m5 5l5-5" stroke="${GOLD_DARK}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.5 22v2.5A2.5 2.5 0 0 0 9 27h14a2.5 2.5 0 0 0 2.5-2.5V22" stroke="${GOLD_DARK}" stroke-width="2.3" stroke-linecap="round"/></svg>`),

    tabMine: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><circle cx="16" cy="11.5" r="5" stroke="${MUTED}" stroke-width="2.1"/><path d="M6.5 26.5c1.6-4.5 5-7 9.5-7s7.9 2.5 9.5 7" stroke="${MUTED}" stroke-width="2.1" stroke-linecap="round"/></svg>`),
    tabMineOn: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><circle cx="16" cy="11.5" r="5" fill="rgba(234,213,176,0.45)" stroke="${GOLD_DARK}" stroke-width="2.2"/><path d="M6.5 26.5c1.6-4.5 5-7 9.5-7s7.9 2.5 9.5 7" stroke="${GOLD_DARK}" stroke-width="2.2" stroke-linecap="round"/></svg>`),

    // Fine-line UI action & status icons (replacing text symbol placeholders)
    copy: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><rect x="9" y="9" width="10" height="10" rx="2.2" stroke="${GOLD_DARK}" stroke-width="2.2"/><path d="M15 9V6.8A1.8 1.8 0 0 0 13.2 5H6.8A1.8 1.8 0 0 0 5 6.8v6.4A1.8 1.8 0 0 0 6.8 15H9" stroke="${GOLD_DARK}" stroke-width="2.2" stroke-linecap="round"/></svg>`),
    scan: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" stroke="${GOLD_DARK}" stroke-width="2.2" stroke-linecap="round"/><path d="M4 12h16" stroke="${GOLD}" stroke-width="2.2" stroke-linecap="round"/></svg>`),
    chevronLeft: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M15 6l-6 6 6 6" stroke="${MUTED}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`),
    chevronRight: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M9 6l6 6-6 6" stroke="${MUTED}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`),
    heart: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M12 20s-7-4.5-9-9a5.2 5.2 0 0 1 9-4.7A5.2 5.2 0 0 1 21 11c-2 4.5-9 9-9 9z" stroke="${GOLD_DARK}" stroke-width="2.2" stroke-linejoin="round"/></svg>`),
    heartOn: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M12 20s-7-4.5-9-9a5.2 5.2 0 0 1 9-4.7A5.2 5.2 0 0 1 21 11c-2 4.5-9 9-9 9z" fill="${WHITE}" stroke="${WHITE}" stroke-width="1.8" stroke-linejoin="round"/></svg>`),
    check: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M5.5 12.5l4.2 4.2L18.5 7.8" stroke="${WHITE}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`),
    expand: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6" stroke="${GOLD_DARK}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`),
    downloadSm: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M12 4v11m0 0l-4-4m4 4l4-4" stroke="${GOLD_DARK}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 17v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2" stroke="${GOLD_DARK}" stroke-width="2.2" stroke-linecap="round"/></svg>`),
    close: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke="${MUTED}" stroke-width="2.3" stroke-linecap="round"/></svg>`),
    sparkle: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3z" fill="rgba(234,213,176,0.35)" stroke="${GOLD}" stroke-width="2" stroke-linejoin="round"/></svg>`),
    share: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M12 15V4m0 0L8 8m4-4l4 4" stroke="${GOLD_DARK}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" stroke="${GOLD_DARK}" stroke-width="2.2" stroke-linecap="round"/></svg>`),
    poster: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><rect x="4" y="4" width="16" height="16" rx="3" stroke="${GOLD_DARK}" stroke-width="2.1"/><circle cx="9" cy="9.5" r="1.5" fill="${GOLD_DARK}"/><path d="M5 17l4.4-4.4 3 3 2.4-2.4L19 17" stroke="${GOLD_DARK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`),
    shield: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M12 3l7 3v5c0 4.5-3 7.8-7 10-4-2.2-7-5.5-7-10V6l7-3z" stroke="${GOLD_DARK}" stroke-width="2.1" stroke-linejoin="round"/><path d="M8.8 12l2.2 2.2 4.2-4.4" stroke="${GOLD}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`),
  };
}

// 2D Canvas 邀请海报调色板（页面 JS 不出现字面量颜色，统一从这里取）。
const POSTER_PALETTES = {
  light: {
    bgStart: '#f7f6f3',
    bgEnd: '#eae5dc',
    glow: 'rgba(210, 173, 116, 0.20)',
    clear: 'rgba(0, 0, 0, 0)',
    card: '#ffffff',
    cardEdge: 'rgba(150, 132, 104, 0.22)',
    shadow: 'rgba(44, 38, 30, 0.16)',
    ink: '#1c1b19',
    inkSoft: '#6b665f',
    gold: '#8c672b',
    onGold: '#33220a',
    brand: '#d2ad74',
    brandSoft: '#eedfc4',
    tintGold: 'rgba(210, 173, 116, 0.16)',
    tagBg: '#1e1c19',
    onTag: '#ffffff',
    line: 'rgba(150, 132, 104, 0.20)',
    qrBg: '#ffffff',
    qrInk: '#1c1b19',
    qrSoft: '#6b665f',
    qrPlaceholderBg: '#f3f1ec',
  },
  dark: {
    bgStart: '#0e0e10',
    bgEnd: '#1b1b20',
    glow: 'rgba(216, 184, 138, 0.10)',
    clear: 'rgba(0, 0, 0, 0)',
    card: '#18181b',
    cardEdge: 'rgba(255, 255, 255, 0.12)',
    shadow: 'rgba(0, 0, 0, 0.55)',
    ink: '#f3f2ef',
    inkSoft: '#a8a5a0',
    gold: '#e0bd85',
    onGold: '#241a09',
    brand: '#d8b88a',
    brandSoft: '#efd9b4',
    tintGold: 'rgba(216, 184, 138, 0.14)',
    tagBg: '#34343b',
    onTag: '#ffffff',
    line: 'rgba(214, 190, 150, 0.22)',
    qrBg: '#ffffff',
    qrInk: '#1c1b19',
    qrSoft: '#6b665f',
    qrPlaceholderBg: '#f3f1ec',
  },
};

const LIGHT_ICONS = buildIcons(LIGHT_PALETTE);
const DARK_ICONS = buildIcons(DARK_PALETTE);

function currentTheme() {
  try {
    if (typeof wx === 'undefined') return 'light';
    const info = (typeof wx.getAppBaseInfo === 'function' && wx.getAppBaseInfo())
      || (typeof wx.getSystemInfoSync === 'function' && wx.getSystemInfoSync())
      || null;
    return info?.theme === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

const ICONS = { ...LIGHT_ICONS };
ICONS.dark = DARK_ICONS;
ICONS.currentTheme = currentTheme;
ICONS.pick = function pick(theme) {
  return (theme || currentTheme()) === 'dark' ? DARK_ICONS : LIGHT_ICONS;
};

ICONS.posterPalette = function posterPalette(theme) {
  return (theme || currentTheme()) === 'dark' ? POSTER_PALETTES.dark : POSTER_PALETTES.light;
};

ICONS.modalDangerColor = function modalDangerColor() {
  try {
    const info = typeof wx !== 'undefined' && typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null;
    return info?.theme === 'dark' ? '#f27c85' : '#c8454f';
  } catch {
    return '#c8454f';
  }
};

module.exports = ICONS;
