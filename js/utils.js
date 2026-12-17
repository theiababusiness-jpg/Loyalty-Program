/* utils.js — أدوات عرض عامة (بدون منطق أعمال؛ الخادم هو المرجع). */
(function () {
  'use strict';
  var H = (window.H = window.H || {});
  H.actions = H.actions || {};
  H.ui = Object.assign(
    {
      view: 'overview',
      selCustomer: null,
      scanLog: [],
      scanOpen: false,
      scanMessage: null,
      rewardMode: 'stamps',
      benefitType: 'amount',
      custQuery: '',
      custPage: 1,
      custTotal: 0,
      custPages: 1,
      reportRange: '30',
      auditQuery: '',
      auditTenant: 'all',
      historyFilter: 'all',
      editingRewardId: null,
      editingTierId: null,
      editingCampaignId: null,
      selectedTenantId: null,
    },
    H.ui || {}
  );
  H.me = null; // {kind, user?, customer?, tenant, memberships?}
  H.token = '';
  H.activePortal = null; // 'engineer' | 'manager' | 'customer' | null

  H.$ = function (s, root) { return (root || document).querySelector(s); };
  H.$$ = function (s, root) { return Array.from((root || document).querySelectorAll(s)); };
  H.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  H.fmt = function (n) {
    var v = Number(n || 0);
    return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  };
  H.fmtCompact = function (n) {
    var v = Number(n || 0);
    var abs = Math.abs(v);
    if (abs >= 1e6) return (v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 }) + 'M';
    if (abs >= 1e5) return (v / 1e3).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'K';
    return H.fmt(v);
  };
  H.num = function (v, def) {
    var n = parseFloat(v);
    return Number.isFinite(n) ? n : (def == null ? 0 : def);
  };
  H.money = function (n, tenant, compact) {
    var cur = tenant && tenant.currency ? tenant.currency : 'ر.س';
    return (compact ? H.fmtCompact(n) : H.fmt(n)) + ' ' + cur;
  };
  H.deltaBadge = function (delta, invert) {
    if (delta === null || delta === undefined || isNaN(delta)) return '';
    var d = Number(delta);
    var arrow = d > 0 ? '↑' : (d < 0 ? '↓' : '—');
    var good = invert ? (d < 0) : (d > 0);
    var bad = invert ? (d > 0) : (d < 0);
    var cls = good ? 'ok' : (bad ? 'bad' : 'flatb');
    var sign = d > 0 ? '+' : '';
    return '<span class="badge ' + cls + ' delta-badge">' + arrow + ' ' + sign + d.toFixed(1).replace(/\.0$/, '') + '%</span>';
  };
  H.periodLabel = function (startIso, endIso) {
    if (!startIso && !endIso) return 'منذ البداية';
    if (!startIso) return 'حتى ' + H.dateAr(endIso);
    if (startIso === endIso) return H.dateAr(endIso);
    return H.dateAr(startIso) + ' – ' + H.dateAr(endIso);
  };
  H.truncSpan = function (text, extraHtml) {
    var s = String(text || '');
    return '<span class="trunc-wrap" tabindex="0" title="' + H.esc(s) + '" data-full="' + H.esc(s) + '">' +
      '<span class="trunc">' + H.esc(s) + '</span>' + (extraHtml || '') + '</span>';
  };
  var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  H.dateAr = function (s) {
    if (!s) return '—';
    var d = new Date(s);
    if (isNaN(d.getTime())) return '—';
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  };
  H.dateTimeAr = function (s) {
    if (!s) return '—';
    var d = new Date(s);
    if (isNaN(d.getTime())) return '—';
    var hh = String(d.getHours()).padStart(2, '0'), mm = String(d.getMinutes()).padStart(2, '0');
    return H.dateAr(s) + ' — ' + hh + ':' + mm;
  };
  /* قيمة مناسبة لحقول <input type=date/datetime-local> */
  H.isoDateInput = function (s) {
    if (!s) return '';
    var d = new Date(s);
    if (isNaN(d.getTime())) return '';
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };
  H.download = function (name, content, type) {
    var blob = new Blob([content], { type: type || 'application/octet-stream' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 300);
  };
  H.csvCell = function (v) {
    var s = String(v == null ? '' : v);
    return '"' + s.replace(/"/g, '""') + '"';
  };
  H.csv = function (rows) {
    return '\uFEFF' + rows.map(function (r) { return r.map(H.csvCell).join(','); }).join('\r\n');
  };
  H.copyText = function (text) {
    function done() { H.toast('نُسخ: ' + text, 'success'); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { H.toast(text); });
    } else { done(); H.toast(text); }
  };
  H.isValidPhone = function (p) {
    var c = String(p || '').replace(/[\s\-()]/g, '');
    return /^(\+?\d{10,15}|05\d{8})$/.test(c);
  };
  /* تطبيع عربي للبحث (همزات/تاء مربوطة/تشكيل) — يعمل على الطرفين */
  H.normalizeAr = function (s) {
    return String(s || '').toLowerCase()
      .replace(/[ً-ٰٟ]/g, '')
      .replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .replace(/\s+/g, ' ').trim();
  };
  H.info = function (t) {
    return ' <button type="button" class="info" data-tip="' + H.esc(t) + '" aria-label="' + H.esc(t) + '">i</button>';
  };
  H.onAction = function (name, fn) { H.actions[name] = fn; };
})();
