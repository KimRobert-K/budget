/*
 * Family Budget: what each screen shows, as HTML text. No network, no saving,
 * no math of its own: it uses logic.js for money, days and months. app.js
 * puts the HTML on the page and handles taps. Every piece of text from the
 * Sheet goes through esc(), so a store name can never act as page code.
 */
(function (root) {
  'use strict';
  const L = root.BudgetLogic || (typeof require !== 'undefined' ? require('./logic') : null);

  const esc = (s) => String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  const opt = (value, label, selected) => `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;

  // The two pages along the top, like browser tabs. Settings is the gear beside them.
  const TABS = [
    ['budgets', 'Budgets'],
    ['purchases', 'Purchases'],
  ];

  /* ---------------- the frame around every screen ---------------- */

  function page(state) {
    const inside = !!(state.config && (state.config.pass || state.config.idToken));
    const body = inside ? screen(state) : signInScreen(state);
    return `
      ${state.banner ? `<div class="banner ${esc(state.banner.kind)}" role="status">${esc(state.banner.text)}</div>` : ''}
      <main id="screen">${body}</main>
      ${state.picker && state.picker.mode === 'store' ? picker(state) : ''}
      ${state.dialog ? dialog(state) : ''}
      ${state.toast ? toast(state.toast) : ''}
      ${state.busy ? '<div class="busy" aria-label="Working"></div>' : ''}
      ${state.busy && state.slow ? '<div class="slow" role="status">Still working. The Sheet can take up to 15 seconds.</div>' : ''}`;
  }

  /** Budgets and Purchases along the top with the gear for Settings. Swiping sideways moves between them. */
  function topTabs(state) {
    // Reached by tapping into something (a category, a pill on a card)? Back sits at the left of the tabs.
    const back = state.trail && state.trail.length ? `<button class="back tab-back" data-act="back" aria-label="Back">${ICONS.left}</button>` : '';
    return `<div class="top">${back}
      <nav class="tabs" aria-label="Pages">${TABS.map(([id, label]) =>
        `<button data-act="tab" data-tab="${id}" class="${state.tab === id ? 'on' : ''}"${state.tab === id ? ' aria-current="page"' : ''}>${esc(label)}</button>`).join('')}</nav>
      <button class="gear" data-act="openSettings" aria-label="Settings">${ICONS.gear}</button>
    </div>`;
  }

  /**
   * The one header every screen you tap into uses: Back at the top left,
   * sticky, and the screen's name. Back returns to the screen you came from.
   */
  function backHeader(title, right) {
    return `<header class="page-top"><button class="back" data-act="back">${ICONS.left} Back</button>
      <h1>${esc(title)}</h1>${right || '<span></span>'}</header>`;
  }

  function screen(state) {
    if (state.page === 'settings') return settingsScreen(state);
    if (state.page === 'budget') return budgetEditor(state);
    if (state.page === 'store') return storeRulePage(state);
    if (state.page === 'review') return reviewScreen(state);
    if (state.picker && state.picker.mode === 'purchase') return cardPage(state);
    return topTabs(state) + `<div class="tab-body">${state.tab === 'purchases' ? purchasesScreen(state) : budgetsScreen(state)}</div>`;
  }

  // Small line icons, drawn here so the app needs no icon files.
  const svg = (d, w) => `<svg width="${w || 18}" height="${w || 18}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    left: svg('<path d="M15 18l-6-6 6-6"></path>'),
    right: svg('<path d="M9 18l6-6-6-6"></path>'),
    arrow: svg('<path d="M5 12h14M13 6l6 6-6 6"></path>', 12),
    check: svg('<path d="M5 12l5 5 9-10"></path>', 12),
    gear: svg('<circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"></path>', 22),
  };

  /** The marker beside a purchase: yellow arrow needs a category, red ! to check, green check to confirm. Symbol and color together. */
  function marker(kind) {
    if (kind === 'cat') return `<span class="mark mk-cat" aria-label="Needs a category">${ICONS.arrow}</span>`;
    if (kind === 'check') return '<span class="mark mk-check" aria-label="Maybe not a purchase">!</span>';
    if (kind === 'confirm') return `<span class="mark mk-confirm" aria-label="To confirm">${ICONS.check}</span>`;
    return '';
  }

  /** The month row, the same on both pages: arrows on each side of the month's name. */
  function monthHeader(state) {
    const startDay = state.data ? state.data.period.startDay : state.startDay;
    const next = L.shiftMonth(state.month, 1);
    return `<header class="month">
      <button data-act="month" data-step="-1" aria-label="Earlier month, ${esc(L.monthLabel(L.shiftMonth(state.month, -1)))}">${ICONS.left}</button>
      <h1>${esc(L.periodLabel(state.month, startDay))}</h1>
      <button data-act="month" data-step="1" aria-label="Later month, ${esc(L.monthLabel(next))}">${ICONS.right}</button>
    </header>`;
  }

  /** "Look for new receipts", at the top of To sort: asks the script to read the inbox now, not in up to 15 minutes. */
  function lookButton() {
    return '<p class="top-action"><button data-act="sync">Look for new receipts</button></p>';
  }

  function nothingYet(state) {
    if (state.loading) return '<p class="empty">Loading...</p>';
    return `<p class="empty">Nothing saved on this phone for this month yet.</p>
      <p class="center"><button data-act="refresh">Try again</button></p>`;
  }

  /* ---------------- Budgets ---------------- */

  function budgetsScreen(state) {
    const d = state.data;
    if (!d) return monthHeader(state) + nothingYet(state);
    if (d.shortcut) return monthHeader(state) + simpleMonth(state);
    const t = d.totals;
    const days = L.daysLeft(state.month, state.today, d.period.startDay);
    const family = d.colorFamily || 'bright';
    const colors = { light: L.categoryColors(d.budgets.concat(d.separate || []), family, false), dark: L.categoryColors(d.budgets.concat(d.separate || []), family, true) };
    const lines = d.budgets.concat(d.other).map((b) => budgetLine(b, colors)).join('');
    const separate = (d.separate || []).length
      ? `<section class="separate"><h2>Tracked separately</h2>
          <p class="sub">${esc(L.money(t.separateSpent || 0))} this month. Not part of the total above.</p>
          <div class="lines">${d.separate.map((b) => budgetLine(b, colors)).join('')}</div></section>`
      : '';
    const waiting = d.history ? 0 : d.uncategorized.count;
    const unsorted = waiting
      ? `<button class="line unsorted" data-act="filter" data-attention="cat">
          <span class="name"><i class="cdot gray"></i>Needs a category</span>
          <span class="amt">${esc(L.money(d.uncategorized.spent))}</span>
          <span class="sub">${esc(plural(d.uncategorized.count, 'purchase'))}, ${esc(d.uncategorized.share)}% of spending. Tap to sort.</span>
        </button>`
      : '';
    const history = d.history
      ? `<p class="note-line">Tracking started in ${esc(L.monthLabel(d.trackingStart))}. This month is kept as history, so nothing in it needs you.</p>` : '';
    return `${monthHeader(state)}${attentionCard(state)}${history}
      <section class="total">
        <div class="big">${esc(L.money(t.spent))} <small>of ${esc(L.money(t.budget, { whole: true }))}</small></div>
        ${stackedBar(d, state)}
        <div class="sub">${t.over > 0 ? `<b class="over">${esc(L.money(t.over))} over</b>` : `${esc(L.money(t.left))} left`}${days !== null ? ` &middot; ${esc(plural(days, 'day'))} left` : ''}${t.overCount ? ` &middot; ${esc(plural(t.overCount, 'category', 'categories'))} over` : ''}</div>
      </section>
      ${unsorted}
      <section class="lines">${lines}</section>
      ${separate}
      ${d.lastSync ? `<p class="foot">Last email check: ${esc(timeLabel(d.lastSync))}. Pull down to check now.</p>` : ''}`;
  }

  /** How many of each kind need you this month. */
  function attentionCounts(state) {
    const d = state.data;
    if (!d || d.history) return { cat: 0, check: 0, confirm: 0, total: 0 };
    const a = d.attention || { needCategory: d.uncategorized ? d.uncategorized.count : 0, confirm: 0 };
    const check = state.reviewCount || 0;
    return { cat: a.needCategory, check, confirm: a.confirm, total: a.needCategory + check + a.confirm };
  }

  /**
   * The yellow card at the top of Budgets: how many purchases need you, by
   * kind. Tapping it opens Purchases showing just those, or, when more wait
   * than the catch up limit, asks how to catch up first.
   */
  function attentionCard(state) {
    const n = attentionCounts(state);
    if (!n.total) return '';
    const bit = (k, text) => (n[k] ? `<span class="kind">${marker(k)}${esc(text)}</span>` : '');
    return `<button class="attention" data-act="attention">
      <span class="head">${esc(plural(n.total, 'purchase'))} need${n.total === 1 ? 's' : ''} attention ${ICONS.right}</span>
      <span class="kinds">${bit('cat', n.cat + ' need a category')}${bit('check', n.check + ' to check')}${bit('confirm', n.confirm + ' to confirm')}</span>
    </button>`;
  }

  /**
   * The simple month view, shared by both catch up shortcuts: the month's
   * total against its total budget, then a total for each rough sort group or
   * each store, with a share bar. Only the total shows over budget.
   */
  function simpleMonth(state) {
    const d = state.data;
    const t = d.totals;
    const rough = d.shortcut === 'rough';
    const rows = L.simpleRows(d.simple);
    const tagged = d.transactions.filter((x) => L.isShortcut(x)).length;
    const name = L.monthLabel(state.month).split(' ')[0];
    return `<p class="mode-line">${rough ? 'Rough sort' : 'Totals by store'}</p>
      <section class="total">
        <div class="big">${esc(L.money(t.spent))} <small>of ${esc(L.money(t.budget, { whole: true }))}</small></div>
        <span class="bar ${t.over > 0 ? 'over' : 'ok'}"><i style="width:${t.budget ? Math.min(100, Math.round((t.spent / t.budget) * 100)) : 0}%"></i></span>
        <div class="sub">${t.over > 0 ? `<b class="over">${esc(L.money(t.over))} over</b> your ${esc(L.money(t.budget, { whole: true }))} budget` : `${esc(L.money(t.left))} left of ${esc(L.money(t.budget, { whole: true }))}`}</div>
      </section>
      <p class="sub">${rough
        ? `${esc(plural(tagged, 'purchase was', 'purchases were'))} rough sorted and tagged that way. Nothing waits on you. Tap a group to sort its purchases by hand whenever you like.`
        : 'Nothing was sorted this month. These are your totals at each store.'}</p>
      <section class="lines simple"><h2>${rough ? 'By group' : 'By store'}</h2>
        ${rows.map((r) => `<button class="line" data-act="filter" ${rough ? `data-tag="${esc(ROUGH_GROUPS.indexOf(r.name) >= 0 ? L.ROUGH_PREFIX + r.name : '')}" data-category="${esc(ROUGH_GROUPS.indexOf(r.name) >= 0 ? '' : r.name)}"` : `data-store="${esc(r.other ? '' : r.name)}" data-tag="By store"`}>
          <span class="name">${esc(r.other ? `Other stores (${r.stores})` : r.name)}</span>
          <span class="amt">${esc(L.money(r.total))}</span>
          <span class="bar ok"><i style="width:${r.pct}%"></i></span>
        </button>`).join('')}
      </section>
      <div class="buttons wrap">
        <button data-act="filter" data-tag="shortcut">Sort ${esc(name)} by hand</button>
        <button class="quiet" data-act="undoCatchUp">Undo the ${rough ? 'rough sort' : 'store totals'}</button>
      </div>`;
  }
  const ROUGH_GROUPS = ['Stores', 'Eating out', 'Gas', 'Misc / unknown'];

  /** The colored dot for a category, in its light and dark mode color. */
  function swatch(name, colors) {
    const l = colors && colors.light[name], dk = colors && colors.dark[name];
    return l ? `<i class="cdot" style="--c:${esc(l.hex)};--cd:${esc(dk.hex)}"></i>` : '';
  }

  /**
   * The big bar: one colored piece per category, Unsorted in gray, and the
   * empty end is what's left. Tap a piece to see its name and amount; the key
   * under the bar names every color. Over budget, the bar fills and a line
   * marks where the budget ended.
   */
  function stackedBar(d, state) {
    const family = d.colorFamily || 'bright';
    const light = L.barPieces(d, family, false), dark = L.barPieces(d, family, true);
    if (!light.pieces.length) return '<span class="bar none"></span>';
    const tip = state.segment !== null && state.segment !== undefined ? light.pieces[state.segment] : null;
    const segs = light.pieces.map((p, i) => `<button class="seg${p.stripes ? ' stripes' : ''}${tip === p ? ' on' : ''}" data-act="segment" data-index="${i}"
      style="width:${p.pct}%;--c:${esc(p.hex)};--cd:${esc(dark.pieces[i].hex)}" aria-label="${esc(p.category)}, ${esc(L.money(p.amount))}"></button>`).join('');
    const line = light.budgetPct !== null ? `<span class="budget-mark" style="left:${light.budgetPct}%"></span>` : '';
    const key = light.pieces.map((p, i) => `<li><i class="cdot${p.stripes ? ' stripes' : ''}" style="--c:${esc(p.hex)};--cd:${esc(dark.pieces[i].hex)}"></i>${esc(p.category)}</li>`).join('');
    return `<div class="sbar${light.over ? ' over' : ''}">${segs}${line}</div>
      ${tip ? `<div class="seg-tip" role="status"><b>${esc(tip.category)}</b> ${esc(L.money(tip.amount))}</div>` : ''}
      <ul class="key">${key}</ul>`;
  }

  function budgetLine(b, colors) {
    const lvl = L.budgetLevel(b.spent, b.budget);
    let sub;
    if (b.budget === null) sub = 'No budget set';
    else if (b.over > 0) sub = `<b class="over">${esc(L.money(b.over))} over</b> of ${esc(L.money(b.budget, { whole: true }))}`;
    else sub = `${esc(L.money(b.left))} left of ${esc(L.money(b.budget, { whole: true }))}`;
    return `<button class="line" data-act="filter" data-category="${esc(b.category)}">
      <span class="name">${swatch(b.category, colors)}${esc(b.category)}</span>
      <span class="amt">${esc(L.money(b.spent))}</span>
      ${bar(lvl)}
      <span class="sub">${sub}${b.share === null || b.share === undefined ? '' : ` &middot; ${esc(b.share)}%`}</span>
    </button>`;
  }

  function bar(lvl) {
    if (lvl.level === 'none') return '<span class="bar none"></span>';
    return `<span class="bar ${lvl.level}"><i style="width:${Math.min(100, Math.round(lvl.pct))}%"></i></span>`;
  }

  function timeLabel(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return iso;
    return L.dateLabel(L.todayIso(d)) + ' ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }

  /* ---------------- Purchases ---------------- */

  /**
   * One list of the month's purchases. Filters show as pills along the top:
   * the month first (it has no ✕; the arrows change it), then any others, each
   * with a ✕. Needs attention can be added with one tap.
   */
  function purchasesScreen(state) {
    const d = state.data;
    if (!d) return monthHeader(state) + nothingYet(state);
    const f = L.cleanFilters(state.filters);
    const list = d.transactions.filter((t) => L.matchesFilters(t, f));
    const groups = L.groupByDate(list, state.today);
    const n = attentionCounts(state);
    const pills = L.filterPills(f);
    const strip = `<div class="pills" role="list">
      <span class="pill month" role="listitem">${esc(L.periodLabel(state.month, d.period.startDay))}</span>
      ${pills.map((p) => `<span class="pill on" role="listitem">${p.kind ? marker(p.kind) : ''}${esc(p.label)}<button class="pill-x" data-act="dropFilter" data-key="${p.key}" aria-label="Stop filtering by ${esc(p.label)}">&#10005;</button></span>`).join('')}
      ${!f.attention && n.total ? `<button class="pill add" data-act="filter" data-attention="all" data-keep="1">+ Needs attention <b>${n.total}</b></button>` : ''}
    </div>`;
    // Under Needs attention, the kinds can be narrowed with one tap each.
    const kinds = f.attention ? `<div class="kinds-row">${[['all', 'All'], ['cat', 'Needs a category'], ['check', 'Maybe not a purchase'], ['confirm', 'Confirm']]
      .filter(([k]) => k === 'all' || n[k])
      .map(([k, label]) => `<button class="kind-btn${f.attention === k ? ' on' : ''}" data-act="filter" data-attention="${k}" data-keep="1">${k === 'all' ? '' : marker(k)}${esc(label)}</button>`).join('')}</div>` : '';
    const checks = (!f.attention || f.attention === 'all' || f.attention === 'check') && !f.category && !f.store && !f.tag && !d.history
      ? reviewRows(state) : '';
    const budgetLink = f.category && f.category !== '__excluded' && d.categories.indexOf(f.category) >= 0
      ? categoryHead(d, f.category) : '';
    const empty = f.attention && !list.length && !checks ? '<p class="empty">Nothing needs attention right now.</p>'
      : !list.length && !checks ? '<p class="empty">No purchases here.</p>' : '';
    return `${monthHeader(state)}${strip}${kinds}${f.attention ? lookButton() : ''}${budgetLink}${checks}
      ${groups.map((g) => `<section class="day"><h2>${esc(g.label)} <span>${esc(L.money(g.total))}</span></h2>
        ${g.items.map((t) => purchaseRow(t, state, colorsOf(d))).join('')}</section>`).join('')}${empty}`;
  }

  /** The category's budget line above its purchases, with the way into its budget editor. */
  function categoryHead(d, name) {
    const b = d.budgets.concat(d.separate || []).find((x) => x.category === name);
    if (!b) return '';
    return `<div class="cat-head"><span>${esc(L.money(b.spent))} of ${b.budget === null ? 'no budget' : esc(L.money(b.budget, { whole: true }))}${b.temp ? ` &middot; Temporary, month ${b.temp.month}/${b.temp.of}` : ''}</span>
      <button class="quiet" data-act="openBudget" data-category="${esc(name)}">Edit budget</button></div>`;
  }

  function colorsOf(d) {
    const family = d.colorFamily || 'bright';
    const all = d.budgets.concat(d.separate || []);
    return { light: L.categoryColors(all, family, false), dark: L.categoryColors(all, family, true) };
  }

  /** Card alert emails that couldn't be read, shown as rows to check with a red !. */
  function reviewRows(state) {
    const rows = state.review || [];
    if (!rows.length) return '';
    return `<section class="day"><h2>Emails to check</h2>${rows.map((r) => `<button class="tx to-check" data-act="openReview" data-id="${esc(r.id)}">
      <span class="name">${marker('check')}${esc(r.subject)}</span>
      <span class="sub">Maybe not a purchase &middot; ${esc(L.dateLabel(r.received, state.today))}</span>
    </button>`).join('')}</section>`;
  }

  /** What Mixed purchases a store is set to, as the purchase lists show it. */
  function mixedLabel(t) {
    const level = t.picker && t.picker.level;
    if (!t.picker || !t.picker.known) return t.waiting ? 'new store' : '';
    return level === 'often' ? 'Mixed: often' : level === 'sometimes' ? 'Mixed: sometimes' : '';
  }

  function purchaseRow(t, state, colors) {
    const parts = t.split && t.split.length ? L.piecesOfPurchase(t) : null;
    const m = L.markerOf(t);
    const tag = L.isShortcut(t) ? t.sortedBy : '';
    const mixed = mixedLabel(t);
    const where = t.excluded ? '<b class="excl">Excluded</b>'
      : parts ? `Split: ${parts.map((p) => `${p.category ? esc(p.category) : '<b class="wait">waiting</b>'} ${esc(L.money(p.amount))}`).join(', ')}`
        : t.category ? esc(t.category) : tag ? esc(tag) : '<b class="wait">Needs a category</b>';
    const dot = t.category && colors ? swatch(t.category, colors) : '<i class="cdot gray"></i>';
    return `<div class="tx-row${state.highlight === t.id ? ' hl' : ''}">
      <button class="tx${t.excluded ? ' excluded' : ''}${m ? ' mk-' + m : ''}" data-act="pick" data-id="${esc(t.id)}">
        <span class="name">${dot}${esc(t.merchant)}</span>
        <span class="amt${t.amount < 0 ? ' refund' : ''}">${esc(L.money(t.amount))}</span>
        <span class="sub">${where}${mixed ? ` &middot; ${esc(mixed)}` : ''}${t.card ? ` &middot; card ${esc(t.card)}` : ''}</span>
        ${t.note ? `<span class="note">${esc(t.note)}</span>` : ''}
      </button>
      ${m === 'confirm' ? `<button class="looks-right" data-act="confirm" data-id="${esc(t.id)}">${marker('confirm')}Looks right</button>` : m ? marker(m) : ''}
    </div>`;
  }

  /* ---------------- the purchase card ---------------- */

  /**
   * Tapping a purchase opens its card: store, date and amount, pills that
   * open Purchases with that filter (month, category, store), the Temporary
   * button when the category has one, the confirm line, the categories, the
   * store's rule, note, split and exclude. Back returns to the list.
   */
  function cardPage(state) {
    const p = state.picker;
    const d = state.data;
    const t = d && d.transactions.find((x) => x.id === p.id);
    const info = p.info || { store: p.title, known: false, ask: false, suggest: '', allowed: [] };
    const b = d && p.current ? d.budgets.concat(d.separate || []).find((x) => x.category === p.current) : null;
    const colors = d ? colorsOf(d) : null;
    const tags = `<div class="pills tags">
      <button class="pill" data-act="tagFilter" data-key="month">${esc(L.periodLabel(state.month, d ? d.period.startDay : state.startDay))}</button>
      ${p.current ? `<button class="pill" data-act="tagFilter" data-key="category" data-value="${esc(p.current)}">${colors ? swatch(p.current, colors) : ''}${esc(p.current)}</button>` : ''}
      <button class="pill" data-act="tagFilter" data-key="store" data-value="${esc(L.storeOf(t || { picker: info }))}">${esc(L.storeOf(t || { picker: info }))}</button>
      ${t && L.isShortcut(t) ? `<button class="pill" data-act="tagFilter" data-key="tag" data-value="${esc(t.sortedBy)}">${esc(t.sortedBy)}</button>` : ''}
    </div>`;
    const temp = b && b.temp ? `<button class="temp-btn" data-act="openBudget" data-category="${esc(b.category)}">Temporary, month ${b.temp.month}/${b.temp.of} <span>Edit</span></button>` : '';
    const confirmBox = t && t.confirm && !p.excluded ? `<div class="confirm-box">${marker('confirm')}<span>I put this in ${esc(t.category)} for you. Confirm it or pick another.</span>
      <button class="primary" data-act="confirm" data-id="${esc(t.id)}">Looks right</button></div>` : '';
    const head = `<section class="card-head">
      <div class="name">${esc(p.title)}</div>
      <div class="sub">${esc(p.when || '')}</div>
      <div class="big">${esc(L.money(p.amount))}</div>
      ${tags}${temp}</section>`;
    const buttons = `<div class="buttons sticky-bottom"><button data-act="closePicker">Cancel</button><button class="primary" data-act="savePick">Save</button></div>`;
    const error = p.error ? `<p class="error">${esc(p.error)}</p>` : '';
    if (p.excluded) {
      return `${backHeader('Purchase')}<div class="page-body">${head}
        <p class="excl-box"><b>Excluded.</b> This purchase stays in the Sheet but counts nowhere.</p>
        ${noteBox(p)}${error}
        <button class="quiet" data-act="unexcludePick">Count this purchase again</button></div>${buttons}`;
    }
    const rule = info.known
      ? `<button class="row rule-row" data-act="openStore">${esc(info.store)}, mixed purchases here? <b>${esc(LEVEL_NAMES[info.level] || 'Never')}</b> ${ICONS.right}</button>` : '';
    return `${backHeader('Purchase')}<div class="page-body">${head}${confirmBox}
      <h2 class="label">Category</h2>
      ${categoryChoices(p, info)}
      ${rule}
      ${noteBox(p)}
      ${splitBox(p)}
      <button class="quiet danger-text" data-act="excludePick">Exclude this purchase</button>
      ${error}</div>${buttons}`;
  }
  const LEVEL_NAMES = { often: 'Often', sometimes: 'Sometimes', never: 'Never' };

  /**
   * The category buttons, Show all, and what to do with the store: the
   * Always checkbox for a store in the Store Key, or the three choices for a
   * new store (or one that asks each time). Shared by the purchase card and
   * the store popup.
   */
  function categoryChoices(p, info) {
    const standard = info.allowed && info.allowed.length && !p.showAll ? info.allowed : null;
    const cats = standard || p.categories;
    const pickOne = (c) => `<button class="cat${p.chosen === c ? ' on' : ''}" data-act="choose" data-category="${esc(c)}">${esc(c)}${info.suggest === c ? ' <small>suggested</small>' : ''}</button>`;
    const leaveUnsorted = p.mode === 'purchase' && p.current
      ? `<button class="cat${p.chosen === '' ? ' on' : ''}" data-act="choose" data-category="">Clear selection</button>` : '';
    const showAll = standard
      ? `<button class="showall" data-act="showAll">Show all categories &#9662;</button>`
      : (info.allowed && info.allowed.length ? `<button class="showall" data-act="showAll">Standard options only &#9652;</button>` : '');
    let choices;
    if (info.known && !info.ask && p.mode === 'purchase') {
      choices = tickLine(`<input type="checkbox" data-act="alwaysBox"${p.choice === 'always' ? ' checked' : ''}>`,
        `Always assign ${esc(info.store)} to ${esc(p.chosen || 'this category')}`, 'check always');
    } else {
      const radio = (v, label) => tickLine(`<input type="radio" name="choice" value="${v}" data-act="choice"${p.choice === v ? ' checked' : ''}>`, label, 'radio');
      choices = `<fieldset class="choices"><legend>${info.ask ? `${esc(info.store)} asks each time` : `New store: ${esc(info.store)}`}</legend>
        ${radio('once', p.mode === 'store' ? 'Just the purchases listed now' : 'Just this purchase')}
        ${radio('always', `Always use this for ${esc(info.store)}`)}
        ${radio('ask', 'Ask me each time')}
      </fieldset>`;
    }
    const storeText = p.choice === 'always' || (p.choice === 'ask' && p.mode === 'purchase')
      ? `<label class="field">Store name to match <input data-field="storeText" value="${esc(p.storeText)}" autocapitalize="characters"></label>` : '';
    const ticks = p.choice === 'ask'
      ? `<fieldset class="ticks"><legend>Categories ${esc(info.store)} could be</legend>
          ${p.categories.map((c) => tickLine(`<input type="checkbox" data-act="tick" value="${esc(c)}"${p.ticked.indexOf(c) >= 0 ? ' checked' : ''}>`, esc(c))).join('')}
        </fieldset>` : '';
    return `<div class="cats">${cats.map(pickOne).join('')}${leaveUnsorted}</div>${showAll}${choices}${storeText}${ticks}`;
  }

  /* ---------------- budget editor ---------------- */

  /**
   * One category's budget: the amount, the Temporary switch that slides open
   * "for ___ months" with where it goes back to, and Counts toward budget.
   * Saving changes the month on screen and the months after it.
   */
  function budgetEditor(state) {
    const e = state.editor;
    const name = L.monthLabel(state.month).split(' ')[0];
    const back = e.back === null || e.back === undefined ? '' : L.money(e.back, { whole: true });
    const grey = e.running ? `Month ${e.running.month} of ${e.months}, then back to ${back}` : `then back to ${back}`;
    return `${backHeader(e.category)}<form class="page-body editor" data-form="saveBudget">
      <label class="field big-field">Monthly budget <span class="money-in">$<input name="amount" inputmode="decimal" value="${esc(e.amount)}"></span></label>
      <div class="switch-row"><span>Temporary</span>
        <button type="button" class="switch${e.temp ? ' on' : ''}" role="switch" aria-checked="${e.temp}" data-act="toggleTemp" aria-label="Temporary"><i></i></button></div>
      <div class="slide${e.temp ? ' open' : ''}" aria-hidden="${!e.temp}">
        <div class="stepper"><span>for</span>
          <button type="button" data-act="tempMonths" data-step="-1" aria-label="Fewer months">&minus;</button>
          <b>${esc(e.months)}</b>
          <button type="button" data-act="tempMonths" data-step="1" aria-label="More months">+</button>
          <span>${e.months === 1 ? 'month' : 'months'}</span></div>
        <p class="grey">${esc(grey)}</p>
      </div>
      ${tickLine(`<input type="checkbox" name="counts"${e.counts ? ' checked' : ''}>`, 'Counts toward monthly budget')}
      <p class="sub">This changes ${esc(name)} and the months after it. Past months keep their own budget, and you can see them in Budget history.</p>
      ${e.error ? `<p class="error">${esc(e.error)}</p>` : ''}
      <div class="buttons"><button type="button" data-act="back">Cancel</button><button class="primary">Save</button></div>
    </form>`;
  }

  /* ---------------- store rule ---------------- */

  const STORE_LEVELS = [
    ['often', 'Often', (c) => 'I\u2019ll ask you to pick a category each time.'],
    ['sometimes', 'Sometimes', (c) => `I\u2019ll put it in ${c} and mark it for you to confirm.`],
    ['never', 'Never', (c) => `I\u2019ll always put it in ${c}.`],
  ];

  /** A store's rule: its usual category and "Mixed purchases here?" with his three answers. */
  function storeRulePage(state) {
    const r = state.storeRule;
    const cat = r.category || 'its usual category';
    return `${backHeader(r.store)}<div class="page-body">
      <p class="sub">Store rule. ${r.count ? esc(plural(r.count, 'purchase')) + ' this month.' : ''}</p>
      <div class="row static">Usual category <b>${esc(r.category || 'None yet')}</b></div>
      <fieldset class="choices levels"><legend>Mixed purchases here?</legend>
        ${STORE_LEVELS.map(([id, label, text]) => tickLine(`<input type="radio" name="level" value="${id}" data-act="storeLevel"${r.level === id ? ' checked' : ''}${id !== 'often' && !r.category ? ' disabled' : ''}>`,
          `<b>${marker(id === 'often' ? 'cat' : id === 'sometimes' ? 'confirm' : '')}${esc(label)}</b> <span class="sub">${esc(text(cat))}</span>`, 'radio')).join('')}
      </fieldset>
      <p class="sub">Lists show this store as ${esc(r.level === 'often' ? 'Mixed: often' : r.level === 'sometimes' ? 'Mixed: sometimes' : (r.category || 'its category') + ', no marker')}. The change applies to new purchases from ${esc(r.store)}.</p>
    </div>`;
  }

  /* ---------------- the category picker ---------------- */

  /** The popup for sorting a whole store at once (from Settings, Store Key). */
  function picker(state) {
    const p = state.picker;
    const info = p.info || { store: p.title, known: false, ask: false, suggest: '', allowed: [] };
    return sheet({
      label: 'Pick a category', close: 'closePicker', title: p.title, sub: p.subtitle,
      body: `${categoryChoices(p, info)}
        ${p.error ? `<p class="error">${esc(p.error)}</p>` : ''}
        <div class="buttons"><button data-act="closePicker">Cancel</button><button class="primary" data-act="savePick">Save</button></div>`,
    });
  }

  function noteBox(p) {
    return `<label class="field">Note <textarea data-field="note" rows="2" maxlength="500" placeholder="${p.excluded ? 'Why it is excluded, like a cancelled charge' : 'Optional'}">${esc(p.note || '')}</textarea></label>`;
  }

  /**
   * Split lines, laid out the way you asked: the first line is the purchase's
   * own category holding what's left, and under it an empty line. Fill a line
   * with an amount and a category and its amount comes off the first line,
   * and a new empty line appears. Clear a line's amount to give it back.
   */
  function splitBox(p) {
    if (!p.splitOpen) return `<button class="quiet" data-act="openSplit">Split this purchase</button>`;
    const st = L.splitState(p.amount, p.lines);
    const cats = p.categories;
    return `<fieldset class="split"><legend>Split this purchase</legend>
      <div class="split-line first"><span>${p.chosen ? esc(p.chosen) : '<b class="wait">Waiting for a category</b>'}</span> <b>${esc(L.money(st.first))}</b></div>
      ${st.lines.map((l, i) => `<div class="split-line" data-line="${i}">
        <input data-split="amount" inputmode="decimal" placeholder="Amount" value="${esc(l.amount)}" aria-label="Amount for line ${i + 2}">
        <select data-split="category" aria-label="Category for line ${i + 2}">${opt('', 'Category', !l.category)}${cats.map((c) => opt(c, c, l.category === c)).join('')}</select>
        ${l.error ? `<span class="error">${esc(l.error)}</span>` : ''}
      </div>`).join('')}
    </fieldset>`;
  }

  /* ---------------- Review ---------------- */

  function reviewScreen(state) {
    const rows = state.review;
    const top = backHeader('Emails to check');
    if (!rows) return top + (state.loading ? '<p class="empty">Loading...</p>' : '<p class="center"><button data-act="loadReview">Load</button></p>');
    if (!rows.length) return top + '<p class="empty">Nothing waiting. Every card alert email was read.</p>';
    const cats = state.data ? state.data.categories : [];
    const only = state.reviewId ? rows.filter((r) => r.id === state.reviewId) : rows;
    if (!only.length) return top + '<p class="empty">This email was already handled.</p>';
    return top + only.map((r) => {
      const open = state.reviewOpen && state.reviewOpen.id === r.id ? state.reviewOpen.form : '';
      let form = '';
      if (open === 'ignore') {
        form = `<form class="inline" data-form="reviewIgnore" data-id="${esc(r.id)}">
          <label class="field">Ignore emails whose subject has <input name="text" value="${esc(r.subject)}"></label>
          <label class="field">Then <select name="whatToDo">${(state.ignoreActions || ['Archive and tag', 'Leave in inbox']).map((a, i) => opt(a, a, i === 0)).join('')}</select></label>
          <button class="primary">Save rule</button></form>`;
      } else if (open === 'add') {
        form = `<form class="inline" data-form="reviewAdd" data-id="${esc(r.id)}">
          <label class="field">Amount <input name="amount" inputmode="decimal" placeholder="24.99"></label>
          <label class="field">Store <input name="store"></label>
          <label class="field">Date <input name="date" type="date" value="${esc(r.received)}"></label>
          <label class="field">Category <select name="category">${opt('', 'Waiting for a category', true)}${cats.map((c) => opt(c, c, false)).join('')}</select></label>
          <button class="primary">Add purchase</button></form>`;
      }
      return `<section class="card review">
        <div class="name">${esc(r.subject)}</div>
        <div class="sub">${esc(L.dateLabel(r.received, state.today))} &middot; ${esc(r.why)}</div>
        ${/^https:\/\/mail\.google\.com\//.test(r.link) ? `<a class="open" href="${esc(r.link)}" target="_blank" rel="noopener">Open the email</a>` : ''}
        <div class="buttons wrap">
          <button data-act="reviewForm" data-id="${esc(r.id)}" data-form="ignore">Not a purchase, ignore emails like this</button>
          <button data-act="reviewForm" data-id="${esc(r.id)}" data-form="add">This is a purchase</button>
          <button data-act="reviewDone" data-id="${esc(r.id)}">Done</button>
        </div>${form}</section>`;
    }).join('');
  }

  /* ---------------- Settings ---------------- */

  // Settings rows, in groups. A new row goes in the group it belongs to.
  const SETTINGS_GROUPS = [
    ['Budget', [['budgetsEdit', 'Categories and starting amounts'], ['history', 'Budget history'], ['colors', 'Colors'], ['monthStart', 'Day each month starts'], ['catchUp', 'Catch up limit']]],
    ['Sorting rules', [['storeKey', 'Store Key'], ['keywords', 'Keywords'], ['ignore', 'Ignore List']]],
    ['Data', [['cardFile', 'Import a card activity file']]],
    ['Account', [['account', 'Signed in']]],
  ];
  const SETTINGS = SETTINGS_GROUPS.reduce((all, g) => all.concat(g[1]), []);

  function settingsScreen(state) {
    const sub = state.settingsPage;
    if (!sub) {
      return `${backHeader('Settings')}
        ${SETTINGS_GROUPS.map(([group, rows]) => `<section class="list group"><h2>${esc(group)}</h2>${rows.map(([id, label]) => `<button class="row" data-act="settingsPage" data-page="${id}">${esc(id === 'account' ? 'Signed in as ' + ((state.config && (state.config.clientId ? state.config.email : state.config.name)) || '') : label)} <span>&#8250;</span></button>`).join('')}</section>`).join('')}
        <p class="foot">Family Budget ${esc(state.version || '')}</p>`;
    }
    const top = (title) => backHeader(title);
    const label = (SETTINGS.find((s) => s[0] === sub) || [sub, sub])[1];
    switch (sub) {
      case 'account': return top('Signed in') + accountScreen(state);
      case 'budgetsEdit': return top(label) + budgetsEdit(state);
      case 'colors': return top(label) + colorsPage(state);
      case 'monthStart': return top(label) + monthStart(state);
      case 'storeKey': return top(label) + storeKey(state);
      case 'keywords': return top(label) + keywords(state);
      case 'ignore': return top(label) + ignoreList(state);
      case 'cardFile': return top(label) + cardFile(state);
      case 'history': return top(label) + historyPage(state);
      case 'catchUp': return top(label) + catchUpPage(state);
      default: return top(label);
    }
  }

  /** Every budget change, newest first. A row is only written when a budget changes. */
  function historyPage(state) {
    const rows = state.history;
    if (!rows) return state.loading ? '<p class="empty">Loading...</p>' : '<p class="empty">Loading...</p>';
    if (!rows.length) return '<p class="empty">No changes yet. Every budget is its starting amount from the Categories page.</p>';
    const sorted = rows.slice().sort((a, b) => (a.starts < b.starts ? 1 : a.starts > b.starts ? -1 : a.category.localeCompare(b.category)));
    return `<p class="sub">Each change holds from its month on. A Temporary one ends after its months.</p>
      <section class="list">${sorted.map((h) => `<div class="row static"><span><b>${esc(h.category)}</b> ${esc(L.money(h.amount, { whole: true }))}</span>
        <span class="sub">from ${esc(L.monthLabel(h.starts))}${h.months ? `, Temporary for ${esc(plural(h.months, 'month'))}` : ''}</span></div>`).join('')}</section>`;
  }

  /** How many waiting purchases in a month make Needs attention offer the catch up shortcuts. */
  function catchUpPage(state) {
    const n = state.catchUpLimit || 30;
    return `<p class="sub">When more than this many purchases need sorting in a month, tapping Needs attention offers a rough sort or totals by store first.</p>
      ${limitStepper(n)}`;
  }

  function limitStepper(n) {
    return `<div class="stepper limit"><span>Ask me when more than</span>
      <button type="button" data-act="catchUpLimit" data-step="-5" aria-label="Lower the limit">&minus;</button>
      <b>${esc(n)}</b>
      <button type="button" data-act="catchUpLimit" data-step="5" aria-label="Raise the limit">+</button>
      <span>purchases need sorting in a month.</span></div>`;
  }

  /**
   * The first screen: paste the setup link once, then sign in. The link says
   * which way this budget signs in: Sign in with Google, or a name and password.
   */
  function signInScreen(state) {
    const c = state.config || {};
    if (c.url && c.clientId) return googleSignInScreen(state);
    if (!c.url) {
      return `<header class="plain"><h1>Family Budget</h1></header>
      <p>Paste the phone setup link (in the Sheet: Budget menu, Phone setup link).</p>
      <form data-form="signIn" class="stack">
        <label class="field">Phone setup link
          <input name="url" placeholder="Paste here" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
        <button class="primary">Continue</button>
      </form>
      ${state.formError ? `<p class="error">${esc(state.formError)}</p>` : ''}`;
    }
    const linkField = c.url ? '' : `<label class="field">Phone setup link
          <input name="url" placeholder="Paste here" autocapitalize="off" autocorrect="off" spellcheck="false"></label>`;
    return `<header class="plain"><h1>Family Budget</h1></header>
      <p>Sign in with your name and password.</p>
      <form data-form="signIn" class="stack">
        ${linkField}
        <label class="field">Name <input name="name" value="${esc(c.name || '')}" autocomplete="username" autocapitalize="words" autocorrect="off" spellcheck="false"></label>
        <label class="field">Password <input name="password" type="password" autocomplete="current-password"></label>
        <button class="primary">Sign in</button>
      </form>
      ${state.formError ? `<p class="error">${esc(state.formError)}</p>` : ''}
      ${c.url ? '<p class="center"><button data-act="changeLink">Use a different setup link</button></p>' : ''}`;
  }

  /** Sign in with Google: one button that goes to Google's own page and comes back. */
  function googleSignInScreen(state) {
    const c = state.config || {};
    return `<header class="plain"><h1>Family Budget</h1></header>
      <p>${c.email ? 'Sign in again as <b>' + esc(c.email) + '</b>, or pick another Google account.' : 'Sign in with the Google account that was added to this budget.'}</p>
      <p class="center"><button class="primary" data-act="googleSignIn">Sign in with Google</button></p>
      <p class="sub">Google's own page opens, then brings you back here. This app never sees your Google password.</p>
      ${state.formError ? `<p class="error">${esc(state.formError)}</p>` : ''}
      <p class="center"><button data-act="changeLink">Use a different setup link</button></p>`;
  }

  function accountScreen(state) {
    const c = state.config || {};
    if (c.clientId) {
      return `<p>This phone is signed in with Google as <b>${esc(c.email || '')}</b>. Google asks again about once an hour, usually without showing anything.</p>
      <p class="sub">To add or take off a person, use Allowed Google accounts in the Sheet's Budget menu. Taking someone off works on their next tap.</p>
      <p class="center"><button data-act="signOut" class="danger">Sign out of this phone</button></p>`;
    }
    return `<p>This phone is signed in as <b>${esc(c.name || '')}</b>. It stays signed in until you sign out here, or someone uses Sign out all phones in the Sheet's Budget menu.</p>
      <p class="sub">To change a password, use Add or change a sign in in the Sheet's Budget menu.</p>
      <p class="center"><button data-act="signOut" class="danger">Sign out of this phone</button></p>`;
  }

  function loadingOr(state, value, act) {
    if (value) return null;
    return state.loading ? '<p class="empty">Loading...</p>' : `<p class="center"><button data-act="${act}">Load</button></p>`;
  }

  /**
   * Colors: pick a family for both phones, then change any category's color
   * within it. Each tap saves. A category left on Automatic takes the color
   * for its place in the budget list.
   */
  function colorsPage(state) {
    const wait = loadingOr(state, state.budgetDraft && state.colorFamily, 'loadColors');
    if (wait) return wait;
    const family = state.colorFamily;
    const swatches = (fam) => L.PALETTES[fam].light.map((hex, i) => `<i class="cdot${L.PALETTES[fam].stripes && i % 2 ? ' stripes' : ''}" style="--c:${esc(hex)};--cd:${esc(L.PALETTES[fam].dark[i])}"></i>`).join('');
    const families = L.FAMILY_ORDER.map((f) => `<button class="row family${f === family ? ' on' : ''}" data-act="pickFamily" data-family="${f}" aria-pressed="${f === family}">
      <span class="fname">${esc(L.PALETTES[f].name)}${f === family ? ' <small>in use</small>' : ''}</span><span class="swatches">${swatches(f)}</span></button>`).join('');
    const rows = state.budgetDraft.rows.filter((r) => r.category);
    const pal = L.PALETTES[family];
    const auto = L.categoryColors(rows.map((r) => ({ category: r.category })), family, false);
    const open = state.colorOpen;
    const cats = rows.map((r) => {
      const now = r.color || null;
      const shown = now || auto[r.category].slot;
      const choices = open === r.category ? `<div class="slot-pick">
          <button class="slot auto${now ? '' : ' on'}" data-act="pickColor" data-category="${esc(r.category)}" data-slot="">Automatic</button>
          ${pal.light.map((hex, i) => `<button class="slot${now === i + 1 ? ' on' : ''}" data-act="pickColor" data-category="${esc(r.category)}" data-slot="${i + 1}" aria-label="Color ${i + 1}"><i class="cdot" style="--c:${esc(hex)};--cd:${esc(pal.dark[i])}"></i></button>`).join('')}
        </div>` : '';
      return `<button class="row" data-act="openColor" data-category="${esc(r.category)}"><span><i class="cdot" style="--c:${esc(pal.light[shown - 1])};--cd:${esc(pal.dark[shown - 1])}"></i>${esc(r.category)}${now ? '' : ' <small>automatic</small>'}</span><span>&#8250;</span></button>${choices}`;
    }).join('');
    return `<p class="sub">Both phones use the same colors. Unsorted is always gray.</p>
      <h2 class="sec">Color family</h2><section class="list">${families}</section>
      <h2 class="sec">Each category</h2><section class="list">${cats}</section>
      <p class="foot">With more than 8 categories, colors repeat. Pick a different one for any two that sit next to each other.</p>`;
  }

  function budgetsEdit(state) {
    const wait = loadingOr(state, state.budgetDraft, 'loadBudgets');
    if (wait) return wait;
    const rows = state.budgetDraft.rows;
    const total = rows.reduce((s, r) => s + (r.counts !== false ? Number(r.budget) || 0 : 0), 0);
    return `<form data-form="budgets" class="stack">
      ${rows.map((r, i) => `<div class="budget-row" data-row="${i}">
        <input name="category" value="${esc(r.category)}" aria-label="Category name">
        <input name="budget" value="${r.budget === null || r.budget === undefined ? '' : esc(r.budget)}" inputmode="decimal" aria-label="Monthly amount" placeholder="No budget">
        <button type="button" data-act="removeBudgetRow" data-row="${i}" aria-label="Remove ${esc(r.category)}">&#10005;</button>
        ${tickLine(`<input type="checkbox" name="counts"${r.counts !== false ? ' checked' : ''}>`, 'Counts toward the monthly total', 'check counts')}
      </div>`).join('')}
      <button type="button" data-act="addBudgetRow">Add a category</button>
      <p class="sub">Total ${esc(L.money(total))} a month. Renaming a category here carries its purchases, stores and keywords along. A category that doesn't count shows in its own section under the main bar.</p>
      <button class="primary">Save</button>
    </form>`;
  }

  function monthStart(state) {
    const day = state.startDay || 1;
    const days = [];
    for (let i = 1; i <= 31; i++) days.push(opt(i, i === 1 ? '1st (calendar month)' : ordinal(i), i === day));
    return `<form data-form="monthStart" class="stack">
      <label class="field">Each budget month starts on the <select name="day">${days.join('')}</select></label>
      <p class="sub">For example, pick your card's statement day. With the 29th to 31st, shorter months start on their last day. Changing it works out every month again from the same purchases; nothing in the Sheet is rewritten.</p>
      <button class="primary">Save</button>
    </form>`;
  }

  function ordinal(n) {
    const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
    return n + s;
  }

  function storeKey(state) {
    const wait = loadingOr(state, state.storeKey, 'loadStoreKey');
    if (wait) return wait;
    const edit = state.storeEdit;
    const cats = state.data ? state.data.categories : [];
    return `<input class="search" data-act="searchStores" placeholder="Search stores" value="${esc(state.storeSearch || '')}">
      <section class="list">${state.storeKey.map((r) => {
        const hidden = state.storeSearch && r.store.toUpperCase().indexOf(state.storeSearch.toUpperCase()) < 0;
        const editing = edit && edit.store === r.store;
        return `<div class="store${hidden ? ' hidden' : ''}" data-store="${esc(r.store)}">
          <button class="row" data-act="editStore" data-store="${esc(r.store)}">
            <span class="name">${esc(r.store.replace(/^\^/, ''))}</span>
            <span class="sub">${esc(r.category || 'No usual category')}${r.ask ? ' &middot; asks each time' : ''}${r.allowed.length ? ` &middot; ${esc(r.allowed.join(', '))}` : ''}${r.allowedTypo ? ' &middot; <b class="over">standard options need a fix in the Sheet</b>' : ''}</span>
          </button>
          ${editing ? `<form data-form="allowed" data-store="${esc(r.store)}" class="inline">
            <p class="sub">Standard options (none ticked means every category)</p>
            ${cats.map((c) => tickLine(`<input type="checkbox" name="allowed" value="${esc(c)}"${r.allowed.indexOf(c) >= 0 ? ' checked' : ''}>`, esc(c))).join('')}
            <div class="buttons"><button type="button" class="danger" data-act="deleteStore" data-store="${esc(r.store)}">Remove store</button><button class="primary">Save</button></div>
          </form>` : ''}
        </div>`;
      }).join('')}</section>`;
  }

  function keywords(state) {
    const wait = loadingOr(state, state.keywords, 'loadKeywords');
    if (wait) return wait;
    const cats = state.data ? state.data.categories : [];
    return `<p class="sub">A keyword suggests a category for a store that isn't in the Store Key. It never sorts a purchase by itself.</p>
      <form data-form="keyword" class="inline">
        <label class="field">Word <input name="word" autocapitalize="characters"></label>
        <label class="field">Category <select name="category">${cats.map((c) => opt(c, c, false)).join('')}</select></label>
        <button class="primary">Add</button>
      </form>
      <section class="list">${state.keywords.map((k) => `<div class="row"><span class="name">${esc(k.word)}</span><span class="sub">${esc(k.category)}</span>
        <button data-act="deleteKeyword" data-word="${esc(k.word)}" aria-label="Remove ${esc(k.word)}">&#10005;</button></div>`).join('')}</section>`;
  }

  function ignoreList(state) {
    const wait = loadingOr(state, state.ignore, 'loadIgnore');
    if (wait) return wait;
    const actions = state.ignore.actions;
    return `<p class="sub">Card alert emails the script can't read as a purchase, and whose subject has this text, are skipped. A real purchase alert is never skipped.</p>
      <form data-form="ignore" class="inline">
        <label class="field">Subject has <input name="text"></label>
        <label class="field">Then <select name="whatToDo">${actions.map((a, i) => opt(a, a, i === 0)).join('')}</select></label>
        <button class="primary">Add</button>
      </form>
      <section class="list">${state.ignore.rows.map((r) => `<div class="row"><span class="name">${esc(r.text)}</span>
        <select data-act="ignoreAction" data-text="${esc(r.text)}" aria-label="What to do">${actions.map((a) => opt(a, a, a === r.action)).join('')}</select>
        <button data-act="deleteIgnore" data-text="${esc(r.text)}" aria-label="Remove rule">&#10005;</button></div>`).join('') || '<p class="empty">No rules yet.</p>'}</section>`;
  }

  function cardFile(state) {
    const f = state.cardFile;
    let preview = '';
    if (f && f.error) preview = `<p class="error">${esc(f.error)}</p>`;
    else if (f) {
      const s = f.skipped;
      preview = `<section class="card">
        <div class="name">${esc(plural(f.rows.length, 'purchase'))} from ${esc(f.from || '')} to ${esc(f.to || '')}</div>
        <div class="sub">Total ${esc(L.money(f.total))}. Left out: ${esc(s.payments)} card payments, ${esc(s.pending)} pending, ${esc(s.unreadable)} rows that couldn't be read.</div>
        <div class="sub">Purchases already added from email are skipped.</div>
        <button class="primary" data-act="importFile">Add them</button>
      </section>`;
    }
    return `<p class="sub">For purchases from before the email alerts started. Download the activity file (CSV) from your card's website, then pick it here.</p>
      <input type="file" accept=".csv,text/csv" data-act="cardFile">${preview}`;
  }

  /* ---------------- popups ---------------- */

  /**
   * The one frame every bottom popup uses. The close button stays at the top
   * right while the popup scrolls, and a swipe down closes it too (app.js wires
   * the swipe from data-close). Closing is the same as Cancel: nothing is saved.
   */
  /**
   * One shared way to draw a checkbox or a round choice with its words.
   * The box sits in its own column, centered against all the lines of its
   * words, and the words wrap in their own column, so the box never gets
   * pushed onto a line by itself.
   *   tickLine('<input type="checkbox" name="a">', 'Words that may wrap')
   */
  function tickLine(input, words, cls) {
    return `<label class="${cls || 'check'}">${input}<span class="words">${words}</span></label>`;
  }

  function sheet(o) {
    const tag = o.form ? 'form' : 'div';
    return `<div class="sheet" role="dialog" aria-label="${esc(o.label)}" data-close="${esc(o.close)}">
      <${tag} class="sheet-body"${o.form ? ` data-form="${esc(o.form)}"` : ''}>
        <header class="sheet-top"><div class="sheet-title"><b>${esc(o.title)}</b>${o.sub ? `<span>${esc(o.sub)}</span>` : ''}</div>
          <button type="button" class="x" data-act="${esc(o.close)}" aria-label="Close">&#10005;</button></header>
        ${o.body}
      </${tag}></div>`;
  }

  function dialog(state) {
    const d = state.dialog;
    const frame = (label, title, body, form) => sheet({ label, close: 'closeDialog', title, body, form });
    if (d.kind === 'removals') {
      return frame('Categories in use', 'Categories with purchases', `
        <p class="sub">Pick what happens to each one's purchases. Nothing is saved until you tap Continue.</p>
        ${d.error ? `<p class="error">${esc(d.error)}</p>` : ''}
        ${d.inUse.map((u, i) => {
          const keep = d.keep;
          const moveTo = d.answers[u.category] || {};
          return `<fieldset class="choices" data-index="${i}">
            <legend>${esc(u.category)} has ${esc(plural(u.purchases, 'purchase'))} (${esc(L.money(u.total))})</legend>
            ${tickLine(`<input type="radio" name="how${i}" value="move"${moveTo.how === 'move' ? ' checked' : ''}>`, `Move them to
              <select name="to${i}">${opt('', 'Pick one', !moveTo.to)}${keep.map((c) => opt(c, c, moveTo.to === c)).join('')}</select>`, 'radio')}
            ${tickLine(`<input type="radio" name="how${i}" value="unsort"${moveTo.how === 'unsort' ? ' checked' : ''}>`, 'Set them all to waiting for a category', 'radio')}
          </fieldset>`;
        }).join('')}
        <div class="buttons"><button type="button" data-act="closeDialog">Cancel</button><button class="primary">Continue</button></div>`, 'removals');
    }
    if (d.kind === 'moveConfirm') {
      return frame('Move purchases', 'Move these purchases?', `
        ${d.moves.map((m) => `<p>${esc(plural(m.purchases, 'purchase'))}, ${esc(L.money(m.total))} total, move from <b>${esc(m.from)}</b> to <b>${esc(m.to)}</b>.</p>`).join('')}
        ${d.moves.map((m, i) => (m.budget ? tickLine(`<input type="checkbox" name="addBudget${i}">`, `Also add ${esc(m.from)}'s ${esc(L.money(m.budget, { whole: true }))} budget to ${esc(m.to)}`) : '')).join('')}
        <div class="buttons"><button type="button" data-act="closeDialog">Cancel</button><button class="primary">Move them</button></div>`, 'moveConfirm');
    }
    if (d.kind === 'budgetsChanged') {
      const line = (c) => c.kind === 'added' ? `${esc(c.category)}: added, ${esc(c.now === null ? 'no budget' : L.money(c.now, { whole: true }))}`
        : c.kind === 'removed' ? `${esc(c.category)}: removed`
          : `${esc(c.category)}: ${esc(c.was === null ? 'no budget' : L.money(c.was, { whole: true }))} is now ${esc(c.now === null ? 'no budget' : L.money(c.now, { whole: true }))}`;
      return frame('Budgets changed', 'The budget list changed since you opened it', `
        <p class="sub">Someone changed it on the other phone or in the Sheet. Here's what's different now:</p>
        <ul class="changes">${d.changes.length ? d.changes.map((c) => `<li>${line(c)}</li>`).join('') : '<li>Only the order or names changed.</li>'}</ul>
        <p class="sub">Save mine anyway puts your whole list in place of theirs. Use the new list shows their changes so you can make yours again.</p>
        <div class="buttons wrap"><button data-act="budgetsTakeNew">Use the new list</button><button class="primary" data-act="budgetsSaveAnyway">Save mine anyway</button></div>`);
    }
    if (d.kind === 'sorted') {
      return frame('Purchases sorted', d.text, `
        <p class="sub">${d.list.length === 1 ? 'This purchase was' : 'These purchases were'} sorted${d.too ? ' too' : ''}. Tap one to see it.</p>
        <section class="list">${d.list.map((t) => `<button class="row" data-act="showPurchase" data-id="${esc(t.id)}" data-date="${esc(t.date)}">${esc(L.purchaseLine(t))} <span>&#8250;</span></button>`).join('')}</section>
        ${d.more ? `<p class="sub">And ${esc(plural(d.more, 'older one'))}.</p>` : ''}
        <div class="buttons"><button class="primary" data-act="closeDialog">OK</button></div>`);
    }
    if (d.kind === 'catchUp') {
      const name = L.monthLabel(d.month).split(' ')[0];
      return frame('Catch up', `${name} has ${d.count} purchases to sort`, `
        <p class="sub">That's more than your catch up limit. How do you want to handle it?</p>
        <button class="choice-btn" data-act="catchUp" data-mode="rough"><b>Rough sort</b><span>Groups them by what the store name tells me: Stores, Eating out, Gas, Misc / unknown.</span></button>
        <button class="choice-btn" data-act="catchUp" data-mode="store"><b>Show totals by store</b><span>Nothing gets sorted. You see what you spent at each store.</span></button>
        <button class="choice-btn plain" data-act="catchUp" data-mode="hand"><b>No, sort by hand</b></button>
        ${limitStepper(d.limit)}
        <p class="sub">You can also change this in Settings.</p>`);
    }
    if (d.kind === 'confirm') {
      return frame(d.title, d.title, `<p>${esc(d.text)}</p>
        <div class="buttons"><button data-act="closeDialog">Cancel</button><button class="${d.danger ? 'danger' : 'primary'}" data-act="confirmDialog">${esc(d.ok)}</button></div>`);
    }
    return '';
  }

  /** The one line notice at the bottom. A new one replaces the last. Close button on its left, and a swipe sideways or down clears it. */
  function toast(text) {
    return `<div class="toast" role="alert" data-close="closeToast"><button type="button" class="x" data-act="closeToast" aria-label="Close">&#10005;</button><span>${esc(text)}</span></div>`;
  }

  const api = { page, esc, ordinal, TABS, SETTINGS, STORE_LEVELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BudgetViews = api;
})(typeof self !== 'undefined' ? self : this);
