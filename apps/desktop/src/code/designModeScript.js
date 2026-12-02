// Adapted from Paradev, MIT, Copyright (c) 2025-2026 Superset Inc.
// paradevai/paradev at 3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c:
// apps/desktop/src/main/lib/browser/design-mode-script.ts and shared/browser-design-mode.ts.
// The shadow overlay, hit test, bounded text walk, attributes, styles and React names are lifted.
// Manut AI uses an inert all-frames script and postMessage, with no IPC, props, HTML or screenshot.
// Rust substitutes the two public JSON policies. No credential or app bridge is included.
(function (policy, secrets) {
  'use strict';
  if (window.top === window || window.parent !== window.top) return;
  if (typeof window.name !== 'string' || window.name.length > 1024 || !window.name.startsWith(policy.framePrefix)) return;
  var config;
  try { config = JSON.parse(window.name.slice(policy.framePrefix.length)); } catch (_) { return; }
  if (!config || typeof config.src !== 'string' || typeof config.parentOrigin !== 'string') return;
  // The strict root address mirrors previewFrame, including its localhost-only and own-origin rules.
  if (!/^https?:\/\/localhost(?::[0-9]{1,5})?\/$/.test(config.src)) return;
  var address;
  try { address = new URL(config.src); } catch (_) { return; }
  if (address.port && (+address.port < 1 || +address.port > 65535)) return;
  if (window.location.origin !== address.origin || window.location.origin === config.parentOrigin) return;
  if (!/^(?:https?:\/\/(?:localhost|127\.0\.0\.1)(?::[0-9]+)?|tauri:\/\/localhost)$/.test(config.parentOrigin)) return;
  if (navigator.platform.startsWith("Win")) return;

  var patterns = secrets.whole.concat(secrets.kept).map(function (row) {
    return new RegExp(row[0].split('{names}').join(secrets.names).split('{prefixes}').join(secrets.prefixes), row[1] || '');
  });
  patterns.push(new RegExp(secrets.tokens.split('{prefixes}').join(secrets.prefixes), 'i'));
  patterns.push(new RegExp(secrets.assigned.split('{names}').join(secrets.names), 'i'));
  function safeText(value, max) {
    if (typeof value !== 'string') return '';
    // Mask before shortening. Very large values are omitted rather than exposing a token cut in half.
    if (value.length > policy.scanMax) return '[redacted]';
    var lower = value.toLowerCase();
    if (policy.secretPatterns.some(function (word) { return lower.indexOf(word) !== -1; }) ||
        /data:|\bbearer\s+\S+|(?:[A-Za-z0-9_+/-]{24,})/i.test(value) ||
        patterns.some(function (pattern) { return pattern.test(value); })) return '[redacted]';
    return value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ').slice(0, max);
  }
  function safeUrl(value) {
    if (!value || safeText(value, policy.scanMax) === '[redacted]') return '';
    try {
      var url = new URL(value, window.location.href);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      url.username = ''; url.password = ''; url.search = ''; url.hash = '';
      // A relative link takes its page's own path, which can hold a long slug that masking refuses. The page rejects a URL
      // attribute that is not a URL, so a masked address is left out here instead of being sent as "[redacted]".
      var shown = safeText(url.href, policy.attributeMax);
      return shown === '[redacted]' ? '' : shown;
    } catch (_) { return ''; }
  }
  function getSafeTag(el) {
    // A tag name has a shape of its own. The long-run rule that masks text would only hide a custom element's name, and the
    // page rejects a tag that is not a name, so a name that does not fit is called unknown rather than sent.
    var name = String(el.tagName).toLowerCase();
    return /^[a-z][a-z0-9-]*$/.test(name) && name.length <= policy.tagMax ? name : 'unknown';
  }
  function getBoundedText(el) {
    if (el.closest('input,textarea,select,option,script,style,noscript,[contenteditable]')) return '';
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    var text = '', inspected = 0, node;
    while ((node = walker.nextNode()) && inspected++ < 80) {
      if (node.parentElement && node.parentElement.closest('input,textarea,select,option,script,style,noscript,[contenteditable]')) continue;
      var value = node.nodeValue || '';
      if (text.length + value.length > policy.scanMax) return '[redacted]';
      text += value;
    }
    return safeText(text.replace(/\s+/g, ' ').trim(), policy.textMax);
  }
  function getSafeAttributes(el) {
    var attrs = {};
    // Iterate allowed names rather than every attribute, so a page cannot add unbounded work.
    var names = policy.safeAttributes.concat(['aria-label', 'aria-labelledby', 'aria-describedby', 'aria-hidden', 'aria-expanded', 'aria-pressed']);
    names.slice(0, policy.attributesMax).forEach(function (name) {
      var value = el.getAttribute(name);
      if (value === null) return;
      attrs[name] = /^(href|src|action)$/.test(name) ? safeUrl(value) : safeText(value, name === 'class' ? policy.classMax : policy.attributeMax);
    });
    return attrs;
  }
  function getComputedStyleSubset(el) {
    var cs = window.getComputedStyle(el), result = {};
    policy.styles.forEach(function (name) {
      result[name] = safeText(cs.getPropertyValue(name.replace(/[A-Z]/g, function (m) { return '-' + m.toLowerCase(); })) || '', policy.styleMax);
    });
    return result;
  }
  function getReactComponent(el) {
    try {
      var keys = Object.keys(el), fiber = null;
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].indexOf('__reactFiber$') === 0 || keys[i].indexOf('__reactInternalInstance$') === 0) { fiber = el[keys[i]]; break; }
      }
      for (var depth = 0; fiber && depth < 35; depth++, fiber = fiber.return) {
        var type = fiber.type || fiber.elementType;
        if (!type || typeof type === 'string') continue;
        var name = type.displayName || type.name || (type.render && (type.render.displayName || type.render.name)) || (type.type && (type.type.displayName || type.type.name));
        if (typeof name === 'string' && name.length > 2 && !/^(Fragment|Root|Routes|Route|Outlet|Provider|Consumer|Profiler|Suspense)$/.test(name) &&
            !/(?:Boundary|BoundaryHandler|Router|Provider|Consumer|Context|Wrapper)$/.test(name) && !/^(Inner|Outer|Client|Server|RSC|Dev|React|Hot)/.test(name)) return safeText(name, policy.componentMax);
      }
    } catch (_) { /* React metadata is optional; a page may expose an unreadable dev hook. */ }
    return null;
  }

  var host = null, highlight = null, current = null, lastPointer = null;
  function cleanup() {
    if (host) host.remove();
    host = null; highlight = null; current = null; lastPointer = null;
    window.removeEventListener('scroll', refreshHitTest, true);
    window.removeEventListener('keydown', onKeyDown, true);
  }
  function updateHighlight(el) {
    current = el && el !== document.documentElement && el !== document.body ? el : null;
    if (!current || !highlight) { if (highlight) highlight.style.display = 'none'; return; }
    var rect = current.getBoundingClientRect();
    highlight.style.left = rect.x + 'px'; highlight.style.top = rect.y + 'px';
    highlight.style.width = rect.width + 'px'; highlight.style.height = rect.height + 'px'; highlight.style.display = 'block';
  }
  function refreshHitTest() {
    if (!lastPointer || !host) return;
    host.style.pointerEvents = 'none';
    var el = document.elementFromPoint(lastPointer.x, lastPointer.y);
    host.style.pointerEvents = 'all';
    updateHighlight(el);
  }
  function onKeyDown(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault(); e.stopImmediatePropagation(); cleanup();
  }
  function arm() {
    cleanup();
    if (!document.documentElement) return;
    host = document.createElement('div');
    host.id = '__manut-design-mode-host';
    host.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;z-index:2147483647;pointer-events:all;cursor:crosshair;';
    document.documentElement.appendChild(host);
    var shadow = host.attachShadow({ mode: 'closed' });
    highlight = document.createElement('div');
    // No transition is needed, including when the person prefers reduced motion.
    highlight.style.cssText = 'position:fixed;border:2px solid #0d99ff;border-radius:2px;pointer-events:none;display:none;background:rgba(13,153,255,0.10);box-shadow:0 0 0 1px rgba(255,255,255,0.45);';
    shadow.appendChild(highlight);
    host.addEventListener('mousemove', function (e) { lastPointer = { x: e.clientX, y: e.clientY }; refreshHitTest(); });
    host.addEventListener('click', function (e) {
      e.preventDefault(); e.stopImmediatePropagation();
      // Re-hit-test the click itself; a scroll or a page change cannot leave a stale target.
      lastPointer = { x: e.clientX, y: e.clientY }; refreshHitTest();
      if (!current) return;
      var payload = { type: policy.selection, tag: getSafeTag(current), text: getBoundedText(current), attributes: getSafeAttributes(current), styles: getComputedStyleSubset(current), component: getReactComponent(current) };
      cleanup();
      var message = JSON.stringify(payload);
      if (message.length <= policy.messageMax) window.parent.postMessage(message, config.parentOrigin);
    }, true);
    host.addEventListener('contextmenu', function (e) { e.preventDefault(); e.stopImmediatePropagation(); }, true);
    window.addEventListener('scroll', refreshHitTest, true);
    window.addEventListener('keydown', onKeyDown, true);
  }
  window.addEventListener('message', function (e) {
    if (e.source !== window.parent || e.origin !== config.parentOrigin || typeof e.data !== 'string' || e.data.length > 128) return;
    var message;
    try { message = JSON.parse(e.data); } catch (_) { return; }
    if (!message || message.type !== policy.control || typeof message.enabled !== 'boolean' || Object.keys(message).length !== 2) return;
    if (message.enabled) arm(); else cleanup();
  });
})(__MANUT_DESIGN_POLICY__, __MANUT_MASK_SPEC__);
