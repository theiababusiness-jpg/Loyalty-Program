/* views/customer.js — تطبيق العميل: عضويات، محفظة ودفعات نقاط، جوائز بـQR وباركود، بطاقة قابلة للتنزيل، إشعارات Optimistic UI. */
(function () {
  'use strict';
  var H = window.H, $ = H.$, esc = H.esc;
  H.views = H.views || {};

  H.views.customer = async function () {
    var v = $('#view'), view = H.ui.view, t = H.me.tenant;
    var c = H.me.customer;

    if (view === 'memberships') {
      v.innerHTML = H.loading('wallet');
      var data = await H.apiGet('/api/customer/memberships');
      var items = data.items.map(function (m) {
        var current = m.customerId === c.id;
        return '<button class="card interactive" style="text-align:right;border-inline-start:5px solid ' + esc(m.brand || '#2563eb') + '" data-action="switch-membership" data-id="' + m.customerId + '" ' + (m.available ? '' : 'disabled') + '>' +
          '<div class="row row-between"><b>' + esc(m.tenantName) + '</b>' +
          (current ? '<span class="badge ok">الحالية</span>' : '') +
          (!m.available ? '<span class="badge bad">التطبيق موقوف</span>' : '') + '</div>' +
          '<div class="muted" style="margin-top:8px">رقم العضوية لدى هذا النشاط: <span class="code-chip">' + esc(m.membership) + '</span>' +
          (m.points !== undefined ? '<br>' + H.fmt(m.points) + ' نقطة — ' + H.fmt(m.stamps) + ' ختم' : '') + '</div></button>';
      }).join('<div style="height:10px"></div>');
      v.innerHTML = '<div class="grid" style="grid-template-columns:1fr">' + items + '</div>' +
        '<div class="row" style="margin-top:14px"><button class="btn ghost small" data-action="logout">تسجيل الخروج</button>' +
        '<a class="btn ghost small" href="/customer" data-route="/customer">الصفحة الرئيسية</a></div>';
      return;
    }

    if (view === 'wallet') {
      v.innerHTML = H.loading('wallet');
      var w = await H.apiGet('/api/customer/wallet');
      H.me.customer = w.customer; H.me.tenant = w.tenant;
      var cust = w.customer, tenantNow = w.tenant;
      var target = tenantNow.stamps.target || 8;
      var filledN = cust.stamps > 0 ? (cust.stamps % target || target) : 0;
      var cycles = Math.floor(cust.stamps / target);

      var campHtml = w.activeCampaign
        ? '<div class="card" style="border-inline-start:4px solid var(--ok)"><div class="row row-between"><b>حملة نشطة: ' + esc(w.activeCampaign.name) + '</b>' +
          '<span class="badge ok">+' + H.fmt(w.activeCampaign.bonusPercent) + '% نقاط</span></div>' +
          '<div class="muted" style="margin-top:4px">سارية حتى ' + esc(H.dateAr(w.activeCampaign.endsAt)) + '</div></div>'
        : '';

      var stampsHtml = '';
      if (tenantNow.services.stamps) {
        stampsHtml = '<div class="card"><h3 style="margin-top:0">بطاقة الأختام</h3>' +
          '<div class="stamps">' + Array.from({ length: target }, function (_, i) {
            return '<div class="stamp ' + (i < filledN ? 'filled' : '') + '">' + (i < filledN ? '✓' : (i + 1)) + '</div>';
          }).join('') + '</div>' +
          '<div class="progress" role="progressbar" aria-valuenow="' + Math.round((filledN / target) * 100) + '" aria-valuemin="0" aria-valuemax="100"><div style="width:' + Math.round((filledN / target) * 100) + '%"></div></div>' +
          '<span class="muted">' + H.fmt(cust.stamps) + ' ختم — هدف البطاقة ' + target + (cycles ? ' — لديك ' + cycles + ' بطاقة مكتملة بانتظار الاستبدال' : '') + '</span></div>';
      }

      var batchesHtml = (cust.batches && cust.batches.length && tenantNow.services.points)
        ? '<div class="card"><h3 style="margin-top:0">تفاصيل صلاحية النقاط (FIFO)</h3>' +
          cust.batches.map(function (b) {
            return '<div class="row row-between list-line"><b>' + H.fmt(b.remaining) + ' نقطة</b>' +
              '<span class="muted">' + (b.expiresAt ? ('تنتهي ' + H.dateAr(b.expiresAt)) : 'بدون انتهاء') + '</span></div>';
          }).join('') + '</div>'
        : '';

      var tierHtml = '<div class="card"><span class="muted">مستواك</span><div style="font-size:22px;font-weight:700;margin:4px 0">' +
        esc(cust.tier ? cust.tier.name : 'أساسي') + '</div>' +
        '<span class="muted">نقاط العمر ' + H.fmt(cust.lifetime) + ' — زيارات ' + H.fmt(cust.visits) + '</span>';
      if (cust.nextTier) {
        var span = Math.max(cust.nextTier.min - (cust.tier ? cust.tier.min : 0), 1);
        var pct = Math.min(100, Math.max(0, ((cust.lifetime - (cust.tier ? cust.tier.min : 0)) / span) * 100));
        tierHtml += '<div class="progress" style="margin-top:10px"><div style="width:' + Math.round(pct) + '%"></div></div>' +
          '<span class="muted">تبقى ' + H.fmt(cust.nextTier.min - cust.lifetime) + ' نقطة عمر للوصول إلى ' + esc(cust.nextTier.name) + ' (×' + esc(cust.nextTier.mult) + ')</span>';
      }
      tierHtml += '</div>';

      var expiryNote = tenantNow.services.points && cust.expiringSoon > 0
        ? '<div class="card" style="border-inline-start:4px solid var(--warn)"><b>تنبيه انتهاء قريب:</b> تنتهي ' + H.fmt(cust.expiringSoon) + ' نقطة خلال 30 يوماً' +
          (cust.nextExpiryAt ? ' (الأقرب: ' + esc(H.dateAr(cust.nextExpiryAt)) + ')' : '') + '</div>'
        : '';

      v.innerHTML = '<div class="grid" style="grid-template-columns:1fr">' +
        (tenantNow.services.points
          ? '<div class="card metric primary">' +
            '<div class="metric-head"><span class="label">محفظة النقاط — ' + esc(tenantNow.name) + '</span>' +
            '<a class="btn small" href="' + H.portalUrl('customer', 'card') + '" data-route="' + H.portalUrl('customer', 'card') + '">بطاقة QR والباركود</a></div>' +
            '<div class="value">' + H.fmt(cust.points) + ' <span class="muted" style="font-size:17px;font-weight:500">نقطة</span></div>' +
            '<div class="metric-foot"><span class="muted">تساوي ' + H.money(cust.points * tenantNow.points.value, tenantNow) + ' • قيمة النقطة ' + H.money(tenantNow.points.value, tenantNow) + '</span></div></div>'
          : '') +
        campHtml + expiryNote + stampsHtml + (tenantNow.services.tiers ? tierHtml : '') + batchesHtml + '</div>';
      return;
    }

    if (view === 'rewards') {
      v.innerHTML = H.loading('wallet');
      var rdata = await H.apiGet('/api/customer/rewards');
      var reds = await H.apiGet('/api/customer/redemptions');
      H._custRedemptions = reds.items;
      var rows = rdata.items.filter(function (r) { return r.serviceOn; }).map(function (r) {
        var serviceOff = !r.serviceOn;
        var out = r.stock !== null && r.stock <= 0;
        var missingTxt = r.afford ? 'متاحة الآن' : 'ينقصك ' + H.fmt(r.missing) + (r.mode === 'points' ? ' نقطة' : ' ختم');
        return '<div class="row row-between list-line"><div>' + H.rewardLabel(r) +
          (r.description ? '<div class="muted" style="margin-top:2px">' + esc(r.description) + '</div>' : '') +
          '<div class="muted">' + (serviceOff ? 'موقوفة من الإدارة' : out ? 'نفدت الكمية' : missingTxt) +
          (r.validity ? ' — الرمز صالح ' + r.validity + ' يوم بعد الاستبدال' : '') +
          (r.stock !== null ? ' — المتبقي: ' + r.stock : '') + '</div></div>' +
          '<button class="btn small" data-action="cust-redeem" data-id="' + r.id + '" ' + (r.afford && !serviceOff && !out ? '' : 'disabled') + '>استبدال</button></div>';
      }).join('');
      var myCodes = reds.items.map(function (r) {
        return '<div class="row row-between list-line"><div><b>' + esc(r.rewardName) + '</b><div class="muted code-chip">' + esc(r.code) + '</div></div>' +
          '<span class="row">' +
          '<button class="btn small" data-action="cust-show-voucher" data-code="' + esc(r.code) + '">QR / باركود</button>' +
          '<button class="btn ghost small" data-action="copy-code" data-code="' + esc(r.code) + '">نسخ</button>' +
          H.redemptionBadge(r.status, r.expiresAt) + '</span></div>';
      }).join('');
      v.innerHTML = '<div class="card"><h3 style="margin-top:0">الجوائز المتاحة</h3>' +
        (rows ? rows : H.empty('لا جوائز متاحة')) +
        '</div><div class="card mt"><h3 style="margin-top:0">مكافآتي وقسائم QR</h3>' +
        (myCodes || H.empty('لم تستبدل بعد — اعرض رمز QR أو الباركود على الموظف في المحل لتفعيله')) + '</div>';
      return;
    }

    if (view === 'card') {
      v.innerHTML = H.loading('card');
      var card = await H.apiGet('/api/customer/card');
      v.innerHTML = '<div class="card center">' +
        '<div class="brand" style="justify-content:center"><span class="logo">' + esc(card.tenant.theme.logo) + '</span>' + esc(card.tenant.theme.brandName) + '</div>' +
        '<div style="height:14px"></div><span class="qrbox">' + H.qrSvg(card.membership) + '</span>' +
        '<div style="height:14px"></div>' + H.barcodeSvg(card.membership, 'custBarcode') +
        '<div class="code-chip" style="font-size:23px;margin-top:10px" dir="ltr">' + esc(card.membership) + '</div>' +
        '<div class="muted" style="margin-top:4px">' + esc(card.name) + ' — اعرض QR أو الباركود على الموظف في المحل' + H.info('البطاقة الرقمية هي الأساس وتُمسح بالكاميرا أو قارئ QR/Code128؛ الفيزيائية (إن وُجدت) تحمل نفس الرمز') + '</div>' +
        '<div class="row" style="justify-content:center;margin-top:14px">' +
        '<button class="btn small" data-action="print-my-card">طباعة البطاقة</button>' +
        '<button class="btn ghost small" data-action="download-card-png" data-code="' + esc(card.membership) + '" data-title="' + esc(card.tenant.name) + '" data-sub="' + esc(card.name) + '">تنزيل PNG</button>' +
        '<button class="btn ghost small" data-action="copy-code" data-code="' + esc(card.membership) + '">نسخ الرقم</button></div></div>';
      H.renderBarcodes(v);
      return;
    }

    if (view === 'notifs') {
      v.innerHTML = H.loading('table');
      var ndata = await H.apiGet('/api/customer/notifications');
      var items = ndata.items.map(function (n) {
        return '<div class="list-line notif-row ' + (n.read ? '' : 'is-unread') + '" data-action="notif-read-one" data-id="' + n.id + '" data-read="' + (n.read ? '1' : '0') + '">' +
          '<span class="' + (n.read ? '' : 'unread-dot') + '" data-notif-dot="' + n.id + '"></span><b>' + esc(n.title) + '</b>' +
          '<div class="muted">' + esc(n.body) + ' — ' + H.dateTimeAr(n.at) + '</div></div>';
      }).join('');
      v.innerHTML = '<div class="card">' +
        '<div class="row row-between mb"><h3 style="margin:0">إشعاراتي</h3>' +
        (ndata.unread ? '<button class="btn ghost small" data-action="notif-read-all">تعليم الكل كمقروء</button>' : '') + '</div>' +
        (items || H.empty('لا إشعارات')) + '</div>';
      return;
    }

    if (view === 'history') {
      v.innerHTML = H.loading('table');
      var filt = H.ui.historyFilter || 'all';
      var chips = [['all', 'الكل'], ['earn', 'اكتساب'], ['redeem', 'استبدال/دفع'], ['adjust', 'تعديل'], ['expire', 'انتهاء']]
        .map(function (ch) {
          return '<button class="chip' + (filt === ch[0] ? ' on' : '') + '" data-action="hist-filter" data-filter="' + ch[0] + '">' + ch[1] + '</button>';
        }).join('');
      var hdata = await H.apiGet('/api/customer/history?filter=' + encodeURIComponent(filt));
      v.innerHTML = '<div class="chips mb">' + chips + '</div><div class="card">' + H.txTable(hdata.items, { [t.id]: t }) + '</div>';
      return;
    }

    if (view === 'profile') {
      v.innerHTML = '<div class="card"><h3 style="margin-top:0">حسابي</h3>' +
        '<p class="muted">العضوية: <span class="code-chip">' + esc(c.membership) + '</span><br>الجوال: <span dir="ltr">' + esc(c.phone) + '</span> (هو هوية دخولك مع كلمة المرور)<br>عضو منذ: ' + esc(H.dateAr(c.createdAt)) + '</p>' +
        '<form id="profileForm"><div class="fields"><div><label>الاسم</label><input name="name" value="' + esc(c.name) + '" required></div></div>' +
        '<button class="btn small" type="submit">حفظ الاسم</button></form>' +
        '<div class="divider"></div><h3>كلمة المرور</h3>' +
        '<form id="changePassForm"><div class="fields">' +
        '<div><label>كلمة المرور الحالية</label><input name="currentPassword" type="password" autocomplete="current-password"></div>' +
        '<div><label>كلمة المرور الجديدة (8 أحرف على الأقل)</label><input name="newPassword" type="password" required autocomplete="new-password"></div>' +
        '<div><label>تأكيد الجديدة</label><input name="confirmPassword" type="password" required autocomplete="new-password"></div></div>' +
        '<button class="btn small" type="submit">تغيير كلمة المرور</button>' +
        '<p class="small-note" style="margin-top:8px">إن لم تكن قد عيّنت كلمة مرور بعد اترك الحالية فارغة.</p></form>' +
        '<div class="divider"></div><div class="row">' +
        '<button class="btn ghost small" data-action="logout">تسجيل الخروج</button>' +
        '<a class="btn ghost small" href="/customer" data-route="/customer">الصفحة الرئيسية</a></div></div>';
      $('#profileForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        var r = await H.guard(function () { return H.apiPatch('/api/customer/profile', { name: e.target.name.value }); }, 'حُدّث اسمك');
        if (r) { H.me.customer = r.customer; H.render(); }
      });
      $('#changePassForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        var f = e.target;
        if (f.newPassword.value !== f.confirmPassword.value) { H.toast('كلمتا المرور غير متطابقتين', 'error'); return; }
        var r = await H.guard(function () {
          return H.apiPost('/api/customer/change-password', { currentPassword: f.currentPassword.value, newPassword: f.newPassword.value });
        }, 'غُيّرت كلمة المرور بنجاح');
        if (r) f.reset();
      });
      return;
    }
  };

  H.onAction('print-my-card', function () {
    var c = H.me.customer, t = H.me.tenant;
    if (!c || !t) return;
    H.printMembershipCard({
      name: c.name, membership: c.membership,
      tenantName: t.name, logo: t.theme.logo, brand: t.theme.brand,
    });
  });
  H.onAction('cust-show-voucher', function (d) {
    var r = (H._custRedemptions || []).find(function (x) { return x.code === d.code; });
    if (r) H.showRewardVoucher(r, H.me.tenant);
  });
  H.onAction('switch-membership', async function (d) {
    var me = await H.guard(function () { return H.apiPost('/api/customer/switch', { customerId: +d.id }); }, 'بدّلت العضوية');
    if (me) { H.me = me; H.applyTheme(me.tenant); H.ui.historyFilter = 'all'; H.goView('wallet'); }
  });
  H.onAction('cust-redeem', async function (d) {
    var r = await H.guard(function () { return H.apiPost('/api/customer/rewards/redeem', { rewardId: +d.id }); });
    if (r) {
      H.toast('رمزك: ' + r.redemption.code + (r.redemption.expiresAt ? ' — صالح حتى ' + H.dateAr(r.redemption.expiresAt) : ''), 'success');
      H.showRewardVoucher(r.redemption, H.me.tenant);
      H.render();
    }
  });
  H.onAction('copy-code', function (d) { H.copyText(d.code); });
  H.onAction('hist-filter', function (d) { H.ui.historyFilter = d.filter; H.render(); });

  /* Optimistic UI للإشعارات (المهارة 3) */
  function updateUnreadBadges(delta) {
    H._unreadCount = Math.max(0, (H._unreadCount || 0) + delta);
    H.$$('.bottomnav .nav-count, .side-nav .nav-count').forEach(function (b) {
      if (H._unreadCount <= 0) b.remove();
      else b.textContent = H._unreadCount;
    });
  }

  H.onAction('notif-read-one', async function (d, el) {
    if (d.read === '1') return;
    var dot = H.$('[data-notif-dot="' + d.id + '"]');
    el.dataset.read = '1';
    el.classList.remove('is-unread');
    if (dot) dot.classList.remove('unread-dot');
    updateUnreadBadges(-1);
    try {
      await H.apiPost('/api/customer/notifications/' + d.id + '/read', {});
    } catch (err) {
      el.dataset.read = '0';
      el.classList.add('is-unread');
      if (dot) dot.classList.add('unread-dot');
      updateUnreadBadges(1);
      H.toast('حدث خطأ، حاول مجدداً', 'error');
    }
  });

  H.onAction('notif-read-all', async function (d, el) {
    var dots = H.$$('.unread-dot');
    var prevUnread = H._unreadCount;
    dots.forEach(function (dot) { dot.classList.remove('unread-dot'); });
    H.$$('.notif-row.is-unread').forEach(function (row) { row.classList.remove('is-unread'); row.dataset.read = '1'; });
    el.style.display = 'none';
    updateUnreadBadges(-prevUnread);
    try {
      await H.apiPost('/api/customer/notifications/read-all', {});
      H.toast('عُلّمت كل الإشعارات كمقروءة', 'success');
    } catch (err) {
      H.toast('حدث خطأ، حاول مجدداً', 'error');
      H.render();
    }
  });
})();
