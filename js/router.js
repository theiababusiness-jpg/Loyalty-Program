/* router.js — فصل الروابط والوجهات (History API) مع دعم التحديث والعودة وروابط <a href>. */
(function () {
  'use strict';
  var H = (window.H = window.H || {});

  var PORTALS = ['engineer', 'manager', 'customer'];

  H.parseRoute = function (loc) {
    loc = loc || window.location;
    var path = (loc.pathname || '/').replace(/\/+$/, '') || '/';
    var segs = path.split('/').filter(Boolean);
    var params = new URLSearchParams(loc.search || '');
    if (!segs.length || segs[0] === 'login') {
      return { portal: null, view: null, isLogin: false, params: params, path: '/' };
    }
    var portal = segs[0].toLowerCase();
    /* أسماء مستعارة سرية للروابط الإدارية تُحمَّل من js/config.js على الخادم فقط
       (غير موجودة في الكود العام) — محلياً تبقى الأسماء القياسية للتجربة */
    var aliasMap = window.HS_ROUTE_ALIASES || {};
    if (aliasMap[portal]) portal = aliasMap[portal];
    else if (Object.keys(aliasMap).length && (portal === 'engineer' || portal === 'manager')) {
      /* على السيرفر العام الأسماء القياسية للإدارة معطّلة — الرابط السري فقط */
      return { portal: null, view: null, isLogin: false, params: params, path: '/' };
    }
    if (PORTALS.indexOf(portal) === -1) {
      return { portal: null, view: null, isLogin: false, params: params, path: '/' };
    }
    var sub = (segs[1] || '').toLowerCase();
    if (sub === 'login') {
      return { portal: portal, view: null, isLogin: true, params: params, path: '/' + portal + '/login' };
    }
    var nav = (H.NAV && H.NAV[portal]) || [];
    var validViews = nav.map(function (n) { return n[0]; });
    var view = validViews.indexOf(sub) !== -1 ? sub : (nav[0] ? nav[0][0] : 'overview');
    return {
      portal: portal,
      view: view,
      isLogin: false,
      params: params,
      path: '/' + portal + '/' + view,
    };
  };

  H.portalUrl = function (portal, view, queryObj) {
    if (!portal) return '/';
    var aliasMap = window.HS_ROUTE_ALIASES || {};
    var seg = portal;
    Object.keys(aliasMap).forEach(function (k) { if (aliasMap[k] === portal) seg = k; });
    var base = '/' + seg + (view ? '/' + view : '');
    if (queryObj) {
      var sp = new URLSearchParams();
      Object.keys(queryObj).forEach(function (k) {
        if (queryObj[k] !== null && queryObj[k] !== undefined && queryObj[k] !== '') {
          sp.set(k, String(queryObj[k]));
        }
      });
      var qs = sp.toString();
      if (qs) base += '?' + qs;
    }
    return base;
  };

  H.syncUrl = function (path, replace) {
    if (window.location.protocol === 'file:') return;
    var cur = window.location.pathname + window.location.search;
    if (cur === path) return;
    try {
      if (replace) history.replaceState({ path: path }, '', path);
      else history.pushState({ path: path }, '', path);
    } catch (e) { /* تجاهل */ }
  };

  H.navigate = function (path, opts) {
    opts = opts || {};
    var url = new URL(path, window.location.origin);
    var parsed = H.parseRoute(url);
    H.syncUrl(url.pathname + url.search, !!opts.replace);
    if (typeof H.onRouteChange === 'function') {
      H.onRouteChange(parsed);
    }
  };

  /* اعتراض روابط التنقل الداخلية <a href="/..."> مع إبقاء فتح التبويب الجديد متاحاً */
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest('a[data-route], a[href^="/"]');
    if (!a) return;
    if (a.hasAttribute('download') || a.getAttribute('target') === '_blank') return;
    var href = a.getAttribute('href');
    if (!href || href.indexOf('/api/') === 0) return;
    e.preventDefault();
    H.navigate(href);
  });

  window.addEventListener('popstate', function () {
    if (typeof H.onRouteChange === 'function') {
      H.onRouteChange(H.parseRoute(window.location));
    }
  });
})();
