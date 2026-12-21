/*
 * Intelligent UI playground - sandbox runtime source
 *
 * runtimeMain is serialized with Function.prototype.toString() and embedded
 * inside a sandboxed iframe (sandbox="allow-scripts", opaque origin, CSP with
 * default-src 'none'). It executes compiled model programs, owns the local
 * hook state, and emits a serializable UI tree to the host renderer.
 */
(function () {
  'use strict';

  window.__IUI_RUNTIME_SOURCE__ = '(' + function runtimeMain() {
    var stateStore = [];
    var handlers = Object.create(null);
    var resolved = Object.create(null);
    var requested = Object.create(null);
    var currentProgram = null;
    var counter = 0;
    var hookIndex = 0;
    var running = false;
    var pendingRun = false;
    var rerunScheduled = false;

    function post(msg) {
      parent.postMessage(msg, '*');
    }

    // Block the global network/storage primitives that model code might try.
    // CSP connect-src 'none' is the hard boundary; these shadows give friendly
    // errors inside the prototype and keep the demo deterministic.
    function deny(name) {
      return function () {
        throw new Error(name + ' 在沙箱中被禁止');
      };
    }
    try {
      Object.defineProperty(window, 'fetch', { value: deny('fetch'), writable: false, configurable: false });
    } catch (e) {}
    try {
      Object.defineProperty(window, 'XMLHttpRequest', { value: function () { throw new Error('XMLHttpRequest 在沙箱中被禁止'); }, writable: false, configurable: false });
    } catch (e) {}
    try {
      Object.defineProperty(window, 'WebSocket', { value: function () { throw new Error('WebSocket 在沙箱中被禁止'); }, writable: false, configurable: false });
    } catch (e) {}

    function h(tag, props) {
      var children = Array.prototype.slice.call(arguments, 2);
      var vid = 'n' + (counter++);
      var p = {};
      var hs = null;
      if (props) {
        for (var k in props) {
          if (!Object.prototype.hasOwnProperty.call(props, k)) continue;
          var v = props[k];
          if (typeof v === 'function') {
            if (!hs) hs = {};
            hs[k] = v;
          } else if (v !== undefined && typeof v !== 'symbol') {
            p[k] = v;
          }
        }
      }
      if (hs) handlers[vid] = hs;

      var flat = [];
      (function push(list) {
        for (var i = 0; i < list.length; i++) {
          var c = list[i];
          if (c === null || c === undefined || c === false || c === true) continue;
          if (Array.isArray(c)) push(c);
          else if (typeof c === 'object') flat.push(c);
          else flat.push(String(c));
        }
      })(children);

      // Limited host API: Image asks the host for an async search when its tag
      // first appears. The result is injected on the next run of the program.
      if (tag === 'Image' && p.query && !p.url) {
        var key = 'image:' + String(p.query);
        if (resolved[key]) {
          p.url = resolved[key].url;
          if (resolved[key].alt) p.alt = resolved[key].alt;
        } else if (!requested[key]) {
          requested[key] = true;
          post({ type: 'invoke', method: 'image.search', params: { query: String(p.query) } });
        }
      }

      return { t: tag, p: p, c: flat, v: vid };
    }

    function useState(initial) {
      var idx = hookIndex++;
      if (!(idx in stateStore)) {
        stateStore[idx] = typeof initial === 'function' ? initial() : initial;
      }
      var idxRef = idx;
      function set(next) {
        var prev = stateStore[idxRef];
        var value = typeof next === 'function' ? next(prev) : next;
        if (Object.is(prev, value)) return;
        stateStore[idxRef] = value;
        scheduleRerun();
      }
      return [stateStore[idx], set];
    }

    function __join() {
      var out = '';
      for (var i = 0; i < arguments.length; i++) {
        var x = arguments[i];
        out += (x === null || x === undefined) ? '' : String(x);
      }
      return out;
    }

    function scheduleRerun() {
      if (rerunScheduled) return;
      rerunScheduled = true;
      queueMicrotask(function () {
        rerunScheduled = false;
        if (currentProgram) run(currentProgram);
      });
    }

    var blockedFetch = deny('fetch');
    var BlockedXHR = function () { throw new Error('XMLHttpRequest 在沙箱中被禁止'); };
    var BlockedWS = function () { throw new Error('WebSocket 在沙箱中被禁止'); };
    var blockedStorage = {
      getItem: deny('localStorage'),
      setItem: deny('localStorage'),
      removeItem: deny('localStorage'),
      clear: deny('localStorage')
    };

    var ARG_NAMES = ['h', 'useState', '__join', 'fetch', 'XMLHttpRequest', 'WebSocket', 'localStorage'];

    function run(code) {
      currentProgram = code;
      if (running) {
        pendingRun = true;
        return;
      }
      doRun();
    }

    function doRun() {
      running = true;
      pendingRun = false;
      try {
        counter = 0;
        hookIndex = 0;
        for (var k in handlers) delete handlers[k];

        var factory;
        try {
          factory = new Function(
            ARG_NAMES.join(','),
            '"use strict"; return (' + currentProgram + ');'
          );
        } catch (e) {
          post({ type: 'runtime-error', phase: 'eval', message: String((e && e.message) || e) });
          return;
        }

        var tree;
        try {
          tree = factory(h, useState, __join, blockedFetch, BlockedXHR, BlockedWS, blockedStorage);
        } catch (e) {
          post({ type: 'runtime-error', phase: 'run', message: String((e && e.message) || e) });
          return;
        }
        post({ type: 'tree', tree: tree });
      } finally {
        running = false;
        if (pendingRun) {
          pendingRun = false;
          doRun();
        }
      }
    }

    function reset() {
      stateStore = [];
      for (var k in handlers) delete handlers[k];
      for (var r in resolved) delete resolved[r];
      for (var q in requested) delete requested[q];
      currentProgram = null;
      counter = 0;
      hookIndex = 0;
    }

    window.addEventListener('message', function (e) {
      var msg = e.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'reset') {
        reset();
        return;
      }

      if (msg.type === 'program') {
        run(msg.code);
        return;
      }

      if (msg.type === 'event') {
        var hs = handlers[msg.vid];
        if (!hs) return;
        var fn = hs[msg.event];
        if (typeof fn !== 'function') return;
        try {
          fn.apply(null, msg.args || []);
        } catch (err) {
          post({ type: 'runtime-error', phase: 'event', message: String((err && err.message) || err) });
        }
        return;
      }

      if (msg.type === 'resolved') {
        var res = msg.result || {};
        if (msg.key && res.url) resolved[msg.key] = res;
        if (currentProgram) run(currentProgram);
        return;
      }
    });

    post({ type: 'ready' });
  }.toString() + ')();';
})();
