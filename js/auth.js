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

  /* الجذر (/): دخول العملاء فقط — لا اختيار بوابات ولا أي رابط للإدارة.
     دخول المهندس والمدير بروابط سرية معقدة مولّدة على الخادم (js/config.js)
     لا تظهر في أي واجهة، والروابط القياسية تبقى محلياً للتجربة فقط. */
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
      /* لا جلسة: الجذر يعرض دخول العميل فقط */
      return H.showLogin('customer', opts);
    }

    H.usePortalToken && H.usePortalToken(portal);
    if (!opts.keepUrl && H.syncUrl) H.syncUrl(H.portalUrl ? H.portalUrl(portal, 'login') : '/' + portal + '/login', !!opts.replaceUrl);

    if (portal === 'customer') {
      var rememberedPhone = localStorage.getItem('hs_remember_phone') || '';
      shellLogin(
        '<div class="brand"><span class="logo">و</span>تطبيق العميل</div><h1>دخول العميل</h1>' +
        '<p class="muted login-sub">سجّل برقم جوالك وكلمة المرور. أول مرة؟ فعّل كلمة المرور لحسابك القائم برقم عضويتك.</p>' +
        '' +
        /* دخول برقم الجوال + كلمة المرور */
        '<form id="custLoginForm"><label>رقم الجوال</label>' +
        '<input id="custPhone" value="' + esc(rememberedPhone) + '" placeholder="05xxxxxxxx" required inputmode="tel" autocomplete="tel" dir="ltr" style="text-align:left">' +
        '<div style="height:11px"></div><label>كلمة المرور</label>' +
        '<div class="row" style="flex-wrap:nowrap"><input id="custPass" type="password" required autocomplete="current-password" class="grow" placeholder="كلمة المرور">' +
        '<button type="button" class="btn ghost small" data-action="toggle-pass2" data-target="custPass">إظهار</button></div>' +
        '<div class="row" style="margin-top:10px"><input type="checkbox" id="rememberMe" checked style="width:auto">' +
        '<label for="rememberMe" style="margin:0;display:inline">تذكّرني على هذا الجهاز — ملء تلقائي للجوال وجلسة أطول (30 يوماً)</label></div>' +
        '<div id="custError" class="login-error hidden" role="alert"></div>' +
        '<div style="height:14px"></div><button class="btn btn-block" type="submit">تسجيل الدخول</button>' +
        '<div style="margin-top:10px"><button type="button" class="btn ghost small" data-action="cust-show-claim">أول مرة؟ فعّل كلمة المرور برقم العضوية</button></div></form>' +
        /* تفعيل كلمة المرور لأول مرة برقم العضوية */
        '<form id="setPassForm" class="hidden">' +
        '<p class="muted login-sub">أدخل رقم جوالك ورقم عضويتك كما في بطاقتك (مثال: <span class="code-chip">GN4-100001</span>) ثم ضع كلمة المرور لأول مرة.</p>' +
        '<label>رقم الجوال</label><input id="claimPhone" placeholder="05xxxxxxxx" required inputmode="tel" autocomplete="tel" dir="ltr" style="text-align:left">' +
        '<div style="height:11px"></div><label>رقم العضوية</label>' +
        '<div class="row" style="flex-wrap:nowrap"><input id="claimMembership" class="grow" placeholder="GN4-100001" required dir="ltr" style="text-align:left">' +
        '<button type="button" class="btn ghost small" data-action="scan-membership">مسح الباركود</button></div>' +
        '<div style="height:11px"></div><label>كلمة مرور جديدة (8 أحرف على الأقل)</label>' +
        '<div class="row" style="flex-wrap:nowrap"><input id="claimPass" type="password" required autocomplete="new-password" class="grow" placeholder="كلمة المرور الجديدة">' +
        '<button type="button" class="btn ghost small" data-action="toggle-pass2" data-target="claimPass">إظهار</button></div>' +
        '<div style="height:11px"></div><label>تأكيد كلمة المرور</label><input id="claimPass2" type="password" required autocomplete="new-password" placeholder="أعد كتابتها">' +
        '<div class="row" style="margin-top:10px"><input type="checkbox" id="rememberMe2" checked style="width:auto">' +
        '<label for="rememberMe2" style="margin:0;display:inline">تذكّرني على هذا الجهاز (30 يوماً)</label></div>' +
        '<div id="claimError" class="login-error hidden" role="alert"></div>' +
        '<div style="height:14px"></div><button class="btn btn-block" type="submit">تعيين كلمة المرور والدخول</button>' +
        '<div style="height:10px"></div><button type="button" class="btn ghost small" data-action="cust-tab" data-tab="login">رجوع للدخول</button></form>' +
        '' +
        ''
      );
      ''
      setTimeout(function () { var p = document.querySelector('#custPhone'); if (p) p.focus(); }, 50);
      $('#custLoginForm').addEventListener('submit', onCustPasswordLogin);
      $('#setPassForm').addEventListener('submit', onSetPassword);
      ''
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
      ''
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

  function showCustPanel(name) {
    var map = { login: 'custLoginForm', claim: 'setPassForm' };
    Object.keys(map).forEach(function (k) {
      var el = document.getElementById(map[k]);
      if (el) el.classList.toggle('hidden', k !== name);
    });
    var lb = document.getElementById('tabLoginBtn'), rb = document.getElementById('tabRegBtn');
    if (lb) lb.classList.toggle('on', name !== 'register');
    if (rb) rb.classList.toggle('on', name === 'register');
    var form = document.getElementById(map[name]);
    if (form) {
      var first = form.querySelector('input,select');
      if (first) setTimeout(function () { first.focus(); }, 30);
    }
  }
  function custError(id, msg) {
    var b = document.getElementById(id);
    if (b) { b.textContent = msg; b.classList.toggle('hidden', !msg); }
  }
  function rememberPhone(phone, remember) {
    if (remember) localStorage.setItem('hs_remember_phone', phone);
    else localStorage.removeItem('hs_remember_phone');
  }
  function finishCustomerLogin(data, showCard) {
    H.activePortal = 'customer';
    H.setToken(data.token, 'customer');
    H.me = data.me;
    var intended = H.ui.intendedView;
    H.ui.intendedView = null;
    H.enterApp({ view: intended });
    if (showCard && H.showMembershipCard && data.me && data.me.customer) {
      setTimeout(function () { H.showMembershipCard(data.me.customer, data.me.tenant); }, 450);
    }
  }

  async function onCustPasswordLogin(e) {
    e.preventDefault();
    var phone = $('#custPhone').value.trim();
    var password = $('#custPass').value;
    var remember = $('#rememberMe').checked;
    var btn = e.target.querySelector('button[type=submit]');
    custError('custError', '');
    btn.disabled = true;
    try {
      var data = await H.api('POST', '/api/auth/customer-password', { phone: phone, password: password, rememberMe: remember });
      rememberPhone(phone, remember);
      finishCustomerLogin(data, false);
    } catch (err) {
      custError('custError', err.message);
      btn.disabled = false;
      if (err.code === 'password_not_set') {
        var claimPhone = $('#claimPhone');
        if (claimPhone) claimPhone.value = phone;
        showCustPanel('claim');
        custError('claimError', 'حسابك مسجل لكن بلا كلمة مرور بعد — فعّلها برقم عضويتك أدناه.');
        var mem = $('#claimMembership');
        if (mem) mem.focus();
      } else {
        $('#custPass').focus();
      }
    }
  }

  async function onSetPassword(e) {
    e.preventDefault();
    var phone = $('#claimPhone').value.trim();
    var password = $('#claimPass').value;
    if (password !== $('#claimPass2').value) { custError('claimError', 'كلمتا المرور غير متطابقتين'); return; }
    var btn = e.target.querySelector('button[type=submit]');
    custError('claimError', '');
    btn.disabled = true;
    try {
      var data = await H.api('POST', '/api/customer/set-password', {
        phone: phone, membership: $('#claimMembership').value.trim(),
        newPassword: password, rememberMe: $('#rememberMe2').checked,
      });
      rememberPhone(phone, $('#rememberMe2').checked);
      finishCustomerLogin(data, false);
    } catch (err) {
      custError('claimError', err.message);
      btn.disabled = false;
    }
  }

  async function onRegisterCustomer(e) {
    e.preventDefault();
    var password = $('#regPass').value;
    if (password !== $('#regPass2').value) { custError('regError', 'كلمتا المرور غير متطابقتين'); return; }
    var btn = e.target.querySelector('button[type=submit]');
    custError('regError', '');
    btn.disabled = true;
    try {
      var data = await H.api('POST', '/api/customer/register', {
        tenantId: +$('#regTenant').value, name: $('#regName').value.trim(),
        phone: $('#regPhone').value.trim(), password: password,
        rememberMe: $('#rememberMe3').checked,
      });
      rememberPhone($('#regPhone').value.trim(), $('#rememberMe3').checked);
      finishCustomerLogin(data, true);
      H.toast('أُنشئ حسابك — أهلاً بك في ' + (data.me.tenant ? data.me.tenant.name : ''), 'success');
    } catch (err) {
      custError('regError', err.message);
      btn.disabled = false;
    }
  }

  /* مسح باركود/QR بطاقة العضوية بالكاميرا وملء حقل رقم العضوية تلقائياً */
  async function scanMembershipBarcode() {
    custError('claimError', '');
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices) {
      custError('claimError', 'الماسح بالكاميرا غير متاح في هذا المتصفح — اكتب رقم العضوية يدوياً كما في بطاقتك، أو امسحه بقارئ USB داخل الحقل.');
      return;
    }
    var stream = null;
    try {
      H.openModal(
        '<h3>امسح بطاقة العضوية</h3>' +
        '<p class="muted">وجّه الكاميرا نحو QR أو الباركود في بطاقتك وسيُملأ الرقم تلقائياً.</p>' +
        '<video id="claimScanVideo" class="scan-video" autoplay playsinline muted></video>' +
        '<div class="modal-actions"><button type="button" class="btn ghost" id="claimScanCancel">إلغاء</button></div>'
      );
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      var video = document.getElementById('claimScanVideo');
      if (!video) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      video.srcObject = stream;
      var det = new BarcodeDetector({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13'] });
      var stopped = false;
      var stop = function () {
        if (stopped) return;
        stopped = true;
        stream.getTracks().forEach(function (t) { t.stop(); });
        H.closeModal();
      };
      var cancelBtn = document.getElementById('claimScanCancel');
      if (cancelBtn) cancelBtn.addEventListener('click', stop);
      var tick = async function () {
        if (stopped || !video.isConnected) { if (!stopped) stop(); return; }
        try {
          var codes = await det.detect(video);
          if (codes.length) {
            var val = String(codes[0].rawValue || '').trim();
            stop();
            var inp = document.getElementById('claimMembership');
            if (inp) { inp.value = val; inp.focus(); }
            H.toast('تم مسح رقم العضوية: ' + val, 'success');
            return;
          }
        } catch (e) { /* إطار غير صالح — تابع */ }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } catch (e) {
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      H.closeModal();
      custError('claimError', 'تعذر فتح الكاميرا — تحقق من إذن الكاميرا في المتصفح، أو اكتب رقم العضوية يدوياً.');
    }
  }

  H.logout = async function () {
    var portal = H.activePortal || (H.me && H.me.kind);
    try { if (H.token) await H.api('POST', '/api/auth/logout', {}); } catch (e) { /* الجلسة ستنتهي محلياً */ }
    if (portal) H.setToken('', portal);
    H.me = null;
    H.ui.selCustomer = null;
    if (H.stopScan) H.stopScan();
    if (H.navigate) H.navigate(H.portalUrl ? H.portalUrl(portal, 'login') : '/');
    else H.showLogin(portal);
  };

  H.onAction('cust-tab', function (d) { showCustPanel(d.tab); });
  H.onAction('cust-show-claim', function () { showCustPanel('claim'); });
  H.onAction('scan-membership', function () { scanMembershipBarcode(); });
  H.onAction('cust-show-otp', function () { showCustPanel('login'); });
  H.onAction('toggle-pass2', function (d, el) {
    var p = document.getElementById(d.target);
    if (!p) return;
    var show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    el.textContent = show ? 'إخفاء' : 'إظهار';
  });
  H.onAction('continue-session', function (d) { H.navigate(H.portalUrl ? H.portalUrl(d.portal) : '/' + d.portal); });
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
