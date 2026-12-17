/* auth.js — شاشات الدخول المفصولة بالمسارات (مهندس/إدارة/عميل) عبر Python API. */
(function () {
  'use strict';
  var H = window.H, $ = H.$, esc = H.esc;
  var otpState = null; // {phone, expiresAt}
  /* الميزات التجريبية (تعبئة 123456 ورمز OTP الظاهر) محلية فقط — تُعطَّل على أي نطاق عام */
  var IS_LOCAL = ['localhost', '127.0.0.1', ''].indexOf(location.hostname) !== -1;

  function shellLogin(html) {
    H.me = null;
    $('#app').style.display = 'none';
    var bn = $('#bottomnav'); if (bn) bn.style.display = '';
    $('#loginWrap').style.display = 'grid';
    document.body.classList.remove('customer', 'dark', 'flat');
    document.body.classList.add('login-gray');
    document.documentElement.style.cssText = '';
    $('#loginBox').innerHTML = html;
  }

  /* الرابط الرئيسي الوحيد (/): نموذج دخول موحّد واحد بلا أي اختيار بوابات.
     الخادم (portal=auto) يحدد نوع الحساب من دوره نفسه ويحوّله للوحته.
     الروابط المباشرة المفصولة ‎/engineer و‎/manager و‎/customer تبقى تعمل لمن لديه الرابط. */
  H.showLogin = function (portal, opts) {
    opts = opts || {};
    if (!portal) {
      H.activePortal = null;
      if (!opts.keepUrl && H.syncUrl) H.syncUrl('/', !!opts.replaceUrl);
      var activePortal = ['engineer', 'manager', 'customer'].find(function (p) {
        return !!(H.getToken && H.getToken(p));
      }) || null;
      if (activePortal && !opts.forceForm) {
        shellLogin(
          '<div class="brand"><span class="logo">و</span>منصة الولاء</div>' +
          '<h1>تسجيل الدخول</h1>' +
          '<p class="muted login-sub">لديك جلسة نشطة بالفعل.</p>' +
          '<button class="btn btn-block" data-action="continue-session" data-portal="' + activePortal + '">متابعة إلى لوحتك</button>' +
          '<div style="height:10px"></div><button type="button" class="btn ghost small" data-action="login-other">تسجيل الدخول بحساب آخر</button>'
        );
        return;
      }
      var demosAll = [
        ['engineer@loyalty.local', 'المهندس'],
        ['manager@loyalty.local', 'مدير النخبة'], ['dar@loyalty.local', 'مدير الدار'],
        ['lamsa@loyalty.local', 'مديرة لمسة'], ['cashier@loyalty.local', 'كاشير النخبة'],
      ];
      shellLogin(
        '<div class="brand"><span class="logo">و</span>منصة الولاء</div>' +
        '<h1>تسجيل الدخول</h1>' +
        '<p class="muted login-sub">للمدراء والموظفين ومهندس المنصة — سجّل بحسابك وسيتم تحويلك تلقائياً إلى لوحتك المناسبة.</p>' +
        '<form id="loginForm"><label>البريد الإلكتروني</label>' +
        '<input id="email" type="email" required autocomplete="username" placeholder="name@company.com" dir="ltr" style="text-align:left">' +
        '<div style="height:11px"></div><label>كلمة المرور</label>' +
        '<div class="row" style="flex-wrap:nowrap"><input id="pass" type="password" required autocomplete="current-password" class="grow" placeholder="كلمة المرور">' +
        '<button type="button" class="btn ghost small" data-action="toggle-pass" aria-label="إظهار كلمة المرور">إظهار</button></div>' +
        '<div id="loginError" class="login-error hidden" role="alert"></div>' +
        '<div style="height:14px"></div><button class="btn btn-block" type="submit">تسجيل الدخول</button></form>' +
        (location.protocol === 'file:'
          ? '<div class="card" style="margin-top:14px;border-inline-start:4px solid var(--warn)"><b>تنبيه:</b> فتحت هذه الصفحة كملف مباشرة، لذلك لا يمكنها الاتصال بالخادم. أغلقها ثم شغّل <b>run.bat</b> وسيفتح لك المتصفح على عنوان الخادم الصحيح تلقائياً.</div>'
          : '') +
        (IS_LOCAL
          ? '<div class="demo-box"><b>دخول تجريبي سريع:</b> اضغط اسم أي حساب بالأسفل وسيُملأ بريده وكلمة المرور <span class="code-chip">123456</span> تلقائياً — ثم اضغط «تسجيل الدخول».</div>' +
            '<div class="row" style="margin-top:10px">' + demosAll.map(function (d) {
              return '<button type="button" class="btn ghost small" data-action="demo-fill" data-email="' + esc(d[0]) + '">' + esc(d[1]) + ' — <span dir="ltr">' + esc(d[0]) + '</span></button>';
            }).join('') + '</div>'
          : '<div class="demo-box">هذه بيئة إنتاجية — سجّل دخولك ببيانات حسابك الفعلية.</div>')
      );
      $('#loginForm').addEventListener('submit', function (e) { onLogin(e, 'auto'); });
      setTimeout(function () { var e2 = document.querySelector('#email'); if (e2) e2.focus(); }, 50);
      return;
    }

    H.usePortalToken && H.usePortalToken(portal);
    if (!opts.keepUrl && H.syncUrl) H.syncUrl('/' + portal + '/login', !!opts.replaceUrl);

    if (portal === 'customer') {
      shellLogin(
        '<div class="brand"><span class="logo">و</span>تطبيق العميل</div><h1>دخول العميل</h1>' +
        '<p class="muted login-sub">الخطوة 1: أدخل رقم جوالك وسنرسل رمز تحقق. الخطوة 2: أدخل الرمز المكوّن من 6 أرقام للدخول فوراً إلى محفظتك وبطاقتك.</p>' +
        '<form id="otpForm"><label>رقم الجوال</label>' +
        '<input id="otpPhone" placeholder="05xxxxxxxx" required inputmode="tel" autocomplete="tel" dir="ltr" style="text-align:left">' +
        (IS_LOCAL ? '<div style="margin-top:8px"><button type="button" class="btn ghost small" data-action="otp-demo-fill">استخدام رقم الجوال التجريبي 0555000101</button></div>' : '') +
        '<div id="otpWrap" class="hidden" style="margin-top:11px"><label>رمز التحقق (6 أرقام — صالح لمدة 5 دقائق من إرساله)</label>' +
        '<input id="otpCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 أرقام" dir="ltr" style="text-align:left"></div>' +
        '<div id="otpError" class="login-error hidden" role="alert"></div>' +
        '<div style="height:14px"></div><button class="btn btn-block" id="otpBtn" type="submit">إرسال رمز التحقق</button>' +
        '<div id="otpHint"></div></form>' +
        (IS_LOCAL
          ? '<div class="demo-box">في الوضع المحلي التجريبي يظهر رمز التحقق داخل هذه الصفحة بعد الإرسال. في الإنتاج يصل الرمز برسالة SMS ولا يظهر هنا أبداً.</div>'
          : '') +
        '<div style="height:10px"></div><a class="btn ghost small" href="/" data-route="/">الصفحة الرئيسية</a>'
      );
      setTimeout(function () { var p = document.querySelector('#otpPhone'); if (p) p.focus(); }, 50);
      $('#otpForm').addEventListener('submit', onOtpSubmit);
      return;
    }

    var isEng = portal === 'engineer';
    var demos = isEng
      ? [['engineer@loyalty.local', 'المهندس']]
      : [['manager@loyalty.local', 'مدير النخبة'], ['dar@loyalty.local', 'مدير الدار'],
         ['lamsa@loyalty.local', 'مديرة لمسة'], ['cashier@loyalty.local', 'كاشير النخبة']];
    shellLogin(
      '<div class="brand"><span class="logo">و</span>' + (isEng ? 'الإدارة العليا (المهندس)' : 'بوابة إدارة النشاط') + '</div>' +
      '<h1>تسجيل الدخول</h1>' +
      '<p class="muted login-sub">' + (isEng
        ? 'من هنا تدير المنصة كاملة: الأنشطة والخدمات والهويات والموظفون والتدقيق.'
        : 'من هنا تدير نشاطك التجاري: العملاء والعمليات والجوائز والتقارير.') + '</p>' +
      '<form id="loginForm"><label>البريد الإلكتروني</label>' +
      '<input id="email" type="email" required autocomplete="username" placeholder="name@company.com" dir="ltr" style="text-align:left">' +
      '<div style="height:11px"></div><label>كلمة المرور</label>' +
      '<div class="row" style="flex-wrap:nowrap"><input id="pass" type="password" required autocomplete="current-password" class="grow" placeholder="كلمة المرور">' +
      '<button type="button" class="btn ghost small" data-action="toggle-pass" aria-label="إظهار كلمة المرور">إظهار</button></div>' +
      '<div id="loginError" class="login-error hidden" role="alert"></div>' +
      '<div style="height:14px"></div><button class="btn btn-block" type="submit">تسجيل الدخول</button></form>' +
      (IS_LOCAL
        ? '<div class="demo-box"><b>دخول تجريبي سريع:</b> اضغط اسم أي حساب بالأسفل وسيُملأ بريده وكلمة المرور <span class="code-chip">123456</span> تلقائياً — ثم اضغط «تسجيل الدخول».</div>' +
          '<div class="row" style="margin-top:10px">' + demos.map(function (d) {
            return '<button type="button" class="btn ghost small" data-action="demo-fill" data-email="' + esc(d[0]) + '">' + esc(d[1]) + ' — <span dir="ltr">' + esc(d[0]) + '</span></button>';
          }).join('') + '</div>'
        : '<div class="demo-box">الدخول السريع التجريبي معطّل على هذا النطاق حفاظاً على الأمان — استخدم بيانات حسابك الفعلية.</div>') +
      '<div style="height:12px"></div><a class="btn ghost small" href="/" data-route="/">الصفحة الرئيسية</a>'
    );
    setTimeout(function () { var e2 = document.querySelector('#email'); if (e2) e2.focus(); }, 50);
    $('#loginForm').addEventListener('submit', function (e) { onLogin(e, portal); });
  };

  async function onLogin(e, portal) {
    e.preventDefault();
    var email = $('#email').value.trim().toLowerCase();
    var password = $('#pass').value;
    var btn = e.target.querySelector('button[type=submit]');
    var errBox = $('#loginError');
    if (errBox) errBox.classList.add('hidden');
    btn.disabled = true;
    try {
      var data = await H.api('POST', '/api/auth/login', { portal: portal, email: email, password: password });
      var actualPortal = (data.me && data.me.kind) || portal;
      H.activePortal = actualPortal;
      H.setToken(data.token, actualPortal);
      H.me = data.me;
      H.enterApp({ view: H.ui.intendedView });
      H.ui.intendedView = null;
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
      btn.disabled = false;
      var passEl = $('#pass');
      if (passEl) passEl.focus();
    }
  }

  async function requestOtp(phone) {
    var data = await H.api('POST', '/api/auth/otp/request', { phone: phone });
    otpState = { phone: phone, expiresAt: Date.now() + (data.expiresInSec || 300) * 1000 };
    $('#otpWrap').classList.remove('hidden');
    $('#otpBtn').textContent = 'دخول';
    $('#otpHint').innerHTML = data.demoCode
      ? '<span class="otp-code-box">رمز التحقق التجريبي: <b dir="ltr">' + esc(data.demoCode) + '</b></span>'
      : '<p class="muted" style="margin-top:10px">تم إرسال رمز التحقق إلى جوالك — أدخله أعلاه خلال 5 دقائق.</p>';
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
      var otpErr = $('#otpError');
      if (otpErr) {
        otpErr.textContent = err.message;
        otpErr.classList.remove('hidden');
      }
    }
  }

  H.logout = async function () {
    var portal = H.activePortal || (H.me && H.me.kind);
    try { if (H.token) await H.api('POST', '/api/auth/logout', {}); } catch (e) { /* الجلسة ستنتهي محلياً */ }
    if (portal) H.setToken('', portal);
    H.me = null;
    H.ui.selCustomer = null;
    if (H.stopScan) H.stopScan();
    if (H.navigate) H.navigate('/');
    else H.showLogin();
  };

  H.onAction('continue-session', function (d) { H.navigate('/' + d.portal); });
  H.onAction('login-other', function () { H.showLogin(null, { forceForm: true }); });
  H.onAction('portal', function (d) { H.navigate('/' + d.portal); });
  H.onAction('portal-home', function () { H.navigate('/'); });
  H.onAction('otp-demo-fill', function () {
    var phone = $('#otpPhone');
    if (phone) { phone.value = '0555000101'; phone.focus(); }
  });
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
