/* app.js — هيكل التطبيق: جلسات منفصلة لكل بوابة، ثيم، توجيه الروابط والوجهات، إقلاع. */
(function () {
  'use strict';
  var H = window.H, $ = H.$, esc = H.esc;
  H.views = H.views || {};
  var renderSeq = 0;

  H.applyTheme = function (tenant) {
    var r = document.documentElement.style;
    if (!tenant || !tenant.theme) {
      r.setProperty('--brand', '#2563eb'); r.setProperty('--brand2', '#64748b');
      r.setProperty('--radius', '14px'); r.setProperty('--fs', '15px'); r.setProperty('--pad', '20px');
      document.body.classList.remove('flat', 'dark');
      return;
    }
    var th = tenant.theme;
    r.setProperty('--brand', th.brand || '#2563eb');
    r.setProperty('--brand2', th.brand2 || '#64748b');
    r.setProperty('--radius', (th.radius || 14) + 'px');
    r.setProperty('--fs', (th.font || 15) + 'px');
    r.setProperty('--pad', th.density === 'compact' ? '13px' : '20px');
    document.body.classList.toggle('flat', th.template === 'flat');
    document.body.classList.toggle('dark', th.template === 'dark' || th.bg === 'dark');
  };

  function portalOf() {
    if (!H.me) return null;
    return { engineer: 'engineer', manager: 'manager', customer: 'customer' }[H.me.kind] || null;
  }

  var SUBTITLES = {
    engineer: {
      overview: 'مؤشرات المنصة وأداء الأنشطة التجارية',
      tenants: 'اشتراكات الأنشطة وباقاتها وحالتها وبادئات عضوياتها',
      services: 'تفعيل أو إيقاف خدمات كل نشاط دون حذف بياناته',
      identity: 'هوية بصرية مستقلة لكل نشاط في بواباته وتطبيق عميله',
      staff: 'حسابات موظفي النشاط المحدد وصلاحياتهم وكلمات المرور',
      audit: 'سجل موثّق لكل إجراء يُتخذ على المنصة',
      connection: 'معمارية النظام والنسخ الاحتياطي للبيانات',
    },
    manager: {
      overview: 'أداء نشاطك التجاري ومؤشرات الولاء',
      customers: 'عملاء نشاطك: إضافة واستيراد وإصدار بطاقات العضوية',
      ops: 'مسح البطاقات وتنفيذ الاكتساب والدفع والاستبدال والتحقق من الرموز',
      rewards: 'كتالوج جوائز النشاط وطرق استبدالها ومخزونها وصلاحيتها',
      points: 'قواعد اكتساب النقاط وقيمتها وصلاحيتها ومكافأة الترحيب',
      stamps: 'بطاقات الأختام ومستويات العضوية ومضاعفات الاكتساب',
      campaigns: 'عروض نقاط إضافية ضمن نوافذ زمنية محددة',
      reports: 'تحليلات المبيعات والنقاط والاستبدالات والتزامات النشاط',
      notifs: 'إرسال إشعارات موجهة إلى شرائح العملاء',
      staffro: 'فريق نشاطك وصلاحيات كل موظف',
    },
    customer: {
      memberships: 'عضوياتك لدى الأنشطة التجارية — لكل نشاط رقم عضوية مستقل',
      wallet: 'رصيد نقاطك وأختامك ومستوى عضويتك',
      rewards: 'جوائز متاحة لك ورموز مكافآتك المستبدلة مع QR وباركود',
      card: 'بطاقتك الرقمية لعرضها على الموظف عند الشراء',
      notifs: 'إشعارات الأنشطة التي أنت عضو فيها',
      history: 'سجل عمليات نقاطك وأختامك',
      profile: 'بيانات حسابك وعضويتك',
    },
  };

  function currentQueryForUrl(portal) {
    if (portal === 'engineer' && H.ui.selectedTenantId) return { tenant: H.ui.selectedTenantId };
    if (portal === 'manager' && H.ui.view === 'ops' && H.ui.selCustomer) return { customer: H.ui.selCustomer };
    if (portal === 'manager' && H.ui.view === 'reports' && H.ui.reportRange && H.ui.reportRange !== '30') return { range: H.ui.reportRange };
    return null;
  }

  /* شاشات ظاهرة حسب خدمات النشاط المفعّلة — الخدمة الموقوفة تختفي من القوائم تماماً (ديناميكي) */
  function visibleNav(portal) {
    var all = (H.NAV && H.NAV[portal]) || [];
    var t = H.me && H.me.tenant;
    if (!t || portal === 'engineer') return all;
    var svc = t.services || {};
    return all.filter(function (n) {
      var v = n[0];
      if (portal === 'manager') {
        if (v === 'points' && !svc.points) return false;
        if (v === 'rewards' && !svc.rewards) return false;
        if (v === 'campaigns' && !svc.campaigns) return false;
        if (v === 'notifs' && !svc.notifications) return false;
        if (v === 'stamps' && !svc.stamps && !svc.tiers) return false;
      }
      if (portal === 'customer') {
        if (v === 'rewards' && !svc.rewards) return false;
        if (v === 'notifs' && !svc.notifications) return false;
      }
      return true;
    });
  }

  function shell(title) {
    var portal = portalOf();
    var t = H.me && H.me.tenant;
    var side = $('#side');
    var brandName = portal === 'engineer' ? 'منصة الولاء' : (t ? t.theme.brandName : 'منصة الولاء');
    var logo = portal === 'engineer' ? 'و' : (t ? t.theme.logo : 'و');
    var roleLine = portal === 'engineer' ? 'المهندس — الإدارة العامة'
      : portal === 'manager' ? (t ? t.name : '') + ' — إدارة النشاط'
      : (t ? t.name : '');
    side.className = t && t.theme.sidebar === 'dark' ? 'darkside' : '';
    var unreadBadge = '';
    if (portal === 'customer' && H._unreadCount > 0) {
      unreadBadge = '<span class="nav-count">' + H._unreadCount + '</span>';
    }
    var planBadge = portal === 'engineer' ? 'الإدارة العامة' : (t && t.limits ? t.limits.label : '');
    var meName = portal === 'customer' ? (H.me.customer ? H.me.customer.name : '') : (H.me.user ? H.me.user.name : '');
    var meInitial = meName.trim() ? meName.trim().charAt(0) : 'و';
    var meRole = portal === 'engineer' ? 'مهندس المنصة' : portal === 'manager' ? (H.me.user && H.me.user.role === 'manager' ? 'مدير النشاط' : 'موظف النشاط') : 'عضو';
    side.innerHTML =
      '<div class="brand"><span class="logo">' + esc(logo) + '</span>' + esc(brandName) + '</div>' +
      '<div class="role">' + esc(roleLine) + (planBadge ? ' <span class="badge flatb">' + esc(planBadge) + '</span>' : '') + '</div>' +
      '<nav class="side-nav">' + visibleNav(portal).map(function (n) {
        var extra = (portal === 'customer' && n[0] === 'notifs') ? unreadBadge : '';
        var href = H.portalUrl(portal, n[0]);
        return '<a href="' + href + '" data-route="' + href + '" class="' + (H.ui.view === n[0] ? 'active' : '') + '">' + esc(n[1]) + extra + '</a>';
      }).join('') + '</nav>' +
      '<div class="side-user"><span class="avatar">' + esc(meInitial) + '</span>' +
      '<span><div class="u-name">' + esc(meName) + '</div><div class="u-role">' + esc(meRole) + '</div></span></div>' +
      '<div class="row" style="margin-top:10px;gap:6px">' +
      '<button class="btn ghost small grow" data-action="logout">تسجيل الخروج</button></div>';

    var bn = $('#bottomnav');
    if (portal === 'customer') {
      bn.innerHTML = visibleNav('customer').map(function (n) {
        var extra = (n[0] === 'notifs' && H._unreadCount > 0) ? '<span class="nav-count">' + H._unreadCount + '</span>' : '';
        var href = H.portalUrl('customer', n[0]);
        return '<a href="' + href + '" data-route="' + href + '" class="' + (H.ui.view === n[0] ? 'active' : '') + '">' + esc(n[1]) + extra + '</a>';
      }).join('');
    } else {
      bn.innerHTML = '';
    }

    var extraTop = '';
    if (portal === 'engineer') {
      extraTop = '<label for="tenantSelect" class="muted" style="margin:0">النشاط المحدد</label>' +
        '<select id="tenantSelect" style="width:auto" data-change="select-tenant-top">' +
        (H._tenantsCache || []).map(function (x) {
          return '<option value="' + x.id + '"' + (x.id === H.ui.selectedTenantId ? ' selected' : '') + '>' + esc(x.name) + '</option>';
        }).join('') + '</select>';
    }
    var subtitle = SUBTITLES[portal] && SUBTITLES[portal][H.ui.view] ? SUBTITLES[portal][H.ui.view] : '';
    $('#topbar').innerHTML = '<div><h1>' + esc(title || '') + '</h1>' +
      (subtitle ? '<div class="muted page-sub">' + esc(subtitle) + '</div>' : '') + '</div>' +
      '<span class="grow"></span>' + extraTop;
  }

  async function refreshUnread() {
    H._unreadCount = 0;
    if (H.me && H.me.kind === 'customer') {
      try {
        var n = await H.apiGet('/api/customer/notifications');
        H._unreadCount = n.unread || 0;
      } catch (e) { /* شارة اختيارية */ }
    }
  }

  H.render = async function () {
    if (!H.me) return;
    var portal = portalOf();
    if (!portal) return;
    var seq = ++renderSeq;
    if (H.ui.view !== 'ops' && H.stopScan) H.stopScan();
    if (portal !== 'manager' || H.ui.view !== 'ops') H.ui.scanOpen = false;

    var visNav = visibleNav(portal);
    var titles = {};
    visNav.forEach(function (n) { titles[n[0]] = n[1]; });
    if (!titles[H.ui.view] && visNav.length) H.ui.view = visNav[0][0];

    if (H.syncUrl) H.syncUrl(H.portalUrl(portal, H.ui.view, currentQueryForUrl(portal)), true);
    if (H.progressStart) H.progressStart();

    await refreshUnread();
    if (seq !== renderSeq) return;
    shell(titles[H.ui.view]);
    var fn = H.views[portal];
    try {
      await fn();
    } catch (e) {
      var v = $('#view');
      if (v && seq === renderSeq) v.innerHTML = '<div class="card empty">' + esc(e.message || 'حدث خطأ') + '</div>';
      H.toast(e.message || 'حدث خطأ غير متوقع', 'error');
    } finally {
      if (seq === renderSeq && H.progressDone) H.progressDone();
    }
  };

  H.enterApp = function (opts) {
    opts = opts || {};
    if (!H.me) return;
    var portal = portalOf();
    H.activePortal = portal;
    $('#loginWrap').style.display = 'none';
    $('#app').style.display = 'grid';
    document.body.classList.toggle('customer', portal === 'customer');
    document.body.classList.remove('login-gray');

    var visPortal = visibleNav(portal);
    var validViews = visPortal.map(function (n) { return n[0]; });
    var targetView = (opts.view && validViews.indexOf(opts.view) !== -1) ? opts.view : (visPortal[0] || H.NAV[portal][0])[0];
    H.ui.view = targetView;
    if (opts.params) {
      if (portal === 'manager' && opts.params.get('customer')) H.ui.selCustomer = +opts.params.get('customer');
      if (portal === 'manager' && opts.params.get('range')) H.ui.reportRange = opts.params.get('range');
      if (portal === 'engineer' && opts.params.get('tenant')) H.ui.selectedTenantId = +opts.params.get('tenant');
    }

    if (H.syncUrl) H.syncUrl(H.portalUrl(portal, H.ui.view, currentQueryForUrl(portal)), true);

    if (portal === 'engineer') {
      H.applyTheme(null);
      H.apiGet('/api/tenants').then(function (d) {
        H._tenantsCache = d.items;
        if (!H.ui.selectedTenantId && d.items.length) H.ui.selectedTenantId = d.items[0].id;
        H.render();
      }).catch(function () { H.render(); });
    } else {
      H.applyTheme(H.me.tenant);
      H.render();
    }
  };

  H.goView = function (view, queryObj) {
    var portal = portalOf();
    if (!portal) return;
    H.ui.view = view;
    if (queryObj && queryObj.customer !== undefined) H.ui.selCustomer = queryObj.customer;
    if (H.navigate) H.navigate(H.portalUrl(portal, view, queryObj || currentQueryForUrl(portal)));
    else H.render();
  };

  H.onAction('go', function (d) { H.goView(d.view); });
  H.onAction('select-tenant-top', function (d, el) {
    H.ui.selectedTenantId = +el.value;
    H.render();
  });

  async function resolveRoute(route) {
    if (!route || !route.portal) {
      H.showLogin(null, { keepUrl: true });
      return;
    }
    var portal = route.portal;
    H.activePortal = portal;
    var token = H.usePortalToken(portal);

    if (route.isLogin) {
      H.showLogin(portal, { keepUrl: true });
      return;
    }

    if (H.me && H.me.kind === portal) {
      H.ui.view = route.view;
      if (portal === 'manager' && route.params.get('customer')) H.ui.selCustomer = +route.params.get('customer');
      if (portal === 'manager' && route.params.get('range')) H.ui.reportRange = route.params.get('range');
      if (portal === 'engineer' && route.params.get('tenant')) H.ui.selectedTenantId = +route.params.get('tenant');
      H.render();
      return;
    }

    if (!token) {
      // ترحيل رمز قديم (hs_token) إن وجد عند أول دخول
      var legacy = localStorage.getItem('hs_token');
      if (legacy) {
        H.setToken(legacy, portal);
        token = legacy;
        localStorage.removeItem('hs_token');
      }
    }

    if (token) {
      try {
        var me = await H.apiGet('/api/me');
        if (me && me.kind === portal) {
          H.me = me;
          H.enterApp({ view: route.view, params: route.params });
          return;
        }
      } catch (e) {
        H.setToken('', portal);
        H.me = null;
      }
    }

    H.ui.intendedView = route.view;
    H.showLogin(portal, { replaceUrl: true });
  }

  H.onRouteChange = function (route) {
    resolveRoute(route);
  };

  async function boot() {
    var route = H.parseRoute(window.location);
    await resolveRoute(route);
  }

  H.renderBarcodes && H.renderBarcodes(document);
  boot();
})();
