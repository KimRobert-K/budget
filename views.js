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

  const TABS = [
    ['budgets', 'Budgets'],
    ['purchases', 'Purchases'],
    ['sort', 'To sort'],
    ['settings', 'Settings'],
  ];

  /* ---------------- the frame around every screen ---------------- */

  function page(state) {
    const inside = !!(state.config && (state.config.pass || state.config.idToken));
    const body = inside ? screen(state) : signInScreen(state);
    return `
      ${state.banner ? `<div class="banner ${esc(state.banner.kind)}" role="status">${esc(state.banner.text)}</div>` : ''}
      <main id="screen">${body}</main>
      ${inside ? tabBar(state) : ''}
      ${state.picker ? picker(state) : ''}
      ${state.dialog ? dialog(state) : ''}
      ${state.toast ? `<div class="toast" role="alert">${esc(state.toast)}</div>` : ''}
      ${state.busy ? '<div class="busy" aria-label="Working"></div>' : ''}
      ${state.busy && state.slow ? '<div class="slow" role="status">Still working. The Sheet can take up to 15 seconds.</div>' : ''}`;
  }

  function tabBar(state) {
    const waiting = state.data ? state.data.uncategorized.count : 0;
    return `<nav class="tabs">${TABS.map(([id, label]) =>
      `<button data-act="tab" data-tab="${id}" class="${state.tab === id ? 'on' : ''}">${esc(label)}${id === 'sort' && waiting ? ` <span class="dot">${waiting}</span>` : ''}</button>`).join('')}</nav>`;
  }

  function screen(state) {
    switch (state.tab) {
      case 'purchases': return purchasesScreen(state);
      case 'sort': return sortScreen(state);
      case 'review': return reviewScreen(state);
      case 'settings': return settingsScreen(state);
      default: return budgetsScreen(state);
    }
  }

  function monthHeader(state) {
    const startDay = state.data ? state.data.period.startDay : state.startDay;
    return `<header class="month">
      <button data-act="month" data-step="-1" aria-label="Earlier month">&#8249;</button>
      <h1>${esc(L.periodLabel(state.month, startDay))}</h1>
      <button data-act="month" data-step="1" aria-label="Later month">&#8250;</button>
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
    const t = d.totals;
    const days = L.daysLeft(state.month, state.today, d.period.startDay);
    const overall = L.budgetLevel(t.spent, t.budget);
    const notice = state.reviewCount
      ? `<button class="notice" data-act="tab" data-tab="review">${esc(plural(state.reviewCount, 'card alert email'))} couldn't be read. Tap to look.</button>`
      : '';
    const lines = d.budgets.concat(d.other).map((b) => budgetLine(b)).join('');
    const unsorted = d.uncategorized.count
      ? `<button class="line unsorted" data-act="tab" data-tab="sort">
          <span class="name">Waiting for a category</span>
          <span class="amt">${esc(L.money(d.uncategorized.spent))}</span>
          <span class="sub">${esc(plural(d.uncategorized.count, 'purchase'))}, ${esc(d.uncategorized.share)}% of spending. Tap to sort.</span>
        </button>`
      : '';
    return `${monthHeader(state)}${notice}
      <section class="total">
        <div class="big">${esc(L.money(t.spent))} <small>of ${esc(L.money(t.budget, { whole: true }))}</small></div>
        ${bar(overall)}
        <div class="sub">${t.over > 0 ? `<b class="over">${esc(L.money(t.over))} over</b>` : `${esc(L.money(t.left))} left`}${days !== null ? ` &middot; ${esc(plural(days, 'day'))} left` : ''}${t.overCount ? ` &middot; ${esc(plural(t.overCount, 'category', 'categories'))} over` : ''}</div>
      </section>
      ${unsorted}
      <section class="lines">${lines}</section>
      ${d.lastSync ? `<p class="foot">Last email check: ${esc(timeLabel(d.lastSync))}. Pull down to check now.</p>` : ''}`;
  }

  function budgetLine(b) {
    const lvl = L.budgetLevel(b.spent, b.budget);
    let sub;
    if (b.budget === null) sub = 'No budget set';
    else if (b.over > 0) sub = `<b class="over">${esc(L.money(b.over))} over</b> of ${esc(L.money(b.budget, { whole: true }))}`;
    else sub = `${esc(L.money(b.left))} left of ${esc(L.money(b.budget, { whole: true }))}`;
    return `<button class="line" data-act="filter" data-category="${esc(b.category)}">
      <span class="name">${esc(b.category)}</span>
      <span class="amt">${esc(L.money(b.spent))}</span>
      ${bar(lvl)}
      <span class="sub">${sub} &middot; ${esc(b.share)}%</span>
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

  function purchasesScreen(state) {
    const d = state.data;
    if (!d) return monthHeader(state) + nothingYet(state);
    const f = state.filter || '';
    const cats = d.categories.concat(d.other.map((o) => o.category));
    const list = d.transactions.filter((t) => !f || (f === '__unsorted' ? !t.category : t.category === f));
    const groups = L.groupByDate(list, state.today);
    return `${monthHeader(state)}
      <label class="filter">Show <select data-act="filterSelect">
        ${opt('', 'Every category', !f)}${opt('__unsorted', 'Waiting for a category', f === '__unsorted')}
        ${cats.map((c) => opt(c, c, f === c)).join('')}
      </select></label>
      ${groups.length ? groups.map((g) => `<section class="day"><h2>${esc(g.label)} <span>${esc(L.money(g.total))}</span></h2>
        ${g.items.map((t) => purchaseRow(t, state.highlight)).join('')}</section>`).join('') : '<p class="empty">No purchases here.</p>'}`;
  }

  function purchaseRow(t, highlight) {
    return `<button class="tx${highlight === t.id ? ' hl' : ''}" data-act="pick" data-id="${esc(t.id)}">
      <span class="name">${esc(t.merchant)}</span>
      <span class="amt${t.amount < 0 ? ' refund' : ''}">${esc(L.money(t.amount))}</span>
      <span class="sub">${t.category ? esc(t.category) : '<b class="wait">Pick a category</b>'}${t.card ? ` &middot; card ${esc(t.card)}` : ''}</span>
    </button>`;
  }

  /* ---------------- To sort: one at a time, or by store ---------------- */

  // The ways to sort, as buttons along the top. Add a row here for a new one.
  const SORT_MODES = [
    ['one', 'One at a time'],
    ['stores', 'By store'],
  ];

  function sortScreen(state) {
    const mode = SORT_MODES.some((m) => m[0] === state.sortView) ? state.sortView : 'one';
    const modes = `<nav class="modes" role="tablist" aria-label="How to sort">${SORT_MODES.map(([id, label]) =>
      `<button role="tab" data-act="sortView" data-view="${id}" aria-selected="${mode === id}" class="${mode === id ? 'on' : ''}">${esc(label)}</button>`).join('')}</nav>`;
    return `<header class="plain"><h1>To sort</h1></header>${lookButton()}${modes}${mode === 'stores' ? storesView(state) : oneAtATime(state)}`;
  }

  function oneAtATime(state) {
    const d = state.data;
    if (!d) return nothingYet(state);
    const waiting = d.transactions.filter((t) => !t.category);
    if (!waiting.length) {
      return `<p class="empty">Nothing waiting in ${esc(L.periodLabel(state.month, d.period.startDay))}.</p>
        <p class="center"><button data-act="sortView" data-view="stores">See every month by store</button></p>`;
    }
    const t = waiting[0];
    return `<p class="count">${esc(plural(waiting.length, 'purchase'))} waiting in ${esc(L.periodLabel(state.month, d.period.startDay))}</p>
      <section class="card">
        <div class="name">${esc(t.merchant)}</div>
        <div class="big">${esc(L.money(t.amount))}</div>
        <div class="sub">${esc(L.dateLabel(t.date, state.today))}${t.card ? ` &middot; card ${esc(t.card)}` : ''}</div>
        ${t.picker && t.picker.suggest ? `<div class="suggest">Suggested: ${esc(t.picker.suggest)}</div>` : ''}
        <button class="primary" data-act="pick" data-id="${esc(t.id)}">Pick a category</button>
      </section>`;
  }

  function storesView(state) {
    const u = state.unsorted;
    if (!u) return state.loading ? '<p class="empty">Loading...</p>' : '<p class="center"><button data-act="loadUnsorted">Load stores</button></p>';
    if (!u.stores.length) return '<p class="empty">Every purchase has a category.</p>';
    return `<p class="count">Stores with purchases waiting, from every month</p>
      ${u.stores.map((g, i) => `<button class="tx" data-act="pickStore" data-index="${i}">
        <span class="name">${esc(g.match)}</span>
        <span class="amt">${esc(L.money(g.total))}</span>
        <span class="sub">${esc(plural(g.count, 'purchase'))}${g.picker && g.picker.ask ? ' &middot; asks each time' : ''}${g.picker && g.picker.suggest ? ` &middot; suggested ${esc(g.picker.suggest)}` : ''}</span>
      </button>`).join('')}`;
  }

  /* ---------------- the category picker ---------------- */

  function picker(state) {
    const p = state.picker;
    const info = p.info || { store: p.title, known: false, ask: false, suggest: '', allowed: [] };
    const standard = info.allowed && info.allowed.length && !p.showAll ? info.allowed : null;
    const cats = standard || p.categories;
    const pickOne = (c) => `<button class="cat${p.chosen === c ? ' on' : ''}" data-act="choose" data-category="${esc(c)}">${esc(c)}${info.suggest === c ? ' <small>suggested</small>' : ''}</button>`;
    const leaveUnsorted = p.mode === 'purchase' && p.current
      ? `<button class="cat${p.chosen === '' ? ' on' : ''}" data-act="choose" data-category="">Clear selection</button>` : '';
    const showAll = standard
      ? `<button class="showall" data-act="showAll">Show all &#9662;</button>`
      : (info.allowed && info.allowed.length ? `<button class="showall" data-act="showAll">Standard options only &#9652;</button>` : '');

    // A store already in the Store Key, and not asking each time, gets the
    // checkbox. A new store, or one that asks each time, gets the three choices.
    let choices;
    if (info.known && !info.ask && p.mode === 'purchase') {
      choices = `<label class="check"><input type="checkbox" data-act="alwaysBox"${p.choice === 'always' ? ' checked' : ''}>
        Always assign ${esc(info.store)} to ${esc(p.chosen || 'this category')}</label>`;
    } else {
      const radio = (v, label) => `<label class="radio"><input type="radio" name="choice" value="${v}" data-act="choice"${p.choice === v ? ' checked' : ''}> ${label}</label>`;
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
          ${p.categories.map((c) => `<label class="check"><input type="checkbox" data-act="tick" value="${esc(c)}"${p.ticked.indexOf(c) >= 0 ? ' checked' : ''}> ${esc(c)}</label>`).join('')}
        </fieldset>` : '';
    return `<div class="sheet" role="dialog" aria-label="Pick a category">
      <div class="sheet-body">
        <header><b>${esc(p.title)}</b><span>${esc(p.subtitle)}</span></header>
        <div class="cats">${cats.map(pickOne).join('')}${leaveUnsorted}</div>
        ${showAll}
        ${choices}${storeText}${ticks}
        ${p.error ? `<p class="error">${esc(p.error)}</p>` : ''}
        <div class="buttons"><button data-act="closePicker">Cancel</button><button class="primary" data-act="savePick">Save</button></div>
      </div>
    </div>`;
  }

  /* ---------------- Review ---------------- */

  function reviewScreen(state) {
    const rows = state.review;
    const top = '<header class="plain"><button data-act="tab" data-tab="budgets" class="back">&#8249; Budgets</button><h1>Emails to look at</h1></header>';
    if (!rows) return top + (state.loading ? '<p class="empty">Loading...</p>' : '<p class="center"><button data-act="loadReview">Load</button></p>');
    if (!rows.length) return top + '<p class="empty">Nothing waiting. Every card alert email was read.</p>';
    const cats = state.data ? state.data.categories : [];
    return top + rows.map((r) => {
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

  const SETTINGS = [
    ['budgetsEdit', 'Categories and monthly amounts'],
    ['monthStart', 'Day each month starts'],
    ['storeKey', 'Store Key'],
    ['keywords', 'Keywords'],
    ['ignore', 'Ignore List'],
    ['cardFile', 'Import a card activity file'],
    ['account', 'Signed in'],
  ];

  function settingsScreen(state) {
    const sub = state.settingsPage;
    if (!sub) {
      return `<header class="plain"><h1>Settings</h1></header>
        <section class="list">${SETTINGS.map(([id, label]) => `<button class="row" data-act="settingsPage" data-page="${id}">${esc(id === 'account' ? 'Signed in as ' + ((state.config && (state.config.clientId ? state.config.email : state.config.name)) || '') : label)} <span>&#8250;</span></button>`).join('')}</section>
        <p class="foot">Family Budget ${esc(state.version || '')}</p>`;
    }
    const top = (title) => `<header class="plain"><button data-act="settingsPage" data-page="" class="back">&#8249; Settings</button><h1>${esc(title)}</h1></header>`;
    const label = (SETTINGS.find((s) => s[0] === sub) || [sub, sub])[1];
    switch (sub) {
      case 'account': return top('Signed in') + accountScreen(state);
      case 'budgetsEdit': return top(label) + budgetsEdit(state);
      case 'monthStart': return top(label) + monthStart(state);
      case 'storeKey': return top(label) + storeKey(state);
      case 'keywords': return top(label) + keywords(state);
      case 'ignore': return top(label) + ignoreList(state);
      case 'cardFile': return top(label) + cardFile(state);
      default: return top(label);
    }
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

  function budgetsEdit(state) {
    const wait = loadingOr(state, state.budgetDraft, 'loadBudgets');
    if (wait) return wait;
    const rows = state.budgetDraft.rows;
    const total = rows.reduce((s, r) => s + (Number(r.budget) || 0), 0);
    return `<form data-form="budgets" class="stack">
      ${rows.map((r, i) => `<div class="budget-row" data-row="${i}">
        <input name="category" value="${esc(r.category)}" aria-label="Category name">
        <input name="budget" value="${r.budget === null || r.budget === undefined ? '' : esc(r.budget)}" inputmode="decimal" aria-label="Monthly amount" placeholder="No budget">
        <button type="button" data-act="removeBudgetRow" data-row="${i}" aria-label="Remove ${esc(r.category)}">&#10005;</button>
      </div>`).join('')}
      <button type="button" data-act="addBudgetRow">Add a category</button>
      <p class="sub">Total ${esc(L.money(total))} a month. Renaming a category here carries its purchases, stores and keywords along.</p>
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
            ${cats.map((c) => `<label class="check"><input type="checkbox" name="allowed" value="${esc(c)}"${r.allowed.indexOf(c) >= 0 ? ' checked' : ''}> ${esc(c)}</label>`).join('')}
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

  function dialog(state) {
    const d = state.dialog;
    if (d.kind === 'removals') {
      return `<div class="sheet" role="dialog" aria-label="Categories in use"><form class="sheet-body" data-form="removals">
        <header><b>Categories with purchases</b></header>
        <p class="sub">Pick what happens to each one's purchases. Nothing is saved until you tap Continue.</p>
        ${d.error ? `<p class="error">${esc(d.error)}</p>` : ''}
        ${d.inUse.map((u, i) => {
          const keep = d.keep;
          const moveTo = d.answers[u.category] || {};
          return `<fieldset class="choices" data-index="${i}">
            <legend>${esc(u.category)} has ${esc(plural(u.purchases, 'purchase'))} (${esc(L.money(u.total))})</legend>
            <label class="radio"><input type="radio" name="how${i}" value="move"${moveTo.how === 'move' ? ' checked' : ''}> Move them to
              <select name="to${i}">${opt('', 'Pick one', !moveTo.to)}${keep.map((c) => opt(c, c, moveTo.to === c)).join('')}</select></label>
            <label class="radio"><input type="radio" name="how${i}" value="unsort"${moveTo.how === 'unsort' ? ' checked' : ''}> Set them all to waiting for a category</label>
          </fieldset>`;
        }).join('')}
        <div class="buttons"><button type="button" data-act="closeDialog">Cancel</button><button class="primary">Continue</button></div>
      </form></div>`;
    }
    if (d.kind === 'moveConfirm') {
      return `<div class="sheet" role="dialog" aria-label="Move purchases"><form class="sheet-body" data-form="moveConfirm">
        <header><b>Move these purchases?</b></header>
        ${d.moves.map((m) => `<p>${esc(plural(m.purchases, 'purchase'))}, ${esc(L.money(m.total))} total, move from <b>${esc(m.from)}</b> to <b>${esc(m.to)}</b>.</p>`).join('')}
        ${d.moves.map((m, i) => (m.budget ? `<label class="check"><input type="checkbox" name="addBudget${i}"> Also add ${esc(m.from)}'s ${esc(L.money(m.budget, { whole: true }))} budget to ${esc(m.to)}</label>` : '')).join('')}
        <div class="buttons"><button type="button" data-act="closeDialog">Cancel</button><button class="primary">Move them</button></div>
      </form></div>`;
    }
    if (d.kind === 'budgetsChanged') {
      const line = (c) => c.kind === 'added' ? `${esc(c.category)}: added, ${esc(c.now === null ? 'no budget' : L.money(c.now, { whole: true }))}`
        : c.kind === 'removed' ? `${esc(c.category)}: removed`
          : `${esc(c.category)}: ${esc(c.was === null ? 'no budget' : L.money(c.was, { whole: true }))} is now ${esc(c.now === null ? 'no budget' : L.money(c.now, { whole: true }))}`;
      return `<div class="sheet" role="dialog" aria-label="Budgets changed"><div class="sheet-body">
        <header><b>The budget list changed since you opened it</b></header>
        <p class="sub">Someone changed it on the other phone or in the Sheet. Here's what's different now:</p>
        <ul class="changes">${d.changes.length ? d.changes.map((c) => `<li>${line(c)}</li>`).join('') : '<li>Only the order or names changed.</li>'}</ul>
        <p class="sub">Save mine anyway puts your whole list in place of theirs. Use the new list shows their changes so you can make yours again.</p>
        <div class="buttons wrap"><button data-act="budgetsTakeNew">Use the new list</button><button class="primary" data-act="budgetsSaveAnyway">Save mine anyway</button></div>
      </div></div>`;
    }
    if (d.kind === 'sorted') {
      return `<div class="sheet" role="dialog" aria-label="Purchases sorted"><div class="sheet-body">
        <header><b>${esc(d.text)}</b></header>
        <p class="sub">${d.list.length === 1 ? 'This purchase was' : 'These purchases were'} sorted${d.too ? ' too' : ''}. Tap one to see it.</p>
        <section class="list">${d.list.map((t) => `<button class="row" data-act="showPurchase" data-id="${esc(t.id)}" data-date="${esc(t.date)}">${esc(L.purchaseLine(t))} <span>&#8250;</span></button>`).join('')}</section>
        ${d.more ? `<p class="sub">And ${esc(plural(d.more, 'older one'))}.</p>` : ''}
        <div class="buttons"><button class="primary" data-act="closeDialog">OK</button></div>
      </div></div>`;
    }
    if (d.kind === 'confirm') {
      return `<div class="sheet" role="dialog" aria-label="${esc(d.title)}"><div class="sheet-body">
        <header><b>${esc(d.title)}</b></header><p>${esc(d.text)}</p>
        <div class="buttons"><button data-act="closeDialog">Cancel</button><button class="${d.danger ? 'danger' : 'primary'}" data-act="confirmDialog">${esc(d.ok)}</button></div>
      </div></div>`;
    }
    return '';
  }

  const api = { page, esc, ordinal, TABS, SETTINGS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BudgetViews = api;
})(typeof self !== 'undefined' ? self : this);
