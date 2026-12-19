/*
 * Family Budget: the app on the phone. Keeps what's on screen (state), puts
 * views.js's HTML on the page, and handles taps. Talks to the script only
 * through api.js, and does no math of its own (that's logic.js).
 *
 * Saved on the phone (localStorage):
 *   budget.config        the web app address, and once signed in, either the person's name and
 *                        the pass the script gave this phone (never the password), or with
 *                        Sign in with Google: the app's Google ID, the email, and Google's
 *                        signed note (good for about an hour, renewed quietly)
 *   budget.google        the one time codes for a Google sign in that is under way
 *   budget.startDay      the day each budget month starts, so the right month opens with no signal
 *   budget.month.<key>   the last answer for each month, shown when there's no signal
 */
(function (root) {
  'use strict';
  const L = root.BudgetLogic;
  const V = root.BudgetViews;
  const A = root.BudgetApi;
  const VERSION = '0.3.0';
  const CONFIG_KEY = 'budget.config';
  const START_KEY = 'budget.startDay';
  const MONTH_PREFIX = 'budget.month.';
  const GOOGLE_KEY = 'budget.google';
  // Ask Google for a fresh note when the one in hand has less than this left.
  const RENEW_BEFORE_MS = 5 * 60000;

  /** A form field's value by name. form.elements, not form.name, so a field called
   *  'action' or 'submit' can never hide the form's own properties. */
  function val(form, name) {
    const el = form.elements.namedItem(name);
    return el ? el.value : '';
  }

  function start(opts = {}) {
    const doc = opts.document || root.document;
    const storage = opts.storage || root.localStorage;
    const now = opts.now || (() => new Date());
    const fetchFn = opts.fetch || (root.fetch ? root.fetch.bind(root) : null);
    const signedIn = (c) => !!(c && c.url && (c.pass || c.idToken));
    const usesGoogle = (c) => !!(c && c.clientId);
    const loc = opts.location || root.location;
    const goTo = opts.navigate || ((u) => loc.assign(u));
    const later = opts.setTimeout || root.setTimeout;
    const notLater = opts.clearTimeout || root.clearTimeout;
    const slowAfterMs = opts.slowAfterMs === undefined ? 5000 : opts.slowAfterMs;
    const timeoutMs = opts.timeoutMs || 15000;
    const app = doc.getElementById('app');
    let pending = 0;
    let waiters = [];

    const read = (k, fallback) => {
      try { const v = storage.getItem(k); return v === null ? fallback : JSON.parse(v); } catch (e) { return fallback; }
    };
    const write = (k, v) => { try { storage.setItem(k, JSON.stringify(v)); } catch (e) { /* phone storage full; the app still works */ } };

    const today = L.todayIso(now());
    const startDay = read(START_KEY, 1);
    const state = {
      version: VERSION,
      config: read(CONFIG_KEY, null),
      tab: 'budgets',
      today,
      startDay,
      month: L.periodKey(today, startDay),
      data: null, loading: false, banner: null, toast: null, segment: null, busy: false, slow: false,
      filters: Object.assign({}, L.NO_FILTERS), unsorted: null,
      page: '', trail: [], editor: null, storeRule: null, reviewId: null, history: null, catchUpLimit: null,
      review: null, reviewCount: 0, reviewOpen: null, ignoreActions: null,
      settingsPage: '', formError: '',
      budgetDraft: null, storeKey: null, storeEdit: null, storeSearch: '', keywords: null, ignore: null, cardFile: null,
      picker: null, dialog: null, highlight: null, lastAdded: null,
    };

    let api = signedIn(state.config) ? makeApi(state.config) : null;
    function makeApi(config) {
      return A.createApi({ url: config.url, pass: config.clientId ? undefined : config.pass, idToken: config.clientId ? config.idToken : undefined, fetchFn, timeoutMs });
    }

    function render() {
      app.innerHTML = V.page(state);
      if (state.picker && state.picker.focusNote) {
        state.picker.focusNote = false;
        const note = app.querySelector('[data-field="note"]');
        if (note && note.focus) note.focus();
      }
      if (state.highlight && state.tab === 'purchases') {
        const row = app.querySelector('.tx.hl');
        if (row && row.scrollIntoView) row.scrollIntoView({ block: 'center' });
      }
    }

    /**
     * Runs one piece of work, keeps count so tests (and the busy spinner) know when it's done.
     * After 5 seconds the spinner adds "Still working" so a slow Sheet doesn't look frozen.
     */
    let slowTimer = null;
    async function work(fn, { spinner = true } = {}) {
      pending++;
      if (spinner) {
        state.busy = true;
        if (!slowTimer && later && slowAfterMs > 0) slowTimer = later(() => { slowTimer = null; if (state.busy) { state.slow = true; render(); } }, slowAfterMs);
        render();
      }
      try { await fn(); } catch (err) { showError(err); } finally {
        pending--;
        if (!pending) {
          state.busy = false; state.slow = false;
          if (slowTimer && notLater) { notLater(slowTimer); slowTimer = null; }
          render();
          const w = waiters; waiters = []; w.forEach((f) => f());
        } else render();
      }
    }
    const idle = () => (pending ? new Promise((r) => waiters.push(r)) : Promise.resolve());

    function showError(err) {
      const kind = err && err.kind;
      if (kind === 'auth') {
        signOutHere();
        state.formError = err.message;
      } else if (kind === 'offline' || kind === 'timeout') {
        state.toast = err.message === A.MESSAGES.offline ? 'No connection, so nothing was saved. Try again when you have signal.' : err.message;
      } else {
        state.toast = (err && err.message) || 'Something went wrong.';
      }
    }

    /* ---------------- loading ---------------- */

    function cachedMonth(key) { return read(MONTH_PREFIX + key, null); }

    async function loadMonth() {
      const key = state.month;
      const saved = cachedMonth(key);
      state.data = saved ? saved.data : null;
      state.loading = true;
      render();
      try {
        const data = await api.call('month', { month: key });
        if (state.month !== key) return; // moved on to another month meanwhile
        state.data = data;
        state.lastAdded = data.lastAdded || state.lastAdded;
        state.banner = null;
        write(MONTH_PREFIX + key, { data, savedAt: now().toISOString() });
        if (data.period && data.period.startDay !== state.startDay) {
          state.startDay = data.period.startDay;
          write(START_KEY, state.startDay);
        }
      } catch (err) {
        if (err.kind === 'offline' || err.kind === 'timeout') {
          const why = err.kind === 'timeout' ? 'The Sheet took more than 15 seconds to answer.' : 'No connection.';
          state.banner = saved
            ? { kind: 'offline', text: why + ' Showing the copy saved ' + L.dateLabel(L.todayIso(new Date(saved.savedAt)), state.today).toLowerCase() + '. Changes need signal.' }
            : { kind: 'offline', text: why + ' Nothing is saved on this phone for this month yet.' };
        } else throw err;
      } finally {
        state.loading = false;
      }
    }

    async function loadReview() {
      try {
        const r = await api.call('review');
        state.review = r.rows;
        state.reviewCount = r.rows.length;
      } catch (err) {
        if (err.kind !== 'offline' && err.kind !== 'timeout') throw err;
      }
    }

    async function loadEverything() {
      await loadMonth();
      await loadReview();
    }

    async function refreshAfterChange() {
      await loadMonth();
      if (state.unsorted) state.unsorted = await api.call('unsorted');
      if (state.reviewCount || state.review) await loadReview();
    }

    /* ---------------- taps ---------------- */

    const actions = {
      // Budgets or Purchases along the top. A main page starts fresh: no trail to go back along.
      tab(el) { showTab(el.dataset.tab); },
      month(el) {
        state.month = L.shiftMonth(state.month, Number(el.dataset.step));
        return work(loadMonth, { spinner: false });
      },
      refresh() { return work(loadEverything); }, // "Try again" after a failed load
      /**
       * The one doorway into Purchases with filters set. data-attention,
       * data-category, data-store and data-tag say which; data-keep="1" adds to
       * the filters already showing instead of starting over.
       */
      filter(el) {
        const ds = el.dataset;
        const next = ds.keep === '1' ? Object.assign({}, state.filters) : Object.assign({}, L.NO_FILTERS);
        ['attention', 'category', 'store', 'tag'].forEach((k) => { if (ds[k] !== undefined) next[k] = ds[k]; });
        if (ds.keep === '1' && state.tab === 'purchases' && !state.page) { state.filters = L.cleanFilters(next); return render(); }
        go(() => { state.tab = 'purchases'; state.filters = L.cleanFilters(next); });
      },
      dropFilter(el) {
        state.filters = Object.assign({}, state.filters, { [el.dataset.key]: '' });
        render();
      },
      // A pill on a purchase card opens Purchases with just that filter.
      tagFilter(el) {
        const next = Object.assign({}, L.NO_FILTERS);
        if (el.dataset.key !== 'month') next[el.dataset.key] = el.dataset.value || '';
        go(() => { state.picker = null; state.tab = 'purchases'; state.filters = next; });
      },
      // Needs attention on Budgets: the list, or the catch up popup when more wait than the limit.
      attention() {
        const d = state.data;
        const waiting = d && d.attention ? d.attention.needCategory : 0;
        const limit = (d && d.catchUpLimit) || 30;
        if (d && !d.history && waiting > limit) {
          state.dialog = { kind: 'catchUp', month: state.month, count: waiting, limit };
          return render();
        }
        go(() => { state.tab = 'purchases'; state.filters = Object.assign({}, L.NO_FILTERS, { attention: 'all' }); });
      },
      catchUp(el) {
        const mode = el.dataset.mode;
        const month = state.dialog && state.dialog.month || state.month;
        state.dialog = null;
        if (mode === 'hand') {
          return go(() => { state.tab = 'purchases'; state.filters = Object.assign({}, L.NO_FILTERS, { attention: 'cat' }); });
        }
        return work(async () => {
          const r = await api.call('catchUp', { month, mode });
          state.toast = mode === 'rough' ? 'Rough sorted ' + r.tagged + (r.tagged === 1 ? ' purchase.' : ' purchases.') : 'Showing totals by store.';
          state.tab = 'budgets';
          await loadMonth();
        });
      },
      undoCatchUp() {
        const name = L.monthLabel(state.month).split(' ')[0];
        confirm('Undo the shortcut for ' + name + '?', 'Its purchases go back to needing a category. Any you sorted by hand keep their category.', 'Undo it', false, () => work(async () => {
          await api.call('undoCatchUp', { month: state.month });
          state.toast = name + ' is back to sorting by hand.';
          await loadMonth();
        }));
      },
      catchUpLimit(el) {
        const now = state.dialog && state.dialog.kind === 'catchUp' ? state.dialog.limit : (state.catchUpLimit || (state.data && state.data.catchUpLimit) || 30);
        const limit = Math.max(5, Math.min(500, now + Number(el.dataset.step)));
        return work(async () => {
          const r = await api.call('setCatchUpLimit', { limit });
          state.catchUpLimit = r.catchUpLimit;
          if (state.data) state.data.catchUpLimit = r.catchUpLimit;
          if (state.dialog && state.dialog.kind === 'catchUp') state.dialog.limit = r.catchUpLimit;
        }, { spinner: false });
      },
      // Looks right: the purchase stays in its category and the green check goes.
      confirm(el) {
        const id = el.dataset.id;
        return work(async () => {
          await api.call('confirm', { ids: [id] });
          if (state.picker && state.picker.id === id) state.picker = null;
          state.toast = 'Confirmed.';
          await loadMonth();
        });
      },
      openSettings() { go(() => { state.page = 'settings'; state.settingsPage = ''; }); },
      openBudget(el) {
        const d = state.data;
        const b = d.budgets.concat(d.separate || []).find((x) => x.category === el.dataset.category);
        if (!b) return;
        const t = b.temp;
        go(() => {
          state.page = 'budget';
          state.editor = {
            category: b.category, amount: b.budget === null ? '' : String(b.budget), counts: b.counts !== false,
            temp: !!t, months: t ? t.of : 1, running: t ? { month: t.month, starts: t.starts } : null,
            back: t ? t.back : b.budget, startAmount: b.budget, error: '',
          };
        });
      },
      toggleTemp() {
        syncEditor();
        const e = state.editor;
        e.temp = !e.temp;
        if (e.temp && !e.running) e.months = 1;
        if (!e.temp && e.running) e.amount = e.back === null ? '' : String(e.back);
        render();
      },
      tempMonths(el) {
        syncEditor();
        const e = state.editor;
        const low = e.running ? e.running.month : 1;
        e.months = Math.max(low, Math.min(24, e.months + Number(el.dataset.step)));
        render();
      },
      openStore() {
        const p = state.picker;
        if (!p || !p.info || !p.info.known) return;
        const count = state.data.transactions.filter((t) => L.storeOf(t) === p.info.store).length;
        go(() => { state.page = 'store'; state.storeRule = { store: p.info.store, category: p.info.suggest || p.current || '', level: p.info.level || 'never', count }; });
      },
      storeLevel(el) {
        const r = state.storeRule;
        const level = el.value;
        return work(async () => {
          await api.call('setStoreLevel', { store: r.store, level });
          r.level = level;
          state.toast = r.store + ': ' + (level === 'often' ? 'I\u2019ll ask each time.' : level === 'sometimes' ? 'I\u2019ll sort it and mark it to confirm.' : 'I\u2019ll always sort it.');
          await loadMonth();
          const t = state.data && state.data.transactions.find((x) => state.picker && x.id === state.picker.id);
          if (t && state.picker) state.picker.info = t.picker;
          state.trail.forEach((snap) => { if (snap.picker && t) snap.picker.info = t.picker; });
        });
      },
      openReview(el) {
        const id = el.dataset.id;
        go(() => { state.page = 'review'; state.reviewId = id; });
      },
      loadReview() { return work(loadReview); },

      pick(el) {
        const t = state.data.transactions.find((x) => x.id === el.dataset.id);
        if (!t) return;
        state.trail.push(snapshot());
        const info = t.picker || { store: t.suggestion, known: false, ask: false, suggest: '', allowed: [] };
        const chosen = t.category || info.suggest || '';
        const lines = (t.split || []).map((x) => ({ amount: Math.abs(x.amount).toFixed(2), category: x.category }));
        state.picker = {
          mode: 'purchase', id: t.id, info, current: t.category, amount: t.amount,
          note: t.note || '', lines, splitOpen: lines.length > 0, excluded: !!t.excluded,
          was: { note: t.note || '', split: JSON.stringify(t.split || []), excluded: !!t.excluded },
          title: t.merchant, subtitle: L.money(t.amount) + ' · ' + L.dateLabel(t.date, state.today),
          when: L.dateLabel(t.date, state.today) + (t.time ? ' at ' + t.time : ''),
          categories: state.data.categories, chosen,
          showAll: !!(info.allowed.length && chosen && info.allowed.indexOf(chosen) < 0),
          choice: 'once', storeText: info.store, ticked: info.allowed.length ? info.allowed.slice() : (chosen ? [chosen] : []), error: '',
        };
        render();
      },
      choose(el) {
        syncPicker();
        const p = state.picker;
        p.chosen = el.dataset.category;
        if (p.chosen && p.ticked.indexOf(p.chosen) < 0 && p.choice === 'ask') p.ticked.push(p.chosen);
        render();
      },
      showAll() { syncPicker(); state.picker.showAll = !state.picker.showAll; render(); },
      openSplit() { syncPicker(); state.picker.splitOpen = true; render(); },
      openMore() { syncPicker(); state.picker.moreOpen = true; render(); },
      // Excluding opens the note box right away, so the reason is easy to add.
      excludePick() { syncPicker(); state.picker.excluded = true; state.picker.error = ''; state.picker.focusNote = true; render(); },
      unexcludePick() { syncPicker(); state.picker.excluded = false; render(); },
      segment(el) {
        const i = Number(el.dataset.index);
        state.segment = state.segment === i ? null : i;
        render();
      },
      closePicker() { if (state.picker && state.picker.mode === 'purchase') return back(); state.picker = null; render(); },
      closeToast() { render(); }, // the click handler has already cleared it
      savePick() {
        syncPicker();
        const p = state.picker;
        p.error = '';
        if (p.mode === 'purchase') return savePurchasePick(p);
        if (!p.chosen) { p.error = 'Pick a category first.'; return render(); }
        return work(async () => {
          const body = { store: p.choice === 'always' ? p.storeText : p.group.match, category: p.chosen, choice: p.choice };
          if (p.choice === 'ask') body.allowed = orderLike(p.ticked, p.categories);
          const r = await api.call('assignStore', body);
          state.toast = 'Sorted ' + r.updated + (r.updated === 1 ? ' purchase' : ' purchases') + ' as ' + p.chosen + '.';
          if (r.sorted && r.sorted.length) showSorted(state.toast, r.sorted, r.updated, false);
          afterPick();
          await refreshAfterChange();
        }).then(keepPickerError);
      },

      reviewForm(el) {
        const same = state.reviewOpen && state.reviewOpen.id === el.dataset.id && state.reviewOpen.form === el.dataset.form;
        state.reviewOpen = same ? null : { id: el.dataset.id, form: el.dataset.form };
        if (!state.ignoreActions) return work(async () => { state.ignoreActions = (await api.call('ignoreList')).actions; });
        render();
      },
      reviewDone(el) {
        return work(async () => {
          await api.call('reviewDone', { id: el.dataset.id });
          state.toast = 'Cleared. The email is still in Gmail.';
          await loadReview();
          if (state.page === 'review') back();
        });
      },

      settingsPage(el) {
        state.trail.push(snapshot());
        state.settingsPage = el.dataset.page;
        state.formError = '';
        state.banner = state.banner && state.banner.kind === 'offline' ? state.banner : null;
        const loaders = {
          budgetsEdit: loadBudgets,
          colors: loadColors,
          storeKey: async () => { state.storeKey = (await api.call('storeKey')).rows; },
          keywords: async () => { state.keywords = (await api.call('keywords')).rows; },
          ignore: async () => { state.ignore = await api.call('ignoreList'); },
          monthStart: async () => { state.startDay = (await api.call('settings')).monthStartDay; write(START_KEY, state.startDay); },
          history: async () => { state.history = null; render(); state.history = (await api.call('budgetHistory')).rows; },
          catchUp: async () => { state.catchUpLimit = (await api.call('settings')).catchUpLimit; },
        };
        if (loaders[state.settingsPage]) return work(loaders[state.settingsPage]);
        render();
      },
      loadBudgets() { return work(loadBudgets); },
      loadColors() { return work(loadColors); },
      openColor(el) { state.colorOpen = state.colorOpen === el.dataset.category ? null : el.dataset.category; render(); },
      pickFamily(el) { return saveColors({ family: el.dataset.family }, 'Colors changed to ' + L.PALETTES[el.dataset.family].name + '.'); },
      pickColor(el) {
        const colors = {};
        colors[el.dataset.category] = el.dataset.slot === '' ? '' : Number(el.dataset.slot);
        state.colorOpen = null;
        return saveColors({ colors }, 'Saved.');
      },
      loadStoreKey() { return work(async () => { state.storeKey = (await api.call('storeKey')).rows; }); },
      loadKeywords() { return work(async () => { state.keywords = (await api.call('keywords')).rows; }); },
      loadIgnore() { return work(async () => { state.ignore = await api.call('ignoreList'); }); },

      addBudgetRow() { syncBudgets(); state.budgetDraft.rows.push({ category: '', budget: null, counts: true }); render(); },
      removeBudgetRow(el) { syncBudgets(); state.budgetDraft.rows.splice(Number(el.dataset.row), 1); render(); },

      editStore(el) {
        state.storeEdit = state.storeEdit && state.storeEdit.store === el.dataset.store ? null : { store: el.dataset.store };
        render();
      },
      deleteStore(el) {
        const store = el.dataset.store;
        confirm('Remove ' + store.replace(/^\^/, '') + '?', 'Its purchases keep their categories. New purchases from it will wait for you.', 'Remove', true, () => work(async () => {
          await api.call('deleteStore', { store });
          state.storeEdit = null;
          state.storeKey = (await api.call('storeKey')).rows;
        }));
      },
      deleteKeyword(el) {
        return work(async () => {
          await api.call('deleteKeyword', { word: el.dataset.word });
          state.keywords = (await api.call('keywords')).rows;
        });
      },
      deleteIgnore(el) {
        const text = el.dataset.text;
        confirm('Remove this rule?', 'Emails like "' + text + '" will come to Review again.', 'Remove', true, () => work(async () => {
          await api.call('deleteIgnore', { text });
          state.ignore = await api.call('ignoreList');
        }));
      },
      importFile() {
        const rows = state.cardFile.rows;
        return work(async () => {
          const r = await api.call('importRows', { rows });
          state.toast = 'Added ' + r.added + '. Skipped ' + (r.skippedExisting + r.skippedEmail) + ' already in the Sheet.' + (r.categorized ? ' ' + r.categorized + ' sorted by the Store Key.' : '');
          state.cardFile = null;
          await loadMonth();
        });
      },
      sync() { return work(lookForNew); },
      back() { back(); },
      signOut() {
        const again = usesGoogle(state.config) ? 'it needs Sign in with Google again' : 'it needs the name and password again';
        confirm('Sign out of this phone?', 'The saved months are removed from this phone, and ' + again + '. Nothing in the Sheet changes.', 'Sign out', true, () => work(async () => {
          try { await api.call('signOut'); } catch (err) { /* signed out here anyway */ }
          signOutHere();
        }));
      },
      changeLink() { state.config = null; write(CONFIG_KEY, null); state.formError = ''; render(); },
      googleSignIn() { startGoogle(false); },
      showPurchase(el) {
        const id = el.dataset.id, date = el.dataset.date;
        state.dialog = null;
        state.trail = []; state.picker = null; state.page = '';
        state.tab = 'purchases';
        state.filters = Object.assign({}, L.NO_FILTERS);
        state.highlight = id;
        const key = date ? L.periodKey(date, state.startDay) : state.month;
        if (key !== state.month || !state.data) { state.month = key; return work(loadMonth, { spinner: false }); }
        render();
      },
      budgetsTakeNew() {
        const d = state.dialog;
        state.dialog = null;
        state.budgetDraft = draftFrom(d.version, d.rows);
        state.toast = 'Showing the new list. Make your change again if you still want it.';
        render();
      },
      budgetsSaveAnyway() {
        const d = state.dialog;
        state.dialog = null;
        state.budgetDraft.version = d.version;
        return saveBudgets(d.list, d.removals);
      },
      closeDialog() { state.dialog = null; render(); },
      confirmDialog() { const d = state.dialog; state.dialog = null; render(); return d.onOk(); },
    };

    /* ---------------- going in and coming back ---------------- */

    /**
     * The one back system. Every screen you tap into (a filtered Purchases
     * list, a purchase card, the budget editor, a store rule, Settings) saves
     * where you were first, and Back puts it back. Tapping Budgets or
     * Purchases at the top starts fresh.
     */
    function snapshot() {
      return {
        tab: state.tab, filters: Object.assign({}, state.filters), page: state.page, settingsPage: state.settingsPage,
        editor: state.editor, storeRule: state.storeRule, reviewId: state.reviewId, picker: state.picker,
      };
    }
    function go(change) {
      state.trail.push(snapshot());
      state.dialog = null;
      change();
      render();
    }
    function back(quiet) {
      const snap = state.trail.pop();
      if (!snap) {
        state.picker = null; state.page = ''; state.editor = null; state.storeRule = null;
      } else {
        Object.assign(state, snap);
      }
      if (!quiet) render();
    }
    function showTab(tab) {
      state.trail = [];
      state.picker = null; state.page = ''; state.editor = null; state.storeRule = null; state.reviewId = null;
      state.filters = Object.assign({}, L.NO_FILTERS);
      state.tab = tab === 'purchases' ? 'purchases' : 'budgets';
      render();
    }
    function syncEditor() {
      const e = state.editor;
      const form = app.querySelector('form[data-form="saveBudget"]');
      if (!e || !form) return;
      e.amount = form.querySelector('[name="amount"]').value.trim();
      e.counts = form.querySelector('[name="counts"]').checked;
    }

    function confirm(title, text, ok, danger, onOk) {
      state.dialog = { kind: 'confirm', title, text, ok, danger, onOk };
      render();
    }

    /** A popup listing each purchase a save sorted, each one a link to it. */
    function showSorted(text, list, count, too) {
      state.dialog = { kind: 'sorted', text, list, too, more: Math.max(0, count - list.length) };
    }

    function draftFrom(version, rows) {
      const copy = rows.map((b) => ({ category: b.category, budget: b.budget }));
      return { version, base: copy, rows: rows.map((b) => ({ category: b.category, budget: b.budget, from: b.category, counts: b.counts !== false, color: b.color || null })) };
    }

    function pickToast(p, also) {
      if (p.chosen === '') return 'Category cleared. It needs a category again.';
      let s = 'Saved as ' + p.chosen + '.';
      if (p.choice === 'always') s += ' ' + p.storeText + ' will always go there' + (also ? ', and ' + also + ' more waiting ' + (also === 1 ? 'purchase was' : 'purchases were') + ' sorted.' : '.');
      if (p.choice === 'ask') s += ' The app will ask each time for ' + p.storeText + '.';
      return s;
    }

    const orderLike = (picked, all) => all.filter((c) => picked.indexOf(c) >= 0);

    function syncPicker() {
      const p = state.picker;
      if (!p) return;
      const input = app.querySelector('[data-field="storeText"]');
      if (input) p.storeText = input.value.trim();
      const note = app.querySelector('[data-field="note"]');
      if (note) p.note = note.value;
      const rows = app.querySelectorAll('.split-line[data-line]');
      if (rows.length) {
        p.lines = Array.prototype.map.call(rows, (row) => ({
          amount: row.querySelector('[data-split="amount"]').value.trim(),
          category: row.querySelector('[data-split="category"]').value,
        }));
      }
    }

    /**
     * Saving the picker for one purchase: its category (with Always or Ask
     * when picked), then its note, split lines and excluded mark in one
     * savePurchase request. Only what changed is sent.
     */
    function savePurchasePick(p) {
      if (!p.excluded) {
        if (p.choice !== 'once' && !p.chosen) { p.error = 'Pick a category first.'; return render(); }
      }
      const st = p.splitOpen ? L.splitState(p.amount, p.lines) : null;
      if (st && st.error && !p.excluded) { p.error = st.error; return render(); }
      const edit = {};
      if (p.note.replace(/\s+/g, ' ').trim() !== p.was.note) edit.note = p.note;
      if (p.excluded !== p.was.excluded) edit.excluded = p.excluded;
      if (st && !p.excluded && JSON.stringify(st.parts) !== p.was.split) edit.split = st.parts;
      const category = !p.excluded && (p.chosen !== p.current || p.choice !== 'once');
      if (!category && !Object.keys(edit).length) { state.picker = null; return render(); }
      return work(async () => {
        if (category) {
          const body = { id: p.id, category: p.chosen, choice: p.choice };
          if (p.choice !== 'once') body.store = p.info.known && !p.info.ask ? p.info.store : p.storeText;
          if (p.choice === 'ask') body.allowed = orderLike(p.ticked, p.categories);
          const r = await api.call('setCategory', body);
          state.toast = pickToast(p, r.alsoUpdated);
          if (r.sorted && r.sorted.length) showSorted(state.toast, r.sorted, r.alsoUpdated, true);
        }
        if (Object.keys(edit).length) {
          await api.call('savePurchase', Object.assign({ id: p.id }, edit));
          if (edit.excluded === true) state.toast = 'Excluded. It stays in the Sheet and counts nowhere.';
          else if (edit.excluded === false) state.toast = 'Counted again.';
          else if (!category) state.toast = edit.split ? (edit.split.length ? 'Split saved.' : 'Split removed.') : 'Note saved.';
        }
        afterPick();
        await refreshAfterChange();
      }).then(keepPickerError);
    }

    function afterPick() {
      if (state.picker && state.picker.mode === 'purchase') back(true);
      state.picker = null;
      if (state.dialog && state.dialog.kind === 'sorted') state.toast = null; // the list says it
    }

    // If a save failed, show why inside the picker, which is still open.
    function keepPickerError() {
      if (state.picker && state.toast) { state.picker.error = state.toast; state.toast = null; render(); }
    }

    async function loadColors() {
      const [list, settings] = await Promise.all([api.call('budgets'), api.call('settings')]);
      state.budgetDraft = draftFrom(list.version, list.rows);
      state.colorFamily = settings.colorFamily || 'bright';
    }

    /** The one way colors are saved: the family, a category's slot, or both. */
    function saveColors(body, done) {
      return work(async () => {
        const r = await api.call('setColors', body);
        state.colorFamily = r.family;
        const version = state.budgetDraft ? state.budgetDraft.version : null;
        state.budgetDraft = draftFrom(version, r.rows);
        // The fingerprint changed with the colors, so the budget list is read again before its next save.
        await loadBudgets();
        state.toast = done;
        await loadMonth();
      });
    }

    async function loadBudgets() {
      const r = await api.call('budgets');
      state.budgetDraft = draftFrom(r.version, r.rows);
    }

    function syncBudgets() {
      const rows = app.querySelectorAll('.budget-row');
      if (!rows.length || !state.budgetDraft) return;
      rows.forEach((el) => {
        const r = state.budgetDraft.rows[Number(el.dataset.row)];
        r.category = el.querySelector('[name="category"]').value;
        r.budget = el.querySelector('[name="budget"]').value;
        const counts = el.querySelector('[name="counts"]');
        if (counts) r.counts = counts.checked;
      });
    }

    /** Drops this phone's pass (or Google note) and saved months, and keeps the address so signing in again is quick. */
    function signOutHere() {
      clearMonthCache();
      const c = state.config || {};
      if (c.url && usesGoogle(c)) state.config = { url: c.url, clientId: c.clientId, email: c.email || '' };
      else state.config = c.url ? { url: c.url, name: c.name || '' } : null;
      write(CONFIG_KEY, state.config);
      api = null; state.data = null; state.review = null; state.reviewCount = 0; state.unsorted = null;
      state.picker = null; state.dialog = null; state.page = ''; state.trail = []; state.editor = null; state.storeRule = null;
      state.tab = 'budgets'; state.settingsPage = ''; state.banner = null;
    }

    function clearMonthCache() {
      const keys = [];
      for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
      keys.filter((k) => k && k.indexOf(MONTH_PREFIX) === 0).forEach((k) => storage.removeItem(k));
    }

    /* ---------------- forms ---------------- */

    const forms = {
      // The budget editor's Save: one Budget History change from the month on screen.
      saveBudget(form) {
        syncEditor();
        const e = state.editor;
        e.error = '';
        const amount = L.parseMoney ? L.parseMoney(String(e.amount)) : Number(String(e.amount).replace(/[$,]/g, ''));
        if (amount === null || !isFinite(amount) || amount < 0) { e.error = 'Type a budget of 0 or more.'; return render(); }
        const body = { category: e.category, month: state.month, amount, counts: e.counts };
        if (e.temp) { body.months = e.months; if (e.running) body.starts = e.running.starts; }
        return work(async () => {
          await api.call('setBudget', body);
          state.toast = e.temp ? e.category + ' is ' + L.money(amount, { whole: true }) + ' for ' + e.months + (e.months === 1 ? ' month.' : ' months.') : e.category + ' is ' + L.money(amount, { whole: true }) + ' from ' + L.monthLabel(state.month) + ' on.';
          back();
          await loadMonth();
        }).then(() => { if (state.editor && state.page === 'budget' && state.toast && !/^.+ is /.test(state.toast)) { state.editor.error = state.toast; state.toast = null; render(); } });
      },
      signIn(form) {
        let url = state.config && state.config.url;
        if (!url) {
          // The phone setup link (or just the web app address) from the Budget menu.
          const text = val(form, 'url').trim();
          const link = text.indexOf('#') >= 0 ? L.readSetupHash(text.slice(text.indexOf('#'))) : null;
          if (text.indexOf('#') >= 0 && !link) { state.formError = 'That setup link is not complete. Copy the whole link again.'; return render(); }
          const checked = link ? { ok: true, url: link.url } : L.checkApiUrl(text);
          if (!checked.ok) { state.formError = text ? checked.error : 'Paste the phone setup link first.'; return render(); }
          url = checked.url;
          if (link && link.clientId) {
            // This budget uses Sign in with Google: keep the link, then show Google's button.
            state.config = { url, clientId: link.clientId };
            write(CONFIG_KEY, state.config);
            state.formError = '';
            return render();
          }
        }
        const name = val(form, 'name').trim(), password = val(form, 'password');
        if (!form.elements.namedItem('name')) {
          // Only the link was asked for: now ask for the name and password.
          state.config = { url, name: '' }; write(CONFIG_KEY, state.config); state.formError = ''; return render();
        }
        if (!name || !password) { state.formError = 'Type your name and password.'; state.config = { url, name }; return render(); }
        return signIn(url, name, password);
      },
      budgets() {
        syncBudgets();
        const list = [];
        for (const r of state.budgetDraft.rows) {
          const name = String(r.category || '').trim();
          if (!name) continue; // an empty row is left out
          const raw = String(r.budget === null || r.budget === undefined ? '' : r.budget).trim();
          const amount = raw === '' ? null : L.parseMoney(raw);
          if (raw !== '' && (amount === null || amount < 0)) { state.toast = 'Check the amount for ' + name + '.'; return render(); }
          const row = { category: name, budget: amount, counts: r.counts !== false };
          if (r.from) row.from = r.from;
          list.push(row);
        }
        return saveBudgets(list, undefined);
      },
      removals(form) {
        const d = state.dialog;
        const removals = {};
        for (let i = 0; i < d.inUse.length; i++) {
          const u = d.inUse[i];
          const how = form.querySelector(`[name="how${i}"]:checked`);
          const to = form.querySelector(`[name="to${i}"]`).value;
          const box = form.querySelector(`[name="budget${i}"]`);
          d.answers[u.category] = { how: how && how.value, to, moveBudget: !!(box && box.checked) };
          if (!how) { d.error = 'Pick what happens to the purchases in ' + u.category + '.'; return render(); }
          if (how.value === 'move' && !to) { d.error = 'Pick a category to move ' + u.category + ' into.'; return render(); }
          removals[u.category] = how.value === 'move' ? { to, moveBudget: false } : '';
        }
        // Moving purchases gets a second look: how many, how much, from where to where.
        const moves = d.inUse.filter((u) => removals[u.category]).map((u) => ({
          from: u.category, to: removals[u.category].to, purchases: u.purchases, total: u.total, budget: u.budget,
        }));
        if (moves.length) {
          state.dialog = { kind: 'moveConfirm', moves, list: d.list, removals, back: d };
          return render();
        }
        state.dialog = null;
        return saveBudgets(d.list, removals);
      },
      moveConfirm(form) {
        const d = state.dialog;
        d.moves.forEach((m, i) => {
          const box = form.querySelector(`[name="addBudget${i}"]`);
          d.removals[m.from] = { to: m.to, moveBudget: !!(box && box.checked) };
        });
        state.dialog = null;
        return saveBudgets(d.list, d.removals);
      },
      monthStart(form) {
        const day = Number(val(form, 'day'));
        return work(async () => {
          const r = await api.call('setMonthStart', { day });
          state.startDay = r.monthStartDay;
          write(START_KEY, state.startDay);
          clearMonthCache();
          state.month = L.periodKey(state.today, state.startDay);
          state.toast = 'Each month now starts on the ' + V.ordinal(state.startDay) + '.';
          await loadMonth();
        });
      },
      allowed(form) {
        const store = form.dataset.store;
        const allowed = Array.from(form.querySelectorAll('[name="allowed"]:checked')).map((b) => b.value);
        return work(async () => {
          await api.call('setAllowed', { store, allowed });
          state.storeEdit = null;
          state.storeKey = (await api.call('storeKey')).rows;
          state.toast = 'Saved.';
        });
      },
      keyword(form) {
        const word = val(form, 'word'), category = val(form, 'category');
        return work(async () => {
          await api.call('saveKeyword', { word, category });
          state.keywords = (await api.call('keywords')).rows;
          state.toast = 'Saved.';
        });
      },
      ignore(form) {
        const text = val(form, 'text'), whatToDo = val(form, 'whatToDo');
        return work(async () => {
          const r = await api.call('saveIgnore', { text, whatToDo });
          state.ignore = await api.call('ignoreList');
          state.toast = 'Saved.' + (r.handled ? ' ' + r.handled + ' waiting in Review handled too.' : '');
        });
      },
      reviewIgnore(form) {
        const id = form.dataset.id, text = val(form, 'text'), whatToDo = val(form, 'whatToDo');
        return work(async () => {
          const r = await api.call('reviewIgnore', { id, text, whatToDo });
          state.reviewOpen = null;
          state.toast = 'Rule saved. ' + r.handled + (r.handled === 1 ? ' email' : ' emails') + ' handled.';
          await loadReview();
          if (state.page === 'review') back();
        });
      },
      reviewAdd(form) {
        const amount = L.parseMoney(val(form, 'amount'));
        const body = { id: form.dataset.id, amount, store: val(form, 'store'), date: val(form, 'date'), category: val(form, 'category') };
        if (amount === null || amount <= 0) { state.toast = 'Type the amount, like 24.99.'; return render(); }
        return work(async () => {
          await api.call('reviewAdd', body);
          state.reviewOpen = null;
          state.toast = 'Added. The email moved to Budget/Missed alert in Gmail.';
          await loadReview();
          if (state.page === 'review') back();
          await loadMonth();
          await loadMonth();
        });
      },
    };

    function saveBudgets(list, removals) {
      return work(async () => {
        const body = { budgets: list, basedOn: state.budgetDraft.version };
        if (removals) body.removals = removals;
        const r = await api.call('saveBudgets', body);
        if (r.changed) {
          // Someone changed the list (the other phone, or the Sheet) since this phone opened it.
          state.dialog = {
            kind: 'budgetsChanged', version: r.version, rows: r.rows, list, removals,
            changes: L.budgetChanges(state.budgetDraft.base, r.rows),
          };
          return;
        }
        if (r.needsChoice) {
          state.dialog = { kind: 'removals', inUse: r.inUse, keep: list.map((b) => b.category), list, answers: {}, error: '' };
          return;
        }
        state.toast = 'Saved.' + r.removed.map((x) => ' ' + x.category + ' removed' + (x.moveTo ? ', ' + x.purchases + ' moved to ' + x.moveTo : x.purchases ? ', ' + x.purchases + ' now waiting' : '') + (x.budgetMoved ? ' with its budget' : '') + '.').join('');
        await loadBudgets();
        await loadMonth();
      });
    }

    function signIn(url, name, password) {
      const trial = A.createApi({ url, fetchFn, timeoutMs });
      state.config = { url, name };
      return work(async () => {
        let r;
        try {
          r = await trial.signIn(name, password);
        } catch (err) {
          state.formError = err.kind === 'offline' ? 'No connection. Try again when you have signal.' : err.message;
          return;
        }
        state.config = { url, name: r.name, pass: r.pass };
        api = makeApi(state.config);
        write(CONFIG_KEY, state.config);
        state.formError = '';
        state.banner = null;
        state.tab = 'budgets'; state.settingsPage = '';
        state.toast = 'Signed in as ' + r.name + '.';
        await loadEverything();
      });
    }

    /* ---------------- Sign in with Google ---------------- */

    /** This page's own address, which Google sends the phone back to. */
    const pageAddress = () => (loc ? loc.origin + loc.pathname : '');

    /** Sends the phone to Google's sign in page. quiet: renew without showing anything. */
    function startGoogle(quiet) {
      const c = state.config;
      if (!usesGoogle(c)) return;
      const codes = { state: L.randomCode(root.crypto), nonce: L.randomCode(root.crypto), quiet: !!quiet };
      write(GOOGLE_KEY, codes);
      goTo(L.googleSignInUrl({ clientId: c.clientId, redirectUri: pageAddress(), state: codes.state, nonce: codes.nonce, email: c.email, quiet }));
    }

    /** Google sent the phone back here. Keeps the note if it is the answer to this phone's own ask. */
    function finishGoogle(back) {
      const codes = read(GOOGLE_KEY, null);
      try { storage.removeItem(GOOGLE_KEY); } catch (e) { /* nothing saved */ }
      const c = state.config;
      if (!usesGoogle(c) || !codes || back.state !== codes.state) {
        state.formError = 'That sign in did not finish. Tap Sign in with Google to try again.';
        return false;
      }
      if (back.error) {
        if (codes.quiet) state.formError = 'Your Google sign in ran out. Tap Sign in with Google to keep going.';
        else state.formError = back.error === 'access_denied' ? 'Sign in was cancelled.' : 'Google could not sign you in just now. Try again.';
        // The old note is no good now: back to the sign in screen.
        signOutHere();
        return false;
      }
      const claims = L.decodeIdToken(back.idToken);
      if (!claims || claims.nonce !== codes.nonce || claims.aud !== c.clientId || !claims.email) {
        state.formError = 'That sign in did not finish. Tap Sign in with Google to try again.';
        return false;
      }
      const switched = c.email && String(c.email).toLowerCase() !== String(claims.email).toLowerCase();
      if (switched) clearMonthCache(); // another person's months never show
      state.config = { url: c.url, clientId: c.clientId, email: claims.email, idToken: back.idToken, expiresAt: Number(claims.exp) * 1000, receivedAt: now().getTime() };
      write(CONFIG_KEY, state.config);
      state.formError = '';
      if (!codes.quiet) state.toast = 'Signed in as ' + claims.email + '.';
      return true;
    }

    /** True when Google's note runs out soon, so the phone should ask for a fresh one. */
    function needsRenewal() {
      const c = state.config;
      if (!usesGoogle(c) || !c.idToken) return false;
      const t = now().getTime();
      // Never twice within 10 minutes, so a phone whose clock is off can't keep going back to Google.
      if (c.receivedAt && t - c.receivedAt < 10 * 60000) return false;
      return !c.expiresAt || c.expiresAt - t < RENEW_BEFORE_MS;
    }

    /** Renews Google's note quietly when the app opens or comes back on screen, but never in the middle of something. */
    function renewIfDue() {
      if (!needsRenewal() || pending || state.picker || state.dialog) return false;
      startGoogle(true);
      return true;
    }

    const foundText = (r) => (r.added ? 'Found ' + r.added + (r.added === 1 ? ' new purchase.' : ' new purchases.') : 'No new receipts.')
      + (r.needsReview ? ' ' + r.needsReview + ' need a look in Review.' : '');

    /**
     * Look for new receipts (the button in To sort, and pull down): asks the
     * script to read the inbox now, then reloads from the Sheet. The script's own
     * 15 minute check keeps the Sheet filled while the app is closed.
     */
    async function lookForNew() {
      let r;
      try {
        r = await api.call('sync');
      } catch (err) {
        if (err.kind !== 'timeout') throw err;
        // The inbox check keeps going in the script; show what the Sheet has so far.
        await loadEverything();
        state.toast = 'The inbox check is taking a while. Anything it finds shows when you pull down again in a minute.';
        return;
      }
      await loadEverything();
      state.toast = r.busy ? 'Already looking. Pull down again in a minute.' : foundText(r);
    }

    /**
     * Opening the app (and coming back to it after a minute or more away):
     * show the Sheet right away, then read the inbox quietly, and reload only
     * if that found something. No message when there's nothing new.
     */
    let lastOpenCheck = 0;
    function openCheck() {
      if (!api || pending || state.picker || state.dialog) return;
      lastOpenCheck = now().getTime();
      work(async () => {
        await loadEverything();
        let r;
        try { r = await api.call('sync'); } catch (err) { if (err.kind === 'auth') throw err; return; }
        if (r.added || r.needsReview) { await loadEverything(); state.toast = foundText(r); }
      }, { spinner: false });
    }
    function backOnScreen() {
      if (doc.hidden || renewIfDue()) return;
      if (now().getTime() - lastOpenCheck >= 60000) openCheck();
    }

    /* ---------------- wiring ---------------- */

    app.addEventListener('click', (e) => {
      const el = e.target.closest('button[data-act]');
      if (!el || !actions[el.dataset.act]) return;
      e.preventDefault();
      state.toast = null;
      actions[el.dataset.act](el);
    });

    app.addEventListener('change', (e) => {
      const el = e.target;
      // A split line changed: work out the lines again, which adds or removes the empty line at the end.
      if (el.dataset && el.dataset.split && state.picker) { syncPicker(); render(); return; }
      const act = el.dataset && el.dataset.act;
      if (!act) return;
      state.toast = null;
      if (act === 'storeLevel') { actions.storeLevel(el); }
      else if (act === 'choice') { syncPicker(); state.picker.choice = el.value; if (el.value === 'ask' && state.picker.chosen && state.picker.ticked.indexOf(state.picker.chosen) < 0) state.picker.ticked.push(state.picker.chosen); render(); }
      else if (act === 'alwaysBox') { state.picker.choice = el.checked ? 'always' : 'once'; }
      else if (act === 'tick') {
        const t = state.picker.ticked;
        const i = t.indexOf(el.value);
        if (el.checked && i < 0) t.push(el.value);
        if (!el.checked && i >= 0) t.splice(i, 1);
      } else if (act === 'ignoreAction') {
        const text = el.dataset.text, whatToDo = el.value;
        work(async () => { await api.call('saveIgnore', { text, whatToDo }); state.ignore = await api.call('ignoreList'); state.toast = 'Saved.'; });
      } else if (act === 'cardFile') {
        const file = el.files && el.files[0];
        if (!file) return;
        work(async () => { state.cardFile = L.readCardFile(await file.text()); });
      }
    });

    app.addEventListener('input', (e) => {
      const el = e.target;
      if (el.dataset && el.dataset.act === 'searchStores') {
        // Hide rows in place, so typing doesn't lose the keyboard.
        state.storeSearch = el.value;
        const q = el.value.trim().toUpperCase();
        app.querySelectorAll('.store').forEach((row) => {
          row.classList.toggle('hidden', !!q && row.dataset.store.toUpperCase().indexOf(q) < 0);
        });
      }
    });

    app.addEventListener('submit', (e) => {
      const form = e.target.closest('form[data-form]');
      if (!form || !forms[form.dataset.form]) return;
      e.preventDefault();
      state.toast = null;
      forms[form.dataset.form](form);
    });

    /* ---------------- pull down to refresh ---------------- */

    // Reads the Sheet again, like Refresh. Only from the very top of the
    // screen, and never inside a picker or popup. Needs a check on a real iPhone.
    const pullBox = doc.createElement('div');
    pullBox.className = 'pull';
    pullBox.setAttribute('aria-hidden', 'true');
    if (doc.body) doc.body.insertBefore(pullBox, doc.body.firstChild);
    let pullStart = null, pullNow = null;
    const atTop = () => ((doc.scrollingElement || doc.documentElement || {}).scrollTop || 0) <= 0;
    const showPull = (p) => {
      pullBox.textContent = p.shown ? p.label : '';
      pullBox.className = 'pull' + (p.shown ? ' shown' : '') + (p.ready ? ' ready' : '');
    };
    doc.addEventListener('touchstart', (e) => {
      const inSheet = e.target && e.target.closest && e.target.closest('.sheet, .toast');
      pullStart = api && !inSheet && atTop() && e.touches && e.touches.length === 1 ? e.touches[0].clientY : null;
      pullNow = pullStart;
    }, { passive: true });
    doc.addEventListener('touchmove', (e) => {
      if (pullStart === null || !e.touches) return;
      pullNow = e.touches[0].clientY;
      showPull(L.pullState(pullNow - pullStart));
    }, { passive: true });
    doc.addEventListener('touchend', () => {
      if (pullStart === null) return;
      const p = L.pullState(pullNow - pullStart);
      pullStart = pullNow = null;
      showPull({ shown: false });
      if (p.ready && !pending) work(lookForNew);
    });

    /*
     * Swipe to close, shared by every popup and the bottom notice. Each one says
     * which action closes it in data-close. A popup follows the finger down and
     * closes past 90px, but only when its list is scrolled to the top, so
     * scrolling a long list never closes it. The notice also goes sideways.
     */
    let swipe = null;
    doc.addEventListener('touchstart', (e) => {
      const box = e.target && e.target.closest && e.target.closest('[data-close]');
      if (!box || !e.touches || e.touches.length !== 1) { swipe = null; return; }
      const body = box.querySelector('.sheet-body');
      swipe = { box, moving: body || box, notice: !body, x: e.touches[0].clientX, y: e.touches[0].clientY,
        fromTop: !body || body.scrollTop <= 0, dx: 0, dy: 0 };
    }, { passive: true });
    doc.addEventListener('touchmove', (e) => {
      if (!swipe || !e.touches) return;
      swipe.dx = e.touches[0].clientX - swipe.x;
      swipe.dy = e.touches[0].clientY - swipe.y;
      const st = swipe.moving.style;
      if (swipe.notice && Math.abs(swipe.dx) > Math.abs(swipe.dy)) st.transform = 'translateX(' + swipe.dx + 'px)';
      else if (swipe.fromTop && swipe.dy > 0) st.transform = 'translateY(' + swipe.dy + 'px)';
    }, { passive: true });
    doc.addEventListener('touchend', () => {
      if (!swipe) return;
      const s = swipe; swipe = null;
      const gone = L.swipeCloses(s.dx, s.dy, { sideways: s.notice, fromTop: s.fromTop });
      if (gone && actions[s.box.dataset.close]) {
        state.toast = null;
        actions[s.box.dataset.close]();
      } else {
        s.moving.style.transform = '';
      }
    });
    /*
     * Swipe sideways between Budgets and Purchases, on those two pages only.
     * It needs a clear sideways move (70px, at least twice as far across as
     * down), so scrolling the list never changes pages. Nothing scrolls sideways.
     */
    let pageSwipe = null;
    doc.addEventListener('touchstart', (e) => {
      const onMain = !state.page && !state.picker && !state.dialog && api && e.touches && e.touches.length === 1;
      const inside = e.target && e.target.closest && e.target.closest('.tab-body, .top');
      pageSwipe = onMain && inside && !e.target.closest('[data-close], input, select, textarea') ? { x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, dy: 0 } : null;
    }, { passive: true });
    doc.addEventListener('touchmove', (e) => {
      if (!pageSwipe || !e.touches) return;
      pageSwipe.dx = e.touches[0].clientX - pageSwipe.x;
      pageSwipe.dy = e.touches[0].clientY - pageSwipe.y;
    }, { passive: true });
    doc.addEventListener('touchend', () => {
      const s = pageSwipe; pageSwipe = null;
      const to = s ? L.pageSwipe(state.tab, s.dx, s.dy) : null;
      if (to) showTab(to);
    });

    // The notice fades after 6 seconds; once it has, it stays gone instead of coming back on the next screen change.
    doc.addEventListener('animationend', (e) => {
      if (e.target && e.target.classList && e.target.classList.contains('toast')) state.toast = null;
    });

    /* ---------------- start ---------------- */

    // A phone setup link, or Google sending the phone back after sign in:
    // read it, then take it out of the address bar.
    const hash = loc ? loc.hash : '';
    const googleBack = L.readGoogleReturn(hash);
    const fromLink = googleBack ? null : L.readSetupHash(hash);
    if (loc && hash && (opts.history || root.history)) {
      (opts.history || root.history).replaceState(null, '', loc.pathname + loc.search);
    }
    if (fromLink) {
      const c = state.config || {};
      const same = c.url === fromLink.url && (c.clientId || '') === (fromLink.clientId || '');
      if (!same) {
        clearMonthCache();
        state.config = fromLink.clientId ? { url: fromLink.url, clientId: fromLink.clientId } : { url: fromLink.url, name: c.name || '' };
        write(CONFIG_KEY, state.config);
      }
    }
    if (googleBack) finishGoogle(googleBack);
    api = signedIn(state.config) ? makeApi(state.config) : null;

    render();
    // Google's note runs out after about an hour. Opening the app with an old one asks Google for a fresh one quietly.
    if (!(googleBack ? false : renewIfDue())) openCheck();

    // No timed checks: the app reads the inbox when it opens, when it comes back
    // on screen after a minute away, on pull down, and on the button in To sort.
    doc.addEventListener('visibilitychange', backOnScreen);

    return { state, idle, render, backOnScreen, needsRenewal };
  }

  function registerWorker() {
    if (root.navigator && 'serviceWorker' in root.navigator && root.location && root.location.protocol === 'https:') {
      const sw = root.navigator.serviceWorker;
      // A new version took over just after the app opened: load it now, once,
      // so the new screens show on this open, not the next one. Not on the very
      // first install, when there was no older version to replace.
      const hadOlder = !!sw.controller;
      let reloaded = false;
      sw.addEventListener('controllerchange', () => {
        if (!hadOlder || reloaded) return;
        reloaded = true;
        root.location.reload();
      });
      sw.register('sw.js').catch(() => { /* the app still works, just not with no signal */ });
    }
  }

  root.BudgetApp = { start, registerWorker, VERSION };
})(typeof self !== 'undefined' ? self : this);
