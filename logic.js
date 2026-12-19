/* Family Budget: plain logic with no screen code, so it can be tested in Node. */
(function (root) {
  'use strict';

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const SHORT_MONTHS = MONTHS.map((m) => m.slice(0, 3));

  const pad2 = (n) => (n < 10 ? '0' : '') + n;

  function todayIso(d = new Date()) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function monthKey(d = new Date()) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }

  function shiftMonth(key, delta) {
    const [y, m] = key.split('-').map(Number);
    const idx = y * 12 + (m - 1) + delta;
    return Math.floor(idx / 12) + '-' + pad2((idx % 12) + 1);
  }

  function monthLabel(key) {
    const [y, m] = key.split('-').map(Number);
    return MONTHS[m - 1] + ' ' + y;
  }

  /** "2026-11" gives "Nov": the short name on the month arrows. */
  function monthShort(key) {
    const m = Number(key.split('-')[1]);
    return MONTHS[m - 1].slice(0, 3);
  }

  function money(n, opts = {}) {
    const v = Number(n) || 0;
    const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (opts.whole && Math.abs(v) >= 100) {
      return (v < 0 ? '-$' : '$') + Math.round(Math.abs(v)).toLocaleString('en-US');
    }
    return (v < 0 ? '-$' : '$') + s;
  }

  function dateLabel(iso, today = todayIso()) {
    if (iso === today) return 'Today';
    const t = new Date(today + 'T12:00:00');
    t.setDate(t.getDate() - 1);
    if (iso === todayIso(t)) return 'Yesterday';
    const d = new Date(iso + 'T12:00:00');
    if (isNaN(d)) return iso;
    return SHORT_DAYS[d.getDay()] + ', ' + SHORT_MONTHS[d.getMonth()] + ' ' + d.getDate();
  }

  /** Purchases grouped by day, newest day first, keeping the order given. */
  function groupByDate(txs, today) {
    const groups = [];
    const byDate = {};
    txs.forEach((t) => {
      let g = byDate[t.date];
      if (!g) { g = byDate[t.date] = { date: t.date, label: dateLabel(t.date, today), items: [], total: 0 }; groups.push(g); }
      g.items.push(t);
      if (!t.excluded) g.total = Math.round((g.total + t.amount) * 100) / 100; // an excluded purchase shows but adds nothing
    });
    groups.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return groups;
  }

  /**
   * Which purchases a Purchases filter shows. A category shows purchases with
   * any line in it; "waiting" shows money still waiting for a category;
   * "excluded" shows excluded ones. Excluded purchases show only under Every
   * category and Excluded.
   */
  function purchaseMatches(t, filter) {
    if (!filter) return true;
    if (filter === '__excluded') return !!t.excluded;
    if (t.excluded) return false;
    if (filter === '__unsorted') return t.waiting !== undefined ? !!t.waiting : !t.category;
    return t.category === filter || (t.split || []).some((p) => p.category === filter);
  }

  /* ---------------- the shared filters (layout redesign) ---------------- */

  /**
   * Every doorway into Purchases (a category line, the Needs attention card,
   * a pill on a purchase card, a rough sort group) sets these same filters.
   * The month is not one of them: it is always set, and changes with the arrows.
   *   attention: '' | 'all' | 'cat' | 'check' | 'confirm'
   *   category:  '' | a category | '__excluded'
   *   store:     '' | a store name as the purchase card shows it
   *   tag:       '' | 'shortcut' | 'By store' | 'Rough sort: Gas' and the like
   */
  const NO_FILTERS = Object.freeze({ attention: '', category: '', store: '', tag: '' });
  const ROUGH_PREFIX = 'Rough sort: ';

  function cleanFilters(f) {
    const out = Object.assign({}, NO_FILTERS);
    Object.keys(NO_FILTERS).forEach((k) => { if (f && typeof f[k] === 'string') out[k] = f[k]; });
    return out;
  }

  /** The store name a purchase card shows: its Store Key match, or the short name from the store text. */
  function storeOf(t) {
    return (t.picker && t.picker.store) || t.suggestion || t.merchant || '';
  }

  /** Which marker a purchase shows: 'cat' (yellow arrow, needs a category), 'confirm' (green check), or ''. */
  function markerOf(t) {
    if (t.excluded) return '';
    if (t.waiting) return 'cat';
    if (t.confirm) return 'confirm';
    return '';
  }

  /** True when a catch up shortcut sorted this purchase (rough sort or totals by store). */
  function isShortcut(t) {
    const s = t.sortedBy || '';
    return s.indexOf(ROUGH_PREFIX) === 0 || s === 'By store';
  }

  function matchesFilters(t, f) {
    f = cleanFilters(f);
    if (f.category === '__excluded') { if (!t.excluded) return false; }
    else if (t.excluded && (f.attention || f.category || f.tag)) return false;
    if (f.attention) {
      const m = markerOf(t);
      if (f.attention === 'check') return false; // emails to check are not purchases
      if (f.attention === 'all' ? !m : m !== f.attention) return false;
    }
    if (f.category && f.category !== '__excluded' && !purchaseMatches(t, f.category)) return false;
    if (f.store && storeOf(t) !== f.store) return false;
    if (f.tag) {
      if (f.tag === 'shortcut') { if (!isShortcut(t)) return false; }
      else if ((t.sortedBy || '') !== f.tag) return false;
    }
    return true;
  }

  /** The filters as pills, in strip order, each with the words it shows. The month pill is drawn by the screen. */
  function filterPills(f) {
    f = cleanFilters(f);
    const pills = [];
    const att = { all: 'Needs attention', cat: 'Needs a category', check: 'Maybe not a purchase', confirm: 'To confirm' };
    if (f.attention) pills.push({ key: 'attention', label: att[f.attention] || 'Needs attention', kind: f.attention });
    if (f.category) pills.push({ key: 'category', label: f.category === '__excluded' ? 'Excluded' : f.category });
    if (f.store) pills.push({ key: 'store', label: f.store });
    if (f.tag) pills.push({ key: 'tag', label: f.tag === 'shortcut' ? 'Sorted the shortcut way' : f.tag });
    return pills;
  }

  /**
   * The month view for a month caught up with a shortcut: each row's share of
   * what was spent, for the share bars. Rows come from the script (simple).
   */
  function simpleRows(rows) {
    const total = (rows || []).reduce((s, r) => s + Math.max(0, r.total), 0);
    return (rows || []).map((r) => Object.assign({}, r, { pct: total ? Math.round((Math.max(0, r.total) / total) * 1000) / 10 : 0 }));
  }

  /**
   * Which page a sideways swipe moves to, or null. A swipe left from Budgets
   * shows Purchases; a swipe right from Purchases shows Budgets. It needs 70px
   * across and at least twice as far across as down.
   */
  const PAGE_SWIPE = 70;
  function pageSwipe(tab, dx, dy) {
    if (Math.abs(dx) < PAGE_SWIPE || Math.abs(dx) < 2 * Math.abs(dy)) return null;
    if (dx < 0 && tab === 'budgets') return 'purchases';
    if (dx > 0 && tab === 'purchases') return 'budgets';
    return null;
  }

  /** How full a budget is: none (no budget set), ok, warn (80% or more), over. */
  function budgetLevel(spent, budget) {
    if (budget === null || budget === undefined || budget === '' || !(Number(budget) > 0)) {
      return { pct: 0, level: 'none' };
    }
    const pct = Math.max(0, (Number(spent) / Number(budget)) * 100);
    return { pct, level: pct > 100 ? 'over' : pct >= 80 ? 'warn' : 'ok' };
  }

  /* Budget months. These match periodRange_ and periodKeyFor_ in the script (tested). */
  const lastDayOf = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const startIn = (y, m, day) => Math.min(day, lastDayOf(y, m));
  const cleanDay = (day) => (Number(day) >= 1 && Number(day) <= 31 ? Math.floor(Number(day)) : 1);

  /** The dates a budget month covers. key names the month it starts in. */
  function periodRange(key, startDay = 1) {
    const day = cleanDay(startDay);
    const [y, m] = key.split('-').map(Number);
    const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
    const end = new Date(Date.UTC(ny, nm - 1, startIn(ny, nm, day) - 1));
    return {
      start: y + '-' + pad2(m) + '-' + pad2(startIn(y, m, day)),
      end: end.getUTCFullYear() + '-' + pad2(end.getUTCMonth() + 1) + '-' + pad2(end.getUTCDate()),
    };
  }

  /** Which budget month a date falls in. */
  function periodKey(iso, startDay = 1) {
    const day = cleanDay(startDay);
    const [y, m, d] = iso.split('-').map(Number);
    if (d >= startIn(y, m, day)) return y + '-' + pad2(m);
    return m === 1 ? (y - 1) + '-12' : y + '-' + pad2(m - 1);
  }

  /** "December 2026" for a month starting on the 1st, otherwise "Dec 15 to Jan 14". */
  function periodLabel(key, startDay = 1) {
    if (cleanDay(startDay) === 1) return monthLabel(key);
    const r = periodRange(key, startDay);
    const short = (iso) => SHORT_MONTHS[Number(iso.slice(5, 7)) - 1] + ' ' + Number(iso.slice(8, 10));
    return short(r.start) + ' to ' + short(r.end);
  }

  /** Days left in a budget month, counting today. null when it isn't the current month. */
  function daysLeft(key, today = todayIso(), startDay = 1) {
    if (periodKey(today, startDay) !== key) return null;
    return Math.round((Date.parse(periodRange(key, startDay).end + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000) + 1;
  }

  function alwaysLabel(store, category) {
    return { store: store || 'this store', category: category || 'this category' };
  }

  /** Checks the web address from the Apps Script deployment. */
  function checkApiUrl(url) {
    const u = String(url || '').trim();
    if (!u) return { ok: false, error: 'Paste the web app address.' };
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u)) {
      return { ok: false, error: 'That does not look like the web app address. It starts with https://script.google.com/macros/s/ and ends with /exec.' };
    }
    return { ok: true, url: u };
  }

  /**
   * Reads a phone setup link's ending (#connect=...) made by the Budget menu.
   * Gives { url } when the address looks right (plus clientId when the budget
   * uses Sign in with Google), otherwise null. The link holds no password; an
   * old link's key is left out.
   */
  function readSetupHash(hash) {
    const h = String(hash || '').replace(/^#/, '');
    if (!h) return null;
    const parts = {};
    h.split('&').forEach((pair) => {
      const i = pair.indexOf('=');
      if (i < 0) return;
      try { parts[pair.slice(0, i)] = decodeURIComponent(pair.slice(i + 1)); } catch (e) { /* bad text, left out */ }
    });
    if (!parts.connect) return null;
    const url = checkApiUrl(parts.connect);
    if (!url.ok) return null;
    const out = { url: url.url };
    // Sign in with Google: the link carries the app's Google sign in ID (not a secret).
    if (parts.google) {
      if (!GOOGLE_CLIENT_ID.test(parts.google)) return null;
      out.clientId = parts.google;
    }
    return out;
  }

  /* ---------------- Sign in with Google ---------------- */

  const GOOGLE_CLIENT_ID = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;
  const GOOGLE_SIGN_IN = 'https://accounts.google.com/o/oauth2/v2/auth';

  /**
   * The address that sends the phone to Google's own sign in page, which then
   * sends it back to this page with a signed note from Google (an ID token) on
   * the end. quiet: ask Google for a fresh note without showing anything
   * (works only while the person is still signed in to Google in this browser).
   */
  function googleSignInUrl({ clientId, redirectUri, state, nonce, email, quiet }) {
    const q = {
      client_id: clientId,
      redirect_uri: redirectUri,
      // Google's page lists "id_token token" for this kind of sign in. Only the
      // ID token is kept; the other part is dropped when the address is cleaned.
      response_type: 'id_token token',
      scope: 'openid email',
      state,
      nonce,
      prompt: quiet ? 'none' : 'select_account',
    };
    if (email) q.login_hint = email;
    return GOOGLE_SIGN_IN + '?' + Object.keys(q).map((k) => k + '=' + encodeURIComponent(q[k])).join('&');
  }

  /** What Google sent back on the end of the address. null when it isn't a Google return. */
  function readGoogleReturn(hash) {
    const h = String(hash || '').replace(/^#/, '');
    if (!h) return null;
    const parts = {};
    h.split('&').forEach((pair) => {
      const i = pair.indexOf('=');
      if (i < 0) return;
      try { parts[pair.slice(0, i)] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' ')); } catch (e) { /* bad text, left out */ }
    });
    if (parts.id_token) return { idToken: parts.id_token, state: parts.state || '' };
    if (parts.error) return { error: parts.error, state: parts.state || '' };
    return null;
  }

  /**
   * Reads the inside of a Google ID token, for the phone's own use only (the
   * email to show, when it runs out, the one time code). The phone does not
   * check Google's signature; the script does that on every request.
   */
  function decodeIdToken(token) {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    try {
      let b = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      while (b.length % 4) b += '=';
      const bin = typeof atob === 'function' ? atob(b) : Buffer.from(b, 'base64').toString('binary');
      const text = decodeURIComponent(bin.split('').map((c) => '%' + ('0' + c.charCodeAt(0).toString(16)).slice(-2)).join(''));
      const claims = JSON.parse(text);
      return claims && typeof claims === 'object' ? claims : null;
    } catch (e) {
      return null;
    }
  }

  /** A random code for one sign in (state and nonce). */
  function randomCode(cryptoObj) {
    const bytes = new Uint8Array(16);
    if (cryptoObj && cryptoObj.getRandomValues) cryptoObj.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return Array.from(bytes).map((x) => ('0' + x.toString(16)).slice(-2)).join('');
  }

  /**
   * One purchase in a line, like "VALLEY HARDWARE #12, $18.19, 12/17/26 5:30pm".
   * time is the email's own, like "05:30 PM ET"; left out when missing.
   */
  function purchaseLine(t) {
    const m = String(t.date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const date = m ? Number(m[2]) + '/' + Number(m[3]) + '/' + m[1].slice(2) : String(t.date || '');
    const tm = String(t.time || '').match(/(\d{1,2}):(\d{2})\s*([AP])M/i);
    const time = tm ? ' ' + Number(tm[1]) + ':' + tm[2] + tm[3].toLowerCase() + 'm' : '';
    return t.merchant + ', ' + money(t.amount) + ', ' + date + time;
  }

  /**
   * What changed in the budget list between two copies, each a list of
   * { category, budget }. Gives [{ category, kind: added|removed|changed, was, now }].
   */
  function budgetChanges(before, after) {
    const key = (c) => String(c).toLowerCase();
    const old = {};
    (before || []).forEach((b) => { old[key(b.category)] = b; });
    const out = [];
    const seen = {};
    (after || []).forEach((b) => {
      const o = old[key(b.category)];
      seen[key(b.category)] = true;
      if (!o) out.push({ category: b.category, kind: 'added', was: null, now: b.budget });
      else if ((o.budget === null ? null : Number(o.budget)) !== (b.budget === null ? null : Number(b.budget))) {
        out.push({ category: b.category, kind: 'changed', was: o.budget, now: b.budget });
      }
    });
    (before || []).forEach((b) => { if (!seen[key(b.category)]) out.push({ category: b.category, kind: 'removed', was: b.budget, now: null }); });
    return out;
  }

  /**
   * Pull down to refresh: how far a finger has pulled from the top of the
   * screen, in points. Pulls past PULL_READY refresh when let go.
   */
  const PULL_READY = 70;
  function pullState(distance) {
    const d = Math.max(0, Math.min(distance, 120));
    return { shown: d > 10, ready: d >= PULL_READY, offset: Math.round(d / 2), label: d >= PULL_READY ? 'Let go to refresh' : 'Pull down to refresh' };
  }

  /**
   * Whether a swipe closes a popup or the notice. Down past SWIPE_CLOSE closes
   * a popup scrolled to its top; the notice also closes sideways.
   */
  const SWIPE_CLOSE = 90;
  function swipeCloses(dx, dy, o) {
    o = o || {};
    if (o.sideways && Math.abs(dx) >= SWIPE_CLOSE && Math.abs(dx) > Math.abs(dy)) return true;
    return !!o.fromTop && dy >= SWIPE_CLOSE && dy > Math.abs(dx);
  }

  /* ---------------- colors (system 11) ---------------- */

  // Five families of 8 colors, each checked so colors next to each other in
  // the bar stay easy to tell apart, color blindness included, in light and
  // dark mode. A category keeps its color by slot (1 to 8), not by its place
  // in the bar, so adding or hiding one never repaints the others.
  const PALETTES = {
    bright: { name: 'Bright',
      light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
      dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'] },
    soft: { name: 'Soft',
      light: ['#619dda', '#e5955d', '#59c0ad', '#cfb656', '#d688b4', '#79af6d', '#9784ce', '#d17273'],
      dark: ['#5b97d3', '#d1834b', '#3ca694', '#b69d3a', '#c673a3', '#679c5b', '#927ccd', '#c86265'] },
    earth: { name: 'Earth',
      light: ['#20709f', '#779243', '#82558d', '#c36c36', '#24a5ab', '#9b4153', '#c3972a', '#2c845c'],
      dark: ['#3682b2', '#7d9849', '#9764a3', '#ca723c', '#24a5ab', '#b95569', '#bd9121', '#3d936a'] },
    jewel: { name: 'Jewel',
      light: ['#0e5caf', '#c94c18', '#21a3bc', '#299236', '#673ba2', '#047b60', '#d49807', '#a72a68'],
      dark: ['#337bd0', '#d75928', '#21a3bc', '#40a449', '#8a5fc9', '#109d7b', '#c58d04', '#c3457f'] },
    contrast: { name: 'High contrast', stripes: true,
      light: ['#024cb7', '#c96805', '#b73095', '#8b7b02', '#078ead', '#a92227', '#6e34b3', '#057743'],
      dark: ['#4483eb', '#e1791b', '#cc4da9', '#b09c08', '#0da9cc', '#cf4040', '#9260da', '#29ac68'] },
  };
  const FAMILY_ORDER = ['bright', 'soft', 'earth', 'jewel', 'contrast'];
  const UNSORTED_GRAY = { light: '#8a8f8c', dark: '#747b78' };

  /**
   * Each category's color: its saved slot, or else its place in the budget
   * list (1st category slot 1, and so on; past 8 the colors repeat).
   * rows: [{ category, color }]. Returns { name: { slot, hex } }.
   */
  function categoryColors(rows, family, dark) {
    const pal = PALETTES[family] || PALETTES.bright;
    const list = dark ? pal.dark : pal.light;
    const out = {};
    (rows || []).forEach((r, i) => {
      const slot = r.color >= 1 && r.color <= 8 ? r.color : (i % 8) + 1;
      out[r.category] = { slot, hex: list[slot - 1] };
    });
    return out;
  }

  /**
   * The pieces of the big bar: one per category that counts and has spending,
   * in budget list order, then categories no longer in the list, then
   * Unsorted in gray. Widths are percents of the total budget, or of the
   * spending when it is over. A category with a net refund gets no piece.
   */
  function barPieces(month, family, dark) {
    const pal = PALETTES[family] || PALETTES.bright;
    const colors = categoryColors((month.budgets || []).concat(month.separate || []), family, dark);
    const lines = (month.budgets || []).concat(month.other || []);
    const pieces = [];
    lines.forEach((b, i) => {
      if (!(b.spent > 0)) return;
      const c = colors[b.category] || { hex: (dark ? pal.dark : pal.light)[(lines.length + i) % 8] };
      pieces.push({ category: b.category, amount: b.spent, hex: c.hex });
    });
    const unc = month.uncategorized || { spent: 0 };
    if (unc.spent > 0) pieces.push({ category: 'Unsorted', amount: unc.spent, hex: dark ? UNSORTED_GRAY.dark : UNSORTED_GRAY.light, unsorted: true });
    const used = pieces.reduce((a, p) => a + p.amount, 0);
    const budget = (month.totals && month.totals.budget) || 0;
    const whole = Math.max(budget, used) || 1;
    pieces.forEach((p, i) => {
      p.pct = Math.round((p.amount / whole) * 10000) / 100;
      p.stripes = !!pal.stripes && i % 2 === 1;
    });
    return { pieces, leftPct: Math.max(0, Math.round(((whole - used) / whole) * 10000) / 100), over: used > budget && budget > 0, budgetPct: budget && used > budget ? Math.round((budget / used) * 10000) / 100 : null };
  }

  /* ---------------- split lines (system 8) ---------------- */

  /** A purchase's lines as the app shows them: the first line holds what isn't split off. Same rule as piecesOf_ in the script. */
  function piecesOfPurchase(t) {
    if (t.excluded) return [];
    const parts = t.split || [];
    const used = parts.reduce((a, p) => Math.round((a + p.amount) * 100) / 100, 0);
    const left = Math.round((t.amount - used) * 100) / 100;
    const out = parts.map((p) => ({ category: p.category, amount: p.amount }));
    if (left !== 0 || !parts.length) out.unshift({ category: t.category || '', amount: left });
    return out;
  }

  /**
   * The split lines as you fill them in. lines: [{ amount: text, category }].
   * A line counts once it has both an amount and a category; its amount comes
   * out of the first line. Clearing a line's amount gives it back. There is
   * always one empty line at the end. The first line can't go below 0, so a
   * line that would take more than is left gets an error and nothing saves.
   */
  function splitState(total, lines) {
    const sign = total < 0 ? -1 : 1;
    const whole = Math.abs(total);
    let used = 0;
    let error = '';
    const kept = (lines || []).filter((l) => String(l.amount || '').trim() !== '' || l.category);
    const out = kept.map((l) => {
      const amount = parseMoney(l.amount);
      const line = { amount: l.amount, category: l.category || '', filled: false, error: '' };
      if (String(l.amount || '').trim() === '') return line;
      if (amount === null || amount <= 0) { line.error = 'Type an amount, like 30 or 12.50.'; return line; }
      if (!line.category) { line.error = 'Pick a category for this line.'; return line; }
      if (Math.round((used + amount) * 100) > Math.round(whole * 100)) {
        line.error = 'That is more than is left. ' + money(Math.round((whole - used) * 100) / 100) + ' is left on the first line.';
        error = line.error;
        return line;
      }
      used = Math.round((used + amount) * 100) / 100;
      line.filled = true;
      line.value = amount * sign;
      return line;
    });
    out.push({ amount: '', category: '', filled: false, error: '' });
    const first = Math.round((whole - used) * 100) / 100 * sign;
    const parts = out.filter((l) => l.filled).map((l) => ({ amount: l.value, category: l.category }));
    const unfinished = out.some((l) => l.error);
    return { first, lines: out, parts, error: error || (unfinished ? out.find((l) => l.error).error : '') };
  }

  /* ---------------- card activity files (CSV) ---------------- */

  function parseCsv(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    const s = String(text || '').replace(/^\uFEFF/, '');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quoted) {
        if (ch === '"') {
          if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
        } else field += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && s[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.some((f) => f.trim() !== '')) rows.push(row);
        row = [];
      } else field += ch;
    }
    row.push(field);
    if (row.some((f) => f.trim() !== '')) rows.push(row);
    return rows;
  }

  function parseMoney(s) {
    let t = String(s || '').trim();
    if (!t) return null;
    let neg = false;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    t = t.replace(/[$,\s]/g, '');
    if (t.endsWith('-')) { neg = !neg; t = t.slice(0, -1); }
    if (t.startsWith('-')) { neg = !neg; t = t.slice(1); }
    else if (t.startsWith('+')) t = t.slice(1);
    if (!/^\d+(\.\d+)?$/.test(t)) return null;
    const n = Math.round(Number(t) * 100) / 100;
    return neg ? -n : n;
  }

  function parseAnyDate(s) {
    const t = String(s || '').trim();
    let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return valid(+m[1], +m[2], +m[3]);
    m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
    if (m) return valid(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[1], +m[2]);
    m = t.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/);
    if (m) {
      const mo = SHORT_MONTHS.findIndex((x) => x.toLowerCase() === m[1].toLowerCase());
      if (mo >= 0) return valid(+m[3], mo + 1, +m[2]);
    }
    return null;
    function valid(y, mo, d) {
      if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
      return y + '-' + pad2(mo) + '-' + pad2(d);
    }
  }

  const PAYMENT_RE = /\b(PAYMENT|AUTOPAY|AUTO PAY|AUTO-PMT|THANK YOU)\b/i;

  /**
   * Reads a card activity export. Column names vary by bank, so it looks for
   * a date, a description, and either one amount or separate debit and credit
   * columns. Card payments and pending rows are left out.
   */
  function readCardFile(text) {
    const table = parseCsv(text);
    if (table.length < 2) return { error: 'No rows found. Make sure it is the CSV file from your card account.' };
    // The header is the first row that names a date and a description.
    let h = -1;
    for (let i = 0; i < Math.min(table.length, 10); i++) {
      const low = table[i].map((c) => c.trim().toLowerCase());
      if (low.some((c) => c.includes('date')) && low.some((c) => /description|merchant|payee|name|details/.test(c))) { h = i; break; }
    }
    if (h < 0) return { error: 'Could not find the column names (Date, Description, Amount) in that file.' };
    const head = table[h].map((c) => c.trim().toLowerCase());
    const find = (test) => head.findIndex(test);

    let dateCol = find((c) => /^(transaction|trans\.?) ?date$/.test(c));
    if (dateCol < 0) dateCol = find((c) => c === 'date');
    if (dateCol < 0) dateCol = find((c) => c.includes('date') && !c.includes('post'));
    if (dateCol < 0) dateCol = find((c) => c.includes('date'));
    const descCol = find((c) => /description|merchant|payee|^name$|details/.test(c));
    const amountCol = find((c) => c === 'amount' || /^amount\b/.test(c) || c === 'transaction amount');
    const debitCol = find((c) => /^debit/.test(c) || c === 'charges' || c === 'withdrawals');
    const creditCol = find((c) => /^credit/.test(c) || c === 'payments' || c === 'deposits');
    const statusCol = find((c) => c === 'status');
    if (dateCol < 0 || descCol < 0 || (amountCol < 0 && debitCol < 0)) {
      return { error: 'Could not find the date, description and amount columns in that file.' };
    }

    const raw = [];
    const skipped = { payments: 0, pending: 0, unreadable: 0 };
    for (let i = h + 1; i < table.length; i++) {
      const r = table[i];
      const desc = String(r[descCol] || '').replace(/\s+/g, ' ').trim();
      const date = parseAnyDate(r[dateCol]);
      if (statusCol >= 0 && /pending/i.test(r[statusCol] || '')) { skipped.pending++; continue; }
      let value = null, kind = 'single';
      if (amountCol >= 0) value = parseMoney(r[amountCol]);
      if (value === null && debitCol >= 0) {
        const d = parseMoney(r[debitCol]);
        const c = creditCol >= 0 ? parseMoney(r[creditCol]) : null;
        if (d !== null && d !== 0) { value = Math.abs(d); kind = 'debit'; }
        else if (c !== null && c !== 0) { value = -Math.abs(c); kind = 'credit'; }
      }
      if (!date || !desc || value === null) { skipped.unreadable++; continue; }
      if (value === 0) continue;
      raw.push({ date, merchant: desc, value, kind });
    }

    // With one amount column, banks differ on whether purchases are plus or minus.
    // Purchases far outnumber refunds, so the more common sign is a purchase.
    const singles = raw.filter((x) => x.kind === 'single' && !PAYMENT_RE.test(x.merchant));
    const negatives = singles.filter((x) => x.value < 0).length;
    const flip = negatives > singles.length - negatives;

    const rows = [];
    raw.forEach((x) => {
      const amount = x.kind === 'single' ? (flip ? -x.value : x.value) : x.value;
      if (amount < 0 && PAYMENT_RE.test(x.merchant)) { skipped.payments++; return; }
      rows.push({ date: x.date, amount: Math.round(amount * 100) / 100, merchant: x.merchant.slice(0, 200) });
    });
    rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const total = Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
    return {
      rows, skipped, total,
      from: rows.length ? rows[0].date : null,
      to: rows.length ? rows[rows.length - 1].date : null,
      purchasesWereNegative: flip,
    };
  }

  const api = {
    todayIso, monthKey, shiftMonth, monthLabel, monthShort, money, dateLabel, groupByDate, purchaseMatches, budgetLevel,
    NO_FILTERS, ROUGH_PREFIX, cleanFilters, pageSwipe, PAGE_SWIPE, storeOf, markerOf, isShortcut, matchesFilters, filterPills, simpleRows,
    daysLeft, periodRange, periodKey, periodLabel, alwaysLabel, checkApiUrl, readSetupHash, googleSignInUrl, readGoogleReturn, decodeIdToken, randomCode, purchaseLine, budgetChanges, pullState, PULL_READY, swipeCloses, SWIPE_CLOSE, PALETTES, FAMILY_ORDER, UNSORTED_GRAY, categoryColors, barPieces, splitState, piecesOfPurchase, parseCsv, parseMoney, parseAnyDate, readCardFile,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BudgetLogic = api;
})(typeof self !== 'undefined' ? self : this);
