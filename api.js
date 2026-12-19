/*
 * Family Budget: the only file that talks to the script.
 * Every request is a POST with a plain text JSON body { ...details, pass or idToken, action },
 * so the browser sends it without an extra permission check first (no CORS preflight).
 * The script answers { ok: true, data } or { ok: false, error, code }.
 */
(function (root) {
  'use strict';

  // Requests that only read. A read that fails on the network is tried once more
  // (not one that ran past the 15 second wait, so the wait stays 15 seconds).
  const READS = ['ping', 'status', 'month', 'budgets', 'unsorted', 'storeKey', 'keywords', 'settings', 'review', 'ignoreList', 'budgetHistory'];
  // Requests that change something. These are never tried twice by themselves,
  // since a second try of reviewAdd or importRows could add a purchase twice.
  const WRITES = [
    'setCategory', 'savePurchase', 'setColors', 'assignStore', 'setAllowed', 'saveKeyword', 'deleteKeyword', 'deleteStore',
    'setMonthStart', 'saveBudgets', 'importRows', 'sync', 'reviewDone', 'reviewIgnore', 'reviewAdd',
    'saveIgnore', 'deleteIgnore', 'signOut',
    'setBudget', 'setStoreLevel', 'confirm', 'catchUp', 'undoCatchUp', 'setCatchUpLimit',
  ];

  const MESSAGES = {
    setup: 'This phone is not signed in yet.',
    offline: 'No connection. Showing the last saved copy.',
    timeout: 'The Sheet took more than 15 seconds to answer. Try again in a moment.',
    unreadable: 'The script sent back something the app could not read. Check the web address in Settings.',
    auth: 'This phone is signed out. Sign in again.',
  };

  class ApiError extends Error {
    constructor(kind, message) {
      super(message || MESSAGES[kind] || 'Something went wrong.');
      this.kind = kind; // setup, offline, timeout, unreadable, auth, signin, refused
    }
  }

  /**
   * url: the script's web app address. pass: what the script gave this phone
   * when it signed in with a name and password. idToken: Google's signed note,
   * when the budget uses Sign in with Google (only one of the two is ever set).
   * fetchFn and timeoutMs can be swapped in tests.
   */
  function createApi({ url, pass, idToken, fetchFn, timeoutMs = 15000 } = {}) {
    const proof = idToken ? { idToken } : { pass };
    const doFetch = fetchFn || (typeof fetch !== 'undefined' ? fetch.bind(root) : null);

    async function once(action, details, withPass = true) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          if (controller) controller.abort();
          reject(new ApiError('timeout'));
        }, timeoutMs);
      });
      let res;
      try {
        res = await Promise.race([
          doFetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(Object.assign({}, details, withPass ? proof : {}, { action })),
            redirect: 'follow',
            signal: controller ? controller.signal : undefined,
          }),
          timeout,
        ]);
      } catch (err) {
        throw err instanceof ApiError ? err : new ApiError('offline');
      } finally {
        clearTimeout(timer);
      }
      if (!res || !res.ok) throw new ApiError('offline');
      let answer;
      try {
        answer = await res.json();
      } catch (err) {
        throw new ApiError('unreadable');
      }
      if (!answer || typeof answer.ok !== 'boolean') throw new ApiError('unreadable');
      if (answer.ok) return answer.data;
      throw new ApiError(answer.code === 'auth' || answer.code === 'signin' ? answer.code : 'refused', answer.error);
    }

    /** Sends one request. Resolves with the answer's data, or rejects with an ApiError. */
    async function call(action, details = {}) {
      if (READS.indexOf(action) < 0 && WRITES.indexOf(action) < 0) throw new ApiError('refused', 'Unknown request: ' + action);
      if (!url || !(pass || idToken) || !doFetch) throw new ApiError('setup');
      const tries = READS.indexOf(action) >= 0 ? 2 : 1;
      for (let i = 1; ; i++) {
        try {
          return await once(action, details);
        } catch (err) {
          const network = err.kind === 'offline';
          if (!network || i >= tries) throw err;
        }
      }
    }

    /** Signs in with a name and password. Gives { pass, name }. Sent once, never tried again by itself. */
    async function signIn(name, password) {
      if (!url || !doFetch) throw new ApiError('setup', 'Paste the phone setup link first.');
      return once('signIn', { name, password }, false);
    }

    return { call, signIn };
  }

  const api = { createApi, ApiError, READS, WRITES, MESSAGES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BudgetApi = api;
})(typeof self !== 'undefined' ? self : this);
