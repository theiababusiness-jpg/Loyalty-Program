/* qr.js — رموز حقيقية قابلة للمسح: QR (qrcode-generator MIT) و Code128 (JsBarcode MIT) للعضوية والجوائز والفواتير. */
(function () {
  'use strict';
  var H = window.H;

  /* تحويل النص إلى بايتات UTF-8 قبل التشفير */
  if (window.qrcode && window.TextEncoder) {
    qrcode.stringToBytes = function (s) {
      return Array.from(new TextEncoder().encode(String(s)));
    };
  }

  H.qrSvg = function (text, size) {
    try {
      var qr = qrcode(0, 'M');
      qr.addData(String(text || ''));
      qr.make();
      return qr.createSvgTag({ cellSize: size || 6, margin: 10, scalable: true, alt: 'QR: ' + text });
    } catch (e) {
      return '<div class="qr-fallback" dir="ltr">' + H.esc(text) + '</div>';
    }
  };

  H.barcodeSvg = function (text, id) {
    return '<span class="barcode-box"><svg id="' + H.esc(id) + '" class="barcode-svg" role="img" aria-label="Barcode ' + H.esc(text) + '" data-text="' + H.esc(text) + '"></svg></span>';
  };

  /* تُستدعى بعد إدراج الـSVG في DOM لرسم Code128 الحقيقي */
  H.renderBarcodes = function (root) {
    H.$$('.barcode-svg', root || document).forEach(function (svg) {
      var text = svg.getAttribute('data-text') || '';
      try {
        JsBarcode(svg, text, {
          format: 'CODE128', displayValue: false, width: 2, height: 56,
          margin: 4, background: '#ffffff', lineColor: '#17202a',
        });
      } catch (e) {
        svg.outerHTML = '<div class="code-chip" dir="ltr">' + H.esc(text) + '</div>';
      }
    });
  };

  /* تنزيل بطاقة QR + باركود كصورة PNG صافية تعمل دون إنترنت */
  H.downloadCodePng = function (code, title, subtitle) {
    try {
      var canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 880;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = '#dde3e8';
      ctx.lineWidth = 4;
      ctx.strokeRect(20, 20, canvas.width - 40, canvas.height - 40);

      ctx.fillStyle = '#17202a';
      ctx.textAlign = 'center';
      ctx.font = 'bold 30px system-ui, sans-serif';
      ctx.fillText(String(title || 'بطاقة عضوية'), canvas.width / 2, 86);
      if (subtitle) {
        ctx.fillStyle = '#687482';
        ctx.font = '22px system-ui, sans-serif';
        ctx.fillText(String(subtitle), canvas.width / 2, 126);
      }

      var qrWrap = document.createElement('div');
      qrWrap.innerHTML = H.qrSvg(code, 8);
      var qrSvgEl = qrWrap.querySelector('svg');
      var bcSvgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      JsBarcode(bcSvgEl, String(code), {
        format: 'CODE128', displayValue: false, width: 3, height: 90,
        margin: 8, background: '#ffffff', lineColor: '#17202a',
      });

      function svgToImg(svgEl) {
        return new Promise(function (resolve, reject) {
          var xml = new XMLSerializer().serializeToString(svgEl);
          var blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
          var url = URL.createObjectURL(blob);
          var img = new Image();
          img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
          img.onerror = function (err) { URL.revokeObjectURL(url); reject(err); };
          img.src = url;
        });
      }

      Promise.all([svgToImg(qrSvgEl), svgToImg(bcSvgEl)]).then(function (imgs) {
        ctx.drawImage(imgs[0], (canvas.width - 360) / 2, 160, 360, 360);
        ctx.drawImage(imgs[1], (canvas.width - 520) / 2, 555, 520, 120);
        ctx.fillStyle = '#17202a';
        ctx.font = 'bold 34px Consolas, monospace';
        ctx.fillText(String(code), canvas.width / 2, 735);
        ctx.fillStyle = '#687482';
        ctx.font = '20px system-ui, sans-serif';
        ctx.fillText('امسح الرمز عبر الكاميرا أو قارئ الباركود', canvas.width / 2, 790);

        canvas.toBlob(function (pngBlob) {
          if (!pngBlob) return;
          var a = document.createElement('a');
          a.href = URL.createObjectURL(pngBlob);
          a.download = String(code).replace(/[^a-zA-Z0-9_-]/g, '_') + '.png';
          document.body.appendChild(a);
          a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 300);
          H.toast('تم تنزيل صورة البطاقة (PNG)', 'success');
        }, 'image/png');
      }).catch(function () {
        H.toast('تعذر تصدير الصورة في هذا المتصفح', 'error');
      });
    } catch (e) {
      H.toast('تعذر تصدير الصورة', 'error');
    }
  };

  /* بطاقة عضوية رسمية لنشاط واحد: QR + باركود من رقم العضوية الخاص بهذا النشاط */
  H.membershipCardHtml = function (data, barcodeId) {
    var brand = data.brand || '#2563eb';
    return '<div class="membership-card">' +
      '<div class="mc-head"><span class="logo" style="background:' + H.esc(brand) + '">' + H.esc(data.logo || 'و') + '</span>' +
      '<div><div class="mc-tenant">' + H.esc(data.tenantName || '') + '</div><div class="muted">بطاقة عضوية</div></div></div>' +
      '<div class="mc-codes"><span class="qrbox">' + H.qrSvg(data.membership) + '</span>' +
      H.barcodeSvg(data.membership, barcodeId || 'membershipBarcode') + '</div>' +
      '<div class="mc-code code-chip" dir="ltr">' + H.esc(data.membership) + '</div>' +
      '<div class="mc-name">' + H.esc(data.name || '') + '</div>' +
      '<div class="muted">اعرض QR أو الباركود على الموظف عند الشراء</div></div>';
  };

  /* بطاقة قسيمة جائزة (RWD-XXXXXX): QR + Code128 قابلة للمسح والطباعة */
  H.rewardVoucherHtml = function (redemption, tenant, barcodeId) {
    var brand = (tenant && tenant.theme && tenant.theme.brand) || '#2563eb';
    var logo = (tenant && tenant.theme && tenant.theme.logo) || 'و';
    var tName = (tenant && tenant.name) || '';
    return '<div class="membership-card">' +
      '<div class="mc-head"><span class="logo" style="background:' + H.esc(brand) + '">' + H.esc(logo) + '</span>' +
      '<div><div class="mc-tenant">' + H.esc(tName) + '</div><div class="muted">قسيمة جائزة</div></div></div>' +
      '<div style="font-weight:800;font-size:17px;margin-bottom:8px">' + H.esc(redemption.rewardName || '') + '</div>' +
      '<div class="mc-codes"><span class="qrbox">' + H.qrSvg(redemption.code) + '</span>' +
      H.barcodeSvg(redemption.code, barcodeId || 'voucherBarcode') + '</div>' +
      '<div class="mc-code code-chip" dir="ltr">' + H.esc(redemption.code) + '</div>' +
      '<div style="margin-top:8px">' + H.redemptionBadge(redemption.status, redemption.expiresAt) + '</div>' +
      (redemption.expiresAt ? '<div class="muted" style="margin-top:6px">صالحة حتى ' + H.esc(H.dateAr(redemption.expiresAt)) + '</div>' : '') +
      '</div>';
  };

  H.printHtmlCard = function (html) {
    var area = document.getElementById('printArea');
    if (!area) return;
    area.innerHTML = html;
    H.renderBarcodes(area);
    document.body.classList.add('app-printing');
    window.print();
    setTimeout(function () { document.body.classList.remove('app-printing'); }, 600);
  };

  H.printMembershipCard = function (data) {
    H.printHtmlCard(H.membershipCardHtml(data, 'printBarcode'));
  };
  window.addEventListener('afterprint', function () {
    document.body.classList.remove('app-printing');
  });

  H.previewMembershipCard = function (data, opts) {
    opts = opts || {};
    H.openModal(
      '<h3>' + H.esc(opts.title || 'بطاقة العضوية الرقمية') + '</h3>' +
      (opts.subtitle ? '<p class="muted">' + opts.subtitle + '</p>' : '') +
      H.membershipCardHtml(data, 'previewCardBarcode') +
      '<div class="modal-actions">' +
      '<button type="button" class="btn" data-action="print-card" data-membership="' + H.esc(data.membership) + '" data-name="' + H.esc(data.name) + '">طباعة</button>' +
      '<button type="button" class="btn ghost" data-action="download-card-png" data-code="' + H.esc(data.membership) + '" data-title="' + H.esc(data.tenantName || '') + '" data-sub="' + H.esc(data.name || '') + '">تنزيل PNG</button>' +
      '<button type="button" class="btn ghost" data-action="copy-code" data-code="' + H.esc(data.membership) + '">نسخ الرقم</button>' +
      (opts.customerId ? '<button type="button" class="btn ghost" data-action="card-goto-ops" data-id="' + opts.customerId + '">فتح العمليات</button>' : '') +
      '</div>'
    );
    H.renderBarcodes(document.getElementById('modalRoot'));
  };

  H.showRewardVoucher = function (redemption, tenant) {
    H._lastVoucher = { redemption: redemption, tenant: tenant };
    H.openModal(
      '<h3>بطاقة الجائزة (QR + باركود)</h3>' +
      '<p class="muted">اعرض هذا الرمز على الموظف لمسحه بالكاميرا أو قارئ الباركود عند استلام المكافأة.</p>' +
      H.rewardVoucherHtml(redemption, tenant, 'modalVoucherBarcode') +
      '<div class="modal-actions">' +
      '<button type="button" class="btn" data-action="print-voucher" data-code="' + H.esc(redemption.code) + '">طباعة</button>' +
      '<button type="button" class="btn ghost" data-action="download-card-png" data-code="' + H.esc(redemption.code) + '" data-title="' + H.esc(redemption.rewardName || '') + '" data-sub="' + H.esc(tenant ? tenant.name : '') + '">تنزيل PNG</button>' +
      '<button type="button" class="btn ghost" data-action="copy-code" data-code="' + H.esc(redemption.code) + '">نسخ الرمز</button>' +
      '<button type="button" class="btn ghost" data-action="close-modal">إغلاق</button></div>'
    );
    H.renderBarcodes(document.getElementById('modalRoot'));
  };

  H.onAction('print-voucher', function () {
    if (!H._lastVoucher) return;
    H.printHtmlCard(H.rewardVoucherHtml(H._lastVoucher.redemption, H._lastVoucher.tenant, 'printVoucherBc'));
  });

  /* تُعرض فور إنشاء عميل جديد: بطاقته الخاصة بهذا النشاط جاهزة للطباعة/التنزيل/النسخ */
  H.showMembershipCard = function (customer, tenant) {
    var data = {
      name: customer.name, membership: customer.membership,
      tenantName: tenant ? tenant.name : '', logo: tenant && tenant.theme ? tenant.theme.logo : 'و',
      brand: tenant && tenant.theme ? tenant.theme.brand : '#2563eb',
    };
    H.previewMembershipCard(data, {
      title: 'أُنشئت العضوية بنجاح',
      subtitle: 'بطاقة خاصة بنشاط «' + H.esc(data.tenantName) + '» — رقمها <span class="code-chip">' + H.esc(data.membership) + '</span> ولا تُستخدم إلا لدى هذا النشاط.',
      customerId: customer.id,
    });
  };

  H.onAction('download-card-png', function (d) {
    H.downloadCodePng(d.code, d.title, d.sub);
  });
})();
