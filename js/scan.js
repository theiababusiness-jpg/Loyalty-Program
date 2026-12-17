/* scan.js — مسح موحد لبطاقة العميل وقسيمة الجائزة: قارئ USB HID + كاميرا + صورة + يدوي + محاكاة. */
(function () {
  'use strict';
  var H = window.H, $ = H.$;

  H._scanStream = null;
  H.stopScan = function () {
    if (H._scanStream) {
      H._scanStream.getTracks().forEach(function (t) { t.stop(); });
      H._scanStream = null;
    }
  };

  function renderScanBox() {
    var box = $('#scanBox');
    if (!box) return;
    var msg = H.ui.scanMessage
      ? '<span class="badge ' + (H.ui.scanMessage.ok ? 'ok' : 'bad') + '">' + H.esc(H.ui.scanMessage.text) + '</span>'
      : '';
    var log = H.ui.scanLog.slice(0, 5).map(function (x) {
      return '<div>' + (x.ok ? '✓' : '✕') + ' <span class="code-chip">' + H.esc(x.code) + '</span> — ' + H.esc(x.result) + ' — ' + H.esc(x.time) + '</div>';
    }).join('');
    box.innerHTML =
      '<div class="fields">' +
      '<div><label>قارئ باركود / QR (USB HID)' + H.info('وجّه القارئ للبطاقة أو قسيمة الجائزة ثم امسح — يميز المسح السريع عن الكتابة اليدوية ولا يقطع إدخال الجوال') + '</label>' +
      '<input id="usbField" autocomplete="off" placeholder="امسح البطاقة أو رمز RWD-…"></div>' +
      '<div><label>إدخال يدوي (عضوية / جوال / RWD)</label><input id="manualField" placeholder="مثال: NKH-100001 أو RWD-… أو 0555…"></div></div>' +
      '<div class="row">' +
      '<button type="button" class="btn small" data-action="scan-camera">مسح بالكاميرا</button>' +
      '<label class="btn ghost small" style="margin:0">قراءة من صورة…<input type="file" id="scanImgFile" accept="image/*" class="hidden"></label>' +
      '<button type="button" class="btn ghost small" data-action="scan-simulate">محاكاة مسح (أول عميل)</button>' +
      '<button type="button" class="btn ghost small" data-action="scan-manual">بحث يدوي</button>' +
      '<button type="button" class="btn ghost small" data-action="scan-clear">مسح الحقل</button>' +
      '<button type="button" class="btn ghost small" data-action="scan-stop">إيقاف الكاميرا</button></div>' +
      '<div id="scanState" style="margin-top:11px">' + msg + '</div>' +
      '<div id="scanVideoWrap" style="margin-top:11px"></div>' +
      '<div id="scanLog" class="muted" style="margin-top:8px">' + log + '</div>';

    var f = $('#usbField');
    if (f) {
      f.focus();
      var timer = null, lastKeyAt = 0, fastCount = 0;
      f.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); handleScan(f.value, 'USB'); return; }
        var now = Date.now();
        if (lastKeyAt && (now - lastKeyAt) < 55) fastCount++;
        else fastCount = 0;
        lastKeyAt = now;
      });
      f.addEventListener('input', function () {
        clearTimeout(timer);
        if (fastCount >= 3) {
          timer = setTimeout(function () {
            if (f.value.trim().length >= 4) handleScan(f.value, 'USB');
          }, 140);
        }
      });
    }

    var mf = $('#manualField');
    if (mf) {
      mf.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); handleScan(mf.value, 'يدوي'); }
      });
    }

    var imgInput = $('#scanImgFile');
    if (imgInput) {
      imgInput.addEventListener('change', function () {
        if (this.files && this.files[0]) scanImageFile(this.files[0]);
      });
    }
  }
  H.renderScanBox = renderScanBox;

  /* قارئ HID عالمي: نبضات كتابة سريعة تنتهي بـEnter — يعمل حتى لو لم يكن الحقل مركّزاً */
  var hidBuffer = '', hidLast = 0;
  document.addEventListener('keydown', function (e) {
    if (!H.ui.scanOpen || H.me == null || H.me.kind !== 'manager' || H.ui.view !== 'ops') return;
    var target = e.target;
    var inField = target && /INPUT|TEXTAREA|SELECT/.test(target.tagName);
    if (inField) { hidBuffer = ''; return; }
    var now = Date.now();
    if (now - hidLast > 100) hidBuffer = '';
    hidLast = now;
    if (e.key === 'Enter') {
      if (hidBuffer.trim().length >= 4) { e.preventDefault(); handleScan(hidBuffer, 'USB'); }
      hidBuffer = '';
    } else if (e.key.length === 1) {
      hidBuffer += e.key;
    }
  });

  async function createDetector() {
    var wanted = ['qr_code', 'code_128', 'code_39', 'ean_13'];
    if (typeof BarcodeDetector.getSupportedFormats === 'function') {
      try {
        var sup = await BarcodeDetector.getSupportedFormats();
        var filtered = wanted.filter(function (f) { return sup.indexOf(f) !== -1; });
        if (filtered.length) return new BarcodeDetector({ formats: filtered });
      } catch (e) { /* افتراضي */ }
    }
    return new BarcodeDetector({ formats: wanted });
  }

  async function scanImageFile(file) {
    if (!('BarcodeDetector' in window)) {
      H.ui.scanMessage = { ok: false, text: 'المتصفح لا يدعم BarcodeDetector لقراءة الصور — استخدم قارئ USB أو الإدخال اليدوي' };
      renderScanBox();
      return;
    }
    try {
      var bmp = await createImageBitmap(file);
      var det = await createDetector();
      var codes = await det.detect(bmp);
      if (bmp.close) bmp.close();
      if (!codes.length) {
        H.ui.scanMessage = { ok: false, text: 'لم يتم العثور على QR أو باركود واضح في الصورة' };
        renderScanBox();
        return;
      }
      await handleScan(codes[0].rawValue, 'صورة');
    } catch (e) {
      H.ui.scanMessage = { ok: false, text: 'تعذر قراءة الصورة' };
      renderScanBox();
    }
  }

  async function handleScan(code, source) {
    code = String(code || '').trim();
    if (!code) return;
    var time = new Date().toLocaleTimeString('ar-SA');
    H.ui.scannedRedemption = null;
    try {
      var data = await H.api('POST', '/api/customers/scan', { code: code });
      H.ui.selCustomer = data.customer.id;
      if (data.kind === 'redemption' && data.redemption) {
        H.ui.scannedRedemption = data.redemption;
        H.ui.scanMessage = {
          ok: true,
          text: 'قُسيمة جائزة: ' + data.redemption.rewardName + ' (' + data.redemption.code + ') — ' + data.customer.name + ' — ' + source,
        };
        H.ui.scanLog.unshift({ code: code, ok: 1, result: 'جائزة: ' + data.redemption.rewardName, time: time });
      } else {
        H.ui.scanMessage = { ok: true, text: 'تمت قراءة البطاقة: ' + code + ' — ' + data.customer.name + ' — ' + time + ' — ' + source };
        H.ui.scanLog.unshift({ code: code, ok: 1, result: data.customer.name, time: time });
      }
    } catch (err) {
      H.ui.scanMessage = { ok: false, text: err.message + ' — راجع الرقم ثم امسح مجدداً' };
      H.ui.scanLog.unshift({ code: code, ok: 0, result: 'لم يوجد عميل/رمز', time: time });
    }
    H.ui.scanLog = H.ui.scanLog.slice(0, 20);
    H.stopScan();
    await H.render();
    var f = $('#usbField');
    if (f) { f.value = code; f.select(); }
  }

  async function cameraScan() {
    var wrap = $('#scanVideoWrap');
    if (!wrap) return;
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices) {
      H.ui.scanMessage = { ok: false, text: 'الكاميرا/BarcodeDetector غير متاحة في هذا المتصفح — استخدم قارئ USB أو اليدوي' };
      renderScanBox();
      return;
    }
    try {
      H.stopScan();
      var stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      H._scanStream = stream;
      wrap.innerHTML = '<video id="scanVideo" class="scan-video" autoplay playsinline muted></video>';
      var video = $('#scanVideo');
      video.srcObject = stream;
      var det = await createDetector();
      var tick = async function () {
        if (!video.isConnected) return;
        try {
          var codes = await det.detect(video);
          if (codes.length) { handleScan(codes[0].rawValue, 'كاميرا'); return; }
        } catch (e) { /* إطار غير صالح — تابع */ }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } catch (e) {
      H.ui.scanMessage = { ok: false, text: 'تعذر فتح الكاميرا (يلزم إذن وHTTPS أو localhost)' };
      renderScanBox();
    }
  }

  H.onAction('scan-open', function () { H.ui.scanOpen = !H.ui.scanOpen; H.render(); });
  H.onAction('scan-camera', function () { H.ui.scanOpen = true; if (!$('#scanBox')) { H.render().then(cameraScan); } else cameraScan(); });
  H.onAction('scan-stop', function () { H.stopScan(); var w = $('#scanVideoWrap'); if (w) w.innerHTML = ''; });
  H.onAction('scan-clear', function () {
    var f = $('#usbField'); if (f) { f.value = ''; f.focus(); }
    H.ui.scanMessage = null; H.ui.scannedRedemption = null; renderScanBox();
  });
  H.onAction('scan-manual', function () { handleScan($('#manualField').value, 'يدوي'); });
  H.onAction('scan-simulate', async function () {
    try {
      var d = await H.apiGet('/api/customers?page=1&pageSize=1');
      if (d.items.length) handleScan(d.items[0].membership, 'محاكاة');
    } catch (e) { H.toast(e.message, 'error'); }
  });
  H.handleScan = handleScan;
})();
