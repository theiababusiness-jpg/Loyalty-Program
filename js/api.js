/* api.js — عميل HTTP رفيع: الجلسة (Token) + طلبات JSON + معالجة أخطاء موحدة. */
(function () {
  'use strict';
  var H = window.H;

  function tokenKey(portal) {
    var p = portal || H.activePortal || (H.parseRoute ? H.parseRoute().portal : null);
    return p ? ('hs_token_' + p) : 'hs_token';
  }

  H.getToken = function (portal) {
    var k = tokenKey(portal);
    return localStorage.getItem(k) || '';
  };

  H.setToken = function (token, portal) {
    var k = tokenKey(portal);
    H.token = token || '';
    if (H.token) localStorage.setItem(k, H.token);
    else localStorage.removeItem(k);
  };

  H.usePortalToken = function (portal) {
    H.activePortal = portal || null;
    H.token = portal ? H.getToken(portal) : '';
    return H.token;
  };

  H.api = async function (method, path, body) {
    var opts = { method: method, headers: { 'Content-Type': 'application/json' } };
    var token = H.token || H.getToken();
    if (token) opts.headers.Authorization = 'Bearer ' + token;
    if (body !== undefined && body !== null) opts.body = JSON.stringify(body);
    var res;
    try {
      res = await fetch(path, opts);
    } catch (e) {
      throw new Error('تعذر الاتصال بالخادم — تأكد أن خادم Python يعمل (python server.py)');
    }
    var data = {};
    try { data = await res.json(); } catch (e) { /* جسم فارغ */ }
    if (!res.ok) {
      var msg = (data && data.error) || ('خطأ ' + res.status);
      if (res.status === 401 && path.indexOf('/api/auth/') !== 0 && token) {
        var portal = H.activePortal || (H.parseRoute ? H.parseRoute().portal : null);
        H.setToken('', portal); H.me = null;
        if (H.showLogin) H.showLogin(portal);
      }
      var httpErr = new Error(msg);
      httpErr.code = (data && data.code) || null;
      httpErr.status = res.status;
      throw httpErr;
    }
    return data;
  };

  H.apiGet = function (p) { return H.api('GET', p); };
  H.apiPost = function (p, b) { return H.api('POST', p, b || {}); };
  H.apiPatch = function (p, b) { return H.api('PATCH', p, b || {}); };
  H.apiDelete = function (p) { return H.api('DELETE', p); };

  /* غلاف آمن لإجراءات الواجهة: يعرض خطأ الخادم كتنبيه بدل كسر الصفحة */
  H.guard = async function (fn, successMsg) {
    try {
      var r = await fn();
      if (successMsg) H.toast(successMsg, 'success');
      return r;
    } catch (e) {
      H.toast(e.message || 'حدث خطأ غير متوقع', 'error');
      return null;
    }
  };
})();
