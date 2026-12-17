/* auth.js — شاشات الدخول المفصولة بالمسارات (مهندس/إدارة/عميل) عبر Python API. */
(function () {
  'use strict';
  var H = window.H, $ = H.$, esc = H.esc;
  var otpState = null; // {phone, expiresAt}

  function shellLogin(html) {
    H.me = null;
    $('#app').style.display = 'none';
    var bn = $('#bottomnav'); if (bn) bn.style.display = '';
    $('#loginWrap').style.display = 'grid';
    document.body.classList.remove('customer', 'dark', 'flat');
    document.documentElement.style.cssText = '';
    $('#loginBox').innerHTML = html;
  }

  function portalCard(portal, title, desc) {
    var hasSession = !!(H.getToken && H.getToken(portal));
    return '<a class="portal-card" href="/' + portal + '" data-route="/' + portal + '">' +
      '<div class="row row-between"><b>' + esc(title) + '</b>' +
      (hasSession ? '<span class="badge ok">جلسة نشطة</span>' : '<span class="badge flatb">/' + portal + '</span>') +
      '</div><div class="muted" style="margin-top:4px">' + esc(desc) + '</div></a>';
  }

  H.showLogin = function (portal, opts) {
    opts = opts || {};
    if (!portal) {
      H.activePortal = null;
      if (!opts.keepUrl && H.syncUrl) H.syncUrl('/', !!opts.replaceUrl);
      shellLogin(
        '<div class="brand"><span class="logo">و</span>منصة الولاء <span class="badge flatb">روابط ووجهات مفصولة</span></div>' +
        '<h1 style="margin:12px 0 4px">اختر الوجهة</h1>' +
        '<p class="muted" style="margin:0 0 8px">كل بوابة لها رابط مستقل وجلسة مستقلة — يمكنك فتح كل بوابة في تبويب منفصل.</p>' +
        portalCard('engineer', 'الإدارة العليا (المهندس)', 'الأنشطة والخدمات والهوية والموظفون والتدقيق') +
        portalCard('manager', 'بوابة إدارة النشاط', 'العملاء والعمليات والمسح والجوائز والحملات والتقارير') +
        portalCard('customer', 'تطبيق العميل', 'عضوياتك ومحفظتك وبطاقة QR والباركود ومكافآتك') +
        (location.protocol === 'file:'
          ? '<div class="card" style="margin-top:14px;border-inline-start:4px solid var(--warn)"><b>تنبيه:</b> فتحت هذه الصفحة كملف مباشرة، لذلك لا يمكنها الاتصال بالخادم. أغلقها ثم شغّل <b>run.bat</b> وسيفتح لك المتصفح على عنوان الخادم الصحيح تلقائياً.</div>'
          : '') +
        '<div style="height:14px"></div><p class="small-note">البيانات على خادم Python المحلي (SQLite). كلمة المرور التجريبية للجميع: 123456 — تُجزّأ على الخادم ولا تُحفظ هنا.</p>'
      );
      return;
    }

    H.usePortalToken && H.usePortalToken(portal);
    if (!opts.keepUrl && H.syncUrl) H.syncUrl('/' + portal + '/login', !!opts.replaceUrl);

    if (portal === 'customer') {
      shellLogin(
        '<div class="brand"><span class="logo">و</span>تطبيق العميل <span class="badge flatb">/customer</span></div><h1>دخول العميل</h1>' +
        '<form id="otpForm"><label>رقم الجوال' + H.info('جرّب 0555000101 — رمز OTP التجريبي يظهر على الشاشة في الوضع المحلي فقط') + '</label>' +
        '<input id="otpPhone" value="0555000101" required inputmode="tel" autocomplete="tel">' +
        '<div id="otpWrap" class="hidden" style="margin-top:11px"><label>رمز التحقق (6 أرقام، صالح 5 دقائق)</label><input id="otpCode" inputmode="numeric" autocomplete="one-time-code"></div>' +
        '<div style="height:14px"></div><button class="btn btn-block" id="otpBtn" type="submit">إرسال رمز التحقق</button>' +
        '<p class="muted" id="otpHint"></p></form>' +
        '<div style="height:10px"></div><a class="btn ghost small" href="/" data-route="/">كل البوابات</a>'
      );
      $('#otpForm').addEventListener('submit', onOtpSubmit);
      return;
    }

    var isEng = portal === 'engineer';
    var demos = isEng
      ? [['engineer@loyalty.local', 'المهندس']]
      : [['manager@loyalty.local', 'مدير النخبة'], ['dar@loyalty.local', 'مدير الدار'],
         ['lamsa@loyalty.local', 'مديرة لمسة'], ['cashier@loyalty.local', 'كاشير النخبة']];
    shellLogin(
      '<div class="brand"><span class="logo">و</span>' + (isEng ? 'الإدارة العليا (المهندس)' : 'بوابة إدارة النشاط') +
      ' <span class="badge flatb">/' + portal + '</span></div><h1>تسجيل الدخول</h1>' +
      '<form id="loginForm"><label>البريد الإلكتروني</label><input id="email" type="email" required autocomplete="username">' +
      '<div style="height:11px"></div><label>كلمة المرور</label>' +
      '<div class="row" style="flex-wrap:nowrap"><input id="pass" type="password" required autocomplete="current-password" class="grow">' +
      '<button type="button" class="btn ghost small" data-action="toggle-pass" aria-label="إظهار كلمة المرور">إظهار</button></div>' +
      '<div style="height:14px"></div><button class="btn btn-block" type="submit">دخول</button></form>' +
      '<div style="height:14px"></div><span class="muted">حسابات تجريبية — كلمة المرور 123456</span>' +
      '<div class="row" style="margin-top:8px">' + demos.map(function (d) {
        return '<button type="button" class="btn ghost small" data-action="demo-fill" data-email="' + esc(d[0]) + '">' + esc(d[1]) + '</button>';
      }).join('') + '</div>' +
      '<div style="height:12px"></div><a class="btn ghost small" href="/" data-route="/">كل البوابات</a>'
    );
    $('#loginForm').addEventListener('submit', function (e) { onLogin(e, portal); });
  };

  async function onLogin(e, portal) {
    e.preventDefault();
    var email = $('#email').value.trim().toLowerCase();
    var password = $('#pass').value;
    var btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      var data = await H.api('POST', '/api/auth/login', { portal: portal, email: email, password: password });
      H.activePortal = portal;
      H.setToken(data.token, portal);
      H.me = data.me;
      H.enterApp({ view: H.ui.intendedView });
      H.ui.intendedView = null;
    } catch (err) {
      H.toast(err.message, 'error');
      btn.disabled = false;
    }
  }

  async function requestOtp(phone) {
    var data = await H.api('POST', '/api/auth/otp/request', { phone: phone });
    otpState = { phone: phone, expiresAt: Date.now() + (data.expiresInSec || 300) * 1000 };
    $('#otpWrap').classList.remove('hidden');
    $('#otpBtn').textContent = 'دخول';
    $('#otpHint').textContent = 'وضع محلي تجريبي — رمزك: ' + data.demoCode + ' (في الإنتاج يصل SMS)';
    $('#otpCode').focus();
  }

  async function onOtpSubmit(e) {
    e.preventDefault();
    var phone = $('#otpPhone').value.trim();
    try {
      if (!otpState || otpState.phone !== phone || Date.now() > otpState.expiresAt) {
        await requestOtp(phone);
        return;
      }
      var data = await H.api('POST', '/api/auth/otp/verify', { phone: phone, code: $('#otpCode').value.trim() });
      otpState = null;
      H.activePortal = 'customer';
      H.setToken(data.token, 'customer');
      H.me = data.me;
      H.enterApp({ view: H.ui.intendedView });
      H.ui.intendedView = null;
    } catch (err) {
      H.toast(err.message, 'error');
    }
  }

  H.logout = async function () {
    var portal = H.activePortal || (H.me && H.me.kind);
    try { if (H.token) await H.api('POST', '/api/auth/logout', {}); } catch (e) { /* الجلسة ستنتهي محلياً */ }
    if (portal) H.setToken('', portal);
    H.me = null;
    H.ui.selCustomer = null;
    if (H.stopScan) H.stopScan();
    if (H.navigate) H.navigate(portal ? ('/' + portal + '/login') : '/');
    else H.showLogin(portal);
  };

  H.onAction('portal', function (d) { H.navigate('/' + d.portal); });
  H.onAction('portal-home', function () { H.navigate('/'); });
  H.onAction('demo-fill', function (d) {
    $('#email').value = d.email; $('#pass').value = '123456'; $('#pass').focus();
  });
  H.onAction('toggle-pass', function (d, el) {
    var p = $('#pass');
    var show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    el.textContent = show ? 'إخفاء' : 'إظهار';
  });
  H.onAction('logout', function () { H.logout(); });
})();
