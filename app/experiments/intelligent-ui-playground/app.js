/*
 * Intelligent UI playground - host app
 *
 * Owns the simulated model stream, runs the compiler on every new chunk,
 * forwards compiled programs to the sandboxed runtime iframe, and renders the
 * UI trees it receives back. Also fakes the limited host API (image search).
 */
(function () {
  'use strict';

  var Scenarios = window.IUIScenarios || [];
  var compile = window.IUICompiler.compile;
  var runtimeSource = window.__IUI_RUNTIME_SOURCE__;

  function $(id) { return document.getElementById(id); }

  var els = {
    tabs: $('scenarioTabs'),
    sourceView: $('sourceView'),
    sourceEditor: $('sourceEditor'),
    tabStream: $('tabStream'),
    tabEdit: $('tabEdit'),
    streamControls: $('streamControls'),
    editControls: $('editControls'),
    speedSelect: $('speedSelect'),
    pauseBtn: $('pauseBtn'),
    replayBtn: $('replayBtn'),
    runCustomBtn: $('runCustomBtn'),
    progressBar: $('progressBar'),
    sourceHint: $('sourceHint'),
    renderRoot: $('renderRoot'),
    errorBar: $('errorBar'),
    statusPill: $('statusPill'),
    statusText: $('statusText'),
    answerScroll: $('answerScroll'),
    sourceBody: $('sourceBody'),
    answerSub: $('answerSub'),
    metaState: $('metaState'),
    sandboxDot: $('sandboxDot'),
    mStream: $('mStream'),
    mCompile: $('mCompile'),
    mRuntime: $('mRuntime'),
    mRender: $('mRender'),
    stepStream: $('stepStream'),
    stepCompile: $('stepCompile'),
    stepRuntime: $('stepRuntime'),
    stepRender: $('stepRender')
  };

  var SPEEDS = {
    slow: { interval: 76, mul: 0.72 },
    normal: { interval: 40, mul: 1 },
    fast: { interval: 15, mul: 1.85 }
  };

  var iframe = null;
  var sandboxReady = false;
  var pendingProgram = null;
  var started = false;

  var renderer = window.IUIRenderer.create(els.renderRoot, {
    onEvent: function (vid, eventName, args) {
      if (!iframe || !iframe.contentWindow) return;
      iframe.contentWindow.postMessage({ type: 'event', vid: vid, event: eventName, args: args }, '*');
    }
  });

  var raw = '';
  var fullSource = '';
  var streamPos = 0;
  var streaming = false;
  var paused = false;
  var timer = null;
  var speed = 'normal';
  var lastProgram = '';
  var activeScenarioId = null;
  var mode = 'stream';
  var stickToBottom = true;
  var startedAt = 0;
  var firstUiAt = null;
  var errorCount = 0;
  var hasError = false;
  var flashTimers = {};

  var imageCache = new Map();

  // ------------------------------------------------------------------ sandbox

  function createSandbox() {
    iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('tabindex', '-1');
    iframe.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;border:0;';
    var csp = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'";
    iframe.srcdoc = '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
      csp + '"></head><body><script>' + runtimeSource + '<\/script></body></html>';
    document.body.appendChild(iframe);
  }

  function sendProgram(code) {
    lastProgram = code;
    if (!sandboxReady) {
      pendingProgram = code;
      return;
    }
    iframe.contentWindow.postMessage({ type: 'program', code: code }, '*');
    flash(els.stepRuntime);
  }

  function resetSandbox() {
    pendingProgram = null;
    lastProgram = '';
    if (sandboxReady && iframe && iframe.contentWindow) {
      iframe.contentWindow.postMessage({ type: 'reset' }, '*');
    }
  }

  window.addEventListener('message', function (e) {
    if (!iframe || e.source !== iframe.contentWindow) return;
    var msg = e.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ready') {
      sandboxReady = true;
      els.sandboxDot.classList.add('is-ready');
      if (pendingProgram) {
        var code = pendingProgram;
        pendingProgram = null;
        sendProgram(code);
      }
      if (!started) {
        started = true;
        startScenario(Scenarios.length ? Scenarios[0].id : null);
      }
      return;
    }
    if (msg.type === 'tree') {
      handleTree(msg.tree);
      return;
    }
    if (msg.type === 'runtime-error') {
      handleRuntimeError(msg);
      return;
    }
    if (msg.type === 'invoke') {
      handleInvoke(msg);
    }
  });

  // -------------------------------------------------------------- host API

  function hashString(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function escapeXml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c];
    });
  }

  function makeImageResult(query) {
    var q = String(query || 'image');
    var seed = hashString(q);
    var h = seed;
    var rand = function () {
      h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
      return h / 4294967296;
    };
    var palettes = [
      [208, 44, 64],
      [154, 34, 52],
      [24, 48, 64],
      [190, 40, 56],
      [268, 30, 58],
      [344, 36, 62]
    ];
    var base = palettes[seed % palettes.length];
    var skyTop = 'hsl(' + base[0] + ', ' + base[1] + '%, ' + base[2] + '%)';
    var skyBottom = 'hsl(' + ((base[0] + 28) % 360) + ', ' + base[1] + '%, ' + Math.max(28, base[2] - 26) + '%)';
    var sunX = 390 + Math.floor(rand() * 150);
    var sunY = 78 + Math.floor(rand() * 44);
    var buildings = '';
    var x = 0;
    while (x < 640) {
      var w = 26 + Math.floor(rand() * 46);
      var bh = 38 + Math.floor(rand() * 96);
      var shade = 18 + Math.floor(rand() * 12);
      buildings += '<rect x="' + x + '" y="' + (300 - bh) + '" width="' + (w - 4) + '" height="' + (bh + 60) + '" rx="2" fill="rgb(' + shade + ',' + (shade + 8) + ',' + (shade + 10) + ')"/>';
      x += w;
    }
    var labelW = Math.min(540, 92 + q.length * 11);
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">' +
      '<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + skyTop + '"/><stop offset="1" stop-color="' + skyBottom + '"/></linearGradient></defs>' +
      '<rect width="640" height="360" fill="url(#sky)"/>' +
      '<circle cx="' + sunX + '" cy="' + sunY + '" r="82" fill="rgba(255,239,214,.14)"/>' +
      '<circle cx="' + sunX + '" cy="' + sunY + '" r="42" fill="rgba(255,239,214,.74)"/>' +
      '<ellipse cx="200" cy="318" rx="360" ry="86" fill="rgba(20,28,26,.28)"/>' +
      '<g>' + buildings + '</g>' +
      '<rect x="24" y="292" width="' + labelW + '" height="42" rx="11" fill="rgba(17,20,18,.64)"/>' +
      '<text x="44" y="319" font-family="Segoe UI, Microsoft YaHei UI, sans-serif" font-size="17" font-weight="600" fill="#f7f3ec">' + escapeXml(q) + '</text>' +
      '</svg>';
    return {
      url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg),
      alt: q
    };
  }

  function handleInvoke(msg) {
    if (msg.method !== 'image.search') return;
    var query = String((msg.params && msg.params.query) || '');
    var key = 'image:' + query;
    var deliver = function (result) {
      if (iframe && iframe.contentWindow) {
        iframe.contentWindow.postMessage({ type: 'resolved', key: key, result: result }, '*');
      }
    };
    if (imageCache.has(query)) {
      setTimeout(function () { deliver(imageCache.get(query)); }, 320);
      return;
    }
    setTimeout(function () {
      var result = makeImageResult(query);
      imageCache.set(query, result);
      deliver(result);
    }, 820);
  }

  // ------------------------------------------------------------------ state

  function renderStatus() {
    var cls = 'status-pill';
    var text = '等待开始';
    if (hasError) {
      cls += ' is-error';
      text = '运行时错误';
    } else if (paused && streaming) {
      cls += ' is-paused';
      text = '已暂停';
    } else if (streaming) {
      cls += ' is-streaming';
      text = '流式生成中';
    } else if (fullSource) {
      cls += ' is-done';
      text = '已完成 · 可交互';
    } else {
      cls += ' is-idle';
    }
    els.statusPill.className = cls;
    els.statusText.textContent = text;
    els.metaState.textContent = streaming ? '生成中' : (fullSource ? '可交互' : 'live');
  }

  function flash(el) {
    if (!el) return;
    var id = el.id;
    el.classList.add('is-live');
    clearTimeout(flashTimers[id]);
    flashTimers[id] = setTimeout(function () {
      el.classList.remove('is-live');
    }, 180);
  }

  function hideErrorBar() {
    if (!els.errorBar.hidden) els.errorBar.hidden = true;
    if (hasError) {
      hasError = false;
      renderStatus();
    }
  }

  function handleRuntimeError(msg) {
    errorCount++;
    hasError = true;
    els.errorBar.hidden = false;
    els.errorBar.textContent = '沙箱运行时错误：' + (msg.message || '未知错误') + '。已保留上一帧可用界面。';
    els.mRuntime.textContent = errorCount + ' 错误 · iframe';
    renderStatus();
  }

  function handleTree(tree) {
    var wasStick = stickToBottom;
    try {
      renderer.update(tree);
    } catch (err) {
      handleRuntimeError({ message: '渲染失败：' + ((err && err.message) || err) });
      return;
    }
    hideErrorBar();
    if (firstUiAt === null) {
      firstUiAt = performance.now();
      els.mRender.textContent = '首屏 ' + Math.round(firstUiAt - startedAt) + ' ms';
    }
    els.mRuntime.textContent = errorCount + ' 错误 · iframe';
    flash(els.stepRender);
    if (wasStick) {
      els.answerScroll.scrollTop = els.answerScroll.scrollHeight;
    }
  }

  // ------------------------------------------------------------- source view

  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function highlightAttrs(s) {
    return escHtml(s).replace(/([A-Za-z_][\w-]*)=(?:&quot;[^&]*?&quot;|&#39;[^&]*?&#39;)/g, function (m, name) {
      return '<span class="tok-attr">' + name + '</span>' + m.slice(name.length);
    });
  }

  function highlightSource(src) {
    var out = '';
    var i = 0;
    var n = src.length;
    while (i < n) {
      if (src[i] === '{' && src[i + 1] === '{') {
        var end = src.indexOf('}}', i + 2);
        var closed = end !== -1;
        if (!closed) end = n;
        var code = src.slice(i, closed ? end + 2 : n);
        out += '<span class="tok-js">' + escHtml(code) + '</span>';
        i = closed ? end + 2 : n;
        continue;
      }
      if (src[i] === '<' && (src[i + 1] === '/' || /[A-Z]/.test(src[i + 1] || ''))) {
        var j = i + 1;
        var quote = null;
        var brace = 0;
        while (j < n) {
          var ch = src[j];
          if (quote) {
            if (ch === '\\') { j += 2; continue; }
            if (ch === quote) quote = null;
            j++;
            continue;
          }
          if (ch === '"' || ch === "'" || ch === '`') { quote = ch; j++; continue; }
          if (ch === '{') { brace++; j++; continue; }
          if (ch === '}') { if (brace > 0) brace--; j++; continue; }
          if (ch === '>' && brace === 0) { j++; break; }
          j++;
        }
        var tagText = src.slice(i, j);
        var tm = /^<\/?[A-Za-z0-9]+/.exec(tagText);
        if (tm) {
          out += '<span class="tok-tag">' + escHtml(tm[0]) + '</span>' + highlightAttrs(tagText.slice(tm[0].length));
        } else {
          out += '<span class="tok-tag">' + escHtml(tagText) + '</span>';
        }
        i = j;
        continue;
      }
      if (src[i] === '$' && src[i + 1] === '{') {
        var k = i + 2;
        var depth = 1;
        var q = null;
        while (k < n && depth > 0) {
          var c = src[k];
          if (q) {
            if (c === '\\') { k += 2; continue; }
            if (c === q) q = null;
            k++;
            continue;
          }
          if (c === '"' || c === "'" || c === '`') { q = c; k++; continue; }
          if (c === '{') depth++;
          else if (c === '}') depth--;
          k++;
        }
        out += '<span class="tok-interp">' + escHtml(src.slice(i, k)) + '</span>';
        i = k;
        continue;
      }
      if (src[i] === '#' && (i === 0 || src[i - 1] === '\n')) {
        var he = src.indexOf('\n', i);
        if (he === -1) he = n;
        out += '<span class="tok-heading">' + escHtml(src.slice(i, he)) + '</span>';
        i = he;
        continue;
      }
      if (src[i] === '*' && src[i + 1] === '*') {
        var be = src.indexOf('**', i + 2);
        if (be !== -1) {
          out += '<span class="tok-bold">' + escHtml(src.slice(i, be + 2)) + '</span>';
          i = be + 2;
          continue;
        }
      }
      if (src[i] === '`') {
        var ce = src.indexOf('`', i + 1);
        if (ce !== -1) {
          out += '<span class="tok-code">' + escHtml(src.slice(i, ce + 1)) + '</span>';
          i = ce + 1;
          continue;
        }
      }
      out += escHtml(src[i]);
      i++;
    }
    return out;
  }

  function updateSourceView() {
    var caret = (streaming && !paused) ? '<span class="caret" aria-hidden="true"></span>' : '';
    els.sourceView.innerHTML = highlightSource(raw) + caret;
    if (streaming) els.sourceBody.scrollTop = els.sourceBody.scrollHeight;
  }

  // --------------------------------------------------------------- streaming

  function chunkBaseLength(pos) {
    return 4 + ((pos * 7 + 3) % 9);
  }

  function processRaw() {
    updateSourceView();
    els.mStream.textContent = raw.length + ' 字符';

    var t0 = performance.now();
    var result;
    try {
      result = compile(raw);
    } catch (err) {
      els.errorBar.hidden = false;
      els.errorBar.textContent = '编译错误：' + ((err && err.message) || err);
      return;
    }
    var compileMs = performance.now() - t0;
    var b = result.blocks || {};
    var blocks = (b.markdown || 0) + (b.jsx || 0) + (b.js || 0);
    els.mCompile.textContent = blocks + ' 块 · ' + compileMs.toFixed(1) + ' ms';
    flash(els.stepCompile);

    if (result.code && result.code !== lastProgram) {
      sendProgram(result.code);
    }
  }

  function startStream(source) {
    clearTimeout(timer);
    timer = null;
    fullSource = source;
    raw = '';
    streamPos = 0;
    streaming = true;
    paused = false;
    hasError = false;
    errorCount = 0;
    firstUiAt = null;
    startedAt = performance.now();

    hideErrorBar();
    resetSandbox();
    renderer.clear();

    els.mStream.textContent = '0 字符';
    els.mCompile.textContent = '0 块';
    els.mRuntime.textContent = '0 错误 · iframe';
    els.mRender.textContent = '首屏 --';
    els.progressBar.style.width = '0%';
    els.pauseBtn.textContent = '暂停';
    els.pauseBtn.disabled = false;
    els.answerScroll.scrollTop = 0;
    stickToBottom = true;
    els.stepStream.classList.add('is-live');

    renderStatus();
    updateSourceView();
    tick();
  }

  function tick() {
    if (!streaming || paused) return;
    if (streamPos >= fullSource.length) {
      finishStream();
      return;
    }
    var sp = SPEEDS[speed] || SPEEDS.normal;
    var len = Math.max(2, Math.round(chunkBaseLength(streamPos) * sp.mul));
    raw += fullSource.slice(streamPos, streamPos + len);
    streamPos = Math.min(fullSource.length, streamPos + len);
    processRaw();
    els.progressBar.style.width = (fullSource.length ? (streamPos / fullSource.length * 100) : 100) + '%';

    if (streamPos >= fullSource.length) {
      finishStream();
      return;
    }
    timer = setTimeout(tick, sp.interval);
  }

  function finishStream() {
    clearTimeout(timer);
    timer = null;
    streaming = false;
    paused = false;
    els.pauseBtn.disabled = true;
    els.pauseBtn.textContent = '暂停';
    els.stepStream.classList.remove('is-live');
    updateSourceView();
    els.progressBar.style.width = '100%';
    renderStatus();
  }

  function togglePause() {
    if (!streaming) return;
    if (paused) {
      paused = false;
      els.pauseBtn.textContent = '暂停';
      renderStatus();
      updateSourceView();
      tick();
    } else {
      paused = true;
      clearTimeout(timer);
      timer = null;
      els.pauseBtn.textContent = '继续';
      renderStatus();
      updateSourceView();
    }
  }

  // --------------------------------------------------------------- scenarios

  function setMode(next) {
    mode = next;
    var isEdit = next === 'edit';
    els.tabStream.classList.toggle('is-active', !isEdit);
    els.tabEdit.classList.toggle('is-active', isEdit);
    els.tabStream.setAttribute('aria-selected', String(!isEdit));
    els.tabEdit.setAttribute('aria-selected', String(isEdit));
    els.streamControls.hidden = isEdit;
    els.editControls.hidden = !isEdit;
    els.sourceView.hidden = isEdit;
    els.sourceEditor.hidden = !isEdit;
    els.sourceHint.textContent = isEdit
      ? '原语：Stack Row Card Heading Text Badge Divider Button Slider Checkbox Progress Stat Image Svg Html · Ctrl+Enter 运行'
      : '格式：Markdown + {{ JS }} + JSX 原语 + \${插值}';
    if (isEdit) els.sourceEditor.focus();
  }

  function markActiveTab() {
    var btns = els.tabs.querySelectorAll('.scenario-tab');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('is-active', btns[i].dataset.id === activeScenarioId);
    }
  }

  function startScenario(id) {
    var sc = null;
    for (var i = 0; i < Scenarios.length; i++) {
      if (Scenarios[i].id === id) { sc = Scenarios[i]; break; }
    }
    if (!sc) return;
    activeScenarioId = id;
    els.answerSub.textContent = sc.label;
    els.sourceEditor.value = sc.source;
    markActiveTab();
    setMode('stream');
    startStream(sc.source);
  }

  function runCustom() {
    var src = els.sourceEditor.value;
    if (!src.trim()) return;
    activeScenarioId = null;
    markActiveTab();
    els.answerSub.textContent = '自定义源码';
    setMode('stream');
    startStream(src);
  }

  function buildTabs() {
    Scenarios.forEach(function (sc) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'scenario-tab';
      btn.dataset.id = sc.id;
      btn.textContent = sc.label;
      btn.addEventListener('click', function () { startScenario(sc.id); });
      els.tabs.appendChild(btn);
    });
  }

  // ------------------------------------------------------------------ events

  els.tabStream.addEventListener('click', function () { setMode('stream'); });
  els.tabEdit.addEventListener('click', function () {
    setMode('edit');
    els.sourceEditor.scrollTop = 0;
    els.sourceEditor.setSelectionRange(0, 0);
  });
  els.pauseBtn.addEventListener('click', togglePause);
  els.replayBtn.addEventListener('click', function () {
    if (mode !== 'stream') return;
    if (!fullSource) return;
    startStream(fullSource);
  });
  els.runCustomBtn.addEventListener('click', runCustom);
  els.sourceEditor.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      runCustom();
    }
  });
  els.speedSelect.addEventListener('change', function () {
    speed = els.speedSelect.value;
    if (streaming && !paused) {
      clearTimeout(timer);
      timer = setTimeout(tick, (SPEEDS[speed] || SPEEDS.normal).interval);
    }
  });
  els.answerScroll.addEventListener('scroll', function () {
    var el = els.answerScroll;
    stickToBottom = (el.scrollHeight - el.scrollTop - el.clientHeight) < 64;
  });

  // ------------------------------------------------------------------- boot

  buildTabs();
  setMode('stream');
  renderStatus();
  createSandbox();
})();
