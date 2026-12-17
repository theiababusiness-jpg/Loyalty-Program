/* views/engineer.js — بوابة الإدارة العليا: أنشطة، خدمات، هوية، موظفون، تدقيق، نسخ احتياطي بتجربة رفع متكاملة. */
(function () {
  'use strict';
  var H = window.H, $ = H.$, esc = H.esc;
  var statusLabel = { active: 'نشط', trial: 'تجريبي', suspended: 'موقوف' };

  H.views = H.views || {};

  H.views.engineer = async function () {
    var v = $('#view');
    var view = H.ui.view;
    if (view === 'overview') {
      v.innerHTML = H.loading('dashboard');
      var data = await H.apiGet('/api/engineer/overview' + (H.ui.selectedTenantId ? '?tenantId=' + H.ui.selectedTenantId : ''));
      if (data.selectedTenant) H.ui.selectedTenantId = data.selectedTenant.id;
      var bars = data.perTenant.map(function (p) {
        return { label: p.tenant.name, val: p.customers };
      });
      var selected = data.perTenant.find(function (p) { return p.tenant.id === H.ui.selectedTenantId; }) || data.perTenant[0];
      var totalLiabilityPts = data.perTenant.reduce(function (acc, p) { return acc + Number(p.pointsLiability || 0); }, 0);
      v.innerHTML =
        '<div class="grid">' +
        H.metric({
          label: 'إجمالي عملاء المنصة',
          value: H.fmtCompact(data.customersTotal) + ' <span class="muted" style="font-size:16px;font-weight:500">عميل</span>',
          fullTitle: H.fmt(data.customersTotal) + ' عميل',
          context: data.tenantsTotal + ' أنشطة تجارية (' + data.tenantsActive + ' نشط)',
          period: 'حتى ' + H.dateAr(new Date()),
          primary: true,
        }) +
        H.metric({
          label: 'الأنشطة التجارية',
          value: H.fmt(data.tenantsTotal),
          context: data.tenantsTrial + ' تجريبي • ' + data.tenantsSuspended + ' موقوف',
        }) +
        H.metric({
          label: 'التزام النقاط الإجمالي',
          value: H.fmtCompact(totalLiabilityPts) + ' نقطة',
          fullTitle: H.fmt(totalLiabilityPts) + ' نقطة',
          context: data.staffTotal + ' موظف عبر المنصة',
        }) + '</div>' +
        (selected
          ? '<h2 class="section">النشاط المحدد: ' + esc(selected.tenant.name) + '</h2><div class="grid">' +
            H.metric({
              label: 'العملاء المسجلون',
              value: H.fmt(selected.customers),
              context: 'من حد الباقة ' + H.fmt(selected.tenant.limits.customers),
            }) +
            H.metric({
              label: 'الموظفون',
              value: H.fmt(selected.staff),
              context: 'من حد الباقة ' + H.fmt(selected.tenant.limits.staff),
            }) +
            H.metric({
              label: 'نسبة اكتساب النقاط',
              value: selected.tenant.points.percent + '%',
              context: 'قيمة النقطة ' + H.money(selected.tenant.points.value, selected.tenant),
            }) +
            H.metric({
              label: 'التزام نقاط النشاط',
              value: H.fmt(selected.pointsLiability) + ' نقطة',
              context: statusLabel[selected.tenant.status] + ' — باقة ' + selected.tenant.limits.label,
            }) + '</div>'
          : '') +
        '<div class="grid2" style="margin-top:14px"><div class="card"><h3 style="margin-top:0">توزيع العملاء حسب النشاط</h3>' +
        (bars.length ? H.bars(bars, function (b) { return b.val; }, function (b) { return b.label; }, { formatFn: function (val) { return H.fmt(val) + ' عميل'; } }) : H.empty('لا أنشطة بعد')) + '</div>' +
        '<div class="card"><h3 style="margin-top:0">أحدث سجل التدقيق</h3>' +
        (data.recentAudit.length ? data.recentAudit.map(function (a) {
          return '<div class="list-line"><b>' + esc(a.action) + '</b> — ' + H.truncSpan(a.details) +
            '<div class="muted">' + (a.tenantName ? esc(a.tenantName) + ' • ' : '') + esc(H.dateTimeAr(a.at)) + '</div></div>';
        }).join('') : H.empty('لا سجل بعد')) + '</div></div>';
      return;
    }

    if (view === 'tenants') {
      v.innerHTML = H.loading('table');
      var tdata = await H.apiGet('/api/tenants');
      var rows = tdata.items.map(function (x) {
        return '<tr><td><span class="logo" style="background:' + esc(x.theme.brand) + ';width:28px;height:28px;display:inline-grid;vertical-align:middle">' + esc(x.theme.logo) + '</span> <b>' + esc(x.name) + '</b></td>' +
          '<td>' + esc((H.PRESETS[x.type] || {}).label || x.type) + '</td>' +
          '<td>' + esc(x.limits.label) + '</td>' +
          '<td><span class="badge ' + (x.status === 'suspended' ? 'bad' : (x.status === 'trial' ? 'warn' : 'ok')) + '">' + statusLabel[x.status] + '</span></td>' +
          '<td><span class="code-chip">' + esc(x.codePrefix || '—') + '</span></td>' +
          '<td>' + esc(x.currency) + '</td>' +
          '<td class="row"><button class="btn ghost small" data-action="select-tenant" data-id="' + x.id + '">تحديد</button>' +
          '<button class="btn ghost small" data-action="edit-tenant" data-id="' + x.id + '">تعديل</button>' +
          '<button class="btn ghost small" data-action="toggle-sub" data-id="' + x.id + '" data-status="' + x.status + '">' + (x.status === 'suspended' ? 'إعادة تفعيل' : 'إيقاف الاشتراك') + '</button></td></tr>';
      }).join('');
      v.innerHTML =
        '<div class="card">' + (rows ? H.tableWrap('<table><tr><th>النشاط</th><th>النوع</th><th>الباقة</th><th>الحالة</th><th>بادئة العضوية</th><th>العملة</th><th></th></tr>' + rows + '</table>') : H.empty('لا أنشطة')) + '</div>' +
        '<h2 class="section">إنشاء نشاط جديد' + H.info('نشاط منعزل تماماً: مديره وهويته وبياناته وعملاؤه لا يراهم غيره') + '</h2><div class="card">' +
        '<form id="tenantForm"><div class="fields">' +
        '<div><label>اسم النشاط</label><input name="name" required></div>' +
        '<div><label>نوع النشاط</label><select name="type">' + Object.entries(H.PRESETS).map(function (e) { return '<option value="' + e[0] + '">' + esc(e[1].label) + '</option>'; }).join('') + '</select></div>' +
        '<div><label>الباقة</label><select name="plan">' + Object.entries(H.PLANS).map(function (e) { return '<option value="' + e[0] + '">' + esc(e[1].label) + ' — ' + H.fmt(e[1].customers) + ' عميل / ' + e[1].staff + ' موظف</option>'; }).join('') + '</select></div>' +
        '<div><label>اسم المدير</label><input name="managerName" required></div>' +
        '<div><label>بريد المدير</label><input name="managerEmail" type="email" required></div>' +
        '<div><label>كلمة مرور المدير (6+ أحرف، تُجزّأ)</label><input name="managerPassword" type="password" value="123456" required minlength="6"></div>' +
        '<div><label>نسبة النقاط %</label><input name="percent" type="number" step="any" min="0" max="100" value="2"></div>' +
        '<div><label>العملة</label><input name="currency" value="ر.س" maxlength="6"></div>' +
        '</div><button class="btn small" type="submit">إنشاء النشاط</button></form></div>';
      $('#tenantForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        var f = new FormData(e.target), body = {};
        f.forEach(function (val, k) { body[k] = val; });
        body.percent = H.num(body.percent, 2);
        var r = await H.guard(function () { return H.apiPost('/api/tenants', body); });
        if (r) {
          H.ui.selectedTenantId = r.tenant.id;
          H.toast('أُنشئ النشاط — بادئة عضويته: ' + (r.tenant.codePrefix || ''), 'success');
          H._tenantsCache = null;
          H.render();
        }
      });
      return;
    }

    if (view === 'services') {
      v.innerHTML = H.loading('table');
      if (!H.ui.selectedTenantId) { v.innerHTML = H.empty('اختر نشاطاً من الشريط العلوي أولاً'); return; }
      var tenants = (await H.apiGet('/api/tenants')).items;
      var t = tenants.find(function (x) { return x.id === H.ui.selectedTenantId; });
      if (!t) { v.innerHTML = H.empty('النشاط المحدد غير موجود'); return; }
      v.innerHTML = '<div class="card"><h3 style="margin-top:0">خدمات: ' + esc(t.name) + H.info('إيقاف خدمة يجمّد استخدامها ولا يحذف الأرصدة؛ إعادة التفعيل تعيدها كما هي') + '</h3>' +
        Object.entries(H.SERVICES).map(function (e) {
          var on = !!t.services[e[0]];
          return '<div class="row row-between" style="border-bottom:1px solid var(--border);padding:11px 0">' +
            '<div><b>' + esc(e[1]) + '</b><div class="muted">' + esc(H.SERVICE_INFO[e[0]] || '') + '</div></div><span class="row"><span class="badge ' + (on ? 'ok' : 'bad') + '" data-srv-badge="' + e[0] + '">' + (on ? 'مفعّلة' : 'موقوفة') + '</span>' +
            '<label class="switch" aria-label="' + esc(e[1]) + '"><input type="checkbox" data-change="toggle-service" data-key="' + e[0] + '"' + (on ? ' checked' : '') + '><i></i></label></span></div>';
        }).join('') + '</div>';
      return;
    }

    if (view === 'identity') {
      v.innerHTML = H.loading('dashboard');
      if (!H.ui.selectedTenantId) { v.innerHTML = H.empty('اختر نشاطاً من الشريط العلوي أولاً'); return; }
      var tenants2 = (await H.apiGet('/api/tenants')).items;
      var t2 = tenants2.find(function (x) { return x.id === H.ui.selectedTenantId; });
      if (!t2) { v.innerHTML = H.empty('النشاط المحدد غير موجود'); return; }
      var th = t2.theme;
      var opt = function (val, cur, label) { return '<option value="' + val + '"' + (val === String(cur) ? ' selected' : '') + '>' + label + '</option>'; };
      v.innerHTML =
        '<div class="grid2"><div class="card"><h3 style="margin-top:0">هوية: ' + esc(t2.name) + H.info('تُطبق على هذا النشاط وحده في بوابتي الإدارة وتطبيق العميل فور الحفظ') + '</h3>' +
        '<form id="idForm"><div class="fields">' +
        '<div><label>قالب النشاط</label><select name="type" id="idType">' + Object.entries(H.PRESETS).map(function (e) { return opt(e[0], t2.type, esc(e[1].label)); }).join('') + '</select></div>' +
        '<div><label>اسم النشاط</label><input name="brandName" value="' + esc(th.brandName) + '"></div>' +
        '<div><label>الشعار النصي</label><input name="logo" maxlength="2" value="' + esc(th.logo) + '"></div>' +
        '<div><label>لون الهوية الثابت</label><input name="brand" type="color" value="' + esc(th.brand) + '"></div>' +
        '<div><label>اللون الثانوي</label><input name="brand2" type="color" value="' + esc(th.brand2) + '"></div>' +
        '<div><label>العملة</label><input name="currency" value="' + esc(t2.currency) + '" maxlength="6"></div>' +
        '<div><label>بادئة أرقام العضوية (ثابتة)</label><input value="' + esc(t2.codePrefix || '') + '" disabled dir="ltr" style="text-align:left"><span class="small-note">تُبنى منها بطاقات QR/الباركود لعملاء هذا النشاط</span></div>' +
        '<div><label>أسلوب القالب</label><select name="template">' + opt('flat', th.template, 'مسطح نظيف') + opt('glass', th.template, 'متوازن') + opt('dark', th.template, 'داكن') + '</select></div>' +
        '<div><label>السيدبار</label><select name="sidebar">' + opt('light', th.sidebar, 'فاتح') + opt('dark', th.sidebar, 'داكن') + opt('glass', th.sidebar, 'سيدبار السطح') + '</select></div>' +
        '<div><label>الخلفية</label><select name="bg">' + opt('light', th.bg, 'فاتحة') + opt('dark', th.bg, 'داكنة') + '</select></div>' +
        '<div><label>استدارة البطاقات</label><input name="radius" type="number" min="0" max="24" value="' + esc(th.radius) + '"></div>' +
        '<div><label>الكثافة</label><select name="density">' + opt('comfortable', th.density, 'مريحة') + opt('compact', th.density, 'مضغوطة') + '</select></div>' +
        '<div><label>حجم الخط</label><input name="font" type="number" step="0.5" min="13" max="19" value="' + esc(th.font) + '"></div>' +
        '</div><div class="row"><button type="submit" class="btn small">تطبيق على هذا النشاط</button>' +
        '<button type="button" class="btn ghost small" data-action="reset-identity">إعادة للألوان الافتراضية للقالب</button></div></form></div>' +
        '<div class="card"><h3 style="margin-top:0">معاينة حية (بلون ثابت وحدود نظيفة)</h3><div id="idPreview"></div></div></div>';
      var form = $('#idForm');
      var preview = function () {
        var f = new FormData(form);
        var p = $('#idPreview'); if (!p) return;
        var dark = f.get('bg') === 'dark' || f.get('template') === 'dark';
        var surf = dark ? '#162032' : '#ffffff';
        var bg = dark ? '#0f172a' : '#f5f7f9';
        var border = dark ? 'rgba(255,255,255,0.1)' : '#e5e7eb';
        p.innerHTML = '<div style="border:1px solid ' + border + ';border-radius:' + H.num(f.get('radius'), 14) + 'px;padding:16px;background:' + bg + ';color:' + (dark ? '#eef3f7' : '#17202a') + ';font-size:' + H.num(f.get('font'), 15) + 'px">' +
          '<div class="row"><span class="logo" style="background:' + esc(f.get('brand')) + '">' + esc(f.get('logo') || 'و') + '</span><b>' + esc(f.get('brandName')) + '</b></div>' +
          '<div style="display:grid;grid-template-columns:110px 1fr;gap:12px;margin-top:14px">' +
          '<div style="background:' + (f.get('sidebar') === 'dark' ? '#17202a' : surf) + ';border:1px solid ' + border + ';border-radius:' + H.num(f.get('radius'), 14) + 'px;padding:12px;color:' + (f.get('sidebar') === 'dark' ? '#fff' : 'inherit') + '">نظرة عامة<br><b style="color:' + esc(f.get('brand')) + '">العملاء</b><br>الجوائز</div>' +
          '<div style="background:' + surf + ';border:1px solid ' + border + ';border-radius:' + H.num(f.get('radius'), 14) + 'px;padding:14px"><span class="muted">مبيعات 30 يوم</span><div style="font-size:28px;font-weight:700;margin:4px 0">11,125 ' + esc(f.get('currency') || 'ر.س') + '</div>' +
          '<button type="button" class="btn small" style="background:' + esc(f.get('brand')) + ';border-color:' + esc(f.get('brand')) + '">إجراء أساسي</button></div></div></div>';
      };
      form.addEventListener('input', preview);
      $('#idType').addEventListener('change', function () {
        var preset = H.PRESETS[this.value];
        if (preset) { form.brand.value = preset.brand; form.brand2.value = preset.brand2; preview(); }
      });
      preview();
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        var f = new FormData(form);
        var theme = {
          logo: f.get('logo') || 'و', brand: f.get('brand'), brand2: f.get('brand2'),
          template: f.get('template'), sidebar: f.get('sidebar'), bg: f.get('bg'),
          radius: H.num(f.get('radius'), 14), density: f.get('density'), font: H.num(f.get('font'), 15),
          brandName: f.get('brandName'),
        };
        var r = await H.guard(function () {
          return H.apiPatch('/api/tenants/' + t2.id + '/identity', {
            name: f.get('brandName'), type: f.get('type'), currency: f.get('currency'), theme: theme,
          });
        }, 'طُبقت الهوية على ' + (f.get('brandName') || 'النشاط') + ' وحده');
        if (r) H.render();
      });
      return;
    }

    if (view === 'staff') {
      v.innerHTML = H.loading('table');
      if (!H.ui.selectedTenantId) { v.innerHTML = H.empty('اختر نشاطاً من الشريط العلوي أولاً'); return; }
      var sdata = await H.apiGet('/api/staff?tenantId=' + H.ui.selectedTenantId);
      var t3 = (await H.apiGet('/api/tenants')).items.find(function (x) { return x.id === H.ui.selectedTenantId; });
      var rows3 = sdata.items.map(function (x) {
        var perms = Object.entries(x.perms || {}).filter(function (p) { return p[1]; })
          .map(function (p) { return '<span class="badge flatb perm-chip">' + esc(H.PERM_LABELS[p[0]] || p[0]) + '</span>'; }).join(' ');
        return '<tr><td>' + H.truncSpan(x.name) + '</td><td dir="ltr" style="text-align:right">' + esc(x.email) + '</td>' +
          '<td>' + (x.role === 'manager' ? 'مدير' : 'كاشير') + '</td><td>' + (perms || '—') + '</td>' +
          '<td><span class="badge ' + (x.active ? 'ok' : 'bad') + '">' + (x.active ? 'مفعّل' : 'معطّل') + '</span></td>' +
          '<td class="row"><button class="btn ghost small" data-action="edit-staff" data-id="' + x.id + '">تعديل</button>' +
          '<button class="btn ghost small" data-action="reset-staff-pass" data-id="' + x.id + '">كلمة مرور</button>' +
          '<button class="btn ghost small" data-action="toggle-staff" data-id="' + x.id + '" data-active="' + (x.active ? 1 : 0) + '">' + (x.active ? 'تعطيل' : 'تفعيل') + '</button>' +
          '<button class="btn danger small" data-action="delete-staff" data-id="' + x.id + '">حذف</button></td></tr>';
      }).join('');
      v.innerHTML = '<div class="card"><h3 style="margin-top:0">موظفو: ' + esc(t3 ? t3.name : '') + '</h3>' +
        '<form id="staffForm"><input type="hidden" name="id"><div class="fields">' +
        '<div><label>الاسم</label><input name="name" required></div>' +
        '<div><label>البريد</label><input name="email" type="email" required></div>' +
        '<div><label>الدور</label><select name="role"><option value="manager">مدير</option><option value="staff">موظف/كاشير</option></select></div>' +
        '<div id="staffPassWrap"><label>كلمة المرور (عند الإنشاء)</label><input name="password" type="password" value="123456" minlength="6"></div>' +
        Object.entries(H.PERM_LABELS).map(function (p) {
          return '<div><label>' + esc(p[1]) + '</label><input type="checkbox" name="perm_' + p[0] + '" checked style="width:auto"></div>';
        }).join('') +
        '</div><div class="row"><button class="btn small" type="submit">حفظ الموظف</button>' +
        '<button type="button" class="btn ghost small" data-action="staff-cancel-edit">إلغاء التعديل</button></div></form></div>' +
        '<div class="card mt">' + (rows3 ? H.tableWrap('<table><tr><th>الاسم</th><th>البريد</th><th>الدور</th><th>الصلاحيات</th><th>الحالة</th><th></th></tr>' + rows3 + '</table>') : H.empty('لا موظفين')) + '</div>';
      $('#staffForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        var f = e.target;
        var perms = {};
        Object.keys(H.PERM_LABELS).forEach(function (k) { perms[k] = !!f['perm_' + k].checked; });
        var body = {
          name: f.name.value, email: f.email.value, role: f.role.value, perms: perms,
        };
        var r;
        if (f.id.value) {
          r = await H.guard(function () { return H.apiPatch('/api/staff/' + f.id.value, body); }, 'حُدّث الموظف');
        } else {
          body.tenantId = H.ui.selectedTenantId;
          body.password = f.password.value;
          r = await H.guard(function () { return H.apiPost('/api/staff', body); }, 'أُنشئ الموظف');
        }
        if (r) H.render();
      });
      return;
    }

    if (view === 'audit') {
      v.innerHTML = H.loading('table');
      var q = encodeURIComponent(H.ui.auditQuery || '');
      var at = encodeURIComponent(H.ui.auditTenant || 'all');
      var adata = await H.apiGet('/api/audit?tenantId=' + at + '&q=' + q + '&limit=150');
      var arows = adata.items.map(function (a) {
        return '<tr><td>' + esc(a.action) + '</td><td>' + H.truncSpan(a.details) + '</td>' +
          '<td>' + esc(a.tenantName || 'المنصة') + '</td><td>' + esc(a.actor || '') + '</td><td>' + esc(H.dateTimeAr(a.at)) + '</td></tr>';
      }).join('');
      v.innerHTML = '<div class="card"><div class="row mb">' +
        '<input id="auditQ" placeholder="ابحث في الإجراءات…" value="' + esc(H.ui.auditQuery) + '" style="flex:1">' +
        '<select id="auditTenantSel" style="width:auto"><option value="all">كل الأنشطة</option>' +
        adata.tenants.map(function (t) { return '<option value="' + t.id + '"' + (String(H.ui.auditTenant) === String(t.id) ? ' selected' : '') + '>' + esc(t.name) + '</option>'; }).join('') + '</select>' +
        '<button class="btn ghost small" data-action="audit-export">تصدير CSV</button></div>' +
        (arows ? H.tableWrap('<table><tr><th>الإجراء</th><th>التفاصيل</th><th>النشاط</th><th>المنفذ</th><th>التاريخ</th></tr>' + arows + '</table>') : H.empty('لا سجل مطابق')) + '</div>';
      H._auditItems = adata.items;
      var debounce = null;
      $('#auditQ').addEventListener('input', function () {
        clearTimeout(debounce);
        var val = this.value;
        debounce = setTimeout(function () { H.ui.auditQuery = val; H.render(); }, 350);
      });
      $('#auditTenantSel').addEventListener('change', function () { H.ui.auditTenant = this.value; H.render(); });
      return;
    }

    if (view === 'connection') {
      v.innerHTML =
        '<div class="card"><h3 style="margin-top:0">فصل الروابط والوجهات</h3><div class="grid3">' +
        [
          ['بوابة المهندس', '/engineer', 'جلسة مستقلة (hs_token_engineer)'],
          ['بوابة إدارة النشاط', '/manager', 'جلسة مستقلة (hs_token_manager)'],
          ['تطبيق العميل', '/customer', 'جلسة مستقلة (hs_token_customer)'],
        ].map(function (x) {
          return '<a href="' + x[1] + '" data-route="' + x[1] + '" class="card interactive metric" style="color:inherit">' +
            '<div class="value" style="font-size:17px">' + esc(x[0]) + '</div>' +
            '<span class="code-chip" dir="ltr">' + x[1] + '</span>' +
            '<span class="muted" style="margin-top:4px">' + esc(x[2]) + '</span></a>';
        }).join('') + '</div>' +
        '<div class="center" style="font-size:24px;margin:10px" aria-hidden="true">⇕</div>' +
        '<div class="card metric center"><div class="value" style="font-size:18px">Python API — <span dir="ltr">/api/…</span> (Auth + عزل الأنشطة + صلاحيات على الخادم)</div></div>' +
        '<div class="center" style="font-size:24px;margin:10px" aria-hidden="true">⇕</div>' +
        '<div class="card metric center"><div class="value" style="font-size:18px">SQLite — قاعدة واحدة، كل استعلام مقيد بـ tenant_id</div>' +
        '<span class="muted">كلمات المرور PBKDF2، الجلسات Tokens مجزأة، OTP بـ3 محاولات كحد أقصى وصلاحية 5 دقائق</span></div>' +
        '<div class="divider"></div>' +
        '<h3>النسخ الاحتياطي والاستعادة</h3><div class="row mb">' +
        '<button class="btn small" data-action="backup-export">تصدير نسخة JSON</button>' +
        '<button class="btn danger small" data-action="backup-reset">تصفير البيانات التجريبية</button></div>' +
        '<div id="backupUploadZone"></div>' +
        '<p class="small-note" style="margin-top:10px">الاستيراد يستبدل كل البيانات الحالية (بعد تأكيد) ويبطل الجلسات. التصدير لا يشمل الجلسات ولا رموز OTP.</p></div>';

      H.createUploadWidget({
        container: '#backupUploadZone',
        accept: '.json,application/json',
        multiple: false,
        title: 'اسحب ملف النسخة الاحتياطية JSON وأفلته هنا للاستيراد',
        hint: 'تظهر معاينة تفاصيل الملف عند التمرير مع شريط تقدم فعلي وإمكانية الاستئناف',
        onProcessFile: async function (file, ctrl) {
          ctrl.setProgress(25, Math.round(file.size * 0.25), 'جارٍ قراءة وتحليل ملف JSON…');
          var text = await file.text();
          if (ctrl.isCanceled()) return;
          var parsed = JSON.parse(text);
          var tables = parsed.tables ? parsed.tables : parsed;
          if (!tables || typeof tables !== 'object') throw new Error('بنية ملف JSON غير صالحة');
          var tableCount = Object.keys(tables).length;
          ctrl.setMeta(tableCount + ' جدول');
          ctrl.setProgress(60, Math.round(file.size * 0.6), 'بانتظار تأكيد الاستبدال…');
          var runImport = async function () {
            if (ctrl.isCanceled()) return;
            var ok = await H.confirmAction({
              title: 'استيراد نسخة احتياطية؟',
              body: 'سيتم استبدال كل البيانات الحالية بمحتوى «' + file.name + '» (' + tableCount + ' جدول). تأكد أنك صدّرت نسخة احتياطية أولاً.',
              confirmLabel: 'استبدال البيانات', danger: true,
            });
            if (!ok) {
              ctrl.pause('تم تعليق الاستيراد عند 60% — اضغط استئناف للمتابعة', runImport);
              return;
            }
            ctrl.setProgress(85, Math.round(file.size * 0.85), 'جارٍ الكتابة إلى SQLite…');
            await H.api('POST', '/api/backup/import', { tables: tables });
            ctrl.done('تم استيراد ' + tableCount + ' جدول بنجاح — سجّل دخولك من جديد');
            H.toast('تم استيراد النسخة الاحتياطية — سجّل دخولك من جديد', 'success');
            H.setToken('', 'engineer'); H.me = null;
            setTimeout(function () { H.navigate('/engineer/login'); }, 700);
          };
          await runImport();
        },
      });
      return;
    }
  };

  /* ---------------- إجراءات ---------------- */
  H.onAction('select-tenant', function (d) {
    H.ui.selectedTenantId = +d.id;
    H.toast('حُدّد النشاط — ستُطبق التعديلات التي تلي عليه');
    H.render();
  });
  H.onAction('toggle-sub', async function (d) {
    var next = d.status === 'suspended' ? 'active' : 'suspended';
    var ok = await H.confirmAction({
      title: next === 'suspended' ? 'إيقاف اشتراك النشاط؟' : 'إعادة تفعيل النشاط؟',
      body: next === 'suspended' ? 'سيُمنع دخول موظفي النشاط وعملائه من التطبيق حتى إعادة التفعيل. البيانات لا تُحذف.' : 'سيعود النشاط متاحاً لموظفيه وعملائه.',
      confirmLabel: next === 'suspended' ? 'إيقاف الاشتراك' : 'إعادة التفعيل', danger: next === 'suspended',
    });
    if (!ok) return;
    await H.guard(function () { return H.apiPatch('/api/tenants/' + d.id, { status: next }); }, 'تم تحديث حالة الاشتراك');
    H.render();
  });
  H.onAction('edit-tenant', async function (d) {
    var tenants = (await H.apiGet('/api/tenants')).items;
    var t = tenants.find(function (x) { return x.id === +d.id; });
    if (!t) return;
    var vals = await H.formModal({
      title: 'تعديل النشاط', submitLabel: 'حفظ',
      fields: [
        { name: 'name', label: 'اسم النشاط', value: t.name, required: true },
        { name: 'type', label: 'النوع', type: 'select', value: t.type, options: Object.entries(H.PRESETS).map(function (e) { return [e[0], e[1].label]; }) },
        { name: 'plan', label: 'الباقة', type: 'select', value: t.plan, options: Object.entries(H.PLANS).map(function (e) { return [e[0], e[1].label + ' — ' + H.fmt(e[1].customers) + ' عميل']; }) },
        { name: 'status', label: 'الحالة', type: 'select', value: t.status, options: [['active', 'نشط'], ['trial', 'تجريبي'], ['suspended', 'موقوف']] },
        { name: 'currency', label: 'العملة', value: t.currency },
      ],
    });
    if (!vals) return;
    await H.guard(function () { return H.apiPatch('/api/tenants/' + d.id, vals); }, 'حُدّث النشاط');
    H.render();
  });
  H.onAction('toggle-service', async function (d, el) {
    var on = el.checked;
    if (!on) {
      var ok = await H.confirmAction({
        title: 'إيقاف خدمة؟', body: 'سيتم تجميد «' + H.SERVICES[d.key] + '» فوراً لهذا النشاط (الأرصدة محفوظة).',
        confirmLabel: 'إيقاف الخدمة', danger: true,
      });
      if (!ok) { el.checked = true; return; }
    }
    /* Optimistic UI: تحديث الشارة فوراً مع تراجع عند الفشل */
    var badge = H.$('[data-srv-badge="' + d.key + '"]');
    if (badge) {
      badge.className = 'badge ' + (on ? 'ok' : 'bad');
      badge.textContent = on ? 'مفعّلة' : 'موقوفة';
    }
    var r = await H.guard(function () {
      return H.apiPatch('/api/tenants/' + H.ui.selectedTenantId + '/services', { key: d.key, value: on });
    }, on ? 'فُعّلت الخدمة' : 'أُوقفت الخدمة');
    if (!r) {
      el.checked = !on;
      if (badge) {
        badge.className = 'badge ' + (!on ? 'ok' : 'bad');
        badge.textContent = !on ? 'مفعّلة' : 'موقوفة';
      }
    }
  });
  H.onAction('reset-identity', async function () {
    if (!(await H.confirmAction({ title: 'إعادة الألوان؟', body: 'ستعود ألوان وشعار النشاط المحدد إلى افتراضي قالب نوعه. بقية إعدادات الهوية (الاسم/العملة) تبقى.', confirmLabel: 'إعادة' }))) return;
    var tenants = (await H.apiGet('/api/tenants')).items;
    var t = tenants.find(function (x) { return x.id === H.ui.selectedTenantId; });
    if (!t) return;
    var preset = H.PRESETS[t.type] || H.PRESETS.general;
    await H.guard(function () {
      return H.apiPatch('/api/tenants/' + t.id + '/identity', {
        name: t.name, type: t.type, currency: t.currency,
        theme: { brand: preset.brand, brand2: preset.brand2, logo: (t.name.trim()[0] || 'و') },
      });
    }, 'أُعيدت الألوان الافتراضية');
    H.render();
  });
  H.onAction('edit-staff', async function (d) {
    var data = await H.apiGet('/api/staff?tenantId=' + H.ui.selectedTenantId);
    var x = data.items.find(function (u) { return u.id === +d.id; });
    if (!x) return;
    var f = $('#staffForm');
    if (!f) return;
    f.id.value = x.id; f.name.value = x.name; f.email.value = x.email; f.role.value = x.role;
    Object.keys(H.PERM_LABELS).forEach(function (k) { f['perm_' + k].checked = !!x.perms[k]; });
    var wrap = $('#staffPassWrap'); if (wrap) wrap.classList.add('hidden');
    f.scrollIntoView({ behavior: 'smooth' });
  });
  H.onAction('staff-cancel-edit', function () {
    var f = $('#staffForm'); if (!f) return;
    f.reset(); f.id.value = '';
    var wrap = $('#staffPassWrap'); if (wrap) wrap.classList.remove('hidden');
  });
  H.onAction('toggle-staff', async function (d) {
    var next = d.active !== '1';
    if (!next && !(await H.confirmAction({ title: 'تعطيل الموظف؟', body: 'سيُمنع من الدخول فوراً وتنتهي جلساته الحالية.', confirmLabel: 'تعطيل', danger: true }))) return;
    await H.guard(function () { return H.apiPatch('/api/staff/' + d.id, { active: next }); }, next ? 'فُعّل الموظف' : 'عُطّل الموظف');
    H.render();
  });
  H.onAction('reset-staff-pass', async function (d) {
    var vals = await H.formModal({
      title: 'كلمة مرور جديدة', submitLabel: 'تعيين',
      fields: [{ name: 'password', label: 'كلمة المرور الجديدة (6+ أحرف)', type: 'password', required: true }],
    });
    if (!vals) return;
    await H.guard(function () { return H.apiPost('/api/staff/' + d.id + '/reset-password', vals); }, 'عُيّنت كلمة المرور');
  });
  H.onAction('delete-staff', async function (d) {
    if (!(await H.confirmAction({ title: 'حذف الموظف؟', body: 'سيُحذف حسابه نهائياً وتنتهي جلساته. لا يمكن حذفه إن كان آخر مدير مفعّل في النشاط.', confirmLabel: 'حذف نهائي', danger: true }))) return;
    await H.guard(function () { return H.apiDelete('/api/staff/' + d.id); }, 'حُذف الموظف');
    H.render();
  });
  H.onAction('audit-export', function () {
    var rows = (H._auditItems || []).map(function (a) { return [a.action, a.details, a.tenantName, a.actor, a.at]; });
    H.download('audit.csv', H.csv([['الإجراء', 'التفاصيل', 'النشاط', 'المنفذ', 'التاريخ']].concat(rows)), 'text/csv;charset=utf-8');
  });
  H.onAction('backup-export', async function () {
    var data = await H.guard(function () { return H.apiGet('/api/backup/export'); });
    if (data) H.download('loyalty-backup.json', JSON.stringify(data), 'application/json');
  });
  H.onAction('backup-reset', async function () {
    if (!(await H.confirmAction({ title: 'تصفير كل البيانات؟', body: 'ستُستبدل كل البيانات الحالية بالبيانات التجريبية الافتراضية. صدّر نسخة احتياطية أولاً إن أردت الاحتفاظ بشيء.', confirmLabel: 'تصفير نهائي', danger: true }))) return;
    await H.guard(function () { return H.apiPost('/api/backup/reset-seed', {}); }, 'تم التصفير');
    H.setToken('', 'engineer'); H.me = null;
    setTimeout(function () { H.navigate('/engineer/login'); }, 500);
  });
})();
