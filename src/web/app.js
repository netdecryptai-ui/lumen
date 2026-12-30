/* ==========================================================================
   Lumen — front-end controller
   Vanilla JS, no external dependencies. Everything is rendered locally and
   talks only to the loopback API on this machine.
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Tiny helpers                                                         */
  /* ------------------------------------------------------------------ */

  var TOKEN = (document.querySelector('meta[name="lumen-token"]') || {}).content || '';
  var HIST_MAX = 90;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var arr = function (x) { return Array.isArray(x) ? x : (x === null || x === undefined ? [] : [x]); };
  var clamp = function (v, lo, hi) { return Math.max(lo, Math.min(hi, v)); };
  var num = function (v, fallback) { var n = Number(v); return isFinite(n) ? n : (fallback || 0); };

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function svg(name, cls) {
    return '<svg class="ic' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }
  function ext(name) { return '.' + name; }

  var intFmt = new Intl.NumberFormat('en-US');
  function fmtInt(n) { return intFmt.format(Math.round(num(n))); }

  var UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  function bytesParts(n, suffix) {
    n = Math.max(0, num(n));
    if (n < 1024) return { v: String(Math.round(n)), u: 'B' + (suffix || '') };
    var i = Math.min(UNITS.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    var v = n / Math.pow(1024, i);
    var d = v >= 100 ? 0 : (v >= 10 ? 1 : 2);
    return { v: v.toFixed(d), u: UNITS[i] + (suffix || '') };
  }
  function fmtBytes(n, digits) {
    n = Math.max(0, num(n));
    if (n < 1024) return Math.round(n) + ' B';
    var i = Math.min(UNITS.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    var v = n / Math.pow(1024, i);
    var d = digits === undefined ? (v >= 100 ? 0 : (v >= 10 ? 1 : 2)) : digits;
    return v.toFixed(d) + ' ' + UNITS[i];
  }
  function fmtRate(bps) {
    bps = Math.max(0, num(bps));
    if (bps < 1024) return Math.round(bps) + ' B/s';
    return fmtBytes(bps, undefined).replace(' B', '') + '/s';
  }
  function rateParts(bps) { return bytesParts(Math.max(0, num(bps)), '/s'); }

  function fmtUptime(secs) {
    secs = Math.max(0, Math.floor(num(secs)));
    var d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60);
    if (d > 0) return d + 'd ' + h + 'h ' + m + 'm';
    if (h > 0) return h + 'h ' + m + 'm';
    return m + 'm ' + (secs % 60) + 's';
  }
  function fmtDuration(secs) {
    secs = Math.max(0, Math.floor(num(secs)));
    if (secs < 60) return secs + 's';
    if (secs < 3600) return Math.floor(secs / 60) + 'm ' + (secs % 60) + 's';
    if (secs < 86400) { var h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60); return h + 'h ' + (m ? m + 'm' : ''); }
    var d = Math.floor(secs / 86400), hh = Math.floor((secs % 86400) / 3600);
    return d + 'd ' + (hh ? hh + 'h' : '');
  }
  function fmtMs(ms) {
    ms = num(ms);
    if (ms < 1000) return Math.round(ms) + ' ms';
    if (ms < 60000) return (ms / 1000).toFixed(1) + ' s';
    return Math.floor(ms / 60000) + 'm ' + Math.round((ms % 60000) / 1000) + 's';
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function clockTime(ts) {
    var d = new Date(ts);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtFileDate(secs) {
    secs = num(secs);
    if (!secs) return '—';
    var d = new Date(secs * 1000), now = new Date();
    var hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    var sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return 'Today, ' + hm;
    if (d.getFullYear() === now.getFullYear()) return MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + hm;
    return MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
  }
  function fmtDateTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear() + ' · ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function plural(n, word) { n = Math.round(num(n)); return fmtInt(n) + ' ' + word + (n === 1 ? '' : 's'); }
  function dirOf(path) {
    var i = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
    return i > 0 ? path.slice(0, i) : path;
  }
  function baseName(path) {
    var i = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
    return i >= 0 ? path.slice(i + 1) : path;
  }
  function greeting() {
    var h = new Date().getHours();
    if (h < 5) return 'Good night';
    if (h < 12) return 'Good morning';
    if (h < 18) return 'Good afternoon';
    return 'Good evening';
  }

  /* ------------------------------------------------------------------ */
  /* Colors & theme                                                       */
  /* ------------------------------------------------------------------ */

  var C = {};
  function readColors() {
    var cs = getComputedStyle(document.documentElement);
    var g = function (name) { return cs.getPropertyValue(name).trim(); };
    C = {
      cyan: g('--cyan-rgb'), violet: g('--violet-rgb'), mint: g('--mint-rgb'), amber: g('--amber-rgb'),
      rose: g('--rose-rgb'), blue: g('--blue-rgb'), danger: g('--danger-rgb'),
      light: document.documentElement.getAttribute('data-theme') === 'light',
      track: g('--track')
    };
    C.grid = C.light ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.11)';
    C.tick = C.light ? '#64748b' : '#8b98ae';
    C.dotRing = C.light ? 'rgba(255,255,255,0.85)' : 'rgba(10,16,28,0.9)';
    return C;
  }
  function rgba(rgb, a) { return 'rgba(' + rgb + ', ' + a + ')'; }
  function cssVar(rgb, a) { return a === undefined ? 'rgb(var(--' + rgb + '-rgb))' : 'rgba(var(--' + rgb + '-rgb), ' + a + ')'; }

  /* ------------------------------------------------------------------ */
  /* Canvas charts (HiDPI, responsive, zero dependencies)                 */
  /* ------------------------------------------------------------------ */

  function setupCanvas(canvas) {
    var dpr = Math.min(3, window.devicePixelRatio || 1);
    var w = Math.max(1, Math.round(canvas.clientWidth || canvas.parentElement.clientWidth || 300));
    var h = Math.max(1, Math.round(canvas.clientHeight || 160));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }

  function niceMax(v) {
    v = Math.max(0, num(v));
    if (v <= 1) return 1;
    var exp = Math.pow(10, Math.floor(Math.log(v) / Math.LN10));
    var f = v / exp;
    var nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return nf * exp;
  }

  function drawSpark(canvas, values, rgb, opts) {
    if (!canvas || !canvas.isConnected) return;
    opts = opts || {};
    values = values || [];
    var s = setupCanvas(canvas), ctx = s.ctx, w = s.w, h = s.h;
    ctx.clearRect(0, 0, w, h);
    var max = opts.max || Math.max(1, Math.max.apply(null, values.concat([0])));
    if (opts.percent) max = 100;
    var padT = 5, padB = 4;
    var n = values.length;
    var start = HIST_MAX - n;
    var xAt = function (i) { return ((start + i) / (HIST_MAX - 1)) * w; };
    var yAt = function (v) { return padT + (1 - clamp(v / max, 0, 1)) * (h - padT - padB); };
    if (n === 0) {
      ctx.strokeStyle = rgba(rgb, 0.25); ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(0, h - padB - 0.5); ctx.lineTo(w, h - padB - 0.5); ctx.stroke();
      return;
    }
    if (n === 1) {
      ctx.fillStyle = rgba(rgb, 0.9);
      ctx.beginPath(); ctx.arc(xAt(0), yAt(values[0]), 2.4, 0, Math.PI * 2); ctx.fill();
      return;
    }
    var grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, rgba(rgb, 0.32)); grad.addColorStop(1, rgba(rgb, 0));
    ctx.beginPath();
    ctx.moveTo(xAt(0), yAt(values[0]));
    for (var i = 1; i < n; i++) {
      var x0 = xAt(i - 1), y0 = yAt(values[i - 1]), x1 = xAt(i), y1 = yAt(values[i]);
      var mx = (x0 + x1) / 2;
      ctx.bezierCurveTo(mx, y0, mx, y1, x1, y1);
    }
    var lineEnd = xAt(n - 1);
    ctx.lineTo(lineEnd, h); ctx.lineTo(xAt(0), h); ctx.closePath();
    ctx.fillStyle = grad; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(xAt(0), yAt(values[0]));
    for (var j = 1; j < n; j++) {
      var ax = xAt(j - 1), ay = yAt(values[j - 1]), bx = xAt(j), by = yAt(values[j]);
      var amx = (ax + bx) / 2;
      ctx.bezierCurveTo(amx, ay, amx, by, bx, by);
    }
    ctx.strokeStyle = 'rgb(' + rgb + ')'; ctx.lineWidth = 1.9; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.stroke();
    // Leading dot
    var lx = lineEnd, ly = yAt(values[n - 1]);
    ctx.fillStyle = rgba(rgb, 0.22); ctx.beginPath(); ctx.arc(lx, ly, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgb(' + rgb + ')'; ctx.beginPath(); ctx.arc(lx, ly, 2.2, 0, Math.PI * 2); ctx.fill();
  }

  function drawDonut(canvas, fraction, rgb, opts) {
    if (!canvas || !canvas.isConnected) return;
    opts = opts || {};
    var s = setupCanvas(canvas), ctx = s.ctx, w = s.w, h = s.h;
    ctx.clearRect(0, 0, w, h);
    var cx = w / 2, cy = h / 2, thick = opts.thick || Math.max(8, w * 0.085);
    var r = Math.min(w, h) / 2 - thick / 2 - 1;
    var start = -Math.PI / 2;
    ctx.lineCap = 'round';
    ctx.lineWidth = thick;
    ctx.strokeStyle = opts.track || C.track;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    var f = clamp(num(fraction), 0, 1);
    if (f > 0.001) {
      var end = start + Math.PI * 2 * f;
      if (opts.segments) {
        // Multi-segment donut: opts.segments = [{value, rgb}]
        var total = opts.segments.reduce(function (a, b) { return a + b.value; }, 0) || 1;
        var ang = start, gap = 0.035;
        ctx.lineCap = 'butt';
        opts.segments.forEach(function (seg, idx) {
          var sweep = (seg.value / total) * Math.PI * 2;
          if (sweep <= gap) { ang += sweep; return; }
          ctx.strokeStyle = 'rgb(' + seg.rgb + ')';
          ctx.beginPath(); ctx.arc(cx, cy, r, ang + gap / 2, ang + sweep - gap / 2 + (idx === opts.segments.length - 1 ? gap / 2 : 0)); ctx.stroke();
          ang += sweep;
        });
      } else {
        var grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, 'rgb(' + rgb + ')');
        grad.addColorStop(1, rgba(rgb, 0.65));
        ctx.strokeStyle = grad;
        ctx.beginPath(); ctx.arc(cx, cy, r, start, end); ctx.stroke();
        // Soft glow at the tip
        ctx.fillStyle = rgba(rgb, 0.25);
        ctx.beginPath(); ctx.arc(cx + Math.cos(end) * r, cy + Math.sin(end) * r, thick * 0.95, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  var charts = [];
  function disposeCharts() {
    charts.forEach(function (c) { if (c.destroy) c.destroy(); });
    charts = [];
  }

  /**
   * Live line chart.
   * cfg: { percent, format, fixedMax, maxPoints, yTicks, fill, smooth }
   * series: [{ values: [], color: '95, 231, 245', label, fill, format }]
   */
  function LineChart(canvas, tipEl, cfg) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tip = tipEl || null;
    this.cfg = Object.assign({ percent: false, format: function (v) { return Math.round(v) + '%'; }, fixedMax: null, maxPoints: HIST_MAX, yTicks: 4, fill: true }, cfg || {});
    this.series = [];
    this.labels = [];
    this.hoverIdx = -1;
    this.w = 0; this.h = 0;
    var self = this;
    this._onMove = function (e) { self.pointer(e.clientX, e.clientY, true); };
    this._onLeave = function () { self.hoverIdx = -1; self.hideTip(); self.draw(); };
    canvas.addEventListener('pointermove', this._onMove);
    canvas.addEventListener('pointerleave', this._onLeave);
    this._ro = null;
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(function () { self.draw(); });
      this._ro.observe(canvas);
    }
    this._onWin = function () { self.draw(); };
    window.addEventListener('resize', this._onWin);
    charts.push(this);
    this.draw();
  }
  LineChart.prototype.destroy = function () {
    this.canvas.removeEventListener('pointermove', this._onMove);
    this.canvas.removeEventListener('pointerleave', this._onLeave);
    window.removeEventListener('resize', this._onWin);
    if (this._ro) this._ro.disconnect();
  };
  LineChart.prototype.setData = function (series, labels) {
    this.series = series || [];
    this.labels = labels || [];
    if (this.hoverIdx >= this.labels.length) this.hoverIdx = -1;
    this.draw();
  };
  LineChart.prototype.hideTip = function () { if (this.tip) this.tip.classList.remove('show'); };
  LineChart.prototype.pointer = function (clientX, clientY, showTip) {
    var rect = this.canvas.getBoundingClientRect();
    var x = clientX - rect.left, y = clientY - rect.top;
    var pad = this.pad || { l: 46, r: 14, t: 14, b: 26 };
    var pw = this.w - pad.l - pad.r;
    var n = this.labels.length, maxPts = this.cfg.maxPoints;
    if (n < 2 || x < pad.l - 10 || x > this.w - pad.r + 10) { if (this.hoverIdx !== -1) { this.hoverIdx = -1; this.hideTip(); this.draw(); } return; }
    var slot = clamp(Math.round(((x - pad.l) / Math.max(1, pw)) * (maxPts - 1)), 0, maxPts - 1);
    var idx = clamp(slot - (maxPts - n), 0, n - 1);
    if (idx !== this.hoverIdx) { this.hoverIdx = idx; this.draw(); }
    if (showTip) this.showTip(idx, x, y);
  };
  LineChart.prototype.showTip = function (idx, x, y) {
    if (!this.tip) return;
    var label = this.labels[idx];
    var html = '<div class="tt-time">' + (typeof label === 'number' ? clockTime(label) : esc(label)) + '</div>';
    this.series.forEach(function (s) {
      var v = s.values[idx];
      if (v === undefined) return;
      var f = s.format || this.cfg.format;
      html += '<div class="tt-row"><span><i style="background:rgb(' + s.color + ')"></i>' + esc(s.label) + '</span><b>' + esc(f(v)) + '</b></div>';
    }, this);
    this.tip.innerHTML = html;
    this.tip.classList.add('show');
    var rect = this.canvas.getBoundingClientRect();
    var tw = this.tip.offsetWidth || 140, th = this.tip.offsetHeight || 60;
    var left = x + 16;
    if (left + tw > rect.width - 4) left = x - tw - 14;
    left = clamp(left, 4, Math.max(4, rect.width - tw - 4));
    var top = clamp(y - th - 10, 4, Math.max(4, rect.height - th - 4));
    this.tip.style.left = left + 'px';
    this.tip.style.top = top + 'px';
  };
  LineChart.prototype.draw = function () {
    if (!this.canvas.isConnected) return;
    var s = setupCanvas(this.canvas), ctx = s.ctx, w = s.w, h = s.h;
    this.w = w; this.h = h;
    var cfg = this.cfg, pad = { l: 46, r: 14, t: 14, b: 26 };
    if (w < 140) pad.l = 38;
    this.pad = pad;
    var pw = Math.max(1, w - pad.l - pad.r), ph = Math.max(1, h - pad.t - pad.b);
    ctx.clearRect(0, 0, w, h);
    var n = this.labels.length, maxPts = cfg.maxPoints;
    var allMax = 0;
    this.series.forEach(function (sr) { sr.values.forEach(function (v) { if (v > allMax) allMax = v; }); });
    var yMax = cfg.fixedMax || (cfg.percent ? 100 : niceMax(allMax * 1.08 || 1));
    var ticks = cfg.yTicks;
    ctx.font = '10.5px "Cascadia Code", Consolas, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    for (var t = 0; t <= ticks; t++) {
      var yy = pad.t + ph * (1 - t / ticks);
      ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pad.l, Math.round(yy) + 0.5); ctx.lineTo(w - pad.r, Math.round(yy) + 0.5); ctx.stroke();
      ctx.fillStyle = C.tick;
      ctx.fillText(cfg.format(yMax * t / ticks), pad.l - 8, yy);
    }
    // X axis labels
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'center';
    var xTicks = w < 420 ? 3 : 5;
    for (var xt = 0; xt < xTicks; xt++) {
      var frac = xt / (xTicks - 1);
      var xx = pad.l + pw * frac;
      var slot = Math.round(frac * (maxPts - 1));
      var idx = slot - (maxPts - n);
      var txt = (n > 0 && idx >= 0 && this.labels[idx] !== undefined) ? (typeof this.labels[idx] === 'number' ? clockTime(this.labels[idx]).slice(0, 5) : String(this.labels[idx])) : '';
      ctx.fillStyle = C.tick;
      ctx.textAlign = xt === 0 ? 'left' : (xt === xTicks - 1 ? 'right' : 'center');
      if (txt) ctx.fillText(txt, xx, h - 7);
    }
    if (n === 0) {
      ctx.fillStyle = C.tick; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '12px "Segoe UI Variable Text", "Segoe UI", sans-serif';
      ctx.fillText('Collecting live data…', pad.l + pw / 2, pad.t + ph / 2);
      return;
    }
    var self = this;
    var xAt = function (i) { return pad.l + ((maxPts - n + i) / (maxPts - 1)) * pw; };
    var yAt = function (v) { return pad.t + (1 - clamp(v / yMax, 0, 1)) * ph; };
    ctx.save();
    ctx.beginPath(); ctx.rect(pad.l - 1, pad.t - 4, pw + 2, ph + 8); ctx.clip();
    this.series.forEach(function (sr) {
      var vals = sr.values, m = Math.min(vals.length, n);
      if (m === 0) return;
      var pts = [];
      for (var i = 0; i < m; i++) pts.push([xAt(i + (n - m)), yAt(vals[i])]);
      var strokePath = function () {
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
        if (pts.length === 1) return;
        if (cfg.smooth === false) {
          for (var k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
        } else {
          for (var k2 = 1; k2 < pts.length; k2++) {
            var p0 = pts[k2 - 2] || pts[k2 - 1], p1 = pts[k2 - 1], p2 = pts[k2], p3 = pts[k2 + 1] || p2;
            var c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
            var c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
            c1y = clamp(c1y, pad.t - 2, pad.t + ph + 2); c2y = clamp(c2y, pad.t - 2, pad.t + ph + 2);
            ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p2[0], p2[1]);
          }
        }
      };
      if (sr.fill !== false && cfg.fill !== false) {
        strokePath();
        ctx.lineTo(pts[pts.length - 1][0], pad.t + ph);
        ctx.lineTo(pts[0][0], pad.t + ph);
        ctx.closePath();
        var g = ctx.createLinearGradient(0, pad.t, 0, pad.t + ph);
        g.addColorStop(0, rgba(sr.color, 0.3)); g.addColorStop(0.75, rgba(sr.color, 0.04)); g.addColorStop(1, rgba(sr.color, 0));
        ctx.fillStyle = g; ctx.fill();
      }
      strokePath();
      ctx.strokeStyle = 'rgb(' + sr.color + ')'; ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.shadowColor = rgba(sr.color, 0.45); ctx.shadowBlur = 10; ctx.shadowOffsetY = 2;
      ctx.stroke();
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
      // Leading point
      var lp = pts[pts.length - 1];
      ctx.fillStyle = rgba(sr.color, 0.22); ctx.beginPath(); ctx.arc(lp[0], lp[1], 6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgb(' + sr.color + ')'; ctx.beginPath(); ctx.arc(lp[0], lp[1], 3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = C.dotRing; ctx.beginPath(); ctx.arc(lp[0], lp[1], 1.2, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
    // Hover crosshair
    if (this.hoverIdx >= 0 && this.hoverIdx < n) {
      var hx = xAt(this.hoverIdx);
      ctx.strokeStyle = C.light ? 'rgba(15,23,42,0.22)' : 'rgba(226,232,240,0.24)';
      ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(Math.round(hx) + 0.5, pad.t); ctx.lineTo(Math.round(hx) + 0.5, pad.t + ph); ctx.stroke();
      ctx.setLineDash([]);
      this.series.forEach(function (sr2) {
        var v = sr2.values[self.hoverIdx];
        if (v === undefined) return;
        var py = yAt(v);
        ctx.fillStyle = C.dotRing; ctx.beginPath(); ctx.arc(hx, py, 5.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgb(' + sr2.color + ')'; ctx.beginPath(); ctx.arc(hx, py, 3.6, 0, Math.PI * 2); ctx.fill();
      });
    }
  };


  /* ------------------------------------------------------------------ */
  /* Application state                                                    */
  /* ------------------------------------------------------------------ */

  var state = {
    boot: null, live: true, ready: false, route: '', theme: 'dark',
    metrics: null, metricsErr: 0, timer: null, clockTimer: null, fetchingMetrics: false,
    specs: { status: 'idle', data: null, error: null, timer: null, fetching: false }
  };
  var hist = { ts: [], cpu: [], mem: [], rx: [], tx: [], dr: [], dw: [] };
  var currentRoute = null;
  var currentName = '';
  var activeModalClose = null;

  /* ------------------------------------------------------------------ */
  /* API                                                                  */
  /* ------------------------------------------------------------------ */

  function api(path, opts) {
    opts = opts || {};
    var method = opts.method || 'GET';
    var timeoutMs = opts.timeoutMs === undefined ? 30000 : opts.timeoutMs;
    var controller = null, timer = null;
    var init = { method: method, headers: { 'X-Lumen-Token': TOKEN }, cache: 'no-store' };
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    if (timeoutMs > 0 && window.AbortController) {
      controller = new AbortController();
      init.signal = controller.signal;
      timer = setTimeout(function () { controller.abort(); }, timeoutMs);
    }
    return fetch(path, init).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        if (!res.ok) {
          var msg = (data && data.error) ? data.error : ('Request failed (' + res.status + ').');
          var err = new Error(msg); err.status = res.status; throw err;
        }
        return data;
      });
    }, function (err) {
      if (err && err.name === 'AbortError') throw new Error('The request timed out. Please try again.');
      throw new Error('Can\'t reach the local Lumen service. Is Lumen still running?');
    }).finally(function () { if (timer) clearTimeout(timer); });
  }

  /* ------------------------------------------------------------------ */
  /* Toasts & modals                                                      */
  /* ------------------------------------------------------------------ */

  function toast(message, opts) {
    opts = opts || {};
    var type = opts.type || 'info';
    var root = $('#toasts');
    if (!root) return;
    while (root.children.length >= 4) root.removeChild(root.firstChild);
    var icon = type === 'success' ? 'check' : type === 'error' ? 'alert' : type === 'warn' ? 'alert' : 'info';
    var el = document.createElement('div');
    el.className = 'toast ' + type;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.innerHTML = '<span class="toast-ic">' + svg(icon) + '</span><div class="toast-msg">' + (opts.title ? '<b>' + esc(opts.title) + '</b> ' : '') + esc(message) + '</div>';
    root.appendChild(el);
    var life = opts.timeout || (type === 'error' ? 7000 : 4200);
    var gone = false;
    var dismiss = function () {
      if (gone) return; gone = true;
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 260);
    };
    var t = setTimeout(dismiss, life);
    el.addEventListener('click', function () { clearTimeout(t); dismiss(); });
  }

  function closeModal(result) {
    var fn = activeModalClose;
    activeModalClose = null;
    if (fn) fn(result);
  }

  /**
   * Opens a confirm dialog. Resolves true when confirmed, false otherwise.
   * opts: { title, body (html string), confirmText, cancelText, danger, icon, points: [{text, warn}] }
   */
  function modal(opts) {
    return new Promise(function (resolve) {
      if (activeModalClose) closeModal(false);
      var root = $('#modal-root');
      var backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop';
      var points = '';
      if (opts.points && opts.points.length) {
        points = '<div class="modal-points' + (opts.warnPoints ? ' warn' : '') + '">' + opts.points.map(function (p) {
          return '<div>' + svg(p.warn ? 'alert' : 'check') + '<span>' + p.html + '</span></div>';
        }).join('') + '</div>';
      }
      backdrop.innerHTML =
        '<div class="modal' + (opts.danger ? ' danger' : '') + '" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
          '<div class="modal-ic">' + svg(opts.icon || (opts.danger ? 'alert' : 'info')) + '</div>' +
          '<h3 id="modal-title">' + esc(opts.title || 'Are you sure?') + '</h3>' +
          '<p>' + (opts.body || '') + '</p>' +
          points +
          '<div class="modal-actions">' +
            '<button class="btn ghost" type="button" data-modal="cancel">' + esc(opts.cancelText || 'Cancel') + '</button>' +
            '<button class="btn ' + (opts.danger ? 'danger' : 'primary') + '" type="button" data-modal="ok">' + esc(opts.confirmText || 'Confirm') + '</button>' +
          '</div>' +
        '</div>';
      var previousFocus = document.activeElement;
      var done = false;
      var finish = function (result) {
        if (done) return; done = true;
        document.removeEventListener('keydown', onKey, true);
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
        if (activeModalClose === finish) activeModalClose = null;
        if (previousFocus && previousFocus.focus) { try { previousFocus.focus({ preventScroll: true }); } catch (e) {} }
        resolve(result);
      };
      var onKey = function (e) {
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
        else if (e.key === 'Tab') {
          var btns = $$('button', backdrop);
          if (!btns.length) return;
          var idx = btns.indexOf(document.activeElement);
          if (e.shiftKey && (idx <= 0)) { e.preventDefault(); btns[btns.length - 1].focus(); }
          else if (!e.shiftKey && idx === btns.length - 1) { e.preventDefault(); btns[0].focus(); }
        }
      };
      activeModalClose = finish;
      document.addEventListener('keydown', onKey, true);
      backdrop.addEventListener('mousedown', function (e) { if (e.target === backdrop) finish(false); });
      backdrop.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('[data-modal]') : null;
        if (!b) return;
        finish(b.getAttribute('data-modal') === 'ok');
      });
      root.appendChild(backdrop);
      var focusBtn = $('[data-modal="' + (opts.danger ? 'cancel' : 'ok') + '"]', backdrop);
      if (focusBtn) focusBtn.focus();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Theme                                                                */
  /* ------------------------------------------------------------------ */

  function storedTheme() {
    try { return localStorage.getItem('lumen-theme'); } catch (e) { return null; }
  }
  function applyTheme(t, persist) {
    state.theme = t === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', state.theme === 'light' ? '#eef2f9' : '#060911');
    var icon = $('#theme-icon');
    if (icon) icon.setAttribute('href', state.theme === 'light' ? '#i-moon' : '#i-sun');
    var btn = $('#theme-btn');
    if (btn) {
      var label = state.theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme';
      btn.setAttribute('title', label); btn.setAttribute('aria-label', label);
    }
    readColors();
    if (persist) { try { localStorage.setItem('lumen-theme', state.theme); } catch (e) {} }
  }

  /* ------------------------------------------------------------------ */
  /* Shell                                                                */
  /* ------------------------------------------------------------------ */

  function openDrawer() {
    var sb = $('#sidebar'), sc = $('#scrim');
    if (sb) sb.classList.add('open');
    if (sc) sc.classList.add('open');
  }
  function closeDrawer() {
    var sb = $('#sidebar'), sc = $('#scrim');
    if (sb) sb.classList.remove('open');
    if (sc) sc.classList.remove('open');
  }

  function startClock() {
    var tick = function () {
      var el = $('#clock');
      if (el) el.textContent = clockTime(Date.now());
    };
    tick();
    if (state.clockTimer) clearInterval(state.clockTimer);
    state.clockTimer = setInterval(tick, 1000);
  }

  function setLive(on, silent) {
    state.live = !!on;
    var pill = $('#live-pill'), label = $('#live-label');
    if (pill) pill.classList.toggle('paused', !state.live);
    if (label) label.textContent = state.live ? 'Live' : 'Paused';
    if (state.live) pollMetrics();
    if (!silent) toast(state.live ? 'Live updates resumed.' : 'Live updates paused. Charts are frozen until you resume.', { type: state.live ? 'success' : 'info', timeout: 2600 });
  }

  function bindShell() {
    var menu = $('#menu-btn'); if (menu) menu.addEventListener('click', openDrawer);
    var scrim = $('#scrim'); if (scrim) scrim.addEventListener('click', closeDrawer);
    $$('.nav-item').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var r = btn.getAttribute('data-route');
        closeDrawer();
        if (location.hash === '#' + r) { window.scrollTo({ top: 0, behavior: 'smooth' }); }
        else location.hash = '#' + r;
      });
    });
    var brand = $('.brand');
    if (brand) brand.addEventListener('click', function (e) { e.preventDefault(); closeDrawer(); if (location.hash === '#overview' || !location.hash) window.scrollTo({ top: 0, behavior: 'smooth' }); else location.hash = '#overview'; });
    var themeBtn = $('#theme-btn');
    if (themeBtn) themeBtn.addEventListener('click', function () {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark', true);
      // Redraw the active screen so canvas art picks up the new palette.
      if (currentRoute && currentRoute.onTheme) currentRoute.onTheme(); else if (state.ready) renderRoute();
    });
    var pill = $('#live-pill'); if (pill) pill.addEventListener('click', function () { setLive(!state.live); });
    var quit = $('#quit-btn');
    if (quit) quit.addEventListener('click', function () {
      modal({
        title: 'Quit Lumen?',
        body: 'This closes the local Lumen service and stops live monitoring. Your files are untouched.',
        confirmText: 'Quit Lumen', icon: 'power',
        points: [{ html: 'Monitoring and the local web server stop immediately.' }, { html: 'Reopen <b>Lumen.exe</b> any time to continue.' }]
      }).then(function (ok) {
        if (!ok) return;
        quit.classList.add('disabled');
        api('/api/shutdown', { method: 'POST', body: {}, timeoutMs: 4000 }).then(function () { showShutdown(); }, function (err) {
          if (err && err.status) { toast(err.message, { type: 'error' }); return; }
          // Connection dropped as the server exited: that is the expected outcome.
          showShutdown();
        });
      });
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrawer(); });
  }

  function showShutdown() {
    if (state.timer) clearInterval(state.timer);
    if (state.clockTimer) clearInterval(state.clockTimer);
    if (state.specs.timer) clearTimeout(state.specs.timer);
    disposeCharts();
    var root = $('#shutdown-root');
    if (root) {
      root.innerHTML =
        '<div class="shutdown" role="alertdialog" aria-label="Lumen stopped">' +
          '<div class="shutdown-mark"><svg viewBox="0 0 40 40" aria-hidden="true"><use href="#i-logo"></use></svg></div>' +
          '<h2>Lumen has stopped</h2>' +
          '<p>The local server is shut down and live monitoring has ended. You can safely close this tab.</p>' +
          '<small>Reopen Lumen.exe from your desktop whenever you need it again.</small>' +
        '</div>';
    }
  }

  /* ------------------------------------------------------------------ */
  /* Routing                                                              */
  /* ------------------------------------------------------------------ */

  var ROUTES = {
    overview: { title: 'Overview', render: renderOverview },
    performance: { title: 'Performance', render: renderPerformance },
    cleaner: { title: 'Storage cleaner', render: renderCleaner },
    processes: { title: 'Processes', render: renderProcesses },
    specs: { title: 'PC specs', render: renderSpecs }
  };

  function renderRoute() {
    if (!state.ready) return;
    var name = (location.hash || '').replace(/^#\/?/, '').split('?')[0];
    if (!ROUTES[name]) {
      name = 'overview';
      if (location.hash !== '#overview') { try { history.replaceState(null, '', '#overview'); } catch (e) { location.hash = '#overview'; } }
    }
    if (currentRoute && currentRoute.destroy) { try { currentRoute.destroy(); } catch (e) { console.error(e); } }
    disposeCharts();
    closeDrawer();
    currentName = name;
    state.route = name;
    $$('.nav-item').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-route') === name); });
    var crumb = $('#crumb-current'); if (crumb) crumb.textContent = ROUTES[name].title;
    document.title = ROUTES[name].title + ' · Lumen';
    var view = $('#view');
    if (!view) return;
    view.classList.remove('view-enter');
    view.innerHTML = '';
    void view.offsetWidth;
    var ctx = ROUTES[name].render(view) || {};
    currentRoute = ctx;
    view.classList.add('view-enter');
    if (state.metrics && ctx.update) ctx.update(state.metrics);
    window.scrollTo(0, 0);
  }

  /* ------------------------------------------------------------------ */
  /* Metrics loop & history                                               */
  /* ------------------------------------------------------------------ */

  function pushHistory(m) {
    var dr = 0, dw = 0;
    arr(m.disks).forEach(function (d) { dr += num(d.read_bps); dw += num(d.write_bps); });
    var push = function (a, v) { a.push(v); if (a.length > HIST_MAX) a.shift(); };
    push(hist.ts, Math.round(num(m.ts) / 1000) * 1000);
    push(hist.cpu, num(m.cpu && m.cpu.usage_percent));
    push(hist.mem, num(m.memory && m.memory.percent));
    push(hist.rx, num(m.network && m.network.rx_bps));
    push(hist.tx, num(m.network && m.network.tx_bps));
    push(hist.dr, dr); push(hist.dw, dw);
  }

  function startMetrics() {
    if (state.timer) clearInterval(state.timer);
    pollMetrics();
    state.timer = setInterval(function () { if (state.live) pollMetrics(); }, 1000);
  }

  function pollMetrics() {
    if (state.fetchingMetrics) return;
    state.fetchingMetrics = true;
    api('/api/metrics', { timeoutMs: 5000 }).then(function (m) {
      state.fetchingMetrics = false;
      if (!m || typeof m !== 'object' || !m.cpu) { state.metricsErr++; return; }
      state.metrics = m;
      state.metricsErr = 0;
      pushHistory(m);
      if (currentRoute && currentRoute.update) currentRoute.update(m);
    }, function () {
      state.fetchingMetrics = false;
      state.metricsErr++;
      if (state.metricsErr === 3) toast('Lost connection to the Lumen service. Is Lumen still running?', { type: 'error' });
    });
  }


  /* ------------------------------------------------------------------ */
  /* Shared small pieces                                                  */
  /* ------------------------------------------------------------------ */

  var GLYPH_CYCLE = ['cyan', 'violet', 'mint', 'amber', 'blue', 'rose'];
  function glyphColor(name) {
    var h = 0, s = String(name || '?');
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    var key = GLYPH_CYCLE[h % GLYPH_CYCLE.length];
    return 'var(--' + key + '-rgb)';
  }
  function glyph(name) {
    var ch = String(name || '?').replace(/^[^A-Za-z0-9]+/, '').charAt(0) || '?';
    return '<span class="app-glyph" style="--c:' + glyphColor(name) + '">' + esc(ch) + '</span>';
  }
  function primaryDisk(m) {
    var disks = arr(m && m.disks).filter(function (d) { return num(d.total_bytes) > 0; });
    var fixed = disks.filter(function (d) { return !d.removable; });
    var pool = fixed.length ? fixed : disks;
    if (!pool.length) return null;
    return pool.reduce(function (a, b) { return num(b.percent) > num(a.percent) ? b : a; }, pool[0]);
  }
  function diskLabel(d) {
    return num(d.total_bytes) > 0 ? d.mount.replace(/[\\/]+$/, '') : '';
  }
  function batteryView(b) {
    if (!b || !b.has_battery) return null;
    var pct = clamp(Math.round(num(b.percent)), 0, 100);
    var stateText = b.charging ? 'Charging' : (b.plugged_in ? 'Plugged in' : 'On battery');
    return { pct: pct, state: stateText, charging: !!b.charging, plugged: !!b.plugged_in, color: pct <= 20 && !b.plugged_in ? C.rose : (b.charging ? C.cyan : (pct > 50 ? C.mint : C.amber)) };
  }

  function driveRowsHtml(disks, limit) {
    var list = arr(disks).filter(function (d) { return num(d.total_bytes) > 0; });
    if (!list.length) return '<div class="empty-mini">No storage devices were reported.</div>';
    return list.slice(0, limit || 8).map(function (d) {
      var pct = clamp(num(d.percent), 0, 100);
      var cls = pct >= 93 ? ' hot' : (pct >= 82 ? ' warn' : '');
      var title = d.name ? d.name : ('Local Disk (' + diskLabel(d) + ')');
      var sub = diskLabel(d) + (d.file_system ? ' · ' + d.file_system : '') + (d.kind ? ' · ' + d.kind : '') + (d.removable ? ' · Removable' : '');
      return '<div class="drive-row">' +
        '<div class="drive-head">' +
          '<span class="drive-ic">' + svg('hard-drive') + '</span>' +
          '<div class="drive-name"><strong>' + esc(title) + '</strong><small>' + esc(sub) + '</small></div>' +
          '<span class="drive-pct">' + pct.toFixed(0) + '%</span>' +
        '</div>' +
        '<div class="meter' + cls + '"><i style="width:' + pct + '%"></i></div>' +
        '<div class="drive-foot"><span>' + esc(fmtBytes(d.used_bytes)) + ' used</span><span>' + esc(fmtBytes(d.available_bytes)) + ' free of ' + esc(fmtBytes(d.total_bytes)) + '</span></div>' +
      '</div>';
    }).join('');
  }

  function topProcessesHtml(procs, limit, memTotal) {
    var list = arr(procs).slice().sort(function (a, b) {
      return (num(b.cpu) - num(a.cpu)) || (num(b.memory_bytes) - num(a.memory_bytes));
    }).slice(0, limit);
    if (!list.length) return '<div class="empty-mini">Process data is still loading…</div>';
    return list.map(function (p) {
      var cpu = clamp(num(p.cpu), 0, 100), memPct = memTotal > 0 ? clamp(num(p.memory_bytes) / memTotal * 100, 0, 100) : 0;
      return '<div class="mini-row">' +
        '<div class="mini-name">' + glyph(p.name) + '<div class="truncate"><strong>' + esc(p.name) + '</strong><small>PID ' + Math.round(num(p.pid)) + '</small></div></div>' +
        '<div class="mini-metric"><span>' + cpu.toFixed(1) + '% CPU</span><div class="meter thin" style="--accent:var(--cyan-rgb)"><i style="width:' + clamp(cpu, 2, 100) + '%"></i></div></div>' +
        '<div class="mini-metric"><span>' + esc(fmtBytes(p.memory_bytes)) + '</span><div class="meter thin" style="--accent:var(--blue-rgb)"><i style="width:' + clamp(memPct, 2, 100) + '%"></i></div></div>' +
      '</div>';
    }).join('');
  }

  /* ------------------------------------------------------------------ */
  /* Overview                                                             */
  /* ------------------------------------------------------------------ */

  function renderOverview(view) {
    var user = (state.boot && state.boot.user) || 'there';
    view.innerHTML =
      '<section class="hero panel">' +
        '<div class="hero-copy">' +
          '<p class="hero-greet">' + svg('sun') + '<span>' + esc(greeting()) + ', <b>' + esc(user) + '</b></span></p>' +
          '<h1 class="hero-title" id="ov-title">Taking your PC\'s pulse…</h1>' +
          '<p class="hero-sub" id="ov-sub">Lumen is reading live performance counters from this computer. Everything stays on this device.</p>' +
          '<div class="hero-meta">' +
            '<span class="health-pill good" id="ov-health">' + svg('shield') + '<span>Checking health</span></span>' +
            '<span class="badge" id="ov-os-badge">' + svg('monitor') + '<span>Windows PC</span></span>' +
            '<span class="badge">' + svg('lock') + '<span>Local only · 127.0.0.1</span></span>' +
          '</div>' +
        '</div>' +
        '<div class="hero-right">' +
          '<div class="uptime-ring"><span class="uptime-ic">' + svg('clock') + '</span><div><small>Uptime</small><strong id="ov-uptime">—</strong></div></div>' +
          '<a class="btn primary lg" href="#cleaner">' + svg('cleaner') + 'Clean up storage</a>' +
        '</div>' +
      '</section>' +

      '<div class="grid stat-grid">' +
        '<article class="stat-card panel" data-tone="cyan">' +
          '<div class="stat-top"><span class="stat-label"><span class="stat-icon">' + svg('cpu') + '</span>Processor</span><span class="stat-delta" id="stat-cpu-extra">—</span></div>' +
          '<div class="stat-value"><b id="stat-cpu-val">—</b><span>%</span></div>' +
          '<div class="stat-foot"><div class="stat-sub" id="stat-cpu-sub">Reading CPU load…</div><canvas class="spark" id="spark-cpu" aria-hidden="true"></canvas></div>' +
        '</article>' +
        '<article class="stat-card panel" data-tone="violet">' +
          '<div class="stat-top"><span class="stat-label"><span class="stat-icon">' + svg('memory') + '</span>Memory</span><span class="stat-delta" id="stat-mem-extra">—</span></div>' +
          '<div class="stat-value"><b id="stat-mem-val">—</b><span>%</span></div>' +
          '<div class="stat-foot"><div class="stat-sub" id="stat-mem-sub">Reading memory usage…</div><canvas class="spark" id="spark-mem" aria-hidden="true"></canvas></div>' +
        '</article>' +
        '<article class="stat-card panel" data-tone="amber">' +
          '<div class="stat-top"><span class="stat-label"><span class="stat-icon">' + svg('hard-drive') + '</span>Storage</span><span class="stat-delta" id="stat-disk-extra">—</span></div>' +
          '<div class="stat-value"><b id="stat-disk-val">—</b><span>%</span></div>' +
          '<div class="stat-meter"><i id="stat-disk-bar" style="width:0%"></i></div>' +
          '<div class="stat-foot"><div class="stat-sub" id="stat-disk-sub">Reading drives…</div></div>' +
        '</article>' +
        '<article class="stat-card panel" data-tone="mint">' +
          '<div class="stat-top"><span class="stat-label"><span class="stat-icon">' + svg('activity') + '</span>Network</span><span class="stat-delta" id="stat-net-extra">' + svg('arrow-down') + ' receive</span></div>' +
          '<div class="stat-value"><b id="stat-net-val">—</b><span id="stat-net-unit">KB/s</span></div>' +
          '<div class="stat-foot"><div class="stat-sub" id="stat-net-sub">Measuring traffic…</div><canvas class="spark" id="spark-net" aria-hidden="true"></canvas></div>' +
        '</article>' +
      '</div>' +

      '<div class="overview-grid">' +
        '<section class="panel">' +
          '<div class="panel-head">' +
            '<div><div class="panel-title">' + svg('performance') + 'System load</div><div class="panel-desc">Live activity over the last 90 seconds</div></div>' +
            '<div class="tabs" id="ov-tabs" role="tablist" aria-label="Metric to chart">' +
              '<button class="tab active" type="button" data-metric="cpu" role="tab"><span class="dot" style="color:rgb(var(--cyan-rgb))"></span>CPU</button>' +
              '<button class="tab" type="button" data-metric="memory" role="tab"><span class="dot" style="color:rgb(var(--violet-rgb))"></span>Memory</button>' +
              '<button class="tab" type="button" data-metric="network" role="tab"><span class="dot" style="color:rgb(var(--mint-rgb))"></span>Network</button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="chart-box chart-lg"><canvas id="ov-chart"></canvas><div class="chart-tip" id="ov-tip"></div></div>' +
            '<div class="chart-foot">' +
              '<div class="chart-stats">' +
                '<div class="chart-stat"><small>Current</small><strong id="ov-current">—</strong></div>' +
                '<div class="chart-stat"><small>Average</small><strong id="ov-avg">—</strong></div>' +
                '<div class="chart-stat"><small>Peak</small><strong id="ov-peak">—</strong></div>' +
              '</div>' +
              '<div class="chart-legend" id="ov-legend"></div>' +
            '</div>' +
            '<div class="core-strip">' +
              '<div class="strip-head"><span>Per-core load</span><span class="mono" id="ov-core-summary">—</span></div>' +
              '<div class="core-bars" id="ov-cores"></div>' +
            '</div>' +
          '</div>' +
        '</section>' +

        '<div class="side-col">' +
          '<section class="panel">' +
            '<div class="panel-head"><div class="panel-title">' + svg('memory') + 'Memory</div><span class="badge violet" id="ov-mem-badge">—</span></div>' +
            '<div class="panel-body">' +
              '<div class="donut-wrap">' +
                '<div class="donut-box"><canvas id="ov-donut"></canvas><div class="donut-center"><b id="ov-donut-pct">—</b><small>in use</small></div></div>' +
                '<div class="donut-legend">' +
                  '<div class="dl-row"><i style="--c:var(--violet-rgb)"></i><span>In use</span><b id="ov-mem-used">—</b></div>' +
                  '<div class="dl-row"><i style="--c:var(--mint-rgb)"></i><span>Available</span><b id="ov-mem-avail">—</b></div>' +
                  '<div class="dl-row"><i style="--c:var(--amber-rgb)"></i><span>Committed</span><b id="ov-mem-commit">—</b></div>' +
                  '<div class="dl-row"><i style="--c:var(--cyan-rgb)"></i><span>Total RAM</span><b id="ov-mem-total">—</b></div>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</section>' +
          '<section class="panel pad" id="ov-batt"><div class="empty-mini">Reading battery status…</div></section>' +
        '</div>' +
      '</div>' +

      '<div class="two-col" style="margin-bottom:0">' +
        '<section class="panel">' +
          '<div class="panel-head"><div><div class="panel-title">' + svg('hard-drive') + 'Storage drives</div><div class="panel-desc">Capacity and free space on every mounted drive</div></div><span class="badge amber" id="ov-drive-count">—</span></div>' +
          '<div class="panel-body"><div class="drive-list" id="ov-drives"></div></div>' +
        '</section>' +
        '<section class="panel">' +
          '<div class="panel-head"><div><div class="panel-title">' + svg('processes') + 'Top processes</div><div class="panel-desc">Busiest apps right now, by processor share</div></div><a class="link-btn" href="#processes">' + svg('arrow-right') + 'View all</a></div>' +
          '<div class="panel-body"><div class="mini-list" id="ov-procs"></div></div>' +
        '</section>' +
      '</div>';

    var ovTab = 'cpu';
    var chart = new LineChart($('#ov-chart', view), $('#ov-tip', view), { percent: true, format: function (v) { return Math.round(v) + '%'; } });

    function seriesFor(tab) {
      if (tab === 'network') {
        return [
          { values: hist.rx, color: C.mint, label: 'Download', format: fmtRate },
          { values: hist.tx, color: C.amber, label: 'Upload', format: fmtRate }
        ];
      }
      if (tab === 'memory') return [{ values: hist.mem, color: C.violet, label: 'Memory in use', format: function (v) { return v.toFixed(1) + '%'; } }];
      return [{ values: hist.cpu, color: C.cyan, label: 'CPU load', format: function (v) { return v.toFixed(1) + '%'; } }];
    }

    function refreshChart() {
      var net = ovTab === 'network';
      chart.cfg.percent = !net;
      chart.cfg.format = net ? fmtRate : function (v) { return Math.round(v) + '%'; };
      var sr = seriesFor(ovTab);
      chart.setData(sr, hist.ts);
      var vals;
      if (net) vals = hist.rx.map(function (v, i) { return v + num(hist.tx[i]); });
      else if (ovTab === 'memory') vals = hist.mem.slice();
      else vals = hist.cpu.slice();
      var f = net ? fmtRate : function (v) { return (v >= 10 ? Math.round(v) : v.toFixed(1)) + '%'; };
      var cur = vals.length ? vals[vals.length - 1] : null;
      var avg = vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : null;
      var peak = vals.length ? Math.max.apply(null, vals) : null;
      var set = function (id, v) { var el = $('#' + id, view); if (el) el.textContent = v === null ? '—' : f(v); };
      set('ov-current', cur); set('ov-avg', avg); set('ov-peak', peak);
      var legend = $('#ov-legend', view);
      if (legend) {
        legend.innerHTML = sr.map(function (s) {
          var v = s.values.length ? s.values[s.values.length - 1] : null;
          return '<span class="legend-item"><i style="--c:' + s.color + '"></i>' + esc(s.label) + ' <b>' + (v === null ? '—' : esc((s.format || f)(v))) + '</b></span>';
        }).join('');
      }
      // Per-core tiles reflect the CPU tab more strongly, but are always useful.
      var cores = arr(state.metrics && state.metrics.cpu && state.metrics.cpu.per_core);
      var coreBox = $('#ov-cores', view);
      if (coreBox) {
        if (!cores.length) coreBox.innerHTML = '<div class="empty-mini">Core detail is unavailable on this system.</div>';
        else coreBox.innerHTML = cores.map(function (v, i) {
          var c = clamp(num(v), 0, 100);
          return '<div class="core-bar' + (c >= 85 ? ' hot' : (c >= 65 ? ' warm' : '')) + '"><div class="core-bar-top"><span>C' + i + '</span><b>' + c.toFixed(0) + '%</b></div><div class="meter"><i style="width:' + clamp(c, 0.5, 100) + '%"></i></div></div>';
        }).join('');
        var cs = $('#ov-core-summary', view);
        if (cs) {
          var avgCore = cores.reduce(function (a, b) { return a + num(b); }, 0) / cores.length;
          var maxCore = Math.max.apply(null, cores.map(num));
          cs.textContent = cores.length + ' logical cores · avg ' + avgCore.toFixed(0) + '% · peak ' + maxCore.toFixed(0) + '%';
        }
      }
    }

    function update(m) {
      if (!m) return;
      var cpu = m.cpu || {}, mem = m.memory || {}, net = m.network || {};
      var cpuPct = clamp(num(cpu.usage_percent), 0, 100), memPct = clamp(num(mem.percent), 0, 100);
      var pd = primaryDisk(m);

      // Hero
      var issues = [];
      var level = 'good', headline = 'Your PC is <em>running smoothly</em>.';
      if (cpuPct >= 88) issues.push('the processor is maxed out');
      else if (cpuPct >= 70) issues.push('the processor is busy');
      if (memPct >= 90) issues.push('memory is nearly full');
      else if (memPct >= 80) issues.push('memory is getting tight');
      if (pd && num(pd.percent) >= 95) issues.push('a drive is nearly full');
      else if (pd && num(pd.percent) >= 90) issues.push('a drive is filling up');
      if (issues.length) {
        level = (cpuPct >= 90 || memPct >= 93 || (pd && num(pd.percent) >= 96)) ? 'bad' : 'warn';
        headline = level === 'bad' ? 'Your PC <em>needs attention</em>.' : 'Your PC is <em>under some load</em>.';
      }
      var title = $('#ov-title', view); if (title) title.innerHTML = headline;
      var pill = $('#ov-health', view);
      if (pill) {
        pill.className = 'health-pill ' + level;
        pill.innerHTML = svg(level === 'good' ? 'shield' : 'alert') + '<span>' + (level === 'good' ? 'All systems smooth' : (level === 'warn' ? 'Under load' : 'Needs attention')) + '</span>';
      }
      var sub = $('#ov-sub', view);
      if (sub) {
        sub.textContent = issues.length
          ? 'Heads up: ' + issues.join(', ') + '. Close a few heavy apps or free up space to get back to smooth.'
          : 'Nothing is stretched right now — processor, memory and storage all have healthy headroom.';
      }
      var up = $('#ov-uptime', view); if (up) up.textContent = fmtUptime(m.uptime_secs);

      // Stat: CPU
      var scv = $('#stat-cpu-val', view); if (scv) scv.textContent = cpuPct.toFixed(0);
      var scs = $('#stat-cpu-sub', view);
      if (scs) {
        var freq = num(cpu.frequency_mhz) >= 100 ? (num(cpu.frequency_mhz) / 1000).toFixed(2) + ' GHz' : '';
        scs.innerHTML = '<b>' + Math.round(num(cpu.logical_cores) || arr(cpu.per_core).length) + '</b> logical cores' + (freq ? ' · ' + esc(freq) : '') + (cpuPct >= 70 ? ' · busy' : '');
      }
      var sce = $('#stat-cpu-extra', view); if (sce) sce.textContent = (arr(cpu.per_core).length ? arr(cpu.per_core).length + ' threads' : 'live');
      drawSpark($('#spark-cpu', view), hist.cpu, C.cyan, { percent: true });

      // Stat: Memory
      var smv = $('#stat-mem-val', view); if (smv) smv.textContent = memPct.toFixed(0);
      var sms = $('#stat-mem-sub', view); if (sms) sms.innerHTML = '<b>' + esc(fmtBytes(mem.used_bytes)) + '</b> of ' + esc(fmtBytes(mem.total_bytes)) + ' in use';
      var sme = $('#stat-mem-extra', view); if (sme) sme.textContent = fmtBytes(Math.max(0, num(mem.available_bytes))) + ' free';
      drawSpark($('#spark-mem', view), hist.mem, C.violet, { percent: true });

      // Stat: Storage
      var sdv = $('#stat-disk-val', view); var sds = $('#stat-disk-sub', view); var sdb = $('#stat-disk-bar', view); var sde = $('#stat-disk-extra', view);
      if (pd) {
        var dp = clamp(num(pd.percent), 0, 100);
        if (sdv) sdv.textContent = dp.toFixed(0);
        if (sdb) { sdb.style.width = dp + '%'; sdb.parentElement.className = 'stat-meter' + (dp >= 93 ? ' hot' : (dp >= 82 ? ' warn' : '')); }
        if (sds) sds.innerHTML = '<b>' + esc(fmtBytes(pd.available_bytes)) + '</b> free of ' + esc(fmtBytes(pd.total_bytes)) + ' · ' + esc(diskLabel(pd) || 'drive');
        if (sde) sde.textContent = diskLabel(pd) || 'local disk';
      } else {
        if (sdv) sdv.textContent = '—'; if (sds) sds.textContent = 'No fixed drives were reported.'; if (sde) sde.textContent = '—';
      }

      // Stat: Network
      var rx = Math.max(0, num(net.rx_bps)), tx = Math.max(0, num(net.tx_bps));
      var rp = rateParts(rx);
      var snv = $('#stat-net-val', view); if (snv) snv.textContent = rp.v;
      var snu = $('#stat-net-unit', view); if (snu) snu.textContent = rp.u;
      var sns = $('#stat-net-sub', view); if (sns) sns.innerHTML = svg('arrow-up', 'ic') + ' ' + esc(fmtRate(tx)) + ' up · <b>' + Math.round(num(net.active_interfaces)) + '</b> active';
      var sne = $('#stat-net-extra', view); if (sne) sne.innerHTML = svg('arrow-down') + ' receive';
      drawSpark($('#spark-net', view), hist.rx, C.mint, {});

      // Memory donut
      drawDonut($('#ov-donut', view), memPct / 100, C.violet, {});
      var dpct = $('#ov-donut-pct', view); if (dpct) dpct.textContent = memPct.toFixed(0) + '%';
      var mu = $('#ov-mem-used', view); if (mu) mu.textContent = fmtBytes(mem.used_bytes);
      var ma = $('#ov-mem-avail', view); if (ma) ma.textContent = fmtBytes(mem.available_bytes);
      var mc = $('#ov-mem-commit', view); if (mc) mc.textContent = fmtBytes(mem.commit_used_bytes) + ' / ' + fmtBytes(mem.commit_total_bytes);
      var mt = $('#ov-mem-total', view); if (mt) mt.textContent = fmtBytes(mem.total_bytes);
      var mb = $('#ov-mem-badge', view); if (mb) { mb.textContent = fmtBytes(mem.total_bytes) + ' RAM'; }

      // Battery
      var battBox = $('#ov-batt', view);
      if (battBox) {
        var bv = batteryView(m.battery);
        if (bv) {
          battBox.innerHTML =
            '<div class="battery-card">' +
              '<div class="batt-ring"><canvas id="ov-batt-ring"></canvas><span>' + bv.pct + '%</span></div>' +
              '<div class="batt-info"><strong>' + esc(bv.state) + '</strong><small>' + (bv.charging ? 'Charging now — keep it plugged in to top up faster.' : (bv.plugged ? 'Connected to AC power.' : (bv.pct <= 20 ? 'Battery is low — plug in soon.' : 'Running on battery power.'))) + '</small></div>' +
              '<span class="batt-icon' + (bv.charging ? ' charging' : (bv.pct <= 20 && !bv.plugged ? ' low' : '')) + '">' + svg(bv.charging ? 'zap' : 'battery') + '</span>' +
            '</div>';
          drawDonut($('#ov-batt-ring', battBox), bv.pct / 100, bv.color, {});
        } else {
          battBox.innerHTML =
            '<div class="battery-card">' +
              '<span class="batt-icon">' + svg('zap') + '</span>' +
              '<div class="batt-info"><strong>Running on AC power</strong><small>No battery detected — this looks like a desktop or virtual machine.</small></div>' +
            '</div>';
        }
      }

      // Drives & processes
      var drv = $('#ov-drives', view); if (drv) drv.innerHTML = driveRowsHtml(m.disks, 6);
      var dc = $('#ov-drive-count', view); if (dc) dc.textContent = plural(arr(m.disks).filter(function (d) { return num(d.total_bytes) > 0; }).length, 'drive');
      var pr = $('#ov-procs', view); if (pr) pr.innerHTML = topProcessesHtml(m.processes, 6, num(mem.total_bytes));

      refreshChart();
    }

    // Tab switching
    var tabs = $('#ov-tabs', view);
    if (tabs) tabs.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.tab') : null;
      if (!b) return;
      ovTab = b.getAttribute('data-metric') || 'cpu';
      $$('.tab', tabs).forEach(function (t) { t.classList.toggle('active', t === b); t.setAttribute('aria-selected', t === b ? 'true' : 'false'); });
      refreshChart();
    });

    // Keep the OS badge in sync when specs loaded before this view rendered.
    updateSideOs();

    return { update: update };
  }


  /* ------------------------------------------------------------------ */
  /* Performance                                                          */
  /* ------------------------------------------------------------------ */

  function renderPerformance(view) {
    view.innerHTML =
      '<div class="page-head">' +
        '<div><span class="eyebrow">' + svg('performance') + 'Real-time telemetry</span>' +
        '<h1 class="page-title">Performance</h1>' +
        '<p class="page-sub">A closer look at processor, memory, network and disk activity — sampled every second, straight from this machine.</p></div>' +
        '<div class="head-actions"><span class="badge cyan">' + svg('clock') + '<span>90 s window</span></span><span class="badge" id="perf-cores-badge">—</span></div>' +
      '</div>' +

      '<div class="grid perf-tiles">' +
        '<article class="perf-tile panel" style="--c:var(--cyan-rgb)"><div class="pt-head">' + svg('cpu') + 'Processor</div><div class="pt-val"><b id="pt-cpu-val">—</b><span>%</span></div><div class="pt-sub" id="pt-cpu-sub">—</div><canvas class="spark wide" id="pt-cpu" aria-hidden="true"></canvas></article>' +
        '<article class="perf-tile panel" style="--c:var(--violet-rgb)"><div class="pt-head">' + svg('memory') + 'Memory</div><div class="pt-val"><b id="pt-mem-val">—</b><span>%</span></div><div class="pt-sub" id="pt-mem-sub">—</div><canvas class="spark wide" id="pt-mem" aria-hidden="true"></canvas></article>' +
        '<article class="perf-tile panel" style="--c:var(--amber-rgb)"><div class="pt-head">' + svg('hard-drive') + 'Disk activity</div><div class="pt-val"><b id="pt-disk-val">—</b><span id="pt-disk-unit">KB/s</span></div><div class="pt-sub" id="pt-disk-sub">—</div><canvas class="spark wide" id="pt-disk" aria-hidden="true"></canvas></article>' +
        '<article class="perf-tile panel" style="--c:var(--mint-rgb)"><div class="pt-head">' + svg('activity') + 'Network</div><div class="pt-val"><b id="pt-net-val">—</b><span id="pt-net-unit">KB/s</span></div><div class="pt-sub" id="pt-net-sub">—</div><canvas class="spark wide" id="pt-net" aria-hidden="true"></canvas></article>' +
      '</div>' +

      '<section class="panel" style="margin-bottom:16px">' +
        '<div class="panel-head"><div><div class="panel-title">' + svg('cpu') + 'Processor</div><div class="panel-desc">Total load across all logical cores</div></div><span class="badge cyan" id="perf-cpu-badge">—</span></div>' +
        '<div class="panel-body">' +
          '<div class="chart-box chart-lg"><canvas id="perf-cpu-chart"></canvas><div class="chart-tip" id="perf-cpu-tip"></div></div>' +
          '<div class="chart-foot">' +
            '<div class="chart-stats">' +
              '<div class="chart-stat"><small>Current</small><strong id="perf-cpu-cur">—</strong></div>' +
              '<div class="chart-stat"><small>Peak · 90 s</small><strong id="perf-cpu-peak">—</strong></div>' +
              '<div class="chart-stat"><small>Clock</small><strong id="perf-cpu-clock">—</strong></div>' +
              '<div class="chart-stat"><small>Logical cores</small><strong id="perf-cpu-cores">—</strong></div>' +
            '</div>' +
            '<div class="chart-legend"><span class="legend-item"><i style="--c:var(--cyan-rgb)"></i>CPU load <b id="perf-cpu-legend">—</b></span></div>' +
          '</div>' +
          '<div class="core-strip"><div class="strip-head"><span>Per-core breakdown</span><span>Logical processors</span></div><div class="core-grid" id="perf-core-grid"></div></div>' +
        '</div>' +
      '</section>' +

      '<div class="two-col">' +
        '<section class="panel">' +
          '<div class="panel-head"><div><div class="panel-title">' + svg('memory') + 'Memory</div><div class="panel-desc">Physical RAM usage and commit charge</div></div><span class="badge violet" id="perf-mem-badge">—</span></div>' +
          '<div class="panel-body">' +
            '<div class="chart-box chart-md"><canvas id="perf-mem-chart"></canvas><div class="chart-tip" id="perf-mem-tip"></div></div>' +
            '<div class="stat-rows" style="margin-top:16px">' +
              '<div class="stat-row"><div class="stat-row-top"><span><i style="--c:var(--violet-rgb)"></i>Physical memory in use</span><b id="perf-mem-used">—</b></div><div class="meter"><i id="perf-mem-bar" style="width:0%;--accent:var(--violet-rgb)"></i></div></div>' +
              '<div class="stat-row"><div class="stat-row-top"><span><i style="--c:var(--amber-rgb)"></i>Commit charge</span><b id="perf-mem-commit">—</b></div><div class="meter"><i id="perf-mem-commit-bar" style="width:0%;--accent:var(--amber-rgb)"></i></div></div>' +
            '</div>' +
            '<div class="kv-list" style="margin-top:16px">' +
              '<div class="kv-row"><span>Total physical RAM</span><b data-perf="mem-total">—</b></div>' +
              '<div class="kv-row"><span>Available</span><b data-perf="mem-avail">—</b></div>' +
              '<div class="kv-row"><span>Commit limit</span><b data-perf="commit-total">—</b></div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel">' +
          '<div class="panel-head"><div><div class="panel-title">' + svg('activity') + 'Network</div><div class="panel-desc">Throughput across active network interfaces</div></div><span class="badge mint" id="perf-net-badge">—</span></div>' +
          '<div class="panel-body">' +
            '<div class="chart-box chart-md"><canvas id="perf-net-chart"></canvas><div class="chart-tip" id="perf-net-tip"></div></div>' +
            '<div class="stat-rows" style="margin-top:16px">' +
              '<div class="stat-row"><div class="stat-row-top"><span><i style="--c:var(--mint-rgb)"></i>Download</span><b id="perf-net-rx">—</b></div></div>' +
              '<div class="stat-row"><div class="stat-row-top"><span><i style="--c:var(--amber-rgb)"></i>Upload</span><b id="perf-net-tx">—</b></div></div>' +
            '</div>' +
            '<div class="kv-list" style="margin-top:16px">' +
              '<div class="kv-row"><span>Active interfaces</span><b data-perf="net-active">—</b></div>' +
              '<div class="kv-row"><span>Received since boot</span><b data-perf="net-total-rx">—</b></div>' +
              '<div class="kv-row"><span>Sent since boot</span><b data-perf="net-total-tx">—</b></div>' +
            '</div>' +
          '</div>' +
        '</section>' +
      '</div>' +

      '<section class="panel">' +
        '<div class="panel-head"><div><div class="panel-title">' + svg('hard-drive') + 'Disk activity</div><div class="panel-desc">Read and write throughput per second across all drives</div></div><span class="badge amber" id="perf-disk-badge">—</span></div>' +
        '<div class="panel-body">' +
          '<div class="chart-box chart-md"><canvas id="perf-disk-chart"></canvas><div class="chart-tip" id="perf-disk-tip"></div></div>' +
          '<div class="chart-foot" style="margin-bottom:16px">' +
            '<div class="chart-stats"><div class="chart-stat"><small>Reading</small><strong id="perf-disk-read">—</strong></div><div class="chart-stat"><small>Writing</small><strong id="perf-disk-write">—</strong></div></div>' +
            '<div class="chart-legend"><span class="legend-item"><i style="--c:var(--blue-rgb)"></i>Read</span><span class="legend-item"><i style="--c:var(--amber-rgb)"></i>Write</span></div>' +
          '</div>' +
          '<div class="drive-list" id="perf-drives"></div>' +
        '</div>' +
      '</section>';

    var cpuChart = new LineChart($('#perf-cpu-chart', view), $('#perf-cpu-tip', view), { percent: true, format: function (v) { return Math.round(v) + '%'; } });
    var memChart = new LineChart($('#perf-mem-chart', view), $('#perf-mem-tip', view), { percent: true, format: function (v) { return Math.round(v) + '%'; } });
    var netChart = new LineChart($('#perf-net-chart', view), $('#perf-net-tip', view), { percent: false, format: fmtRate });
    var diskChart = new LineChart($('#perf-disk-chart', view), $('#perf-disk-tip', view), { percent: false, format: fmtRate });

    function update(m) {
      if (!m) return;
      var cpu = m.cpu || {}, mem = m.memory || {}, net = m.network || {};
      var cpuPct = clamp(num(cpu.usage_percent), 0, 100), memPct = clamp(num(mem.percent), 0, 100);
      var cores = arr(cpu.per_core), nCores = Math.max(num(cpu.logical_cores), cores.length);
      var dr = hist.dr.length ? hist.dr[hist.dr.length - 1] : 0, dw = hist.dw.length ? hist.dw[hist.dw.length - 1] : 0;
      var rx = Math.max(0, num(net.rx_bps)), tx = Math.max(0, num(net.tx_bps));

      // Tiles
      var tcv = $('#pt-cpu-val', view); if (tcv) tcv.textContent = cpuPct.toFixed(0);
      var tcs = $('#pt-cpu-sub', view); if (tcs) tcs.textContent = nCores + ' logical cores' + (num(cpu.frequency_mhz) >= 100 ? ' · ' + (num(cpu.frequency_mhz) / 1000).toFixed(2) + ' GHz' : '');
      var tmv = $('#pt-mem-val', view); if (tmv) tmv.textContent = memPct.toFixed(0);
      var tms = $('#pt-mem-sub', view); if (tms) tms.textContent = fmtBytes(mem.used_bytes) + ' of ' + fmtBytes(mem.total_bytes) + ' used';
      var dt = rateParts(dr + dw);
      var tdv = $('#pt-disk-val', view); if (tdv) tdv.textContent = dt.v;
      var tdu = $('#pt-disk-unit', view); if (tdu) tdu.textContent = dt.u;
      var tds = $('#pt-disk-sub', view); if (tds) tds.textContent = 'Read ' + fmtRate(dr) + ' · Write ' + fmtRate(dw);
      var nt = rateParts(rx + tx);
      var tnv = $('#pt-net-val', view); if (tnv) tnv.textContent = nt.v;
      var tnu = $('#pt-net-unit', view); if (tnu) tnu.textContent = nt.u;
      var tns = $('#pt-net-sub', view); if (tns) tns.textContent = '↓ ' + fmtRate(rx) + ' · ↑ ' + fmtRate(tx);
      drawSpark($('#pt-cpu', view), hist.cpu, C.cyan, { percent: true });
      drawSpark($('#pt-mem', view), hist.mem, C.violet, { percent: true });
      drawSpark($('#pt-disk', view), hist.dr.map(function (v, i) { return v + num(hist.dw[i]); }), C.amber, {});
      drawSpark($('#pt-net', view), hist.rx.map(function (v, i) { return v + num(hist.tx[i]); }), C.mint, {});

      // Header badges
      var pc = $('#perf-cores-badge', view); if (pc) pc.textContent = nCores ? nCores + ' logical processors' : '— logical processors';
      var pcb = $('#perf-cpu-badge', view); if (pcb) pcb.textContent = (cpuPct >= 85 ? 'Heavy load' : cpuPct >= 60 ? 'Moderate load' : 'Light load') + ' · ' + cpuPct.toFixed(0) + '%';
      var pmb = $('#perf-mem-badge', view); if (pmb) pmb.textContent = fmtBytes(mem.total_bytes) + ' installed';
      var pnb = $('#perf-net-badge', view); if (pnb) pnb.textContent = plural(net.active_interfaces, 'active interface');
      var pdb = $('#perf-disk-badge', view); if (pdb) pdb.textContent = plural(arr(m.disks).filter(function (d) { return num(d.total_bytes) > 0; }).length, 'drive');

      // CPU panel
      cpuChart.setData([{ values: hist.cpu, color: C.cyan, label: 'CPU load', format: function (v) { return v.toFixed(1) + '%'; } }], hist.ts);
      var set = function (id, text) { var el = $('#' + id, view); if (el) el.textContent = text; };
      set('perf-cpu-cur', cpuPct.toFixed(1) + '%');
      set('perf-cpu-peak', hist.cpu.length ? Math.max.apply(null, hist.cpu).toFixed(1) + '%' : '—');
      set('perf-cpu-clock', num(cpu.frequency_mhz) >= 100 ? (num(cpu.frequency_mhz) / 1000).toFixed(2) + ' GHz' : '—');
      set('perf-cpu-cores', nCores ? String(nCores) : '—');
      set('perf-cpu-legend', cpuPct.toFixed(1) + '%');
      var cg = $('#perf-core-grid', view);
      if (cg) {
        if (!cores.length) cg.innerHTML = '<div class="empty-mini">Per-core detail is unavailable on this system.</div>';
        else cg.innerHTML = cores.map(function (v, i) {
          var c = clamp(num(v), 0, 100);
          return '<div class="core-tile' + (c >= 85 ? ' hot' : '') + '"><div class="core-tile-top"><span>Core ' + i + '</span><b>' + c.toFixed(0) + '%</b></div><div class="meter"><i style="width:' + clamp(c, 0.5, 100) + '%;--accent:var(--cyan-rgb)"></i></div></div>';
        }).join('');
      }

      // Memory panel
      memChart.setData([{ values: hist.mem, color: C.violet, label: 'Memory in use', format: function (v) { return v.toFixed(1) + '%'; } }], hist.ts);
      var setT = function (key, text) { var el = $('[data-perf="' + key + '"]', view); if (el) el.textContent = text; };
      set('perf-mem-used', fmtBytes(mem.used_bytes) + ' / ' + fmtBytes(mem.total_bytes) + '  (' + memPct.toFixed(0) + '%)');
      var mb = $('#perf-mem-bar', view); if (mb) mb.style.width = memPct + '%';
      var commitPct = num(mem.commit_total_bytes) > 0 ? clamp(num(mem.commit_used_bytes) / num(mem.commit_total_bytes) * 100, 0, 100) : 0;
      set('perf-mem-commit', fmtBytes(mem.commit_used_bytes) + ' / ' + fmtBytes(mem.commit_total_bytes) + '  (' + commitPct.toFixed(0) + '%)');
      var mcb = $('#perf-mem-commit-bar', view); if (mcb) mcb.style.width = commitPct + '%';
      setT('mem-total', fmtBytes(mem.total_bytes));
      setT('mem-avail', fmtBytes(mem.available_bytes));
      setT('commit-total', fmtBytes(mem.commit_total_bytes));

      // Network panel
      netChart.setData([
        { values: hist.rx, color: C.mint, label: 'Download', format: fmtRate },
        { values: hist.tx, color: C.amber, label: 'Upload', format: fmtRate }
      ], hist.ts);
      set('perf-net-rx', fmtRate(rx));
      set('perf-net-tx', fmtRate(tx));
      setT('net-active', String(Math.round(num(net.active_interfaces))));
      setT('net-total-rx', fmtBytes(net.total_rx_bytes));
      setT('net-total-tx', fmtBytes(net.total_tx_bytes));

      // Disk panel
      diskChart.setData([
        { values: hist.dr, color: C.blue, label: 'Read', format: fmtRate },
        { values: hist.dw, color: C.amber, label: 'Write', format: fmtRate }
      ], hist.ts);
      set('perf-disk-read', fmtRate(dr));
      set('perf-disk-write', fmtRate(dw));
      var pdr = $('#perf-drives', view); if (pdr) pdr.innerHTML = driveRowsHtml(m.disks, 10);
    }

    return { update: update };
  }


  /* ------------------------------------------------------------------ */
  /* Storage cleaner — shared state                                       */
  /* ------------------------------------------------------------------ */

  var CATS = {
    video: { label: 'Video', color: 'cyan', icon: 'video' },
    audio: { label: 'Audio', color: 'violet', icon: 'music' },
    image: { label: 'Images', color: 'mint', icon: 'image' },
    archive: { label: 'Archives', color: 'amber', icon: 'archive' },
    document: { label: 'Documents', color: 'blue', icon: 'file' },
    installer: { label: 'Installers', color: 'rose', icon: 'package' },
    code: { label: 'Code', color: 'violet', icon: 'code' },
    other: { label: 'Other', color: 'slate', icon: 'file' }
  };
  var ROOT_ICONS = { home: 'home', download: 'download', monitor: 'monitor', file: 'file', video: 'video', image: 'image', music: 'music', 'hard-drive': 'hard-drive', folder: 'folder' };
  var JUNK_TONES = { user_temp: 'cyan', windows_temp: 'blue', browser_cache: 'violet', crash_dumps: 'amber' };
  var JUNK_ICONS = { user_temp: 'clock', windows_temp: 'monitor', browser_cache: 'globe', crash_dumps: 'alert' };

  var cleaner = {
    inited: false, tab: 'files',
    root: '', activeChip: '',
    scanning: false, status: 'idle', progress: null, jobRoot: '',
    pollTimer: null, pollFails: 0,
    result: null, fileMap: new Map(), nextFid: 1,
    selected: new Set(), expanded: new Set(), showAll: new Set(), filter: '',
    recycling: false, picking: false,
    scanningJunk: false, junk: null, junkMap: new Map(), nextJunkFid: 1,
    junkSel: new Set(), junkExp: new Set(), junkShowAll: new Set(),
    cleaningJunk: false, emptying: false
  };

  function rootChipsHtml() {
    var roots = arr(state.boot && state.boot.roots);
    return roots.map(function (r) {
      var p = r.path || '';
      var active = cleaner.root && p.toLowerCase() === cleaner.root.toLowerCase();
      return '<button class="chip' + (active ? ' active' : '') + '" type="button" data-action="pick-root" data-path="' + esc(p) + '" title="' + esc(p) + '">' +
        svg(ROOT_ICONS[r.icon] || 'folder') + '<span>' + esc(r.label || p) + '</span></button>';
    }).join('');
  }

  function filesPaneHtml() {
    var p = cleaner.progress || { files: 0, dirs: 0, bytes: 0, current_dir: cleaner.jobRoot || cleaner.root, elapsed_ms: 0 };
    var html = '';
    // Scan card: live view while scanning, picker otherwise.
    html += '<section class="panel scan-card">';
    if (cleaner.scanning) {
      html +=
        '<div class="scan-live">' +
          '<div class="radar" aria-hidden="true"><span class="radar-sweep"></span><span class="radar-dot"></span></div>' +
          '<div class="scan-live-info">' +
            '<h3>Scanning your files…</h3>' +
            '<p id="scan-dir" title="' + esc(p.current_dir || '') + '">' + esc(p.current_dir || cleaner.jobRoot || cleaner.root) + '</p>' +
            '<div class="scan-live-stats">' +
              '<div><small>Files</small><b id="scan-files">' + fmtInt(p.files) + '</b></div>' +
              '<div><small>Folders</small><b id="scan-dirs">' + fmtInt(p.dirs) + '</b></div>' +
              '<div><small>Found</small><b id="scan-bytes">' + esc(fmtBytes(p.bytes)) + '</b></div>' +
              '<div><small>Elapsed</small><b id="scan-time">' + esc(fmtMs(p.elapsed_ms)) + '</b></div>' +
            '</div>' +
          '</div>' +
          '<div class="scan-progress">' +
            '<small><span>Scanning ' + esc(baseName(cleaner.jobRoot || cleaner.root) || 'folder') + '</span><span>Reading folder tree</span></small>' +
            '<div class="indeterminate"></div>' +
            '<button class="btn sm soft-danger" type="button" data-action="scan-cancel" id="scan-cancel">' + svg('x') + 'Cancel scan</button>' +
          '</div>' +
        '</div>';
    } else {
      html +=
        '<div class="field-label"><span>' + svg('folder') + ' Where should Lumen look?</span><small>Hidden, system and cloud-only items are skipped automatically</small></div>' +
        '<div class="root-chips" id="cl-chips">' + rootChipsHtml() + '</div>' +
        '<div class="path-row">' +
          '<div class="input-wrap">' + svg('folder') +
            '<input class="input" id="cl-path" type="text" spellcheck="false" autocomplete="off" autocapitalize="off" value="' + esc(cleaner.root) + '" placeholder="C:\\Users\\You\\Downloads  or  %USERPROFILE%\\Videos" aria-label="Folder to scan">' +
            (cleaner.root ? '<button class="path-clear" type="button" data-action="clear-path" aria-label="Clear path" title="Clear">' + svg('x') + '</button>' : '') +
          '</div>' +
          '<button class="btn" type="button" data-action="browse"' + (cleaner.picking ? ' disabled' : '') + '>' + (cleaner.picking ? '<span class="spin"></span> Choosing…' : svg('search') + ' Browse…') + '</button>' +
          '<button class="btn primary" type="button" data-action="scan-start" id="cl-scan-btn">' + svg('cleaner') + 'Scan folder</button>' +
        '</div>' +
        '<div class="scan-hints">' + svg('shield') + '<span>Files are grouped by extension — .mkv, .mp4, .zip and more. Cleaning moves them to the Recycle Bin, so it is always recoverable.</span></div>';
    }
    html += '</section>';

    var r = cleaner.result;
    if (r && !cleaner.scanning) {
      html += filesResultHtml(r);
    } else if (!cleaner.scanning && cleaner.status !== 'idle') {
      // Nothing extra: the picker card is enough.
    }
    return html;
  }

  function filesResultHtml(r) {
    var groups = arr(r.groups);
    var html = '';
    html += '<div class="summary-strip">' +
      '<div class="summary-item"><span class="summary-ic">' + svg('layers') + '</span><div><small>Files found</small><b>' + fmtInt(r.total_files) + '</b></div></div>' +
      '<div class="summary-item"><span class="summary-ic" style="background:rgba(var(--violet-rgb),.12);color:rgb(var(--violet-rgb))">' + svg('hard-drive') + '</span><div><small>Total size</small><b>' + esc(fmtBytes(r.total_bytes)) + '</b></div></div>' +
      '<div class="summary-item"><span class="summary-ic" style="background:rgba(var(--amber-rgb),.12);color:rgb(var(--amber-rgb))">' + svg('clock') + '</span><div><small>Scan time</small><b>' + esc(fmtMs(r.duration_ms)) + '</b></div></div>' +
      '<div class="summary-item" style="min-width:0"><span class="summary-ic" style="background:rgba(var(--mint-rgb),.12);color:rgb(var(--mint-rgb))">' + svg('folder') + '</span><div style="min-width:0"><small>Location</small><b class="path" title="' + esc(r.root) + '">' + esc(r.root) + '</b></div></div>' +
      '<div class="spacer"></div>';
    if (r.limit_reached) html += '<span class="badge amber">' + svg('alert') + 'First ' + fmtInt(r.total_files) + ' files kept</span>';
    if (num(r.skipped_errors) > 0) html += '<span class="badge">' + svg('info') + fmtInt(r.skipped_errors) + ' folders skipped</span>';
    html += '<button class="btn" type="button" data-action="rescan">' + svg('refresh') + 'Scan again</button></div>';

    if (!groups.length) {
      html += '<section class="panel"><div class="empty-state">' +
        '<span class="es-ic">' + svg('check') + '</span>' +
        '<h3>Nothing to clean here</h3>' +
        '<p>Lumen found no files in <b>' + esc(r.root) + '</b>. Try another folder such as Downloads, or use the Junk sweeper to clear temp files and caches.</p>' +
        '<div style="margin-top:16px"><button class="btn primary" type="button" data-action="rescan">' + svg('refresh') + 'Scan again</button></div>' +
        '</div></section>';
      return html;
    }

    html += '<div class="results-layout">' +
      '<div class="groups-col">' +
        '<div class="groups-toolbar">' +
          '<div class="left"><h2>Grouped by file type</h2><span class="badge">' + plural(groups.length, 'type') + '</span></div>' +
          '<div class="right">' +
            '<div class="input-wrap">' + svg('search') + '<input class="input filter-input" id="cl-filter" type="search" placeholder="Filter types or names" value="' + esc(cleaner.filter) + '" aria-label="Filter groups"></div>' +
            '<button class="btn sm" type="button" data-action="select-all">' + svg('check') + 'Select all</button>' +
            '<button class="btn sm ghost" type="button" data-action="clear-selection">Clear</button>' +
          '</div>' +
        '</div>' +
        '<div id="cl-groups">' + groupsHtml() + '<div class="panel empty-state hidden" id="cl-filter-none" style="border-style:dashed"><span class="es-ic">' + svg('search') + '</span><h3>No file types match</h3><p>Nothing in this scan matches your filter. Try another extension, category or file name.</p></div></div>' +
      '</div>' +
      '<aside class="panel basket" id="cl-basket" aria-label="Cleanup basket">' + basketHtml() + '</aside>' +
    '</div>' +
    '<div class="basket-mini" id="cl-basket-mini" role="region" aria-label="Cleanup basket">' + miniBasketHtml('files') + '</div>';
    return html;
  }

  function miniBasketHtml(kind) {
    if (kind === 'junk') {
      var js = junkStats();
      return '<span class="bm-ic danger">' + svg('trash') + '</span>' +
        '<div class="bm-info"><strong>' + (js.count ? plural(js.count, 'item') + ' selected' : 'Nothing selected') + '</strong><small>' + (js.count ? esc(fmtBytes(js.bytes)) + ' to remove permanently' : 'Tick a category to sweep') + '</small></div>' +
        (js.count ? '<button class="btn sm ghost bm-clear" type="button" data-action="junk-clear-selection">Clear</button>' : '') +
        '<button class="btn danger sm" type="button" data-action="junk-clean"' + (!js.count || cleaner.cleaningJunk ? ' disabled' : '') + '>' + (cleaner.cleaningJunk ? '<span class="spin"></span>Deleting…' : svg('trash') + 'Delete permanently') + '</button>';
    }
    var st = selectedStats();
    return '<span class="bm-ic">' + svg('trash') + '</span>' +
      '<div class="bm-info"><strong>' + (st.count ? plural(st.count, 'file') + ' selected' : 'Nothing selected') + '</strong><small>' + (st.count ? esc(fmtBytes(st.bytes)) + ' reclaimable' : 'Tick files below to clean') + '</small></div>' +
      (st.count ? '<button class="btn sm ghost bm-clear" type="button" data-action="clear-selection">Clear</button>' : '') +
      '<button class="btn danger sm" type="button" data-action="recycle"' + (!st.count || cleaner.recycling ? ' disabled' : '') + '>' + (cleaner.recycling ? '<span class="spin"></span>Moving…' : svg('trash') + 'Move to Recycle Bin') + '</button>';
  }

  function groupsHtml() {
    var r = cleaner.result;
    if (!r) return '';
    var total = num(r.total_bytes) || 1;
    return arr(r.groups).map(function (g) {
      var cat = CATS[g.category] || CATS.other;
      var open = cleaner.expanded.has(g.ext);
      var selCount = 0;
      g.files.forEach(function (f) { if (cleaner.selected.has(f.fid)) selCount++; });
      var checkCls = selCount === 0 ? '' : (selCount === g.files.length ? ' on' : ' partial');
      var share = clamp(num(g.total_bytes) / total * 100, 0, 100);
      var title = g.ext === 'noext' ? 'Files without extension' : '.' + g.ext + ' files';
      var largest = g.files.length ? num(g.files[0].size) : 0;
      var h = '<article class="group panel' + (open ? ' open' : '') + '" data-ext="' + esc(g.ext) + '" data-category="' + esc(g.category) + '" style="--c:var(--' + cat.color + '-rgb)">' +
        '<div class="group-head" data-action="toggle-group" data-ext="' + esc(g.ext) + '" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '">' +
          '<button class="check' + checkCls + '" type="button" data-action="toggle-group-check" data-ext="' + esc(g.ext) + '" aria-label="Select all ' + esc(title) + '" title="Select all in this group">' + svg('check') + '</button>' +
          '<span class="ext-badge">' + (g.ext === 'noext' ? 'FILE' : '.' + esc(g.ext)) + '</span>' +
          '<div class="group-main">' +
            '<div class="group-title-row"><strong>' + esc(title) + '</strong><span class="badge ' + cat.color + '">' + esc(cat.label) + '</span></div>' +
            '<div class="group-sub"><span>' + plural(g.files.length, 'file') + '</span><i></i><span>largest ' + esc(fmtBytes(largest)) + '</span></div>' +
            '<div class="group-bar"><i style="width:' + share.toFixed(1) + '%"></i></div>' +
          '</div>' +
          '<div class="group-size"><b>' + esc(fmtBytes(g.total_bytes)) + '</b><small>' + share.toFixed(0) + '% of scan</small></div>' +
          '<span class="group-chev">' + svg('chevron-down') + '</span>' +
        '</div>';
      if (open) {
        var matching = g.files;
        if (cleaner.filter) {
          var q = cleaner.filter.toLowerCase();
          matching = g.files.filter(function (f) { return (f.name || '').toLowerCase().indexOf(q) >= 0 || (f.path || '').toLowerCase().indexOf(q) >= 0; });
        }
        var showAll = cleaner.showAll.has(g.ext);
        var limit = showAll ? 400 : 8;
        var visible = matching.slice(0, limit);
        h += '<div class="group-body">';
        h += '<div class="empty-mini cl-filter-empty hidden">No matching files among the rows shown yet — use “Show more” to load additional files.</div>';
        h += visible.map(fileRowHtml).join('');
        if (matching.length > visible.length) {
          h += '<div class="group-more"><button class="btn ghost sm" type="button" data-action="show-all" data-ext="' + esc(g.ext) + '">Show ' + fmtInt(matching.length - visible.length) + ' more' + (matching.length > 400 && !showAll ? ' (first 400)' : '') + ' ' + svg('chevron-down') + '</button></div>';
        } else if (showAll && matching.length > 8) {
          h += '<div class="group-more"><button class="btn ghost sm" type="button" data-action="show-less" data-ext="' + esc(g.ext) + '">Show fewer ' + svg('chevron-down') + '</button></div>';
        }
        h += '</div>';
      }
      h += '</article>';
      return h;
    }).join('');
  }

  function fileRowHtml(f) {
    var on = cleaner.selected.has(f.fid);
    return '<div class="file-row" data-action="toggle-file" data-fid="' + f.fid + '">' +
      '<button class="check' + (on ? ' on' : '') + '" type="button" tabindex="-1" aria-label="Select ' + esc(f.name) + '">' + svg('check') + '</button>' +
      '<div class="file-info"><strong title="' + esc(f.name) + '">' + esc(f.name) + '</strong><small title="' + esc(dirOf(f.path)) + '">' + esc(dirOf(f.path)) + '</small></div>' +
      '<span class="file-size">' + esc(fmtBytes(f.size)) + '</span>' +
      '<span class="file-date">' + esc(fmtFileDate(f.modified)) + '</span>' +
    '</div>';
  }

  function selectedStats() {
    var count = 0, bytes = 0, byExt = new Map();
    cleaner.selected.forEach(function (fid) {
      var f = cleaner.fileMap.get(fid);
      if (!f) return;
      count++; bytes += f.size;
      byExt.set(f.ext, (byExt.get(f.ext) || 0) + f.size);
    });
    var list = [];
    byExt.forEach(function (v, k) { list.push({ ext: k, bytes: v }); });
    list.sort(function (a, b) { return b.bytes - a.bytes; });
    return { count: count, bytes: bytes, list: list, extCount: byExt.size };
  }

  function extTone(ext) {
    for (var i = 0; i < arr(cleaner.result && cleaner.result.groups).length; i++) {
      var g = cleaner.result.groups[i];
      if (g.ext === ext) return (CATS[g.category] || CATS.other).color;
    }
    return 'slate';
  }

  function basketHtml() {
    var st = selectedStats();
    var h = '<div class="basket-head"><span class="basket-ic">' + svg('trash') + '</span><div><strong>Cleanup basket</strong><small>' + (st.count ? plural(st.count, 'file') + ' selected' : 'No files selected yet') + '</small></div></div>' +
      '<div class="basket-total"><span>Reclaimable</span><b class="' + (st.count ? '' : 'zero') + '">' + esc(fmtBytes(st.bytes)) + '</b></div>';
    if (!st.count) {
      h += '<div class="basket-empty">' + svg('trash') + '<div>Expand a file type and tick the files you want to clear — or use <b>Select all</b>. Nothing is touched until you confirm.</div></div>';
    } else {
      h += '<div class="basket-breakdown">' + st.list.slice(0, 7).map(function (item) {
        var label = item.ext === 'noext' ? 'No extension' : '.' + item.ext;
        return '<div class="basket-item"><span class="ext-dot" style="--c:var(--' + extTone(item.ext) + '-rgb)"></span><span>' + esc(label) + '</span><b>' + esc(fmtBytes(item.bytes)) + '</b></div>';
      }).join('') + (st.list.length > 7 ? '<div class="basket-item"><span class="ext-dot" style="--c:var(--slate-rgb)"></span><span>' + (st.list.length - 7) + ' more types</span><b></b></div>' : '') + '</div>';
    }
    h += '<div class="basket-actions">' +
      '<button class="btn danger block lg" type="button" data-action="recycle"' + (!st.count || cleaner.recycling ? ' disabled' : '') + '>' + (cleaner.recycling ? '<span class="spin"></span> Moving to Recycle Bin…' : svg('trash') + 'Move to Recycle Bin') + '</button>' +
      '<button class="btn ghost block sm" type="button" data-action="clear-selection"' + (!st.count || cleaner.recycling ? ' disabled' : '') + '>Clear selection</button>' +
    '</div>' +
    '<div class="basket-note">' + svg('shield') + '<span>Recoverable. Selected files go to the Windows Recycle Bin, so you can restore them any time before it is emptied.</span></div>';
    return h;
  }

  function refreshBasket() {
    var b = $('#cl-basket');
    if (b) b.innerHTML = basketHtml();
    var mini = $('#cl-basket-mini');
    if (mini) mini.innerHTML = miniBasketHtml('files');
  }

  function refreshFileSelectionUi() {
    if (cleaner.tab !== 'files') return;
    var pane = $('#cl-pane');
    if (!pane) return;
    $$('.group', pane).forEach(function (gEl) {
      var ext = gEl.getAttribute('data-ext');
      var g = arr(cleaner.result && cleaner.result.groups).filter(function (x) { return x.ext === ext; })[0];
      if (!g) return;
      var sel = 0;
      g.files.forEach(function (f) { if (cleaner.selected.has(f.fid)) sel++; });
      var chk = $('.group-head > .check', gEl);
      if (chk) { chk.className = 'check' + (sel === 0 ? '' : (sel === g.files.length ? ' on' : ' partial')); }
    });
    $$('.file-row[data-fid]', pane).forEach(function (row) {
      var c = $('.check', row);
      if (c) c.classList.toggle('on', cleaner.selected.has(Number(row.getAttribute('data-fid'))));
    });
    refreshBasket();
  }

  function registerResultFiles(result) {
    cleaner.fileMap.clear();
    cleaner.nextFid = 1;
    cleaner.selected.clear();
    cleaner.expanded.clear();
    cleaner.showAll.clear();
    arr(result.groups).forEach(function (g) {
      g.files = arr(g.files).map(function (f) {
        var fid = cleaner.nextFid++;
        cleaner.fileMap.set(fid, { path: f.path, name: f.name, size: num(f.size), ext: g.ext, modified: num(f.modified) });
        return { fid: fid, path: f.path, name: f.name, size: num(f.size), ext: g.ext, modified: num(f.modified) };
      });
      g.files.sort(function (a, b) { return b.size - a.size || String(a.name).localeCompare(String(b.name)); });
      g.count = g.files.length;
      g.total_bytes = g.files.reduce(function (a, f) { return a + f.size; }, 0);
    });
    cleaner.result = result;
  }

  function removeSucceededFiles(okSet) {
    if (cleaner.result) {
      cleaner.result.groups = arr(cleaner.result.groups).map(function (g) {
        g.files = g.files.filter(function (f) { return !okSet.has(f.path); });
        g.count = g.files.length;
        g.total_bytes = g.files.reduce(function (a, f) { return a + f.size; }, 0);
        return g;
      }).filter(function (g) { return g.count > 0; });
      cleaner.result.total_files = cleaner.result.groups.reduce(function (a, g) { return a + g.count; }, 0);
      cleaner.result.total_bytes = cleaner.result.groups.reduce(function (a, g) { return a + g.total_bytes; }, 0);
    }
    cleaner.selected.forEach(function (fid) {
      var f = cleaner.fileMap.get(fid);
      if (f && okSet.has(f.path)) { cleaner.selected.delete(fid); cleaner.fileMap.delete(fid); }
    });
  }

  function refreshCleanerView() {
    if (state.route === 'cleaner') renderCleanerPane();
  }

  /* ------------------------------------------------------------------ */
  /* Cleaner — file scan flow                                             */
  /* ------------------------------------------------------------------ */

  function scheduleScanPoll(delay) {
    if (cleaner.pollTimer) clearTimeout(cleaner.pollTimer);
    cleaner.pollTimer = setTimeout(pollScan, delay);
  }

  function startScan() {
    if (cleaner.scanning) return;
    var input = $('#cl-path');
    var root = input ? input.value.trim() : cleaner.root;
    if (!root) {
      toast('Enter a folder path or pick a location above.', { type: 'warn' });
      if (input) input.focus();
      return;
    }
    cleaner.root = root;
    var btn = $('#cl-scan-btn');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Starting…'; }
    api('/api/scan/start', { method: 'POST', body: { root: root }, timeoutMs: 15000 }).then(function (res) {
      cleaner.scanning = true;
      cleaner.status = 'scanning';
      cleaner.jobRoot = (res && res.root) || root;
      cleaner.progress = { files: 0, dirs: 0, bytes: 0, current_dir: cleaner.jobRoot, elapsed_ms: 0 };
      cleaner.pollFails = 0;
      cleaner.result = null;
      cleaner.fileMap.clear();
      cleaner.selected.clear();
      cleaner.expanded.clear();
      cleaner.showAll.clear();
      cleaner.filter = '';
      refreshCleanerView();
      scheduleScanPoll(160);
    }, function (err) {
      if (btn) { btn.disabled = false; btn.innerHTML = svg('cleaner') + 'Scan folder'; }
      if (state.route === 'cleaner') renderCleanerPane();
      toast(err.message, { type: 'error' });
    });
  }

  function cancelScan() {
    var btn = $('#scan-cancel');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Cancelling…'; }
    api('/api/scan/cancel', { method: 'POST', body: {}, timeoutMs: 5000 }).catch(function () {});
  }

  function updateScanLive() {
    var p = cleaner.progress || {};
    var set = function (id, text) { var el = $('#' + id); if (el) el.textContent = text; };
    set('scan-files', fmtInt(p.files || 0));
    set('scan-dirs', fmtInt(p.dirs || 0));
    set('scan-bytes', fmtBytes(p.bytes || 0));
    set('scan-time', fmtMs(p.elapsed_ms || 0));
    var dir = $('#scan-dir');
    if (dir && p.current_dir) { dir.textContent = p.current_dir; dir.title = p.current_dir; }
  }

  function pollScan() {
    cleaner.pollTimer = null;
    if (!cleaner.scanning) return;
    api('/api/scan/status', { timeoutMs: 5000 }).then(function (st) {
      cleaner.pollFails = 0;
      var status = st && st.status;
      if (status === 'scanning') {
        cleaner.progress = (st && st.progress) || cleaner.progress;
        updateScanLive();
        scheduleScanPoll(260);
      } else if (status === 'done') {
        cleaner.scanning = false;
        cleaner.status = 'done';
        cleaner.progress = (st && st.progress) || cleaner.progress;
        cleaner.filter = '';
        if (st.result) registerResultFiles(st.result); else cleaner.result = null;
        refreshCleanerView();
        var r = cleaner.result;
        if (r) {
          if (r.total_files === 0) toast('Scan complete — no files found in ' + r.root + '.', { type: 'info' });
          else toast('Found ' + plural(r.total_files, 'file') + ' (' + fmtBytes(r.total_bytes) + ') across ' + plural(arr(r.groups).length, 'file type') + ' in ' + fmtMs(r.duration_ms) + '.', { type: 'success', title: 'Scan complete.' });
        }
      } else if (status === 'cancelled') {
        cleaner.scanning = false;
        cleaner.status = 'cancelled';
        refreshCleanerView();
        toast('Scan cancelled. Nothing was changed.', { type: 'info' });
      } else if (status === 'error') {
        cleaner.scanning = false;
        cleaner.status = 'error';
        refreshCleanerView();
        toast((st && st.error) || 'The scan failed unexpectedly.', { type: 'error' });
      } else {
        // idle: the server restarted or never had a job.
        cleaner.scanning = false;
        cleaner.status = 'idle';
        refreshCleanerView();
      }
    }, function () {
      cleaner.pollFails++;
      if (cleaner.pollFails >= 8) {
        cleaner.scanning = false;
        cleaner.status = 'error';
        refreshCleanerView();
        toast('Lost contact with the scan job. Please start the scan again.', { type: 'error' });
      } else scheduleScanPoll(500);
    });
  }

  function pickFolder() {
    if (cleaner.picking) return;
    cleaner.picking = true;
    refreshCleanerView();
    api('/api/folders/pick', { method: 'POST', body: {}, timeoutMs: 0 }).then(function (res) {
      cleaner.picking = false;
      if (res && res.path) {
        cleaner.root = res.path;
        refreshCleanerView();
        var inp = $('#cl-path');
        if (inp) { inp.focus(); try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (e) {} }
      } else refreshCleanerView();
    }, function (err) {
      cleaner.picking = false;
      refreshCleanerView();
      toast(err.message, { type: 'error' });
    });
  }

  function doRecycle() {
    if (cleaner.recycling || !cleaner.selected.size) return;
    var st = selectedStats();
    var paths = [], fidByPath = new Map();
    cleaner.selected.forEach(function (fid) {
      var f = cleaner.fileMap.get(fid);
      if (f) { paths.push(f.path); fidByPath.set(f.path, fid); }
    });
    if (!paths.length) return;
    modal({
      title: 'Move ' + plural(st.count, 'file') + ' to the Recycle Bin?',
      body: 'Lumen will move <b>' + esc(fmtBytes(st.bytes)) + '</b> of selected files to the Windows Recycle Bin. They stay recoverable until the Recycle Bin is emptied.',
      confirmText: 'Move to Recycle Bin', icon: 'trash',
      points: [
        { html: '<b>' + esc(plural(st.count, 'file')) + '</b> across ' + plural(st.extCount, 'file type') + ' selected.' },
        { html: 'Recoverable from the Recycle Bin at any time.' },
        { html: 'Only the files you picked are touched.' }
      ]
    }).then(function (ok) {
      if (!ok) return;
      cleaner.recycling = true;
      refreshBasket();
      api('/api/files/delete', { method: 'POST', body: { paths: paths }, timeoutMs: 180000 }).then(function (rep) {
        rep = rep || {};
        var okSet = new Set(arr(rep.succeeded));
        var failed = arr(rep.failed);
        removeSucceededFiles(okSet);
        cleaner.recycling = false;
        refreshCleanerView();
        if (okSet.size) toast('Moved ' + plural(okSet.size, 'file') + ' to the Recycle Bin and freed ' + fmtBytes(rep.freed_bytes) + '.', { type: 'success' });
        if (failed.length) toast(plural(failed.length, 'file') + ' could not be moved' + (failed[0] && failed[0].reason ? ': ' + failed[0].reason : '.'), { type: 'error' });
        if (!okSet.size && !failed.length) toast('Nothing needed to be moved.', { type: 'info' });
      }, function (err) {
        cleaner.recycling = false;
        refreshCleanerView();
        toast(err.message, { type: 'error' });
      });
    });
  }

  function toggleFileSelect(fid) {
    if (cleaner.recycling) return;
    if (cleaner.selected.has(fid)) cleaner.selected.delete(fid); else cleaner.selected.add(fid);
    refreshFileSelectionUi();
  }

  function toggleGroupSelect(ext) {
    if (cleaner.recycling || !cleaner.result) return;
    var g = arr(cleaner.result.groups).filter(function (x) { return x.ext === ext; })[0];
    if (!g) return;
    var allOn = g.files.every(function (f) { return cleaner.selected.has(f.fid); });
    g.files.forEach(function (f) { if (allOn) cleaner.selected.delete(f.fid); else cleaner.selected.add(f.fid); });
    refreshFileSelectionUi();
  }

  function applyGroupFilter() {
    var pane = $('#cl-pane');
    if (!pane) return;
    var q = (cleaner.filter || '').trim().toLowerCase();
    var r = cleaner.result;
    if (!r) return;
    var byExt = {};
    r.groups.forEach(function (g) { byExt[g.ext] = g; });
    $$('.group', pane).forEach(function (gEl) {
      var ext = gEl.getAttribute('data-ext');
      var g = byExt[ext];
      if (!g) return;
      var hit = !q || ext.toLowerCase().indexOf(q) >= 0 || (CATS[g.category] || CATS.other).label.toLowerCase().indexOf(q) >= 0 ||
        g.files.some(function (f) { return (f.name || '').toLowerCase().indexOf(q) >= 0; });
      gEl.classList.toggle('hidden', !hit);
      // Within an expanded group, only show matching file rows.
      var visibleRows = 0;
      $$('.file-row', gEl).forEach(function (row) {
        var fid = Number(row.getAttribute('data-fid'));
        var f = cleaner.fileMap.get(fid);
        var match = !q || !f || (f.name || '').toLowerCase().indexOf(q) >= 0 || (f.path || '').toLowerCase().indexOf(q) >= 0;
        row.classList.toggle('hidden', !match);
        if (match) visibleRows++;
      });
      var empty = $('.cl-filter-empty', gEl);
      if (empty) empty.classList.toggle('hidden', !(q && visibleRows === 0 && $$('.file-row', gEl).length > 0));
    });
    var none = $('#cl-filter-none');
    if (none) {
      var any = $$('.group:not(.hidden)', pane).length > 0;
      none.classList.toggle('hidden', any || !q);
    }
  }


  /* ------------------------------------------------------------------ */
  /* Cleaner — junk sweeper                                               */
  /* ------------------------------------------------------------------ */

  function registerJunk(res) {
    cleaner.junkMap.clear();
    cleaner.nextJunkFid = 1;
    cleaner.junkSel.clear();
    cleaner.junkExp.clear();
    cleaner.junkShowAll.clear();
    res = res || {};
    res.categories = arr(res.categories).map(function (cat) {
      cat.files = arr(cat.files).map(function (f) {
        var fid = cleaner.nextJunkFid++;
        cleaner.junkMap.set(fid, { path: f.path, name: f.name, size: num(f.size), cat: cat.id, label: cat.label });
        return { fid: fid, path: f.path, name: f.name, size: num(f.size), modified: num(f.modified), cat: cat.id };
      });
      cat.files.sort(function (a, b) { return b.size - a.size; });
      cat.count = cat.files.length;
      cat.total_bytes = cat.files.reduce(function (a, f) { return a + f.size; }, 0);
      return cat;
    }).filter(function (cat) { return cat.count > 0; });
    res.total_files = res.categories.reduce(function (a, c) { return a + c.count; }, 0);
    res.total_bytes = res.categories.reduce(function (a, c) { return a + c.total_bytes; }, 0);
    if (!res.recycle_bin) res.recycle_bin = { available: false, count: 0, size_bytes: 0 };
    cleaner.junk = res;
  }

  function junkStats() {
    var count = 0, bytes = 0, byCat = new Map();
    cleaner.junkSel.forEach(function (fid) {
      var f = cleaner.junkMap.get(fid);
      if (!f) return;
      count++; bytes += f.size;
      byCat.set(f.cat, (byCat.get(f.cat) || 0) + f.size);
    });
    var list = [];
    byCat.forEach(function (v, k) { list.push({ cat: k, bytes: v, label: (cleaner.junk && arr(cleaner.junk.categories).filter(function (c) { return c.id === k; })[0] || {}).label || k }); });
    list.sort(function (a, b) { return b.bytes - a.bytes; });
    return { count: count, bytes: bytes, list: list };
  }

  function junkBasketHtml() {
    var st = junkStats();
    var h = '<div class="basket-head"><span class="basket-ic danger">' + svg('trash') + '</span><div><strong>Sweep basket</strong><small>' + (st.count ? plural(st.count, 'item') + ' selected' : 'No items selected yet') + '</small></div></div>' +
      '<div class="basket-total"><span>To remove</span><b class="' + (st.count ? '' : 'zero') + '">' + esc(fmtBytes(st.bytes)) + '</b></div>';
    if (!st.count) {
      h += '<div class="basket-empty">' + svg('trash') + '<div>Tick a whole category or expand one to hand-pick files. Nothing is removed until you confirm.</div></div>';
    } else {
      h += '<div class="basket-breakdown">' + st.list.slice(0, 7).map(function (item) {
        return '<div class="basket-item"><span class="ext-dot" style="--c:var(--' + (JUNK_TONES[item.cat] || 'slate') + '-rgb)"></span><span>' + esc(item.label) + '</span><b>' + esc(fmtBytes(item.bytes)) + '</b></div>';
      }).join('') + '</div>';
    }
    h += '<div class="basket-actions">' +
      '<button class="btn danger block lg" type="button" data-action="junk-clean"' + (!st.count || cleaner.cleaningJunk ? ' disabled' : '') + '>' + (cleaner.cleaningJunk ? '<span class="spin"></span> Deleting…' : svg('trash') + 'Delete permanently') + '</button>' +
      '<button class="btn ghost block sm" type="button" data-action="junk-clear-selection"' + (!st.count || cleaner.cleaningJunk ? ' disabled' : '') + '>Clear selection</button>' +
    '</div>' +
    '<div class="basket-note warn">' + svg('alert') + '<span>Permanent. Temp files and caches bypass the Recycle Bin and cannot be restored. Files that are in use are skipped automatically.</span></div>';
    return h;
  }

  function refreshJunkBasket() {
    var b = $('#junk-basket');
    if (b) b.innerHTML = junkBasketHtml();
    var mini = $('#cl-basket-mini');
    if (mini) mini.innerHTML = miniBasketHtml('junk');
  }

  function refreshJunkSelectionUi() {
    var pane = $('#cl-pane');
    if (!pane || cleaner.tab !== 'junk') return;
    $$('.junk-cat', pane).forEach(function (cEl) {
      var id = cEl.getAttribute('data-cat');
      var cat = arr(cleaner.junk && cleaner.junk.categories).filter(function (x) { return x.id === id; })[0];
      if (!cat) return;
      var sel = 0;
      cat.files.forEach(function (f) { if (cleaner.junkSel.has(f.fid)) sel++; });
      var chk = $('.group-head > .check', cEl);
      if (chk) chk.className = 'check danger' + (sel === 0 ? '' : (sel === cat.files.length ? ' on' : ' partial'));
    });
    $$('.file-row[data-fid]', pane).forEach(function (row) {
      var c = $('.check', row);
      if (c) c.classList.toggle('on', cleaner.junkSel.has(Number(row.getAttribute('data-fid'))));
    });
    refreshJunkBasket();
  }

  function junkPaneHtml() {
    var j = cleaner.junk;
    var html = '';
    var rb = (j && j.recycle_bin) || null;
    html += '<div class="junk-top">' +
      '<section class="panel junk-hero">' +
        (cleaner.scanningJunk
          ? '<div class="radar" aria-hidden="true"><span class="radar-sweep"></span><span class="radar-dot"></span></div>'
          : '<span class="basket-ic" style="width:56px;height:56px;border-radius:17px;background:rgba(var(--mint-rgb),.12);color:rgb(var(--mint-rgb))">' + svg('cleaner') + '</span>') +
        '<div class="jh-info">' +
          '<h3>' + (cleaner.scanningJunk ? 'Sweeping for leftovers…' : 'Sweep away the leftovers') + '</h3>' +
          '<p>' + (cleaner.scanningJunk ? 'Looking through temp folders, browser caches and crash dumps. This usually takes a few seconds.' : 'Lumen checks only well-known junk spots: your temp folders, browser caches and crash dumps. Personal files are never touched.') + '</p>' +
          '<div class="jh-actions">' +
            '<button class="btn primary" type="button" data-action="junk-scan"' + (cleaner.scanningJunk ? ' disabled' : '') + '>' + (cleaner.scanningJunk ? '<span class="spin"></span> Sweeping…' : (j ? svg('refresh') + 'Rescan junk' : svg('cleaner') + 'Scan for junk')) + '</button>' +
            (j ? '<span class="badge mint">' + svg('shield') + 'Last scan ' + esc(clockTime(j.scanned_at * 1000)) + '</span>' : '') +
          '</div>' +
        '</div>' +
      '</section>' +
      '<section class="panel recycle-card">' +
        '<div class="recycle-head"><span class="recycle-ic">' + svg('trash') + '</span><div><strong>Recycle Bin</strong><small>' + (rb && rb.available ? 'Deleted files you can still restore' : 'Run a junk scan to read its contents') + '</small></div></div>' +
        '<div class="recycle-stats">' +
          '<div><small>Items</small><b>' + (rb && rb.available ? fmtInt(rb.count) : '—') + '</b></div>' +
          '<div><small>Size</small><b>' + (rb && rb.available ? esc(fmtBytes(rb.size_bytes)) : '—') + '</b></div>' +
        '</div>' +
        '<button class="btn soft-danger block" type="button" data-action="recycle-empty"' + (cleaner.emptying ? ' disabled' : '') + '>' + (cleaner.emptying ? '<span class="spin"></span> Emptying…' : svg('trash') + 'Empty Recycle Bin') + '</button>' +
      '</section>' +
    '</div>';

    if (cleaner.scanningJunk && !j) {
      html += '<section class="panel"><div class="empty-state"><span class="es-ic"><span class="spin" style="width:26px;height:26px;border:3px solid rgb(var(--cyan-rgb));border-right-color:transparent;border-radius:50%;animation:spin .8s linear infinite"></span></span><h3>Sweeping for junk…</h3><p>Checking temp folders, browser caches and crash reports on this PC.</p></div></section>';
      return html;
    }
    if (!j) {
      html += '<section class="panel"><div class="empty-state">' +
        '<span class="es-ic">' + svg('cleaner') + '</span>' +
        '<h3>Nothing scanned yet</h3>' +
        '<p>Run a junk scan to see how much space temp files, browser caches and crash dumps are holding. Everything is checked locally.</p>' +
        '<div style="margin-top:16px"><button class="btn primary" type="button" data-action="junk-scan">' + svg('cleaner') + 'Scan for junk</button></div>' +
        '</div></section>';
      return html;
    }
    var cats = arr(j.categories);
    if (!cats.length) {
      html += '<section class="panel"><div class="empty-state">' +
        '<span class="es-ic">' + svg('check') + '</span>' +
        '<h3>Your PC looks tidy</h3>' +
        '<p>No junk files were found in temp folders, browser caches or crash dumps' + (j.capped ? ' (scan limit reached).' : '.') + ' Check back after a bit more browsing and working.</p>' +
        '<div style="margin-top:16px"><button class="btn" type="button" data-action="junk-scan">' + svg('refresh') + 'Scan again</button></div>' +
        '</div></section>';
      return html;
    }
    html += '<div class="junk-summary">' +
      '<div class="left"><h2>Junk found</h2><span class="badge amber">' + esc(fmtBytes(j.total_bytes)) + '</span><span class="badge">' + plural(j.total_files, 'item') + '</span>' + (j.capped ? '<span class="badge rose">Scan limit reached</span>' : '') + '</div>' +
      '<div class="right" style="display:flex;gap:8px"><button class="btn sm" type="button" data-action="junk-select-all">' + svg('check') + 'Select all</button><button class="btn sm ghost" type="button" data-action="junk-clear-selection">Clear</button></div>' +
    '</div>';
    html += '<div class="junk-layout"><div class="junk-cats">' + cats.map(junkCatHtml).join('') + '</div>' +
      '<aside class="panel basket" id="junk-basket" aria-label="Sweep basket">' + junkBasketHtml() + '</aside></div>' +
      '<div class="basket-mini" id="cl-basket-mini" role="region" aria-label="Sweep basket">' + miniBasketHtml('junk') + '</div>';
    return html;
  }

  function junkCatHtml(cat) {
    var tone = JUNK_TONES[cat.id] || 'slate';
    var open = cleaner.junkExp.has(cat.id);
    var sel = 0;
    cat.files.forEach(function (f) { if (cleaner.junkSel.has(f.fid)) sel++; });
    var checkCls = sel === 0 ? '' : (sel === cat.files.length ? ' on' : ' partial');
    var total = num(cleaner.junk && cleaner.junk.total_bytes) || 1;
    var share = clamp(num(cat.total_bytes) / total * 100, 0, 100);
    var h = '<article class="group junk-cat panel' + (open ? ' open' : '') + '" data-cat="' + esc(cat.id) + '" style="--c:var(--' + tone + '-rgb)">' +
      '<div class="group-head" data-action="junk-toggle-cat" data-cat="' + esc(cat.id) + '" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '">' +
        '<button class="check danger' + checkCls + '" type="button" data-action="junk-toggle-cat-check" data-cat="' + esc(cat.id) + '" aria-label="Select ' + esc(cat.label) + '" title="Select this category">' + svg('check') + '</button>' +
        '<span class="junk-cat-ic">' + svg(JUNK_ICONS[cat.id] || 'file') + '</span>' +
        '<div class="group-main">' +
          '<div class="group-title-row"><strong>' + esc(cat.label) + '</strong><span class="badge ' + tone + '">' + plural(cat.count, 'item') + '</span></div>' +
          '<div class="group-sub" style="display:block">' + esc(cat.description || '') + '</div>' +
          '<span class="junk-roots" title="' + esc(arr(cat.roots).join('  ·  ')) + '">' + esc(arr(cat.roots).map(function (r) { return r.replace(/[\\/]+$/, ''); }).join('  ·  ')) + '</span>' +
          '<div class="group-bar" style="margin-top:4px"><i style="width:' + share.toFixed(1) + '%"></i></div>' +
        '</div>' +
        '<div class="group-size"><b>' + esc(fmtBytes(cat.total_bytes)) + '</b><small>' + share.toFixed(0) + '% of junk</small></div>' +
        '<span class="group-chev">' + svg('chevron-down') + '</span>' +
      '</div>';
    if (open) {
      var showAll = cleaner.junkShowAll.has(cat.id);
      var limit = showAll ? 300 : 6;
      var visible = cat.files.slice(0, limit);
      h += '<div class="group-body">' + visible.map(function (f) {
        var on = cleaner.junkSel.has(f.fid);
        return '<div class="file-row" data-action="junk-toggle-file" data-fid="' + f.fid + '">' +
          '<button class="check danger' + (on ? ' on' : '') + '" type="button" tabindex="-1" aria-label="Select ' + esc(f.name) + '">' + svg('check') + '</button>' +
          '<div class="file-info"><strong title="' + esc(f.name) + '">' + esc(f.name) + '</strong><small title="' + esc(dirOf(f.path)) + '">' + esc(dirOf(f.path)) + '</small></div>' +
          '<span class="file-size">' + esc(fmtBytes(f.size)) + '</span>' +
          '<span class="file-date">' + esc(fmtFileDate(f.modified)) + '</span>' +
        '</div>';
      }).join('');
      if (cat.files.length > visible.length) {
        h += '<div class="group-more"><button class="btn ghost sm" type="button" data-action="junk-show-all" data-cat="' + esc(cat.id) + '">Show ' + fmtInt(cat.files.length - visible.length) + ' more' + (cat.files.length > 300 && !showAll ? ' (first 300)' : '') + ' ' + svg('chevron-down') + '</button></div>';
      } else if (showAll && cat.files.length > 6) {
        h += '<div class="group-more"><button class="btn ghost sm" type="button" data-action="junk-show-less" data-cat="' + esc(cat.id) + '">Show fewer ' + svg('chevron-down') + '</button></div>';
      }
      h += '</div>';
    }
    h += '</article>';
    return h;
  }

  function junkScan() {
    if (cleaner.scanningJunk) return;
    cleaner.scanningJunk = true;
    refreshCleanerView();
    api('/api/junk/scan', { method: 'POST', body: {}, timeoutMs: 180000 }).then(function (res) {
      registerJunk(res);
      cleaner.scanningJunk = false;
      refreshCleanerView();
      var j = cleaner.junk;
      if (j.total_files > 0) toast('Found ' + plural(j.total_files, 'item') + ' of junk taking up ' + fmtBytes(j.total_bytes) + '. Pick what to remove below.', { type: 'success', title: 'Junk scan complete.' });
      else toast('No junk files were found — your PC looks tidy.', { type: 'info', title: 'Junk scan complete.' });
    }, function (err) {
      cleaner.scanningJunk = false;
      refreshCleanerView();
      toast(err.message, { type: 'error' });
    });
  }

  function removeSucceededJunk(okSet) {
    var j = cleaner.junk;
    if (!j) return;
    j.categories = arr(j.categories).map(function (cat) {
      cat.files = cat.files.filter(function (f) { return !okSet.has(f.path); });
      cat.count = cat.files.length;
      cat.total_bytes = cat.files.reduce(function (a, f) { return a + f.size; }, 0);
      return cat;
    }).filter(function (cat) { return cat.count > 0; });
    j.total_files = j.categories.reduce(function (a, c) { return a + c.count; }, 0);
    j.total_bytes = j.categories.reduce(function (a, c) { return a + c.total_bytes; }, 0);
    cleaner.junkSel.forEach(function (fid) {
      var f = cleaner.junkMap.get(fid);
      if (f && okSet.has(f.path)) { cleaner.junkSel.delete(fid); cleaner.junkMap.delete(fid); }
    });
  }

  function junkClean() {
    if (cleaner.cleaningJunk || !cleaner.junkSel.size) return;
    var st = junkStats();
    var paths = [];
    cleaner.junkSel.forEach(function (fid) { var f = cleaner.junkMap.get(fid); if (f) paths.push(f.path); });
    if (!paths.length) return;
    modal({
      title: 'Permanently delete ' + plural(st.count, 'item') + '?',
      body: 'Lumen will permanently remove <b>' + esc(fmtBytes(st.bytes)) + '</b> of junk files. Unlike the cleaner basket, these items do <b>not</b> go to the Recycle Bin.',
      confirmText: 'Delete permanently', icon: 'alert', danger: true, warnPoints: true,
      points: [
        { html: '<b>' + esc(plural(st.count, 'item')) + '</b> from ' + plural(st.list.length, 'junk category') + ' selected.', warn: true },
        { html: 'This bypasses the Recycle Bin and cannot be undone.', warn: true },
        { html: 'Only scanned temp, cache and crash-dump files are touched.' }
      ]
    }).then(function (ok) {
      if (!ok) return;
      cleaner.cleaningJunk = true;
      refreshJunkBasket();
      api('/api/junk/clean', { method: 'POST', body: { paths: paths }, timeoutMs: 180000 }).then(function (rep) {
        rep = rep || {};
        var okSet = new Set(arr(rep.succeeded));
        var failed = arr(rep.failed);
        removeSucceededJunk(okSet);
        cleaner.cleaningJunk = false;
        refreshCleanerView();
        if (okSet.size) toast('Permanently deleted ' + plural(okSet.size, 'item') + ' and freed ' + fmtBytes(rep.freed_bytes) + '.', { type: 'success' });
        if (failed.length) toast(plural(failed.length, 'item') + ' could not be deleted' + (failed[0] && failed[0].reason ? ': ' + failed[0].reason : '.'), { type: 'error' });
        if (!okSet.size && !failed.length) toast('Nothing needed to be deleted.', { type: 'info' });
      }, function (err) {
        cleaner.cleaningJunk = false;
        refreshCleanerView();
        toast(err.message, { type: 'error' });
      });
    });
  }

  function emptyRecycleBin() {
    if (cleaner.emptying) return;
    var rb = cleaner.junk && cleaner.junk.recycle_bin;
    modal({
      title: 'Empty the Recycle Bin?',
      body: 'Everything currently in the Windows Recycle Bin will be permanently removed — including items you deleted outside of Lumen.',
      confirmText: 'Empty Recycle Bin', icon: 'trash', danger: true, warnPoints: true,
      points: [
        { html: (rb && rb.available && rb.count > 0) ? '<b>' + esc(plural(rb.count, 'item')) + '</b> (' + esc(fmtBytes(rb.size_bytes)) + ') will be permanently deleted.' : 'Items in the Recycle Bin will be permanently deleted.', warn: true },
        { html: 'This cannot be undone.', warn: true }
      ]
    }).then(function (ok) {
      if (!ok) return;
      cleaner.emptying = true;
      refreshCleanerView();
      api('/api/recycle/empty', { method: 'POST', body: {}, timeoutMs: 90000 }).then(function () {
        cleaner.emptying = false;
        if (cleaner.junk) cleaner.junk.recycle_bin = { available: true, count: 0, size_bytes: 0 };
        refreshCleanerView();
        toast('The Recycle Bin is now empty.', { type: 'success' });
      }, function (err) {
        cleaner.emptying = false;
        refreshCleanerView();
        toast(err.message, { type: 'error' });
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Cleaner — page shell & events                                        */
  /* ------------------------------------------------------------------ */

  function renderCleanerPane() {
    var pane = $('#cl-pane');
    if (!pane) return;
    var segs = $$('.seg-btn');
    segs.forEach(function (b) { var on = b.getAttribute('data-tab') === cleaner.tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
    if (cleaner.tab === 'junk') pane.innerHTML = junkPaneHtml(); else pane.innerHTML = filesPaneHtml();
    if (cleaner.tab === 'files' && cleaner.result && !cleaner.scanning && cleaner.filter) applyGroupFilter();
  }

  function renderCleaner(view) {
    if (!cleaner.inited) {
      cleaner.inited = true;
      var boot = state.boot || {};
      cleaner.root = boot.default_root || (boot.roots && boot.roots[0] && boot.roots[0].path) || '';
    } else if (!cleaner.root && state.boot) {
      cleaner.root = state.boot.default_root || '';
    }
    view.innerHTML =
      '<div class="page-head">' +
        '<div><span class="eyebrow">' + svg('cleaner') + 'Reclaim your disk space</span>' +
        '<h1 class="page-title">Storage cleaner</h1>' +
        '<p class="page-sub">See exactly what is using space, grouped by file type. Moves are recoverable, and nothing ever leaves this computer.</p></div>' +
        '<div class="head-actions">' +
          '<div class="seg" role="tablist" aria-label="Cleaner mode">' +
            '<button class="seg-btn active" type="button" role="tab" data-tab="files" aria-selected="true">' + svg('layers') + 'Files by type</button>' +
            '<button class="seg-btn" type="button" role="tab" data-tab="junk" aria-selected="false">' + svg('cleaner') + 'Junk sweeper</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div id="cl-pane"></div>';

    var onClick = function (e) {
      var seg = e.target.closest ? e.target.closest('.seg-btn') : null;
      if (seg && view.contains(seg)) {
        var next = seg.getAttribute('data-tab');
        if (next && next !== cleaner.tab) {
          cleaner.tab = next;
          renderCleanerPane();
        }
        return;
      }
      var t = e.target.closest ? e.target.closest('[data-action]') : null;
      if (!t || !view.contains(t)) return;
      var action = t.getAttribute('data-action');
      if (action === 'pick-root') {
        cleaner.root = t.getAttribute('data-path') || '';
        var inp = $('#cl-path', view); if (inp) inp.value = cleaner.root;
        $$('.chip', view).forEach(function (c) { c.classList.toggle('active', c === t); });
        var clr = $('.path-clear', view);
        if (clr) clr.classList.toggle('hidden', !cleaner.root);
        if (inp) inp.focus();
      } else if (action === 'clear-path') {
        cleaner.root = '';
        var inp2 = $('#cl-path', view); if (inp2) { inp2.value = ''; inp2.focus(); }
        $$('.chip', view).forEach(function (c) { c.classList.remove('active'); });
        t.classList.add('hidden');
      } else if (action === 'browse') { pickFolder(); }
      else if (action === 'scan-start' || action === 'rescan') { startScan(); }
      else if (action === 'scan-cancel') { cancelScan(); }
      else if (action === 'toggle-group') {
        var ext = t.getAttribute('data-ext');
        if (cleaner.expanded.has(ext)) cleaner.expanded.delete(ext); else cleaner.expanded.add(ext);
        renderCleanerPane();
      } else if (action === 'toggle-group-check') { toggleGroupSelect(t.getAttribute('data-ext')); }
      else if (action === 'toggle-file') { toggleFileSelect(Number(t.getAttribute('data-fid'))); }
      else if (action === 'show-all') { cleaner.showAll.add(t.getAttribute('data-ext')); renderCleanerPane(); }
      else if (action === 'show-less') { cleaner.showAll.delete(t.getAttribute('data-ext')); renderCleanerPane(); }
      else if (action === 'select-all') {
        var r = cleaner.result;
        if (r) arr(r.groups).forEach(function (g) { g.files.forEach(function (f) { cleaner.selected.add(f.fid); }); });
        refreshFileSelectionUi();
      } else if (action === 'clear-selection') { cleaner.selected.clear(); refreshFileSelectionUi(); }
      else if (action === 'recycle') { doRecycle(); }
      else if (action === 'junk-scan') { junkScan(); }
      else if (action === 'recycle-empty') { emptyRecycleBin(); }
      else if (action === 'junk-toggle-cat') {
        var cid = t.getAttribute('data-cat');
        if (cleaner.junkExp.has(cid)) cleaner.junkExp.delete(cid); else cleaner.junkExp.add(cid);
        renderCleanerPane();
      } else if (action === 'junk-toggle-cat-check') {
        var cid2 = t.getAttribute('data-cat');
        var cat = arr(cleaner.junk && cleaner.junk.categories).filter(function (x) { return x.id === cid2; })[0];
        if (cat) {
          var allOn = cat.files.every(function (f) { return cleaner.junkSel.has(f.fid); });
          cat.files.forEach(function (f) { if (allOn) cleaner.junkSel.delete(f.fid); else cleaner.junkSel.add(f.fid); });
          refreshJunkSelectionUi();
        }
      } else if (action === 'junk-toggle-file') {
        var fid = Number(t.getAttribute('data-fid'));
        if (cleaner.junkSel.has(fid)) cleaner.junkSel.delete(fid); else cleaner.junkSel.add(fid);
        refreshJunkSelectionUi();
      } else if (action === 'junk-show-all') { cleaner.junkShowAll.add(t.getAttribute('data-cat')); renderCleanerPane(); }
      else if (action === 'junk-show-less') { cleaner.junkShowAll.delete(t.getAttribute('data-cat')); renderCleanerPane(); }
      else if (action === 'junk-select-all') {
        arr(cleaner.junk && cleaner.junk.categories).forEach(function (c) { c.files.forEach(function (f) { cleaner.junkSel.add(f.fid); }); });
        refreshJunkSelectionUi();
      } else if (action === 'junk-clear-selection') { cleaner.junkSel.clear(); refreshJunkSelectionUi(); }
      else if (action === 'junk-clean') { junkClean(); }
    };
    var onInput = function (e) {
      var t = e.target;
      if (t && t.id === 'cl-path') {
        cleaner.root = t.value;
        var clr = $('.path-clear', view);
        if (clr) clr.classList.toggle('hidden', !t.value);
        $$('.chip', view).forEach(function (c) { c.classList.toggle('active', (c.getAttribute('data-path') || '').toLowerCase() === t.value.trim().toLowerCase()); });
      } else if (t && t.id === 'cl-filter') {
        cleaner.filter = t.value;
        applyGroupFilter();
      }
    };
    var onKey = function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var t = e.target;
      if (t && t.id === 'cl-path') { e.preventDefault(); if (e.key === 'Enter') startScan(); return; }
      if (!t || !t.classList || !t.classList.contains('group-head')) return;
      e.preventDefault();
      var a = t.getAttribute('data-action');
      if (a === 'toggle-group') { var ext = t.getAttribute('data-ext'); if (cleaner.expanded.has(ext)) cleaner.expanded.delete(ext); else cleaner.expanded.add(ext); renderCleanerPane(); }
      else if (a === 'junk-toggle-cat') { var cid = t.getAttribute('data-cat'); if (cleaner.junkExp.has(cid)) cleaner.junkExp.delete(cid); else cleaner.junkExp.add(cid); renderCleanerPane(); }
    };
    view.addEventListener('click', onClick);
    view.addEventListener('input', onInput);
    view.addEventListener('keydown', onKey);

    renderCleanerPane();
    if (cleaner.scanning && !cleaner.pollTimer) scheduleScanPoll(200);
    else if (cleaner.scanning) updateScanLive();

    return {
      destroy: function () {
        view.removeEventListener('click', onClick);
        view.removeEventListener('input', onInput);
        view.removeEventListener('keydown', onKey);
        // The scan poll keeps running in the background; it only touches the
        // DOM while the cleaner route is active.
      }
    };
  }


  /* ------------------------------------------------------------------ */
  /* Processes                                                            */
  /* ------------------------------------------------------------------ */

  var PROTECTED_NAMES = new Set([
    'system', 'system idle process', 'registry', 'memory compression', 'secure system',
    'smss.exe', 'csrss.exe', 'wininit.exe', 'services.exe', 'lsass.exe', 'winlogon.exe',
    'fontdrvhost.exe', 'dwm.exe', 'svchost.exe', 'msmpeng.exe', 'nissrv.exe',
    'securityhealthservice.exe', 'wudfhost.exe', 'lumen.exe'
  ]);
  function isProtectedProc(p) {
    var name = String(p.name || '').toLowerCase();
    return num(p.pid) <= 8 || PROTECTED_NAMES.has(name);
  }
  var procUi = { query: '', sort: 'cpu', dir: 'desc' };

  function procsFiltered(m) {
    var list = arr(m && m.processes).slice();
    var q = procUi.query.trim().toLowerCase();
    if (q) {
      list = list.filter(function (p) {
        return String(p.name || '').toLowerCase().indexOf(q) >= 0 ||
          String(p.exe || '').toLowerCase().indexOf(q) >= 0 ||
          String(p.pid) === q;
      });
    }
    var key = procUi.sort, dir = procUi.dir === 'asc' ? 1 : -1;
    list.sort(function (a, b) {
      var va, vb;
      if (key === 'name') { va = String(a.name || '').toLowerCase(); vb = String(b.name || '').toLowerCase(); return va < vb ? -dir : va > vb ? dir : 0; }
      if (key === 'pid') { va = num(a.pid); vb = num(b.pid); }
      else if (key === 'mem') { va = num(a.memory_bytes); vb = num(b.memory_bytes); }
      else { va = num(a.cpu); vb = num(b.cpu); }
      return (va - vb) * dir || (num(b.cpu) - num(a.cpu));
    });
    return list;
  }

  function procHeadHtml() {
    var cols = [
      { key: 'name', label: 'Process', num: false },
      { key: 'pid', label: 'PID', num: true },
      { key: 'cpu', label: 'CPU', num: true },
      { key: 'mem', label: 'Memory', num: true }
    ];
    var h = '<tr>';
    cols.forEach(function (c) {
      var on = procUi.sort === c.key;
      h += '<th class="' + (c.num ? 'num ' : '') + 'sortable' + (on ? ' sorted' : '') + '" data-sort="' + c.key + '" scope="col" aria-sort="' + (on ? (procUi.dir === 'asc' ? 'ascending' : 'descending') : 'none') + '"><span class="sort-mark">' + esc(c.label) + (on ? svg(procUi.dir === 'asc' ? 'arrow-up' : 'arrow-down') : '') + '</span></th>';
    });
    h += '<th class="num" scope="col"><span class="sr-only"></span>Action</th></tr>';
    return h;
  }

  function procRowsHtml(m) {
    if (!m) return '<tr><td colspan="5"><div class="proc-empty">Waiting for process data…</div></td></tr>';
    var memTotal = num(m.memory && m.memory.total_bytes) || 1;
    var list = procsFiltered(m);
    if (!list.length) return '<tr><td colspan="5"><div class="proc-empty">No processes match “' + esc(procUi.query) + '”. Try a different name or PID.</div></td></tr>';
    var shown = list.slice(0, 250);
    var h = shown.map(function (p) {
      var cpu = clamp(num(p.cpu), 0, 100);
      var prot = isProtectedProc(p);
      var memPct = clamp(num(p.memory_bytes) / memTotal * 100, 0, 100);
      var exe = p.exe ? String(p.exe) : 'System process';
      return '<tr>' +
        '<td><div class="proc-name">' + glyph(p.name) +
          '<div class="proc-name-text"><strong title="' + esc(p.name) + '">' + esc(p.name) + (prot ? '<span class="protect" title="Protected by Lumen">' + svg('lock') + 'Protected</span>' : '') + '</strong><small title="' + esc(exe) + '">' + esc(exe) + '</small></div>' +
        '</div></td>' +
        '<td class="num">' + Math.round(num(p.pid)) + '</td>' +
        '<td class="num"><div class="proc-meter"><div class="meter cpu"><i style="width:' + (cpu > 0 ? clamp(cpu, 2, 100) : 0) + '%"></i></div><b>' + cpu.toFixed(1) + '%</b></div></td>' +
        '<td class="num"><div class="proc-meter"><div class="meter"><i style="width:' + (memPct > 0 ? clamp(memPct, 2, 100) : 0) + '%"></i></div><b>' + esc(fmtBytes(p.memory_bytes)) + '</b></div></td>' +
        '<td class="num"><button class="end-btn" type="button" data-action="kill-process" data-pid="' + Math.round(num(p.pid)) + '" data-name="' + esc(p.name) + '"' + (prot ? ' disabled title="Protected Windows or Lumen process"' : ' title="End this process"') + '>' + svg('x') + 'End task</button></td>' +
      '</tr>';
    }).join('');
    if (list.length > shown.length) {
      h += '<tr><td colspan="5"><div class="proc-empty">Showing the first ' + shown.length + ' of ' + fmtInt(list.length) + ' matching processes. Refine your search to narrow things down.</div></td></tr>';
    }
    return h;
  }

  function killProcess(pid, name) {
    if (pid <= 8 || PROTECTED_NAMES.has(String(name).toLowerCase())) {
      toast('This is a protected Windows or Lumen process and cannot be ended here.', { type: 'warn' });
      return;
    }
    modal({
      title: 'End ' + name + '?',
      body: 'Process <b>' + esc(name) + '</b> (PID ' + pid + ') will be terminated immediately. Any unsaved work in that app may be lost.',
      confirmText: 'End process', icon: 'alert', danger: true, warnPoints: true,
      points: [{ html: 'Unsaved work in this app could be lost.', warn: true }, { html: 'Windows or other apps may restart it automatically.' }]
    }).then(function (ok) {
      if (!ok) return;
      api('/api/processes/kill', { method: 'POST', body: { pid: pid, name: name }, timeoutMs: 15000 }).then(function () {
        toast('Ended ' + name + '.', { type: 'success' });
        setTimeout(pollMetrics, 350);
      }, function (err) { toast(err.message, { type: 'error' }); });
    });
  }

  function renderProcesses(view) {
    view.innerHTML =
      '<div class="page-head">' +
        '<div><span class="eyebrow">' + svg('processes') + 'What is running right now</span>' +
        '<h1 class="page-title">Processes</h1>' +
        '<p class="page-sub">Every app and background service on this PC, ranked by processor share. End a task only when you know it is safe to close.</p></div>' +
        '<div class="head-actions"><span class="badge cyan">' + svg('refresh') + 'Refreshes every second</span><span class="badge amber">' + svg('lock') + 'System processes are protected</span></div>' +
      '</div>' +
      '<div class="panel proc-toolbar">' +
        '<div class="input-wrap">' + svg('search') + '<input class="input" id="proc-search" type="search" placeholder="Search by name, path or PID" autocomplete="off" spellcheck="false" value="' + esc(procUi.query) + '" aria-label="Search processes"></div>' +
        '<span class="proc-count" id="proc-count">Loading processes…</span>' +
      '</div>' +
      '<div class="panel table-wrap">' +
        '<table class="proc-table" id="proc-table">' +
          '<thead id="proc-head">' + procHeadHtml() + '</thead>' +
          '<tbody id="proc-rows">' + procRowsHtml(state.metrics) + '</tbody>' +
        '</table>' +
      '</div>';

    var table = $('#proc-table', view);
    var search = $('#proc-search', view);
    var renderRows = function () {
      var m = state.metrics;
      var tbody = $('#proc-rows', view);
      if (tbody) tbody.innerHTML = procRowsHtml(m);
      var count = $('#proc-count', view);
      if (count && m) {
        var total = arr(m.processes).length;
        var matched = procsFiltered(m).length;
        count.innerHTML = (procUi.query.trim() ? 'Showing <b>' + fmtInt(matched) + '</b> matching of <b>' + fmtInt(total) + '</b> tracked processes' : 'Tracking <b>' + fmtInt(total) + '</b> processes · system reports <b>' + fmtInt(m.process_count) + '</b>');
      }
    };
    var onTableClick = function (e) {
      var th = e.target.closest ? e.target.closest('th[data-sort]') : null;
      if (th) {
        var key = th.getAttribute('data-sort');
        if (procUi.sort === key) procUi.dir = procUi.dir === 'asc' ? 'desc' : 'asc';
        else { procUi.sort = key; procUi.dir = key === 'name' ? 'asc' : 'desc'; }
        var head = $('#proc-head', view); if (head) head.innerHTML = procHeadHtml();
        renderRows();
        return;
      }
      var btn = e.target.closest ? e.target.closest('[data-action="kill-process"]') : null;
      if (btn && !btn.disabled) killProcess(Number(btn.getAttribute('data-pid')), btn.getAttribute('data-name') || '');
    };
    table.addEventListener('click', onTableClick);
    search.addEventListener('input', function () { procUi.query = search.value; renderRows(); });

    renderRows();
    return { update: function () { if (state.route === 'processes') renderRows(); } };
  }


  /* ------------------------------------------------------------------ */
  /* PC specs                                                             */
  /* ------------------------------------------------------------------ */

  function specRow(label, value, mono) {
    if (value === null || value === undefined || value === '') return '';
    return '<div class="spec-row"><span>' + esc(label) + '</span><b' + (mono ? ' class="mono"' : '') + '>' + esc(String(value)) + '</b></div>';
  }
  function specRows(rows) { return rows.map(function (r) { return specRow(r[0], r[1], r[2]); }).join(''); }
  function specCard(span, tone, icon, title, sub, body) {
    return '<section class="panel spec-card span-' + span + '">' +
      '<div class="spec-head"><span class="spec-head-ic" style="--c:var(--' + tone + '-rgb)">' + svg(icon) + '</span><div><h3>' + esc(title) + '</h3>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div></div>' +
      body + '</section>';
  }
  function memType(code) {
    var map = { 20: 'DDR', 21: 'DDR2', 24: 'DDR3', 26: 'DDR4', 34: 'DDR5' };
    return map[Number(code)] || '';
  }
  function netSpeed(bps) {
    bps = num(bps);
    if (!bps || bps > 1e15) return '';
    if (bps >= 1e9) return (bps / 1e9).toFixed(bps % 1e9 === 0 ? 0 : 1) + ' Gbps';
    if (bps >= 1e6) return Math.round(bps / 1e6) + ' Mbps';
    return Math.round(bps / 1e3) + ' Kbps';
  }
  function batterySpecStatus(code) {
    var map = { 1: 'Discharging', 2: 'On AC power', 3: 'Fully charged', 4: 'Low', 5: 'Critical', 6: 'Charging', 7: 'Charging (high)', 8: 'Charging (low)', 9: 'Charging', 10: 'Undefined', 11: 'Partially charged' };
    return map[Number(code)] || '';
  }

  function specsSkeletonHtml() {
    var cards = '';
    var spans = [4, 8, 5, 7, 4, 4, 4, 8, 4];
    spans.forEach(function (n) {
      cards += '<div class="panel skel-card span-' + n + '"><div class="skeleton skel-title"></div>' +
        '<div class="skeleton skel-line" style="width:92%"></div><div class="skeleton skel-line" style="width:74%"></div><div class="skeleton skel-line" style="width:58%"></div><div class="skeleton skel-line" style="width:66%;margin-bottom:0"></div></div>';
    });
    return '<div class="skeleton skel-hero"></div>' +
      '<div class="spec-grid">' + cards + '</div>' +
      '<div class="spec-loading-note"><span class="spin"></span><span>Reading hardware inventory from Windows… this takes a few seconds on first launch.</span></div>';
  }

  function specsErrorHtml() {
    var msg = state.specs.error || 'The hardware inventory could not be read.';
    return '<section class="panel"><div class="empty-state">' +
      '<span class="es-ic" style="color:rgb(var(--rose-rgb));background:rgba(var(--rose-rgb),.12)">' + svg('alert') + '</span>' +
      '<h3>Couldn’t read the hardware inventory</h3>' +
      '<p>' + esc(msg) + '</p>' +
      '<div style="margin-top:16px"><button class="btn primary" type="button" data-action="specs-refresh">' + svg('refresh') + 'Try again</button></div>' +
      '</div></section>';
  }

  function specsContentHtml(d) {
    var os = d.os || {}, comp = d.computer || {}, board = d.board || {}, bios = d.bios || {};
    var cpus = arr(d.cpus), gpus = arr(d.gpus), mods = arr(d.memory_modules), disks = arr(d.physical_disks);
    var vols = arr(d.volumes).filter(function (v) { return num(v.total) > 0 && num(v.drive_type) === 3; });
    var nets = arr(d.network), audios = arr(d.audio), monitors = arr(d.monitors), battery = d.battery || null;
    var refreshing = state.specs.status === 'loading';
    var html = '';

    // Hero
    var maker = [comp.manufacturer, comp.model].filter(function (x) { return x; }).join(' · ');
    html += '<section class="panel spec-hero">' +
      '<span class="spec-hero-ic">' + svg('monitor') + '</span>' +
      '<div class="spec-hero-info">' +
        '<h2>' + esc(comp.name || (state.boot && state.boot.hostname) || 'This PC') + '</h2>' +
        '<p>' + esc([maker, comp.system_type, comp.domain && ((comp.part_of_domain ? 'Domain ' : 'Workgroup ') + comp.domain)].filter(function (x) { return x; }).join(' · ') || 'Hardware inventory') + '</p>' +
        '<div class="spec-hero-tags">' +
          (os.caption ? '<span class="badge cyan">' + svg('monitor') + esc(String(os.caption).replace(/^Microsoft\s+/, '')) + '</span>' : '') +
          (os.architecture ? '<span class="badge">' + esc(os.architecture) + '</span>' : '') +
          (cpus[0] ? '<span class="badge violet">' + esc(String(cpus[0].name || '').replace(/\(R\)|\(TM\)|CPU|@/g, ' ').replace(/\s+/g, ' ').trim()) + '</span>' : '') +
          (d.generated_at ? '<span class="badge">' + svg('clock') + 'Snapshot ' + esc(fmtDateTime(d.generated_at)) + '</span>' : '') +
        '</div>' +
      '</div>' +
      '<div class="spec-hero-actions">' +
        '<button class="btn" type="button" data-action="specs-refresh"' + (refreshing ? ' disabled' : '') + '>' + (refreshing ? '<span class="spin"></span> Refreshing…' : svg('refresh') + 'Refresh') + '</button>' +
        '<button class="btn" type="button" data-action="specs-copy">' + svg('copy') + 'Copy report</button>' +
        '<button class="btn primary" type="button" data-action="specs-download">' + svg('download') + 'Download JSON</button>' +
      '</div>' +
    '</section>';

    html += '<div class="spec-grid">';

    // Operating system
    var osBody = '<div class="spec-hero-line">' + svg('monitor') + '<div><b>' + esc(os.caption || 'Windows') + '</b><small>' + esc([comp.system_type, comp.domain ? (comp.part_of_domain ? 'Domain: ' : 'Workgroup: ') + comp.domain : ''].filter(function (x) { return x; }).join(' · ') || 'Personal computer') + '</small></div></div>' +
      '<div class="spec-rows">' + specRows([
        ['Version', os.version], ['Build', os.build], ['Architecture', os.architecture], ['Installed', os.install_date],
        ['System drive', os.system_drive], ['Windows folder', os.windows_dir, true], ['Registered to', os.registered_user], ['Computer name', comp.name]
      ]) + '</div>';
    html += specCard(4, 'cyan', 'monitor', 'Operating system', 'Windows edition & install', osBody);

    // CPU
    var cpuBody = '';
    if (!cpus.length) cpuBody = '<div class="empty-mini">No processor details were reported.</div>';
    cpus.forEach(function (c, idx) {
      var cacheBits = [];
      if (num(c.l2_kb) > 0) cacheBits.push('L2 ' + (num(c.l2_kb) >= 1024 ? (num(c.l2_kb) / 1024).toFixed(num(c.l2_kb) % 1024 === 0 ? 0 : 1) + ' MB' : num(c.l2_kb) + ' KB'));
      if (num(c.l3_kb) > 0) cacheBits.push('L3 ' + (num(c.l3_kb) >= 1024 ? (num(c.l3_kb) / 1024).toFixed(num(c.l3_kb) % 1024 === 0 ? 0 : 1) + ' MB' : num(c.l3_kb) + ' KB'));
      cpuBody += '<div class="spec-hero-line">' + svg('cpu') + '<div><b>' + esc(c.name || 'Processor ' + (idx + 1)) + '</b><small>' + esc([c.manufacturer, c.socket && ('Socket ' + c.socket)].filter(function (x) { return x; }).join(' · ') || 'Processor') + '</small></div></div>' +
        '<div class="spec-rows">' + specRows([
          ['Cores', c.cores ? c.cores + ' physical cores' : ''], ['Threads', c.threads ? c.threads + ' logical processors' : ''],
          ['Max clock', num(c.max_clock_mhz) > 0 ? (num(c.max_clock_mhz) / 1000).toFixed(2) + ' GHz' : ''],
          ['Cache', cacheBits.join(' · ')], ['Virtualization', c.virtualization === true ? 'Enabled / supported' : (c.virtualization === false ? 'Not reported' : '')]
        ]) + '</div>';
    });
    html += specCard(8, 'violet', 'cpu', 'Processor', 'Architecture, clocks & cache', cpuBody);

    // Memory
    var totalMem = mods.reduce(function (a, m) { return a + num(m.capacity); }, 0) || num(comp.total_memory);
    var memBody = '<div class="spec-hero-line">' + svg('memory') + '<div><b>' + esc(fmtBytes(totalMem)) + ' installed</b><small>' + plural(mods.length || 1, 'module') + (mods.length ? ' · ' + esc(mods.map(function (m) { return fmtBytes(m.capacity, 0); }).join(' + ')) : '') + '</small></div></div>';
    if (mods.length) {
      memBody += mods.map(function (m) {
        var t = memType(m.smbios_type);
        var bits = [m.manufacturer, m.locator, m.part_number].filter(function (x) { return x; }).join(' · ');
        var speedTxt = num(m.speed) > 0 ? fmtInt(m.speed) + ' MT/s' : '';
        return '<div class="module-item"><span class="module-ic">' + svg('memory') + '</span><div class="module-info"><strong>' + esc(fmtBytes(m.capacity) + (t ? ' ' + t : '') + (speedTxt ? ' · ' + speedTxt : '')) + '</strong><small title="' + esc(bits) + '">' + esc(bits || 'Details not reported') + '</small></div><span class="module-cap">' + esc(fmtBytes(m.capacity)) + '</span></div>';
      }).join('');
    } else memBody += '<div class="empty-mini">No memory module details were reported.</div>';
    html += specCard(5, 'violet', 'memory', 'Memory', 'Modules, speed & capacity', memBody);

    // Storage
    var realDisks = disks.filter(function (x) { return num(x.size) > 0; });
    var storageBody = '';
    if (realDisks.length) {
      storageBody += realDisks.map(function (dk) {
        return '<div class="disk-item"><div class="disk-top">' + svg('hard-drive') + '<strong title="' + esc(dk.model) + '">' + esc(dk.model || 'Disk') + '</strong><b>' + esc(fmtBytes(dk.size)) + '</b></div>' +
          '<div class="disk-meta">' + esc([dk.interface_type, dk.media_type, dk.firmware && ('Firmware ' + dk.firmware), dk.status].filter(function (x) { return x; }).join(' · ')) + '</div>' +
          '<div class="disk-meta">' + plural(num(dk.partitions), 'partition') + '</div></div>';
      }).join('');
    } else storageBody += '<div class="empty-mini">No physical disks were reported.</div>';
    if (vols.length) {
      storageBody += '<div class="kv-list" style="margin-top:12px">' + vols.map(function (v) {
        var pct = clamp(num(v.total) > 0 ? (num(v.total) - num(v.free)) / num(v.total) * 100 : 0, 0, 100);
        var cls = pct >= 93 ? ' hot' : (pct >= 82 ? ' warn' : '');
        return '<div><div class="vol-line"><span class="vol-letter">' + esc(v.letter || '—') + '</span><div class="meter' + cls + '" style="--accent:var(--blue-rgb)"><i style="width:' + pct.toFixed(1) + '%"></i></div><span>' + esc(fmtBytes(v.free)) + ' free of ' + esc(fmtBytes(v.total)) + '</span></div>' +
          '<div class="disk-meta" style="margin-top:2px;margin-left:32px">' + esc([v.label || 'Local Disk', v.fs, pct.toFixed(0) + '% used'].filter(function (x) { return x; }).join(' · ')) + '</div></div>';
      }).join('') + '</div>';
    }
    html += specCard(7, 'amber', 'hard-drive', 'Storage', 'Physical disks & volumes', storageBody);

    // Graphics
    var gpuBody = '';
    if (!gpus.length) gpuBody = '<div class="empty-mini">No graphics adapter details were reported.</div>';
    gpus.forEach(function (g) {
      gpuBody += '<div class="spec-hero-line">' + svg('gpu') + '<div><b>' + esc(g.name || 'Graphics adapter') + '</b><small>' + esc([g.video_processor, num(g.vram_bytes) > 0 && (fmtBytes(g.vram_bytes, 1) + ' VRAM')].filter(function (x) { return x; }).join(' · ') || 'Display adapter') + '</small></div></div>' +
        '<div class="spec-rows">' + specRows([
          ['Video memory', num(g.vram_bytes) > 0 ? fmtBytes(g.vram_bytes) : ''],
          ['Display mode', num(g.width) > 0 ? g.width + ' × ' + g.height + (num(g.refresh) > 0 ? ' @ ' + g.refresh + ' Hz' : '') : ''],
          ['Driver', g.driver], ['Driver date', g.driver_date]
        ]) + '</div>';
    });
    html += specCard(4, 'mint', 'gpu', 'Graphics', 'GPU & display output', gpuBody);

    // Motherboard & BIOS
    var boardBody = '<div class="spec-hero-line">' + svg('board') + '<div><b>' + esc([board.manufacturer, board.product].filter(function (x) { return x; }).join(' ' ) || 'Motherboard') + '</b><small>' + esc(board.version ? 'Board revision ' + board.version : 'System board') + '</small></div></div>' +
      '<div class="spec-rows">' + specRows([
        ['Board manufacturer', board.manufacturer], ['Board product', board.product], ['Board version', board.version],
        ['BIOS vendor', bios.manufacturer], ['BIOS version', bios.version], ['BIOS date', bios.date],
        ['Machine model', [comp.manufacturer, comp.model].filter(function (x) { return x; }).join(' ')]
      ]) + '</div>';
    html += specCard(4, 'blue', 'board', 'Motherboard & BIOS', 'System board and firmware', boardBody);

    // Network
    var netBody = '<div class="spec-rows">' + specRows([['Adapters', plural(nets.length, 'interface')]]) + '</div>';
    if (nets.length) {
      netBody += nets.map(function (n) {
        var speed = netSpeed(n.speed_bps);
        var status = n.connected ? 'Connected' : (n.enabled === false ? 'Disabled' : 'Disconnected');
        return '<div class="audio-item">' + svg(n.name && /wi-?fi|wireless|wlan/i.test(n.name + ' ' + (n.description || '')) ? 'wifi' : 'globe') +
          '<div style="flex:1;min-width:0"><strong title="' + esc(n.description || n.name) + '">' + esc(n.name || n.description || 'Adapter') + '</strong>' +
          '<div class="disk-meta" style="margin-top:1px">' + esc([speed, n.mac].filter(function (x) { return x; }).join(' · ') || '—') + '</div></div>' +
          '<span class="badge ' + (n.connected ? 'mint' : '') + '">' + esc(status) + '</span></div>';
      }).join('');
    } else netBody += '<div class="empty-mini">No network adapters were reported.</div>';
    html += specCard(4, 'cyan', 'globe', 'Network', 'Adapters, links & MAC addresses', netBody);

    // Display & audio
    var dispBody = '<div class="two-col" style="margin-bottom:0;gap:22px">';
    dispBody += '<div><div class="field-label"><span>' + svg('monitor') + ' Displays</span></div>' +
      (monitors.length ? monitors.map(function (m) {
        return '<div class="audio-item">' + svg('monitor') + '<div style="flex:1;min-width:0"><strong title="' + esc(m.name) + '">' + esc(m.name || 'Display') + '</strong>' +
          '<div class="disk-meta" style="margin-top:1px">' + esc([m.manufacturer, num(m.width) > 0 ? m.width + ' × ' + m.height : ''].filter(function (x) { return x; }).join(' · ') || (num(m.width) > 0 ? '' : 'Panel')) + '</div></div></div>';
      }).join('') : '<div class="empty-mini">No monitor details were reported.</div>') + '</div>';
    dispBody += '<div><div class="field-label"><span>' + svg('music') + ' Audio devices</span></div>' +
      (audios.length ? audios.map(function (a) {
        return '<div class="audio-item">' + svg('music') + '<div style="flex:1;min-width:0"><strong title="' + esc(a.name) + '">' + esc(a.name || 'Audio device') + '</strong>' +
          '<div class="disk-meta" style="margin-top:1px">' + esc([a.manufacturer, a.status].filter(function (x) { return x; }).join(' · ') || '—') + '</div></div></div>';
      }).join('') : '<div class="empty-mini">No audio devices were reported.</div>') + '</div>';
    dispBody += '</div>';
    html += specCard(8, 'rose', 'image', 'Display & audio', 'Monitors and sound devices', dispBody);

    // Battery
    if (battery) {
      var pct = clamp(num(battery.percent), 0, 100);
      var ringColor = pct > 50 ? 'var(--mint-rgb)' : (pct > 20 ? 'var(--amber-rgb)' : 'var(--rose-rgb)');
      var battBody = '<div class="batt-spec-big">' +
        '<div class="batt-ring"><canvas id="spec-batt-ring" data-rgb="' + ringColor + '"></canvas><span>' + pct + '%</span></div>' +
        '<div><strong style="display:block;font-size:14px;font-weight:650">' + esc(battery.name ? ('Battery ' + battery.name) : 'Battery') + '</strong><small class="muted">' + esc(batterySpecStatus(battery.status) || 'Battery pack') + '</small></div>' +
        '</div>' +
        '<div class="spec-rows">' + specRows([
          ['Design capacity', num(battery.design_capacity) > 0 ? fmtInt(battery.design_capacity) + ' mWh' : ''],
          ['Full charge capacity', num(battery.full_capacity) > 0 ? fmtInt(battery.full_capacity) + ' mWh' : ''],
          ['Health', num(battery.health_percent) > 0 ? num(battery.health_percent).toFixed(1) + '%' : ''],
          ['Charge cycles', num(battery.cycle_count) > 0 ? fmtInt(battery.cycle_count) : '']
        ]) + '</div>';
      html += specCard(4, 'mint', 'battery', 'Battery', 'Health & capacity', battBody);
    }

    html += '</div>';
    return html;
  }

  function specsPaint() {
    var el = $('#specs-body');
    if (!el) return;
    var sp = state.specs;
    if (sp.data) el.innerHTML = specsContentHtml(sp.data);
    else if (sp.status === 'error') el.innerHTML = specsErrorHtml();
    else el.innerHTML = specsSkeletonHtml();
    // Battery ring is drawn after the markup exists.
    var ring = $('#spec-batt-ring', el);
    if (ring && sp.data) {
      var pct = clamp(num(sp.data.battery && sp.data.battery.percent), 0, 100);
      var rgb = (getComputedStyle(document.documentElement).getPropertyValue('--mint-rgb') || '').trim();
      if (pct <= 20) rgb = (getComputedStyle(document.documentElement).getPropertyValue('--rose-rgb') || '').trim();
      else if (pct <= 50) rgb = (getComputedStyle(document.documentElement).getPropertyValue('--amber-rgb') || '').trim();
      drawDonut(ring, pct / 100, rgb, {});
    }
  }

  function updateSideOs() {
    var os = state.specs.data && state.specs.data.os;
    if (!os) return;
    var short = String(os.caption || '').replace(/^Microsoft\s+/, '') || 'Windows';
    var side = $('#side-os'); if (side) side.textContent = short + (os.architecture ? ' · ' + os.architecture : '');
    var badge = $('#ov-os-badge');
    if (badge) badge.innerHTML = svg('monitor') + '<span>' + esc(short + (os.version ? ' · ' + os.version : '')) + '</span>';
  }

  function fetchSpecs() {
    if (state.specs.loading) return;
    state.specs.loading = true;
    api('/api/specs', { timeoutMs: 8000 }).then(function (res) {
      state.specs.loading = false;
      res = res || {};
      if (res.status === 'ready' && res.data) {
        state.specs.status = 'ready'; state.specs.data = res.data; state.specs.error = null;
        if (state.specs.timer) { clearTimeout(state.specs.timer); state.specs.timer = null; }
        updateSideOs(); specsPaint();
      } else if (res.status === 'error') {
        state.specs.status = 'error'; state.specs.error = res.error || 'Hardware inventory failed.';
        specsPaint();
      } else {
        state.specs.status = 'loading';
        specsPaint();
        if (state.specs.timer) clearTimeout(state.specs.timer);
        state.specs.timer = setTimeout(function () { state.specs.timer = null; fetchSpecs(); }, 900);
      }
    }, function (err) {
      state.specs.loading = false;
      if (!state.specs.data) { state.specs.status = 'error'; state.specs.error = err.message; }
      specsPaint();
    });
  }

  function specsRefresh() {
    state.specs.status = 'loading'; state.specs.error = null;
    specsPaint();
    api('/api/specs/refresh', { method: 'POST', body: {}, timeoutMs: 8000 }).then(function () {
      if (state.specs.timer) { clearTimeout(state.specs.timer); state.specs.timer = null; }
      // Show a short loading beat, then poll until the inventory is ready.
      setTimeout(fetchSpecs, 350);
    }, function (err) {
      state.specs.status = state.specs.data ? 'ready' : 'error';
      state.specs.error = err.message;
      specsPaint();
      toast(err.message, { type: 'error' });
    });
  }

  function specsReportText(d) {
    var L = [];
    var os = d.os || {}, comp = d.computer || {}, board = d.board || {}, bios = d.bios || {};
    L.push('LUMEN PC SPECS REPORT');
    L.push('Computer: ' + (comp.name || '') + (comp.manufacturer ? ' — ' + [comp.manufacturer, comp.model].filter(Boolean).join(' ') : ''));
    if (d.generated_at) L.push('Snapshot: ' + fmtDateTime(d.generated_at));
    L.push('');
    L.push('[Operating system]');
    [['Edition', os.caption], ['Version', os.version], ['Build', os.build], ['Architecture', os.architecture], ['Installed', os.install_date], ['System drive', os.system_drive], ['Windows folder', os.windows_dir]].forEach(function (r) { if (r[1]) L.push(r[0] + ': ' + r[1]); });
    L.push('');
    arr(d.cpus).forEach(function (c) {
      L.push('[Processor]');
      [['Name', c.name], ['Manufacturer', c.manufacturer], ['Cores', c.cores], ['Threads', c.threads], ['Max clock', num(c.max_clock_mhz) > 0 ? (num(c.max_clock_mhz) / 1000).toFixed(2) + ' GHz' : ''], ['L2 cache', num(c.l2_kb) > 0 ? c.l2_kb + ' KB' : ''], ['L3 cache', num(c.l3_kb) > 0 ? c.l3_kb + ' KB' : ''], ['Socket', c.socket]].forEach(function (r) { if (r[1]) L.push(r[0] + ': ' + r[1]); });
      L.push('');
    });
    L.push('[Memory]');
    L.push('Total: ' + fmtBytes(num(comp.total_memory) || arr(d.memory_modules).reduce(function (a, m) { return a + num(m.capacity); }, 0)));
    arr(d.memory_modules).forEach(function (m) { L.push('- ' + [fmtBytes(m.capacity) + (memType(m.smbios_type) ? ' ' + memType(m.smbios_type) : ''), m.manufacturer, m.locator, m.part_number, num(m.speed) > 0 ? m.speed + ' MT/s' : ''].filter(Boolean).join(' · ')); });
    L.push('');
    L.push('[Graphics]');
    arr(d.gpus).forEach(function (g) { L.push('- ' + [g.name, num(g.vram_bytes) > 0 ? fmtBytes(g.vram_bytes) : '', g.driver && ('Driver ' + g.driver), num(g.width) > 0 ? g.width + 'x' + g.height + (num(g.refresh) > 0 ? '@' + g.refresh + 'Hz' : '') : ''].filter(Boolean).join(' · ')); });
    L.push('');
    L.push('[Storage]');
    arr(d.physical_disks).filter(function (x) { return num(x.size) > 0; }).forEach(function (dk) { L.push('- ' + [dk.model, fmtBytes(dk.size), dk.interface_type, dk.media_type, dk.firmware && ('Firmware ' + dk.firmware), dk.status].filter(Boolean).join(' · ')); });
    arr(d.volumes).filter(function (v) { return num(v.total) > 0 && num(v.drive_type) === 3; }).forEach(function (v) { L.push('- ' + [v.letter, v.label, v.fs, fmtBytes(num(v.total) - num(v.free)) + ' used of ' + fmtBytes(v.total)].filter(Boolean).join(' · ')); });
    L.push('');
    L.push('[Motherboard & BIOS]');
    [['Board', [board.manufacturer, board.product, board.version].filter(Boolean).join(' ')], ['BIOS vendor', bios.manufacturer], ['BIOS version', bios.version], ['BIOS date', bios.date]].forEach(function (r) { if (r[1]) L.push(r[0] + ': ' + r[1]); });
    L.push('');
    L.push('[Network]');
    arr(d.network).forEach(function (n) { L.push('- ' + [n.name, n.description, n.connected ? 'Connected' : (n.enabled === false ? 'Disabled' : 'Disconnected'), netSpeed(n.speed_bps), n.mac].filter(Boolean).join(' · ')); });
    L.push('');
    L.push('[Display & audio]');
    arr(d.monitors).forEach(function (m) { L.push('- Display: ' + [m.name, m.manufacturer, num(m.width) > 0 ? m.width + 'x' + m.height : ''].filter(Boolean).join(' · ')); });
    arr(d.audio).forEach(function (a) { L.push('- Audio: ' + [a.name, a.manufacturer, a.status].filter(Boolean).join(' · ')); });
    if (d.battery) {
      var b = d.battery;
      L.push('');
      L.push('[Battery]');
      [['Name', b.name], ['Charge', num(b.percent) + '%'], ['Status', batterySpecStatus(b.status)], ['Design capacity', num(b.design_capacity) > 0 ? b.design_capacity + ' mWh' : ''], ['Full charge capacity', num(b.full_capacity) > 0 ? b.full_capacity + ' mWh' : ''], ['Health', num(b.health_percent) > 0 ? num(b.health_percent).toFixed(1) + '%' : ''], ['Cycle count', num(b.cycle_count) > 0 ? b.cycle_count : '']].forEach(function (r) { if (r[1] !== '' && r[1] !== undefined && r[1] !== null) L.push(r[0] + ': ' + r[1]); });
    }
    L.push('');
    L.push('Generated locally by Lumen — nothing in this report left this PC.');
    return L.join('\r\n');
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0';
      document.body.appendChild(ta); ta.focus(); ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }
  function downloadFile(filename, text, mime) {
    try {
      var blob = new Blob([text], { type: mime || 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = filename; a.style.display = 'none';
      document.body.appendChild(a); a.click();
      setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); URL.revokeObjectURL(url); }, 600);
      return true;
    } catch (e) { return false; }
  }

  function renderSpecs(view) {
    view.innerHTML =
      '<div class="page-head">' +
        '<div><span class="eyebrow">' + svg('cpu') + 'Hardware inventory</span>' +
        '<h1 class="page-title">PC specs</h1>' +
        '<p class="page-sub">Everything inside this computer — processor, memory, graphics, storage, network and battery — read straight from Windows.</p></div>' +
        '<div class="head-actions"><span class="badge mint">' + svg('shield') + 'Read-only · stays on this PC</span></div>' +
      '</div>' +
      '<div id="specs-body"></div>';

    var bodyEl = $('#specs-body', view);
    bodyEl.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-action]') : null;
      if (!b) return;
      var a = b.getAttribute('data-action');
      if (a === 'specs-refresh') specsRefresh();
      else if (a === 'specs-copy') {
        if (!state.specs.data) return;
        copyText(specsReportText(state.specs.data)).then(function (ok) {
          if (ok) toast('Specs report copied to the clipboard.', { type: 'success' });
          else toast('Couldn’t access the clipboard. Try Download JSON instead.', { type: 'error' });
        });
      } else if (a === 'specs-download') {
        if (!state.specs.data) return;
        if (downloadFile('lumen-pc-specs.json', JSON.stringify(state.specs.data, null, 2), 'application/json')) toast('Saved lumen-pc-specs.json to your Downloads folder.', { type: 'success' });
        else toast('The download could not be started.', { type: 'error' });
      }
    });

    specsPaint();
    if (state.specs.status === 'idle' || (state.specs.status === 'loading' && !state.specs.timer && !state.specs.loading)) fetchSpecs();
    else if (state.specs.status === 'loading' && !state.specs.timer) fetchSpecs();

    return { paint: specsPaint };
  }


  /* ------------------------------------------------------------------ */
  /* Boot                                                                 */
  /* ------------------------------------------------------------------ */

  function showFatal(message) {
    var view = $('#view');
    if (!view) return;
    view.innerHTML = '<section class="panel"><div class="empty-state">' +
      '<span class="es-ic" style="color:rgb(var(--rose-rgb));background:rgba(var(--rose-rgb),.12)">' + svg('alert') + '</span>' +
      '<h3>Lumen couldn’t open its local session</h3>' +
      '<p>' + esc(message || 'The local service did not answer.') + '</p>' +
      '<p style="margin-top:8px">Close this tab, make sure <b>Lumen.exe</b> is running, then open the address it shows in your browser.</p>' +
      '<div style="margin-top:16px"><button class="btn primary" type="button" id="fatal-retry">' + svg('refresh') + 'Try again</button></div>' +
      '</div></section>';
    var btn = $('#fatal-retry');
    if (btn) btn.addEventListener('click', function () { location.reload(); });
  }

  function init() {
    applyTheme(storedTheme() || 'dark', false);
    bindShell();
    startClock();
    readColors();
    window.addEventListener('hashchange', renderRoute);
    api('/api/bootstrap', { timeoutMs: 9000 }).then(function (boot) {
      state.boot = boot || {};
      var sideDevice = $('#side-device');
      if (sideDevice) sideDevice.textContent = state.boot.hostname || 'This PC';
      var sideOs = $('#side-os');
      if (sideOs) sideOs.textContent = 'Windows · Lumen ' + (state.boot.version || '');
      state.ready = true;
      renderRoute();
      startMetrics();
      // Preload the hardware inventory so the OS badge and specs page are instant.
      fetchSpecs();
    }, function (err) {
      showFatal(err && err.message);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})();
