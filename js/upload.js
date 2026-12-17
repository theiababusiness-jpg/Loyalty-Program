/* upload.js — أداة رفع الملفات (المهارة 2): Drag & Drop + تقدم دائري + استئناف عند التوقف + Hover Metadata + رفع جماعي. */
(function () {
  'use strict';
  var H = window.H, esc = H.esc;

  function fmtBytes(bytes) {
    var b = Number(bytes || 0);
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(2) + ' MB';
  }

  function fileTypeLabel(file) {
    var ext = (file.name.split('.').pop() || '').toUpperCase();
    return ext || file.type || 'FILE';
  }

  function circularSvg(pct) {
    var r = 16, c = 2 * Math.PI * r;
    var p = Math.max(0, Math.min(100, Math.round(pct || 0)));
    var off = c - (p / 100) * c;
    return '<div class="circular-prog">' +
      '<svg viewBox="0 0 40 40"><circle class="track" cx="20" cy="20" r="' + r + '"/>' +
      '<circle class="fill" cx="20" cy="20" r="' + r + '" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '"/></svg>' +
      '<span>' + p + '%</span></div>';
  }

  H.createUploadWidget = function (opts) {
    var root = typeof opts.container === 'string' ? H.$(opts.container) : opts.container;
    if (!root) return null;
    var multiple = opts.multiple !== false;
    var items = []; // {id, file, status:'queued'|'uploading'|'paused'|'done'|'error'|'canceled', pct, uploadedBytes, speed, detail, metaExtra, resumeFn, canceled}
    var seq = 0;

    function render() {
      var doneCount = items.filter(function (x) { return x.status === 'done'; }).length;
      var totalCount = items.length;
      var summaryHtml = totalCount
        ? '<div class="upload-summary"><span>' + doneCount + ' من ' + totalCount + ' مكتمل</span>' +
          (doneCount > 0 && opts.onReviewAll ? '<button type="button" class="btn ghost small" data-up-review="1">مراجعة النتائج</button>' : '') +
          '</div>'
        : '';

      var listHtml = items.map(function (it) {
        var f = it.file;
        var stBadge = it.status === 'done' ? '<span class="badge ok">تم</span>'
          : it.status === 'error' ? '<span class="badge bad">فشل</span>'
          : it.status === 'paused' ? '<span class="badge warn">متوقف</span>'
          : it.status === 'canceled' ? '<span class="badge flatb">ملغى</span>'
          : '<span class="badge">جارٍ الرفع</span>';
        var progLine = it.pct + '% — ' + fmtBytes(it.uploadedBytes) + ' من ' + fmtBytes(f.size) + (it.speed ? ' — ' + it.speed : '');
        var metaRows =
          '<div><b>الاسم:</b> ' + esc(f.name) + '</div>' +
          '<div><b>النوع:</b> ' + esc(fileTypeLabel(f)) + '</div>' +
          '<div><b>الحجم:</b> ' + fmtBytes(f.size) + '</div>' +
          (it.metaExtra ? '<div><b>المحتوى:</b> ' + esc(it.metaExtra) + '</div>' : '') +
          '<div><b>التاريخ:</b> ' + esc(H.dateTimeAr(new Date(f.lastModified || Date.now()))) + '</div>';

        var btns = '';
        if (it.status === 'uploading') {
          btns = '<button type="button" class="btn ghost small" data-up-cancel="' + it.id + '">إلغاء</button>';
        } else if ((it.status === 'paused' || it.status === 'error') && it.resumeFn) {
          btns = '<button type="button" class="btn small" data-up-resume="' + it.id + '">استئناف من ' + it.pct + '%</button>';
        }

        return '<div class="upload-item">' +
          circularSvg(it.pct) +
          '<div class="file-meta-wrap">' +
          '<div class="row row-between"><span class="file-name">' + esc(f.name) + '</span>' + stBadge + '</div>' +
          '<div class="file-meta-card">' + metaRows + '</div>' +
          '<div class="muted" style="font-size:12px">' + esc(it.detail || progLine) + '</div>' +
          '<div class="upload-bar-mini"><div style="width:' + it.pct + '%"></div></div>' +
          '</div>' +
          '<div class="row">' + btns + '</div></div>';
      }).join('');

      root.innerHTML =
        '<div class="dropzone" tabindex="0" role="button" aria-label="' + esc(opts.title || 'رفع ملف') + '">' +
        '<div class="dropzone-title" id="dzTitle">' + esc(opts.title || 'اسحب الملفات وأفلتها هنا أو اضغط للاختيار') + '</div>' +
        '<div class="muted" style="margin-top:4px">' + esc(opts.hint || '') + '</div>' +
        '<input type="file" class="hidden" ' + (opts.accept ? 'accept="' + esc(opts.accept) + '"' : '') + (multiple ? ' multiple' : '') + '>' +
        '</div>' + summaryHtml + (listHtml ? '<div class="upload-list">' + listHtml + '</div>' : '');

      var dz = root.querySelector('.dropzone');
      var inp = dz.querySelector('input[type="file"]');
      var dzTitle = dz.querySelector('#dzTitle');
      var defaultTitle = opts.title || 'اسحب الملفات وأفلتها هنا أو اضغط للاختيار';

      dz.addEventListener('click', function () { inp.click(); });
      dz.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } });
      dz.addEventListener('dragenter', function (e) {
        e.preventDefault(); dz.classList.add('dragover'); dzTitle.textContent = 'أفلت الملف للرفع';
      });
      dz.addEventListener('dragover', function (e) {
        e.preventDefault(); dz.classList.add('dragover'); dzTitle.textContent = 'أفلت الملف للرفع';
      });
      dz.addEventListener('dragleave', function (e) {
        if (!dz.contains(e.relatedTarget)) { dz.classList.remove('dragover'); dzTitle.textContent = defaultTitle; }
      });
      dz.addEventListener('drop', function (e) {
        e.preventDefault(); dz.classList.remove('dragover'); dzTitle.textContent = defaultTitle;
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
      });
      inp.addEventListener('change', function () {
        if (this.files && this.files.length) addFiles(this.files);
        this.value = '';
      });

      root.querySelectorAll('[data-up-cancel]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var it = items.find(function (x) { return x.id === +btn.dataset.upCancel; });
          if (it) { it.canceled = true; it.status = 'canceled'; it.detail = 'تم إلغاء هذا الملف'; render(); }
        });
      });
      root.querySelectorAll('[data-up-resume]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var it = items.find(function (x) { return x.id === +btn.dataset.upResume; });
          if (it && it.resumeFn) { it.status = 'uploading'; render(); it.resumeFn(); }
        });
      });
      var revBtn = root.querySelector('[data-up-review]');
      if (revBtn && opts.onReviewAll) {
        revBtn.addEventListener('click', function () { opts.onReviewAll(items); });
      }
    }

    function addFiles(fileList) {
      var list = Array.from(fileList);
      if (!multiple) items = [];
      list.forEach(function (file) {
        var it = {
          id: ++seq, file: file, status: 'uploading', pct: 0, uploadedBytes: 0,
          speed: '', detail: '', metaExtra: '', resumeFn: null, canceled: false,
          startedAt: Date.now(),
        };
        items.unshift(it);
        processItem(it);
      });
      render();
    }

    async function processItem(it) {
      var ctrl = {
        isCanceled: function () { return it.canceled; },
        setMeta: function (txt) { it.metaExtra = txt; render(); },
        setProgress: function (pct, uploadedBytes, detail) {
          it.pct = Math.max(0, Math.min(99, Math.round(pct)));
          it.uploadedBytes = uploadedBytes != null ? uploadedBytes : Math.round((it.pct / 100) * it.file.size);
          var elapsed = Math.max((Date.now() - it.startedAt) / 1000, 0.2);
          it.speed = fmtBytes(it.uploadedBytes / elapsed) + '/s';
          it.detail = detail || '';
          render();
        },
        pause: function (reason, resumeFn) {
          it.status = 'paused';
          it.detail = reason || ('توقّف عند ' + it.pct + '% — تم حفظ التقدم، يمكنك الاستئناف');
          it.resumeFn = resumeFn;
          render();
        },
        fail: function (reason, resumeFn) {
          it.status = 'error';
          it.detail = reason || 'فشل الرفع';
          it.resumeFn = resumeFn || null;
          render();
        },
        done: function (detail, result) {
          it.status = 'done';
          it.pct = 100;
          it.uploadedBytes = it.file.size;
          it.detail = detail || 'اكتمل الرفع بنجاح';
          it.result = result;
          it.resumeFn = null;
          render();
        },
      };
      try {
        await opts.onProcessFile(it.file, ctrl);
      } catch (err) {
        if (!it.canceled && it.status !== 'paused' && it.status !== 'error') {
          ctrl.fail(err && err.message ? err.message : 'حدث خطأ أثناء الرفع');
        }
      }
    }

    render();
    return { render: render, getItems: function () { return items; } };
  };
})();
