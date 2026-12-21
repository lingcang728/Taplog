/*
 * Intelligent UI playground - compiler
 *
 * Turns the streaming response format (Markdown + {{ JS }} + JSX primitives)
 * into a JavaScript program that the sandboxed runtime can execute.
 *
 * The compiler is prefix-tolerant: it accepts a partial source string and
 * returns the best program that can be built from the tokens received so far.
 * If a JSX start tag is complete but its children are not, the element is
 * implicitly closed (answers can be useful while incomplete).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.IUICompiler = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function isWs(ch) {
    return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
  }

  // Reads { ... } starting at src[start] === '{'. Returns null when unfinished.
  function readBalancedBraces(src, start) {
    var i = start + 1;
    var depth = 1;
    while (i < src.length) {
      var ch = src[i];
      if (ch === '"' || ch === "'" || ch === '`') {
        var quote = ch;
        i++;
        var closed = false;
        while (i < src.length) {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === quote) { i++; closed = true; break; }
          i++;
        }
        if (!closed) return null;
        continue;
      }
      if (ch === '{') { depth++; i++; continue; }
      if (ch === '}') {
        depth--;
        i++;
        if (depth === 0) {
          return { content: src.slice(start + 1, i - 1), end: i };
        }
        continue;
      }
      i++;
    }
    return null;
  }

  // Reads {{ ... }} starting at src[start] === '{{'. Returns null when unfinished.
  function readJsBlock(src, start) {
    var i = start + 2;
    var depth = 0;
    while (i < src.length) {
      var ch = src[i];
      if (ch === '"' || ch === "'" || ch === '`') {
        var quote = ch;
        i++;
        var closed = false;
        while (i < src.length) {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === quote) { i++; closed = true; break; }
          i++;
        }
        if (!closed) return null;
        continue;
      }
      if (ch === '{') { depth++; i++; continue; }
      if (ch === '}') {
        if (depth === 0 && src[i + 1] === '}') {
          return { content: src.slice(start + 2, i), end: i + 2 };
        }
        if (depth > 0) depth--;
        i++;
        continue;
      }
      i++;
    }
    return null;
  }

  function makeCall(name, propsExpr, children) {
    var parts = ['h(' + JSON.stringify(name) + ', ' + propsExpr];
    for (var i = 0; i < children.length; i++) parts.push(', ' + children[i]);
    parts.push(')');
    return parts.join('');
  }

  function isPartialCloseTag(src, p) {
    var rest = src.slice(p);
    return /^<\/[A-Z][A-Za-z0-9]*\s*$/.test(rest) ||
      /^<\/$/.test(rest) ||
      /^<\/[A-Z]?[A-Za-z0-9]*$/.test(rest);
  }

  /*
   * Parses one JSX element. Returns:
   *   null                      start tag is not complete yet
   *   { expr, end, closed }     element tree (closed=false when auto-closed at EOF)
   */
  function parseElement(src, start) {
    var p = start + 1;
    var nameMatch = /^[A-Z][A-Za-z0-9]*/.exec(src.slice(p));
    if (!nameMatch) return null;
    var name = nameMatch[0];
    p += name.length;

    var attrs = [];
    var selfClosing = false;
    var startTagDone = false;

    while (p < src.length) {
      while (p < src.length && isWs(src[p])) p++;
      if (p >= src.length) return null;
      if (src[p] === '/' && src[p + 1] === '>') {
        selfClosing = true;
        p += 2;
        startTagDone = true;
        break;
      }
      if (src[p] === '>') {
        p += 1;
        startTagDone = true;
        break;
      }
      var nm = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(src.slice(p));
      if (!nm) return null;
      var key = nm[0];
      p += key.length;
      while (p < src.length && isWs(src[p])) p++;
      var valueExpr = 'true';
      if (src[p] === '=') {
        p++;
        while (p < src.length && isWs(src[p])) p++;
        if (p >= src.length) return null;
        if (src[p] === '"' || src[p] === "'") {
          var q = src[p];
          p++;
          var val = '';
          var closedVal = false;
          while (p < src.length) {
            if (src[p] === '\\' && p + 1 < src.length) {
              val += src[p + 1];
              p += 2;
              continue;
            }
            if (src[p] === q) { p++; closedVal = true; break; }
            val += src[p];
            p++;
          }
          if (!closedVal) return null;
          valueExpr = JSON.stringify(val);
        } else if (src[p] === '{') {
          var braced = readBalancedBraces(src, p);
          if (!braced) return null;
          valueExpr = '(' + braced.content + ')';
          p = braced.end;
        } else {
          var vm = /^[^\s>]+/.exec(src.slice(p));
          if (!vm) return null;
          valueExpr = JSON.stringify(vm[0]);
          p += vm[0].length;
        }
      }
      attrs.push([key, valueExpr]);
    }
    if (!startTagDone) return null;

    var propsExpr = '{' + attrs.map(function (a) {
      return JSON.stringify(a[0]) + ': ' + a[1];
    }).join(', ') + '}';

    if (selfClosing) {
      return {
        expr: makeCall(name, propsExpr, []),
        end: p,
        closed: true
      };
    }

    var children = [];
    var parts = [];

    function flushText() {
      if (!parts.length) return;
      if (parts.length === 1) children.push(parts[0]);
      else children.push('__join(' + parts.join(', ') + ')');
      parts = [];
    }

    while (p < src.length) {
      var ch = src[p];
      if (ch === '<') {
        var next = src[p + 1];
        if (next === '/') {
          var cm = /^<\/([A-Z][A-Za-z0-9]*)\s*>/.exec(src.slice(p));
          if (cm) {
            flushText();
            if (cm[1] === name) {
              p += cm[0].length;
              return { expr: makeCall(name, propsExpr, children), end: p, closed: true };
            }
            // Mismatched closer: auto-close this element and let the outer
            // element consume the tag.
            return { expr: makeCall(name, propsExpr, children), end: p, closed: true };
          }
          if (isPartialCloseTag(src, p)) {
            flushText();
            return { expr: makeCall(name, propsExpr, children), end: src.length, closed: false };
          }
          parts.push(JSON.stringify('</'));
          p += 2;
          continue;
        }
        if (next && /[A-Z]/.test(next)) {
          flushText();
          var child = parseElement(src, p);
          if (!child) {
            return { expr: makeCall(name, propsExpr, children), end: src.length, closed: false };
          }
          children.push(child.expr);
          p = child.end;
          if (!child.closed) {
            return { expr: makeCall(name, propsExpr, children), end: src.length, closed: false };
          }
          continue;
        }
        parts.push(JSON.stringify('<'));
        p++;
        continue;
      }
      if (ch === '$' && src[p + 1] === '{') {
        var r = readBalancedBraces(src, p + 1);
        if (!r) {
          flushText();
          return { expr: makeCall(name, propsExpr, children), end: src.length, closed: false };
        }
        parts.push('String((' + r.content + '))');
        p = r.end;
        continue;
      }
      var q = p + 1;
      while (q < src.length && src[q] !== '<' && !(src[q] === '$' && src[q + 1] === '{')) q++;
      parts.push(JSON.stringify(src.slice(p, q)));
      p = q;
    }

    flushText();
    return { expr: makeCall(name, propsExpr, children), end: src.length, closed: false };
  }

  function isBoundaryAtLineStart(src, i) {
    var j = i;
    while (j < src.length && (src[j] === ' ' || src[j] === '\t')) j++;
    if (src[j] === '{' && src[j + 1] === '{') return true;
    if (src[j] === '<' && /[A-Z]/.test(src[j + 1] || '')) return true;
    return false;
  }

  // Collects markdown lines until the next block-level JS/JSX construct.
  function readMarkdownChunk(src, start) {
    var i = start;
    var inFence = false;
    var atLineStart = (i === 0 || src[i - 1] === '\n');
    while (i < src.length) {
      if (atLineStart && !inFence && isBoundaryAtLineStart(src, i)) break;
      var lineEnd = src.indexOf('\n', i);
      if (lineEnd === -1) lineEnd = src.length;
      var line = src.slice(i, lineEnd);
      if (/^\s*```/.test(line)) inFence = !inFence;
      i = lineEnd < src.length ? lineEnd + 1 : lineEnd;
      atLineStart = true;
    }
    return { text: src.slice(start, i), end: i };
  }

  /*
   * compile(source) -> { code, blocks }
   * code is null until there is at least one top-level block to render.
   */
  function compile(source) {
    var src = String(source || '');
    var jsBlocks = [];
    var items = [];
    var blocks = { markdown: 0, jsx: 0, js: 0 };
    var n = src.length;
    var i = 0;

    while (i < n) {
      var k = i;
      while (k < n && isWs(src[k])) k++;
      if (k >= n) break;

      if (src[k] === '{' && src[k + 1] === '{') {
        var block = readJsBlock(src, k);
        if (!block) break;
        jsBlocks.push(block.content);
        blocks.js++;
        i = block.end;
        continue;
      }

      if (src[k] === '<' && /[A-Z]/.test(src[k + 1] || '')) {
        var el = parseElement(src, k);
        if (!el) break;
        items.push(el.expr);
        blocks.jsx++;
        i = el.end;
        continue;
      }

      var md = readMarkdownChunk(src, i);
      var text = md.text.replace(/^\n+/, '').replace(/\s+$/, '');
      if (text.trim()) {
        items.push('h("Markdown", { md: ' + JSON.stringify(text) + ' })');
        blocks.markdown++;
      }
      if (md.end <= i) break;
      i = md.end;
    }

    if (!items.length) {
      return { code: null, blocks: blocks };
    }

    var body = [];
    if (jsBlocks.length) body.push(jsBlocks.join('\n'));
    body.push('var __out = [];');
    for (var m = 0; m < items.length; m++) {
      body.push('__out.push(' + items[m] + ');');
    }
    body.push('return h("Stack", { gap: "lg" }, __out);');

    return {
      code: '(function () {\n' + body.join('\n') + '\n})()',
      blocks: blocks
    };
  }

  return { compile: compile };
});
