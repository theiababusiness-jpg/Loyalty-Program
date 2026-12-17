/* views/manager.js — بوابة إدارة النشاط: لوحة تحليلية (المهارات 1-5)، عملاء برفع جماعي مستأنف، عمليات ومسح QR/باركود، جوائز، حملات، تقارير. */
(function () {
  'use strict';
  var H = window.H, $ = H.$, esc = H.esc;
  H.views = H.views || {};

  function meUser() { return H.me && H.me.user; }
  function isManager() { var u = meUser(); return u && u.role === 'manager'; }
  function can(perm) { var u = meUser(); return !!u && (u.role === 'manager' || (u.perms && u.perms[perm])); }
  function lockedService(key) { return '<div class="card empty">خدمة «' + esc(H.SERVICES[key]) + '» موقوفة من الإدارة العليا</div>'; }
  function lockedPerm() { return '<div class="card empty">هذا القسم للمدير فقط — الكاشير للعمليات اليومية (العملاء والمسح)</div>'; }
  function tenant() { return H.me.tenant; }

  function renderSmartInsightsAndForecast(rep, t) {
    var insightsHtml = (rep.insights && rep.insights.length)
      ? rep.insights.map(function (ins) {
          var badge = ins.kind === 'ok' ? '<span class="badge ok">نمو</span>'
            : ins.kind === 'bad' ? '<span class="badge bad">تراجع</span>'
            : ins.kind === 'warn' ? '<span class="badge warn">تنبيه</span>'
            : '<span class="badge flatb">مؤشر</span>';
          return '<div class="insight-item">' + badge + '<span>' + esc(ins.text) + '</span></div>';
        }).join('')
      : '<div class="empty" style="padding:14px">لا توجد تغيّرات بارزة مقارنة بالفترة السابقة بعد.</div>';

    var fc = rep.forecast;
    var forecastHtml = fc
      ? '<div class="forecast-box"><b>توقّع المبيعات للـ 30 يوماً القادمة</b>' +
        '<div style="font-size:18px;font-weight:700;margin:4px 0">' + H.money(fc.rangeLow, t) + ' — ' + H.money(fc.rangeHigh, t) + '</div>' +
        '<div class="muted">الأساس: آخر ' + fc.basisDays + ' يوماً (' + fc.activeDays + ' أيام نشطة بمتوسط ' + H.money(fc.avgDaily, t) + ' يومياً) • درجة الثقة: ' + esc(fc.confidence) + '</div></div>'
      : '<div class="forecast-box muted">لا تتوفر أيام كافية في آخر 14 يوماً لبناء مدى توقعات موثوق.</div>';

    return '<div class="card"><h3 style="margin-top:0">رؤى مبنية على الأرقام</h3>' + insightsHtml + forecastHtml + '</div>';
  }

  function renderAskAnswerBox(res) {
    if (!res || !res.answers) return '';
    return '<div class="card mb">' +
      '<div class="row row-between mb"><b>إجابة تحليلية لسؤالك: «' + esc(res.question) + '»</b>' +
      '<button type="button" class="btn ghost small" data-action="ask-clear">إغلاق</button></div>' +
      res.answers.map(function (a) {
        return '<div class="list-line"><b>' + esc(a.title) + '</b><div style="margin-top:3px">' + esc(a.summary) + '</div>' +
          (a.actionView ? '<div style="margin-top:6px"><a class="btn ghost small" href="' + H.portalUrl('manager', a.actionView) + '" data-route="' + H.portalUrl('manager', a.actionView) + '">' + esc(a.actionLabel || 'انتقال') + '</a></div>' : '') +
          '</div>';
      }).join('') + '</div>';
  }

  function custDetailHtml(detail) {
    var c = detail.customer, t = tenant();
    var rewards = H._opsRewards || [];
    var reverseBtns = t.services.reverse ? (detail.transactions || [])
      .filter(function (x) { return x.kind === 'earn' && x.status !== 'reversed'; }).slice(0, 3)
      .map(function (x) {
        return '<button class="btn danger small" data-action="reverse-tx" data-id="' + x.id + '" ' + (can('reverse') ? '' : 'disabled') + '>عكس ' + esc(x.invoice || x.id) + '</button>';
      }).join('') : '';
    var rewardBtns = rewards.filter(function (r) { return r.active; }).map(function (r) {
      var off = !t.services.rewards || !t.services[r.mode];
      var afford = r.mode === 'points' ? c.points >= r.cost : c.stamps >= r.cost;
      var out = r.stock !== null && r.stock <= 0;
      return '<button class="btn ghost small" data-action="ops-redeem" data-id="' + r.id + '" ' + (off || !afford || out || !can('redeem') ? 'disabled' : '') + '>' +
        H.rewardLabel(r) + H.rewardStatus(r, t) + (out ? ' <span class="badge bad">نفدت الكمية</span>' : '') + '</button>';
    }).join('') || '<span class="muted">لا جوائز</span>';
    var myCodes = (detail.redemptions || []).map(function (r) {
      return '<div class="row row-between list-line"><span>' + esc(r.rewardName) + ' — <span class="code-chip">' + esc(r.code) + '</span></span>' +
        '<span class="row">' +
        '<button type="button" class="btn ghost small" data-action="show-voucher" data-code="' + esc(r.code) + '">QR / باركود</button>' +
        H.redemptionBadge(r.status, r.expiresAt) + '</span></div>';
    }).join('');
    var batchesHtml = (c.batches && c.batches.length)
      ? '<div class="small-note" style="margin-top:6px">دفعات النقاط (FIFO): ' + c.batches.slice(0, 4).map(function (b) {
          return '<span class="badge flatb">' + H.fmt(b.remaining) + ' نقطة' + (b.expiresAt ? ' تنتهي ' + H.dateAr(b.expiresAt) : ' (بلا انتهاء)') + '</span>';
        }).join(' ') + '</div>'
      : '';
    var defaultPayPts = c.points > 0 ? Math.min(10, Math.floor(c.points) || c.points) : 0;

    return '<div class="card"><div class="row row-between"><div><h3 style="margin:0">' + esc(c.name) + (c.active ? '' : ' <span class="badge bad">معطّل</span>') + '</h3>' +
      '<span class="muted" dir="ltr">' + esc(c.phone) + '</span><span class="muted"> — <span class="code-chip">' + esc(c.membership) + '</span> — ' + esc(c.tier ? c.tier.name : '') + '</span></div>' +
      '<div class="row"><button class="btn ghost small" data-action="preview-card" data-membership="' + esc(c.membership) + '" data-name="' + esc(c.name) + '" data-id="' + c.id + '">عرض QR / باركود</button>' +
      '<button class="btn ghost small" data-action="print-card" data-membership="' + esc(c.membership) + '" data-name="' + esc(c.name) + '">طباعة البطاقة</button></div></div>' +
      '<div class="row" style="margin:11px 0">' +
      '<span class="badge">النقاط: ' + H.fmt(c.points) + ' = ' + H.money(c.points * t.points.value, t) + '</span>' +
      '<span class="badge flatb">الأختام: ' + H.fmt(c.stamps) + ' / ' + t.stamps.target + '</span>' +
      '<span class="badge flatb">الشراء: ' + H.money(c.spent, t) + '</span></div>' +
      (c.expiringSoon > 0 ? '<p class="small-note">تنتهي ' + H.fmt(c.expiringSoon) + ' نقطة خلال 30 يوماً (الأقرب: ' + esc(H.dateAr(c.nextExpiryAt)) + ')</p>' : '') +
      batchesHtml +
      '<div class="divider"></div>' +
      '<div class="grid2"><div>' +
      '<h4>احتساب شراء</h4><form id="earnForm"><div class="fields">' +
      '<div><label>المبلغ المدفوع (' + esc(t.currency) + ')</label><input name="amount" type="number" step="any" min="0.01" value="100" required></div>' +
      '<div><label>رقم الفاتورة' + H.info('يُمنع احتساب نفس الفاتورة مرتين في نشاطك') + '</label><input name="invoice" value="INV-' + Date.now() + '" required></div>' +
      '<div><label>الاكتساب</label><select name="mode"><option value="both">نقاط وأختام</option>' + (t.services.points ? '<option value="points">نقاط فقط</option>' : '') + (t.services.stamps ? '<option value="stamps">أختام فقط</option>' : '') + '</select></div></div>' +
      '<div class="card" style="padding:12px" id="earnPreview">…</div><div style="height:10px"></div>' +
      '<button class="btn small" type="submit" ' + (can('earn') ? '' : 'disabled') + '>تسجيل الشراء</button></form>' +
      (t.services.points ? '<h4>الدفع بالنقاط</h4><form id="payForm"><div class="fields">' +
      '<div><label>إجمالي الفاتورة (' + esc(t.currency) + ')</label><input name="total" type="number" step="any" min="0.01" value="80" required></div>' +
      '<div><label>نقاط للاستخدام</label><input name="points" type="number" step="any" min="0.01" value="' + defaultPayPts + '" required></div>' +
      '<div><label>رقم الفاتورة</label><input name="invoice" value="PAY-' + Date.now() + '" required></div></div>' +
      '<div class="card" style="padding:12px" id="payPreview">…</div><div style="height:10px"></div>' +
      '<button class="btn small" type="submit" ' + (can('redeem') && c.points > 0 ? '' : 'disabled') + '>دفع بالنقاط</button></form>' : '') + '</div>' +
      '<div>' + (t.services.rewards ? '<h4>استبدال جائزة</h4><div class="row">' + rewardBtns + '</div>' : '') +
      (myCodes ? '<h4>رموز العميل</h4>' + myCodes : '') +
      (t.services.manual_adjust ? '<h4>تعديل رصيد' + H.info('بسبب موثق إلزامي في سجل التدقيق؛ التعديل الموجب لا ينتهي') + '</h4>' +
      '<form id="adjustForm"><div class="fields"><div><label>نقاط (+/-)</label><input name="points" type="number" step="any" value="0"></div>' +
      '<div><label>أختام (+/-)</label><input name="stamps" type="number" value="0"></div>' +
      '<div><label>السبب</label><input name="reason" required></div></div>' +
      '<button class="btn ghost small" type="submit" ' + (can('adjust') ? '' : 'disabled') + '>تنفيذ</button></form>' : '') + '</div></div>' +
      '<h4>سجل العمليات</h4>' + H.txTable(detail.transactions, null) +
      (reverseBtns ? '<div class="row" style="margin-top:10px">' + reverseBtns + '</div>' : '') + '</div>';
  }

  function bindOpsForms(detail) {
    var c = detail.customer, t = tenant();
    var earnForm = $('#earnForm'), payForm = $('#payForm');
    if (!earnForm) return;
    var previewEarn = async function () {
      var el = $('#earnPreview'); if (!el) return;
      var amount = H.num(earnForm.amount.value, 0);
      try {
        var p = await H.apiPost('/api/operations/preview', { customerId: c.id, amount: amount });
        var bits = '<b>' + H.money(amount, t) + ' × ' + t.points.percent + '%';
        if (p.tierName) bits += ' × مستوى ' + esc(p.tierName) + ' (' + p.tierMult + '×)';
        if (p.campaign) bits += ' + حملة ' + esc(p.campaign);
        bits += ' = ' + H.fmt(p.points) + ' نقطة';
        if (p.stamps) bits += ' + ' + p.stamps + ' ختم';
        bits += '</b>';
        el.innerHTML = bits;
      } catch (e) { el.textContent = e.message; }
    };
    var previewPay = function () {
      var el = $('#payPreview'); if (!el || !payForm) return;
      var total = H.num(payForm.total.value, 0), pts = H.num(payForm.points.value, 0);
      var val = pts * t.points.value;
      el.innerHTML = '<b>' + H.fmt(pts) + ' نقطة = ' + H.money(val, t) + '</b> — المتبقي نقداً <b>' + H.money(Math.max(total - val, 0), t) + '</b>' +
        (pts > c.points ? ' <span class="badge bad">الرصيد لا يكفي (' + H.fmt(c.points) + ')</span>' : '');
    };
    earnForm.addEventListener('input', previewEarn);
    earnForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      var body = { customerId: c.id, amount: H.num(earnForm.amount.value), invoice: earnForm.invoice.value, mode: earnForm.mode.value };
      var r = await H.guard(function () { return H.apiPost('/api/operations/earn', body); });
      if (r) { H.toast('أُضيف ' + H.fmt(r.points) + ' نقطة و' + r.stamps + ' ختم' + (r.campaign ? ' (شملت الحملة)' : ''), 'success'); H.render(); }
    });
    if (payForm) {
      payForm.addEventListener('input', previewPay);
      payForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var body = { customerId: c.id, total: H.num(payForm.total.value), points: H.num(payForm.points.value), invoice: payForm.invoice.value };
        var r = await H.guard(function () { return H.apiPost('/api/operations/pay', body); });
        if (r) { H.toast('دُفع ' + H.money(r.value, t) + ' بالنقاط، المتبقي ' + H.money(r.remainingCash, t), 'success'); H.render(); }
      });
    }
    var adjustForm = $('#adjustForm');
    if (adjustForm) {
      adjustForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var body = { customerId: c.id, points: H.num(adjustForm.points.value), stamps: Math.trunc(H.num(adjustForm.stamps.value)), reason: adjustForm.reason.value };
        var r = await H.guard(function () { return H.apiPost('/api/operations/adjust', body); }, 'نُفّذ التعديل');
        if (r) H.render();
      });
    }
    previewEarn(); previewPay();
  }

  H.views.manager = async function () {
    var v = $('#view'), view = H.ui.view, t = tenant();

    if (view === 'overview') {
      v.innerHTML = H.loading('dashboard');
      var d = await H.apiGet('/api/manager/dashboard?range=30');
      H.me.tenant = d.tenant;
      t = d.tenant;
      var r = d.report;
      var deltas = r.deltas || {};
      var periodStr = H.periodLabel(r.periodStart, r.periodEnd);
      var recent = H.txTable(d.recentTx, { [t.id]: t });
      var spikeHtml = r.spikeNote
        ? '<div class="spike-box"><b>ذروة مسجّلة (' + esc(H.dateAr(r.spikeNote.date)) + '):</b> ' +
          H.money(r.spikeNote.sales, t) + ' (+' + r.spikeNote.pctAbove + '% فوق المتوسط اليومي ' + H.money(r.spikeNote.avg, t) + ') — ' + esc(r.spikeNote.reason) + '</div>'
        : '';

      var askHtml = can('reports')
        ? '<form id="askForm" class="ask-bar"><input id="askInput" value="' + esc(H.ui.lastAsk || '') + '" placeholder="اسأل عن بياناتك… مثال: لماذا ارتفعت المبيعات؟ أو توقع الشهر القادم، أو من أفضل العملاء؟">' +
          '<button class="btn small" type="submit">تحليل</button></form>' +
          (H.ui.askResult ? renderAskAnswerBox(H.ui.askResult) : '')
        : '';

      v.innerHTML =
        askHtml +
        '<div class="row row-between mb"><span class="muted">الفترة: <b>' + esc(periodStr) + '</b></span>' +
        '<a class="btn ghost small" href="' + H.portalUrl('manager', 'ops') + '" data-route="' + H.portalUrl('manager', 'ops') + '">فتح شاشة العمليات والمسح</a></div>' +
        '<div class="grid">' +
        H.metric({
          label: 'مبيعات الولاء (30 يوم)',
          value: H.money(r.sales, t, true),
          fullTitle: H.money(r.sales, t),
          delta: deltas.sales,
          context: r.earnCount ? (r.earnCount + ' عملية اكتساب') : 'لا مبيعات في هذه الفترة',
          period: 'مقارنة بـ 30 يوماً سابقة',
          sparkline: r.sparkline,
          primary: true,
        }) +
        H.metric({
          label: 'التزام النقاط القائمة',
          value: H.money(r.liabilityValue, t, true),
          fullTitle: H.money(r.liabilityValue, t),
          context: H.fmt(r.liabilityPoints) + ' نقطة لدى العملاء',
          period: r.expiring30Points > 0 ? ('تنتهي قريباً: ' + H.fmt(r.expiring30Points)) : 'لا انتهاء خلال 30 يوم',
        }) +
        H.metric({
          label: 'العملاء المسجلون',
          value: H.fmt(d.customersCount),
          context: d.customersActive + ' عميل نشط',
          period: H.fmt(d.stampsTotal || 0) + ' ختم قائم',
        }) + '</div>' +
        '<div class="grid" style="margin-top:14px">' +
        H.metric({
          label: 'متوسط سلة الشراء',
          value: H.money(r.avgBasket, t),
          delta: deltas.avgBasket,
          context: 'لكل عملية اكتساب',
        }) +
        (t.services.campaigns
          ? H.metric({
              label: 'حملات نشطة الآن',
              value: H.fmt(d.campaignsActive),
              context: 'مكافآت إضافية',
            })
          : '') +
        H.metric({
          label: 'رموز جوائز متاحة',
          value: H.fmt(d.redemptionsAvailable),
          delta: deltas.redemptions,
          context: r.redemptions + ' استبدال في 30 يوم',
        }) +
        H.metric({
          label: 'عمليات معكوسة',
          value: H.fmt(r.reversals),
          delta: deltas.reversals,
          invertDelta: true,
          context: 'آخر 30 يوم',
        }) + '</div>' +
        '<div class="grid2" style="margin-top:14px"><div class="card"><h3 style="margin-top:0">مبيعات آخر 7 أيام</h3>' +
        H.bars(r.dailySales, function (x) { return x.sales; }, function (x) { return H.dateAr(x.date); }, {
          isIncompleteFn: function (x) { return !!x.isToday; },
          peakDate: r.spikeNote ? r.spikeNote.date : null,
          formatFn: function (val) { return H.money(val, t); },
        }) + spikeHtml + '</div>' +
        renderSmartInsightsAndForecast(r, t) + '</div>' +
        '<div class="card mt"><h3 style="margin-top:0">أحدث العمليات</h3>' + recent + '</div>';

      var af = $('#askForm');
      if (af) {
        af.addEventListener('submit', async function (e) {
          e.preventDefault();
          var q = $('#askInput').value.trim();
          if (!q) return;
          H.ui.lastAsk = q;
          var res = await H.guard(function () { return H.apiPost('/api/manager/ask', { question: q }); });
          if (res) { H.ui.askResult = res; H.render(); }
        });
      }
      return;
    }

    if (view === 'customers') {
      v.innerHTML = H.loading('table');
      var q = encodeURIComponent(H.ui.custQuery || '');
      var data = await H.apiGet('/api/customers?q=' + q + '&page=' + H.ui.custPage + '&pageSize=8');
      H.ui.custTotal = data.total; H.ui.custPages = data.pages; H.ui.custPage = data.page;
      var rows = data.items.map(function (c) {
        return '<tr><td>' + H.truncSpan(c.name, c.active ? '' : ' <span class="badge bad">معطّل</span>') +
          '<div class="muted" dir="ltr" style="text-align:right;font-size:12px">' + esc(c.phone) + '</div></td>' +
          '<td><span class="code-chip">' + esc(c.membership) + '</span></td>' +
          '<td>' + esc(c.tier ? c.tier.name : '—') + '</td><td>' + H.fmt(c.points) + '</td><td>' + H.fmt(c.stamps) + '</td>' +
          '<td>' + H.money(c.spent, t) + '</td>' +
          '<td class="row"><a class="btn ghost small" href="' + H.portalUrl('manager', 'ops', { customer: c.id }) + '" data-route="' + H.portalUrl('manager', 'ops', { customer: c.id }) + '">إدارة</a>' +
          '<button class="btn ghost small" data-action="preview-card" data-membership="' + esc(c.membership) + '" data-name="' + esc(c.name) + '" data-id="' + c.id + '">بطاقة QR</button>' +
          '<button class="btn ghost small" data-action="cust-edit" data-id="' + c.id + '">تعديل</button></td></tr>';
      }).join('');
      v.innerHTML =
        '<div class="grid2"><div class="card">' +
        '<div class="row"><input id="custSearch" placeholder="ابحث بالاسم أو الجوال أو العضوية (تطبيع عربي)" value="' + esc(H.ui.custQuery) + '" style="flex:1">' +
        '<a class="btn" href="' + H.portalUrl('manager', 'ops') + '" data-route="' + H.portalUrl('manager', 'ops') + '">مسح بطاقة العميل</a></div>' +
        '<div style="margin-top:12px">' + (rows ? H.tableWrap('<table><tr><th>العميل</th><th>العضوية</th><th>المستوى</th><th>نقاط</th><th>أختام</th><th>الإنفاق</th><th></th></tr>' + rows + '</table>') : H.empty('لا عميل مطابق')) + '</div>' +
        '<div class="row row-between" style="margin-top:10px"><span class="muted">' + H.fmt(data.total) + ' عميل — صفحة ' + data.page + ' من ' + data.pages + '</span>' +
        '<span class="row"><button class="btn ghost small" data-action="cust-page" data-dir="-1" ' + (data.page <= 1 ? 'disabled' : '') + '>السابق</button>' +
        '<button class="btn ghost small" data-action="cust-page" data-dir="1" ' + (data.page >= data.pages ? 'disabled' : '') + '>التالي</button></span></div></div>' +
        '<div class="card"><h3 style="margin-top:0">عميل جديد</h3>' +
        '<form id="custForm"><div class="fields"><div><label>الاسم</label><input name="name" required></div>' +
        '<div><label>رقم الجوال</label><input name="phone" required placeholder="05xxxxxxxx"></div></div>' +
        '<button class="btn small" type="submit" ' + (can('earn') ? '' : 'disabled') + '>إضافة وإصدار بطاقة QR</button>' +
        (t.points.welcomeBonus > 0 ? '<p class="small-note" style="margin-top:8px">يحصل العميل الجديد تلقائياً على مكافأة ترحيب ' + H.fmt(t.points.welcomeBonus) + ' نقطة.</p>' : '') + '</form>' +
        (t.services.import && isManager()
          ? '<div class="divider"></div><div class="row row-between mb"><h3 style="margin:0">استيراد CSV' + H.info('كل سطر: الاسم,رقم الجوال — رفع بدفعات مع تقدم فعلي وإمكانية الاستئناف') + '</h3>' +
            '<button type="button" class="btn ghost small" data-action="import-template">قالب CSV</button></div>' +
            '<div id="csvUploadZone"></div>'
          : '') +
        '</div></div>';

      var debounce = null;
      $('#custSearch').addEventListener('input', function () {
        clearTimeout(debounce);
        var val = this.value;
        debounce = setTimeout(function () { H.ui.custQuery = val; H.ui.custPage = 1; H.render(); }, 350);
      });
      $('#custForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        var body = { name: e.target.name.value, phone: e.target.phone.value.trim() };
        var r = await H.guard(function () { return H.apiPost('/api/customers', body); });
        if (r) {
          H.ui.selCustomer = r.customer.id;
          H.toast('أُضيف العميل' + (r.welcomeGranted ? ' وحصل على ' + H.fmt(r.welcomeGranted) + ' نقطة ترحيب' : ''), 'success');
          H.showMembershipCard(r.customer, tenant());
          H.render();
        }
      });

      if (t.services.import && isManager() && $('#csvUploadZone')) {
        H.createUploadWidget({
          container: '#csvUploadZone',
          accept: '.csv,text/csv',
          multiple: true,
          title: 'اسحب ملف أو عدة ملفات CSV هنا (أو اضغط للاختيار)',
          hint: 'لكل ملف شريط تقدم مستقل + استئناف عند التوقف دون إعادة من الصفر',
          onReviewAll: function (items) {
            var lines = items.filter(function (x) { return x.result; }).map(function (x) {
              return '<div class="list-line"><b>' + esc(x.file.name) + '</b> — ' + esc(x.detail) + '</div>';
            }).join('');
            H.openModal('<h3>مراجعة نتائج الاستيراد</h3>' + (lines || H.empty('لا نتائج بعد')) +
              '<div class="modal-actions"><button type="button" class="btn" data-action="close-modal">إغلاق</button></div>');
          },
          onProcessFile: async function (file, ctrl) {
            var text = await file.text();
            var parsedRows = [];
            text.split(/\r?\n/).forEach(function (line) {
              var cells = line.split(',');
              var name = (cells[0] || '').trim().replace(/^"|"$/g, '');
              var phone = (cells[1] || '').trim().replace(/^"|"$/g, '');
              if (!name || !phone || name.toLowerCase() === 'name' || name === 'الاسم') return;
              parsedRows.push({ name: name, phone: phone });
            });
            ctrl.setMeta(parsedRows.length + ' صف');
            if (!parsedRows.length) {
              ctrl.fail('الملف لا يحتوي على صفوف صالحة (الاسم,رقم الجوال)');
              return;
            }
            var chunkSize = 25;
            var offset = 0, totalCreated = 0, totalSkipped = 0, firstErr = '';
            async function uploadNext() {
              while (offset < parsedRows.length) {
                if (ctrl.isCanceled()) return;
                var slice = parsedRows.slice(offset, offset + chunkSize);
                try {
                  var res = await H.apiPost('/api/customers/import', { rows: slice });
                  totalCreated += res.created;
                  totalSkipped += res.skipped;
                  if (!firstErr && res.errors && res.errors.length) {
                    firstErr = 'سطر ' + res.errors[0].row + ': ' + res.errors[0].reason;
                  }
                  offset += slice.length;
                  var pct = Math.min(99, Math.round((offset / parsedRows.length) * 100));
                  ctrl.setProgress(pct, Math.round((offset / parsedRows.length) * file.size),
                    'تم رفع ' + offset + ' من ' + parsedRows.length + ' صف');
                } catch (err) {
                  ctrl.pause('توقّف عند ' + Math.round((offset / parsedRows.length) * 100) + '% — تم حفظ ' + totalCreated + ' عميل، سنكمل الباقي (' + err.message + ')', uploadNext);
                  return;
                }
              }
              var summary = 'أُنشئ ' + totalCreated + ' — تخطي/أخطاء ' + totalSkipped + (firstErr ? ' (' + firstErr + ')' : '');
              ctrl.done(summary, { created: totalCreated, skipped: totalSkipped });
              H.toast('اكتمل استيراد ' + file.name, 'success');
              H.render();
            }
            await uploadNext();
          },
        });
      }
      return;
    }

    if (view === 'ops') {
      v.innerHTML = H.loading('dashboard');
      var rewardsData = await H.apiGet('/api/rewards');
      H._opsRewards = rewardsData.items;
      var detail = null;
      if (H.ui.selCustomer) {
        try { detail = await H.apiGet('/api/customers/' + H.ui.selCustomer); } catch (e) { detail = null; }
      }
      if (!detail) H.ui.scanOpen = true; // افتح الماسح مباشرة إن لم يُحدد عميل بعد

      var scannedRed = H.ui.scannedRedemption;
      var scannedRedCard = '';
      if (scannedRed) {
        scannedRedCard = '<div class="card mt" style="border-inline-start:4px solid var(--brand)">' +
          '<div class="row row-between"><div><b>تم مسح قسيمة جائزة: ' + esc(scannedRed.rewardName) + '</b> — <span class="code-chip">' + esc(scannedRed.code) + '</span> ' +
          H.redemptionBadge(scannedRed.status, scannedRed.expiresAt) +
          '<div class="muted">العميل: ' + esc(scannedRed.customerName) + '</div></div>' +
          (scannedRed.status === 'available'
            ? '<button type="button" class="btn small" data-action="verify-scanned-redemption" data-code="' + esc(scannedRed.code) + '">تأكيد الاستخدام الآن</button>'
            : '<button type="button" class="btn ghost small" data-action="clear-scanned-redemption">إخفاء</button>') +
          '</div></div>';
      }

      var scanCard = '<div class="card"><div class="row row-between"><button class="btn grow" data-action="scan-open" style="font-size:16px;padding:12px">' +
        (H.ui.scanOpen ? 'إخفاء أداة المسح' : 'مسح بطاقة عميل أو قسيمة جائزة (QR / باركود / USB)') + '</button></div>' +
        (H.ui.scanOpen ? '<div id="scanBox" style="margin-top:12px"></div>' : '') + '</div>';

      var verifyCard = '<div class="card mt"><div class="row row-between"><h3 style="margin:0">التحقق من رمز جائزة</h3>' +
        '<button type="button" class="btn ghost small" data-action="scan-camera">مسح QR / باركود بالكاميرا</button></div>' +
        '<form id="verifyForm" style="margin-top:10px"><div class="fields"><div><label>رمز الاستبدال (RWD-XXXXXX)</label><input name="code" required placeholder="RWD-…" dir="ltr" style="text-align:left"></div></div>' +
        '<button class="btn small" type="submit">تحقق وتأكيد الاستخدام</button></form>' +
        '<p class="small-note" style="margin-top:8px">عند التحقق يُسجَّل الرمز «مستخدماً». الرموز المنتهية دون استخدام تُسترد تكلفتها للعميل تلقائياً.</p></div>';

      v.innerHTML = scanCard + scannedRedCard + verifyCard +
        '<div id="custDetail" style="margin-top:14px">' +
        (detail ? custDetailHtml(detail) : '<div class="card empty">امسح بطاقة عميل (QR / Code128 / جوال) أو اختره من قائمة العملاء</div>') + '</div>';
      if (H.ui.scanOpen && H.renderScanBox) H.renderScanBox();
      $('#verifyForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        var code = e.target.code.value.trim().toUpperCase();
        var r = await H.guard(function () { return H.apiPost('/api/redemptions/verify', { code: code }); });
        if (r) {
          H.ui.scannedRedemption = null;
          H.toast('تم التحقق: ' + r.redemption.rewardName + ' — ' + r.redemption.customerName, 'success');
          H.render();
        }
      });
      if (detail) bindOpsForms(detail);
      return;
    }

    if (view === 'rewards') {
      if (!isManager()) { v.innerHTML = lockedPerm(); return; }
      if (!t.services.rewards) { v.innerHTML = lockedService('rewards'); return; }
      v.innerHTML = H.loading('table');
      var rdata = await H.apiGet('/api/rewards');
      var er = rdata.items.find(function (x) { return x.id === H.ui.editingRewardId; });
      var rowsR = rdata.items.map(function (r) {
        return '<tr><td>' + H.rewardLabel(r) + H.rewardStatus(r, t) +
          (r.description ? '<div class="muted">' + esc(r.description) + '</div>' : '') +
          '<div class="muted">المخزون: ' + (r.stock === null ? 'غير محدود' : r.stock) + ' — استُبدلت: ' + H.fmt(r.usedCount) + ' مرة — الصلاحية: ' + r.validity + ' يوم</div></td>' +
          '<td><span class="badge ' + (r.active ? 'ok' : 'flatb') + '" data-rw-badge="' + r.id + '">' + (r.active ? 'مفعّلة' : 'معطّلة') + '</span></td>' +
          '<td class="row"><button class="btn ghost small" data-action="reward-edit" data-id="' + r.id + '">تعديل</button>' +
          '<button class="btn ghost small" data-action="reward-toggle" data-id="' + r.id + '" data-active="' + (r.active ? 1 : 0) + '">' + (r.active ? 'تعطيل' : 'تفعيل') + '</button>' +
          '<button class="btn danger small" data-action="reward-delete" data-id="' + r.id + '">حذف</button></td></tr>';
      }).join('');
      var units = ['منتج مجاني', t.currency, 'نقطة إضافية'];
      if (er && er.unit && units.indexOf(er.unit) === -1) units.push(er.unit);
      var unitOpts = units.map(function (u) {
        return '<option value="' + esc(u) + '"' + (er && er.unit === u ? ' selected' : '') + '>' + esc(u) + '</option>';
      }).join('');

      v.innerHTML =
        '<div class="muted mb">إدارة النشاط ← الجوائز ← ' + (er ? 'تعديل جائزة' : 'إضافة جائزة') + '</div><div class="grid2">' +
        '<div class="card"><h3 style="margin-top:0" id="rwTitle">' + (er ? 'تعديل جائزة' : 'إضافة جائزة') + '</h3>' +
        '<form id="rwForm"><input type="hidden" name="id" value="' + (er ? er.id : '') + '">' +
        '<label>اسم الجائزة</label><input name="name" required value="' + (er ? esc(er.name) : '') + '">' +
        '<div style="height:11px"></div><label>وصف مختصر (يظهر للعميل)</label><input name="description" value="' + (er ? esc(er.description || '') : '') + '">' +
        '<div style="height:11px"></div><label>طريقة الاستبدال</label>' +
        '<div class="seg"><button type="button" id="segStamps" data-action="rw-mode" data-mode="stamps">بالأختام</button>' +
        '<button type="button" id="segPoints" data-action="rw-mode" data-mode="points">بالنقاط</button></div>' +
        '<div style="height:11px"></div><label id="costLabel">عدد الأختام المطلوبة</label><input name="cost" type="number" min="1" step="any" value="' + (er ? esc(er.cost) : 8) + '">' +
        '<div style="height:11px"></div><label>نوع الفائدة</label>' +
        '<div class="seg"><button type="button" id="segPercent" data-action="rw-ben" data-val="percent">نسبة مئوية</button>' +
        '<button type="button" id="segAmount" data-action="rw-ben" data-val="amount">عدد/منتج</button></div>' +
        '<div class="fields" style="margin-top:11px">' +
        '<div><label id="benLabel">قيمة الفائدة</label><input name="benefitValue" type="number" step="any" value="' + (er ? esc(er.benefitValue) : 1) + '"></div>' +
        '<div id="unitWrap"><label>الوحدة</label><select name="unit">' + unitOpts + '</select></div>' +
        '<div><label>صلاحية الرمز (أيام، 0=بدون انتهاء)</label><input name="validity" type="number" min="0" value="' + (er ? esc(er.validity) : 30) + '"></div>' +
        '<div><label>المخزون (اتركه فارغاً = غير محدود)</label><input name="stock" type="number" min="0" value="' + (er && er.stock !== null ? esc(er.stock) : '') + '"></div></div>' +
        '<div class="card" style="padding:13px"><span class="muted">ستظهر للعميل</span><div id="rwPreview" style="font-weight:700"></div></div>' +
        '<div class="row" style="margin-top:12px"><button class="btn small" type="submit">حفظ الجائزة</button>' +
        (er ? '<button type="button" class="btn ghost small" data-action="reward-cancel">إلغاء التعديل</button>' : '') + '</div></form></div>' +
        '<div class="card">' + (rowsR ? H.tableWrap('<table><tr><th>الجائزة</th><th>الحالة</th><th></th></tr>' + rowsR + '</table>') : H.empty('لا جوائز — أضف أول جائزة من النموذج')) + '</div></div>';
      H.ui.rewardMode = er ? er.mode : 'stamps';
      H.ui.benefitType = er ? er.benefitType : 'amount';
      syncRewardSegs();
      var rwForm = $('#rwForm');
      var doPreview = function () {
        var previewObj = {
          name: rwForm.name.value || 'جائزة', mode: H.ui.rewardMode, cost: H.num(rwForm.cost.value, 0),
          benefitType: H.ui.benefitType, benefitValue: H.num(rwForm.benefitValue.value, 0), unit: rwForm.unit.value,
        };
        $('#rwPreview').innerHTML = H.rewardLabel(previewObj);
      };
      rwForm.addEventListener('input', doPreview);
      doPreview();
      rwForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var body = {
          name: rwForm.name.value, description: rwForm.description.value, mode: H.ui.rewardMode,
          cost: H.num(rwForm.cost.value), benefitType: H.ui.benefitType,
          benefitValue: H.num(rwForm.benefitValue.value),
          unit: H.ui.benefitType === 'percent' ? '' : rwForm.unit.value,
          validity: Math.trunc(H.num(rwForm.validity.value)),
          stock: rwForm.stock.value === '' ? null : Math.trunc(H.num(rwForm.stock.value)),
          active: er ? er.active : true,
        };
        var id = rwForm.id.value;
        var r = id
          ? await H.guard(function () { return H.apiPatch('/api/rewards/' + id, body); }, 'حُدّثت الجائزة')
          : await H.guard(function () { return H.apiPost('/api/rewards', body); }, 'حُفظت الجائزة');
        if (r) { H.ui.editingRewardId = null; H.render(); }
      });
      return;
    }

    if (view === 'points') {
      if (!isManager()) { v.innerHTML = lockedPerm(); return; }
      if (!t.services.points) { v.innerHTML = lockedService('points'); return; }
      var p = t.points;
      v.innerHTML = '<div class="card"><h3 style="margin-top:0">إعدادات النقاط' + H.info('تنعكس فوراً على الكاشير ومحفظة العميل؛ صلاحية النقاط تُطبق على الاكتساب الجديد') + '</h3>' +
        '<form id="pointsForm"><div class="fields">' +
        '<div><label>نسبة الاكتساب % من مبلغ الشراء</label><input name="percent" type="number" step="any" min="0" max="100" value="' + esc(p.percent) + '" required></div>' +
        '<div><label>قيمة النقطة (' + esc(t.currency) + ')</label><input name="value" type="number" step="any" min="0.01" value="' + esc(p.value) + '" required></div>' +
        '<div><label>الحد الأدنى للشراء (' + esc(t.currency) + ')</label><input name="min" type="number" step="any" min="0" value="' + esc(p.min) + '"></div>' +
        '<div><label>التقريب</label><select name="rounding">' +
        '<option value="floor"' + (p.rounding === 'floor' ? ' selected' : '') + '>لأسفل</option>' +
        '<option value="round"' + (p.rounding === 'round' ? ' selected' : '') + '>لأقرب نقطة</option>' +
        '<option value="decimal"' + (p.rounding === 'decimal' ? ' selected' : '') + '>كسور عشرية</option></select></div>' +
        '<div><label>حد أقصى للنقاط بالعملية (0=بدون)</label><input name="max" type="number" step="any" min="0" value="' + esc(p.max) + '"></div>' +
        '<div><label>صلاحية النقاط (أيام، 0=بدون انتهاء)</label><input name="expiry" type="number" min="0" value="' + esc(p.expiry) + '"></div>' +
        '<div><label>مكافأة ترحيب للعميل الجديد (نقاط)</label><input name="welcomeBonus" type="number" step="any" min="0" value="' + esc(p.welcomeBonus || 0) + '"></div>' +
        '</div><div class="card" style="padding:13px" id="pointsExample"></div>' +
        '<div style="height:12px"></div><button class="btn small" type="submit">حفظ الإعدادات</button></form>' +
        '<p class="small-note" style="margin-top:10px">ملاحظة: تُخصم النقاط عند الصرف بالأقدم انتهاءً (FIFO)؛ النقاط المنتهية تُسحب تلقائياً مع إشعار العميل.</p></div>';
      var pf = $('#pointsForm');
      var ex = function () {
        var pct = H.num(pf.percent.value, 0), val = H.num(pf.value.value, 1) || 1;
        var pts = 100 * pct / 100 / val;
        $('#pointsExample').innerHTML = 'مثال: <b>100 ' + esc(t.currency) + ' × ' + pct + '% = ' + H.fmt(pts) + ' نقطة = ' + H.money(pts * val, t) + '</b> (قبل مضاعف المستوى ومكافأة الحملات)';
      };
      pf.addEventListener('input', ex); ex();
      pf.addEventListener('submit', async function (e) {
        e.preventDefault();
        var body = {
          percent: H.num(pf.percent.value), value: H.num(pf.value.value), min: H.num(pf.min.value),
          rounding: pf.rounding.value, max: H.num(pf.max.value), expiry: Math.trunc(H.num(pf.expiry.value)),
          welcomeBonus: H.num(pf.welcomeBonus.value),
        };
        var r = await H.guard(function () { return H.apiPatch('/api/settings/points', body); }, 'حُفظت إعدادات نقاط ' + t.name);
        if (r) { H.me.tenant = r.tenant; H.render(); }
      });
      return;
    }

    if (view === 'stamps') {
      if (!isManager()) { v.innerHTML = lockedPerm(); return; }
      v.innerHTML = H.loading('table');
      var tiersData = await H.apiGet('/api/tiers');
      var et = tiersData.items.find(function (x) { return x.id === H.ui.editingTierId; });
      var tierRows = tiersData.items.map(function (x) {
        return '<tr><td>' + esc(x.name) + '</td><td>' + H.fmt(x.min) + '</td><td>×' + esc(x.mult) + '</td><td>' + H.truncSpan(x.benefits) + '</td>' +
          '<td class="row"><button class="btn ghost small" data-action="tier-edit" data-id="' + x.id + '">تعديل</button>' +
          '<button class="btn danger small" data-action="tier-delete" data-id="' + x.id + '">حذف</button></td></tr>';
      }).join('');
      v.innerHTML = '<div class="grid2">' +
        '<div class="' + (t.services.stamps ? 'card' : 'card hidden') + '"><h3 style="margin-top:0">قواعد الأختام</h3>' +
        (t.services.stamps
          ? '<form id="stampsForm"><div class="fields">' +
            '<div><label>هدف البطاقة</label><input name="target" type="number" min="1" value="' + esc(t.stamps.target) + '" required></div>' +
            '<div><label>أختام لكل عملية</label><input name="per" type="number" min="1" value="' + esc(t.stamps.per) + '" required></div>' +
            '<div><label>الحد الأدنى للشراء (' + esc(t.currency) + ')</label><input name="min" type="number" step="any" min="0" value="' + esc(t.stamps.min) + '"></div></div>' +
            '<button class="btn small" type="submit">حفظ</button></form>'
          : '') + '</div>' +
        '<div class="' + (t.services.tiers ? 'card' : 'card hidden') + '"><h3 style="margin-top:0">مستويات العضوية</h3>' +
        (t.services.tiers
          ? '<form id="tierForm" style="margin-bottom:12px"><input type="hidden" name="id" value="' + (et ? et.id : '') + '"><div class="fields">' +
            '<div><label>اسم المستوى</label><input name="name" required value="' + (et ? esc(et.name) : '') + '" placeholder="مثال: بلاتيني"></div>' +
            '<div><label>من نقاط العمر</label><input name="min" type="number" step="any" min="0" value="' + (et ? esc(et.min) : 0) + '" required></div>' +
            '<div><label>مضاعف الاكتساب</label><input name="mult" type="number" step="any" min="0.01" value="' + (et ? esc(et.mult) : 1) + '" required></div>' +
            '<div><label>المزايا</label><input name="benefits" value="' + (et ? esc(et.benefits) : '') + '"></div></div>' +
            '<div class="row"><button class="btn small" type="submit">' + (et ? 'حفظ التعديل' : 'إضافة مستوى') + '</button>' +
            (et ? '<button type="button" class="btn ghost small" data-action="tier-cancel">إلغاء</button>' : '') + '</div></form>' +
            (tierRows ? H.tableWrap('<table><tr><th>المستوى</th><th>من نقاط العمر</th><th>المضاعف</th><th>المزايا</th><th></th></tr>' + tierRows + '</table>') : H.empty('لا مستويات'))
          : '') + '</div></div>';
      var sf = $('#stampsForm');
      if (sf) sf.addEventListener('submit', async function (e) {
        e.preventDefault();
        var body = { target: Math.trunc(H.num(sf.target.value)), per: Math.trunc(H.num(sf.per.value)), min: H.num(sf.min.value) };
        var r = await H.guard(function () { return H.apiPatch('/api/settings/stamps', body); }, 'حُفظت قواعد الأختام');
        if (r) { H.me.tenant = r.tenant; H.render(); }
      });
      var tf = $('#tierForm');
      if (tf) tf.addEventListener('submit', async function (e) {
        e.preventDefault();
        var body = { name: tf.name.value, min: H.num(tf.min.value), mult: H.num(tf.mult.value), benefits: tf.benefits.value };
        var r = tf.id.value
          ? await H.guard(function () { return H.apiPatch('/api/tiers/' + tf.id.value, body); }, 'حُدّث المستوى')
          : await H.guard(function () { return H.apiPost('/api/tiers', body); }, 'أُضيف المستوى');
        if (r) { H.ui.editingTierId = null; H.render(); }
      });
      return;
    }

    if (view === 'campaigns') {
      if (!isManager()) { v.innerHTML = lockedPerm(); return; }
      if (!t.services.campaigns) { v.innerHTML = lockedService('campaigns'); return; }
      v.innerHTML = H.loading('table');
      var cdata = await H.apiGet('/api/campaigns');
      var ec = cdata.items.find(function (x) { return x.id === H.ui.editingCampaignId; });
      var statusAr = { current: ['نشطة الآن', 'ok'], upcoming: ['قادمة', 'warn'], ended: ['منتهية', 'flatb'], disabled: ['معطّلة', 'flatb'] };
      var crows = cdata.items.map(function (c) {
        var st = statusAr[c.status] || statusAr.disabled;
        return '<tr><td>' + H.truncSpan(c.name) + '<div class="muted">نقاط إضافية +' + H.fmt(c.bonusPercent) + '% — من ' + H.dateAr(c.startsAt) + ' إلى ' + H.dateAr(c.endsAt) + '</div></td>' +
          '<td><span class="badge ' + st[1] + '" data-camp-badge="' + c.id + '">' + st[0] + '</span></td>' +
          '<td class="row"><button class="btn ghost small" data-action="campaign-edit" data-id="' + c.id + '">تعديل</button>' +
          '<button class="btn ghost small" data-action="campaign-toggle" data-id="' + c.id + '" data-active="' + (c.active ? 1 : 0) + '">' + (c.active ? 'تعطيل' : 'تفعيل') + '</button>' +
          '<button class="btn danger small" data-action="campaign-delete" data-id="' + c.id + '">حذف</button></td></tr>';
      }).join('');
      v.innerHTML = '<div class="grid2">' +
        '<div class="card"><h3 style="margin-top:0">' + (ec ? 'تعديل حملة' : 'حملة نقاط جديدة') + H.info('تُطبق نسبة إضافية على نقاط الشراء خلال نافذة التواريخ (تتراكم مع مضاعف المستوى)') + '</h3>' +
        '<form id="campaignForm"><input type="hidden" name="id" value="' + (ec ? ec.id : '') + '"><div class="fields">' +
        '<div><label>اسم الحملة</label><input name="name" required value="' + (ec ? esc(ec.name) : '') + '"></div>' +
        '<div><label>مكافأة إضافية % (50 = +50%)</label><input name="bonusPercent" type="number" step="any" min="1" max="1000" value="' + (ec ? esc(ec.bonusPercent) : 50) + '" required></div>' +
        '<div><label>من تاريخ</label><input name="startsAt" type="date" value="' + H.isoDateInput(ec ? ec.startsAt : new Date()) + '" required></div>' +
        '<div><label>إلى تاريخ</label><input name="endsAt" type="date" value="' + H.isoDateInput(ec ? ec.endsAt : new Date(Date.now() + 7 * 864e5)) + '" required></div>' +
        '<div><label>الحالة</label><select name="active"><option value="1"' + (!ec || ec.active ? ' selected' : '') + '>مفعّلة</option><option value="0"' + (ec && !ec.active ? ' selected' : '') + '>معطّلة</option></select></div>' +
        '</div><div class="row"><button class="btn small" type="submit">حفظ الحملة</button>' +
        (ec ? '<button type="button" class="btn ghost small" data-action="campaign-cancel">إلغاء</button>' : '') + '</div></form></div>' +
        '<div class="card"><h3 style="margin-top:0">حملات النشاط</h3>' +
        (crows ? H.tableWrap('<table><tr><th>الحملة</th><th>الحالة</th><th></th></tr>' + crows + '</table>') : H.empty('لا حملات بعد — أنشئ حملة (مثال: مضاعفة نهاية الأسبوع)')) + '</div></div>';
      $('#campaignForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        var f = e.target;
        var body = {
          name: f.name.value, bonusPercent: H.num(f.bonusPercent.value),
          startsAt: f.startsAt.value, endsAt: f.endsAt.value, active: f.active.value === '1',
        };
        var r = f.id.value
          ? await H.guard(function () { return H.apiPatch('/api/campaigns/' + f.id.value, body); }, 'حُدّثت الحملة')
          : await H.guard(function () { return H.apiPost('/api/campaigns', body); }, 'أُنشئت الحملة');
        if (r) { H.ui.editingCampaignId = null; H.render(); }
      });
      return;
    }

    if (view === 'reports') {
      if (!can('reports')) { v.innerHTML = '<div class="card empty">ليست لديك صلاحية التقارير</div>'; return; }
      v.innerHTML = H.loading('dashboard');
      var range = H.ui.reportRange;
      var rp = await H.apiGet('/api/reports?range=' + range);
      var rep = rp.report;
      var deltas = rep.deltas || {};
      var periodStr = H.periodLabel(rep.periodStart, rep.periodEnd);
      var prevStr = rep.prevPeriodStart ? ('مقارنة بـ ' + H.periodLabel(rep.prevPeriodStart, rep.prevPeriodEnd)) : 'منذ بداية النشاط';

      var rangeBtn = function (val, label) {
        return '<button type="button" class="chip' + (String(range) === String(val) ? ' on' : '') + '" data-action="report-range" data-range="' + val + '">' + label + '</button>';
      };
      var topRows = rep.topCustomers.map(function (c, i) {
        return '<tr><td>' + (i + 1) + '</td><td>' + H.truncSpan(c.name) + '</td><td><span class="code-chip">' + esc(c.membership) + '</span></td><td>' + H.money(c.spent, t) + '</td><td>' + H.fmt(c.points) + '</td></tr>';
      }).join('');
      var todayEmpty = (String(range) === '1' && rep.earnCount === 0);
      var spikeHtml = rep.spikeNote
        ? '<div class="spike-box"><b>ذروة (' + esc(H.dateAr(rep.spikeNote.date)) + '):</b> ' +
          H.money(rep.spikeNote.sales, t) + ' (+' + rep.spikeNote.pctAbove + '% عن المتوسط) — ' + esc(rep.spikeNote.reason) + '</div>'
        : '';

      v.innerHTML =
        '<div class="row mb"><span class="muted">النطاق:</span>' +
        rangeBtn('1', 'اليوم') + rangeBtn('7', '7 أيام') + rangeBtn('30', '30 يوم') + rangeBtn('90', '90 يوم') + rangeBtn('all', 'الكل') +
        '<span class="grow"></span><span class="muted">الفترة: <b>' + esc(periodStr) + '</b></span>' +
        '<button class="btn ghost small" data-action="reports-export">تصدير العمليات CSV</button></div>' +
        (todayEmpty ? '<div class="card mb"><div class="empty" style="padding:10px">لا توجد مبيعات مكتملة لليوم بعد (جارٍ الجمع — فرّق بين غياب البيانات والصفر الفعلي).</div></div>' : '') +
        '<div class="grid">' +
        H.metric({
          label: 'مبيعات الولاء',
          value: todayEmpty ? '—' : H.money(rep.sales, t, true),
          fullTitle: H.money(rep.sales, t),
          delta: deltas.sales,
          context: todayEmpty ? 'جارٍ الجمع' : (rep.earnCount + ' عملية اكتساب'),
          period: prevStr,
          sparkline: rep.sparkline,
          primary: true,
        }) +
        H.metric({
          label: 'نقاط مُنحت',
          value: todayEmpty ? '—' : H.fmtCompact(rep.pointsGranted),
          fullTitle: H.fmt(rep.pointsGranted) + ' نقطة',
          delta: deltas.pointsGranted,
          context: 'قيمتها ' + H.money(rep.pointsGranted * t.points.value, t),
        }) +
        H.metric({
          label: 'استبدالات',
          value: H.fmt(rep.redemptions),
          delta: deltas.redemptions,
          context: 'قيمة مستبدلة ' + H.money(rep.pointsRedeemedValue, t),
        }) + '</div>' +
        '<div class="grid" style="margin-top:14px">' +
        H.metric({
          label: 'متوسط السلة',
          value: todayEmpty ? '—' : H.money(rep.avgBasket, t),
          delta: deltas.avgBasket,
          context: rep.earnCount + ' عملية',
        }) +
        H.metric({
          label: 'التزام قائم',
          value: H.money(rep.liabilityValue, t, true),
          fullTitle: H.money(rep.liabilityValue, t),
          context: H.fmt(rep.liabilityPoints) + ' نقطة',
        }) +
        H.metric({
          label: 'تنتهي خلال 30 يوم',
          value: H.fmt(rep.expiring30Points),
          context: 'نقطة قريبة الانتهاء',
        }) +
        H.metric({
          label: 'عمليات معكوسة',
          value: H.fmt(rep.reversals),
          delta: deltas.reversals,
          invertDelta: true,
          context: 'نسبة النقاط ' + t.points.percent + '%',
        }) + '</div>' +
        '<div class="grid2" style="margin-top:14px"><div class="card"><h3 style="margin-top:0">مبيعات آخر 7 أيام</h3>' +
        H.bars(rep.dailySales, function (x) { return x.sales; }, function (x) { return H.dateAr(x.date); }, {
          isIncompleteFn: function (x) { return !!x.isToday; },
          peakDate: rep.spikeNote ? rep.spikeNote.date : null,
          formatFn: function (val) { return H.money(val, t); },
        }) + spikeHtml + '</div>' +
        '<div class="card"><h3 style="margin-top:0">أفضل العملاء إنفاقاً</h3>' +
        (topRows ? H.tableWrap('<table><tr><th>#</th><th>العميل</th><th>العضوية</th><th>الإنفاق</th><th>النقاط</th></tr>' + topRows + '</table>') : H.empty('لا بيانات')) + '</div></div>' +
        '<div class="mt">' + renderSmartInsightsAndForecast(rep, t) + '</div>';
      return;
    }

    if (view === 'notifs') {
      if (!isManager()) { v.innerHTML = lockedPerm(); return; }
      v.innerHTML = H.loading('table');
      var ndata = await H.apiGet('/api/notifications');
      var recent = ndata.items.slice(0, 12).map(function (n) {
        return '<div class="list-line"><b>' + esc(n.title) + '</b> ' + (n.read ? '' : '<span class="badge">غير مقروء</span>') +
          '<span class="muted"> — ' + esc(n.body) + ' ← ' + esc(n.customerName) + ' — ' + H.dateAr(n.at) + '</span></div>';
      }).join('');
      v.innerHTML = '<div class="card"><h3 style="margin-top:0">إرسال إشعار للعملاء</h3>' +
        (t.services.notifications
          ? '<form id="notifForm"><div class="fields">' +
            '<div><label>المستلمون</label><select name="segmentType" id="notifSeg">' +
            '<option value="all">كل العملاء النشطين</option><option value="tier">حسب المستوى</option><option value="inactive">لم يزروا منذ 30 يوماً</option></select></div>' +
            '<div id="tierWrap" class="hidden"><label>المستوى</label><select name="tierId">' +
            ndata.tiers.map(function (tr) { return '<option value="' + tr.id + '">' + esc(tr.name) + '</option>'; }).join('') + '</select></div>' +
            '<div><label>العنوان</label><input name="title" required></div>' +
            '<div><label>النص</label><input name="body" required></div></div>' +
            '<button class="btn small" type="submit">إرسال</button></form>'
          : lockedService('notifications')) +
        '<div class="divider"></div><h3>أحدث الإشعارات</h3>' + (recent || H.empty('لا إشعارات')) + '</div>';
      var seg = $('#notifSeg');
      if (seg) seg.addEventListener('change', function () {
        $('#tierWrap').classList.toggle('hidden', this.value !== 'tier');
      });
      var nf = $('#notifForm');
      if (nf) nf.addEventListener('submit', async function (e) {
        e.preventDefault();
        var body = { segmentType: nf.segmentType.value, tierId: nf.tierId ? +nf.tierId.value : null, title: nf.title.value, body: nf.body.value };
        var r = await H.guard(function () { return H.apiPost('/api/notifications', body); });
        if (r) { H.toast('أُرسل الإشعار إلى ' + r.recipients + ' عميل', 'success'); H.render(); }
      });
      return;
    }

    if (view === 'staffro') {
      v.innerHTML = H.loading('table');
      var sdata2 = await H.apiGet('/api/staff/mine');
      var srows = sdata2.items.map(function (x) {
        var perms = Object.entries(x.perms || {}).filter(function (p) { return p[1]; })
          .map(function (p) { return '<span class="badge flatb perm-chip">' + esc(H.PERM_LABELS[p[0]] || p[0]) + '</span>'; }).join(' ');
        return '<tr><td>' + H.truncSpan(x.name) + '</td><td dir="ltr" style="text-align:right">' + esc(x.email) + '</td>' +
          '<td>' + (x.role === 'manager' ? 'مدير' : 'كاشير') + '</td><td>' + (perms || '—') + '</td>' +
          '<td><span class="badge ' + (x.active ? 'ok' : 'bad') + '">' + (x.active ? 'مفعّل' : 'معطّل') + '</span></td></tr>';
      }).join('');
      v.innerHTML = '<div class="card"><h3 style="margin-top:0">موظفو النشاط</h3>' +
        (srows ? H.tableWrap('<table><tr><th>الاسم</th><th>البريد</th><th>الدور</th><th>الصلاحيات</th><th>الحالة</th></tr>' + srows + '</table>') : H.empty('لا موظفين')) +
        '<p class="muted" style="margin-top:10px">التحكم بالموظفين (إضافة/تعديل/تعطيل/كلمات المرور) بيد الإدارة العليا' + H.info('هذا يمنع تضارب الصلاحيات؛ المدير يرى فريق نشاطه فقط') + '</p></div>';
      return;
    }
  };

  /* ---------- إجراءات مشتركة ---------- */
  function syncRewardSegs() {
    var st = $('#segStamps'), sp = $('#segPoints'), pc = $('#segPercent'), am = $('#segAmount');
    if (st) st.classList.toggle('on', H.ui.rewardMode === 'stamps');
    if (sp) sp.classList.toggle('on', H.ui.rewardMode === 'points');
    if (pc) pc.classList.toggle('on', H.ui.benefitType === 'percent');
    if (am) am.classList.toggle('on', H.ui.benefitType === 'amount');
    var cost = $('#costLabel'); if (cost) cost.textContent = H.ui.rewardMode === 'stamps' ? 'عدد الأختام المطلوبة' : 'عدد النقاط المطلوبة';
    var ben = $('#benLabel'); if (ben) ben.textContent = H.ui.benefitType === 'percent' ? 'نسبة الخصم %' : 'قيمة الفائدة';
    var unit = $('#unitWrap'); if (unit) unit.style.display = H.ui.benefitType === 'percent' ? 'none' : '';
    var rf = $('#rwForm');
    if (rf) rf.dispatchEvent(new Event('input', { bubbles: true }));
  }
  H._syncRewardSegs = syncRewardSegs;

  H.onAction('ask-clear', function () { H.ui.askResult = null; H.ui.lastAsk = ''; H.render(); });
  H.onAction('rw-mode', function (d) { H.ui.rewardMode = d.mode; syncRewardSegs(); });
  H.onAction('rw-ben', function (d) { H.ui.benefitType = d.val; syncRewardSegs(); });
  H.onAction('reward-edit', function (d) { H.ui.editingRewardId = +d.id; H.render(); });
  H.onAction('reward-cancel', function () { H.ui.editingRewardId = null; H.render(); });
  H.onAction('reward-toggle', async function (d, el) {
    var next = d.active !== '1';
    /* Optimistic UI */
    var badge = H.$('[data-rw-badge="' + d.id + '"]');
    var prevCls = badge ? badge.className : '';
    var prevTxt = badge ? badge.textContent : '';
    if (badge) {
      badge.className = 'badge ' + (next ? 'ok' : 'flatb');
      badge.textContent = next ? 'مفعّلة' : 'معطّلة';
    }
    el.dataset.active = next ? '1' : '0';
    el.textContent = next ? 'تعطيل' : 'تفعيل';
    var r = await H.guard(function () { return H.apiPatch('/api/rewards/' + d.id, { active: next }); }, next ? 'فُعّلت الجائزة' : 'عُطّلت الجائزة');
    if (!r && badge) {
      badge.className = prevCls; badge.textContent = prevTxt;
      el.dataset.active = next ? '0' : '1';
      el.textContent = next ? 'تفعيل' : 'تعطيل';
    }
  });
  H.onAction('reward-delete', async function (d) {
    if (!(await H.confirmAction({ title: 'حذف الجائزة؟', body: 'إن وُجدت استبدالات سابقة سيُرفض الحذف على الخادم (عطّلها بدلاً من ذلك).', confirmLabel: 'حذف', danger: true }))) return;
    await H.guard(function () { return H.apiDelete('/api/rewards/' + d.id); }, 'حُذفت الجائزة');
    H.render();
  });
  H.onAction('preview-card', function (d) {
    var t = tenant();
    H.previewMembershipCard({
      name: d.name, membership: d.membership,
      tenantName: t ? t.name : '', logo: t && t.theme ? t.theme.logo : 'و',
      brand: t && t.theme ? t.theme.brand : '#2563eb',
    }, { customerId: d.id ? +d.id : null });
  });
  H.onAction('print-card', function (d) {
    var t = tenant();
    H.printMembershipCard({
      name: d.name, membership: d.membership,
      tenantName: t ? t.name : '', logo: t && t.theme ? t.theme.logo : 'و',
      brand: t && t.theme ? t.theme.brand : '#2563eb',
    });
  });
  H.onAction('show-voucher', async function (d) {
    var red = (H.ui.scannedRedemption && H.ui.scannedRedemption.code === d.code) ? H.ui.scannedRedemption : null;
    if (!red && H.ui.selCustomer) {
      try {
        var det = await H.apiGet('/api/customers/' + H.ui.selCustomer);
        red = (det.redemptions || []).find(function (x) { return x.code === d.code; });
      } catch (e) { /* ignore */ }
    }
    if (red) H.showRewardVoucher(red, tenant());
  });
  H.onAction('verify-scanned-redemption', async function (d) {
    var r = await H.guard(function () { return H.apiPost('/api/redemptions/verify', { code: d.code }); });
    if (r) {
      H.ui.scannedRedemption = null;
      H.toast('تم تأكيد استخدام الجائزة: ' + r.redemption.rewardName, 'success');
      H.render();
    }
  });
  H.onAction('clear-scanned-redemption', function () { H.ui.scannedRedemption = null; H.render(); });
  H.onAction('card-goto-ops', function (d) {
    H.closeModal();
    H.goView('ops', { customer: +d.id });
  });
  H.onAction('cust-goto-ops', function () { H.goView('ops'); });
  H.onAction('cust-manage', function (d) { H.goView('ops', { customer: +d.id }); });
  H.onAction('cust-page', function (d) {
    var next = H.ui.custPage + (+d.dir);
    if (next >= 1 && next <= H.ui.custPages) { H.ui.custPage = next; H.render(); }
  });
  H.onAction('cust-edit', async function (d) {
    var detail = await H.guard(function () { return H.apiGet('/api/customers/' + d.id); });
    if (!detail) return;
    var c = detail.customer;
    var vals = await H.formModal({
      title: 'تعديل العميل', submitLabel: 'حفظ',
      fields: [
        { name: 'name', label: 'الاسم', value: c.name, required: true },
        { name: 'phone', label: 'رقم الجوال', value: c.phone, required: true },
        { name: 'active', label: 'الحالة', type: 'select', value: c.active ? '1' : '0', options: [['1', 'نشط'], ['0', 'معطّل']] },
      ],
    });
    if (!vals) return;
    vals.active = vals.active === '1';
    await H.guard(function () { return H.apiPatch('/api/customers/' + d.id, vals); }, 'حُدّث العميل');
    H.render();
  });
  H.onAction('import-template', function () {
    H.download('customers-template.csv', H.csv([['الاسم', 'رقم الجوال'], ['سارة العتيبي', '0555000101']]), 'text/csv;charset=utf-8');
  });
  H.onAction('ops-redeem', async function (d) {
    var r = await H.guard(function () {
      return H.apiPost('/api/redemptions', { customerId: H.ui.selCustomer, rewardId: +d.id });
    });
    if (r) {
      var redeem = r.redemption;
      H.toast('رمز الاستخدام: ' + redeem.code + (redeem.expiresAt ? ' — صالح حتى ' + H.dateAr(redeem.expiresAt) : ''), 'success');
      H.showRewardVoucher(redeem, tenant());
      H.render();
    }
  });
  H.onAction('reverse-tx', async function (d) {
    if (!(await H.confirmAction({ title: 'عكس عملية الشراء؟', body: 'ستُسحب النقاط والأختام الممنوحة من العميل وتُلغى العملية في السجل (تبقى ظاهرة كمعكوسة).', confirmLabel: 'عكس العملية', danger: true }))) return;
    await H.guard(function () { return H.apiPost('/api/operations/reverse', { txId: +d.id }); }, 'عُكست العملية');
    H.render();
  });
  H.onAction('tier-edit', function (d) { H.ui.editingTierId = +d.id; H.render(); });
  H.onAction('tier-cancel', function () { H.ui.editingTierId = null; H.render(); });
  H.onAction('tier-delete', async function (d) {
    if (!(await H.confirmAction({ title: 'حذف المستوى؟', body: 'سيهبط العملاء فوق هذا الحد إلى المستوى الأدنى تلقائياً حسب نقاط عمرهم.', confirmLabel: 'حذف', danger: true }))) return;
    await H.guard(function () { return H.apiDelete('/api/tiers/' + d.id); }, 'حُذف المستوى');
    H.ui.editingTierId = null; H.render();
  });
  H.onAction('campaign-edit', function (d) { H.ui.editingCampaignId = +d.id; H.render(); });
  H.onAction('campaign-cancel', function () { H.ui.editingCampaignId = null; H.render(); });
  H.onAction('campaign-toggle', async function (d, el) {
    var data = await H.apiGet('/api/campaigns');
    var camp = data.items.find(function (x) { return x.id === +d.id; });
    if (!camp) return;
    var nextActive = d.active !== '1';
    /* Optimistic UI */
    var badge = H.$('[data-camp-badge="' + d.id + '"]');
    var prevCls = badge ? badge.className : '';
    var prevTxt = badge ? badge.textContent : '';
    if (badge) {
      badge.className = 'badge ' + (nextActive ? 'ok' : 'flatb');
      badge.textContent = nextActive ? 'مفعّلة' : 'معطّلة';
    }
    el.dataset.active = nextActive ? '1' : '0';
    el.textContent = nextActive ? 'تعطيل' : 'تفعيل';
    var res = await H.guard(function () {
      return H.apiPatch('/api/campaigns/' + d.id, {
        name: camp.name, bonusPercent: camp.bonusPercent,
        startsAt: camp.startsAt, endsAt: camp.endsAt, active: nextActive,
      });
    }, 'حُدّثت حالة الحملة');
    if (!res && badge) {
      badge.className = prevCls; badge.textContent = prevTxt;
    } else {
      H.render();
    }
  });
  H.onAction('campaign-delete', async function (d) {
    if (!(await H.confirmAction({ title: 'حذف الحملة؟', body: 'ستتوقف مكافأة النقاط الإضافية فوراً إن كانت نشطة الآن.', confirmLabel: 'حذف', danger: true }))) return;
    await H.guard(function () { return H.apiDelete('/api/campaigns/' + d.id); }, 'حُذفت الحملة');
    H.ui.editingCampaignId = null; H.render();
  });
  H.onAction('report-range', function (d) { H.ui.reportRange = d.range; H.render(); });
  H.onAction('reports-export', async function () {
    H.toast('جارٍ تصدير العمليات…');
    var data = await H.guard(function () { return H.apiGet('/api/reports/transactions?range=' + H.ui.reportRange); });
    if (!data) return;
    var rows = data.items.map(function (t) {
      return [t.customerName, H.TX_KINDS[t.kind] || t.kind, t.amount, t.points, t.stamps, t.invoice, t.status, t.at];
    });
    H.download('transactions.csv', H.csv([['العميل', 'النوع', 'المبلغ', 'النقاط', 'الأختام', 'الفاتورة', 'الحالة', 'التاريخ']].concat(rows)), 'text/csv;charset=utf-8');
  });
})();
