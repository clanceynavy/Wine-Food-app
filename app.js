/* Cellar & Pantry: home wine + food inventory. Plain JS, no build step.
   Data: one inventory.json + photo files in a Google Drive folder, merged per record (last write wins). */
'use strict';
const VERSION = '1.0.0';
const CFG = Object.assign({ clientId: '', apiKey: '', folderName: 'Cellar & Pantry' }, window.APP_CONFIG || {});
const SCOPE = 'https://www.googleapis.com/auth/drive.file openid email';

/* ---------- utilities ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const now = () => Date.now();
const clone = o => JSON.parse(JSON.stringify(o));
const num = v => { if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const isHttps = u => typeof u === 'string' && /^https:\/\//i.test(u);
function todayMid() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
function daysUntil(iso) { if (!iso) return null; const d = new Date(iso + 'T00:00:00'); if (isNaN(d)) return null; return Math.round((d - todayMid()) / 864e5); }
function fmtDate(iso) { if (!iso) return ''; const d = new Date(iso + 'T00:00:00'); return isNaN(d) ? iso : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }
function ago(t) { if (!t) return 'never'; const s = (now() - t) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return new Date(t).toLocaleDateString(); }
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function hexA(hex, a) { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return `rgba(140,47,66,${a})`; const n = parseInt(m[1], 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
function inkFor(hex) { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return '#fff'; const n = parseInt(m[1], 16); const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 0.45 ? '#1b1717' : '#ffffff'; }
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.append(s); }); }
function baseURL() { return location.origin + location.pathname.replace(/[^/]*$/, ''); }

/* ---------- storage ---------- */
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } },
  del(k) { try { localStorage.removeItem(k); } catch { } }
};
const IDB = (() => {
  let dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      try {
        const r = indexedDB.open('cellar-pantry', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('blobs');
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      } catch (e) { rej(e); }
    });
    return dbp;
  }
  async function op(mode, fn) {
    try {
      const d = await open();
      return await new Promise((res, rej) => { const tx = d.transaction('blobs', mode); const rq = fn(tx.objectStore('blobs')); tx.oncomplete = () => res(rq && rq.result); tx.onerror = () => rej(tx.error); });
    } catch { return undefined; }
  }
  return { get: k => op('readonly', s => s.get(k)), put: (k, v) => op('readwrite', s => s.put(v, k)), del: k => op('readwrite', s => s.delete(k)), clear: () => op('readwrite', s => s.clear()) };
})();
const memBlobs = new Map();
async function putBlob(k, b) { memBlobs.set(k, b); await IDB.put(k, b); }
async function getBlob(k) { if (memBlobs.has(k)) return memBlobs.get(k); const b = await IDB.get(k); if (b) memBlobs.set(k, b); return b; }

/* ---------- constants ---------- */
const TYPES = { wine: 'Wine', spirit: 'Spirits & bar', food: 'Food' };
const WINE_COLORS = [['red', 'Red', '#7b1e2b'], ['white', 'White', '#cdb75a'], ['rose', 'Rosé', '#e0919f'], ['sparkling', 'Sparkling', '#d8c579'], ['orange', 'Orange', '#d9822b'], ['dessert', 'Dessert', '#b98228'], ['fortified', 'Fortified', '#5b1a22']];
const FOOD_CATS = ['Pantry', 'Fridge', 'Freezer', 'Produce', 'Spices', 'Baking', 'Canned', 'Condiments', 'Snacks', 'Beverages', 'Other'];
const SPIRIT_CATS = ['Whiskey', 'Bourbon', 'Rye', 'Scotch', 'Gin', 'Vodka', 'Rum', 'Tequila / Mezcal', 'Brandy / Cognac', 'Liqueur', 'Vermouth / Amaro', 'Bitters', 'Mixer', 'Beer / Cider', 'Other'];
const UNITS = ['ea', 'bottle', 'can', 'jar', 'box', 'bag', 'pack', 'lb', 'oz', 'g', 'kg', 'L', 'ml'];
const VARIETALS = ['Cabernet Sauvignon', 'Merlot', 'Pinot Noir', 'Syrah / Shiraz', 'Grenache', 'Zinfandel', 'Malbec', 'Nebbiolo', 'Sangiovese', 'Tempranillo', 'Cabernet Franc', 'Red blend', 'Chardonnay', 'Sauvignon Blanc', 'Riesling', 'Chenin Blanc', 'Pinot Grigio / Gris', 'Grüner Veltliner', 'Albariño', 'Viognier', 'White blend', 'Champagne blend'];
const PALETTES = { burgundy: '#8c2f42', merlot: '#5e1f36', terracotta: '#b0532e', champagne: '#9c7a33', sage: '#4b7457', forest: '#2f5d46', slate: '#365f8a', plum: '#65407f', graphite: '#3b3838' };
const FONTS = {
  system: { label: 'System', stack: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif' },
  inter: { label: 'Inter', g: 'Inter:wght@400;600;700', stack: '"Inter",system-ui,sans-serif' },
  dmsans: { label: 'DM Sans', g: 'DM+Sans:wght@400;600;700', stack: '"DM Sans",system-ui,sans-serif' },
  nunito: { label: 'Nunito (rounded)', g: 'Nunito:wght@400;600;700', stack: '"Nunito",system-ui,sans-serif' },
  fraunces: { label: 'Fraunces (serif)', g: 'Fraunces:opsz,wght@9..144,500;9..144,700', stack: '"Fraunces",Georgia,serif' },
  playfair: { label: 'Playfair Display', g: 'Playfair+Display:wght@500;700', stack: '"Playfair Display",Georgia,serif' },
  cormorant: { label: 'Cormorant Garamond', g: 'Cormorant+Garamond:wght@500;700', stack: '"Cormorant Garamond",Georgia,serif' },
  georgia: { label: 'Georgia', stack: 'Georgia,"Times New Roman",serif' },
  mono: { label: 'JetBrains Mono', g: 'JetBrains+Mono:wght@400;600', stack: '"JetBrains Mono",ui-monospace,monospace' }
};
const DEF_PREFS = { mode: 'auto', palette: 'burgundy', accent: '', headFont: 'fraunces', bodyFont: 'system', fontScale: 100, radius: 16, density: 'comfortable', glass: true, motion: 'full', layout: 'grid', appName: 'Cellar & Pantry', cellarSeg: 'wine', sort: { cellar: 'name', pantry: 'name' }, group: { cellar: 'none', pantry: 'category' }, lastTab: 'home' };
const DEF_META = { locations: ['Wine fridge', 'Basement rack', 'Bar cart', 'Pantry', 'Fridge', 'Freezer'], useSoonDays: 14, updatedAt: 0 };

const I = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
const ICON = {
  x: I('<path d="M18 6 6 18M6 6l12 12"/>'),
  camera: I('<path d="M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="4"/>'),
  image: I('<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>'),
  images: I('<rect x="7" y="7" width="14" height="14" rx="2"/><path d="M3 15V5a2 2 0 0 1 2-2h10"/><path d="m21 17-4-4-6 6"/>'),
  scan: I('<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 8v8M10 8v8M14 8v8M17 8v8"/>'),
  edit: I('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  list: I('<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3 6 1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2"/>'),
  copy: I('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'),
  google: I('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  trash: I('<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>'),
  share: I('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>'),
  link: I('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'),
  type: I('<path d="M4 7V4h16v3M9 20h6M12 4v16"/>'),
  batch: I('<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><path d="M17 14v6M14 17h6"/>'),
  upload: I('<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>'),
  download: I('<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>'),
  check: I('<path d="m5 12 5 5L20 7"/>', 'stroke-width="3"'),
  cart: I('<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.6L21 8H6"/>'),
  more: I('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  plus: I('<path d="M12 5v14M5 12h14"/>'),
  select: I('<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12 3 3 5-6"/>'),
  grid: I('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
  rows: I('<path d="M3 6h18M3 12h18M3 18h18"/>'),
  google_g: '<svg viewBox="0 0 24 24"><path fill="#4285F4" d="M22.5 12.3c0-.8-.1-1.5-.2-2.3H12v4.3h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2-1.9 3.2-4.7 3.2-8z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.7c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.8 14.2a6.6 6.6 0 0 1 0-4.4V7H2.1a11 11 0 0 0 0 10z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4z"/></svg>'
};
const ART = {
  bottle: c => `<svg viewBox="0 0 64 64"><path d="M27 4h10v14c6 4 8 9 8 15v25a2 2 0 0 1-2 2H21a2 2 0 0 1-2-2V33c0-6 2-11 8-15z" fill="${c}"/><rect x="19" y="34" width="26" height="14" rx="1" fill="rgba(255,255,255,.75)"/><rect x="27" y="4" width="10" height="5" fill="rgba(0,0,0,.25)"/></svg>`,
  glass: c => `<svg viewBox="0 0 64 64"><path d="M16 14h32l-4 40a4 4 0 0 1-4 4H24a4 4 0 0 1-4-4z" fill="none" stroke="${c}" stroke-width="3"/><path d="M19 34h26l-2.3 20a3 3 0 0 1-3 3H24.3a3 3 0 0 1-3-3z" fill="${c}" opacity=".8"/><rect x="25" y="26" width="10" height="10" rx="2" fill="rgba(255,255,255,.7)" transform="rotate(12 30 31)"/></svg>`,
  jar: c => `<svg viewBox="0 0 64 64"><rect x="20" y="6" width="24" height="8" rx="2" fill="${c}"/><path d="M18 16h28a4 4 0 0 1 4 4v34a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4V20a4 4 0 0 1 4-4z" fill="${c}" opacity=".35"/><rect x="18" y="28" width="28" height="14" rx="2" fill="${c}" opacity=".8"/></svg>`
};

/* ---------- state ---------- */
function emptyDB() { return { schema: 1, items: {}, lists: {}, meta: clone(DEF_META) }; }
let DB = LS.get('cp.db', null) || emptyDB();
DB.items = DB.items || {}; DB.lists = DB.lists || {}; DB.meta = Object.assign(clone(DEF_META), DB.meta || {});
let PREFS = Object.assign(clone(DEF_PREFS), LS.get('cp.prefs', {}));
let dirty = LS.get('cp.dirty', false);
const UI = { tab: PREFS.lastTab || 'home', q: { cellar: '', pantry: '' }, filters: { cellar: [], pantry: [] }, selecting: false, sel: new Set(), localOnly: LS.get('cp.localOnly', false) };
const syncConfigured = () => !!CFG.clientId;

function saveLocal() { LS.set('cp.db', DB); LS.set('cp.dirty', dirty); }
function savePrefs() { LS.set('cp.prefs', PREFS); }
function markDirty() { dirty = true; saveLocal(); scheduleSync(); }
const items = () => Object.values(DB.items).filter(i => i && !i.deleted);
const lists = () => Object.values(DB.lists).filter(l => l && !l.deleted);

/* ---------- theme ---------- */
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
function accent() { return (PREFS.accent && /^#[0-9a-f]{6}$/i.test(PREFS.accent)) ? PREFS.accent : (PALETTES[PREFS.palette] || PALETTES.burgundy); }
function applyTheme() {
  const r = document.documentElement, st = r.style, acc = accent();
  const dark = PREFS.mode === 'dark' || (PREFS.mode === 'auto' && darkMQ.matches);
  r.dataset.mode = dark ? 'dark' : 'light';
  r.dataset.density = PREFS.density; r.dataset.glass = PREFS.glass ? 'on' : 'off'; r.dataset.motion = PREFS.motion;
  st.setProperty('--accent', acc); st.setProperty('--accent-ink', inkFor(acc)); st.setProperty('--accent-soft', hexA(acc, dark ? .22 : .12));
  st.setProperty('--bg', `color-mix(in srgb, ${acc} ${dark ? 6 : 4}%, ${dark ? '#100d0f' : '#f7f4f0'})`);
  st.setProperty('--bg2', `color-mix(in srgb, ${acc} ${dark ? 9 : 7}%, ${dark ? '#161315' : '#efe9e2'})`);
  st.setProperty('--surface2', `color-mix(in srgb, ${acc} ${dark ? 8 : 5}%, ${dark ? '#231f22' : '#f6f2ed'})`);
  const hf = FONTS[PREFS.headFont] || FONTS.system, bf = FONTS[PREFS.bodyFont] || FONTS.system;
  st.setProperty('--font-head', hf.stack); st.setProperty('--font-body', bf.stack);
  const fams = [hf.g, bf.g].filter(Boolean);
  const link = $('#fontLink');
  if (link) link.href = fams.length ? 'https://fonts.googleapis.com/css2?' + [...new Set(fams)].map(f => 'family=' + f).join('&') + '&display=swap' : 'data:text/css,';
  st.setProperty('--fs', (16 * (PREFS.fontScale || 100) / 100).toFixed(1) + 'px');
  st.setProperty('--radius', PREFS.radius + 'px'); st.setProperty('--radius-sm', Math.max(4, PREFS.radius - 6) + 'px');
  const tc = $('meta[name=theme-color]'); if (tc) tc.content = dark ? '#141113' : acc;
  $('#appTitle').textContent = PREFS.appName || 'Cellar & Pantry'; document.title = PREFS.appName || 'Cellar & Pantry';
}

/* ---------- toast / dialogs ---------- */
let toastT;
function toast(msg, action) {
  const t = $('#toast'); t.innerHTML = esc(msg) + (action ? ` <button class="btn sm" style="margin-left:8px;height:30px;background:transparent;color:inherit;border-color:currentColor">${esc(action.label)}</button>` : '');
  t.style.pointerEvents = action ? 'auto' : 'none';
  if (action) t.querySelector('button').onclick = () => { t.classList.remove('on'); action.fn(); };
  t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), action ? 5000 : 2600);
}
function confirmBox(title, msg, okLabel = 'OK', danger = false) {
  return new Promise(res => {
    let answered = false;
    const s = openSheet({ title, body: `<p class="muted" style="margin-top:0">${esc(msg)}</p>`, foot: `<button class="btn grow" data-x="no">Cancel</button><button class="btn grow ${danger ? 'danger' : 'pri'}" data-x="yes">${esc(okLabel)}</button>`, onClose: () => { if (!answered) res(false); } });
    s.el.addEventListener('click', e => { const b = e.target.closest('[data-x]'); if (!b) return; answered = true; res(b.dataset.x === 'yes'); closeSheet(s); });
  });
}
function promptBox(title, label, value = '', okLabel = 'Save', type = 'text') {
  return new Promise(res => {
    let answered = false;
    const s = openSheet({ title, body: `<div class="field"><label>${esc(label)}</label><input id="pbx" type="${type}" value="${esc(value)}"></div>`, foot: `<button class="btn grow" data-x="no">Cancel</button><button class="btn grow pri" data-x="yes">${esc(okLabel)}</button>`, onClose: () => { if (!answered) res(null); } });
    const inp = $('#pbx', s.el); setTimeout(() => inp.focus(), 350);
    const done = ok => { answered = true; res(ok ? inp.value.trim() : null); closeSheet(s); };
    s.el.addEventListener('click', e => { const b = e.target.closest('[data-x]'); if (b) done(b.dataset.x === 'yes'); });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') done(true); });
  });
}

/* ---------- sheets ---------- */
const Sheets = { stack: [] };
let ignorePop = 0;
function openSheet({ title = '', body = '', foot = '', full = false, head = '', onClose = null }) {
  const scrim = document.createElement('div'); scrim.className = 'scrim';
  const el = document.createElement('div'); el.className = 'sheet' + (full ? ' full' : ''); el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.innerHTML = `<div class="grab"></div><div class="sh-head"><h3 class="ell">${esc(title)}</h3>${head}<button class="icon-btn" data-close aria-label="Close">${ICON.x}</button></div><div class="sh-body">${body}</div>${foot ? `<div class="sh-foot">${foot}</div>` : ''}`;
  $('#sheets').append(scrim, el);
  requestAnimationFrame(() => requestAnimationFrame(() => { scrim.classList.add('on'); el.classList.add('on'); }));
  const s = { el, scrim, onClose, refresh: null };
  Sheets.stack.push(s);
  scrim.onclick = () => closeSheet(s);
  el.querySelector('[data-close]').onclick = () => closeSheet(s);
  try { history.pushState({ sheet: Sheets.stack.length }, ''); } catch { }
  // swipe down on the handle/header to dismiss
  let y0 = null, dy = 0; const grabEl = el.querySelector('.grab'), hd = el.querySelector('.sh-head');
  [grabEl, hd].forEach(h => {
    h.addEventListener('touchstart', e => { y0 = e.touches[0].clientY; dy = 0; el.style.transition = 'none'; }, { passive: true });
    h.addEventListener('touchmove', e => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); el.style.transform = `translateY(${dy}px)`; }, { passive: true });
    h.addEventListener('touchend', () => { el.style.transition = ''; el.style.transform = ''; if (dy > 110) closeSheet(s); y0 = null; });
  });
  hydrate(el);
  return s;
}
function closeSheet(s, fromPop) {
  s = s || Sheets.stack[Sheets.stack.length - 1]; if (!s) return;
  const i = Sheets.stack.indexOf(s); if (i < 0) return;
  Sheets.stack.splice(i, 1);
  s.el.classList.remove('on'); s.scrim.classList.remove('on');
  setTimeout(() => { s.el.remove(); s.scrim.remove(); }, 400);
  try { s.onClose && s.onClose(); } catch (e) { console.error(e); }
  if (!fromPop) { ignorePop++; try { history.back(); } catch { ignorePop--; } }
}
window.addEventListener('popstate', () => { if (ignorePop > 0) { ignorePop--; return; } if (Sheets.stack.length) closeSheet(null, true); });

/* ---------- Google auth (OAuth 2.0 implicit redirect: works in browser tabs and installed home-screen apps) ---------- */
class AuthError extends Error { }
const Auth = {
  token: LS.get('cp.tok', null),
  email: LS.get('cp.email', ''),
  signedIn() { return LS.get('cp.signedIn', false); },
  valid() { return !!(this.token && this.token.exp > now() + 60000); },
  redirectURI() { return location.origin + location.pathname.replace(/index\.html$/, ''); },
  begin(silent) {
    if (!CFG.clientId) { toast('Add your Google client ID to config.js first'); return; }
    if (!navigator.onLine) { toast('You are offline'); return; }
    saveLocal(); PREFS.lastTab = UI.tab; savePrefs();
    const state = uid(); LS.set('cp.oauthState', state); if (silent) LS.set('cp.silentAt', now());
    const p = new URLSearchParams({ client_id: CFG.clientId, redirect_uri: this.redirectURI(), response_type: 'token', scope: SCOPE, include_granted_scopes: 'true', state, prompt: silent ? 'none' : 'select_account' });
    if (this.email) p.set('login_hint', this.email);
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p.toString());
  },
  handleRedirect() {
    const h = location.hash; if (!/access_token=|error=/.test(h)) return;
    const q = new URLSearchParams(h.slice(1));
    try { history.replaceState(null, '', location.pathname + location.search); } catch { }
    const expected = LS.get('cp.oauthState', null); LS.del('cp.oauthState');
    if (!expected || q.get('state') !== expected) { toast('Sign-in response did not match. Try again.'); return; }
    if (q.get('error')) { LS.set('cp.needsInteractive', true); if (q.get('error') !== 'access_denied' && !/required/.test(q.get('error'))) toast('Google sign-in: ' + q.get('error')); return; }
    this.token = { access: q.get('access_token'), exp: now() + (Number(q.get('expires_in')) || 3600) * 1000 };
    LS.set('cp.tok', this.token); LS.set('cp.signedIn', true); LS.set('cp.needsInteractive', false); LS.set('cp.localOnly', false); UI.localOnly = false;
  },
  async fetchEmail() {
    try { const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + this.token.access } }); if (r.ok) { const j = await r.json(); if (j.email) { this.email = j.email; LS.set('cp.email', j.email); } } } catch { }
  },
  drop() { this.token = null; LS.del('cp.tok'); },
  signOut() {
    if (this.token) { try { fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(this.token.access), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }); } catch { } }
    this.drop(); LS.set('cp.signedIn', false); LS.del('cp.driveIds'); LS.del('cp.remoteMod'); Sync.ids = {}; Sync.lastRemote = '';
  },
  maybeSilentRefresh() {
    if (!syncConfigured() || !this.signedIn() || this.valid() || !navigator.onLine) return false;
    if (LS.get('cp.needsInteractive', false)) return false;
    if (now() - LS.get('cp.silentAt', 0) < 120000) return false;
    if (Sheets.stack.length) return false;
    this.begin(true); return true;
  }
};

/* ---------- Google Drive ---------- */
const DAPI = 'https://www.googleapis.com/drive/v3/', UAPI = 'https://www.googleapis.com/upload/drive/v3/';
const Drive = {
  async api(url, opts = {}, raw = false) {
    if (!Auth.valid()) throw new AuthError('signed out');
    const r = await fetch(url.startsWith('http') ? url : DAPI + url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + Auth.token.access } });
    if (r.status === 401) { Auth.drop(); throw new AuthError('expired'); }
    if (!r.ok) { const t = await r.text().catch(() => ''); const e = new Error(`Drive ${r.status}: ${t.slice(0, 160)}`); e.status = r.status; throw e; }
    if (raw) return r;
    return r.status === 204 ? null : r.json();
  },
  q(s) { return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'"); },
  async find(name, parent, folder) {
    let q = `name='${this.q(name)}' and trashed=false` + (folder ? " and mimeType='application/vnd.google-apps.folder'" : '') + (parent ? ` and '${parent}' in parents` : '');
    const res = await this.api('files?' + new URLSearchParams({ q, fields: 'files(id,name,modifiedTime)', spaces: 'drive', pageSize: '10', orderBy: 'createdTime' }));
    return res.files[0] || null;
  },
  async folder(name, parent) {
    const f = await this.find(name, parent, true); if (f) return f.id;
    const body = { name, mimeType: 'application/vnd.google-apps.folder' }; if (parent) body.parents = [parent];
    return (await this.api('files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).id;
  },
  async create(name, parent, blob, mime) {
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify({ name, parents: [parent], mimeType: mime })], { type: 'application/json' }));
    form.append('file', blob, name);
    return this.api(UAPI + 'files?uploadType=multipart&fields=id,modifiedTime', { method: 'POST', body: form });
  },
  async update(id, blob) { return this.api(`${UAPI}files/${id}?uploadType=media&fields=id,modifiedTime`, { method: 'PATCH', headers: { 'Content-Type': blob.type || 'application/octet-stream' }, body: blob }); },
  async meta(id) { return this.api(`files/${id}?fields=id,modifiedTime,trashed`); },
  async download(id) { return this.api(`files/${id}?alt=media`, {}, true); },
  async makePublic(id) { return this.api(`files/${id}/permissions?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'anyone', role: 'reader' }) }); },
  async del(id) { return this.api(`files/${id}`, { method: 'DELETE' }); }
};

/* ---------- photos ---------- */
async function compressImage(file, max, q) {
  let src, w, h;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); w = src.width; h = src.height; }
  catch {
    src = await new Promise((res, rej) => { const u = URL.createObjectURL(file); const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('Unsupported image')); im.src = u; });
    w = src.naturalWidth; h = src.naturalHeight;
  }
  const s = Math.min(1, max / Math.max(w, h)); const cw = Math.round(w * s), ch = Math.round(h * s);
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  c.getContext('2d').drawImage(src, 0, 0, cw, ch);
  return new Promise(res => c.toBlob(res, 'image/jpeg', q));
}
async function ingestPhoto(file) {
  const lid = 'p' + uid();
  const [full, thumb] = await Promise.all([compressImage(file, 1600, .82), compressImage(file, 480, .78)]);
  await putBlob(lid + ':f', full); await putBlob(lid + ':t', thumb);
  return { lid };
}
const urlCache = new Map();
async function photoURL(ref, size = 't') {
  if (!ref) return null;
  if (ref.url) return isHttps(ref.url) ? ref.url : null;
  const lk = ref.lid ? ref.lid + ':' + size : null, dk = ref[size] ? 'd:' + ref[size] : null, ck = lk || dk;
  if (urlCache.has(ck)) return urlCache.get(ck);
  let b = lk ? await getBlob(lk) : null;
  if (!b && dk) b = await getBlob(dk);
  if (!b && ref[size] && Auth.valid() && navigator.onLine) { try { const r = await Drive.download(ref[size]); b = await r.blob(); await putBlob(dk, b); } catch { } }
  if (!b) return size === 'f' ? photoURL(ref, 't') : null;
  const u = URL.createObjectURL(b); urlCache.set(ck, u); return u;
}
const refReg = new Map(); let refN = 0;
const regRef = r => { const k = 'r' + (++refN); refReg.set(k, r); return k; };
const io = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); loadImgEl(e.target); } }), { rootMargin: '300px' }) : null;
function hydrate(root = document) { $$('img[data-pr]:not([data-h])', root).forEach(img => { img.dataset.h = '1'; io ? io.observe(img) : loadImgEl(img); }); }
async function loadImgEl(img) {
  const u = await photoURL(refReg.get(img.dataset.pr), img.dataset.sz || 't');
  if (!u) return;
  img.onload = () => img.classList.add('on'); img.onerror = () => img.remove(); img.referrerPolicy = 'no-referrer'; img.src = u;
}
function artFor(i) {
  if (i.type === 'wine') { const c = colorHex(i.color); return { bg: `linear-gradient(160deg,${hexA(c, .26)},${hexA(c, .07)})`, svg: ART.bottle(c) }; }
  if (i.type === 'spirit') return { bg: 'linear-gradient(160deg,rgba(184,132,58,.26),rgba(184,132,58,.06))', svg: ART.glass('#b8843a') };
  const a = accent(); return { bg: `linear-gradient(160deg,${hexA(a, .2)},${hexA(a, .05)})`, svg: ART.jar(a) };
}
function phHTML(i, size = 't', style = '') {
  const ref = (i.photos || [])[0], art = artFor(i);
  return `<div class="ph" style="background:${art.bg};${style}"><div class="ph-art">${art.svg}</div>${ref ? `<img alt="" data-pr="${regRef(ref)}" data-sz="${size}">` : ''}</div>`;
}
async function deleteDrivePhotos(refs) {
  if (!Auth.valid()) return;
  for (const r of refs || []) for (const k of ['t', 'f']) if (r[k] && !(k === 'f' && r.f === r.t)) { try { await Drive.del(r[k]); } catch { } }
}

/* ---------- sync ---------- */
function mergeColl(a = {}, b = {}) {
  const out = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) { const x = a[id], y = b[id]; out[id] = !x ? y : !y ? x : ((y.updatedAt || 0) > (x.updatedAt || 0) ? y : x); }
  return out;
}
function mergeDB(local, remote) {
  if (!remote || typeof remote !== 'object' || !remote.items) return local;
  return { schema: 1, items: mergeColl(local.items, remote.items), lists: mergeColl(local.lists, remote.lists), meta: ((remote.meta?.updatedAt || 0) > (local.meta?.updatedAt || 0)) ? Object.assign(clone(DEF_META), remote.meta) : local.meta };
}
function aheadOf(m, r) {
  const ah = (x, y) => Object.keys(x).some(id => !y?.[id] || (x[id].updatedAt || 0) > (y[id].updatedAt || 0));
  return ah(m.items, r.items || {}) || ah(m.lists, r.lists || {}) || (m.meta.updatedAt || 0) > (r.meta?.updatedAt || 0);
}
function pruneTombstones() {
  const cut = now() - 60 * 864e5;
  for (const c of [DB.items, DB.lists]) for (const id in c) if (c[id]?.deleted && (c[id].updatedAt || 0) < cut) delete c[id];
}
const Sync = {
  busy: false, again: false, ids: LS.get('cp.driveIds', {}), lastRemote: LS.get('cp.remoteMod', ''), status: 'local', detail: '',
  set(s, d = '') { this.status = s; this.detail = d; renderPill(); },
  async ensure() {
    const ids = this.ids;
    if (ids.folder && ids.data && ids.photos && ids.shares) return;
    ids.folder = await Drive.folder(CFG.folderName);
    ids.photos = await Drive.folder('photos', ids.folder);
    ids.shares = await Drive.folder('shared-lists', ids.folder);
    const f = await Drive.find('inventory.json', ids.folder);
    if (f) ids.data = f.id;
    else { const c = await Drive.create('inventory.json', ids.folder, new Blob([JSON.stringify(DB)], { type: 'application/json' }), 'application/json'); ids.data = c.id; this.lastRemote = c.modifiedTime; LS.set('cp.remoteMod', this.lastRemote); dirty = false; }
    LS.set('cp.driveIds', ids);
  },
  async run(force = false) {
    if (!syncConfigured()) return this.set('local');
    if (!Auth.signedIn()) return this.set('signedout');
    if (!navigator.onLine) return this.set('offline');
    if (!Auth.valid()) return this.set('reconnect');
    if (this.busy) { this.again = true; return; }
    this.busy = true; this.set('syncing');
    try {
      await this.ensure();
      await uploadPendingPhotos();
      let m;
      try { m = await Drive.meta(this.ids.data); } catch (e) { if (e.status === 404) { this.ids = {}; LS.set('cp.driveIds', {}); await this.ensure(); m = await Drive.meta(this.ids.data); } else throw e; }
      if (m.trashed) { this.ids.data = null; await this.ensure(); m = await Drive.meta(this.ids.data); }
      if (force || m.modifiedTime !== this.lastRemote) {
        const remote = await (await Drive.download(this.ids.data)).json().catch(() => null);
        if (remote) {
          const merged = mergeDB(DB, remote);
          if (aheadOf(merged, remote)) dirty = true;
          DB = merged; saveLocal(); render();
        }
        this.lastRemote = m.modifiedTime;
      }
      await refreshShares();
      if (dirty) {
        pruneTombstones();
        const res = await Drive.update(this.ids.data, new Blob([JSON.stringify(DB)], { type: 'application/json' }));
        this.lastRemote = res.modifiedTime; dirty = false;
      }
      LS.set('cp.remoteMod', this.lastRemote); saveLocal(); LS.set('cp.lastSync', now());
      this.set('synced');
    } catch (e) {
      console.error(e);
      if (e instanceof AuthError) this.set('reconnect'); else this.set('error', e.message);
    } finally {
      this.busy = false;
      if (this.again) { this.again = false; setTimeout(() => this.run(), 400); }
    }
  }
};
const scheduleSync = debounce(() => Sync.run(), 1500);
async function uploadPendingPhotos() {
  for (const it of items()) {
    let changed = false;
    for (const r of it.photos || []) {
      if (!r.lid || r.t) continue;
      const bt = await getBlob(r.lid + ':t'); if (!bt) continue;
      const bf = await getBlob(r.lid + ':f');
      const ft = await Drive.create(`${it.id}-${r.lid}-thumb.jpg`, Sync.ids.photos, bt, 'image/jpeg');
      r.t = ft.id;
      if (bf) { const ff = await Drive.create(`${it.id}-${r.lid}.jpg`, Sync.ids.photos, bf, 'image/jpeg'); r.f = ff.id; } else r.f = ft.id;
      changed = true;
    }
    if (changed) { it.updatedAt = now(); dirty = true; }
  }
  if (dirty) saveLocal();
}
function renderPill() {
  const p = $('#syncPill'); if (!p) return;
  const map = { local: 'This device', signedout: 'Sign in', offline: 'Offline', reconnect: 'Reconnect', syncing: 'Syncing', synced: 'Synced', error: 'Sync error' };
  p.dataset.s = Sync.status; $('#syncText').textContent = map[Sync.status] || Sync.status;
}

/* ---------- item helpers ---------- */
const colorHex = c => (WINE_COLORS.find(w => w[0] === c) || WINE_COLORS[0])[2];
const colorLabel = c => (WINE_COLORS.find(w => w[0] === c) || [, ''])[1];
function title(i) { if (i.type === 'wine') return [i.producer, i.name].filter(Boolean).join(' ') || 'Untitled wine'; return i.name || i.brand || 'Untitled'; }
function subtitle(i) {
  if (i.type === 'wine') return [i.vintage || '', i.varietal, i.region].filter(Boolean).join(' · ');
  if (i.type === 'spirit') return [i.category, i.type === 'spirit' && i.name ? i.brand : ''].filter(Boolean).join(' · ');
  return [i.brand && i.name ? i.brand : '', i.category].filter(Boolean).join(' · ');
}
function wineStatus(i) {
  if (i.type !== 'wine') return null;
  const y = new Date().getFullYear(), f = +i.drinkFrom || 0, t = +i.drinkTo || 0;
  if (!f && !t) return null;
  if (f && y < f) return { k: 'hold', label: 'Hold until ' + f, cls: 'b-mut' };
  if (t && y > t) return { k: 'past', label: 'Past window', cls: 'b-bad' };
  if (t && y === t) return { k: 'last', label: 'Drink this year', cls: 'b-warn' };
  return { k: 'ready', label: 'Ready to drink', cls: 'b-ok' };
}
function expStatus(i) {
  const d = daysUntil(i.expires); if (d == null) return null;
  if (d < 0) return { k: 'expired', label: 'Expired', cls: 'b-bad', d };
  if (d <= (DB.meta.useSoonDays || 14)) return { k: 'soon', label: d === 0 ? 'Expires today' : `${d}d left`, cls: 'b-warn', d };
  return { k: 'ok', label: 'Exp ' + fmtDate(i.expires), cls: 'b-mut', d };
}
const lowStock = i => (i.par || 0) > 0 && (i.qty || 0) < i.par;
const qtyLabel = i => `${i.qty ?? 0}${i.unit && i.unit !== 'ea' && i.type !== 'wine' ? ' ' + i.unit : ''}`;
function badges(i) {
  const b = []; const w = wineStatus(i), e = expStatus(i);
  if (w) b.push(w); if (e && e.k !== 'ok') b.push(e);
  if (lowStock(i)) b.push({ label: 'Low stock', cls: 'b-warn' });
  if (i.needsDetails) b.push({ label: 'Needs details', cls: 'b-mut' });
  return b.map(x => `<span class="badge ${x.cls}">${esc(x.label)}</span>`).join(' ');
}
function haystack(i) { return [title(i), subtitle(i), i.notes, (i.tags || []).join(' '), i.location, i.bin, i.barcode, i.category, i.country, i.region, i.varietal, i.brand, colorLabel(i.color), TYPES[i.type]].join(' ').toLowerCase(); }
function matchQ(i, q) { if (!q) return true; const h = haystack(i); return q.toLowerCase().split(/\s+/).filter(Boolean).every(t => h.includes(t)); }
function googleQuery(i) { return i.type === 'wine' ? [i.producer, i.name, i.vintage, i.varietal, 'wine'].filter(Boolean).join(' ') : [i.brand, i.name].filter(Boolean).join(' '); }
const gURL = (q, img) => 'https://www.google.com/search?' + new URLSearchParams(img ? { q, udm: '2' } : { q }).toString();
function openExternal(url) { const w = window.open(url, '_blank', 'noopener'); if (!w) location.href = url; }

function saveItem(it) {
  it.updatedAt = now(); if (!it.createdAt) it.createdAt = now();
  if (it.needsDetails && (it.name || it.producer || it.brand)) it.needsDetails = false;
  DB.items[it.id] = it; markDirty(); render();
}
function deleteItem(id) {
  const old = DB.items[id]; if (!old) return;
  DB.items[id] = { id, deleted: true, updatedAt: now() };
  for (const l of lists()) { const n = l.entries.length; l.entries = l.entries.filter(e => e.itemId !== id); if (l.entries.length !== n) l.updatedAt = now(); }
  markDirty(); render();
  let undone = false;
  toast('Item deleted', { label: 'Undo', fn: () => { undone = true; old.updatedAt = now(); DB.items[id] = old; markDirty(); render(); } });
  setTimeout(() => { if (!undone) deleteDrivePhotos(old.photos); }, 6000);
}
function adjustQty(id, d) {
  const it = DB.items[id]; if (!it) return;
  it.qty = Math.max(0, Math.round(((it.qty || 0) + d) * 100) / 100); saveItem(it);
}

/* ---------- lists ---------- */
function shopping() {
  let l = DB.lists.shopping;
  if (!l || l.deleted) { l = { id: 'shopping', system: true, name: 'Shopping list', entries: [], updatedAt: 0, createdAt: 0 }; DB.lists.shopping = l; }
  return l;
}
function resolveEntry(e) {
  const it = e.itemId ? DB.items[e.itemId] : null, live = it && !it.deleted;
  return { ...e, item: live ? it : null, name: live ? title(it) : (e.text || '(removed item)'), sub: live ? subtitle(it) : '', unit: e.unit || (live ? (it.unit || '') : '') };
}
function listEntries(l) {
  const out = [];
  if (l.id === 'shopping') {
    const manual = new Set(l.entries.filter(e => e.itemId).map(e => e.itemId));
    items().filter(lowStock).forEach(i => { if (!manual.has(i.id)) out.push(resolveEntry({ id: 'auto-' + i.id, itemId: i.id, qty: Math.round((i.par - (i.qty || 0)) * 100) / 100, auto: true })); });
  }
  (l.entries || []).forEach(e => out.push(resolveEntry(e)));
  return out;
}
function touchList(l) { l.updatedAt = now(); DB.lists[l.id] = l; markDirty(); }
function newList(name) { const l = { id: 'l' + uid(), name, entries: [], createdAt: now(), updatedAt: now() }; DB.lists[l.id] = l; markDirty(); return l; }
function addToList(l, entry) { l.entries.push(Object.assign({ id: 'e' + uid(), qty: 1, done: false }, entry)); touchList(l); }

/* ---------- read-only share links ---------- */
function listSnapshot(l) {
  return {
    v: 1, name: l.id === 'shopping' ? 'Shopping list' : l.name, app: PREFS.appName, accent: accent(), updated: new Date().toISOString(),
    entries: listEntries(l).map(e => ({ text: e.name, sub: e.sub || '', qty: e.qty ?? '', unit: e.unit || '', done: !!e.done, t: e.item?.photos?.[0]?.t || null, url: e.item?.photos?.[0]?.url || null }))
  };
}
const publicSet = new Set(LS.get('cp.public', []));
async function publishShare(l) {
  const snap = listSnapshot(l);
  for (const e of snap.entries) {
    if (e.t && !publicSet.has(e.t)) { try { await Drive.makePublic(e.t); publicSet.add(e.t); LS.set('cp.public', [...publicSet]); } catch { e.t = null; } }
  }
  const hash = hashStr(JSON.stringify({ ...snap, updated: 0 }));
  if (l.share?.fileId && l.share.hash === hash) return;
  const blob = new Blob([JSON.stringify(snap)], { type: 'application/json' });
  if (l.share?.fileId) {
    try { await Drive.update(l.share.fileId, blob); }
    catch (e) { if (e.status === 404) { l.share = null; return publishShare(l); } throw e; }
  } else {
    const f = await Drive.create(`list-${l.id}.json`, Sync.ids.shares, blob, 'application/json');
    await Drive.makePublic(f.id);
    l.share = { fileId: f.id };
  }
  l.share.hash = hash; l.share.at = now(); l.updatedAt = now(); DB.lists[l.id] = l; dirty = true; saveLocal();
}
async function refreshShares() { for (const l of lists()) if (l.share?.fileId) { try { await publishShare(l); } catch (e) { console.warn('share refresh', e); } } }
async function b64url(str) {
  let bytes = new TextEncoder().encode(str), pre = 'j';
  if ('CompressionStream' in window) { try { const cs = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw')); bytes = new Uint8Array(await new Response(cs).arrayBuffer()); pre = 'z'; } catch { } }
  let bin = ''; bytes.forEach(b => bin += String.fromCharCode(b));
  return pre + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function shareList(l) {
  let url, live = false;
  if (CFG.apiKey && Auth.valid()) {
    try { await Sync.ensure(); await publishShare(l); url = baseURL() + 'share.html?f=' + encodeURIComponent(l.share.fileId); live = true; scheduleSync(); }
    catch (e) { console.error(e); toast('Could not publish live link, sharing a snapshot'); }
  }
  if (!url) { const snap = listSnapshot(l); snap.entries.forEach(e => { e.t = null; }); url = baseURL() + 'share.html#s=' + await b64url(JSON.stringify(snap)); }
  const name = l.id === 'shopping' ? 'Shopping list' : l.name;
  try { if (navigator.share) { await navigator.share({ title: name, text: `${name} (read-only)`, url }); } else { await navigator.clipboard.writeText(url); toast(live ? 'Live link copied' : 'Snapshot link copied'); } }
  catch (e) { if (e.name !== 'AbortError') { try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { promptBox('Share link', live ? 'Live read-only link' : 'Snapshot link', url, 'Done'); } } }
  render();
}
async function revokeShare(l) {
  if (!l.share?.fileId) return;
  if (!(await confirmBox('Stop sharing?', 'The read-only link will stop working for anyone who has it.', 'Stop sharing', true))) return;
  try { if (Auth.valid()) await Drive.del(l.share.fileId); } catch { }
  l.share = null; touchList(l); render(); toast('Link turned off');
}

/* ---------- inventory filtering / sorting / grouping ---------- */
const SORTS = {
  name: ['Name', (a, b) => title(a).localeCompare(title(b))],
  recent: ['Recently added', (a, b) => (b.createdAt || 0) - (a.createdAt || 0)],
  vintage: ['Vintage', (a, b) => (parseInt(a.vintage) || 9999) - (parseInt(b.vintage) || 9999)],
  window: ['Drink-by year', (a, b) => (+a.drinkTo || 9999) - (+b.drinkTo || 9999)],
  expires: ['Expiry date', (a, b) => (a.expires || '9999').localeCompare(b.expires || '9999')],
  rating: ['Rating', (a, b) => (b.rating || 0) - (a.rating || 0)],
  qty: ['Quantity', (a, b) => (b.qty || 0) - (a.qty || 0)],
  price: ['Price', (a, b) => (b.price || 0) - (a.price || 0)]
};
const SORTS_FOR = { cellar: ['name', 'recent', 'vintage', 'window', 'rating', 'qty', 'price'], pantry: ['name', 'recent', 'expires', 'qty', 'price'] };
const GROUPS = { none: 'No grouping', color: 'Color', varietal: 'Varietal', region: 'Region', country: 'Country', vintage: 'Vintage', category: 'Category', location: 'Location', status: 'Status', tag: 'Tag', type: 'Type' };
const GROUPS_FOR = { cellar: ['none', 'color', 'varietal', 'region', 'country', 'vintage', 'category', 'location', 'status', 'tag'], pantry: ['none', 'category', 'location', 'status', 'tag'] };
function groupKeys(i, g) {
  switch (g) {
    case 'color': return [i.type === 'wine' ? (colorLabel(i.color) || 'Unspecified') : (i.category || 'Spirits')];
    case 'category': return [i.category || 'Uncategorized'];
    case 'tag': return (i.tags && i.tags.length) ? i.tags : ['Untagged'];
    case 'type': return [TYPES[i.type]];
    case 'status': { const w = wineStatus(i), e = expStatus(i); if (e && e.k !== 'ok') return [e.k === 'expired' ? 'Expired' : 'Use soon']; if (lowStock(i)) return ['Low stock']; if (w) return [w.k === 'ready' ? 'Ready to drink' : w.k === 'hold' ? 'Holding' : w.k === 'past' ? 'Past window' : 'Drink this year']; return ['Other']; }
    default: return [String(i[g] || 'Unspecified')];
  }
}
function tabItems(tab) {
  const all = items();
  if (tab === 'pantry') return all.filter(i => i.type === 'food');
  const seg = PREFS.cellarSeg; return all.filter(i => seg === 'all' ? i.type !== 'food' : i.type === seg);
}
function matchChip(i, k, v) {
  switch (k) {
    case 'color': return i.color === v;
    case 'cat': return i.category === v;
    case 'loc': return i.location === v;
    case 'tag': return (i.tags || []).includes(v);
    case 'st':
      if (v === 'low') return lowStock(i);
      if (v === 'needs') return !!i.needsDetails;
      if (v === 'soon' || v === 'expired') { const e = expStatus(i); return !!e && e.k === v; }
      { const w = wineStatus(i); return !!w && w.k === v; }
  }
  return true;
}
function applyFilters(arr, tab) {
  const groups = {};
  (UI.filters[tab] || []).forEach(v => { const k = v.slice(0, v.indexOf(':')); (groups[k] = groups[k] || []).push(v.slice(v.indexOf(':') + 1)); });
  const showEmpty = (groups.x || []).includes('empty');
  return arr.filter(i => {
    if (!showEmpty && (i.qty || 0) <= 0 && !i.needsDetails) return false;
    for (const k in groups) { if (k === 'x') continue; if (!groups[k].some(v => matchChip(i, k, v))) return false; }
    return matchQ(i, UI.q[tab]);
  });
}
function chipDefs(tab) {
  const arr = tabItems(tab), c = [];
  const uniq = f => [...new Set(arr.map(f).flat().filter(Boolean))].sort();
  if (tab === 'cellar') {
    if (PREFS.cellarSeg !== 'spirit') WINE_COLORS.filter(w => arr.some(i => i.color === w[0])).forEach(w => c.push(['color:' + w[0], w[1], w[2]]));
    if (PREFS.cellarSeg !== 'wine') uniq(i => i.type === 'spirit' ? i.category : null).forEach(v => c.push(['cat:' + v, v]));
    [['ready', 'Ready'], ['last', 'Drink this year'], ['hold', 'Holding'], ['past', 'Past window']].forEach(([k, l]) => { if (arr.some(i => wineStatus(i)?.k === k)) c.push(['st:' + k, l]); });
  } else {
    uniq(i => i.category).forEach(v => c.push(['cat:' + v, v]));
    c.push(['st:soon', 'Use soon'], ['st:expired', 'Expired']);
  }
  c.push(['st:low', 'Low stock']);
  if (arr.some(i => i.needsDetails)) c.push(['st:needs', 'Needs details']);
  uniq(i => i.location).forEach(v => c.push(['loc:' + v, v]));
  uniq(i => i.tags || []).forEach(v => c.push(['tag:' + v, '#' + v]));
  c.push(['x:empty', tab === 'cellar' ? 'Show finished' : 'Show used up']);
  return c;
}

/* ---------- rendering ---------- */
const needWelcome = () => syncConfigured() && !Auth.signedIn() && !UI.localOnly;
function render(opts = {}) {
  const v = $('#view'); if (!v) return;
  const ae = document.activeElement;
  const typingInView = ae && v.contains(ae) && /INPUT|TEXTAREA|SELECT/.test(ae.tagName);
  $$('.tab').forEach(t => t.setAttribute('aria-current', t.dataset.tab === UI.tab ? 'page' : 'false'));
  const welcome = needWelcome();
  $('#tabbar').classList.toggle('hidden', welcome);
  $('#fab').classList.toggle('hidden', welcome || UI.tab === 'settings' || UI.selecting);
  document.body.classList.toggle('selecting', UI.selecting);
  if (typingInView && !opts.force) {
    if (UI.tab === 'cellar' || UI.tab === 'pantry') renderInvContent(UI.tab);
  } else {
    let html;
    if (welcome) html = welcomeHTML();
    else if (UI.tab === 'home') html = homeHTML();
    else if (UI.tab === 'cellar' || UI.tab === 'pantry') html = inventoryHTML(UI.tab);
    else if (UI.tab === 'lists') html = listsHTML();
    else html = settingsHTML();
    v.innerHTML = html;
    if (opts.anim) { v.style.animation = 'none'; void v.offsetHeight; v.style.animation = ''; }
    hydrate(v);
  }
  renderBulkBar();
  for (const s of Sheets.stack) if (s.refresh) { const a = document.activeElement; if (!(a && s.el.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) s.refresh(); }
}
function itemCard(i) {
  const sel = UI.sel.has(i.id);
  return `<button class="card it ${sel ? 'sel' : ''}" data-act="item" data-id="${esc(i.id)}">${phHTML(i)}<span class="check">${sel ? ICON.check : ''}</span><span class="qty">${esc(qtyLabel(i))}</span><div class="meta"><div class="t">${esc(title(i))}</div><div class="s ell">${esc(subtitle(i) || TYPES[i.type])}</div><div style="margin-top:4px">${badges(i)}</div></div></button>`;
}
function homeHTML() {
  const all = items();
  const wines = all.filter(i => i.type === 'wine'), spirits = all.filter(i => i.type === 'spirit'), foods = all.filter(i => i.type === 'food');
  const bottles = wines.reduce((s, i) => s + (i.qty || 0), 0);
  const soon = all.filter(i => { const e = expStatus(i); return e && (e.k === 'soon' || e.k === 'expired') && (i.qty || 0) > 0; }).sort((a, b) => daysUntil(a.expires) - daysUntil(b.expires));
  const ready = wines.filter(i => (i.qty || 0) > 0 && ['ready', 'last', 'past'].includes(wineStatus(i)?.k)).sort((a, b) => (+a.drinkTo || 9999) - (+b.drinkTo || 9999));
  const low = all.filter(lowStock), needs = all.filter(i => i.needsDetails);
  const recent = [...all].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 12);
  const h = new Date().getHours(), greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  let s = banners();
  s += `<div class="hero"><h2>${greet}</h2><p>${bottles} bottle${bottles === 1 ? '' : 's'} of wine · ${spirits.length} spirits · ${foods.length} pantry items</p></div>`;
  s += `<div class="stats">
    <button class="card stat" data-act="goto" data-tab="cellar" data-seg="wine"><b>${bottles}</b><span>Bottles</span></button>
    <button class="card stat" data-act="goto" data-tab="cellar" data-seg="wine" data-f="st:ready"><b>${ready.length}</b><span>Ready to drink</span></button>
    <button class="card stat ${soon.length ? 'warn' : ''}" data-act="goto" data-tab="pantry" data-f="st:soon,st:expired"><b>${soon.length}</b><span>Use soon</span></button>
    <button class="card stat ${low.length ? 'bad' : ''}" data-act="openList" data-id="shopping"><b>${low.length}</b><span>Low stock</span></button></div>`;
  if (!all.length) {
    s += `<div class="empty"><svg viewBox="0 0 64 64">${ART.bottle('currentColor').replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg><h3>Nothing catalogued yet</h3><p>Tap + to snap a label, scan a barcode, or import a CSV.</p>
      <div class="btnrow" style="justify-content:center;margin-top:14px"><button class="btn pri" data-act="openAdd">${ICON.plus} Add first item</button><button class="btn" data-act="sampleData">Load sample data</button></div></div>`;
    return s;
  }
  const strip = (arr) => `<div class="hscroll">${arr.map(itemCard).join('')}</div>`;
  if (soon.length) s += `<div class="section"><h2>Use soon</h2><button data-act="goto" data-tab="pantry" data-f="st:soon,st:expired">See all</button></div>${strip(soon.slice(0, 12))}`;
  if (ready.length) s += `<div class="section"><h2>Open these first</h2><button data-act="goto" data-tab="cellar" data-seg="wine" data-sort="window">See all</button></div>${strip(ready.slice(0, 12))}`;
  if (low.length) s += `<div class="section"><h2>Running low</h2><button data-act="openList" data-id="shopping">Shopping list</button></div><div class="list">${low.slice(0, 6).map(itemCard).join('')}</div>`;
  if (needs.length) s += `<div class="section"><h2>Needs details</h2><button data-act="goto" data-tab="cellar" data-seg="all" data-f="st:needs">See all</button></div>${strip(needs.slice(0, 12))}`;
  s += `<div class="section"><h2>Recently added</h2></div>${strip(recent)}`;
  return s;
}
function banners() {
  let s = '';
  if (syncConfigured() && Auth.signedIn() && !Auth.valid()) s += `<div class="banner">${ICON.google_g.replace('<svg', '<svg width="20" height="20"')}<span>Google session expired. Changes are saved on this phone.</span><button class="btn sm pri" data-act="reconnect">Reconnect</button></div>`;
  if (!syncConfigured() && !LS.get('cp.hideDemo', false)) s += `<div class="banner"><span>Sync is not set up yet, so data stays on this device. See SETUP.md.</span><button class="btn sm" data-act="hideDemo">OK</button></div>`;
  return s;
}
function inventoryHTML(tab) {
  const sorts = SORTS_FOR[tab], groups = GROUPS_FOR[tab];
  const so = sorts.includes(PREFS.sort[tab]) ? PREFS.sort[tab] : sorts[0], gr = groups.includes(PREFS.group[tab]) ? PREFS.group[tab] : 'none';
  let s = banners();
  if (tab === 'cellar') s += `<div class="seg" style="margin-bottom:10px">${[['wine', 'Wine'], ['spirit', 'Spirits & bar'], ['all', 'All']].map(([k, l]) => `<button data-act="seg" data-v="${k}" aria-pressed="${PREFS.cellarSeg === k}">${l}</button>`).join('')}</div>`;
  s += `<div class="toolbar"><label class="search">${ICON.google}<input type="search" id="invQ" data-tab="${tab}" placeholder="Search ${tab === 'cellar' ? 'cellar' : 'pantry'}" value="${esc(UI.q[tab])}" autocomplete="off"></label>
    <button class="icon-btn" data-act="layout" aria-label="Toggle layout">${PREFS.layout === 'grid' ? ICON.rows : ICON.grid}</button>
    <button class="icon-btn" data-act="selectMode" aria-label="Select">${ICON.select}</button></div>`;
  s += `<div class="row" style="margin-bottom:8px"><select class="sel grow" data-pref="sort" data-tab="${tab}" aria-label="Sort">${sorts.map(k => `<option value="${k}" ${k === so ? 'selected' : ''}>Sort: ${SORTS[k][0]}</option>`).join('')}</select>
    <select class="sel grow" data-pref="group" data-tab="${tab}" aria-label="Group">${groups.map(k => `<option value="${k}" ${k === gr ? 'selected' : ''}>${k === 'none' ? 'No grouping' : 'Group: ' + GROUPS[k]}</option>`).join('')}</select></div>`;
  s += `<div class="chips">${chipDefs(tab).map(([v, l, sw]) => `<button class="chip" data-act="chip" data-tab="${tab}" data-v="${esc(v)}" aria-pressed="${(UI.filters[tab] || []).includes(v)}">${sw ? `<span class="sw" style="background:${sw}"></span>` : ''}${esc(l)}</button>`).join('')}</div>`;
  s += `<div id="invContent">${invContentHTML(tab)}</div>`;
  return s;
}
function invContentHTML(tab) {
  const so = PREFS.sort[tab] in SORTS ? PREFS.sort[tab] : 'name', gr = PREFS.group[tab] || 'none';
  const arr = applyFilters(tabItems(tab), tab).sort(SORTS[so][1]);
  if (!arr.length) {
    const any = tabItems(tab).length;
    return `<div class="empty"><h3>${any ? 'No matches' : 'Empty ' + (tab === 'cellar' ? 'cellar' : 'pantry')}</h3><p>${any ? 'Try clearing filters or search the web.' : 'Tap + to add something.'}</p>${UI.q[tab] ? `<div class="btnrow" style="justify-content:center"><button class="btn" data-act="google" data-q="${esc(UI.q[tab])}">${ICON.google_g.replace('<svg', '<svg width="18" height="18"')} Google</button><button class="btn" data-act="googleImg" data-q="${esc(UI.q[tab])}">${ICON.images} Images</button></div>` : ''}</div>`;
  }
  const cls = PREFS.layout === 'grid' ? 'grid' : 'list';
  const total = arr.reduce((s, i) => s + (i.qty || 0), 0);
  let s = `<div class="muted small" style="margin:2px 2px 8px">${arr.length} item${arr.length === 1 ? '' : 's'} · ${Math.round(total * 100) / 100} on hand</div>`;
  if (gr === 'none') return s + `<div class="${cls}">${arr.map(itemCard).join('')}</div>`;
  const g = new Map(); arr.forEach(i => groupKeys(i, gr).forEach(k => { if (!g.has(k)) g.set(k, []); g.get(k).push(i); }));
  const keys = [...g.keys()].sort((a, b) => gr === 'vintage' ? (parseInt(a) || 9999) - (parseInt(b) || 9999) : a.localeCompare(b));
  return s + keys.map(k => `<div class="group-h"><span>${esc(k)}</span><span class="muted small">${g.get(k).reduce((s, i) => s + (i.qty || 0), 0)}</span></div><div class="${cls}">${g.get(k).map(itemCard).join('')}</div>`).join('');
}
function renderInvContent(tab) { const c = $('#invContent'); if (c) { c.innerHTML = invContentHTML(tab); hydrate(c); } }
function renderBulkBar() {
  let bar = $('#bulkbar');
  if (!UI.selecting) { if (bar) bar.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'bulkbar'; bar.className = 'bulkbar'; document.body.append(bar); }
  const n = UI.sel.size;
  bar.innerHTML = `<b style="padding:0 6px">${n}</b><button class="btn" data-act="bulk" data-v="list">${ICON.list} List</button><button class="btn" data-act="bulk" data-v="tag">Tag</button><button class="btn" data-act="bulk" data-v="loc">Move</button><button class="btn" data-act="bulk" data-v="del">${ICON.trash}</button><button class="btn" data-act="selectMode" style="margin-left:auto">Done</button>`;
}
function listsHTML() {
  const sh = shopping(), shCount = listEntries(sh).filter(e => !e.done).length;
  const others = lists().filter(l => l.id !== 'shopping').sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const card = (l, n, sub, ic) => `<button class="card lcard" data-act="openList" data-id="${esc(l.id)}"><span class="ic">${ic}</span><div class="grow"><div class="ell" style="font-weight:600">${esc(l.name)}</div><div class="muted small">${sub}</div></div><span class="badge b-mut">${n}</span>${l.share?.fileId ? `<span class="badge b-ok">Shared</span>` : ''}</button>`;
  let s = banners() + `<div class="section" style="margin-top:4px"><h2>Lists</h2><button data-act="newList">+ New list</button></div>`;
  s += card(sh, shCount, 'Fills itself from items below their par level', ICON.cart);
  s += others.length ? others.map(l => card(l, (l.entries || []).filter(e => !e.done).length, `Updated ${ago(l.updatedAt)}`, ICON.list)).join('') : `<div class="empty" style="padding:24px"><p>Make lists for parties, gifts, recipes or "drink this month".</p><button class="btn pri" data-act="newList">${ICON.plus} New list</button></div>`;
  return s;
}
function welcomeHTML() {
  return `<div class="welcome"><span class="logo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2h8l-1 7a3 3 0 0 1-6 0z"/><path d="M12 12v9M8 21h8"/></svg></span>
  <h2>${esc(PREFS.appName)}</h2><p class="muted" style="max-width:340px">Sign in with your shared home Google account. Your inventory and photos are stored in a folder in that account's Google Drive and stay in sync on every phone signed in to it.</p>
  <button class="btn pri" data-act="signIn" style="height:52px;padding:0 22px">${ICON.google_g.replace('<svg', '<svg width="20" height="20" style="background:#fff;border-radius:50%;padding:2px"')} Continue with Google</button>
  <button class="btn" data-act="localOnly" style="background:transparent;border:0">Use on this device only</button></div>`;
}
function settingsHTML() {
  const p = PREFS, seg = (k, opts) => `<div class="seg">${opts.map(([v, l]) => `<button data-act="pref" data-k="${k}" data-v="${v}" aria-pressed="${String(p[k]) === String(v)}">${l}</button>`).join('')}</div>`;
  const tog = (k, on) => `<button class="toggle" role="switch" aria-checked="${on}" data-act="prefToggle" data-k="${k}"></button>`;
  const fontSel = k => `<select class="sel" data-pref="${k}" style="max-width:60%">${Object.entries(FONTS).map(([fk, f]) => `<option value="${fk}" ${p[k] === fk ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select>`;
  const signed = Auth.signedIn(), ids = Sync.ids;
  const shared = lists().filter(l => l.share?.fileId);
  let s = `<div class="card set"><h3>Appearance</h3>
    <div class="srow"><div class="l">Mode</div>${seg('mode', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']])}</div>
    <div class="srow" style="display:block"><div class="l">Color theme</div><div class="swatches">${Object.entries(PALETTES).map(([k, c]) => `<button class="swatch" style="background:${c}" aria-label="${k}" data-act="palette" data-v="${k}" aria-pressed="${!p.accent && p.palette === k}"></button>`).join('')}</div></div>
    <div class="srow"><div class="l">Custom accent<small>Pick any color</small></div><div class="row"><input type="color" data-pref="accent" value="${accent()}">${p.accent ? `<button class="btn sm" data-act="pref" data-k="accent" data-v="">Reset</button>` : ''}</div></div>
    <div class="srow"><div class="l">Heading font</div>${fontSel('headFont')}</div>
    <div class="srow"><div class="l">Body font</div>${fontSel('bodyFont')}</div>
    <div class="srow"><div class="l">Text size<small>${p.fontScale}%</small></div><input type="range" min="85" max="125" step="5" value="${p.fontScale}" data-pref="fontScale"></div>
    <div class="srow"><div class="l">Corners</div>${seg('radius', [[6, 'Sharp'], [16, 'Soft'], [24, 'Round']])}</div>
    <div class="srow"><div class="l">Density</div>${seg('density', [['compact', 'Compact'], ['comfortable', 'Comfy']])}</div>
    <div class="srow"><div class="l">Item layout</div>${seg('layout', [['grid', 'Grid'], ['list', 'List']])}</div>
    <div class="srow"><div class="l">Frosted glass bars</div>${tog('glass', p.glass)}</div>
    <div class="srow"><div class="l">Reduce motion</div>${tog('motion', p.motion === 'reduced')}</div>
    <div class="srow"><div class="l">App name</div><input class="sel" style="max-width:55%" data-pref="appName" value="${esc(p.appName)}"></div>
    <div class="srow"><div class="l muted small">Appearance is saved per phone, so each of you can have your own look.</div></div></div>`;
  s += `<div class="card set"><h3>Inventory</h3>
    <div class="srow"><div class="l">"Use soon" window<small>Days before expiry to flag food</small></div><input class="sel" style="width:80px" type="number" min="1" max="120" data-meta="useSoonDays" value="${DB.meta.useSoonDays}"></div>
    <div class="srow" style="display:block"><div class="l">Storage locations<small>Shared between phones</small></div>
      <div class="chips" style="flex-wrap:wrap;margin-top:8px">${DB.meta.locations.map(l => `<span class="chip">${esc(l)} <button data-act="delLoc" data-v="${esc(l)}" aria-label="Remove">×</button></span>`).join('')}<button class="chip" data-act="addLoc">+ Add</button></div></div></div>`;
  s += `<div class="card set"><h3>Google sync</h3>`;
  if (!syncConfigured()) s += `<div class="srow"><div class="l">Not configured<small>Add your OAuth client ID to config.js (see SETUP.md). Until then, data stays on this device.</small></div></div>`;
  else {
    s += `<div class="srow"><div class="l">${signed ? esc(Auth.email || 'Signed in') : 'Signed out'}<small>${signed ? `Status: ${esc(Sync.status)}${Sync.detail ? ' · ' + esc(Sync.detail.slice(0, 80)) : ''} · Last sync ${ago(LS.get('cp.lastSync', 0))}` : 'Sign in with the shared home account'}</small></div>${signed ? `<button class="btn sm" data-act="signOut">Sign out</button>` : `<button class="btn sm pri" data-act="signIn">Sign in</button>`}</div>`;
    if (signed) s += `<div class="srow"><div class="l">Sync now</div><button class="btn sm" data-act="syncNow">Sync</button></div>`;
    if (ids.folder) s += `<div class="srow"><div class="l">Drive folder<small>${esc(CFG.folderName)}</small></div><a class="btn sm" href="https://drive.google.com/drive/folders/${esc(ids.folder)}" target="_blank" rel="noopener">Open</a></div>`;
    s += `<div class="srow"><div class="l">Live share links<small>${CFG.apiKey ? 'Enabled' : 'Add apiKey to config.js; until then shares are snapshots'}</small></div></div>`;
  }
  s += `</div>`;
  s += `<div class="card set"><h3>Shared lists</h3>${shared.length ? shared.map(l => `<div class="srow"><div class="l ell">${esc(l.name)}<small>Updated ${ago(l.share.at)}</small></div><div class="row" style="gap:6px"><button class="btn sm" data-act="shareList" data-id="${esc(l.id)}">Copy</button><button class="btn sm danger" data-act="revoke" data-id="${esc(l.id)}">Stop</button></div></div>`).join('') : `<div class="srow"><div class="l muted small">No live links. Open a list and tap Share.</div></div>`}</div>`;
  s += `<div class="card set"><h3>Data</h3>
    <div class="srow"><div class="l">Export CSV<small>Spreadsheet of every item</small></div><button class="btn sm" data-act="exportCSV">${ICON.download}</button></div>
    <div class="srow"><div class="l">Import CSV<small>Adds new items, updates matching IDs</small></div><button class="btn sm" data-act="importCSV">${ICON.upload}</button></div>
    <div class="srow"><div class="l">Full backup (JSON)<small>Items, lists and settings, no photos</small></div><button class="btn sm" data-act="exportJSON">${ICON.download}</button></div>
    <div class="srow"><div class="l">Restore backup<small>Merges into current data</small></div><button class="btn sm" data-act="importJSON">${ICON.upload}</button></div>
    ${items().some(i => (i.tags || []).includes('sample')) ? `<div class="srow"><div class="l">Remove sample data</div><button class="btn sm danger" data-act="removeSamples">Remove</button></div>` : ''}
    <div class="srow"><div class="l">Reset this phone<small>Clears the local copy; Drive data is untouched</small></div><button class="btn sm danger" data-act="resetLocal">Reset</button></div></div>`;
  s += `<div class="card set"><h3>About</h3><div class="srow"><div class="l">Install on your home screen<small>Browser menu → Add to Home screen / Install app</small></div></div><div class="srow"><div class="l muted small">Version ${VERSION}</div></div></div>`;
  return s;
}

/* ---------- item detail ---------- */
function openItem(id) {
  const s = openSheet({ title: '', full: true, body: '' });
  const fill = () => {
    const i = DB.items[id];
    if (!i || i.deleted) { closeSheet(s); return; }
    const ph = i.photos || [];
    const fields = [];
    const add = (l, v) => { if (v !== undefined && v !== null && v !== '') fields.push([l, v]); };
    if (i.type === 'wine') { add('Vintage', i.vintage); add('Color', colorLabel(i.color)); add('Varietal', i.varietal); add('Region', i.region); add('Country', i.country); add('Drink window', (i.drinkFrom || i.drinkTo) ? `${i.drinkFrom || '…'} – ${i.drinkTo || '…'}` : ''); }
    else { add('Brand', i.name ? i.brand : ''); add('Category', i.category); }
    add('Location', [i.location, i.bin].filter(Boolean).join(' · ')); add('Par level', i.par || ''); if (i.type === 'food') { add('Expires', fmtDate(i.expires)); add('Opened', fmtDate(i.opened)); }
    add('Rating', i.rating ? '★'.repeat(i.rating) + '☆'.repeat(5 - i.rating) : ''); add('Price', i.price != null && i.price !== '' ? '$' + Number(i.price).toFixed(2) : ''); add('Purchased', fmtDate(i.purchased)); add('Barcode', i.barcode);
    s.el.querySelector('.sh-head h3').textContent = TYPES[i.type];
    s.el.querySelector('.sh-body').innerHTML = `
      <div class="gallery">${ph.length ? ph.map(r => `<div class="ph" style="background:${artFor(i).bg}"><img alt="" data-pr="${regRef(r)}" data-sz="f"></div>`).join('') : phHTML(i, 't')}</div>
      ${ph.length > 1 ? `<div class="muted small" style="text-align:center;margin:-8px 0 10px">${ph.length} photos · swipe</div>` : ''}
      <h2 style="font-size:1.5rem">${esc(title(i))}</h2><div class="muted">${esc(subtitle(i))}</div><div style="margin-top:6px">${badges(i)}</div>
      <div class="row" style="margin-top:14px"><div class="grow"><div class="muted small" style="font-weight:600">ON HAND</div><div style="font-size:1.6rem;font-weight:700;font-family:var(--font-head)">${esc(qtyLabel(i))}</div></div>
        <div class="stepper" style="width:170px"><button data-act="qty" data-id="${esc(i.id)}" data-d="-1" aria-label="Decrease">−</button><input value="${esc(i.qty ?? 0)}" inputmode="decimal" data-act-input="qtySet" data-id="${esc(i.id)}" aria-label="Quantity"><button data-act="qty" data-id="${esc(i.id)}" data-d="1" aria-label="Increase">+</button></div></div>
      ${fields.length ? `<div class="kv">${fields.map(([l, v]) => `<div><span>${esc(l)}</span>${esc(v)}</div>`).join('')}</div>` : ''}
      ${i.notes ? `<div class="card" style="padding:12px;margin:10px 0;white-space:pre-wrap">${esc(i.notes)}</div>` : ''}
      ${(i.tags || []).length ? `<div>${i.tags.map(t => `<span class="tag">#${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="actions">
        <button class="btn" data-act="edit" data-id="${esc(i.id)}">${ICON.edit}Edit</button>
        <button class="btn" data-act="toList" data-id="${esc(i.id)}">${ICON.list}Add to list</button>
        <button class="btn" data-act="dup" data-id="${esc(i.id)}">${ICON.copy}Duplicate</button>
        <button class="btn" data-act="google" data-q="${esc(googleQuery(i))}">${ICON.google_g.replace('<svg', '<svg width="18" height="18"')}Google</button>
        <button class="btn" data-act="googleImg" data-q="${esc(googleQuery(i))}">${ICON.images}Images</button>
        <button class="btn danger" data-act="delItem" data-id="${esc(i.id)}">${ICON.trash}Delete</button></div>
      <p class="muted small" style="margin-top:16px">Added ${i.createdAt ? new Date(i.createdAt).toLocaleDateString() : ''} · updated ${ago(i.updatedAt)}</p>`;
    hydrate(s.el);
  };
  s.refresh = fill; fill();
}

/* ---------- edit form ---------- */
const FIELDS = {
  wine: ['producer', 'name', 'vintage', 'color', 'varietal', 'region', 'country', 'location', 'bin', 'qty', 'par', 'drinkFrom', 'drinkTo', 'rating', 'price', 'purchased', 'barcode', 'tags', 'notes'],
  spirit: ['name', 'brand', 'catSpirit', 'location', 'bin', 'qty', 'unit', 'par', 'rating', 'price', 'purchased', 'barcode', 'tags', 'notes'],
  food: ['name', 'brand', 'catFood', 'location', 'qty', 'unit', 'par', 'expires', 'opened', 'price', 'purchased', 'barcode', 'tags', 'notes']
};
const NUMERIC = ['qty', 'par', 'drinkFrom', 'drinkTo', 'rating', 'price'];
function datalists() {
  const all = items(), u = (f, base = []) => [...new Set([...base, ...all.map(f)].filter(Boolean))].sort();
  const dl = (id, arr) => `<datalist id="${id}">${arr.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
  return dl('dlLoc', u(i => i.location, DB.meta.locations)) + dl('dlVar', u(i => i.varietal, VARIETALS)) + dl('dlReg', u(i => i.region)) + dl('dlCountry', u(i => i.country, ['USA', 'France', 'Italy', 'Spain', 'Portugal', 'Germany', 'Austria', 'Argentina', 'Chile', 'Australia', 'New Zealand', 'South Africa'])) + dl('dlBrand', u(i => i.brand)) + dl('dlTags', u(i => i.tags || []));
}
function openEdit(src, opts = {}) {
  const d = clone(src);
  d.photos = d.photos || []; d.type = d.type || defaultType();
  const isNew = !DB.items[d.id];
  const fld = (n, label, v, { type = 'text', types = 'wine spirit food', full = false, list = '', attrs = '' } = {}) =>
    `<div class="field ${full ? 'full' : ''}" data-types="${types}"><label for="f_${n}">${label}</label><input id="f_${n}" name="${n}" type="${type}" value="${esc(v ?? '')}" ${list ? `list="${list}"` : ''} ${attrs}></div>`;
  const sel = (n, label, opts2, v, types, full) => `<div class="field ${full ? 'full' : ''}" data-types="${types}"><label for="f_${n}">${label}</label><select id="f_${n}" name="${n}"><option value="">—</option>${opts2.map(o => { const [val, lab] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(val)}" ${String(v ?? '') === String(val) ? 'selected' : ''}>${esc(lab)}</option>`; }).join('')}</select></div>`;
  const step = (n, label, v, types) => `<div class="field" data-types="${types}"><label for="f_${n}">${label}</label><div class="stepper"><button type="button" data-e="step" data-n="${n}" data-d="-1">−</button><input id="f_${n}" name="${n}" type="number" inputmode="decimal" step="any" min="0" value="${esc(v ?? '')}"><button type="button" data-e="step" data-n="${n}" data-d="1">+</button></div></div>`;
  const body = `<form id="editForm" autocomplete="off" onsubmit="return false">
    <div class="photos" id="ePhotos"></div>
    <div class="seg" style="margin-bottom:14px">${Object.entries(TYPES).map(([k, l]) => `<button type="button" data-e="type" data-v="${k}" aria-pressed="${d.type === k}">${l}</button>`).join('')}</div>
    <div class="fgrid">
      ${fld('producer', 'Producer / winery', d.producer, { types: 'wine', full: true })}
      ${fld('name', 'Name', d.name, { full: true, attrs: 'enterkeyhint="next"' })}
      ${fld('brand', 'Brand', d.brand, { types: 'spirit food', full: true, list: 'dlBrand' })}
      ${fld('vintage', 'Vintage', d.vintage, { types: 'wine', attrs: 'inputmode="numeric" placeholder="2019 or NV"' })}
      ${sel('color', 'Color', WINE_COLORS.map(w => [w[0], w[1]]), d.color, 'wine')}
      ${fld('varietal', 'Varietal', d.varietal, { types: 'wine', full: true, list: 'dlVar' })}
      ${fld('region', 'Region', d.region, { types: 'wine', list: 'dlReg' })}
      ${fld('country', 'Country', d.country, { types: 'wine', list: 'dlCountry' })}
      ${sel('catSpirit', 'Category', SPIRIT_CATS, d.type === 'spirit' ? d.category : '', 'spirit', true)}
      ${sel('catFood', 'Category', FOOD_CATS, d.type === 'food' ? d.category : '', 'food', true)}
      ${fld('location', 'Location', d.location, { list: 'dlLoc' })}
      ${fld('bin', 'Rack / bin', d.bin, { types: 'wine spirit' })}
      ${step('qty', 'Quantity', d.qty ?? 1, 'wine spirit food')}
      ${sel('unit', 'Unit', UNITS, d.unit || 'ea', 'spirit food')}
      ${step('par', 'Par level (restock below)', d.par ?? '', 'wine spirit food')}
      ${fld('expires', 'Expires', d.expires, { type: 'date', types: 'food' })}
      ${fld('opened', 'Opened', d.opened, { type: 'date', types: 'food' })}
      ${fld('drinkFrom', 'Drink from (year)', d.drinkFrom, { types: 'wine', attrs: 'inputmode="numeric"' })}
      ${fld('drinkTo', 'Drink by (year)', d.drinkTo, { types: 'wine', attrs: 'inputmode="numeric"' })}
      ${sel('rating', 'Rating', [[1, '★'], [2, '★★'], [3, '★★★'], [4, '★★★★'], [5, '★★★★★']], d.rating, 'wine spirit food')}
      ${fld('price', 'Price paid', d.price, { attrs: 'inputmode="decimal"' })}
      ${fld('purchased', 'Purchased', d.purchased, { type: 'date' })}
      ${fld('barcode', 'Barcode', d.barcode, { attrs: 'inputmode="numeric"' })}
      ${fld('tags', 'Tags (comma separated)', (d.tags || []).join(', '), { full: true, list: 'dlTags' })}
      <div class="field full" data-types="wine spirit food"><label for="f_notes">${d.type === 'wine' ? 'Tasting notes' : 'Notes'}</label><textarea id="f_notes" name="notes">${esc(d.notes || '')}</textarea></div>
    </div>
    <div class="btnrow" style="margin-bottom:8px"><button type="button" class="btn sm" data-e="gimg">${ICON.images} Find image on Google</button><button type="button" class="btn sm" data-e="gweb">${ICON.google} Look it up</button></div>
    <p class="muted small">To use a web photo: in Google Images, long-press the picture, choose “Copy image address”, then tap Link above.</p>
    ${datalists()}</form>`;
  const s = openSheet({ title: isNew ? 'New item' : 'Edit item', full: true, body, foot: `<button class="btn grow" data-e="cancel">Cancel</button><button class="btn pri grow" data-e="save">Save</button>` });
  const form = $('#editForm', s.el);
  const applyType = () => {
    $$('[data-types]', form).forEach(f => f.classList.toggle('hidden', !f.dataset.types.split(' ').includes(d.type)));
    $$('[data-e="type"]', s.el).forEach(b => b.setAttribute('aria-pressed', b.dataset.v === d.type));
  };
  const drawPhotos = () => {
    const box = $('#ePhotos', s.el);
    box.innerHTML = d.photos.map((r, k) => `<div class="p ${k === 0 ? 'star' : ''}" data-e="cover" data-k="${k}"><img alt="" data-pr="${regRef(r)}" data-sz="t" class="on"><button type="button" class="x" data-e="rmPhoto" data-k="${k}" aria-label="Remove photo">×</button></div>`).join('')
      + `<button type="button" class="add" data-e="cam">${ICON.camera}Camera</button><button type="button" class="add" data-e="lib">${ICON.image}Library</button><button type="button" class="add" data-e="link">${ICON.link}Link</button>`;
    hydrate(box);
  };
  const removed = [];
  const gather = () => {
    const fd = new FormData(form), out = {};
    for (const k of FIELDS[d.type]) { let v = fd.get(k); v = typeof v === 'string' ? v.trim() : v; out[k] = v; }
    return out;
  };
  const save = () => {
    const v = gather(), it = { id: d.id, type: d.type, photos: d.photos, createdAt: d.createdAt, needsDetails: d.needsDetails };
    for (const k of FIELDS[d.type]) {
      let val = v[k];
      if (k === 'catSpirit' || k === 'catFood') { it.category = val || ''; continue; }
      if (k === 'tags') { it.tags = (val || '').split(',').map(t => t.trim().replace(/^#/, '')).filter(Boolean); continue; }
      if (NUMERIC.includes(k)) { it[k] = num(val); continue; }
      it[k] = val || '';
    }
    if (it.qty == null) it.qty = 0;
    if (!it.name && !it.producer && !it.brand) it.needsDetails = true;
    saveItem(it); deleteDrivePhotos(removed);
    closeSheet(s); toast(isNew ? 'Added' : 'Saved');
    if (opts.afterSave) opts.afterSave(it);
  };
  s.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-e]'); if (!b) return;
    const a = b.dataset.e;
    if (a === 'type') { Object.assign(d, gather()); d.type = b.dataset.v; applyType(); }
    else if (a === 'step') { const inp = form.elements[b.dataset.n]; inp.value = Math.max(0, (num(inp.value) || 0) + Number(b.dataset.d)); }
    else if (a === 'cam' || a === 'lib') { pickImages(a === 'cam' ? 'camera' : 'library', async files => { for (const f of files) { try { d.photos.push(await ingestPhoto(f)); } catch { toast('Could not read that image'); } } drawPhotos(); }); }
    else if (a === 'link') { const u = await promptBox('Photo from the web', 'Image address (https://…)', '', 'Add', 'url'); if (u) { if (isHttps(u)) { d.photos.push({ url: u }); drawPhotos(); } else toast('Use an https:// image address'); } }
    else if (a === 'rmPhoto') { e.stopPropagation(); const [r] = d.photos.splice(+b.dataset.k, 1); if (r && (r.t || r.f)) removed.push(r); drawPhotos(); }
    else if (a === 'cover') { const k = +b.dataset.k; if (k > 0) { const [r] = d.photos.splice(k, 1); d.photos.unshift(r); drawPhotos(); } }
    else if (a === 'gimg' || a === 'gweb') { const q = googleQuery({ ...d, ...gather(), type: d.type }); if (!q.trim() || q === 'wine') return toast('Enter a name first'); openExternal(gURL(q, a === 'gimg')); }
    else if (a === 'cancel') closeSheet(s);
    else if (a === 'save') save();
  });
  applyType(); drawPhotos();
  if (isNew && !d.photos.length && !opts.noFocus) setTimeout(() => form.elements[d.type === 'wine' ? 'producer' : 'name']?.focus(), 420);
}
function defaultType() { return UI.tab === 'pantry' ? 'food' : (UI.tab === 'cellar' ? (PREFS.cellarSeg === 'spirit' ? 'spirit' : 'wine') : 'wine'); }
function blankItem(extra = {}) { return Object.assign({ id: 'i' + uid(), type: defaultType(), qty: 1, photos: [], tags: [] }, extra); }

/* ---------- image picking ---------- */
let pickCb = null;
function pickImages(kind, cb) { pickCb = cb; const inp = kind === 'camera' ? $('#pickCamera') : $('#pickLibrary'); inp.value = ''; inp.click(); }
function onPicked(e) { const files = [...(e.target.files || [])].filter(f => f.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp)$/i.test(f.name)); const cb = pickCb; pickCb = null; if (cb && files.length) cb(files); }

/* ---------- add / scan ---------- */
function openAdd() {
  const s = openSheet({ title: 'Add to inventory', body: `<div class="addgrid">
    <button class="card" data-x="snap">${ICON.camera}<b>Snap a photo</b><span>Photograph the label, then fill in details</span></button>
    <button class="card" data-x="scan">${ICON.scan}<b>Scan barcode</b><span>Looks up groceries automatically</span></button>
    <button class="card" data-x="manual">${ICON.type}<b>Type it in</b><span>Add with or without a photo</span></button>
    <button class="card" data-x="batch">${ICON.batch}<b>Batch photos</b><span>One item per photo, details later</span></button>
    <button class="card" data-x="csv">${ICON.upload}<b>Import CSV</b><span>Bring in an existing list</span></button>
    <button class="card" data-x="search">${ICON.google}<b>Search first</b><span>Check what you already have</span></button></div>` });
  s.el.addEventListener('click', e => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    const x = b.dataset.x; closeSheet(s);
    if (x === 'snap') pickImages('camera', async files => { const it = blankItem(); for (const f of files) it.photos.push(await ingestPhoto(f)); openEdit(it, { noFocus: true }); });
    else if (x === 'manual') openEdit(blankItem());
    else if (x === 'scan') setTimeout(openScanner, 300);
    else if (x === 'batch') setTimeout(batchAdd, 50);
    else if (x === 'csv') importCSV();
    else if (x === 'search') setTimeout(openSearch, 300);
  });
}
async function batchAdd() {
  const type = defaultType();
  pickImages('library', async files => {
    toast(`Adding ${files.length} photo${files.length === 1 ? '' : 's'}…`);
    let n = 0;
    for (const f of files) { try { const it = blankItem({ type, needsDetails: true, createdAt: now() + n }); it.photos.push(await ingestPhoto(f)); it.updatedAt = now(); DB.items[it.id] = it; n++; } catch { } }
    markDirty(); render(); toast(`${n} item${n === 1 ? '' : 's'} added. Fill them in from “Needs details”.`);
  });
}
let scanLock = false;
async function openScanner() {
  const s = openSheet({ title: 'Scan barcode', body: `<div id="scanBox"></div><p class="muted small" id="scanMsg">Point the camera at the barcode.</p>
    <div class="row"><div class="field grow" style="margin:0"><input id="manCode" inputmode="numeric" placeholder="Or type the number"></div><button class="btn pri" data-x="go">Look up</button></div>` });
  let scanner = null; scanLock = false;
  const stop = () => { try { if (scanner && scanner.isScanning) scanner.stop().catch(() => { }); } catch { } };
  s.onClose = stop;
  const done = code => { if (scanLock) return; scanLock = true; stop(); closeSheet(s); handleCode(String(code).trim()); };
  s.el.addEventListener('click', e => { if (e.target.closest('[data-x="go"]')) { const v = $('#manCode', s.el).value.trim(); if (v) done(v); } });
  try {
    if (!window.Html5Qrcode) await loadScript('https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js');
    if (!Sheets.stack.includes(s)) return;
    const F = window.Html5QrcodeSupportedFormats;
    scanner = new window.Html5Qrcode('scanBox', { formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.QR_CODE], experimentalFeatures: { useBarCodeDetectorIfSupported: true }, verbose: false });
    await scanner.start({ facingMode: 'environment' }, { fps: 12, qrbox: (w, h) => ({ width: Math.floor(Math.min(w * .85, 340)), height: Math.floor(Math.min(h * .5, 170)) }) }, txt => done(txt), () => { });
  } catch (err) { const m = $('#scanMsg', s.el); if (m) m.textContent = 'Camera unavailable (' + (err?.message || err) + '). Type the number instead.'; }
}
async function lookupBarcode(code) {
  try {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,brands,quantity,categories_tags,image_front_url,image_url`);
    if (!r.ok) return null; const j = await r.json(); return j.status === 1 ? j.product : null;
  } catch { return null; }
}
async function handleCode(code) {
  const existing = items().find(i => i.barcode === code);
  if (existing) {
    openItem(existing.id);
    toast(`Already have ${qtyLabel(existing)}`, { label: '+1', fn: () => adjustQty(existing.id, 1) });
    return;
  }
  toast('Looking up ' + code + '…');
  const p = await lookupBarcode(code);
  const it = blankItem({ barcode: code });
  if (p) {
    const cats = (p.categories_tags || []).join(' ');
    if (/en:wines?\b/.test(cats)) it.type = 'wine';
    else if (/spirits|liqueurs|beers|ciders|whisk|gins|vodkas|rums/.test(cats)) it.type = 'spirit';
    else it.type = 'food';
    if (it.type === 'wine') it.name = p.product_name || ''; else { it.name = p.product_name || ''; it.brand = (p.brands || '').split(',')[0].trim(); }
    if (it.type === 'food') {
      const map = [[/frozen/, 'Freezer'], [/dairies|cheeses|yogurts|meats|fresh/, 'Fridge'], [/beverages|drinks|coffees|teas/, 'Beverages'], [/spices|condiments|sauces/, 'Condiments'], [/snacks|biscuits|chips|chocolates/, 'Snacks'], [/canned/, 'Canned'], [/baking|flours|sugars/, 'Baking']];
      const m = map.find(([re]) => re.test(cats)); it.category = m ? m[1] : 'Pantry';
    }
    const img = p.image_front_url || p.image_url; if (isHttps(img)) it.photos.push({ url: img });
    toast('Found: ' + (it.name || 'product'));
  } else toast('Not in the open product database. Add details or search Google.');
  openEdit(it, { noFocus: !!p });
}

/* ---------- search ---------- */
function openSearch(initial = '') {
  const s = openSheet({ title: 'Search', full: true, body: `<label class="search" style="margin-bottom:12px">${ICON.google}<input id="gq" type="search" placeholder="Wine, food, producer, tag, location…" value="${esc(initial)}" autocomplete="off"></label><div id="gres"></div>` });
  const inp = $('#gq', s.el), res = $('#gres', s.el);
  const draw = () => {
    const q = inp.value.trim();
    if (!q) { res.innerHTML = `<p class="muted small">Searches every item, list, note and tag. Web results open Google in a new tab.</p>`; return; }
    const its = items().filter(i => matchQ(i, q)).slice(0, 40);
    const ls = lists().filter(l => l.name.toLowerCase().includes(q.toLowerCase()) || (l.entries || []).some(e => (e.text || '').toLowerCase().includes(q.toLowerCase())));
    res.innerHTML = `<div class="btnrow" style="margin-bottom:12px"><button class="btn sm" data-act="google" data-q="${esc(q)}">${ICON.google_g.replace('<svg', '<svg width="16" height="16"')} Google</button><button class="btn sm" data-act="googleImg" data-q="${esc(q)}">${ICON.images} Google Images</button><button class="btn sm" data-x="new">${ICON.plus} Add “${esc(q.slice(0, 24))}”</button></div>`
      + (its.length ? `<div class="list">${its.map(itemCard).join('')}</div>` : `<p class="muted">No items match.</p>`)
      + (ls.length ? `<div class="section"><h2>Lists</h2></div>${ls.map(l => `<button class="card lcard" data-act="openList" data-id="${esc(l.id)}"><span class="ic">${ICON.list}</span><div class="grow">${esc(l.name)}</div></button>`).join('')}` : '');
    hydrate(res);
  };
  inp.addEventListener('input', debounce(draw, 120));
  s.el.addEventListener('click', e => { if (e.target.closest('[data-x="new"]')) { const q = inp.value.trim(); closeSheet(s); setTimeout(() => openEdit(blankItem({ name: q })), 300); } });
  s.refresh = draw; draw(); setTimeout(() => inp.focus(), 380);
}

/* ---------- list detail ---------- */
function openList(id) {
  const l0 = id === 'shopping' ? shopping() : DB.lists[id]; if (!l0 || l0.deleted) return;
  const s = openSheet({ title: l0.name, full: true, head: `<button class="icon-btn" data-x="share" aria-label="Share">${ICON.share}</button><button class="icon-btn" data-x="more" aria-label="More">${ICON.more}</button>`, body: '', foot: `<button class="btn grow" data-x="clear">Clear checked</button><button class="btn pri grow" data-x="restock">Add checked to stock</button>` });
  const L = () => id === 'shopping' ? shopping() : DB.lists[id];
  const fill = () => {
    const l = L(); if (!l || l.deleted) { closeSheet(s); return; }
    s.el.querySelector('.sh-head h3').textContent = l.name;
    const es = listEntries(l);
    s.el.querySelector('.sh-body').innerHTML = `
      ${l.share?.fileId ? `<div class="banner">${ICON.link}<span>Shared as a live read-only link</span><button class="btn sm" data-x="unshare">Stop</button></div>` : ''}
      <div class="field" style="position:relative"><input id="addEntry" placeholder="Add an item or note…" autocomplete="off" enterkeyhint="done"><div id="sugg"></div></div>
      ${es.length ? `<div class="card">${es.map(e => `<div class="lrow ${e.done ? 'done' : ''}" data-eid="${esc(e.id)}">
        <button class="cb" data-x="tick" data-eid="${esc(e.id)}" aria-label="Check">${e.done ? ICON.check : ''}</button>
        ${e.item ? `<div class="th" data-act="item" data-id="${esc(e.item.id)}">${phHTML(e.item, 't', 'width:40px;height:40px;border-radius:10px')}</div>` : ''}
        <div class="grow" style="min-width:0"><div class="lt ell">${esc(e.name)}</div><div class="muted small ell">${e.auto ? `Below par (have ${esc(qtyLabel(e.item))}, par ${esc(e.item.par)})` : esc(e.sub)}</div></div>
        <div class="stepper" style="height:36px;width:104px"><button data-x="eq" data-eid="${esc(e.id)}" data-d="-1">−</button><input value="${esc(e.qty ?? '')}" readonly style="height:34px!important"><button data-x="eq" data-eid="${esc(e.id)}" data-d="1">+</button></div>
        ${e.auto ? '' : `<button class="icon-btn" data-x="rm" data-eid="${esc(e.id)}" aria-label="Remove" style="width:32px">${ICON.x}</button>`}</div>`).join('')}</div>` : `<div class="empty" style="padding:24px"><p>${l.id === 'shopping' ? 'Nothing to buy. Set a par level on items and they appear here when they run low.' : 'Empty list. Add inventory items or free-text notes above.'}</p></div>`}
      <p class="muted small" style="margin-top:12px">${l.id === 'shopping' ? 'Checking an auto item marks it bought and restocks it to par.' : '“Add checked to stock” adds the quantity of checked inventory items to what you have on hand.'}</p>`;
    hydrate(s.el);
    const inp = $('#addEntry', s.el), sugg = $('#sugg', s.el);
    const showSugg = () => {
      const q = inp.value.trim(); if (!q) { sugg.innerHTML = ''; return; }
      const m = items().filter(i => matchQ(i, q)).slice(0, 6);
      sugg.innerHTML = `<div class="suggest">${m.map(i => `<button data-x="addItem" data-id="${esc(i.id)}"><b class="grow ell">${esc(title(i))}</b><span class="muted small">${esc(qtyLabel(i))}</span></button>`).join('')}<button data-x="addText"><span class="grow">Add “${esc(q)}” as a note</span></button></div>`;
    };
    inp.addEventListener('input', showSugg);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && inp.value.trim()) { addToList(L(), { text: inp.value.trim() }); fill(); setTimeout(() => $('#addEntry', s.el)?.focus(), 50); } });
  };
  s.refresh = fill;
  s.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    const l = L(), x = b.dataset.x, eid = b.dataset.eid;
    const entry = eid ? l.entries.find(en => en.id === eid) : null;
    if (x === 'tick') {
      if (eid.startsWith('auto-')) { const it = DB.items[eid.slice(5)]; if (it) { const before = it.qty || 0; it.qty = it.par; saveItem(it); toast(`Restocked ${title(it)}`, { label: 'Undo', fn: () => { it.qty = before; saveItem(it); } }); } }
      else if (entry) { entry.done = !entry.done; touchList(l); }
    } else if (x === 'eq') {
      const d = +b.dataset.d;
      if (eid.startsWith('auto-')) { const it = DB.items[eid.slice(5)]; if (it) { addToList(l, { itemId: it.id, qty: Math.max(1, (it.par - (it.qty || 0)) + d) }); } }
      else if (entry) { entry.qty = Math.max(1, (entry.qty || 1) + d); touchList(l); }
    } else if (x === 'rm' && entry) { l.entries = l.entries.filter(en => en.id !== eid); touchList(l); }
    else if (x === 'addItem') { addToList(l, { itemId: b.dataset.id }); }
    else if (x === 'addText') { const v = $('#addEntry', s.el).value.trim(); if (v) addToList(l, { text: v }); }
    else if (x === 'clear') { const n = l.entries.length; l.entries = l.entries.filter(en => !en.done); if (n !== l.entries.length) touchList(l); }
    else if (x === 'restock') {
      const chk = l.entries.filter(en => en.done && en.itemId && DB.items[en.itemId] && !DB.items[en.itemId].deleted);
      if (!chk.length) return toast('Check inventory items first');
      chk.forEach(en => { const it = DB.items[en.itemId]; it.qty = (it.qty || 0) + (en.qty || 1); it.updatedAt = now(); });
      l.entries = l.entries.filter(en => !chk.includes(en)); touchList(l); render(); toast(`Restocked ${chk.length} item${chk.length === 1 ? '' : 's'}`);
    }
    else if (x === 'share') return shareList(l);
    else if (x === 'unshare') return revokeShare(l);
    else if (x === 'more') return listMenu(l, s);
    else return;
    fill(); render();
  });
  fill();
}
function listMenu(l, parent) {
  const sys = l.id === 'shopping';
  const s = openSheet({ title: l.name, body: `<div class="list">
    ${sys ? '' : `<button class="btn block" data-x="rename">${ICON.edit} Rename</button>`}
    <button class="btn block" data-x="copy">${ICON.copy} Duplicate as new list</button>
    <button class="btn block" data-x="text">${ICON.list} Copy as text</button>
    ${sys ? '' : `<button class="btn block danger" data-x="del">${ICON.trash} Delete list</button>`}</div>` });
  s.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-x]'); if (!b) return; const x = b.dataset.x; closeSheet(s);
    if (x === 'rename') { const n = await promptBox('Rename list', 'Name', l.name); if (n) { l.name = n; touchList(l); parent.refresh(); render(); } }
    else if (x === 'copy') { const n = newList((sys ? 'Shopping' : l.name) + ' copy'); n.entries = listEntries(l).map(en => ({ id: 'e' + uid(), itemId: en.itemId || null, text: en.item ? '' : en.name, qty: en.qty || 1, done: false })); touchList(n); render(); toast('Duplicated'); }
    else if (x === 'text') { const txt = `${l.name}\n` + listEntries(l).map(en => `${en.done ? '☑' : '☐'} ${en.name}${en.qty > 1 ? ' ×' + en.qty : ''}`).join('\n'); try { await navigator.clipboard.writeText(txt); toast('Copied'); } catch { toast('Clipboard unavailable'); } }
    else if (x === 'del') { if (await confirmBox('Delete list?', `“${l.name}” will be removed from both phones.`, 'Delete', true)) { if (l.share?.fileId && Auth.valid()) { try { await Drive.del(l.share.fileId); } catch { } } DB.lists[l.id] = { id: l.id, deleted: true, updatedAt: now() }; markDirty(); closeSheet(parent); render(); } }
  });
}
function pickList(cb) {
  const ls = [shopping(), ...lists().filter(l => l.id !== 'shopping')];
  const s = openSheet({ title: 'Add to list', body: `${ls.map(l => `<button class="card lcard" data-x="l" data-id="${esc(l.id)}"><span class="ic">${l.id === 'shopping' ? ICON.cart : ICON.list}</span><div class="grow">${esc(l.name)}</div></button>`).join('')}<button class="btn block" data-x="new">${ICON.plus} New list</button>` });
  s.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    if (b.dataset.x === 'l') { closeSheet(s); cb(b.dataset.id === 'shopping' ? shopping() : DB.lists[b.dataset.id]); }
    else { closeSheet(s); const n = await promptBox('New list', 'Name'); if (n) cb(newList(n)); }
  });
}

/* ---------- CSV / JSON ---------- */
const CSV_COLS = ['id', 'type', 'name', 'producer', 'brand', 'vintage', 'varietal', 'color', 'region', 'country', 'category', 'location', 'bin', 'qty', 'unit', 'par', 'expires', 'opened', 'drinkFrom', 'drinkTo', 'rating', 'price', 'purchased', 'barcode', 'tags', 'notes', 'photoUrl'];
const CSV_ALIASES = { wine: 'name', item: 'name', product: 'name', title: 'name', winery: 'producer', maker: 'producer', year: 'vintage', grape: 'varietal', variety: 'varietal', quantity: 'qty', count: 'qty', amount: 'qty', 'on hand': 'qty', expiration: 'expires', 'expiry': 'expires', 'best by': 'expires', 'use by': 'expires', 'drink from': 'drinkFrom', 'drink by': 'drinkTo', 'drink to': 'drinkTo', cost: 'price', upc: 'barcode', ean: 'barcode', note: 'notes', 'tasting notes': 'notes', par: 'par', 'par level': 'par', rack: 'bin', image: 'photoUrl', photo: 'photoUrl' };
function csvCell(v) { v = v == null ? '' : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}
function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }
function exportCSV() {
  const rows = [CSV_COLS, ...items().map(i => CSV_COLS.map(c => c === 'tags' ? (i.tags || []).join('; ') : c === 'photoUrl' ? ((i.photos || []).find(p => p.url)?.url || '') : i[c]))];
  download(`cellar-pantry-${new Date().toISOString().slice(0, 10)}.csv`, '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv');
}
function pickFile(accept, cb) { const inp = $('#pickFile'); inp.accept = accept; inp.value = ''; inp.onchange = () => { const f = inp.files[0]; if (f) f.text().then(cb); }; inp.click(); }
function importCSV() {
  pickFile('.csv,text/csv', async text => {
    const rows = parseCSV(text); if (rows.length < 2) return toast('No rows found');
    const head = rows[0].map(h => { const k = h.trim().toLowerCase(); const direct = CSV_COLS.find(c => c.toLowerCase() === k); return direct || CSV_ALIASES[k] || null; });
    if (!head.includes('name') && !head.includes('producer')) return toast('CSV needs a Name (or Producer) column');
    const parsed = rows.slice(1).map(r => { const o = {}; head.forEach((k, ix) => { if (k) o[k] = (r[ix] || '').trim(); }); return o; }).filter(o => o.name || o.producer);
    const upd = parsed.filter(o => o.id && DB.items[o.id] && !DB.items[o.id].deleted).length;
    if (!(await confirmBox('Import CSV', `${parsed.length} rows: ${parsed.length - upd} new, ${upd} updates.`, 'Import'))) return;
    let n = 0;
    for (const o of parsed) {
      const ex = o.id && DB.items[o.id] && !DB.items[o.id].deleted ? clone(DB.items[o.id]) : null;
      const t = (o.type || '').toLowerCase();
      const type = ['wine', 'spirit', 'food'].includes(t) ? t : /spirit|liquor|bar/.test(t) ? 'spirit' : (o.vintage || o.varietal || o.producer || /wine/.test(t)) ? 'wine' : (ex?.type || 'food');
      const it = ex || { id: 'i' + uid(), photos: [], createdAt: now() + n };
      it.type = type;
      for (const k of CSV_COLS) {
        if (!(k in o) || k === 'id' || k === 'type') continue;
        const v = o[k];
        if (k === 'tags') it.tags = v.split(/[;|]/).map(s => s.trim()).filter(Boolean);
        else if (k === 'photoUrl') { if (isHttps(v) && !(it.photos || []).some(p => p.url === v)) it.photos = [...(it.photos || []), { url: v }]; }
        else if (k === 'color') { const c = WINE_COLORS.find(w => w[0] === v.toLowerCase() || w[1].toLowerCase() === v.toLowerCase()); it.color = c ? c[0] : (v ? 'red' : ''); }
        else if (NUMERIC.includes(k)) it[k] = num(v.replace(/[$,]/g, ''));
        else if (['expires', 'opened', 'purchased'].includes(k)) { const d = v ? new Date(v) : null; it[k] = d && !isNaN(d) ? d.toISOString().slice(0, 10) : ''; }
        else it[k] = v;
      }
      if (it.qty == null) it.qty = 1;
      it.updatedAt = now(); DB.items[it.id] = it; n++;
    }
    markDirty(); render(); toast(`Imported ${n} item${n === 1 ? '' : 's'}`);
  });
}
function exportJSON() { download(`cellar-pantry-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'cellar-pantry', version: VERSION, exported: new Date().toISOString(), db: DB, prefs: PREFS }, null, 1), 'application/json'); }
function importJSON() {
  pickFile('.json,application/json', async text => {
    let j; try { j = JSON.parse(text); } catch { return toast('Not a valid backup file'); }
    const remote = j.db || j; if (!remote.items) return toast('Not a valid backup file');
    if (!(await confirmBox('Restore backup', `Merge ${Object.keys(remote.items).length} items and ${Object.keys(remote.lists || {}).length} lists into current data? Newer edits win.`, 'Restore'))) return;
    DB = mergeDB(DB, { items: remote.items, lists: remote.lists || {}, meta: remote.meta || {} }); markDirty(); render(); toast('Backup merged');
  });
}
function sampleData() {
  const y = new Date().getFullYear(), d = n => { const t = new Date(); t.setDate(t.getDate() + n); return t.toISOString().slice(0, 10); };
  const S = [
    { type: 'wine', producer: 'Ridge', name: 'Monte Bello', vintage: '2018', color: 'red', varietal: 'Red blend', region: 'Santa Cruz Mountains', country: 'USA', qty: 2, drinkFrom: y - 1, drinkTo: y + 15, location: 'Basement rack', bin: 'A3', rating: 5 },
    { type: 'wine', producer: 'Produttori del Barbaresco', name: 'Barbaresco', vintage: '2019', color: 'red', varietal: 'Nebbiolo', region: 'Piedmont', country: 'Italy', qty: 3, drinkFrom: y + 1, drinkTo: y + 12, location: 'Basement rack', bin: 'B1' },
    { type: 'wine', producer: 'Domaine Tempier', name: 'Bandol Rosé', vintage: String(y - 2), color: 'rose', varietal: 'Mourvèdre', region: 'Provence', country: 'France', qty: 1, drinkFrom: y - 1, drinkTo: y, location: 'Wine fridge', par: 2 },
    { type: 'wine', producer: 'Billecart-Salmon', name: 'Brut Rosé', vintage: 'NV', color: 'sparkling', varietal: 'Champagne blend', region: 'Champagne', country: 'France', qty: 2, location: 'Wine fridge' },
    { type: 'wine', producer: 'Kistler', name: 'Les Noisetiers', vintage: '2021', color: 'white', varietal: 'Chardonnay', region: 'Sonoma Coast', country: 'USA', qty: 4, drinkFrom: y - 2, drinkTo: y + 3, location: 'Wine fridge', par: 3 },
    { type: 'spirit', name: 'Single Barrel', brand: 'Four Roses', category: 'Bourbon', qty: 1, par: 1, location: 'Bar cart' },
    { type: 'spirit', name: 'Antica Formula', brand: 'Carpano', category: 'Vermouth / Amaro', qty: 1, location: 'Fridge', par: 1 },
    { type: 'spirit', name: 'Aromatic Bitters', brand: 'Angostura', category: 'Bitters', qty: 0, par: 1, location: 'Bar cart' },
    { type: 'food', name: 'Parmigiano-Reggiano', brand: '', category: 'Fridge', qty: 1, unit: 'ea', expires: d(5), location: 'Fridge' },
    { type: 'food', name: 'San Marzano tomatoes', brand: 'Cento', category: 'Canned', qty: 1, unit: 'can', par: 4, expires: d(400), location: 'Pantry' },
    { type: 'food', name: 'Arborio rice', brand: 'Riso Scotti', category: 'Pantry', qty: 2, unit: 'bag', expires: d(-3), location: 'Pantry' },
    { type: 'food', name: 'Wild shrimp', brand: '', category: 'Freezer', qty: 2, unit: 'lb', par: 1, expires: d(90), location: 'Freezer' },
    { type: 'food', name: 'Espresso beans', brand: 'Intelligentsia', category: 'Beverages', qty: 0.5, unit: 'lb', par: 1, location: 'Pantry' }
  ];
  S.forEach((o, k) => { const it = Object.assign({ id: 'i' + uid(), photos: [], tags: ['sample'], createdAt: now() - k * 60000, updatedAt: now() }, o); DB.items[it.id] = it; });
  markDirty(); render(); toast('Sample data loaded. Remove it any time in Settings.');
}

/* ---------- actions ---------- */
const ACT = {
  item: el => {
    const id = el.dataset.id;
    if (UI.selecting && el.closest('#view')) { UI.sel.has(id) ? UI.sel.delete(id) : UI.sel.add(id); el.classList.toggle('sel'); el.querySelector('.check').innerHTML = UI.sel.has(id) ? ICON.check : ''; renderBulkBar(); return; }
    openItem(id);
  },
  goto: el => {
    UI.tab = el.dataset.tab; PREFS.lastTab = UI.tab;
    if (el.dataset.seg) PREFS.cellarSeg = el.dataset.seg;
    if (el.dataset.sort) PREFS.sort[UI.tab] = el.dataset.sort;
    UI.filters[UI.tab] = el.dataset.f ? el.dataset.f.split(',') : [];
    UI.q[UI.tab] = ''; savePrefs(); render({ anim: true, force: true }); scrollTo(0, 0);
  },
  seg: el => { PREFS.cellarSeg = el.dataset.v; UI.filters.cellar = []; savePrefs(); render({ force: true }); },
  chip: el => { const t = el.dataset.tab, v = el.dataset.v, f = UI.filters[t]; const k = f.indexOf(v); k >= 0 ? f.splice(k, 1) : f.push(v); el.setAttribute('aria-pressed', k < 0); renderInvContent(t); },
  layout: () => { PREFS.layout = PREFS.layout === 'grid' ? 'list' : 'grid'; savePrefs(); render({ force: true }); },
  selectMode: () => { UI.selecting = !UI.selecting; UI.sel.clear(); render({ force: true }); },
  bulk: async el => {
    const ids = [...UI.sel]; if (!ids.length) return toast('Select items first');
    const v = el.dataset.v;
    if (v === 'list') pickList(l => { ids.forEach(id => l.entries.push({ id: 'e' + uid(), itemId: id, qty: 1, done: false })); touchList(l); toast(`Added ${ids.length} to ${l.name}`); });
    else if (v === 'tag') { const t = await promptBox('Add tag', 'Tag', '', 'Add'); if (t) { ids.forEach(id => { const it = DB.items[id]; it.tags = [...new Set([...(it.tags || []), t.replace(/^#/, '')])]; it.updatedAt = now(); }); markDirty(); render(); } }
    else if (v === 'loc') { const t = await promptBox('Move to location', 'Location', '', 'Move'); if (t) { ids.forEach(id => { const it = DB.items[id]; it.location = t; it.updatedAt = now(); }); if (!DB.meta.locations.includes(t)) { DB.meta.locations.push(t); DB.meta.updatedAt = now(); } markDirty(); render(); } }
    else if (v === 'del') { if (await confirmBox('Delete items?', `Delete ${ids.length} item${ids.length === 1 ? '' : 's'} from both phones?`, 'Delete', true)) { const photos = []; ids.forEach(id => { photos.push(...(DB.items[id].photos || [])); DB.items[id] = { id, deleted: true, updatedAt: now() }; }); UI.sel.clear(); UI.selecting = false; markDirty(); render({ force: true }); deleteDrivePhotos(photos); toast('Deleted'); } }
  },
  openAdd, openSearch: () => openSearch(),
  openList: el => openList(el.dataset.id),
  newList: async () => { const n = await promptBox('New list', 'Name', '', 'Create'); if (n) { const l = newList(n); render(); openList(l.id); } },
  edit: el => openEdit(DB.items[el.dataset.id]),
  toList: el => pickList(l => { addToList(l, { itemId: el.dataset.id }); toast('Added to ' + l.name); }),
  dup: el => { const c = clone(DB.items[el.dataset.id]); c.id = 'i' + uid(); c.createdAt = 0; c.share = undefined; c.photos = (c.photos || []).filter(p => p.url || p.t); openEdit(c); },
  delItem: async el => { if (await confirmBox('Delete item?', 'This removes it from both phones.', 'Delete', true)) { closeSheet(); deleteItem(el.dataset.id); } },
  qty: el => adjustQty(el.dataset.id, +el.dataset.d),
  google: el => openExternal(gURL(el.dataset.q, false)),
  googleImg: el => openExternal(gURL(el.dataset.q, true)),
  signIn: () => Auth.begin(false),
  reconnect: () => Auth.begin(!LS.get('cp.needsInteractive', false) ? true : false),
  localOnly: () => { UI.localOnly = true; LS.set('cp.localOnly', true); render({ force: true }); },
  signOut: async () => { if (await confirmBox('Sign out?', 'Your data stays in Google Drive and in this phone’s local copy.', 'Sign out')) { Auth.signOut(); Sync.set(syncConfigured() ? 'signedout' : 'local'); render({ force: true }); } },
  syncNow: () => { Sync.run(true); toast('Syncing…'); },
  syncPill: () => {
    if (Sync.status === 'reconnect') return Auth.begin(!LS.get('cp.needsInteractive', false));
    if (Sync.status === 'signedout') return Auth.begin(false);
    if (Sync.status === 'local') { UI.tab = 'settings'; return render({ anim: true, force: true }); }
    if (Sync.status === 'error') toast(Sync.detail || 'Sync error');
    Sync.run(true);
  },
  hideDemo: () => { LS.set('cp.hideDemo', true); render({ force: true }); },
  pref: el => { const k = el.dataset.k; let v = el.dataset.v; if (k === 'radius') v = +v; PREFS[k] = v; savePrefs(); applyTheme(); render({ force: true }); },
  prefToggle: el => { const k = el.dataset.k; if (k === 'motion') PREFS.motion = PREFS.motion === 'reduced' ? 'full' : 'reduced'; else PREFS[k] = !PREFS[k]; savePrefs(); applyTheme(); render({ force: true }); },
  palette: el => { PREFS.palette = el.dataset.v; PREFS.accent = ''; savePrefs(); applyTheme(); render({ force: true }); },
  addLoc: async () => { const n = await promptBox('Add location', 'Location name', '', 'Add'); if (n && !DB.meta.locations.includes(n)) { DB.meta.locations.push(n); DB.meta.updatedAt = now(); markDirty(); render({ force: true }); } },
  delLoc: el => { DB.meta.locations = DB.meta.locations.filter(l => l !== el.dataset.v); DB.meta.updatedAt = now(); markDirty(); render({ force: true }); },
  shareList: el => shareList(DB.lists[el.dataset.id]),
  revoke: el => revokeShare(DB.lists[el.dataset.id]),
  exportCSV, importCSV, exportJSON, importJSON, sampleData,
  removeSamples: async () => { const ids = items().filter(i => (i.tags || []).includes('sample')).map(i => i.id); if (await confirmBox('Remove sample data?', `${ids.length} sample items will be deleted.`, 'Remove', true)) { ids.forEach(id => DB.items[id] = { id, deleted: true, updatedAt: now() }); markDirty(); render({ force: true }); } },
  resetLocal: async () => { if (await confirmBox('Reset this phone?', 'Deletes the local copy, cached photos and settings on this phone only. Anything not yet synced will be lost.', 'Reset', true)) { ['cp.db', 'cp.dirty', 'cp.prefs', 'cp.driveIds', 'cp.remoteMod', 'cp.lastSync', 'cp.public', 'cp.hideDemo', 'cp.localOnly'].forEach(k => LS.del(k)); await IDB.clear(); location.reload(); } }
};

/* ---------- events ---------- */
function bind() {
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-tab]:not([data-act])');
    if (t && t.classList.contains('tab')) { if (UI.selecting) { UI.selecting = false; UI.sel.clear(); } UI.tab = t.dataset.tab; PREFS.lastTab = UI.tab; savePrefs(); render({ anim: true, force: true }); scrollTo(0, 0); return; }
    const a = e.target.closest('[data-act]'); if (!a) return;
    const fn = ACT[a.dataset.act]; if (fn) { e.preventDefault(); fn(a, e); }
  });
  // long-press an item card to start multi-select
  let lpT = null;
  document.addEventListener('touchstart', e => { const c = e.target.closest('#view .it'); if (!c || UI.selecting) return; lpT = setTimeout(() => { UI.selecting = true; UI.sel.add(c.dataset.id); navigator.vibrate?.(15); render({ force: true }); }, 520); }, { passive: true });
  ['touchend', 'touchmove', 'touchcancel'].forEach(ev => document.addEventListener(ev, () => clearTimeout(lpT), { passive: true }));
  document.addEventListener('input', e => {
    const el = e.target;
    if (el.id === 'invQ') { UI.q[el.dataset.tab] = el.value; renderInvContent(el.dataset.tab); }
    if (el.dataset.pref === 'fontScale') { PREFS.fontScale = +el.value; savePrefs(); applyTheme(); }
    if (el.dataset.pref === 'accent') { PREFS.accent = el.value; savePrefs(); applyTheme(); }
  });
  document.addEventListener('change', e => {
    const el = e.target, k = el.dataset.pref;
    if (k === 'sort' || k === 'group') { PREFS[k][el.dataset.tab] = el.value; savePrefs(); renderInvContent(el.dataset.tab); }
    else if (k === 'headFont' || k === 'bodyFont' || k === 'appName') { PREFS[k] = k === 'appName' ? (el.value.trim() || 'Cellar & Pantry') : el.value; savePrefs(); applyTheme(); }
    else if (k === 'fontScale' || k === 'accent') render({ force: true });
    else if (el.dataset.meta === 'useSoonDays') { DB.meta.useSoonDays = Math.max(1, Math.min(365, +el.value || 14)); DB.meta.updatedAt = now(); markDirty(); }
    else if (el.dataset.actInput === 'qtySet') { const it = DB.items[el.dataset.id]; const v = num(el.value); if (it && v != null && v >= 0) { it.qty = v; saveItem(it); } }
  });
  $('#pickLibrary').addEventListener('change', onPicked);
  $('#pickCamera').addEventListener('change', onPicked);
  darkMQ.addEventListener?.('change', applyTheme);
  window.addEventListener('online', () => Sync.run());
  window.addEventListener('offline', () => Sync.set('offline'));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') { saveLocal(); return; }
    if (!Auth.valid() && now() - LS.get('cp.lastSync', 0) > 600000 && Auth.maybeSilentRefresh()) return;
    Sync.run();
  });
}

/* ---------- init ---------- */
function init() {
  Auth.handleRedirect();
  applyTheme(); bind();
  if (UI.tab === 'settings' && needWelcome()) UI.tab = 'home';
  render({ anim: true });
  Sync.set(!syncConfigured() ? 'local' : !Auth.signedIn() ? 'signedout' : !navigator.onLine ? 'offline' : Auth.valid() ? 'synced' : 'reconnect');
  if (Auth.valid()) { if (!Auth.email) Auth.fetchEmail(); Sync.run(); }
  else if (Auth.maybeSilentRefresh()) return;
  setInterval(() => { if (document.visibilityState === 'visible' && !Sync.busy) Sync.run(); }, 45000);
  if ('serviceWorker' in navigator && location.protocol === 'https:' && window.self === window.top) navigator.serviceWorker.register('sw.js').catch(() => { });
}
init();
