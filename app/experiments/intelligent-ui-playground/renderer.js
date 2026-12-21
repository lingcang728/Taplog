/*
 * Intelligent UI playground - host renderer
 *
 * Receives a serializable UI tree from the sandboxed runtime and reconciles
 * it into DOM. Primitives live here: their defaults and visual polish are
 * what make even an unanticipated answer feel native.
 *
 * Events are delegated from the host, not attached by model code:
 *   click on Button  -> onClick
 *   input on Slider  -> onChange(number)
 *   change on Checkbox -> onChange(boolean)
 */
(function (global) {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Auto-close the common inline markers while streaming.
  function balanceInline(s) {
    var out = s;
    if (((out.match(/\*\*/g) || []).length % 2) === 1) out += '**';
    if (((out.match(/`/g) || []).length % 2) === 1) out += '`';
    return out;
  }

  function renderInline(raw) {
    var text = balanceInline(esc(raw === null || raw === undefined ? '' : raw));
    var codes = [];

    text = text.replace(/`([^`]+)`/g, function (m, code) {
      codes.push(code);
      return '\u0000' + (codes.length - 1) + '\u0000';
    });

    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, label, url) {
      var safe = /^https?:\/\//i.test(url) ? url : '#';
      return '<a href="' + safe + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    });

    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

    text = text.replace(/\u0000(\d+)\u0000/g, function (m, idx) {
      return '<code>' + codes[Number(idx)] + '</code>';
    });
    return text;
  }

  function isTableSep(line) {
    var t = line.trim();
    if (!t || t.indexOf('-') === -1) return false;
    return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(t);
  }

  function splitTableRow(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) {
      return c.trim();
    });
  }

  function markdownToHtml(src) {
    var text = String(src || '').replace(/\r\n/g, '\n');
    var fences = (text.match(/^\s*```/gm) || []).length;
    if (fences % 2 === 1) text += '\n```';

    var lines = text.split('\n');
    var out = [];
    var para = [];
    var i = 0;

    function flushPara() {
      if (!para.length) return;
      out.push('<p>' + renderInline(para.join('\n')).replace(/\n/g, '<br>') + '</p>');
      para = [];
    }

    while (i < lines.length) {
      var line = lines[i];
      var trimmed = line.trim();

      if (/^```/.test(trimmed)) {
        flushPara();
        var buf = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) {
          buf.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        out.push('<pre class="md-code"><code>' + esc(buf.join('\n')) + '</code></pre>');
        continue;
      }

      if (!trimmed) {
        flushPara();
        i++;
        continue;
      }

      var hm = /^(#{1,4})\s+(.*)$/.exec(trimmed);
      if (hm) {
        flushPara();
        var level = Math.min(4, hm[1].length + 1);
        out.push('<h' + level + ' class="md-h">' + renderInline(hm[2]) + '</h' + level + '>');
        i++;
        continue;
      }

      if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
        flushPara();
        out.push('<hr class="md-hr">');
        i++;
        continue;
      }

      if (/^>\s?/.test(trimmed)) {
        flushPara();
        var quote = [];
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
          quote.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        out.push('<blockquote>' + quote.map(renderInline).join('<br>') + '</blockquote>');
        continue;
      }

      if (trimmed.indexOf('|') !== -1 && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        flushPara();
        var headers = splitTableRow(trimmed);
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') !== -1) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        var thead = '<thead><tr>' + headers.map(function (h) {
          return '<th>' + renderInline(h) + '</th>';
        }).join('') + '</tr></thead>';
        var tbody = '<tbody>' + rows.map(function (r) {
          return '<tr>' + headers.map(function (_, ci) {
            return '<td>' + renderInline(r[ci] === undefined ? '' : r[ci]) + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody>';
        out.push('<div class="md-table-wrap"><table class="md-table">' + thead + tbody + '</table></div>');
        continue;
      }

      var ulm = /^[-*]\s+/.exec(trimmed);
      if (ulm) {
        flushPara();
        var items = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
          i++;
        }
        out.push('<ul>' + items.map(function (it) {
          return '<li>' + renderInline(it) + '</li>';
        }).join('') + '</ul>');
        continue;
      }

      if (/^\d+[.)]\s+/.test(trimmed)) {
        flushPara();
        var oitems = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          oitems.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
          i++;
        }
        out.push('<ol>' + oitems.map(function (it) {
          return '<li>' + renderInline(it) + '</li>';
        }).join('') + '</ol>');
        continue;
      }

      para.push(trimmed);
      i++;
    }
    flushPara();
    return out.join('');
  }

  function childrenPlain(v) {
    if (!v || !v.c) return '';
    var out = '';
    for (var i = 0; i < v.c.length; i++) {
      var c = v.c[i];
      if (typeof c === 'string') out += c;
      else if (typeof c === 'number') out += String(c);
    }
    return out;
  }

  function gapName(g) {
    return g === 'sm' || g === 'lg' ? g : 'md';
  }

  var SVG_ATTR_MAP = {
    strokeWidth: 'stroke-width',
    strokeDasharray: 'stroke-dasharray',
    strokeLinecap: 'stroke-linecap',
    strokeLinejoin: 'stroke-linejoin',
    fontSize: 'font-size',
    fontFamily: 'font-family',
    fontWeight: 'font-weight',
    textAnchor: 'text-anchor',
    fillOpacity: 'fill-opacity',
    strokeOpacity: 'stroke-opacity'
  };

  var CONTAINERS = { Stack: true, Row: true, Card: true };
  var PLAIN_TEXT = { Button: true, Badge: true };

  function createRenderer(root, options) {
    var onEvent = (options && options.onEvent) || function () {};
    var prevTree = null;
    var rootDom = null;

    function fire(el, eventName, args) {
      var vid = el && el.getAttribute && el.getAttribute('data-vid');
      if (vid) onEvent(vid, eventName, args);
    }

    root.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var btn = t.closest('.ui-button');
      if (btn && root.contains(btn)) fire(btn, 'onClick', []);
    });

    root.addEventListener('input', function (e) {
      var t = e.target;
      if (t && t.matches && t.matches('input[type="range"]')) {
        fire(t, 'onChange', [Number(t.value)]);
      }
    });

    root.addEventListener('change', function (e) {
      var t = e.target;
      if (t && t.matches && t.matches('input[type="checkbox"]')) {
        fire(t, 'onChange', [t.checked]);
      }
    });

    function div(cls) {
      var d = document.createElement('div');
      d.className = cls;
      return d;
    }

    function makeEl(v) {
      var el;
      switch (v.t) {
        case 'Stack':
          el = div('stack');
          break;
        case 'Row':
          el = div('row');
          break;
        case 'Card':
          el = document.createElement('section');
          el.className = 'card';
          break;
        case 'Heading':
          el = document.createElement('h2');
          el.className = 'ui-heading';
          break;
        case 'Text':
          el = document.createElement('p');
          el.className = 'ui-text';
          break;
        case 'Badge':
          el = document.createElement('span');
          el.className = 'ui-badge';
          break;
        case 'Divider':
          el = document.createElement('hr');
          el.className = 'ui-divider';
          break;
        case 'Button':
          el = document.createElement('button');
          el.type = 'button';
          el.className = 'ui-button';
          break;
        case 'Markdown':
          el = document.createElement('div');
          el.className = 'md';
          break;
        case 'Slider':
          el = div('ui-slider');
          el.innerHTML = '<div class="ui-slider-head"><span class="ui-slider-label"></span><output class="ui-slider-value"></output></div><input type="range">';
          el._label = el.querySelector('.ui-slider-label');
          el._out = el.querySelector('.ui-slider-value');
          el._input = el.querySelector('input');
          break;
        case 'Checkbox':
          el = document.createElement('label');
          el.className = 'ui-check';
          el.innerHTML = '<input type="checkbox"><span class="ui-check-label"></span>';
          el._input = el.querySelector('input');
          el._label = el.querySelector('.ui-check-label');
          break;
        case 'Progress':
          el = div('ui-progress');
          el.innerHTML = '<div class="ui-progress-fill"></div>';
          el._fill = el.querySelector('.ui-progress-fill');
          break;
        case 'Stat':
          el = div('ui-stat');
          el.innerHTML = '<div class="ui-stat-label"></div><div class="ui-stat-value"></div>';
          el._label = el.querySelector('.ui-stat-label');
          el._value = el.querySelector('.ui-stat-value');
          break;
        case 'Image':
          el = document.createElement('figure');
          el.className = 'ui-image';
          el.innerHTML = '<div class="ui-image-slot"></div><figcaption class="ui-image-cap"></figcaption>';
          el._slot = el.querySelector('.ui-image-slot');
          el._cap = el.querySelector('figcaption');
          el._imgKey = null;
          break;
        case 'Svg':
          el = document.createElementNS(SVG_NS, 'svg');
          el.setAttribute('class', 'ui-svg');
          el.setAttribute('role', 'img');
          break;
        case 'Line':
          el = document.createElementNS(SVG_NS, 'line');
          break;
        case 'Circle':
          el = document.createElementNS(SVG_NS, 'circle');
          break;
        case 'Rect':
          el = document.createElementNS(SVG_NS, 'rect');
          break;
        case 'Path':
          el = document.createElementNS(SVG_NS, 'path');
          break;
        case 'SvgText':
          el = document.createElementNS(SVG_NS, 'text');
          break;
        case 'Html': {
          el = div('ui-html');
          var fr = document.createElement('iframe');
          fr.setAttribute('sandbox', 'allow-scripts');
          fr.setAttribute('title', 'Escape hatch');
          el.appendChild(fr);
          el._frame = fr;
          el._srcdoc = null;
          break;
        }
        default:
          el = div('ui-unknown');
          el._unknown = true;
          break;
      }
      if (el.setAttribute) el.setAttribute('data-vid', v.v);
      return el;
    }

    function applyImage(el, p) {
      var query = p.query || 'image';
      var alt = p.alt || (p.url ? query : '');
      if (p.url) {
        var key = p.url + '|' + alt;
        if (el._imgKey !== key) {
          el._imgKey = key;
          var img = document.createElement('img');
          img.src = p.url;
          img.alt = alt;
          img.loading = 'lazy';
          el._slot.replaceChildren(img);
        }
      } else {
        var pendingKey = 'pending|' + query;
        if (el._imgKey !== pendingKey) {
          el._imgKey = pendingKey;
          var ph = document.createElement('div');
          ph.className = 'ui-image-ph';
          var span = document.createElement('span');
          span.textContent = '正在搜索 “' + query + '”…';
          ph.appendChild(span);
          el._slot.replaceChildren(ph);
        }
      }
      el._cap.textContent = p.caption || '';
    }

    function applySvgAttrs(el, p, oldP) {
      var k;
      for (k in oldP) {
        if (k === 'label' || k === 'children') continue;
        if (!(k in p)) el.removeAttribute(SVG_ATTR_MAP[k] || k);
      }
      for (k in p) {
        if (k === 'label') continue;
        var val = p[k];
        if (val === undefined || val === null || typeof val === 'function' || typeof val === 'object') continue;
        el.setAttribute(SVG_ATTR_MAP[k] || k, String(val));
      }
    }

    function applyEl(el, v, oldV) {
      var p = v.p || {};
      var op = (oldV && oldV.p) || {};
      if (el.setAttribute) el.setAttribute('data-vid', v.v);

      switch (v.t) {
        case 'Stack':
          el.className = 'stack gap-' + gapName(p.gap);
          break;
        case 'Row':
          el.className = 'row gap-' + gapName(p.gap);
          break;
        case 'Card':
          el.className = 'card tone-' + (p.tone || 'plain');
          break;
        case 'Heading': {
          var lvl = Number(p.level) || 2;
          el.className = 'ui-heading lvl-' + lvl;
          el.innerHTML = renderInline(childrenPlain(v));
          break;
        }
        case 'Text':
          el.className = 'ui-text size-' + (p.size || 'md') + (p.tone ? ' tone-' + p.tone : '');
          el.innerHTML = renderInline(childrenPlain(v));
          break;
        case 'Badge':
          el.className = 'ui-badge tone-' + (p.tone || 'neutral');
          el.textContent = childrenPlain(v);
          break;
        case 'Button':
          el.className = 'ui-button variant-' + (p.variant || 'secondary');
          el.disabled = !!p.disabled;
          el.textContent = childrenPlain(v);
          break;
        case 'Divider':
          break;
        case 'Markdown':
          if (!oldV || op.md !== p.md) el.innerHTML = markdownToHtml(p.md || '');
          break;
        case 'Slider': {
          el._label.textContent = p.label || '';
          var inp = el._input;
          inp.setAttribute('data-vid', v.v);
          inp.min = p.min !== undefined ? p.min : 0;
          inp.max = p.max !== undefined ? p.max : 100;
          inp.step = p.step !== undefined ? p.step : 1;
          inp.disabled = !!p.disabled;
          var val = p.value !== undefined ? p.value : inp.min;
          if (String(inp.value) !== String(val)) inp.value = val;
          var shown = p.display !== undefined ? p.display : String(val) + (p.suffix || '');
          el._out.textContent = shown;
          break;
        }
        case 'Checkbox': {
          var box = el._input;
          box.setAttribute('data-vid', v.v);
          box.checked = !!p.checked;
          box.disabled = !!p.disabled;
          el._label.textContent = childrenPlain(v);
          break;
        }
        case 'Progress': {
          var max = Number(p.max) || 100;
          var prog = Math.max(0, Math.min(max, Number(p.value) || 0));
          el._fill.style.width = (prog / max * 100) + '%';
          break;
        }
        case 'Stat':
          el._label.textContent = p.label || '';
          el._value.textContent = p.value === undefined || p.value === null ? '' : String(p.value);
          break;
        case 'Image':
          applyImage(el, p);
          break;
        case 'Svg':
          if (p.viewBox) el.setAttribute('viewBox', String(p.viewBox));
          else el.removeAttribute('viewBox');
          el.setAttribute('aria-label', p.label || 'diagram');
          break;
        case 'Line':
        case 'Circle':
        case 'Rect':
        case 'Path':
          applySvgAttrs(el, p, op);
          break;
        case 'SvgText':
          applySvgAttrs(el, p, op);
          el.textContent = childrenPlain(v);
          break;
        case 'Html':
          if (el._srcdoc !== p.html) {
            el._srcdoc = p.html || '';
            el._frame.srcdoc = p.html || '';
          }
          el._frame.style.height = (Number(p.height) || 180) + 'px';
          break;
        default:
          el.textContent = '不支持的组件 <' + v.t + '>';
          break;
      }
    }

    function createDomNode(v) {
      if (typeof v === 'string') return document.createTextNode(v);
      if (!v || typeof v !== 'object') return document.createTextNode(String(v));
      var el = makeEl(v);
      applyEl(el, v, null);
      if (CONTAINERS[v.t] || v.t === 'Svg') {
        var c = v.c || [];
        for (var i = 0; i < c.length; i++) el.appendChild(createDomNode(c[i]));
      }
      return el;
    }

    function patchNode(dom, oldV, newV) {
      if (!dom || dom.nodeType !== 1 || !oldV || oldV.t !== newV.t) return createDomNode(newV);
      applyEl(dom, newV, oldV);
      if (CONTAINERS[newV.t] || newV.t === 'Svg') {
        patchChildren(dom, oldV.c || [], newV.c || []);
      }
      return dom;
    }

    function patchChildren(parent, oldC, newC) {
      var len = Math.max(oldC.length, newC.length);
      for (var i = 0; i < len; i++) {
        var ov = oldC[i];
        var nv = newC[i];
        var dom = parent.childNodes[i] || null;

        if (nv === undefined) {
          if (dom) parent.removeChild(dom);
          continue;
        }
        if (ov === undefined) {
          parent.appendChild(createDomNode(nv));
          continue;
        }

        var oldIsStr = typeof ov === 'string';
        var newIsStr = typeof nv === 'string';

        if (oldIsStr || newIsStr) {
          if (oldIsStr && newIsStr) {
            if (ov !== nv) {
              if (dom && dom.nodeType === 3) dom.nodeValue = nv;
              else {
                var tn = document.createTextNode(nv);
                if (dom) parent.replaceChild(tn, dom);
                else parent.appendChild(tn);
              }
            }
          } else {
            var nd = createDomNode(nv);
            if (dom && dom.parentNode === parent) parent.replaceChild(nd, dom);
            else parent.appendChild(nd);
          }
          continue;
        }

        if (!dom || dom.nodeType !== 1 || ov.t !== nv.t) {
          var rep = createDomNode(nv);
          if (dom && dom.parentNode === parent) parent.replaceChild(rep, dom);
          else parent.appendChild(rep);
        } else {
          patchNode(dom, ov, nv);
        }
      }
    }

    function update(tree) {
      if (!tree) {
        clear();
        return;
      }
      if (!rootDom) {
        rootDom = createDomNode(tree);
        root.replaceChildren(rootDom);
      } else if (prevTree && prevTree.t === tree.t) {
        patchNode(rootDom, prevTree, tree);
      } else {
        rootDom = createDomNode(tree);
        root.replaceChildren(rootDom);
      }
      prevTree = tree;
    }

    function clear() {
      root.replaceChildren();
      rootDom = null;
      prevTree = null;
    }

    return { update: update, clear: clear };
  }

  global.IUIRenderer = {
    create: createRenderer,
    markdownToHtml: markdownToHtml
  };
})(window);
