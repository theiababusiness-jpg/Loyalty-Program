/* ui.js — مكوّنات واجهة: تقدم غير خطي، Skeleton Shimmer، مقاييس بسياق وSparkline، جداول، مودال، تفويض أحداث. */
(function () {
  'use strict';
  var H = window.H, $ = H.$, esc = H.esc;

  /* ---------------- شريط التقدم غير الخطي (المهارة 3) ---------------- */
  var progTimer = null, progVal = 0;
  H.progressStart = function () {
    var wrap = $('#topProgress');
    if (!wrap) return;
    var bar = wrap.firstElementChild;
    clearInterval(progTimer);
    progVal = 12;
    wrap.classList.add('on');
    bar.style.width = progVal + '%';
    progTimer = setInterval(function () {
      if (progVal < 70) progVal += (70 - progVal) * 0.35;
      else if (progVal < 90) progVal += (90 - progVal) * 0.08;
      bar.style.width = Math.min(90, progVal).toFixed(1) + '%';
    }, 120);
  };
  H.progressDone = function () {
    var wrap = $('#topProgress');
    if (!wrap) return;
    var bar = wrap.firstElementChild;
    clearInterval(progTimer);
    bar.style.width = '100%';
    setTimeout(function () {
      wrap.classList.remove('on');
      setTimeout(function () { bar.style.width = '0%'; }, 200);
    }, 180);
  };

  /* ---------------- تنبيهات (Toast stack) ---------------- */
  H.toast = function (msg, type) {
    var box = $('#toasts');
    if (!box) { alert(msg); return; }
    var el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' error' : type === 'success' ? ' success' : '');
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () { el.remove(); }, 4500);
  };

  /* ---------------- مودال ---------------- */
  function openModal(html) {
    var root = $('#modalRoot');
    root.innerHTML = '<div class="modal-backdrop" id="modalBackdrop"><div class="modal card" role="dialog" aria-modal="true">' + html + '</div></div>';
    var first = root.querySelector('input,select,textarea,button');
    if (first) first.focus();
  }
  H.openModal = openModal;
  H.closeModal = function () { var r = $('#modalRoot'); if (r) r.innerHTML = ''; };
  H.onAction('close-modal', function () { H.closeModal(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') H.closeModal();
  });
  document.addEventListener('click', function (e) {
    if (e.target && e.target.id === 'modalBackdrop') H.closeModal();
  });

  H.confirmAction = function (opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      openModal(
        '<h3>' + esc(opts.title || 'تأكيد') + '</h3>' +
        '<p class="muted">' + esc(opts.body || '') + '</p>' +
        '<div class="modal-actions">' +
        '<button type="button" class="btn ' + (opts.danger ? 'danger-solid' : '') + '" id="cfYes">' + esc(opts.confirmLabel || 'تأكيد') + '</button>' +
        '<button type="button" class="btn ghost" id="cfNo">إلغاء</button></div>'
      );
      $('#cfYes').addEventListener('click', function () { H.closeModal(); resolve(true); });
      $('#cfNo').addEventListener('click', function () { H.closeModal(); resolve(false); });
    });
  };

  H.formModal = function (opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var fieldsHtml = (opts.fields || []).map(function (f) {
        var input;
        if (f.type === 'select') {
          input = '<select name="' + esc(f.name) + '">' + (f.options || []).map(function (o) {
            return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(f.value) ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
          }).join('') + '</select>';
        } else if (f.type === 'textarea') {
          input = '<textarea name="' + esc(f.name) + '">' + esc(f.value || '') + '</textarea>';
        } else {
          input = '<input name="' + esc(f.name) + '" type="' + esc(f.type || 'text') + '" value="' + esc(f.value || '') + '"' +
            (f.required ? ' required' : '') + (f.min !== undefined ? ' min="' + esc(f.min) + '"' : '') +
            (f.step ? ' step="' + esc(f.step) + '"' : '') + '>';
        }
        return '<div style="margin-bottom:11px"><label>' + esc(f.label) + '</label>' + input + '</div>';
      }).join('');
      openModal('<h3>' + esc(opts.title || '') + '</h3><form id="modalForm">' + fieldsHtml +
        '<div class="modal-actions"><button type="submit" class="btn">' + esc(opts.submitLabel || 'حفظ') + '</button>' +
        '<button type="button" class="btn ghost" id="mfCancel">إلغاء</button></div></form>');
      $('#mfCancel').addEventListener('click', function () { H.closeModal(); resolve(null); });
      $('#modalForm').addEventListener('submit', function (e) {
        e.preventDefault();
        var obj = {};
        new FormData(e.target).forEach(function (v, k) { obj[k] = v; });
        H.closeModal();
        resolve(obj);
      });
    });
  };

  /* ---------------- Skeleton + Shimmer مطابق للشكل النهائي (المهارة 3) ---------------- */
  H.skeleton = function (kind) {
    if (kind === 'dashboard') {
      return '<div class="grid">' +
        '<div class="skeleton primary"><div class="sk-line w40"></div><div class="sk-line h36"></div><div class="sk-line w60"></div></div>' +
        '<div class="skeleton"><div class="sk-line w40"></div><div class="sk-line h36"></div><div class="sk-line w60"></div></div>' +
        '<div class="skeleton"><div class="sk-line w40"></div><div class="sk-line h36"></div><div class="sk-line w60"></div></div>' +
        '</div><div class="grid2" style="margin-top:14px">' +
        '<div class="skeleton"><div class="sk-line w40"></div><div class="sk-line w80"></div><div class="sk-line w80"></div><div class="sk-line w60"></div></div>' +
        '<div class="skeleton"><div class="sk-line w40"></div><div class="sk-line w80"></div><div class="sk-line w80"></div><div class="sk-line w60"></div></div></div>';
    }
    if (kind === 'wallet' || kind === 'card') {
      return '<div class="grid" style="grid-template-columns:1fr">' +
        '<div class="skeleton"><div class="sk-line w40"></div><div class="sk-line h36"></div><div class="sk-line w60"></div></div>' +
        '<div class="skeleton"><div class="sk-line w60"></div><div class="sk-line w80"></div></div></div>';
    }
    return '<div class="skeleton"><div class="sk-line w40"></div><div class="sk-line w80"></div><div class="sk-line w80"></div><div class="sk-line w60"></div></div>';
  };
  H.loading = function (kind) { return H.skeleton(kind || 'table'); };

  /* ---------------- مكوّنات عرض بسياق وتسلسل بصري (المهارة 1 + 5) ---------------- */
  function sparklineSvg(nums) {
    if (!nums || nums.length < 2) return '';
    var max = Math.max.apply(null, nums), min = Math.min.apply(null, nums);
    var span = (max - min) || 1;
    var w = 76, h = 24, pad = 2;
    var pts = nums.map(function (v, i) {
      var x = pad + (i / (nums.length - 1)) * (w - pad * 2);
      var y = h - pad - ((v - min) / span) * (h - pad * 2);
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    return '<svg class="sparkline" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true"><polyline points="' + pts + '"/></svg>';
  }

  H.metric = function (labelOrOpts, value, note, primary) {
    var o = (typeof labelOrOpts === 'object' && labelOrOpts !== null)
      ? labelOrOpts
      : { label: labelOrOpts, value: value, context: note, primary: primary };
    var deltaHtml = (o.delta !== undefined && o.delta !== null) ? H.deltaBadge(o.delta, !!o.invertDelta) : '';
    var sparkHtml = o.sparkline ? sparklineSvg(o.sparkline) : '';
    var ctxParts = [];
    if (o.context) ctxParts.push(esc(o.context));
    if (o.period) ctxParts.push(esc(o.period));
    return '<div class="card metric' + (o.primary ? ' primary' : '') + '">' +
      '<div class="metric-head"><span class="label">' + esc(o.label) + '</span>' + deltaHtml + '</div>' +
      '<div class="value"' + (o.fullTitle ? ' title="' + esc(o.fullTitle) + '"' : '') + '>' + o.value + '</div>' +
      ((ctxParts.length || sparkHtml)
        ? '<div class="metric-foot"><span class="muted">' + ctxParts.join(' • ') + '</span>' + sparkHtml + '</div>'
        : '') +
      '</div>';
  };

  H.empty = function (text) { return '<div class="empty">' + esc(text || 'لا توجد بيانات بعد') + '</div>'; };
  H.tableWrap = function (inner) { return '<div class="table-wrap">' + inner + '</div>'; };

  H.bars = function (rows, valFn, labelFn, opts) {
    opts = opts || {};
    var max = Math.max.apply(null, rows.map(valFn).concat([1]));
    return '<div class="bars">' + rows.map(function (r) {
      var v = valFn(r);
      var isIncomplete = opts.isIncompleteFn ? opts.isIncompleteFn(r) : false;
      var isPeak = opts.peakDate && r.date === opts.peakDate;
      if (isIncomplete && !v) {
        return '<div class="bar-row"><span>' + esc(labelFn(r)) + '</span>' +
          '<div class="bar-track"></div>' +
          '<span class="bar-val muted" title="بيانات اليوم لم تكتمل بعد">جارٍ الجمع</span></div>';
      }
      var pct = Math.round((v / max) * 100);
      var valText = opts.formatFn ? opts.formatFn(v, r) : H.fmt(v);
      return '<div class="bar-row" title="' + esc(labelFn(r) + ': ' + valText + (r.campaign ? ' — حملة: ' + r.campaign : '') + (isIncomplete ? ' — اليوم لم يكتمل بعد، الأرقام حتى الآن' : '')) + '">' +
        '<span>' + esc(labelFn(r)) + (isPeak ? ' <span class="badge ok">ذروة</span>' : '') + (isIncomplete ? ' <span class="muted">(اليوم حتى الآن)</span>' : '') + '</span>' +
        '<div class="bar-track"><div class="bar-fill' + (isPeak ? ' peak' : '') + '" style="width:' + pct + '%"></div></div>' +
        '<span class="bar-val">' + esc(valText) + '</span></div>';
    }).join('') + '</div>';
  };

  H.txTable = function (txs, tenantById) {
    if (!txs || !txs.length) return H.empty('لا توجد عمليات بعد');
    var rows = txs.map(function (t) {
      var tenant = tenantById ? tenantById[t.tenantId] : (H.me && H.me.tenant);
      var sign = function (n) { return n > 0 ? '+' : ''; };
      return '<tr><td>' + H.truncSpan(t.customerName || '—') + '</td>' +
        '<td>' + esc(H.TX_KINDS[t.kind] || t.kind) + (t.status === 'reversed' ? ' <span class="badge bad">معكوسة</span>' : '') + '</td>' +
        '<td>' + (t.amount ? H.money(t.amount, tenant) : '—') + '</td>' +
        '<td>' + sign(t.points) + esc(H.fmt(t.points)) + '</td>' +
        '<td>' + sign(t.stamps) + esc(H.fmt(t.stamps)) + '</td>' +
        '<td><span class="code-chip">' + esc(t.invoice || '—') + '</span></td><td>' + esc(H.dateAr(t.at)) + '</td></tr>';
    }).join('');
    return H.tableWrap('<table><tr><th>العميل</th><th>النوع</th><th>المبلغ</th><th>نقاط</th><th>أختام</th><th>الفاتورة</th><th>التاريخ</th></tr>' + rows + '</table>');
  };

  H.rewardLabel = function (r) {
    var ben = r.benefitType === 'percent' ? ('خصم ' + H.fmt(r.benefitValue) + '%') : (H.fmt(r.benefitValue) + ' ' + (r.unit || ''));
    return esc(r.name) + ' — ' + esc(H.fmt(r.cost)) + ' ' + (r.mode === 'stamps' ? 'ختم' : 'نقطة') +
      ' <span class="badge">' + (r.mode === 'stamps' ? 'بالأختام' : 'بالنقاط') + '</span>' +
      ' <span class="badge flatb">' + esc(ben) + '</span>';
  };
  H.rewardStatus = function (r, tenant) {
    var off = tenant && tenant.services && !tenant.services[r.mode];
    if (off) return ' <span class="badge bad">مقفلة — أوقفتها الإدارة العليا</span>';
    if (!r.active) return ' <span class="badge flatb">معطّلة</span>';
    return '';
  };
  H.redemptionBadge = function (status, expiresAt) {
    if (status === 'available') {
      var left = expiresAt ? Math.ceil((new Date(expiresAt) - Date.now()) / 864e5) : null;
      return '<span class="badge ok">متاحة</span>' + (left !== null ? ' <span class="badge flatb">تبقى ' + left + ' يوم</span>' : '');
    }
    if (status === 'used') return '<span class="badge flatb">مستخدمة</span>';
    if (status === 'expired') return '<span class="badge bad">منتهية</span>';
    return '<span class="badge flatb">' + esc(status) + '</span>';
  };

  /* ---------------- تفويض الأحداث (بدون onclick مضمّن) ---------------- */
  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('[data-action]');
    if (!el) return;
    var name = el.getAttribute('data-action');
    var fn = H.actions[name];
    if (fn) { e.preventDefault(); fn(el.dataset, el, e); }
  });
  document.addEventListener('change', function (e) {
    var el = e.target.closest && e.target.closest('[data-change]');
    if (!el) return;
    var name = el.getAttribute('data-change');
    var fn = H.actions[name];
    if (fn) fn(el.dataset, el, e);
  });
})();
